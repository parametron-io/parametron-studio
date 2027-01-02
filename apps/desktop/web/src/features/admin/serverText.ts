import type { AdminServer, AdminServerState, AdminServerUsage } from "../../lib/adminServer";
import { sizeText } from "../../lib/limits";
import { dateText, momentText } from "../../lib/runnerView";
import { normalizeVersion, versionsMismatch } from "../../lib/versions";
import { catalogue } from "../../ui";
import { fill } from "./adminText";

const text = catalogue.adminServer;

export const STATE_DOTS: Record<AdminServerState, string> = {
  working: "",
  not_working: "admin-dot-bad",
  not_checked: "admin-dot-open",
  not_set_up: "admin-dot-open",
  unknown: "admin-dot-open",
};

export type ServerBox = keyof typeof text.boxes;

export interface ServerLine {
  label: string;
  value: string;
  mono?: boolean;
  /** An address, a name of a computer or an email address. "Copy details" leaves it out. */
  private?: boolean;
}

export interface Problem {
  what: string;
  todo: string;
}

function problemIn(problems: Record<string, Problem>, code: string | undefined): Problem {
  return code && Object.hasOwn(problems, code) ? problems[code] : problems.unknown;
}

export const storageProblem = (code?: string) => problemIn(text.storageProblems, code);
export const emailProblem = (code?: string) => problemIn(text.emailProblems, code);

const orUnknown = (value: string | undefined) => value || text.unknown;

function secret(isSet: boolean | undefined): string {
  return isSet === undefined ? text.unknown : isSet ? text.secretSet : text.secretNotSet;
}

function usage(value: AdminServerUsage | undefined): string {
  return value
    ? fill(text.usedOf, { used: sizeText(value.usedBytes), total: sizeText(value.totalBytes) })
    : text.unknown;
}

/** The day and time, or "2 min ago" with `recent`. */
function moment(timestamp: string | undefined, now: Date, recent = false): string {
  const date = new Date(timestamp ?? "");
  if (Number.isNaN(date.getTime())) {
    return timestamp ? text.unknown : text.never;
  }
  const minutes = Math.floor((now.getTime() - date.getTime()) / 60_000);
  return recent && minutes >= 1 && minutes < 60
    ? fill(text.minutesAgo, { count: String(minutes) })
    : momentText(date, now);
}

/** "9 days", "3 hours" or "12 minutes". */
export function runningFor(startedAt: string | undefined, now: Date): string {
  const minutes = Math.floor((now.getTime() - new Date(startedAt ?? "").getTime()) / 60_000);
  if (Number.isNaN(minutes)) {
    return text.unknown;
  }
  if (minutes < 1) {
    return text.lessThanMinute;
  }
  const [count, unit] =
    minutes < 60
      ? [minutes, "minute"]
      : minutes < 24 * 60
        ? [Math.floor(minutes / 60), "hour"]
        : [Math.floor(minutes / (24 * 60)), "day"];
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

/** A server that was not built by a release says "unknown". */
function build({ commit, builtAt }: AdminServer, now: Date): string {
  const day = dateText(builtAt ?? "", now);
  const known = commit && commit !== "unknown" ? commit : "";
  return [known, day].filter(Boolean).join(", ") || text.unknown;
}

function studio(studioVersion: string, serverVersion: string | undefined): string {
  const version = normalizeVersion(studioVersion);
  if (!version || !normalizeVersion(serverVersion)) {
    return orUnknown(version);
  }
  return fill(versionsMismatch(version, serverVersion) ? text.versionsDiffer : text.versionsMatch, {
    version,
  });
}

/** "S3" or "SQLite" */
export function kind(name: string | undefined): string {
  return name && Object.hasOwn(text.types, name)
    ? text.types[name as keyof typeof text.types]
    : orUnknown(name);
}

/** What the page shows, without the status, which has a dot. */
export function serverLines(
  server: AdminServer,
  {
    studioVersion,
    address,
    lastBackup,
    now,
  }: { studioVersion: string; address: string; lastBackup: string; now: Date },
): Record<ServerBox, ServerLine[]> {
  const { storage, email, database } = server;
  const label = text.lines;
  const local = storage.kind === "local";
  return {
    storage: [
      { label: label.type, value: kind(storage.kind) },
      ...(local
        ? []
        : [
            { label: label.address, value: orUnknown(storage.address), mono: true, private: true },
            { label: label.bucket, value: orUnknown(storage.bucket), mono: true, private: true },
            { label: label.accessKey, value: secret(storage.accessKeySet) },
          ]),
      {
        label: label.used,
        value:
          storage.usedBytes === undefined
            ? text.unknown
            : storage.usedBytes === 0
              ? text.empty
              : sizeText(storage.usedBytes),
      },
      { label: label.lastChecked, value: moment(storage.checkedAt, now, true) },
    ],
    email:
      email.status === "not_set_up"
        ? []
        : [
            {
              label: label.mailServer,
              value: email.host
                ? [email.host, email.port].filter(Boolean).join(":")
                : text.unknown,
              mono: true,
              private: true,
            },
            {
              label: label.encryption,
              value:
                email.encryption === "starttls" || email.encryption === "tls"
                  ? "TLS"
                  : email.encryption === "none"
                    ? text.noEncryption
                    : orUnknown(email.encryption),
            },
            { label: label.sender, value: orUnknown(email.from), private: true },
            { label: label.password, value: secret(email.passwordSet) },
            { label: label.lastSent, value: moment(email.lastSentAt, now) },
          ],
    server: [
      { label: label.version, value: orUnknown(server.version) },
      { label: label.build, value: build(server, now) },
      { label: label.studio, value: studio(studioVersion, server.version) },
      { label: label.address, value: address, mono: true, private: true },
      { label: label.runningFor, value: runningFor(server.startedAt, now) },
      { label: label.disk, value: usage(server.disk) },
      { label: label.memory, value: usage(server.memory) },
    ],
    database: [
      { label: label.type, value: kind(database.kind) },
      { label: label.size, value: database.sizeBytes ? sizeText(database.sizeBytes) : text.unknown },
      { label: label.lastBackup, value: lastBackup },
    ],
  };
}

/** The page as text, for asking for help. Nothing in it says whose server it is. */
export function detailsText(
  server: AdminServer,
  lines: Record<ServerBox, ServerLine[]>,
): string {
  const states = { storage: server.storage, email: server.email, database: server.database };
  const boxes = (Object.keys(text.boxes) as ServerBox[]).map((box) => {
    const shown = lines[box].filter((line) => !line.private);
    const state = box === "server" ? null : states[box];
    const code = state && "errorCode" in state && state.errorCode;
    const status = state && {
      label: text.lines.status,
      value: `${text.status[state.status]}${code ? ` (${code})` : ""}`,
    };
    return [
      text.boxes[box],
      ...[...(status ? [status] : []), ...shown].map(({ label, value }) => `  ${label}: ${value}`),
    ].join("\n");
  });
  return [text.detailsTitle, ...boxes].join("\n\n") + "\n";
}

/** For the `environment` part of `compose.yaml` of the server. */
export const EMAIL_LINES = `      PDM_SMTP_HOST: "smtp.acme.example"
      PDM_SMTP_PORT: "587"
      PDM_SMTP_FROM: "parametron@acme.example"
      PDM_SMTP_USERNAME: "parametron"
      # Also switch on the secret pdm_smtp_password in this file, at both "secrets".
      PDM_SMTP_PASSWORD_FILE: "/run/secrets/pdm_smtp_password"
`;
