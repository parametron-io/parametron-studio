import { act, render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ToastHost } from "../components/ToastHost";
import { VirtualList } from "../components/VirtualList";
import { showToast } from "../lib/toast";

function emitBenchmark(metric: string, valueMs: number, budgetMs: number, passed: boolean) {
  console.log(
    `BENCHMARK_JSON:${JSON.stringify({
      metric,
      value: Math.round(valueMs * 100) / 100,
      unit: "ms",
      budget: budgetMs,
      passed,
    })}`,
  );
}

describe("frontend interaction performance budgets", () => {
  it("renders a 10k-item virtualized list within budget", () => {
    const items = Array.from({ length: 10_000 }, (_, index) => `row-${index}`);
    const started = performance.now();
    const { unmount } = render(
      <VirtualList
        ariaLabel="Benchmark list"
        items={items}
        itemHeight={28}
        height={280}
        renderItem={(item) => item}
      />,
    );
    const elapsed = performance.now() - started;
    const options = document.querySelectorAll('[role="option"]');
    expect(options.length).toBeLessThan(40);
    const passed = elapsed <= 1500;
    emitBenchmark("virtual_list_10000_render_ms", elapsed, 1500, passed);
    expect(passed).toBe(true);
    unmount();
  });

  it("bounds toast DOM and render cost for a 200-toast burst", () => {
    const { unmount } = render(<ToastHost />);
    const started = performance.now();
    act(() => {
      for (let index = 0; index < 200; index += 1) {
        showToast(`Toast ${index}`, "info", 0);
      }
    });
    const elapsed = performance.now() - started;
    const toasts = document.querySelectorAll(".toast");
    expect(toasts.length).toBeLessThanOrEqual(5);
    const passed = elapsed <= 500;
    emitBenchmark("toast_burst_200_render_ms", elapsed, 500, passed);
    expect(passed).toBe(true);
    unmount();
  });
});
