/* eslint-disable react-hooks/set-state-in-effect -- project/repository list effects synchronize async IPC results into view state. */
import { useEffect, useState } from "react";

import { browseRepositories, type BrowseProject, type BrowseRepository } from "../lib/browse";
import { reportFrontendError } from "../lib/diagnostics";
import { reportNetworkError, reportSessionError } from "../lib/requestStatus";
import type { AuthConnectionRequest } from "../lib/ipc";
import { EmptyState, ErrorMessage, catalogue } from "../ui";

export interface ProjectPageProps {
  connection: AuthConnectionRequest;
  authenticated: boolean;
  project: BrowseProject;
  onOpenRepository: (repository: BrowseRepository) => void;
}

function repositoryErrorMessage(error: unknown): string {
  if (typeof error === "object" && error !== null && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message) {
      return message;
    }
  }
  return error instanceof Error ? error.message : "Repositories could not be loaded.";
}

export function ProjectPage({
  connection,
  authenticated,
  project,
  onOpenRepository,
}: ProjectPageProps) {
  const [repositories, setRepositories] = useState<BrowseRepository[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!authenticated || !connection.baseUrl) {
      setRepositories([]);
      setError(null);
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setError(null);
    browseRepositories({ connection, project: project.slug, includeArchived: false })
      .then((response) => {
        if (!active) {
          return;
        }
        setRepositories(response.repositories);
        setLoading(false);
      })
      .catch((listError: unknown) => {
        if (!active) {
          return;
        }
        reportFrontendError("project-repositories", listError);
        reportNetworkError(listError);
        reportSessionError(listError);
        setRepositories([]);
        setLoading(false);
        setError(repositoryErrorMessage(listError));
      });
    return () => {
      active = false;
    };
  }, [authenticated, connection, project.slug]);

  if (!authenticated) {
    return (
      <section className="studio-page" aria-label={catalogue.project.repositoriesTitle}>
        <EmptyState title={catalogue.project.signedOutTitle} />
      </section>
    );
  }

  return (
    <section className="studio-page" aria-label={catalogue.project.repositoriesTitle}>
      <h2 className="studio-section-title">{catalogue.project.repositoriesTitle}</h2>
      {loading && (
        <p className="studio-status" role="status">
          {catalogue.project.loading}
        </p>
      )}
      {error && <ErrorMessage title={catalogue.project.errorTitle} message={error} />}
      {!loading && !error && repositories.length === 0 && (
        <EmptyState
          title={catalogue.project.emptyTitle}
          description={catalogue.project.emptyDescription}
        />
      )}
      {repositories.length > 0 && (
        <ul className="studio-list" aria-label={catalogue.project.repositoriesTitle}>
          {repositories.map((repository) => (
            <li key={repository.id}>
              <button
                type="button"
                className="studio-list-row"
                aria-label={`${catalogue.project.openRepository} ${repository.name}`}
                onClick={() => onOpenRepository(repository)}
              >
                <span className="studio-list-row-main">
                  <span className="studio-list-row-title">{repository.name}</span>
                  <span className="studio-list-row-subtitle">{repository.slug}</span>
                </span>
                <span className="studio-list-row-meta">
                  <span className="studio-meta-label">
                    {catalogue.project.defaultBranchLabel}:
                  </span>{" "}
                  {repository.defaultBranch}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
