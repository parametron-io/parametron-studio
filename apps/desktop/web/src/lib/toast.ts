export type ToastKind = "info" | "success" | "error";

export interface ToastMessage {
  id: number;
  kind: ToastKind;
  message: string;
}

export const TOAST_EVENT = "studio:toast";
export const TOAST_DISMISS_EVENT = "studio:toast-dismiss";
export const MAX_VISIBLE_TOASTS = 5;
let nextToastId = 1;

/** Dispatch a transient app-level status/notification toast. */
export function showToast(message: string, kind: ToastKind = "info", durationMs = 4500): void {
  if (typeof window === "undefined" || !message.trim()) {
    return;
  }
  const detail: ToastMessage = { id: nextToastId++, kind, message: message.trim() };
  window.dispatchEvent(new CustomEvent(TOAST_EVENT, { detail, cancelable: true }));
  if (durationMs > 0) {
    window.setTimeout(() => {
      window.dispatchEvent(
        new CustomEvent(TOAST_DISMISS_EVENT, { detail: { id: detail.id } }),
      );
    }, durationMs);
  }
}
