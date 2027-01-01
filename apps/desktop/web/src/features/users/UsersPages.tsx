import { useCallback, useState, type RefObject } from "react";

import {
  adminUserGet,
  adminUserOptions,
  adminUserReactivate,
  adminUsersList,
  type AdminUser,
  type AdminUserDetail,
  type UserOptions,
} from "../../lib/adminUsers";
import type { AuthConnectionRequest } from "../../lib/ipc";
import { dateText } from "../../lib/runnerView";
import { showToast } from "../../lib/toast";
import type { AppRoute, UserRoute } from "../../shell/route";
import { ErrorNote, Button, catalogue } from "../../ui";
import { AdminPage, type AdminView } from "../admin/AdminPage";
import { ActionButton, Box, LinkButton } from "../admin/AdminParts";
import { adminPageStatus } from "../admin/adminStatus";
import { fill, inSentence } from "../admin/adminText";
import { useAdminData } from "../admin/useAdminData";
import { useRequest } from "../admin/useRequest";
import { NewUserDialog } from "./NewUserDialog";
import { UserDetails } from "./UserDetails";
import { UserDialog, type OpenUserDialog } from "./UserDialogs";
import { Avatar, UserStatusText } from "./UserParts";
import {
  USER_FILTERS,
  countOf,
  isLastAdmin,
  matchingUsers,
  ownsText,
  problemText,
  roleName,
  timeText,
  type UserFilter,
} from "./userText";
import "./users.css";

const text = catalogue.users;
const PAGE_INTERVAL_MS = 15000;

export interface UsersPagesProps {
  connection: AuthConnectionRequest;
  authenticated: boolean;
  isInstanceAdmin: boolean;
  /** Another request, or the computer, has no connection. */
  offline: boolean;
  route: UserRoute;
  currentUserId?: number;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onNavigate: (route: AppRoute, replace?: boolean) => void;
  /** The signed-in person changed their own account. */
  onSelfChanged: () => void;
  /** The server answered. */
  onAnswer: () => void;
  /** The server says that the user is not an administrator. */
  onForbidden: () => void;
}

interface UsersData {
  users: AdminUser[];
  options: UserOptions;
  /** The user of the page that is open. */
  detail: AdminUserDetail | null;
}

function List({
  users,
  filter,
  search,
  now,
  onFilter,
  onSearch,
  onOpen,
}: {
  users: AdminUser[];
  filter: UserFilter;
  search: string;
  now: Date;
  onFilter: (filter: UserFilter) => void;
  onSearch: (search: string) => void;
  onOpen: (user: AdminUser) => void;
}) {
  const shown = matchingUsers(users, filter, search);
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
          {USER_FILTERS.map((item) => (
            <button
              type="button"
              key={item}
              className="users-chip"
              aria-pressed={item === filter}
              onClick={() => onFilter(item)}
            >
              {text.filters[item]} {countOf(users, item)}
            </button>
          ))}
        </div>
      </div>
      {shown.length === 0 ? (
        <div className="admin-message">
          <h2>{text.noMatchTitle}</h2>
          <p>{text.noMatchText}</p>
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
        <table className="admin-table users-table">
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
            {shown.map((user) => (
              <tr key={user.id}>
                <td>
                  <span className="users-name">
                    <Avatar username={user.username} />
                    <LinkButton onClick={() => onOpen(user)}>{user.username}</LinkButton>
                  </span>
                </td>
                <td>
                  <EmailText email={user.email} />
                </td>
                {user.serverAccount ? (
                  <>
                    <td />
                    <td />
                    <td />
                    <td />
                  </>
                ) : (
                  <>
                    <td>
                      <span
                        className={`users-tag ${user.role === "admin" ? "users-tag-admin" : ""}`}
                      >
                        {roleName(user.role)}
                      </span>
                    </td>
                    <td>{ownsText(user)}</td>
                    <td>{user.projectsCount}</td>
                    <td>{timeText(user.lastSignInAt, now)}</td>
                  </>
                )}
                <td>
                  <UserStatusText user={user} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** An address that goes on in a second line after the "@" when there is no room. */
function EmailText({ email }: { email: string }) {
  const at = email.indexOf("@") + 1;
  return (
    <>
      {email.slice(0, at)}
      <wbr />
      {email.slice(at)}
    </>
  );
}

/** The user pages of the admin area: list and one user. */
export function UsersPages({
  connection,
  authenticated,
  isInstanceAdmin,
  offline,
  route,
  currentUserId,
  headingRef,
  onNavigate,
  onSelfChanged,
  onAnswer,
  onForbidden,
}: UsersPagesProps) {
  const userId = route.name === "user" ? route.userId : null;
  const load = useCallback(async (): Promise<UsersData> => {
    const [users, options, detail] = await Promise.all([
      adminUsersList(connection),
      adminUserOptions(connection),
      userId === null ? null : adminUserGet({ connection, userId }),
    ]);
    return { users, options, detail };
  }, [connection, userId]);
  const { data, error, refresh, change } = useAdminData({
    load,
    enabled: authenticated && isInstanceAdmin,
    interval: PAGE_INTERVAL_MS,
    onAnswer,
    onForbidden,
  });
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<UserFilter>("all");
  const [dialog, setDialog] = useState<OpenUserDialog | null>(null);
  const [dialogPage, setDialogPage] = useState(userId);
  if (dialogPage !== userId) {
    // Leaving a page closes its dialog, and forgets a password in it.
    setDialogPage(userId);
    setDialog(null);
  }
  // The user of the page before this one is not shown while the new one loads.
  const detail = data?.detail?.user.id === userId ? data?.detail : null;

  const status = adminPageStatus({ authenticated, isInstanceAdmin, offline, error });
  const { paused } = status;
  const now = new Date();

  const changeUser = (id: number, changes: Partial<AdminUser>) => {
    const update = (user: AdminUser) => (user.id === id ? { ...user, ...changes } : user);
    change((previous) => ({
      ...previous,
      users: previous.users.map(update),
      detail: previous.detail && { ...previous.detail, user: update(previous.detail.user) },
    }));
    if (changes.username !== undefined) {
      onNavigate({ name: "user", userId: id, username: changes.username }, true);
    }
    if (id === currentUserId) {
      onSelfChanged();
    }
    void refresh();
  };
  const changeCheckedOut = (keep: (repository: string, project: string) => boolean) =>
    change((previous) => ({
      ...previous,
      detail: previous.detail && {
        ...previous.detail,
        checkedOut: previous.detail.checkedOut.filter((entry) =>
          keep(entry.repository, entry.project),
        ),
      },
    }));

  const view = ((): AdminView | null => {
    if (!data) {
      return null;
    }
    if (userId === null) {
      return {
        title: text.title,
        lead: text.lead,
        actions: (
          <ActionButton paused={paused} onClick={() => setDialog({ kind: "new" })}>
            {text.add}
          </ActionButton>
        ),
        body: (
          <List
            users={data.users}
            filter={filter}
            search={search}
            now={now}
            onFilter={setFilter}
            onSearch={setSearch}
            onOpen={(user) =>
              onNavigate({ name: "user", userId: user.id, username: user.username })
            }
          />
        ),
      };
    }
    if (!detail) {
      return null;
    }
    const { user } = detail;
    const back = { label: text.all, onClick: () => onNavigate({ name: "users" }) };
    if (user.serverAccount) {
      return {
        back,
        title: user.username,
        lead: text.server.lead,
        body: (
          <Box title={text.server.title}>
            <p>{text.server.text}</p>
            <p className="admin-muted">{text.server.cannot}</p>
          </Box>
        ),
      };
    }
    const self = user.id === currentUserId;
    const lastAdmin = isLastAdmin(user, data.users);
    return {
      back,
      title: user.username,
      lead: (
        <>
          <UserStatusText user={user} />
          <span className="users-since">
            {fill(text.added, {
              since: inSentence(dateText(user.createdAt, now)),
              seen: inSentence(timeText(user.lastSignInAt, now)),
            })}
          </span>
        </>
      ),
      actions: user.disabled ? (
        <Reactivate
          connection={connection}
          user={user}
          paused={paused}
          onChanged={() => {
            showToast(fill(text.reactivated, { name: user.username }));
            changeUser(user.id, { disabled: false });
          }}
          onRefused={() => void refresh()}
        />
      ) : (
        <ActionButton
          variant="danger"
          paused={paused}
          reason={self ? text.selfDeactivate : lastAdmin ? text.lastAdmin : undefined}
          onClick={() => setDialog({ kind: "deactivate" })}
        >
          {text.deactivate}
        </ActionButton>
      ),
      body: (
        <>
          {self && <p className="admin-hint">{text.self}</p>}
          <UserDetails
            key={user.id}
            connection={connection}
            detail={detail}
            users={data.users}
            options={data.options}
            self={self}
            lastAdmin={lastAdmin}
            paused={paused}
            now={now}
            onNavigate={onNavigate}
            onChanged={(changes) => changeUser(user.id, changes)}
            onRefused={() => void refresh()}
            onPassword={() => setDialog({ kind: "password" })}
            onRelease={(entry) => setDialog({ kind: "release", entry })}
          />
        </>
      ),
    };
  })();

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
      {dialog?.kind === "new" && data && !status.denied && (
        <NewUserDialog
          connection={connection}
          paused={paused}
          known={data}
          onClose={() => setDialog(null)}
          onCreated={() => void refresh()}
        />
      )}
      {dialog && dialog.kind !== "new" && data && detail && !status.denied && (
        <UserDialog
          dialog={dialog}
          connection={connection}
          detail={detail}
          options={data.options}
          paused={paused}
          now={now}
          onClose={() => setDialog(null)}
          onDeactivated={() => {
            setDialog(null);
            showToast(fill(text.deactivated, { name: detail.user.username }));
            changeUser(detail.user.id, { disabled: true, sessions: 0, accessTokens: 0 });
          }}
          onReleased={(released) => {
            setDialog(null);
            showToast(fill(text.released, { repository: released.repository }));
            changeCheckedOut(
              (repository, project) =>
                repository !== released.repository || project !== released.project,
            );
            void refresh();
          }}
          onPasswordSet={() => changeUser(detail.user.id, { sessions: 0, accessTokens: 0 })}
        />
      )}
    </>
  );
}

function Reactivate({
  connection,
  user,
  paused,
  onChanged,
  onRefused,
}: {
  connection: AuthConnectionRequest;
  user: AdminUser;
  paused: boolean;
  onChanged: () => void;
  onRefused: () => void;
}) {
  const { busy, error, run } = useRequest("user-reactivate", problemText);
  return (
    <>
      <ActionButton
        paused={paused}
        disabled={busy}
        onClick={() =>
          void run(
            text.failed.reactivate,
            () => adminUserReactivate({ connection, userId: user.id }),
            onChanged,
            () => {
              onRefused();
              return false;
            },
          )
        }
      >
        {text.reactivate}
      </ActionButton>
      {error && <ErrorNote error={error} />}
    </>
  );
}
