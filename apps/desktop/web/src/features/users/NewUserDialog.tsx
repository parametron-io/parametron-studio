import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";

import {
  adminPasswordNew,
  adminUserAddToTeam,
  adminUserCreate,
  adminUserOptions,
  adminUsersList,
  type AdminUser,
  type EmailResult,
  type UserOptions,
  type UserRole,
} from "../../lib/adminUsers";
import { browseProjects } from "../../lib/browse";
import { errorViewOf, type ErrorView } from "../../lib/errors";
import type { AuthConnectionRequest } from "../../lib/ipc";
import { listProjectTeams, type ProjectTeamIpc } from "../../lib/projectSettings";
import { errorCodeOf, reportNetworkError, reportSessionError } from "../../lib/requestStatus";
import { BusyLabel } from "../../shell/AuthCard";
import { Button, Dialog, ErrorNote, Input, Select, catalogue } from "../../ui";
import { ActionButton } from "../admin/AdminParts";
import { fill } from "../admin/adminText";
import { useRequest } from "../admin/useRequest";
import { Check, EmailCheck, Secret } from "./UserParts";
import {
  accountErrors,
  passwordError,
  problemText,
  refusedAccount,
  refusedPassword,
  type AccountErrors,
} from "./userText";
import "../admin/admin.css";
import "./users.css";

const text = catalogue.users;
const ROLES: UserRole[] = ["member", "manager", "admin"];

/** Slugs of a project and a team in it, and the name of the project. */
export interface TeamPlace {
  project: string;
  projectName: string;
  team: string;
}

interface Known {
  users: AdminUser[];
  options: UserOptions;
}

export interface NewUserDialogProps {
  connection: AuthConnectionRequest;
  paused: boolean;
  /** Loaded here when the page does not have it. */
  known?: Known;
  /** Chosen when the dialog opens. */
  place?: TeamPlace;
  onClose: () => void;
  /** After the user was made, and again when they were added to a team later. */
  onCreated: () => void;
}

/** Loads once, and again with `retry`. An answer for another `load` is dropped. */
function useLoaded<T>(load: (() => Promise<T>) | null, failed: string) {
  const [state, setState] = useState<{ from: unknown; value?: T; error?: ErrorView }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!load) {
      return;
    }
    let active = true;
    load().then(
      (value) => {
        if (active) {
          setState({ from: load, value });
        }
      },
      (error: unknown) => {
        if (active) {
          setState({
            from: load,
            error: errorViewOf(error, failed, problemText(errorCodeOf(error)), failed),
          });
          reportNetworkError(error);
          reportSessionError(error);
        }
      },
    );
    return () => {
      active = false;
    };
  }, [load, failed, attempt]);
  const current = state && state.from === load ? state : undefined;
  return {
    value: current?.value,
    error: current?.error,
    retry: () => {
      setState(undefined);
      setAttempt((count) => count + 1);
    },
  };
}

function LoadError({ error, onRetry }: { error: ErrorView; onRetry: () => void }) {
  return (
    <ErrorNote error={error}>
      <div className="admin-actions">
        <Button variant="secondary" onClick={onRetry}>
          {catalogue.admin.tryAgain}
        </Button>
      </div>
    </ErrorNote>
  );
}

interface Made {
  id: number;
  username: string;
  email: string;
  result: EmailResult;
  /** Empty when it was emailed. */
  password: string;
  place?: TeamPlace & { teamName: string };
  /** `later`: after an error, so the dialog says it. */
  team?: "failed" | "later";
}

/** The one way to add a user, from the Users page and from a project. */
export function NewUserDialog({ known, ...props }: NewUserDialogProps) {
  const { connection, onClose } = props;
  const [round, setRound] = useState(0);
  const [made, setMade] = useState<Made>();
  const load = useCallback(async (): Promise<Known> => {
    const [users, options] = await Promise.all([
      adminUsersList(connection),
      adminUserOptions(connection),
    ]);
    return { users, options };
  }, [connection]);
  const loaded = useLoaded(known ? null : load, text.failed.options);
  const data = known ?? loaded.value;

  if (made) {
    return (
      <UserAdded
        {...props}
        made={made}
        onAnother={() => {
          setMade(undefined);
          setRound((count) => count + 1);
          if (!known) {
            loaded.retry();
          }
        }}
      />
    );
  }
  if (!data) {
    return (
      <Dialog
        open
        className="admin-dialog"
        closeButton={false}
        title={text.add}
        onClose={onClose}
        footer={
          <Button variant="secondary" onClick={onClose}>
            {text.cancel}
          </Button>
        }
      >
        {loaded.error ? (
          <LoadError error={loaded.error} onRetry={loaded.retry} />
        ) : (
          <p role="status">{catalogue.admin.loading}</p>
        )}
      </Dialog>
    );
  }
  return <UserForm key={round} {...props} {...data} onMade={setMade} />;
}

function UserForm({
  connection,
  paused,
  place,
  users,
  options,
  onClose,
  onCreated,
  onMade,
}: NewUserDialogProps & Known & { onMade: (made: Made) => void }) {
  const formId = useId();
  const usernameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<UserRole>(options.role);
  const [password, setPassword] = useState("");
  const [mustChange, setMustChange] = useState(options.changeTemporaryPassword);
  const [wantEmail, setWantEmail] = useState(true);
  // The server can lose its email while this is open. Only what the tick shows is sent.
  const sendEmail = wantEmail && options.email === "ready";
  const [projectSlug, setProjectSlug] = useState(place?.project ?? "");
  const [teamSlug, setTeamSlug] = useState(place?.team ?? "");
  const [errors, setErrors] = useState<AccountErrors & { password?: string; team?: string }>({});
  const creating = useRequest("user-create", problemText);
  const generating = useRequest("user-password-new", problemText);

  const { minPasswordLength } = options;
  const makePassword = () =>
    generating.run(
      text.failed.generate,
      () => adminPasswordNew(minPasswordLength),
      (made) => {
        setPassword(made);
        setErrors((previous) => ({ ...previous, password: undefined }));
      },
    );
  const makeFirstRef = useRef(makePassword);
  useEffect(() => {
    void makeFirstRef.current();
  }, []);

  const loadProjects = useCallback(
    async () => (await browseProjects({ connection, includeArchived: false })).projects,
    [connection],
  );
  const projects = useLoaded(loadProjects, text.failed.projects);
  const shownProjects = (projects.value ?? []).filter((project) => !project.archivedAt);
  const chosen = place && !shownProjects.some(({ slug }) => slug === place.project);
  const projectOptions = [
    { value: "", label: text.notNow },
    ...(chosen ? [{ value: place.project, label: place.projectName }] : []),
    ...shownProjects.map(({ slug, name }) => ({ value: slug, label: name })),
  ];

  const loadTeams = useCallback(
    async (): Promise<ProjectTeamIpc[]> =>
      (await listProjectTeams({ connection, project: projectSlug })).teams,
    [connection, projectSlug],
  );
  const teams = useLoaded(projectSlug ? loadTeams : null, text.failed.teams);
  const team = teams.value?.find(({ slug }) => slug === teamSlug) ?? teams.value?.[0];

  const close = () => {
    if (!creating.busy) {
      onClose();
    }
  };
  const refuse = (found: typeof errors) => {
    setErrors(found);
    const field = found.username
      ? usernameRef
      : found.email
        ? emailRef
        : found.password
          ? passwordRef
          : null;
    field?.current?.focus();
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (paused || creating.busy) {
      return;
    }
    const person = { username: username.trim(), email: email.trim() };
    const found: typeof errors = {
      ...accountErrors(person, users),
      password: passwordError(password, minPasswordLength),
      team: projectSlug && !team ? (teams.value ? text.noTeams : text.teamsLoading) : undefined,
    };
    if (Object.values(found).some(Boolean)) {
      refuse(found);
      return;
    }
    setErrors({});
    const wanted = projectSlug && team && {
      project: projectSlug,
      projectName: projectOptions.find(({ value }) => value === projectSlug)?.label ?? projectSlug,
      team: team.slug,
      teamName: team.name,
    };
    void creating.run(
      text.failed.add,
      async () => {
        const created = await adminUserCreate({
          connection,
          ...person,
          password,
          role,
          mustChangePassword: mustChange,
          sendEmail,
        });
        let inTeam = true;
        if (wanted) {
          try {
            await adminUserAddToTeam({
              connection,
              userId: created.id,
              project: wanted.project,
              team: wanted.team,
            });
          } catch (error: unknown) {
            // The user exists, so this is not an error of the whole request.
            inTeam = false;
            reportNetworkError(error);
            reportSessionError(error);
          }
        }
        return { ...created, inTeam };
      },
      ({ id, email: result, inTeam }) => {
        onMade({
          id,
          ...person,
          result,
          password: result === "sent" ? "" : password,
          place: wanted || undefined,
          team: inTeam ? undefined : "failed",
        });
        onCreated();
      },
      (problem) => {
        const short = refusedPassword(problem, minPasswordLength);
        const refused = short ? { password: short } : refusedAccount(problem);
        if (refused) {
          refuse(refused);
        }
        return Boolean(refused);
      },
    );
  };

  const limit = options.maxProjects;
  const limitText =
    limit === undefined
      ? text.limitIsOff
      : limit === 1
        ? text.limitIsOne
        : fill(text.limitIs, { count: String(limit) });

  return (
    <Dialog
      open
      className="admin-dialog"
      closeButton={false}
      title={text.add}
      onClose={close}
      footer={
        <>
          <Button variant="secondary" disabled={creating.busy} onClick={close}>
            {text.cancel}
          </Button>
          <ActionButton type="submit" form={formId} paused={paused} disabled={creating.busy}>
            {creating.busy ? <BusyLabel>{text.addUser}</BusyLabel> : text.addUser}
          </ActionButton>
        </>
      }
    >
      <form id={formId} className="users-form" noValidate onSubmit={submit}>
        <Input
          ref={usernameRef}
          data-dialog-focus
          label={text.username}
          hint={errors.username ? undefined : text.newUsernameHint}
          error={errors.username}
          value={username}
          readOnly={paused}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => {
            setUsername(event.target.value);
            setErrors((previous) => ({ ...previous, username: undefined }));
          }}
        />
        <Input
          ref={emailRef}
          type="email"
          label={text.email}
          error={errors.email}
          value={email}
          readOnly={paused}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => {
            setEmail(event.target.value);
            setErrors((previous) => ({ ...previous, email: undefined }));
          }}
        />
        <Select
          label={text.role}
          options={ROLES.map((value) => ({ value, label: text.roles[value].name }))}
          hint={[text.roles[role].text, role === "manager" && limitText].filter(Boolean).join(" ")}
          value={role}
          onChange={(event) => setRole(event.target.value as UserRole)}
        />
        <div className="users-password">
          <Input
            ref={passwordRef}
            label={text.temporaryPassword}
            className="admin-mono"
            error={errors.password}
            value={password}
            readOnly={paused}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => {
              setPassword(event.target.value);
              setErrors((previous) => ({ ...previous, password: undefined }));
            }}
          />
          <Button variant="secondary" onClick={() => void makePassword()}>
            {text.newOne}
          </Button>
        </div>
        {generating.error && <ErrorNote error={generating.error} />}
        <Check label={text.mustChange} checked={mustChange} onChange={setMustChange} />
        <EmailCheck
          label={text.emailDetails}
          options={options}
          address={connection.baseUrl}
          checked={sendEmail}
          paused={false}
          onChange={setWantEmail}
        />
        {projects.error && <LoadError error={projects.error} onRetry={projects.retry} />}
        {projectOptions.length > 1 && (
          <Select
            label={text.addToProject}
            options={projectOptions}
            value={projectSlug}
            onChange={(event) => {
              setProjectSlug(event.target.value);
              setTeamSlug("");
              setErrors((previous) => ({ ...previous, team: undefined }));
            }}
          />
        )}
        {projectSlug &&
          (teams.error ? (
            <LoadError error={teams.error} onRetry={teams.retry} />
          ) : (
            <Select
              label={text.team}
              options={
                teams.value
                  ? teams.value.map(({ slug, name }) => ({ value: slug, label: name }))
                  : [{ value: "", label: catalogue.admin.loading }]
              }
              error={errors.team ?? (teams.value?.length === 0 ? text.noTeams : undefined)}
              value={team?.slug ?? ""}
              onChange={(event) => setTeamSlug(event.target.value)}
            />
          ))}
        {creating.error && <ErrorNote error={creating.error} />}
      </form>
    </Dialog>
  );
}

function UserAdded({
  connection,
  paused,
  made,
  onClose,
  onCreated,
  onAnother,
}: Omit<NewUserDialogProps, "known"> & { made: Made; onAnother: () => void }) {
  const [team, setTeam] = useState(made.team);
  const adding = useRequest("user-add-to-team", problemText);
  const { username, place } = made;
  const close = () => {
    if (!adding.busy) {
      onClose();
    }
  };
  const names = {
    name: username,
    team: place?.teamName ?? "",
    project: place?.projectName ?? "",
  };
  const failed = fill(text.teamFailed, names);
  const again = () => {
    if (place) {
      void adding.run(
        failed,
        () =>
          adminUserAddToTeam({
            connection,
            userId: made.id,
            project: place.project,
            team: place.team,
          }),
        () => {
          setTeam("later");
          onCreated();
        },
      );
    }
  };
  return (
    <Dialog
      open
      className="admin-dialog"
      closeButton={false}
      title={text.addedTitle}
      // A password that is shown only once does not go with a click beside it.
      onClose={made.password ? () => undefined : close}
      footer={
        <>
          <Button variant="secondary" disabled={adding.busy} onClick={onAnother}>
            {text.addAnother}
          </Button>
          <Button data-dialog-focus={made.password ? undefined : true} disabled={adding.busy} onClick={close}>
            {text.done}
          </Button>
        </>
      }
    >
      <div className="admin-note admin-note-good">{fill(text.canSignIn, { name: username })}</div>
      {made.result === "sent" ? (
        <p>{fill(text.detailsSent, { email: made.email })}</p>
      ) : (
        <>
          <p>
            {made.result === "failed" && `${text.emailFailed} `}
            {text.giveThem}
          </p>
          <Secret>{made.password}</Secret>
        </>
      )}
      <div role="status" className="admin-result">
        {team === "later" && <p>{fill(text.teamAdded, names)}</p>}
      </div>
      {team === "failed" && (
        <div className="admin-note admin-note-bad" role="alert">
          {adding.error ? <ErrorNote error={adding.error} /> : `${failed}.`}
          <div className="admin-actions">
            <ActionButton variant="secondary" paused={paused} disabled={adding.busy} onClick={again}>
              {adding.busy ? (
                <BusyLabel>{catalogue.admin.tryAgain}</BusyLabel>
              ) : (
                catalogue.admin.tryAgain
              )}
            </ActionButton>
          </div>
        </div>
      )}
    </Dialog>
  );
}
