import { expect, it, vi } from "vitest";

vi.mock("./invoke", () => ({ invoke: vi.fn() }));

import { adminActivityList, adminJobCancel, adminJobRetry, adminJobsList } from "./adminActivity";
import { invoke } from "./invoke";

it("sends every request as it was given", async () => {
  const connection = { baseUrl: "https://pdm.example.test" };
  const calls: [string, (request: never) => Promise<unknown>, object][] = [
    ["admin_jobs_list", adminJobsList, { connection, before: 5 }],
    ["admin_job_cancel", adminJobCancel, { connection, job: 41 }],
    ["admin_job_retry", adminJobRetry, { connection, job: 41 }],
    ["admin_activity_list", adminActivityList, { connection, group: "", search: "a", downTo: 5 }],
  ];
  for (const [command, send, request] of calls) {
    await send(request as never);
    expect(invoke).toHaveBeenLastCalledWith(command, { request });
  }
});
