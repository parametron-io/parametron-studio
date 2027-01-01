import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/browse", () => ({
  browseRepositories: vi.fn(),
}));
vi.mock("../lib/projects", () => ({
  projectStorage: vi.fn(),
}));
vi.mock("../lib/repositories", () => ({
  createRepository: vi.fn(),
}));
vi.mock("../lib/diagnostics", () => ({
  reportFrontendError: vi.fn(),
}));
vi.mock("../lib/projectSettings", () => ({
  getApprovalSettings: vi.fn(),
  listProjectTeams: vi.fn(),
  listProjectUsers: vi.fn(),
  listTeamMembers: vi.fn(),
  listUsers: vi.fn(),
  replaceTeamMembers: vi.fn(),
  updateApprovalSettings: vi.fn(),
}));

import { browseRepositories, type BrowseProject, type BrowseRepository } from "../lib/browse";
import {
  getApprovalSettings,
  listProjectTeams,
  listProjectUsers,
  listTeamMembers,
  listUsers,
} from "../lib/projectSettings";
import { projectStorage } from "../lib/projects";
import { createRepository } from "../lib/repositories";
import { ProjectPage } from "./ProjectPage";

const mockedBrowseRepositories = vi.mocked(browseRepositories);
const mockedCreateRepository = vi.mocked(createRepository);

const connection = {
  baseUrl: "https://pdm.example.test",
  allowInsecureHttp: false,
  requestTimeoutMs: 15000,
};

const project: BrowseProject = {
  id: 1,
  slug: "alpha",
  name: "Alpha",
  description: "Alpha project",
  ownerId: 1,
  visibility: "private",
  degradedPolicy: false,
  createdAt: "now",
};

const frame: BrowseRepository = {
  id: 7,
  projectId: 1,
  slug: "frame-assembly",
  name: "frame-assembly",
  description: "",
  defaultBranch: "main",
  visibility: "private",
  isConfigRepo: false,
  forkedFromLabel: "",
  forkedFromSha: "",
  createdAt: "now",
};

const configRepo: BrowseRepository = {
  ...frame,
  id: 8,
  slug: "project-config",
  name: "project-config",
  isConfigRepo: true,
};

const archivedRepo: BrowseRepository = {
  ...frame,
  id: 9,
  slug: "old-frame",
  name: "old-frame",
  archivedAt: "yesterday",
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

function renderPage(overrides: Partial<Parameters<typeof ProjectPage>[0]> = {}) {
  return render(
    <ProjectPage
      connection={connection}
      authenticated
      project={project}
      onOpenRepository={vi.fn()}
      {...overrides}
    />,
  );
}

describe("ProjectPage repositories", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedBrowseRepositories.mockResolvedValue({ repositories: [frame] });
    vi.mocked(listProjectTeams).mockResolvedValue({
      projectSlug: "alpha",
      teams: [
        { slug: "managers", name: "Managers" },
        { slug: "mechanical", name: "Mechanical Engineering" },
      ],
    });
    vi.mocked(getApprovalSettings).mockResolvedValue({
      team: "managers",
      needed: 1,
      askAgain: true,
      defaulted: false,
      reason: "",
    });
    vi.mocked(listProjectUsers).mockResolvedValue({
      projectSlug: "alpha",
      users: [{ id: 1, username: "alice", email: "alice@example.test", isInstanceAdmin: false, disabled: false, createdAt: "now" }],
    });
    vi.mocked(listUsers).mockResolvedValue({ users: [], total: 0, limit: 200, offset: 0 });
    vi.mocked(listTeamMembers).mockResolvedValue({
      projectSlug: "alpha",
      teamSlug: "managers",
      members: [],
    });
  });

  it("opens the minimal Workflows tab under the project view", async () => {
    renderPage({ currentUsername: "alice" });
    await screen.findByRole("button", { name: "Open repository frame-assembly" });
    fireEvent.click(screen.getByRole("tab", { name: "Workflows" }));
    expect(await screen.findByLabelText("Who reviews")).toHaveValue("managers");
    expect(screen.getByLabelText("Approvals needed")).toHaveValue("1");
    expect(screen.getByLabelText("Ask again after a new check-in")).toBeChecked();
    expect(screen.queryByRole("button", { name: "Open repository frame-assembly" })).not.toBeInTheDocument();
    expect(listProjectTeams).toHaveBeenCalledWith({ connection, project: "alpha" });
    fireEvent.click(screen.getByRole("tab", { name: "Repositories" }));
    expect(await screen.findByRole("button", { name: "Open repository frame-assembly" })).toBeVisible();
  });

  it("opens the Teams tab under the project view", async () => {
    renderPage({ currentUsername: "alice" });
    await screen.findByRole("button", { name: "Open repository frame-assembly" });
    fireEvent.click(screen.getByRole("tab", { name: "Teams" }));
    expect(await screen.findByLabelText("Team")).toHaveValue("managers");
    // Only administrators add users to the server.
    expect(screen.queryByRole("button", { name: "New user" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /New team|Create team/i })).not.toBeInTheDocument();
    await waitFor(() =>
      expect(listTeamMembers).toHaveBeenCalledWith({ connection, project: "alpha", team: "managers" }),
    );
  });

  it("lists identifiers, visibility and default branch, hiding config and archived repositories", async () => {
    mockedBrowseRepositories.mockResolvedValue({
      repositories: [frame, configRepo, archivedRepo],
    });
    renderPage();
    const row = await screen.findByRole("button", { name: "Open repository frame-assembly" });
    expect(row).toBeVisible();
    expect(within(row).getByText("frame-assembly")).toBeInTheDocument();
    expect(within(row).getByText("private")).toBeInTheDocument();
    expect(within(row).getByText(/main/)).toBeInTheDocument();
    expect(screen.queryByText("project-config")).not.toBeInTheDocument();
    expect(screen.queryByText("old-frame")).not.toBeInTheDocument();
    expect(mockedBrowseRepositories).toHaveBeenCalledWith({
      connection,
      project: "alpha",
      includeArchived: false,
    });
  });

  it("covers loading, empty, error, offline and retry states with empty-state New repository", async () => {
    const pending = deferred<{ repositories: BrowseRepository[] }>();
    mockedBrowseRepositories.mockReturnValueOnce(pending.promise);
    const first = renderPage();
    expect(screen.getByText("Loading repositories...")).toBeInTheDocument();
    first.unmount();

    mockedBrowseRepositories.mockResolvedValueOnce({ repositories: [] });
    const second = renderPage();
    expect(await screen.findByText("No repositories available")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "New repository" }));
    expect(await screen.findByRole("heading", { name: "New repository" })).toBeVisible();
    second.unmount();

    mockedBrowseRepositories.mockRejectedValueOnce({
      code: "forbidden",
      message: "no access to repositories",
    });
    const third = renderPage();
    expect(await screen.findByText("No access to repositories.")).toBeInTheDocument();
    mockedBrowseRepositories.mockResolvedValueOnce({ repositories: [frame] });
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("button", { name: "Open repository frame-assembly" })).toBeVisible();
    third.unmount();

    mockedBrowseRepositories.mockClear();
    const offline = renderPage({ online: false });
    expect(screen.getByText("You are offline")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New repository" })).not.toBeInTheDocument();
    expect(mockedBrowseRepositories).not.toHaveBeenCalled();
    offline.rerender(
      <ProjectPage
        connection={connection}
        authenticated
        online
        project={project}
        onOpenRepository={vi.fn()}
      />,
    );
    expect(await screen.findByRole("button", { name: "Open repository frame-assembly" })).toBeVisible();
    offline.unmount();

    mockedBrowseRepositories.mockRejectedValueOnce({
      code: "connect_failed",
      message: "connection refused",
    });
    renderPage();
    expect(await screen.findByText("You are offline")).toBeInTheDocument();
    expect(screen.getByText(/connection refused/)).toBeInTheDocument();
  });

  it("shows identifier and visibility errors on related fields without clearing values", async () => {
    renderPage();
    expect(await screen.findByRole("button", { name: "Open repository frame-assembly" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "New repository" }));
    const dialog = await screen.findByRole("dialog", { name: "New repository" });
    expect(within(dialog).queryByLabelText("Name")).not.toBeInTheDocument();
    const identifierInput = within(dialog).getByLabelText("Identifier");
    const visibility = within(dialog).getByLabelText("Visibility");
    expect(visibility).toHaveDisplayValue("Default of this server");
    expect([...visibility.querySelectorAll("option")].map((option) => option.textContent)).toEqual([
      "Default of this server",
      "Private",
      "Internal",
      "Public",
    ]);

    mockedCreateRepository.mockRejectedValueOnce({
      code: "repository_exists",
      message: "repository slug already exists in project",
    });
    fireEvent.change(identifierInput, { target: { value: "frame-assembly" } });
    fireEvent.change(visibility, { target: { value: "internal" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create repository" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "repository slug already exists in project",
    );
    expect(identifierInput).toHaveAttribute("aria-invalid", "true");
    expect(visibility).not.toHaveAttribute("aria-invalid");
    expect(identifierInput).toHaveValue("frame-assembly");
    expect(visibility).toHaveValue("internal");

    mockedCreateRepository.mockRejectedValueOnce({
      code: "visibility_exceeds_project",
      message: "repository visibility cannot be broader than project visibility",
    });
    fireEvent.change(visibility, { target: { value: "public" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create repository" }));
    expect(mockedCreateRepository).toHaveBeenLastCalledWith(
      expect.objectContaining({ visibility: "public" }),
    );
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "repository visibility cannot be broader than project visibility",
    );
    expect(visibility).toHaveAttribute("aria-invalid", "true");
    expect(identifierInput).not.toHaveAttribute("aria-invalid");
    expect(identifierInput).toHaveValue("frame-assembly");
    expect(visibility).toHaveValue("public");
  });

  it("shows permission and archived-project refusals clearly on the form", async () => {
    mockedCreateRepository
      .mockRejectedValueOnce({
        code: "forbidden",
        message: "operation is not allowed for this actor",
      })
      .mockRejectedValueOnce({
        code: "project_archived",
        message: "project is archived and read-only",
      });
    renderPage();
    expect(await screen.findByRole("button", { name: "Open repository frame-assembly" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "New repository" }));
    const dialog = await screen.findByRole("dialog", { name: "New repository" });
    const identifierInput = within(dialog).getByLabelText("Identifier");
    fireEvent.change(identifierInput, { target: { value: "new-frame" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create repository" }));
    const permissionAlert = await within(dialog).findByRole("alert");
    expect(permissionAlert).toHaveTextContent(
      "You do not have permission to create repositories in this project.",
    );
    expect(permissionAlert).toHaveTextContent("operation is not allowed for this actor");
    expect(identifierInput).toHaveValue("new-frame");
    fireEvent.click(within(dialog).getByRole("button", { name: "Create repository" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Project is archived");
    expect(identifierInput).toHaveValue("new-frame");
  });

  it("sends one create request for Enter and double click while pending", async () => {
    const pending = deferred<BrowseRepository>();
    mockedCreateRepository.mockReturnValue(pending.promise);
    const onOpenRepository = vi.fn();
    renderPage({ onOpenRepository });
    expect(await screen.findByRole("button", { name: "Open repository frame-assembly" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "New repository" }));
    const dialog = await screen.findByRole("dialog", { name: "New repository" });
    const identifierInput = within(dialog).getByLabelText("Identifier");
    fireEvent.change(identifierInput, { target: { value: "new-frame" } });
    const createButton = within(dialog).getByRole("button", { name: "Create repository" });
    const form = dialog.querySelector("form");
    fireEvent.keyDown(identifierInput, { key: "Enter" });
    expect(mockedCreateRepository).toHaveBeenCalledTimes(1);
    fireEvent.click(createButton);
    fireEvent.click(createButton);
    if (form) {
      fireEvent.submit(form);
      fireEvent.submit(form);
    }
    expect(mockedCreateRepository).toHaveBeenCalledTimes(1);
    const created = { ...frame, id: 20, slug: "new-frame", name: "new-frame" };
    pending.resolve(created);
    await waitFor(() => expect(onOpenRepository).toHaveBeenCalledWith(created));
    expect(mockedCreateRepository).toHaveBeenCalledTimes(1);
  });

  it("refreshes repositories after a dropped connection without retrying and reports a matching identifier", async () => {
    const created = { ...frame, id: 20, slug: "new-frame", name: "new-frame" };
    mockedBrowseRepositories
      .mockResolvedValueOnce({ repositories: [frame] })
      .mockResolvedValueOnce({ repositories: [frame, created] });
    mockedCreateRepository.mockRejectedValueOnce({
      code: "connect_failed",
      message: "connection dropped",
    });
    const onOpenRepository = vi.fn();
    renderPage({ onOpenRepository });
    expect(await screen.findByRole("button", { name: "Open repository frame-assembly" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "New repository" }));
    const dialog = await screen.findByRole("dialog", { name: "New repository" });
    const identifierInput = within(dialog).getByLabelText("Identifier");
    fireEvent.change(identifierInput, { target: { value: "new-frame" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create repository" }));
    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent("A repository with this identifier already exists");
    expect(alert).toHaveTextContent("connection dropped during creation");
    expect(identifierInput).toHaveAttribute("aria-invalid", "true");
    expect(identifierInput).toHaveValue("new-frame");
    expect(mockedCreateRepository).toHaveBeenCalledTimes(1);
    expect(mockedBrowseRepositories).toHaveBeenCalledTimes(2);
    expect(onOpenRepository).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: "Open repository new-frame" }).length).toBe(1),
    );
  });

  it("reports a dropped connection when the refreshed list does not contain the identifier", async () => {
    mockedBrowseRepositories
      .mockResolvedValueOnce({ repositories: [frame] })
      .mockResolvedValueOnce({ repositories: [frame] });
    mockedCreateRepository.mockRejectedValueOnce({
      code: "request_timeout",
      message: "timed out",
    });
    renderPage();
    expect(await screen.findByRole("button", { name: "Open repository frame-assembly" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "New repository" }));
    const dialog = await screen.findByRole("dialog", { name: "New repository" });
    const identifierInput = within(dialog).getByLabelText("Identifier");
    fireEvent.change(identifierInput, { target: { value: "new-frame" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create repository" }));
    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent("The connection dropped while creating the repository");
    expect(identifierInput).toHaveValue("new-frame");
    expect(mockedCreateRepository).toHaveBeenCalledTimes(1);
    expect(mockedBrowseRepositories).toHaveBeenCalledTimes(2);
  });

  it("opens a created repository and updates the list", async () => {
    const created = { ...frame, id: 20, slug: "new-frame", name: "new-frame" };
    mockedCreateRepository.mockResolvedValueOnce(created);
    const onOpenRepository = vi.fn();
    renderPage({ onOpenRepository });
    expect(await screen.findByRole("button", { name: "Open repository frame-assembly" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "New repository" }));
    const dialog = await screen.findByRole("dialog", { name: "New repository" });
    fireEvent.change(within(dialog).getByLabelText("Identifier"), {
      target: { value: "new-frame" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create repository" }));
    await waitFor(() => expect(onOpenRepository).toHaveBeenCalledWith(created));
    expect(screen.queryByRole("dialog", { name: "New repository" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open repository new-frame" })).toBeVisible();
    expect(mockedCreateRepository).toHaveBeenCalledWith({
      connection,
      project: "alpha",
      slug: "new-frame",
    });
  });

  it("requires an identifier before sending a create request", async () => {
    renderPage();
    expect(await screen.findByRole("button", { name: "Open repository frame-assembly" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "New repository" }));
    const dialog = await screen.findByRole("dialog", { name: "New repository" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create repository" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Enter a repository identifier.",
    );
    expect(mockedCreateRepository).not.toHaveBeenCalled();
  });
});

describe("ProjectPage limits", () => {
  const GB = 1024 ** 3;
  const reason = "This project has 50 of 50 repositories. An admin can raise the limit.";
  const newRepository = () => screen.getByRole("button", { name: "New repository" });

  beforeEach(() => {
    vi.clearAllMocks();
    mockedBrowseRepositories.mockResolvedValue({ repositories: [frame] });
    vi.mocked(listProjectTeams).mockResolvedValue({ projectSlug: "alpha", teams: [] });
    vi.mocked(getApprovalSettings).mockResolvedValue({
      team: "",
      needed: 1,
      askAgain: true,
      defaulted: false,
      reason: "",
    });
    vi.mocked(projectStorage).mockResolvedValue({ usedBytes: 3 * GB, limitBytes: 20 * GB });
  });

  it("disables New repository after the server refused, until the list is loaded again", async () => {
    mockedCreateRepository.mockRejectedValue({
      code: "repository_limit_reached",
      message: "raw",
      details: { limit: 50 },
    });
    renderPage();
    await screen.findByText("frame-assembly");
    expect(newRepository()).not.toHaveAttribute("aria-disabled");
    fireEvent.click(newRepository());
    fireEvent.change(screen.getByLabelText("Identifier"), { target: { value: "gearbox" } });
    fireEvent.click(screen.getByRole("button", { name: "Create repository" }));
    const dialog = screen.getByRole("dialog");
    expect(await within(dialog).findByText(reason)).toBeVisible();
    expect(screen.getByLabelText("Identifier")).toHaveValue("gearbox");
    // The window can come back to the front while the form is open.
    fireEvent(window, new Event("focus"));
    expect(mockedBrowseRepositories).toHaveBeenCalledTimes(1);

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(newRepository()).toHaveAttribute("aria-disabled", "true");
    expect(newRepository()).toHaveAccessibleDescription(reason);
    fireEvent.click(newRepository());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    fireEvent(window, new Event("focus"));
    await waitFor(() => expect(newRepository()).not.toHaveAttribute("aria-disabled"));
    expect(mockedBrowseRepositories).toHaveBeenCalledTimes(2);
  });

  it("says how many repositories there are when the limit was lowered later", async () => {
    mockedBrowseRepositories.mockResolvedValue({
      repositories: ["a", "b", "c"].map((slug, index) => ({ ...frame, id: index + 1, slug })),
    });
    mockedCreateRepository.mockRejectedValue({
      code: "repository_limit_reached",
      message: "raw",
      details: { limit: 2 },
    });
    renderPage();
    await screen.findByText("c");
    fireEvent.click(newRepository());
    fireEvent.change(screen.getByLabelText("Identifier"), { target: { value: "gearbox" } });
    fireEvent.click(screen.getByRole("button", { name: "Create repository" }));
    const lowered = "This project has 3 of 2 repositories. An admin can raise the limit.";
    const dialog = screen.getByRole("dialog");
    expect(await within(dialog).findByText(lowered)).toBeVisible();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(newRepository()).toHaveAccessibleDescription(lowered);
  });

  it("shows the owner the storage and its limit, to read only", async () => {
    renderPage({ showStorage: true });
    fireEvent.click(screen.getByRole("tab", { name: "Workflows" }));
    const storage = await screen.findByRole("region", { name: "Storage" });
    expect(await within(storage).findByText("3 GB of 20 GB used")).toBeVisible();
    expect(within(storage).getByText("Only an admin can change this limit.")).toBeVisible();
    expect(within(storage).queryByRole("button")).not.toBeInTheDocument();
    expect(projectStorage).toHaveBeenCalledWith({ connection, project: "alpha" });
  });

  it("shows only what is used without a limit", async () => {
    vi.mocked(projectStorage).mockResolvedValue({ usedBytes: 3 * GB });
    renderPage({ showStorage: true });
    fireEvent.click(screen.getByRole("tab", { name: "Workflows" }));
    expect(await screen.findByText("3 GB used")).toBeVisible();
    expect(screen.queryByText("Only an admin can change this limit.")).not.toBeInTheDocument();
  });

  it("does not ask for the storage for anyone else", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("tab", { name: "Workflows" }));
    await screen.findByText("Approvals needed");
    expect(screen.queryByRole("region", { name: "Storage" })).not.toBeInTheDocument();
    expect(projectStorage).not.toHaveBeenCalled();
  });
});
