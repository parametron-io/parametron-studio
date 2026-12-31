import { describe, expect, it } from "vitest";

import {
  addressProblem,
  connectStage,
  dateText,
  defaultRunnerAddress,
  hasConnected,
  imageVersion,
  lastSeenText,
  nameProblem,
  runnerStatus,
  webHost,
} from "./runnerView";
import type { Runner, RunnerPhase } from "./runners";

const runner = (phase: RunnerPhase, more: Partial<Runner> = {}): Runner => ({
  id: 1,
  name: "lab-runner",
  phase,
  os: "linux",
  version: "",
  cadVersion: "",
  allowsCommands: false,
  createdAt: "2026-12-14T12:00:00Z",
  ...more,
});
const check = (code: string) => ({ check: { status: "failed", code, detail: "" } });

describe("runner status", () => {
  it.each([
    ["waiting", runner("waiting"), "waiting", "waiting", "waiting"],
    ["join_expired", runner("join_expired"), "waiting", "expired", "expired"],
    ["checking", runner("checking"), "checking", "testing", "testing"],
    ["FreeCAD", runner("problem", check("freecad_failed")), "freecad_problem", "freecad", "freecad"],
    ["storage", runner("problem", check("storage_unreachable")), "storage_problem", "storage", "storage"],
    ["ready", runner("ready"), "ready", null, "ready"],
    ["working", runner("working"), "working", null, "ready"],
    ["offline", runner("offline"), "offline", null, null],
    ["update_needed", runner("update_needed"), "update_needed", null, null],
    ["unknown", runner("unknown"), "unknown", null, null],
    ["a new kind of problem", runner("problem", check("disk_full")), "unknown", null, null],
  ] as const)("%s", (_name, item, status, opened, whileConnecting) => {
    expect(runnerStatus(item)).toBe(status);
    expect(connectStage(item, false)).toBe(opened);
    expect(connectStage(item, true)).toBe(whileConnecting);
  });

  it("knows if a runner has ever connected", () => {
    expect(hasConnected(runner("waiting"))).toBe(false);
    // A new command clears the times, not the version.
    expect(hasConnected(runner("waiting", { version: "0.2.0" }))).toBe(true);
  });
});

describe("dates", () => {
  const now = new Date(2026, 11, 31, 14, 0);
  const at = (...parts: [number, number, number, number, number]) =>
    new Date(...parts).toISOString();

  it("names today and yesterday", () => {
    expect(dateText(at(2026, 11, 31, 0, 5), now)).toBe("Today");
    expect(dateText(at(2026, 11, 30, 23, 59), now)).toBe("Yesterday");
    expect(dateText(at(2026, 10, 2, 9, 0), now)).toBe("2 Nov 2026");
    expect(dateText("", now)).toBe("");
  });

  it("shows when an offline runner was seen", () => {
    const seen = (time: string) => lastSeenText(runner("offline", { lastHeartbeatAt: time }), now);
    expect(seen(at(2026, 11, 30, 18, 4))).toBe("Yesterday 18:04");
    expect(seen(at(2026, 11, 31, 9, 7))).toBe("Today 09:07");
    expect(seen(new Date(now.getTime() - 20_000).toISOString())).toBe("Just now");
    expect(lastSeenText(runner("offline"), now)).toBeNull();
  });

  it("does not depend on the clock of this computer for a connected runner", () => {
    const connected = runner("ready", { lastHeartbeatAt: at(2026, 11, 31, 13, 50) });
    expect(lastSeenText(connected, now)).toBe("Just now");
  });
});

describe("address and name", () => {
  it("reads host and port", () => {
    expect(webHost("https://pdm.acme.example")).toMatchObject({ port: "443", encrypted: true });
    expect(webHost(" http://192.168.1.20:8080/ ")).toMatchObject({
      name: "192.168.1.20",
      port: "8080",
      encrypted: false,
    });
    for (const address of ["", "pdm.acme.example", "ftp://pdm.acme.example", "https://"]) {
      expect(webHost(address)).toBeNull();
      expect(addressProblem(address)).toBe("invalid");
    }
  });

  it("refuses addresses that mean the container itself", () => {
    for (const host of ["localhost", "a.localhost", "127.0.0.1:8080", "0.0.0.0", "[::1]:80", "[::]"]) {
      expect(addressProblem(`http://${host}`)).toBe("local");
      expect(defaultRunnerAddress(`http://${host}`)).toBe("");
    }
    expect(defaultRunnerAddress("https://pdm.acme.example")).toBe("https://pdm.acme.example");
  });

  it("checks the name", () => {
    const runners = [runner("ready")];
    expect(nameProblem("  ", runners)).toBe("missing");
    expect(nameProblem("a b", runners)).toBe("invalid");
    expect(nameProblem("-a", runners)).toBe("invalid");
    expect(nameProblem("lab-runner ", runners)).toBe("taken");
    expect(nameProblem("lab-runner-2", runners)).toBeNull();
  });

  it("reads the version of the image", () => {
    expect(imageVersion("ghcr.io/parametron-io/parametron-runner:0.2.0")).toBe("0.2.0");
    expect(imageVersion("registry.example:5000/runner")).toBe("");
  });
});
