import { expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { invoke } from "@tauri-apps/api/core";
import { adminServerEmailTest, adminServerGet, adminServerStorageTest } from "./adminServer";

it("calls the typed backend commands", async () => {
  const connection = { baseUrl: "https://pdm.example.test" };
  const email = { connection, to: "elif@acme.example" };
  const calls: [() => Promise<unknown>, string, unknown][] = [
    [() => adminServerGet(connection), "admin_server_get", connection],
    [() => adminServerStorageTest(connection), "admin_server_storage_test", connection],
    [() => adminServerEmailTest(email), "admin_server_email_test", email],
  ];
  for (const [call, command, request] of calls) {
    const answer = { command };
    vi.mocked(invoke).mockResolvedValueOnce(answer);
    await expect(call()).resolves.toBe(answer);
    expect(invoke).toHaveBeenLastCalledWith(command, { request });
  }
});
