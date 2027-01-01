/* eslint-disable react-hooks/set-state-in-effect -- project list effects synchronize async IPC results into view state. */
import { useEffect, useRef, useState } from "react";

import { browseProjects, type BrowseProject } from "../lib/browse";
import { reportFrontendError } from "../lib/diagnostics";
import { errorMessageOf } from "../lib/errors";
import type { AuthConnectionRequest } from "../lib/ipc";
import { projectsFullText, type ProjectCreation } from "../lib/limits";
import { isNetworkError, reportNetworkError, reportSessionError } from "../lib/requestStatus";
import { Button, EmptyState, ErrorMessage, catalogue } from "../ui";
import { LimitedButton } from "./LimitedButton";
import { NewProjectDialog } from "./NewProjectDialog";

export interface ProjectsPageProps {
  connection: AuthConnectionRequest;
  authenticated: boolean;
  online?: boolean;
  authError?: string | null;
  onOpenProject: (project: BrowseProject) => void;
  onOpenSettings: () => void;
  /** The page title says "No projects yet" when the list is loaded and empty. */
  onEmptyChange?: (empty: boolean) => void;
  creation?: ProjectCreation;
  /** The number of projects, the role or the limit is not what it was. */
  onCreationChange?: () => void;
}

function sortProjects(items: BrowseProject[]): BrowseProject[] {
  return [...items]
    .filter((project) => !project.archivedAt && !project.deletedAt)
    .sort((left, right) => left.slug.localeCompare(right.slug) || left.id - right.id);
}

export function ProjectsPage({
  connection,
  authenticated,
  online = true,
  authError = null,
  onOpenProject,
  onOpenSettings,
  onEmptyChange,
  creation = { kind: "open" },
  onCreationChange,
}: ProjectsPageProps) {
  const [projects, setProjects] = useState<BrowseProject[]>([]);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [networkError, setNetworkError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!authenticated || !connection.baseUrl) {
      setProjects([]);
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
    setLoaded(false);
    setError(null);
    setNetworkError(null);
    browseProjects({ connection, includeArchived: false })
      .then((response) => {
        if (!active) {
          return;
        }
        setProjects(sortProjects(response.projects));
        setLoaded(true);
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
        const message = errorMessageOf(listError, "Projects could not be loaded.");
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
  }, [authenticated, connection, online, reloadNonce]);

  const refreshProjects = async (
    forConnection: AuthConnectionRequest,
  ): Promise<BrowseProject[]> => {
    let response;
    try {
      response = await browseProjects({
        connection: forConnection,
        includeArchived: false,
      });
    } catch (refreshError: unknown) {
      reportFrontendError("projects-refresh", refreshError);
      reportNetworkError(refreshError);
      reportSessionError(refreshError);
      throw refreshError;
    }
    const sorted = sortProjects(response.projects);
    if (mountedRef.current) {
      setProjects(sorted);
      setLoaded(true);
      setLoading(false);
      setError(null);
      setNetworkError(null);
    }
    return sorted;
  };

  const offline = !online || Boolean(networkError);
  const loadedEmpty = authenticated && loaded && !offline && !error && projects.length === 0;

  useEffect(() => {
    onEmptyChange?.(loadedEmpty);
    return () => onEmptyChange?.(false);
  }, [loadedEmpty, onEmptyChange]);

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

  const newProject = creation.kind !== "forbidden" && (
    <LimitedButton
      reason={creation.kind === "full" ? projectsFullText(creation.owned, creation.limit) : null}
      onClick={() => setCreateOpen(true)}
    >
      {catalogue.projects.newProject}
    </LimitedButton>
  );
  const trimmedQuery = query.trim().toLowerCase();
  const filteredProjects = trimmedQuery
    ? projects.filter((project) => project.name.toLowerCase().includes(trimmedQuery))
    : projects;

  return (
    <section className="studio-page" aria-label={catalogue.projects.title}>
      {authError && <ErrorMessage message={authError} />}
      {!loadedEmpty && (
        <div className="studio-projects-toolbar">
          <input
            type="text"
            className="ui-input studio-projects-filter"
            aria-label={catalogue.projects.filterLabel}
            placeholder={catalogue.projects.filterPlaceholder}
            value={query}
            disabled={offline}
            onChange={(event) => setQuery(event.target.value)}
          />
          {!offline && newProject}
        </div>
      )}
      {loading && (
        <p className="studio-status" role="status">
          {catalogue.projects.loading}
        </p>
      )}
      {offline && (
        <EmptyState
          title={catalogue.projects.offlineTitle}
          description={
            networkError
              ? `${catalogue.projects.offlineDescription} ${networkError}`
              : catalogue.projects.offlineDescription
          }
          action={
            <Button variant="secondary" onClick={() => setReloadNonce((value) => value + 1)}>
              {catalogue.projects.retry}
            </Button>
          }
        />
      )}
      {!offline && error && (
        <>
          <ErrorMessage title={catalogue.projects.errorTitle} message={error} />
          <div className="studio-projects-error-action">
            <Button variant="secondary" onClick={() => setReloadNonce((value) => value + 1)}>
              {catalogue.projects.retry}
            </Button>
          </div>
        </>
      )}
      {loadedEmpty && newProject && (
        <div className="studio-projects-none">
          <h2>{catalogue.projects.noneCreateTitle}</h2>
          {newProject}
        </div>
      )}
      {!offline && !error && projects.length > 0 && filteredProjects.length === 0 && (
        <EmptyState
          title={catalogue.projects.filterEmptyTitle}
          description={catalogue.projects.filterEmptyDescription}
        />
      )}
      {!offline && !error && filteredProjects.length > 0 && (
        <ul className="studio-list studio-projects-list" aria-label={catalogue.projects.title}>
          {filteredProjects.map((project) => (
            <li key={project.id}>
              <button
                type="button"
                className="studio-list-row"
                aria-label={`${catalogue.projects.openProject} ${project.name}`}
                onClick={() => onOpenProject(project)}
              >
                <span className="studio-list-row-main">
                  <span className="studio-list-row-title">{project.name}</span>
                  {project.description && (
                    <span className="studio-list-row-subtitle">{project.description}</span>
                  )}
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
      {createOpen && (
        <NewProjectDialog
          connection={connection}
          creation={creation}
          onLimit={onCreationChange}
          onClose={() => setCreateOpen(false)}
          onCreated={(project) => {
            onCreationChange?.();
            setCreateOpen(false);
            setProjects((previous) =>
              sortProjects([
                ...previous.filter(
                  (existing) => existing.id !== project.id && existing.slug !== project.slug,
                ),
                project,
              ]),
            );
            setQuery("");
            onOpenProject(project);
          }}
          refreshProjects={refreshProjects}
        />
      )}
    </section>
  );
}
