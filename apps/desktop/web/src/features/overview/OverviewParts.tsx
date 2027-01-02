import { useEffect, useRef, useState, type ReactNode } from "react";

import type { AdminServer } from "../../lib/adminServer";
import type { AdminTask } from "../../lib/adminTasks";
import { errorDetails, errorMessageOf, sentence } from "../../lib/errors";
import { errorCodeOf, isNetworkError } from "../../lib/requestStatus";
import type { AdminRoute } from "../../shell/route";
import { Button, ErrorDetails, catalogue } from "../../ui";
import { Box, LinkButton } from "../admin/AdminParts";
import { fill, inSentence } from "../admin/adminText";
import { STATE_DOTS } from "../admin/serverText";
import { lastRunText, nextRunText, resultOf, unavailableText } from "../tasks/taskText";
import {
  SHOWN_ROWS,
  healthTiles,
  type AttentionRow,
  type Part,
  type Step,
  type StepKey,
} from "./overviewText";

const text = catalogue.overview;
const adminText = catalogue.admin;

/** One part of the page that could not be loaded. */
export interface Failure {
  key: string;
  title: string;
  error: unknown;
  retry: () => void;
}

const failureText = ({ error }: Failure) =>
  isNetworkError(error)
    ? adminText.noConnection
    : errorCodeOf(error) === "server_too_old"
      ? sentence(errorMessageOf(error, text.failedText))
      : text.failedText;

const Dot = ({ kind }: { kind: string }) => (
  <i className={`admin-dot ${kind}`} aria-hidden="true" />
);

function Loading() {
  return (
    <div className="admin-skeleton-row" aria-busy="true">
      <span className="admin-skeleton" role="img" aria-label={adminText.loading} />
    </div>
  );
}

/** A dot, what it is about, and a button in one line with the others. */
function Row({
  dot,
  title,
  children,
  end,
}: {
  dot: string;
  title: ReactNode;
  children?: ReactNode;
  end: ReactNode;
}) {
  return (
    <li className="overview-row">
      <Dot kind={dot} />
      <div>
        <h3>{title}</h3>
        <div className="overview-small">{children}</div>
      </div>
      {end}
    </li>
  );
}

function FailureRow({ failure }: { failure: Failure }) {
  return (
    <Row
      dot="admin-dot-open"
      title={failure.title}
      end={
        <Button
          variant="secondary"
          aria-label={`${adminText.tryAgain}: ${failure.title}`}
          onClick={failure.retry}
        >
          {adminText.tryAgain}
        </Button>
      }
    >
      {failureText(failure)}
      <ErrorDetails details={errorDetails(failure.error)} />
    </Row>
  );
}

/** How the four parts of the server are. Each one opens the Server page. */
export function Health({
  server,
  failure,
  onOpen,
}: {
  server: AdminServer | null;
  failure?: Failure;
  onOpen: () => void;
}) {
  if (!server) {
    return (
      <section className="admin-box" aria-label={text.healthLabel}>
        {failure ? (
          <ul className="overview-rows">
            <FailureRow failure={failure} />
          </ul>
        ) : (
          <Loading />
        )}
      </section>
    );
  }
  return (
    <section className="overview-health" aria-label={text.healthLabel}>
      {healthTiles(server).map(({ key, state, status, detail }) => (
        <button type="button" key={key} onClick={onOpen}>
          <span className="overview-name">{text.health[key]}</span>{" "}
          <b>
            <Dot kind={STATE_DOTS[status]} />
            {state}
          </b>{" "}
          <span className="overview-small">{detail}</span>
        </button>
      ))}
    </section>
  );
}

function Parts({ parts, onNavigate }: { parts: Part[]; onNavigate: (route: AdminRoute) => void }) {
  return parts.map((part, index) =>
    typeof part === "string" ? (
      part
    ) : (
      <LinkButton key={index} onClick={() => onNavigate(part.route)}>
        {part.name}
      </LinkButton>
    ),
  );
}

export function Attention({
  rows,
  failures,
  loading,
  onNavigate,
  onSchedule,
}: {
  rows: AttentionRow[];
  /** They say what is not known, after everything that is. */
  failures: Failure[];
  /** Some parts have not answered yet. */
  loading: boolean;
  onNavigate: (route: AdminRoute) => void;
  onSchedule: () => void;
}) {
  const [all, setAll] = useState(false);
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (all) {
      // "Show all" is gone. The first row that was hidden takes its place.
      listRef.current?.children[SHOWN_ROWS]?.querySelector<HTMLElement>(".ui-button")?.focus();
    }
  }, [all]);
  const shown = all ? rows : rows.slice(0, SHOWN_ROWS);
  const title =
    rows.length > 0
      ? fill(text.attentionCount, { count: String(rows.length) })
      : text.attention;
  return (
    <Box title={title} rows>
      {(rows.length > 0 || failures.length > 0) && (
        <ul className="overview-rows" ref={listRef}>
          {shown.map(({ key, level, title: name, text: why, details, button, action }) => (
            <Row
              key={key}
              dot={`admin-dot-${level}`}
              title={<Parts parts={name} onNavigate={onNavigate} />}
              end={
                <Button
                  variant="secondary"
                  aria-label={`${button}: ${name.map((part) => (typeof part === "string" ? part : part.name)).join("")}`}
                  onClick={() => (action === "schedule" ? onSchedule() : onNavigate(action))}
                >
                  {button}
                </Button>
              }
            >
              <Parts parts={why} onNavigate={onNavigate} />
              <ErrorDetails details={details ?? ""} />
            </Row>
          ))}
          {shown.length === rows.length &&
            failures.map((failure) => <FailureRow key={failure.key} failure={failure} />)}
        </ul>
      )}
      {shown.length < rows.length && (
        <div className="admin-older">
          <Button variant="secondary" onClick={() => setAll(true)}>
            {text.showAll}
          </Button>
        </div>
      )}
      {loading ? (
        <Loading />
      ) : (
        rows.length === 0 &&
        failures.length === 0 && (
          <div className="admin-message">
            <h3>{text.nothingTitle}</h3>
            <p>{text.nothingText}</p>
          </div>
        )
      )}
    </Box>
  );
}

/** What came out of the last backup, and when the next one runs. */
export function LastBackup({
  backup,
  failure,
  now,
  children,
}: {
  /** Missing while it is not known. */
  backup?: AdminTask;
  failure?: Failure;
  now: Date;
  /** The button, and what it says. */
  children: ReactNode;
}) {
  if (!backup) {
    return (
      <Box title={text.lastBackup}>
        <p className="admin-muted">{failure ? failure.title : adminText.loading}</p>
      </Box>
    );
  }
  const result = backup.lastRun && resultOf(backup.lastRun);
  const next = nextRunText(backup, now);
  const unavailable = unavailableText(backup);
  return (
    <Box title={text.lastBackup}>
      <div>
        <span className="admin-status">
          <Dot
            kind={
              backup.running
                ? "admin-dot-warn"
                : result?.bad
                  ? "admin-dot-bad"
                  : result
                    ? ""
                    : "admin-dot-open"
            }
          />
          {backup.running ? catalogue.tasks.running : lastRunText(backup, now)}
        </span>
        <div className="overview-small">
          {[
            !backup.running && result && sentence(result.text),
            next && fill(text.next, { time: inSentence(next) }),
            unavailable && sentence(unavailable),
          ]
            .filter(Boolean)
            .join(" ")}
          {!backup.running && <ErrorDetails details={result?.code ?? ""} />}
        </div>
      </div>
      {children}
    </Box>
  );
}

export interface ServerFact {
  label: string;
  value: string;
  /** 0 to 1, for the bar. */
  used?: number;
  almostFull?: boolean;
  route: AdminRoute;
}

export function OnServer({
  facts,
  onNavigate,
}: {
  facts: ServerFact[];
  onNavigate: (route: AdminRoute) => void;
}) {
  return (
    <Box title={text.onServer} rows>
      {facts.map(({ label, value, used, almostFull, route }) => (
        <button
          type="button"
          className="overview-fact"
          key={label}
          onClick={() => onNavigate(route)}
        >
          <span>
            {label}
            {used !== undefined && (
              <span className="overview-bar" aria-hidden="true">
                <i
                  className={almostFull ? "overview-bar-warn" : undefined}
                  style={{ width: `${Math.min(100, used * 100)}%` }}
                />
              </span>
            )}
          </span>{" "}
          <b>
            {value}
            {almostFull && <span className="admin-hidden">, {text.almostFull}</span>}
          </b>
        </button>
      ))}
    </Box>
  );
}

export function FirstSteps({
  steps,
  failures,
  button,
}: {
  steps: Step[];
  /** Why a step is not known. */
  failures: Partial<Record<StepKey, Failure>>;
  button: (step: StepKey) => ReactNode;
}) {
  const done = steps.filter((step) => step.done).length;
  return (
    <Box
      title={fill(text.steps, { done: String(done), total: String(steps.length) })}
      rows
    >
      <ul className="overview-rows">
        {steps.map((step) => {
          const words = text.step[step.key];
          const failure = step.done === undefined ? failures[step.key] : undefined;
          return (
            <Row
              key={step.key}
              dot={step.done ? "" : "admin-dot-open"}
              title={words.title}
              end={
                step.done === undefined ? (
                  <span className="admin-muted">
                    {failure ? text.notLoaded : adminText.loading}
                  </span>
                ) : step.done ? (
                  <span className="admin-muted">{text.done}</span>
                ) : (
                  button(step.key)
                )
              }
            >
              {failure ? sentence(failure.title) : words.text}
            </Row>
          );
        })}
      </ul>
    </Box>
  );
}
