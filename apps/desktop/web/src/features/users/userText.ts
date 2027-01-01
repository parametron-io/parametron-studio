import type { AdminUser, AdminUserDetail, ProjectLimit, UserOptions, UserRole } from "../../lib/adminUsers";
import { detailsOf, errorCodeOf } from "../../lib/requestStatus";
import { dateText, momentText } from "../../lib/runnerView";
import { isEmailAddress, passwordProblem, usernameProblem } from "../../lib/serverSetup";
import { catalogue } from "../../ui";
import { fill } from "../admin/adminText";

const text = catalogue.users;

export type UserFilter = keyof typeof text.filters;

const FILTERS: Record<UserFilter, (user: AdminUser) => boolean> = {
  all: () => true,
  active: (user) => !user.disabled,
  deactivated: (user) => user.disabled,
  admins: (user) => user.role === "admin",
  managers: (user) => user.role === "manager",
  members: (user) => user.role === "member",
  neverSignedIn: (user) => !user.lastSignInAt,
};
export const USER_FILTERS = Object.keys(FILTERS) as UserFilter[];

/** The account of the server is not counted. */
export function countOf(users: AdminUser[], filter: UserFilter): number {
  return users.filter((user) => !user.serverAccount && FILTERS[filter](user)).length;
}

/** The account of the server is shown only with "All". */
export function matchingUsers(users: AdminUser[], filter: UserFilter, search: string): AdminUser[] {
  const wanted = search.trim().toLowerCase();
  return users.filter(
    (user) =>
      (user.serverAccount ? filter === "all" : FILTERS[filter](user)) &&
      (user.username.toLowerCase().includes(wanted) || user.email.toLowerCase().includes(wanted)),
  );
}

export type UserStatus = keyof typeof text.status;

export function userStatus(user: AdminUser): UserStatus {
  if (user.serverAccount) return "server";
  if (user.disabled) return "deactivated";
  return user.lastSignInAt ? "active" : "waiting";
}

/** `null` for a role of a newer server. */
export function roleText(role: string) {
  return Object.hasOwn(text.roles, role) ? text.roles[role as UserRole] : null;
}

export function roleName(role: string): string {
  return roleText(role)?.name ?? role;
}

/** "1 of 5" for a manager with a limit. */
export function ownsText(user: AdminUser): string {
  const count = String(user.projectsOwned);
  return user.role === "manager" && user.projectLimit !== undefined
    ? fill(text.ownsOf, { count, limit: String(user.projectLimit) })
    : count;
}

/** "Today 11:40", and only the day when it is longer ago. */
export function timeText(timestamp: string | undefined, now: Date): string {
  const date = new Date(timestamp ?? "");
  if (!timestamp || Number.isNaN(date.getTime())) {
    return text.never;
  }
  const day = dateText(timestamp, now);
  return /^\d/.test(day) ? day : momentText(date, now);
}

/** "MD" for `mert.demir`. */
export function initialsOf(username: string): string {
  return username
    .split(/[._-]/)
    .map((part) => part.charAt(0))
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

export function isLastAdmin(user: AdminUser, users: AdminUser[]): boolean {
  const canSignIn = (item: AdminUser) =>
    item.role === "admin" && !item.disabled && !item.serverAccount;
  return canSignIn(user) && !users.some((item) => item.id !== user.id && canSignIn(item));
}

/** What the limit of a manager is set to: `default`, `none` or a number. */
export type LimitChoice = string;

export function limitChoiceOf(user: AdminUser): LimitChoice {
  // The server does not tell the limit of an admin, who has none.
  if (!user.ownProjectLimit || user.role === "admin") return "default";
  return user.projectLimit === undefined ? "none" : String(user.projectLimit);
}

export function limitOf(choice: LimitChoice): ProjectLimit {
  return choice === "default" || choice === "none"
    ? { kind: choice }
    : { kind: "own", projects: Number(choice) };
}

/** The number that a choice stands for, `undefined` for no limit. */
export function limitNumber(choice: LimitChoice, options: UserOptions): number | undefined {
  if (choice === "default") return options.maxProjects;
  return choice === "none" ? undefined : Number(choice);
}

/** The fixed numbers, and the ones that are set now. */
export function limitChoices(
  options: UserOptions,
  ...present: LimitChoice[]
): { value: LimitChoice; label: string }[] {
  const numbers = [
    ...new Set([1, 3, 5, 10, 25, ...present.map(Number).filter((item) => item > 0)]),
  ].sort((left, right) => left - right);
  return [
    {
      value: "default",
      label: fill(text.limitDefault, {
        limit: options.maxProjects === undefined ? text.noLimitInside : String(options.maxProjects),
      }),
    },
    ...numbers.map((item) => ({ value: String(item), label: String(item) })),
    { value: "none", label: text.noLimit },
  ];
}

export interface AccountErrors {
  username?: string;
  email?: string;
}

/** What is wrong with a username and email. `ownId` is the user that has them now. */
export function accountErrors(
  { username, email }: { username: string; email: string },
  users: AdminUser[],
  ownId?: number,
): AccountErrors {
  const errors: AccountErrors = {};
  const others = users.filter((user) => user.id !== ownId);
  const same = (left: string, right: string) => left.toLowerCase() === right.toLowerCase();
  const problem = usernameProblem(username);
  if (problem === "missing") {
    errors.username = text.usernameMissing;
  } else if (problem === "characters") {
    errors.username = text.usernameInvalid;
  } else if (problem === "reserved" || others.some((user) => same(user.username, username))) {
    errors.username = text.usernameTaken;
  }
  if (!isEmailAddress(email)) {
    errors.email = text.emailInvalid;
  } else if (others.some((user) => same(user.email, email))) {
    errors.email = text.emailTaken;
  }
  return errors;
}

/** The same for what the server refused, `null` when it is about something else. */
export function refusedAccount(error: unknown): AccountErrors | null {
  switch (errorCodeOf(error)) {
    case "invalid_username":
      return { username: text.usernameInvalid };
    case "invalid_email":
      return { email: text.emailInvalid };
    case "user_exists":
      // The server does not say which of the two.
      return { username: text.bothTaken };
    default:
      return null;
  }
}

export function passwordError(password: string, minLength: number): string | undefined {
  const problem = passwordProblem(password, minLength);
  return problem === "short"
    ? fill(text.passwordShort, { count: String(minLength) })
    : problem === "long"
      ? text.passwordLong
      : undefined;
}

/** The same for what the server refused. It may ask for more now than when the page was loaded. */
export function refusedPassword(error: unknown, minLength: number): string | undefined {
  if (errorCodeOf(error) !== "invalid_password") {
    return undefined;
  }
  const asked = detailsOf(error).minLength;
  return fill(text.passwordShort, {
    count: String(typeof asked === "number" ? asked : minLength),
  });
}

export function problemText(code: string): string | null {
  return Object.hasOwn(text.problems, code)
    ? text.problems[code as keyof typeof text.problems]
    : null;
}

/** Why a temporary password cannot be emailed. */
/** Where someone is signed in, or nothing when they are signed in nowhere. */
export function signedInText({
  sessions,
  accessTokens = 0,
}: Pick<AdminUser, "sessions" | "accessTokens">): string | undefined {
  const computers =
    sessions === 0
      ? undefined
      : sessions === 1
        ? text.signedInOnOne
        : fill(text.signedInOn, { count: String(sessions) });
  if (accessTokens === 0) {
    return computers;
  }
  const tokens =
    accessTokens === 1 ? text.oneToken : fill(text.tokens, { count: String(accessTokens) });
  return `${computers ?? text.noComputer}, ${tokens}`;
}

export function emailOffText(options: UserOptions, address: string): string | undefined {
  return options.email === "ready" ? undefined : fill(text.emailOff[options.email], { address });
}

/** The server names a project by its slug. */
export function projectName(detail: AdminUserDetail, slug: string): string {
  return detail.projects.find((project) => project.slug === slug)?.name ?? slug;
}
