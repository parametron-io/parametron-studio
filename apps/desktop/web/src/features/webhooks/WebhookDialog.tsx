import { useId, useRef, useState, type FormEvent } from "react";

import {
  adminWebhookCreate,
  adminWebhookDelete,
  adminWebhookUpdate,
  type AdminWebhook,
  type WebhookChanges,
} from "../../lib/adminWebhooks";
import type { AuthConnectionRequest } from "../../lib/ipc";
import { errorCodeOf } from "../../lib/requestStatus";
import { ErrorNote, Input, catalogue } from "../../ui";
import { Ask } from "../adminProjects/ProjectDialogs";
import { ActionButton } from "../admin/AdminParts";
import { fill } from "../admin/adminText";
import { useRequest } from "../admin/useRequest";
import { Check } from "../users/UserParts";
import {
  EVENTS,
  checkWebhook,
  fieldErrorOf,
  webhookProblemText,
  type FieldErrors,
} from "./webhookText";

const text = catalogue.webhooks;
const NEW = { name: "", url: "", events: ["pr.opened"] };
const sameEvents = (a: string[], b: string[]) =>
  a.length === b.length && a.every((event) => b.includes(event));

/**
 * A new webhook, or one that changes. What is typed stays while the page
 * refreshes, and while the question before "Delete" is open.
 */
export function WebhookDialog({
  connection,
  webhook,
  paused,
  onClose,
  onSaved,
  onDeleted,
  onRefused,
}: {
  connection: AuthConnectionRequest;
  /** `null` for a new one. */
  webhook: AdminWebhook | null;
  paused: boolean;
  onClose: () => void;
  onSaved: (webhook: AdminWebhook) => void;
  onDeleted: (id: number) => void;
  /** The list may be old. */
  onRefused: () => void;
}) {
  const formId = useId();
  const eventsErrorId = useId();
  const nameRef = useRef<HTMLInputElement>(null);
  const urlRef = useRef<HTMLInputElement>(null);
  const eventsRef = useRef<HTMLFieldSetElement>(null);
  const secretRef = useRef<HTMLInputElement>(null);
  const before = webhook ?? NEW;
  const [name, setName] = useState(before.name);
  const [url, setUrl] = useState(before.url);
  const [events, setEvents] = useState(before.events);
  const [secret, setSecret] = useState("");
  const [removeSecret, setRemoveSecret] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [deleting, setDeleting] = useState(false);
  const saving = useRequest("admin-webhook-save", webhookProblemText);
  const removing = useRequest("admin-webhook-delete", webhookProblemText);

  const changes: WebhookChanges = {
    ...(name.trim() === before.name ? {} : { name: name.trim() }),
    ...(url.trim() === before.url ? {} : { url: url.trim() }),
    ...(sameEvents(events, before.events) ? {} : { events }),
    ...(removeSecret ? { removeSecret } : secret ? { secret } : {}),
  };
  const unchanged = webhook !== null && Object.keys(changes).length === 0;

  const show = (found: FieldErrors) => {
    setErrors(found);
    const first = found.name
      ? nameRef.current
      : found.url
        ? urlRef.current
        : found.events
          ? eventsRef.current?.querySelector("input")
          : secretRef.current;
    first?.focus();
  };
  const clear = (field: keyof FieldErrors) =>
    setErrors((previous) => ({ ...previous, [field]: undefined }));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (paused || saving.busy || unchanged) {
      return;
    }
    const found = checkWebhook({ name, url, events });
    if (Object.keys(found).length > 0) {
      show(found);
      return;
    }
    setErrors({});
    void saving.run(
      text.saveFailed,
      () =>
        webhook
          ? adminWebhookUpdate({ connection, webhookId: webhook.id, ...changes })
          : adminWebhookCreate({
              connection,
              name: name.trim(),
              url: url.trim(),
              events,
              ...(secret ? { secret } : {}),
            }),
      onSaved,
      (problem) => {
        const field = fieldErrorOf(problem);
        if (field) {
          show(field);
          return true;
        }
        onRefused();
        return false;
      },
    );
  };

  if (webhook && deleting) {
    return (
      <Ask
        key="delete"
        title={fill(text.deleteTitle, { name: webhook.name })}
        action={text.deleteWebhook}
        danger
        paused={paused}
        busy={removing.busy}
        onClose={() => setDeleting(false)}
        onAction={() =>
          void removing.run(
            text.deleteFailed,
            () => adminWebhookDelete({ connection, webhookId: webhook.id }),
            () => onDeleted(webhook.id),
            (problem) => {
              // Someone else deleted it first.
              const gone = errorCodeOf(problem) === "not_found";
              if (gone) {
                onDeleted(webhook.id);
              }
              return gone;
            },
          )
        }
      >
        <p>{text.deleteText}</p>
        {removing.error && <ErrorNote error={removing.error} />}
      </Ask>
    );
  }

  return (
    <Ask
      key="edit"
      title={webhook ? text.editTitle : text.newTitle}
      action={webhook ? text.save : text.add}
      form={formId}
      paused={paused}
      busy={saving.busy}
      reason={unchanged ? catalogue.admin.nothingChanged : undefined}
      focusCancel={false}
      extra={
        webhook && (
          <ActionButton
            variant="danger"
            paused={paused}
            disabled={saving.busy}
            onClick={() => setDeleting(true)}
          >
            {text.delete}
          </ActionButton>
        )
      }
      onClose={onClose}
    >
      <form id={formId} className="users-form" noValidate onSubmit={submit}>
        <Input
          ref={nameRef}
          label={text.name}
          value={name}
          maxLength={80}
          error={errors.name}
          autoComplete="off"
          onChange={(event) => {
            setName(event.target.value);
            clear("name");
          }}
        />
        <Input
          ref={urlRef}
          label={text.address}
          value={url}
          inputMode="url"
          hint={errors.url ? undefined : text.addressHint}
          error={errors.url}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => {
            setUrl(event.target.value);
            clear("url");
          }}
        />
        <fieldset
          ref={eventsRef}
          className="webhooks-events"
          aria-describedby={errors.events ? eventsErrorId : undefined}
        >
          <legend className="ui-field-label">{text.sendWhen}</legend>
          {EVENTS.map((event) => (
            <Check
              key={event}
              label={text.events[event]}
              checked={events.includes(event)}
              onChange={(checked) => {
                setEvents((previous) =>
                  checked ? [...previous, event] : previous.filter((item) => item !== event),
                );
                clear("events");
              }}
            />
          ))}
          {errors.events && (
            <p className="ui-field-error" id={eventsErrorId} role="alert">
              {errors.events}
            </p>
          )}
        </fieldset>
        <Input
          ref={secretRef}
          label={text.secret}
          type="password"
          value={secret}
          readOnly={removeSecret}
          hint={
            removeSecret
              ? text.secretGoes
              : webhook?.hasSecret
                ? text.secretKeep
                : text.secretHint
          }
          error={errors.secret}
          autoComplete="new-password"
          onChange={(event) => {
            setSecret(event.target.value);
            clear("secret");
          }}
        />
        {webhook?.hasSecret && (
          <Check
            label={text.removeSecret}
            checked={removeSecret}
            onChange={(checked) => {
              setRemoveSecret(checked);
              setSecret("");
              clear("secret");
            }}
          />
        )}
        {saving.error && <ErrorNote error={saving.error} />}
      </form>
    </Ask>
  );
}
