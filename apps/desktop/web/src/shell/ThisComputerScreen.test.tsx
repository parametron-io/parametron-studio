import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/settings", () => ({
  pickDirectory: vi.fn(),
  pickFile: vi.fn(),
  settingsDiscoverFreecad: vi.fn(),
}));
vi.mock("../lib/cad", async (original) => ({
  ...(await original<typeof import("../lib/cad")>()),
  cadConfigGet: vi.fn(),
}));

import { cadConfigGet } from "../lib/cad";
import { pickDirectory, pickFile, settingsDiscoverFreecad } from "../lib/settings";
import { ThisComputerScreen, type ThisComputerScreenProps } from "./ThisComputerScreen";

const discover = vi.mocked(settingsDiscoverFreecad);
const config = vi.mocked(cadConfigGet);
const FOUND = "Found on this computer. You can change this later in Settings.";
const LATER = "You can change this later in Settings.";

function savedFreecad(command: string) {
  return {
    version: 1,
    applications: [
      {
        id: "freecad",
        name: "FreeCAD",
        extensions: ["fcstd"],
        platforms: { linux: { command, args: ["{file}"] } },
      },
    ],
  };
}

function renderScreen(props: Partial<ThisComputerScreenProps> = {}) {
  const onSave = vi.fn<ThisComputerScreenProps["onSave"]>().mockResolvedValue(undefined);
  render(<ThisComputerScreen company="Acme" username="elif" onSave={onSave} {...props} />);
  return onSave;
}

const start = () => fireEvent.click(screen.getByRole("button", { name: "Start working" }));

describe("ThisComputerScreen", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    config.mockResolvedValue({ version: 1, applications: [] });
    discover.mockResolvedValue({ path: "/usr/bin/freecad" });
  });

  it("starts in the work folder and saves it with the FreeCAD it found", async () => {
    const onSave = renderScreen();
    expect(
      screen.getByText(
        "You are signed in to Acme as elif. One last thing, only for this computer.",
      ),
    ).toBeVisible();
    expect(screen.getByLabelText("Work folder")).toHaveFocus();
    expect(screen.getByLabelText("Work folder")).toHaveValue("~/Parametron");
    expect(await screen.findByText("/usr/bin/freecad")).toBeVisible();
    expect(screen.getByText(FOUND)).toBeVisible();
    expect(screen.getByRole("button", { name: "Change FreeCAD" })).toBeVisible();
    expect(screen.queryByText(/SolidWorks/i)).not.toBeInTheDocument();
    start();
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith({
        workspaceFolder: "~/Parametron",
        freecadPath: "/usr/bin/freecad",
      }),
    );
  });

  it("shows a saved path first and does not save it again", async () => {
    config.mockResolvedValue(savedFreecad("/opt/freecad"));
    const onSave = renderScreen();
    expect(await screen.findByText("/opt/freecad")).toBeVisible();
    expect(screen.getByText(LATER)).toBeVisible();
    expect(discover).not.toHaveBeenCalled();
    start();
    await waitFor(() => expect(onSave).toHaveBeenCalledWith({ workspaceFolder: "~/Parametron" }));
  });

  it("does not need FreeCAD", async () => {
    config.mockRejectedValue({ code: "cad_config_invalid", message: "invalid" });
    discover.mockRejectedValue(new Error("no search"));
    const onSave = renderScreen();
    expect(await screen.findByText("Not found")).toBeVisible();
    start();
    await waitFor(() => expect(onSave).toHaveBeenCalledWith({ workspaceFolder: "~/Parametron" }));
  });

  it("keeps a chosen FreeCAD when the search ends later", async () => {
    let finish!: (value: { path: string }) => void;
    discover.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    vi.mocked(pickFile).mockResolvedValue("/home/elif/FreeCAD.AppImage");
    const onSave = renderScreen();
    expect(screen.getByText("Searching...")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Choose FreeCAD" }));
    expect(await screen.findByText("/home/elif/FreeCAD.AppImage")).toBeVisible();
    expect(pickFile).toHaveBeenCalledWith("Choose FreeCAD");
    start();
    finish({ path: "/usr/bin/freecad" });
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith({
        workspaceFolder: "~/Parametron",
        freecadPath: "/home/elif/FreeCAD.AppImage",
      }),
    );
  });

  it("waits for the search and saves only once on two quick clicks", async () => {
    let finish!: (value: { path: string }) => void;
    discover.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const onSave = renderScreen();
    const form = screen.getByRole("form", { name: "Set up this computer" });
    fireEvent.submit(form);
    fireEvent.submit(form);
    await waitFor(() => expect(discover).toHaveBeenCalled());
    expect(screen.getByRole("button", { name: "Saving..." })).toBeDisabled();
    expect(onSave).not.toHaveBeenCalled();
    finish({ path: "/usr/bin/freecad" });
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][0].freecadPath).toBe("/usr/bin/freecad");
  });

  it("asks for a folder when the field is empty", () => {
    const onSave = renderScreen();
    fireEvent.change(screen.getByLabelText("Work folder"), { target: { value: "  " } });
    start();
    expect(screen.getByText("Choose a folder.")).toBeVisible();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("shows a folder that cannot be written under the field, then takes another", async () => {
    const onSave = renderScreen();
    onSave.mockRejectedValueOnce({
      code: "workspace_folder_unwritable",
      message: "workspace folder is not writable",
    });
    vi.mocked(pickDirectory).mockResolvedValue("/home/elif/Work");
    start();
    expect(await screen.findByText("Choose a writable work folder.")).toBeVisible();
    await waitFor(() => expect(screen.getByLabelText("Work folder")).toHaveFocus());
    expect(screen.getByLabelText("Work folder")).toHaveAttribute("aria-invalid", "true");
    fireEvent.click(screen.getByRole("button", { name: "Browse" }));
    await waitFor(() =>
      expect(screen.getByLabelText("Work folder")).toHaveValue("/home/elif/Work"),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    start();
    await waitFor(() =>
      expect(onSave).toHaveBeenLastCalledWith({
        workspaceFolder: "/home/elif/Work",
        freecadPath: "/usr/bin/freecad",
      }),
    );
  });

  it("goes on without FreeCAD after its file was refused", async () => {
    const onSave = renderScreen();
    onSave.mockRejectedValueOnce({
      code: "freecad_not_found",
      message: "FreeCAD executable was not found at the selected path",
    });
    start();
    expect(
      await screen.findByText("FreeCAD executable was not found at the selected path."),
    ).toBeVisible();
    expect(screen.getByText("Not found")).toBeVisible();
    await waitFor(() => expect(screen.getByRole("button", { name: "Choose FreeCAD" })).toHaveFocus());
    start();
    await waitFor(() =>
      expect(onSave).toHaveBeenLastCalledWith({ workspaceFolder: "~/Parametron" }),
    );
  });

  it("shows any other problem in a message with the focus", async () => {
    const onSave = renderScreen();
    onSave.mockRejectedValueOnce({ code: "settings_io_failed", message: "disk is full" });
    start();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Disk is full.");
    await waitFor(() => expect(alert).toHaveFocus());
  });

  it("shows the read-only file and only the FreeCAD saved in it", async () => {
    const onSave = renderScreen({ managedPath: "/etc/studio/settings.toml" });
    expect(screen.getByText("Managed by a file")).toBeVisible();
    expect(screen.getByText("/etc/studio/settings.toml")).toBeVisible();
    expect(await screen.findByText("Not found")).toBeVisible();
    expect(discover).not.toHaveBeenCalled();
    const choose = screen.getByRole("button", { name: "Choose FreeCAD" });
    expect(choose).toBeDisabled();
    expect(choose).toHaveAccessibleDescription("Set in the settings file.");
    expect(screen.queryByText(LATER)).not.toBeInTheDocument();
    start();
    await waitFor(() => expect(onSave).toHaveBeenCalledWith({ workspaceFolder: "~/Parametron" }));
  });
});
