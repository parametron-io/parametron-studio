import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("../../lib/adminWebhooks", () => ({
  adminWebhooksList: vi.fn(),
  adminWebhookCreate: vi.fn(),
  adminWebhookUpdate: vi.fn(),
  adminWebhookDelete: vi.fn(),
  adminWebhookTest: vi.fn(),
}));
vi.mock("../../lib/diagnostics", () => ({ reportFrontendError: vi.fn() }));

import { ToastHost } from "../../components/ToastHost";
import {
  adminWebhookCreate,
  adminWebhookDelete,
  adminWebhookTest,
  adminWebhooksList,
  adminWebhookUpdate,
  type AdminWebhook,
} from "../../lib/adminWebhooks";
import type { AuthConnectionRequest } from "../../lib/ipc";
import { catalogue } from "../../ui";
import { WebhooksPage } from "./WebhooksPage";
import { eventsText, failureOf } from "./webhookText";

const text = catalogue.webhooks;
const connection: AuthConnectionRequest = { baseUrl: "https://pdm.acme.example" };
const at = (day: number, hour: number, minute = 0) =>
  new Date(2026, 11, day, hour, minute).toISOString();
const chat: AdminWebhook = {
  id: 1,
  name: "Team chat",
  url: "https://chat.acme.example/hooks/pdm",
  // The server sorts them by their code.
  events: ["pr.merged", "pr.opened"],
  enabled: true,
  hasSecret: true,
  lastDelivery: { at: at(31, 11, 52), status: "delivered" },
};
const erp: AdminWebhook = {
  id: 2,
  name: "ERP sync",
  url: "https://erp.acme.example/in",
  events: ["pr.merged"],
  enabled: true,
  hasSecret: false,
  lastDelivery: { at: at(30, 17, 21), status: "failed", error: "webhook returned status 500" },
};
const refusal = (code: string, details?: Record<string, string>) => ({
  code,
  message: "the server said no",
  ...(details && { details }),
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const get = vi.mocked(adminWebhooksList);
const create = vi.mocked(adminWebhookCreate);
const update = vi.mocked(adminWebhookUpdate);
const remove = vi.mocked(adminWebhookDelete);
const test = vi.mocked(adminWebhookTest);
const onForbidden = vi.fn();
const pass = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
const button = (name: string) => screen.getByRole("button", { name });
const toggle = (name: string) => screen.getByRole("switch", { name: `Webhook ${name} on` });
const press = async (element: HTMLElement) => {
  element.focus();
  fireEvent.click(element);
  await pass();
};
const click = (name: string) => press(button(name));
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const cells = (name: string) => {
  const row = screen.getByText(name, { selector: "b" }).closest("tr") as HTMLElement;
  return within(row)
    .getAllByRole("cell")
    .slice(0, 3)
    .map((cell) => cell.textContent);
};
let hidden = false;

function Page({
  at: server = connection,
  offline = false,
}: {
  at?: AuthConnectionRequest;
  offline?: boolean;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  return (
    <main>
      <WebhooksPage
        key={server.baseUrl}
        connection={server}
        authenticated
        isInstanceAdmin
        offline={offline}
        headingRef={headingRef}
        onAnswer={() => undefined}
        onForbidden={onForbidden}
      />
      <ToastHost />
    </main>
  );
}

async function open(answer = [chat, erp]) {
  get.mockResolvedValue(answer);
  const view = render(<Page />);
  await pass();
  return view;
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 11, 31, 14, 0) });
  vi.resetAllMocks();
  hidden = false;
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() =>
    hidden ? "hidden" : "visible",
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("lists name, address, events, the last delivery and whether it is on", async () => {
  await open([chat, erp, { ...erp, id: 3, name: "New one", enabled: false, lastDelivery: undefined }]);
  expect(screen.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual([
    "Name",
    "Sends",
    "Last delivery",
    "On",
    text.action,
  ]);
  expect(cells("Team chat")).toEqual([
    "Team chathttps://chat.acme.example/hooks/pdm",
    "Pull request opened, Pull request merged",
    "DeliveredToday 11:52",
  ]);
  expect(cells("ERP sync")[2]).toBe(
    "FailedYesterday 17:21The other side has a problem of its own.Detailsstatus 500",
  );
  expect(screen.getByText("status 500")).not.toBeVisible();
  expect(cells("New one")[2]).toBe("None yet");
  expect(toggle("Team chat")).toBeChecked();
  expect(toggle("New one")).not.toBeChecked();
  expect(button("Send test: New one")).toHaveAttribute("aria-disabled", "true");
  expect(button("Send test: New one")).toHaveAccessibleDescription("Turn it on first.");
  fireEvent.click(button("Send test: New one"));
  expect(test).not.toHaveBeenCalled();
  expect(eventsText(["moon.landed", "job.failed", "issue.opened"])).toBe(
    "Issue opened, Build failed, moon.landed",
  );
});

it("says when there is none, and where to begin", async () => {
  await open([]);
  expect(screen.getByRole("heading", { name: "No webhooks yet" })).toBeVisible();
  expect(screen.queryByRole("table")).not.toBeInTheDocument();
  const buttons = screen.getAllByRole("button", { name: "New webhook" });
  expect(buttons).toHaveLength(2);
  await press(buttons[1]);
  expect(screen.getByRole("dialog", { name: "New webhook" })).toBeVisible();
});

it.each([
  ["webhook_timeout: webhook request timed out", text.failures.webhook_timeout, "webhook_timeout"],
  ["webhook_connection_failed: x", "The other side could not be reached.", "webhook_connection_failed"],
  ["webhook_dns_failed: x", text.failures.webhook_dns_failed, "webhook_dns_failed"],
  ["webhook_tls_failed: x", text.failures.webhook_tls_failed, "webhook_tls_failed"],
  ["webhook_target_denied: x", text.failures.webhook_target_denied, "webhook_target_denied"],
  ["webhook_redirect_denied: x", text.failures.webhook_redirect_denied, "webhook_redirect_denied"],
  ["webhook_redirect_limit: x", text.failures.webhook_redirect_limit, "webhook_redirect_limit"],
  ["webhook_scheme_not_allowed: x", text.failures.webhook_scheme_not_allowed, "webhook_scheme_not_allowed"],
  ["webhook_url_invalid: x", text.failures.webhook_url_invalid, "webhook_url_invalid"],
  ["webhook configuration unavailable", text.failures.storage_failed, "storage_failed"],
  ["storage_failed: webhook configuration unavailable", text.failures.storage_failed, "storage_failed"],
  ["interrupted", "Interrupted when the server stopped.", "interrupted"],
  ["webhook returned status 401", text.answers.refused, "status 401"],
  ["webhook returned status 403", text.answers.refused, "status 403"],
  ["webhook returned status 404", text.answers.unknown, "status 404"],
  ["webhook returned status 410", text.answers.unknown, "status 410"],
  ["webhook returned status 429", text.answers.busy, "status 429"],
  ["webhook returned status 503", text.answers.broken, "status 503"],
  ["webhook returned status 400", text.answers.other, "status 400"],
  ["moon_too_far: x", "", "moon_too_far: x"],
])("puts %s into plain words", (error, sentence, details) => {
  expect(failureOf(error)).toEqual({ text: sentence, details });
});

it("says that a waiting message is tried again", async () => {
  await open([
    {
      ...erp,
      lastDelivery: { at: at(31, 13, 50), status: "waiting", error: "webhook_timeout: late" },
    },
    { ...chat, lastDelivery: { at: at(31, 13, 50), status: "waiting" } },
  ]);
  expect(cells("ERP sync")[2]).toBe(
    "WaitingToday 13:50The other side did not answer in time. The server tries again.Detailswebhook_timeout",
  );
  expect(cells("Team chat")[2]).toBe("WaitingToday 13:50");
});

it("sends a test, waits for the other side and shows what came out", async () => {
  await open();
  const answer = deferred<{ error?: string }>();
  test.mockReturnValue(answer.promise);
  await click("Send test: ERP sync");
  expect(test).toHaveBeenCalledExactlyOnceWith({ connection, webhookId: 2 });
  const sending = button("Sending: ERP sync");
  expect(sending).toHaveFocus();
  expect(sending).toHaveAccessibleDescription("A test for ERP sync is on its way.");
  expect(cells("ERP sync")[2]).toBe("WaitingJust now");
  fireEvent.click(sending);
  // The others work meanwhile, and a refresh changes nothing here.
  expect(button("Send test: Team chat")).not.toHaveAttribute("aria-disabled");
  await pass(18_000);
  expect(test).toHaveBeenCalledOnce();
  expect(button("Sending: ERP sync")).toHaveFocus();

  get.mockResolvedValue([
    chat,
    { ...erp, lastDelivery: { at: at(31, 14), status: "delivered" } },
  ]);
  answer.resolve({});
  await pass();
  expect(cells("ERP sync")[2]).toBe("DeliveredJust now");
  expect(screen.getByText("Test delivered to ERP sync")).toBeVisible();
  expect(button("Send test: ERP sync")).toHaveFocus();
});

it("says in plain words why a test failed", async () => {
  await open();
  const failed = {
    ...chat,
    lastDelivery: { at: at(31, 14), status: "failed", error: "webhook returned status 404" },
  } as const;
  get.mockResolvedValue([failed, erp]);
  test.mockResolvedValue({ error: "webhook returned status 404" });
  await click("Send test: Team chat");
  expect(cells("Team chat")[2]).toBe(
    "FailedJust nowThe other side does not know this address.Detailsstatus 404",
  );
  expect(screen.getByText("Test not delivered to Team chat")).toBeVisible();
});

it("drops a list from before the answer of a test", async () => {
  await open();
  const old = deferred<AdminWebhook[]>();
  const answer = deferred<{ error?: string }>();
  test.mockReturnValue(answer.promise);
  await click("Send test: ERP sync");
  get.mockReturnValueOnce(old.promise);
  await pass(15_000);
  const after = [chat, { ...erp, lastDelivery: { at: at(31, 14), status: "delivered" as const } }];
  get.mockResolvedValue(after);
  answer.resolve({});
  await pass();
  old.resolve([chat, erp]);
  await pass();
  expect(cells("ERP sync")[2]).toBe("DeliveredJust now");
});

it("turns a webhook off and on at once", async () => {
  await open();
  const answer = deferred<AdminWebhook>();
  update.mockReturnValueOnce(answer.promise);
  await press(toggle("Team chat"));
  expect(update).toHaveBeenCalledExactlyOnceWith({ connection, webhookId: 1, enabled: false });
  expect(toggle("Team chat")).not.toBeChecked();
  expect(button("Send test: Team chat")).toHaveAttribute("aria-disabled", "true");
  // A second press waits for the first answer, and the old list changes nothing.
  fireEvent.click(toggle("Team chat"));
  await pass(15_000);
  expect(update).toHaveBeenCalledOnce();
  expect(toggle("Team chat")).not.toBeChecked();

  // The waiting message is gone, so the last delivery can be an older one, or none.
  const off = { ...chat, enabled: false, lastDelivery: undefined };
  get.mockResolvedValue([off, erp]);
  answer.resolve(off);
  await pass();
  expect(screen.getByText("Team chat is off")).toBeVisible();
  expect(cells("Team chat")[2]).toBe("None yet");
  expect(toggle("Team chat")).toHaveFocus();

  update.mockResolvedValueOnce({ ...off, enabled: true });
  get.mockResolvedValue([{ ...off, enabled: true }, erp]);
  await press(toggle("Team chat"));
  expect(update).toHaveBeenLastCalledWith({ connection, webhookId: 1, enabled: true });
  expect(toggle("Team chat")).toBeChecked();
  expect(screen.getByText("Team chat is on")).toBeVisible();
});

it("puts the switch back and says why when it did not work", async () => {
  await open();
  const answer = deferred<AdminWebhook>();
  update.mockReturnValueOnce(answer.promise);
  await press(toggle("Team chat"));
  answer.reject(refusal("storage_failed"));
  await pass();
  expect(toggle("Team chat")).toBeChecked();
  expect(screen.getByText("Team chat could not be turned off")).toBeVisible();
  expect(screen.getByText(text.problems.storage_failed)).toBeVisible();
  expect(screen.getByText("storage_failed")).not.toBeVisible();
});

it("says that someone else turned it off before the test", async () => {
  await open();
  test.mockRejectedValue(refusal("webhook_disabled"));
  get.mockResolvedValue([{ ...chat, enabled: false }, erp]);
  await click("Send test: Team chat");
  expect(screen.getByText("The test for Team chat did not finish")).toBeVisible();
  expect(screen.getByText("This webhook is off. Turn it on first.")).toBeVisible();
  expect(toggle("Team chat")).not.toBeChecked();
});

it.each(["test", "switch"])("drops a webhook that is gone, after the %s", async (what) => {
  await open();
  get.mockResolvedValue([erp]);
  test.mockRejectedValue(refusal("not_found"));
  update.mockRejectedValue(refusal("not_found"));
  await press(what === "test" ? button("Send test: Team chat") : toggle("Team chat"));
  expect(screen.queryByText("Team chat", { selector: "b" })).not.toBeInTheDocument();
  expect(screen.getByText("Someone else deleted Team chat")).toBeVisible();
});

it("adds a webhook", async () => {
  await open([erp]);
  await click("New webhook");
  expect(screen.getByLabelText("Name")).toHaveFocus();
  expect(screen.getByLabelText("Pull request opened")).toBeChecked();
  expect(screen.getByLabelText("Secret")).toHaveAttribute("type", "password");
  expect(screen.getByText(text.secretHint)).toBeVisible();
  expect(screen.queryByLabelText("Remove the secret")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
  type("Name", " Builds ");
  type("Address", " https://ci.acme.example/in ");
  fireEvent.click(screen.getByLabelText("Pull request opened"));
  fireEvent.click(screen.getByLabelText("Build failed"));
  const added: AdminWebhook = {
    id: 9,
    name: "Builds",
    url: "https://ci.acme.example/in",
    events: ["job.failed"],
    enabled: true,
    hasSecret: false,
  };
  create.mockResolvedValue(added);
  get.mockResolvedValue([erp, added]);
  await click("Add webhook");
  expect(create).toHaveBeenCalledExactlyOnceWith({
    connection,
    name: "Builds",
    url: "https://ci.acme.example/in",
    events: ["job.failed"],
  });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByText("Webhook saved")).toBeVisible();
  expect(cells("Builds")[2]).toBe("None yet");
  expect(button("New webhook")).toHaveFocus();
});

it("sends a secret only to the server", async () => {
  await open([erp]);
  await click("New webhook");
  type("Name", "Chat");
  type("Address", "https://a.example");
  type("Secret", " with spaces ");
  create.mockResolvedValue({ ...chat, id: 9 });
  await click("Add webhook");
  expect(create.mock.calls[0][0].secret).toBe(" with spaces ");
  await click("New webhook");
  expect(screen.getByLabelText("Secret")).toHaveValue("");
});

it("shows every missing field and goes to the first one", async () => {
  await open([erp]);
  await click("New webhook");
  type("Address", "ftp://a.example");
  fireEvent.click(screen.getByLabelText("Pull request opened"));
  await click("Add webhook");
  expect(create).not.toHaveBeenCalled();
  expect(screen.getByLabelText("Name")).toHaveAccessibleDescription("Enter a name.");
  expect(screen.getByLabelText("Name")).toHaveFocus();
  expect(screen.getByLabelText("Address")).toHaveAccessibleDescription(text.addressMissing);
  expect(screen.getByRole("group", { name: "Send when" })).toHaveAccessibleDescription(
    "Choose at least one.",
  );
  type("Name", "a");
  expect(screen.queryByText("Enter a name.")).not.toBeInTheDocument();
  type("Address", "https://a.example");
  await click("Add webhook");
  expect(screen.getByLabelText("Pull request opened")).toHaveFocus();
});

it.each([
  ["invalid_request", { field: "name" }, "Name", text.nameInvalid],
  ["invalid_webhook_endpoint", { failure_code: "webhook_scheme_not_allowed" }, "Address", text.addressMissing],
  ["invalid_webhook_endpoint", { failure_code: "webhook_target_denied" }, "Address", text.addressDenied],
  ["invalid_webhook_endpoint", { failure_code: "webhook_url_invalid" }, "Address", text.addressInvalid],
  ["invalid_webhook_endpoint", { field: "secret" }, "Secret", text.secretLong],
  ["invalid_events", undefined, "Pull request opened", text.eventsMissing],
])("shows the refusal %s %o at its field", async (code, details, label, message) => {
  await open([erp]);
  await click("New webhook");
  type("Name", "Chat");
  type("Address", "http://10.0.0.1");
  create.mockRejectedValue(refusal(code, details));
  await click("Add webhook");
  expect(screen.getByRole("alert")).toHaveTextContent(message);
  expect(screen.getByLabelText(label)).toHaveFocus();
  expect(screen.getByLabelText("Address")).toHaveValue("http://10.0.0.1");
});

it.each([
  ["invalid_request", text.problems.invalid_request],
  ["storage_failed", text.problems.storage_failed],
  ["not_found", text.problems.not_found],
])("keeps the dialog when saving ends with %s", async (code, message) => {
  await open();
  await click("Edit: Team chat");
  type("Name", "Chat");
  update.mockRejectedValue(refusal(code));
  await click("Save webhook");
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByText("The webhook could not be saved")).toBeVisible();
  expect(dialog.getByText(message)).toBeVisible();
  expect(dialog.getByText(code)).not.toBeVisible();
  expect(dialog.getByLabelText("Name")).toHaveValue("Chat");
});

it("sends only what was changed, and never shows the secret", async () => {
  await open();
  await click("Edit: Team chat");
  expect(screen.getByLabelText("Name")).toHaveValue("Team chat");
  expect(screen.getByLabelText("Address")).toHaveValue(chat.url);
  expect(screen.getByLabelText("Secret")).toHaveValue("");
  expect(screen.getByLabelText("Secret")).toHaveAccessibleDescription(text.secretKeep);
  const save = button("Save webhook");
  expect(save).toHaveAttribute("aria-disabled", "true");
  expect(save).toHaveAccessibleDescription("Nothing has changed.");
  // The same events in another order are no change.
  fireEvent.click(screen.getByLabelText("Pull request merged"));
  fireEvent.click(screen.getByLabelText("Pull request merged"));
  expect(save).toHaveAttribute("aria-disabled", "true");

  type("Name", "Chat");
  update.mockResolvedValue({ ...chat, name: "Chat" });
  get.mockResolvedValue([{ ...chat, name: "Chat" }, erp]);
  await click("Save webhook");
  expect(update).toHaveBeenLastCalledWith({ connection, webhookId: 1, name: "Chat" });
  expect(screen.getByText("Webhook saved")).toBeVisible();

  await click("Edit: Chat");
  type("Secret", "new");
  await click("Save webhook");
  expect(update).toHaveBeenLastCalledWith({ connection, webhookId: 1, secret: "new" });
});

it("removes a secret, and only where there is one", async () => {
  await open();
  await click("Edit: ERP sync");
  expect(screen.queryByLabelText("Remove the secret")).not.toBeInTheDocument();
  await click("Cancel");
  await click("Edit: Team chat");
  type("Secret", "typed before");
  fireEvent.click(screen.getByLabelText("Remove the secret"));
  const secret = screen.getByLabelText("Secret");
  expect(secret).toHaveValue("");
  expect(secret).toHaveAttribute("readonly");
  expect(secret).toHaveAccessibleDescription(text.secretGoes);
  update.mockResolvedValue({ ...chat, hasSecret: false });
  await click("Save webhook");
  expect(update).toHaveBeenLastCalledWith({ connection, webhookId: 1, removeSecret: true });
});

it("asks before it deletes, and keeps what was typed", async () => {
  await open();
  await click("Edit: Team chat");
  type("Name", "Half typed");
  await click("Delete");
  expect(screen.getByRole("dialog", { name: "Delete Team chat?" })).toBeVisible();
  expect(button("Cancel")).toHaveFocus();
  expect(remove).not.toHaveBeenCalled();
  await click("Cancel");
  expect(screen.getByLabelText("Name")).toHaveValue("Half typed");

  await click("Delete");
  remove.mockRejectedValueOnce(refusal("storage_failed"));
  await click("Delete webhook");
  expect(screen.getByText("The webhook could not be deleted")).toBeVisible();
  remove.mockResolvedValueOnce();
  get.mockResolvedValue([erp]);
  await click("Delete webhook");
  expect(remove).toHaveBeenLastCalledWith({ connection, webhookId: 1 });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByText("Webhook deleted")).toBeVisible();
  expect(screen.queryByText("Team chat", { selector: "b" })).not.toBeInTheDocument();
});

it("counts a webhook that someone else deleted as deleted", async () => {
  await open();
  await click("Edit: Team chat");
  await click("Delete");
  remove.mockRejectedValue(refusal("not_found"));
  get.mockResolvedValue([erp]);
  await click("Delete webhook");
  expect(screen.getByText("Webhook deleted")).toBeVisible();
});

it("keeps dialog, text and focus while the page refreshes", async () => {
  await open();
  await click("Edit: Team chat");
  type("Name", "Half typed");
  screen.getByLabelText("Address").focus();
  const before = get.mock.calls.length;
  // Someone else even deletes it meanwhile.
  get.mockResolvedValue([erp]);
  await pass(15_000);
  expect(get.mock.calls.length).toBe(before + 1);
  expect(screen.getByLabelText("Name")).toHaveValue("Half typed");
  expect(screen.getByLabelText("Address")).toHaveFocus();

  hidden = true;
  fireEvent(document, new Event("visibilitychange"));
  await pass(60_000);
  expect(get.mock.calls.length).toBe(before + 1);
});

it("never shows an answer of another server", async () => {
  const late = deferred<AdminWebhook[]>();
  get.mockReturnValueOnce(late.promise);
  const view = render(<Page />);
  await pass();
  get.mockResolvedValue([erp]);
  view.rerender(<Page at={{ baseUrl: "https://other.example" }} />);
  await pass();
  late.resolve([chat]);
  await pass();
  expect(screen.queryByText("Team chat", { selector: "b" })).not.toBeInTheDocument();
  expect(cells("ERP sync")).toHaveLength(3);
});

it("shows loading, an error and an old server", async () => {
  const first = deferred<AdminWebhook[]>();
  get.mockReturnValueOnce(first.promise);
  const view = render(<Page />);
  await pass();
  expect(screen.getByRole("region", { name: "Loading" })).toHaveAttribute("aria-busy", "true");
  first.reject(refusal("storage_failed"));
  await pass();
  expect(screen.getByText(text.errorTitle)).toBeVisible();
  expect(screen.getByText(text.errorText)).toBeVisible();
  view.unmount();
  get.mockRejectedValue({
    code: "server_too_old",
    message: "This server is too old for this. Update it first.",
  });
  render(<Page />);
  await pass();
  expect(screen.getByText("This server is too old for this. Update it first.")).toBeVisible();
});

it("pauses every change without a connection", async () => {
  const view = await open();
  view.rerender(<Page offline />);
  for (const control of [
    toggle("Team chat"),
    button("New webhook"),
    button("Send test: Team chat"),
    button("Edit: Team chat"),
  ]) {
    expect(control).toHaveAttribute("aria-disabled", "true");
    expect(control).toHaveAccessibleDescription(/No connection to the server/);
    fireEvent.click(control);
  }
  await pass();
  expect(update).not.toHaveBeenCalled();
  expect(test).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("tells the app when the user is no longer an admin", async () => {
  await open();
  get.mockRejectedValue(refusal("forbidden"));
  await pass(15_000);
  expect(onForbidden).toHaveBeenCalled();
});
