import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";

import { browseProjects, type BrowseProject } from "../../lib/browse";
import { reportFrontendError } from "../../lib/diagnostics";
import { errorMessageOf } from "../../lib/errors";
import type { AuthConnectionRequest } from "../../lib/ipc";
import { reportNetworkError } from "../../lib/requestStatus";
import { defaultRunnerAddress, webHost } from "../../lib/runnerView";
import { runnerCreate, type Runner, type RunnerConnectResponse } from "../../lib/runners";
import { Button, ErrorMessage, Input, Select, catalogue } from "../../ui";
import { ActionButton } from "../admin/AdminParts";
import { fill } from "../admin/adminText";
import { BusyLabel } from "../../shell/AuthCard";
import { StartFields, type StartValues } from "./RunnerParts";
import { checkAddress, checkName, fieldErrorOf, type FieldErrors } from "./runnerErrors";

const text = catalogue.runners;

function FlowNode({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="runners-node">
      <b>{title}</b>
      <p>{children}</p>
    </div>
  );
}

/** Who connects to whom. */
function Flow({
  name,
  address,
  storageOrigin,
}: {
  name: string;
  address: string;
  storageOrigin?: string;
}) {
  const server = webHost(address);
  const storage = webHost(storageOrigin ?? "");
  return (
    <div className="runners-flow" role="group" aria-label={text.flowLabel}>
      <FlowNode title={name.trim() || text.flowRunner}>{text.flowRunnerText}</FlowNode>
      <div className="runners-wire">
        <svg viewBox="0 0 20 58" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M10 1V55M3 48L10 56L17 48" />
        </svg>
        <p>{text.flowText}</p>
      </div>
      <FlowNode title={server?.name ?? text.flowServer}>
        {server ? fill(text.flowServerText, { port: server.port }) : text.flowServerEmpty}
      </FlowNode>
      {storage && (
        <FlowNode title={storage.name}>
          {fill(text.flowStorageText, { port: storage.port })}
        </FlowNode>
      )}
    </div>
  );
}

export function RunnerAdd({
  connection,
  runners,
  storageOrigin,
  paused,
  onCancel,
  onCreated,
}: {
  connection: AuthConnectionRequest;
  runners: Runner[];
  storageOrigin?: string;
  paused: boolean;
  onCancel: () => void;
  onCreated: (response: RunnerConnectResponse, values: StartValues) => void;
}) {
  const [name, setName] = useState("");
  const [projectId, setProjectId] = useState("");
  const [start, setStart] = useState<StartValues>(() => ({
    address: defaultRunnerAddress(connection.baseUrl),
    allowCommands: false,
  }));
  const [projects, setProjects] = useState<BrowseProject[]>([]);
  const [projectsError, setProjectsError] = useState<string>();
  const [errors, setErrors] = useState<FieldErrors>({});
  const [failure, setFailure] = useState<string>();
  const [busy, setBusy] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const addressRef = useRef<HTMLInputElement>(null);
  const activeRef = useRef(true);

  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (paused) {
      return;
    }
    let active = true;
    browseProjects({ connection, includeArchived: false })
      .then((response) => {
        if (active) {
          setProjects(response.projects.filter((item) => !item.archivedAt && !item.deletedAt));
          setProjectsError(undefined);
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setProjectsError(catalogue.projects.errorTitle);
          reportNetworkError(error);
          reportFrontendError("runner-projects", error);
        }
      });
    return () => {
      active = false;
    };
  }, [connection, paused]);

  const showErrors = (found: FieldErrors) => {
    setErrors(found);
    (found.name ? nameRef : addressRef).current?.focus();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (paused || busy) {
      return;
    }
    const found = { ...checkName(name, runners), ...checkAddress(start.address) };
    setFailure(undefined);
    if (found.name || found.address) {
      showErrors(found);
      return;
    }
    setBusy(true);
    try {
      const response = await runnerCreate({
        connection,
        name: name.trim(),
        projectId: projectId ? Number(projectId) : undefined,
        serverAddress: start.address.trim(),
        allowCommands: start.allowCommands,
      });
      if (activeRef.current) {
        onCreated(response, start);
      }
    } catch (error: unknown) {
      if (!activeRef.current) {
        return;
      }
      setBusy(false);
      const refused = fieldErrorOf(error);
      if (refused) {
        showErrors(refused);
        return;
      }
      setFailure(errorMessageOf(error, text.createFailed));
      reportNetworkError(error);
      reportFrontendError("runner-create", error);
    }
  };

  const project = projects.find((item) => String(item.id) === projectId);
  const names = projects.map((item) => item.name);
  const label = (item: BrowseProject) =>
    names.indexOf(item.name) === names.lastIndexOf(item.name)
      ? item.name
      : `${item.name} (${item.slug})`;

  return (
    <div className="runners-add">
      <form className="admin-box runners-form" noValidate onSubmit={(event) => void submit(event)}>
        <div className="admin-box-body">
          <Input
            ref={nameRef}
            label={text.name}
            hint={errors.name ? undefined : text.nameHint}
            error={errors.name}
            value={name}
            readOnly={paused}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => {
              setName(event.target.value);
              setErrors((previous) => ({ ...previous, name: undefined }));
            }}
          />
          <Select
            label={text.columns.worksFor}
            hint={
              project ? fill(text.oneProjectHint, { project: project.name }) : text.allProjectsHint
            }
            error={projectsError}
            value={projectId}
            aria-disabled={paused || undefined}
            options={[
              { value: "", label: text.allProjects },
              ...projects.map((item) => ({ value: String(item.id), label: label(item) })),
            ]}
            onChange={(event) => {
              if (!paused) {
                setProjectId(event.target.value);
              }
            }}
          />
          <StartFields
            values={start}
            addressError={errors.address}
            paused={paused}
            addressRef={addressRef}
            onChange={(values) => {
              setStart((previous) => ({ ...previous, ...values }));
              if (values.address !== undefined) {
                setErrors((previous) => ({ ...previous, address: undefined }));
              }
            }}
          />
          {failure && <ErrorMessage title={text.createFailed} message={failure} />}
          <div className="admin-actions admin-actions-end">
            <Button variant="secondary" onClick={onCancel}>
              {text.cancel}
            </Button>
            <ActionButton type="submit" paused={paused} disabled={busy}>
              {busy ? <BusyLabel>{text.create}</BusyLabel> : text.create}
            </ActionButton>
          </div>
        </div>
      </form>
      <Flow name={name} address={start.address} storageOrigin={storageOrigin} />
    </div>
  );
}
