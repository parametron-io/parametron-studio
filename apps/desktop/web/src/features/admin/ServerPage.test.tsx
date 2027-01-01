import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/adminServer", () => ({
  adminServerGet: vi.fn(),
  adminServerStorageTest: vi.fn(),
  adminServerEmailTest: vi.fn(),
}));
vi.mock("../../lib/adminTasks", () => ({ adminTasksList: vi.fn() }));
vi.mock("../../lib/diagnostics", () => ({ reportFrontendError: vi.fn() }));

import { ToastHost } from "../../components/ToastHost";
import {
  adminServerEmailTest,
  adminServerGet,
  adminServerStorageTest,
  type AdminServer,
  type AdminServerTest,
} from "../../lib/adminServer";
import { adminTasksList, type TaskRun } from "../../lib/adminTasks";
import { reportFrontendError } from "../../lib/diagnostics";
import type { AuthConnectionRequest } from "../../lib/ipc";
import { catalogue } from "../../ui";
import { ServerPage } from "./ServerPage";
import { EMAIL_LINES, detailsText, runningFor, serverLines } from "./serverText";

const text = catalogue.adminServer;
const connection: AuthConnectionRequest = { baseUrl: "https://pdm.acme.example:8443" };
const NOW = new Date("2027-01-01T12:00:00Z");
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();
const GB = 1024 ** 3;

function server({
  storage,
  email,
  ...more
}: Partial<Omit<AdminServer, "storage" | "email">> & {
  storage?: Partial<AdminServer["storage"]>;
  email?: Partial<AdminServer["email"]>;
} = {}): AdminServer {
  return {
    version: "0.2.0",
    commit: "28dec77",
    builtAt: "2026-12-15T10:00:00Z",
    startedAt: ago(9 * 24 * 60 + 5),
    disk: { usedBytes: 286 * GB, totalBytes: 500 * GB },
    memory: { usedBytes: 1.2 * GB, totalBytes: 8 * GB },
    database: { status: "working", kind: "sqlite", sizeBytes: 48 * 1024 ** 2 },
    ...more,
    storage: {
      status: "working",
      kind: "s3",
      address: "https://s3.acme.example:9000",
      bucket: "secret-bucket",
      accessKeySet: true,
      usedBytes: 31 * GB,
      checkedAt: ago(2),
      ...storage,
    },
    email: {
      status: "working",
      host: "smtp.acme.example",
      port: 587,
      encryption: "starttls",
      from: "parametron@acme.example",
      passwordSet: true,
      lastSentAt: "2026-12-10T09:30:00Z",
      ...email,
    },
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const onForbidden = vi.fn();
const onOpenTasks = vi.fn();
const lastBackup = (lastRun?: TaskRun) =>
  vi.mocked(adminTasksList).mockResolvedValue({
    tasks: [{ id: "backup", running: false, lastRun }],
    timeZone: "UTC",
  });

function Harness({ at = connection, offline = false }: { at?: AuthConnectionRequest; offline?: boolean }) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  return (
    <>
      <ServerPage
        key={at.baseUrl}
        connection={at}
        authenticated
        isInstanceAdmin
        offline={offline}
        userEmail="elif@acme.example"
        studioVersion="0.2.0"
        headingRef={headingRef}
        onAnswer={() => undefined}
        onForbidden={onForbidden}
        onOpenTasks={onOpenTasks}
      />
      <ToastHost />
    </>
  );
}

const pass = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
const answers = (value: AdminServer) => vi.mocked(adminServerGet).mockResolvedValue(value);
async function open(value: AdminServer) {
  answers(value);
  const view = render(<Harness />);
  await pass();
  return view;
}
const box = (name: string) => within(screen.getByRole("region", { name }));
const button = (name: string) => screen.getByRole("button", { name });
const value = (region: string, label: string) =>
  box(region).getByText(label, { selector: "dt" }).nextElementSibling;
const sendTo = async (to?: string) => {
  fireEvent.click(button("Send test email"));
  if (to !== undefined) {
    fireEvent.change(screen.getByLabelText("To"), { target: { value: to } });
  }
  fireEvent.click(button("Send test"));
  await pass();
};
const writeText = vi.fn<(text: string) => Promise<void>>();
let hidden = false;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  vi.clearAllMocks();
  hidden = false;
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() =>
    hidden ? "hidden" : "visible",
  );
  writeText.mockResolvedValue();
  lastBackup({ startedAt: ago(5 * 60), finishedAt: ago(4 * 60), result: "ok" });
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("what the page shows", () => {
  it("has the lines of the design", async () => {
    await open(server());
    const lines = (name: string) =>
      box(name)
        .getAllByRole("term")
        .map((term) => `${term.textContent}: ${term.nextElementSibling?.textContent}`);
    expect(lines("File storage")).toEqual([
      "Status: Working",
      "Type: S3",
      "Address: https://s3.acme.example:9000",
      "Bucket: secret-bucket",
      "Access key: Set, hidden",
      "Used: 31 GB",
      "Last checked: 2 min ago",
    ]);
    expect(lines("Email").slice(0, 5)).toEqual([
      "Status: Working",
      "Mail server: smtp.acme.example:587",
      "Encryption: TLS",
      "Sender: parametron@acme.example",
      "Password: Set, hidden",
    ]);
    expect(value("Email", "Last sent")).toHaveTextContent(/^10 Dec 2026 \d\d:\d\d$/);
    expect(lines("Server")).toEqual([
      "Version: 0.2.0",
      "Build: 28dec77, 15 Dec 2026",
      "Studio: 0.2.0, matches",
      "Address: https://pdm.acme.example:8443",
      "Running for: 9 days",
      "Disk: 286 GB of 500 GB used",
      "Memory: 1.2 GB of 8 GB used",
    ]);
    expect(lines("Database")).toEqual(["Status: Working", "Type: SQLite", "Size: 48 MB",
      expect.stringMatching(/^Last backup: Today \d\d:00$/),
    ]);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows the last backup and opens the tasks", async () => {
    const run = { startedAt: ago(5 * 60), finishedAt: ago(4 * 60) };
    const tasks = deferred<Awaited<ReturnType<typeof adminTasksList>>>();
    vi.mocked(adminTasksList).mockReturnValueOnce(tasks.promise);
    await open(server());
    // The rest of the page does not wait for it.
    expect(value("Database", "Last backup")).toHaveTextContent(/^Loading$/);
    fireEvent.click(box("Database").getByRole("button", { name: "Open tasks" }));
    expect(onOpenTasks).toHaveBeenCalledOnce();
    tasks.resolve({ tasks: [{ id: "backup", running: false }], timeZone: "UTC" });
    await pass();
    expect(value("Database", "Last backup")).toHaveTextContent(/^Never$/);

    lastBackup({ ...run, result: "failed", error: "not_enough_space" });
    await pass(15_000);
    expect(value("Database", "Last backup")).toHaveTextContent(/^Today \d\d:00, failed$/);
  });

  it("works with a server that has no tasks yet", async () => {
    vi.mocked(adminTasksList).mockRejectedValue({ code: "server_too_old", message: "Too old." });
    await open(server());
    expect(value("Database", "Last backup")).toHaveTextContent(/^Unknown$/);
    expect(value("Database", "Size")).toHaveTextContent("48 MB");
    expect(screen.queryByText("Too old.")).not.toBeInTheDocument();
  });

  it("has no address, bucket or key for local storage", async () => {
    await open(
      server({
        storage: { kind: "local", address: undefined, bucket: undefined, accessKeySet: false, usedBytes: 0 },
      }),
    );
    expect(value("File storage", "Type")).toHaveTextContent("Folder on the server");
    expect(value("File storage", "Used")).toHaveTextContent("Empty");
    for (const label of ["Address", "Bucket", "Access key"]) {
      expect(box("File storage").queryByText(label)).not.toBeInTheDocument();
    }
  });

  it("says Unknown for what the server cannot read", async () => {
    await open({
      database: { status: "working" },
      storage: { status: "not_checked", kind: "s3" },
      email: { status: "unknown" },
    });
    expect(value("File storage", "Status")).toHaveTextContent("Not checked yet");
    expect(value("File storage", "Last checked")).toHaveTextContent("Never");
    expect(value("Email", "Last sent")).toHaveTextContent("Never");
    for (const [region, label] of [
      ["File storage", "Address"],
      ["File storage", "Bucket"],
      ["File storage", "Access key"],
      ["File storage", "Used"],
      ["Email", "Status"],
      ["Email", "Mail server"],
      ["Email", "Encryption"],
      ["Email", "Password"],
      ["Server", "Version"],
      ["Server", "Build"],
      ["Server", "Running for"],
      ["Server", "Disk"],
      ["Server", "Memory"],
      ["Database", "Type"],
      ["Database", "Size"],
    ]) {
      expect(value(region, label)).toHaveTextContent(/^Unknown$/);
    }
  });

  it("says when the versions do not fit, and when a secret is not set", async () => {
    await open(server({ version: "0.3.0", email: { passwordSet: false, encryption: "none" } }));
    expect(value("Server", "Studio")).toHaveTextContent("0.2.0, does not match the server");
    expect(value("Email", "Password")).toHaveTextContent("Not set");
    expect(value("Email", "Encryption")).toHaveTextContent("None");
  });

  it("offers the email lines without a secret when email is not set up", async () => {
    await open(server({ email: { status: "not_set_up", host: "", port: 0 } }));
    expect(screen.getByRole("heading", { name: "Email is not set up" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send test email" })).not.toBeInTheDocument();
    fireEvent.click(button("Copy the lines to add"));
    await pass();
    expect(writeText).toHaveBeenCalledExactlyOnceWith(EMAIL_LINES);
    expect(screen.getByText("Lines copied")).toBeInTheDocument();
    // The file name is the name of the secret: Docker Compose puts it there.
    expect(EMAIL_LINES).toBe(`      PDM_SMTP_HOST: "smtp.acme.example"
      PDM_SMTP_PORT: "587"
      PDM_SMTP_FROM: "parametron@acme.example"
      PDM_SMTP_USERNAME: "parametron"
      # Also switch on the secret pdm_smtp_password in this file, at both "secrets".
      PDM_SMTP_PASSWORD_FILE: "/run/secrets/pdm_smtp_password"
`);
  });

  it.each([
    [0.5, "Less than a minute"],
    [1, "1 minute"],
    [12, "12 minutes"],
    [60, "1 hour"],
    [47 * 60, "1 day"],
    [-3, "Less than a minute"],
  ])("tells how long the server runs (%s min)", (minutes, expected) => {
    expect(runningFor(ago(minutes), NOW)).toBe(expected);
  });
});

describe("what does not work", () => {
  const codes = (problems: object) => Object.entries(problems) as [string, { what: string; todo: string }][];

  it.each(codes(text.storageProblems))("explains %s of the storage", async (code, problem) => {
    await open(server({ storage: { status: "not_working", errorCode: code } }));
    const region = box("File storage");
    expect(value("File storage", "Status")).toHaveTextContent("Not working");
    expect(region.getByText(`${problem.what} ${problem.todo}`, { exact: false })).toBeVisible();
    expect(region.getByText(code)).not.toBeVisible();
  });

  it.each(codes(text.emailProblems))("explains %s of the email", async (code, problem) => {
    await open(server({ email: { status: "not_working", errorCode: code } }));
    const region = box("Email");
    expect(value("Email", "Status")).toHaveTextContent("Not working");
    expect(region.getByText(`${problem.what} ${problem.todo}`, { exact: false })).toBeVisible();
    expect(region.getByText(code)).not.toBeVisible();
  });

  it("has a sentence for a code that Studio does not know", async () => {
    await open(
      server({
        storage: { status: "not_working", errorCode: "storage_on_fire" },
        email: { status: "not_working", errorCode: "constructor" },
        database: { status: "not_working" },
      }),
    );
    expect(box("File storage").getByText(/^The file storage does not work\./)).toBeVisible();
    expect(box("File storage").getByText("storage_on_fire")).not.toBeVisible();
    expect(box("Email").getByText(/^Email does not work\./)).toBeVisible();
    expect(box("Database").getByText(/^The server cannot read its database\./)).toBeVisible();
  });
});

describe("the tests", () => {
  it("tests the storage once, says so while it runs, and shows the result in its place", async () => {
    await open(server({ storage: { status: "not_checked", checkedAt: undefined } }));
    const answer = deferred<AdminServerTest>();
    vi.mocked(adminServerStorageTest).mockReturnValue(answer.promise);
    const test = button("Test storage");
    test.focus();
    fireEvent.click(test);
    expect(box("File storage").getByRole("status")).toHaveTextContent("Testing…");
    expect(test).toHaveAttribute("aria-disabled", "true");
    expect(test).toHaveAccessibleDescription("Testing…");
    expect(test).toHaveFocus();
    fireEvent.click(test);
    // The server needs 29 seconds, and the page refreshes meanwhile.
    await pass(29_000);
    expect(box("File storage").getByRole("status")).toHaveTextContent("Testing…");
    expect(adminServerStorageTest).toHaveBeenCalledExactlyOnceWith(connection);
    answers(server({ storage: { checkedAt: new Date().toISOString() } }));
    answer.resolve({ ok: true, durationMs: 84 });
    await pass();
    expect(box("File storage").getByRole("status")).toHaveTextContent(
      "Storage works. Write, read and delete took 84 ms.",
    );
    expect(value("File storage", "Status")).toHaveTextContent("Working");
    expect(value("File storage", "Last checked")).toHaveTextContent("Just now");
    expect(test).not.toHaveAttribute("aria-disabled");
  });

  it.each([
    [0, "Storage works. Write, read and delete took less than 1 ms."],
    [undefined, "Storage works. A file was written, read and deleted."],
  ])("has words for a storage test that took %s ms", async (durationMs, expected) => {
    await open(server());
    vi.mocked(adminServerStorageTest).mockResolvedValue({ ok: true, durationMs });
    fireEvent.click(button("Test storage"));
    await pass();
    expect(box("File storage").getByRole("status")).toHaveTextContent(expected);
  });

  it.each([...Object.keys(text.storageProblems), "storage_on_fire"])(
    "shows %s of a storage test once",
    async (code) => {
      await open(server());
      vi.mocked(adminServerStorageTest).mockResolvedValue({ ok: false, errorCode: code });
      answers(server({ storage: { status: "not_working", errorCode: code } }));
      fireEvent.click(button("Test storage"));
      await pass();
      const known = Object.hasOwn(text.storageProblems, code) ? code : "unknown";
      const { what } = text.storageProblems[known as keyof typeof text.storageProblems];
      expect(box("File storage").getAllByText(what, { exact: false })).toHaveLength(1);
      expect(box("File storage").getByRole("status")).toHaveTextContent(what);
      expect(value("File storage", "Status")).toHaveTextContent("Not working");
      expect(reportFrontendError).toHaveBeenCalledWith("admin-storage-test", { code });
    },
  );

  it("sends the test email to the admin, or to another address", async () => {
    await open(server());
    vi.mocked(adminServerEmailTest).mockResolvedValue({ ok: true, durationMs: 300 });
    button("Send test email").focus();
    fireEvent.click(button("Send test email"));
    expect(screen.getByLabelText("To")).toHaveValue("elif@acme.example");
    expect(screen.getByLabelText("To")).toHaveFocus();
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "nobody" } });
    fireEvent.click(button("Send test"));
    expect(screen.getByText("Enter an email address.")).toBeVisible();
    expect(screen.getByLabelText("To")).toHaveFocus();
    expect(adminServerEmailTest).not.toHaveBeenCalled();
    answers(server({ email: { lastSentAt: new Date().toISOString() } }));
    fireEvent.change(screen.getByLabelText("To"), { target: { value: " mert@acme.example " } });
    fireEvent.click(button("Send test"));
    await pass();
    expect(adminServerEmailTest).toHaveBeenCalledExactlyOnceWith({
      connection,
      to: "mert@acme.example",
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(button("Send test email")).toHaveFocus();
    expect(box("Email").getByRole("status")).toHaveTextContent(
      "Sent to mert@acme.example. Check that it arrived.",
    );
    expect(value("Email", "Last sent")).toHaveTextContent("Just now");
  });

  it.each([...Object.keys(text.emailProblems), "smtp_new"])(
    "shows %s of an email test",
    async (code) => {
      await open(server());
      const rejected = code === "smtp_recipient_rejected";
      vi.mocked(adminServerEmailTest).mockResolvedValue({ ok: false, errorCode: code });
      if (!rejected) {
        answers(server({ email: { status: "not_working", errorCode: code } }));
      }
      await sendTo();
      const known = Object.hasOwn(text.emailProblems, code) ? code : "unknown";
      const { what, todo } = text.emailProblems[known as keyof typeof text.emailProblems];
      const result = box("Email").getByRole("status");
      expect(result).toHaveTextContent(what);
      expect(result).toHaveTextContent(todo);
      expect(within(result).getByText(code)).not.toBeVisible();
      expect(box("Email").getAllByText(what, { exact: false })).toHaveLength(1);
      expect(value("Email", "Status")).toHaveTextContent(rejected ? /^Working$/ : /^Not working$/);
      if (code !== "smtp_timeout" && code !== "smtp_data_failed") {
        expect(result).toHaveTextContent("No email was sent to elif@acme.example.");
      }
    },
  );

  it("keeps a refused address after the next refresh, next to a working mail server", async () => {
    await open(server());
    vi.mocked(adminServerEmailTest).mockResolvedValue({
      ok: false,
      errorCode: "smtp_recipient_rejected",
    });
    await sendTo("nobody@acme.example");
    await pass(16_000);
    expect(value("Email", "Status")).toHaveTextContent(/^Working$/);
    expect(box("Email").getByRole("status")).toHaveTextContent(
      "The mail server works, but it refused this address. No email was sent to nobody@acme.example. Check the address and send the test again.",
    );
  });

  it("drops a result that a later check of the server contradicts", async () => {
    await open(server());
    vi.mocked(adminServerStorageTest).mockResolvedValue({ ok: true, durationMs: 84 });
    fireEvent.click(button("Test storage"));
    await pass();
    answers(server({ storage: { status: "not_working", errorCode: "storage_full" } }));
    await pass(15_000);
    expect(screen.queryByText(/Storage works/)).not.toBeInTheDocument();
    expect(box("File storage").getByText(/The file storage is full/)).toBeVisible();
  });

  it.each([
    ["test_running", "A test is running already."],
    ["email_not_set_up", "Email is not set up on this server any more."],
    ["invalid_request", "The server does not accept this address."],
    ["internal_error", "The server had a problem."],
    ["request_timeout", "The server had a problem."],
    ["server_too_old", "The server had a problem."],
  ])("explains a test that the server refused with %s", async (code, message) => {
    await open(server());
    const refusal = { code, message: "the server had a problem", requestId: "req-1" };
    vi.mocked(adminServerEmailTest).mockRejectedValue(refusal);
    vi.mocked(adminServerStorageTest).mockRejectedValue(refusal);
    await sendTo();
    fireEvent.click(button("Test storage"));
    await pass();
    for (const region of ["Email", "File storage"]) {
      expect(box(region).getByRole("status")).toHaveTextContent(message);
      expect(box(region).getByText(`${code}, request req-1`)).not.toBeVisible();
      expect(value(region, "Status")).toHaveTextContent(/^Working$/);
    }
    expect(reportFrontendError).toHaveBeenCalledWith("admin-email-test", refusal);
    expect(JSON.stringify(vi.mocked(reportFrontendError).mock.calls)).not.toContain("elif@");
  });

  it("leaves the area when a test is forbidden", async () => {
    await open(server());
    vi.mocked(adminServerStorageTest).mockRejectedValue({ code: "forbidden", message: "" });
    fireEvent.click(button("Test storage"));
    await pass();
    expect(onForbidden).toHaveBeenCalled();
  });
});

describe("refreshing", () => {
  it("keeps the typed address and the focus, and stops while the window is hidden", async () => {
    await open(server());
    fireEvent.click(button("Send test email"));
    const field = screen.getByLabelText("To");
    fireEvent.change(field, { target: { value: "mert@ac" } });
    answers(server({ version: "0.2.1", email: { status: "not_working", errorCode: "smtp_timeout" } }));
    await pass(15_000);
    expect(value("Server", "Version")).toHaveTextContent("0.2.1");
    expect(screen.getByLabelText("To")).toBe(field);
    expect(field).toHaveValue("mert@ac");
    expect(field).toHaveFocus();
    const calls = vi.mocked(adminServerGet).mock.calls.length;
    hidden = true;
    fireEvent(document, new Event("visibilitychange"));
    await pass(60_000);
    expect(adminServerGet).toHaveBeenCalledTimes(calls);
  });

  it("drops an answer from before a test", async () => {
    await open(server());
    const late = deferred<AdminServer>();
    vi.mocked(adminServerGet).mockReturnValue(late.promise);
    await pass(15_000);
    vi.mocked(adminServerStorageTest).mockResolvedValue({ ok: false, errorCode: "storage_full" });
    answers(server({ storage: { status: "not_working", errorCode: "storage_full" } }));
    fireEvent.click(button("Test storage"));
    await pass();
    late.resolve(server());
    await pass();
    expect(value("File storage", "Status")).toHaveTextContent("Not working");
  });

  it("never shows an answer or a test result on another server", async () => {
    const view = await open(server());
    const late = deferred<AdminServer>();
    const test = deferred<AdminServerTest>();
    vi.mocked(adminServerGet).mockReturnValue(late.promise);
    vi.mocked(adminServerStorageTest).mockReturnValue(test.promise);
    fireEvent.click(button("Test storage"));
    await pass(15_000);
    answers(server({ version: "9.9.9" }));
    view.rerender(<Harness at={{ baseUrl: "https://other.example" }} />);
    await pass();
    late.resolve(server());
    test.resolve({ ok: true, durationMs: 84 });
    await pass();
    expect(value("Server", "Version")).toHaveTextContent("9.9.9");
    expect(screen.queryByText(/Storage works/)).not.toBeInTheDocument();
  });

  it("has loading, error, an old server and no connection", async () => {
    vi.mocked(adminServerGet).mockRejectedValue({ code: "internal_error", message: "x", requestId: "req-9" });
    const view = render(<Harness />);
    expect(screen.getByRole("img", { name: "Loading" })).toBeInTheDocument();
    await pass();
    expect(screen.getByText("This page could not be loaded")).toBeVisible();
    expect(screen.getByText("internal_error, request req-9")).not.toBeVisible();
    vi.mocked(adminServerGet).mockRejectedValue({
      code: "server_too_old",
      message: "This server is too old for this. Update it first.",
    });
    fireEvent.click(button("Try again"));
    await pass();
    expect(screen.getByText("This server is too old for this. Update it first.")).toBeVisible();
    answers(server());
    fireEvent.click(button("Try again"));
    await pass();
    view.rerender(<Harness offline />);
    for (const name of ["Test storage", "Send test email"]) {
      expect(button(name)).toHaveAttribute("aria-disabled", "true");
      expect(button(name)).toHaveAccessibleDescription(/No connection to the server/);
      fireEvent.click(button(name));
    }
    expect(adminServerStorageTest).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(button("Copy details")).not.toHaveAttribute("aria-disabled");
  });
});

describe("Copy details", () => {
  it("has the page as text, without addresses, bucket, host names and email addresses", async () => {
    lastBackup();
    await open(
      server({
        email: { status: "not_working", errorCode: "smtp_auth_failed", lastSentAt: undefined },
      }),
    );
    fireEvent.click(button("Copy details"));
    await pass();
    expect(screen.getByText("Details copied")).toBeInTheDocument();
    const copied = writeText.mock.calls[0][0];
    expect(copied).toBe(`Parametron server details

File storage
  Status: Working
  Type: S3
  Access key: Set, hidden
  Used: 31 GB
  Last checked: 2 min ago

Email
  Status: Not working (smtp_auth_failed)
  Encryption: TLS
  Password: Set, hidden
  Last sent: Never

Server
  Version: 0.2.0
  Build: 28dec77, 15 Dec 2026
  Studio: 0.2.0, matches
  Running for: 9 days
  Disk: 286 GB of 500 GB used
  Memory: 1.2 GB of 8 GB used

Database
  Status: Working
  Type: SQLite
  Size: 48 MB
  Last backup: Never
`);
    expect(copied).not.toMatch(/acme|secret-bucket|https?:|@/);
  });

  it("says that email is not set up", () => {
    const data = server({ email: { status: "not_set_up" } });
    const lines = serverLines(data, {
      studioVersion: "0.2.0",
      address: "https://x",
      lastBackup: "Never",
      now: NOW,
    });
    expect(detailsText(data, lines)).toContain("Email\n  Status: Not set up\n");
  });
});
