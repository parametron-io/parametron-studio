/* eslint-disable react-hooks/set-state-in-effect -- project/repository list effects synchronize async IPC results into view state. */
import { useEffect, useState } from "react";

import { browseProjects, type BrowseProject } from "../lib/browse";
import { reportFrontendError } from "../lib/diagnostics";
import { reportNetworkError, reportSessionError } from "../lib/requestStatus";
import type { AuthConnectionRequest } from "../lib/ipc";
import { Button, EmptyState, ErrorMessage, catalogue } from "../ui";

export interface ProjectsPageProps {
  connection: AuthConnectionRequest;
  authenticated: boolean;
  authError?: string | null;
  onOpenProject: (project: BrowseProject) => void;
  onOpenSettings: () => void;
}

function projectErrorMessage(error: unknown): string {
  if (typeof error === "object" && error !== null && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message) {
      return message;
    }
  }
  return error instanceof Error ? error.message : "Projects could not be loaded.";
}

export function ProjectsPage({
  connection,
  authenticated,
  authError = null,
  onOpenProject,
  onOpenSettings,
}: ProjectsPageProps) {
  const [projects, setProjects] = useState<BrowseProject[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!authenticated || !connection.baseUrl) {
      setProjects([]);
      setError(null);
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setError(null);
    browseProjects({ connection, includeArchived: false })
      .then((response) => {
        if (!active) {
          return;
        }
        setProjects(response.projects);
        setLoading(false);
      })
      .catch((listError: unknown) => {
        if (!active) {
          return;
        }
        reportFrontendError("projects", listError);
        reportNetworkError(listError);
        reportSessionError(listError);
        setProjects([]);
        setLoading(false);
        setError(projectErrorMessage(listError));
      });
    return () => {
      active = false;
    };
  }, [authenticated, connection]);

  if (!authenticated) {
    return (
      <section className="studio-page" aria-label={catalogue.projects.title}>
        {authError && <ErrorMessage message={authError} />}
        <EmptyState
          title={catalogue.projects.signedOutTitle}
          description={catalogue.projects.signedOutDescription}
          action={<Button onClick={onOpenSettings}>{catalogue.projects.openSettings}</Button>}
        />
      </section>
    );
  }

  return (
    <section className="studio-page" aria-label={catalogue.projects.title}>
      {authError && <ErrorMessage message={authError} />}
      {loading && (
        <p className="studio-status" role="status">
          {catalogue.projects.loading}
        </p>
      )}
      {error && <ErrorMessage title={catalogue.projects.errorTitle} message={error} />}
      {!loading && !error && projects.length === 0 && (
        <EmptyState title={catalogue.projects.emptyTitle} description={catalogue.projects.emptyDescription} />
      )}
      {projects.length > 0 && (
        <ul className="studio-list" aria-label={catalogue.projects.title}>
          {projects.map((project) => (
            <li key={project.id}>
              <button
                type="button"
                className="studio-list-row"
                aria-label={`${catalogue.projects.openProject} ${project.name}`}
                onClick={() => onOpenProject(project)}
              >
                <span className="studio-list-row-main">
                  <span className="studio-list-row-title">{project.name}</span>
                  <span className="studio-list-row-subtitle">{project.slug}</span>
                </span>
                <span className="studio-list-row-meta">
                  <span className="studio-meta-label">{catalogue.projects.visibilityLabel}:</span>{" "}
                  {project.visibility}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
