import { useEffect, useRef, useState, type FormEvent } from "react";

import type { BrowseProject } from "../lib/browse";
import { reportFrontendError } from "../lib/diagnostics";
import { errorMessageOf } from "../lib/errors";
import type { AuthConnectionRequest } from "../lib/ipc";
import { limitMessageOf, projectNumberText, type ProjectCreation } from "../lib/limits";
import { suggestProjectIdentifier } from "../lib/projectIdentifier";
import { createProject, type ProjectVisibility } from "../lib/projects";
import { errorCodeOf, isNetworkError, reportSessionError } from "../lib/requestStatus";
import { Button, Dialog, ErrorMessage, Input, Select, catalogue } from "../ui";

export interface NewProjectDialogProps {
  connection: AuthConnectionRequest;
  creation: ProjectCreation;
  /** The server refused because of the role or the limit. */
  onLimit?: () => void;
  onClose: () => void;
  onCreated: (project: BrowseProject) => void;
  refreshProjects: (connection: AuthConnectionRequest) => Promise<BrowseProject[]>;
}

const VISIBILITY_OPTIONS: Array<{ value: ProjectVisibility; label: string }> = [
  { value: "private", label: catalogue.projects.visibilityPrivate },
  { value: "internal", label: catalogue.projects.visibilityInternal },
  { value: "public", label: catalogue.projects.visibilityPublic },
];

function visibilityHint(visibility: ProjectVisibility): string {
  switch (visibility) {
    case "internal":
      return catalogue.projects.visibilityInternalHint;
    case "public":
      return catalogue.projects.visibilityPublicHint;
    default:
      return catalogue.projects.visibilityPrivateHint;
  }
}

export function NewProjectDialog({
  connection,
  creation,
  onLimit,
  onClose,
  onCreated,
  refreshProjects,
}: NewProjectDialogProps) {
  const [name, setName] = useState("");
  const [identifier, setIdentifier] = useState("");
  const [identifierEdited, setIdentifierEdited] = useState(false);
  const [visibility, setVisibility] = useState<ProjectVisibility>("private");
  const [nameError, setNameError] = useState<string | null>(null);
  const [identifierError, setIdentifierError] = useState<string | null>(null);
  const [visibilityError, setVisibilityError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submittingRef = useRef(false);
  const mountedRef = useRef(true);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    mountedRef.current = true;
    formRef.current?.querySelector<HTMLInputElement>("input")?.focus();
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const close = () => {
    if (!submittingRef.current) {
      onClose();
    }
  };

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (submittingRef.current) {
      return;
    }
    setNameError(null);
    setIdentifierError(null);
    setVisibilityError(null);
    setFormError(null);
    const trimmedName = name.trim();
    const trimmedIdentifier = identifier.trim();
    if (!trimmedName) {
      setNameError(catalogue.projects.nameRequired);
      return;
    }
    if (!trimmedIdentifier) {
      setIdentifierError(catalogue.projects.identifierRequired);
      return;
    }
    submittingRef.current = true;
    setBusy(true);
    const capturedConnection = connection;
    try {
      const created = await createProject({
        connection: capturedConnection,
        name: trimmedName,
        slug: trimmedIdentifier,
        visibility,
      });
      if (!mountedRef.current) {
        return;
      }
      onCreated(created);
    } catch (error: unknown) {
      reportFrontendError("new-project", error);
      if (!mountedRef.current) {
        return;
      }
      reportSessionError(error);
      if (isNetworkError(error)) {
        let refreshed: BrowseProject[] | null;
        try {
          refreshed = await refreshProjects(capturedConnection);
        } catch {
          refreshed = null;
        }
        if (!mountedRef.current) {
          return;
        }
        const existing = refreshed?.find((project) => project.slug === trimmedIdentifier);
        if (existing) {
          setIdentifierError(catalogue.projects.connectionDroppedExisting);
        } else {
          setFormError(catalogue.projects.connectionDropped);
        }
        return;
      }
      const code = errorCodeOf(error);
      const backendMessage = errorMessageOf(error, "");
      const limitMessage = limitMessageOf(error);
      if (limitMessage) {
        setFormError(limitMessage);
        onLimit?.();
      } else if (code === "invalid_name") {
        setNameError(backendMessage || catalogue.projects.nameInvalid);
      } else if (code === "invalid_slug") {
        setIdentifierError(backendMessage || catalogue.projects.identifierInvalid);
      } else if (code === "project_exists") {
        setIdentifierError(backendMessage || catalogue.projects.identifierTaken);
      } else if (code === "invalid_visibility") {
        setVisibilityError(backendMessage || catalogue.projects.visibilityInvalid);
      } else if (code === "forbidden") {
        setFormError(
          backendMessage
            ? `${catalogue.projects.permissionDenied} ${backendMessage}`
            : catalogue.projects.permissionDenied,
        );
      } else {
        setFormError(backendMessage || catalogue.projects.createFailed);
      }
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  };

  return (
    <Dialog
      open
      title={catalogue.projects.newProjectTitle}
      onClose={close}
      footer={
        <>
          <Button variant="secondary" disabled={busy} onClick={close}>
            {catalogue.projects.cancel}
          </Button>
          <Button disabled={busy} onClick={() => void submit()}>
            {busy ? catalogue.projects.creatingProject : catalogue.projects.createProject}
          </Button>
        </>
      }
    >
      <form
        ref={formRef}
        className="studio-new-project-form"
        onSubmit={(event) => void submit(event)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
            event.preventDefault();
            void submit();
          }
        }}
      >
        <p className="studio-muted">{catalogue.projects.newProjectIntro}</p>
        <Input
          label={catalogue.projects.nameLabel}
          value={name}
          error={nameError ?? undefined}
          placeholder={catalogue.projects.namePlaceholder}
          disabled={busy}
          autoFocus
          onChange={(event) => {
            const nextName = event.target.value;
            setName(nextName);
            if (!identifierEdited) {
              setIdentifier(suggestProjectIdentifier(nextName));
            }
          }}
        />
        <Input
          label={catalogue.projects.identifierLabel}
          value={identifier}
          error={identifierError ?? undefined}
          hint={catalogue.projects.identifierHint}
          placeholder={catalogue.projects.identifierPlaceholder}
          disabled={busy}
          onChange={(event) => {
            setIdentifier(event.target.value);
            setIdentifierEdited(true);
          }}
        />
        <Select
          label={catalogue.projects.visibilityLabel}
          value={visibility}
          error={visibilityError ?? undefined}
          hint={visibilityHint(visibility)}
          disabled={busy}
          options={VISIBILITY_OPTIONS}
          onChange={(event) => setVisibility(event.target.value as ProjectVisibility)}
        />
        {creation.kind === "limited" && (
          <p className="studio-muted">{projectNumberText(creation.next, creation.limit)}</p>
        )}
        {formError && <ErrorMessage message={formError} />}
      </form>
    </Dialog>
  );
}
