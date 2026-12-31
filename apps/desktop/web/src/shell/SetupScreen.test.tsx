import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/setup", () => ({
  setupStatus: vi.fn(),
  setupVerify: vi.fn(),
  setupComplete: vi.fn(),
}));
vi.mock("../lib/ipc", () => ({ authLogin: vi.fn() }));
vi.mock("../lib/diagnostics", () => ({ reportFrontendError: vi.fn() }));
vi.mock("../lib/toast", () => ({ showToast: vi.fn() }));
vi.mock("../lib/serverSetup", async (original) => ({
  ...(await original<typeof import("../lib/serverSetup")>()),
  readLogo: vi.fn(),
}));

import { reportFrontendError } from "../lib/diagnostics";
import { authLogin, type AuthStatusResponse } from "../lib/ipc";
import { readLogo } from "../lib/serverSetup";
import { setupComplete, setupStatus, setupVerify } from "../lib/setup";
import { showToast } from "../lib/toast";
import { SetupScreen } from "./SetupScreen";

const connection = { baseUrl: "https://pdm.acme.example", allowInsecureHttp: false };
const status = { authenticated: true, baseUrl: connection.baseUrl } as AuthStatusResponse;
const checks = { database: "ok", storage: "ok", email: "not_configured" } as const;
const onBack = vi.fn();
const onSignedIn = vi.fn();
const onGoToSignIn = vi.fn();
const PASSWORD = "example-pass";
const CODE_WRONG =
  "This is not the code of this server. If it was restarted, look for the newest code.";
const NOT_ACCEPTED =
  "The server did not accept the request. Look at the server log for the reason, then try again.";

const heading = (name: string) => screen.findByRole("heading", { level: 1, name });
const field = (label: string) => screen.getByLabelText(label);
const type = (label: string, value: string) =>
  fireEvent.change(field(label), { target: { value } });
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const error = (code: string, details?: object) => ({ code, message: "secret text", details });

function open(props: Partial<Parameters<typeof SetupScreen>[0]> = {}) {
  return render(
    <SetupScreen
      connection={connection}
      onBack={onBack}
      onSignedIn={onSignedIn}
      onGoToSignIn={onGoToSignIn}
      {...props}
    />,
  );
}

async function enterCode() {
  type("Setup code", "k7qf2m9x");
  click("Continue");
  await heading("Tell us about your company");
}

function fillAdministrator() {
  type("Username", "elif.kaya");
  type("Email", "elif@acme.example");
  type("Password", PASSWORD);
  type("Password again", PASSWORD);
}

async function openReview() {
  open();
  await enterCode();
  type("Company name", "Acme Machinery");
  click("Continue");
  fillAdministrator();
  click("Continue");
  fireEvent.click(screen.getByRole("radio", { name: /We are a team/ }));
  click("Continue");
  await heading("Check and finish");
}

function expectEntriesKept() {
  expect(screen.getByText("Acme Machinery")).toBeVisible();
  expect(screen.getByText("elif.kaya")).toBeVisible();
  expect(screen.getByText("One other person approves each change.")).toBeVisible();
}

describe("SetupScreen", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(setupVerify).mockResolvedValue(checks);
    vi.mocked(setupComplete).mockResolvedValue(status);
    vi.mocked(authLogin).mockResolvedValue(status);
  });
  afterEach(() => {
    vi.useRealTimers();
    // No error, event or diagnostics entry holds a secret.
    expect(JSON.stringify(vi.mocked(showToast).mock.calls)).not.toMatch(/K7QF|example-pass/i);
  });

  it("sends everything once, also for two quick clicks", async () => {
    vi.mocked(readLogo).mockResolvedValue({ logo: "data:image/png;base64,QUJD" });
    const { container } = open();
    expect(screen.getByText(/Setting up pdm.acme.example/)).toBeVisible();
    expect(field("Setup code")).toHaveFocus();
    await enterCode();
    expect(vi.mocked(setupVerify).mock.calls).toEqual([[{ connection, code: "K7QF-2M9X" }]]);
    await waitFor(() => expect(field("Company name")).toHaveFocus());
    type("Company name", "  Acme   Machinery ");
    fireEvent.change(field("Time zone"), { target: { value: "Asia/Tokyo" } });
    fireEvent.change(container.querySelector('input[type="file"]')!, {
      target: { files: [new File(["x"], "logo.png", { type: "image/png" })] },
    });
    await screen.findByRole("button", { name: "Remove" });
    click("Continue");
    expect(field("Username")).toHaveFocus();
    fillAdministrator();
    click("Continue");
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
    expect(screen.getAllByRole("radio").every((r) => !(r as HTMLInputElement).checked)).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: /I work alone/ }));
    click("Continue");
    expect(setupComplete).not.toHaveBeenCalled();
    const finish = screen.getByRole("button", { name: "Finish setup" });
    act(() => {
      finish.click();
      finish.click();
    });
    await waitFor(() => expect(onSignedIn).toHaveBeenCalledWith(status));
    expect(vi.mocked(setupComplete).mock.calls).toEqual([
      [
        {
          connection,
          code: "K7QF-2M9X",
          company: { name: "Acme Machinery", timeZone: "Asia/Tokyo", logoBase64: "QUJD" },
          administrator: {
            username: "elif.kaya",
            email: "elif@acme.example",
            password: PASSWORD,
          },
          approvals: 0,
        },
      ],
    ]);
  });

  it("explains missing and wrong entries before it goes on", async () => {
    open();
    type("Setup code", "k7qf");
    click("Continue");
    expect(screen.getByRole("alert")).toHaveTextContent("The code has 8 letters and numbers.");
    expect(field("Setup code")).toHaveFocus();
    expect(setupVerify).not.toHaveBeenCalled();
    await enterCode();
    click("Continue");
    expect(screen.getByRole("alert")).toHaveTextContent("Enter the name of your company.");
    type("Company name", "Acme");
    click("Continue");

    type("Username", "ADMIN");
    type("Password", "short");
    click("Continue");
    expect(screen.getAllByRole("alert").map((alert) => alert.textContent)).toEqual([
      "The server uses this name itself. Choose your own, for example your first name.",
      "Enter an email address like name@company.com.",
      "Use at least 8 characters.",
    ]);
    expect(field("Username")).toHaveFocus();
    fillAdministrator();
    type("Password", "a".repeat(257));
    click("Continue");
    expect(screen.getByRole("alert")).toHaveTextContent("Use at most 256 characters.");
    type("Password", "other-pass");
    click("Continue");
    expect(screen.getByRole("alert")).toHaveTextContent("The two passwords are different.");
    expect(field("Password")).toHaveAttribute("type", "password");
    fireEvent.click(screen.getByRole("checkbox", { name: "Show password" }));
    expect(field("Password")).toHaveAttribute("type", "text");
    type("Password", PASSWORD);
    click("Continue");

    click("Continue");
    expect(screen.getByRole("alert")).toHaveTextContent("Choose one to continue.");
    expect(screen.getByRole("radio", { name: /I work alone/ })).toHaveFocus();
  });

  it("keeps everything with Back and leaves from the first step", async () => {
    await openReview();
    click("Back");
    expect(screen.getByRole("radio", { name: /We are a team/ })).toBeChecked();
    click("Back");
    expect(field("Password again")).toHaveValue(PASSWORD);
    click("Back");
    expect(field("Company name")).toHaveValue("Acme Machinery");
    click("Back");
    expect(field("Setup code")).toHaveValue("K7QF-2M9X");
    click("Back");
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(onBack.mock.calls)).toContain("elif.kaya");
    expect(JSON.stringify(onBack.mock.calls)).not.toMatch(/K7QF|example-pass/);
  });

  it("comes back to the last step after Change", async () => {
    await openReview();
    for (const [change, title] of [
      ["Change Company", "Tell us about your company"],
      ["Change Administrator", "Create the first administrator"],
      ["Change Approvals", "How do you work?"],
    ]) {
      click(change);
      await heading(title);
      click("Continue");
      await heading("Check and finish");
    }
  });

  it("shows a broken storage and still finishes", async () => {
    vi.mocked(setupVerify).mockResolvedValue({ ...checks, storage: "error" });
    await openReview();
    const server = screen.getByRole("region", { name: "This server" });
    expect(within(server).getByText("Not working")).toBeVisible();
    expect(within(server).getByText(/cannot write to its S3 storage/)).toBeVisible();
    expect(within(server).getByText("Not set up")).toBeVisible();
    click("Finish setup");
    await waitFor(() => expect(onSignedIn).toHaveBeenCalled());
  });

  it("refuses a wrong picture and keeps the last one", async () => {
    const { container } = open();
    await enterCode();
    const choose = () =>
      fireEvent.change(container.querySelector('input[type="file"]')!, {
        target: { files: [new File(["x"], "logo.png", { type: "image/png" })] },
      });
    vi.mocked(readLogo).mockResolvedValue({ problem: "file" });
    choose();
    expect(await screen.findByText("Choose a PNG or JPG up to 1 MB.")).toBeVisible();
    vi.mocked(readLogo).mockResolvedValue({ problem: "pixels" });
    choose();
    expect(
      await screen.findByText("Choose a picture of at most 4096 x 4096 pixels."),
    ).toBeVisible();
    vi.mocked(readLogo).mockResolvedValue({ logo: "data:image/png;base64,QUJD" });
    choose();
    fireEvent.click(await screen.findByRole("button", { name: "Remove" }));
    expect(container.querySelector(".studio-auth-logo img")).toBeNull();
    expect(screen.getByRole("button", { name: "Choose a picture" })).toHaveFocus();
  });

  it("copies the command", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    open();
    click("Copy command");
    await waitFor(() => expect(showToast).toHaveBeenCalledWith("Command copied"));
    expect(writeText).toHaveBeenCalledWith("docker compose logs parametron-pdm");
    vi.unstubAllGlobals();
  });

  describe("answers to the code", () => {
    function sendCode(answer: object) {
      vi.mocked(setupVerify).mockRejectedValue(answer);
      open();
      type("Setup code", "k7qf2m9x");
      click("Continue");
    }

    it("says that the code is wrong", async () => {
      sendCode(error("invalid_setup_code"));
      expect(await screen.findByText(CODE_WRONG)).toBeVisible();
      await waitFor(() => expect(field("Setup code")).toHaveFocus());
      expect(field("Setup code")).toHaveValue("K7QF-2M9X");
    });

    it("waits as long as the server says", async () => {
      vi.useFakeTimers();
      sendCode(error("setup_code_locked", { retry_after_seconds: 42 }));
      await act(async () => vi.advanceTimersByTimeAsync(0));
      expect(screen.getByRole("alert")).toHaveTextContent("Too many wrong codes");
      expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
      await act(async () => vi.advanceTimersByTimeAsync(41_900));
      expect(screen.queryByLabelText("Setup code")).toBeNull();
      await act(async () => vi.advanceTimersByTimeAsync(200));
      expect(field("Setup code")).toHaveFocus();
      expect(field("Setup code")).toHaveValue("");
    });

    it("says that the server is already set up", async () => {
      sendCode(error("setup_already_done"));
      await heading("This server is already set up");
      click("Go to sign in");
      expect(onGoToSignIn).toHaveBeenCalled();
    });

    it.each([
      ["connect_failed", "No answer from pdm.acme.example"],
      ["storage_failed", "Setup did not finish"],
    ])("explains %s and stays", async (code, title) => {
      sendCode(error(code));
      expect(await screen.findByText(title)).toBeVisible();
      expect(field("Setup code")).toHaveValue("K7QF-2M9X");
    });
  });

  describe("answers to Finish setup", () => {
    async function finishWith(answer: object) {
      await openReview();
      vi.mocked(setupComplete).mockRejectedValueOnce(answer);
      click("Finish setup");
    }

    it("asks for a new code and comes back with the other entries", async () => {
      await finishWith(error("invalid_setup_code"));
      await heading("This server is new");
      expect(screen.getByText(CODE_WRONG)).toBeVisible();
      type("Setup code", "ABCD2345");
      click("Continue");
      await heading("Check and finish");
      expectEntriesKept();
      click("Finish setup");
      await waitFor(() => expect(onSignedIn).toHaveBeenCalled());
      expect(vi.mocked(setupComplete).mock.lastCall?.[0].code).toBe("ABCD-2345");
    });

    it("shows the lock in the first step", async () => {
      await finishWith(error("setup_code_locked", { retry_after_seconds: 1 }));
      await heading("This server is new");
      expect(screen.getByText("Too many wrong codes")).toBeVisible();
      await waitFor(() => expect(field("Setup code")).toHaveFocus(), { timeout: 2000 });
      type("Setup code", "k7qf2m9x");
      click("Continue");
      await heading("Check and finish");
      expectEntriesKept();
    });

    it("says that someone else was faster", async () => {
      await finishWith(error("setup_already_done"));
      await heading("This server is already set up");
      expect(authLogin).not.toHaveBeenCalled();
    });

    it.each([
      ["company.name", "Company name", "Enter the name of your company."],
      [
        "company.time_zone",
        "Time zone",
        "The server does not know this time zone. Choose another one.",
      ],
      ["company.logo_base64", "", "Choose a PNG or JPG up to 1 MB."],
      ["administrator.username", "Username", "Use letters, numbers, dots and dashes only."],
      ["administrator.email", "Email", "Enter an email address like name@company.com."],
      ["administrator.password", "Password", "Use at least 8 characters."],
      ["approvals", "", "Choose one to continue."],
    ])("opens the step of %s", async (name, label, message) => {
      await finishWith(error("invalid_request", { field: name }));
      expect(await screen.findByText(message)).toBeVisible();
      if (label) {
        await waitFor(() => expect(field(label)).toHaveFocus());
      }
      click("Continue");
      await heading("Check and finish");
      expectEntriesKept();
    });

    it.each([
      ["administrator.username", "Username"],
      ["administrator.email", "Email"],
    ])("says that the %s is used", async (name, label) => {
      await finishWith(error("user_exists", { field: name }));
      expect(
        await screen.findByText("A user with this username or email already exists."),
      ).toBeVisible();
      await waitFor(() => expect(field(label)).toHaveFocus());
    });

    it.each([error("invalid_request"), error("internal_error"), error("user_exists", { field: "x" })])(
      "stays for %j",
      async (answer) => {
        await finishWith(answer);
        expect(await screen.findByText("Setup did not finish")).toBeVisible();
        expect(screen.getByText(NOT_ACCEPTED)).toBeVisible();
        expect(screen.queryByText("secret text")).toBeNull();
        expectEntriesKept();
        await waitFor(() =>
          expect(screen.getByRole("alert")).toHaveFocus(),
        );
      },
    );

    it("stays when the connection was lost before anything was saved", async () => {
      vi.mocked(setupStatus).mockResolvedValue({ state: "required" });
      await finishWith(error("request_timeout"));
      expect(await screen.findByText(/lost before anything was saved/)).toBeVisible();
      expectEntriesKept();
      click("Finish setup");
      await waitFor(() => expect(onSignedIn).toHaveBeenCalled());
      expect(authLogin).not.toHaveBeenCalled();
    });

    it("signs in once when the setup was saved", async () => {
      vi.mocked(setupStatus).mockResolvedValue({ state: "done" });
      await finishWith(error("transport_error"));
      await waitFor(() => expect(onSignedIn).toHaveBeenCalledWith(status));
      expect(vi.mocked(authLogin).mock.calls).toEqual([
        [{ connection, username: "elif.kaya", password: PASSWORD }],
      ]);
    });

    it("says that someone else was faster when that sign-in fails", async () => {
      vi.mocked(setupStatus).mockResolvedValue({ state: "done" });
      vi.mocked(authLogin).mockRejectedValue(error("invalid_credentials"));
      await finishWith(error("transport_error"));
      await heading("This server is already set up");
      expect(authLogin).toHaveBeenCalledTimes(1);
    });

    it("asks the server first after no answer at all", async () => {
      vi.mocked(setupStatus).mockRejectedValue(error("connect_failed"));
      await finishWith(error("connect_failed"));
      expect(await screen.findByText("Studio cannot reach the server")).toBeVisible();
      expect(screen.getByText(/It is not clear if the setup was saved/)).toBeVisible();
      expectEntriesKept();
      click("Finish setup");
      await waitFor(() => expect(setupStatus).toHaveBeenCalledTimes(2));
      expect(await screen.findByText("Studio cannot reach the server")).toBeVisible();
      expect(setupComplete).toHaveBeenCalledTimes(1);
      vi.mocked(setupStatus).mockResolvedValue({ state: "done" });
      click("Finish setup");
      await waitFor(() => expect(onSignedIn).toHaveBeenCalled());
      expect(setupComplete).toHaveBeenCalledTimes(1);
    });

    it("sends the setup again when the server still waits for it", async () => {
      vi.mocked(setupStatus).mockRejectedValueOnce(error("connect_failed"));
      await finishWith(error("connect_failed"));
      await screen.findByText("Studio cannot reach the server");
      vi.mocked(setupStatus).mockResolvedValue({ state: "required" });
      click("Finish setup");
      await waitFor(() => expect(onSignedIn).toHaveBeenCalled());
      expect(setupComplete).toHaveBeenCalledTimes(2);
    });

    it("stays when the password vault is locked, then finds its own account", async () => {
      await finishWith(error("credential_store_unavailable"));
      expect(await screen.findByText(/system password vault/)).toBeVisible();
      expectEntriesKept();
      vi.mocked(setupComplete).mockRejectedValueOnce(error("setup_already_done"));
      click("Finish setup");
      await waitFor(() => expect(onSignedIn).toHaveBeenCalled());
      expect(authLogin).toHaveBeenCalledTimes(1);
    });

    it("reports only the error, never what was typed", async () => {
      await finishWith(error("internal_error"));
      await screen.findByText("Setup did not finish");
      expect(JSON.stringify(vi.mocked(reportFrontendError).mock.calls)).not.toMatch(
        /K7QF|example-pass/,
      );
    });
  });
});
