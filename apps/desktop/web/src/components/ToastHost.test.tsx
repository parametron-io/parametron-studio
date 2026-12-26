import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { showToast } from "../lib/toast";
import { ToastHost } from "./ToastHost";

describe("ToastHost accessible live region", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows bounded toasts, dismisses manually, and auto-dismisses", () => {
    vi.useFakeTimers();
    render(<ToastHost />);
    const region = screen.getByRole("status", { name: "Status notifications" });
    expect(region).toHaveAttribute("aria-live", "polite");

    act(() => {
      for (let index = 0; index < 7; index += 1) {
        showToast(`Toast ${index}`, index % 2 === 0 ? "success" : "error", 1000);
      }
    });
    expect(screen.getByText("Toast 6")).toBeInTheDocument();
    expect(screen.queryByText("Toast 0")).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Dismiss notification" })).toHaveLength(5);

    fireEvent.click(screen.getAllByRole("button", { name: "Dismiss notification" })[0]);
    expect(screen.queryByText("Toast 2")).not.toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1100);
    });
    expect(screen.queryByText("Toast 6")).not.toBeInTheDocument();
  });
});
