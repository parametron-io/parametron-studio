import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/browse", () => ({
  browseProjects: vi.fn(),
}));
vi.mock("../lib/projects", () => ({
  createProject: vi.fn(),
}));
vi.mock("../lib/diagnostics", () => ({
  reportFrontendError: vi.fn(),
}));

import { browseProjects, type BrowseProject } from "../lib/browse";
import { createProject } from "../lib/projects";
import { ProjectsPage } from "./ProjectsPage";

const mockedBrowseProjects = vi.mocked(browseProjects);
const mockedCreateProject = vi.mocked(createProject);

const connection = {
  baseUrl: "https://pdm.example.test",
  allowInsecureHttp: false,
  requestTimeoutMs: 15000,
};

const alpha: BrowseProject = {
  id: 1,
  slug: "alpha",
  name: "Alpha",
  description: "Alpha project",
  ownerId: 1,
  visibility: "private",
  degradedPolicy: false,
  createdAt: "now",
};

const zeta: BrowseProject = {
  ...alpha,
  id: 2,
  slug: "zeta",
  name: "Zeta",
  description: "",
  visibility: "internal",
};

const archived: BrowseProject = {
  ...alpha,
  id: 3,
  slug: "old-alpha",
  name: "Old Alpha",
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

function renderPage(overrides: Partial<Parameters<typeof ProjectsPage>[0]> = {}) {
  return render(
    <ProjectsPage
      connection={connection}
      authenticated
      onOpenProject={vi.fn()}
      onOpenSettings={vi.fn()}
      {...overrides}
    />,
  );
}

describe("ProjectsPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedBrowseProjects.mockResolvedValue({ projects: [alpha, zeta] });
  });

  it("lists visible projects with name and visibility and filters by name", async () => {
    mockedBrowseProjects.mockResolvedValue({ projects: [alpha, zeta, archived] });
    renderPage();
    expect(await screen.findByRole("button", { name: "Open project Alpha" })).toBeVisible();
    expect(screen.getAllByText("Visibility:").length).toBe(2);
    expect(screen.getByText("private")).toBeInTheDocument();
    expect(screen.getByText("internal")).toBeInTheDocument();
    expect(screen.queryByText("Old Alpha")).not.toBeInTheDocument();
    expect(mockedBrowseProjects).toHaveBeenCalledWith({
      connection,
      includeArchived: false,
    });

    const filter = screen.getByLabelText("Find a project");
    fireEvent.change(filter, { target: { value: "zet" } });
    expect(screen.getByRole("button", { name: "Open project Zeta" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Open project Alpha" })).not.toBeInTheDocument();
    fireEvent.change(filter, { target: { value: "missing" } });
    expect(screen.getByText("No project matches")).toBeInTheDocument();
  });

  it("reports an empty list only after the server answered", async () => {
    const pending = deferred<{ projects: BrowseProject[] }>();
    mockedBrowseProjects.mockReturnValueOnce(pending.promise);
    const onEmptyChange = vi.fn();
    const page = renderPage({ onEmptyChange });
    expect(onEmptyChange).not.toHaveBeenCalledWith(true);
    pending.resolve({ projects: [archived] });
    await waitFor(() => expect(onEmptyChange).toHaveBeenLastCalledWith(true));
    page.unmount();
    expect(onEmptyChange).toHaveBeenLastCalledWith(false);
  });

  it("covers loading, empty, error, offline states and empty-state New project", async () => {
    const pending = deferred<{ projects: BrowseProject[] }>();
    mockedBrowseProjects.mockReturnValueOnce(pending.promise);
    const first = renderPage();
    expect(screen.getByText("Loading projects...")).toBeInTheDocument();
    first.unmount();

    mockedBrowseProjects.mockResolvedValueOnce({ projects: [] });
    const second = renderPage();
    expect(await screen.findByRole("heading", { name: "Create a project" })).toBeVisible();
    expect(screen.queryByLabelText("Find a project")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "New project" }));
    expect(await screen.findByRole("heading", { name: "New project" })).toBeVisible();
    second.unmount();

    mockedBrowseProjects.mockRejectedValueOnce({
      code: "forbidden",
      message: "no access to projects",
    });
    const third = renderPage();
    expect(await screen.findByText("No access to projects.")).toBeInTheDocument();
    mockedBrowseProjects.mockResolvedValueOnce({ projects: [alpha] });
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("button", { name: "Open project Alpha" })).toBeVisible();
    third.unmount();

    mockedBrowseProjects.mockClear();
    const offline = renderPage({ online: false });
    expect(screen.getByText("You are offline")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New project" })).not.toBeInTheDocument();
    expect(mockedBrowseProjects).not.toHaveBeenCalled();
    offline.rerender(
      <ProjectsPage
        connection={connection}
        authenticated
        online
        onOpenProject={vi.fn()}
        onOpenSettings={vi.fn()}
      />,
    );
    expect(await screen.findByRole("button", { name: "Open project Alpha" })).toBeVisible();
    offline.unmount();

    mockedBrowseProjects.mockRejectedValueOnce({
      code: "connect_failed",
      message: "connection refused",
    });
    renderPage();
    expect(await screen.findByText("You are offline")).toBeInTheDocument();
    expect(screen.getByText(/connection refused/)).toBeInTheDocument();
  });

  it("suggests identifier from name, preserves manual edits, and shows duplicate identifier errors on the field", async () => {
    renderPage();
    expect(await screen.findByRole("button", { name: "Open project Alpha" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "New project" }));
    const dialog = await screen.findByRole("dialog", { name: "New project" });
    const nameInput = within(dialog).getByLabelText("Name");
    const identifierInput = within(dialog).getByLabelText("Identifier");
    const visibility = within(dialog).getByLabelText("Visibility");

    fireEvent.change(nameInput, { target: { value: "Şişli Güneş" } });
    expect(identifierInput).toHaveValue("sisli-gunes");
    fireEvent.change(identifierInput, { target: { value: "custom-id" } });
    fireEvent.change(nameInput, { target: { value: "Packaging line" } });
    expect(identifierInput).toHaveValue("custom-id");
    fireEvent.change(visibility, { target: { value: "internal" } });
    expect(visibility).toHaveValue("internal");

    mockedCreateProject.mockRejectedValueOnce({
      code: "project_exists",
      message: "project slug already exists",
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create project" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "project slug already exists",
    );
    expect(identifierInput).toHaveAttribute("aria-invalid", "true");
    expect(nameInput).toHaveValue("Packaging line");
    expect(identifierInput).toHaveValue("custom-id");
    expect(visibility).toHaveValue("internal");
    expect(mockedCreateProject).toHaveBeenCalledWith({
      connection,
      name: "Packaging line",
      slug: "custom-id",
      visibility: "internal",
    });
  });

  it("shows refused permission errors clearly on the form without clearing values", async () => {
    mockedCreateProject.mockRejectedValueOnce({
      code: "forbidden",
      message: "operation is not allowed for this actor",
    });
    renderPage();
    expect(await screen.findByRole("button", { name: "Open project Alpha" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "New project" }));
    const dialog = await screen.findByRole("dialog", { name: "New project" });
    fireEvent.change(within(dialog).getByLabelText("Name"), {
      target: { value: "Packaging line" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create project" }));
    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent(
      "You do not have permission to create projects on this server.",
    );
    expect(alert).toHaveTextContent("operation is not allowed for this actor");
    expect(within(dialog).getByLabelText("Name")).toHaveValue("Packaging line");
    expect(within(dialog).getByLabelText("Identifier")).toHaveValue("packaging-line");
    expect(within(dialog).getByLabelText("Identifier")).not.toHaveAttribute("aria-invalid");
  });

  it("maps invalid slug and name errors to their related fields", async () => {
    mockedCreateProject
      .mockRejectedValueOnce({
        code: "invalid_slug",
        message: "slug must match ^[a-z0-9]+(?:-[a-z0-9]+)*$",
      })
      .mockRejectedValueOnce({
        code: "invalid_name",
        message: "name must not be empty",
      });
    renderPage();
    expect(await screen.findByRole("button", { name: "Open project Alpha" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "New project" }));
    const dialog = await screen.findByRole("dialog", { name: "New project" });
    const nameInput = within(dialog).getByLabelText("Name");
    const identifierInput = within(dialog).getByLabelText("Identifier");
    fireEvent.change(nameInput, { target: { value: "Packaging line" } });
    fireEvent.change(identifierInput, { target: { value: "Bad Slug" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create project" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("slug must match");
    expect(identifierInput).toHaveAttribute("aria-invalid", "true");
    expect(nameInput).not.toHaveAttribute("aria-invalid");
    fireEvent.click(within(dialog).getByRole("button", { name: "Create project" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("name must not be empty");
    expect(nameInput).toHaveAttribute("aria-invalid", "true");
    expect(nameInput).toHaveValue("Packaging line");
    expect(identifierInput).toHaveValue("Bad Slug");
  });

  it("sends only one create request for double click and Enter during pending creation", async () => {
    const pending = deferred<BrowseProject>();
    mockedCreateProject.mockReturnValue(pending.promise);
    const onOpenProject = vi.fn();
    renderPage({ onOpenProject });
    expect(await screen.findByRole("button", { name: "Open project Alpha" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "New project" }));
    const dialog = await screen.findByRole("dialog", { name: "New project" });
    const nameInput = within(dialog).getByLabelText("Name");
    fireEvent.change(nameInput, {
      target: { value: "Packaging line" },
    });
    const createButton = within(dialog).getByRole("button", { name: "Create project" });
    const form = dialog.querySelector("form");
    fireEvent.keyDown(nameInput, { key: "Enter" });
    expect(mockedCreateProject).toHaveBeenCalledTimes(1);
    fireEvent.click(createButton);
    fireEvent.click(createButton);
    if (form) {
      fireEvent.submit(form);
      fireEvent.submit(form);
    }
    expect(mockedCreateProject).toHaveBeenCalledTimes(1);
    const created = { ...alpha, id: 9, slug: "packaging-line", name: "Packaging line" };
    pending.resolve(created);
    await waitFor(() => expect(onOpenProject).toHaveBeenCalledWith(created));
    expect(mockedCreateProject).toHaveBeenCalledTimes(1);
  });

  it("refreshes projects after a dropped connection without retrying, and reports a matching identifier", async () => {
    const created = {
      ...alpha,
      id: 9,
      slug: "packaging-line",
      name: "Packaging line",
    };
    mockedBrowseProjects
      .mockResolvedValueOnce({ projects: [alpha] })
      .mockResolvedValueOnce({ projects: [alpha, created] });
    mockedCreateProject.mockRejectedValueOnce({
      code: "connect_failed",
      message: "connection dropped",
    });
    const onOpenProject = vi.fn();
    renderPage({ onOpenProject });
    expect(await screen.findByRole("button", { name: "Open project Alpha" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "New project" }));
    const dialog = await screen.findByRole("dialog", { name: "New project" });
    fireEvent.change(within(dialog).getByLabelText("Name"), {
      target: { value: "Packaging line" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create project" }));
    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent("A project with this identifier already exists");
    expect(alert).toHaveTextContent("connection dropped during creation");
    expect(within(dialog).getByLabelText("Identifier")).toHaveAttribute("aria-invalid", "true");
    expect(within(dialog).getByLabelText("Name")).toHaveValue("Packaging line");
    expect(mockedCreateProject).toHaveBeenCalledTimes(1);
    expect(mockedBrowseProjects).toHaveBeenCalledTimes(2);
    expect(onOpenProject).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: "Open project Packaging line" }).length).toBe(1),
    );
  });

  it("reports a dropped connection when the refreshed list does not contain the identifier", async () => {
    mockedBrowseProjects
      .mockResolvedValueOnce({ projects: [alpha] })
      .mockResolvedValueOnce({ projects: [alpha] });
    mockedCreateProject.mockRejectedValueOnce({
      code: "request_timeout",
      message: "timed out",
    });
    renderPage();
    expect(await screen.findByRole("button", { name: "Open project Alpha" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "New project" }));
    const dialog = await screen.findByRole("dialog", { name: "New project" });
    fireEvent.change(within(dialog).getByLabelText("Name"), {
      target: { value: "Packaging line" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create project" }));
    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent("The connection dropped while creating the project");
    expect(within(dialog).getByLabelText("Name")).toHaveValue("Packaging line");
    expect(mockedCreateProject).toHaveBeenCalledTimes(1);
    expect(mockedBrowseProjects).toHaveBeenCalledTimes(2);
  });

  it("opens the created project, updates the list, and does not clear form values on validation errors", async () => {
    mockedCreateProject.mockRejectedValueOnce({
      code: "invalid_visibility",
      message: "visibility must be one of private, internal, public",
    });
    const created = { ...alpha, id: 9, slug: "packaging-line", name: "Packaging line" };
    mockedCreateProject.mockResolvedValueOnce(created);
    const onOpenProject = vi.fn();
    renderPage({ onOpenProject });
    expect(await screen.findByRole("button", { name: "Open project Alpha" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "New project" }));
    const dialog = await screen.findByRole("dialog", { name: "New project" });
    fireEvent.change(within(dialog).getByLabelText("Name"), {
      target: { value: "Packaging line" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create project" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "visibility must be one of private, internal, public",
    );
    expect(within(dialog).getByLabelText("Name")).toHaveValue("Packaging line");
    fireEvent.click(within(dialog).getByRole("button", { name: "Create project" }));
    await waitFor(() => expect(onOpenProject).toHaveBeenCalledWith(created));
    expect(screen.queryByRole("dialog", { name: "New project" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open project Packaging line" })).toBeVisible();
  });

  const newProject = () => screen.queryByRole("button", { name: "New project" });

  it("has no button for a member, also in an empty list", async () => {
    renderPage({ creation: { kind: "forbidden" } });
    expect(await screen.findByText("Alpha")).toBeVisible();
    expect(newProject()).not.toBeInTheDocument();
  });

  it("shows nothing to create to a member without projects", async () => {
    mockedBrowseProjects.mockResolvedValue({ projects: [] });
    const onEmptyChange = vi.fn();
    renderPage({ creation: { kind: "forbidden" }, onEmptyChange });
    await waitFor(() => expect(onEmptyChange).toHaveBeenLastCalledWith(true));
    expect(newProject()).not.toBeInTheDocument();
    expect(screen.queryByText("Create a project")).not.toBeInTheDocument();
  });

  it("says why a manager at the limit cannot create a project", async () => {
    renderPage({ creation: { kind: "full", owned: 5, limit: 5 } });
    await screen.findByText("Alpha");
    const reason = "You own 5 of 5 projects. Ask your admin for more.";
    expect(screen.getByText(reason)).toBeVisible();
    expect(newProject()).toHaveAttribute("aria-disabled", "true");
    expect(newProject()).toHaveAccessibleDescription(reason);
    fireEvent.click(newProject() as HTMLElement);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("counts the projects of a manager below the limit, and says nothing without one", async () => {
    const { unmount } = renderPage({ creation: { kind: "limited", next: 3, limit: 5 } });
    await screen.findByText("Alpha");
    fireEvent.click(newProject() as HTMLElement);
    expect(within(screen.getByRole("dialog")).getByText("This is project 3 of 5.")).toBeVisible();
    unmount();
    renderPage();
    await screen.findByText("Alpha");
    fireEvent.click(newProject() as HTMLElement);
    expect(screen.queryByText(/This is project/)).not.toBeInTheDocument();
  });

  it.each([
    [
      { code: "project_limit_reached", message: "raw", details: { limit: 5, owned: 5 } },
      "You own 5 of 5 projects. Ask your admin for more.",
    ],
    [
      { code: "project_create_forbidden", message: "raw" },
      "Your account cannot create projects. Ask your admin.",
    ],
  ])("keeps the form when the server refuses, and asks for the new limit", async (error, message) => {
    mockedCreateProject.mockRejectedValue(error);
    const onCreationChange = vi.fn();
    renderPage({ creation: { kind: "limited", next: 5, limit: 5 }, onCreationChange });
    await screen.findByText("Alpha");
    fireEvent.click(newProject() as HTMLElement);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Gearbox" } });
    fireEvent.click(screen.getByRole("button", { name: "Create project" }));
    expect(await screen.findByText(message)).toBeVisible();
    expect(screen.getByLabelText("Name")).toHaveValue("Gearbox");
    expect(onCreationChange).toHaveBeenCalledTimes(1);
  });
});
