import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { AdminMenu } from "./AdminMenu";
import { ADMIN_MENU, type AdminMenuEntry, type AdminPageName } from "./adminPages";

const entry = (title: string): AdminMenuEntry => ({
  page: title as AdminPageName,
  title,
  route: { name: "runners" },
});

describe("AdminMenu", () => {
  it("has only the pages that exist, and no line for a group without them", () => {
    render(<AdminMenu route={{ name: "runners" }} onNavigate={vi.fn()} />);
    expect(ADMIN_MENU.flat().map(({ title }) => title)).toEqual([
      "Overview",
      "Users",
      "Projects",
      "Settings",
      "Runners",
      "Webhooks",
      "Tasks",
      "Activity",
      "Server",
    ]);
    // All three groups have pages.
    expect(screen.getAllByRole("separator")).toHaveLength(2);
  });

  it("has a line between groups", () => {
    const menu = [[entry("Users")], [], [entry("Tasks"), entry("Hooks")], [entry("Server")]];
    render(<AdminMenu route={{ name: "runners" }} onNavigate={vi.fn()} menu={menu} />);
    const names = [...screen.getByRole("navigation", { name: "Admin" }).children].map(
      (item) => item.textContent || "line",
    );
    expect(names).toEqual(["Users", "line", "Tasks", "Hooks", "line", "Server"]);
  });

  it("leads from one runner to the list, but does not open the same page twice", () => {
    const onNavigate = vi.fn();
    const { rerender } = render(
      <AdminMenu
        route={{ name: "runner", runnerId: 1, runnerName: "lab-runner" }}
        onNavigate={onNavigate}
      />,
    );
    const runners = within(screen.getByRole("navigation")).getByRole("button", { name: "Runners" });
    expect(runners).toHaveAttribute("aria-current", "page");
    fireEvent.click(runners);
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith({ name: "runners" });
    rerender(<AdminMenu route={{ name: "runners" }} onNavigate={onNavigate} />);
    fireEvent.click(runners);
    expect(onNavigate).toHaveBeenCalledTimes(1);
  });
});
