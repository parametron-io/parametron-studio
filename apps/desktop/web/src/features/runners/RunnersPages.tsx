import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";

import { errorMessageOf } from "../../lib/errors";
import type { AuthConnectionRequest } from "../../lib/ipc";
import {
  errorCodeOf,
  isNetworkError,
  isSessionError,
  isSignedOutError,
} from "../../lib/requestStatus";
import { connectStage, runnerStatus } from "../../lib/runnerView";
import type { Runner, RunnerConnectResponse } from "../../lib/runners";
import { showToast } from "../../lib/toast";
import type { AppRoute, RunnerRoute } from "../../shell/route";
import { Button, catalogue } from "../../ui";
import { RunnerAdd } from "./RunnerAdd";
import { RunnerConnect, type IssuedCommand } from "./RunnerConnect";
import { RunnerDetails } from "./RunnerDetails";
import { RemoveRunnerDialog, RenewRunnerDialog } from "./RunnerDialogs";
import { ActionButton, LinkButton, StatusText, type StartValues } from "./RunnerParts";
import { PAUSED_ID, errorDetails, fill, lastSeen } from "./runnerText";
import { useRunners } from "./useRunners";
import "./runners.css";

const text = catalogue.runners;
const CONNECT_INTERVAL_MS = 3000;
const PAGE_INTERVAL_MS = 15000;

export interface RunnersPagesProps {
  connection: AuthConnectionRequest;
  authenticated: boolean;
  isInstanceAdmin: boolean;
  /** Another request, or the computer, has no connection. */
  offline: boolean;
  route: RunnerRoute;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onNavigate: (route: AppRoute, replace?: boolean) => void;
  /** The server answered. */
  onAnswer: () => void;
}

interface View {
  title: ReactNode;
  /** The title is only for screen readers. */
  hiddenTitle?: boolean;
  lead?: ReactNode;
  back?: boolean;
  actions?: ReactNode;
  body: ReactNode;
}

function List({ runners, now, onOpen }: { runners: Runner[]; now: Date; onOpen: (runner: Runner) => void }) {
  return (
    <section className="runners-box">
      <table className="runners-table">
        <thead>
          <tr>
            <th scope="col">{text.columns.name}</th>
            <th scope="col">{text.columns.worksFor}</th>
            <th scope="col">{text.columns.workingOn}</th>
            <th scope="col">{text.columns.lastSeen}</th>
            <th scope="col">{text.columns.status}</th>
          </tr>
        </thead>
        <tbody>
          {runners.map((runner) => (
            <tr key={runner.id}>
              <td>
                <LinkButton onClick={() => onOpen(runner)}>{runner.name}</LinkButton>
              </td>
              <td>{runner.project?.name ?? text.allProjects}</td>
              <td>
                {runner.currentJob ? (
                  `${runner.currentJob.project.name} / ${runner.currentJob.repo.name}`
                ) : (
                  <span className="runners-muted">{text.nothing}</span>
                )}
              </td>
              <td>{lastSeen(runner, now)}</td>
              <td>
                <StatusText status={runnerStatus(runner)} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Message({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="runners-box">
      <div className="runners-message">
        <h2>{title}</h2>
        {children}
      </div>
    </section>
  );
}

function LoadError({
  error,
  offline,
  onRetry,
}: {
  error: unknown;
  offline: boolean;
  onRetry: () => void;
}) {
  const details = errorDetails(error);
  const description = offline
    ? text.noConnection
    : errorCodeOf(error) === "server_too_old"
      ? errorMessageOf(error, text.errorText)
      : text.errorText;
  return (
    <Message title={text.errorTitle}>
      <p>{description}</p>
      <Button onClick={onRetry}>{text.tryAgain}</Button>
      {details && (
        <details className="runners-muted">
          <summary>{text.details}</summary>
          <span className="runners-mono">{details}</span>
        </details>
      )}
    </Message>
  );
}

const LOADING: View = {
  title: <span className="runners-skeleton runners-skeleton-title" role="img" aria-label={text.loading} />,
  body: (
    <section className="runners-box" aria-busy="true" aria-label={text.loading}>
      {[60, 48, 70].map((width) => (
        <div className="runners-skeleton-row" key={width}>
          <span className="runners-skeleton" style={{ width: `${width}%` }} />
        </div>
      ))}
    </section>
  ),
};

/** The pages behind "Admin": list, add, connect and one runner. */
export function RunnersPages({
  connection,
  authenticated,
  isInstanceAdmin,
  offline,
  route,
  headingRef,
  onNavigate,
  onAnswer,
}: RunnersPagesProps) {
  const [issued, setIssued] = useState<IssuedCommand | null>(null);
  const [connectingId, setConnectingId] = useState<number | null>(null);
  const [dialog, setDialog] = useState<{ kind: "remove" | "renew"; runner: Runner } | null>(null);
  const { data, error, refresh, change } = useRunners(
    connection,
    authenticated && isInstanceAdmin,
    connectingId === null ? PAGE_INTERVAL_MS : CONNECT_INTERVAL_MS,
    onAnswer,
  );

  const runnerId = route.name === "runner" ? route.runnerId : null;
  const pageKey = runnerId === null ? route.name : `runner:${runnerId}`;
  const [shownPage, setShownPage] = useState(pageKey);
  const runner = data?.runners.find((item) => item.id === runnerId) ?? null;
  const stage = runner && connectStage(runner, connectingId === runner.id);

  // Leaving a page forgets the key and closes its dialog.
  if (shownPage !== pageKey) {
    setShownPage(pageKey);
    setDialog(null);
  }
  if (issued && issued.runnerId !== runnerId) {
    setIssued(null);
  } else if (issued?.command && runner && runner.phase !== "waiting") {
    setIssued({ ...issued, command: "" });
  }
  const nextConnectingId = runner && stage ? runner.id : null;
  if (connectingId !== nextConnectingId) {
    setConnectingId(nextConnectingId);
  }

  useEffect(() => {
    document.documentElement.scrollTop = 0;
  }, [pageKey]);

  const issuedAt = issued?.createdAt;
  useEffect(() => {
    if (issuedAt !== undefined) {
      headingRef.current?.focus({ preventScroll: true });
    }
  }, [headingRef, issuedAt]);

  const removedName = route.name === "runner" && data && !runner ? route.runnerName : null;
  const onNavigateRef = useRef(onNavigate);
  useEffect(() => {
    onNavigateRef.current = onNavigate;
  }, [onNavigate]);
  useEffect(() => {
    if (removedName !== null) {
      showToast(fill(text.removed, { name: removedName }));
      onNavigateRef.current({ name: "runners" }, true);
    }
  }, [removedName]);

  const denied = !isInstanceAdmin || errorCodeOf(error) === "forbidden";
  const signedOut = !authenticated || isSessionError(error) || isSignedOutError(error);
  const paused = offline || isNetworkError(error);
  const now = new Date();

  const openList = () => onNavigate({ name: "runners" });

  const takeCommand = (response: RunnerConnectResponse, values: StartValues) => {
    change((runners) => [
      ...runners.filter((item) => item.id !== response.runner.id),
      response.runner,
    ]);
    setIssued({
      runnerId: response.runner.id,
      command: response.command,
      address: values.address.trim(),
      allowCommands: values.allowCommands,
      createdAt: Date.now(),
    });
  };

  const listView = (runners: Runner[]): View => {
    const addButton = (
      <ActionButton paused={paused} onClick={() => onNavigate({ name: "runner_add" })}>
        {text.add}
      </ActionButton>
    );
    return {
      title: text.title,
      lead: text.lead,
      actions: runners.length > 0 && addButton,
      body:
        runners.length > 0 ? (
          <List
            runners={runners}
            now={now}
            onOpen={(item) =>
              onNavigate({ name: "runner", runnerId: item.id, runnerName: item.name })
            }
          />
        ) : (
          <Message title={text.emptyTitle}>
            <p>{text.emptyText}</p>
            <p>{text.emptyWhere}</p>
            {addButton}
          </Message>
        ),
    };
  };

  const runnerView = (shown: Runner, imageName: string, storageOrigin?: string): View => {
    const openDialog = (kind: "remove" | "renew") => () => setDialog({ kind, runner: shown });
    if (stage) {
      const ready = stage === "ready";
      return {
        back: true,
        title: fill(ready ? text.readyTitle : text.connectTitle, { name: shown.name }),
        lead: ready && text.readyLead,
        actions: ready && (
          <>
            <Button
              variant="secondary"
              onClick={() => {
                setConnectingId(null);
                headingRef.current?.focus({ preventScroll: true });
              }}
            >
              {text.openRunner}
            </Button>
            <Button onClick={openList}>{text.done}</Button>
          </>
        ),
        body: (
          <RunnerConnect
            key={shown.id}
            connection={connection}
            runner={shown}
            stage={stage}
            issued={issued}
            storageOrigin={storageOrigin}
            paused={paused}
            onRenew={openDialog("renew")}
            onTested={(tested) =>
              change((runners) => runners.map((item) => (item.id === tested.id ? tested : item)))
            }
            onRemove={openDialog("remove")}
          />
        ),
      };
    }
    return {
      back: true,
      title: shown.name,
      lead: <StatusText status={runnerStatus(shown)} />,
      actions: (
        <>
          <ActionButton variant="secondary" paused={paused} onClick={openDialog("renew")}>
            {text.newCommandShort}
          </ActionButton>
          <ActionButton variant="danger" paused={paused} onClick={openDialog("remove")}>
            {text.remove}
          </ActionButton>
        </>
      ),
      body: (
        <RunnerDetails
          key={shown.id}
          connection={connection}
          runner={shown}
          runnerImage={imageName}
          now={now}
          paused={paused}
          onNavigate={onNavigate}
        />
      ),
    };
  };

  const view = ((): View => {
    if (denied) {
      return {
        title: text.title,
        hiddenTitle: true,
        body: (
          <Message title={text.deniedTitle}>
            <p>{text.deniedText}</p>
          </Message>
        ),
      };
    }
    if (!data) {
      return error && !signedOut
        ? {
            title: text.title,
            hiddenTitle: true,
            body: <LoadError error={error} offline={paused} onRetry={() => void refresh()} />,
          }
        : LOADING;
    }
    if (route.name === "runners") {
      return listView(data.runners);
    }
    if (route.name === "runner_add") {
      return {
        back: true,
        title: text.addTitle,
        lead: text.addLead,
        body: (
          <RunnerAdd
            connection={connection}
            runners={data.runners}
            storageOrigin={data.storageOrigin}
            paused={paused}
            onCancel={openList}
            onCreated={(response, values) => {
              takeCommand(response, values);
              // Going back leads to the list, not to a form that is done.
              onNavigate(
                {
                  name: "runner",
                  runnerId: response.runner.id,
                  runnerName: response.runner.name,
                },
                true,
              );
            }}
          />
        ),
      };
    }
    return runner ? runnerView(runner, data.runnerImage, data.storageOrigin) : LOADING;
  })();

  return (
    <>
      {paused && !denied && (
        <div className="runners-band" role="status">
          <span id={PAUSED_ID}>
            {text.noConnection}
            {data && ` ${text.noConnectionText}`}
          </span>
          <Button variant="secondary" onClick={() => void refresh()}>
            {text.tryAgain}
          </Button>
        </div>
      )}
      <div className="runners-page">
        {view.back && (
          <div>
            <LinkButton onClick={openList}>{text.all}</LinkButton>
          </div>
        )}
        <div className={view.hiddenTitle ? "runners-hidden" : "runners-head"} key="head">
          <div>
            <h1 ref={headingRef} tabIndex={-1}>
              {view.title}
            </h1>
            {view.lead && <p>{view.lead}</p>}
          </div>
          {view.actions && <div className="runners-actions">{view.actions}</div>}
        </div>
        {data && Boolean(error) && !paused && !denied && !signedOut && (
          <LoadError error={error} offline={false} onRetry={() => void refresh()} />
        )}
        {view.body}
      </div>
      {dialog?.kind === "remove" && !denied && (
        <RemoveRunnerDialog
          connection={connection}
          runner={dialog.runner}
          paused={paused}
          onClose={() => setDialog(null)}
          onRemoved={() => {
            change((runners) => runners.filter((item) => item.id !== dialog.runner.id));
            showToast(fill(text.removed, { name: dialog.runner.name }));
            onNavigate({ name: "runners" }, true);
          }}
        />
      )}
      {dialog?.kind === "renew" && !denied && (
        <RenewRunnerDialog
          connection={connection}
          runner={dialog.runner}
          issued={issued}
          paused={paused}
          onClose={() => setDialog(null)}
          onRenewed={(response, values) => {
            setDialog(null);
            takeCommand(response, values);
          }}
        />
      )}
    </>
  );
}
