(function () {
  var storageKey = "parametron-studio:theme-copy";
  var legacyKey = "parametron-studio:theme";
  var preference = "system";
  try {
    var stored = window.localStorage.getItem(storageKey) || window.localStorage.getItem(legacyKey);
    if (stored === "system" || stored === "dark" || stored === "light") {
      preference = stored;
    }
  } catch (_error) {
    preference = "system";
  }
  var resolved = preference;
  if (preference === "system") {
    try {
      resolved =
        window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches
          ? "light"
          : "dark";
    } catch (_error) {
      resolved = "dark";
    }
  }
  document.documentElement.dataset.theme = resolved;
  document.documentElement.style.colorScheme = resolved;
})();
