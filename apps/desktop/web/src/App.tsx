/* eslint-disable react-hooks/set-state-in-effect -- auth/notification/history effects synchronize async IPC and browser state. */
import { useEffect, useRef, useState, type FormEvent } from "react";

import { ToastHost } from "./components/ToastHost";
import { NotificationInbox } from "./features/notifications/NotificationInbox";
import { diagnosticsExport, reportFrontendError } from "./lib/diagnostics";
import { notificationsList } from "./lib/notifications";
import { showToast } from "./lib/toast";
import {
  authLogin,
  authLogout,
  authStatus,
  onStudioEvent,
  type AuthConnectionRequest,
  type AuthStatusResponse,
} from "./lib/ipc";
import { ProfileDialog } from "./shell/ProfileDialog";
import { ProjectPage } from "./shell/ProjectPage";
import { ProjectsPage } from "./shell/ProjectsPage";
import { RepositoryPage } from "./shell/RepositoryPage";
import { SettingsView } from "./shell/SettingsView";
import { TopBar, type ServerStatus } from "./shell/TopBar";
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

const SESSION_EXPIRED_REASONS = new Set([
  "session_expired",
  "unauthorized",
  "token_revoked",
  "invalid_stored_credential",
  "bootstrap_token_rejected",
]);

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

function deriveServerStatus(
  online: boolean,
  auth: AuthStatusResponse | null,
  authError: string | null,
): ServerStatus {
  if (!online) {
    return "offline";
  }
  if (auth?.reason && SESSION_EXPIRED_REASONS.has(auth.reason)) {
    return "session_expired";
  }
  if (authError) {
    if (/session|unauthor|expired|revoked/i.test(authError)) {
      return "session_expired";
    }
    return "offline";
  }
  return auth?.authenticated ? "connected" : "offline";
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
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [diagnosticsBusy, setDiagnosticsBusy] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [unreadCountCapped, setUnreadCountCapped] = useState(false);
  const [online, setOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );
  const mainHeadingRef = useRef<HTMLHeadingElement>(null);
  const routeFocusKey =
    route.name === "repository"
      ? `repository:${route.repository.id}`
      : route.name === "project"
        ? `project:${route.project.id}`
        : route.name;

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    if (!window.history.state || typeof window.history.state !== "object") {
      window.history.replaceState({ studioRoute: route }, "");
    }
  }, [route]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const onPopState = () => setRoute(routeFromHistoryState(window.history.state));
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
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  useEffect(() => {
    let active = true;
    if (!connection.baseUrl.trim()) {
      setAuth(null);
      return;
    }
    authStatus(connection)
      .then((status) => {
        if (active) {
          setAuth(status);
          setAuthError(null);
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setAuth(null);
          setAuthError(connectionError(error));
          reportFrontendError("auth-status", error);
        }
      });
    return () => {
      active = false;
    };
  }, [connection]);

  useEffect(() => {
    let active = true;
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
      } else if (event.kind === "notification-received" && !event.notification.isRead) {
        setUnreadCount((value) => value + 1);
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

  const authenticated = Boolean(auth?.authenticated);

  useEffect(() => {
    let active = true;
    if (!authenticated || !connection.baseUrl) {
      setUnreadCount(0);
      setUnreadCountCapped(false);
      return;
    }
    Promise.resolve(notificationsList({ connection, limit: 1 }))
      .then((response) => {
        if (!active || !response) {
          return;
        }
        setUnreadCount(response.unreadCount);
        setUnreadCountCapped(response.unreadCountCapped);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [authenticated, connection]);

  const navigate = (next: AppRoute) => {
    if (typeof window !== "undefined") {
      window.history.pushState({ studioRoute: next }, "");
    }
    setRoute(next);
  };

  const replaceRepositorySection = (section: RepositorySection) => {
    if (route.name !== "repository") {
      return;
    }
    const next: AppRoute = { ...route, section };
    if (typeof window !== "undefined") {
      window.history.replaceState({ studioRoute: next }, "");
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
    } else if (route.name === "project") {
      navigate({ name: "projects" });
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
      showToast(catalogue.settings.signedInSuccess, "success");
    } catch (error: unknown) {
      setAuthError(connectionError(error));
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

  const serverStatus = deriveServerStatus(online, auth, authError);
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
