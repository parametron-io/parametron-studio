import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/adminProjects", () => ({
  adminProjectApprovals: vi.fn(),
  adminProjectArchive: vi.fn(),
  adminProjectCreate: vi.fn(),
  adminProjectDelete: vi.fn(),
  adminProjectGet: vi.fn(),
  adminProjectUpdate: vi.fn(),
  adminProjectsList: vi.fn(),
  adminRepositoryRelease: vi.fn(),
  adminRepositoryUpdate: vi.fn(),
}));
vi.mock("../../lib/adminSettings", () => ({ adminSettingsGet: vi.fn() }));
vi.mock("../../lib/adminUsers", () => ({ adminUsersList: vi.fn() }));
vi.mock("../../lib/browse", () => ({ browseProjects: vi.fn(), browseRepositories: vi.fn() }));
vi.mock("../../lib/diagnostics", () => ({ reportFrontendError: vi.fn() }));

import { ToastHost } from "../../components/ToastHost";
import {
  adminProjectApprovals,
  adminProjectArchive,
  adminProjectCreate,
  adminProjectDelete,
  adminProjectGet,
  adminProjectUpdate,
  adminProjectsList,
  adminRepositoryRelease,
  adminRepositoryUpdate,
  type AdminProject,
  type AdminProjectDetail,
  type AdminRepository,
} from "../../lib/adminProjects";
import { adminSettingsGet } from "../../lib/adminSettings";
import { adminUsersList, type AdminUser } from "../../lib/adminUsers";
import { browseProjects, browseRepositories } from "../../lib/browse";
import type { AuthConnectionRequest } from "../../lib/ipc";
import type { AdminProjectRoute, AppRoute } from "../../shell/route";
import { catalogue } from "../../ui";
import { ProjectsPages } from "./ProjectsPages";

const text = catalogue.adminProjects;
const connection: AuthConnectionRequest = { baseUrl: "https://pdm.acme.example" };
const GB = 1024 ** 3;
const MB = 1024 ** 2;
const today = () => new Date().toISOString();

const person = (id: number, username: string, more: Partial<AdminUser> = {}): AdminUser => ({
  id,
  username,
  email: `${username}@acme.example`,
  role: "member",
  ownProjectLimit: false,
  projectsOwned: 0,
  projectsCount: 1,
  createdAt: "2026-11-14T09:00:00Z",
  disabled: false,
  sessions: 1,
  serverAccount: false,
  ...more,
});
const elif = person(1, "elif.kaya", { role: "admin" });
const mert = person(2, "mert.demir");
const selin = person(3, "selin.oz", { role: "manager", projectLimit: 5, projectsOwned: 5 });
const can = person(5, "can.yilmaz", { disabled: true });
const server = person(6, "admin", { role: "admin", serverAccount: true });

const project = (
  id: number,
  name: string,
  owner: AdminUser,
  more: Partial<AdminProject> = {},
): AdminProject => ({
  id,
  slug: name.toLowerCase().replace(" ", "-"),
  name,
  blockedRepositories: 0,
  owner: { id: owner.id, username: owner.username },
  visibility: "private",
  archived: false,
  repositories: 1,
  maxRepositories: 50,
  storageUsedBytes: 2 * GB,
  storageLimitBytes: 20 * GB,
  lastChangeAt: today(),
  ...more,
});
const conveyor = project(1, "Conveyor line", elif, { storageUsedBytes: 18 * GB });
const gearbox = project(2, "Gearbox", selin, { storageLimitBytes: undefined });
const old = project(3, "Old catalogue", elif, { archived: true, lastChangeAt: undefined });

const repository = (
  id: number,
  name: string,
  more: Partial<AdminRepository> = {},
): AdminRepository => ({
  id,
  slug: name,
  name,
  sizeBytes: GB,
  visibility: "private",
  visibilityFollowsProject: true,
  maxFileBytes: 500 * MB,
  deleteMergedBranch: true,
  archived: false,
  lastChangeAt: today(),
  checkedOut: [],
  ...more,
});
const holder = (user: AdminUser) => ({
  userId: user.id,
  username: user.username,
  since: today(),
  disabled: user.disabled,
});
const belt = repository(10, "belt-drive", { checkedOut: [holder(mert)] });
const roller = repository(11, "roller-set", { sizeBytes: 3 * GB });

const settings = {
  settings: {
    version: 1,
    company: null,
    defaults: {
      project: {
        visibility: "private",
        approvals: 1,
        ask_again: true,
        storage_limit_gb: 20,
        max_repositories: 50,
      },
      repository: { visibility: "project", max_file_mb: 500, delete_merged_branch: true },
      user: {},
    },
  },
  hasLogo: false,
  text: "",
};

let projects: AdminProject[];
let detail: AdminProjectDetail;
const onNavigate = vi.fn<(route: AppRoute, replace?: boolean) => void>();
const onUnsaved = vi.fn();
const onForbidden = vi.fn();

interface HarnessProps {
  at?: AdminProjectRoute;
  offline?: boolean;
  to?: AuthConnectionRequest;
}

function Harness({ at = { name: "admin_projects" }, offline = false, to = connection }: HarnessProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [route, setRoute] = useState(at);
  return (
    <>
      <ProjectsPages
        key={to.baseUrl}
        connection={to}
        authenticated
        isInstanceAdmin
        offline={offline}
        route={route}
        currentUserId={elif.id}
        headingRef={headingRef}
        onNavigate={(next, replace) => {
          onNavigate(next, replace);
          if (next.name === "admin_projects" || next.name === "admin_project") {
            setRoute(next);
          }
        }}
        onUnsaved={onUnsaved}
        onAnswer={vi.fn()}
        onForbidden={onForbidden}
      />
      <ToastHost />
    </>
  );
}

const placeOf = ({ slug, name }: AdminProject): AdminProjectRoute => ({
  name: "admin_project",
  projectSlug: slug,
  projectName: name,
});
const button = (name: string) => screen.getByRole("button", { name });
const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
const set = (name: string, value: string) => fireEvent.change(field(name), { target: { value } });
const dialog = () => within(screen.getByRole("dialog"));
const press = async (name: string, where: { getByRole: typeof screen.getByRole } = screen) =>
  act(async () => {
    fireEvent.click(where.getByRole("button", { name }));
  });
const refuse = (code: string, more: object = {}) => ({ code, message: "refused", ...more });
const later = async (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));

async function openList(props: HarnessProps = {}) {
  const page = render(<Harness {...props} />);
  await screen.findByRole("heading", { name: text.title });
  return page;
}

async function openProject(more: Partial<AdminProjectDetail> = {}, props: HarnessProps = {}) {
  detail = { ...detail, ...more };
  const page = render(<Harness at={placeOf(detail.project)} {...props} />);
  await screen.findByRole("heading", { name: detail.project.name });
  return page;
}

function expectBlocked(element: HTMLElement, reason: string) {
  expect(element).toHaveAttribute("aria-disabled", "true");
  expect(element).toHaveAttribute("aria-description", reason);
}

beforeEach(() => {
  vi.clearAllMocks();
  projects = [conveyor, gearbox, old];
  detail = { project: conveyor, approvals: 1, askAgain: true, repositories: [belt, roller] };
  vi.mocked(adminProjectsList).mockImplementation(async () => projects);
  vi.mocked(adminProjectGet).mockImplementation(async () => detail);
  vi.mocked(adminUsersList).mockResolvedValue([server, can, elif, mert, selin]);
  vi.mocked(adminSettingsGet).mockResolvedValue(settings);
  for (const change of [
    adminProjectUpdate,
    adminProjectArchive,
    adminProjectDelete,
    adminRepositoryUpdate,
    adminRepositoryRelease,
  ]) {
    vi.mocked(change).mockReset().mockResolvedValue();
  }
  vi.mocked(adminProjectApprovals).mockReset().mockResolvedValue(4);
  vi.mocked(adminProjectCreate)
    .mockReset()
    .mockImplementation(async ({ slug, name }) => ({ slug, name }));
  vi.mocked(browseProjects).mockResolvedValue({ projects: [{ slug: "conveyor-line" }] } as never);
  vi.mocked(browseRepositories).mockResolvedValue({
    repositories: [{ slug: ".parametron", isConfigRepo: true }],
  } as never);
});

afterEach(() => vi.useRealTimers());

describe("list", () => {
  it("has the columns, the numbers and the links", async () => {
    await openList();
    const row = (name: string) => button(name).closest("tr") as HTMLElement;
    const cells = (name: string) =>
      within(row(name))
        .getAllByRole("cell")
        .map((cell) => cell.textContent);
    expect(cells("Conveyor line").slice(0, 4)).toEqual([
      "Conveyor line",
      "elif.kaya",
      "1",
      "18 GB of 20 GB, Almost full",
    ]);
    expect(row("Conveyor line").querySelector(".projects-bar-warn")).toHaveStyle({ width: "90%" });
    expect(cells("Gearbox")[3]).toBe("2 GB of no limit");
    expect(row("Gearbox").querySelector(".projects-bar")).toBeNull();
    expect(cells("Old catalogue")[0]).toBe("Old catalogueArchived");
    expect(row("Old catalogue").querySelector(".projects-bar-warn")).toBeNull();
    const chips = within(screen.getByRole("group", { name: "Show" })).getAllByRole("button");
    expect(chips.map((chip) => chip.textContent)).toEqual(["All 3", "Active 2", "Archived 1"]);
    await press("selin.oz");
    expect(onNavigate).toHaveBeenLastCalledWith(
      { name: "user", userId: 3, username: "selin.oz" },
      undefined,
    );
    await press("Gearbox");
    expect(onNavigate).toHaveBeenLastCalledWith(placeOf(gearbox), undefined);
  });

  it("finds by project or owner, and clears", async () => {
    await openList();
    set(text.find, "SELIN");
    expect(screen.getAllByRole("row")).toHaveLength(2);
    await press("Archived 1");
    expect(screen.getByRole("heading", { name: text.noMatchTitle })).toBeInTheDocument();
    await press(text.clear);
    expect(field(text.find)).toHaveFocus();
    expect(screen.getAllByRole("row")).toHaveLength(4);
  });

  it("says what a new project starts with when there is none", async () => {
    projects = [];
    await openList();
    expect(screen.getByText(text.emptyText)).toBeInTheDocument();
    await press(text.reviewSettings);
    expect(onNavigate).toHaveBeenLastCalledWith({ name: "server_settings" }, undefined);
  });

  it("shows an error, a server that is too old, and no access", async () => {
    vi.mocked(adminProjectsList).mockRejectedValue(refuse("internal_error"));
    const page = render(<Harness />);
    expect(await screen.findByText(text.errorText)).toBeInTheDocument();
    page.unmount();
    const tooOld = "This server is too old for this. Update it first.";
    vi.mocked(adminProjectsList).mockRejectedValue({ code: "server_too_old", message: tooOld });
    const second = render(<Harness />);
    expect(await screen.findByText(tooOld)).toBeInTheDocument();
    second.unmount();
    vi.mocked(adminProjectsList).mockRejectedValue(refuse("forbidden"));
    render(<Harness />);
    await waitFor(() => expect(onForbidden).toHaveBeenCalled());
  });
});

describe("new project", () => {
  const open = async () => {
    await openList();
    await press(text.add);
  };

  it("sends name, identifier and owner, and opens the project", async () => {
    await open();
    expect(field("Name")).toHaveFocus();
    expect(field("Owner")).toHaveValue("1");
    expect(within(field("Owner")).getAllByRole("option").map((item) => item.textContent)).toEqual([
      "elif.kaya (Admin)",
      "mert.demir (Member)",
      "selin.oz (Manager)",
    ]);
    expect(dialog().getByText(/^Starts with your defaults/)).toHaveTextContent(
      "Starts with your defaults: private, approvals needed 1, storage 20 GB.",
    );
    set("Owner", "2");
    expect(dialog().getByText(/^mert\.demir is a member/)).toBeInTheDocument();
    set("Owner", "3");
    expect(dialog().getByText(/already owns 5 of 5 projects/)).toBeInTheDocument();
    set("Name", " Çelik Kapı ");
    await press(text.create, dialog());
    expect(adminProjectCreate).toHaveBeenCalledExactlyOnceWith({
      connection,
      slug: "celik-kapi",
      name: "Çelik Kapı",
      ownerId: 3,
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText(text.created)).toBeInTheDocument();
    expect(onNavigate).toHaveBeenLastCalledWith(
      { name: "admin_project", projectSlug: "celik-kapi", projectName: "Çelik Kapı" },
      undefined,
    );
  });

  it("says at the name what is wrong with it", async () => {
    await open();
    for (const [name, problem] of [
      [" ", text.nameMissing],
      ["!!", text.nameLetters],
      ["gearbox", text.nameTaken],
    ]) {
      set("Name", name);
      await press(text.create, dialog());
      expect(dialog().getByRole("alert")).toHaveTextContent(problem);
      expect(field("Name")).toHaveFocus();
    }
    expect(adminProjectCreate).not.toHaveBeenCalled();
    // Someone else was faster.
    vi.mocked(adminProjectCreate).mockRejectedValueOnce(refuse("project_exists"));
    set("Name", "Door");
    await press(text.create, dialog());
    expect(dialog().getByRole("alert")).toHaveTextContent(text.nameTaken);
  });

  it.each([
    "user_not_found",
    "user_disabled",
    "server_account",
    "project_limit_reached",
    "project_create_forbidden",
  ] as const)("keeps what was typed after %s", async (code) => {
    await open();
    vi.mocked(adminProjectCreate).mockRejectedValue(refuse(code));
    set("Name", "Door");
    await press(text.create, dialog());
    expect(dialog().getByText(text.problems[code])).toBeInTheDocument();
    expect(field("Name")).toHaveValue("Door");
  });
});

describe("one project", () => {
  it("shows the repositories and the storage", async () => {
    await openProject({
      repositories: [
        { ...belt, checkedOut: [holder(mert), holder(can)] },
        { ...roller, maxFileBytes: undefined, archived: true },
      ],
    });
    expect(screen.getByText(/^Owned by/)).toHaveTextContent(
      /^Owned by elif\.kaya\. Last change: (just now|today .*)\. Open project$/,
    );
    const rows = within(screen.getByRole("table")).getAllByRole("row");
    expect(rows[1]).toHaveTextContent(/belt-drive1 GBmert\.demir.*can\.yilmaz/);
    expect(rows[1]).not.toHaveTextContent(text.ownSettings);
    expect(rows[2]).toHaveTextContent(/roller-setArchivedOwn settings3 GBFree/);
    expect(button("Release belt-drive from mert.demir")).toBeInTheDocument();
    expect(button("Release belt-drive from can.yilmaz")).toBeInTheDocument();
    const storage = within(screen.getByRole("region", { name: text.storage }));
    expect(storage.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "roller-set3 GB",
      "belt-drive1 GB",
    ]);
    expect(storage.queryByText(text.countsTwice)).not.toBeInTheDocument();
    await press("mert.demir");
    expect(onNavigate).toHaveBeenLastCalledWith(
      { name: "user", userId: 2, username: "mert.demir" },
      undefined,
    );
    await press(text.open);
    expect(onNavigate).toHaveBeenLastCalledWith(
      { name: "project", project: { slug: "conveyor-line" } },
      undefined,
    );
  });

  it("explains a sum above the total, and a limit below the use", async () => {
    await openProject({ project: { ...conveyor, storageUsedBytes: 3.5 * GB, storageLimitBytes: 2 * GB } });
    expect(screen.getByText(text.countsTwice)).toBeInTheDocument();
    expect(screen.getByText(text.limitBelow)).toBeInTheDocument();
    set("Storage limit", String(5 * GB));
    expect(screen.queryByText(text.limitBelow)).not.toBeInTheDocument();
  });

  it("has a place for the first repository", async () => {
    await openProject({ repositories: [] });
    expect(screen.getByRole("heading", { name: "Repositories (0)" })).toBeInTheDocument();
    expect(screen.getByText(text.noRepositoriesText)).toBeInTheDocument();
  });

  it("says when someone else deleted it, and leads back", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await openProject();
    await press(text.archive);
    vi.mocked(adminProjectGet).mockRejectedValue(refuse("not_found"));
    await later(15000);
    expect(screen.getByText(text.goneText)).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await press(text.all);
    expect(onNavigate).toHaveBeenLastCalledWith({ name: "admin_projects" }, undefined);
  });

  it("drops the answer for another project", async () => {
    let answer!: (value: AdminProjectDetail) => void;
    await openList();
    vi.mocked(adminProjectGet).mockImplementationOnce(
      () => new Promise((resolve) => (answer = resolve)),
    );
    await press("Conveyor line");
    expect(screen.queryByText(text.projectSettings)).not.toBeInTheDocument();
    await act(async () => answer(detail));
    expect(screen.getByText(text.projectSettings)).toBeInTheDocument();
  });

  it("shows nothing late on another server", async () => {
    let answer!: (value: AdminProject[]) => void;
    vi.mocked(adminProjectsList).mockImplementationOnce(
      () => new Promise((resolve) => (answer = resolve)),
    );
    const page = render(<Harness />);
    projects = [gearbox];
    page.rerender(<Harness to={{ baseUrl: "https://other.example" }} />);
    await screen.findByRole("button", { name: "Gearbox" });
    await act(async () => answer([conveyor]));
    expect(screen.queryByRole("button", { name: "Conveyor line" })).not.toBeInTheDocument();
  });

  it("changes nothing without a connection", async () => {
    await openProject({}, { offline: true });
    for (const name of [text.archive, "Settings of belt-drive", text.open]) {
      expect(button(name)).toHaveAttribute("aria-disabled", "true");
    }
    expect(field("Name")).toHaveAttribute("readonly");
    expect(field("Owner")).toBeDisabled();
    await press(text.archive);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("settings of a project", () => {
  it("sends only what changed, and forgets it", async () => {
    await openProject();
    expect(screen.queryByText(text.unsaved)).not.toBeInTheDocument();
    set("Name", " Conveyor ");
    set("Storage limit", "null");
    set("Most repositories", "200");
    set("Visibility", "internal");
    expect(onUnsaved).toHaveBeenLastCalledWith(true);
    expect(screen.getAllByText(text.differs)).toHaveLength(3);
    vi.mocked(adminProjectGet).mockReturnValue(new Promise(() => undefined));
    await press(text.save);
    expect(adminProjectUpdate).toHaveBeenCalledExactlyOnceWith({
      connection,
      project: "conveyor-line",
      name: "Conveyor",
      storageLimitBytes: null,
      maxRepositories: 200,
      visibility: "internal",
    });
    expect(adminProjectApprovals).not.toHaveBeenCalled();
    expect(screen.getByText(text.saved)).toBeInTheDocument();
    expect(screen.queryByText(text.unsaved)).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Conveyor" })).toHaveFocus();
    expect(field("Storage limit")).toHaveValue("null");
    expect(onUnsaved).toHaveBeenLastCalledWith(false);
  });

  it("keeps typed text, the focus and an open dialog during a refresh", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await openProject();
    field("Name").focus();
    set("Name", "Conveyor two");
    detail = { ...detail, project: { ...conveyor, storageLimitBytes: 50 * GB } };
    await later(15000);
    expect(field("Name")).toHaveFocus();
    expect(field("Name")).toHaveValue("Conveyor two");
    expect(field("Storage limit")).toHaveValue(String(50 * GB));
    await press("Settings of belt-drive");
    fireEvent.click(dialog().getByLabelText(text.deleteBranch));
    await later(15000);
    expect(dialog().getByLabelText(text.deleteBranch)).not.toBeChecked();
  });

  it("fills in the defaults, and saves them only with the button", async () => {
    await openProject({
      project: { ...conveyor, storageLimitBytes: undefined },
      approvals: 2,
      askAgain: false,
    });
    await press(text.reset);
    expect(field("Visibility")).toHaveFocus();
    expect(screen.queryByText(text.differs)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: text.reset })).not.toBeInTheDocument();
    expect(adminProjectUpdate).not.toHaveBeenCalled();
    await press(text.save);
    expect(adminProjectUpdate).toHaveBeenCalledExactlyOnceWith({
      connection,
      project: "conveyor-line",
      storageLimitBytes: 20 * GB,
    });
    expect(adminProjectApprovals).toHaveBeenCalledExactlyOnceWith({
      connection,
      project: "conveyor-line",
      approvals: 1,
      askAgain: true,
    });
  });

  it("puts back what was there with Discard", async () => {
    await openProject();
    fireEvent.click(screen.getByRole("switch", { name: text.labels.askAgain }));
    set("Name", "");
    await press(text.save);
    expect(screen.getByText(text.nameMissing)).toBeInTheDocument();
    expect(field("Name")).toHaveFocus();
    await press(text.discard);
    expect(field("Name")).toHaveValue("Conveyor line");
    expect(adminProjectUpdate).not.toHaveBeenCalled();
  });

  it("asks before the owner changes", async () => {
    await openProject();
    const names = within(field("Owner")).getAllByRole("option");
    expect(names.map((item) => item.textContent)).toEqual(["elif.kaya", "mert.demir", "selin.oz"]);
    set("Owner", "2");
    await press(text.save);
    expect(dialog().getByText(/^elif\.kaya is no longer the owner, and keeps only/)).toBeVisible();
    await press(text.cancel, dialog());
    expect(adminProjectUpdate).not.toHaveBeenCalled();
    await press(text.save);
    await press(text.ownerChange, dialog());
    expect(adminProjectUpdate).toHaveBeenCalledExactlyOnceWith({
      connection,
      project: "conveyor-line",
      ownerId: 2,
    });
  });

  it("opens a pull request for the approvals, and leads to it", async () => {
    await openProject();
    expect(screen.queryByText(/^An approvals change waits/)).not.toBeInTheDocument();
    set("Approvals needed", "2");
    vi.mocked(adminProjectApprovals).mockImplementation(async () => {
      detail = { ...detail, approvalsPullRequest: 4 };
      return 4;
    });
    await press(text.save);
    expect(adminProjectUpdate).not.toHaveBeenCalled();
    expect(screen.getByText(text.savedWaiting)).toBeInTheDocument();
    // It counts only after the merge.
    expect(field("Approvals needed")).toHaveValue("1");
    expect(screen.getByText(/^An approvals change waits as/)).toHaveTextContent(
      "An approvals change waits as pull request #4. Saving replaces that change.",
    );
    const place = {
      name: "repository",
      project: { slug: "conveyor-line" },
      repository: { slug: ".parametron", isConfigRepo: true },
      section: "work_items",
      pullRequest: 4,
    };
    await press(text.openWaiting);
    expect(onNavigate).toHaveBeenLastCalledWith(place, undefined);
    expect(screen.queryByText(text.savedWaiting)).not.toBeInTheDocument();
    onNavigate.mockClear();
    await press("pull request #4");
    expect(onNavigate).toHaveBeenLastCalledWith(place, undefined);
  });

  it("says which part failed, and keeps only that one", async () => {
    await openProject();
    set("Storage limit", String(50 * GB));
    set("Approvals needed", "3");
    vi.mocked(adminProjectUpdate).mockImplementation(async () => {
      detail = { ...detail, project: { ...conveyor, storageLimitBytes: 50 * GB } };
    });
    vi.mocked(adminProjectApprovals).mockRejectedValueOnce(refuse("invalid_team"));
    await press(text.save);
    expect(screen.getByText(text.failed.onlyApprovals)).toBeInTheDocument();
    expect(screen.getByText(text.problems.invalid_team)).toBeInTheDocument();
    expect(screen.getByText(text.unsaved)).toBeInTheDocument();
    await press(text.save);
    expect(adminProjectUpdate).toHaveBeenCalledTimes(1);
    expect(adminProjectApprovals).toHaveBeenCalledTimes(2);

    set("Most repositories", "10");
    set("Approvals needed", "0");
    vi.mocked(adminProjectUpdate).mockRejectedValueOnce(refuse("internal_error"));
    await press(text.save);
    expect(screen.getByText(text.failed.onlySettings)).toBeInTheDocument();
    expect(field("Most repositories")).toHaveValue("10");
    expect(field("Approvals needed")).toHaveValue("1");

    set("Approvals needed", "2");
    vi.mocked(adminProjectUpdate).mockRejectedValueOnce(refuse("internal_error"));
    vi.mocked(adminProjectApprovals).mockRejectedValueOnce(refuse("internal_error"));
    await press(text.save);
    expect(screen.getByText(text.failed.save)).toBeInTheDocument();
  });

  it("names the repositories that more people can read", async () => {
    await openProject({ project: { ...conveyor, visibility: "internal" } });
    set("Visibility", "private");
    vi.mocked(adminProjectUpdate).mockRejectedValue(
      refuse("visibility_exceeds_project", { details: { repositories: ["belt-drive"] } }),
    );
    await press(text.save);
    expect(screen.getByText(/can read these repositories: belt-drive\./)).toBeInTheDocument();
  });

  it.each([
    "user_not_found",
    "user_disabled",
    "server_account",
    "invalid_visibility",
    "forbidden",
    "not_found",
  ] as const)("has a text for %s", async (code) => {
    await openProject();
    set("Most repositories", "10");
    vi.mocked(adminProjectUpdate).mockRejectedValue(refuse(code));
    await press(text.save);
    expect(screen.getByText(text.problems[code])).toBeInTheDocument();
    expect(field("Most repositories")).toHaveValue("10");
  });

  it.each(["invalid_needed", "invalid_policy", "project_archived"] as const)(
    "has a text for %s of the approvals",
    async (code) => {
      await openProject();
      set("Approvals needed", "2");
      vi.mocked(adminProjectApprovals).mockRejectedValue(refuse(code));
      await press(text.save);
      expect(screen.getByText(text.problems[code])).toBeInTheDocument();
    },
  );

  it("marks a name that the server refuses", async () => {
    await openProject();
    set("Name", "x");
    vi.mocked(adminProjectUpdate).mockRejectedValue(refuse("invalid_name"));
    await press(text.save);
    expect(field("Name")).toHaveFocus();
    expect(field("Name")).toBeInvalid();
  });
});

describe("release", () => {
  const name = "Release belt-drive from mert.demir";

  it("sends the id of the person", async () => {
    await openProject();
    await press(name);
    expect(dialog().getByText(/^mert\.demir has it checked out since/)).toBeInTheDocument();
    vi.mocked(adminProjectGet).mockReturnValue(new Promise(() => undefined));
    await press(text.release, dialog());
    expect(adminRepositoryRelease).toHaveBeenCalledExactlyOnceWith({
      connection,
      project: "conveyor-line",
      repository: "belt-drive",
      userId: 2,
    });
    expect(screen.getByText("belt-drive is free")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
  });

  it.each([false, true])("is no error when the person checked in meanwhile", async (seen) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await openProject();
    await press(name);
    detail = { ...detail, repositories: [{ ...belt, checkedOut: [] }, roller] };
    if (seen) {
      // The refresh does not close the dialog.
      await later(15000);
    }
    vi.mocked(adminRepositoryRelease).mockRejectedValue(refuse("not_checked_out"));
    await press(text.release, dialog());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      screen.getByText("mert.demir no longer has belt-drive checked out"),
    ).toBeInTheDocument();
  });

  it("does not say that it is free while someone else has it", async () => {
    await openProject({ repositories: [{ ...belt, checkedOut: [holder(mert), holder(elif)] }] });
    await press(name);
    await press(text.release, dialog());
    expect(screen.queryByText("belt-drive is free")).not.toBeInTheDocument();
    expect(screen.getByText(/^mert\.demir no longer has belt-drive/)).toBeInTheDocument();
  });

  it("stays open when the server refuses", async () => {
    await openProject();
    await press(name);
    vi.mocked(adminRepositoryRelease).mockRejectedValue(refuse("internal_error"));
    await press(text.release, dialog());
    expect(dialog().getByText(text.failed.release)).toBeInTheDocument();
  });
});

describe("settings of a repository", () => {
  const open = (repo: string) => press(`Settings of ${repo}`);
  const at = { connection, project: "conveyor-line", repository: "roller-set" };

  it("sends only what changed", async () => {
    await openProject();
    await open("roller-set");
    expectBlocked(dialog().getByRole("button", { name: text.saveRepository }), "Nothing has changed.");
    expectBlocked(dialog().getByRole("button", { name: text.useDefaults }), text.isDefault);
    expect(dialog().getByText("Default: same as project")).toBeInTheDocument();
    expect(dialog().getByText("Default: 500 MB")).toBeInTheDocument();
    fireEvent.change(dialog().getByLabelText("Visibility"), { target: { value: "private" } });
    fireEvent.change(dialog().getByLabelText(text.largestFile), { target: { value: "null" } });
    vi.mocked(adminProjectGet).mockReturnValue(new Promise(() => undefined));
    await press(text.saveRepository, dialog());
    expect(adminRepositoryUpdate).toHaveBeenCalledExactlyOnceWith({
      ...at,
      visibility: "private",
      maxFileBytes: null,
    });
    expect(screen.getByText(text.repositorySaved)).toBeInTheDocument();
    expect(screen.getByText(text.ownSettings)).toBeInTheDocument();
  });

  it("fills in the defaults", async () => {
    await openProject({
      repositories: [
        { ...roller, visibilityFollowsProject: false, maxFileBytes: 7, deleteMergedBranch: false },
      ],
    });
    await open("roller-set");
    expect(dialog().getByLabelText(text.largestFile)).toHaveValue("7");
    await press(text.useDefaults, dialog());
    expect(adminRepositoryUpdate).not.toHaveBeenCalled();
    await press(text.saveRepository, dialog());
    expect(adminRepositoryUpdate).toHaveBeenCalledExactlyOnceWith({
      ...at,
      visibility: "project",
      maxFileBytes: 500 * MB,
      deleteMergedBranch: true,
    });
  });

  it("cannot archive while it is checked out", async () => {
    await openProject();
    await open("belt-drive");
    const archived = dialog().getByLabelText(text.archived);
    expect(archived).toHaveAttribute("aria-disabled", "true");
    expect(archived).toHaveAccessibleDescription(`${text.archivedHint} ${text.releaseFirst}`);
    fireEvent.click(archived);
    expect(archived).not.toBeChecked();
  });

  it("archives after the other changes, and says when only that failed", async () => {
    await openProject();
    await open("roller-set");
    fireEvent.click(dialog().getByLabelText(text.deleteBranch));
    fireEvent.click(dialog().getByLabelText(text.archived));
    vi.mocked(adminProjectArchive).mockRejectedValueOnce(refuse("internal_error"));
    await press(text.saveRepository, dialog());
    expect(adminRepositoryUpdate).toHaveBeenCalledExactlyOnceWith({
      ...at,
      deleteMergedBranch: false,
    });
    expect(dialog().getByText(text.failed.onlyArchive)).toBeInTheDocument();
    await press(text.saveRepository, dialog());
    expect(adminProjectArchive).toHaveBeenLastCalledWith({ ...at, archived: true });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("brings back first, because nothing else can change before", async () => {
    await openProject({ repositories: [{ ...roller, archived: true }] });
    await open("roller-set");
    expect(dialog().getByLabelText("Visibility")).toBeDisabled();
    fireEvent.click(dialog().getByLabelText(text.archived));
    fireEvent.change(dialog().getByLabelText("Visibility"), { target: { value: "private" } });
    vi.mocked(adminRepositoryUpdate).mockRejectedValueOnce(refuse("visibility_exceeds_project"));
    await press(text.saveRepository, dialog());
    expect(adminProjectArchive).toHaveBeenCalledExactlyOnceWith({ ...at, archived: false });
    expect(dialog().getByText(text.failed.onlyBroughtBack)).toBeInTheDocument();
    expect(dialog().getByText(text.problems.visibility_exceeds_project)).toBeInTheDocument();
  });

  it.each(["repository_archived", "project_archived", "config_repo_protected"] as const)(
    "has a text for %s",
    async (code) => {
      await openProject();
      await open("roller-set");
      fireEvent.click(dialog().getByLabelText(text.deleteBranch));
      vi.mocked(adminRepositoryUpdate).mockRejectedValue(refuse(code));
      await press(text.saveRepository, dialog());
      expect(dialog().getByText(text.problems[code])).toBeInTheDocument();
      expect(dialog().getByText(text.failed.repository)).toBeInTheDocument();
    },
  );
});

describe("archive and delete", () => {
  it("does not archive while something is checked out", async () => {
    await openProject();
    await press(text.archive);
    expect(dialog().getByText(text.archiveCheckedOut)).toBeInTheDocument();
    expectBlocked(dialog().getByRole("button", { name: text.archiveProject }), text.archiveCheckedOut);
  });

  it("archives, and then nothing can be changed", async () => {
    await openProject({ repositories: [roller] });
    await press(text.archive);
    vi.mocked(adminProjectGet).mockReturnValue(new Promise(() => undefined));
    await press(text.archiveProject, dialog());
    expect(adminProjectArchive).toHaveBeenCalledExactlyOnceWith({
      connection,
      project: "conveyor-line",
      archived: true,
    });
    expect(screen.getByText(text.archivedDone)).toBeInTheDocument();
    expect(screen.getByText(text.archivedNote)).toBeInTheDocument();
    expect(field("Owner")).toBeDisabled();
    expect(field("Owner")).toHaveAttribute("title", text.archivedReason);
    expectBlocked(button("Settings of roller-set"), text.archivedReason);
  });

  const archived = { project: { ...conveyor, archived: true }, repositories: [roller] };

  it("brings back", async () => {
    await openProject(archived);
    vi.mocked(adminProjectArchive).mockRejectedValueOnce(refuse("internal_error"));
    await press(text.bringBack);
    expect(screen.getByText(text.failed.bringBack)).toBeInTheDocument();
    await press(text.bringBack);
    expect(screen.getByText(text.broughtBack)).toBeInTheDocument();
  });

  it("deletes only after the name was typed", async () => {
    await openProject(archived);
    await press(text.delete);
    expect(dialog().getByText(/does not free space/)).toBeInTheDocument();
    const confirm = "Type Conveyor line to confirm";
    expectBlocked(dialog().getByRole("button", { name: text.deleteProject }), confirm);
    set(confirm, "conveyor line");
    expectBlocked(dialog().getByRole("button", { name: text.deleteProject }), confirm);
    set(confirm, "Conveyor line");
    for (const code of [
      "project_has_active_locks",
      "project_has_active_jobs",
      "project_has_open_pull_requests",
    ] as const) {
      vi.mocked(adminProjectDelete).mockRejectedValueOnce(refuse(code));
      await press(text.deleteProject, dialog());
      expect(dialog().getByText(text.problems[code])).toBeInTheDocument();
    }
    projects = [gearbox, old];
    await press(text.deleteProject, dialog());
    expect(adminProjectDelete).toHaveBeenLastCalledWith({ connection, project: "conveyor-line" });
    expect(onNavigate).toHaveBeenLastCalledWith({ name: "admin_projects" }, true);
    expect(screen.getByText(text.deleted)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Conveyor line" })).not.toBeInTheDocument();
  });
});
