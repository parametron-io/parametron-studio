import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./lib/ipc", () => ({
  ping: vi.fn(),
  onStudioEvent: vi.fn(),
}));

import { App } from "./App";
import { onStudioEvent, ping } from "./lib/ipc";

const mockedPing = vi.mocked(ping);
const mockedOnStudioEvent = vi.mocked(onStudioEvent);

describe("App shell", () => {
  beforeEach(() => {
    mockedPing.mockReset();
    mockedOnStudioEvent.mockReset();
    mockedOnStudioEvent.mockResolvedValue(() => undefined);
  });

  it("renders the desktop workspace shell and backend handshake", async () => {
    mockedPing.mockResolvedValue({
      pong: true,
      service: "parametron-studio",
      version: "0.1.0",
      echo: "web",
    });

    render(<App />);

    expect(screen.getByRole("heading", { name: "Desktop workspace foundation" })).toBeVisible();
    expect(screen.getByText("Checking the desktop backend...")).toBeVisible();
    expect(await screen.findByText("parametron-studio")).toBeVisible();
    expect(screen.getByText("0.1.0")).toBeVisible();
    expect(screen.getByText("web")).toBeVisible();
  });

  it("surfaces backend command errors without crashing the shell", async () => {
    mockedPing.mockRejectedValue(new Error("backend unavailable"));

    render(<App />);

    expect(await screen.findByRole("alert")).toHaveTextContent("backend unavailable");
  });
});
