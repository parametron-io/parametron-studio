/* eslint-disable react-hooks/set-state-in-effect -- auth status effects synchronize async IPC results and connection state. */
import { useEffect, useState, type FormEvent } from "react";

import { BrowserWorkspace } from "./features/browser/BrowserWorkspace";
import { NotificationInbox } from "./features/notifications/NotificationInbox";
import { WorkItemsWorkspace } from "./features/workflow/WorkItemsWorkspace";
import { WorkspacePanel } from "./features/workspace/WorkspacePanel";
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
        }
      });

    return () => {
      active = false;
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
  };

  const submitLogin = async (event: FormEvent) => {
    event.preventDefault();
    setAuthBusy(true);
    setAuthError(null);
    try {
      const status = await authLogin({ connection, username, password });
      setAuth(status);
      setPassword("");
    } catch (error: unknown) {
      setAuthError(connectionError(error));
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
    } catch (error: unknown) {
      setAuthError(connectionError(error));
    } finally {
      setAuthBusy(false);
    }
  };

  const authenticated = Boolean(auth?.authenticated);

  return (
    <div className="studio-shell">
      <aside className="studio-sidebar" aria-label="Workspace navigation">
        <div className="studio-brand">
          <span className="studio-brand-mark" aria-hidden="true" />
          <div>
            <span className="studio-brand-name">Parametron</span>
            <span className="studio-brand-subtitle">Studio</span>
          </div>
        </div>
        <nav className="studio-nav" aria-label="Primary">
          <button
            type="button"
            className={`studio-nav-item${view === "browser" ? " studio-nav-item-active" : ""}`}
            aria-current={view === "browser" ? "page" : undefined}
            onClick={() => setView("browser")}
          >
            Repository browser
          </button>
          <button
            type="button"
            className={`studio-nav-item${view === "workspace" ? " studio-nav-item-active" : ""}`}
            aria-current={view === "workspace" ? "page" : undefined}
            onClick={() => setView("workspace")}
          >
            Workspace flows
          </button>
          <button
            type="button"
            className={`studio-nav-item${view === "notifications" ? " studio-nav-item-active" : ""}`}
            aria-current={view === "notifications" ? "page" : undefined}
            onClick={() => setView("notifications")}
          >
            Notifications
          </button>
          <button
            type="button"
            className={`studio-nav-item${view === "work_items" ? " studio-nav-item-active" : ""}`}
            aria-current={view === "work_items" ? "page" : undefined}
            onClick={() => setView("work_items")}
          >
            Work Items
          </button>
        </nav>
        <div className="studio-sidebar-footer">
          <span className="studio-status-dot" aria-hidden="true" />
          {backend.phase === "ready"
            ? `Backend v${backend.response.version}`
            : backend.phase === "error"
              ? "Backend unavailable"
              : "Checking backend"}
        </div>
      </aside>

      <main className="studio-main">
        <header className="studio-header">
          <p className="studio-eyebrow">PARAMETRON STUDIO</p>
          <h1>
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
    </div>
  );
}

export default App;
