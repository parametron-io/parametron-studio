import { render, screen, fireEvent } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { VirtualList } from "./VirtualList";

describe("VirtualList virtualization and keyboard navigation", () => {
  it("renders only the visible window for a large list", async () => {
    const items = Array.from({ length: 1000 }, (_, index) => `row-${index}`);
    render(
      <VirtualList
        ariaLabel="Large list"
        items={items}
        itemHeight={20}
        height={100}
        overscan={0}
        renderItem={(item) => item}
      />,
    );
    expect(screen.getByText("row-0")).toBeInTheDocument();
    expect(screen.getByText("row-4")).toBeInTheDocument();
    expect(screen.queryByText("row-50")).not.toBeInTheDocument();
    expect(screen.queryByText("row-999")).not.toBeInTheDocument();
    const list = screen.getByRole("listbox", { name: "Large list" });
    fireEvent.scroll(list, { target: { scrollTop: 500 } });
    expect(await screen.findByText("row-25")).toBeInTheDocument();
    expect(screen.queryByText("row-0")).not.toBeInTheDocument();
  });

  it("supports keyboard selection and empty state", () => {
    const onSelect = vi.fn();
    const items = ["alpha", "beta", "gamma"];
    const { rerender } = render(
      <VirtualList
        ariaLabel="Items"
        items={items}
        selectedIndex={0}
        onSelect={onSelect}
        renderItem={(item) => item}
      />,
    );
    const list = screen.getByRole("listbox", { name: "Items" });
    list.focus();
    fireEvent.keyDown(list, { key: "ArrowDown" });
    expect(onSelect).toHaveBeenLastCalledWith(1, "beta");
    fireEvent.keyDown(list, { key: "End" });
    expect(onSelect).toHaveBeenLastCalledWith(2, "gamma");
    fireEvent.keyDown(list, { key: "Home" });
    expect(onSelect).toHaveBeenLastCalledWith(0, "alpha");
    fireEvent.keyDown(list, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledTimes(4);
    expect(screen.getByRole("option", { name: "alpha" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    rerender(
      <VirtualList
        ariaLabel="Items"
        items={[]}
        emptyMessage="Nothing here"
        renderItem={(item) => item}
      />,
    );
    expect(screen.getByText("Nothing here")).toBeInTheDocument();
  });
});
