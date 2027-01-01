/** What is typed during the setup of a server, without code and passwords. */
export interface SetupEntries {
  companyName: string;
  /** The logo as a `data:` URL, empty without one. */
  logo: string;
  timeZone: string;
  username: string;
  email: string;
  approvals: 0 | 1 | null;
}

/** Kept only while the setup is open. */
export interface SetupSecrets {
  code: string;
  password: string;
  passwordAgain: string;
}

export const NO_SECRETS: SetupSecrets = { code: "", password: "", passwordAgain: "" };

const SETUP_CODE_LENGTH = 8;
const MAX_LOGO_BYTES = 1024 * 1024;
const MAX_LOGO_PIXELS = 4096;
export const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_BYTES = 256;

/** Show the code as `XXXX-XXXX` while it is typed or pasted. */
export function formatSetupCode(input: string): string {
  const code = input
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, SETUP_CODE_LENGTH);
  return code.length > 4 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
}

export function isCompleteSetupCode(code: string): boolean {
  return code.replace("-", "").length === SETUP_CODE_LENGTH;
}

export function computerTimeZone(): string {
  return new Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

export function timeZones(selected: string): string[] {
  const zones = Intl.supportedValuesOf("timeZone");
  return [...new Set([...(zones.includes(selected) ? [] : [selected]), ...zones, "UTC"])];
}

export function timeIn(timeZone: string, now: Date): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
  }).format(now);
}

export type UsernameProblem = "missing" | "characters" | "reserved";

export function usernameProblem(username: string): UsernameProblem | null {
  if (!username) return "missing";
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(username)) return "characters";
  return username.toLowerCase() === "admin" ? "reserved" : null;
}

export function isEmailAddress(email: string): boolean {
  return email.length <= 254 && /^[^@\s]+@[^@\s]+$/.test(email);
}

export function passwordProblem(
  password: string,
  minLength = MIN_PASSWORD_LENGTH,
): "short" | "long" | null {
  if (password.length < minLength) return "short";
  return new TextEncoder().encode(password).length > MAX_PASSWORD_BYTES ? "long" : null;
}

export type LogoResult = { logo: string } | { problem: "file" | "pixels" };

/** Read a chosen picture with the limits of the server. */
export async function readLogo(file: File): Promise<LogoResult> {
  if (!/^image\/(png|jpeg)$/.test(file.type) || file.size > MAX_LOGO_BYTES) {
    return { problem: "file" };
  }
  try {
    const logo = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error ?? new Error("file could not be read"));
      reader.readAsDataURL(file);
    });
    const picture = new Image();
    await new Promise<void>((resolve, reject) => {
      picture.onload = () => resolve();
      picture.onerror = () => reject(new Error("not a picture"));
      picture.src = logo;
    });
    return Math.max(picture.naturalWidth, picture.naturalHeight) > MAX_LOGO_PIXELS
      ? { problem: "pixels" }
      : { logo };
  } catch {
    return { problem: "file" };
  }
}

/** The part of a `data:` URL that the server wants. */
export function logoBase64(logo: string): string | undefined {
  return logo ? logo.slice(logo.indexOf(",") + 1) : undefined;
}
