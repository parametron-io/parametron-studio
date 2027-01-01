import { useCallback, useState, type RefObject } from "react";

import {
  adminProjectArchive,
  adminProjectGet,
  adminProjectsList,
  type AdminProject,
  type AdminProjectDetail,
  type AdminRepository,
  type RepositoryHolder,
} from "../../lib/adminProjects";
import { adminSettingsGet } from "../../lib/adminSettings";
import { adminUsersList, type AdminUser } from "../../lib/adminUsers";
import type { AuthConnectionRequest } from "../../lib/ipc";
import { errorCodeOf } from "../../lib/requestStatus";
import { showToast } from "../../lib/toast";
import type { AdminProjectRoute, AppRoute } from "../../shell/route";
import { Button, ErrorNote, catalogue } from "../../ui";
import { AdminPage, type AdminView } from "../admin/AdminPage";
import { ActionButton, LinkButton, Message } from "../admin/AdminParts";
import { adminPageStatus } from "../admin/adminStatus";
import { fill } from "../admin/adminText";
import { useAdminData } from "../admin/useAdminData";
import { useOpenPlace } from "../admin/useOpenPlace";
import { useRequest } from "../admin/useRequest";
import { timeText } from "../users/userText";
import { ProjectDetails, ProjectLead } from "./ProjectDetails";
import {
  ArchiveDialog,
  DeleteDialog,
  NewProjectDialog,
  ReleaseDialog,
  RepositoryDialog,
} from "./ProjectDialogs";
import { StorageUse } from "./ProjectParts";
import {
  PROJECT_FILTERS,
  countOf,
  defaultsOf,
  matchingProjects,
  problemText,
  type ProjectDefaults,
  type ProjectFilter,
  type ProjectForm,
} from "./projectText";
import "../serverSettings/settings.css";
import "../users/users.css";
import "./projects.css";

const text = catalogue.adminProjects;
const PAGE_INTERVAL_MS = 15000;

export interface ProjectsPagesProps {
  connection: AuthConnectionRequest;
  authenticated: boolean;
  isInstanceAdmin: boolean;
  /** Another request, or the computer, has no connection. */
  offline: boolean;
  route: AdminProjectRoute;
  currentUserId?: number;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onNavigate: (route: AppRoute, replace?: boolean) => void;
  /** There are changes that are not saved. */
  onUnsaved: (unsaved: boolean) => void;
  /** The server answered. */
  onAnswer: () => void;
  /** The server says that the user is not an administrator. */
  onForbidden: () => void;
}

interface ProjectsData {
  projects: AdminProject[];
  users: AdminUser[];
  defaults: ProjectDefaults;
  /** The project of the page that was loaded. Without `detail` it does not exist. */
  place: { slug: string; detail: AdminProjectDetail | null } | null;
}

/** With what it was opened for, so a refresh without it does not close the dialog. */
type OpenDialog =
  | { kind: "new" }
  | { kind: "archive" }
  | { kind: "delete" }
  | { kind: "repository"; repository: AdminRepository }
  | { kind: "release"; repository: AdminRepository; holder: RepositoryHolder };

function List({
  projects,
  filter,
  search,
  now,
  onFilter,
  onSearch,
  onOpen,
  onOpenUser,
}: {
  projects: AdminProject[];
  filter: ProjectFilter;
  search: string;
  now: Date;
  onFilter: (filter: ProjectFilter) => void;
  onSearch: (search: string) => void;
  onOpen: (project: AdminProject) => void;
  onOpenUser: (user: { id: number; username: string }) => void;
}) {
  const shown = matchingProjects(projects, filter, search);
  return (
    <section className="admin-box">
      <div className="users-tools">
        <input
          className="ui-input"
          type="search"
          aria-label={text.find}
          placeholder={text.findHint}
          value={search}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => onSearch(event.target.value)}
        />
        <div className="users-filters" role="group" aria-label={text.filtersLabel}>
          {PROJECT_FILTERS.map((item) => (
            <button
              type="button"
              key={item}
              className="users-chip"
              aria-pressed={item === filter}
              onClick={() => onFilter(item)}
            >
              {text.filters[item]} {countOf(projects, item)}
            </button>
          ))}
        </div>
      </div>
      {shown.length === 0 ? (
        <div className="admin-message">
          <h2>{text.noMatchTitle}</h2>
          <Button
            variant="secondary"
            onClick={(event) => {
              // The button goes, so the focus needs another place.
              event.currentTarget.closest("section")?.querySelector("input")?.focus();
              onSearch("");
              onFilter("all");
            }}
          >
            {text.clear}
          </Button>
        </div>
      ) : (
        <table className="admin-table projects-table">
          <thead>
            <tr>
              {Object.entries(text.columns).map(([key, label]) => (
                <th scope="col" key={key}>
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((project) => (
              <tr key={project.id}>
                <td>
                  <span className="projects-name">
                    <LinkButton onClick={() => onOpen(project)}>{project.name}</LinkButton>
                    {project.archived && <span className="users-tag">{text.archived}</span>}
                  </span>
                </td>
                <td>
                  <LinkButton onClick={() => onOpenUser(project.owner)}>
                    {project.owner.username}
                  </LinkButton>
                </td>
                <td>{project.repositories}</td>
                <td>
                  <StorageUse
                    used={project.storageUsedBytes}
                    limit={project.storageLimitBytes ?? null}
                  />
                </td>
                <td>{timeText(project.lastChangeAt, now)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** The project pages of the admin area: list and one project. */
export function ProjectsPages({
  connection,
  authenticated,
  isInstanceAdmin,
  offline,
  route,
  currentUserId,
  headingRef,
  onNavigate,
  onUnsaved,
  onAnswer,
  onForbidden,
}: ProjectsPagesProps) {
  const slug = route.name === "admin_project" ? route.projectSlug : null;
  const load = useCallback(async (): Promise<ProjectsData> => {
    const [projects, users, settings, place] = await Promise.all([
      adminProjectsList(connection),
      adminUsersList(connection),
      adminSettingsGet(connection),
      slug === null
        ? null
        : adminProjectGet({ connection, project: slug }).then(
            (detail) => ({ slug, detail }),
            (problem: unknown) => {
              if (errorCodeOf(problem) !== "not_found") {
                throw problem;
              }
              return { slug, detail: null };
            },
          ),
    ]);
    return { projects, users, defaults: defaultsOf(settings.settings), place };
  }, [connection, slug]);
  const { data, error, refresh, change } = useAdminData({
    load,
    enabled: authenticated && isInstanceAdmin,
    interval: PAGE_INTERVAL_MS,
    onAnswer,
    onForbidden,
  });
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<ProjectFilter>("all");
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const [dialogPage, setDialogPage] = useState(slug);
  if (dialogPage !== slug) {
    // Leaving a page closes its dialog.
    setDialogPage(slug);
    setDialog(null);
  }
  const open = useOpenPlace(connection, onNavigate);
  // The project of the page before this one is not shown while the new one loads.
  const place = data?.place?.slug === slug ? data?.place : null;
  const detail = place?.detail ?? null;

  const status = adminPageStatus({ authenticated, isInstanceAdmin, offline, error });
  const { paused } = status;
  const now = new Date();

  const openUser = ({ id, username }: { id: number; username: string }) =>
    onNavigate({ name: "user", userId: id, username });
  const openProject = (project: { slug: string; name: string }) =>
    onNavigate({ name: "admin_project", projectSlug: project.slug, projectName: project.name });
  const toList = (replace?: boolean) => onNavigate({ name: "admin_projects" }, replace);

  const changeDetail = (update: (detail: AdminProjectDetail) => AdminProjectDetail) => {
    change((previous) => ({
      ...previous,
      place: previous.place && {
        ...previous.place,
        detail: previous.place.detail && update(previous.place.detail),
      },
    }));
    void refresh();
  };
  const changeRepository = (id: number, update: (old: AdminRepository) => AdminRepository) =>
    changeDetail((previous) => ({
      ...previous,
      repositories: previous.repositories.map((item) => (item.id === id ? update(item) : item)),
    }));
  const setArchived = (archived: boolean) => {
    showToast(archived ? text.archivedDone : text.broughtBack);
    changeDetail((previous) => ({ ...previous, project: { ...previous.project, archived } }));
  };
  const onSaved = (changes: Partial<ProjectForm>, pullRequest?: number) => {
    const { ownerId, storageLimitBytes, maxRepositories, ...same } = changes;
    const owner = data?.users.find(({ id }) => id === ownerId);
    changeDetail((previous) => ({
      ...previous,
      approvalsPullRequest: pullRequest ?? previous.approvalsPullRequest,
      project: {
        ...previous.project,
        ...(same.name === undefined ? {} : { name: same.name }),
        ...(same.visibility === undefined ? {} : { visibility: same.visibility }),
        ...(owner ? { owner: { id: owner.id, username: owner.username } } : {}),
        ...(storageLimitBytes === undefined
          ? {}
          : { storageLimitBytes: storageLimitBytes ?? undefined }),
        ...(maxRepositories === undefined ? {} : { maxRepositories: maxRepositories ?? undefined }),
      },
    }));
    if (changes.name !== undefined && slug !== null) {
      onNavigate(
        { name: "admin_project", projectSlug: slug, projectName: changes.name },
        true,
      );
    }
  };

  const back = { label: text.all, onClick: () => toList() };
  const newButton = (
    <ActionButton paused={paused} onClick={() => setDialog({ kind: "new" })}>
      {text.add}
    </ActionButton>
  );
  const view = ((): AdminView | null => {
    if (!data) {
      return null;
    }
    if (slug === null) {
      return {
        title: text.title,
        lead: text.lead,
        actions: newButton,
        body:
          data.projects.length === 0 ? (
            <Message title={text.emptyTitle}>
              <p>{text.emptyText}</p>
              <div className="admin-actions">
                {newButton}
                <Button
                  variant="secondary"
                  onClick={() => onNavigate({ name: "server_settings" })}
                >
                  {text.reviewSettings}
                </Button>
              </div>
            </Message>
          ) : (
            <List
              projects={data.projects}
              filter={filter}
              search={search}
              now={now}
              onFilter={setFilter}
              onSearch={setSearch}
              onOpen={openProject}
              onOpenUser={openUser}
            />
          ),
      };
    }
    if (!place) {
      return null;
    }
    if (!detail) {
      return {
        title: route.name === "admin_project" ? route.projectName : text.title,
        back,
        body: (
          <Message title={text.goneTitle}>
            <p>{text.goneText}</p>
          </Message>
        ),
      };
    }
    const { project } = detail;
    return {
      back,
      title: project.name,
      lead: (
        <ProjectLead
          detail={detail}
          paused={paused}
          now={now}
          onOpenUser={openUser}
          onOpen={() => void open(project.slug)}
        />
      ),
      actions: project.archived ? (
        <>
          <BringBack
            connection={connection}
            project={project.slug}
            paused={paused}
            onDone={() => setArchived(false)}
            onRefused={() => void refresh()}
          />
          <ActionButton
            variant="danger"
            paused={paused}
            onClick={() => setDialog({ kind: "delete" })}
          >
            {text.delete}
          </ActionButton>
        </>
      ) : (
        <ActionButton
          variant="secondary"
          paused={paused}
          onClick={() => setDialog({ kind: "archive" })}
        >
          {text.archive}
        </ActionButton>
      ),
      body: (
        <>
          {project.archived && <div className="admin-note">{text.archivedNote}</div>}
          <ProjectDetails
            key={project.slug}
            connection={connection}
            detail={detail}
            users={data.users}
            defaults={data.defaults}
            paused={paused}
            now={now}
            headingRef={headingRef}
            onOpenUser={openUser}
            onOpen={(repository, pullRequest) => void open(project.slug, repository, pullRequest)}
            onRelease={(repository, holder) => setDialog({ kind: "release", repository, holder })}
            onSettings={(repository) => setDialog({ kind: "repository", repository })}
            onSaved={onSaved}
            onRefused={() => void refresh()}
            onUnsaved={onUnsaved}
          />
        </>
      ),
    };
  })();

  const openDialog = () => {
    if (!dialog || !data || status.denied) {
      return null;
    }
    const close = () => setDialog(null);
    const common = {
      connection,
      paused,
      onClose: close,
      onRefused: () => void refresh(),
    };
    if (dialog.kind === "new") {
      return (
        <NewProjectDialog
          {...common}
          projects={data.projects}
          users={data.users}
          defaults={data.defaults}
          currentUserId={currentUserId}
          onDone={(made) => {
            showToast(text.created);
            openProject(made);
          }}
        />
      );
    }
    if (!detail) {
      return null;
    }
    const { project } = detail;
    if (dialog.kind === "archive") {
      return (
        <ArchiveDialog
          {...common}
          detail={detail}
          onDone={() => {
            close();
            setArchived(true);
          }}
        />
      );
    }
    if (dialog.kind === "delete") {
      return (
        <DeleteDialog
          {...common}
          detail={detail}
          onDone={() => {
            showToast(text.deleted);
            change((previous) => ({
              ...previous,
              projects: previous.projects.filter((item) => item.slug !== project.slug),
            }));
            toList(true);
          }}
        />
      );
    }
    const repository =
      detail.repositories.find(({ id }) => id === dialog.repository.id) ?? dialog.repository;
    if (dialog.kind === "repository") {
      return (
        <RepositoryDialog
          {...common}
          detail={detail}
          repository={repository}
          defaults={data.defaults.repository}
          onDone={(changed) => {
            close();
            showToast(text.repositorySaved);
            changeRepository(repository.id, () => changed);
          }}
        />
      );
    }
    const { holder } = dialog;
    const others = repository.checkedOut.some(({ userId }) => userId !== holder.userId);
    const released = (free: boolean) => {
      close();
      showToast(
        free
          ? fill(catalogue.users.released, { repository: repository.name })
          : fill(text.releasedFrom, { name: holder.username, repository: repository.name }),
      );
      changeRepository(repository.id, (old) => ({
        ...old,
        checkedOut: old.checkedOut.filter(({ userId }) => userId !== holder.userId),
      }));
    };
    return (
      <ReleaseDialog
        {...common}
        project={project.slug}
        repository={repository.slug}
        holder={holder}
        now={now}
        onDone={() => released(!others)}
        onGone={() => released(false)}
      />
    );
  };

  return (
    <>
      <AdminPage
        name={text.title}
        view={view}
        loaded={view !== null}
        error={error}
        errorTitle={text.errorTitle}
        errorText={text.errorText}
        status={status}
        headingRef={headingRef}
        onRetry={() => void refresh()}
      />
      {openDialog()}
    </>
  );
}

function BringBack({
  connection,
  project,
  paused,
  onDone,
  onRefused,
}: {
  connection: AuthConnectionRequest;
  project: string;
  paused: boolean;
  onDone: () => void;
  onRefused: () => void;
}) {
  const { busy, error, run } = useRequest("admin-project-bring-back", problemText);
  return (
    <>
      <ActionButton
        paused={paused}
        disabled={busy}
        onClick={() =>
          void run(
            text.failed.bringBack,
            () => adminProjectArchive({ connection, project, archived: false }),
            onDone,
            () => {
              onRefused();
              return false;
            },
          )
        }
      >
        {text.bringBack}
      </ActionButton>
      {error && <ErrorNote error={error} />}
    </>
  );
}
