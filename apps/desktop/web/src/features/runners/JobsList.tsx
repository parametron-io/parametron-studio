import { Fragment, useId, useState } from "react";

import { adminJobCancel, adminJobRetry, type AdminJob } from "../../lib/adminActivity";
import type { AuthConnectionRequest } from "../../lib/ipc";
import { showToast } from "../../lib/toast";
import type { AppRoute } from "../../shell/route";
import { ErrorDetails, ErrorNote, catalogue } from "../../ui";
import { ActionButton, LinkButton, Message } from "../admin/AdminParts";
import { KeepPlace, PlaceLinks, ShowOlder } from "../admin/ListParts";
import { fill } from "../admin/adminText";
import type { OlderEntries } from "../admin/useAdminList";
import { useOpenPlace } from "../admin/useOpenPlace";
import { useRequest } from "../admin/useRequest";
import { failureText, jobProblemText, jobStatus, jobTime, type JobStatus } from "./jobText";

const text = catalogue.jobs;

const DOTS: Record<JobStatus, string> = {
  waiting: "admin-dot-warn",
  running: "",
  done: "",
  failed: "admin-dot-bad",
  cancelled: "admin-dot-open",
  unknown: "admin-dot-open",
};

/** The jobs of every project, newest first. */
export function JobsList({
  connection,
  jobs,
  more,
  older,
  runnerIds,
  now,
  paused,
  onNavigate,
  onRefresh,
}: {
  connection: AuthConnectionRequest;
  jobs: AdminJob[];
  more: boolean;
  older: OlderEntries;
  /** The runners that have a page. */
  runnerIds: ReadonlySet<number>;
  now: Date;
  paused: boolean;
  onNavigate: (route: AppRoute) => void;
  onRefresh: () => Promise<void>;
}) {
  const busyId = useId();
  const reasonId = useId();
  const openPlace = useOpenPlace(connection, onNavigate);
  const { busy, error, run } = useRequest("job-change", jobProblemText);
  const [working, setWorking] = useState("");
  const [opened, setOpened] = useState<ReadonlySet<number>>(new Set());

  if (jobs.length === 0) {
    return (
      <Message title={text.emptyTitle}>
        <p>{text.emptyText}</p>
      </Message>
    );
  }

  const change = (job: AdminJob, kind: "cancel" | "retry") => {
    setWorking(fill(text.working[kind], { id: String(job.id) }));
    void run(
      text.failed[kind],
      async () => {
        await (kind === "cancel" ? adminJobCancel : adminJobRetry)({ connection, job: job.id });
        await onRefresh();
      },
      () => showToast(text.changed[kind]),
      () => {
        // The list may be out of date.
        void onRefresh();
        return false;
      },
    );
  };
  const toggle = (id: number) =>
    setOpened((before) => {
      const after = new Set(before);
      if (!after.delete(id)) after.add(id);
      return after;
    });

  const row = (job: AdminJob) => {
    const status = jobStatus(job);
    const number = `#${job.id}`;
    const open = status === "failed" && opened.has(job.id);
    const kind = job.canCancel ? "cancel" : job.canRetry ? "retry" : null;
    return (
      <Fragment key={job.id}>
        <tr>
          <td>
            <b>
              {status === "failed" ? (
                <button
                  type="button"
                  className="admin-link"
                  aria-expanded={open}
                  aria-controls={open ? `${reasonId}-${job.id}` : undefined}
                  aria-label={fill(text.why, { id: String(job.id) })}
                  title={fill(text.why, { id: String(job.id) })}
                  onClick={() => toggle(job.id)}
                >
                  {number}
                </button>
              ) : (
                number
              )}
            </b>
          </td>
          <td>
            <PlaceLinks
              project={job.project}
              repository={job.repository}
              onNavigate={onNavigate}
              onOpen={(project, repository) => void openPlace(project, repository)}
            />
          </td>
          <td>
            {!job.runner ? (
              status === "waiting" && <span className="admin-muted">{text.noneFree}</span>
            ) : runnerIds.has(job.runner.id) ? (
              <LinkButton
                onClick={() =>
                  job.runner &&
                  onNavigate({
                    name: "runner",
                    runnerId: job.runner.id,
                    runnerName: job.runner.name,
                  })
                }
              >
                {job.runner.name}
              </LinkButton>
            ) : (
              job.runner.name
            )}
          </td>
          <td className="admin-time">{jobTime(job, now)}</td>
          <td>
            <span className="admin-status">
              <i className={`admin-dot ${DOTS[status]}`} aria-hidden="true" />
              {text.status[status]}
            </span>
          </td>
          <td className="admin-cell-end">
            {kind && (
              <ActionButton
                variant="secondary"
                paused={paused}
                busyId={busy ? busyId : undefined}
                aria-label={fill(text.labels[kind], { id: String(job.id) })}
                onClick={() => change(job, kind)}
              >
                {text[kind]}
              </ActionButton>
            )}
          </td>
        </tr>
        {open && (
          <tr id={`${reasonId}-${job.id}`} className="jobs-reason">
            <td colSpan={6}>
              <p>{failureText(job)}</p>
              <ErrorDetails details={job.failure?.code ?? ""} />
            </td>
          </tr>
        )}
      </Fragment>
    );
  };

  return (
    <>
      <span className="admin-hidden" role="status" id={busyId}>
        {busy && working}
      </span>
      {error && <ErrorNote error={error} />}
      <section className="admin-box">
        <KeepPlace list={connection}>
          <table className="admin-table admin-list jobs-table">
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
            <tbody>{jobs.map(row)}</tbody>
          </table>
        </KeepPlace>
        {more && <ShowOlder older={older} paused={paused} />}
      </section>
    </>
  );
}
