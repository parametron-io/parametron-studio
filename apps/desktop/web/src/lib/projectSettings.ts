import type { AuthConnectionRequest } from "./ipc";
import { invoke } from "./invoke";

export interface UserIpc {
  id: number;
  username: string;
  email: string;
  isInstanceAdmin: boolean;
  disabled: boolean;
  createdAt: string;
}

export interface UserCreateRequest {
  connection: AuthConnectionRequest;
  username: string;
  email: string;
  password: string;
}

export interface UsersListRequest {
  connection: AuthConnectionRequest;
  limit?: number;
  offset?: number;
}

export interface UsersListResponse {
  users: UserIpc[];
  total: number;
  limit: number;
  offset: number;
}

export interface ProjectUsersResponse {
  projectSlug: string;
  users: UserIpc[];
}

export interface ProjectTeamMemberIpc {
  id: number;
  projectId: number;
  teamSlug: string;
  userId: number;
  username: string;
  email: string;
  assignedBy?: number;
  createdAt: string;
}

export interface TeamMembersRequest {
  connection: AuthConnectionRequest;
  project: string;
  team: string;
}

export interface TeamMembersReplaceRequest extends TeamMembersRequest {
  userIds: number[];
}

export interface TeamMembersResponse {
  projectSlug: string;
  teamSlug: string;
  members: ProjectTeamMemberIpc[];
}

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

export async function createUser(request: UserCreateRequest): Promise<UserIpc> {
  return invoke<UserIpc>("user_create", { request });
}

export async function listUsers(request: UsersListRequest): Promise<UsersListResponse> {
  return invoke<UsersListResponse>("users_list", { request });
}

export async function listProjectUsers(request: ProjectTeamsRequest): Promise<ProjectUsersResponse> {
  return invoke<ProjectUsersResponse>("project_users", { request });
}

export async function listTeamMembers(request: TeamMembersRequest): Promise<TeamMembersResponse> {
  return invoke<TeamMembersResponse>("project_team_members_list", { request });
}

export async function replaceTeamMembers(
  request: TeamMembersReplaceRequest,
): Promise<TeamMembersResponse> {
  return invoke<TeamMembersResponse>("project_team_members_replace", { request });
}
