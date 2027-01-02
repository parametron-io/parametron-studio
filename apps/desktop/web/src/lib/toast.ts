export type ToastKind = "info" | "success" | "error";

export interface ToastMessage {
  id: number;
  kind: ToastKind;
  message: string;
  action?: ToastAction;
}

/** A link after the text. It closes the message. */
export interface ToastAction {
  label: string;
  onClick: () => void;
}

export const TOAST_EVENT = "studio:toast";
export const TOAST_DISMISS_EVENT = "studio:toast-dismiss";
export const MAX_VISIBLE_TOASTS = 5;
let nextToastId = 1;

/** Dispatch a transient app-level status/notification toast. The answer takes it away again. */
export function showToast(
  message: string,
  kind: ToastKind = "info",
  durationMs = 4500,
  action?: ToastAction,
): () => void {
  if (typeof window === "undefined" || !message.trim()) {
    return () => undefined;
  }
  const detail: ToastMessage = { id: nextToastId++, kind, message: message.trim(), action };
  window.dispatchEvent(new CustomEvent(TOAST_EVENT, { detail, cancelable: true }));
  const dismiss = () => {
    // The page, or the test that showed it, can be gone by now.
    if (typeof window === "undefined") {
      return;
    }
    window.dispatchEvent(new CustomEvent(TOAST_DISMISS_EVENT, { detail: { id: detail.id } }));
  };
  if (durationMs > 0) {
    window.setTimeout(dismiss, durationMs);
  }
  return dismiss;
}
