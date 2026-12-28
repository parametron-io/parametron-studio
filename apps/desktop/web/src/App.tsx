/* eslint-disable react-hooks/set-state-in-effect -- auth/settings/notification/history effects synchronize async IPC and browser state. */
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";

import { ToastHost } from "./components/ToastHost";
import { NotificationInbox } from "./features/notifications/NotificationInbox";
import {
  describeNotificationError,
  type NotificationErrorView,
} from "./lib/notificationErrors";
import { diagnosticsExport, reportFrontendError } from "./lib/diagnostics";
import {
  notificationsList,
  notificationsStreamStart,
  notificationsStreamStop,
} from "./lib/notifications";
import {
  STUDIO_NETWORK_ERROR_EVENT,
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
  settingsSave,
  type StudioSettingsIpc,
} from "./lib/settings";
import { showToast } from "./lib/toast";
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
import { FirstRunScreen, type FirstRunValues } from "./shell/FirstRunScreen";
import { ProfileDialog } from "./shell/ProfileDialog";
import { ProjectPage } from "./shell/ProjectPage";
import { ProjectsPage } from "./shell/ProjectsPage";
import { RepositoryPage } from "./shell/RepositoryPage";
import { SettingsView, type SettingsValues } from "./shell/SettingsView";
import { SignInScreen } from "./shell/SignInScreen";
import { TopBar } from "./shell/TopBar";
import {
  routeFromHistoryState,
  type AppRoute,
  type RepositorySection,
} from "./shell/route";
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
      typeof candidate.message === "string" ? candidate.message : "PDM connection failed.";
    if (code === "insecure_http_rejected") {
      return "HTTPS is required unless insecure HTTP is explicitly enabled for this connection.";
    }
    return message;
  }
  return error instanceof Error ? error.message : String(error);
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

export function App() {
  const { preference: themePreference, setPreference: setThemePreference } = useTheme();
  const [route, setRoute] = useState<AppRoute>(() =>
    routeFromHistoryState(typeof window === "undefined" ? null : window.history.state),
  );
  const [settings, setSettings] = useState<StudioSettingsIpc | null>(null);
  const [settingsLoading, setSettingsLoading] = useState(true);
  const [settingsLoadError, setSettingsLoadError] = useState<string | null>(null);
  const [startupWarning, setStartupWarning] = useState<string | null>(null);
  const [settingsReloadNonce, setSettingsReloadNonce] = useState(0);
  const [auth, setAuth] = useState<AuthStatusResponse | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authErrorCode, setAuthErrorCode] = useState("");
  const [authChecked, setAuthChecked] = useState(false);
  const [serverStatus, setServerStatus] = useState<ServerStatus>("checking");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [diagnosticsBusy, setDiagnosticsBusy] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [unreadCountCapped, setUnreadCountCapped] = useState(false);
  const [streamError, setStreamError] = useState<NotificationErrorView | null>(null);
  const [streamState, setStreamState] = useState<NotificationStreamStateKind>("stopped");
  const [streamRetryInMs, setStreamRetryInMs] = useState<number | undefined>(undefined);
  const [streamHeartbeatCount, setStreamHeartbeatCount] = useState(0);
  const [sessionExpiredNotice, setSessionExpiredNotice] = useState(false);
  const [shellMounted, setShellMounted] = useState(false);
  const [activeIdentity, setActiveIdentity] = useState("signed-out");
  const [online, setOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );
  const mainHeadingRef = useRef<HTMLHeadingElement>(null);
  const seenNotificationIdsRef = useRef<Set<number>>(new Set());

  const connection = useMemo<AuthConnectionRequest>(
    () => ({
      baseUrl: settings?.serverUrl ?? "",
      allowInsecureHttp: Boolean(settings?.allowInsecureHttp),
      requestTimeoutMs: REQUEST_TIMEOUT_MS,
    }),
    [settings?.allowInsecureHttp, settings?.serverUrl],
  );
  const settingsReady = Boolean(settings?.setupCompleted);
  const authenticated = Boolean(auth?.authenticated);
  const navigationContext = `${connection.baseUrl}|${activeIdentity}`;
  const contextRef = useRef(navigationContext);
  const routeFocusKey =
    route.name === "repository"
      ? `repository:${route.repository.id}`
      : route.name === "project"
        ? `project:${route.project.id}`
        : route.name;

  useEffect(() => {
    let active = true;
    async function init() {
      setSettingsLoading(true);
      setSettingsLoadError(null);
      try {
        const loaded = await settingsLoad();
        if (!active) {
          return;
        }
        let next = loaded.settings;
        let warning = loaded.damaged
          ? loaded.warning || catalogue.setup.damagedTitle
          : null;
        if (!next.setupCompleted && !loaded.damaged) {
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
        } else if (next.setupCompleted) {
          clearLegacyLocalStorageSettings();
        }
        if (!active) {
          return;
        }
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
  }, [settingsReloadNonce]);

  useEffect(() => {
    if (auth?.authenticated && auth.user) {
      const next = `user:${auth.user.id}:${auth.user.username}`;
      setActiveIdentity((previous) => (previous === next ? previous : next));
    }
  }, [auth]);

  useEffect(() => {
    if (authenticated) {
      setShellMounted(true);
    }
  }, [authenticated]);

  useEffect(() => {
    if (!authenticated) {
      setProfileOpen(false);
    }
  }, [authenticated]);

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
          previousIdentity !== nextIdentity));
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
      setRoute(routeFromHistoryState(state));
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
    mainHeadingRef.current?.focus({ preventScroll: true });
  }, [routeFocusKey, settingsReady]);

  useEffect(() => {
    const onOnline = () => {
      setOnline(true);
      if (settingsReady && authenticated && connection.baseUrl.trim()) {
        void authValidateSession(connection)
          .then((validated) => {
            setAuth(validated);
            setServerStatus(statusFromAuth(validated));
            if (!validated.authenticated && validated.reason && validated.reason !== "logged_out") {
              setSessionExpiredNotice(true);
            }
          })
          .catch((error: unknown) => {
            if (isInvalidCredentialsError(error)) {
              return;
            }
            const mapped = statusFromError(error);
            if (mapped) {
              setServerStatus(mapped);
            }
          });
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
  }, [authenticated, connection, settingsReady]);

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
      try {
        const validated = await authValidateSession(connection);
        if (!active) {
          return;
        }
        setAuth(validated);
        setAuthError(null);
        setAuthErrorCode("");
        setServerStatus(statusFromAuth(validated));
        if (!validated.authenticated && validated.reason && validated.reason !== "logged_out") {
          setSessionExpiredNotice(true);
        }
      } catch (error: unknown) {
        if (!active) {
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
    }
    void run();
    return () => {
      active = false;
    };
  }, [connection, settingsReady]);

  useEffect(() => {
    if (!settingsReady || !authenticated || !connection.baseUrl.trim()) {
      return;
    }
    let active = true;
    const check = async () => {
      try {
        const validated = await authValidateSession(connection);
        if (!active) {
          return;
        }
        setAuth(validated);
        setAuthError(null);
        setServerStatus(statusFromAuth(validated));
        if (!validated.authenticated && validated.reason && validated.reason !== "logged_out") {
          setSessionExpiredNotice(true);
        }
      } catch (error: unknown) {
        if (!active || isInvalidCredentialsError(error)) {
          return;
        }
        const mapped = statusFromError(error);
        if (mapped) {
          setServerStatus(mapped);
        }
      }
    };
    const interval = window.setInterval(() => {
      void check();
    }, 60000);
    const onFocus = () => {
      void check();
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void check();
      }
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [authenticated, connection, settingsReady]);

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
          if (active && isNetworkError(error)) {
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
              setAuthChecked(true);
              if (!status.authenticated && status.reason && status.reason !== "logged_out") {
                setSessionExpiredNotice(true);
                setServerStatus("session_expired");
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
            describeNotificationError(
              { code: event.code ?? "unauthorized", message: "stream unauthorized" },
              "The live notification stream was unauthorized.",
            ),
          );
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
  }, [connection, settingsReady]);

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
        if (active && isNetworkError(error)) {
          setServerStatus("offline");
        }
      });
    return () => {
      active = false;
    };
  }, [authenticated, connection, settingsReady]);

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
        describeNotificationError(error, "The live notification stream could not start."),
      );
      if (isNetworkError(error)) {
        setServerStatus("offline");
      }
    });
    return () => {
      active = false;
      void Promise.resolve(notificationsStreamStop()).catch(() => undefined);
    };
  }, [authenticated, connection, settingsReady]);

  const navigate = (next: AppRoute) => {
    if (typeof window !== "undefined") {
      window.history.pushState(
        { studioRoute: next, studioContextKey: contextRef.current },
        "",
      );
    }
    setRoute(next);
  };

  const replaceRepositorySection = (section: RepositorySection) => {
    if (route.name !== "repository") {
      return;
    }
    const next: AppRoute = { ...route, section };
    if (typeof window !== "undefined") {
      window.history.replaceState(
        { studioRoute: next, studioContextKey: contextRef.current },
        "",
      );
    }
    setRoute(next);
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

  const completeSetup = async (values: FirstRunValues) => {
    const saved = await settingsSave({
      ...values,
      setupCompleted: true,
    });
    setSettings(saved);
    setStartupWarning(null);
    setAuth(null);
    setAuthChecked(false);
    setServerStatus("checking");
    setAuthError(null);
    setAuthErrorCode("");
    setSessionExpiredNotice(false);
  };

  const saveSettingsValues = async (values: SettingsValues) => {
    const previous = settings;
    const saved = await settingsSave({
      ...values,
      setupCompleted: true,
    });
    setSettings(saved);
    setStartupWarning(null);
    setStreamError(null);
    if (
      !previous ||
      previous.serverUrl !== saved.serverUrl ||
      previous.allowInsecureHttp !== saved.allowInsecureHttp
    ) {
      setAuth(null);
      setAuthChecked(false);
      setServerStatus("checking");
      setAuthError(null);
      setAuthErrorCode("");
      setSessionExpiredNotice(false);
    }
    showToast(catalogue.settings.settingsSaved, "success");
  };

  const saveSignInServer = async (serverUrl: string, allowInsecureHttp: boolean) => {
    if (!settings) {
      return;
    }
    const saved = await settingsSave({
      serverUrl,
      allowInsecureHttp,
      workspaceFolder: settings.workspaceFolder,
      setupCompleted: settings.setupCompleted,
    });
    setSettings(saved);
    setAuth(null);
    setAuthChecked(false);
    setServerStatus("checking");
    setAuthError(null);
    setAuthErrorCode("");
    setSessionExpiredNotice(false);
    setPassword("");
  };

  const submitLogin = async (event: FormEvent) => {
    event.preventDefault();
    setAuthBusy(true);
    setAuthError(null);
    setAuthErrorCode("");
    try {
      const status = await authLogin({ connection, username, password });
      setAuth(status);
      setAuthChecked(true);
      setPassword("");
      setServerStatus("connected");
      setSessionExpiredNotice(false);
      showToast(catalogue.settings.signedInSuccess, "success");
    } catch (error: unknown) {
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

  const submitLogout = async () => {
    setAuthBusy(true);
    setAuthError(null);
    setAuthErrorCode("");
    try {
      const status = await authLogout(connection);
      setAuth(status);
      setAuthChecked(true);
      setPassword("");
      setProfileOpen(false);
      setServerStatus("signed_out");
      setStreamError(null);
      setSessionExpiredNotice(false);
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
  if (!settings.setupCompleted) {
    return (
      <FirstRunScreen
        initialSettings={settings}
        damagedWarning={startupWarning}
        onSave={completeSetup}
      />
    );
  }
  if (!authChecked) {
    return <StartupScreen loading error={null} />;
  }

  const showShell = authenticated || shellMounted;
  const signInVisible = !authenticated;
  const featureAuthenticated = authenticated || shellMounted;
  const usernameValue = auth?.user?.username ?? "";
  const heading =
    route.name === "projects"
      ? catalogue.projects.title
      : route.name === "project"
        ? route.project.name
        : route.name === "repository"
          ? route.repository.name
          : route.name === "notifications"
            ? catalogue.notifications.title
            : catalogue.settings.title;
  const lead =
    route.name === "projects"
      ? catalogue.projects.lead
      : route.name === "notifications"
        ? catalogue.notifications.lead
        : route.name === "settings"
          ? catalogue.settings.lead
          : route.name === "project"
            ? route.project.slug
            : route.name === "repository"
              ? `${route.project.name} / ${route.repository.slug}`
              : undefined;

  const signInScreen = (
    <SignInScreen
      serverUrl={settings.serverUrl}
      allowInsecureHttp={settings.allowInsecureHttp}
      username={username}
      password={password}
      busy={authBusy}
      errorCode={authErrorCode}
      errorMessage={authError}
      sessionExpiredNotice={sessionExpiredNotice}
      overlay={showShell}
      onUsernameChange={setUsername}
      onPasswordChange={setPassword}
      onSubmit={(event) => void submitLogin(event)}
      onSaveServer={saveSignInServer}
    />
  );

  if (!showShell) {
    return (
      <>
        {signInScreen}
        <ToastHost />
      </>
    );
  }

  return (
    <>
      <div
        className="studio-shell"
        aria-hidden={signInVisible || undefined}
        {...(signInVisible ? { inert: true } : {})}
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
          onProfile={() => setProfileOpen(true)}
        />
        <main className="studio-main" id="studio-main">
          {!online && (
            <div className="studio-offline-banner" role="status">
              You are offline. PDM requests and live streams will retry when connectivity returns.
            </div>
          )}
          <header className="studio-header">
            <h1 ref={mainHeadingRef} tabIndex={-1}>
              {heading}
            </h1>
            {lead && <p className="studio-lead">{lead}</p>}
          </header>

          {route.name === "projects" && (
            <ProjectsPage
              connection={connection}
              authenticated={featureAuthenticated}
              authError={authError}
              onOpenProject={(project) => navigate({ name: "project", project })}
              onOpenSettings={() => navigate({ name: "settings" })}
            />
          )}
          {route.name === "project" && (
            <ProjectPage
              connection={connection}
              authenticated={featureAuthenticated}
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
              authenticated={featureAuthenticated}
              project={route.project}
              repository={route.repository}
              section={route.section}
              defaultWorkspaceFolder={settings.workspaceFolder}
              onSectionChange={replaceRepositorySection}
            />
          )}
          {route.name === "notifications" && (
            <section className="studio-page" aria-label={catalogue.notifications.title}>
              <NotificationInbox
                connection={connection}
                authenticated={featureAuthenticated}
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
              onSaveSettings={saveSettingsValues}
              auth={auth}
              authBusy={authBusy}
              onSignOut={() => void submitLogout()}
              diagnosticsBusy={diagnosticsBusy}
              onExportDiagnostics={() => void exportDiagnostics()}
            />
          )}
        </main>
        <ProfileDialog
          open={profileOpen}
          onClose={() => setProfileOpen(false)}
          auth={auth}
          authBusy={authBusy}
          onSignOut={() => void submitLogout()}
          themePreference={themePreference}
          onThemeChange={setThemePreference}
        />
      </div>
      {signInVisible && signInScreen}
      <ToastHost />
    </>
  );
}

export default App;
