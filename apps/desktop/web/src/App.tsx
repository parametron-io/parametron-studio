import { useEffect, useState } from "react";

import { onStudioEvent, ping, type PingResponse } from "./lib/ipc";
import "./App.css";

type BackendState =
  | { phase: "checking" }
  | { phase: "ready"; response: PingResponse }
  | { phase: "error"; message: string };

export function App() {
  const [backend, setBackend] = useState<BackendState>({ phase: "checking" });
  const [backendEvent, setBackendEvent] = useState<string | null>(null);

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

    const unlistenPromise = onStudioEvent((event) => {
      if (active && event.kind === "backend-ready") {
        setBackendEvent(event.version);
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
  }, []);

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
          <span className="studio-nav-item studio-nav-item-active">Overview</span>
          <span className="studio-nav-item">Projects</span>
          <span className="studio-nav-item">Repositories</span>
          <span className="studio-nav-item">Notifications</span>
          <span className="studio-nav-item">Work Items</span>
        </nav>
        <div className="studio-sidebar-footer">
          <span className="studio-status-dot" aria-hidden="true" />
          Desktop foundation
        </div>
      </aside>

      <main className="studio-main">
        <header className="studio-header">
          <p className="studio-eyebrow">PARAMETRON STUDIO</p>
          <h1>Desktop workspace foundation</h1>
          <p className="studio-lead">
            Tauri v2 desktop shell with a Rust backend and a typed React and TypeScript
            workspace interface. Product workflows are added by the following Phase tasks.
          </p>
        </header>

        <section className="studio-card" aria-labelledby="backend-status-title">
          <div className="studio-card-header">
            <div>
              <h2 id="backend-status-title">Backend connection</h2>
              <p>Typed IPC handshake between the web frontend and the Rust backend.</p>
            </div>
            <span className={`studio-badge studio-badge-${backend.phase}`}>
              {backend.phase === "checking"
                ? "Checking"
                : backend.phase === "ready"
                  ? "Ready"
                  : "Unavailable"}
            </span>
          </div>

          {backend.phase === "checking" && (
            <p className="studio-muted" role="status">
              Checking the desktop backend...
            </p>
          )}

          {backend.phase === "ready" && (
            <dl className="studio-details">
              <div>
                <dt>Service</dt>
                <dd>{backend.response.service}</dd>
              </div>
              <div>
                <dt>Backend version</dt>
                <dd>{backend.response.version}</dd>
              </div>
              <div>
                <dt>IPC echo</dt>
                <dd>{backend.response.echo}</dd>
              </div>
              {backendEvent && (
                <div>
                  <dt>Backend event</dt>
                  <dd>Backend ready v{backendEvent}</dd>
                </div>
              )}
            </dl>
          )}

          {backend.phase === "error" && (
            <p className="studio-error" role="alert">
              {backend.message}
            </p>
          )}
        </section>

        <section className="studio-grid" aria-label="Foundation scope">
          <article className="studio-card studio-card-compact">
            <h2>Rust backend</h2>
            <p>
              Owns desktop filesystem, cache, network, credential, and process boundaries
              behind typed commands and events.
            </p>
          </article>
          <article className="studio-card studio-card-compact">
            <h2>Web frontend</h2>
            <p>
              React, TypeScript, and Vite UI layer rendered in the native desktop webview
              without raw credential access.
            </p>
          </article>
          <article className="studio-card studio-card-compact">
            <h2>Next milestones</h2>
            <p>
              PDM API client, secure authentication, local content cache, repository
              browsing, workspace flows, and notifications.
            </p>
          </article>
        </section>
      </main>
    </div>
  );
}

export default App;
