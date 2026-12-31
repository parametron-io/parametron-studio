import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setUpBrowserMenu } from "./browserMenu";

/** Right-clicks the element and says if the menu of the browser would open. */
function opensMenu(selector: string): boolean {
  const element = document.querySelector(selector);
  if (!element) {
    throw new Error(`nothing matches ${selector}`);
  }
  return element.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
}

const TEXT_FIELDS = ["#plain", "#text", "#password", "#url", "textarea", "#editable b"];
const OTHERS = ["body", "p", "button", "a", "select", "img", "#checkbox", "#radio", "#file", "#fixed"];

describe("right-click menu", () => {
  const listeners: Array<[string, EventListenerOrEventListenerObject]> = [];

  beforeEach(() => {
    const add = window.addEventListener.bind(window);
    vi.spyOn(window, "addEventListener").mockImplementation(
      (type: string, listener: EventListenerOrEventListenerObject) => {
        listeners.push([type, listener]);
        add(type, listener);
      },
    );
    document.body.innerHTML = `
      <p>Text</p><button>Save</button><a href="#top">Link</a><img alt="">
      <select><option>One</option></select>
      <input id="plain"><input id="text" type="text"><input id="password" type="password">
      <input id="url" type="url"><textarea></textarea>
      <div id="editable" contenteditable="true"><b>Bold</b></div>
      <div id="fixed" contenteditable="false">Fixed</div>
      <input id="checkbox" type="checkbox"><input id="radio" type="radio"><input id="file" type="file">`;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    for (const [type, listener] of listeners.splice(0)) {
      window.removeEventListener(type, listener);
    }
    delete window.__PARAMETRON_TEST_BUILD__;
    document.body.innerHTML = "";
  });

  it("opens only in text fields in a released build", () => {
    setUpBrowserMenu();
    expect(TEXT_FIELDS.filter(opensMenu)).toEqual(TEXT_FIELDS);
    expect(OTHERS.filter(opensMenu)).toEqual([]);
  });

  it("opens everywhere in a test build", () => {
    window.__PARAMETRON_TEST_BUILD__ = true;
    setUpBrowserMenu();
    expect([...TEXT_FIELDS, ...OTHERS].every(opensMenu)).toBe(true);
  });
});
