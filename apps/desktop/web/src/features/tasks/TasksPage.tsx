import { Fragment, useId, useState, type RefObject } from "react";

import type { AdminTask, AdminTasks, TaskSchedule } from "../../lib/adminTasks";
import type { AuthConnectionRequest } from "../../lib/ipc";
import { ErrorDetails, ErrorNote, catalogue } from "../../ui";
import { AdminPage, type AdminView } from "../admin/AdminPage";
import { ActionButton, CopyButton } from "../admin/AdminParts";
import { adminPageStatus } from "../admin/adminStatus";
import { fill } from "../admin/adminText";
import { ScheduleDialog } from "./ScheduleDialog";
import {
  BACKUP_LINES,
  NO_FOLDER,
  isOtherClock,
  lastRunText,
  nextRunText,
  resultOf,
  scheduleText,
  unavailableText,
  type TaskId,
} from "./taskText";
import { isKnown, useTasks, type KnownTask } from "./useTasks";
import "./tasks.css";

const text = catalogue.tasks;
const PAGE_INTERVAL_MS = 15000;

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
  const { data, error, refresh, start, saved, starting, startError, news } = useTasks(connection, {
    enabled: authenticated && isInstanceAdmin,
    interval: PAGE_INTERVAL_MS,
    onAnswer,
    onForbidden,
  });
  const [editing, setEditing] = useState<{ id: TaskId; schedule: TaskSchedule } | null>(null);

  const status = adminPageStatus({ authenticated, isInstanceAdmin, offline, error });
  const { paused } = status;
  const now = new Date();

  const row = (task: KnownTask, timeZone: string) => {
    const name = text.names[task.id];
    const { schedule } = task;
    const runs = schedule ? scheduleText(schedule) : text.fixed[task.id as keyof typeof text.fixed];
    const noFolder = task.unavailable === NO_FOLDER;
    const reason = unavailableText(task);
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
                busyId={starting ? statusId : undefined}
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
          {news}
        </span>
        {startError && <ErrorNote error={startError} />}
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
          onSaved={(task) => {
            setEditing(null);
            saved(task);
          }}
        />
      )}
    </>
  );
}
