import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { invoke } from "@tauri-apps/api/core";
import {
  runnerCheck,
  runnerCreate,
  runnerGet,
  runnerReconnect,
  runnerRemove,
  runnersList,
  runnerUpdateCommand,
} from "./runners";

const mockedInvoke = vi.mocked(invoke);
const connection = { baseUrl: "https://pdm.example.test" };
const start = { serverAddress: "https://pdm.example.test", allowCommands: false };

describe("runner commands", () => {
  beforeEach(() => mockedInvoke.mockReset());

  it("call their typed backend command", async () => {
    const one = { connection, runnerId: 7 };
    const create = { connection, name: "office", projectId: 3, ...start };
    const reconnect = { ...one, ...start };
    const calls: [() => Promise<unknown>, string, unknown][] = [
      [() => runnersList(connection), "runners_list", connection],
      [() => runnerGet(one), "runner_get", one],
      [() => runnerCreate(create), "runner_create", create],
      [() => runnerReconnect(reconnect), "runner_reconnect", reconnect],
      [() => runnerCheck(one), "runner_check", one],
    ];
    for (const [call, command, request] of calls) {
      const answer = { command };
      mockedInvoke.mockResolvedValueOnce(answer);
      await expect(call()).resolves.toBe(answer);
      expect(mockedInvoke).toHaveBeenLastCalledWith(command, { request });
    }

    mockedInvoke.mockResolvedValueOnce(null);
    await expect(runnerRemove(one)).resolves.toBeUndefined();
    expect(mockedInvoke).toHaveBeenLastCalledWith("runner_remove", { request: one });

    const update = { connection, allowCommands: true };
    mockedInvoke.mockResolvedValueOnce({ command: "docker rm -f parametron-runner" });
    await expect(runnerUpdateCommand(update)).resolves.toBe("docker rm -f parametron-runner");
    expect(mockedInvoke).toHaveBeenLastCalledWith("runner_update_command", { request: update });
  });

  it("pass errors on and send nothing twice", async () => {
    const error = { code: "runner_exists", message: "runner name already exists" };
    mockedInvoke.mockRejectedValueOnce(error);
    await expect(runnerCreate({ connection, name: "office", ...start })).rejects.toBe(error);
    expect(mockedInvoke).toHaveBeenCalledTimes(1);
  });
});
