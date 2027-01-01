import markOnDark from "../assets/brand/parametron-mark-on-dark.svg";
import markOnLight from "../assets/brand/parametron-mark-on-light.svg";
import type { ServerStatus } from "../lib/requestStatus";
import { catalogue } from "../ui";
import { isAdminRoute, type AdminRoute, type AppRoute } from "./route";
import { BackIcon, BellIcon, SettingsIcon, UserIcon } from "./ShellIcons";

export interface TopBarProps {
  route: AppRoute;
  serverStatus: ServerStatus;
  unreadCount: number;
  unreadCountCapped: boolean;
  username: string;
  authenticated: boolean;
  onBack: () => void;
  onProjects: () => void;
  onProject: () => void;
  onNotifications: () => void;
  onSettings: () => void;
  /** Only for instance administrators. */
  onAdmin?: () => void;
  /** The admin area only says that the user may not see it. */
  adminDenied: boolean;
  onRunners: () => void;
  onProfile: () => void;
}

const STATUS_LABELS: Record<ServerStatus, string> = {
  checking: catalogue.server.checking,
  connected: catalogue.server.connected,
  offline: catalogue.server.offline,
  signed_out: catalogue.server.signedOut,
  session_expired: catalogue.server.sessionExpired,
  server_problem: catalogue.server.serverProblem,
};

function initials(username: string): string {
  const trimmed = username.trim();
  if (!trimmed) {
    return "?";
  }
  return trimmed.slice(0, 2).toUpperCase();
}

function BrandMark() {
  return (
    <>
      <span className="studio-brand-mark" aria-hidden="true">
        <img className="studio-brand-mark-dark" src={markOnDark} alt="" width="28" height="28" />
        <img className="studio-brand-mark-light" src={markOnLight} alt="" width="28" height="28" />
      </span>
      <span className="studio-brand-name">{catalogue.brand.wordmark}</span>
    </>
  );
}

function ServerStatusLabel({ serverStatus }: { serverStatus: ServerStatus }) {
  const label = STATUS_LABELS[serverStatus];
  return (
    <div
      className={`studio-server-status studio-server-status-${serverStatus}`}
      role="status"
      aria-label={`${catalogue.server.statusLabel}: ${label}`}
    >
      <span className="studio-server-dot" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

/** The bar without anything to open, while the user has to do something first. */
export function AccountBar({
  serverStatus,
  username,
}: {
  serverStatus: ServerStatus;
  username: string;
}) {
  return (
    <header className="studio-topbar">
      <span className="studio-topbar-brand">
        <BrandMark />
      </span>
      <div className="studio-topbar-search-slot" aria-hidden="true" />
      <div className="studio-topbar-actions">
        <ServerStatusLabel serverStatus={serverStatus} />
        <span className="studio-profile-button" role="img" aria-label={username} title={username}>
          {initials(username)}
        </span>
      </div>
    </header>
  );
}

function AdminBreadcrumb({ route, onRunners }: { route: AdminRoute; onRunners: () => void }) {
  const separator = (
    <span className="studio-breadcrumb-separator" aria-hidden="true">
      /
    </span>
  );
  return (
    <nav className="studio-breadcrumb" aria-label={catalogue.nav.breadcrumbLabel}>
      <span className="studio-breadcrumb-area">{catalogue.nav.admin}</span>
      {separator}
      {route.name === "server" ? (
        <span aria-current="page">{catalogue.adminServer.title}</span>
      ) : route.name === "runners" ? (
        <span aria-current="page">{catalogue.runners.title}</span>
      ) : (
        <>
          <button type="button" className="studio-breadcrumb-link" onClick={onRunners}>
            {catalogue.runners.title}
          </button>
          {separator}
          <span aria-current="page">
            {route.name === "runner" ? route.runnerName : catalogue.runners.addCrumb}
          </span>
        </>
      )}
    </nav>
  );
}

export function TopBar({
  route,
  serverStatus,
  unreadCount,
  unreadCountCapped,
  username,
  authenticated,
  onBack,
  onProjects,
  onProject,
  onNotifications,
  onSettings,
  onAdmin,
  adminDenied,
  onRunners,
  onProfile,
}: TopBarProps) {
  const project = route.name === "project" || route.name === "repository" ? route.project : null;
  const repository = route.name === "repository" ? route.repository : null;
  const currentLabel =
    route.name === "projects"
      ? catalogue.nav.projects
      : route.name === "notifications"
        ? catalogue.nav.notifications
        : route.name === "settings"
          ? catalogue.nav.settings
          : null;

  return (
    <header className="studio-topbar">
      {route.name !== "projects" && (
        <button
          type="button"
          className="studio-icon-button studio-back-button"
          aria-label={catalogue.nav.back}
          title={catalogue.nav.back}
          onClick={onBack}
        >
          <BackIcon />
        </button>
      )}
      <button
        type="button"
        className="studio-topbar-brand"
        aria-label={catalogue.brand.wordmark}
        onClick={onProjects}
      >
        <BrandMark />
      </button>

      {adminDenied ? (
        <nav className="studio-breadcrumb" aria-label={catalogue.nav.breadcrumbLabel}>
          <span className="studio-breadcrumb-area" aria-current="page">
            {catalogue.nav.admin}
          </span>
        </nav>
      ) : isAdminRoute(route) ? (
        <AdminBreadcrumb route={route} onRunners={onRunners} />
      ) : (
        <nav className="studio-breadcrumb" aria-label={catalogue.nav.breadcrumbLabel}>
          {route.name === "projects" ? (
            <span aria-current="page">{catalogue.nav.projects}</span>
          ) : (
            <button type="button" className="studio-breadcrumb-link" onClick={onProjects}>
              {catalogue.nav.projects}
            </button>
          )}
          {project &&
            (repository ? (
              <>
                <span className="studio-breadcrumb-separator" aria-hidden="true">
                  /
                </span>
                <button type="button" className="studio-breadcrumb-link" onClick={onProject}>
                  {project.name}
                </button>
              </>
            ) : (
              <>
                <span className="studio-breadcrumb-separator" aria-hidden="true">
                  /
                </span>
                <span aria-current="page">{project.name}</span>
              </>
            ))}
          {repository && (
            <>
              <span className="studio-breadcrumb-separator" aria-hidden="true">
                /
              </span>
              <span aria-current="page">{repository.name}</span>
            </>
          )}
          {currentLabel && route.name !== "projects" && (
            <>
              <span className="studio-breadcrumb-separator" aria-hidden="true">
                /
              </span>
              <span aria-current="page">{currentLabel}</span>
            </>
          )}
        </nav>
      )}

      <div className="studio-topbar-search-slot" aria-hidden="true" />

      <div className="studio-topbar-actions">
        {onAdmin && (
          <button
            type="button"
            className="studio-admin-button"
            aria-pressed={isAdminRoute(route)}
            onClick={onAdmin}
          >
            {catalogue.nav.admin}
          </button>
        )}
        <ServerStatusLabel serverStatus={serverStatus} />
        <button
          type="button"
          className="studio-icon-button"
          aria-label={catalogue.notifications.openLabel}
          title={catalogue.notifications.openLabel}
          aria-pressed={route.name === "notifications"}
          onClick={onNotifications}
        >
          <BellIcon />
          {unreadCount > 0 && (
            <span className="studio-unread-badge" data-testid="notifications-unread-badge">
              {unreadCount}
              {unreadCountCapped ? "+" : ""}
            </span>
          )}
        </button>
        <button
          type="button"
          className="studio-icon-button"
          aria-label={catalogue.nav.settings}
          title={catalogue.nav.settings}
          aria-pressed={route.name === "settings"}
          onClick={onSettings}
        >
          <SettingsIcon />
        </button>
        <button
          type="button"
          className="studio-profile-button"
          aria-label={authenticated && username ? `${catalogue.nav.profile}: ${username}` : catalogue.nav.profile}
          title={authenticated && username ? username : catalogue.nav.profile}
          aria-pressed={false}
          onClick={onProfile}
        >
          {authenticated && username ? initials(username) : <UserIcon />}
        </button>
      </div>
    </header>
  );
}
