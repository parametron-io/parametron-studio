import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/ipc", () => ({ authChangePassword: vi.fn(), authValidateSession: vi.fn() }));
vi.mock("../lib/diagnostics", () => ({ reportFrontendError: vi.fn() }));

import { reportFrontendError } from "../lib/diagnostics";
import { authChangePassword, authValidateSession, type AuthStatusResponse } from "../lib/ipc";
import { catalogue } from "../ui";
import { NewPasswordScreen, type NewPasswordScreenProps } from "./NewPasswordScreen";

const text = catalogue.newPassword;
const status = (mustChangePassword: boolean): AuthStatusResponse => ({
  authenticated: true,
  baseUrl: "https://pdm.acme.example",
  user: {
    id: 1,
    username: "mert",
    email: "mert@acme.example",
    isInstanceAdmin: false,
    disabled: false,
    createdAt: "now",
    mustChangePassword,
  },
});

const handlers = {
  waitForSessionCheck: vi.fn(async () => undefined),
  onSaved: vi.fn(),
  onTemporaryPasswordRefused: vi.fn(),
  onSessionEnded: vi.fn(),
  onServerStatus: vi.fn(),
  onSignOut: vi.fn(),
};

function open(props: Partial<NewPasswordScreenProps> = {}) {
  render(
    <NewPasswordScreen
      connection={{ baseUrl: "https://pdm.acme.example" }}
      username="mert"
      serverStatus="connected"
      temporaryPassword="temporary-one"
      minLength={12}
      signingOut={false}
      {...handlers}
      {...props}
    />,
  );
}

const field = (label: string) => screen.getByLabelText(label);
const fill = (next: string, again = next) => {
  fireEvent.change(field("New password"), { target: { value: next } });
  fireEvent.change(field("Repeat it"), { target: { value: again } });
};
const save = async () => {
  fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
  await act(async () => undefined);
};

describe("NewPasswordScreen", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(authChangePassword).mockReset().mockResolvedValue(status(false));
    vi.mocked(authValidateSession).mockReset().mockResolvedValue(status(true));
  });

  it.each([
    ["short", "elevenchars", "elevenchars", "New password", "Use at least 12 characters."],
    ["long", "a".repeat(257), "a".repeat(257), "New password", "Use at most 256 characters."],
    ["unchanged", "temporary-one", "temporary-one", "New password", text.unchanged],
    ["different", "my-own-secret", "my-own-secre", "Repeat it", text.different],
  ])("says at the field that it is %s, without asking the server", async (_, next, again, at, message) => {
    open();
    fill(next, again);
    await save();
    expect(field(at)).toHaveAccessibleDescription(message);
    expect(field(at)).toHaveFocus();
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(authChangePassword).not.toHaveBeenCalled();
  });

  it("needs the temporary password when Studio does not have it", async () => {
    open({ temporaryPassword: "" });
    fill("my-own-secret");
    await save();
    expect(field("Temporary password")).toHaveAccessibleDescription(text.temporaryMissing);
    expect(field("Temporary password")).toHaveFocus();
    expect(authValidateSession).not.toHaveBeenCalled();
  });

  it("takes the shortest length from the answer when it changed", async () => {
    open({ minLength: undefined });
    expect(screen.getByText("At least 8 characters.")).toBeInTheDocument();
    vi.mocked(authChangePassword).mockRejectedValue({
      code: "invalid_password",
      message: "x",
      details: { minLength: 16 },
    });
    fill("my-own-secret");
    await save();
    expect(field("New password")).toHaveAccessibleDescription("Use at least 16 characters.");
    fill("my-own-secret2");
    expect(screen.getByText("At least 16 characters.")).toBeInTheDocument();
  });

  it("shows the refusals of the server at their field", async () => {
    open();
    vi.mocked(authChangePassword).mockRejectedValueOnce({ code: "password_unchanged", message: "x" });
    fill("my-own-secret");
    await save();
    expect(field("New password")).toHaveAccessibleDescription(text.unchanged);
    vi.mocked(authChangePassword).mockRejectedValueOnce({ code: "wrong_password", message: "x" });
    await save();
    expect(handlers.onTemporaryPasswordRefused).toHaveBeenCalledTimes(1);
    expect(handlers.onServerStatus).toHaveBeenLastCalledWith("connected");
  });

  it("keeps what was typed without a connection, and saves it with the next try", async () => {
    open();
    vi.mocked(authChangePassword).mockRejectedValueOnce({ code: "connect_failed", message: "x" });
    fill("my-own-secret");
    await save();
    expect(screen.getByRole("alert")).toHaveTextContent(text.failed);
    expect(screen.getByRole("alert")).toHaveTextContent(text.noConnection);
    expect(screen.getByText("connect_failed")).not.toBeVisible();
    expect(field("New password")).toHaveValue("my-own-secret");
    expect(handlers.onServerStatus).toHaveBeenLastCalledWith("offline");
    expect(handlers.onSaved).not.toHaveBeenCalled();
    await save();
    expect(authChangePassword).toHaveBeenCalledTimes(2);
    expect(handlers.onSaved).toHaveBeenCalledExactlyOnceWith(status(false), true);
  });

  it.each([
    ["the same", "my-own-secret", true],
    ["another", "my-other-secret", false],
  ])("finds out that the lost request worked, then %s password is typed", async (_, next, chosen) => {
    open();
    vi.mocked(authChangePassword).mockRejectedValueOnce({ code: "request_timeout", message: "x" });
    fill("my-own-secret");
    await save();
    vi.mocked(authValidateSession).mockResolvedValue(status(false));
    fill(next);
    await save();
    expect(authChangePassword).toHaveBeenCalledTimes(1);
    expect(handlers.onSaved).toHaveBeenCalledExactlyOnceWith(status(false), chosen);
  });

  it.each(["unauthorized", "session_expired", "not_authenticated"])(
    "ends with the session (%s)",
    async (code) => {
      open();
      vi.mocked(authChangePassword).mockRejectedValue({ code, message: "x" });
      fill("my-own-secret");
      await save();
      expect(handlers.onSessionEnded).toHaveBeenCalledTimes(1);
    },
  );

  it("sees after a restart that the session ended", async () => {
    open({ temporaryPassword: "" });
    vi.mocked(authValidateSession).mockResolvedValue({ authenticated: false, baseUrl: "x" });
    fill("my-own-secret");
    fireEvent.change(field("Temporary password"), { target: { value: "temporary-one" } });
    await save();
    expect(handlers.onSessionEnded).toHaveBeenCalledTimes(1);
    expect(authChangePassword).not.toHaveBeenCalled();
  });

  it("shows other errors with the words of the server and logs no password", async () => {
    open();
    vi.mocked(authChangePassword).mockRejectedValue({
      code: "rate_limited",
      message: "too many attempts, try again later",
      requestId: "req-4",
    });
    fill("my-own-secret");
    await save();
    expect(screen.getByRole("alert")).toHaveTextContent("Too many attempts, try again later.");
    expect(screen.getByText("rate_limited, request req-4")).not.toBeVisible();
    expect(reportFrontendError).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(vi.mocked(reportFrontendError).mock.calls)).not.toMatch(
      /temporary-one|my-own-secret/,
    );
  });

  it("sends one request at a time", async () => {
    let answer!: (value: AuthStatusResponse) => void;
    vi.mocked(authChangePassword).mockReturnValue(new Promise((resolve) => (answer = resolve)));
    open();
    fill("my-own-secret");
    await save();
    expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeDisabled();
    fireEvent.submit(screen.getByRole("form"));
    expect(authChangePassword).toHaveBeenCalledTimes(1);
    answer(status(false));
    await waitFor(() => expect(handlers.onSaved).toHaveBeenCalledTimes(1));
  });
});
