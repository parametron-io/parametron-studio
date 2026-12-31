import { invoke } from "./invoke";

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

/** Command of FreeCAD saved for this computer, or an empty string. */
export function configuredFreecadPath(config: CadLaunchConfigIpc): string {
  const application =
    config.applications.find((candidate) => candidate.id.toLowerCase() === "freecad") ??
    config.applications.find((candidate) =>
      candidate.extensions.some(
        (extension) => extension.trim().replace(/^\./, "").toLowerCase() === "fcstd",
      ),
    );
  if (!application) {
    return "";
  }
  const platforms = application.platforms;
  const keys =
    typeof navigator !== "undefined" && /win/i.test(navigator.platform)
      ? ["windows", "default"]
      : ["linux", "macos", "default"];
  for (const key of keys) {
    if (platforms[key]?.command) {
      return platforms[key].command;
    }
  }
  const first = Object.values(platforms).find((command) => command.command);
  return first?.command ?? "";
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
