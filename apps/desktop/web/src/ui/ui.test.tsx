import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { Button } from "./Button";
import { Dialog } from "./Dialog";
import { EmptyState } from "./EmptyState";
import { ErrorMessage } from "./ErrorMessage";
import { Input } from "./Input";
import { catalogue } from "./catalogue";

function DialogHarness() {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" onClick={() => setOpen(true)}>
        Open dialog
      </button>
      <Dialog
        open={open}
        title="Test dialog"
        onClose={() => setOpen(false)}
        footer={
          <>
            <button type="button" onClick={() => setOpen(false)}>
              {catalogue.common.cancel}
            </button>
            <button type="button">Confirm</button>
          </>
        }
      >
        <Input label="Name" defaultValue="Part" />
      </Dialog>
    </div>
  );
}

describe("shared UI components", () => {
  it("renders button variants with safe default type and disabled state", () => {
    const onClick = vi.fn();
    render(
      <div>
        <Button onClick={onClick}>Primary action</Button>
        <Button variant="secondary" type="submit">
          Secondary action
        </Button>
        <Button variant="danger" disabled>
          Danger action
        </Button>
      </div>,
    );
    const primary = screen.getByRole("button", { name: "Primary action" });
    expect(primary).toHaveAttribute("type", "button");
    expect(primary).toHaveClass("ui-button-primary");
    fireEvent.click(primary);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Secondary action" })).toHaveAttribute("type", "submit");
    expect(screen.getByRole("button", { name: "Danger action" })).toBeDisabled();
  });

  it("renders labelled input with hint and error accessibility wiring", () => {
    render(
      <Input
        label="Project name"
        hint="Used in the workspace path"
        error="Project name is required"
        value=""
        onChange={() => undefined}
      />,
    );
    const input = screen.getByLabelText("Project name");
    expect(input).toHaveAttribute("aria-invalid", "true");
    const describedBy = input.getAttribute("aria-describedby") ?? "";
    expect(describedBy).toContain("-hint");
    expect(describedBy).toContain("-error");
    expect(screen.getByRole("alert")).toHaveTextContent("Project name is required");
    expect(screen.getByText("Used in the workspace path")).toBeInTheDocument();
  });

  it("renders catalogue-backed empty state and error message", () => {
    render(
      <div>
        <EmptyState action={<Button>Create project</Button>} />
        <ErrorMessage message="PDM did not respond" />
      </div>,
    );
    expect(screen.getByRole("status")).toHaveTextContent(catalogue.empty.defaultTitle);
    expect(screen.getByRole("status")).toHaveTextContent(catalogue.empty.defaultDescription);
    expect(screen.getByRole("alert")).toHaveTextContent(catalogue.errors.defaultTitle);
    expect(screen.getByRole("alert")).toHaveTextContent("PDM did not respond");
  });

  it("traps dialog focus, closes on Escape and returns focus to the opener", async () => {
    render(<DialogHarness />);
    const opener = screen.getByRole("button", { name: "Open dialog" });
    opener.focus();
    fireEvent.click(opener);

    const dialog = screen.getByRole("dialog", { name: "Test dialog" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    const close = screen.getByRole("button", { name: catalogue.dialog.close });
    const confirm = screen.getByRole("button", { name: "Confirm" });
    await waitFor(() => {
      expect(document.activeElement).toBe(close);
    });

    confirm.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(confirm);

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(document.activeElement).toBe(opener);
  });

  it("starts on the marked button and works without a close button", () => {
    render(
      <Dialog
        open
        title="Remove"
        closeButton={false}
        onClose={vi.fn()}
        footer={
          <Button variant="secondary" data-dialog-focus>
            Cancel
          </Button>
        }
      >
        <button type="button">Copy</button>
      </Dialog>,
    );
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    expect(screen.queryByRole("button", { name: catalogue.dialog.close })).not.toBeInTheDocument();
  });

  it("leaves the keyboard alone while sign-in covers the page of the dialog", () => {
    const onClose = vi.fn();
    render(
      <div {...{ inert: true }}>
        <Dialog open title="Covered" onClose={onClose}>
          <button type="button">Inside</button>
        </Dialog>
      </div>,
    );
    expect(fireEvent.keyDown(document.body, { key: "Tab" })).toBe(true);
    expect(fireEvent.keyDown(document.body, { key: "Escape" })).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes dialog from close button and backdrop", () => {
    render(<DialogHarness />);
    const opener = screen.getByRole("button", { name: "Open dialog" });
    opener.focus();
    fireEvent.click(opener);
    fireEvent.click(screen.getByRole("button", { name: catalogue.dialog.close }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(document.activeElement).toBe(opener);

    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole("dialog");
    const backdrop = dialog.parentElement as HTMLElement;
    fireEvent.mouseDown(backdrop);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(document.activeElement).toBe(opener);
  });
});
