import { Fragment, useCallback, useEffect, useId, useRef, useState, type RefObject } from "react";

import {
  adminTaskRun,
  adminTasksList,
  type AdminTask,
  type AdminTasks,
  type TaskSchedule,
} from "../../lib/adminTasks";
import type { AuthConnectionRequest } from "../../lib/ipc";
import { errorCodeOf } from "../../lib/requestStatus";
import { showToast } from "../../lib/toast";
import { ErrorDetails, ErrorNote, catalogue } from "../../ui";
import { AdminPage, type AdminView } from "../admin/AdminPage";
import { ActionButton, CopyButton } from "../admin/AdminParts";
import { adminPageStatus } from "../admin/adminStatus";
import { fill } from "../admin/adminText";
import { useAdminData } from "../admin/useAdminData";
import { useRequest } from "../admin/useRequest";
import { ScheduleDialog } from "./ScheduleDialog";
import {
  BACKUP_LINES,
  isKnownTask,
  isOtherClock,
  lastRunText,
  nextRunText,
  resultOf,
  scheduleText,
  taskProblemText,
  type TaskId,
} from "./taskText";
import "./tasks.css";

const text = catalogue.tasks;
const PAGE_INTERVAL_MS = 15000;
/** While a task runs that can take long. */
const RUNNING_INTERVAL_MS = 3000;
/** The list of the server can be this old about the backup folder. */
const FOLDER_MEMORY_MS = 30000;
const NO_FOLDER = "no_backup_folder";

type KnownTask = AdminTask & { id: TaskId };

const isKnown = (task: AdminTask): task is KnownTask => isKnownTask(task.id);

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

function LastRun({ task, now }: { task: AdminTask; now: Date }) {
  const result = task.lastRun && resultOf(task.lastRun);
  return (
    <>
      {task.running ? (
        <span className="admin-status">
          <i className="admin-dot admin-dot-warn" aria-hidden="true" />
          {text.running}
        </span>
      ) : (
        lastRunText(task, now)
      )}
      {result && (
        <div className="tasks-small">
          {result.bad ? (
            <span className="admin-status">
              <i className="admin-dot admin-dot-bad" aria-hidden="true" />
              {result.text}
            </span>
          ) : (
            result.text
          )}
          <ErrorDetails details={result.code ?? ""} />
        </div>
      )}
    </>
  );
}

function NoFolder() {
  return (
    <div className="admin-note admin-note-warn">
      <b>{text.noFolder}</b>
      <p>{text.noFolderHow}</p>
      {/* The keyboard can scroll it. */}
      <pre className="admin-mono" tabIndex={0} role="group" aria-label={text.noFolderLines}>
        {BACKUP_LINES}
      </pre>
      <CopyButton
        text={BACKUP_LINES}
        label={text.copyLines}
        done={text.linesCopied}
        component="admin-tasks-copy"
      />
    </div>
  );
}

/** What the server does by itself, when, and what came out. */
export function TasksPage({
  connection,
  authenticated,
  isInstanceAdmin,
  offline,
  headingRef,
  onAnswer,
  onForbidden,
}: {
  connection: AuthConnectionRequest;
  authenticated: boolean;
  isInstanceAdmin: boolean;
  /** Another request, or the computer, has no connection. */
  offline: boolean;
  headingRef: RefObject<HTMLHeadingElement | null>;
  /** The server answered. */
  onAnswer: () => void;
  /** The server says that the user is not an administrator. */
  onForbidden: () => void;
}) {
  const statusId = useId();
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
    load,
    enabled: authenticated && isInstanceAdmin,
    interval: running ? RUNNING_INTERVAL_MS : PAGE_INTERVAL_MS,
    onAnswer,
    onForbidden,
  });
  // The fixed tasks are done in a moment and start again all the time.
  const nextRunning = data?.tasks.some((task) => task.schedule && task.running) ?? false;
  if (running !== nextRunning) {
    setRunning(nextRunning);
  }

  const [news, setNews] = useState<News>();
  const [editing, setEditing] = useState<{ id: TaskId; schedule: TaskSchedule } | null>(null);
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

  const status = adminPageStatus({ authenticated, isInstanceAdmin, offline, error });
  const { paused } = status;
  const now = new Date();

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
    setEditing(null);
    showToast(text.saved);
    change((list) =>
      withTask(list, answer.id, (task) => ({
        ...answer,
        unavailable: answer.unavailable ?? task.unavailable,
      })),
    );
    void refresh();
  };

  const row = (task: KnownTask, timeZone: string) => {
    const name = text.names[task.id];
    const { schedule } = task;
    const runs = schedule ? scheduleText(schedule) : text.fixed[task.id as keyof typeof text.fixed];
    const noFolder = task.unavailable === NO_FOLDER;
    const reason = noFolder ? text.noFolder : task.unavailable ? text.unavailable : undefined;
    return (
      <Fragment key={task.id}>
        <tr>
          <td>
            <div className="tasks-what">
              <b>{name}</b>
              <div className="tasks-small">{text.descriptions[task.id]}</div>
            </div>
          </td>
          <td>
            {runs ?? <span className="admin-muted">{text.off}</span>}
            {!schedule && <div className="tasks-small">{text.alwaysOn}</div>}
            {schedule && runs && isOtherClock(timeZone, now) && (
              <div className="tasks-small">{fill(text.zoneTime, { zone: timeZone })}</div>
            )}
          </td>
          <td>
            <LastRun task={task} now={now} />
          </td>
          <td>{nextRunText(task, now)}</td>
          <td>
            <div className="admin-actions">
              <ActionButton
                variant="secondary"
                paused={paused}
                reason={
                  reason ?? (task.running ? fill(text.isRunning, { name }) : undefined)
                }
                busyId={runRequest.busy ? statusId : undefined}
                aria-label={`${task.running ? text.running : text.runNow}: ${name}`}
                onClick={() => start(task.id)}
              >
                {task.running ? text.running : text.runNow}
              </ActionButton>
              {schedule && (
                <ActionButton
                  variant="secondary"
                  paused={paused}
                  reason={reason}
                  aria-label={`${text.schedule}: ${name}`}
                  onClick={() => setEditing({ id: task.id, schedule })}
                >
                  {text.schedule}
                </ActionButton>
              )}
            </div>
          </td>
        </tr>
        {noFolder && (
          <tr className="tasks-folder">
            <td colSpan={5}>
              <NoFolder />
            </td>
          </tr>
        )}
      </Fragment>
    );
  };

  const viewOf = ({ tasks, timeZone }: AdminTasks): AdminView => ({
    title: text.title,
    lead: text.lead,
    body: (
      <>
        <span className="admin-hidden" role="status" id={statusId}>
          {news &&
            (news.kind === "starting" || tasks.some((task) => isNews(news, task))) &&
            fill(text[news.kind], { name: text.names[news.id] })}
        </span>
        {runRequest.error && <ErrorNote error={runRequest.error} />}
        <section className="admin-box">
          <table className="admin-table admin-list tasks-table">
            <thead>
              <tr>
                {Object.entries(text.columns).map(([key, label]) => (
                  <th scope="col" key={key}>
                    {label}
                  </th>
                ))}
                <th scope="col">
                  <span className="admin-hidden">{text.action}</span>
                </th>
              </tr>
            </thead>
            <tbody>{tasks.filter(isKnown).map((task) => row(task, timeZone))}</tbody>
          </table>
        </section>
      </>
    ),
  });

  const edited = editing && data?.tasks.find((task) => task.id === editing.id);
  return (
    <>
      <AdminPage
        name={text.title}
        view={data && viewOf(data)}
        loaded={data !== null}
        error={error}
        errorTitle={text.errorTitle}
        errorText={text.errorText}
        status={status}
        headingRef={headingRef}
        onRetry={() => void refresh()}
      />
      {data && editing && edited && isKnown(edited) && !status.denied && (
        <ScheduleDialog
          connection={connection}
          task={edited}
          schedule={editing.schedule}
          timeZone={data.timeZone}
          paused={paused}
          onClose={() => setEditing(null)}
          onSaved={saved}
        />
      )}
    </>
  );
}
