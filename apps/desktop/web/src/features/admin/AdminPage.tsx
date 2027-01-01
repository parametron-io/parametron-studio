import type { ReactNode, RefObject } from "react";

import { errorMessageOf } from "../../lib/errors";
import { errorCodeOf } from "../../lib/requestStatus";
import { Button, catalogue } from "../../ui";
import { LinkButton, Message } from "./AdminParts";
import type { AdminPageStatus } from "./adminStatus";
import { PAUSED_ID, errorDetails } from "./adminText";
import "./admin.css";

const text = catalogue.admin;

/** What one page shows inside the frame. */
export interface AdminView {
  title: ReactNode;
  /** The title is only for screen readers. */
  hiddenTitle?: boolean;
  lead?: ReactNode;
  back?: { label: string; onClick: () => void };
  actions?: ReactNode;
  body: ReactNode;
}

export interface AdminPageProps {
  className?: string;
  /** Title for screen readers while the page shows only an error. */
  name: string;
  /** Null while there is nothing to show yet. */
  view: AdminView | null;
  /** Something was loaded. It stays when a later request fails. */
  loaded: boolean;
  error: unknown;
  errorTitle: string;
  errorText: string;
  status: AdminPageStatus;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onRetry: () => void;
}

const LOADING: AdminView = {
  title: <span className="admin-skeleton admin-skeleton-title" role="img" aria-label={text.loading} />,
  body: (
    <section className="admin-box" aria-busy="true" aria-label={text.loading}>
      {[60, 48, 70].map((width) => (
        <div className="admin-skeleton-row" key={width}>
          <span className="admin-skeleton" style={{ width: `${width}%` }} />
        </div>
      ))}
    </section>
  ),
};

/** The frame of every admin page: title, text, buttons, loading, errors, no connection. */
export function AdminPage({
  className = "",
  name,
  view,
  loaded,
  error,
  errorTitle,
  errorText,
  status: { denied, signedOut, paused },
  headingRef,
  onRetry,
}: AdminPageProps) {
  const details = errorDetails(error);
  const loadError = (
    <Message title={errorTitle}>
      <p>
        {paused
          ? text.noConnection
          : errorCodeOf(error) === "server_too_old"
            ? errorMessageOf(error, errorText)
            : errorText}
      </p>
      <Button onClick={onRetry}>{text.tryAgain}</Button>
      {details && (
        <details className="admin-muted">
          <summary>{text.details}</summary>
          <span className="admin-mono">{details}</span>
        </details>
      )}
    </Message>
  );
  const failed = Boolean(error) && !signedOut && !denied;
  const shown: AdminView =
    view ?? (failed && !loaded ? { title: name, hiddenTitle: true, body: loadError } : LOADING);

  return (
    <>
      {paused && !denied && (
        <div className="admin-band" role="status">
          <span id={PAUSED_ID}>
            {text.noConnection}
            {loaded && ` ${text.noConnectionText}`}
          </span>
          <Button variant="secondary" onClick={onRetry}>
            {text.tryAgain}
          </Button>
        </div>
      )}
      <div className={`admin-page ${className}`}>
        {shown.back && (
          <div>
            <LinkButton onClick={shown.back.onClick}>{shown.back.label}</LinkButton>
          </div>
        )}
        <div className={shown.hiddenTitle ? "admin-hidden" : "admin-head"} key="head">
          <div>
            <h1 ref={headingRef} tabIndex={-1}>
              {shown.title}
            </h1>
            {shown.lead && <p>{shown.lead}</p>}
          </div>
          {shown.actions && <div className="admin-actions">{shown.actions}</div>}
        </div>
        {loaded && failed && !paused && loadError}
        {shown.body}
      </div>
    </>
  );
}

/** In place of the area when its user is no longer an administrator. */
export function AdminDenied({
  headingRef,
  onProjects,
}: {
  headingRef: RefObject<HTMLHeadingElement | null>;
  onProjects: () => void;
}) {
  return (
    <div className="admin-page">
      <Message
        title={
          <h1 ref={headingRef} tabIndex={-1}>
            {text.deniedTitle}
          </h1>
        }
      >
        <p>{text.deniedText}</p>
        <Button variant="secondary" onClick={onProjects}>
          {text.toProjects}
        </Button>
      </Message>
    </div>
  );
}
