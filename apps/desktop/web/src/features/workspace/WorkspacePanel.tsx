/* eslint-disable react-hooks/set-state-in-effect -- workspace effects synchronize async IPC/local state and typed checkout state into view state. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { browseBranches, type BrowseBranch, type BrowseProject, type BrowseRepository } from "../../lib/browse";
import { cadConfigGet, cadConfigSave, cadOpenWorkspaceFile } from "../../lib/cad";
import { reportFrontendError } from "../../lib/diagnostics";
import { errorMessageOf, errorViewOf, localError, type ErrorView } from "../../lib/errors";
import type { AuthConnectionRequest } from "../../lib/ipc";
import { errorCodeOf, reportNetworkError, reportSessionError } from "../../lib/requestStatus";
import { connectionKey, type WorkingOnEntry } from "../../lib/studioState";
import { addWorkingOn, loadWorkingOn, removeWorkingOn } from "../../lib/workingOn";
import { limitMessageOf, limitTitleOf } from "../../lib/limits";
import {
  workspaceCheckin,
  workspaceHeartbeat,
  workspaceLocks,
  workspaceLoad,
  workspaceReleaseLocks,
  type WorkspaceCheckoutResponse,
  type WorkspaceKeptFileIpc,
  type WorkspaceLoadResponse,
  type WorkspaceMetadataIpc,
  type WorkspaceRepositoryLockIpc,
} from "../../lib/workspace";
import { EmptyState, ErrorNote, catalogue } from "../../ui";
import { CheckinDialog } from "../../shell/CheckinDialog";
import { RepoCheckoutDialog } from "../../shell/RepoCheckoutDialog";
import "./workspace.css";

const DEFAULT_WORKSPACE_ROOT = "~/Parametron";
export const WORKSPACE_HEARTBEAT_INTERVAL_MS = 60_000;
export const WORKSPACE_REFRESH_INTERVAL_MS = 1_000;

function knownMessage(error: unknown): string | null {
  const code = errorCodeOf(error);
  switch (code) {
    case "quota_exceeded":
    case "file_too_large":
      return limitMessageOf(error);
    case "lock_conflict":
      return catalogue.workspace.lockConflict;
    case "branch_exists":
      return catalogue.workspace.branchExists;
    case "invalid_branch_name":
    case "invalid_branch_start":
      return errorMessageOf(error, catalogue.workspace.invalidBranch);
    case "stale_base":
      return "Someone else checked in on this branch. Refresh before you check in.";
    case "read_only_path":
      return "A file that you changed is read-only here and cannot be checked in.";
    case "lock_expired":
      return "Your lock ran out. Renew it or check out again, then check in.";
    case "lock_group_required":
      return "This repository is not checked out here now.";
    case "no_changes":
      return "You changed no file here.";
    case "invalid_message":
      return "The message is not valid. Use at most 4096 characters, and no line that starts with Parametron-Intent.";
    case "idempotency_conflict":
      return "The last check-in did not finish. Try again.";
    case "request_hash_mismatch":
      return "An earlier check-in does not fit these changes. Refresh and try again.";
    case "workspace_exists":
      return "This repository is already checked out in this folder.";
    case "workspace_not_found":
      return "This repository is not checked out in this folder.";
    case "forbidden":
      return "You do not have permission to do this.";
    case "unauthorized":
    case "authentication_required":
    case "session_expired":
      return catalogue.errors.signInAgain;
    case "cad_application_not_configured":
      return "FreeCAD is not configured. Set the FreeCAD executable in Settings.";
    case "freecad_not_found":
      return "FreeCAD was not found at the configured path. Choose the FreeCAD executable again in Settings.";
    case "cad_application_not_found":
      return "The configured FreeCAD executable was not found. Check the FreeCAD location in Settings.";
    case "cad_application_not_executable":
      return "The configured FreeCAD executable cannot be run. Check the FreeCAD location in Settings.";
    case "workspace_file_not_checked_out":
      return "This file is not available in the local workspace and cannot be opened.";
    case "cad_config_invalid":
    case "invalid_cad_command":
    case "invalid_cad_argument":
      return "The CAD settings are not valid.";
    case "cad_launch_failed":
      return "FreeCAD could not be opened.";
    case "cad_config_io_failed":
    case "cad_config_home_unavailable":
      return "The file with the CAD settings could not be read or written.";
    default:
      return null;
  }
}

function describeWorkspaceError(error: unknown, title: string, fallback?: string): ErrorView {
  reportFrontendError("workspace", error);
  reportNetworkError(error);
  reportSessionError(error);
  return errorViewOf(
    error,
    limitTitleOf(errorCodeOf(error)) ?? title,
    knownMessage(error),
    fallback,
  );
}

function formatExpiry(value: string | undefined): string {
  return value ?? "indefinite";
}

function joinWorkspacePath(folder: string, projectSlug: string, repoSlug: string): string {
  const base = folder.trim().replace(/\/+$/, "");
  if (!base) return "";
  if (base === "~") return `~/${projectSlug}/${repoSlug}`;
  return `${base}/${projectSlug}/${repoSlug}`;
}

export interface WorkspacePanelProps {
  connection: AuthConnectionRequest;
  authenticated: boolean;
  online?: boolean;
  currentUsername?: string;
  repositoryScope?: {
    projectSlug: string;
    repository: BrowseRepository;
    project?: BrowseProject;
  };
  defaultWorkspaceFolder?: string;
}

export function WorkspacePanel({
  connection,
  authenticated,
  online = true,
  currentUsername,
  repositoryScope,
  defaultWorkspaceFolder,
}: WorkspacePanelProps) {
  const workspaceFolder = defaultWorkspaceFolder || DEFAULT_WORKSPACE_ROOT;
  const projectSlug = repositoryScope?.projectSlug ?? "";
  const repository = repositoryScope?.repository ?? null;
  const repoSlug = repository?.slug ?? "";
  const repoId = repository?.id ?? 0;
  const workspacePath = useMemo(
    () => joinWorkspacePath(workspaceFolder, projectSlug, repoSlug),
    [workspaceFolder, projectSlug, repoSlug],
  );
  const identity = connectionKey(connection.baseUrl, currentUsername);

  const [snapshot, setSnapshot] = useState<WorkspaceLoadResponse | null>(null);
  const [loadedWorkspacePath, setLoadedWorkspacePath] = useState("");
  const [locks, setLocks] = useState<WorkspaceRepositoryLockIpc[]>([]);
  const [workingOn, setWorkingOn] = useState<WorkingOnEntry[]>(() =>
    loadWorkingOn(connection.baseUrl, currentUsername),
  );
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [checkinOpen, setCheckinOpen] = useState(false);
  const [checkinError, setCheckinError] = useState<ErrorView | null>(null);
  const [branches, setBranches] = useState<BrowseBranch[]>([]);
  const [branchesLoading, setBranchesLoading] = useState(false);
  const [branchesError, setBranchesError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<ErrorView | null>(null);
  const [keptFiles, setKeptFiles] = useState<WorkspaceKeptFileIpc[]>([]);
  const [cadBusyPath, setCadBusyPath] = useState<string | null>(null);
  const [cadSettingsOpen, setCadSettingsOpen] = useState(false);
  const [cadConfigText, setCadConfigText] = useState("");
  const [cadConfigBusy, setCadConfigBusy] = useState(false);

  const mountedRef = useRef(true);
  const authenticatedRef = useRef(authenticated);
  const onlineRef = useRef(online);
  const identityRef = useRef(identity);
  const connectionRef = useRef(connection);
  const workspacePathRef = useRef(workspacePath);
  /** What `snapshot` belongs to, or `null` while nothing is known yet. */
  const shownScopeRef = useRef<string | null>(null);
  const runningRefreshesRef = useRef(new Map<string, { outdated: boolean }>());
  const heartbeatInFlightRef = useRef(false);
  const busyRef = useRef(busy);
  const checkoutOpenRef = useRef(checkoutOpen);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useLayoutEffect(() => {
    authenticatedRef.current = authenticated;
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
  useLayoutEffect(() => {
    workspacePathRef.current = workspacePath;
  }, [workspacePath]);
  useLayoutEffect(() => {
    busyRef.current = busy;
  }, [busy]);
  useLayoutEffect(() => {
    checkoutOpenRef.current = checkoutOpen;
  }, [checkoutOpen]);

  useEffect(() => {
    setCheckoutOpen(false);
    setCheckinOpen(false);
    setCheckinError(null);
    setBranches([]);
    setBranchesError(null);
  }, [identity]);

  useEffect(() => {
    setWorkingOn(loadWorkingOn(connection.baseUrl, currentUsername));
  }, [connection.baseUrl, currentUsername]);

  const isCurrent = (capturedIdentity: string, capturedBaseUrl: string): boolean =>
    mountedRef.current &&
    authenticatedRef.current &&
    identityRef.current === capturedIdentity &&
    connectionRef.current.baseUrl === capturedBaseUrl;

  /** The repository folder, user and server that the tab shows now. */
  const currentScope = (): string =>
    JSON.stringify([workspacePathRef.current, identityRef.current, connectionRef.current.baseUrl]);

  const isCurrentScope = (scope: string): boolean =>
    mountedRef.current && authenticatedRef.current && currentScope() === scope;

  /** An action has newer data: drop the answer of a running refresh and ask again. */
  const outdateRunningRefresh = () => {
    const running = runningRefreshesRef.current.get(currentScope());
    if (running) running.outdated = true;
  };

  const showSnapshot = (next: WorkspaceLoadResponse | null) => {
    outdateRunningRefresh();
    shownScopeRef.current = currentScope();
    setSnapshot(next);
  };

  const showLoaded = (loaded: WorkspaceLoadResponse, root: string) => {
    shownScopeRef.current = currentScope();
    setSnapshot(loaded.exists ? loaded : null);
    setLoadedWorkspacePath(loaded.exists ? root : "");
  };

  /** Show the workspace at once, before its files are checked. */
  const loadWorkspaceMetadata = async () => {
    const root = workspacePathRef.current;
    const scope = currentScope();
    try {
      const loaded = await workspaceLoad({ workspaceRoot: root, metadataOnly: true });
      if (!isCurrentScope(scope) || shownScopeRef.current === scope) return;
      showLoaded(loaded, root);
    } catch {
      // The refresh reads the same metadata and shows the error.
    }
  };

  /** Check the working files. Only one refresh runs at a time for a scope. */
  const refreshLocalWorkspace = async () => {
    const root = workspacePathRef.current;
    if (!root) return;
    const scope = currentScope();
    const refreshes = runningRefreshesRef.current;
    if (refreshes.has(scope)) return;
    const refresh = { outdated: false };
    refreshes.set(scope, refresh);
    try {
      do {
        refresh.outdated = false;
        try {
          const loaded = await workspaceLoad({ workspaceRoot: root });
          if (!isCurrentScope(scope)) return;
          if (!refresh.outdated) showLoaded(loaded, root);
        } catch (loadError: unknown) {
          if (!isCurrentScope(scope)) return;
          if (!refresh.outdated) {
            setError(describeWorkspaceError(loadError, catalogue.errors.titles.workspaceLoad));
          }
        }
      } while (refresh.outdated);
    } finally {
      refreshes.delete(scope);
    }
  };

  /** Studio took the lost lock out of the record: show that record. */
  const showLostLock = async () => {
    const root = workspacePathRef.current;
    const scope = currentScope();
    void loadLocks();
    try {
      const loaded = await workspaceLoad({ workspaceRoot: root, metadataOnly: true });
      if (!isCurrentScope(scope)) return;
      showSnapshot(loaded.exists ? loaded : null);
    } catch {
      // The refresh reads the same record and shows the error.
    }
    void refreshLocalWorkspace();
  };

  useEffect(() => {
    if (!authenticated || !repositoryScope || !workspacePath) {
      shownScopeRef.current = null;
      setSnapshot(null);
      setLoadedWorkspacePath("");
      return;
    }
    setLocks([]);
    setError(null);
    setStatusMessage(null);
    setKeptFiles([]);
    if (shownScopeRef.current !== currentScope()) {
      shownScopeRef.current = null;
      setSnapshot(null);
      setLoadedWorkspacePath("");
      void loadWorkspaceMetadata();
    }
    void refreshLocalWorkspace();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authenticated, repositoryScope, workspacePath, connection.baseUrl]);

  const loadLocks = async (
    capturedConnection = connectionRef.current,
    capturedIdentity = identityRef.current,
  ) => {
    if (!authenticatedRef.current || !onlineRef.current || !repoId) return;
    try {
      const response = await workspaceLocks({
        connection: capturedConnection,
        repoId,
      });
      if (!isCurrent(capturedIdentity, capturedConnection.baseUrl)) return;
      setLocks(response.locks);
    } catch (lockError: unknown) {
      if (!isCurrent(capturedIdentity, capturedConnection.baseUrl)) return;
      reportNetworkError(lockError);
      reportSessionError(lockError);
    }
  };

  useEffect(() => {
    if (!authenticated || !online || !repoId || !repositoryScope) {
      return;
    }
    void loadLocks(connection, identityRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authenticated, online, repoId, connection, repositoryScope]);

  useEffect(() => {
    if (!authenticated || !online || !snapshot?.exists || !snapshot.metadata?.lockGroupId?.trim()) {
      return;
    }
    const capturedConnection = connection;
    const capturedRoot = workspacePathRef.current;
    const capturedIdentity = identityRef.current;
    const timer = window.setInterval(() => {
      if (heartbeatInFlightRef.current || !onlineRef.current) return;
      heartbeatInFlightRef.current = true;
      Promise.resolve(
        workspaceHeartbeat({
          connection: capturedConnection,
          workspaceRoot: capturedRoot,
        }),
      )
        .then((response) => {
          if (!isCurrent(capturedIdentity, capturedConnection.baseUrl)) return;
          outdateRunningRefresh();
          setSnapshot((previous) =>
            previous?.exists
              ? {
                  ...previous,
                  metadata: response.metadata,
                  lockState: {
                    hasLockGroup: true,
                    lockGroupId: response.result.lockGroupId,
                    expiresAt: response.result.expiresAt,
                    expired: false,
                  },
                }
              : previous,
          );
        })
        .catch((heartbeatError: unknown) => {
          if (!isCurrent(capturedIdentity, capturedConnection.baseUrl)) return;
          if (errorCodeOf(heartbeatError) === "lock_lost") {
            // A check-in gives the lock back too: then its own answer counts.
            if (busyRef.current || workspacePathRef.current !== capturedRoot) return;
            setCheckinOpen(false);
            void showLostLock();
            return;
          }
          reportNetworkError(heartbeatError);
          reportSessionError(heartbeatError);
        })
        .finally(() => {
          heartbeatInFlightRef.current = false;
        });
    }, WORKSPACE_HEARTBEAT_INTERVAL_MS);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authenticated, online, connection, snapshot?.exists, snapshot?.metadata?.lockGroupId, workspacePath]);

  useEffect(() => {
    if (!authenticated || !repositoryScope || !workspacePath) return;
    const refreshFromDisk = () => {
      // A checkout changes the files: do not read them meanwhile.
      if (!authenticatedRef.current || busyRef.current || checkoutOpenRef.current) return;
      void refreshLocalWorkspace();
    };
    const onFocusOrVisible = () => {
      refreshFromDisk();
      if (onlineRef.current) {
        void loadLocks(connectionRef.current, identityRef.current);
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") onFocusOrVisible();
    };
    window.addEventListener("focus", onFocusOrVisible);
    document.addEventListener("visibilitychange", onVisibility);
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "hidden") refreshFromDisk();
    }, WORKSPACE_REFRESH_INTERVAL_MS);
    return () => {
      window.removeEventListener("focus", onFocusOrVisible);
      document.removeEventListener("visibilitychange", onVisibility);
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authenticated, repositoryScope, workspacePath]);

  const metadata: WorkspaceMetadataIpc | null = snapshot?.exists ? (snapshot.metadata ?? null) : null;
  // `null` while the files of this workspace are being checked.
  const changes = snapshot?.exists ? (snapshot.changes ?? null) : [];

  // After a check-in or a release the folder has no lock: the next change
  // starts with a new checkout.
  const hasLock = Boolean(metadata?.lockGroupId.trim());

  // As after a release: nobody works on this repository here any more.
  const lockLost = Boolean(metadata?.lockLost) && !hasLock;
  useEffect(() => {
    if (lockLost) setWorkingOn(removeWorkingOn(connection.baseUrl, currentUsername, repoId));
  }, [lockLost, connection.baseUrl, currentUsername, repoId]);

  const repoLocks = locks.filter((lock) => lock.scope === "repo");
  const ownLock = repoLocks.find((lock) => lock.holder.username === (currentUsername ?? ""));
  const blockingLock =
    locks.find((lock) => lock.holder.username !== (currentUsername ?? "")) ?? null;

  const loadBranches = async () => {
    if (!repositoryScope || !onlineRef.current) return;
    const capturedConnection = connectionRef.current;
    const capturedIdentity = identityRef.current;
    setBranchesLoading(true);
    setBranchesError(null);
    try {
      const response = await browseBranches({
        connection: capturedConnection,
        repoId,
      });
      if (!isCurrent(capturedIdentity, capturedConnection.baseUrl)) return;
      setBranches(response.branches);
    } catch (branchError: unknown) {
      if (!isCurrent(capturedIdentity, capturedConnection.baseUrl)) return;
      reportNetworkError(branchError);
      reportSessionError(branchError);
      reportFrontendError("workspace", branchError);
      setBranchesError(errorMessageOf(branchError, catalogue.workspace.branchesError));
    } finally {
      if (isCurrent(capturedIdentity, capturedConnection.baseUrl)) setBranchesLoading(false);
    }
  };

  const openCheckout = () => {
    if (!online || blockingLock || hasLock) return;
    setCheckoutOpen(true);
    setBranches([]);
    setBranchesError(null);
    void loadBranches();
  };

  const handleCheckedOut = (
    response: WorkspaceCheckoutResponse,
    branch: string,
    capturedSessionKey: string,
  ) => {
    if (
      !repositoryScope ||
      capturedSessionKey !== identityRef.current ||
      !isCurrent(capturedSessionKey, connectionRef.current.baseUrl) ||
      !authenticatedRef.current
    ) {
      return;
    }
    const targetPath = response.workspacePath || workspacePathRef.current;
    showSnapshot({ exists: true, metadata: response.metadata });
    setLoadedWorkspacePath(targetPath);
    setCheckoutOpen(false);
    setKeptFiles(response.keptFiles);
    setStatusMessage(`${catalogue.workspace.checkedOutStatus}: ${branch}`);
    const nextWorkingOn = addWorkingOn({
      connectionKey: identityRef.current,
      projectSlug,
      repoSlug,
      repoId,
      projectName: repositoryScope.project?.name,
      repoName: repository?.name,
      branch: response.metadata.branch || branch,
      workspacePath: targetPath,
      lockGroupId: response.metadata.lockGroupId,
      lockExpiresAt: response.metadata.lockExpiresAt,
      checkedOutAt: new Date().toISOString(),
    });
    setWorkingOn(nextWorkingOn);
    void refreshLocalWorkspace();
    void loadLocks();
  };

  const runServerAction = async (
    title: string,
    action: (
      capturedConnection: AuthConnectionRequest,
      capturedRoot: string,
      capturedIdentity: string,
    ) => Promise<void>,
  ) => {
    if (!authenticated || !online || !repositoryScope) return;
    const capturedConnection = connection;
    const capturedRoot = loadedWorkspacePath || workspacePath;
    const capturedIdentity = identityRef.current;
    setBusy(true);
    setError(null);
    setStatusMessage(null);
    try {
      await action(capturedConnection, capturedRoot, capturedIdentity);
    } catch (actionError: unknown) {
      if (!isCurrent(capturedIdentity, capturedConnection.baseUrl)) return;
      if (errorCodeOf(actionError) === "lock_lost") {
        await showLostLock();
        return;
      }
      setError(describeWorkspaceError(actionError, title));
    } finally {
      if (isCurrent(capturedIdentity, capturedConnection.baseUrl)) setBusy(false);
    }
  };

  const openCheckin = () => {
    if (!online || busy || !metadata?.lockGroupId) return;
    setCheckinError(null);
    setError(null);
    setStatusMessage(null);
    setCheckinOpen(true);
  };

  const handleCheckin = async (message: string | undefined) => {
    if (!authenticated || !online || !repositoryScope) return;
    const capturedConnection = connection;
    const capturedRoot = loadedWorkspacePath || workspacePath;
    const capturedIdentity = identityRef.current;
    setBusy(true);
    setError(null);
    setStatusMessage(null);
    setCheckinError(null);
    try {
      const request = {
        connection: capturedConnection,
        workspaceRoot: capturedRoot,
        ...(message ? { message } : {}),
      };
      const response = await workspaceCheckin(request);
      if (!isCurrent(capturedIdentity, capturedConnection.baseUrl)) return;
      showSnapshot({ exists: true, metadata: response.metadata });
      if (!response.metadata.lockGroupId) {
        setWorkingOn(removeWorkingOn(connectionRef.current.baseUrl, currentUsername, repoId));
      }
      setStatusMessage(
        `Checked in commit ${response.result.commitSha} (${response.uploadedObjects} uploaded, ${response.skippedPresentObjects} already present).`,
      );
      setCheckinOpen(false);
      setCheckinError(null);
      void refreshLocalWorkspace();
      void loadLocks(capturedConnection, capturedIdentity);
    } catch (checkinFailure: unknown) {
      if (!isCurrent(capturedIdentity, capturedConnection.baseUrl)) return;
      if (errorCodeOf(checkinFailure) === "lock_lost") {
        setCheckinOpen(false);
        await showLostLock();
        return;
      }
      setCheckinError(
        describeWorkspaceError(
          checkinFailure,
          catalogue.errors.titles.checkin,
          catalogue.errors.checkinKept,
        ),
      );
    } finally {
      if (isCurrent(capturedIdentity, capturedConnection.baseUrl)) setBusy(false);
    }
  };

  const handleHeartbeat = () =>
    runServerAction(catalogue.errors.titles.heartbeat, async (capturedConnection, capturedRoot, capturedIdentity) => {
      const response = await workspaceHeartbeat({ connection: capturedConnection, workspaceRoot: capturedRoot });
      if (!isCurrent(capturedIdentity, capturedConnection.baseUrl)) return;
      outdateRunningRefresh();
      setSnapshot((previous) =>
        previous?.exists
          ? {
              ...previous,
              metadata: response.metadata,
              lockState: {
                hasLockGroup: true,
                lockGroupId: response.result.lockGroupId,
                expiresAt: response.result.expiresAt,
                expired: false,
              },
            }
          : previous,
      );
      setStatusMessage(`Lock lease extended to ${formatExpiry(response.result.expiresAt)}.`);
      void loadLocks(capturedConnection, capturedIdentity);
    });

  const handleRelease = () =>
    runServerAction(catalogue.errors.titles.release, async (capturedConnection, capturedRoot, capturedIdentity) => {
      const response = await workspaceReleaseLocks({ connection: capturedConnection, workspaceRoot: capturedRoot });
      if (!isCurrent(capturedIdentity, capturedConnection.baseUrl)) return;
      showSnapshot({ exists: true, metadata: response.metadata, changes: snapshot?.changes });
      setWorkingOn(removeWorkingOn(connectionRef.current.baseUrl, currentUsername, repoId));
      if (!response.metadata.lockLost) setStatusMessage(`Released ${response.result.releasedPaths.length} lock(s).`);
      void refreshLocalWorkspace();
      void loadLocks(capturedConnection, capturedIdentity);
    });

  const openInCad = async (filePath: string) => {
    setCadBusyPath(filePath);
    setError(null);
    setStatusMessage(null);
    try {
      const response = await cadOpenWorkspaceFile({
        workspaceRoot: loadedWorkspacePath || workspacePath,
        path: filePath,
      });
      setStatusMessage(`Opened ${response.filePath} in ${response.applicationName} (pid ${response.pid}).`);
    } catch (openError: unknown) {
      setError(describeWorkspaceError(openError, catalogue.errors.titles.cadOpen));
    } finally {
      setCadBusyPath(null);
    }
  };

  const toggleCadSettings = async () => {
    if (cadSettingsOpen) {
      setCadSettingsOpen(false);
      return;
    }
    setCadSettingsOpen(true);
    setCadConfigBusy(true);
    setError(null);
    try {
      const config = await cadConfigGet();
      setCadConfigText(JSON.stringify(config, null, 2));
    } catch (configError: unknown) {
      setError(describeWorkspaceError(configError, catalogue.errors.titles.cadSettingsLoad));
      setCadConfigText("");
    } finally {
      setCadConfigBusy(false);
    }
  };

  const saveCadSettings = async () => {
    setCadConfigBusy(true);
    setError(null);
    setStatusMessage(null);
    try {
      const parsed = JSON.parse(cadConfigText) as import("../../lib/cad").CadLaunchConfigIpc;
      const saved = await cadConfigSave({ config: parsed });
      setCadConfigText(JSON.stringify(saved, null, 2));
      setStatusMessage("CAD launch configuration saved.");
    } catch (saveError: unknown) {
      if (saveError instanceof SyntaxError) {
        setError(localError(catalogue.errors.titles.cadSettingsSave, "The text is not valid JSON."));
      } else {
        setError(describeWorkspaceError(saveError, catalogue.errors.titles.cadSettingsSave));
      }
    } finally {
      setCadConfigBusy(false);
    }
  };

  if (!authenticated) {
    return (
      <section className="workspace-panel" aria-label="Workspace flows">
        <div className="workspace-empty" role="status">
          <h2>Sign in to manage PDM workspaces</h2>
          <p>Connect to a PDM server and authenticate to check out repositories and manage locks.</p>
        </div>
      </section>
    );
  }

  if (!repositoryScope || !repository) {
    return (
      <section className="workspace-panel" aria-label="Workspace flows">
        <EmptyState
          title={catalogue.workspace.title}
          description="Open a repository to check it out into your workspace."
        />
      </section>
    );
  }

  return (
    <section className="workspace-panel" aria-label="Workspace flows">
      {!online && (
        <p className="workspace-warning workspace-offline" role="status">
          {catalogue.workspace.offlineNotice}
        </p>
      )}

      <section className="workspace-card" aria-label={catalogue.workspace.workingOnTitle}>
        <div className="workspace-card-header">
          <h2>{catalogue.workspace.workingOnTitle}</h2>
          <span className="workspace-badge">{workingOn.length}</span>
        </div>
        {workingOn.length === 0 ? (
          <p className="workspace-muted">{catalogue.workspace.workingOnEmpty}</p>
        ) : (
          <ul className="workspace-working-list" aria-label={catalogue.workspace.workingOnTitle}>
            {workingOn.map((entry) => (
              <li key={`${entry.projectSlug}/${entry.repoSlug}/${entry.repoId}`}>
                <span className="workspace-file-path">
                  {entry.projectSlug}/{entry.repoSlug}
                </span>
                <span className="workspace-badge">{entry.branch}</span>
                <span className="workspace-muted workspace-file-path">{entry.workspacePath}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="workspace-card" aria-label={catalogue.workspace.title}>
        <div className="workspace-card-header">
          <div>
            <h2>{catalogue.workspace.title}</h2>
            <p className="workspace-mono">
              {projectSlug}/{repoSlug} · {workspacePath}
            </p>
          </div>
          <span className="workspace-badge">
            {!online
              ? snapshot?.exists
                ? catalogue.workspace.offlineCheckedOutBadge
                : catalogue.workspace.offlineBadge
              : blockingLock
                ? `${blockingLock.holder.username} ${catalogue.workspace.hasIt}`
                : ownLock
                  ? catalogue.workspace.youHaveIt
                  : catalogue.workspace.available}
          </span>
        </div>
        {blockingLock && (
          <p className="workspace-lock-banner" role="status">
            <strong>{blockingLock.holder.username} has it</strong> ·{" "}
            {catalogue.workspace.lockedUntil} {formatExpiry(blockingLock.expiresAt)}
          </p>
        )}
        {!blockingLock && ownLock && (
          <p className="workspace-lock-banner workspace-lock-own" role="status">
            <strong>{catalogue.workspace.youHaveIt}</strong> ·{" "}
            {catalogue.workspace.lockedUntil} {formatExpiry(ownLock.expiresAt)}
          </p>
        )}
        <div className="workspace-actions">
          <button
            type="button"
            className="workspace-button"
            disabled={busy || !online || Boolean(blockingLock) || hasLock}
            onClick={openCheckout}
          >
            {hasLock ? catalogue.workspace.checkedOut : catalogue.workspace.checkOut}
          </button>
          <button
            type="button"
            className="workspace-button workspace-button-secondary"
            disabled={busy || !workspacePath}
            onClick={() => void refreshLocalWorkspace()}
          >
            {catalogue.workspace.refresh}
          </button>
        </div>
        {lockLost ? (
          <p className="workspace-warning" role="status">
            {catalogue.workspace.lockLost}
          </p>
        ) : (
          metadata && !hasLock && <p className="workspace-muted">{catalogue.workspace.readOnlyNow}</p>
        )}
      </section>

      {error && (
        <ErrorNote error={error} />
      )}
      {statusMessage && (
        <p className="workspace-status" role="status">
          {statusMessage}
        </p>
      )}
      {keptFiles.length > 0 && (
        <div className="workspace-warning" role="status">
          <p>{catalogue.workspace.keptFiles}</p>
          <ul className="workspace-kept-files">
            {keptFiles.map((file) => (
              <li key={file.location}>
                {file.path}: <span className="workspace-mono">{file.location}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {snapshot?.exists && metadata && (
        <section className="workspace-card" aria-label={catalogue.workspace.checkedOutStatus}>
          <div className="workspace-card-header">
            <div>
              <h2>{catalogue.workspace.checkedOutStatus}</h2>
              <p className="workspace-mono">
                {metadata.branch} @ {metadata.baseCommitSha || "unborn"}
              </p>
            </div>
            <span className="workspace-badge">
              {metadata.lockGroupId ? "Locks held" : "No locks"}
            </span>
          </div>
          <dl className="workspace-details">
            <div>
              <dt>Lock scope</dt>
              <dd>{metadata.lockScope}</dd>
            </div>
            <div>
              <dt>Lock group</dt>
              <dd className="workspace-mono">{metadata.lockGroupId || "—"}</dd>
            </div>
            <div>
              <dt>Lease expiry</dt>
              <dd className="workspace-mono">{formatExpiry(metadata.lockExpiresAt)}</dd>
            </div>
            <div>
              <dt>Pending check-in</dt>
              <dd>{metadata.hasPendingCheckin ? "yes (retry key retained)" : "no"}</dd>
            </div>
          </dl>
          <div className="workspace-actions">
            <button
              type="button"
              className="workspace-button workspace-button-secondary"
              disabled={busy || !online || !metadata.lockGroupId}
              onClick={() => void handleHeartbeat()}
            >
              {catalogue.workspace.heartbeat}
            </button>
            <button
              type="button"
              className="workspace-button workspace-button-secondary"
              disabled={busy || !online || !metadata.lockGroupId}
              onClick={() => void handleRelease()}
            >
              {catalogue.workspace.release}
            </button>
            <button
              type="button"
              className="workspace-button workspace-button-secondary"
              onClick={() => void toggleCadSettings()}
            >
              {cadSettingsOpen ? catalogue.workspace.closeCadSettings : catalogue.workspace.cadSettings}
            </button>
          </div>
          {cadSettingsOpen && (
            <div className="workspace-cad-settings">
              <label className="workspace-field workspace-field-wide">
                <span>CAD launch configuration (JSON)</span>
                <textarea
                  aria-label="CAD launch config JSON"
                  rows={8}
                  value={cadConfigText}
                  disabled={cadConfigBusy}
                  onChange={(event) => setCadConfigText(event.target.value)}
                />
              </label>
              <button
                type="button"
                className="workspace-button"
                disabled={cadConfigBusy}
                onClick={() => void saveCadSettings()}
              >
                {catalogue.workspace.saveCadSettings}
              </button>
            </div>
          )}

          <div className="workspace-columns">
            <div className="workspace-card">
              <h2>{catalogue.workspace.workingFiles}</h2>
              {metadata.files.length === 0 ? (
                <p className="workspace-muted">{catalogue.workspace.noWorkingFiles}</p>
              ) : (
                <ul className="workspace-files" aria-label={catalogue.workspace.workingFiles}>
                  {metadata.files.map((file) => (
                    <li key={file.path}>
                      <span className="workspace-file-path">{file.path}</span>
                      {file.writable ? (
                        <span className="workspace-badge">{catalogue.workspace.writable}</span>
                      ) : (
                        <span className="workspace-badge workspace-badge-readonly">
                          {catalogue.workspace.readOnly}
                        </span>
                      )}
                      <button
                        type="button"
                        className="workspace-button workspace-button-secondary"
                        disabled={busy || cadBusyPath === file.path}
                        onClick={() => void openInCad(file.path)}
                      >
                        {catalogue.workspace.openInFreecad}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="workspace-card">
              <div className="workspace-card-header">
                <div>
                  <h2>{catalogue.workspace.localChanges}</h2>
                  <p>Changes are detected against the checked-out base.</p>
                </div>
                <button
                  type="button"
                  className="workspace-button workspace-button-secondary"
                  disabled={busy}
                  onClick={() => void refreshLocalWorkspace()}
                >
                  {catalogue.workspace.refreshChanges}
                </button>
              </div>
              {!changes ? (
                <p className="workspace-muted" role="status">
                  {catalogue.workspace.checkingFiles}
                </p>
              ) : changes.length === 0 ? (
                <p className="workspace-muted">{catalogue.workspace.noLocalChanges}</p>
              ) : (
                <ul className="workspace-changes" aria-label={catalogue.workspace.localChanges}>
                  {changes.map((change) => (
                    <li key={`${change.action}:${change.path}`}>
                      <span className="workspace-badge">{change.action}</span>
                      <span className="workspace-file-path">{change.path}</span>
                      {!change.writable && (
                        <span className="workspace-badge workspace-badge-readonly">
                          {catalogue.workspace.readOnly}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              <div className="workspace-inline-form">
                <button
                  type="button"
                  className="workspace-button"
                  disabled={busy || !online || !metadata.lockGroupId}
                  onClick={openCheckin}
                >
                  {catalogue.workspace.checkin}
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      {checkinOpen && metadata && (
        <CheckinDialog
          branch={metadata.branch}
          baseCommitSha={metadata.baseCommitSha}
          changes={changes}
          busy={busy}
          online={online}
          error={checkinError}
          onClose={() => {
            if (!busy) setCheckinOpen(false);
          }}
          onSubmit={handleCheckin}
        />
      )}

      {checkoutOpen && (
        <RepoCheckoutDialog
          connection={connection}
          workspaceFolder={workspaceFolder}
          projectSlug={projectSlug}
          repoSlug={repoSlug}
          repoId={repoId}
          defaultBranch={repository.defaultBranch}
          lastBranch={metadata?.branch}
          branches={branches}
          branchesLoading={branchesLoading}
          branchesError={branchesError}
          online={online}
          sessionKey={identity}
          lockHolder={blockingLock?.holder.username}
          lockExpiresAt={blockingLock?.expiresAt}
          onRetryBranches={() => void loadBranches()}
          onClose={() => setCheckoutOpen(false)}
          onCheckedOut={handleCheckedOut}
        />
      )}
    </section>
  );
}

export default WorkspacePanel;
