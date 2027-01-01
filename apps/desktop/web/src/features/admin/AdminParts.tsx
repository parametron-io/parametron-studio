import { useId, type MouseEvent, type ReactNode } from "react";

import { Button, catalogue, type ButtonProps } from "../../ui";
import { PAUSED_ID } from "./adminText";

const text = catalogue.admin;

const PAUSED = {
  "aria-disabled": true,
  "aria-describedby": PAUSED_ID,
  title: text.noConnection,
} as const;

/** While paused it keeps the focus, does nothing, and says why. */
export function ActionButton({ paused, onClick, ...props }: ButtonProps & { paused: boolean }) {
  return (
    <Button
      {...props}
      {...(paused ? PAUSED : {})}
      onClick={(event: MouseEvent<HTMLButtonElement>) => {
        if (paused) {
          event.preventDefault();
        } else {
          onClick?.(event);
        }
      }}
    />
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
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className="admin-box" aria-labelledby={id}>
      <header>
        <h2 id={id}>{title}</h2>
        {action}
      </header>
      <div className="admin-box-body">{children}</div>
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
