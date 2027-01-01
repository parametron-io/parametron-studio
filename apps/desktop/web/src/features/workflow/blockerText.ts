import { fill } from "../admin/adminText";
import { catalogue } from "../../ui/catalogue";

const text = catalogue.blockers;
const conflictText = catalogue.conflictReasons;

export interface Blocker {
  code: string;
  message?: string;
  details?: unknown;
}

type Details = Record<string, unknown>;

function recordOf(value: unknown): Details {
  return typeof value === "object" && value !== null ? (value as Details) : {};
}

function listOf(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** The different values of `key` in a list of objects. */
function valuesOf(list: unknown, key: string): string {
  const values = listOf(list)
    .map((item) => recordOf(item)[key])
    .filter((value) => (typeof value === "string" && value) || typeof value === "number");
  return [...new Set(values)].join(", ");
}

/** `named` with the values in it, or `plain` when the server did not send them. */
function named(plain: string, withValues: string, key: string, values: string): string {
  return values ? fill(withValues, { [key]: values }) : plain;
}

function counted(value: unknown, one: string, many: string): string {
  if (typeof value !== "number" || value <= 0) {
    return "";
  }
  return value === 1 ? one : fill(many, { count: String(value) });
}

function issueNumbers(list: unknown): string {
  return valuesOf(list, "number").replace(/\d+/g, "#$&");
}

function guardText(guard: unknown, details: Details): string {
  switch (guard) {
    case "locks_empty":
      return named(text.checkedOut, text.checkedOutBy, "names", valuesOf(details.locks, "ownerUsername"));
    case "ci_passed":
      return text.checksMissing;
    case "metadata_required":
      return named(
        text.fieldsMissing,
        text.fieldsMissingNames,
        "names",
        listOf(details.missingFields).join(", "),
      );
    case "blocking-issues-closed":
      return named(text.issuesOpen, text.issuesOpenNumbers, "numbers", issueNumbers(details.blockingIssues));
    case "sub-issues-completed":
      return named(
        text.subIssuesOpen,
        text.subIssuesOpenNumbers,
        "numbers",
        issueNumbers(details.openSubIssues),
      );
    default:
      return text.ruleNotMet;
  }
}

/** The sentence for a reason that Studio knows, or null. */
export function knownBlockerText({ code, details: raw }: Blocker): string | null {
  const details = recordOf(raw);
  switch (code) {
    case "project_archived":
      return text.projectArchived;
    case "repository_archived":
      return text.repositoryArchived;
    case "repository_read_only":
      return text.repositoryReadOnly;
    case "forbidden":
      return text.forbidden;
    case "branch_not_found":
      return typeof details.branch === "string"
        ? fill(details.role === "target" ? text.targetMissing : text.sourceMissing, {
            branch: details.branch,
          })
        : null;
    case "branch_in_use":
      return text.branchInUse;
    case "merge_in_progress":
      return text.mergeRunning;
    case "changes_requested_blocked":
      return named(
        text.changesRequested,
        text.changesRequestedBy,
        "names",
        valuesOf(details.blockers, "reviewerUsername"),
      );
    case "approval_required":
      return [
        counted(details.missing, text.oneApprovalMissing, text.manyApprovalsMissing) ||
          text.approvalsMissing,
        counted(details.staleApprovals, text.oneStale, text.manyStale),
        counted(details.ineligibleApprovals, text.oneIneligible, text.manyIneligible),
      ]
        .filter(Boolean)
        .join(" ");
    case "workflow_guard_failed": {
      const failed = listOf(details.failedGuards);
      // The server explains only the first rule.
      const others = failed.filter((guard) => guard !== details.guard);
      return [
        ...new Set([
          guardText(details.guard, recordOf(details.details)),
          ...others.map((guard) => guardText(guard, {})),
        ]),
      ].join(" ");
    }
    case "merge_conflict":
      return valuesOf(details.conflicts, "reason") === "no_merge_base"
        ? text.noCommonStart
        : named(text.conflicts, text.conflictsIn, "paths", valuesOf(details.conflicts, "path"));
    default:
      return null;
  }
}

export function conflictReasonText(reason: string): string {
  switch (reason) {
    case "both_modified":
    case "both_modified_text":
    case "binary_conflict":
      return conflictText.bothChanged;
    case "add_add":
      return conflictText.bothAdded;
    case "delete_modify":
      return conflictText.deletedAndChanged;
    case "no_merge_base":
      return conflictText.noCommonStart;
    default:
      return conflictText.other;
  }
}
