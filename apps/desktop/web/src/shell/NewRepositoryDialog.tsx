import { useEffect, useRef, useState, type FormEvent } from "react";

import type { BrowseRepository } from "../lib/browse";
import { reportFrontendError } from "../lib/diagnostics";
import { errorMessageOf } from "../lib/errors";
import type { AuthConnectionRequest } from "../lib/ipc";
import { limitMessageOf, repositoryLimitOf } from "../lib/limits";
import type { ProjectVisibility } from "../lib/projects";
import { createRepository } from "../lib/repositories";
import { errorCodeOf, isNetworkError, reportSessionError } from "../lib/requestStatus";
import { Button, Dialog, ErrorMessage, Input, Select, catalogue } from "../ui";

export interface NewRepositoryDialogProps {
  connection: AuthConnectionRequest;
  projectSlug: string;
  /** How many repositories the list shows. */
  repositoryCount: number;
  /** The server refused, because the project may have only `limit` repositories. */
  onLimit: (limit: number) => void;
  onClose: () => void;
  onCreated: (repository: BrowseRepository) => void;
  refreshRepositories: (connection: AuthConnectionRequest) => Promise<BrowseRepository[]>;
}

/** Empty leaves the choice to the server. */
const VISIBILITY_OPTIONS: Array<{ value: ProjectVisibility | ""; label: string }> = [
  { value: "", label: catalogue.project.visibilityDefault },
  { value: "private", label: catalogue.project.visibilityPrivate },
  { value: "internal", label: catalogue.project.visibilityInternal },
  { value: "public", label: catalogue.project.visibilityPublic },
];

export function NewRepositoryDialog({
  connection,
  projectSlug,
  repositoryCount,
  onLimit,
  onClose,
  onCreated,
  refreshRepositories,
}: NewRepositoryDialogProps) {
  const [identifier, setIdentifier] = useState("");
  const [visibility, setVisibility] = useState<ProjectVisibility | "">("");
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
    setIdentifierError(null);
    setVisibilityError(null);
    setFormError(null);
    const trimmedIdentifier = identifier.trim();
    if (!trimmedIdentifier) {
      setIdentifierError(catalogue.project.identifierRequired);
      return;
    }
    submittingRef.current = true;
    setBusy(true);
    const capturedConnection = connection;
    try {
      const created = await createRepository({
        connection: capturedConnection,
        project: projectSlug,
        slug: trimmedIdentifier,
        ...(visibility ? { visibility } : {}),
      });
      if (!mountedRef.current) {
        return;
      }
      onCreated(created);
    } catch (error: unknown) {
      reportFrontendError("new-repository", error);
      if (!mountedRef.current) {
        return;
      }
      reportSessionError(error);
      if (isNetworkError(error)) {
        let refreshed: BrowseRepository[] | null;
        try {
          refreshed = await refreshRepositories(capturedConnection);
        } catch {
          refreshed = null;
        }
        if (!mountedRef.current) {
          return;
        }
        const existing = refreshed?.find((repository) => repository.slug === trimmedIdentifier);
        if (existing) {
          setIdentifierError(catalogue.project.connectionDroppedExisting);
        } else {
          setFormError(catalogue.project.connectionDropped);
        }
        return;
      }
      const code = errorCodeOf(error);
      const backendMessage = errorMessageOf(error, "");
      const limitMessage = limitMessageOf(error, repositoryCount);
      if (limitMessage) {
        setFormError(limitMessage);
        const limit = repositoryLimitOf(error);
        if (limit !== null) {
          onLimit(limit);
        }
      } else if (code === "invalid_slug") {
        setIdentifierError(backendMessage || catalogue.project.identifierInvalid);
      } else if (code === "repository_exists") {
        setIdentifierError(backendMessage || catalogue.project.identifierTaken);
      } else if (code === "invalid_visibility") {
        setVisibilityError(backendMessage || catalogue.project.visibilityInvalid);
      } else if (code === "visibility_exceeds_project") {
        setVisibilityError(backendMessage || catalogue.project.visibilityTooWide);
      } else if (code === "forbidden") {
        setFormError(
          backendMessage
            ? `${catalogue.project.permissionDenied} ${backendMessage}`
            : catalogue.project.permissionDenied,
        );
      } else if (code === "project_archived") {
        setFormError(backendMessage || catalogue.project.projectArchived);
      } else if (code === "project_not_found" || code === "not_found") {
        setFormError(backendMessage || catalogue.project.projectNotFound);
      } else {
        setFormError(backendMessage || catalogue.project.createFailed);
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
      title={catalogue.project.newRepositoryTitle}
      onClose={close}
      footer={
        <>
          <Button variant="secondary" disabled={busy} onClick={close}>
            {catalogue.project.cancel}
          </Button>
          <Button disabled={busy} onClick={() => void submit()}>
            {busy ? catalogue.project.creatingRepository : catalogue.project.createRepository}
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
        <p className="studio-muted">{catalogue.project.newRepositoryIntro}</p>
        <Input
          label={catalogue.project.identifierLabel}
          value={identifier}
          error={identifierError ?? undefined}
          hint={catalogue.project.identifierHint}
          placeholder={catalogue.project.identifierPlaceholder}
          disabled={busy}
          autoFocus
          onChange={(event) => setIdentifier(event.target.value)}
        />
        <Select
          label={catalogue.project.visibilityLabel}
          value={visibility}
          error={visibilityError ?? undefined}
          hint={catalogue.project.visibilityHint}
          disabled={busy}
          options={VISIBILITY_OPTIONS}
          onChange={(event) => setVisibility(event.target.value as ProjectVisibility | "")}
        />
        {formError && <ErrorMessage message={formError} />}
      </form>
    </Dialog>
  );
}
