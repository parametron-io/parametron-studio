/* eslint-disable react-hooks/set-state-in-effect -- project/repository list effects synchronize async IPC results into view state. */
import { useEffect, useRef, useState } from "react";

import { browseRepositories, type BrowseProject, type BrowseRepository } from "../lib/browse";
import { reportFrontendError } from "../lib/diagnostics";
import { errorMessageOf } from "../lib/errors";
import type { AuthConnectionRequest } from "../lib/ipc";
import { repositoriesFullText } from "../lib/limits";
import { isNetworkError, reportNetworkError, reportSessionError } from "../lib/requestStatus";
import { Button, EmptyState, ErrorMessage, catalogue } from "../ui";
import { ProjectStorage } from "../features/project/ProjectStorage";
import { ProjectTeamsPage } from "../features/project/ProjectTeamsPage";
import { ProjectWorkflowsPage } from "../features/project/ProjectWorkflowsPage";
import { LimitedButton } from "./LimitedButton";
import { NewRepositoryDialog } from "./NewRepositoryDialog";

export interface ProjectPageProps {
  connection: AuthConnectionRequest;
  authenticated: boolean;
  online?: boolean;
  currentUsername?: string;
  /** May add users to the server. */
  isInstanceAdmin?: boolean;
  /** This person owns the project, and the server has limits that only admins change. */
  showStorage?: boolean;
  project: BrowseProject;
  onOpenRepository: (repository: BrowseRepository) => void;
}

function visibleRepositories(items: BrowseRepository[]): BrowseRepository[] {
  return [...items]
    .filter(
      (repository) =>
        !repository.isConfigRepo && !repository.archivedAt,
    )
    .sort((left, right) => left.slug.localeCompare(right.slug) || left.id - right.id);
}

export function ProjectPage({
  connection,
  authenticated,
  online = true,
  currentUsername,
  isInstanceAdmin = false,
  showStorage = false,
  project,
  onOpenRepository,
}: ProjectPageProps) {
  const [section, setSection] = useState<"repositories" | "workflows" | "teams">("repositories");
  const [repositories, setRepositories] = useState<BrowseRepository[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [networkError, setNetworkError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  // The server tells the limit only when it refuses. Loading the list again tries anew.
  const [repositoryLimit, setRepositoryLimit] = useState<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setSection("repositories");
  }, [project.slug]);

  useEffect(() => {
    setRepositoryLimit(null);
    if (!authenticated || !connection.baseUrl) {
      setRepositories([]);
      setError(null);
      setNetworkError(null);
      setLoading(false);
      setCreateOpen(false);
      return;
    }
    if (!online) {
      setLoading(false);
      setError(null);
      setNetworkError(null);
      return;
    }
    let active = true;
    setLoading(true);
    setError(null);
    setNetworkError(null);
    browseRepositories({ connection, project: project.slug, includeArchived: false })
      .then((response) => {
        if (!active) {
          return;
        }
        setRepositories(visibleRepositories(response.repositories));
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
        const message = errorMessageOf(listError, "Repositories could not be loaded.");
        if (isNetworkError(listError)) {
          setNetworkError(message);
          setError(null);
        } else {
          setError(message);
          setNetworkError(null);
        }
      });
    return () => {
      active = false;
    };
  }, [authenticated, connection, online, project.slug, reloadNonce]);

  useEffect(() => {
    if (repositoryLimit === null || createOpen) {
      return;
    }
    const reload = () => setReloadNonce((value) => value + 1);
    window.addEventListener("focus", reload);
    return () => window.removeEventListener("focus", reload);
  }, [createOpen, repositoryLimit]);

  const refreshRepositories = async (
    forConnection: AuthConnectionRequest,
  ): Promise<BrowseRepository[]> => {
    let response;
    try {
      response = await browseRepositories({
        connection: forConnection,
        project: project.slug,
        includeArchived: false,
      });
    } catch (refreshError: unknown) {
      reportFrontendError("project-repositories-refresh", refreshError);
      reportNetworkError(refreshError);
      reportSessionError(refreshError);
      throw refreshError;
    }
    const sorted = visibleRepositories(response.repositories);
    if (mountedRef.current) {
      setRepositories(sorted);
      setLoading(false);
      setError(null);
      setNetworkError(null);
    }
    return sorted;
  };

  if (!authenticated) {
    return (
      <section className="studio-page" aria-label={catalogue.project.repositoriesTitle}>
        <EmptyState title={catalogue.project.signedOutTitle} />
      </section>
    );
  }

  const offline = !online || Boolean(networkError);
  const limitReason =
    repositoryLimit === null ? null : repositoriesFullText(repositoryLimit, repositories.length);
  const loadedEmpty = !loading && !offline && !error && repositories.length === 0;

  return (
    <section className="studio-page" aria-label={catalogue.project.repositoriesTitle}>
      <div
        className="studio-section-tabs"
        role="tablist"
        aria-label="Project sections"
      >
        <button
          type="button"
          role="tab"
          aria-selected={section === "repositories"}
          className="studio-section-tab"
          onClick={() => setSection("repositories")}
        >
          {catalogue.project.repositoriesTab}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={section === "workflows"}
          className="studio-section-tab"
          onClick={() => setSection("workflows")}
        >
          {catalogue.project.workflowsTab}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={section === "teams"}
          className="studio-section-tab"
          onClick={() => setSection("teams")}
        >
          {catalogue.project.teamsTab}
        </button>
      </div>
      {section === "teams" && (
        <ProjectTeamsPage
          connection={connection}
          authenticated={authenticated}
          online={online}
          projectSlug={project.slug}
          projectName={project.name}
          currentUsername={currentUsername}
          isInstanceAdmin={isInstanceAdmin}
        />
      )}
      {section === "workflows" && (
        <ProjectWorkflowsPage
          connection={connection}
          authenticated={authenticated}
          online={online}
          projectSlug={project.slug}
          projectName={project.name}
          currentUsername={currentUsername}
        />
      )}
      {section === "workflows" && showStorage && (
        <ProjectStorage connection={connection} projectSlug={project.slug} online={online} />
      )}
      {section === "repositories" && (
        <>
      <div className="studio-repositories-header">
        <h2 className="studio-section-title">{catalogue.project.repositoriesTitle}</h2>
        {!loadedEmpty && !offline && (
          <LimitedButton reason={limitReason} onClick={() => setCreateOpen(true)}>
            {catalogue.project.newRepository}
          </LimitedButton>
        )}
      </div>
      {loading && (
        <p className="studio-status" role="status">
          {catalogue.project.loading}
        </p>
      )}
      {offline && (
        <EmptyState
          title={catalogue.project.offlineTitle}
          description={
            networkError
              ? `${catalogue.project.offlineDescription} ${networkError}`
              : catalogue.project.offlineDescription
          }
          action={
            <Button variant="secondary" onClick={() => setReloadNonce((value) => value + 1)}>
              {catalogue.project.retry}
            </Button>
          }
        />
      )}
      {!offline && error && (
        <>
          <ErrorMessage title={catalogue.project.errorTitle} message={error} />
          <div className="studio-projects-error-action">
            <Button variant="secondary" onClick={() => setReloadNonce((value) => value + 1)}>
              {catalogue.project.retry}
            </Button>
          </div>
        </>
      )}
      {!offline && loadedEmpty && (
        <EmptyState
          title={catalogue.project.emptyTitle}
          description={catalogue.project.emptyDescription}
          action={
            <LimitedButton reason={limitReason} onClick={() => setCreateOpen(true)}>
              {catalogue.project.emptyAction}
            </LimitedButton>
          }
        />
      )}
      {!offline && !error && repositories.length > 0 && (
        <ul className="studio-list" aria-label={catalogue.project.repositoriesTitle}>
          {repositories.map((repository) => (
            <li key={repository.id}>
              <button
                type="button"
                className="studio-list-row"
                aria-label={`${catalogue.project.openRepository} ${repository.slug}`}
                onClick={() => onOpenRepository(repository)}
              >
                <span className="studio-list-row-main">
                  <span className="studio-list-row-title studio-identifier-title">{repository.slug}</span>
                </span>
                <span className="studio-list-row-meta">
                  <span>
                    <span className="studio-meta-label">{catalogue.project.visibilityLabel}:</span>{" "}
                    {repository.visibility}
                  </span>
                  <span>
                    <span className="studio-meta-label">
                      {catalogue.project.defaultBranchLabel}:
                    </span>{" "}
                    {repository.defaultBranch}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {createOpen && (
        <NewRepositoryDialog
          connection={connection}
          projectSlug={project.slug}
          repositoryCount={repositories.length}
          onLimit={setRepositoryLimit}
          onClose={() => setCreateOpen(false)}
          onCreated={(repository) => {
            setCreateOpen(false);
            setRepositories((previous) =>
              visibleRepositories([
                ...previous.filter(
                  (existing) => existing.id !== repository.id && existing.slug !== repository.slug,
                ),
                repository,
              ]),
            );
            onOpenRepository(repository);
          }}
          refreshRepositories={refreshRepositories}
        />
      )}
        </>
      )}
    </section>
  );
}
