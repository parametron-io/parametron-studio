/* eslint-disable react-hooks/set-state-in-effect -- team management effects synchronize async PDM responses into view state. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { reportFrontendError } from "../../lib/diagnostics";
import { errorMessageOf } from "../../lib/errors";
import type { AuthConnectionRequest } from "../../lib/ipc";
import {
  createUser,
  listProjectTeams,
  listProjectUsers,
  listTeamMembers,
  listUsers,
  replaceTeamMembers,
  type ProjectTeamIpc,
  type ProjectTeamMemberIpc,
  type UserIpc,
} from "../../lib/projectSettings";
import { reportNetworkError, reportSessionError } from "../../lib/requestStatus";
import { Button, Dialog, EmptyState, ErrorMessage, Input, Select, catalogue } from "../../ui";
import "./project-workflows.css";

interface TeamErrorView {
  code: string;
  message: string;
}

type CreateField = "username" | "email" | "password";

function errorCodeOf(error: unknown): string {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string") return code;
  }
  return "unknown";
}

function describeTeamError(error: unknown, fallback: string, context: "membership" | "create"): TeamErrorView {
  reportFrontendError("project-teams", error);
  reportNetworkError(error);
  reportSessionError(error);
  const code = errorCodeOf(error);
  let message = errorMessageOf(error, fallback);
  switch (code) {
    case "forbidden":
      message =
        context === "create"
          ? catalogue.project.userCreateForbidden
          : catalogue.project.teamForbidden;
      break;
    case "user_exists":
      message = catalogue.project.userExists;
      break;
    case "invalid_username":
    case "invalid_email":
    case "invalid_password":
      break;
    case "invalid_request":
      break;
    case "user_not_found":
      message = catalogue.project.userNotFound;
      break;
    case "team_not_found":
    case "not_found":
      message = catalogue.project.teamNotFound;
      break;
    case "self_lockout":
      message = catalogue.project.selfLockout;
      break;
    case "project_archived":
      message = "This project is archived; team membership cannot be changed.";
      break;
    case "unauthorized":
    case "authentication_required":
    case "session_expired":
      message = "Your PDM session is not valid. Sign in again to continue.";
      break;
    default:
      break;
  }
  return { code, message };
}

export interface ProjectTeamsPageProps {
  connection: AuthConnectionRequest;
  authenticated: boolean;
  online?: boolean;
  projectSlug: string;
  currentUsername?: string;
}

export function ProjectTeamsPage({
  connection,
  authenticated,
  online = true,
  projectSlug,
  currentUsername,
}: ProjectTeamsPageProps) {
  const identity = `${connection.baseUrl}|${currentUsername ?? ""}`;
  const [teams, setTeams] = useState<ProjectTeamIpc[]>([]);
  const [projectUsers, setProjectUsers] = useState<UserIpc[]>([]);
  const [serverUsers, setServerUsers] = useState<UserIpc[]>([]);
  const [selectedTeam, setSelectedTeam] = useState("");
  const [members, setMembers] = useState<ProjectTeamMemberIpc[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingMembers, setLoadingMembers] = useState(false);
  const [loadError, setLoadError] = useState<TeamErrorView | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [membersError, setMembersError] = useState<TeamErrorView | null>(null);
  const [addUserId, setAddUserId] = useState("");
  const [busy, setBusy] = useState(false);
  const [mutationError, setMutationError] = useState<TeamErrorView | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [createOpen, setCreateOpen] = useState(false);
  const [createUsername, setCreateUsername] = useState("");
  const [createEmail, setCreateEmail] = useState("");
  const [createPassword, setCreatePassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<CreateField, string>>>({});
  const [createError, setCreateError] = useState<TeamErrorView | null>(null);

  const mountedRef = useRef(true);
  const authRef = useRef(authenticated);
  const onlineRef = useRef(online);
  const identityRef = useRef(identity);
  const connectionRef = useRef(connection);
  const submittingRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  useLayoutEffect(() => {
    authRef.current = authenticated;
  }, [authenticated]);
  useLayoutEffect(() => {
    onlineRef.current = online;
  }, [online]);
  useLayoutEffect(() => {
    identityRef.current = identity;
  }, [identity]);
  useLayoutEffect(() => {
    connectionRef.current = connection;
  }, [connection]);

  const isCurrent = (capturedIdentity: string, capturedBaseUrl: string): boolean =>
    mountedRef.current &&
    authRef.current &&
    identityRef.current === capturedIdentity &&
    connectionRef.current.baseUrl === capturedBaseUrl;

  useEffect(() => {
    if (!authenticated || !projectSlug) {
      setTeams([]);
      setProjectUsers([]);
      setServerUsers([]);
      setLoading(false);
      setLoadError(null);
      setForbidden(false);
      return;
    }
    if (!online) {
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setLoadError(null);
    setForbidden(false);
    const optionalUsers = listUsers({ connection, limit: 200, offset: 0 })
      .then((response) => response.users)
      .catch(() => [] as UserIpc[]);
    Promise.all([
      listProjectTeams({ connection, project: projectSlug }),
      listProjectUsers({ connection, project: projectSlug }),
      optionalUsers,
    ])
      .then(([teamsResponse, projectUsersResponse, allUsers]) => {
        if (!active) return;
        const nextTeams = [...teamsResponse.teams].sort(
          (left, right) => left.slug.localeCompare(right.slug) || left.name.localeCompare(right.name),
        );
        setTeams(nextTeams);
        setProjectUsers(projectUsersResponse.users);
        setServerUsers(allUsers);
        setSelectedTeam((previous) =>
          previous && nextTeams.some((team) => team.slug === previous)
            ? previous
            : (nextTeams[0]?.slug ?? ""),
        );
        setLoading(false);
        setLoadError(null);
        setMembersError(null);
      })
      .catch((loadFailure: unknown) => {
        if (!active) return;
        reportNetworkError(loadFailure);
        reportSessionError(loadFailure);
        reportFrontendError("project-teams", loadFailure);
        setLoading(false);
        if (errorCodeOf(loadFailure) === "forbidden") {
          setForbidden(true);
          setLoadError(null);
        } else {
          setLoadError(describeTeamError(loadFailure, catalogue.project.teamsLoadFailed, "membership"));
        }
      });
    return () => {
      active = false;
    };
  }, [authenticated, online, connection, projectSlug, reloadNonce]);

  useEffect(() => {
    if (!authenticated || !projectSlug || !selectedTeam) {
      setMembers([]);
      setLoadingMembers(false);
      return;
    }
    if (!online) {
      setLoadingMembers(false);
      return;
    }
    let active = true;
    setLoadingMembers(true);
    setMembersError(null);
    listTeamMembers({ connection, project: projectSlug, team: selectedTeam })
      .then((response) => {
        if (!active) return;
        const sorted = [...response.members].sort(
          (left, right) => left.username.localeCompare(right.username) || left.userId - right.userId,
        );
        setMembers(sorted);
        setLoadingMembers(false);
      })
      .catch((memberError: unknown) => {
        if (!active) return;
        reportNetworkError(memberError);
        reportSessionError(memberError);
        reportFrontendError("project-teams", memberError);
        setMembers([]);
        setLoadingMembers(false);
        setMembersError(describeTeamError(memberError, catalogue.project.teamsLoadFailed, "membership"));
      });
    return () => {
      active = false;
    };
  }, [authenticated, online, connection, projectSlug, selectedTeam]);

  const allUsers = useMemo(() => {
    const byId = new Map<number, UserIpc>();
    for (const user of [...projectUsers, ...serverUsers]) {
      if (!byId.has(user.id)) byId.set(user.id, user);
    }
    return [...byId.values()].sort(
      (left, right) => left.username.localeCompare(right.username) || left.id - right.id,
    );
  }, [projectUsers, serverUsers]);

  const availableUsers = useMemo(() => {
    const memberIds = new Set(members.map((member) => member.userId));
    return allUsers.filter((user) => !user.disabled && !memberIds.has(user.id));
  }, [allUsers, members]);

  const effectiveAddUserId =
    availableUsers.some((user) => String(user.id) === addUserId)
      ? addUserId
      : (availableUsers[0] ? String(availableUsers[0].id) : "");

  const beginMutation = () => {
    if (submittingRef.current || busy || !authenticated || !online || forbidden || !selectedTeam) {
      return null;
    }
    const context = {
      connection,
      identity: identityRef.current,
      baseUrl: connection.baseUrl,
      team: selectedTeam,
    };
    submittingRef.current = true;
    setBusy(true);
    setMutationError(null);
    setStatusMessage(null);
    return context;
  };

  const finishMutation = (context: { identity: string; baseUrl: string } | null) => {
    submittingRef.current = false;
    if (context && isCurrent(context.identity, context.baseUrl)) setBusy(false);
  };

  const updateMembers = async (
    context: {
      connection: AuthConnectionRequest;
      identity: string;
      baseUrl: string;
      team: string;
    },
    userIds: number[],
    successMessage: string,
  ) => {
    const response = await replaceTeamMembers({
      connection: context.connection,
      project: projectSlug,
      team: context.team,
      userIds,
    });
    if (!isCurrent(context.identity, context.baseUrl)) return false;
    const sorted = [...response.members].sort(
      (left, right) => left.username.localeCompare(right.username) || left.userId - right.userId,
    );
    setMembers(sorted);
    setStatusMessage(successMessage);
    return true;
  };

  const addExistingUser = async () => {
    const context = beginMutation();
    if (!context || !effectiveAddUserId) return;
    const targetId = Number(effectiveAddUserId);
    const userIds = [...new Set([...members.map((member) => member.userId), targetId])].sort(
      (left, right) => left - right,
    );
    try {
      if (await updateMembers(context, userIds, catalogue.project.teamSaved)) {
        const added = allUsers.find((user) => user.id === targetId);
        if (added) {
          setProjectUsers((previous) =>
            previous.some((user) => user.id === added.id) ? previous : [...previous, added],
          );
        }
      }
    } catch (error: unknown) {
      if (!isCurrent(context.identity, context.baseUrl)) return;
      setMutationError(describeTeamError(error, catalogue.project.teamSaveFailed, "membership"));
    } finally {
      finishMutation(context);
    }
  };

  const removeMember = async (member: ProjectTeamMemberIpc) => {
    const context = beginMutation();
    if (!context) return;
    const userIds = members
      .map((item) => item.userId)
      .filter((id) => id !== member.userId)
      .sort((left, right) => left - right);
    try {
      await updateMembers(context, userIds, catalogue.project.teamSaved);
    } catch (error: unknown) {
      if (!isCurrent(context.identity, context.baseUrl)) return;
      setMutationError(describeTeamError(error, catalogue.project.teamSaveFailed, "membership"));
    } finally {
      finishMutation(context);
    }
  };

  const submitCreateUser = async (event?: { preventDefault: () => void }) => {
    event?.preventDefault();
    if (submittingRef.current || busy || !online || !authenticated || forbidden) return;
    const errors: Partial<Record<CreateField, string>> = {};
    if (!createUsername.trim()) errors.username = catalogue.project.usernameRequired;
    if (!createEmail.trim()) errors.email = catalogue.project.emailRequired;
    if (!createPassword) errors.password = catalogue.project.passwordRequired;
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }
    setFieldErrors({});
    setCreateError(null);
    setMutationError(null);
    setStatusMessage(null);
    const capturedConnection = connection;
    const capturedIdentity = identityRef.current;
    const capturedBase = capturedConnection.baseUrl;
    const capturedTeam = selectedTeam;
    submittingRef.current = true;
    setBusy(true);
    let created: UserIpc | null = null;
    try {
      created = await createUser({
        connection: capturedConnection,
        username: createUsername.trim(),
        email: createEmail.trim(),
        password: createPassword,
      });
      if (!isCurrent(capturedIdentity, capturedBase)) return;
      setProjectUsers((previous) =>
        previous.some((user) => user.id === created?.id) ? previous : [...previous, created as UserIpc],
      );
      if (capturedTeam) {
        const userIds = [...new Set([...members.map((member) => member.userId), created.id])].sort(
          (left, right) => left - right,
        );
        const response = await replaceTeamMembers({
          connection: capturedConnection,
          project: projectSlug,
          team: capturedTeam,
          userIds,
        });
        if (!isCurrent(capturedIdentity, capturedBase)) return;
        const sorted = [...response.members].sort(
          (left, right) => left.username.localeCompare(right.username) || left.userId - right.userId,
        );
        setMembers(sorted);
      }
      setCreateOpen(false);
      setCreateUsername("");
      setCreateEmail("");
      setCreatePassword("");
      setCreateError(null);
      setStatusMessage(catalogue.project.userCreatedAndAdded);
    } catch (error: unknown) {
      if (!isCurrent(capturedIdentity, capturedBase)) return;
      if (created) {
        setCreateOpen(false);
        setCreatePassword("");
        setMutationError(describeTeamError(error, catalogue.project.teamSaveFailed, "membership"));
      } else {
        setCreateError(describeTeamError(error, catalogue.project.userCreateFailed, "create"));
      }
    } finally {
      submittingRef.current = false;
      if (isCurrent(capturedIdentity, capturedBase)) setBusy(false);
    }
  };

  if (!authenticated) {
    return (
      <section className="project-workflows-page" aria-label={catalogue.project.teamsTitle}>
        <EmptyState title={catalogue.project.signedOutTitle} />
      </section>
    );
  }

  if (forbidden) {
    return (
      <section className="project-workflows-page" aria-label={catalogue.project.teamsTitle}>
        <EmptyState
          title={catalogue.project.teamsForbiddenTitle}
          description={catalogue.project.teamsForbiddenDescription}
        />
      </section>
    );
  }

  const loaded = teams.length > 0 && !loading;
  return (
    <section className="project-workflows-page" aria-label={catalogue.project.teamsTitle}>
      <div className="project-workflows-header">
        <div>
          <h2 className="studio-section-title">{catalogue.project.teamsTitle}</h2>
          <p className="studio-lead">{catalogue.project.teamsIntro}</p>
        </div>
      </div>
      {!online && (
        <p className="project-workflows-offline" role="status">
          {loaded ? catalogue.project.teamsOfflineNotice : catalogue.project.teamsOfflineInitial}
        </p>
      )}
      {loading && (
        <p className="studio-status" role="status">
          {catalogue.project.teamsLoading}
        </p>
      )}
      {!loading && loadError && (
        <>
          <ErrorMessage title={catalogue.project.teamsLoadFailed} message={loadError.message} />
          <div className="project-workflows-actions">
            <Button variant="secondary" onClick={() => setReloadNonce((value) => value + 1)}>
              {catalogue.project.teamsRetry}
            </Button>
          </div>
        </>
      )}
      {!loading && !loadError && teams.length === 0 && online && (
        <EmptyState
          title={catalogue.project.teamsTitle}
          description="No teams are defined for this project in PDM."
        />
      )}
      {loaded && (
        <>
          {mutationError && <ErrorMessage title={mutationError.code} message={mutationError.message} />}
          {statusMessage && (
            <p className="studio-status" role="status">
              {statusMessage}
            </p>
          )}
          <div className="project-workflows-form">
            <Select
              label={catalogue.project.teamLabel}
              value={selectedTeam}
              disabled={busy || !online}
              options={teams.map((team) => ({ value: team.slug, label: team.name }))}
              onChange={(event) => {
                setSelectedTeam(event.target.value);
                setMutationError(null);
                setStatusMessage(null);
                setMembersError(null);
              }}
            />
            <div className="project-teams-section">
              <h3>{catalogue.project.teamMembersTitle}</h3>
              {loadingMembers && (
                <p className="studio-status" role="status">
                  {catalogue.project.teamMembersLoading}
                </p>
              )}
              {!loadingMembers && membersError && (
                <ErrorMessage title={membersError.code} message={membersError.message} />
              )}
              {!loadingMembers && !membersError && members.length === 0 && (
                <p className="studio-muted">{catalogue.project.teamMembersEmpty}</p>
              )}
              {!loadingMembers && members.length > 0 && (
                <ul className="project-teams-members" aria-label={catalogue.project.teamMembersTitle}>
                  {members.map((member) => (
                    <li key={member.id}>
                      <span className="workspace-file-path">{member.username}</span>
                      <Button
                        variant="secondary"
                        disabled={busy || !online}
                        aria-label={`${catalogue.project.removeMember} ${member.username}`}
                        onClick={() => void removeMember(member)}
                      >
                        {catalogue.project.removeMember}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="project-teams-add">
              <Select
                label={catalogue.project.addExistingUserLabel}
                value={effectiveAddUserId}
                disabled={busy || !online || availableUsers.length === 0}
                options={
                  availableUsers.length > 0
                    ? availableUsers.map((user) => ({ value: String(user.id), label: user.username }))
                    : [{ value: "", label: catalogue.project.noAvailableUsers }]
                }
                onChange={(event) => setAddUserId(event.target.value)}
              />
              <Button
                disabled={busy || !online || availableUsers.length === 0}
                onClick={() => void addExistingUser()}
              >
                {catalogue.project.addToTeam}
              </Button>
            </div>
            <div className="project-workflows-actions">
              <Button
                variant="secondary"
                disabled={busy || !online}
                onClick={() => {
                  setCreateOpen((value) => !value);
                  setCreateError(null);
                  setFieldErrors({});
                }}
              >
                {createOpen ? catalogue.project.closeNewUser : catalogue.project.addNewUser}
              </Button>
            </div>
          </div>
        </>
      )}

      {createOpen && (
        <Dialog
          open
          title={catalogue.project.newUserTitle}
          onClose={() => {
            if (!busy) setCreateOpen(false);
          }}
          footer={
            <>
              <Button variant="secondary" disabled={busy} onClick={() => setCreateOpen(false)}>
                {catalogue.common.cancel}
              </Button>
              <Button type="submit" disabled={busy || !online} onClick={() => void submitCreateUser()}>
                {busy ? catalogue.project.creatingUser : catalogue.project.createUser}
              </Button>
            </>
          }
        >
          <form
            className="studio-new-project-form"
            onSubmit={(event) => void submitCreateUser(event)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
                event.preventDefault();
                void submitCreateUser();
              }
            }}
          >
            <p className="studio-muted">{catalogue.project.newUserIntro}</p>
            <Input
              label={catalogue.project.usernameLabel}
              value={createUsername}
              error={fieldErrors.username}
              disabled={busy}
              onChange={(event) => setCreateUsername(event.target.value)}
            />
            <Input
              label={catalogue.project.emailLabel}
              value={createEmail}
              error={fieldErrors.email}
              disabled={busy}
              onChange={(event) => setCreateEmail(event.target.value)}
            />
            <Input
              label={catalogue.project.passwordLabel}
              type="password"
              value={createPassword}
              error={fieldErrors.password}
              disabled={busy}
              onChange={(event) => setCreatePassword(event.target.value)}
            />
            {createError && <ErrorMessage title={createError.code} message={createError.message} />}
          </form>
        </Dialog>
      )}
    </section>
  );
}
