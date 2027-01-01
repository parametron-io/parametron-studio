import { Component, createRef, useId, type ReactNode } from "react";

import type { AdminPlace } from "../../lib/adminActivity";
import type { AppRoute } from "../../shell/route";
import { ErrorNote, catalogue } from "../../ui";
import { ActionButton, LinkButton } from "./AdminParts";
import type { OlderEntries } from "./useAdminList";

const text = catalogue.admin;

interface KeepPlaceProps {
  /** Another list starts at its own place. */
  list: unknown;
  children: ReactNode;
}

interface ReadingPlace {
  row: Element | null;
  top: number;
  focused: Element | null;
  focusedRow: HTMLElement | null;
}

/**
 * Rows that are added above do not move the row that someone reads. When a
 * button goes that has the focus, its row gets it.
 */
export class KeepPlace extends Component<KeepPlaceProps> {
  box = createRef<HTMLDivElement>();

  getSnapshotBeforeUpdate(previous: KeepPlaceProps): ReadingPlace | null {
    const box = this.box.current;
    if (!box || previous.list !== this.props.list) {
      return null;
    }
    const scroller = box.closest("main");
    const edge = scroller?.getBoundingClientRect().top ?? 0;
    const row =
      scroller && scroller.scrollTop > 0
        ? [...box.querySelectorAll("tbody tr")].find(
            (item) => item.getBoundingClientRect().bottom > edge,
          )
        : undefined;
    const focused = document.activeElement;
    return {
      row: row ?? null,
      top: row?.getBoundingClientRect().top ?? 0,
      focused,
      focusedRow: box.contains(focused) ? (focused?.closest("tr") ?? null) : null,
    };
  }

  componentDidUpdate(_props: KeepPlaceProps, _state: unknown, before: ReadingPlace | null) {
    const scroller = this.box.current?.closest("main");
    if (before?.row?.isConnected && scroller) {
      scroller.scrollTop += before.row.getBoundingClientRect().top - before.top;
    }
    if (before?.focusedRow?.isConnected && !before.focused?.isConnected) {
      before.focusedRow.tabIndex = -1;
      before.focusedRow.focus({ preventScroll: true });
    }
  }

  render() {
    return <div ref={this.box}>{this.props.children}</div>;
  }
}

/** Rows while a list loads. */
export function LoadingRows() {
  return (
    <div aria-busy="true" role="group" aria-label={text.loading}>
      {[60, 48, 70].map((width) => (
        <div className="admin-skeleton-row" key={width}>
          <span className="admin-skeleton" style={{ width: `${width}%` }} />
        </div>
      ))}
    </div>
  );
}

/** Below a list that has older entries. */
export function ShowOlder({ older, paused }: { older: OlderEntries; paused: boolean }) {
  const busyId = useId();
  return (
    <div className="admin-older">
      {older.error && <ErrorNote error={older.error} />}
      <ActionButton
        variant="secondary"
        paused={paused}
        busyId={older.busy ? busyId : undefined}
        onClick={older.show}
      >
        {text.showOlder}
      </ActionButton>
      <span className="admin-muted" role="status" id={busyId}>
        {older.busy && text.loading}
      </span>
    </div>
  );
}

/** "Gearbox / housing". What is deleted has its name, but leads nowhere. */
export function PlaceLinks({
  project,
  repository,
  onNavigate,
  onOpen,
}: {
  project: AdminPlace;
  repository?: AdminPlace;
  onNavigate: (route: AppRoute) => void;
  /** Opens a repository. Both are slugs. */
  onOpen: (project: string, repository: string) => void;
}) {
  return (
    <>
      {project.deleted ? (
        project.name
      ) : (
        <LinkButton
          onClick={() =>
            onNavigate({
              name: "admin_project",
              projectSlug: project.slug,
              projectName: project.name,
            })
          }
        >
          {project.name}
        </LinkButton>
      )}
      {repository && (
        <>
          {" / "}
          {project.deleted || repository.deleted ? (
            repository.name
          ) : (
            <LinkButton onClick={() => onOpen(project.slug, repository.slug)}>
              {repository.name}
            </LinkButton>
          )}
        </>
      )}
    </>
  );
}
