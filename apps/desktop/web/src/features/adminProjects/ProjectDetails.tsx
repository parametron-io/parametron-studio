import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";

import {
  adminProjectApprovals,
  adminProjectUpdate,
  type AdminProjectDetail,
  type AdminRepository,
  type RepositoryHolder,
} from "../../lib/adminProjects";
import type { AdminUser } from "../../lib/adminUsers";
import { sizeText } from "../../lib/limits";
import type { AuthConnectionRequest } from "../../lib/ipc";
import { errorCodeOf } from "../../lib/requestStatus";
import { showToast } from "../../lib/toast";
import { BusyLabel } from "../../shell/AuthCard";
import { Button, ErrorNote, catalogue } from "../../ui";
import { ActionButton, Box, LinkButton } from "../admin/AdminParts";
import { fill, inSentence } from "../admin/adminText";
import { CONFIG_REPOSITORY } from "../admin/useOpenPlace";
import { useRequest } from "../admin/useRequest";
import { Row } from "../serverSettings/SettingsParts";
import { timeText } from "../users/userText";
import { OwnerDialog } from "./ProjectDialogs";
import { StorageUse } from "./ProjectParts";
import {
  DEFAULT_KEYS,
  approvalChoices,
  changesOf,
  countsTwice,
  hasOwnSettings,
  ownerChoices,
  partsOf,
  problemText,
  projectFormOf,
  repositoriesChoices,
  storageChoices,
  visibilityChoices,
  type Choice,
  type DefaultKey,
  type ProjectDefaults,
  type ProjectForm,
} from "./projectText";

const text = catalogue.adminProjects;
/** Long enough to reach the link in it. */
const LINK_TOAST_MS = 12000;

const controlId = (key: keyof ProjectForm) => `project-${key}`;

function Repositories({
  detail: { project, repositories },
  defaults,
  paused,
  now,
  onOpenUser,
  onRelease,
  onSettings,
}: {
  detail: AdminProjectDetail;
  defaults: ProjectDefaults;
  paused: boolean;
  now: Date;
  onOpenUser: (user: { id: number; username: string }) => void;
  onRelease: (repository: AdminRepository, holder: RepositoryHolder) => void;
  onSettings: (repository: AdminRepository) => void;
}) {
  const release = (repository: AdminRepository, holder: RepositoryHolder) => (
    <ActionButton
      variant="secondary"
      paused={paused}
      aria-label={fill(text.releaseLabel, {
        repository: repository.name,
        name: holder.username,
      })}
      onClick={() => onRelease(repository, holder)}
    >
      {text.release}
    </ActionButton>
  );
  return (
    <Box
      title={fill(text.repositories, { count: String(repositories.length) })}
      rows
    >
      {repositories.length === 0 ? (
        <div className="admin-message">
          <h3>{text.noRepositoriesTitle}</h3>
          <p>{text.noRepositoriesText}</p>
        </div>
      ) : (
        <table className="admin-table projects-table">
          <thead>
            <tr>
              {Object.entries(text.repositoryColumns).map(([key, label]) => (
                <th scope="col" key={key}>
                  {label}
                </th>
              ))}
              <th scope="col">
                <span className="admin-hidden">{text.actions}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {repositories.map((repository) => {
              const { checkedOut } = repository;
              const several = checkedOut.length > 1;
              return (
                <tr key={repository.id}>
                  <td>
                    <span className="projects-name">
                      <b>{repository.name}</b>
                      {repository.archived && <span className="users-tag">{text.archived}</span>}
                      {hasOwnSettings(repository, defaults.repository) && (
                        <span className="users-tag projects-tag-warn">{text.ownSettings}</span>
                      )}
                    </span>
                  </td>
                  <td className="projects-nowrap">{sizeText(repository.sizeBytes)}</td>
                  <td>
                    {checkedOut.length === 0 && <span className="admin-muted">{text.free}</span>}
                    {checkedOut.map((holder) => (
                      <div className="projects-holder" key={holder.userId}>
                        <div>
                          <LinkButton
                            onClick={() =>
                              onOpenUser({ id: holder.userId, username: holder.username })
                            }
                          >
                            {holder.username}
                          </LinkButton>
                          <span className="admin-hint">{timeText(holder.since, now)}</span>
                        </div>
                        {several && release(repository, holder)}
                      </div>
                    ))}
                  </td>
                  <td>{timeText(repository.lastChangeAt, now)}</td>
                  <td>
                    <span className="admin-actions">
                      {checkedOut.length === 1 && release(repository, checkedOut[0])}
                      <ActionButton
                        variant="secondary"
                        paused={paused}
                        reason={project.archived ? text.archivedReason : undefined}
                        aria-label={fill(text.settingsLabel, { repository: repository.name })}
                        onClick={() => onSettings(repository)}
                      >
                        {text.settings}
                      </ActionButton>
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Box>
  );
}

/** What one part of a save came to. `undefined` when there was nothing to do. */
interface SaveResult {
  settings?: { problem?: unknown };
  approvals?: { problem?: unknown; pullRequest?: number };
}

/** Repositories, settings and storage of one project. Use its slug as the key. */
export function ProjectDetails({
  connection,
  detail,
  users,
  defaults,
  paused,
  now,
  headingRef,
  onOpenUser,
  onOpen,
  onRelease,
  onSettings,
  onSaved,
  onRefused,
  onUnsaved,
}: {
  connection: AuthConnectionRequest;
  detail: AdminProjectDetail;
  users: AdminUser[];
  defaults: ProjectDefaults;
  paused: boolean;
  now: Date;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onOpenUser: (user: { id: number; username: string }) => void;
  /** Opens a pull request in a repository of this project. */
  onOpen: (repository: string, pullRequest: number) => void;
  onRelease: (repository: AdminRepository, holder: RepositoryHolder) => void;
  onSettings: (repository: AdminRepository) => void;
  /** Show a change at once. The page loads again after it. */
  onSaved: (changes: Partial<ProjectForm>, pullRequest?: number) => void;
  /** The server refused something, so the page may be out of date. */
  onRefused: () => void;
  onUnsaved: (unsaved: boolean) => void;
}) {
  const { project, approvalsPullRequest } = detail;
  /** Only what was changed here, so a refresh never removes it and still shows the rest. */
  const [drafts, setDrafts] = useState<Partial<ProjectForm>>({});
  const [nameError, setNameError] = useState<string>();
  const [asking, setAsking] = useState(false);
  const { busy, error, run, fail } = useRequest("admin-project-save", problemText);
  const dismissRef = useRef<() => void>(undefined);
  useEffect(() => () => dismissRef.current?.(), []);

  const saved = projectFormOf(detail);
  const shown = project.archived ? saved : { ...saved, ...drafts };
  const changes = project.archived ? {} : changesOf(saved, drafts);
  const unsaved = Object.keys(changes).length > 0;
  useEffect(() => {
    onUnsaved(unsaved);
    return () => onUnsaved(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unsaved]);

  const locked = paused || project.archived;
  const reason = project.archived ? text.archivedReason : undefined;
  const differs = (key: DefaultKey) => shown[key] !== defaults[key];
  const owners = ownerChoices(users, project.owner, shown.ownerId);
  const ownerName = owners.find(({ id }) => id === shown.ownerId)?.username ?? "";

  const edit = (next: Partial<ProjectForm>) => {
    setDrafts((previous) => ({ ...previous, ...next }));
    if (next.name !== undefined) {
      setNameError(undefined);
    }
  };
  const refuseName = () => {
    setNameError(text.nameMissing);
    document.getElementById(controlId("name"))?.focus();
  };
  const leaveBar = () => headingRef.current?.focus({ preventScroll: true });

  const send = async (): Promise<SaveResult> => {
    const { settings, approvals } = partsOf(changes);
    const at = { connection, project: project.slug };
    const result: SaveResult = {};
    if (settings) {
      result.settings = await adminProjectUpdate({ ...at, ...settings }).then(
        () => ({}),
        (problem: unknown) => ({ problem }),
      );
    }
    if (approvals) {
      result.approvals = await adminProjectApprovals({
        ...at,
        approvals: shown.approvals,
        askAgain: shown.askAgain,
      }).then(
        (pullRequest) => ({ pullRequest }),
        (problem: unknown) => ({ problem }),
      );
    }
    const parts = [result.settings, result.approvals].filter((part) => part !== undefined);
    if (parts.every(({ problem }) => problem !== undefined)) {
      throw parts[0]?.problem;
    }
    return result;
  };
  const save = () => {
    setAsking(false);
    const sent = drafts;
    void run(
      text.failed.save,
      send,
      ({ settings, approvals }) => {
        const ofApprovals = (key: string) => key === "approvals" || key === "askAgain";
        const failed = (key: string) =>
          (ofApprovals(key) ? approvals : settings)?.problem !== undefined;
        // What failed, and what was changed while it was saved, stays.
        setDrafts((latest) =>
          Object.fromEntries(
            Object.entries(latest).filter(
              ([key, value]) => sent[key as keyof ProjectForm] !== value || failed(key),
            ),
          ),
        );
        onSaved(
          Object.fromEntries(
            Object.entries(changes).filter(([key]) => !ofApprovals(key) && !failed(key)),
          ),
          approvals?.pullRequest,
        );
        if (settings?.problem !== undefined) {
          fail(text.failed.onlySettings, settings.problem);
          return;
        }
        if (approvals?.problem !== undefined) {
          fail(text.failed.onlyApprovals, approvals.problem);
          return;
        }
        const number = approvals?.pullRequest;
        dismissRef.current =
          number === undefined
            ? showToast(text.saved)
            : showToast(text.savedWaiting, "info", LINK_TOAST_MS, {
                label: text.openWaiting,
                onClick: () => onOpen(CONFIG_REPOSITORY, number),
              });
        leaveBar();
      },
      (problem) => {
        onRefused();
        const ofName = errorCodeOf(problem) === "invalid_name";
        if (ofName) {
          refuseName();
        }
        return ofName;
      },
    );
  };
  const check = () => {
    if (changes.name === "") {
      refuseName();
    } else if (changes.ownerId !== undefined) {
      setAsking(true);
    } else {
      save();
    }
  };

  const row = (
    key: keyof ProjectForm,
    control: ReactNode,
    more: { error?: string; note?: ReactNode; narrow?: boolean } = {},
  ) => (
    <Row
      key={key}
      id={controlId(key)}
      label={text.labels[key]}
      tag={
        DEFAULT_KEYS.includes(key as DefaultKey) && differs(key as DefaultKey)
          ? text.differs
          : undefined
      }
      hint={text.hints[key]}
      changed={key in changes}
      {...more}
    >
      {control}
    </Row>
  );
  const common = (key: keyof ProjectForm) => ({
    id: controlId(key),
    title: reason,
    "aria-describedby": `${controlId(key)}-hint`,
  });
  const pick = <K extends keyof ProjectForm>(
    key: K,
    choices: Choice<ProjectForm[K]>[],
    note?: ReactNode,
  ) =>
    row(
      key,
      <select
        {...common(key)}
        className="ui-input ui-select"
        value={String(shown[key])}
        disabled={locked}
        onChange={(event) => {
          const choice = choices.find((item) => item.key === event.target.value);
          if (choice) edit({ [key]: choice.value } as Partial<ProjectForm>);
        }}
      >
        {choices.map((choice) => (
          <option key={choice.key} value={choice.key}>
            {choice.label}
          </option>
        ))}
      </select>,
      { note },
    );

  const waiting = approvalsPullRequest !== undefined && (
    <>
      {text.waiting.before}
      <LinkButton paused={paused} onClick={() => onOpen(CONFIG_REPOSITORY, approvalsPullRequest)}>
        {fill(text.waiting.link, { number: String(approvalsPullRequest) })}
      </LinkButton>
      {text.waiting.after}
      {!project.archived && ` ${text.waitingReplace}`}
    </>
  );

  return (
    <>
      <Repositories
        detail={detail}
        defaults={defaults}
        paused={paused}
        now={now}
        onOpenUser={onOpenUser}
        onRelease={onRelease}
        onSettings={onSettings}
      />
      <div className="settings-columns">
        <Box
          title={text.projectSettings}
          rows
          action={
            !project.archived &&
            DEFAULT_KEYS.some(differs) && (
              <ActionButton
                variant="secondary"
                paused={paused}
                onClick={() => {
                  edit(Object.fromEntries(DEFAULT_KEYS.map((key) => [key, defaults[key]])));
                  // The button goes, so the focus needs another place.
                  document.getElementById(controlId("visibility"))?.focus();
                }}
              >
                {text.reset}
              </ActionButton>
            )
          }
        >
          {row(
            "name",
            <input
              {...common("name")}
              className={`ui-input${nameError ? " ui-input-invalid" : ""}`}
              aria-invalid={nameError ? true : undefined}
              aria-describedby={nameError ? `${controlId("name")}-error` : undefined}
              value={shown.name}
              readOnly={locked}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => edit({ name: event.target.value })}
            />,
            { error: nameError },
          )}
          {pick(
            "ownerId",
            owners.map(({ id, username }) => ({ key: String(id), value: id, label: username })),
          )}
          {pick("visibility", visibilityChoices(saved.visibility, shown.visibility))}
          {pick("approvals", approvalChoices(saved.approvals, shown.approvals), waiting || undefined)}
          {row(
            "askAgain",
            <button
              {...common("askAgain")}
              type="button"
              className="settings-switch"
              role="switch"
              aria-checked={shown.askAgain}
              aria-labelledby={`${controlId("askAgain")}-label`}
              aria-disabled={locked || undefined}
              onClick={() => {
                if (!locked) edit({ askAgain: !shown.askAgain });
              }}
            />,
            { narrow: true },
          )}
          {pick("storageLimitBytes", storageChoices(saved.storageLimitBytes, shown.storageLimitBytes))}
          {pick("maxRepositories", repositoriesChoices(saved.maxRepositories, shown.maxRepositories))}
        </Box>
        <Box title={text.storage}>
          <div className="projects-total">
            <StorageUse used={project.storageUsedBytes} limit={shown.storageLimitBytes} />
          </div>
          {detail.repositories.length > 0 && (
            <ul className="projects-sizes">
              {[...detail.repositories]
                .sort((left, right) => right.sizeBytes - left.sizeBytes)
                .map((repository) => (
                  <li key={repository.id}>
                    <span>{repository.name}</span>
                    <span className="admin-muted">{sizeText(repository.sizeBytes)}</span>
                  </li>
                ))}
            </ul>
          )}
          {countsTwice(detail) && <p className="admin-hint">{text.countsTwice}</p>}
          <div role="status" className="admin-result">
            {shown.storageLimitBytes !== null &&
              project.storageUsedBytes > shown.storageLimitBytes && (
                <div className="admin-note admin-note-bad">{text.limitBelow}</div>
              )}
          </div>
        </Box>
      </div>
      {unsaved && (
        <div className="settings-save">
          {error && <ErrorNote error={error} />}
          <div className="settings-save-actions">
            <span role="status">{text.unsaved}</span>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => {
                setDrafts({});
                setNameError(undefined);
                // The bar goes, so the focus needs another place.
                leaveBar();
              }}
            >
              {text.discard}
            </Button>
            <ActionButton paused={paused} disabled={busy} onClick={check}>
              {busy ? <BusyLabel>{text.save}</BusyLabel> : text.save}
            </ActionButton>
          </div>
        </div>
      )}
      {asking && (
        <OwnerDialog
          project={project.name}
          owner={ownerName}
          former={project.owner.username}
          paused={paused}
          onClose={() => setAsking(false)}
          onConfirm={save}
        />
      )}
    </>
  );
}

/** "Owned by elif.kaya. Last change: today 11:52. Open project". */
export function ProjectLead({
  detail: { project },
  paused,
  now,
  onOpenUser,
  onOpen,
}: {
  detail: AdminProjectDetail;
  paused: boolean;
  now: Date;
  onOpenUser: (user: { id: number; username: string }) => void;
  onOpen: () => void;
}) {
  return (
    <>
      {text.ownedBy.before}
      <LinkButton onClick={() => onOpenUser(project.owner)}>{project.owner.username}</LinkButton>
      {fill(text.ownedBy.after, { last: inSentence(timeText(project.lastChangeAt, now)) })}{" "}
      <LinkButton paused={paused} onClick={onOpen}>
        {text.open}
      </LinkButton>
    </>
  );
}
