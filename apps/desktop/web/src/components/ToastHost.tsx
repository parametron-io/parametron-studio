import { useEffect, useState } from "react";

import {
  MAX_VISIBLE_TOASTS,
  TOAST_DISMISS_EVENT,
  TOAST_EVENT,
  type ToastMessage,
} from "../lib/toast";

/** Accessible live region hosting bounded status/notification toasts. */
export function ToastHost() {
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  useEffect(() => {
    const onToast = (event: Event) => {
      const detail = (event as CustomEvent<ToastMessage>).detail;
      if (!detail || typeof detail.message !== "string") {
        return;
      }
      setToasts((previous) => [...previous.slice(-(MAX_VISIBLE_TOASTS - 1)), detail]);
    };
    const onDismiss = (event: Event) => {
      const detail = (event as CustomEvent<{ id?: number }>).detail;
      if (!detail || typeof detail.id !== "number") {
        return;
      }
      setToasts((previous) => previous.filter((toast) => toast.id !== detail.id));
    };
    window.addEventListener(TOAST_EVENT, onToast);
    window.addEventListener(TOAST_DISMISS_EVENT, onDismiss);
    return () => {
      window.removeEventListener(TOAST_EVENT, onToast);
      window.removeEventListener(TOAST_DISMISS_EVENT, onDismiss);
    };
  }, []);

  return (
    <div
      className="toast-region"
      role="status"
      aria-live="polite"
      aria-atomic="false"
      aria-label="Status notifications"
    >
      {toasts.map((toast) => (
        <div key={toast.id} className={`toast toast-${toast.kind}`}>
          <span>
            {toast.message}
            {toast.action && (
              <>
                {" "}
                <button
                  type="button"
                  className="toast-action"
                  onClick={() => {
                    setToasts((previous) => previous.filter((item) => item.id !== toast.id));
                    toast.action?.onClick();
                  }}
                >
                  {toast.action.label}
                </button>
              </>
            )}
          </span>
          <button
            type="button"
            className="toast-dismiss"
            aria-label="Dismiss notification"
            onClick={() =>
              setToasts((previous) => previous.filter((item) => item.id !== toast.id))
            }
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
