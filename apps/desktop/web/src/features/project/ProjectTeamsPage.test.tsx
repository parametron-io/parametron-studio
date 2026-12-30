import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/projectSettings", () => ({
  createUser: vi.fn(),
  listProjectTeams: vi.fn(),
  listProjectUsers: vi.fn(),
  listTeamMembers: vi.fn(),
  listUsers: vi.fn(),
  replaceTeamMembers: vi.fn(),
}));
vi.mock("../../lib/diagnostics", () => ({
  reportFrontendError: vi.fn(),
}));

import {
  createUser,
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
const mockedCreateUser = vi.mocked(createUser);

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

  it("creates a new user and assigns them to the selected team with validation, Enter/click guard, and refusals", async () => {
    renderPage();
    await screen.findByLabelText("Add existing user");
    fireEvent.click(screen.getByRole("button", { name: "Add new user" }));
    const dialog = await screen.findByRole("dialog", { name: "Create user" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create user" }));
    expect(await within(dialog).findByText("Enter a username.")).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText("Username"), { target: { value: "newbie" } });
    fireEvent.change(within(dialog).getByLabelText("Email"), { target: { value: "newbie@example.test" } });
    fireEvent.change(within(dialog).getByLabelText("Password"), { target: { value: "secret-pass" } });

    const pendingCreate = deferred<UserIpc>();
    mockedCreateUser.mockReturnValueOnce(pendingCreate.promise);
    const create = within(dialog).getByRole("button", { name: "Create user" });
    fireEvent.click(create);
    fireEvent.click(create);
    fireEvent.keyDown(within(dialog).getByLabelText("Username"), { key: "Enter" });
    expect(mockedCreateUser).toHaveBeenCalledTimes(1);
    expect(mockedCreateUser).toHaveBeenCalledWith({
      connection,
      username: "newbie",
      email: "newbie@example.test",
      password: "secret-pass",
    });
    mockedReplace.mockResolvedValueOnce({
      projectSlug: "alpha",
      teamSlug: "managers",
      members: [
        ...membersManagers.members,
        {
          id: 7,
          projectId: 3,
          teamSlug: "managers",
          userId: 9,
          username: "newbie",
          email: "newbie@example.test",
          createdAt: "now",
        },
      ],
    });
    await act(async () => {
      pendingCreate.resolve(newbie);
    });
    await waitFor(() =>
      expect(mockedReplace).toHaveBeenCalledWith({
        connection,
        project: "alpha",
        team: "managers",
        userIds: [2, 9],
      }),
    );
    expect(await screen.findByText("Created user and added to team.")).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Create user" })).not.toBeInTheDocument();
    expect(await screen.findByText("newbie")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Add new user" }));
    const secondDialog = await screen.findByRole("dialog", { name: "Create user" });
    expect(within(secondDialog).getByLabelText("Password")).toHaveValue("");
    fireEvent.change(within(secondDialog).getByLabelText("Username"), { target: { value: "blocked" } });
    fireEvent.change(within(secondDialog).getByLabelText("Email"), { target: { value: "blocked@example.test" } });
    fireEvent.change(within(secondDialog).getByLabelText("Password"), { target: { value: "secret-pass" } });
    mockedCreateUser.mockRejectedValueOnce({ code: "forbidden", message: "instance admin only" });
    fireEvent.click(within(secondDialog).getByRole("button", { name: "Create user" }));
    expect(await within(secondDialog).findByRole("alert")).toHaveTextContent(
      "Only a PDM instance administrator can create users.",
    );
    expect(within(secondDialog).getByLabelText("Username")).toHaveValue("blocked");
    expect(within(secondDialog).getByLabelText("Email")).toHaveValue("blocked@example.test");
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
    expect(await screen.findByText("Project teams could not be loaded.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByLabelText("Team")).toHaveValue("managers");
    second.unmount();

    mockedTeams.mockResolvedValue({ projectSlug: "alpha", teams: [] });
    const empty = renderPage();
    expect(await screen.findByText("No teams are defined for this project in PDM.")).toBeInTheDocument();
    empty.unmount();

    mockedTeams.mockResolvedValue(teamsResponse);
    const offline = renderPage();
    await screen.findByRole("button", { name: "Remove carol" });
    const callsBeforeOffline = [mockedTeams.mock.calls.length, mockedMembers.mock.calls.length];
    offline.rerender(
      <ProjectTeamsPage
        connection={connection}
        authenticated
        online={false}
        projectSlug="alpha"
        currentUsername="alice"
      />,
    );
    expect(await screen.findByText(/You are offline\. Team membership is not refreshed or changed/)).toBeInTheDocument();
    expect(screen.getByText("carol")).toBeInTheDocument();
    expect(screen.getByLabelText("Team")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Remove carol" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Add new user" })).toBeDisabled();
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
      <ProjectTeamsPage connection={connection} authenticated={false} online projectSlug="alpha" />,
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
    rendered.unmount();

    const secondPending = deferred<UserIpc>();
    mockedCreateUser.mockReturnValueOnce(secondPending.promise);
    const second = renderPage();
    await screen.findByLabelText("Add existing user");
    fireEvent.click(screen.getByRole("button", { name: "Add new user" }));
    const dialog = await screen.findByRole("dialog", { name: "Create user" });
    fireEvent.change(within(dialog).getByLabelText("Username"), { target: { value: "late" } });
    fireEvent.change(within(dialog).getByLabelText("Email"), { target: { value: "late@example.test" } });
    fireEvent.change(within(dialog).getByLabelText("Password"), { target: { value: "secret-pass" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create user" }));
    second.rerender(
      <ProjectTeamsPage
        connection={{ ...connection, baseUrl: "https://other.example.test" }}
        authenticated
        online
        projectSlug="alpha"
        currentUsername="bob"
      />,
    );
    await screen.findByLabelText("Add existing user");
    await act(async () => {
      secondPending.resolve(newbie);
    });
    expect(screen.queryByText("Created user and added to team.")).not.toBeInTheDocument();
  });
});
