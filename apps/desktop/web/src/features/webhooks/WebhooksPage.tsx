import { useCallback, useState, type RefObject } from "react";

import {
  adminWebhookTest,
  adminWebhooksList,
  adminWebhookUpdate,
  type AdminWebhook,
  type WebhookDelivery,
} from "../../lib/adminWebhooks";
import type { AuthConnectionRequest } from "../../lib/ipc";
import { errorCodeOf } from "../../lib/requestStatus";
import { momentText } from "../../lib/runnerView";
import { showToast } from "../../lib/toast";
import { ErrorDetails, ErrorNote, catalogue } from "../../ui";
import { AdminPage, type AdminView } from "../admin/AdminPage";
import { ActionButton, Message } from "../admin/AdminParts";
import { adminPageStatus } from "../admin/adminStatus";
import { PAUSED_ID, fill } from "../admin/adminText";
import { useAdminData } from "../admin/useAdminData";
import { useRequest } from "../admin/useRequest";
import { WebhookDialog } from "./WebhookDialog";
import { deliveryFailure, eventsText, webhookProblemText } from "./webhookText";
import "./webhooks.css";

const text = catalogue.webhooks;
const PAGE_INTERVAL_MS = 15000;
const DOTS = { delivered: "", failed: "admin-dot-bad", waiting: "admin-dot-warn" };

function LastDelivery({ delivery }: { delivery?: WebhookDelivery }) {
  if (!delivery) {
    return <span className="admin-muted">{text.noneYet}</span>;
  }
  const failure = deliveryFailure(delivery);
  return (
    <>
      <span className="admin-status">
        <i className={`admin-dot ${DOTS[delivery.status]}`} aria-hidden="true" />
        {text.status[delivery.status]}
      </span>
      <div className="webhooks-small">
        {momentText(new Date(delivery.at), new Date())}
        {failure?.text && <div>{failure.text}</div>}
        <ErrorDetails details={failure?.details ?? ""} />
      </div>
    </>
  );
}

function WebhookRow({
  connection,
  webhook,
  paused,
  onChanged,
  onGone,
  onRefused,
  onEdit,
}: {
  connection: AuthConnectionRequest;
  webhook: AdminWebhook;
  paused: boolean;
  /** Something of it is different now. */
  onChanged: (changes: Partial<AdminWebhook>) => void;
  onGone: () => void;
  /** The server knows something that the list does not show yet. */
  onRefused: () => void;
  onEdit: () => void;
}) {
  const { id, name } = webhook;
  const turning = useRequest("admin-webhook-switch", webhookProblemText);
  const test = useRequest("admin-webhook-test", webhookProblemText);
  /** What the switch shows until the server has answered. */
  const [wanted, setWanted] = useState<boolean>();
  /** When the test was sent that has no answer yet. */
  const [sentAt, setSentAt] = useState<string>();
  const on = wanted ?? webhook.enabled;

  const refused = (problem: unknown) => {
    if (errorCodeOf(problem) === "not_found") {
      onGone();
      return true;
    }
    onRefused();
    return false;
  };

  const turn = () => {
    if (paused || turning.busy) {
      return;
    }
    const enabled = !on;
    setWanted(enabled);
    void turning.run(
      fill(enabled ? text.onFailed : text.offFailed, { name }),
      () => adminWebhookUpdate({ connection, webhookId: id, enabled }),
      (answer) => {
        setWanted(undefined);
        onChanged(answer);
        showToast(fill(answer.enabled ? text.isOn : text.isOff, { name }));
      },
      (problem) => {
        setWanted(undefined);
        return refused(problem);
      },
    );
  };

  const send = () => {
    setSentAt(new Date().toISOString());
    void test.run(
      fill(text.testFailed, { name }),
      () => adminWebhookTest({ connection, webhookId: id }),
      ({ error }) => {
        const delivered = error === undefined;
        setSentAt(undefined);
        onChanged({
          lastDelivery: {
            at: new Date().toISOString(),
            status: delivered ? "delivered" : "failed",
            error,
          },
        });
        showToast(fill(delivered ? text.delivered : text.notDelivered, { name }));
      },
      (problem) => {
        setSentAt(undefined);
        return refused(problem);
      },
    );
  };

  const errors = [turning.error, test.error].filter((error) => error !== undefined);
  return (
    <>
      <tr>
        <td>
          <b>{name}</b>
          <div className="admin-mono admin-muted webhooks-address">{webhook.url}</div>
        </td>
        <td>{eventsText(webhook.events)}</td>
        <td>
          <LastDelivery
            delivery={sentAt ? { at: sentAt, status: "waiting" } : webhook.lastDelivery}
          />
        </td>
        <td>
          <button
            type="button"
            className="admin-switch"
            role="switch"
            aria-checked={on}
            aria-label={fill(text.switchLabel, { name })}
            aria-busy={turning.busy || undefined}
            aria-disabled={paused || undefined}
            aria-describedby={paused ? PAUSED_ID : undefined}
            title={paused ? catalogue.admin.noConnection : undefined}
            onClick={turn}
          />
        </td>
        <td>
          <div className="admin-actions">
            <ActionButton
              variant="secondary"
              paused={paused}
              reason={
                sentAt ? fill(text.isSending, { name }) : on ? undefined : text.turnOnFirst
              }
              aria-label={`${sentAt ? text.sending : text.sendTest}: ${name}`}
              onClick={send}
            >
              {sentAt ? text.sending : text.sendTest}
            </ActionButton>
            <ActionButton
              variant="secondary"
              paused={paused}
              aria-label={`${text.edit}: ${name}`}
              onClick={onEdit}
            >
              {text.edit}
            </ActionButton>
          </div>
        </td>
      </tr>
      {errors.length > 0 && (
        <tr className="webhooks-error">
          <td colSpan={5}>
            {errors.map((error) => (
              <ErrorNote error={error} key={error.title} />
            ))}
          </td>
        </tr>
      )}
    </>
  );
}

/** Tells other programs what happens in every project. */
export function WebhooksPage({
  connection,
  authenticated,
  isInstanceAdmin,
  offline,
  headingRef,
  onAnswer,
  onForbidden,
}: {
  connection: AuthConnectionRequest;
  authenticated: boolean;
  isInstanceAdmin: boolean;
  /** Another request, or the computer, has no connection. */
  offline: boolean;
  headingRef: RefObject<HTMLHeadingElement | null>;
  /** The server answered. */
  onAnswer: () => void;
  /** The server says that the user is not an administrator. */
  onForbidden: () => void;
}) {
  const load = useCallback(() => adminWebhooksList(connection), [connection]);
  const { data, error, refresh, change } = useAdminData({
    load,
    enabled: authenticated && isInstanceAdmin,
    interval: PAGE_INTERVAL_MS,
    onAnswer,
    onForbidden,
  });
  /** The webhook as it was when the dialog opened. `null` for a new one. */
  const [editing, setEditing] = useState<{ webhook: AdminWebhook | null }>();
  const status = adminPageStatus({ authenticated, isInstanceAdmin, offline, error });
  const { paused } = status;

  const without = (id: number) => change((list) => list.filter((webhook) => webhook.id !== id));
  const close = () => setEditing(undefined);
  const saved = (answer: AdminWebhook) => {
    close();
    showToast(text.saved);
    change((list) =>
      [...list.filter(({ id }) => id !== answer.id), answer].sort((a, b) => a.id - b.id),
    );
    void refresh();
  };
  const deleted = (id: number) => {
    close();
    showToast(text.deleted);
    without(id);
    void refresh();
  };

  const newButton = (variant: "primary" | "secondary") => (
    <ActionButton
      variant={variant}
      paused={paused}
      onClick={() => setEditing({ webhook: null })}
    >
      {text.newWebhook}
    </ActionButton>
  );

  const viewOf = (webhooks: AdminWebhook[]): AdminView => ({
    title: text.title,
    lead: text.lead,
    actions: newButton("primary"),
    body:
      webhooks.length === 0 ? (
        <section className="admin-box">
          <Message title={text.emptyTitle}>
            <p>{text.emptyText}</p>
            {newButton("secondary")}
          </Message>
        </section>
      ) : (
        <section className="admin-box">
          <table className="admin-table admin-list webhooks-table">
            <thead>
              <tr>
                {Object.entries(text.columns).map(([key, label]) => (
                  <th scope="col" key={key}>
                    {label}
                  </th>
                ))}
                <th scope="col">
                  <span className="admin-hidden">{text.action}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {webhooks.map((webhook) => (
                <WebhookRow
                  key={webhook.id}
                  connection={connection}
                  webhook={webhook}
                  paused={paused}
                  onChanged={(changes) => {
                    change((list) =>
                      list.map((item) => (item.id === webhook.id ? { ...item, ...changes } : item)),
                    );
                    void refresh();
                  }}
                  onGone={() => {
                    showToast(fill(text.gone, { name: webhook.name }));
                    without(webhook.id);
                    void refresh();
                  }}
                  onRefused={() => void refresh()}
                  onEdit={() => setEditing({ webhook })}
                />
              ))}
            </tbody>
          </table>
        </section>
      ),
  });

  return (
    <>
      <AdminPage
        name={text.title}
        view={data && viewOf(data)}
        loaded={data !== null}
        error={error}
        errorTitle={text.errorTitle}
        errorText={text.errorText}
        status={status}
        headingRef={headingRef}
        onRetry={() => void refresh()}
      />
      {editing && !status.denied && (
        <WebhookDialog
          connection={connection}
          webhook={editing.webhook}
          paused={paused}
          onClose={close}
          onSaved={saved}
          onDeleted={deleted}
          onRefused={() => void refresh()}
        />
      )}
    </>
  );
}
