import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/adminUsers", () => ({
  adminPasswordNew: vi.fn(),
  adminUserAddToTeam: vi.fn(),
  adminUserCreate: vi.fn(),
  adminUserDeactivate: vi.fn(),
  adminUserGet: vi.fn(),
  adminUserOptions: vi.fn(),
  adminUserPasswordSet: vi.fn(),
  adminUserReactivate: vi.fn(),
  adminUserRelease: vi.fn(),
  adminUserSignOut: vi.fn(),
  adminUserUpdate: vi.fn(),
  adminUsersList: vi.fn(),
}));
vi.mock("../../lib/browse", () => ({ browseProjects: vi.fn() }));
vi.mock("../../lib/projectSettings", () => ({ listProjectTeams: vi.fn() }));
vi.mock("../../lib/diagnostics", () => ({ reportFrontendError: vi.fn() }));

import { ToastHost } from "../../components/ToastHost";
import {
  adminPasswordNew,
  adminUserAddToTeam,
  adminUserCreate,
  adminUserDeactivate,
  adminUserGet,
  adminUserOptions,
  adminUserPasswordSet,
  adminUserReactivate,
  adminUserRelease,
  adminUserSignOut,
  adminUserUpdate,
  adminUsersList,
  type AdminUser,
  type AdminUserDetail,
  type UserOptions,
} from "../../lib/adminUsers";
import { browseProjects } from "../../lib/browse";
import { reportFrontendError } from "../../lib/diagnostics";
import type { AuthConnectionRequest } from "../../lib/ipc";
import { listProjectTeams } from "../../lib/projectSettings";
import type { AppRoute, UserRoute } from "../../shell/route";
import { catalogue } from "../../ui";
import { UsersPages } from "./UsersPages";

const text = catalogue.users;
const connection: AuthConnectionRequest = { baseUrl: "https://pdm.acme.example" };
const PASSWORD = ["k7qf", "m9xr", "tz3h"].join("-");
const today = (hour: number) => {
  const date = new Date();
  date.setHours(hour, 40, 0, 0);
  return date.toISOString();
};

const person = (id: number, username: string, more: Partial<AdminUser> = {}): AdminUser => ({
  id,
  username,
  email: `${username.split(".")[0]}@acme.example`,
  role: "member",
  ownProjectLimit: false,
  projectsOwned: 0,
  projectsCount: 1,
  createdAt: "2026-11-14T09:00:00Z",
  lastSignInAt: today(0),
  disabled: false,
  sessions: 1,
  serverAccount: false,
  ...more,
});
const elif = person(1, "elif.kaya", { role: "admin", projectsOwned: 2, sessions: 2 });
const mert = person(2, "mert.demir");
const selin = person(3, "selin.oz", { role: "manager", projectLimit: 5, projectsOwned: 1 });
const deniz = person(4, "deniz.aksoy", { lastSignInAt: undefined, sessions: 0 });
const can = person(5, "can.yilmaz", { disabled: true, sessions: 0 });
const server = person(6, "admin", {
  email: "admin@parametron.local",
  role: "admin",
  lastSignInAt: undefined,
  serverAccount: true,
});
const EVERYONE = [server, can, deniz, elif, mert, selin];
const OPTIONS: UserOptions = {
  role: "member",
  maxProjects: 5,
  minPasswordLength: 8,
  changeTemporaryPassword: true,
  email: "not_set_up",
};
const HOUSING = { project: "gearbox", repository: "housing", since: today(0) };
const GEARBOX = {
  id: 7,
  slug: "gearbox",
  name: "Gearbox",
  description: "",
  ownerId: 3,
  visibility: "private",
  degradedPolicy: false,
  createdAt: "",
};

let users: AdminUser[];
let details: Partial<AdminUserDetail>;

const onNavigate = vi.fn<(route: AppRoute, replace?: boolean) => void>();
const onSelfChanged = vi.fn();
const onForbidden = vi.fn();

function Harness({
  at,
  me = elif.id,
  offline = false,
  connection: to = connection,
}: {
  at: UserRoute;
  me?: number;
  offline?: boolean;
  connection?: AuthConnectionRequest;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [route, setRoute] = useState(at);
  return (
    <>
      <UsersPages
        key={to.baseUrl}
        connection={to}
        authenticated
        isInstanceAdmin
        offline={offline}
        route={route}
        currentUserId={me}
        headingRef={headingRef}
        onNavigate={(next, replace) => {
          onNavigate(next, replace);
          if (next.name === "users" || next.name === "user") {
            setRoute(next);
          }
        }}
        onSelfChanged={onSelfChanged}
        onAnswer={vi.fn()}
        onForbidden={onForbidden}
      />
      <ToastHost />
    </>
  );
}

const button = (name: string) => screen.getByRole("button", { name });
const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
const type = (name: string, value: string) =>
  fireEvent.change(field(name), { target: { value } });
const dialog = () => within(screen.getByRole("dialog"));
const press = async (name: string, where: { getByRole: typeof screen.getByRole } = screen) =>
  act(async () => {
    fireEvent.click(where.getByRole("button", { name }));
  });
const toast = (message: string) => screen.findByText(message);

async function openList(props: Partial<Parameters<typeof Harness>[0]> = {}) {
  const page = render(<Harness at={{ name: "users" }} {...props} />);
  await screen.findByRole("heading", { name: text.title });
  await screen.findByLabelText(text.find);
  return page;
}

/** What the server does when it ends every sign-in of Mert. */
function endSignIns() {
  users = users.map((user) =>
    user.id === mert.id ? { ...user, sessions: 0, accessTokens: 0 } : user,
  );
}

async function openUser(
  user: AdminUser,
  more: Partial<AdminUserDetail> = {},
  props: Partial<Parameters<typeof Harness>[0]> = {},
) {
  details = more;
  users = users.map((item) => (item.id === user.id ? user : item));
  const page = render(
    <Harness at={{ name: "user", userId: user.id, username: user.username }} {...props} />,
  );
  await screen.findByRole("heading", { name: user.username });
  return page;
}

/** The server refuses, or answers later than expected. */
const refuse = (code: string, more: object = {}) => ({ code, message: "refused", ...more });
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function expectBlocked(element: HTMLElement, reason: string) {
  expect(element).toHaveAttribute("aria-disabled", "true");
  expect(element).toHaveAttribute("aria-description", reason);
}

beforeEach(() => {
  vi.clearAllMocks();
  users = EVERYONE;
  details = {};
  vi.mocked(adminUsersList).mockImplementation(async () => users);
  vi.mocked(adminUserOptions).mockResolvedValue(OPTIONS);
  vi.mocked(adminUserGet).mockImplementation(async ({ userId }) => ({
    user: users.find(({ id }) => id === userId) as AdminUser,
    projects: [],
    checkedOut: [],
    ...details,
  }));
  for (const change of [
    adminUserUpdate,
    adminUserDeactivate,
    adminUserReactivate,
    adminUserRelease,
    adminUserAddToTeam,
  ]) {
    vi.mocked(change).mockResolvedValue();
  }
  vi.mocked(adminPasswordNew).mockResolvedValue(PASSWORD);
  vi.mocked(browseProjects).mockResolvedValue({ projects: [GEARBOX] });
  vi.mocked(listProjectTeams).mockResolvedValue({
    projectSlug: "gearbox",
    teams: [
      { slug: "eng", name: "Engineers" },
      { slug: "own", name: "Owners" },
    ],
  });
});

afterEach(() => vi.useRealTimers());

describe("list", () => {
  it("has the columns, and the numbers of the filters without the server account", async () => {
    await openList();
    const row = (name: string) =>
      within(button(name).closest("tr") as HTMLElement)
        .getAllByRole("cell")
        .map((cell) => cell.textContent);
    expect(row("selin.oz")).toEqual([
      "SOselin.oz",
      "selin@acme.example",
      "Manager",
      "1 of 5",
      "1",
      expect.stringMatching(/^(Today 00:40|Just now|Yesterday)/),
      "Active",
    ]);
    expect(row("elif.kaya")[3]).toBe("2");
    expect(row("deniz.aksoy").slice(5)).toEqual(["Never", "Not signed in yet"]);
    expect(row("can.yilmaz")[6]).toBe("Deactivated");
    expect(row("admin")).toEqual(["Aadmin", "admin@parametron.local", "", "", "", "", "Server account"]);
    const chips = within(screen.getByRole("group", { name: "Show" })).getAllByRole("button");
    expect(chips.map((chip) => chip.textContent)).toEqual([
      "All 5",
      "Active 4",
      "Deactivated 1",
      "Admins 1",
      "Managers 1",
      "Members 3",
      "Never signed in 1",
    ]);
  });

  it("searches names and emails, filters, and keeps both after a look at one user", async () => {
    await openList();
    const names = () =>
      screen.queryAllByRole("row").slice(1).map((row) => within(row).getByRole("button").textContent);
    type(text.find, "ACME");
    expect(names()).toHaveLength(5);
    fireEvent.click(button("Members 3"));
    expect(names()).toEqual(["can.yilmaz", "deniz.aksoy", "mert.demir"]);
    type(text.find, " mert ");
    expect(names()).toEqual(["mert.demir"]);
    fireEvent.click(button("mert.demir"));
    await screen.findByRole("heading", { name: "mert.demir" });
    fireEvent.click(button(text.all));
    expect(names()).toEqual(["mert.demir"]);
    expect(button("Members 3")).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(button("Admins 1"));
    expect(screen.getByRole("heading", { name: text.noMatchTitle })).toBeInTheDocument();
    fireEvent.click(button(text.clear));
    expect(names()).toHaveLength(6);
    expect(field(text.find)).toHaveFocus();
  });

  it("says when the server is too old, and tries again", async () => {
    const message = "This server is too old for this. Update it first.";
    vi.mocked(adminUsersList).mockRejectedValueOnce({ code: "server_too_old", message });
    render(<Harness at={{ name: "users" }} />);
    expect(await screen.findByText(message)).toBeInTheDocument();
    await press("Try again");
    expect(await screen.findByLabelText(text.find)).toBeInTheDocument();
  });

  it("keeps what was loaded without a connection, and pauses changes", async () => {
    const page = await openList();
    page.rerender(<Harness at={{ name: "users" }} offline />);
    expect(screen.getByText(/You see what was loaded last, and changes are paused/)).toBeVisible();
    expect(button("mert.demir")).toBeInTheDocument();
    expect(button(text.add)).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(button(text.add));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("tells the app when the admin role is gone", async () => {
    vi.mocked(adminUsersList).mockRejectedValue(refuse("forbidden"));
    render(<Harness at={{ name: "users" }} />);
    await waitFor(() => expect(onForbidden).toHaveBeenCalled());
  });
});

describe("one user", () => {
  it("shows projects with teams and what is checked out, and opens them", async () => {
    await openUser(selin, {
      projects: [{ slug: "gearbox", name: "Gearbox", owner: true, teams: ["Engineers"] }],
      checkedOut: [HOUSING],
    });
    expect(screen.getByText(/^Added 14 Nov 2026\. Last sign-in: /)).toBeInTheDocument();
    expect(screen.getByText("Owner, Engineers")).toBeInTheDocument();
    expect(screen.getByText("Signed in on 1 computer")).toBeInTheDocument();
    expect(screen.getByText(/^Gearbox, (today 00:40|just now)/)).toBeInTheDocument();
    await press("Gearbox");
    const place = { name: "admin_project", projectSlug: "gearbox", projectName: "Gearbox" };
    expect(onNavigate).toHaveBeenLastCalledWith(place, undefined);
    onNavigate.mockClear();
    await press("housing");
    expect(onNavigate).toHaveBeenLastCalledWith(place, undefined);
  });

  it("says what is missing for someone without projects", async () => {
    await openUser(deniz);
    expect(screen.getByText(text.noProjects)).toBeInTheDocument();
    expect(screen.getByText(text.nothing)).toBeInTheDocument();
    expect(screen.getByText(/Last sign-in: never\./)).toBeInTheDocument();
    expectBlocked(button(text.signOut), text.notSignedIn);
  });

  it("renames with the note, and sends only what changed", async () => {
    await openUser(mert);
    expectBlocked(button(text.save), "Nothing has changed.");
    type("Username", "mert.d");
    expect(screen.getByText(/^mert\.demir must sign in with the new name/)).toHaveTextContent(
      "mert.demir must sign in with the new name. Old versions keep the name they were made with. Notification rules that name this person keep the old username. Update them in the project.",
    );
    fireEvent.click(button(text.discard));
    expect(field("Username")).toHaveValue("mert.demir");
    type("Username", " mert.d ");
    users = users.map((user) => (user.id === mert.id ? { ...mert, username: "mert.d" } : user));
    await press(text.save);
    expect(adminUserUpdate).toHaveBeenCalledExactlyOnceWith({
      connection,
      userId: mert.id,
      username: "mert.d",
    });
    expect(await toast(text.saved)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "mert.d" })).toBeInTheDocument();
    expect(onNavigate).toHaveBeenLastCalledWith(
      { name: "user", userId: mert.id, username: "mert.d" },
      true,
    );
    expect(onSelfChanged).not.toHaveBeenCalled();
  });

  it.each([
    ["Username", "", text.usernameMissing],
    ["Username", "a b", text.usernameInvalid],
    ["Username", "Admin", text.usernameTaken],
    ["Username", "SELIN.OZ", text.usernameTaken],
    ["Email", "mert", text.emailInvalid],
    ["Email", "Selin@acme.example", text.emailTaken],
  ])("checks %s %j before it asks the server", async (name, value, message) => {
    await openUser(mert);
    type(name, value);
    await press(text.save);
    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(field(name)).toHaveFocus();
    expect(adminUserUpdate).not.toHaveBeenCalled();
  });

  it.each([
    ["invalid_username", text.usernameInvalid],
    ["invalid_email", text.emailInvalid],
    ["user_exists", text.bothTaken],
    ["server_account", text.problems.server_account],
    ["not_found", text.problems.not_found],
  ])("explains %s of the server and keeps the text", async (code, message) => {
    await openUser(mert);
    type("Username", "derya");
    vi.mocked(adminUserUpdate).mockRejectedValue(refuse(code));
    await press(text.save);
    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(field("Username")).toHaveValue("derya");
  });

  it("signs out everywhere and counts only what was still valid", async () => {
    await openUser(elif, {}, { me: selin.id });
    expect(screen.getByText("Signed in on 2 computers")).toBeInTheDocument();
    for (const [tokens, message] of [
      [0, "Signed out everywhere"],
      [1, "Signed out everywhere. 1 access token stopped working."],
      [2, "Signed out everywhere. 2 access tokens stopped working."],
    ] as const) {
      vi.mocked(adminUserSignOut).mockResolvedValueOnce({ sessions: 1, tokens });
      await press(text.signOut);
      expect(await toast(message)).toBeInTheDocument();
    }
    vi.mocked(adminUserSignOut).mockRejectedValueOnce(refuse("self_lockout"));
    await press(text.signOut);
    expect(screen.getByRole("alert")).toHaveTextContent(text.problems.self_lockout);
  });

  it.each([
    [0, 2, "No computer, 2 access tokens"],
    [0, 1, "No computer, 1 access token"],
    [1, 2, "Signed in on 1 computer, 2 access tokens"],
    [2, 1, "Signed in on 2 computers, 1 access token"],
    [1, 0, "Signed in on 1 computer"],
    // An older server does not send the number.
    [1, undefined, "Signed in on 1 computer"],
  ])("counts %s computers and %s access tokens, and ends both", async (sessions, tokens, shown) => {
    await openUser({ ...mert, sessions, accessTokens: tokens });
    expect(screen.getByText(shown)).toBeInTheDocument();
    vi.mocked(adminUserSignOut).mockImplementationOnce(async () => {
      endSignIns();
      return { sessions, tokens: tokens ?? 0 };
    });
    await press(text.signOut);
    expect(adminUserSignOut).toHaveBeenCalledExactlyOnceWith({ connection, userId: mert.id });
    expect(screen.getByText(text.notSignedIn)).toBeInTheDocument();
    expectBlocked(button(text.signOut), text.notSignedIn);
  });

  it.each([0, undefined])("has nothing to end with %s access tokens", async (accessTokens) => {
    await openUser({ ...mert, sessions: 0, accessTokens });
    expect(screen.getByText(text.notSignedIn)).toBeInTheDocument();
    expectBlocked(button(text.signOut), text.notSignedIn);
  });

  it("ends the access tokens with a temporary password", async () => {
    await openUser({ ...mert, sessions: 0, accessTokens: 2 });
    vi.mocked(adminUserPasswordSet).mockImplementationOnce(async () => {
      endSignIns();
      return { email: "sent" };
    });
    fireEvent.click(button(text.setPassword));
    await press(text.setPasswordShort, dialog());
    await press(text.done, dialog());
    expect(screen.getByText(text.notSignedIn)).toBeInTheDocument();
  });

  it("reactivates without a question", async () => {
    await openUser(can);
    expectBlocked(button(text.setPassword), text.reactivateForPassword);
    expect(screen.getByText(text.reactivateForRole)).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Admin" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: text.saveRole })).not.toBeInTheDocument();
    await press(text.reactivate);
    expect(adminUserReactivate).toHaveBeenCalledWith({ connection, userId: can.id });
    expect(await toast("can.yilmaz can sign in again")).toBeInTheDocument();
  });

  it("does nothing to oneself that another admin has to do", async () => {
    await openUser(elif);
    expect(screen.getByText(text.self)).toBeInTheDocument();
    expectBlocked(button(text.deactivate), text.selfDeactivate);
    expectBlocked(button(text.setPassword), text.selfSignIn);
    expectBlocked(button(text.signOut), text.selfSignIn);
    expect(screen.getByText(text.ownRole)).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Member" })).toBeDisabled();
    for (const name of [text.deactivate, text.setPassword, text.signOut]) {
      await press(name);
    }
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(adminUserSignOut).not.toHaveBeenCalled();
    // Name and email are one's own business.
    type("Email", "elif.kaya@acme.example");
    await press(text.save);
    expect(onSelfChanged).toHaveBeenCalledTimes(1);
  });

  it("keeps the last admin", async () => {
    await openUser(elif, {}, { me: server.id });
    expect(screen.getByText(text.lastAdmin)).toBeInTheDocument();
    expectBlocked(button(text.deactivate), text.lastAdmin);
    expect(screen.getByRole("radio", { name: "Member" })).toBeDisabled();
    expect(button(text.setPassword)).not.toHaveAttribute("aria-disabled");
  });

  it("counts only admins who can sign in", async () => {
    users = [...EVERYONE.filter((user) => user !== can), { ...can, role: "admin" }];
    const page = await openUser(elif, {}, { me: server.id });
    expect(screen.getByText(text.lastAdmin)).toBeInTheDocument();
    page.unmount();
    users = [elif, { ...mert, role: "admin" }];
    await openUser(elif, {}, { me: server.id });
    expect(screen.queryByText(text.lastAdmin)).not.toBeInTheDocument();
  });

  it("has a short page for the account of the server", async () => {
    await openUser(server);
    expect(screen.getByText(text.server.text)).toBeInTheDocument();
    expect(screen.getByText(text.server.cannot)).toBeInTheDocument();
    expect(screen.getAllByRole("button").map((item) => item.textContent)).toEqual([text.all]);
  });
});

describe("role", () => {
  const choose = (name: string) => fireEvent.click(screen.getByRole("radio", { name }));
  const limits = () =>
    within(screen.getByLabelText(text.mostProjects))
      .getAllByRole("option")
      .map((option) => option.textContent);

  it("has the limits of a manager, and adds one that is not in the list", async () => {
    await openUser({ ...selin, projectLimit: 7, ownProjectLimit: true });
    expect(limits()).toEqual(["Default (5)", "1", "3", "5", "7", "10", "25", "No limit"]);
    expect(screen.getByLabelText(text.mostProjects)).toHaveDisplayValue("7");
    expect(screen.getByText("Owns 1 now. Archived projects count too.")).toBeInTheDocument();
  });

  it.each([
    ["default", { kind: "default" }],
    ["none", { kind: "none" }],
    ["3", { kind: "own", projects: 3 }],
  ])("saves the limit %s", async (value, projectLimit) => {
    await openUser({ ...selin, projectLimit: 10, ownProjectLimit: true });
    fireEvent.change(screen.getByLabelText(text.mostProjects), { target: { value } });
    await press(text.saveRole);
    expect(adminUserUpdate).toHaveBeenCalledExactlyOnceWith({
      connection,
      userId: selin.id,
      projectLimit,
    });
    expect(await toast(text.limitSaved)).toBeInTheDocument();
  });

  it("warns below the number they own", async () => {
    await openUser({ ...selin, projectsOwned: 4 });
    const note = text.limitBelow.replace("{count}", "4");
    expect(screen.queryByText(note)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(text.mostProjects), { target: { value: "3" } });
    expect(screen.getByText(note)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(text.mostProjects), { target: { value: "none" } });
    expect(screen.queryByText(note)).not.toBeInTheDocument();
  });

  it("says what stays when someone can no longer create projects", async () => {
    const page = await openUser(selin);
    choose("Member");
    expect(screen.getByText(text.keepsProject)).toBeInTheDocument();
    await press(text.saveRole);
    expect(adminUserUpdate).toHaveBeenCalledWith({ connection, userId: 3, role: "member" });
    expect(await toast("selin.oz is now a member")).toBeInTheDocument();
    page.unmount();
    await openUser({ ...selin, projectsOwned: 2 });
    choose("Member");
    expect(
      screen.getByText("They keep the 2 projects they own, but cannot create new ones."),
    ).toBeInTheDocument();
  });

  it("warns about a new admin, and shows a refusal", async () => {
    await openUser(mert);
    expectBlocked(button(text.saveRole), "Nothing has changed.");
    choose("Admin");
    expect(screen.getByText(text.newAdmin)).toBeInTheDocument();
    vi.mocked(adminUserUpdate).mockRejectedValueOnce(refuse("self_lockout", { requestId: "r1" }));
    await press(text.saveRole);
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(text.problems.self_lockout);
    expect(within(alert).getByText("self_lockout, request r1").closest("details")).not.toHaveAttribute("open");
    await press(text.saveRole);
    expect(await toast("mert.demir is now an admin")).toBeInTheDocument();
  });

  it("makes a manager with the limit that is shown", async () => {
    await openUser(mert);
    choose("Manager");
    await press(text.saveRole);
    expect(adminUserUpdate).toHaveBeenCalledWith({
      connection,
      userId: mert.id,
      role: "manager",
      projectLimit: { kind: "default" },
    });
    expect(await toast("mert.demir is now a manager")).toBeInTheDocument();
  });
});

describe("dialogs of a user", () => {
  it("deactivates, and releases what is checked out unless the tick is removed", async () => {
    await openUser(mert, { checkedOut: [HOUSING, { ...HOUSING, repository: "belt-drive" }] });
    fireEvent.click(button(text.deactivate));
    expect(dialog().getByText(/^They have/)).toHaveTextContent(
      "They have housing and belt-drive checked out.",
    );
    const release = dialog().getByRole("checkbox", { name: text.alsoRelease });
    expect(release).toBeChecked();
    vi.mocked(adminUserDeactivate).mockRejectedValueOnce(refuse("self_lockout"));
    await press(text.deactivateUser, dialog());
    expect(dialog().getByRole("alert")).toHaveTextContent(text.problems.self_lockout);
    expect(adminUserDeactivate).toHaveBeenLastCalledWith({
      connection,
      userId: mert.id,
      releaseCheckedOut: true,
    });
    fireEvent.click(release);
    await press(text.deactivateUser, dialog());
    expect(adminUserDeactivate).toHaveBeenLastCalledWith({
      connection,
      userId: mert.id,
      releaseCheckedOut: false,
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(await toast("mert.demir is deactivated")).toBeInTheDocument();
  });

  it("does not talk about checked out parts when there are none", async () => {
    await openUser(mert);
    button(text.deactivate).focus();
    fireEvent.click(button(text.deactivate));
    expect(dialog().queryByRole("checkbox")).not.toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(button(text.deactivate)).toHaveFocus();
  });

  it("releases one repository", async () => {
    await openUser(mert, { checkedOut: [HOUSING] });
    fireEvent.click(button("Release housing"));
    expect(dialog().getByText(text.releaseWarning)).toBeInTheDocument();
    expect(dialog().getByText(/^mert\.demir has it checked out since (today|just)/)).toBeVisible();
    details = {};
    await press(text.release, dialog());
    expect(adminUserRelease).toHaveBeenCalledWith({
      connection,
      userId: mert.id,
      project: "gearbox",
      repository: "housing",
    });
    expect(await toast("housing is free")).toBeInTheDocument();
    expect(screen.getByText(text.nothing)).toBeInTheDocument();
  });

  it("shows a temporary password once, and forgets it", async () => {
    await openUser(mert);
    fireEvent.click(button(text.setPassword));
    const email = dialog().getByRole("checkbox", { name: text.emailIt });
    expect(email).toHaveAttribute("aria-disabled", "true");
    expect(dialog().getByText(text.emailOff.not_set_up)).toBeInTheDocument();
    fireEvent.click(email);
    vi.mocked(adminUserPasswordSet).mockResolvedValue({
      email: "not_requested",
      password: PASSWORD,
    });
    await press(text.setPasswordShort, dialog());
    expect(adminUserPasswordSet).toHaveBeenCalledWith({
      connection,
      userId: mert.id,
      sendEmail: false,
    });
    expect(dialog().getByText("Give this to mert.demir. It is shown only once.")).toBeVisible();
    expect(dialog().getByText(PASSWORD)).toBeInTheDocument();
    // Nothing closes it by accident.
    fireEvent.keyDown(document, { key: "Escape" });
    expect(dialog().getByText(PASSWORD)).toBeInTheDocument();
    await press(text.done, dialog());
    expect(document.body.innerHTML).not.toContain(PASSWORD);
    expect(JSON.stringify([window.history.state, { ...localStorage }])).not.toContain(PASSWORD);
    expect(JSON.stringify(vi.mocked(reportFrontendError).mock.calls)).not.toContain(PASSWORD);
  });

  it("does not show a password that was emailed, and shows it when the email failed", async () => {
    vi.mocked(adminUserOptions).mockResolvedValue({ ...OPTIONS, email: "ready" });
    await openUser(mert);
    vi.mocked(adminUserPasswordSet).mockResolvedValueOnce({ email: "sent" });
    fireEvent.click(button(text.setPassword));
    await press(text.setPasswordShort, dialog());
    expect(adminUserPasswordSet).toHaveBeenLastCalledWith(
      expect.objectContaining({ sendEmail: true }),
    );
    expect(dialog().getByText("We sent it to mert@acme.example.")).toBeInTheDocument();
    await press(text.done, dialog());

    vi.mocked(adminUserPasswordSet).mockResolvedValueOnce({ email: "failed", password: PASSWORD });
    fireEvent.click(button(text.setPassword));
    await press(text.setPasswordShort, dialog());
    expect(dialog().getByText(/^The email could not be sent\. Give this to/)).toBeInTheDocument();
    expect(dialog().getByText(PASSWORD)).toBeInTheDocument();
  });

  it("asks for an email only while the tick is on", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(adminUserOptions).mockResolvedValue({ ...OPTIONS, email: "ready" });
    await openUser(mert);
    fireEvent.click(button(text.setPassword));
    const tick = () => dialog().getByRole("checkbox", { name: text.emailIt });
    expect(tick()).toBeChecked();
    vi.mocked(adminUserOptions).mockResolvedValue(OPTIONS);
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    expect(tick()).not.toBeChecked();
    expect(tick()).toHaveAttribute("aria-disabled", "true");
    vi.mocked(adminUserPasswordSet).mockResolvedValueOnce({
      email: "not_requested",
      password: PASSWORD,
    });
    await press(text.setPasswordShort, dialog());
    expect(adminUserPasswordSet).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ sendEmail: false }),
    );
    expect(dialog().getByText(PASSWORD)).toBeInTheDocument();
  });

  it.each([
    ["user_disabled", text.problems.user_disabled],
    ["email_not_set_up", text.problems.email_not_set_up],
    ["self_lockout", text.problems.self_lockout],
  ])("explains %s of a temporary password", async (code, message) => {
    await openUser(mert);
    fireEvent.click(button(text.setPassword));
    vi.mocked(adminUserPasswordSet).mockRejectedValueOnce(refuse(code));
    await press(text.setPasswordShort, dialog());
    expect(dialog().getByRole("alert")).toHaveTextContent(message);
  });
});

describe("new user", () => {
  async function openNew(options: Partial<UserOptions> = {}, to = connection) {
    vi.mocked(adminUserOptions).mockResolvedValue({ ...OPTIONS, ...options });
    await openList({ connection: to });
    await press(text.add);
    await waitFor(() => expect(field(text.temporaryPassword)).toHaveValue(PASSWORD));
  }
  const fillIn = () => {
    type("Username", "derya");
    type("Email", "derya@acme.example");
  };

  it("starts with the settings of the server", async () => {
    await openNew({ role: "manager", changeTemporaryPassword: false, minPasswordLength: 20 });
    expect(field("Username")).toHaveFocus();
    expect(screen.getByLabelText("Role")).toHaveDisplayValue("Manager");
    expect(
      screen.getByText("Can create projects, up to a limit. The limit is 5 projects."),
    ).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: text.mustChange })).not.toBeChecked();
    expect(adminPasswordNew).toHaveBeenCalledExactlyOnceWith(20);
    vi.mocked(adminPasswordNew).mockResolvedValueOnce("another-one");
    await press(text.newOne);
    expect(field(text.temporaryPassword)).toHaveValue("another-one");
  });

  it("adds someone, and shows the password once", async () => {
    await openNew();
    fillIn();
    vi.mocked(adminUserCreate).mockResolvedValue({ id: 9, email: "not_requested" });
    await press(text.addUser);
    expect(adminUserCreate).toHaveBeenCalledExactlyOnceWith({
      connection,
      username: "derya",
      email: "derya@acme.example",
      password: PASSWORD,
      role: "member",
      mustChangePassword: true,
      sendEmail: false,
    });
    expect(adminUserAddToTeam).not.toHaveBeenCalled();
    expect(dialog().getByText("derya can sign in now.")).toBeInTheDocument();
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    await press(text.copy, dialog());
    expect(writeText).toHaveBeenCalledWith(PASSWORD);
    expect(await toast(text.passwordCopied)).toBeInTheDocument();
    vi.unstubAllGlobals();

    vi.mocked(adminPasswordNew).mockResolvedValue("for-the-next");
    await press(text.addAnother, dialog());
    expect(field("Username")).toHaveValue("");
    expect(field(text.temporaryPassword)).toHaveValue("for-the-next");
    expect(document.body.innerHTML).not.toContain(PASSWORD);
  });

  it("asks for an email only while the tick is on", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await openNew({ email: "ready" });
    fillIn();
    const tick = () => screen.getByRole("checkbox", { name: text.emailDetails });
    expect(tick()).toBeChecked();
    vi.mocked(adminUserOptions).mockResolvedValue(OPTIONS);
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    expect(tick()).not.toBeChecked();
    expect(tick()).toHaveAttribute("aria-disabled", "true");
    expect(field("Username")).toHaveValue("derya");
    vi.mocked(adminUserCreate).mockResolvedValue({ id: 9, email: "not_requested" });
    await press(text.addUser);
    expect(adminUserCreate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ sendEmail: false }),
    );
    expect(dialog().getByText(PASSWORD)).toBeInTheDocument();
  });

  it("does not show a password that was emailed", async () => {
    await openNew({ email: "ready" });
    fillIn();
    vi.mocked(adminUserCreate).mockResolvedValue({ id: 9, email: "sent" });
    await press(text.addUser);
    expect(adminUserCreate).toHaveBeenCalledWith(expect.objectContaining({ sendEmail: true }));
    expect(
      dialog().getByText("We sent the sign-in details to derya@acme.example."),
    ).toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain(PASSWORD);
  });

  it("shows the password when the email failed: the user is there", async () => {
    await openNew({ email: "ready" });
    fillIn();
    vi.mocked(adminUserCreate).mockResolvedValue({ id: 9, email: "failed" });
    await press(text.addUser);
    expect(dialog().getByText(/^The email could not be sent\./)).toBeInTheDocument();
    expect(dialog().getByText(PASSWORD)).toBeInTheDocument();
  });

  it.each([
    ["local_address", "http://localhost:8080", /^Studio uses http:\/\/localhost:8080, which works only/],
    ["unusable_address", "https://acme.example/pdm", /but Studio uses https:\/\/acme\.example\/pdm\./],
  ] as const)("has no email with a %s, and says why", async (email, baseUrl, reason) => {
    await openNew({ email }, { baseUrl });
    const check = screen.getByRole("checkbox", { name: text.emailDetails });
    expect(check).not.toBeChecked();
    expect(check).toHaveAttribute("aria-disabled", "true");
    expect(check).toHaveAccessibleDescription(reason);
    fireEvent.click(check);
    expect(check).not.toBeChecked();
  });

  it("checks the fields, and takes the length from the server", async () => {
    await openNew();
    type("Username", "mert.demir");
    type(text.temporaryPassword, "short");
    await press(text.addUser);
    expect(screen.getAllByRole("alert").map((item) => item.textContent)).toEqual([
      text.usernameTaken,
      text.emailInvalid,
      "Use at least 8 characters.",
    ]);
    expect(field("Username")).toHaveFocus();
    expect(adminUserCreate).not.toHaveBeenCalled();

    fillIn();
    type(text.temporaryPassword, PASSWORD);
    vi.mocked(adminUserCreate).mockRejectedValueOnce(
      refuse("invalid_password", { details: { minLength: 16 } }),
    );
    await press(text.addUser);
    expect(screen.getByRole("alert")).toHaveTextContent("Use at least 16 characters.");
    vi.mocked(adminUserCreate).mockRejectedValueOnce(refuse("user_exists"));
    await press(text.addUser);
    expect(screen.getByRole("alert")).toHaveTextContent(text.bothTaken);
    vi.mocked(adminUserCreate).mockRejectedValueOnce(refuse("email_not_set_up"));
    await press(text.addUser);
    expect(screen.getByRole("alert")).toHaveTextContent(text.problems.email_not_set_up);
    expect(field("Email")).toHaveValue("derya@acme.example");
  });

  it("tries only the team again when it fails after the user was made", async () => {
    await openNew();
    fillIn();
    fireEvent.change(screen.getByLabelText(text.addToProject), { target: { value: "gearbox" } });
    await screen.findByRole("option", { name: "Owners" });
    fireEvent.change(screen.getByLabelText(text.team), { target: { value: "own" } });
    vi.mocked(adminUserCreate).mockResolvedValue({ id: 9, email: "not_requested" });
    vi.mocked(adminUserAddToTeam).mockRejectedValue(refuse("project_archived"));
    await press(text.addUser);
    expect(dialog().getByText("derya can sign in now.")).toBeInTheDocument();
    expect(dialog().getByText(PASSWORD)).toBeInTheDocument();
    expect(dialog().getByText("derya was not added to Owners in Gearbox.")).toBeInTheDocument();
    await press("Try again", dialog());
    expect(dialog().getByText(text.problems.project_archived)).toBeInTheDocument();
    vi.mocked(adminUserAddToTeam).mockResolvedValue();
    await press("Try again", dialog());
    expect(dialog().getByText("derya is in Owners of Gearbox now.")).toBeInTheDocument();
    expect(dialog().queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
    expect(adminUserCreate).toHaveBeenCalledTimes(1);
    expect(adminUserAddToTeam).toHaveBeenCalledTimes(3);
    expect(adminUserAddToTeam).toHaveBeenLastCalledWith({
      connection,
      userId: 9,
      project: "gearbox",
      team: "own",
    });
  });

  it("does not forget a chosen project whose teams are not there", async () => {
    await openNew();
    fillIn();
    vi.mocked(listProjectTeams).mockRejectedValueOnce(refuse("internal_error"));
    fireEvent.change(screen.getByLabelText(text.addToProject), { target: { value: "gearbox" } });
    expect(await screen.findByText(text.failed.teams)).toBeInTheDocument();
    await press(text.addUser);
    expect(adminUserCreate).not.toHaveBeenCalled();
    await press("Try again", dialog());
    expect(await screen.findByLabelText(text.team)).toHaveDisplayValue("Engineers");
  });
});

describe("refresh", () => {
  const hide = (state: DocumentVisibilityState) => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
    fireEvent(document, new Event("visibilitychange"));
  };
  afterEach(() => vi.restoreAllMocks());

  it("comes every 15 seconds while the window is visible, and keeps text and focus", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await openUser(mert);
    field("Username").focus();
    type("Username", "mert.d");
    users = users.map((user) =>
      user.id === mert.id ? { ...mert, email: "new@acme.example", sessions: 2 } : user,
    );
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    expect(screen.getByText("Signed in on 2 computers")).toBeInTheDocument();
    expect(field("Email")).toHaveValue("new@acme.example");
    expect(field("Username")).toHaveValue("mert.d");
    expect(field("Username")).toHaveFocus();

    fireEvent.click(button(text.deactivate));
    const calls = vi.mocked(adminUsersList).mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    expect(adminUsersList).toHaveBeenCalledTimes(calls + 1);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(dialog().getByRole("button", { name: text.cancel })).toHaveFocus();
    hide("hidden");
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(adminUsersList).toHaveBeenCalledTimes(calls + 1);
    await act(async () => hide("visible"));
    expect(adminUsersList).toHaveBeenCalledTimes(calls + 2);
  });

  it("drops a late answer from before a change", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await openUser(mert);
    const late = deferred<AdminUser[]>();
    vi.mocked(adminUsersList).mockReturnValueOnce(late.promise);
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    const saved = { ...mert, role: "admin" as const };
    users = users.map((user) => (user.id === mert.id ? saved : user));
    fireEvent.click(screen.getByRole("radio", { name: "Admin" }));
    await press(text.saveRole);
    await act(async () => late.resolve(EVERYONE));
    expect(screen.getByRole("radio", { name: "Admin" })).toBeChecked();
    expect(screen.queryByText(text.newAdmin)).not.toBeInTheDocument();
  });

  it("never shows a late answer on another server, or for another user", async () => {
    const late = deferred<AdminUser[]>();
    vi.mocked(adminUsersList).mockReturnValueOnce(late.promise);
    const page = render(<Harness at={{ name: "users" }} />);
    users = [elif];
    page.rerender(
      <Harness at={{ name: "users" }} connection={{ baseUrl: "https://other.example" }} />,
    );
    await screen.findByRole("button", { name: "elif.kaya" });
    await act(async () => late.resolve(EVERYONE));
    expect(screen.queryByRole("button", { name: "mert.demir" })).not.toBeInTheDocument();
  });
});
