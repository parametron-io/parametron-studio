import { invoke } from "./invoke";
import type { AuthConnectionRequest } from "./ipc";

export interface WebhookDelivery {
  at: string;
  status: "delivered" | "failed" | "waiting";
  /** Also while it waits for another try. */
  error?: string;
}

/** A webhook for every project. */
export interface AdminWebhook {
  id: number;
  name: string;
  url: string;
  events: string[];
  enabled: boolean;
  /** The secret itself never comes back. */
  hasSecret: boolean;
  lastDelivery?: WebhookDelivery;
}

export interface NewWebhook {
  name: string;
  url: string;
  events: string[];
  secret?: string;
}

/** What is missing stays as it is. */
export interface WebhookChanges extends Partial<NewWebhook> {
  /** Instead of `secret`. */
  removeSecret?: boolean;
  enabled?: boolean;
}

interface WebhookRequest {
  connection: AuthConnectionRequest;
  webhookId: number;
}

/** Rejects with `server_too_old` when the server does not know this. */
export async function adminWebhooksList(
  connection: AuthConnectionRequest,
): Promise<AdminWebhook[]> {
  return invoke<AdminWebhook[]>("admin_webhooks_list", { request: connection });
}

export async function adminWebhookCreate(
  request: { connection: AuthConnectionRequest } & NewWebhook,
): Promise<AdminWebhook> {
  return invoke<AdminWebhook>("admin_webhook_create", { request });
}

export async function adminWebhookUpdate(
  request: WebhookRequest & WebhookChanges,
): Promise<AdminWebhook> {
  return invoke<AdminWebhook>("admin_webhook_update", { request });
}

export async function adminWebhookDelete(request: WebhookRequest): Promise<void> {
  await invoke("admin_webhook_delete", { request });
}

/** Takes up to 20 seconds. Without `error` the message was delivered. */
export async function adminWebhookTest(request: WebhookRequest): Promise<{ error?: string }> {
  return invoke<{ error?: string }>("admin_webhook_test", { request });
}
