(function () {
  var state = {
    queue: [],
    pageName: "",
    pageKind: "",
    questionId: "",
    condition: "",
    flushIntervalId: null,
    isFlushing: false,
    hiddenStartedAt: null,
    initialized: false
  };

  function nowClientTimestampMs() {
    return performance.timeOrigin + performance.now();
  }

  function buildEventRecord(eventType, details) {
    var nextDetails = details || {};

    return {
      clientTsMs:
        nextDetails.clientTsMs === undefined ? nowClientTimestampMs() : nextDetails.clientTsMs,
      eventType: eventType,
      pageName: nextDetails.pageName || state.pageName || null,
      questionId: nextDetails.questionId || state.questionId || null,
      targetId: nextDetails.targetId || null,
      x: nextDetails.x === undefined ? null : nextDetails.x,
      y: nextDetails.y === undefined ? null : nextDetails.y,
      payload: nextDetails.payload || null
    };
  }

  function enqueue(eventType, details) {
    state.queue.push(buildEventRecord(eventType, details));

    if (state.queue.length >= 5) {
      flush();
    }
  }

  function flush(options) {
    var nextOptions = options || {};
    var useBeacon = Boolean(nextOptions.useBeacon);

    if (state.isFlushing || state.queue.length === 0) {
      return Promise.resolve();
    }

    var batch = state.queue.splice(0, state.queue.length);

    if (useBeacon && navigator.sendBeacon) {
      var beaconPayload = JSON.stringify({ events: batch });
      var blob = new Blob([beaconPayload], { type: "application/json" });
      var beaconSent = navigator.sendBeacon("/api/events/beacon", blob);

      if (beaconSent) {
        return Promise.resolve();
      }
    }

    state.isFlushing = true;

    return fetch("/api/events", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      credentials: "same-origin",
      keepalive: useBeacon,
      body: JSON.stringify({ events: batch })
    })
      .catch(function () {
        state.queue = batch.concat(state.queue);
      })
      .finally(function () {
        state.isFlushing = false;
      });
  }

  function captureLoadMetrics() {
    var navigationEntry = performance.getEntriesByType("navigation")[0];

    if (!navigationEntry) {
      return;
    }

    enqueue("load_metrics", {
      payload: {
        dom_content_loaded_ms: navigationEntry.domContentLoadedEventEnd || null,
        load_event_end_ms: navigationEntry.loadEventEnd || null
      }
    });
  }

  function startLongTaskObserver() {
    if (!window.PerformanceObserver) {
      return;
    }

    try {
      var observer = new PerformanceObserver(function (list) {
        list.getEntries().forEach(function (entry) {
          enqueue("long_task", {
            payload: {
              duration_ms: entry.duration,
              name: entry.name || "longtask"
            }
          });
        });
      });

      observer.observe({ entryTypes: ["longtask"] });
    } catch (error) {
      // Ignore browsers that expose PerformanceObserver without long task support.
    }
  }

  function handleVisibilityChange() {
    if (document.visibilityState === "hidden") {
      state.hiddenStartedAt = performance.now();
      enqueue("visibility_hidden", {
        payload: {
          visibility_state: "hidden"
        }
      });
      flush({ useBeacon: true });
      return;
    }

    if (document.visibilityState === "visible") {
      var hiddenDurationMs = 0;

      if (state.hiddenStartedAt !== null) {
        hiddenDurationMs = Math.max(0, performance.now() - state.hiddenStartedAt);
      }

      state.hiddenStartedAt = null;
      enqueue("visibility_visible", {
        payload: {
          visibility_state: "visible",
          hidden_duration_ms: hiddenDurationMs
        }
      });
    }
  }

  function handleScriptError(event) {
    enqueue("js_error", {
      payload: {
        message: event.message || "Script error",
        filename: event.filename || "",
        lineno: event.lineno || null,
        colno: event.colno || null
      }
    });
  }

  function handlePromiseRejection(event) {
    enqueue("js_error", {
      payload: {
        message:
          event && event.reason && event.reason.message
            ? event.reason.message
            : "Unhandled promise rejection"
      }
    });
  }

  function init(config) {
    if (state.initialized) {
      return;
    }

    var nextConfig = config || {};
    state.pageName = nextConfig.pageName || document.body.dataset.pageName || "";
    state.pageKind = nextConfig.pageKind || document.body.dataset.pageKind || "";
    state.questionId = nextConfig.questionId || document.body.dataset.questionId || "";
    state.condition = nextConfig.condition || document.body.dataset.condition || "";
    state.initialized = true;

    enqueue("page_view", {
      payload: {
        page_kind: state.pageKind,
        condition: state.condition || null
      }
    });

    if (state.questionId) {
      enqueue("question_impression", {
        payload: {
          condition: state.condition || null
        }
      });
    }

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("error", handleScriptError);
    window.addEventListener("unhandledrejection", handlePromiseRejection);
    window.addEventListener("pagehide", function () {
      flush({ useBeacon: true });
    });

    startLongTaskObserver();

    if (document.readyState === "complete") {
      captureLoadMetrics();
    } else {
      window.addEventListener("load", captureLoadMetrics, { once: true });
    }

    state.flushIntervalId = window.setInterval(function () {
      flush();
    }, 3000);
  }

  function registerElementCatalog(elements) {
    enqueue("element_catalog", {
      payload: {
        elements: elements
      }
    });
  }

  window.ResearchLogger = {
    flush: flush,
    init: init,
    logEvent: enqueue,
    registerElementCatalog: registerElementCatalog
  };
})();
