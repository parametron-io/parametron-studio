declare global {
  interface Window {
    /** Set by the Rust side, only in a test build (cargo feature `test-build`). */
    __PARAMETRON_TEST_BUILD__?: boolean;
  }
}

/** Text fields keep the menu, for cut, copy and paste. */
const TEXT_FIELDS = [
  "textarea",
  "[contenteditable]:not([contenteditable='false'])",
  `input${["button", "checkbox", "color", "file", "image", "radio", "range", "reset", "submit"]
    .map((type) => `:not([type='${type}'])`)
    .join("")}`,
].join(", ");

function blockMenu(event: MouseEvent) {
  if (!(event.target instanceof Element && event.target.closest(TEXT_FIELDS))) {
    event.preventDefault();
  }
}

/** Turns off the right-click menu of the browser, except in a test build. */
export function setUpBrowserMenu() {
  if (window.__PARAMETRON_TEST_BUILD__ !== true) {
    window.addEventListener("contextmenu", blockMenu);
  }
}
