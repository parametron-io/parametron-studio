import { useEffect, useState, type FormEvent } from "react";

import markOnDark from "../assets/brand/parametron-mark-on-dark.svg";
import markOnLight from "../assets/brand/parametron-mark-on-light.svg";
import { errorCodeOf } from "../lib/requestStatus";
import {
  pickDirectory,
  pickFile,
  settingsDiscoverFreecad,
  type StudioSettingsIpc,
} from "../lib/settings";
import { Button, ErrorMessage, Input, catalogue } from "../ui";

export interface FirstRunValues {
  serverUrl: string;
  allowInsecureHttp: boolean;
  workspaceFolder: string;
  freecadPath?: string;
}

export interface FirstRunScreenProps {
  initialSettings: StudioSettingsIpc;
  damagedWarning?: string | null;
  onSave: (values: FirstRunValues) => Promise<void>;
}

type FreecadStatus = "searching" | "found" | "not_found";

function errorDetail(error: unknown, fallback: string): string {
  if (typeof error === "object" && error !== null && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message) {
      return message;
    }
  }
  return error instanceof Error ? error.message : fallback;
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
  if (code.startsWith("cad_")) {
    return "freecad";
  }
  return "generic";
}

export function FirstRunScreen({
  initialSettings,
  damagedWarning = null,
  onSave,
}: FirstRunScreenProps) {
  const [serverUrl, setServerUrl] = useState(initialSettings.serverUrl);
  const [allowInsecureHttp, setAllowInsecureHttp] = useState(initialSettings.allowInsecureHttp);
  const [workspaceFolder, setWorkspaceFolder] = useState(initialSettings.workspaceFolder);
  const [freecadPath, setFreecadPath] = useState("");
  const [freecadStatus, setFreecadStatus] = useState<FreecadStatus>("searching");
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [freecadError, setFreecadError] = useState<string | null>(null);
  const [genericError, setGenericError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    settingsDiscoverFreecad()
      .then((response) => {
        if (!active) {
          return;
        }
        if (response?.path) {
          setFreecadPath(response.path);
          setFreecadStatus("found");
        } else {
          setFreecadStatus("not_found");
        }
      })
      .catch(() => {
        if (active) {
          setFreecadStatus("not_found");
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const chooseWorkspace = async () => {
    try {
      const path = await pickDirectory(catalogue.setup.workspaceBrowseTitle);
      if (path) {
        setWorkspaceFolder(path);
        setWorkspaceError(null);
      }
    } catch (error: unknown) {
      setGenericError(error instanceof Error ? error.message : catalogue.setup.genericError);
    }
  };

  const chooseFreecad = async () => {
    try {
      const path = await pickFile(catalogue.setup.freecadBrowseTitle);
      if (path) {
        setFreecadPath(path);
        setFreecadStatus("found");
        setFreecadError(null);
      }
    } catch (error: unknown) {
      setGenericError(error instanceof Error ? error.message : catalogue.setup.genericError);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setServerError(null);
    setWorkspaceError(null);
    setFreecadError(null);
    setGenericError(null);
    try {
      await onSave({
        serverUrl: serverUrl.trim(),
        allowInsecureHttp,
        workspaceFolder: workspaceFolder.trim(),
        freecadPath: freecadPath.trim() || undefined,
      });
    } catch (error: unknown) {
      const code = errorCodeOf(error);
      const message = errorDetail(error, catalogue.setup.genericError);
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
    <main className="studio-auth-screen" id="studio-main">
      <form className="studio-auth-card" onSubmit={(event) => void submit(event)}>
        <span className="studio-auth-mark" aria-hidden="true">
          <img className="studio-brand-mark-dark" src={markOnDark} alt="" width="52" height="52" />
          <img className="studio-brand-mark-light" src={markOnLight} alt="" width="52" height="52" />
        </span>
        <h1>{catalogue.setup.title}</h1>
        <p className="studio-auth-lead">{catalogue.setup.lead}</p>
        {damagedWarning && (
          <div className="studio-auth-notice" role="alert">
            <strong>{catalogue.setup.damagedTitle}</strong>
            <span>{damagedWarning}</span>
          </div>
        )}
        <Input
          label={catalogue.setup.serverLabel}
          type="url"
          value={serverUrl}
          error={serverError ?? undefined}
          onChange={(event) => setServerUrl(event.target.value)}
          placeholder="https://pdm.example.com"
        />
        <label className="studio-checkbox">
          <input
            type="checkbox"
            checked={allowInsecureHttp}
            onChange={(event) => setAllowInsecureHttp(event.target.checked)}
          />
          {catalogue.setup.allowInsecureHttp}
        </label>
        <div className="studio-auth-path-field">
          <Input
            label={catalogue.setup.workspaceLabel}
            value={workspaceFolder}
            error={workspaceError ?? undefined}
            hint={catalogue.setup.workspaceDefaultHint}
            onChange={(event) => setWorkspaceFolder(event.target.value)}
          />
          <Button variant="secondary" onClick={() => void chooseWorkspace()}>
            {catalogue.setup.browse}
          </Button>
        </div>
        <div className="studio-auth-path-field">
          <Input
            label={catalogue.setup.freecadLabel}
            value={freecadPath}
            error={freecadError ?? undefined}
            onChange={(event) => {
              setFreecadPath(event.target.value);
              setFreecadStatus(event.target.value.trim() ? "found" : "not_found");
            }}
            placeholder={catalogue.setup.freecadLabel}
          />
          <Button variant="secondary" onClick={() => void chooseFreecad()}>
            {catalogue.setup.browse}
          </Button>
        </div>
        {freecadStatus === "searching" && (
          <p className="studio-auth-hint" role="status">
            {catalogue.setup.freecadSearching}
          </p>
        )}
        {freecadStatus === "found" && freecadPath && (
          <p className="studio-auth-hint">{catalogue.setup.freecadFound} {freecadPath}</p>
        )}
        {freecadStatus === "not_found" && !freecadPath && (
          <p className="studio-auth-hint">{catalogue.setup.freecadNotFound}</p>
        )}
        {genericError && <ErrorMessage message={genericError} />}
        <div className="studio-auth-actions">
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => {
              setFreecadPath("");
              setFreecadStatus("not_found");
            }}
          >
            {catalogue.setup.skipFreecad}
          </Button>
          <Button type="submit" disabled={busy || !serverUrl.trim() || !workspaceFolder.trim()}>
            {busy ? catalogue.setup.saving : catalogue.setup.continue}
          </Button>
        </div>
      </form>
    </main>
  );
}
