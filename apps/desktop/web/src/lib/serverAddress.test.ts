import { describe, expect, it } from "vitest";

import { completeServerAddress, hostOf, isHttpAddress, isServerAddress } from "./serverAddress";

describe("server address", () => {
  it("adds https only when the address has no scheme", () => {
    expect(completeServerAddress(" pdm.example.test ")).toBe("https://pdm.example.test");
    expect(completeServerAddress("localhost:8080")).toBe("https://localhost:8080");
    expect(completeServerAddress("http://pdm.example.test")).toBe("http://pdm.example.test");
    expect(completeServerAddress("  ")).toBe("");
  });

  it("accepts web addresses only", () => {
    expect(isServerAddress("https://pdm.example.test:8443/pdm")).toBe(true);
    for (const wrong of ["", "https://", "ftp://pdm.example.test", "https://pdm example", "https://a:b:c"]) {
      expect(isServerAddress(wrong)).toBe(false);
    }
    expect(isHttpAddress("HTTP://pdm.example.test")).toBe(true);
    expect(isHttpAddress("https://pdm.example.test")).toBe(false);
  });

  it("shows host and port without path and user", () => {
    expect(hostOf("https://pdm.example.test:8443/pdm?x=1")).toBe("pdm.example.test:8443");
    expect(hostOf("https://user:secret@pdm.example.test")).toBe("pdm.example.test");
  });
});
