import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/projectSettings", () => ({
  listProjectTeams: vi.fn(),
  listProjectUsers: vi.fn(),
  listTeamMembers: vi.fn(),
  listUsers: vi.fn(),
  replaceTeamMembers: vi.fn(),
}));
vi.mock("../../lib/adminUsers", () => ({
  adminPasswordNew: vi.fn(),
  adminUserAddToTeam: vi.fn(),
  adminUserCreate: vi.fn(),
  adminUserOptions: vi.fn(),
  adminUsersList: vi.fn(),
}));
vi.mock("../../lib/browse", () => ({ browseProjects: vi.fn() }));
vi.mock("../../lib/diagnostics", () => ({
  reportFrontendError: vi.fn(),
}));

import {
  adminPasswordNew,
  adminUserAddToTeam,
  adminUserCreate,
  adminUserOptions,
  adminUsersList,
} from "../../lib/adminUsers";
import { browseProjects } from "../../lib/browse";
import {
  listProjectTeams,
  listProjectUsers,
  listTeamMembers,
  listUsers,
  replaceTeamMembers,
  type ProjectTeamsResponse,
  type ProjectUsersResponse,
  type TeamMembersResponse,
  type UserIpc,
} from "../../lib/projectSettings";
import { ProjectTeamsPage } from "./ProjectTeamsPage";

const mockedTeams = vi.mocked(listProjectTeams);
const mockedProjectUsers = vi.mocked(listProjectUsers);
const mockedUsers = vi.mocked(listUsers);
const mockedMembers = vi.mocked(listTeamMembers);
const mockedReplace = vi.mocked(replaceTeamMembers);

const connection = {
  baseUrl: "https://pdm.example.test",
  allowInsecureHttp: false,
  requestTimeoutMs: 15000,
};

const alice: UserIpc = {
  id: 1,
  username: "alice",
  email: "alice@example.test",
  isInstanceAdmin: true,
  disabled: false,
  createdAt: "now",
};
const bob: UserIpc = {
  id: 3,
  username: "bob",
  email: "bob@example.test",
  isInstanceAdmin: false,
  disabled: false,
  createdAt: "now",
};
const newbie: UserIpc = {
  id: 9,
  username: "newbie",
  email: "newbie@example.test",
  isInstanceAdmin: false,
  disabled: false,
  createdAt: "now",
};

const teamsResponse: ProjectTeamsResponse = {
  projectSlug: "alpha",
  teams: [
    { slug: "managers", name: "Managers" },
    { slug: "mechanical", name: "Mechanical Engineering" },
  ],
};
const projectUsersResponse: ProjectUsersResponse = { projectSlug: "alpha", users: [alice] };
const membersManagers: TeamMembersResponse = {
  projectSlug: "alpha",
  teamSlug: "managers",
  members: [
    {
      id: 5,
      projectId: 3,
      teamSlug: "managers",
      userId: 2,
      username: "carol",
      email: "carol@example.test",
      createdAt: "now",
    },
  ],
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function renderPage(overrides: Partial<Parameters<typeof ProjectTeamsPage>[0]> = {}) {
  return render(
    <ProjectTeamsPage
      connection={connection}
      authenticated
      online
      projectSlug="alpha"
      projectName="Alpha"
      currentUsername="alice"
      {...overrides}
    />,
  );
}

describe("ProjectTeamsPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedTeams.mockResolvedValue(teamsResponse);
    mockedProjectUsers.mockResolvedValue(projectUsersResponse);
    mockedUsers.mockResolvedValue({ users: [alice, bob], total: 2, limit: 200, offset: 0 });
    mockedMembers.mockResolvedValue(membersManagers);
    mockedReplace.mockResolvedValue(membersManagers);
  });

  it("loads existing teams, members, and selectable users without any team creation UI", async () => {
    const pendingTeams = deferred<ProjectTeamsResponse>();
    const pendingMembers = deferred<TeamMembersResponse>();
    mockedTeams.mockReturnValueOnce(pendingTeams.promise);
    mockedMembers.mockReturnValueOnce(pendingMembers.promise);
    renderPage();
    expect(await screen.findByText("Loading project teams...")).toBeInTheDocument();
    await act(async () => {
      pendingTeams.resolve(teamsResponse);
    });
    expect(await screen.findByLabelText("Team")).toHaveValue("managers");
    expect(await screen.findByText("Loading team members...")).toBeInTheDocument();
    await act(async () => {
      pendingMembers.resolve(membersManagers);
    });
    expect(await screen.findByRole("list", { name: "Team members" })).toBeInTheDocument();
    expect(screen.getByText("carol")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove carol" })).toBeInTheDocument();
    const addSelect = screen.getByLabelText("Add existing user");
    expect(within(addSelect).getByRole("option", { name: "bob" })).toBeInTheDocument();
    expect(within(addSelect).getByRole("option", { name: "alice" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Create team|New team/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/New team/i)).not.toBeInTheDocument();
    expect(mockedTeams).toHaveBeenCalledWith({ connection, project: "alpha" });
    expect(mockedProjectUsers).toHaveBeenCalledWith({ connection, project: "alpha" });
    expect(mockedMembers).toHaveBeenCalledWith({ connection, project: "alpha", team: "managers" });
  });

  it("adds an existing user to the selected team with single-flight double click", async () => {
    const pending = deferred<TeamMembersResponse>();
    mockedReplace.mockReturnValueOnce(pending.promise);
    renderPage();
    const addSelect = await screen.findByLabelText("Add existing user");
    fireEvent.change(addSelect, { target: { value: "3" } });
    const add = screen.getByRole("button", { name: "Add to team" });
    fireEvent.click(add);
    fireEvent.click(add);
    expect(mockedReplace).toHaveBeenCalledTimes(1);
    expect(mockedReplace).toHaveBeenCalledWith({
      connection,
      project: "alpha",
      team: "managers",
      userIds: [2, 3],
    });
    await act(async () => {
      pending.resolve({
        projectSlug: "alpha",
        teamSlug: "managers",
        members: [
          ...membersManagers.members,
          {
            id: 6,
            projectId: 3,
            teamSlug: "managers",
            userId: 3,
            username: "bob",
            email: "bob@example.test",
            createdAt: "now",
          },
        ],
      });
    });
    expect(await screen.findByText("Team membership updated.")).toBeInTheDocument();
    expect(await screen.findByText("bob")).toBeInTheDocument();
  });

  it("removes a member and shows clear PDM self-lockout/forbidden refusals", async () => {
    renderPage();
    await screen.findByRole("button", { name: "Remove carol" });
    mockedReplace.mockRejectedValueOnce({
      code: "self_lockout",
      message: "membership change would leave no active policy:admin actor",
    });
    fireEvent.click(screen.getByRole("button", { name: "Remove carol" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "This change would leave the project without an active policy administrator.",
    );
    expect(screen.getByText("carol")).toBeInTheDocument();

    mockedReplace.mockResolvedValueOnce({
      projectSlug: "alpha",
      teamSlug: "managers",
      members: [],
    });
    fireEvent.click(screen.getByRole("button", { name: "Remove carol" }));
    await waitFor(() =>
      expect(mockedReplace).toHaveBeenLastCalledWith({
        connection,
        project: "alpha",
        team: "managers",
        userIds: [],
      }),
    );
    expect(await screen.findByText("No members in this team.")).toBeInTheDocument();
  });

  it("opens the one dialog for new users, for administrators only", async () => {
    const member = renderPage();
    await screen.findByLabelText("Add existing user");
    expect(screen.queryByRole("button", { name: "New user" })).not.toBeInTheDocument();
    member.unmount();

    const password = ["made", "by", "test"].join("-");
    vi.mocked(adminUsersList).mockResolvedValue([]);
    vi.mocked(adminUserOptions).mockResolvedValue({
      role: "member",
      minPasswordLength: 8,
      changeTemporaryPassword: true,
      email: "not_set_up",
    });
    vi.mocked(adminPasswordNew).mockResolvedValue(password);
    vi.mocked(adminUserCreate).mockResolvedValue({ id: 9, email: "not_requested" });
    vi.mocked(adminUserAddToTeam).mockResolvedValue();
    vi.mocked(browseProjects).mockResolvedValue({ projects: [] });
    renderPage({ isInstanceAdmin: true });
    await screen.findByLabelText("Add existing user");
    fireEvent.change(screen.getByLabelText("Team"), { target: { value: "mechanical" } });
    screen.getByRole("button", { name: "New user" }).focus();
    fireEvent.click(screen.getByRole("button", { name: "New user" }));
    expect(await screen.findByLabelText("Add to a project")).toHaveDisplayValue("Alpha");
    const dialog = within(screen.getByRole("dialog", { name: "New user" }));
    await waitFor(() =>
      expect(dialog.getByLabelText("Team")).toHaveDisplayValue("Mechanical Engineering"),
    );
    fireEvent.change(dialog.getByLabelText("Username"), { target: { value: "newbie" } });
    fireEvent.change(dialog.getByLabelText("Email"), { target: { value: newbie.email } });
    mockedMembers.mockClear();
    mockedUsers.mockResolvedValue({ users: [bob, newbie], total: 2, limit: 200, offset: 0 });
    fireEvent.click(dialog.getByRole("button", { name: "Add user" }));
    const added = within(await screen.findByRole("dialog", { name: "User added" }));
    expect(adminUserAddToTeam).toHaveBeenCalledExactlyOnceWith({
      connection,
      userId: 9,
      project: "alpha",
      team: "mechanical",
    });
    // The page behind it shows the new member without a new visit.
    await waitFor(() => expect(mockedMembers).toHaveBeenCalledTimes(1));
    fireEvent.click(added.getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New user" })).toHaveFocus();
    expect(document.body.innerHTML).not.toContain(password);
  });

  it("covers forbidden, error retry, empty, and offline preserved states", async () => {
    mockedTeams.mockRejectedValueOnce({ code: "forbidden", message: "no access" });
    const first = renderPage();
    expect(await screen.findByText("Permission required")).toBeInTheDocument();
    expect(
      screen.getByText("You do not have permission to view or manage teams for this project."),
    ).toBeInTheDocument();
    first.unmount();

    mockedTeams.mockRejectedValueOnce({ code: "connect_failed", message: "connection refused" });
    mockedTeams.mockResolvedValueOnce(teamsResponse);
    const second = renderPage();
    expect(await screen.findByText("The teams could not be loaded")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByLabelText("Team")).toHaveValue("managers");
    second.unmount();

    mockedTeams.mockResolvedValue({ projectSlug: "alpha", teams: [] });
    const empty = renderPage();
    expect(await screen.findByText("No teams are defined for this project in PDM.")).toBeInTheDocument();
    empty.unmount();

    mockedTeams.mockResolvedValue(teamsResponse);
    const offline = renderPage({ isInstanceAdmin: true });
    await screen.findByRole("button", { name: "Remove carol" });
    const callsBeforeOffline = [mockedTeams.mock.calls.length, mockedMembers.mock.calls.length];
    offline.rerender(
      <ProjectTeamsPage
        connection={connection}
        authenticated
        online={false}
        isInstanceAdmin
        projectSlug="alpha"
        projectName="Alpha"
        currentUsername="alice"
      />,
    );
    expect(await screen.findByText(/You are offline\. Team membership is not refreshed or changed/)).toBeInTheDocument();
    expect(screen.getByText("carol")).toBeInTheDocument();
    expect(screen.getByLabelText("Team")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Remove carol" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "New user" })).toBeDisabled();
    expect(mockedReplace).not.toHaveBeenCalled();
    expect(mockedTeams.mock.calls.length).toBe(callsBeforeOffline[0]);
    expect(mockedMembers.mock.calls.length).toBe(callsBeforeOffline[1]);
    offline.unmount();

    mockedTeams.mockClear();
    mockedMembers.mockClear();
    renderPage({ online: false });
    expect(screen.getByText(/Project teams cannot be loaded while offline/)).toBeInTheDocument();
    expect(mockedTeams).not.toHaveBeenCalled();
    expect(mockedMembers).not.toHaveBeenCalled();
  });

  it("ignores stale mutation responses after session expiry or server change", async () => {
    const pending = deferred<TeamMembersResponse>();
    mockedReplace.mockReturnValueOnce(pending.promise);
    const rendered = renderPage();
    await screen.findByLabelText("Add existing user");
    fireEvent.click(screen.getByRole("button", { name: "Add to team" }));
    rendered.rerender(
      <ProjectTeamsPage connection={connection} authenticated={false} online projectSlug="alpha" projectName="Alpha" />,
    );
    await act(async () => {
      pending.resolve({
        projectSlug: "alpha",
        teamSlug: "managers",
        members: [...membersManagers.members, { id: 9, projectId: 3, teamSlug: "managers", userId: 3, username: "bob", email: "bob@example.test", createdAt: "now" }],
      });
    });
    expect(screen.getByText("Sign in to view repositories")).toBeInTheDocument();
    expect(screen.queryByText("Team membership updated.")).not.toBeInTheDocument();
  });
});
