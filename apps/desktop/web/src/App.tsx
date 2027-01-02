/* eslint-disable react-hooks/set-state-in-effect -- auth/settings/notification/history effects synchronize async IPC and browser state. */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { ToastHost } from "./components/ToastHost";
import { AdminMenu } from "./features/admin/AdminMenu";
import { ActivityPage } from "./features/activity/ActivityPage";
import { AdminDenied } from "./features/admin/AdminPage";
import { FIRST_ADMIN_ROUTE } from "./features/admin/adminPages";
import { ServerPage } from "./features/admin/ServerPage";
import { ProjectsPages } from "./features/adminProjects/ProjectsPages";
import { OverviewPage } from "./features/overview/OverviewPage";
import { RunnersPages } from "./features/runners/RunnersPages";
import { ServerSettingsPage } from "./features/serverSettings/ServerSettingsPage";
import { LeaveDialog } from "./features/serverSettings/SettingsParts";
import { TasksPage } from "./features/tasks/TasksPage";
import { UsersPages } from "./features/users/UsersPages";
import { WebhooksPage } from "./features/webhooks/WebhooksPage";
import { NotificationInbox } from "./features/notifications/NotificationInbox";
import { describeNotificationError } from "./lib/notificationErrors";
import type { ErrorView } from "./lib/errors";
import { diagnosticsExport, reportFrontendError } from "./lib/diagnostics";
import {
  notificationsList,
  notificationsStreamStart,
  notificationsStreamStop,
} from "./lib/notifications";
import {
  STUDIO_NETWORK_ERROR_EVENT,
  STUDIO_PASSWORD_CHANGE_EVENT,
  STUDIO_SESSION_ERROR_EVENT,
  errorCodeOf,
  isCertificateError,
  isInvalidCredentialsError,
  isNetworkError,
  isSessionError,
  statusFromError,
  type ServerStatus,
} from "./lib/requestStatus";
import {
  clearLegacyLocalStorageSettings,
  readLegacyLocalStorageSettings,
  settingsLoad,
  settingsMigrateLegacy,
  settingsPrepareWorkspaceFolder,
  isSetUp,
  settingsSave,
  type StudioSettingsIpc,
} from "./lib/settings";
import { hostOf } from "./lib/serverAddress";
import { setupStatus, type SetupCompany, type SetupStatusResponse } from "./lib/setup";
import type { SetupEntries } from "./lib/serverSetup";
import { loadStudioState } from "./lib/studioState";
import { showToast } from "./lib/toast";
import {
  normalizeVersion,
  pdmHealth,
  pdmVersionDisplay,
  studioVersion,
  versionsMismatch,
  type PdmVersionState,
} from "./lib/versions";
import {
  authLogin,
  authLogout,
  authStatus,
  authValidateSession,
  onStudioEvent,
  type AuthConnectionRequest,
  type AuthStatusResponse,
  type NotificationStreamStateKind,
} from "./lib/ipc";
import { ConnectScreen, type ServerChoice } from "./shell/ConnectScreen";
import { NewPasswordScreen } from "./shell/NewPasswordScreen";
import { ProfileDialog } from "./shell/ProfileDialog";
import { projectCreationOf } from "./lib/limits";
import { ProjectPage } from "./shell/ProjectPage";
import { ProjectsPage } from "./shell/ProjectsPage";
import { RepositoryPage } from "./shell/RepositoryPage";
import { SettingsView, type SettingsValues } from "./shell/SettingsView";
import { SetupScreen } from "./shell/SetupScreen";
import { SignInScreen } from "./shell/SignInScreen";
import { ThisComputerScreen, type ThisComputerValues } from "./shell/ThisComputerScreen";
import { TopBar } from "./shell/TopBar";
import {
  isAdminProjectRoute,
  isAdminRoute,
  isUserRoute,
  routeFromHistoryState,
  type AdminRoute,
  type AppRoute,
  type RepositorySection,
} from "./shell/route";
import { clearLegacyTheme, loadLegacyTheme, type ThemePreference } from "./theme/theme";
import { useTheme } from "./theme/useTheme";
import { Button, EmptyState, catalogue } from "./ui";
import "./styles/fonts.css";
import "./styles/tokens.css";
import "./ui/ui.css";
import "./App.css";
import "./shell/shell.css";

const REQUEST_TIMEOUT_MS = 15000;

function connectionError(error: unknown): string {
  if (typeof error === "object" && error !== null) {
    const candidate = error as { code?: unknown; message?: unknown };
    const code = typeof candidate.code === "string" ? candidate.code : "";
    const message =
      typeof candidate.message === "string" && candidate.message
        ? candidate.message
        : "PDM connection failed.";
    if (code === "insecure_http_rejected") {
      return "HTTPS is required unless insecure HTTP is explicitly enabled for this connection.";
    }
    return message;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return error == null ? "PDM connection failed." : String(error);
}

function statusFromAuth(status: AuthStatusResponse): ServerStatus {
  if (status.authenticated) {
    return "connected";
  }
  if (status.reason && status.reason !== "logged_out") {
    return "session_expired";
  }
  return "signed_out";
}

function StartupScreen({
  loading,
  error,
  onRetry,
}: {
  loading: boolean;
  error: string | null;
  onRetry?: () => void;
}) {
  return (
    <main className="studio-auth-screen" id="studio-main">
      <section className="studio-auth-card">
        {loading ? (
          <p className="studio-status" role="status">
            {catalogue.startup.loading}
          </p>
        ) : (
          <EmptyState
            title={catalogue.startup.errorTitle}
            description={error ?? undefined}
            action={onRetry ? <Button onClick={onRetry}>{catalogue.startup.retry}</Button> : undefined}
          />
        )}
      </section>
    </main>
  );
}

/** The number, not the name: someone with a new name is still the same person. */
const identityOf = (user: { id: number }) => `user:${user.id}`;

export function App() {
  const { preference: themePreference, setPreference: setThemePreference } = useTheme();
  const [route, setRoute] = useState<AppRoute>(() =>
    routeFromHistoryState(typeof window === "undefined" ? null : window.history.state),
  );
  const [settings, setSettings] = useState<StudioSettingsIpc | null>(null);
  const [settingsLoading, setSettingsLoading] = useState(true);
  const [settingsLoadError, setSettingsLoadError] = useState<string | null>(null);
  const [startupWarning, setStartupWarning] = useState<string | null>(null);
  const [startupNotice, setStartupNotice] = useState<string | null>(null);
  const [managedSettingsPath, setManagedSettingsPath] = useState<string | null>(null);
  const [settingsReloadNonce, setSettingsReloadNonce] = useState(0);
  const [auth, setAuth] = useState<AuthStatusResponse | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authErrorCode, setAuthErrorCode] = useState("");
  const [authChecked, setAuthChecked] = useState(false);
  const [serverStatus, setServerStatus] = useState<ServerStatus>("checking");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  /** From the sign-in until the user chose a new one, and only in memory. */
  const [temporaryPassword, setTemporaryPassword] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [choosingServer, setChoosingServer] = useState(false);
  // The answer is kept with its server, so it can never show for another one.
  const [serverSetup, setServerSetup] = useState<{
    serverUrl: string;
    status: SetupStatusResponse;
  } | null>(null);
  // Typed before the user left the setup of this server.
  const [setupEntries, setSetupEntries] = useState<{
    serverUrl: string;
    entries: SetupEntries;
  } | null>(null);
  const [diagnosticsBusy, setDiagnosticsBusy] = useState(false);
  const [noProjects, setNoProjects] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [unreadCountCapped, setUnreadCountCapped] = useState(false);
  const [streamError, setStreamError] = useState<ErrorView | null>(null);
  const [streamState, setStreamState] = useState<NotificationStreamStateKind>("stopped");
  const [streamRetryInMs, setStreamRetryInMs] = useState<number | undefined>(undefined);
  const [streamHeartbeatCount, setStreamHeartbeatCount] = useState(0);
  const [sessionExpiredNotice, setSessionExpiredNotice] = useState(false);
  const [suspendedShellKey, setSuspendedShellKey] = useState<string | null>(null);
  const [activeIdentity, setActiveIdentity] = useState("signed-out");
  const [online, setOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );
  const [studioVersionValue, setStudioVersionValue] = useState("");
  const [pdmVersionState, setPdmVersionState] = useState<PdmVersionState>({ kind: "unknown" });
  const mainRef = useRef<HTMLElement>(null);
  const mainHeadingRef = useRef<HTMLHeadingElement>(null);
  // This visit to the admin area began with the admin role, or lost it since.
  const [adminVisit, setAdminVisit] = useState<"none" | "open" | "forbidden">("none");
  /** The admin page that was open last, by server. */
  const lastAdminRouteRef = useRef(new Map<string, AdminRoute>());
  /** The open page has changes that are not saved. */
  const unsavedRef = useRef(false);
  const leaveAllowedRef = useRef(false);
  const routeRef = useRef(route);
  /** Waits for the answer whether to leave the page with its changes. */
  const [leaving, setLeaving] = useState<{ go: () => void } | null>(null);
  const seenNotificationIdsRef = useRef<Set<number>>(new Set());

  const connection = useMemo<AuthConnectionRequest>(
    () => ({
      baseUrl: settings?.serverUrl ?? "",
      allowInsecureHttp: Boolean(settings?.allowInsecureHttp),
      requestTimeoutMs: REQUEST_TIMEOUT_MS,
    }),
    [settings?.allowInsecureHttp, settings?.serverUrl],
  );
  const settingsReady = Boolean(settings?.serverUrl);
  // With a temporary password the server refuses everything but a new one, so
  // the rest of Studio waits as it does without a session.
  const mustChangePassword = Boolean(auth?.authenticated && auth.user?.mustChangePassword);
  const authenticated = Boolean(auth?.authenticated) && !mustChangePassword;
  const currentUserIdentity =
    auth?.authenticated && auth.user
      ? identityOf(auth.user)
      : null;
  const authenticatedShellKey = currentUserIdentity
    ? `${connection.baseUrl}|${currentUserIdentity}`
    : null;
  const shellKey = authenticated && authenticatedShellKey
    ? authenticatedShellKey
    : suspendedShellKey && suspendedShellKey.startsWith(`${connection.baseUrl}|`)
      ? suspendedShellKey
      : null;
  // A session that ended keeps the page behind the sign-in as it was.
  const isInstanceAdmin = auth?.user ? auth.user.isInstanceAdmin : null;
  const inAdminArea = isAdminRoute(route);
  if (!inAdminArea && adminVisit !== "none") {
    setAdminVisit("none");
  } else if (inAdminArea && adminVisit === "none" && isInstanceAdmin) {
    setAdminVisit("open");
  }
  // Who was no admin when the page opened, for example through the history.
  const adminRefused = inAdminArea && adminVisit === "none" && isInstanceAdmin === false;
  const adminDenied =
    inAdminArea && !adminRefused && (adminVisit === "forbidden" || isInstanceAdmin === false);
  const setupOfServer =
    serverSetup && serverSetup.serverUrl === connection.baseUrl ? serverSetup.status : null;
  const navigationContext = `${connection.baseUrl}|${activeIdentity}`;
  const contextRef = useRef(navigationContext);
  const connectionRef = useRef(connection);
  const shellKeyRef = useRef<string | null>(shellKey);
  const sessionValidationRef = useRef<{ key: string; promise: Promise<void> } | null>(null);
  const healthRequestRef = useRef(0);
  const mountedRef = useRef(true);
  const routeFocusKey = adminDenied
    ? "admin_denied"
    : route.name === "repository"
      ? `repository:${route.repository.id}`
      : route.name === "project"
        ? `project:${route.project.id}`
        : route.name === "runner"
          ? `runner:${route.runnerId}`
          : route.name === "user"
            ? `user:${route.userId}`
            : route.name === "admin_project"
              ? `admin_project:${route.projectSlug}`
              : // Another tab of the same page keeps the focus on the tab.
                route.name === "jobs"
                ? "runners"
                : route.name;

  useEffect(() => {
    let active = true;
    async function init() {
      setSettingsLoading(true);
      setSettingsLoadError(null);
      try {
        const [loaded] = await Promise.all([settingsLoad(), loadStudioState()]);
        if (!active) {
          return;
        }
        let next = loaded.settings;
        let warning = loaded.damaged
          ? loaded.warning || catalogue.setup.damagedTitle
          : null;
        if (!next.serverUrl && !next.workspaceFolder && !loaded.damaged && !loaded.managed) {
          const legacy = readLegacyLocalStorageSettings();
          if (legacy) {
            try {
              const migration = await settingsMigrateLegacy(legacy);
              if (!active) {
                return;
              }
              next = migration.settings;
              if (migration.migrated) {
                clearLegacyLocalStorageSettings();
              }
            } catch (migrationError: unknown) {
              if (!active) {
                return;
              }
              warning = connectionError(migrationError);
              reportFrontendError("settings-migrate", migrationError);
            }
          }
        } else if (isSetUp(next)) {
          clearLegacyLocalStorageSettings();
        }
        let theme = next.theme ?? "system";
        const legacyTheme = loaded.managed ? null : loadLegacyTheme();
        if (legacyTheme && next.theme) {
          clearLegacyTheme();
        } else if (legacyTheme) {
          theme = legacyTheme;
          if (!loaded.damaged) {
            try {
              next = await settingsSave({ theme: legacyTheme });
              clearLegacyTheme();
            } catch (themeError: unknown) {
              reportFrontendError("settings-migrate-theme", themeError);
            }
          }
        }
        if (!active) {
          return;
        }
        setThemePreference(theme);
        setManagedSettingsPath(loaded.managed ? loaded.path : null);
        setStartupNotice(loaded.damaged ? null : (loaded.warning ?? null));
        setStartupWarning(warning);
        setSettings(next);
        setSettingsLoading(false);
      } catch (error: unknown) {
        if (!active) {
          return;
        }
        setSettingsLoadError(connectionError(error));
        setSettingsLoading(false);
      }
    }
    void init();
    return () => {
      active = false;
    };
  }, [setThemePreference, settingsReloadNonce]);

  useEffect(() => {
    // The toast host exists only after the first-run and loading screens.
    if (startupNotice && settingsReady && authChecked) {
      showToast(startupNotice, "error", 0);
      setStartupNotice(null);
    }
  }, [authChecked, settingsReady, startupNotice]);

  useEffect(() => {
    let active = true;
    studioVersion()
      .then((response) => {
        if (active) setStudioVersionValue(normalizeVersion(response.version));
      })
      .catch(() => {
        if (active) setStudioVersionValue("");
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const requestId = ++healthRequestRef.current;
    if (!settingsReady || !authChecked || mustChangePassword || !connection.baseUrl) {
      setPdmVersionState({ kind: "unknown" });
      return;
    }
    if (!online) {
      setPdmVersionState({ kind: "offline" });
      return;
    }
    setPdmVersionState({ kind: "checking" });
    const capturedConnection = connection;
    pdmHealth({ connection: capturedConnection })
      .then((response) => {
        if (healthRequestRef.current !== requestId || !mountedRef.current) return;
        const version = (response.version ?? "").trim();
        setPdmVersionState(version ? { kind: "ok", version } : { kind: "unknown" });
      })
      .catch((error: unknown) => {
        if (healthRequestRef.current !== requestId || !mountedRef.current) return;
        reportFrontendError("pdm-health", error);
        setPdmVersionState({ kind: isNetworkError(error) ? "offline" : "unknown" });
      });
    return () => {
      if (healthRequestRef.current === requestId) healthRequestRef.current += 1;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsReady, authChecked, connection.baseUrl, connection.allowInsecureHttp, currentUserIdentity, mustChangePassword, online]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    connectionRef.current = connection;
  }, [connection]);

  useEffect(() => {
    routeRef.current = route;
  }, [route]);

  useEffect(() => {
    shellKeyRef.current = shellKey;
  }, [shellKey]);

  useEffect(() => {
    if (authenticated && authenticatedShellKey && suspendedShellKey) {
      setSuspendedShellKey(null);
    }
  }, [authenticated, authenticatedShellKey, suspendedShellKey]);

  useEffect(() => {
    if (auth?.authenticated && auth.user) {
      const next = identityOf(auth.user);
      setActiveIdentity((previous) => (previous === next ? previous : next));
    }
  }, [auth]);

  useEffect(() => {
    if (!authenticated) {
      setProfileOpen(false);
    }
  }, [authenticated]);

  useEffect(() => {
    if (!mustChangePassword) {
      setTemporaryPassword("");
    }
  }, [mustChangePassword]);

  useEffect(() => {
    const previousContext = contextRef.current;
    contextRef.current = navigationContext;
    const separator = navigationContext.lastIndexOf("|");
    const previousSeparator = previousContext.lastIndexOf("|");
    const nextBase = separator >= 0 ? navigationContext.slice(0, separator) : navigationContext;
    const previousBase =
      previousSeparator >= 0 ? previousContext.slice(0, previousSeparator) : previousContext;
    const nextIdentity = separator >= 0 ? navigationContext.slice(separator + 1) : "signed-out";
    const previousIdentity =
      previousSeparator >= 0 ? previousContext.slice(previousSeparator + 1) : "signed-out";
    const shouldResetToProjects =
      previousContext !== navigationContext &&
      (previousBase !== nextBase ||
        (previousIdentity.startsWith("user:") &&
          nextIdentity.startsWith("user:") &&
          previousIdentity !== nextIdentity) ||
        (previousIdentity.startsWith("user:") && nextIdentity === "signed-out"));
    if (typeof window !== "undefined") {
      if (shouldResetToProjects) {
        window.history.replaceState(
          { studioRoute: { name: "projects" }, studioContextKey: navigationContext },
          "",
        );
        setRoute({ name: "projects" });
      } else if (previousContext !== navigationContext) {
        window.history.replaceState(
          {
            studioRoute: routeFromHistoryState(window.history.state),
            studioContextKey: navigationContext,
          },
          "",
        );
      }
    }
  }, [navigationContext]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const onPopState = () => {
      const state = window.history.state;
      if (
        state &&
        typeof state === "object" &&
        "studioContextKey" in state &&
        (state as { studioContextKey?: unknown }).studioContextKey !== contextRef.current
      ) {
        window.history.replaceState(
          { studioRoute: { name: "projects" }, studioContextKey: contextRef.current },
          "",
        );
        setRoute({ name: "projects" });
        return;
      }
      const target = routeFromHistoryState(state);
      const allowed = leaveAllowedRef.current;
      leaveAllowedRef.current = false;
      if (unsavedRef.current && !allowed && target.name !== routeRef.current.name) {
        // The history has moved already, so the page is put back on top of it.
        window.history.pushState(
          { studioRoute: routeRef.current, studioContextKey: contextRef.current },
          "",
        );
        setLeaving({
          go: () => {
            leaveAllowedRef.current = true;
            window.history.back();
          },
        });
        return;
      }
      setRoute(target);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.altKey && event.key === "ArrowLeft") || event.key === "BrowserBack") {
        const current = routeFromHistoryState(window.history.state);
        if (current.name !== "projects" && window.history.length > 1) {
          event.preventDefault();
          window.history.back();
        }
      }
    };
    const onMouseUp = (event: MouseEvent) => {
      if (event.button === 3) {
        const current = routeFromHistoryState(window.history.state);
        if (current.name !== "projects" && window.history.length > 1) {
          event.preventDefault();
          window.history.back();
        }
      }
    };
    window.addEventListener("popstate", onPopState);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, []);

  useEffect(() => {
    if (mainRef.current) {
      // Only the page of the admin area scrolls by itself.
      mainRef.current.scrollTop = 0;
    }
    mainHeadingRef.current?.focus({ preventScroll: true });
  }, [routeFocusKey, settingsReady]);

  useEffect(() => {
    if (isAdminRoute(route) && adminVisit === "open" && isInstanceAdmin) {
      lastAdminRouteRef.current.set(connection.baseUrl, route);
    }
  }, [adminVisit, connection.baseUrl, isInstanceAdmin, route]);

  useLayoutEffect(() => {
    if (adminRefused) {
      const projects: AppRoute = { name: "projects" };
      window.history.replaceState(
        { studioRoute: projects, studioContextKey: contextRef.current },
        "",
      );
      setRoute(projects);
    }
  }, [adminRefused]);

  /** The page of this user stays behind the screen for the new password. */
  const keepShellFor = useCallback((status: AuthStatusResponse) => {
    if (status.authenticated && status.user?.mustChangePassword) {
      const key = `${connectionRef.current.baseUrl}|${identityOf(status.user)}`;
      setSuspendedShellKey(shellKeyRef.current === key ? key : null);
    }
  }, []);

  const suspendShellForSessionExpiry = useCallback((baseUrl: string, preserveKey: string | null) => {
    setAuth({ authenticated: false, baseUrl, reason: "unauthorized" });
    setAuthChecked(true);
    setAuthError(null);
    setAuthErrorCode("");
    setServerStatus("session_expired");
    setSessionExpiredNotice(true);
    if (preserveKey && preserveKey.startsWith(`${baseUrl}|`)) {
      setSuspendedShellKey(preserveKey);
      shellKeyRef.current = preserveKey;
    }
  }, []);

  const validateSessionNow = useCallback(async (): Promise<void> => {
    if (!settingsReady) {
      return;
    }
    const capturedConnection = connectionRef.current;
    if (!capturedConnection.baseUrl.trim()) {
      return;
    }
    const validationKey = `${capturedConnection.baseUrl}|${capturedConnection.allowInsecureHttp}`;
    if (sessionValidationRef.current && sessionValidationRef.current.key === validationKey) {
      return sessionValidationRef.current.promise;
    }
    const preserveKey = shellKeyRef.current;
    const record = { key: validationKey, promise: Promise.resolve() };
    const task = (async () => {
      try {
        const validated = await authValidateSession(capturedConnection);
        if (
          !mountedRef.current ||
          connectionRef.current.baseUrl !== capturedConnection.baseUrl ||
          connectionRef.current.allowInsecureHttp !== capturedConnection.allowInsecureHttp
        ) {
          return;
        }
        setAuth(validated);
        keepShellFor(validated);
        setAuthError(null);
        setAuthErrorCode("");
        setServerStatus(statusFromAuth(validated));
        if (validated.authenticated) {
          setSessionExpiredNotice(false);
        } else if (validated.reason && validated.reason !== "logged_out") {
          setSessionExpiredNotice(true);
          if (preserveKey && preserveKey.startsWith(`${capturedConnection.baseUrl}|`)) {
            setSuspendedShellKey(preserveKey);
          }
        }
      } catch (error: unknown) {
        if (
          !mountedRef.current ||
          connectionRef.current.baseUrl !== capturedConnection.baseUrl ||
          connectionRef.current.allowInsecureHttp !== capturedConnection.allowInsecureHttp
        ) {
          return;
        }
        if (isSessionError(error)) {
          suspendShellForSessionExpiry(capturedConnection.baseUrl, preserveKey);
          return;
        }
        if (isInvalidCredentialsError(error)) {
          setServerStatus("signed_out");
          return;
        }
        const mapped = statusFromError(error);
        if (mapped) {
          setServerStatus(mapped);
        }
        if (isCertificateError(error)) {
          setAuthErrorCode(errorCodeOf(error));
        }
        if (!isNetworkError(error)) {
          reportFrontendError("auth-validate", error);
        }
      }
    })().finally(() => {
      if (sessionValidationRef.current === record) {
        sessionValidationRef.current = null;
      }
    });
    record.promise = task;
    sessionValidationRef.current = record;
    return task;
  }, [keepShellFor, settingsReady, suspendShellForSessionExpiry]);

  useEffect(() => {
    const onOnline = () => {
      setOnline(true);
      if (settingsReady && authenticated && connection.baseUrl.trim()) {
        void validateSessionNow();
      }
    };
    const onOffline = () => {
      setOnline(false);
      if (settingsReady) {
        setServerStatus("offline");
      }
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [authenticated, connection.baseUrl, settingsReady, validateSessionNow]);

  /** For a change made just now, which a request already on its way may not show. */
  const validateSessionAnew = useCallback(async () => {
    await sessionValidationRef.current?.promise;
    await validateSessionNow();
  }, [validateSessionNow]);

  useEffect(() => {
    if (!authenticated) {
      return;
    }
    const onPasswordChangeRequired = () => {
      void validateSessionAnew();
    };
    window.addEventListener(STUDIO_PASSWORD_CHANGE_EVENT, onPasswordChangeRequired);
    return () => {
      window.removeEventListener(STUDIO_PASSWORD_CHANGE_EVENT, onPasswordChangeRequired);
    };
  }, [authenticated, validateSessionAnew]);

  const projectCreation = projectCreationOf(auth?.user);
  // The answer to a sign-in has the role, but not the limit.
  const limitsMissing = auth?.user?.role !== undefined && auth.user.projectsOwned === undefined;
  useEffect(() => {
    if (authenticated && limitsMissing) {
      void validateSessionNow();
    }
  }, [authenticated, limitsMissing, validateSessionNow]);

  useEffect(() => {
    if (!settingsReady) {
      return;
    }
    const onSessionError = () => {
      void validateSessionNow();
    };
    window.addEventListener(STUDIO_SESSION_ERROR_EVENT, onSessionError);
    return () => {
      window.removeEventListener(STUDIO_SESSION_ERROR_EVENT, onSessionError);
    };
  }, [settingsReady, validateSessionNow]);

  useEffect(() => {
    const onNetworkError = () => {
      if (settingsReady) {
        setServerStatus("offline");
      }
    };
    window.addEventListener(STUDIO_NETWORK_ERROR_EVENT, onNetworkError);
    return () => {
      window.removeEventListener(STUDIO_NETWORK_ERROR_EVENT, onNetworkError);
    };
  }, [settingsReady]);

  useEffect(() => {
    let active = true;
    if (!settingsReady) {
      setAuth(null);
      setAuthChecked(false);
      return;
    }
    setAuth(null);
    setAuthChecked(false);
    setServerStatus("checking");
    async function run() {
      let local: AuthStatusResponse;
      try {
        local = await authStatus(connection);
      } catch (error: unknown) {
        if (!active) {
          return;
        }
        const code = errorCodeOf(error);
        setAuth(null);
        setAuthChecked(true);
        setAuthError(connectionError(error));
        setAuthErrorCode(code);
        setServerStatus(statusFromError(error) ?? "signed_out");
        reportFrontendError("auth-status", error);
        return;
      }
      if (!active) {
        return;
      }
      setAuth(local);
      setAuthError(null);
      setAuthErrorCode("");
      setAuthChecked(true);
      if (!local.authenticated) {
        setServerStatus(statusFromAuth(local));
        if (local.reason && local.reason !== "logged_out") {
          setSessionExpiredNotice(true);
        }
        return;
      }
      await validateSessionNow();
    }
    void run();
    return () => {
      active = false;
    };
  }, [connection, settingsReady, validateSessionNow]);

  const companyRequestRef = useRef(0);
  /** Ask the server for its company again. What is shown stays until the answer. */
  const refreshCompany = useCallback(() => {
    const request = ++companyRequestRef.current;
    const serverUrl = connection.baseUrl;
    setupStatus(connection)
      .then((status) => {
        if (request === companyRequestRef.current && connectionRef.current === connection) {
          setServerSetup({ serverUrl, status });
        }
      })
      .catch((error: unknown) => reportFrontendError("setup-status", error));
  }, [connection]);
  const changeCompany = (known?: Partial<SetupCompany>) => {
    if (known) {
      setServerSetup({
        serverUrl: connection.baseUrl,
        status: {
          state: "done",
          company: { name: "", ...setupOfServer?.company, ...known },
        },
      });
    } else {
      refreshCompany();
    }
  };
  const signedInRef = useRef(false);
  useEffect(() => {
    // The company may have changed since Studio asked for it.
    if (signedInRef.current && !authenticated && !mustChangePassword && settingsReady) {
      refreshCompany();
    }
    signedInRef.current = authenticated;
  }, [authenticated, mustChangePassword, refreshCompany, settingsReady]);

  const companyNeeded =
    settingsReady &&
    authChecked &&
    !mustChangePassword &&
    (!authenticated || !settings?.workspaceFolder) &&
    !choosingServer &&
    !setupOfServer;
  useEffect(() => {
    if (!companyNeeded) {
      return;
    }
    let active = true;
    setupStatus(connection)
      .then((status) => {
        if (active) {
          setServerSetup({ serverUrl: connection.baseUrl, status });
        }
      })
      // The screens work without the company.
      .catch((error: unknown) => reportFrontendError("setup-status", error));
    return () => {
      active = false;
    };
  }, [companyNeeded, connection]);

  useEffect(() => {
    if (!settingsReady || !authenticated || !connection.baseUrl.trim()) {
      return;
    }
    const interval = window.setInterval(() => {
      void validateSessionNow();
    }, 60000);
    const onFocus = () => {
      void validateSessionNow();
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void validateSessionNow();
      }
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [authenticated, connection.baseUrl, settingsReady, validateSessionNow]);

  useEffect(() => {
    if (!settingsReady) {
      return;
    }
    let active = true;
    const refreshUnreadCount = () => {
      Promise.resolve(notificationsList({ connection, limit: 1 }))
        .then((response) => {
          if (!active || !response) {
            return;
          }
          for (const notification of response.notifications) {
            seenNotificationIdsRef.current.add(notification.id);
          }
          setUnreadCount(response.unreadCount);
          setUnreadCountCapped(response.unreadCountCapped);
        })
        .catch((error: unknown) => {
          if (!active) {
            return;
          }
          if (isSessionError(error)) {
            void validateSessionNow();
          } else if (isNetworkError(error)) {
            setServerStatus("offline");
          }
        });
    };
    const unlistenPromise = onStudioEvent((event) => {
      if (!active) {
        return;
      }
      if (event.kind === "auth-changed") {
        void authStatus(connection)
          .then((status) => {
            if (active) {
              setAuth(status);
              keepShellFor(status);
              setAuthChecked(true);
              if (!status.authenticated && status.reason && status.reason !== "logged_out") {
                setSessionExpiredNotice(true);
                setServerStatus("session_expired");
                if (shellKeyRef.current) {
                  setSuspendedShellKey(shellKeyRef.current);
                }
              }
            }
          })
          .catch((error: unknown) => {
            if (active) {
              setAuth(null);
              setAuthChecked(true);
              setAuthError(connectionError(error));
              setAuthErrorCode(errorCodeOf(error));
              reportFrontendError("auth-event", error);
            }
          });
      } else if (event.kind === "notification-stream-state") {
        setStreamState(event.state);
        setStreamRetryInMs(event.retryInMs);
        if (event.state === "connected") {
          setStreamError(null);
          refreshUnreadCount();
        } else if (event.state === "unauthorized") {
          setStreamError(
            describeNotificationError({
              code: event.code ?? "unauthorized",
              message: "The server does not accept your sign-in any more.",
            }),
          );
          void validateSessionNow();
        }
      } else if (event.kind === "notification-heartbeat") {
        setStreamHeartbeatCount((value) => value + 1);
      } else if (event.kind === "notification-received") {
        const incoming = event.notification;
        if (!seenNotificationIdsRef.current.has(incoming.id)) {
          seenNotificationIdsRef.current.add(incoming.id);
          if (!incoming.isRead) {
            setUnreadCount((value) => value + 1);
          }
        }
      }
    }).catch(() => undefined);
    return () => {
      active = false;
      void unlistenPromise.then((unlisten) => {
        if (unlisten) {
          unlisten();
        }
      });
    };
  }, [connection, keepShellFor, settingsReady, validateSessionNow]);

  useEffect(() => {
    let active = true;
    if (!settingsReady || !authenticated || !connection.baseUrl) {
      setUnreadCount(0);
      setUnreadCountCapped(false);
      return;
    }
    seenNotificationIdsRef.current = new Set();
    Promise.resolve(notificationsList({ connection, limit: 1 }))
      .then((response) => {
        if (!active || !response) {
          return;
        }
        for (const notification of response.notifications) {
          seenNotificationIdsRef.current.add(notification.id);
        }
        setUnreadCount(response.unreadCount);
        setUnreadCountCapped(response.unreadCountCapped);
      })
      .catch((error: unknown) => {
        if (!active) {
          return;
        }
        if (isSessionError(error)) {
          void validateSessionNow();
        } else if (isNetworkError(error)) {
          setServerStatus("offline");
        }
      });
    return () => {
      active = false;
    };
  }, [authenticated, connection, settingsReady, validateSessionNow]);

  useEffect(() => {
    if (!settingsReady || !authenticated || !connection.baseUrl.trim()) {
      setStreamError(null);
      setStreamState("stopped");
      setStreamRetryInMs(undefined);
      setStreamHeartbeatCount(0);
      return;
    }
    let active = true;
    setStreamError(null);
    setStreamState("connecting");
    setStreamRetryInMs(undefined);
    setStreamHeartbeatCount(0);
    Promise.resolve(notificationsStreamStart({ connection })).catch((error: unknown) => {
      if (!active) {
        return;
      }
      setStreamState("offline");
      setStreamError(
        describeNotificationError(error),
      );
      if (isSessionError(error)) {
        void validateSessionNow();
      } else if (isNetworkError(error)) {
        setServerStatus("offline");
      }
    });
    return () => {
      active = false;
      void Promise.resolve(notificationsStreamStop()).catch(() => undefined);
    };
  }, [authenticated, connection, settingsReady, validateSessionNow]);

  /** Changes that are not saved are lost with the page, so it asks first. */
  const leavePage = (go: () => void) => {
    if (unsavedRef.current) {
      setLeaving({ go });
    } else {
      go();
    }
  };

  const openRoute = (next: AppRoute) => {
    if (typeof window !== "undefined") {
      window.history.pushState(
        { studioRoute: next, studioContextKey: contextRef.current },
        "",
      );
    }
    setRoute(next);
  };

  const navigate = (next: AppRoute) => {
    if (next.name === route.name) {
      openRoute(next);
    } else {
      leavePage(() => openRoute(next));
    }
  };

  const replaceRoute = (next: AppRoute) => {
    if (typeof window !== "undefined") {
      window.history.replaceState(
        { studioRoute: next, studioContextKey: contextRef.current },
        "",
      );
    }
    setRoute(next);
  };

  const replaceRepositorySection = (section: RepositorySection) => {
    if (route.name === "repository") {
      replaceRoute({ ...route, section });
    }
  };

  const goBack = () => {
    if (typeof window !== "undefined" && window.history.length > 1) {
      window.history.back();
      return;
    }
    if (route.name === "repository") {
      navigate({ name: "project", project: route.project });
    } else {
      navigate({ name: "projects" });
    }
  };

  const forgetServer = () => {
    setSuspendedShellKey(null);
    shellKeyRef.current = null;
    setActiveIdentity("signed-out");
    setAuth(null);
    setAuthChecked(false);
    setServerStatus("checking");
    setAuthError(null);
    setAuthErrorCode("");
    setSessionExpiredNotice(false);
    setUsername("");
    setPassword("");
    setRoute({ name: "projects" });
  };

  const setUpThisComputer = async (values: ThisComputerValues) => {
    if (managedSettingsPath && settings) {
      // The file cannot be changed, so the folder is used until Studio closes.
      await settingsPrepareWorkspaceFolder(values.workspaceFolder);
      setSettings({ ...settings, workspaceFolder: values.workspaceFolder });
      return;
    }
    setSettings(await settingsSave(values));
  };

  const saveSettingsValues = async (values: SettingsValues) => {
    const previous = settings;
    const saved = await settingsSave(values);
    setSettings(saved);
    setStartupWarning(null);
    setStreamError(null);
    if (
      !previous ||
      previous.serverUrl !== saved.serverUrl ||
      previous.allowInsecureHttp !== saved.allowInsecureHttp
    ) {
      forgetServer();
    }
    showToast(catalogue.settings.settingsSaved, "success");
  };

  const changeTheme = (theme: ThemePreference) => {
    setThemePreference(theme);
    if (managedSettingsPath) {
      return;
    }
    settingsSave({ theme }).then(() => clearLegacyTheme(), (error: unknown) => {
      showToast(connectionError(error), "error");
      reportFrontendError("settings-theme", error);
    });
  };

  const connectServer = async (server: ServerChoice, status: SetupStatusResponse) => {
    const saved = await settingsSave(server);
    const serverUrl = saved.serverUrl ?? server.serverUrl;
    setServerSetup({ serverUrl, status });
    setSettings(saved);
    setStartupWarning(null);
    setChoosingServer(false);
    if (
      settings?.serverUrl !== serverUrl ||
      settings?.allowInsecureHttp !== saved.allowInsecureHttp
    ) {
      forgetServer();
    }
  };

  const openConnect = () => {
    setAuthError(null);
    setAuthErrorCode("");
    setPassword("");
    setChoosingServer(true);
  };

  // Sign-in asks the server for its new company.
  const leaveServerSetup = () => {
    setServerSetup(null);
    setSetupEntries(null);
    setAuthError(null);
    setAuthErrorCode("");
  };

  const finishServerSetup = (status: AuthStatusResponse) => {
    if (connectionRef.current !== connection) {
      return;
    }
    leaveServerSetup();
    setAuth(status);
    setAuthChecked(true);
    setSuspendedShellKey(null);
    setServerStatus("connected");
    setSessionExpiredNotice(false);
  };

  const submitLogin = async () => {
    setAuthBusy(true);
    setAuthError(null);
    setAuthErrorCode("");
    try {
      const status = await authLogin({ connection, username, password });
      if (connectionRef.current !== connection) {
        return;
      }
      setAuth(status);
      setAuthChecked(true);
      setSuspendedShellKey(null);
      setPassword("");
      setServerStatus("connected");
      setSessionExpiredNotice(false);
      if (status.user?.mustChangePassword) {
        keepShellFor(status);
        setTemporaryPassword(password);
        return;
      }
      showToast(catalogue.settings.signedInSuccess, "success");
    } catch (error: unknown) {
      if (connectionRef.current !== connection) {
        return;
      }
      const code = errorCodeOf(error);
      setAuthError(connectionError(error));
      setAuthErrorCode(code);
      if (isNetworkError(error)) {
        setServerStatus("offline");
      } else if (isSessionError(error)) {
        setServerStatus("session_expired");
      } else if (isInvalidCredentialsError(error)) {
        setServerStatus((previous) =>
          previous === "offline" || previous === "checking" ? "signed_out" : previous,
        );
      } else {
        const mapped = statusFromError(error);
        if (mapped) {
          setServerStatus(mapped);
        }
      }
      reportFrontendError("auth-login", error);
    } finally {
      setAuthBusy(false);
    }
  };

  const finishNewPassword = (status: AuthStatusResponse, chosen: boolean) => {
    if (connectionRef.current !== connection) {
      return;
    }
    setAuth(status);
    setAuthError(null);
    setAuthErrorCode("");
    setServerStatus("connected");
    if (!chosen) {
      showToast(catalogue.newPassword.savedBefore, "info", 0);
    }
  };

  const submitLogout = async () => {
    setAuthBusy(true);
    setAuthError(null);
    setAuthErrorCode("");
    try {
      const status = await authLogout(connection);
      setAuth(status);
      setAuthChecked(true);
      setSuspendedShellKey(null);
      shellKeyRef.current = null;
      setActiveIdentity("signed-out");
      setPassword("");
      setProfileOpen(false);
      setServerStatus("signed_out");
      setStreamError(null);
      setSessionExpiredNotice(false);
      setRoute({ name: "projects" });
      showToast(catalogue.settings.signedOut, "info");
    } catch (error: unknown) {
      setAuthError(connectionError(error));
      setAuthErrorCode(errorCodeOf(error));
      reportFrontendError("auth-logout", error);
    } finally {
      setAuthBusy(false);
    }
  };

  const exportDiagnostics = async () => {
    setDiagnosticsBusy(true);
    try {
      const result = await diagnosticsExport({});
      showToast(
        `${catalogue.settings.diagnosticsExported} (${result.entries} entries): ${result.path}`,
        "success",
      );
    } catch (error: unknown) {
      reportFrontendError("diagnostics-export", error);
      showToast(connectionError(error), "error");
    } finally {
      setDiagnosticsBusy(false);
    }
  };

  if (settingsLoading) {
    return <StartupScreen loading error={null} />;
  }
  if (!settings) {
    return (
      <StartupScreen
        loading={false}
        error={settingsLoadError}
        onRetry={() => setSettingsReloadNonce((value) => value + 1)}
      />
    );
  }
  if (settingsReady && !choosingServer && !authChecked) {
    return <StartupScreen loading error={null} />;
  }

  const showShell = Boolean(shellKey) && isSetUp(settings);
  const usernameValue = auth?.user?.username ?? "";
  const heading =
    route.name === "projects"
      ? noProjects
        ? catalogue.projects.noneTitle
        : catalogue.projects.title
      : route.name === "project"
        ? route.project.name
        : route.name === "repository"
          ? route.repository.name
          : route.name === "notifications"
            ? catalogue.notifications.title
            : catalogue.settings.title;
  const lead =
    route.name === "projects"
      ? noProjects
        ? auth?.user?.isInstanceAdmin
          ? catalogue.projects.noneLeadAdmin
          : projectCreation.kind === "forbidden"
            ? catalogue.projects.noneLeadMember
            : catalogue.projects.noneLead
        : catalogue.projects.lead
      : route.name === "notifications"
        ? catalogue.notifications.lead
        : route.name === "settings"
          ? catalogue.settings.lead
          : route.name === "project"
            ? route.project.slug
            : route.name === "repository"
              ? `${route.project.name} / ${route.repository.slug}`
              : undefined;

  const pdmVersionLabel = pdmVersionDisplay(pdmVersionState);
  const showVersionMismatch =
    pdmVersionState.kind === "ok" && versionsMismatch(studioVersionValue, pdmVersionState.version);
  const mismatchText = catalogue.settings.versionMismatchDetail
    .replace("{studio}", studioVersionValue || catalogue.settings.versionUnknown)
    .replace(
      "{pdm}",
      pdmVersionState.kind === "ok"
        ? pdmVersionState.version.trim() || catalogue.settings.versionUnknown
        : catalogue.settings.versionUnknown,
    );

  const adminPageProps = {
    connection,
    authenticated,
    isInstanceAdmin: isInstanceAdmin !== false,
    offline: !online || serverStatus === "offline",
    headingRef: mainHeadingRef,
    onAnswer: () => {
      if (serverStatus === "offline") {
        void validateSessionNow();
      }
    },
    onForbidden: () => {
      setAdminVisit("forbidden");
      void validateSessionNow();
    },
  };

  const gate = (() => {
    if (!settingsReady || choosingServer) {
      return (
        <ConnectScreen
          initialServerUrl={settings.serverUrl}
          initialAllowInsecureHttp={settings.allowInsecureHttp}
          requestTimeoutMs={REQUEST_TIMEOUT_MS}
          damagedWarning={startupWarning}
          overlay={showShell}
          onConnected={connectServer}
        />
      );
    }
    if (mustChangePassword) {
      return (
        <NewPasswordScreen
          key={currentUserIdentity}
          connection={connection}
          username={auth?.user?.username ?? ""}
          serverStatus={online ? serverStatus : "offline"}
          temporaryPassword={temporaryPassword}
          minLength={auth?.user?.minPasswordLength}
          overlay={showShell}
          signingOut={authBusy}
          signOutError={authError}
          waitForSessionCheck={async () => sessionValidationRef.current?.promise}
          onSaved={finishNewPassword}
          onTemporaryPasswordRefused={() => setTemporaryPassword("")}
          onServerStatus={setServerStatus}
          onSessionEnded={() =>
            suspendShellForSessionExpiry(connection.baseUrl, shellKeyRef.current)
          }
          onSignOut={() => void submitLogout()}
        />
      );
    }
    if (!authenticated || !shellKey) {
      if (setupOfServer?.state === "required") {
        return (
          <SetupScreen
            key={connection.baseUrl}
            connection={connection}
            initialEntries={
              setupEntries?.serverUrl === connection.baseUrl ? setupEntries.entries : undefined
            }
            overlay={showShell}
            onBack={(entries) => {
              setSetupEntries({ serverUrl: connection.baseUrl, entries });
              openConnect();
            }}
            onSignedIn={finishServerSetup}
            onGoToSignIn={leaveServerSetup}
          />
        );
      }
      return (
        <SignInScreen
          serverUrl={connection.baseUrl}
          company={setupOfServer?.company}
          username={username}
          password={password}
          busy={authBusy}
          errorCode={authErrorCode}
          errorMessage={authError}
          sessionExpiredNotice={sessionExpiredNotice}
          overlay={showShell}
          onUsernameChange={setUsername}
          onPasswordChange={setPassword}
          onSubmit={() => void submitLogin()}
          onUseAnotherServer={openConnect}
        />
      );
    }
    if (!isSetUp(settings)) {
      return (
        <ThisComputerScreen
          company={setupOfServer?.company?.name ?? hostOf(connection.baseUrl)}
          username={auth?.user?.username ?? ""}
          managedPath={managedSettingsPath}
          onSave={setUpThisComputer}
        />
      );
    }
    return null;
  })();

  if (!showShell) {
    return (
      <>
        {gate}
        <ToastHost />
      </>
    );
  }

  return (
    <>
      <div
        key={shellKey ?? "no-shell"}
        className={inAdminArea ? "studio-shell studio-shell-admin" : "studio-shell"}
        aria-hidden={gate ? true : undefined}
        {...(gate ? { inert: true } : {})}
      >
        <a className="studio-skip-link" href="#studio-main">
          {catalogue.nav.skipToMain}
        </a>
        <TopBar
          route={route}
          serverStatus={serverStatus}
          unreadCount={unreadCount}
          unreadCountCapped={unreadCountCapped}
          username={usernameValue}
          authenticated={authenticated}
          onBack={goBack}
          onProjects={() => navigate({ name: "projects" })}
          onProject={() => {
            if (route.name === "repository") {
              navigate({ name: "project", project: route.project });
            }
          }}
          onNotifications={() => navigate({ name: "notifications" })}
          onSettings={() => navigate({ name: "settings" })}
          onAdmin={
            isInstanceAdmin && !adminDenied
              ? () => {
                  if (!inAdminArea) {
                    navigate(
                      lastAdminRouteRef.current.get(connection.baseUrl) ?? FIRST_ADMIN_ROUTE,
                    );
                  }
                }
              : undefined
          }
          adminDenied={adminDenied}
          onAdminPage={navigate}
          onProfile={() => setProfileOpen(true)}
        />
        <div className="studio-body">
          {isAdminRoute(route) && !adminDenied && !adminRefused && (
            <AdminMenu route={route} onNavigate={navigate} />
          )}
          <main
            ref={mainRef}
            className={adminDenied ? "studio-main studio-main-alone" : "studio-main"}
            id="studio-main"
          >
            {!online && !inAdminArea && (
              <div className="studio-offline-banner" role="status">
                You are offline. PDM requests and live streams will retry when connectivity returns.
              </div>
            )}
            {showVersionMismatch && (
              <div className="studio-version-banner" role="status" aria-label="Version mismatch">
                <strong>{catalogue.settings.versionMismatchTitle}</strong> {mismatchText}
              </div>
            )}
            {adminRefused ? null : adminDenied ? (
              <AdminDenied
                headingRef={mainHeadingRef}
                onProjects={() => navigate({ name: "projects" })}
              />
            ) : isAdminRoute(route) ? (
              route.name === "overview" ? (
                <OverviewPage
                  key={connection.baseUrl}
                  {...adminPageProps}
                  currentUserId={auth?.user?.id}
                  onNavigate={navigate}
                />
              ) : route.name === "server" ? (
                <ServerPage
                  {...adminPageProps}
                  userEmail={auth?.user?.email ?? ""}
                  studioVersion={studioVersionValue}
                  onOpenTasks={() => navigate({ name: "tasks" })}
                />
              ) : route.name === "webhooks" ? (
                <WebhooksPage key={connection.baseUrl} {...adminPageProps} />
              ) : route.name === "tasks" ? (
                <TasksPage key={connection.baseUrl} {...adminPageProps} />
              ) : route.name === "server_settings" ? (
                <ServerSettingsPage
                  key={connection.baseUrl}
                  {...adminPageProps}
                  company={setupOfServer?.company}
                  onNavigate={navigate}
                  onCompanyChanged={changeCompany}
                  onUnsaved={(unsaved) => {
                    unsavedRef.current = unsaved;
                  }}
                />
              ) : route.name === "activity" ? (
                <ActivityPage key={connection.baseUrl} {...adminPageProps} onNavigate={navigate} />
              ) : isAdminProjectRoute(route) ? (
                <ProjectsPages
                  key={connection.baseUrl}
                  {...adminPageProps}
                  route={route}
                  currentUserId={auth?.user?.id}
                  onNavigate={(next, replace) => (replace ? replaceRoute(next) : navigate(next))}
                  onUnsaved={(unsaved) => {
                    unsavedRef.current = unsaved;
                  }}
                />
              ) : isUserRoute(route) ? (
                <UsersPages
                  {...adminPageProps}
                  route={route}
                  currentUserId={auth?.user?.id}
                  onNavigate={(next, replace) => (replace ? replaceRoute(next) : navigate(next))}
                  onSelfChanged={() => void validateSessionAnew()}
                />
              ) : (
                <RunnersPages
                  {...adminPageProps}
                  route={route}
                  onNavigate={(next, replace) => (replace ? replaceRoute(next) : navigate(next))}
                />
              )
            ) : (
              <header className="studio-header">
                <h1 ref={mainHeadingRef} tabIndex={-1}>
                  {heading}
                </h1>
                {lead && <p className="studio-lead">{lead}</p>}
              </header>
            )}

            {route.name === "projects" && (
              <ProjectsPage
                connection={connection}
                authenticated={authenticated}
                online={online}
                authError={authError}
                onOpenProject={(project) => navigate({ name: "project", project })}
                onOpenSettings={() => navigate({ name: "settings" })}
                onEmptyChange={setNoProjects}
                creation={projectCreation}
                onCreationChange={() => void validateSessionAnew()}
              />
            )}
            {route.name === "project" && (
              <ProjectPage
                connection={connection}
                authenticated={authenticated}
                online={online}
                currentUsername={auth?.user?.username}
                isInstanceAdmin={isInstanceAdmin === true}
                showStorage={
                  auth?.user?.role !== undefined && auth.user.id === route.project.ownerId
                }
                project={route.project}
                onOpenRepository={(repository) =>
                  navigate({
                    name: "repository",
                    project: route.project,
                    repository,
                    section: "files",
                  })
                }
              />
            )}
            {route.name === "repository" && (
              <RepositoryPage
                connection={connection}
                authenticated={authenticated}
                project={route.project}
                repository={route.repository}
                section={route.section}
                pullRequest={route.pullRequest}
                defaultWorkspaceFolder={settings.workspaceFolder}
                online={online}
                currentUsername={auth?.user?.username}
                onSectionChange={replaceRepositorySection}
              />
            )}
            {route.name === "notifications" && (
              <section className="studio-page" aria-label={catalogue.notifications.title}>
                <NotificationInbox
                  connection={connection}
                  authenticated={authenticated}
                  unreadCount={unreadCount}
                  unreadCountCapped={unreadCountCapped}
                  streamState={streamState}
                  streamRetryInMs={streamRetryInMs}
                  streamHeartbeatCount={streamHeartbeatCount}
                  streamError={streamError}
                  onUnreadCountChange={(count, capped) => {
                    setUnreadCount(count);
                    setUnreadCountCapped(capped);
                  }}
                />
              </section>
            )}
            {route.name === "settings" && (
              <SettingsView
                settings={settings}
                managedPath={managedSettingsPath}
                onSaveSettings={saveSettingsValues}
                auth={auth}
                authBusy={authBusy}
                onSignOut={() => void submitLogout()}
                diagnosticsBusy={diagnosticsBusy}
                onExportDiagnostics={() => void exportDiagnostics()}
                studioVersion={studioVersionValue}
                pdmVersion={pdmVersionLabel}
              />
            )}
          </main>
        </div>
        <ProfileDialog
          open={profileOpen}
          onClose={() => setProfileOpen(false)}
          auth={auth}
          authBusy={authBusy}
          onSignOut={() => {
            if (unsavedRef.current) {
              setProfileOpen(false);
            }
            leavePage(() => void submitLogout());
          }}
          themePreference={themePreference}
          onThemeChange={changeTheme}
        />
        {leaving && (
          <LeaveDialog
            onStay={() => setLeaving(null)}
            onLeave={() => {
              setLeaving(null);
              leaving.go();
            }}
          />
        )}
      </div>
      {gate}
      <ToastHost />
    </>
  );
}

export default App;
