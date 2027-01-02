import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { TOAST_DISMISS_EVENT, showToast } from "./toast";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("takes itself away after its time", () => {
  const dismissed = vi.fn();
  window.addEventListener(TOAST_DISMISS_EVENT, dismissed);
  showToast("Saved", "info", 100);
  vi.advanceTimersByTime(99);
  expect(dismissed).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(dismissed).toHaveBeenCalledOnce();
  window.removeEventListener(TOAST_DISMISS_EVENT, dismissed);
});

it("does nothing when the window is gone before that", () => {
  const dismiss = showToast("Saved", "info", 100);
  vi.stubGlobal("window", undefined);
  expect(() => vi.advanceTimersByTime(100)).not.toThrow();
  expect(dismiss).not.toThrow();
});
