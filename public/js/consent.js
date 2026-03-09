(function () {
  function updateConsentState() {
    var widthInput = document.getElementById("viewport-width");
    var heightInput = document.getElementById("viewport-height");
    var languageInput = document.getElementById("browser-language");
    var timezoneInput = document.getElementById("browser-timezone");
    var beginButton = document.getElementById("begin-button");
    var warning = document.getElementById("device-warning");
    var viewportWidth = window.innerWidth;
    var viewportHeight = window.innerHeight;
    var isEligible = viewportWidth >= 1024 && viewportHeight >= 700;

    if (widthInput) {
      widthInput.value = String(viewportWidth);
    }

    if (heightInput) {
      heightInput.value = String(viewportHeight);
    }

    if (languageInput) {
      languageInput.value = navigator.language || "";
    }

    if (timezoneInput && window.Intl && Intl.DateTimeFormat) {
      timezoneInput.value = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
    }

    if (warning) {
      warning.textContent = isEligible
        ? ""
        : "Please maximize the browser or switch to a larger desktop or laptop screen before beginning.";
    }

    if (beginButton) {
      beginButton.disabled = !isEligible;
    }

    return isEligible;
  }

  document.addEventListener("DOMContentLoaded", function () {
    var consentForm = document.getElementById("consent-form");
    var isEligible = updateConsentState();

    if (!isEligible) {
      window.location.replace("/unsupported");
      return;
    }

    window.addEventListener("resize", updateConsentState);

    if (!consentForm) {
      return;
    }

    consentForm.addEventListener("submit", function (event) {
      var submitter = event.submitter;

      if (submitter && submitter.value === "decline") {
        return;
      }

      if (!updateConsentState()) {
        event.preventDefault();
        window.location.replace("/unsupported");
      }
    });
  });
})();
