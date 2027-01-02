import type { AdminWebhook, WebhookDelivery } from "../../lib/adminWebhooks";
import { detailsOf, errorCodeOf } from "../../lib/requestStatus";
import { catalogue } from "../../ui";
import { fill } from "../admin/adminText";

const text = catalogue.webhooks;

export type WebhookEvent = keyof typeof text.events;
export const EVENTS = Object.keys(text.events) as WebhookEvent[];

/** In the order of the page. Events of a newer server come last, by their code. */
export function eventsText(events: string[]): string {
  const known = EVENTS.filter((event) => events.includes(event)).map((event) => text.events[event]);
  const others = events.filter((event) => !Object.hasOwn(text.events, event));
  return [...known, ...others].join(", ");
}

export interface Failure {
  /** Empty when Studio has no sentence for it. */
  text: string;
  /** For "Details". */
  details: string;
}

const failures: Record<string, string> = text.failures;

function answerText(status: number): string {
  if (status === 401 || status === 403) return text.answers.refused;
  if (status === 404 || status === 410) return text.answers.unknown;
  if (status === 429) return text.answers.busy;
  return status >= 500 ? text.answers.broken : text.answers.other;
}

/**
 * The server writes "code: message", "interrupted", or "webhook returned status
 * 500" when the other side did answer.
 */
export function failureOf(error: string): Failure {
  const status = /^webhook returned status (\d+)$/.exec(error)?.[1];
  if (status) {
    return { text: answerText(Number(status)), details: fill(text.statusCode, { status }) };
  }
  const code = error === "webhook configuration unavailable" ? "storage_failed" : error.split(":")[0];
  return Object.hasOwn(failures, code)
    ? { text: failures[code], details: code }
    : { text: "", details: error };
}

/** Why the last message did not arrive. `null` when nothing went wrong. */
export function deliveryFailure({ status, error }: WebhookDelivery): Failure | null {
  if (status === "delivered" || !error) {
    return null;
  }
  const failure = failureOf(error);
  return status === "waiting" && failure.text
    ? { ...failure, text: fill(text.again, { failure: failure.text }) }
    : failure;
}

const problems: Record<string, string> = text.problems;

export function webhookProblemText(code: string): string | null {
  return Object.hasOwn(problems, code) ? problems[code] : null;
}

export interface FieldErrors {
  name?: string;
  url?: string;
  events?: string;
  secret?: string;
}

/** Whether the server sends to it is for the server to say. */
export function checkWebhook({
  name,
  url,
  events,
}: Pick<AdminWebhook, "name" | "url" | "events">): FieldErrors {
  return {
    ...(name.trim() ? {} : { name: text.nameMissing }),
    ...(/^https?:\/\/[^\s/]+/i.test(url.trim()) ? {} : { url: text.addressMissing }),
    ...(events.length > 0 ? {} : { events: text.eventsMissing }),
  };
}

/** Text next to a field for what the server refused, `null` for other errors. */
export function fieldErrorOf(error: unknown): FieldErrors | null {
  const { field, failure_code: reason } = detailsOf(error);
  switch (errorCodeOf(error)) {
    case "invalid_events":
      return { events: text.eventsMissing };
    case "invalid_request":
      return field === "name" ? { name: text.nameInvalid } : null;
    case "invalid_webhook_endpoint":
      if (field === "secret") {
        return { secret: text.secretLong };
      }
      return {
        url:
          reason === "webhook_scheme_not_allowed"
            ? text.addressMissing
            : reason === "webhook_target_denied"
              ? text.addressDenied
              : text.addressInvalid,
      };
    default:
      return null;
  }
}
