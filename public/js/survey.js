(function () {
  function throttle(fn, waitMs) {
    var timeoutId = null;
    var latestArgs = null;

    return function throttled() {
      latestArgs = arguments;

      if (timeoutId) {
        return;
      }

      timeoutId = window.setTimeout(function () {
        timeoutId = null;
        fn.apply(null, latestArgs);
      }, waitMs);
    };
  }

  function initializeLogger() {
    if (!window.ResearchLogger) {
      return null;
    }

    window.ResearchLogger.init({
      condition: document.body.dataset.condition || "",
      pageKind: document.body.dataset.pageKind || "",
      pageName: document.body.dataset.pageName || "",
      questionId: document.body.dataset.questionId || ""
    });

    return window.ResearchLogger;
  }

  function buildElementCatalog() {
    return Array.prototype.slice.call(document.querySelectorAll("[data-track-element]")).map(
      function (element) {
        var rect = element.getBoundingClientRect();

        return {
          condition: document.body.dataset.condition || null,
          element_id: element.dataset.elementId || null,
          element_type: element.dataset.elementType || null,
          height: rect.height,
          question_id: document.body.dataset.questionId || null,
          width: rect.width,
          x: rect.left + window.scrollX,
          y: rect.top + window.scrollY
        };
      }
    );
  }

  function logTrackedClicks(logger) {
    document.addEventListener(
      "click",
      function (event) {
        var trackedElement = event.target.closest("[data-track-element]");

        if (!trackedElement) {
          return;
        }

        logger.logEvent("click", {
          targetId: trackedElement.dataset.elementId || null,
          x: event.pageX,
          y: event.pageY,
          payload: {
            element_type: trackedElement.dataset.elementType || null,
            interaction_role: trackedElement.dataset.interactionRole || null
          }
        });
      },
      true
    );
  }

  function logResizeAndScroll(logger) {
    window.addEventListener(
      "scroll",
      throttle(function () {
        logger.logEvent("scroll", {
          payload: {
            scroll_x: window.scrollX,
            scroll_y: window.scrollY
          }
        });
      }, 250)
    );

    window.addEventListener(
      "resize",
      throttle(function () {
        logger.logEvent("resize", {
          payload: {
            viewport_height: window.innerHeight,
            viewport_width: window.innerWidth
          }
        });
      }, 250)
    );
  }

  function setupSelectionTracking(logger) {
    var lastInputMethod = "pointer";
    var selectedValue = null;

    document.addEventListener("pointerdown", function () {
      lastInputMethod = "pointer";
    });

    document.addEventListener("keydown", function () {
      lastInputMethod = "keyboard";
    });

    Array.prototype.slice.call(document.querySelectorAll('input[type="radio"][name="choice"]')).forEach(
      function (input) {
        if (input.checked) {
          selectedValue = input.value;
        }

        input.addEventListener("change", function (event) {
          if (selectedValue && selectedValue !== event.target.value) {
            logger.logEvent("option_deselect", {
              targetId: event.target.dataset.elementId || null,
              payload: {
                input_method: lastInputMethod,
                value: selectedValue
              }
            });
          }

          selectedValue = event.target.value;
          logger.logEvent("option_select", {
            targetId: event.target.dataset.elementId || null,
            payload: {
              input_method: lastInputMethod,
              value: event.target.value
            }
          });

          Array.prototype.slice.call(document.querySelectorAll(".option-card")).forEach(function (card) {
            card.classList.toggle("is-selected", Boolean(card.querySelector("input:checked")));
          });
        });
      }
    );
  }

  function setupNearMissTracking(logger) {
    Array.prototype.slice.call(document.querySelectorAll(".js-near-miss-zone")).forEach(function (row) {
      row.addEventListener("click", function (event) {
        if (event.target.matches('input[type="radio"]')) {
          return;
        }

        logger.logEvent("near_miss_click", {
          targetId: row.dataset.elementId || null,
          x: event.pageX,
          y: event.pageY,
          payload: {
            reason: "Clicked row or label text without activating the radio control."
          }
        });
      });
    });
  }

  function setupInputFieldTracking(logger) {
    Array.prototype.slice
      .call(document.querySelectorAll("textarea, input[type='text'], input[type='password']"))
      .forEach(function (field) {
        field.addEventListener("focus", function () {
          logger.logEvent("input_focus", {
            targetId: field.dataset.elementId || field.name
          });
        });

        field.addEventListener("blur", function () {
          logger.logEvent("input_blur", {
            targetId: field.dataset.elementId || field.name
          });
        });

        field.addEventListener("input", function () {
          logger.logEvent("input_change", {
            targetId: field.dataset.elementId || field.name,
            payload: {
              value_length: field.value.length
            }
          });
        });
      });
  }

  function setupOpenTextMetrics() {
    var metricsByField = {};
    var fields = Array.prototype.slice.call(document.querySelectorAll("[data-open-text-field]"));

    fields.forEach(function (field) {
      var fieldKey = field.dataset.fieldKey;

      metricsByField[fieldKey] = {
        backspaces: 0,
        blurCount: 0,
        focusCount: 0,
        keystrokes: 0,
        pastes: 0,
        timeToFirstKeyMs: null
      };

      field.addEventListener("focus", function () {
        metricsByField[fieldKey].focusCount += 1;
      });

      field.addEventListener("blur", function () {
        metricsByField[fieldKey].blurCount += 1;
      });

      field.addEventListener("keydown", function (event) {
        if (metricsByField[fieldKey].timeToFirstKeyMs === null) {
          metricsByField[fieldKey].timeToFirstKeyMs = performance.now();
        }

        if (event.key === "Backspace") {
          metricsByField[fieldKey].backspaces += 1;
          return;
        }

        if (
          event.key.length === 1 ||
          event.key === "Enter" ||
          event.key === "Tab" ||
          event.key === " "
        ) {
          metricsByField[fieldKey].keystrokes += 1;
        }
      });

      field.addEventListener("paste", function () {
        metricsByField[fieldKey].pastes += 1;
      });
    });

    return function populateMetricsField(form) {
      var hiddenInput = form.querySelector("[data-field-metrics-json]");

      if (!hiddenInput) {
        return;
      }

      hiddenInput.value = JSON.stringify(metricsByField);
    };
  }

  function validateSurveyForm(form, logger) {
    var errorLine = form.querySelector("[data-error-line]");
    var pageCondition = document.body.dataset.condition;
    var badResponseMode = document.body.dataset.badResponseMode;
    var message = "";

    if (form.querySelector('input[type="radio"][name="choice"]')) {
      if (!form.querySelector('input[type="radio"][name="choice"]:checked')) {
        message = "Please select one option before continuing.";
      }
    }

    if (!message && pageCondition === "bad" && badResponseMode === "typed-code") {
      var typedInput = form.querySelector('input[name="typed_code"]');
      var typedCode = typedInput ? typedInput.value.trim().toUpperCase() : "";
      var validCodes = Array.prototype.slice
        .call(form.querySelectorAll(".typed-code-prefix"))
        .map(function (node) {
          return node.textContent.replace(".", "").trim().toUpperCase();
        });

      if (!typedCode || validCodes.indexOf(typedCode) === -1) {
        message = "Please enter one of the listed option codes before continuing.";
      }
    }

    if (!message) {
      Array.prototype.slice.call(form.querySelectorAll("[data-open-text-field]")).forEach(function (field) {
        if (!message && !field.value.trim()) {
          message = field.name === "biggest_benefit" || field.name === "biggest_drawback"
            ? "Please complete both text fields before continuing."
            : "Please enter a response before continuing.";
        }
      });
    }

    if (errorLine) {
      errorLine.textContent = message;
    }

    if (message) {
      logger.logEvent("validation_error", {
        targetId: form.id || "survey-form",
        payload: {
          message: message,
          source: "client"
        }
      });
      return false;
    }

    return true;
  }

  function setupSurveyForm(logger) {
    var form = document.querySelector("[data-survey-form]");

    if (!form) {
      return;
    }

    var populateMetricsField = setupOpenTextMetrics();

    form.addEventListener("submit", function (event) {
      var submitter = event.submitter;
      var navigation = submitter ? submitter.value : "next";

      populateMetricsField(form);

      if (navigation === "back") {
        logger.logEvent("back_click", {
          targetId: submitter ? submitter.dataset.elementId || null : null
        });
        logger.logEvent("question_leave", {
          payload: {
            navigation: "back"
          }
        });
        logger.flush({ useBeacon: true });
        return;
      }

      if (!validateSurveyForm(form, logger)) {
        event.preventDefault();
        return;
      }

      logger.logEvent("next_click", {
        targetId: submitter ? submitter.dataset.elementId || null : null
      });
      logger.logEvent("question_leave", {
        payload: {
          navigation: "next"
        }
      });
      logger.flush({ useBeacon: true });
    });
  }

  function setupDebriefForm(logger) {
    var form = document.querySelector("[data-debrief-form]");

    if (!form) {
      return;
    }

    form.addEventListener("submit", function (event) {
      var submitter = event.submitter;
      var decision = submitter ? submitter.value : "keep";

      logger.logEvent(decision === "withdraw" ? "debrief_withdraw" : "debrief_keep", {
        targetId: submitter ? submitter.dataset.elementId || null : null,
        payload: {
          decision: decision
        }
      });
      logger.flush({ useBeacon: true });
    });
  }

  document.addEventListener("DOMContentLoaded", function () {
    var logger = initializeLogger();

    if (!logger) {
      return;
    }

    var pageKind = document.body.dataset.pageKind;

    logTrackedClicks(logger);

    if (pageKind === "survey") {
      logResizeAndScroll(logger);
      setupSelectionTracking(logger);
      setupNearMissTracking(logger);
      setupInputFieldTracking(logger);
      setupSurveyForm(logger);

      window.requestAnimationFrame(function () {
        logger.registerElementCatalog(buildElementCatalog());
      });
    }

    if (pageKind === "complete") {
      setupDebriefForm(logger);

      window.requestAnimationFrame(function () {
        logger.registerElementCatalog(buildElementCatalog());
      });
    }
  });
})();
