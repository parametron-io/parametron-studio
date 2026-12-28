/* eslint-disable react-hooks/set-state-in-effect -- auth/notification/history effects synchronize async IPC and browser state. */
import { useEffect, useRef, useState, type FormEvent } from "react";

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
  isInvalidCredentialsError,
  isNetworkError,
  isSessionError,
  statusFromError,
  type ServerStatus,
} from "./lib/requestStatus";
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
import { ProfileDialog } from "./shell/ProfileDialog";
import { ProjectPage } from "./shell/ProjectPage";
import { ProjectsPage } from "./shell/ProjectsPage";
import { RepositoryPage } from "./shell/RepositoryPage";
import { SettingsView } from "./shell/SettingsView";
import { TopBar } from "./shell/TopBar";
import {
  routeFromHistoryState,
  type AppRoute,
  type RepositorySection,
} from "./shell/route";
import { useTheme } from "./theme/useTheme";
import { catalogue } from "./ui";
import "./styles/fonts.css";
import "./styles/tokens.css";
import "./ui/ui.css";
import "./App.css";
import "./shell/shell.css";

const CONNECTION_STORAGE_KEY = "parametron-studio:connection";
const DEFAULT_CONNECTION: AuthConnectionRequest = {
  baseUrl: "http://127.0.0.1:8080",
  allowInsecureHttp: false,
  requestTimeoutMs: 15000,
};

function loadConnection(): AuthConnectionRequest {
  try {
    const raw = window.localStorage.getItem(CONNECTION_STORAGE_KEY);
    if (!raw) {
      return DEFAULT_CONNECTION;
    }
    const parsed = JSON.parse(raw) as Partial<AuthConnectionRequest>;
    return {
      baseUrl: typeof parsed.baseUrl === "string" ? parsed.baseUrl : DEFAULT_CONNECTION.baseUrl,
      allowInsecureHttp: Boolean(parsed.allowInsecureHttp),
      requestTimeoutMs:
        typeof parsed.requestTimeoutMs === "number"
          ? parsed.requestTimeoutMs
          : DEFAULT_CONNECTION.requestTimeoutMs,
    };
  } catch {
    return DEFAULT_CONNECTION;
  }
}

function saveConnection(connection: AuthConnectionRequest) {
  try {
    window.localStorage.setItem(CONNECTION_STORAGE_KEY, JSON.stringify(connection));
  } catch {
    // Connection settings are non-secret and persistence is best-effort.
  }
}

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

export function App() {
  const { preference: themePreference, setPreference: setThemePreference } = useTheme();
  const [route, setRoute] = useState<AppRoute>(() =>
    routeFromHistoryState(typeof window === "undefined" ? null : window.history.state),
  );
  const [connection, setConnection] = useState<AuthConnectionRequest>(() => loadConnection());
  const [draftConnection, setDraftConnection] = useState<AuthConnectionRequest>(() =>
    loadConnection(),
  );
  const [auth, setAuth] = useState<AuthStatusResponse | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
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
  const [online, setOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );
  const mainHeadingRef = useRef<HTMLHeadingElement>(null);
  const seenNotificationIdsRef = useRef<Set<number>>(new Set());
  const authenticated = Boolean(auth?.authenticated);
  const navigationContext = `${connection.baseUrl}|${
    auth?.authenticated && auth.user
      ? `user:${auth.user.id}:${auth.user.username}`
      : "signed-out"
  }`;
  const contextRef = useRef(navigationContext);
  const routeFocusKey =
    route.name === "repository"
      ? `repository:${route.repository.id}`
      : route.name === "project"
        ? `project:${route.project.id}`
        : route.name;

  useEffect(() => {
    contextRef.current = navigationContext;
    if (typeof window !== "undefined") {
      window.history.replaceState(
        { studioRoute: { name: "projects" }, studioContextKey: navigationContext },
        "",
      );
    }
    setRoute({ name: "projects" });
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
  }, [routeFocusKey]);

  useEffect(() => {
    const onOnline = () => {
      setOnline(true);
      if (authenticated && connection.baseUrl.trim()) {
        void authValidateSession(connection)
          .then((validated) => {
            setAuth(validated);
            setServerStatus(statusFromAuth(validated));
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
      setServerStatus("offline");
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [authenticated, connection]);

  useEffect(() => {
    const onNetworkError = () => setServerStatus("offline");
    window.addEventListener(STUDIO_NETWORK_ERROR_EVENT, onNetworkError);
    return () => {
      window.removeEventListener(STUDIO_NETWORK_ERROR_EVENT, onNetworkError);
    };
  }, []);

  useEffect(() => {
    let active = true;
    async function run() {
      if (!connection.baseUrl.trim()) {
        setAuth(null);
        setAuthError(null);
        setServerStatus("signed_out");
        return;
      }
      setServerStatus("checking");
      let local: AuthStatusResponse;
      try {
        local = await authStatus(connection);
      } catch (error: unknown) {
        if (!active) {
          return;
        }
        setAuth(null);
        setAuthError(connectionError(error));
        setServerStatus(statusFromError(error) ?? "signed_out");
        reportFrontendError("auth-status", error);
        return;
      }
      if (!active) {
        return;
      }
      setAuth(local);
      setAuthError(null);
      if (!local.authenticated) {
        setServerStatus(statusFromAuth(local));
        return;
      }
      try {
        const validated = await authValidateSession(connection);
        if (!active) {
          return;
        }
        setAuth(validated);
        setAuthError(null);
        setServerStatus(statusFromAuth(validated));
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
        if (!isNetworkError(error)) {
          reportFrontendError("auth-validate", error);
        }
      }
    }
    void run();
    return () => {
      active = false;
    };
  }, [connection]);

  useEffect(() => {
    if (!authenticated || !connection.baseUrl.trim()) {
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
  }, [authenticated, connection]);

  useEffect(() => {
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
            }
          })
          .catch((error: unknown) => {
            if (active) {
              setAuth(null);
              setAuthError(connectionError(error));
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
  }, [connection]);

  useEffect(() => {
    let active = true;
    if (!authenticated || !connection.baseUrl) {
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
  }, [authenticated, connection]);

  useEffect(() => {
    if (!authenticated || !connection.baseUrl.trim()) {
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
  }, [authenticated, connection]);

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

  const applyConnection = (event: FormEvent) => {
    event.preventDefault();
    const normalized: AuthConnectionRequest = {
      baseUrl: draftConnection.baseUrl.trim(),
      allowInsecureHttp: Boolean(draftConnection.allowInsecureHttp),
      requestTimeoutMs: draftConnection.requestTimeoutMs ?? DEFAULT_CONNECTION.requestTimeoutMs,
    };
    saveConnection(normalized);
    setConnection(normalized);
    setAuthError(null);
    setStreamError(null);
    setServerStatus("checking");
    showToast(catalogue.settings.connectionApplied, "success");
  };

  const submitLogin = async (event: FormEvent) => {
    event.preventDefault();
    setAuthBusy(true);
    setAuthError(null);
    try {
      const status = await authLogin({ connection, username, password });
      setAuth(status);
      setPassword("");
      setServerStatus("connected");
      showToast(catalogue.settings.signedInSuccess, "success");
    } catch (error: unknown) {
      setAuthError(connectionError(error));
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
    try {
      const status = await authLogout(connection);
      setAuth(status);
      setPassword("");
      setProfileOpen(false);
      setServerStatus("signed_out");
      setStreamError(null);
      showToast(catalogue.settings.signedOut, "info");
    } catch (error: unknown) {
      setAuthError(connectionError(error));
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

  return (
    <div className="studio-shell">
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
            authenticated={authenticated}
            authError={authError}
            onOpenProject={(project) => navigate({ name: "project", project })}
            onOpenSettings={() => navigate({ name: "settings" })}
          />
        )}
        {route.name === "project" && (
          <ProjectPage
            connection={connection}
            authenticated={authenticated}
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
            draftConnection={draftConnection}
            onDraftConnectionChange={setDraftConnection}
            onApplyConnection={applyConnection}
            auth={auth}
            authError={authError}
            authBusy={authBusy}
            username={username}
            password={password}
            onUsernameChange={setUsername}
            onPasswordChange={setPassword}
            onSignIn={(event) => void submitLogin(event)}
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
      <ToastHost />
    </div>
  );
}

export default App;
