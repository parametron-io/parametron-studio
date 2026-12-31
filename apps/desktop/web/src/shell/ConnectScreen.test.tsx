import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/setup", () => ({ setupStatus: vi.fn() }));

import { setupStatus } from "../lib/setup";
import { ConnectScreen } from "./ConnectScreen";

const mockedSetupStatus = vi.mocked(setupStatus);
const onConnected = vi.fn();

function open(props: Partial<Parameters<typeof ConnectScreen>[0]> = {}) {
  render(<ConnectScreen requestTimeoutMs={15000} onConnected={onConnected} {...props} />);
}

const address = () => screen.getByLabelText("Server address");

function connectTo(value: string) {
  fireEvent.change(address(), { target: { value } });
  fireEvent.click(screen.getByRole("button", { name: "Connect" }));
}

describe("ConnectScreen", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    onConnected.mockResolvedValue(undefined);
  });

  it.each(["", "https://", "ftp://pdm.example.test"])("refuses the address %j", (value) => {
    open();
    expect(address()).toHaveFocus();
    connectTo(value);
    expect(screen.getByRole("alert")).toHaveTextContent("Enter the address of your server.");
    expect(address()).toHaveFocus();
    expect(address()).toHaveAttribute("aria-invalid", "true");
    expect(mockedSetupStatus).not.toHaveBeenCalled();
  });

  it("asks before it connects without encryption", async () => {
    mockedSetupStatus.mockResolvedValue({ state: "done" });
    open();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    connectTo("http://pdm.example.test");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "This address is not encrypted. Tick the box below, or use https.",
    );
    expect(mockedSetupStatus).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("checkbox", { name: /Connect without encryption/ }));
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() => {
      expect(onConnected).toHaveBeenCalledWith(
        { serverUrl: "http://pdm.example.test", allowInsecureHttp: true },
        { state: "done" },
      );
    });
  });

  it("does not keep the permission for an address with https", async () => {
    mockedSetupStatus.mockResolvedValue({ state: "done" });
    open({ initialServerUrl: "http://pdm.example.test", initialAllowInsecureHttp: true });
    connectTo("pdm.example.test");
    await waitFor(() => {
      expect(onConnected).toHaveBeenCalledWith(
        { serverUrl: "https://pdm.example.test", allowInsecureHttp: false },
        { state: "done" },
      );
    });
  });

  it.each([
    [
      "connect_failed",
      "No answer from pdm.example.test:8443",
      "Check the address, and that this computer is on the same network or VPN as the server.",
    ],
    [
      "request_timeout",
      "No answer from pdm.example.test:8443",
      "Check the address, and that this computer is on the same network or VPN as the server.",
    ],
    [
      "certificate_error",
      "The certificate of pdm.example.test:8443 is not trusted",
      "Ask the person who installed the server. Do not turn off encryption because of this message.",
    ],
    [
      "not_a_pdm_server",
      "This is not a Parametron server",
      "Something answered at pdm.example.test:8443, but it is not Parametron. Check the address.",
    ],
    [
      "redirect_rejected",
      "This is not a Parametron server",
      "Something answered at pdm.example.test:8443, but it is not Parametron. Check the address.",
    ],
  ])("explains %s, saves nothing and offers another try", async (code, title, text) => {
    mockedSetupStatus.mockRejectedValue({ code, message: "raw message" });
    open();
    connectTo("pdm.example.test:8443/pdm");
    expect(screen.getByRole("button", { name: "Connecting…" })).toBeDisabled();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(title);
    expect(alert).toHaveTextContent(text);
    expect(alert).not.toHaveTextContent("raw message");
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
    expect(address()).toHaveFocus();
    expect(onConnected).not.toHaveBeenCalled();

    fireEvent.change(address(), { target: { value: "other" } });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Connect" })).toBeEnabled();
  });

  it("treats an address the backend refuses as a wrong address", async () => {
    mockedSetupStatus.mockRejectedValue({ code: "url_query_or_fragment_not_allowed" });
    open();
    connectTo("pdm.example.test?a=1");
    expect(await screen.findByRole("alert")).toHaveTextContent("Enter the address of your server.");
  });
});
