import { Fragment, useCallback, useEffect, useState, type RefObject } from "react";

import { adminActivityList, type ActivityEvent, type ListPart } from "../../lib/adminActivity";
import { adminUsersList } from "../../lib/adminUsers";
import type { AuthConnectionRequest } from "../../lib/ipc";
import { momentText } from "../../lib/runnerView";
import { runnersList } from "../../lib/runners";
import type { AppRoute } from "../../shell/route";
import { Button, ErrorDetails, catalogue } from "../../ui";
import { AdminPage, type AdminView } from "../admin/AdminPage";
import { LinkButton } from "../admin/AdminParts";
import { KeepPlace, LoadingRows, PlaceLinks, ShowOlder } from "../admin/ListParts";
import { adminPageStatus } from "../admin/adminStatus";
import { useAdminList } from "../admin/useAdminList";
import { useOpenPlace } from "../admin/useOpenPlace";
import { describeActivity, type Names } from "./activityText";
import "../users/users.css";

const text = catalogue.activity;
const PAGE_INTERVAL_MS = 15000;
/** Time in ms that someone may pause while typing. */
const SEARCH_DELAY_MS = 300;
/** The server refuses more, in bytes. */
const MAX_SEARCH = 200;

type Group = keyof typeof text.filters;
const GROUPS = Object.keys(text.filters) as Group[];

/** A Turkish letter is two bytes. */
function cutSearch(search: string): string {
  const letters = [...search];
  while (new TextEncoder().encode(letters.join("")).length > MAX_SEARCH) {
    letters.pop();
  }
  return letters.join("");
}

function Row({
  event,
  names,
  now,
  onNavigate,
  onOpen,
}: {
  event: ActivityEvent;
  names: Names;
  now: Date;
  onNavigate: (route: AppRoute) => void;
  onOpen: (project: string, repository: string) => void;
}) {
  const { actor, project, repository } = event;
  const { parts, unknown } = describeActivity(event, names);
  const userLink = (userId: number, username: string) => (
    <LinkButton onClick={() => onNavigate({ name: "user", userId, username })}>
      {username}
    </LinkButton>
  );
  return (
    <tr>
      <td className="admin-time">{momentText(new Date(event.at), now)}</td>
      <td>{actor ? userLink(actor.id, actor.username) : text.server}</td>
      <td>
        {parts.map((part, index) => (
          <Fragment key={index}>
            {typeof part === "string" ? (
              part
            ) : part.kind === "user" ? (
              userLink(part.id, part.name)
            ) : (
              <LinkButton
                onClick={() =>
                  onNavigate({ name: "runner", runnerId: part.id, runnerName: part.name })
                }
              >
                {part.name}
              </LinkButton>
            )}
          </Fragment>
        ))}
        <ErrorDetails details={unknown} />
      </td>
      <td>
        {project ? (
          <PlaceLinks
            project={project}
            repository={repository}
            onNavigate={onNavigate}
            onOpen={onOpen}
          />
        ) : event.group === "users" ? (
          text.filters.users
        ) : event.group === "projects" ? (
          text.filters.projects
        ) : (
          text.server
        )}
      </td>
    </tr>
  );
}

/** Who changed what on the server, newest first. */
export function ActivityPage({
  connection,
  authenticated,
  isInstanceAdmin,
  offline,
  headingRef,
  onNavigate,
  onAnswer,
  onForbidden,
}: {
  connection: AuthConnectionRequest;
  authenticated: boolean;
  isInstanceAdmin: boolean;
  /** Another request, or the computer, has no connection. */
  offline: boolean;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onNavigate: (route: AppRoute) => void;
  /** The server answered. */
  onAnswer: () => void;
  /** The server says that the user is not an administrator. */
  onForbidden: () => void;
}) {
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState("");
  const [group, setGroup] = useState<Group>("everything");
  const openPlace = useOpenPlace(connection, onNavigate);

  const wanted = typed.trim();
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(wanted), SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [wanted]);

  const load = useCallback(
    async (part: ListPart) => {
      const [page, users, runners] = await Promise.all([
        adminActivityList({
          connection,
          group: group === "everything" ? "" : group,
          search,
          ...part,
        }),
        // The details have only the numbers of some people and runners.
        adminUsersList(connection),
        runnersList(connection),
      ]);
      const names: Names = {
        users: new Map(users.map((user) => [user.id, user.username])),
        runners: new Map(runners.runners.map((runner) => [runner.id, runner.name])),
      };
      return { ...page, names };
    },
    [connection, group, search],
  );
  const { page, loaded, error, refresh, older } = useAdminList<
    ActivityEvent,
    Awaited<ReturnType<typeof load>>
  >({
    load,
    enabled: authenticated && isInstanceAdmin,
    interval: PAGE_INTERVAL_MS,
    onAnswer,
    onForbidden,
  });
  const status = adminPageStatus({ authenticated, isInstanceAdmin, offline, error });
  const now = new Date();

  const view: AdminView | null = !loaded
    ? null
    : {
        title: text.title,
        lead: text.lead,
        body: (
          <section className="admin-box">
            <div className="users-tools">
              <input
                className="ui-input"
                type="search"
                aria-label={text.find}
                placeholder={text.findHint}
                value={typed}
                autoComplete="off"
                spellCheck={false}
                onChange={(event) => setTyped(cutSearch(event.target.value))}
              />
              <div className="users-filters" role="group" aria-label={text.filtersLabel}>
                {GROUPS.map((item) => (
                  <button
                    type="button"
                    key={item}
                    className="users-chip"
                    aria-pressed={item === group}
                    onClick={() => setGroup(item)}
                  >
                    {text.filters[item]}
                  </button>
                ))}
              </div>
            </div>
            {!page ? (
              // The page says above what went wrong.
              error ? null : (
                <LoadingRows />
              )
            ) : page.items.length === 0 ? (
              <div className="admin-message">
                <h2>{text.nothingTitle}</h2>
                <Button
                  variant="secondary"
                  onClick={(event) => {
                    // The button goes, so the focus needs another place.
                    event.currentTarget.closest("section")?.querySelector("input")?.focus();
                    setTyped("");
                    setSearch("");
                    setGroup("everything");
                  }}
                >
                  {text.clear}
                </Button>
              </div>
            ) : (
              <>
                <KeepPlace list={load}>
                  <table className="admin-table admin-list">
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
                      {page.items.map((event) => (
                        <Row
                          key={event.id}
                          event={event}
                          names={page.names}
                          now={now}
                          onNavigate={onNavigate}
                          onOpen={(project, repository) => void openPlace(project, repository)}
                        />
                      ))}
                    </tbody>
                  </table>
                </KeepPlace>
                {page.more && <ShowOlder older={older} paused={status.paused} />}
              </>
            )}
          </section>
        ),
      };

  return (
    <AdminPage
      name={text.title}
      view={view}
      loaded={loaded}
      error={error}
      errorTitle={text.errorTitle}
      errorText={text.errorText}
      status={status}
      headingRef={headingRef}
      onRetry={() => void refresh()}
    />
  );
}
