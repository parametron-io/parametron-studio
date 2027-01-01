import type { ReactNode } from "react";

import { sentence, type ErrorView } from "../lib/errors";
import { catalogue } from "./catalogue";

/** Code and request number of an error, closed until someone opens it. */
export function ErrorDetails({ details }: { details: string }) {
  return details ? (
    <details className="ui-error-details">
      <summary>{catalogue.errors.details}</summary>
      <span>{details}</span>
    </details>
  ) : null;
}

export interface ErrorMessageProps {
  message: string;
  title?: string;
  /** See `errorDetails`. */
  details?: string;
  children?: ReactNode;
}

export function ErrorMessage({
  message,
  title = catalogue.errors.defaultTitle,
  details = "",
  children,
}: ErrorMessageProps) {
  const text = sentence(message);
  return (
    <div className="ui-error" role="alert">
      <strong>{title}</strong>
      {text && text !== sentence(title) && <span>{text}</span>}
      {children}
      <ErrorDetails details={details} />
    </div>
  );
}

/** An error of a request, see `errorViewOf`. */
export function ErrorNote({ error, children }: { error: ErrorView; children?: ReactNode }) {
  return (
    <ErrorMessage title={error.title} message={error.message} details={error.details}>
      {children}
    </ErrorMessage>
  );
}
