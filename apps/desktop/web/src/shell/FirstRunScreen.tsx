import { useEffect, useState, type FormEvent } from "react";

import { errorMessageOf } from "../lib/errors";
import { errorCodeOf } from "../lib/requestStatus";
import {
  pickDirectory,
  pickFile,
  settingsDiscoverFreecad,
  type StudioSettingsIpc,
} from "../lib/settings";
import { Button, ErrorMessage, Input, catalogue } from "../ui";

export interface FirstRunValues {
  workspaceFolder: string;
  freecadPath?: string;
}

export interface FirstRunScreenProps {
  initialSettings: StudioSettingsIpc;
  onSave: (values: FirstRunValues) => Promise<void>;
}

const DEFAULT_WORKSPACE_FOLDER = "~/Parametron";

type FreecadStatus = "searching" | "found" | "not_found";

function fieldForError(code: string): "workspace" | "freecad" | "generic" {
  if (code.startsWith("workspace_folder_")) {
    return "workspace";
  }
  if (code === "freecad_not_found" || code.startsWith("cad_")) {
    return "freecad";
  }
  return "generic";
}

export function FirstRunScreen({
  initialSettings,
  onSave,
}: FirstRunScreenProps) {
  const [workspaceFolder, setWorkspaceFolder] = useState(
    initialSettings.workspaceFolder ?? DEFAULT_WORKSPACE_FOLDER,
  );
  const [freecadPath, setFreecadPath] = useState("");
  const [freecadStatus, setFreecadStatus] = useState<FreecadStatus>("searching");
  const [busy, setBusy] = useState(false);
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
      setGenericError(errorMessageOf(error, catalogue.setup.genericError));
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
      setGenericError(errorMessageOf(error, catalogue.setup.genericError));
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setWorkspaceError(null);
    setFreecadError(null);
    setGenericError(null);
    try {
      await onSave({
        workspaceFolder: workspaceFolder.trim(),
        freecadPath: freecadPath.trim() || undefined,
      });
    } catch (error: unknown) {
      const code = errorCodeOf(error);
      const message = errorMessageOf(error, catalogue.setup.genericError);
      switch (fieldForError(code)) {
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
        <h1>{catalogue.setup.title}</h1>
        <p className="studio-auth-lead">{catalogue.setup.lead}</p>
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
          <Button type="submit" disabled={busy || !workspaceFolder.trim()}>
            {busy ? catalogue.setup.saving : catalogue.setup.continue}
          </Button>
        </div>
      </form>
    </main>
  );
}
