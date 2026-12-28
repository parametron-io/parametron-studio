/* eslint-disable react-hooks/set-state-in-effect -- auth status effects synchronize async IPC results and connection state. */
import { useEffect, useRef, useState, type FormEvent } from "react";

import { ToastHost } from "./components/ToastHost";
import { BrowserWorkspace } from "./features/browser/BrowserWorkspace";
import { NotificationInbox } from "./features/notifications/NotificationInbox";
import { WorkItemsWorkspace } from "./features/workflow/WorkItemsWorkspace";
import { WorkspacePanel } from "./features/workspace/WorkspacePanel";
import { diagnosticsExport, reportFrontendError } from "./lib/diagnostics";
import { showToast } from "./lib/toast";
import { catalogue, ThemeSwitcher } from "./ui";
import { useTheme } from "./theme/useTheme";
import markOnDark from "./assets/brand/parametron-mark-on-dark.svg";
import markOnLight from "./assets/brand/parametron-mark-on-light.svg";
import {
  authLogin,
  authLogout,
  authStatus,
  onStudioEvent,
  ping,
  type AuthConnectionRequest,
  type AuthStatusResponse,
  type PingResponse,
} from "./lib/ipc";
import "./styles/fonts.css";
import "./styles/tokens.css";
import "./ui/ui.css";
import "./App.css";

const CONNECTION_STORAGE_KEY = "parametron-studio:connection";
const DEFAULT_CONNECTION: AuthConnectionRequest = {
  baseUrl: "http://127.0.0.1:8080",
  allowInsecureHttp: false,
  requestTimeoutMs: 15000,
};

type BackendState =
  | { phase: "checking" }
  | { phase: "ready"; response: PingResponse }
  | { phase: "error"; message: string };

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

export function App() {
  const { preference: themePreference, setPreference: setThemePreference } = useTheme();
  const [view, setView] = useState<
    "browser" | "workspace" | "notifications" | "work_items"
  >("browser");
  const [backend, setBackend] = useState<BackendState>({ phase: "checking" });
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
  const [online, setOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );
  const mainHeadingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    let active = true;
    ping("web")
      .then((response) => {
        if (active) {
          setBackend({ phase: "ready", response });
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setBackend({
            phase: "error",
            message: error instanceof Error ? error.message : String(error),
          });
          reportFrontendError("backend-ping", error);
        }
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const focusHeading = () => {
      mainHeadingRef.current?.focus({ preventScroll: true });
    };
    focusHeading();
  }, [view]);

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
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      const shortcuts: Record<string, "browser" | "workspace" | "notifications" | "work_items"> = {
        "1": "browser",
        "2": "workspace",
        "3": "notifications",
        "4": "work_items",
      };
      const nextView = shortcuts[event.key];
      if (nextView) {
        event.preventDefault();
        setView(nextView);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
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
    showToast("PDM connection settings applied.", "success");
  };

  const submitLogin = async (event: FormEvent) => {
    event.preventDefault();
    setAuthBusy(true);
    setAuthError(null);
    try {
      const status = await authLogin({ connection, username, password });
      setAuth(status);
      setPassword("");
      showToast("Signed in successfully.", "success");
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
      showToast("Signed out.", "info");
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
      showToast(`Diagnostics exported (${result.entries} entries): ${result.path}`, "success");
    } catch (error: unknown) {
      reportFrontendError("diagnostics-export", error);
      showToast(connectionError(error), "error");
    } finally {
      setDiagnosticsBusy(false);
    }
  };

  const authenticated = Boolean(auth?.authenticated);

  return (
    <div className="studio-shell">
      <a className="studio-skip-link" href="#studio-main">
        Skip to main content
      </a>
      <aside className="studio-sidebar" aria-label="Workspace navigation">
        <div className="studio-brand">
          <span className="studio-brand-mark" aria-hidden="true">
            <img className="studio-brand-mark-dark" src={markOnDark} alt="" width="32" height="32" />
            <img className="studio-brand-mark-light" src={markOnLight} alt="" width="32" height="32" />
          </span>
          <span className="studio-brand-name">{catalogue.brand.wordmark}</span>
        </div>
        <div className="studio-theme-slot">
          <ThemeSwitcher preference={themePreference} onChange={setThemePreference} />
        </div>
        <nav className="studio-nav" aria-label="Primary">
          <button
            type="button"
            className={`studio-nav-item${view === "browser" ? " studio-nav-item-active" : ""}`}
            aria-current={view === "browser" ? "page" : undefined}
            aria-keyshortcuts="Alt+1"
            title="Alt+1"
            onClick={() => setView("browser")}
          >
            Repository browser
          </button>
          <button
            type="button"
            className={`studio-nav-item${view === "workspace" ? " studio-nav-item-active" : ""}`}
            aria-current={view === "workspace" ? "page" : undefined}
            aria-keyshortcuts="Alt+2"
            title="Alt+2"
            onClick={() => setView("workspace")}
          >
            Workspace flows
          </button>
          <button
            type="button"
            className={`studio-nav-item${view === "notifications" ? " studio-nav-item-active" : ""}`}
            aria-current={view === "notifications" ? "page" : undefined}
            aria-keyshortcuts="Alt+3"
            title="Alt+3"
            onClick={() => setView("notifications")}
          >
            Notifications
          </button>
          <button
            type="button"
            className={`studio-nav-item${view === "work_items" ? " studio-nav-item-active" : ""}`}
            aria-current={view === "work_items" ? "page" : undefined}
            aria-keyshortcuts="Alt+4"
            title="Alt+4"
            onClick={() => setView("work_items")}
          >
            Work Items
          </button>
        </nav>
        <div className="studio-sidebar-footer">
          <div className="studio-sidebar-status">
            <span className="studio-status-dot" aria-hidden="true" />
            <span>
              {backend.phase === "ready"
                ? `Backend v${backend.response.version}`
                : backend.phase === "error"
                  ? "Backend unavailable"
                  : "Checking backend"}
            </span>
          </div>
          <span className="studio-shortcut-hint">Alt+1–4 switch views</span>
        </div>
      </aside>

      <main className="studio-main" id="studio-main">
        {!online && (
          <div className="studio-offline-banner" role="status">
            You are offline. PDM requests and live streams will retry when connectivity returns.
          </div>
        )}
        <header className="studio-header">
          <p className="studio-eyebrow">PARAMETRON STUDIO</p>
          <h1 ref={mainHeadingRef} tabIndex={-1}>
            {view === "browser"
              ? "Repository browser"
              : view === "workspace"
                ? "Workspace checkout and locks"
                : view === "notifications"
                  ? "Notification inbox"
                  : "Work Items and pull requests"}
          </h1>
          <p className="studio-lead">
            {view === "browser"
              ? "Read-only project, repository, file, history, and diff browsing against PDM."
              : view === "workspace"
                ? "Safe local workspace checkout, lock lifecycle, local change detection, and check-in against PDM."
                : view === "notifications"
                  ? "Live PDM Server-Sent Events notification stream, in-app inbox, filters, pagination, and read-state actions."
                  : "WorkItem list/detail/filter views, typed field diagnostics, comments, relations, linked paths, cached attachments, and pull request review/release flows."}
          </p>
        </header>

        <section className="studio-card studio-connection" aria-label="PDM connection and account">
          <div className="studio-card-header">
            <div>
              <h2>PDM connection</h2>
              <p>Authentication tokens stay in the Rust backend OS-secure store.</p>
            </div>
            <span className="studio-badge studio-badge-ready">
              {authenticated ? "Signed in" : "Signed out"}
            </span>
          </div>

          <form className="studio-connection-form" onSubmit={applyConnection}>
            <label className="studio-field">
              <span>PDM server URL</span>
              <input
                aria-label="PDM server URL"
                type="url"
                value={draftConnection.baseUrl}
                onChange={(event) =>
                  setDraftConnection((previous) => ({
                    ...previous,
                    baseUrl: event.target.value,
                  }))
                }
                placeholder="https://pdm.example.com"
              />
            </label>
            <label className="studio-checkbox">
              <input
                type="checkbox"
                checked={Boolean(draftConnection.allowInsecureHttp)}
                onChange={(event) =>
                  setDraftConnection((previous) => ({
                    ...previous,
                    allowInsecureHttp: event.target.checked,
                  }))
                }
              />
              Allow insecure HTTP (local development only)
            </label>
            <button type="submit" className="studio-button">
              Apply connection
            </button>
            <button
              type="button"
              className="studio-button studio-button-secondary"
              disabled={diagnosticsBusy}
              onClick={() => void exportDiagnostics()}
            >
              Export diagnostics
            </button>
          </form>

          {authError && (
            <p className="studio-error" role="alert">
              {authError}
            </p>
          )}

          {authenticated && auth?.user ? (
            <div className="studio-auth-row">
              <span>
                Signed in as <strong>{auth.user.username}</strong> ({auth.user.email})
              </span>
              <button
                type="button"
                className="studio-button studio-button-secondary"
                disabled={authBusy}
                onClick={() => void submitLogout()}
              >
                Sign out
              </button>
            </div>
          ) : (
            <form className="studio-login-form" onSubmit={(event) => void submitLogin(event)}>
              <label className="studio-field">
                <span>Username</span>
                <input
                  aria-label="Username"
                  autoComplete="username"
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                />
              </label>
              <label className="studio-field">
                <span>Password</span>
                <input
                  aria-label="Password"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
              </label>
              <button
                type="submit"
                className="studio-button"
                disabled={authBusy || !username || !password}
              >
                Sign in
              </button>
            </form>
          )}
        </section>

        {view === "browser" ? (
          <BrowserWorkspace connection={connection} authenticated={authenticated} />
        ) : view === "workspace" ? (
          <WorkspacePanel connection={connection} authenticated={authenticated} />
        ) : view === "notifications" ? (
          <NotificationInbox connection={connection} authenticated={authenticated} />
        ) : (
          <WorkItemsWorkspace connection={connection} authenticated={authenticated} />
        )}
      </main>
      <ToastHost />
    </div>
  );
}

export default App;
