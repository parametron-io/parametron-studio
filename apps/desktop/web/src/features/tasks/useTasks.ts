import { useCallback, useEffect, useRef, useState } from "react";

import {
  adminTaskRun,
  adminTasksList,
  type AdminTask,
  type AdminTasks,
} from "../../lib/adminTasks";
import type { AuthConnectionRequest } from "../../lib/ipc";
import { errorCodeOf } from "../../lib/requestStatus";
import { showToast } from "../../lib/toast";
import { catalogue } from "../../ui";
import { fill } from "../admin/adminText";
import { useAdminData, type AdminDataOptions } from "../admin/useAdminData";
import { useRequest } from "../admin/useRequest";
import { NO_FOLDER, isKnownTask, taskProblemText, type TaskId } from "./taskText";

const text = catalogue.tasks;
/** While a task runs that can take long. */
const RUNNING_INTERVAL_MS = 3000;
/** The list of the server can be this old about the backup folder. */
const FOLDER_MEMORY_MS = 30000;

export type KnownTask = AdminTask & { id: TaskId };

export const isKnown = (task: AdminTask): task is KnownTask => isKnownTask(task.id);

/** What happened to the task that was started last, for screen readers. */
interface News {
  id: TaskId;
  kind: "starting" | "isRunning" | "noFolder";
}

/** It is still so. */
const isNews = ({ id, kind }: News, task: AdminTask) =>
  task.id === id && (kind === "isRunning" ? task.running : task.unavailable === NO_FOLDER);

function withTask(list: AdminTasks, id: string, update: (task: AdminTask) => AdminTask) {
  return { ...list, tasks: list.tasks.map((task) => (task.id === id ? update(task) : task)) };
}

/** The tasks of the server, and starting one of them. */
export function useTasks(
  connection: AuthConnectionRequest,
  { interval, ...options }: Omit<AdminDataOptions<AdminTasks>, "load">,
) {
  /** Until then a refused backup counts more than the list. */
  const noFolderUntilRef = useRef(0);
  const load = useCallback(async () => {
    const list = await adminTasksList(connection);
    return Date.now() < noFolderUntilRef.current
      ? withTask(list, "backup", (task) => ({ ...task, unavailable: NO_FOLDER }))
      : list;
  }, [connection]);
  const [running, setRunning] = useState(false);
  const { data, error, refresh, change } = useAdminData({
    ...options,
    load,
    interval: running ? RUNNING_INTERVAL_MS : interval,
  });
  // The fixed tasks are done in a moment and start again all the time.
  const nextRunning = data?.tasks.some((task) => task.schedule && task.running) ?? false;
  if (running !== nextRunning) {
    setRunning(nextRunning);
  }

  const [news, setNews] = useState<News>();
  const runRequest = useRequest("admin-task-run", taskProblemText);

  /** Tasks that were started here and are not done yet. */
  const startedRef = useRef(new Set<string>());
  useEffect(() => {
    for (const task of data?.tasks ?? []) {
      if (isKnown(task) && !task.running && startedRef.current.delete(task.id)) {
        const failed = task.lastRun?.result === "failed";
        showToast(fill(failed ? text.didFail : text.finished, { name: text.names[task.id] }));
      }
    }
  }, [data]);

  const start = (id: TaskId) => {
    const name = text.names[id];
    const started = () => {
      startedRef.current.add(id);
      setNews({ id, kind: "isRunning" });
      change((list) => withTask(list, id, (task) => ({ ...task, running: true })));
      void refresh();
    };
    setNews({ id, kind: "starting" });
    void runRequest.run(
      fill(text.runFailed, { name }),
      () => adminTaskRun({ connection, task: id }),
      started,
      (problem) => {
        const code = errorCodeOf(problem);
        if (code === "task_running") {
          // Someone else was faster. That is what was wanted.
          started();
          return true;
        }
        if (code === NO_FOLDER) {
          noFolderUntilRef.current = Date.now() + FOLDER_MEMORY_MS;
          setNews({ id, kind: "noFolder" });
          change((list) => withTask(list, id, (task) => ({ ...task, unavailable: NO_FOLDER })));
          return true;
        }
        setNews(undefined);
        void refresh();
        return false;
      },
    );
  };

  const saved = (answer: AdminTask) => {
    showToast(text.saved);
    change((list) =>
      withTask(list, answer.id, (task) => ({
        ...answer,
        unavailable: answer.unavailable ?? task.unavailable,
      })),
    );
    void refresh();
  };

  const spoken =
    news && (news.kind === "starting" || data?.tasks.some((task) => isNews(news, task)))
      ? fill(text[news.kind], { name: text.names[news.id] })
      : "";
  return {
    data,
    error,
    refresh,
    start,
    /** The schedule of a task was saved. */
    saved,
    /** A start that the server has not answered yet. */
    starting: runRequest.busy,
    /** Why the last start was refused. */
    startError: runRequest.error,
    /** What happened to the last start, for a `status` of the page. */
    news: spoken,
  };
}
