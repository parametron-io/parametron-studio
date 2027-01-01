import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/projectSettings", () => ({
  getApprovalSettings: vi.fn(),
  listProjectTeams: vi.fn(),
  updateApprovalSettings: vi.fn(),
}));
vi.mock("../../lib/diagnostics", () => ({
  reportFrontendError: vi.fn(),
}));

import {
  getApprovalSettings,
  listProjectTeams,
  updateApprovalSettings,
  type ApprovalSettingsUpdateResponse,
  type EffectiveApprovalPolicyIpc,
  type ProjectTeamsResponse,
} from "../../lib/projectSettings";
import { ProjectWorkflowsPage } from "./ProjectWorkflowsPage";

const mockedTeams = vi.mocked(listProjectTeams);
const mockedSettings = vi.mocked(getApprovalSettings);
const mockedUpdate = vi.mocked(updateApprovalSettings);

const connection = {
  baseUrl: "https://pdm.example.test",
  allowInsecureHttp: false,
  requestTimeoutMs: 15000,
};

const teamsResponse: ProjectTeamsResponse = {
  projectSlug: "alpha",
  teams: [
    { slug: "managers", name: "Managers" },
    { slug: "mechanical", name: "Mechanical Engineering" },
    { slug: "product-team", name: "Product Team" },
  ],
};

const settings: EffectiveApprovalPolicyIpc = {
  team: "managers",
  needed: 1,
  askAgain: true,
  defaulted: false,
  reason: "",
};

function updatedSummary(overrides: Partial<ApprovalSettingsUpdateResponse> = {}): ApprovalSettingsUpdateResponse {
  return {
    number: 12,
    pullRequestNumber: 12,
    branch: "approval-settings",
    pullRequestBranch: "approval-settings",
    targetBranch: "main",
    state: "open",
    title: "Update approval policy settings",
    repoId: 3,
    commitSha: "abc",
    created: true,
    updated: false,
    ...overrides,
  };
}

function renderPage(overrides: Partial<Parameters<typeof ProjectWorkflowsPage>[0]> = {}) {
  return render(
    <ProjectWorkflowsPage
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

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("ProjectWorkflowsPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedTeams.mockResolvedValue(teamsResponse);
    mockedSettings.mockResolvedValue(settings);
    mockedUpdate.mockResolvedValue(updatedSummary());
  });

  it("loads teams and approval settings into exactly the three workflow fields", async () => {
    const pendingTeams = deferred<ProjectTeamsResponse>();
    const pendingSettings = deferred<EffectiveApprovalPolicyIpc>();
    mockedTeams.mockReturnValueOnce(pendingTeams.promise);
    mockedSettings.mockReturnValueOnce(pendingSettings.promise);
    renderPage();
    expect(await screen.findByText("Loading workflow settings...")).toBeInTheDocument();
    await act(async () => {
      pendingTeams.resolve(teamsResponse);
      pendingSettings.resolve(settings);
    });
    const teamSelect = await screen.findByLabelText("Who reviews");
    expect(teamSelect).toHaveValue("managers");
    expect(within(teamSelect).getByRole("option", { name: "Managers" })).toBeInTheDocument();
    expect(within(teamSelect).getByRole("option", { name: "Mechanical Engineering" })).toBeInTheDocument();
    expect(screen.getByLabelText("Approvals needed")).toHaveValue("1");
    const options = Array.from((screen.getByLabelText("Approvals needed") as HTMLSelectElement).options).map(
      (option) => option.value,
    );
    expect(options).toEqual(["0", "1", "2", "3"]);
    expect(screen.getByLabelText("Ask again after a new check-in")).toBeChecked();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByText(/YAML/)).not.toBeInTheDocument();
    expect(mockedTeams).toHaveBeenCalledWith({ connection, project: "alpha" });
    expect(mockedSettings).toHaveBeenCalledWith({ connection, project: "alpha" });
  });

  it("saves needed 0 then 2/asked-again change and shows the PDM .parametron PR summary as opened/updated", async () => {
    renderPage();
    const teamSelect = await screen.findByLabelText("Who reviews");
    const neededSelect = screen.getByLabelText("Approvals needed");
    const toggle = screen.getByLabelText("Ask again after a new check-in");
    fireEvent.change(neededSelect, { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Save approval settings" }));
    await waitFor(() =>
      expect(mockedUpdate).toHaveBeenCalledWith({
        connection,
        project: "alpha",
        team: "managers",
        needed: 0,
        askAgain: true,
      }),
    );
    expect(await screen.findByText("PDM opened a .parametron settings pull request")).toBeInTheDocument();
    expect(screen.getByText(/Pull request #12/)).toHaveTextContent("open");
    expect(screen.getByText(/Pull request #12/)).toHaveTextContent("approval-settings");
    expect(teamSelect).toHaveValue("managers");
    expect(neededSelect).toHaveValue("0");

    mockedUpdate.mockResolvedValueOnce(
      updatedSummary({ created: false, updated: true, number: 12, pullRequestNumber: 12 }),
    );
    fireEvent.change(neededSelect, { target: { value: "2" } });
    fireEvent.change(teamSelect, { target: { value: "mechanical" } });
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole("button", { name: "Save approval settings" }));
    expect(await screen.findByText("PDM updated a .parametron settings pull request")).toBeInTheDocument();
    expect(mockedUpdate).toHaveBeenLastCalledWith({
      connection,
      project: "alpha",
      team: "mechanical",
      needed: 2,
      askAgain: false,
    });
    expect(screen.getByText(/Pull request #12/)).toBeInTheDocument();
  });

  it("guards double click and Enter to a single update request", async () => {
    const pending = deferred<ApprovalSettingsUpdateResponse>();
    mockedUpdate.mockReturnValueOnce(pending.promise);
    renderPage();
    const needed = await screen.findByLabelText("Approvals needed");
    fireEvent.change(needed, { target: { value: "3" } });
    const save = screen.getByRole("button", { name: "Save approval settings" });
    fireEvent.click(save);
    fireEvent.click(save);
    fireEvent.keyDown(needed, { key: "Enter" });
    expect(mockedUpdate).toHaveBeenCalledTimes(1);
    await act(async () => {
      pending.resolve(updatedSummary({ number: 13, pullRequestNumber: 13 }));
    });
    expect(await screen.findByText(/Pull request #13/)).toBeInTheDocument();
  });

  it("shows refused validation/permission errors and keeps selected values", async () => {
    renderPage();
    const needed = await screen.findByLabelText("Approvals needed");
    fireEvent.change(needed, { target: { value: "2" } });
    mockedUpdate.mockRejectedValueOnce({
      code: "invalid_policy",
      message: "approval settings failed policy validation",
    });
    fireEvent.click(screen.getByRole("button", { name: "Save approval settings" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Approval settings failed policy validation.");
    expect(needed).toHaveValue("2");

    mockedUpdate.mockRejectedValueOnce({ code: "forbidden", message: "policy:admin required" });
    fireEvent.click(screen.getByRole("button", { name: "Save approval settings" }));
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "You do not have permission to view or change approval settings for this project.",
      ),
    );
    expect(needed).toHaveValue("2");

    mockedUpdate.mockRejectedValueOnce({ code: "invalid_needed", message: "needed must be 0..3" });
    fireEvent.click(screen.getByRole("button", { name: "Save approval settings" }));
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Approvals needed must be 0, 1, 2, or 3."),
    );
  });

  it("shows forbidden state when loading is denied", async () => {
    mockedSettings.mockRejectedValueOnce({ code: "forbidden", message: "not allowed" });
    renderPage();
    expect(await screen.findByText("Permission required")).toBeInTheDocument();
    expect(
      screen.getByText("You do not have permission to view or change approval settings for this project."),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Approvals needed")).not.toBeInTheDocument();
  });

  it("preserves loaded form values offline and disables saving without new calls", async () => {
    const rendered = renderPage();
    const needed = await screen.findByLabelText("Approvals needed");
    fireEvent.change(needed, { target: { value: "3" } });
    fireEvent.click(screen.getByLabelText("Ask again after a new check-in"));
    const callsBeforeOffline = [mockedTeams.mock.calls.length, mockedSettings.mock.calls.length];
    rendered.rerender(
      <ProjectWorkflowsPage
        connection={connection}
        authenticated
        online={false}
        projectSlug="alpha"
        projectName="Alpha"
        currentUsername="alice"
      />,
    );
    expect(await screen.findByText(/You are offline\. Workflow settings are not refreshed or saved/)).toBeInTheDocument();
    expect(screen.getByLabelText("Approvals needed")).toHaveValue("3");
    expect(screen.getByLabelText("Ask again after a new check-in")).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Save approval settings" })).toBeDisabled();
    expect(screen.getByLabelText("Who reviews")).toBeDisabled();
    expect(mockedUpdate).not.toHaveBeenCalled();
    expect(mockedTeams.mock.calls.length).toBe(callsBeforeOffline[0]);
    expect(mockedSettings.mock.calls.length).toBe(callsBeforeOffline[1]);
    rendered.unmount();

    mockedTeams.mockClear();
    mockedSettings.mockClear();
    renderPage({ online: false });
    expect(screen.getByText(/Workflow settings cannot be loaded while offline/)).toBeInTheDocument();
    expect(mockedTeams).not.toHaveBeenCalled();
    expect(mockedSettings).not.toHaveBeenCalled();
  });

  it("ignores stale save responses after session expiry or server/user change", async () => {
    const pending = deferred<ApprovalSettingsUpdateResponse>();
    mockedUpdate.mockReturnValueOnce(pending.promise);
    const rendered = renderPage();
    await screen.findByLabelText("Approvals needed");
    fireEvent.click(screen.getByRole("button", { name: "Save approval settings" }));
    rendered.rerender(
      <ProjectWorkflowsPage connection={connection} authenticated={false} online projectSlug="alpha" />,
    );
    await act(async () => {
      pending.resolve(updatedSummary({ number: 77, pullRequestNumber: 77 }));
    });
    expect(screen.queryByText(/Pull request #77/)).not.toBeInTheDocument();
    expect(screen.getByText("Sign in to view repositories")).toBeInTheDocument();
    rendered.unmount();

    const secondPending = deferred<ApprovalSettingsUpdateResponse>();
    mockedUpdate.mockReturnValueOnce(secondPending.promise);
    const second = renderPage();
    await screen.findByLabelText("Approvals needed");
    fireEvent.click(screen.getByRole("button", { name: "Save approval settings" }));
    second.rerender(
      <ProjectWorkflowsPage
        connection={{ ...connection, baseUrl: "https://other.example.test" }}
        authenticated
        online
        projectSlug="alpha"
        projectName="Alpha"
        currentUsername="bob"
      />,
    );
    await screen.findByLabelText("Approvals needed");
    await act(async () => {
      secondPending.resolve(updatedSummary({ number: 88, pullRequestNumber: 88 }));
    });
    expect(screen.queryByText(/Pull request #88/)).not.toBeInTheDocument();
  });
});
