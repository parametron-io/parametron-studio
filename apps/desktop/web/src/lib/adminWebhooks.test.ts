import { expect, it, vi } from "vitest";

vi.mock("./invoke", () => ({ invoke: vi.fn() }));

import {
  adminWebhookCreate,
  adminWebhookDelete,
  adminWebhookTest,
  adminWebhooksList,
  adminWebhookUpdate,
} from "./adminWebhooks";
import { invoke } from "./invoke";

it("sends every request as it was given", async () => {
  const connection = { baseUrl: "https://pdm.example.test" };
  const one = { connection, webhookId: 4 };
  const webhook = { name: "Chat", url: "https://chat.example", events: ["pr.opened"] };
  await adminWebhooksList(connection);
  expect(invoke).toHaveBeenLastCalledWith("admin_webhooks_list", { request: connection });
  await adminWebhookCreate({ connection, ...webhook });
  expect(invoke).toHaveBeenLastCalledWith("admin_webhook_create", {
    request: { connection, ...webhook },
  });
  await adminWebhookUpdate({ ...one, removeSecret: true });
  expect(invoke).toHaveBeenLastCalledWith("admin_webhook_update", {
    request: { ...one, removeSecret: true },
  });
  await adminWebhookDelete(one);
  expect(invoke).toHaveBeenLastCalledWith("admin_webhook_delete", { request: one });
  await adminWebhookTest(one);
  expect(invoke).toHaveBeenLastCalledWith("admin_webhook_test", { request: one });
});
