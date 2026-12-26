import { invoke } from "@tauri-apps/api/core";

export interface CadCommandConfigIpc {
  command: string;
  args: string[];
}

export interface CadApplicationConfigIpc {
  id: string;
  name: string;
  extensions: string[];
  platforms: Record<string, CadCommandConfigIpc>;
}

export interface CadLaunchConfigIpc {
  version: number;
  applications: CadApplicationConfigIpc[];
}

export interface CadConfigSaveRequest {
  config: CadLaunchConfigIpc;
}

export interface CadOpenWorkspaceFileRequest {
  workspaceRoot: string;
  path: string;
}

export interface CadOpenWorkspaceFileResponse {
  applicationId: string;
  applicationName: string;
  filePath: string;
  program: string;
  args: string[];
  pid: number;
}

export async function cadConfigGet(): Promise<CadLaunchConfigIpc> {
  return invoke<CadLaunchConfigIpc>("cad_config_get");
}

export async function cadConfigSave(
  request: CadConfigSaveRequest,
): Promise<CadLaunchConfigIpc> {
  return invoke<CadLaunchConfigIpc>("cad_config_save", { request });
}

export async function cadOpenWorkspaceFile(
  request: CadOpenWorkspaceFileRequest,
): Promise<CadOpenWorkspaceFileResponse> {
  return invoke<CadOpenWorkspaceFileResponse>("cad_open_workspace_file", { request });
}
