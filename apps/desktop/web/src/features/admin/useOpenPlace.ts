import { useEffect, useRef } from "react";

import { browseProjects, browseRepositories } from "../../lib/browse";
import { reportFrontendError } from "../../lib/diagnostics";
import type { AuthConnectionRequest } from "../../lib/ipc";
import { reportNetworkError } from "../../lib/requestStatus";
import { showToast } from "../../lib/toast";
import type { AppRoute } from "../../shell/route";
import { catalogue } from "../../ui";

/** The repository with the configuration of a project. */
export const CONFIG_REPOSITORY = ".parametron";

/**
 * Opens a project, a repository in it, or a pull request there, by slug. Admin
 * pages know only the names, but the pages behind them need the whole project
 * and repository.
 */
export function useOpenPlace(
  connection: AuthConnectionRequest,
  onNavigate: (route: AppRoute) => void,
) {
  const activeRef = useRef(true);
  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
    };
  }, []);

  const pageOf = async (
    projectSlug: string,
    repositorySlug?: string,
    pullRequest?: number,
  ): Promise<AppRoute | null> => {
    const { projects } = await browseProjects({ connection, includeArchived: true });
    const project = projects.find((item) => item.slug === projectSlug);
    if (!project || !repositorySlug) {
      return project ? { name: "project", project } : null;
    }
    const { repositories } = await browseRepositories({
      connection,
      project: projectSlug,
      includeArchived: true,
    });
    const repository = repositories.find((item) => item.slug === repositorySlug);
    if (!repository) {
      return null;
    }
    return pullRequest === undefined
      ? { name: "repository", project, repository, section: "files" }
      : { name: "repository", project, repository, section: "work_items", pullRequest };
  };

  return async (projectSlug: string, repositorySlug?: string, pullRequest?: number) => {
    try {
      const page = await pageOf(projectSlug, repositorySlug, pullRequest);
      if (!activeRef.current) {
        return;
      }
      if (page) {
        onNavigate(page);
      } else {
        showToast(catalogue.admin.openFailed, "error");
      }
    } catch (error: unknown) {
      if (activeRef.current) {
        showToast(catalogue.admin.openFailed, "error");
        reportNetworkError(error);
        reportFrontendError("admin-open", error);
      }
    }
  };
}
