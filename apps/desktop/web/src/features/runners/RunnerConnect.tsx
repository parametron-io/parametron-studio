import { useEffect, useRef, useState, type ReactNode } from "react";

import { reportFrontendError } from "../../lib/diagnostics";
import { errorMessageOf } from "../../lib/errors";
import type { AuthConnectionRequest } from "../../lib/ipc";
import { reportNetworkError } from "../../lib/requestStatus";
import { webHost, type ConnectStage } from "../../lib/runnerView";
import { runnerCheck, type Runner } from "../../lib/runners";
import { ErrorMessage, catalogue } from "../../ui";
import { ActionButton, Box } from "../admin/AdminParts";
import { fill } from "../admin/adminText";
import { Command, CopyButton } from "./RunnerParts";

const text = catalogue.runners;
const SLOW_AFTER_MS = 5 * 60 * 1000;

/** A command made in this visit. It lives only in memory. */
export interface IssuedCommand {
  runnerId: number;
  /** Holds the join key. Empty as soon as it is of no more use. */
  command: string;
  address: string;
  allowCommands: boolean;
  /** Time in ms. */
  createdAt: number;
}

type StepState = "ok" | "now" | "wait" | "failed";

function Step({ state, title, detail }: { state: StepState; title: string; detail?: string }) {
  return (
    <li className={state === "wait" ? "runners-step-wait" : undefined}>
      <span className="runners-step-icon" aria-hidden="true">
        {state === "ok" && <i className="runners-tick" />}
        {state === "now" && <i className="studio-auth-spinner" />}
        {state === "wait" && <i className="runners-ring" />}
        {state === "failed" && <span className="runners-cross">×</span>}
      </span>
      <div>
        <b>{title}</b>
        {detail && <p>{detail}</p>}
      </div>
    </li>
  );
}

function Steps({
  stage,
  runner,
  hasStorage,
}: {
  stage: ConnectStage;
  runner: Runner;
  hasStorage: boolean;
}) {
  const steps = text.steps;
  const storage: Record<ConnectStage, StepState> = {
    waiting: "wait",
    expired: "wait",
    // The server hears about the file storage only together with FreeCAD.
    testing: "wait",
    storage: "failed",
    freecad: "ok",
    ready: "ok",
  };
  const storageTitle = { ok: steps.storageOk, failed: steps.storageFailed };
  const storageState = storage[stage];
  return (
    <section className="admin-box" aria-live="polite">
      <ul className="runners-steps">
        {stage === "waiting" ? (
          <Step state="now" title={steps.waiting} detail={steps.waitingText} />
        ) : (
          <Step state="ok" title={steps.connected} detail={steps.connectedText} />
        )}
        {hasStorage && (
          <Step
            state={storageState}
            title={
              storageState === "ok" || storageState === "failed"
                ? storageTitle[storageState]
                : steps.storageWait
            }
          />
        )}
        {stage === "ready" ? (
          <Step
            state="ok"
            title={steps.freecadOk}
            detail={
              runner.cadVersion
                ? fill(steps.freecadVersion, { version: runner.cadVersion })
                : undefined
            }
          />
        ) : stage === "freecad" ? (
          <Step state="failed" title={steps.freecadFailed} />
        ) : stage === "testing" ? (
          <Step state="now" title={steps.freecadTesting} detail={steps.freecadTestingText} />
        ) : (
          <Step state="wait" title={steps.freecadWait} />
        )}
        <Step state={stage === "ready" ? "ok" : "wait"} title={steps.ready} />
      </ul>
    </section>
  );
}

/** True 5 minutes after the command was made. */
function useSlow(createdAt: number | undefined): boolean {
  const [slowFor, setSlowFor] = useState<number>();
  useEffect(() => {
    if (createdAt === undefined) {
      return;
    }
    const left = Math.max(0, createdAt + SLOW_AFTER_MS - Date.now());
    const timer = window.setTimeout(() => setSlowFor(createdAt), left);
    return () => window.clearTimeout(timer);
  }, [createdAt]);
  return createdAt !== undefined && slowFor === createdAt;
}

export function RunnerConnect({
  connection,
  runner,
  stage,
  issued,
  storageOrigin,
  paused,
  onRenew,
  onTested,
  onRemove,
}: {
  connection: AuthConnectionRequest;
  runner: Runner;
  stage: ConnectStage;
  issued: IssuedCommand | null;
  storageOrigin?: string;
  paused: boolean;
  onRenew: () => void;
  onTested: (runner: Runner) => void;
  onRemove: () => void;
}) {
  const [testing, setTesting] = useState(false);
  const [testError, setTestError] = useState<string>();
  const activeRef = useRef(true);
  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
    };
  }, []);

  const testAgain = async () => {
    setTesting(true);
    setTestError(undefined);
    try {
      const answer = await runnerCheck({ connection, runnerId: runner.id });
      if (activeRef.current) {
        onTested(answer);
      }
    } catch (error: unknown) {
      if (activeRef.current) {
        setTestError(errorMessageOf(error, text.testFailed));
        reportNetworkError(error);
        reportFrontendError("runner-check", error);
      }
    } finally {
      if (activeRef.current) {
        setTesting(false);
      }
    }
  };

  const command = stage === "waiting" ? issued?.command : undefined;
  const slow = useSlow(command ? issued?.createdAt : undefined);
  const storage = webHost(storageOrigin ?? "");
  const server = webHost(issued?.address ?? "");

  const renewButton = (primary = false) => (
    <div className="admin-actions">
      <ActionButton variant={primary ? "primary" : "secondary"} paused={paused} onClick={onRenew}>
        {text.newCommand}
      </ActionButton>
    </div>
  );

  const problem = (title: string, description: string, more?: ReactNode) => (
    <div className="admin-note admin-note-bad">
      <p>
        <b>{title}</b>
      </p>
      <p>{description}</p>
      {more}
      {testError && <ErrorMessage title={text.testFailed} message={testError} />}
      <div className="admin-actions">
        <ActionButton paused={paused} disabled={testing} onClick={() => void testAgain()}>
          {text.testAgain}
        </ActionButton>
        <ActionButton variant="danger" paused={paused} onClick={onRemove}>
          {text.removeRunner}
        </ActionButton>
      </div>
    </div>
  );

  const left: Record<ConnectStage, () => ReactNode> = {
    ready: () => null,
    testing: () => (
      <div className="admin-note">
        <p>{text.commandDone}</p>
      </div>
    ),
    expired: () => (
      <div className="admin-note admin-note-warn">
        <p>
          <b>{text.expiredTitle}</b>
        </p>
        <p>{text.expiredText}</p>
        {renewButton(true)}
      </div>
    ),
    storage: () =>
      problem(
        text.storageTitle,
        storage
          ? fill(text.storageText, { port: storage.port, host: storage.name })
          : text.freecadText,
      ),
    freecad: () =>
      problem(
        text.freecadTitle,
        text.freecadText,
        runner.check?.detail && (
          <details>
            <summary>{text.freecadSaid}</summary>
            <p className="admin-mono">{runner.check.detail}</p>
          </details>
        ),
      ),
    waiting: () =>
      command ? (
        <>
          <Box title={text.runTitle} action={<CopyButton primary command={command} />}>
            <Command label={text.commandLabel}>{command}</Command>
            <p className="admin-hint">{text.runHint}</p>
          </Box>
          {slow && server && (
            <div className="admin-note">
              <p>
                <b>{text.slowTitle}</b> {text.slowText}
              </p>
              <p>{text.slowLook}</p>
              <Command label={text.logLabel}>docker logs parametron-runner</Command>
              <ul>
                <li>
                  <b>{fill(text.cannotReach, { host: server.name })}</b>{" "}
                  {fill(text.cannotReachServer, { port: server.port })}
                </li>
                {storage && (
                  <li>
                    <b>{fill(text.cannotReach, { host: storage.name })}</b>{" "}
                    {fill(text.cannotReachStorage, { port: storage.port })}
                  </li>
                )}
                <li>
                  <b>{text.keyUsed}</b> {text.keyUsedText}
                </li>
              </ul>
              {renewButton()}
            </div>
          )}
        </>
      ) : (
        <Box title={text.lostTitle}>
          <p>{text.lostText}</p>
          {renewButton()}
        </Box>
      ),
  };

  // The list of steps says the rest.
  const announced =
    stage === "expired"
      ? text.expiredTitle
      : stage === "ready"
        ? fill(text.readyTitle, { name: runner.name })
        : slow
          ? text.slowTitle
          : "";

  return (
    <>
      <p className="admin-hidden" role="status">
        {announced}
      </p>
      <div className={stage === "ready" || stage === "expired" ? "admin-column" : "runners-add"}>
        {stage !== "ready" && <div className="admin-column">{left[stage]()}</div>}
        {stage !== "expired" && (
          <Steps stage={stage} runner={runner} hasStorage={storage !== null} />
        )}
      </div>
    </>
  );
}
