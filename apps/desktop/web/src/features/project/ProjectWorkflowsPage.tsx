/* eslint-disable react-hooks/set-state-in-effect -- workflow settings effects synchronize async PDM responses into form state. */
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { reportFrontendError } from "../../lib/diagnostics";
import { errorMessageOf } from "../../lib/errors";
import type { AuthConnectionRequest } from "../../lib/ipc";
import {
  getApprovalSettings,
  listProjectTeams,
  updateApprovalSettings,
  type ApprovalSettingsPRSummaryIpc,
  type EffectiveApprovalPolicyIpc,
  type ProjectTeamIpc,
} from "../../lib/projectSettings";
import { reportNetworkError, reportSessionError } from "../../lib/requestStatus";
import { Button, EmptyState, ErrorMessage, Select, catalogue } from "../../ui";
import "./project-workflows.css";

interface WorkflowErrorView {
  code: string;
  message: string;
}

function errorCodeOf(error: unknown): string {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string") return code;
  }
  return "unknown";
}

function isForbidden(error: unknown): boolean {
  return errorCodeOf(error) === "forbidden";
}

function describeWorkflowError(error: unknown, fallback: string): WorkflowErrorView {
  reportFrontendError("project-workflows", error);
  reportNetworkError(error);
  reportSessionError(error);
  const code = errorCodeOf(error);
  let message = errorMessageOf(error, fallback);
  switch (code) {
    case "forbidden":
      message = catalogue.project.workflowsForbiddenDescription;
      break;
    case "invalid_team":
      message = "Choose an existing project team.";
      break;
    case "invalid_needed":
      message = "Approvals needed must be 0, 1, 2, or 3.";
      break;
    case "invalid_policy":
      message = message || "PDM rejected the approval policy change.";
      break;
    case "project_archived":
      message = "This project is archived; approval settings cannot be changed.";
      break;
    case "project_not_found":
    case "not_found":
      message = "The project was not found.";
      break;
    case "unauthorized":
    case "authentication_required":
    case "session_expired":
      message = "Your PDM session is not valid. Sign in again to continue.";
      break;
    default:
      break;
  }
  return { code, message };
}

export interface ProjectWorkflowsPageProps {
  connection: AuthConnectionRequest;
  authenticated: boolean;
  online?: boolean;
  projectSlug: string;
  projectName?: string;
  currentUsername?: string;
}

export function ProjectWorkflowsPage({
  connection,
  authenticated,
  online = true,
  projectSlug,
  projectName,
  currentUsername,
}: ProjectWorkflowsPageProps) {
  const identity = `${connection.baseUrl}|${currentUsername ?? ""}`;
  const [teams, setTeams] = useState<ProjectTeamIpc[]>([]);
  const [settings, setSettings] = useState<EffectiveApprovalPolicyIpc | null>(null);
  const [team, setTeam] = useState("");
  const [needed, setNeeded] = useState("1");
  const [askAgain, setAskAgain] = useState(true);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<WorkflowErrorView | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<WorkflowErrorView | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [prSummary, setPrSummary] = useState<ApprovalSettingsPRSummaryIpc | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const mountedRef = useRef(true);
  const authRef = useRef(authenticated);
  const onlineRef = useRef(online);
  const identityRef = useRef(identity);
  const connectionRef = useRef(connection);
  const submittingRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  useLayoutEffect(() => {
    authRef.current = authenticated;
  }, [authenticated]);
  useLayoutEffect(() => {
    onlineRef.current = online;
  }, [online]);
  useLayoutEffect(() => {
    identityRef.current = identity;
  }, [identity]);
  useLayoutEffect(() => {
    connectionRef.current = connection;
  }, [connection]);

  const isCurrent = (capturedIdentity: string, capturedBaseUrl: string): boolean =>
    mountedRef.current &&
    authRef.current &&
    identityRef.current === capturedIdentity &&
    connectionRef.current.baseUrl === capturedBaseUrl;

  useEffect(() => {
    if (!authenticated || !projectSlug) {
      setTeams([]);
      setSettings(null);
      setLoading(false);
      setLoadError(null);
      setForbidden(false);
      return;
    }
    if (!online) {
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setLoadError(null);
    setForbidden(false);
    Promise.all([
      listProjectTeams({ connection, project: projectSlug }),
      getApprovalSettings({ connection, project: projectSlug }),
    ])
      .then(([teamsResponse, approval]) => {
        if (!active) return;
        const nextTeams = [...teamsResponse.teams].sort(
          (left, right) => left.slug.localeCompare(right.slug) || left.name.localeCompare(right.name),
        );
        setTeams(nextTeams);
        setSettings(approval);
        setTeam(
          approval.team && nextTeams.some((item) => item.slug === approval.team)
            ? approval.team
            : (nextTeams[0]?.slug ?? ""),
        );
        setNeeded(String(approval.needed));
        setAskAgain(approval.askAgain);
        setLoading(false);
        setLoadError(null);
        setFieldError(null);
      })
      .catch((loadFailure: unknown) => {
        if (!active) return;
        reportNetworkError(loadFailure);
        reportSessionError(loadFailure);
        reportFrontendError("project-workflows", loadFailure);
        setLoading(false);
        if (isForbidden(loadFailure)) {
          setForbidden(true);
          setLoadError(null);
        } else {
          setLoadError(describeWorkflowError(loadFailure, catalogue.project.workflowsLoadFailed));
        }
      });
    return () => {
      active = false;
    };
  }, [authenticated, online, connection, projectSlug, reloadNonce]);

  const submit = async (event?: { preventDefault: () => void }) => {
    event?.preventDefault();
    if (submittingRef.current || saving || !online || !authenticated || forbidden || settings === null) {
      return;
    }
    if (!team) {
      setFieldError(catalogue.project.whoReviewsRequired);
      return;
    }
    setFieldError(null);
    setSaveError(null);
    setPrSummary(null);
    const capturedConnection = connection;
    const capturedIdentity = identityRef.current;
    const capturedBase = capturedConnection.baseUrl;
    const value = Number(needed);
    submittingRef.current = true;
    setSaving(true);
    try {
      const response = await updateApprovalSettings({
        connection: capturedConnection,
        project: projectSlug,
        team,
        needed: value,
        askAgain,
      });
      if (!isCurrent(capturedIdentity, capturedBase)) return;
      setPrSummary({
        number: response.number || response.pullRequestNumber,
        pullRequestNumber: response.pullRequestNumber || response.number,
        branch: response.branch || response.pullRequestBranch,
        pullRequestBranch: response.pullRequestBranch || response.branch,
        targetBranch: response.targetBranch,
        state: response.state,
        title: response.title,
        repoId: response.repoId,
        commitSha: response.commitSha,
        created: response.created,
        updated: response.updated,
      });
    } catch (saveFailure: unknown) {
      if (!isCurrent(capturedIdentity, capturedBase)) return;
      setSaveError(describeWorkflowError(saveFailure, catalogue.project.workflowsSaveFailed));
    } finally {
      submittingRef.current = false;
      if (isCurrent(capturedIdentity, capturedBase)) setSaving(false);
    }
  };

  if (!authenticated) {
    return (
      <section className="project-workflows-page" aria-label={catalogue.project.workflowsTitle}>
        <EmptyState title={catalogue.project.signedOutTitle} />
      </section>
    );
  }

  if (forbidden) {
    return (
      <section className="project-workflows-page" aria-label={catalogue.project.workflowsTitle}>
        <EmptyState
          title={catalogue.project.workflowsForbiddenTitle}
          description={catalogue.project.workflowsForbiddenDescription}
        />
      </section>
    );
  }

  const loaded = settings !== null;
  return (
    <section className="project-workflows-page" aria-label={catalogue.project.workflowsTitle}>
      <div className="project-workflows-header">
        <div>
          <h2 className="studio-section-title">{catalogue.project.workflowsTitle}</h2>
          <p className="studio-lead">{catalogue.project.workflowsIntro}</p>
        </div>
      </div>

      {!online && (
        <p className="project-workflows-offline" role="status">
          {loaded ? catalogue.project.workflowsOfflineNotice : catalogue.project.workflowsOfflineInitial}
        </p>
      )}
      {loading && (
        <p className="studio-status" role="status">
          {catalogue.project.workflowsLoading}
        </p>
      )}
      {!online && !loaded && !loading && null}
      {!loading && loadError && (
        <>
          <ErrorMessage title={catalogue.project.workflowsLoadFailed} message={loadError.message} />
          <div className="project-workflows-actions">
            <Button variant="secondary" onClick={() => setReloadNonce((value) => value + 1)}>
              {catalogue.project.workflowsRetry}
            </Button>
          </div>
        </>
      )}

      {!loading && loaded && (
        <>
          {prSummary && (
            <section
              className="project-workflows-pr-summary"
              role="status"
              aria-label="PDM .parametron settings pull request"
            >
              <h3>
                {prSummary.created || !prSummary.updated
                  ? catalogue.project.workflowsSavedOpened
                  : catalogue.project.workflowsSavedUpdated}
              </h3>
              <p>
                Pull request #{prSummary.number} · {prSummary.state} · branch{" "}
                <span className="studio-mono">{prSummary.branch}</span>
              </p>
              <p className="studio-muted">
                {catalogue.project.workflowsSavedTarget}:{" "}
                <span className="studio-mono">{prSummary.targetBranch}</span>
                {prSummary.title ? ` · ${prSummary.title}` : ""}
              </p>
            </section>
          )}
          {saveError && <ErrorMessage title={saveError.code} message={saveError.message} />}
          <form
            className="project-workflows-form"
            onSubmit={(event) => void submit(event)}
            onKeyDown={(event) => {
              if (
                event.key === "Enter" &&
                (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement)
              ) {
                event.preventDefault();
                void submit();
              }
            }}
          >
            <Select
              label={catalogue.project.whoReviews}
              value={team}
              disabled={saving || !online}
              error={fieldError ?? undefined}
              hint={catalogue.project.whoReviewsHint}
              options={teams.map((item) => ({ value: item.slug, label: item.name }))}
              onChange={(event) => setTeam(event.target.value)}
            />
            <Select
              label={catalogue.project.approvalsNeeded}
              value={needed}
              disabled={saving || !online}
              hint={catalogue.project.approvalsNeededHint}
              options={[
                { value: "0", label: "0" },
                { value: "1", label: "1" },
                { value: "2", label: "2" },
                { value: "3", label: "3" },
              ]}
              onChange={(event) => setNeeded(event.target.value)}
            />
            <label className="studio-checkbox project-workflows-toggle">
              <input
                type="checkbox"
                checked={askAgain}
                disabled={saving || !online}
                onChange={(event) => setAskAgain(event.target.checked)}
              />
              <span>{catalogue.project.askAgain}</span>
            </label>
            <p className="studio-muted project-workflows-hint">{catalogue.project.askAgainHint}</p>
            <div className="project-workflows-actions">
              <Button type="submit" disabled={saving || !online}>
                {saving
                  ? catalogue.project.savingApprovalSettings
                  : catalogue.project.saveApprovalSettings}
              </Button>
            </div>
          </form>
          {settings?.defaulted && (
            <p className="studio-muted">
              PDM currently reports defaulted approval settings
              {settings.reason ? ` (${settings.reason})` : ""}.
            </p>
          )}
          {projectName && (
            <p className="studio-muted">
              Project: <span className="studio-mono">{projectSlug}</span> ({projectName})
            </p>
          )}
        </>
      )}
    </section>
  );
}
