import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
  type RefObject,
} from "react";

import {
  adminServerEmailTest,
  adminServerGet,
  adminServerStorageTest,
  type AdminServer,
  type AdminServerState,
  type AdminServerTest,
} from "../../lib/adminServer";
import { adminTasksList } from "../../lib/adminTasks";
import { reportFrontendError } from "../../lib/diagnostics";
import { errorDetails, errorMessageOf, sentence } from "../../lib/errors";
import type { AuthConnectionRequest } from "../../lib/ipc";
import { errorCodeOf, reportNetworkError, reportSessionError } from "../../lib/requestStatus";
import { isEmailAddress } from "../../lib/serverSetup";
import { Button, Dialog, ErrorDetails, Input, catalogue } from "../../ui";
import { lastBackupText } from "../tasks/taskText";
import { AdminPage, type AdminView } from "./AdminPage";
import { ActionButton, Box, CopyButton } from "./AdminParts";
import { adminPageStatus } from "./adminStatus";
import { fill } from "./adminText";
import {
  EMAIL_LINES,
  detailsText,
  emailProblem,
  serverLines,
  storageProblem,
  type Problem,
  type ServerLine,
} from "./serverText";
import { useAdminData } from "./useAdminData";

const text = catalogue.adminServer;
const PAGE_INTERVAL_MS = 15000;

/** These do not say that no email was sent: the answer came too late to know. */
const MAYBE_SENT = new Set(["smtp_timeout", "smtp_data_failed"]);

const DOTS: Record<AdminServerState, string> = {
  working: "",
  not_working: "admin-dot-bad",
  not_checked: "admin-dot-open",
  not_set_up: "admin-dot-open",
  unknown: "admin-dot-open",
};

export interface ServerPageProps {
  connection: AuthConnectionRequest;
  authenticated: boolean;
  isInstanceAdmin: boolean;
  /** Another request, or the computer, has no connection. */
  offline: boolean;
  /** Filled in for the test email. */
  userEmail: string;
  studioVersion: string;
  headingRef: RefObject<HTMLHeadingElement | null>;
  /** The server answered. */
  onAnswer: () => void;
  /** The server says that the user is not an administrator. */
  onForbidden: () => void;
  onOpenTasks: () => void;
}

/** What a test showed. `code` is set when the server ran it and it failed. */
type TestState =
  | { kind: "running" }
  | { kind: "good"; message: string }
  | { kind: "bad"; message: string; details: string; code?: string };

/**
 * A later check of the server counts more than an older test. Who refuses only
 * the recipient is a mail server that works.
 */
function isOutdated(test: TestState, status: AdminServerState): boolean {
  const provedWorking =
    test.kind === "good" || (test.kind === "bad" && test.code === "smtp_recipient_rejected");
  const provedBroken = test.kind === "bad" && test.code !== undefined && !provedWorking;
  return (provedWorking && status === "not_working") || (provedBroken && status === "working");
}

function Facts({ status, lines }: { status?: AdminServerState; lines: ServerLine[] }) {
  return (
    <dl className="admin-facts">
      {status && (
        <>
          <dt>{text.lines.status}</dt>
          <dd>
            <span className="admin-status">
              <i className={`admin-dot ${DOTS[status]}`} aria-hidden="true" />
              {text.status[status]}
            </span>
          </dd>
        </>
      )}
      {lines.map(({ label, value, mono }) => (
        <div className="admin-fact" key={label}>
          <dt>{label}</dt>
          <dd className={mono ? "admin-mono" : undefined}>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function ProblemNote({ problem, code }: { problem: Problem; code?: string }) {
  return (
    <div className="admin-note admin-note-bad">
      {problem.what} {problem.todo}
      <ErrorDetails details={code ?? ""} />
    </div>
  );
}

/** Why it does not work, and the result of the last test, in one place. */
function Result({
  id,
  test: lastTest,
  status,
  code,
  problem,
}: {
  id: string;
  test?: TestState;
  status: AdminServerState;
  code?: string;
  problem: Problem;
}) {
  const test = lastTest && !isOutdated(lastTest, status) ? lastTest : undefined;
  const explained = test?.kind === "bad" && test.code !== undefined && test.code === code;
  return (
    <>
      {status === "not_working" && !explained && <ProblemNote problem={problem} code={code} />}
      <div role="status" className="admin-result">
        {test && (
          <div
            id={id}
            className={`admin-note ${{ running: "", good: "admin-note-good", bad: "admin-note-bad" }[test.kind]}`}
          >
            {test.kind === "running" ? text.testing : test.message}
            {test.kind === "bad" && <ErrorDetails details={test.details} />}
          </div>
        )}
      </div>
    </>
  );
}

function EmailDialog({
  userEmail,
  paused,
  onClose,
  onSend,
}: {
  userEmail: string;
  paused: boolean;
  onClose: () => void;
  onSend: (to: string) => void;
}) {
  const formId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [to, setTo] = useState(userEmail);
  const [error, setError] = useState<string>();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (paused) {
      return;
    }
    if (!isEmailAddress(to.trim())) {
      setError(text.sendToInvalid);
      inputRef.current?.focus();
      return;
    }
    onSend(to.trim());
  };
  return (
    <Dialog
      open
      className="admin-dialog"
      closeButton={false}
      title={text.sendTitle}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {text.cancel}
          </Button>
          <ActionButton type="submit" form={formId} paused={paused}>
            {text.send}
          </ActionButton>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={submit}>
        <Input
          ref={inputRef}
          data-dialog-focus
          label={text.sendTo}
          type="email"
          value={to}
          error={error}
          readOnly={paused}
          onChange={(event) => {
            setTo(event.target.value);
            setError(undefined);
          }}
        />
      </form>
    </Dialog>
  );
}

/** How the server is set up, and whether file storage and email work. */
export function ServerPage({
  connection,
  authenticated,
  isInstanceAdmin,
  offline,
  userEmail,
  studioVersion,
  headingRef,
  onAnswer,
  onForbidden,
  onOpenTasks,
}: ServerPageProps) {
  const load = useCallback(() => adminServerGet(connection), [connection]);
  const { data, error, refresh, change } = useAdminData({
    load,
    enabled: authenticated && isInstanceAdmin,
    interval: PAGE_INTERVAL_MS,
    onAnswer,
    onForbidden,
  });
  // On its own: the server may need seconds to look at the backup folder.
  const loadTasks = useCallback(() => adminTasksList(connection), [connection]);
  const tasks = useAdminData({
    load: loadTasks,
    enabled: authenticated && isInstanceAdmin,
    interval: PAGE_INTERVAL_MS,
  });
  const [storageTest, setStorageTest] = useState<TestState>();
  const [emailTest, setEmailTest] = useState<TestState>();
  const [dialogOpen, setDialogOpen] = useState(false);
  const storageResultId = useId();
  const emailResultId = useId();
  const activeRef = useRef(true);
  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
    };
  }, []);

  const status = adminPageStatus({ authenticated, isInstanceAdmin, offline, error });
  const { paused } = status;

  /** One test. Its answer is dropped when the page is gone. */
  const run = async (
    component: string,
    setTest: (test: TestState) => void,
    request: () => Promise<AdminServerTest>,
    onResult: (result: AdminServerTest) => string,
  ) => {
    setTest({ kind: "running" });
    try {
      const result = await request();
      if (!activeRef.current) {
        return;
      }
      const message = onResult(result);
      if (result.ok) {
        setTest({ kind: "good", message });
      } else {
        const code = result.errorCode ?? "";
        setTest({ kind: "bad", message, details: code, code });
        reportFrontendError(component, { code });
      }
    } catch (problem: unknown) {
      if (!activeRef.current) {
        return;
      }
      const code = errorCodeOf(problem);
      const known = Object.hasOwn(text.refusals, code)
        ? text.refusals[code as keyof typeof text.refusals]
        : null;
      setTest({
        kind: "bad",
        message: known ?? sentence(errorMessageOf(problem, text.testFailed)),
        details: errorDetails(problem),
      });
      reportFrontendError(component, problem);
      reportNetworkError(problem);
      reportSessionError(problem);
      if (code === "forbidden") {
        onForbidden();
      }
    }
    void refresh();
  };

  const testStorage = () =>
    run(
      "admin-storage-test",
      setStorageTest,
      () => adminServerStorageTest(connection),
      ({ ok, errorCode, durationMs }) => {
        // The server has this result already. An answer from before the test is dropped.
        change((server) => ({
          ...server,
          storage: {
            ...server.storage,
            status: ok ? "working" : "not_working",
            checkedAt: new Date().toISOString(),
            errorCode: ok ? undefined : errorCode,
          },
        }));
        if (ok) {
          return durationMs === undefined
            ? text.storageWorksPlain
            : fill(text.storageWorks, {
                duration:
                  durationMs < 1
                    ? text.lessThanMillisecond
                    : fill(text.milliseconds, { count: String(durationMs) }),
              });
        }
        const { what, todo } = storageProblem(errorCode);
        return `${what} ${todo}`;
      },
    );

  const testEmail = (to: string) =>
    run(
      "admin-email-test",
      setEmailTest,
      () => adminServerEmailTest({ connection, to }),
      ({ ok, errorCode }) => {
        // The mail server took everything but this address, so it works.
        const working = ok || errorCode === "smtp_recipient_rejected";
        change((server) => ({
          ...server,
          email: {
            ...server.email,
            status: working ? "working" : "not_working",
            errorCode: working ? undefined : errorCode,
            lastSentAt: ok ? new Date().toISOString() : server.email.lastSentAt,
          },
        }));
        if (ok) {
          return fill(text.sent, { to });
        }
        const { what, todo } = emailProblem(errorCode);
        const notSent =
          errorCode && !MAYBE_SENT.has(errorCode) ? [fill(text.notSent, { to })] : [];
        return [what, ...notSent, todo].join(" ");
      },
    );

  const viewOf = (server: AdminServer): AdminView => {
    const { storage, email, database } = server;
    const now = new Date();
    const lines = serverLines(server, {
      studioVersion,
      address: connection.baseUrl,
      lastBackup: tasks.data
        ? lastBackupText(tasks.data.tasks, now)
        : tasks.error
          ? text.unknown
          : catalogue.admin.loading,
      now,
    });
    const file = (before: string, after: string): ReactNode => (
      <>
        {before}
        <span className="admin-mono">{text.lead.file}</span>
        {after}
      </>
    );
    return {
      title: text.title,
      lead: file(text.lead.before, text.lead.after),
      actions: (
        <CopyButton
          text={detailsText(server, lines)}
          label={text.copyDetails}
          done={text.detailsCopied}
          component="admin-server-copy"
        />
      ),
      body: (
        <div className="admin-boxes">
          <Box title={text.boxes.storage}>
            <Facts status={storage.status} lines={lines.storage} />
            <Result
              id={storageResultId}
              test={storageTest}
              status={storage.status}
              code={storage.errorCode}
              problem={storageProblem(storage.errorCode)}
            />
            <div className="admin-actions">
              <ActionButton
                variant="secondary"
                paused={paused}
                busyId={storageTest?.kind === "running" ? storageResultId : undefined}
                onClick={() => void testStorage()}
              >
                {text.testStorage}
              </ActionButton>
            </div>
            <p className="admin-hint">{text.testStorageHint}</p>
          </Box>
          <Box title={text.boxes.email}>
            {email.status === "not_set_up" ? (
              <>
                <h3>{text.noEmailTitle}</h3>
                <p className="admin-muted">{text.noEmailText}</p>
                <p className="admin-muted">{file(text.noEmailHow.before, text.noEmailHow.after)}</p>
                <div className="admin-actions">
                  <CopyButton
                    text={EMAIL_LINES}
                    label={text.copyLines}
                    done={text.linesCopied}
                    component="admin-server-copy"
                  />
                </div>
              </>
            ) : (
              <>
                <Facts status={email.status} lines={lines.email} />
                <Result
                  id={emailResultId}
                  test={emailTest}
                  status={email.status}
                  code={email.errorCode}
                  problem={emailProblem(email.errorCode)}
                />
                <div className="admin-actions">
                  <ActionButton
                    variant="secondary"
                    paused={paused}
                    busyId={emailTest?.kind === "running" ? emailResultId : undefined}
                    onClick={() => setDialogOpen(true)}
                  >
                    {text.sendTest}
                  </ActionButton>
                </div>
              </>
            )}
          </Box>
          <Box title={text.boxes.server}>
            <Facts lines={lines.server} />
          </Box>
          <Box title={text.boxes.database}>
            <Facts status={database.status} lines={lines.database} />
            {database.status === "not_working" && <ProblemNote problem={text.databaseProblem} />}
            <div className="admin-actions">
              <Button variant="secondary" onClick={onOpenTasks}>
                {text.openTasks}
              </Button>
            </div>
          </Box>
        </div>
      ),
    };
  };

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
      {dialogOpen && !status.denied && (
        <EmailDialog
          userEmail={userEmail}
          paused={paused}
          onClose={() => setDialogOpen(false)}
          onSend={(to) => {
            setDialogOpen(false);
            void testEmail(to);
          }}
        />
      )}
    </>
  );
}
