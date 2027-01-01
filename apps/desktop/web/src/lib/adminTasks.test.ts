import { expect, it, vi } from "vitest";

vi.mock("./invoke", () => ({ invoke: vi.fn() }));

import { adminTaskRun, adminTaskSchedule, adminTasksList } from "./adminTasks";
import { invoke } from "./invoke";

it("sends every request as it was given", async () => {
  const connection = { baseUrl: "https://pdm.example.test" };
  const schedule = { every: "day", at: "02:30", keep: 7 } as const;
  await adminTasksList(connection);
  expect(invoke).toHaveBeenLastCalledWith("admin_tasks_list", { request: connection });
  await adminTaskRun({ connection, task: "backup" });
  expect(invoke).toHaveBeenLastCalledWith("admin_task_run", {
    request: { connection, task: "backup" },
  });
  await adminTaskSchedule({ connection, task: "backup", schedule });
  expect(invoke).toHaveBeenLastCalledWith("admin_task_schedule", {
    request: { connection, task: "backup", schedule },
  });
});
