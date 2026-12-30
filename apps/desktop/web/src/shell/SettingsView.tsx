import { useEffect, useState, type FormEvent } from "react";

import { cadConfigGet, type CadLaunchConfigIpc } from "../lib/cad";
import { errorMessageOf } from "../lib/errors";
import { errorCodeOf } from "../lib/requestStatus";
import {
  pickDirectory,
  pickFile,
  settingsDiscoverFreecad,
  type StudioSettingsIpc,
} from "../lib/settings";
import type { AuthStatusResponse } from "../lib/ipc";
import { Button, ErrorMessage, Input, catalogue } from "../ui";

export interface SettingsValues {
  serverUrl: string;
  allowInsecureHttp: boolean;
  workspaceFolder: string;
  freecadPath?: string;
}

export interface SettingsViewProps {
  settings: StudioSettingsIpc;
  /** Path of the settings file when it is read-only. */
  managedPath?: string | null;
  onSaveSettings: (values: SettingsValues) => Promise<void>;
  auth: AuthStatusResponse | null;
  authBusy: boolean;
  onSignOut: () => void;
  diagnosticsBusy: boolean;
  onExportDiagnostics: () => void;
  studioVersion?: string;
  pdmVersion?: string;
}

function configuredFreecadPath(config: CadLaunchConfigIpc): string {
  const application =
    config.applications.find((candidate) => candidate.id.toLowerCase() === "freecad") ??
    config.applications.find((candidate) =>
      candidate.extensions.some(
        (extension) => extension.trim().replace(/^\./, "").toLowerCase() === "fcstd",
      ),
    );
  if (!application) {
    return "";
  }
  const platforms = application.platforms;
  const keys =
    typeof navigator !== "undefined" && /win/i.test(navigator.platform)
      ? ["windows", "default"]
      : ["linux", "macos", "default"];
  for (const key of keys) {
    if (platforms[key]?.command) {
      return platforms[key].command;
    }
  }
  const first = Object.values(platforms).find((command) => command.command);
  return first?.command ?? "";
}

function fieldForError(code: string): "server" | "workspace" | "freecad" | "generic" {
  if (
    code === "invalid_base_url" ||
    code === "unsupported_url_scheme" ||
    code === "url_credentials_not_allowed" ||
    code === "url_query_or_fragment_not_allowed" ||
    code === "insecure_http_rejected"
  ) {
    return "server";
  }
  if (code.startsWith("workspace_folder_")) {
    return "workspace";
  }
  if (code === "freecad_not_found" || code.startsWith("cad_")) {
    return "freecad";
  }
  return "generic";
}

export function SettingsView({
  settings,
  managedPath = null,
  onSaveSettings,
  auth,
  authBusy,
  onSignOut,
  diagnosticsBusy,
  onExportDiagnostics,
  studioVersion,
  pdmVersion,
}: SettingsViewProps) {
  const [serverUrl, setServerUrl] = useState(settings.serverUrl ?? "");
  const [allowInsecureHttp, setAllowInsecureHttp] = useState(settings.allowInsecureHttp);
  const [workspaceFolder, setWorkspaceFolder] = useState(settings.workspaceFolder ?? "");
  const [freecadPath, setFreecadPath] = useState("");
  const [savedFreecadPath, setSavedFreecadPath] = useState("");
  const [freecadHint, setFreecadHint] = useState("");
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [freecadError, setFreecadError] = useState<string | null>(null);
  const [genericError, setGenericError] = useState<string | null>(null);
  const managed = Boolean(managedPath);
  const authenticated = Boolean(auth?.authenticated);

  useEffect(() => {
    let active = true;
    cadConfigGet()
      .then((config) => {
        if (!active) {
          return null;
        }
        const configured = configuredFreecadPath(config);
        if (configured) {
          setFreecadPath(configured);
          setSavedFreecadPath(configured);
          return null;
        }
        return settingsDiscoverFreecad().then((response) => {
          if (active && response?.path) {
            setFreecadPath(response.path);
            setFreecadHint(`${catalogue.settings.freecadFound} ${response.path}`);
          }
          return null;
        });
      })
      .catch(() => {
        if (active) {
          setFreecadHint(catalogue.settings.freecadNotFound);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const chooseWorkspace = async () => {
    try {
      const path = await pickDirectory(catalogue.settings.workspaceBrowseTitle);
      if (path) {
        setWorkspaceFolder(path);
        setWorkspaceError(null);
      }
    } catch (error: unknown) {
      setGenericError(errorMessageOf(error, catalogue.setup.genericError));
    }
  };

  const chooseFreecad = async () => {
    try {
      const path = await pickFile(catalogue.settings.freecadBrowseTitle);
      if (path) {
        setFreecadPath(path);
        setFreecadHint("");
        setFreecadError(null);
      }
    } catch (error: unknown) {
      setGenericError(errorMessageOf(error, catalogue.setup.genericError));
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (managed) {
      return;
    }
    const freecad = freecadPath.trim();
    setBusy(true);
    setServerError(null);
    setWorkspaceError(null);
    setFreecadError(null);
    setGenericError(null);
    try {
      await onSaveSettings({
        serverUrl: serverUrl.trim(),
        allowInsecureHttp,
        workspaceFolder: workspaceFolder.trim(),
        // Never clear a saved application that could not be read.
        freecadPath: freecad === savedFreecadPath ? undefined : freecad,
      });
      setSavedFreecadPath(freecad);
    } catch (error: unknown) {
      const code = errorCodeOf(error);
      const message = errorMessageOf(error, catalogue.setup.genericError);
      switch (fieldForError(code)) {
        case "server":
          setServerError(message || catalogue.setup.serverError);
          break;
        case "workspace":
          setWorkspaceError(message || catalogue.setup.workspaceError);
          break;
        case "freecad":
          setFreecadError(message || catalogue.setup.freecadError);
          break;
        default:
          setGenericError(message || catalogue.setup.genericError);
          break;
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="studio-settings-wrap" onSubmit={(event) => void submit(event)}>
      {managedPath && (
        <div className="studio-auth-notice" role="note">
          <strong>{catalogue.settings.managedTitle}</strong>
          <span>{managedPath}</span>
        </div>
      )}
      <div className="studio-settings-grid">
        <section className="studio-card studio-settings-card" aria-label={catalogue.settings.connectionTitle}>
          <h2>{catalogue.settings.connectionTitle}</h2>
          <p>{catalogue.settings.connectionDescription}</p>
          <div className="studio-settings-form">
            <Input
              label={catalogue.settings.serverUrl}
              type="url"
              value={serverUrl}
              disabled={managed}
              error={serverError ?? undefined}
              onChange={(event) => setServerUrl(event.target.value)}
              placeholder="https://pdm.example.com"
            />
            <label className="studio-checkbox">
              <input
                type="checkbox"
                checked={allowInsecureHttp}
                disabled={managed}
                onChange={(event) => setAllowInsecureHttp(event.target.checked)}
              />
              {catalogue.settings.allowInsecureHttp}
            </label>
          </div>
        </section>

        <section className="studio-card studio-settings-card" aria-label={catalogue.settings.workspaceTitle}>
          <h2>{catalogue.settings.workspaceTitle}</h2>
          <p>{catalogue.settings.workspaceHint}</p>
          <div className="studio-settings-form">
            <div className="studio-auth-path-field">
              <Input
                label={catalogue.settings.workspaceFolder}
                value={workspaceFolder}
                disabled={managed}
                error={workspaceError ?? undefined}
                onChange={(event) => setWorkspaceFolder(event.target.value)}
              />
              <Button variant="secondary" disabled={managed} onClick={() => void chooseWorkspace()}>
                {catalogue.settings.browse}
              </Button>
            </div>
          </div>
        </section>

        <section className="studio-card studio-settings-card" aria-label={catalogue.settings.freecadTitle}>
          <h2>{catalogue.settings.freecadTitle}</h2>
          <p>
            {freecadHint ||
              (freecadPath
                ? `${catalogue.settings.freecadFound} ${freecadPath}`
                : catalogue.settings.freecadNotFound)}
          </p>
          <div className="studio-settings-form">
            <div className="studio-auth-path-field">
              <Input
                label={catalogue.settings.freecadLocation}
                value={freecadPath}
                disabled={managed}
                error={freecadError ?? undefined}
                onChange={(event) => setFreecadPath(event.target.value)}
              />
              <Button variant="secondary" disabled={managed} onClick={() => void chooseFreecad()}>
                {catalogue.settings.browse}
              </Button>
            </div>
          </div>
        </section>

        <section className="studio-card studio-settings-card" aria-label={catalogue.settings.accountTitle}>
          <h2>{catalogue.settings.accountTitle}</h2>
          {authenticated && auth?.user ? (
            <div className="studio-auth-row">
              <span>
                {catalogue.settings.signedInAs} <strong>{auth.user.username}</strong> ({auth.user.email})
              </span>
              <Button variant="secondary" disabled={authBusy} onClick={onSignOut}>
                {catalogue.settings.signOut}
              </Button>
            </div>
          ) : null}
        </section>

        <section className="studio-card studio-settings-card" aria-label={catalogue.settings.versionsTitle}>
          <h2>{catalogue.settings.versionsTitle}</h2>
          <dl className="studio-settings-versions">
            <div>
              <dt>{catalogue.settings.studioVersionLabel}</dt>
              <dd>{studioVersion?.trim() || catalogue.settings.versionUnknown}</dd>
            </div>
            <div>
              <dt>{catalogue.settings.pdmVersionLabel}</dt>
              <dd>{pdmVersion?.trim() || catalogue.settings.versionUnknown}</dd>
            </div>
          </dl>
        </section>

        <section className="studio-card studio-settings-card" aria-label={catalogue.settings.diagnosticsTitle}>
          <h2>{catalogue.settings.diagnosticsTitle}</h2>
          <p>{catalogue.settings.diagnosticsDescription}</p>
          <div className="studio-settings-actions">
            <Button variant="secondary" disabled={diagnosticsBusy} onClick={onExportDiagnostics}>
              {catalogue.settings.exportDiagnostics}
            </Button>
          </div>
        </section>
      </div>
      {genericError && <ErrorMessage message={genericError} />}
      <div className="studio-settings-actions">
        <Button
          type="submit"
          disabled={managed || busy || !serverUrl.trim() || !workspaceFolder.trim()}
        >
          {busy ? catalogue.settings.savingSettings : catalogue.settings.saveSettings}
        </Button>
      </div>
    </form>
  );
}
