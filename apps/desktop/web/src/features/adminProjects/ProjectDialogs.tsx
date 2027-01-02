import { useId, useRef, useState, type FormEvent, type ReactNode } from "react";

import {
  adminProjectArchive,
  adminProjectCreate,
  adminProjectDelete,
  adminRepositoryRelease,
  adminRepositoryUpdate,
  type AdminProject,
  type AdminProjectDetail,
  type AdminRepository,
  type RepositoryHolder,
} from "../../lib/adminProjects";
import type { AdminUser } from "../../lib/adminUsers";
import type { AuthConnectionRequest } from "../../lib/ipc";
import { suggestProjectIdentifier } from "../../lib/projectIdentifier";
import { errorCodeOf } from "../../lib/requestStatus";
import { BusyLabel } from "../../shell/AuthCard";
import { Button, Dialog, ErrorNote, Input, Select, catalogue } from "../../ui";
import { ActionButton } from "../admin/AdminParts";
import { fill, inSentence } from "../admin/adminText";
import { useRequest } from "../admin/useRequest";
import { Check } from "../users/UserParts";
import { timeText } from "../users/userText";
import {
  changesOf,
  fileChoices,
  fileSizeText,
  ownerChoices,
  ownerNote,
  problemText,
  repositoryFormOf,
  repositoryVisibilityChoices,
  startsWithText,
  visibilityText,
  withRepositoryChanges,
  type Choice,
  type ProjectDefaults,
  type RepositoryForm,
} from "./projectText";

const text = catalogue.adminProjects;

interface DialogProps {
  connection: AuthConnectionRequest;
  paused: boolean;
  onClose: () => void;
}

/** Cancel, and one button that does it. While it works the dialog stays. */
export function Ask({
  title,
  action,
  danger = false,
  form,
  paused,
  busy = false,
  reason,
  extra,
  focusCancel = true,
  onClose,
  onAction,
  children,
}: {
  title: string;
  action: string;
  danger?: boolean;
  /** Id of the form that the button sends. */
  form?: string;
  paused: boolean;
  busy?: boolean;
  /** Why it cannot be done. */
  reason?: string;
  /** A button before the others. */
  extra?: ReactNode;
  focusCancel?: boolean;
  onClose: () => void;
  onAction?: () => void;
  children: ReactNode;
}) {
  const close = () => {
    if (!busy) {
      onClose();
    }
  };
  return (
    <Dialog
      open
      className="admin-dialog"
      closeButton={false}
      title={title}
      onClose={close}
      footer={
        <>
          {extra}
          <Button
            variant="secondary"
            data-dialog-focus={focusCancel || undefined}
            disabled={busy}
            onClick={close}
          >
            {text.cancel}
          </Button>
          <ActionButton
            variant={danger ? "danger" : "primary"}
            type={form ? "submit" : "button"}
            form={form}
            paused={paused}
            disabled={busy}
            reason={reason}
            onClick={onAction}
          >
            {busy ? <BusyLabel>{action}</BusyLabel> : action}
          </ActionButton>
        </>
      }
    >
      {children}
    </Dialog>
  );
}

const optionsOf = (choices: Choice<unknown>[]) =>
  choices.map(({ key, label }) => ({ value: key, label }));

export function NewProjectDialog({
  connection,
  paused,
  projects,
  users,
  defaults,
  currentUserId,
  onClose,
  onDone,
}: DialogProps & {
  projects: AdminProject[];
  users: AdminUser[];
  defaults: ProjectDefaults;
  currentUserId?: number;
  onDone: (made: { slug: string; name: string }) => void;
}) {
  const formId = useId();
  const nameRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState<string>();
  const [chosen, setChosen] = useState(currentUserId);
  const { busy, error, run } = useRequest("admin-project-create", problemText);
  const owners = ownerChoices(users, undefined, chosen);
  const owner = owners.find(({ id }) => id === chosen) ?? owners[0];
  const note = ownerNote(users.find(({ id }) => id === owner?.id));

  const refuse = (problem: string) => {
    setNameError(problem);
    nameRef.current?.focus();
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (paused || busy || !owner) {
      return;
    }
    const wanted = name.trim();
    const slug = suggestProjectIdentifier(wanted);
    if (!slug) {
      refuse(wanted ? text.nameLetters : text.nameMissing);
      return;
    }
    if (projects.some((project) => project.slug === slug)) {
      refuse(text.nameTaken);
      return;
    }
    setNameError(undefined);
    void run(
      text.failed.create,
      () => adminProjectCreate({ connection, slug, name: wanted, ownerId: owner.id }),
      onDone,
      (problem) => {
        const code = errorCodeOf(problem);
        const ofName = ["project_exists", "invalid_name", "invalid_slug"].includes(code);
        if (ofName) {
          refuse(problemText(code) ?? text.nameMissing);
        }
        return ofName;
      },
    );
  };
  return (
    <Ask
      title={text.newTitle}
      action={text.create}
      form={formId}
      paused={paused}
      busy={busy}
      focusCancel={false}
      onClose={onClose}
    >
      <form id={formId} className="users-form" noValidate onSubmit={submit}>
        <Input
          ref={nameRef}
          data-dialog-focus
          label={text.name}
          error={nameError}
          value={name}
          readOnly={paused}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => {
            setName(event.target.value);
            setNameError(undefined);
          }}
        />
        <Select
          label={text.owner}
          options={owners.map(({ id, label }) => ({ value: String(id), label }))}
          hint={note}
          value={owner ? String(owner.id) : ""}
          onChange={(event) => setChosen(Number(event.target.value))}
        />
        <p className="projects-start">{startsWithText(defaults)}</p>
        {error && <ErrorNote error={error} />}
      </form>
    </Ask>
  );
}

export function OwnerDialog({
  project,
  owner,
  former,
  paused,
  onClose,
  onConfirm,
}: {
  project: string;
  owner: string;
  former: string;
  paused: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <Ask
      title={fill(text.ownerTitle, { name: owner })}
      action={text.ownerChange}
      paused={paused}
      onClose={onClose}
      onAction={onConfirm}
    >
      <p>{fill(text.ownerText, { name: owner, project })}</p>
      <div className="admin-note admin-note-warn">{fill(text.ownerFormer, { name: former })}</div>
    </Ask>
  );
}

interface ProjectDialogProps extends DialogProps {
  detail: AdminProjectDetail;
  onDone: () => void;
  /** The server refused something, so the page may be out of date. */
  onRefused: () => void;
}

export function ArchiveDialog({
  connection,
  detail: { project, repositories },
  paused,
  onClose,
  onDone,
  onRefused,
}: ProjectDialogProps) {
  const { busy, error, run } = useRequest("admin-project-archive", problemText);
  const blocked = repositories.some(({ checkedOut }) => checkedOut.length > 0);
  return (
    <Ask
      title={text.archiveTitle}
      action={text.archiveProject}
      paused={paused}
      busy={busy}
      reason={blocked ? text.archiveCheckedOut : undefined}
      onClose={onClose}
      onAction={() =>
        void run(
          text.failed.archive,
          () => adminProjectArchive({ connection, project: project.slug, archived: true }),
          onDone,
          () => {
            onRefused();
            return false;
          },
        )
      }
    >
      <p>{text.archiveText}</p>
      {blocked && <div className="admin-note admin-note-warn">{text.archiveCheckedOut}</div>}
      {error && <ErrorNote error={error} />}
    </Ask>
  );
}

export function DeleteDialog({
  connection,
  detail: { project },
  paused,
  onClose,
  onDone,
  onRefused,
}: ProjectDialogProps) {
  const formId = useId();
  const [typed, setTyped] = useState("");
  const { busy, error, run } = useRequest("admin-project-delete", problemText);
  const label = fill(text.deleteConfirm, { name: project.name });
  const confirmed = typed === project.name;
  return (
    <Ask
      title={text.deleteTitle}
      action={text.deleteProject}
      danger
      form={formId}
      paused={paused}
      busy={busy}
      reason={confirmed ? undefined : label}
      focusCancel={false}
      onClose={onClose}
    >
      <p>{text.deleteText}</p>
      <form
        id={formId}
        className="users-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (paused || !confirmed) {
            return;
          }
          void run(
            text.failed.delete,
            () => adminProjectDelete({ connection, project: project.slug }),
            onDone,
            () => {
              onRefused();
              return false;
            },
          );
        }}
      >
        <Input
          data-dialog-focus
          label={label}
          value={typed}
          readOnly={paused}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => setTyped(event.target.value)}
        />
        {error && <ErrorNote error={error} />}
      </form>
    </Ask>
  );
}

export function ReleaseDialog({
  connection,
  project,
  repository,
  holder,
  paused,
  now,
  onClose,
  onDone,
  onGone,
  onRefused,
}: DialogProps & {
  project: string;
  repository: string;
  holder: RepositoryHolder;
  now: Date;
  onDone: () => void;
  /** They have checked it in meanwhile. */
  onGone: () => void;
  onRefused: () => void;
}) {
  const words = catalogue.users;
  const { busy, error, run } = useRequest("admin-repository-release", problemText);
  return (
    <Ask
      title={fill(words.releaseTitle, { repository })}
      action={text.release}
      danger
      paused={paused}
      busy={busy}
      onClose={onClose}
      onAction={() =>
        void run(
          text.failed.release,
          () =>
            adminRepositoryRelease({ connection, project, repository, userId: holder.userId }),
          onDone,
          (problem) => {
            if (errorCodeOf(problem) === "not_checked_out") {
              onGone();
              return true;
            }
            onRefused();
            return false;
          },
        )
      }
    >
      <p>
        {fill(words.releaseText, {
          name: holder.username,
          since: inSentence(timeText(holder.since, now)),
        })}
      </p>
      <div className="admin-note admin-note-warn">{words.releaseWarning}</div>
      {error && <ErrorNote error={error} />}
    </Ask>
  );
}

interface RepositoryDrafts extends RepositoryForm {
  archived: boolean;
}

/** Of a request that did only its first part. */
class HalfDone {
  constructor(
    readonly title: string,
    readonly problem: unknown,
  ) {}
}

export function RepositoryDialog({
  connection,
  detail: { project },
  repository,
  defaults,
  paused,
  onClose,
  onDone,
  onRefused,
}: Omit<ProjectDialogProps, "onDone"> & {
  repository: AdminRepository;
  defaults: RepositoryForm;
  onDone: (changed: AdminRepository) => void;
}) {
  const formId = useId();
  const [drafts, setDrafts] = useState<Partial<RepositoryDrafts>>({});
  const { busy, error, run, fail } = useRequest("admin-repository-save", problemText);
  const saved: RepositoryDrafts = {
    ...repositoryFormOf(repository),
    archived: repository.archived,
  };
  const form = { ...saved, ...drafts };
  const { archived: nowArchived, ...chosen } = form;
  const { archived, ...settings } = changesOf(saved, drafts);
  const hasSettings = Object.keys(settings).length > 0;
  const checkedOut = repository.checkedOut.length > 0;
  // The server changes nothing in an archived repository.
  const locked = paused || (repository.archived && nowArchived);
  const isDefault = Object.keys(changesOf(defaults, chosen)).length === 0;
  const visibilities = repositoryVisibilityChoices(saved.visibility, form.visibility);
  const files = fileChoices(saved.maxFileBytes, form.maxFileBytes);
  const edit = (changes: Partial<RepositoryDrafts>) =>
    setDrafts((previous) => ({ ...previous, ...changes }));

  const save = async () => {
    const at = { connection, project: project.slug, repository: repository.slug };
    const steps: { title: string; request: () => Promise<void> }[] = [];
    if (hasSettings) {
      steps.push({
        title: text.failed.onlyBroughtBack,
        request: () => adminRepositoryUpdate({ ...at, ...settings }),
      });
    }
    if (archived !== undefined) {
      const step = {
        title: text.failed.onlyArchive,
        request: () => adminProjectArchive({ ...at, archived }),
      };
      // Settings can change only while it is active.
      steps.splice(archived ? steps.length : 0, 0, step);
    }
    for (const [index, { title, request }] of steps.entries()) {
      try {
        await request();
      } catch (problem: unknown) {
        if (index === 0) {
          throw problem;
        }
        return new HalfDone(title, problem);
      }
    }
    return null;
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (paused || busy || (!hasSettings && archived === undefined)) {
      return;
    }
    void run(
      text.failed.repository,
      save,
      (half) => {
        if (half) {
          fail(half.title, half.problem);
          onRefused();
        } else {
          onDone({
            ...withRepositoryChanges(repository, settings, project.visibility),
            archived: nowArchived,
          });
        }
      },
      () => {
        onRefused();
        return false;
      },
    );
  };
  return (
    <Ask
      title={fill(text.settingsLabel, { repository: repository.name })}
      action={text.saveRepository}
      form={formId}
      paused={paused}
      busy={busy}
      reason={
        hasSettings || archived !== undefined ? undefined : catalogue.admin.nothingChanged
      }
      focusCancel={false}
      extra={
        <ActionButton
          variant="secondary"
          paused={paused}
          disabled={busy}
          reason={
            repository.archived && nowArchived
              ? text.problems.repository_archived
              : isDefault
                ? text.isDefault
                : undefined
          }
          onClick={() => edit(defaults)}
        >
          {text.useDefaults}
        </ActionButton>
      }
      onClose={onClose}
    >
      <form id={formId} className="users-form" noValidate onSubmit={submit}>
        <Select
          label={text.labels.visibility}
          options={optionsOf(visibilities)}
          hint={fill(text.byDefault, {
            value: visibilityText(defaults.visibility).toLowerCase(),
          })}
          value={form.visibility}
          disabled={locked}
          onChange={(event) => edit({ visibility: event.target.value })}
        />
        <Select
          label={text.largestFile}
          options={optionsOf(files)}
          hint={fill(text.byDefault, {
            value:
              defaults.maxFileBytes === null
                ? text.noLimitInside
                : fileSizeText(defaults.maxFileBytes),
          })}
          value={String(form.maxFileBytes)}
          disabled={locked}
          onChange={(event) => {
            const choice = files.find(({ key }) => key === event.target.value);
            if (choice) edit({ maxFileBytes: choice.value });
          }}
        />
        <Check
          label={text.deleteBranch}
          checked={form.deleteMergedBranch}
          disabled={locked}
          onChange={(deleteMergedBranch) => edit({ deleteMergedBranch })}
        />
        <Check
          label={text.archived}
          hint={
            checkedOut && !nowArchived
              ? `${text.archivedHint} ${text.releaseFirst}`
              : text.archivedHint
          }
          checked={nowArchived}
          disabled={paused || (checkedOut && !nowArchived)}
          onChange={(value) => edit({ archived: value })}
        />
        {error && <ErrorNote error={error} />}
      </form>
    </Ask>
  );
}
