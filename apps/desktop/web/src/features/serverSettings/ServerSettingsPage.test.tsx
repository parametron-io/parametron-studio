import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/adminSettings", () => ({
  adminSettingsChangedBy: vi.fn(),
  adminSettingsGet: vi.fn(),
  adminSettingsLogo: vi.fn(),
  adminSettingsSave: vi.fn(),
}));
vi.mock("../../lib/diagnostics", () => ({ reportFrontendError: vi.fn() }));
vi.mock("../../lib/serverSetup", async (original) => ({
  ...(await original<typeof import("../../lib/serverSetup")>()),
  readLogo: vi.fn(),
}));

import { ToastHost } from "../../components/ToastHost";
import {
  adminSettingsChangedBy,
  adminSettingsGet,
  adminSettingsLogo,
  adminSettingsSave,
  type AdminSettings,
  type SettingsTree,
} from "../../lib/adminSettings";
import type { AuthConnectionRequest } from "../../lib/ipc";
import { readLogo } from "../../lib/serverSetup";
import { resetStudioState, wereSettingsSeen } from "../../lib/studioState";
import type { SetupCompany } from "../../lib/setup";
import { catalogue } from "../../ui";
import { ServerSettingsPage } from "./ServerSettingsPage";

const text = catalogue.serverSettings;
const connection: AuthConnectionRequest = { baseUrl: "https://pdm.acme.example" };
const PICTURE = "data:image/png;base64,iVBORw0=";
const elif = { id: 4, username: "elif.kaya" };

/** With keys that Studio does not know. */
const values = () => ({
  version: 1,
  company: { name: "Acme", time_zone: "Europe/Istanbul" } as SettingsTree | null,
  defaults: {
    project: {
      approvals: 1,
      storage_limit_gb: 20 as number | null,
      max_repositories: 50,
      visibility: "private",
      ask_again: true,
      later: [1, "x"],
    },
    user: {
      role: "member",
      max_projects: 5,
      min_password_length: 8,
      session_hours: 12,
      change_temporary_password: true,
    },
    repository: {
      visibility: "project",
      main_branch: "main",
      max_file_mb: 500,
      delete_merged_branch: true,
    },
  },
  tasks: { backup: { every: "day" } },
});
type Values = ReturnType<typeof values>;

let server: AdminSettings;
const store = (revision: string | undefined, change?: (settings: Values) => void) => {
  const settings = values();
  change?.(settings);
  server = { revision, settings, hasLogo: server?.hasLogo ?? false, text: `saved ${revision}\n` };
};

const onNavigate = vi.fn();
const onCompanyChanged = vi.fn();
const onUnsaved = vi.fn();
const onForbidden = vi.fn();

function Harness({
  offline = false,
  company = { name: "Acme", logo: PICTURE },
  connection: to = connection,
}: {
  offline?: boolean;
  company?: SetupCompany;
  connection?: AuthConnectionRequest;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  return (
    <>
      <ServerSettingsPage
        key={to.baseUrl}
        connection={to}
        authenticated
        isInstanceAdmin
        offline={offline}
        company={company}
        headingRef={headingRef}
        onNavigate={onNavigate}
        onCompanyChanged={onCompanyChanged}
        onUnsaved={onUnsaved}
        onAnswer={vi.fn()}
        onForbidden={onForbidden}
      />
      <ToastHost />
    </>
  );
}

const setting = (key: keyof typeof text.labels) =>
  document.getElementById(`settings-${key}`) as HTMLInputElement;
const choose = (key: keyof typeof text.labels, value: string) =>
  fireEvent.change(setting(key), { target: { value } });
const row = (key: keyof typeof text.labels) => setting(key).closest(".settings-row");
const button = (name: string) => screen.getByRole("button", { name });
const options = (key: keyof typeof text.labels) =>
  [...setting(key).querySelectorAll("option")].map((option) => option.textContent);
const open = async (props: Parameters<typeof Harness>[0] = {}) => {
  const view = render(<Harness {...props} />);
  await screen.findByRole("heading", { level: 1, name: text.title });
  return view;
};
const pass = async (ms: number) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const sent = () => vi.mocked(adminSettingsSave).mock.calls.at(-1)?.[0];

beforeEach(() => {
  vi.clearAllMocks();
  server = undefined as unknown as AdminSettings;
  store("a1");
  vi.mocked(adminSettingsGet).mockImplementation(async () => server);
  vi.mocked(adminSettingsChangedBy).mockResolvedValue(undefined);
  vi.mocked(adminSettingsSave).mockImplementation(async ({ revision, settings }) => {
    if (revision !== server.revision) {
      throw { code: "settings_changed", message: "changed" };
    }
    server = { ...server, revision: `${revision}+`, settings, text: "saved now\n" };
    return server;
  });
  vi.mocked(adminSettingsLogo).mockImplementation(async ({ revision, logoBase64 }) => {
    if (revision !== server.revision) {
      throw { code: "settings_changed", message: "changed" };
    }
    server = { ...server, revision: `${revision}-logo`, hasLogo: Boolean(logoBase64) };
    return server;
  });
  vi.mocked(readLogo).mockResolvedValue({ logo: PICTURE });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the page", () => {
  it("shows every saved value, and the choices of the mockup", async () => {
    await open();
    expect(setting("company.name")).toHaveValue("Acme");
    expect(setting("company.time_zone")).toHaveValue("Europe/Istanbul");
    expect(options("defaults.project.visibility")).toEqual(["Private", "Internal"]);
    expect(options("defaults.project.approvals")).toEqual([
      "0, owner merges alone",
      "1 person",
      "2 people",
      "3 people",
    ]);
    expect(options("defaults.project.storage_limit_gb")).toEqual([
      "5 GB",
      "20 GB",
      "50 GB",
      "200 GB",
      "No limit",
    ]);
    expect(options("defaults.project.max_repositories")).toEqual(["10", "50", "200", "No limit"]);
    expect(options("defaults.repository.visibility")).toEqual(["Same as project", "Private"]);
    expect(options("defaults.repository.max_file_mb")).toEqual([
      "100 MB",
      "500 MB",
      "2 GB",
      "No limit",
    ]);
    expect(options("defaults.user.role")).toEqual(["Member", "Manager"]);
    expect(options("defaults.user.max_projects")).toEqual(["1", "3", "5", "10", "25", "No limit"]);
    expect(options("defaults.user.min_password_length")).toEqual([
      "8 characters",
      "12 characters",
      "16 characters",
    ]);
    expect(options("defaults.user.session_hours")).toEqual(["12 hours", "7 days", "30 days"]);
    expect(setting("defaults.project.ask_again")).toHaveAttribute("aria-checked", "true");
    expect(setting("defaults.project.ask_again")).toHaveAccessibleName(
      text.labels["defaults.project.ask_again"],
    );
    expect(screen.queryByRole("button", { name: text.save })).not.toBeInTheDocument();
  });

  it("adds a saved value that is not in a list, in its place", async () => {
    store("a1", ({ defaults }) => {
      defaults.project.storage_limit_gb = 30;
      defaults.repository.max_file_mb = 1500;
      defaults.user.min_password_length = 10;
    });
    await open();
    expect(setting("defaults.project.storage_limit_gb")).toHaveDisplayValue("30 GB");
    expect(options("defaults.project.storage_limit_gb")).toEqual([
      "5 GB",
      "20 GB",
      "30 GB",
      "50 GB",
      "200 GB",
      "No limit",
    ]);
    expect(setting("defaults.repository.max_file_mb")).toHaveDisplayValue("1500 MB");
    expect(setting("defaults.user.min_password_length")).toHaveDisplayValue("10 characters");
    choose("defaults.project.storage_limit_gb", "50");
    expect(options("defaults.project.storage_limit_gb")).toContain("30 GB");
  });

  it("follows every change in the preview before anything is saved", async () => {
    await open();
    const preview = screen.getByRole("region", { name: text.preview.title });
    expect(preview).toHaveTextContent(
      "1 person must approve each change, again after every new version.",
    );
    expect(preview).toHaveTextContent("Room for 50 repositories and 20 GB.");
    expect(preview).toHaveTextContent(
      "Starts on main. Files up to 500 MB. Merged branches are deleted.",
    );
    expect(preview).toHaveTextContent("A manager can own up to 5.");
    choose("defaults.project.visibility", "internal");
    choose("defaults.project.approvals", "2");
    fireEvent.click(setting("defaults.project.ask_again"));
    choose("defaults.project.storage_limit_gb", "null");
    choose("defaults.project.max_repositories", "null");
    choose("defaults.repository.main_branch", "trunk");
    choose("defaults.repository.max_file_mb", "2048");
    fireEvent.click(setting("defaults.repository.delete_merged_branch"));
    choose("defaults.user.max_projects", "null");
    expect(preview).toHaveTextContent("2 people must approve each change.");
    expect(preview).toHaveTextContent("Room for any number of repositories and unlimited storage.");
    expect(preview).toHaveTextContent("Starts on trunk. Files up to 2 GB. Merged branches stay.");
    expect(preview).toHaveTextContent("A manager can own any number of projects.");
    expect(within(preview).getAllByText("Internal")).toHaveLength(2);
    choose("defaults.repository.visibility", "private");
    expect(within(preview).getByText("Private")).toBeVisible();
    choose("defaults.project.approvals", "0");
    expect(preview).toHaveTextContent(text.preview.noApproval);
    expect(adminSettingsSave).not.toHaveBeenCalled();
  });

  it("counts the changes, marks their rows, and forgets them with Discard", async () => {
    await open();
    choose("defaults.user.role", "manager");
    expect(screen.getByText(text.unsavedOne)).toBeVisible();
    expect(row("defaults.user.role")).toHaveClass("settings-row-changed");
    expect(setting("defaults.user.role")).toHaveAccessibleDescription(/Not saved yet/);
    expect(onUnsaved).toHaveBeenLastCalledWith(true);
    choose("company.name", "Acme Machines");
    expect(screen.getByText("2 unsaved changes")).toBeVisible();
    // Back at what is saved: no change.
    choose("company.name", "Acme ");
    expect(screen.getByText(text.unsavedOne)).toBeVisible();
    expect(setting("company.name")).toHaveValue("Acme ");
    fireEvent.click(button(text.discard));
    expect(setting("company.name")).toHaveValue("Acme");
    expect(setting("defaults.user.role")).toHaveValue("member");
    expect(screen.queryByText(text.unsavedOne)).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
    expect(onUnsaved).toHaveBeenLastCalledWith(false);
  });

  it("shows server.yaml as it is saved, not with the open changes", async () => {
    await open();
    choose("defaults.repository.main_branch", "trunk");
    fireEvent.click(button(text.view));
    const dialog = screen.getByRole("dialog", { name: "server.yaml" });
    expect(dialog.querySelector("pre")).toHaveTextContent("saved a1");
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    fireEvent.click(within(dialog).getByRole("button", { name: text.copy }));
    expect(await screen.findByText(text.copied)).toBeVisible();
    expect(writeText).toHaveBeenCalledWith("saved a1\n");
    vi.unstubAllGlobals();
    fireEvent.click(within(dialog).getByRole("button", { name: text.close }));
    expect(setting("defaults.repository.main_branch")).toHaveValue("trunk");
  });

  it("says what is wrong when it cannot load", async () => {
    vi.mocked(adminSettingsGet).mockRejectedValueOnce({
      code: "server_too_old",
      message: "This server is too old for this. Update it first.",
    });
    render(<Harness />);
    expect(
      await screen.findByText("This server is too old for this. Update it first."),
    ).toBeVisible();
    fireEvent.click(button(catalogue.admin.tryAgain));
    expect(await screen.findByLabelText(text.labels["company.name"])).toBeVisible();
  });

  it("leaves the area when the person is no admin any more", async () => {
    vi.mocked(adminSettingsGet).mockRejectedValue({ code: "forbidden", message: "no" });
    render(<Harness />);
    await waitFor(() => expect(onForbidden).toHaveBeenCalled());
  });

  it("keeps the changes without a connection, and does not save", async () => {
    const { rerender } = await open();
    choose("defaults.user.role", "manager");
    rerender(<Harness offline />);
    expect(screen.getByText(text.unsavedOne)).toBeVisible();
    expect(setting("company.name")).toHaveAttribute("readonly");
    expect(setting("defaults.user.role")).toBeDisabled();
    fireEvent.click(setting("defaults.project.ask_again"));
    expect(setting("defaults.project.ask_again")).toHaveAttribute("aria-checked", "true");
    const save = button(text.save);
    expect(save).toHaveAttribute("aria-disabled", "true");
    expect(save).toHaveAccessibleDescription(/No connection/);
    fireEvent.click(save);
    expect(adminSettingsSave).not.toHaveBeenCalled();
  });
});

describe("saving", () => {
  it("sends everything back, also what Studio does not know", async () => {
    await open();
    choose("company.name", " Acme Machines ");
    choose("defaults.project.storage_limit_gb", "null");
    fireEvent.click(setting("defaults.user.change_temporary_password"));
    fireEvent.click(button(text.save));
    expect(await screen.findByText(text.saved)).toBeVisible();
    const expected = values();
    expected.company = { name: "Acme Machines", time_zone: "Europe/Istanbul" };
    expected.defaults.project.storage_limit_gb = null;
    expected.defaults.user.change_temporary_password = false;
    expect(sent()).toEqual({ connection, revision: "a1", settings: expected });
    expect(onCompanyChanged).toHaveBeenCalledWith({ name: "Acme Machines" });
    expect(setting("company.name")).toHaveValue("Acme Machines");
    expect(screen.queryByRole("button", { name: text.save })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
    // The next save names the new revision.
    choose("defaults.user.role", "manager");
    fireEvent.click(button(text.save));
    await waitFor(() => expect(sent()?.revision).toBe("a1+"));
  });

  it("keeps what is changed while it saves", async () => {
    await open();
    let finish = (): void => undefined;
    vi.mocked(adminSettingsSave).mockImplementationOnce(
      ({ settings }) =>
        new Promise((resolve) => {
          finish = () => resolve({ ...server, revision: "b2", settings });
        }),
    );
    choose("company.name", "Acme Machines");
    fireEvent.click(button(text.save));
    choose("defaults.repository.main_branch", "trunk");
    await act(async () => finish());
    expect(setting("company.name")).toHaveValue("Acme Machines");
    expect(setting("defaults.repository.main_branch")).toHaveValue("trunk");
    expect(screen.getByText(text.unsavedOne)).toBeVisible();
  });

  it("checks the name and the branch itself", async () => {
    await open();
    choose("company.name", "  ");
    choose("defaults.repository.main_branch", "my branch");
    fireEvent.click(button(text.save));
    expect(screen.getByText(text.nameMissing)).toBeVisible();
    expect(screen.getByText(text.branchMissing)).toBeVisible();
    expect(setting("company.name")).toHaveFocus();
    expect(setting("company.name")).toHaveAccessibleDescription(new RegExp(text.nameMissing));
    choose("company.name", "Acme");
    expect(screen.queryByText(text.nameMissing)).not.toBeInTheDocument();
    expect(adminSettingsSave).not.toHaveBeenCalled();
  });

  it.each([
    ["company.name", text.nameRefused],
    ["company.time_zone", catalogue.serverSetup.timeZoneUnknown],
    ["defaults.repository.main_branch", text.branchRefused],
    ["defaults.project.storage_limit_gb", text.valueRefused],
    ["defaults.user.session_hours", text.valueRefused],
  ] as const)("shows a refused %s at its setting", async (field, message) => {
    await open();
    choose("defaults.user.role", "manager");
    vi.mocked(adminSettingsSave).mockRejectedValueOnce({
      code: "invalid_settings",
      message: "no",
      details: { field },
    });
    fireEvent.click(button(text.save));
    expect(await screen.findByText(message)).toBeVisible();
    expect(setting(field)).toHaveFocus();
    expect(setting(field)).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText(text.unsavedOne)).toBeVisible();
  });

  it.each([
    [{ code: "settings_busy", message: "busy" }, text.busy],
    [{ code: "invalid_settings", message: "no", details: { field: "tasks" } }, text.refused],
    [{ code: "storage_failed", message: "disk is full" }, "Disk is full."],
  ])("keeps the changes when the server answers %o", async (problem, message) => {
    await open();
    choose("defaults.user.role", "manager");
    vi.mocked(adminSettingsSave).mockRejectedValueOnce(problem);
    fireEvent.click(button(text.save));
    expect(await screen.findByText(message)).toBeVisible();
    expect(screen.getByText(text.failed.save)).toBeVisible();
    expect(screen.getByText(problem.code)).toBeInTheDocument();
    expect(setting("defaults.user.role")).toHaveValue("manager");
    fireEvent.click(button(text.save));
    expect(await screen.findByText(text.saved)).toBeVisible();
  });
});

describe("a server without a company", () => {
  beforeEach(() => {
    store(undefined, (settings) => {
      settings.company = null;
    });
  });

  it("sends none when nobody gave one", async () => {
    await open();
    expect(setting("company.name")).toHaveValue("");
    expect(button(text.choosePicture)).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByText(text.logoNeedsCompany)).toBeVisible();
    choose("defaults.user.role", "manager");
    fireEvent.click(button(text.save));
    await screen.findByText(text.saved);
    expect(sent()?.revision).toBeUndefined();
    expect(sent()?.settings.company).toBeNull();
  });

  it("needs the name and the time zone together", async () => {
    await open();
    choose("company.name", "Acme");
    fireEvent.click(button(text.save));
    expect(setting("company.time_zone")).toHaveFocus();
    expect(setting("company.time_zone")).toHaveAccessibleDescription(/Choose a time zone/);
    fireEvent.click(setting("company.time_zone"));
    choose("company.time_zone", "berlin");
    fireEvent.keyDown(setting("company.time_zone"), { key: "Enter" });
    fireEvent.click(button(text.save));
    await screen.findByText(text.saved);
    expect(sent()?.settings.company).toEqual({ name: "Acme", time_zone: "Europe/Berlin" });
  });
});

describe("someone else saved in between", () => {
  const other = () =>
    store("b2", ({ company, defaults }) => {
      (company as SettingsTree).name = "Acme Group";
      defaults.project.storage_limit_gb = 200;
    });

  it("keeps the own changes on the new values, and names the person", async () => {
    vi.mocked(adminSettingsChangedBy).mockResolvedValue(elif);
    await open();
    choose("defaults.user.role", "manager");
    other();
    fireEvent.click(button(text.save));
    const name = await screen.findByRole("button", { name: "elif.kaya" });
    expect(name.parentElement).toHaveTextContent(
      "elif.kaya changed the settings in the meantime.",
    );
    expect(setting("company.name")).toHaveValue("Acme Group");
    expect(setting("defaults.project.storage_limit_gb")).toHaveValue("200");
    expect(setting("defaults.user.role")).toHaveValue("manager");
    expect(screen.queryByText(/You both changed/)).not.toBeInTheDocument();
    expect(screen.queryByText(text.saved)).not.toBeInTheDocument();
    fireEvent.click(name);
    expect(onNavigate).toHaveBeenCalledWith({ name: "user", userId: 4, username: "elif.kaya" });
    fireEvent.click(button(text.save));
    await screen.findByText(text.saved);
    expect(sent()?.revision).toBe("b2");
    expect(sent()?.settings.company).toMatchObject({ name: "Acme Group" });
    expect(screen.queryByText(/in the meantime/)).not.toBeInTheDocument();
  });

  it("shows where both changed the same one, also without a name", async () => {
    vi.mocked(adminSettingsChangedBy).mockRejectedValue({ code: "connect_failed", message: "x" });
    await open();
    choose("defaults.project.storage_limit_gb", "50");
    choose("defaults.user.role", "manager");
    other();
    fireEvent.click(button(text.save));
    expect(await screen.findByText(/Someone changed the settings in the meantime/)).toBeVisible();
    expect(screen.getByText("You both changed: Storage limit.")).toBeVisible();
    expect(setting("defaults.project.storage_limit_gb")).toHaveValue("50");
    expect(setting("defaults.project.storage_limit_gb")).toHaveAccessibleDescription(
      /Someone set this to 200 GB/,
    );
    choose("defaults.project.storage_limit_gb", "200");
    expect(screen.queryByText(/You both changed/)).not.toBeInTheDocument();
  });

  it("has nothing left to save when both chose the same", async () => {
    vi.mocked(adminSettingsChangedBy).mockResolvedValue(elif);
    await open();
    choose("defaults.project.storage_limit_gb", "200");
    other();
    fireEvent.click(button(text.save));
    expect(
      await screen.findByText("elif.kaya changed the settings in the meantime."),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: text.save })).not.toBeInTheDocument();
    expect(setting("company.name")).toHaveValue("Acme Group");
  });

  it("keeps the changes when the new values cannot be loaded", async () => {
    await open();
    choose("defaults.user.role", "manager");
    other();
    vi.mocked(adminSettingsGet).mockRejectedValueOnce({ code: "storage_failed", message: "no" });
    fireEvent.click(button(text.save));
    expect(await screen.findByText(text.failed.save)).toBeVisible();
    expect(setting("defaults.user.role")).toHaveValue("manager");
  });
});

describe("refreshing", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  it("never removes typed text or moves the focus", async () => {
    await open();
    setting("company.name").focus();
    choose("company.name", "Acme Mach");
    await pass(15000);
    expect(adminSettingsGet).toHaveBeenCalledTimes(2);
    expect(adminSettingsChangedBy).not.toHaveBeenCalled();
    expect(setting("company.name")).toHaveValue("Acme Mach");
    expect(setting("company.name")).toHaveFocus();
  });

  it("shows new values at once, and says so when there are changes", async () => {
    vi.mocked(adminSettingsChangedBy).mockResolvedValue(elif);
    await open();
    store("b2", ({ defaults }) => {
      defaults.user.role = "manager";
    });
    await pass(15000);
    expect(setting("defaults.user.role")).toHaveValue("manager");
    expect(screen.queryByText(/in the meantime/)).not.toBeInTheDocument();
    choose("company.name", "Acme Machines");
    store("c3", ({ company }) => {
      (company as SettingsTree).name = "Acme Group";
    });
    await pass(15000);
    expect(screen.getByText("You both changed: Company name.")).toBeVisible();
    expect(setting("company.name")).toHaveValue("Acme Machines");
    expect(screen.getByText(/elif.kaya set this to Acme Group/)).toBeVisible();
  });

  it("does not mistake the own save for the one of someone else", async () => {
    await open();
    let finish = (): void => undefined;
    vi.mocked(adminSettingsSave).mockImplementationOnce(({ settings }) => {
      server = { ...server, revision: "b2", settings };
      return new Promise((resolve) => {
        finish = () => resolve(server);
      });
    });
    choose("defaults.user.role", "manager");
    fireEvent.click(button(text.save));
    await pass(15000);
    await act(async () => finish());
    expect(await screen.findByText(text.saved)).toBeVisible();
    expect(screen.queryByText(/in the meantime/)).not.toBeInTheDocument();
  });

  it("drops an answer from before a save, and one from another server", async () => {
    const view = await open();
    let late: (answer: AdminSettings) => void = () => undefined;
    const old = server;
    vi.mocked(adminSettingsGet).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          late = resolve;
        }),
    );
    await pass(15000);
    choose("defaults.user.role", "manager");
    fireEvent.click(button(text.save));
    await screen.findByText(text.saved);
    await act(async () => late(old));
    expect(setting("defaults.user.role")).toHaveValue("manager");

    vi.mocked(adminSettingsGet).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          late = resolve;
        }),
    );
    await pass(15000);
    vi.mocked(adminSettingsGet).mockReturnValue(new Promise(() => undefined));
    view.rerender(<Harness connection={{ baseUrl: "https://other.example" }} />);
    await act(async () => late(old));
    expect(setting("company.name")).toBeNull();
  });
});

describe("the logo", () => {
  const pick = async () => {
    fireEvent.change(document.querySelector("input[type=file]") as HTMLInputElement, {
      target: { files: [new File(["x"], "logo.png", { type: "image/png" })] },
    });
    return screen.findByRole("dialog", { name: text.useTitle });
  };

  it("is saved at once after a question, and the open changes stay", async () => {
    await open();
    choose("defaults.user.role", "manager");
    const dialog = await pick();
    expect(dialog.querySelector("img")).toHaveAttribute("src", PICTURE);
    expect(adminSettingsLogo).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: text.use }));
    expect(await screen.findByText(text.logoSaved)).toBeVisible();
    expect(adminSettingsLogo).toHaveBeenCalledWith({
      connection,
      revision: "a1",
      logoBase64: "iVBORw0=",
    });
    expect(onCompanyChanged).toHaveBeenCalledWith({ logo: PICTURE });
    expect(screen.getByText(text.unsavedOne)).toBeVisible();
    expect(screen.queryByText(/in the meantime/)).not.toBeInTheDocument();
    fireEvent.click(button(text.save));
    await screen.findByText(text.saved);
    expect(sent()?.revision).toBe("a1-logo");
  });

  it("can be removed, after a question", async () => {
    server.hasLogo = true;
    await open();
    fireEvent.click(button(text.removeLabel));
    const dialog = screen.getByRole("dialog", { name: text.removeTitle });
    fireEvent.click(within(dialog).getByRole("button", { name: text.cancel }));
    expect(adminSettingsLogo).not.toHaveBeenCalled();
    fireEvent.click(button(text.removeLabel));
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: text.remove }),
    );
    expect(await screen.findByText(text.logoRemoved)).toBeVisible();
    expect(vi.mocked(adminSettingsLogo).mock.calls[0][0].logoBase64).toBeUndefined();
    expect(onCompanyChanged).toHaveBeenCalledWith({ logo: undefined });
    expect(button(text.choosePicture)).toBeVisible();
  });

  it.each([
    ["file", catalogue.serverSetup.logoFile],
    ["pixels", catalogue.serverSetup.logoPixels],
  ] as const)("is checked as in the first setup: %s", async (problem, message) => {
    vi.mocked(readLogo).mockResolvedValue({ problem });
    await open();
    fireEvent.change(document.querySelector("input[type=file]") as HTMLInputElement, {
      target: { files: [new File(["x"], "logo.gif")] },
    });
    expect(await screen.findByText(message)).toBeVisible();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows a picture that the server refuses at the logo", async () => {
    await open();
    const dialog = await pick();
    vi.mocked(adminSettingsLogo).mockRejectedValueOnce({
      code: "invalid_request",
      message: "no",
      details: { field: "company.logo_base64" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: text.use }));
    expect(await screen.findByText(catalogue.serverSetup.logoFile)).toBeVisible();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it.each([
    ["settings_busy", text.busy],
    ["settings_changed", text.logoChanged],
  ])("can be tried again after %s", async (code, message) => {
    await open();
    const dialog = await pick();
    store("b2");
    if (code === "settings_busy") {
      vi.mocked(adminSettingsLogo).mockRejectedValueOnce({ code, message: "no" });
    }
    fireEvent.click(within(dialog).getByRole("button", { name: text.use }));
    expect(await screen.findByText(message)).toBeVisible();
    if (code === "settings_changed") {
      fireEvent.click(within(dialog).getByRole("button", { name: text.use }));
      expect(await screen.findByText(text.logoSaved)).toBeVisible();
    }
  });
});

describe("the time zone", () => {
  it("is found by typing, and chosen with the keyboard alone", async () => {
    await open();
    const field = setting("company.time_zone");
    fireEvent.keyDown(field, { key: "ArrowDown" });
    expect(screen.getAllByRole("option", { name: /\// }).length).toBeGreaterThan(300);
    expect(screen.getByRole("option", { name: "UTC" })).toBeInTheDocument();
    choose("company.time_zone", "new york");
    expect(field).toHaveAttribute("aria-expanded", "true");
    expect(
      within(screen.getByRole("listbox")).getAllByRole("option").map((item) => item.textContent),
    ).toEqual(["America/New_York"]);
    fireEvent.keyDown(field, { key: "Enter" });
    expect(field).toHaveValue("America/New_York");
    expect(field).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText(text.unsavedOne)).toBeVisible();
  });

  it("stays as it was when nothing is chosen", async () => {
    await open();
    const field = setting("company.time_zone");
    fireEvent.click(field);
    choose("company.time_zone", "nowhere");
    expect(screen.getByText(text.zoneNone)).toBeVisible();
    fireEvent.keyDown(field, { key: "Enter" });
    fireEvent.keyDown(field, { key: "Escape" });
    expect(field).toHaveValue("Europe/Istanbul");
    expect(screen.queryByText(text.unsavedOne)).not.toBeInTheDocument();
  });
});

it("remembers that the settings of this server were opened, once they are there", async () => {
  resetStudioState();
  const loading = new Promise<AdminSettings>(() => undefined);
  vi.mocked(adminSettingsGet).mockReturnValueOnce(loading);
  const waiting = render(<Harness />);
  expect(wereSettingsSeen(connection.baseUrl)).toBe(false);
  waiting.unmount();
  await open();
  expect(wereSettingsSeen(connection.baseUrl)).toBe(true);
  resetStudioState();
});
