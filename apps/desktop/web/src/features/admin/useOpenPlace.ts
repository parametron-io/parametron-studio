import { useEffect, useRef } from "react";

import { browseProjects, browseRepositories } from "../../lib/browse";
import { reportFrontendError } from "../../lib/diagnostics";
import type { AuthConnectionRequest } from "../../lib/ipc";
import { reportNetworkError } from "../../lib/requestStatus";
import { showToast } from "../../lib/toast";
import type { AppRoute } from "../../shell/route";
import { catalogue } from "../../ui";

/**
 * Opens a project, or a repository in it, by slug. Admin pages know only the
 * names, but the pages behind them need the whole project and repository.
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

  const pageOf = async (projectSlug: string, repositorySlug?: string): Promise<AppRoute | null> => {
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
    return repository ? { name: "repository", project, repository, section: "files" } : null;
  };

  return async (projectSlug: string, repositorySlug?: string) => {
    try {
      const page = await pageOf(projectSlug, repositorySlug);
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
