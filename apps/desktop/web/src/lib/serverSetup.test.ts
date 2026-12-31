import { afterEach, describe, expect, it, vi } from "vitest";

import {
  formatSetupCode,
  isCompleteSetupCode,
  isEmailAddress,
  logoBase64,
  passwordProblem,
  readLogo,
  timeIn,
  timeZones,
  usernameProblem,
} from "./serverSetup";

describe("server setup entries", () => {
  it.each([
    ["k7qf2m9x", "K7QF-2M9X"],
    [" K7QF - 2m9x ", "K7QF-2M9X"],
    ["k7qf", "K7QF"],
    ["k7qf2", "K7QF-2"],
    ["K7QF-2M9XAB", "K7QF-2M9X"],
  ])("formats the code %j", (typed, shown) => {
    expect(formatSetupCode(typed)).toBe(shown);
  });

  it("knows a complete code", () => {
    expect(isCompleteSetupCode("K7QF-2M9X")).toBe(true);
    expect(isCompleteSetupCode("K7QF-2M9")).toBe(false);
  });

  it.each([
    ["", "missing"],
    ["elif kaya", "characters"],
    [".elif", "characters"],
    ["a".repeat(65), "characters"],
    ["Admin", "reserved"],
    ["elif.kaya", null],
  ])("checks the username %j", (username, problem) => {
    expect(usernameProblem(username)).toBe(problem);
  });

  it("checks email and password like the server", () => {
    expect(isEmailAddress("elif@acme.example")).toBe(true);
    expect(isEmailAddress("elif@")).toBe(false);
    expect(isEmailAddress(`${"a".repeat(250)}@b.example`)).toBe(false);
    expect(passwordProblem("1234567")).toBe("short");
    expect(passwordProblem("12345678")).toBeNull();
    expect(passwordProblem("a".repeat(256))).toBeNull();
    expect(passwordProblem("a".repeat(257))).toBe("long");
    // The server counts bytes.
    expect(passwordProblem("ş".repeat(129))).toBe("long");
  });

  it("lists every time zone once, with the one of this computer", () => {
    const zones = timeZones("Mars/Base");
    expect(zones).toContain("Mars/Base");
    expect(zones).toContain("UTC");
    expect(new Set(zones).size).toBe(zones.length);
    expect(timeIn("Asia/Tokyo", new Date("2026-01-01T00:05:00Z"))).toBe("09:05");
  });
});

describe("readLogo", () => {
  function pictureOf(width: number, height: number, broken = false) {
    vi.stubGlobal(
      "Image",
      class {
        naturalWidth = width;
        naturalHeight = height;
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        set src(_value: string) {
          queueMicrotask(() => (broken ? this.onerror : this.onload)?.());
        }
      },
    );
  }
  const file = (type = "image/png", size = 4) =>
    new File([new Uint8Array(size)], "logo", { type });

  afterEach(() => vi.unstubAllGlobals());

  it("reads a picture of the largest size", async () => {
    pictureOf(4096, 4096);
    const result = await readLogo(file("image/jpeg", 1024 * 1024));
    expect("logo" in result && result.logo).toMatch(/^data:image\/jpeg;base64,/);
    expect(logoBase64("data:image/png;base64,QUJD")).toBe("QUJD");
    expect(logoBase64("")).toBeUndefined();
  });

  it("refuses other files, large files, broken and huge pictures", async () => {
    pictureOf(10, 10);
    expect(await readLogo(file("image/gif"))).toEqual({ problem: "file" });
    expect(await readLogo(file("image/png", 1024 * 1024 + 1))).toEqual({ problem: "file" });
    pictureOf(0, 0, true);
    expect(await readLogo(file())).toEqual({ problem: "file" });
    pictureOf(4097, 10);
    expect(await readLogo(file())).toEqual({ problem: "pixels" });
  });
});
