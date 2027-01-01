import { invoke } from "./invoke";
import type { AuthConnectionRequest } from "./ipc";

export type UserRole = "admin" | "manager" | "member";

export interface AdminUser {
  id: number;
  username: string;
  email: string;
  role: UserRole;
  /** The limit that counts. Absent means no limit. */
  projectLimit?: number;
  /** The limit is set for this person, not the default of the server. */
  ownProjectLimit: boolean;
  projectsOwned: number;
  projectsCount: number;
  createdAt: string;
  lastSignInAt?: string;
  disabled: boolean;
  sessions: number;
  /** Access tokens that work now. Absent when the server does not say it. */
  accessTokens?: number;
  /** The account of the server itself. */
  serverAccount: boolean;
}

export interface AdminUserProject {
  slug: string;
  name: string;
  owner: boolean;
  /** Names of the teams. */
  teams: string[];
}

/** One repository. `project` and `repository` are slugs. */
export interface CheckedOut {
  project: string;
  repository: string;
  since: string;
}

export interface AdminUserDetail {
  user: AdminUser;
  projects: AdminUserProject[];
  checkedOut: CheckedOut[];
}

/** Whether a temporary password can be emailed, and if not, why. */
export type SignInEmail = "ready" | "not_set_up" | "local_address" | "unusable_address";

/** From the settings of the server. */
export interface UserOptions {
  role: UserRole;
  /** Absent means no limit. */
  maxProjects?: number;
  minPasswordLength: number;
  changeTemporaryPassword: boolean;
  email: SignInEmail;
}

/** `failed`: the change was made, but the email did not go out. */
export type EmailResult = "sent" | "failed" | "not_requested";

export type ProjectLimit =
  | { kind: "default" }
  | { kind: "none" }
  | { kind: "own"; projects: number };

interface OneUser {
  connection: AuthConnectionRequest;
  userId: number;
}

/** Everyone with an account. Rejects with `server_too_old` when the server does not know this. */
export async function adminUsersList(connection: AuthConnectionRequest): Promise<AdminUser[]> {
  const { users } = await invoke<{ users: AdminUser[] }>("admin_users_list", {
    request: connection,
  });
  return users;
}

export async function adminUserGet(request: OneUser): Promise<AdminUserDetail> {
  return invoke<AdminUserDetail>("admin_user_get", { request });
}

export async function adminUserOptions(connection: AuthConnectionRequest): Promise<UserOptions> {
  return invoke<UserOptions>("admin_user_options", { request: connection });
}

/** A temporary password from the secure generator of the computer. */
export async function adminPasswordNew(minLength: number): Promise<string> {
  const { password } = await invoke<{ password: string }>("admin_password_new", {
    request: { minLength },
  });
  return password;
}

export interface NewUser {
  username: string;
  email: string;
  password: string;
  role: UserRole;
  mustChangePassword: boolean;
  sendEmail: boolean;
}

export async function adminUserCreate(
  request: NewUser & { connection: AuthConnectionRequest },
): Promise<{ id: number; email: EmailResult }> {
  return invoke<{ id: number; email: EmailResult }>("admin_user_create", { request });
}

export async function adminUserAddToTeam(
  request: OneUser & { project: string; team: string },
): Promise<void> {
  await invoke<null>("admin_user_add_to_team", { request });
}

/** Only what is given is changed. */
export async function adminUserUpdate(
  request: OneUser & {
    username?: string;
    email?: string;
    role?: UserRole;
    projectLimit?: ProjectLimit;
  },
): Promise<void> {
  await invoke<null>("admin_user_update", { request });
}

/** Without `password` the email went out. */
export async function adminUserPasswordSet(
  request: OneUser & { sendEmail: boolean },
): Promise<{ email: EmailResult; password?: string }> {
  return invoke<{ email: EmailResult; password?: string }>("admin_user_password_set", { request });
}

/** How many computers and access tokens were still signed in. */
export async function adminUserSignOut(
  request: OneUser,
): Promise<{ sessions: number; tokens: number }> {
  return invoke<{ sessions: number; tokens: number }>("admin_user_sign_out", { request });
}

export async function adminUserDeactivate(
  request: OneUser & { releaseCheckedOut: boolean },
): Promise<void> {
  await invoke<null>("admin_user_deactivate", { request });
}

export async function adminUserReactivate(request: OneUser): Promise<void> {
  await invoke<null>("admin_user_reactivate", { request });
}

export async function adminUserRelease(
  request: OneUser & { project: string; repository: string },
): Promise<void> {
  await invoke<null>("admin_user_release", { request });
}
