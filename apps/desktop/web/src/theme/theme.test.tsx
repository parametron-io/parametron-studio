import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ThemeSwitcher } from "../ui/ThemeSwitcher";
import { THEME_STORAGE_KEY, resolveTheme } from "./theme";
import { useTheme } from "./useTheme";

type Listener = (event: MediaQueryListEvent) => void;

let mediaListeners: Listener[] = [];
let mediaMatches = false;
const originalMatchMedia = window.matchMedia;

function installMatchMedia(initialMatches: boolean) {
  mediaMatches = initialMatches;
  mediaListeners = [];
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: mediaMatches,
    media: query,
    onchange: null,
    addEventListener: (_event: string, listener: Listener) => {
      mediaListeners.push(listener);
    },
    removeEventListener: (_event: string, listener: Listener) => {
      mediaListeners = mediaListeners.filter((candidate) => candidate !== listener);
    },
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

function ThemeHarness() {
  const { preference, resolved, setPreference } = useTheme();
  return (
    <div>
      <output data-testid="resolved-theme">{resolved}</output>
      <ThemeSwitcher preference={preference} onChange={setPreference} />
    </div>
  );
}

describe("theme preference", () => {
  beforeEach(() => {
    window.localStorage.clear();
    delete document.documentElement.dataset.theme;
    document.documentElement.style.colorScheme = "";
    installMatchMedia(false);
  });

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
    vi.restoreAllMocks();
  });

  it("resolves system, dark and light preferences", () => {
    expect(resolveTheme("system", false)).toBe("dark");
    expect(resolveTheme("system", true)).toBe("light");
    expect(resolveTheme("dark", true)).toBe("dark");
    expect(resolveTheme("light", false)).toBe("light");
  });

  it("defaults to system, applies chosen theme and persists across remount", async () => {
    const first = render(<ThemeHarness />);
    await waitFor(() => {
      expect(document.documentElement.dataset.theme).toBe("dark");
    });
    expect(screen.getByRole("button", { name: "System" })).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(screen.getByRole("button", { name: "Light" }));
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.style.colorScheme).toBe("light");
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
    expect(screen.getByRole("button", { name: "Light" })).toHaveAttribute("aria-pressed", "true");

    first.unmount();
    render(<ThemeHarness />);
    expect(screen.getByTestId("resolved-theme")).toHaveTextContent("light");
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
    expect(screen.getByRole("button", { name: "Light" })).toHaveAttribute("aria-pressed", "true");
  });

  it("follows system appearance changes while System is selected", async () => {
    installMatchMedia(true);
    render(<ThemeHarness />);
    await waitFor(() => {
      expect(document.documentElement.dataset.theme).toBe("light");
    });
    expect(screen.getByRole("button", { name: "System" })).toHaveAttribute("aria-pressed", "true");

    mediaMatches = false;
    mediaListeners.forEach((listener) => listener({ matches: false } as MediaQueryListEvent));
    await waitFor(() => {
      expect(document.documentElement.dataset.theme).toBe("dark");
    });
    expect(screen.getByTestId("resolved-theme")).toHaveTextContent("dark");

    fireEvent.click(screen.getByRole("button", { name: "Dark" }));
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
    fireEvent.click(screen.getByRole("button", { name: "System" }));
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("system");
  });

  it("falls back to system for invalid persisted values", () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "sepia");
    render(<ThemeHarness />);
    expect(screen.getByRole("button", { name: "System" })).toHaveAttribute("aria-pressed", "true");
  });
});
