import { useCallback, useEffect, useId, useRef, useState, type RefObject } from "react";

import { adminProjectGet, adminProjectsList, type AdminProject } from "../../lib/adminProjects";
import { adminServerGet } from "../../lib/adminServer";
import { adminSettingsGet } from "../../lib/adminSettings";
import type { TaskSchedule } from "../../lib/adminTasks";
import { adminUsersList } from "../../lib/adminUsers";
import { adminWebhooksList } from "../../lib/adminWebhooks";
import type { AuthConnectionRequest } from "../../lib/ipc";
import { errorCodeOf, isNetworkError } from "../../lib/requestStatus";
import { wereSettingsSeen } from "../../lib/studioState";
import { showToast } from "../../lib/toast";
import type { AdminRoute } from "../../shell/route";
import { ErrorNote, catalogue } from "../../ui";
import { AdminPage, type AdminView } from "../admin/AdminPage";
import { ActionButton } from "../admin/AdminParts";
import { adminPageStatus } from "../admin/adminStatus";
import { fill } from "../admin/adminText";
import { useAdminData } from "../admin/useAdminData";
import { NewProjectDialog } from "../adminProjects/ProjectDialogs";
import { defaultsOf } from "../adminProjects/projectText";
import { useRunners } from "../runners/useRunners";
import { ScheduleDialog } from "../tasks/ScheduleDialog";
import { NO_FOLDER, unavailableText } from "../tasks/taskText";
import { isKnown, useTasks } from "../tasks/useTasks";
import { NewUserDialog } from "../users/NewUserDialog";
import {
  Attention,
  FirstSteps,
  Health,
  LastBackup,
  OnServer,
  type Failure,
  type ServerFact,
} from "./OverviewParts";
import {
  attentionRows,
  firstSteps,
  isDiskAlmostFull,
  onlineText,
  peopleOf,
  projectRoute,
  usageText,
  type Blocked,
  type StepKey,
} from "./overviewText";
import "./overview.css";

const text = catalogue.overview;
const PAGE_INTERVAL_MS = 60000;
const SERVER: AdminRoute = { name: "server" };

interface ProjectsData {
  projects: AdminProject[];
  blocked: Blocked[];
  /** A project did not say who has its repositories checked out. */
  problem?: unknown;
}

/** The list says only how many repositories of a project are blocked, not which. */
async function loadProjects(connection: AuthConnectionRequest): Promise<ProjectsData> {
  const projects = await adminProjectsList(connection);
  const answers = await Promise.allSettled(
    projects
      .filter((project) => project.blockedRepositories > 0)
      .map(async (project): Promise<Blocked[]> => {
        const { repositories } = await adminProjectGet({ connection, project: project.slug });
        return repositories.flatMap((repository) =>
          repository.checkedOut
            .filter(({ disabled }) => disabled)
            .map((holder) => ({ project, repository, holder })),
        );
      }),
  );
  return {
    projects,
    blocked: answers.flatMap((answer) => (answer.status === "fulfilled" ? answer.value : [])),
    // A project that is gone blocks nobody.
    problem: answers.flatMap((answer) =>
      answer.status === "rejected" && errorCodeOf(answer.reason) !== "not_found"
        ? [answer.reason as unknown]
        : [],
    )[0],
  };
}

type OpenDialog = { kind: "user" | "project" } | { kind: "schedule"; schedule: TaskSchedule };

export interface OverviewPageProps {
  connection: AuthConnectionRequest;
  authenticated: boolean;
  isInstanceAdmin: boolean;
  /** Another request, or the computer, has no connection. */
  offline: boolean;
  currentUserId?: number;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onNavigate: (route: AdminRoute) => void;
  /** The server answered. */
  onAnswer: () => void;
  /** The server says that the user is not an administrator. */
  onForbidden: () => void;
}

/** Whether something needs an admin. On a new server, what to do first. */
export function OverviewPage({
  connection,
  authenticated,
  isInstanceAdmin,
  offline,
  currentUserId,
  headingRef,
  onNavigate,
  onAnswer,
  onForbidden,
}: OverviewPageProps) {
  const options = {
    enabled: authenticated && isInstanceAdmin,
    interval: PAGE_INTERVAL_MS,
    onForbidden,
  };
  // Each part on its own, so that one that is slow or fails leaves the others alone.
  const server = useAdminData({
    ...options,
    load: useCallback(() => adminServerGet(connection), [connection]),
  });
  const users = useAdminData({
    ...options,
    load: useCallback(() => adminUsersList(connection), [connection]),
    onAnswer,
  });
  const projects = useAdminData({
    ...options,
    load: useCallback(() => loadProjects(connection), [connection]),
  });
  const runners = useRunners(connection, options);
  const webhooks = useAdminData({
    ...options,
    load: useCallback(() => adminWebhooksList(connection), [connection]),
  });
  const tasks = useTasks(connection, options);

  const people = users.data && peopleOf(users.data).length;
  const fresh =
    (people !== null && people < 2) || (projects.data !== null && projects.data.projects.length === 0);
  // Only the dialog for the first project needs them.
  const settings = useAdminData({
    ...options,
    enabled: options.enabled && fresh,
    load: useCallback(() => adminSettingsGet(connection), [connection]),
  });

  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const statusId = useId();
  /** What was done in a dialog can take away the button that opened it. */
  const doneRef = useRef(false);
  useEffect(() => {
    if (doneRef.current && !dialog && document.activeElement === document.body) {
      doneRef.current = false;
      headingRef.current?.focus({ preventScroll: true });
    }
  });

  const parts = {
    server: { ...server, title: text.failed.server },
    tasks: { ...tasks, title: catalogue.tasks.errorTitle },
    projects: {
      ...projects,
      error: projects.error ?? projects.data?.problem ?? null,
      title: text.failed.projects,
    },
    runners: { ...runners, title: catalogue.runners.errorTitle },
    webhooks: { ...webhooks, title: catalogue.webhooks.errorTitle },
    users: { ...users, title: text.failed.users },
  };
  type PartKey = keyof typeof parts;
  const all = Object.values(parts);
  const states = all.map(({ error }) =>
    adminPageStatus({ authenticated, isInstanceAdmin, offline, error }),
  );
  const status = {
    denied: states.some(({ denied }) => denied),
    signedOut: states.some(({ signedOut }) => signedOut),
    paused: states.some(({ paused }) => paused),
  };
  const { paused } = status;
  const now = new Date();

  const failureOf = (key: PartKey): Failure | undefined => {
    const { data, error, title, refresh } = parts[key];
    // Without a connection the page says so once, and keeps what it has.
    return error && !(data && isNetworkError(error))
      ? { key, title, error, retry: () => void refresh() }
      : undefined;
  };
  const isPending = ({ data, error }: { data: unknown; error: unknown }) => !data && !error;

  const taskList = tasks.data?.tasks;
  const backup = taskList?.filter(isKnown).find(({ id }) => id === "backup");
  const openSchedule = () => {
    if (!backup?.schedule || backup.unavailable === NO_FOLDER) {
      // The Tasks page has the lines that are missing.
      onNavigate({ name: "tasks" });
    } else {
      setDialog({ kind: "schedule", schedule: backup.schedule });
    }
  };

  const projectReason = !users.data
    ? text.failed.users
    : !settings.data
      ? settings.error
        ? text.failed.settings
        : catalogue.admin.loading
      : undefined;
  const stepButton = (key: StepKey) => {
    const { action } = text.step[key];
    const props = {
      storage: { paused: false, onClick: () => onNavigate(SERVER) },
      settings: { paused: false, onClick: () => onNavigate({ name: "server_settings" }) },
      person: { paused, onClick: () => setDialog({ kind: "user" }) },
      project: {
        paused,
        reason: projectReason,
        onClick: () => setDialog({ kind: "project" }),
      },
      backup: { paused, onClick: openSchedule },
      email: { paused: false, onClick: () => onNavigate(SERVER) },
    }[key];
    return (
      <ActionButton variant="secondary" {...props}>
        {action}
      </ActionButton>
    );
  };

  const health = (
    <Health
      server={server.data}
      failure={failureOf("server")}
      onOpen={() => onNavigate(SERVER)}
    />
  );
  const news = (
    <>
      <span className="admin-hidden" role="status" id={statusId}>
        {tasks.news}
      </span>
      {tasks.startError && <ErrorNote error={tasks.startError} />}
    </>
  );

  const freshView = (): AdminView => ({
    title: text.newTitle,
    lead: text.newLead,
    body: (
      <>
        {health}
        <FirstSteps
          steps={firstSteps({
            server: server.data ?? undefined,
            settingsSeen: wereSettingsSeen(connection.baseUrl),
            people: people ?? undefined,
            projects: projects.data?.projects.length,
            backup,
          })}
          failures={{
            storage: failureOf("server"),
            person: failureOf("users"),
            project: failureOf("projects"),
            backup: failureOf("tasks"),
            email: failureOf("server"),
          }}
          button={stepButton}
        />
      </>
    ),
  });

  const facts = (): ServerFact[] => {
    const value = (key: PartKey, shown: string | null | undefined) =>
      shown ??
      (parts[key].data
        ? catalogue.adminServer.unknown
        : parts[key].error
          ? text.notLoaded
          : catalogue.admin.loading);
    const { disk, memory } = server.data ?? {};
    const part = (usage: typeof disk) =>
      usage && usage.totalBytes > 0 ? usage.usedBytes / usage.totalBytes : undefined;
    return [
      { label: text.users, value: value("users", people?.toString()), route: { name: "users" } },
      {
        label: text.projects,
        value: value("projects", projects.data?.projects.length.toString()),
        route: { name: "admin_projects" },
      },
      {
        label: text.runnersOnline,
        value: value("runners", runners.data && onlineText(runners.data.runners)),
        route: { name: "runners" },
      },
      {
        label: text.disk,
        value: value("server", disk && usageText(disk)),
        used: part(disk),
        almostFull: disk && isDiskAlmostFull(disk),
        route: SERVER,
      },
      {
        label: text.memory,
        value: value("server", memory && usageText(memory)),
        used: part(memory),
        route: SERVER,
      },
    ];
  };

  const fullView = (): AdminView => ({
    title: text.title,
    body: (
      <>
        {news}
        {health}
        <div className="overview-columns">
          <Attention
            rows={attentionRows(
              {
                server: server.data,
                tasks: taskList,
                projects: projects.data?.projects,
                blocked: projects.data?.blocked,
                runners: runners.data?.runners,
                webhooks: webhooks.data ?? undefined,
              },
              now,
            )}
            failures={(Object.keys(parts) as PartKey[]).flatMap((key) =>
              // Without the state of the server the row above says it.
              key === "server" && !server.data ? [] : (failureOf(key) ?? []),
            )}
            loading={all.some(isPending)}
            onNavigate={onNavigate}
            onSchedule={openSchedule}
          />
          <div className="admin-column">
            <LastBackup backup={backup} failure={failureOf("tasks")} now={now}>
              {backup && (
                <div className="admin-actions">
                  <ActionButton
                    variant="secondary"
                    paused={paused}
                    reason={
                      unavailableText(backup) ??
                      (backup.running
                        ? fill(catalogue.tasks.isRunning, { name: catalogue.tasks.names.backup })
                        : undefined)
                    }
                    busyId={tasks.starting ? statusId : undefined}
                    onClick={() => tasks.start("backup")}
                  >
                    {text.backUpNow}
                  </ActionButton>
                </div>
              )}
            </LastBackup>
            <OnServer facts={facts()} onNavigate={onNavigate} />
          </div>
        </div>
      </>
    ),
  });

  // Until both are there it is not known which of the two pages it is.
  const undecided = !fresh && (isPending(users) || isPending(projects));
  const loaded = all.some(({ data }) => data);
  const view =
    status.denied || undecided || !loaded ? null : fresh ? freshView() : fullView();
  const close = () => setDialog(null);
  const finish = () => {
    doneRef.current = true;
    close();
  };

  return (
    <>
      <AdminPage
        name={text.title}
        view={view}
        loaded={loaded}
        // One part that fails is not the whole page. It says so in its own place.
        error={loaded ? null : all.every(({ error }) => error) ? users.error : null}
        errorTitle={text.errorTitle}
        errorText={text.errorText}
        status={status}
        headingRef={headingRef}
        onRetry={() => all.forEach(({ refresh }) => void refresh())}
      />
      {dialog?.kind === "user" && !status.denied && (
        <NewUserDialog
          connection={connection}
          paused={paused}
          onClose={finish}
          onCreated={() => void users.refresh()}
        />
      )}
      {dialog?.kind === "project" && users.data && settings.data && !status.denied && (
        <NewProjectDialog
          connection={connection}
          paused={paused}
          projects={projects.data?.projects ?? []}
          users={users.data}
          defaults={defaultsOf(settings.data.settings)}
          currentUserId={currentUserId}
          onClose={close}
          onDone={(made) => {
            showToast(catalogue.adminProjects.created);
            onNavigate(projectRoute(made));
          }}
        />
      )}
      {dialog?.kind === "schedule" && tasks.data && backup && !status.denied && (
        <ScheduleDialog
          connection={connection}
          task={backup}
          schedule={dialog.schedule}
          timeZone={tasks.data.timeZone}
          paused={paused}
          onClose={close}
          onSaved={(task) => {
            finish();
            tasks.saved(task);
          }}
        />
      )}
    </>
  );
}
