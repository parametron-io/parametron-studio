import { useEffect, useRef, useState } from "react";

import { cadConfigGet, configuredFreecadPath } from "../lib/cad";
import { errorMessageOf } from "../lib/errors";
import { errorCodeOf } from "../lib/requestStatus";
import { pickDirectory, pickFile, settingsDiscoverFreecad } from "../lib/settings";
import { Button, Input, catalogue } from "../ui";
import { AuthCard, BusyLabel } from "./AuthCard";

const DEFAULT_WORK_FOLDER = "~/Parametron";
const text = catalogue.thisComputer;

/** Known CAD applications, one row each. */
const CAD_APPLICATIONS = [
  { id: "freecad", name: "FreeCAD", saved: savedFreecad, find: findFreecad },
] as const;

type CadId = (typeof CAD_APPLICATIONS)[number]["id"];

interface CadChoice {
  path: string;
  source: "searching" | "saved" | "found" | "chosen" | "none";
}

type CadChoices = Record<CadId, CadChoice>;

const NOTHING_FOUND: CadChoice = { path: "", source: "none" };

export interface ThisComputerValues {
  workspaceFolder: string;
  /** Missing when nothing new has to be saved. */
  freecadPath?: string;
}

export interface ThisComputerScreenProps {
  company: string;
  username: string;
  /** Path of the settings file when it is read-only. */
  managedPath?: string | null;
  onSave: (values: ThisComputerValues) => Promise<void>;
}

interface Problems {
  folder?: string;
  cad?: { id: CadId; message: string };
  other?: string;
}

async function savedFreecad(): Promise<string> {
  return configuredFreecadPath(await cadConfigGet());
}

async function findFreecad(): Promise<string> {
  return (await settingsDiscoverFreecad())?.path ?? "";
}

/** A saved path comes first. A read-only file is the only source of a path. */
async function lookUp(
  application: (typeof CAD_APPLICATIONS)[number],
  managed: boolean,
): Promise<CadChoice> {
  const saved = await application.saved().catch(() => "");
  if (saved) {
    return { path: saved, source: "saved" };
  }
  const found = managed ? "" : await application.find().catch(() => "");
  return found ? { path: found, source: "found" } : NOTHING_FOUND;
}

/** Core messages start in lower case and have no full stop. */
function sentence(message: string): string {
  const full = message.charAt(0).toUpperCase() + message.slice(1);
  return /[.!?]$/.test(full) ? full : `${full}.`;
}

function problemsOf(error: unknown): Problems {
  const code = errorCodeOf(error);
  const message = sentence(errorMessageOf(error, catalogue.setup.genericError));
  if (code === "workspace_folder_unwritable") {
    return { folder: catalogue.setup.workspaceError };
  }
  if (code.startsWith("workspace_folder_")) {
    return { folder: message };
  }
  if (code === "freecad_not_found" || code.startsWith("cad_")) {
    return { cad: { id: "freecad", message } };
  }
  return { other: message };
}

/** Asked once on a computer, after the first sign-in. */
export function ThisComputerScreen({
  company,
  username,
  managedPath = null,
  onSave,
}: ThisComputerScreenProps) {
  const managed = Boolean(managedPath);
  const [folder, setFolder] = useState(DEFAULT_WORK_FOLDER);
  const [cad, setCad] = useState<CadChoices>({ freecad: { path: "", source: "searching" } });
  const [problems, setProblems] = useState<Problems>({});
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const cadRef = useRef(cad);
  const lookUpRef = useRef<Promise<unknown>>(Promise.resolve());
  const folderRef = useRef<HTMLInputElement>(null);
  const noteRef = useRef<HTMLDivElement>(null);
  const cadButtonRefs = useRef<Partial<Record<CadId, HTMLButtonElement | null>>>({});

  const changeCad = (id: CadId, choice: CadChoice) => {
    cadRef.current = { ...cadRef.current, [id]: choice };
    setCad(cadRef.current);
  };

  useEffect(() => {
    let active = true;
    lookUpRef.current = Promise.all(
      CAD_APPLICATIONS.map(async (application) => {
        const choice = await lookUp(application, managed);
        // A file chosen in the meantime stays.
        if (active && cadRef.current[application.id].source === "searching") {
          changeCad(application.id, choice);
        }
      }),
    );
    return () => {
      active = false;
    };
  }, [managed]);

  useEffect(() => {
    if (problems.folder) {
      folderRef.current?.focus();
    } else if (problems.cad) {
      cadButtonRefs.current[problems.cad.id]?.focus();
    } else if (problems.other) {
      noteRef.current?.focus();
    }
  }, [problems]);

  const browse = async () => {
    try {
      const path = await pickDirectory(text.workFolderBrowseTitle);
      if (path) {
        setFolder(path);
        setProblems({});
      }
    } catch (error: unknown) {
      setProblems({ other: sentence(errorMessageOf(error, catalogue.setup.genericError)) });
    }
  };

  const chooseCad = async (id: CadId, name: string) => {
    try {
      const path = await pickFile(text.chooseCadTitle.replace("{application}", name));
      if (path) {
        changeCad(id, { path, source: "chosen" });
        setProblems({});
      }
    } catch (error: unknown) {
      setProblems({ other: sentence(errorMessageOf(error, catalogue.setup.genericError)) });
    }
  };

  const save = async () => {
    if (busyRef.current) {
      return;
    }
    const workspaceFolder = folder.trim();
    if (!workspaceFolder) {
      setProblems({ folder: text.workFolderMissing });
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setProblems({});
    let failed: Problems | null = null;
    try {
      await lookUpRef.current;
      const { path, source } = cadRef.current.freecad;
      const isNew = source === "found" || source === "chosen";
      await onSave(isNew ? { workspaceFolder, freecadPath: path } : { workspaceFolder });
    } catch (error: unknown) {
      failed = problemsOf(error);
    }
    busyRef.current = false;
    setBusy(false);
    if (failed) {
      if (failed.cad) {
        // CAD is never required, so a refused file must not block the next try.
        changeCad(failed.cad.id, NOTHING_FOUND);
      }
      setProblems(failed);
    }
  };

  const allFound = CAD_APPLICATIONS.every(({ id }) => cad[id].source === "found");

  const laterHint = allFound ? `${text.foundHint} ${text.changeLaterHint}` : text.changeLaterHint;
  const cadHint = managed ? text.managedHint : laterHint;

  return (
    <AuthCard label={text.title} onSubmit={() => void save()}>
      <div>
        <h1>{text.title}</h1>
        <p className="studio-auth-lead">
          {text.lead.replace("{company}", () => company).replace("{username}", () => username)}
        </p>
      </div>
      {managedPath && (
        <div className="studio-auth-notice" role="note">
          <strong>{catalogue.settings.managedTitle}</strong>
          <span>{managedPath}</span>
        </div>
      )}
      <div className="studio-computer-folder">
        <Input
          ref={folderRef}
          label={text.workFolder}
          hint={problems.folder ? undefined : text.workFolderHint}
          error={problems.folder}
          autoFocus
          autoCapitalize="none"
          spellCheck={false}
          disabled={busy}
          value={folder}
          onChange={(event) => {
            setFolder(event.target.value);
            setProblems({});
          }}
        />
        <Button variant="secondary" disabled={busy} onClick={() => void browse()}>
          {text.browse}
        </Button>
      </div>
      <div className="studio-computer-cad" role="group" aria-labelledby="studio-cad-title">
        <span id="studio-cad-title" className="ui-field-label">
          {text.cadApplications}
        </span>
        <ul className="studio-setup-box">
          {CAD_APPLICATIONS.map(({ id, name }) => {
            const { path, source } = cad[id];
            const problem = problems.cad?.id === id ? problems.cad.message : null;
            const label = path ? text.change : text.choose;
            const managedHint = managed ? "studio-cad-hint" : undefined;
            return (
              <li key={id} className="studio-setup-row">
                <i className={`studio-computer-dot${path ? "" : " studio-computer-dot-off"}`} />
                <div>
                  <strong>{name}</strong>
                  {path ? (
                    <p className="studio-computer-path">{path}</p>
                  ) : (
                    <p>{source === "searching" ? text.searching : text.notFound}</p>
                  )}
                  {problem && (
                    <p id={`studio-cad-${id}-error`} className="ui-field-error" role="alert">
                      {problem}
                    </p>
                  )}
                </div>
                <Button
                  ref={(element) => {
                    cadButtonRefs.current[id] = element;
                  }}
                  variant="secondary"
                  aria-label={`${label} ${name}`}
                  aria-describedby={problem ? `studio-cad-${id}-error` : managedHint}
                  disabled={busy || managed}
                  onClick={() => void chooseCad(id, name)}
                >
                  {label}
                </Button>
              </li>
            );
          })}
        </ul>
        <span id="studio-cad-hint" className="ui-field-hint">
          {cadHint}
        </span>
      </div>
      {problems.other && (
        <div
          ref={noteRef}
          tabIndex={-1}
          className="studio-auth-notice studio-auth-notice-bad"
          role="alert"
        >
          <span>{problems.other}</span>
        </div>
      )}
      <Button type="submit" disabled={busy}>
        {busy ? <BusyLabel>{text.saving}</BusyLabel> : text.start}
      </Button>
    </AuthCard>
  );
}
