import { useId, type MouseEvent, type ReactNode } from "react";

import { reportFrontendError } from "../../lib/diagnostics";
import { showToast } from "../../lib/toast";
import { Button, catalogue, type ButtonProps } from "../../ui";
import { PAUSED_ID } from "./adminText";

const text = catalogue.admin;

const PAUSED = {
  "aria-disabled": true,
  "aria-describedby": PAUSED_ID,
  title: text.noConnection,
} as const;

/**
 * While paused it keeps the focus, does nothing, and says why. `busyId` is the
 * element that says what has to finish first, `reason` any other reason.
 */
export function ActionButton({
  paused,
  busyId,
  reason,
  onClick,
  ...props
}: ButtonProps & { paused: boolean; busyId?: string; reason?: string }) {
  const busy = busyId
    ? { "aria-disabled": true, "aria-describedby": busyId }
    : reason
      ? { "aria-disabled": true, "aria-description": reason, title: reason }
      : {};
  return (
    <Button
      {...props}
      {...(paused ? PAUSED : busy)}
      onClick={(event: MouseEvent<HTMLButtonElement>) => {
        if (paused || busyId || reason) {
          event.preventDefault();
        } else {
          onClick?.(event);
        }
      }}
    />
  );
}

export function CopyButton({
  text: copied,
  label,
  done,
  component,
  variant = "secondary",
}: {
  text: string;
  label: string;
  /** Shown when the text is in the clipboard. */
  done: string;
  /** Name in the diagnostics log. */
  component: string;
  variant?: ButtonProps["variant"];
}) {
  return (
    <Button
      variant={variant}
      onClick={() => {
        void navigator.clipboard.writeText(copied).then(
          () => showToast(done),
          (error: unknown) => reportFrontendError(component, error),
        );
      }}
    >
      {label}
    </Button>
  );
}

export function LinkButton({
  children,
  paused = false,
  onClick,
}: {
  children: ReactNode;
  paused?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="admin-link"
      {...(paused ? PAUSED : {})}
      onClick={paused ? undefined : onClick}
    >
      {children}
    </button>
  );
}

export function Box({
  title,
  action,
  rows = false,
  children,
}: {
  title: string;
  action?: ReactNode;
  /** The content is a list of `admin-row`, which reach to the edge. */
  rows?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className="admin-box" aria-labelledby={id}>
      <header>
        <h2 id={id}>{title}</h2>
        {action}
      </header>
      {rows ? children : <div className="admin-box-body">{children}</div>}
    </section>
  );
}

/** A box in place of the content: nothing there, an error, or no access. */
export function Message({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <section className="admin-box">
      <div className="admin-message">
        {typeof title === "string" ? <h2>{title}</h2> : title}
        {children}
      </div>
    </section>
  );
}
