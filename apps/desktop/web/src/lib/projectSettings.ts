import type { AuthConnectionRequest } from "./ipc";
import { invoke } from "./invoke";

export interface ProjectTeamIpc {
  slug: string;
  name: string;
}

export interface ProjectTeamsResponse {
  projectSlug: string;
  teams: ProjectTeamIpc[];
}

export interface EffectiveApprovalPolicyIpc {
  team: string;
  needed: number;
  askAgain: boolean;
  defaulted: boolean;
  reason: string;
}

export interface ProjectTeamsRequest {
  connection: AuthConnectionRequest;
  project: string;
}

export interface ApprovalSettingsGetRequest {
  connection: AuthConnectionRequest;
  project: string;
}

export interface ApprovalSettingsUpdateRequest {
  connection: AuthConnectionRequest;
  project: string;
  team: string;
  needed: number;
  askAgain: boolean;
}

export interface ApprovalSettingsPRSummaryIpc {
  number: number;
  pullRequestNumber: number;
  branch: string;
  pullRequestBranch: string;
  targetBranch: string;
  state: string;
  title: string;
  repoId: number;
  commitSha?: string;
  created: boolean;
  updated: boolean;
}

export interface ApprovalSettingsUpdateResponse extends ApprovalSettingsPRSummaryIpc {
  pullRequest?: ApprovalSettingsPRSummaryIpc;
}

export async function listProjectTeams(request: ProjectTeamsRequest): Promise<ProjectTeamsResponse> {
  return invoke<ProjectTeamsResponse>("project_teams", { request });
}

export async function getApprovalSettings(
  request: ApprovalSettingsGetRequest,
): Promise<EffectiveApprovalPolicyIpc> {
  return invoke<EffectiveApprovalPolicyIpc>("project_approval_settings_get", { request });
}

export async function updateApprovalSettings(
  request: ApprovalSettingsUpdateRequest,
): Promise<ApprovalSettingsUpdateResponse> {
  return invoke<ApprovalSettingsUpdateResponse>("project_approval_settings_update", { request });
}
