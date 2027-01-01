import { useId, useRef, useState, type FormEvent } from "react";

import {
  adminUserSignOut,
  adminUserUpdate,
  type AdminUser,
  type AdminUserDetail,
  type CheckedOut,
  type UserOptions,
  type UserRole,
} from "../../lib/adminUsers";
import type { AuthConnectionRequest } from "../../lib/ipc";
import { showToast } from "../../lib/toast";
import type { AppRoute } from "../../shell/route";
import { BusyLabel } from "../../shell/AuthCard";
import { Button, ErrorNote, Input, Select, catalogue } from "../../ui";
import { ActionButton, Box, LinkButton } from "../admin/AdminParts";
import { fill, inSentence } from "../admin/adminText";
import { useOpenPlace } from "../admin/useOpenPlace";
import { useRequest } from "../admin/useRequest";
import {
  accountErrors,
  limitChoiceOf,
  limitChoices,
  limitNumber,
  limitOf,
  problemText,
  projectName,
  refusedAccount,
  timeText,
  type AccountErrors,
  type LimitChoice,
} from "./userText";

const text = catalogue.users;
const ROLES: UserRole[] = ["admin", "manager", "member"];

interface BoxProps {
  connection: AuthConnectionRequest;
  user: AdminUser;
  paused: boolean;
  /** Show a change at once. The page loads again after it. */
  onChanged: (changes: Partial<AdminUser>) => void;
  /** The server refused something, so the page may be out of date. */
  onRefused: () => void;
}

/** Only what was typed is kept here, so a refresh never removes it and still shows the rest. */
function AccountBox({
  connection,
  user,
  users,
  paused,
  onChanged,
  onRefused,
}: BoxProps & { users: AdminUser[] }) {
  const usernameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState<{ username?: string; email?: string }>({});
  const [errors, setErrors] = useState<AccountErrors>({});
  const { busy, error, run } = useRequest("user-save", problemText);
  const username = typed.username ?? user.username;
  const email = typed.email ?? user.email;
  const renamed = username.trim() !== user.username;
  const dirty = renamed || email.trim() !== user.email;

  const refuse = (found: AccountErrors) => {
    setErrors(found);
    (found.username ? usernameRef : emailRef).current?.focus();
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (paused || busy || !dirty) {
      return;
    }
    const wanted = { username: username.trim(), email: email.trim() };
    const found = accountErrors(wanted, users, user.id);
    // What did not change is not checked: the server has it already.
    if (!renamed) delete found.username;
    if (wanted.email === user.email) delete found.email;
    if (found.username || found.email) {
      refuse(found);
      return;
    }
    const changes = {
      ...(renamed ? { username: wanted.username } : {}),
      ...(wanted.email === user.email ? {} : { email: wanted.email }),
    };
    void run(
      text.failed.save,
      () => adminUserUpdate({ connection, userId: user.id, ...changes }),
      () => {
        // Text that was typed while it was saved stays.
        setTyped((now) => ({
          username: now.username === typed.username ? undefined : now.username,
          email: now.email === typed.email ? undefined : now.email,
        }));
        showToast(text.saved);
        onChanged(changes);
      },
      (problem) => {
        onRefused();
        const refused = refusedAccount(problem);
        if (refused) {
          refuse(refused);
        }
        return Boolean(refused);
      },
    );
  };

  return (
    <Box title={text.account}>
      <form className="users-form" noValidate onSubmit={submit}>
        <Input
          ref={usernameRef}
          label={text.username}
          hint={errors.username ? undefined : text.usernameHint}
          error={errors.username}
          value={username}
          readOnly={paused}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => {
            setTyped({ ...typed, username: event.target.value });
            setErrors({ ...errors, username: undefined });
          }}
        />
        {renamed && (
          <div className="admin-note admin-note-warn" role="status">
            {fill(text.renameNote, { name: user.username })}
          </div>
        )}
        <Input
          ref={emailRef}
          type="email"
          label={text.email}
          error={errors.email}
          value={email}
          readOnly={paused}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => {
            setTyped({ ...typed, email: event.target.value });
            setErrors({ ...errors, email: undefined });
          }}
        />
        {error && <ErrorNote error={error} />}
        <div className="admin-actions">
          <ActionButton
            type="submit"
            paused={paused}
            disabled={busy}
            reason={dirty ? undefined : catalogue.admin.nothingChanged}
          >
            {busy ? <BusyLabel>{text.save}</BusyLabel> : text.save}
          </ActionButton>
          {dirty && (
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => {
                setTyped({});
                setErrors({});
                // The button goes, so the focus needs another place.
                usernameRef.current?.focus();
              }}
            >
              {text.discard}
            </Button>
          )}
        </div>
      </form>
    </Box>
  );
}

function SignInBox({
  connection,
  user,
  self,
  paused,
  onChanged,
  onRefused,
  onPassword,
}: BoxProps & { self: boolean; onPassword: () => void }) {
  const { busy, error, run } = useRequest("user-sign-out", problemText);
  const signedIn =
    user.sessions === 0
      ? text.notSignedIn
      : user.sessions === 1
        ? text.signedInOnOne
        : fill(text.signedInOn, { count: String(user.sessions) });
  const signOut = () =>
    run(
      text.failed.signOut,
      () => adminUserSignOut({ connection, userId: user.id }),
      ({ tokens }) => {
        showToast(
          tokens === 0
            ? text.signedOut
            : tokens === 1
              ? text.signedOutToken
              : fill(text.signedOutTokens, { count: String(tokens) }),
        );
        onChanged({ sessions: 0 });
      },
      () => {
        onRefused();
        return false;
      },
    );
  return (
    <Box title={text.signIn}>
      <div className="admin-actions">
        <ActionButton
          variant="secondary"
          paused={paused}
          reason={self ? text.selfSignIn : user.disabled ? text.reactivateForPassword : undefined}
          onClick={onPassword}
        >
          {text.setPassword}
        </ActionButton>
      </div>
      <div className="admin-actions">
        <span className="admin-muted users-grow">{signedIn}</span>
        <ActionButton
          variant="secondary"
          paused={paused}
          disabled={busy}
          reason={self ? text.selfSignIn : user.sessions === 0 ? text.notSignedIn : undefined}
          onClick={() => void signOut()}
        >
          {busy ? <BusyLabel>{text.signOut}</BusyLabel> : text.signOut}
        </ActionButton>
      </div>
      {(self || user.disabled) && (
        <p className="admin-hint">{self ? text.selfSignIn : text.reactivateForPassword}</p>
      )}
      {error && <ErrorNote error={error} />}
    </Box>
  );
}

function RoleBox({
  connection,
  user,
  options,
  self,
  lastAdmin,
  paused,
  onChanged,
  onRefused,
}: BoxProps & { options: UserOptions; self: boolean; lastAdmin: boolean }) {
  const name = useId();
  const hintId = useId();
  const firstRef = useRef<HTMLInputElement>(null);
  const [chosen, setChosen] = useState<{ role?: UserRole; limit?: LimitChoice }>({});
  const { busy, error, run } = useRequest("user-role", problemText);
  const currentLimit = limitChoiceOf(user);
  const role = chosen.role ?? user.role;
  const limit = chosen.limit ?? currentLimit;
  const roleChanged = role !== user.role;
  const dirty = roleChanged || (role === "manager" && limit !== currentLimit);
  const most = limitNumber(limit, options);
  const owned = user.projectsOwned;
  const count = String(owned);
  const reason = self
    ? text.ownRole
    : lastAdmin
      ? text.lastAdmin
      : user.disabled
        ? text.reactivateForRole
        : undefined;
  const locked = Boolean(reason) || paused;

  const note =
    role === "manager" && most !== undefined && owned > most
      ? fill(text.limitBelow, { count })
      : role === "member" && roleChanged && owned > 0
        ? owned === 1
          ? text.keepsProject
          : fill(text.keepsProjects, { count })
        : role === "admin" && roleChanged
          ? text.newAdmin
          : null;

  const save = () =>
    run(
      text.failed.role,
      () =>
        adminUserUpdate({
          connection,
          userId: user.id,
          ...(roleChanged ? { role } : {}),
          ...(role === "manager" ? { projectLimit: limitOf(limit) } : {}),
        }),
      () => {
        setChosen({});
        showToast(
          roleChanged ? fill(text.roles[role].now, { name: user.username }) : text.limitSaved,
        );
        onChanged({
          role,
          ...(role === "manager"
            ? { projectLimit: most, ownProjectLimit: limit !== "default" }
            : role === "admin"
              ? { projectLimit: undefined }
              : {}),
        });
      },
      () => {
        onRefused();
        return false;
      },
    );

  return (
    <Box title={text.role}>
      <div
        className="users-roles"
        role="radiogroup"
        aria-label={text.role}
        aria-describedby={hintId}
        aria-disabled={locked || undefined}
      >
        {ROLES.map((value, index) => (
          <label className="admin-check" key={value}>
            <input
              ref={index === 0 ? firstRef : undefined}
              type="radio"
              name={name}
              value={value}
              checked={role === value}
              disabled={locked || busy}
              aria-label={text.roles[value].name}
              aria-describedby={`${name}-${value}`}
              onChange={() => setChosen({ ...chosen, role: value })}
            />
            <span>
              <span className="users-role-name">{text.roles[value].name}</span>
              <span className="admin-hint" id={`${name}-${value}`}>
                {text.roles[value].text}
              </span>
            </span>
          </label>
        ))}
      </div>
      {role === "manager" && (
        <Select
          label={text.mostProjects}
          options={limitChoices(options, currentLimit, limit)}
          hint={fill(text.ownsNow, { count })}
          value={limit}
          disabled={locked || busy}
          onChange={(event) => setChosen({ ...chosen, limit: event.target.value })}
        />
      )}
      {note && (
        <div className="admin-note admin-note-warn" role="status">
          {note}
        </div>
      )}
      <p className="admin-hint" id={hintId}>
        {reason ?? text.roleHint}
      </p>
      {error && <ErrorNote error={error} />}
      {!reason && (
        <div className="admin-actions">
          <ActionButton
            paused={paused}
            disabled={busy}
            reason={dirty ? undefined : catalogue.admin.nothingChanged}
            onClick={() => void save()}
          >
            {busy ? <BusyLabel>{text.saveRole}</BusyLabel> : text.saveRole}
          </ActionButton>
          {dirty && (
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => {
                setChosen({});
                // The button goes, so the focus needs another place.
                firstRef.current?.focus();
              }}
            >
              {text.discard}
            </Button>
          )}
        </div>
      )}
    </Box>
  );
}

export function UserDetails({
  detail,
  users,
  options,
  self,
  lastAdmin,
  now,
  onNavigate,
  onPassword,
  onRelease,
  ...box
}: Omit<BoxProps, "user"> & {
  detail: AdminUserDetail;
  users: AdminUser[];
  options: UserOptions;
  /** This is the person who is signed in. */
  self: boolean;
  lastAdmin: boolean;
  now: Date;
  onNavigate: (route: AppRoute) => void;
  onPassword: () => void;
  onRelease: (entry: CheckedOut) => void;
}) {
  const { user, projects, checkedOut } = detail;
  const { connection, paused } = box;
  const open = useOpenPlace(connection, onNavigate);
  return (
    <div className="users-columns">
      <div className="admin-column">
        <AccountBox {...box} user={user} users={users} />
        <SignInBox {...box} user={user} self={self} onPassword={onPassword} />
        <Box title={text.projects} rows>
          {projects.length === 0 ? (
            <div className="admin-message">
              <p>{text.noProjects}</p>
            </div>
          ) : (
            <ul className="users-rows">
              {projects.map((project) => (
                <li key={project.slug}>
                  <span className="users-grow">
                    <LinkButton paused={paused} onClick={() => void open(project.slug)}>
                      {project.name}
                    </LinkButton>
                  </span>
                  <span className="admin-muted">
                    {[...(project.owner ? [text.owner] : []), ...project.teams].join(", ")}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Box>
      </div>
      <div className="admin-column">
        <RoleBox {...box} user={user} options={options} self={self} lastAdmin={lastAdmin} />
        <Box title={text.checkedOut} rows>
          {checkedOut.length === 0 ? (
            <div className="admin-message">
              <p>{text.nothing}</p>
            </div>
          ) : (
            <ul className="users-rows">
              {checkedOut.map((entry) => (
                <li key={`${entry.project}/${entry.repository}`}>
                  <div className="users-grow">
                    <LinkButton
                      paused={paused}
                      onClick={() => void open(entry.project, entry.repository)}
                    >
                      {entry.repository}
                    </LinkButton>
                    <p className="admin-hint">
                      {projectName(detail, entry.project)}, {inSentence(timeText(entry.since, now))}
                    </p>
                  </div>
                  <ActionButton
                    variant="secondary"
                    paused={paused}
                    aria-label={`${text.release} ${entry.repository}`}
                    onClick={() => onRelease(entry)}
                  >
                    {text.release}
                  </ActionButton>
                </li>
              ))}
            </ul>
          )}
        </Box>
      </div>
    </div>
  );
}
