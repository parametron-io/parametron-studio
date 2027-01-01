import { useMemo } from "react";

import { BrowserWorkspace } from "../features/browser/BrowserWorkspace";
import { WorkItemsWorkspace } from "../features/workflow/WorkItemsWorkspace";
import { WorkspacePanel } from "../features/workspace/WorkspacePanel";
import type { BrowseProject, BrowseRepository } from "../lib/browse";
import type { AuthConnectionRequest } from "../lib/ipc";
import { catalogue } from "../ui";
import type { RepositorySection } from "./route";

export interface RepositoryPageProps {
  connection: AuthConnectionRequest;
  authenticated: boolean;
  project: BrowseProject;
  repository: BrowseRepository;
  section: RepositorySection;
  /** The pull request that is open first in the work items. */
  pullRequest?: number;
  defaultWorkspaceFolder?: string;
  online?: boolean;
  currentUsername?: string;
  onSectionChange: (section: RepositorySection) => void;
}

export function RepositoryPage({
  connection,
  authenticated,
  project,
  repository,
  section,
  pullRequest,
  defaultWorkspaceFolder,
  online = true,
  currentUsername,
  onSectionChange,
}: RepositoryPageProps) {
  const browserScope = useMemo(() => ({ project, repository }), [project, repository]);
  const repositoryScope = useMemo(
    () => ({ projectSlug: project.slug, repository, project }),
    [project, repository],
  );
  const sections: Array<{ value: RepositorySection; label: string }> = [
    { value: "files", label: catalogue.repository.files },
    { value: "workspace", label: catalogue.repository.workspace },
    { value: "work_items", label: catalogue.repository.workItems },
  ];

  return (
    <section className="studio-page studio-repository-page" aria-label={repository.name}>
      <div className="studio-repository-meta">
        <span className="studio-mono">{repository.slug}</span>
        <span>
          {catalogue.repository.branchLabel}: {repository.defaultBranch}
        </span>
      </div>
      <div
        className="studio-section-tabs"
        role="tablist"
        aria-label={catalogue.repository.tabsLabel}
      >
        {sections.map((item) => (
          <button
            key={item.value}
            type="button"
            role="tab"
            id={`repository-tab-${item.value}`}
            aria-selected={section === item.value}
            aria-controls={`repository-panel-${item.value}`}
            className="studio-section-tab"
            onClick={() => onSectionChange(item.value)}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div
        id={`repository-panel-${section}`}
        role="tabpanel"
        aria-labelledby={`repository-tab-${section}`}
        className="studio-repository-panel"
      >
        {section === "files" && (
          <BrowserWorkspace
            key={`files-${repository.id}`}
            connection={connection}
            authenticated={authenticated}
            currentUsername={currentUsername}
            scope={browserScope}
          />
        )}
        {section === "workspace" && (
          <WorkspacePanel
            key={`workspace-${repository.id}`}
            connection={connection}
            authenticated={authenticated}
            repositoryScope={repositoryScope}
            defaultWorkspaceFolder={defaultWorkspaceFolder}
            online={online}
            currentUsername={currentUsername}
          />
        )}
        {section === "work_items" && (
          <WorkItemsWorkspace
            key={`work-items-${repository.id}`}
            connection={connection}
            authenticated={authenticated}
            online={online}
            currentUsername={currentUsername}
            defaultWorkspaceFolder={defaultWorkspaceFolder}
            pullRequest={pullRequest}
            scope={repositoryScope}
          />
        )}
      </div>
    </section>
  );
}
