import { useEffect, useRef, useState, type FormEvent } from "react";

import type { BrowseBranch } from "../lib/browse";
import { reportFrontendError } from "../lib/diagnostics";
import { errorMessageOf } from "../lib/errors";
import type { AuthConnectionRequest } from "../lib/ipc";
import { errorCodeOf, isNetworkError, reportSessionError } from "../lib/requestStatus";
import { workspaceCheckoutRepository, type WorkspaceCheckoutResponse } from "../lib/workspace";
import { Button, Dialog, ErrorMessage, Input, Select, catalogue } from "../ui";

export interface RepoCheckoutDialogProps {
  connection: AuthConnectionRequest;
  workspaceFolder: string;
  projectSlug: string;
  repoSlug: string;
  repoId: number;
  defaultBranch: string;
  /** The branch that was checked out last in this folder. */
  lastBranch?: string;
  branches: BrowseBranch[];
  branchesLoading: boolean;
  branchesError: string | null;
  online: boolean;
  sessionKey: string;
  lockHolder?: string;
  lockExpiresAt?: string;
  onRetryBranches: () => void;
  onClose: () => void;
  onCheckedOut: (response: WorkspaceCheckoutResponse, branch: string, sessionKey: string) => void;
}

export function RepoCheckoutDialog({
  connection,
  workspaceFolder,
  projectSlug,
  repoSlug,
  repoId,
  defaultBranch,
  lastBranch,
  branches,
  branchesLoading,
  branchesError,
  online,
  sessionKey,
  lockHolder,
  lockExpiresAt,
  onRetryBranches,
  onClose,
  onCheckedOut,
}: RepoCheckoutDialogProps) {
  const [mode, setMode] = useState<"existing" | "new">("existing");
  const [chosenBranch, setChosenBranch] = useState(lastBranch || defaultBranch);
  // The last branch may be gone from the server.
  const selectedBranch =
    branches.length === 0 || branches.some((item) => item.name === chosenBranch) ? chosenBranch : defaultBranch;
  const [newBranch, setNewBranch] = useState("");
  const [branchError, setBranchError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submittingRef = useRef(false);
  const mountedRef = useRef(true);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    mountedRef.current = true;
    formRef.current?.querySelector<HTMLInputElement>("input[type='radio']")?.focus();
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const close = () => {
    if (!submittingRef.current) onClose();
  };

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (submittingRef.current) return;
    setBranchError(null);
    setFormError(null);
    const branch = (mode === "new" ? newBranch : selectedBranch).trim();
    if (!branch) {
      setBranchError(catalogue.workspace.branchRequired);
      return;
    }
    if (mode === "existing" && branches.length > 0 && !branches.some((item) => item.name === branch)) {
      setBranchError(catalogue.workspace.branchRequired);
      return;
    }
    submittingRef.current = true;
    setBusy(true);
    const capturedConnection = connection;
    const capturedSessionKey = sessionKey;
    try {
      const response = await workspaceCheckoutRepository({
        connection: capturedConnection,
        workspaceFolder,
        projectSlug,
        repoSlug,
        repoId,
        branch,
        createBranch: mode === "new",
      });
      if (!mountedRef.current) return;
      onCheckedOut(response, response.metadata.branch || branch, capturedSessionKey);
    } catch (error: unknown) {
      if (!mountedRef.current) return;
      reportFrontendError("checkout", error);
      reportSessionError(error);
      const code = errorCodeOf(error);
      const backendMessage = errorMessageOf(error, "");
      if (code === "branch_exists") {
        setBranchError(catalogue.workspace.branchExists);
      } else if (code === "invalid_branch_name" || code === "invalid_branch_start") {
        setBranchError(backendMessage || catalogue.workspace.invalidBranch);
      } else if (code === "lock_conflict") {
        const expiry = lockExpiresAt ?? "";
        setFormError(
          lockHolder
            ? `${lockHolder} ${catalogue.workspace.lockConflictWithHolder}${expiry ? ` ${expiry}` : ""}`
            : backendMessage || catalogue.workspace.lockConflict,
        );
      } else if (isNetworkError(error)) {
        setFormError(catalogue.workspace.offlineNotice);
      } else if (code === "forbidden") {
        setFormError(
          backendMessage
            ? `You cannot check out this repository. ${backendMessage}`
            : "You do not have permission to check out this repository.",
        );
      } else {
        setFormError(backendMessage || "The repository could not be checked out.");
      }
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  };

  const branchOptions =
    branches.length > 0
      ? branches.map((branch) => ({ value: branch.name, label: branch.name }))
      : selectedBranch
        ? [{ value: selectedBranch, label: selectedBranch }]
        : [];

  return (
    <Dialog
      open
      title={catalogue.workspace.checkoutTitle}
      onClose={close}
      footer={
        <>
          <Button variant="secondary" disabled={busy} onClick={close}>
            {catalogue.workspace.cancel}
          </Button>
          <Button disabled={busy || !online} onClick={() => void submit()}>
            {busy ? catalogue.workspace.checkingOut : catalogue.workspace.checkOut}
          </Button>
        </>
      }
    >
      <form
        ref={formRef}
        className="studio-new-project-form"
        onSubmit={(event) => void submit(event)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
            event.preventDefault();
            void submit();
          }
        }}
      >
        <p className="studio-muted">
          {catalogue.workspace.checkoutIntro} <span className="studio-mono">{projectSlug}/{repoSlug}</span>
        </p>
        <fieldset className="workspace-branch-modes">
          <legend className="ui-field-label">{catalogue.workspace.branchModeLabel}</legend>
          <label className="studio-checkbox">
            <input
              type="radio"
              name="checkout-branch-mode"
              checked={mode === "existing"}
              onChange={() => setMode("existing")}
            />
            {catalogue.workspace.existingBranch}
          </label>
          <label className="studio-checkbox">
            <input
              type="radio"
              name="checkout-branch-mode"
              checked={mode === "new"}
              onChange={() => setMode("new")}
            />
            {catalogue.workspace.newBranch}
          </label>
        </fieldset>
        {mode === "existing" ? (
          <>
            {branchesLoading && (
              <p className="studio-status" role="status">
                {catalogue.workspace.branchesLoading}
              </p>
            )}
            {branchesError && (
              <div className="workspace-branch-error">
                <ErrorMessage message={branchesError} title={catalogue.workspace.branchesError} />
                <Button variant="secondary" disabled={branchesLoading} onClick={onRetryBranches}>
                  {catalogue.workspace.refresh}
                </Button>
              </div>
            )}
            <Select
              label={catalogue.workspace.branchSelectLabel}
              value={selectedBranch}
              error={branchError ?? undefined}
              disabled={busy || branchesLoading}
              options={branchOptions}
              onChange={(event) => setChosenBranch(event.target.value)}
            />
          </>
        ) : (
          <Input
            label={catalogue.workspace.newBranchLabel}
            value={newBranch}
            error={branchError ?? undefined}
            placeholder={catalogue.workspace.newBranchPlaceholder}
            disabled={busy}
            onChange={(event) => setNewBranch(event.target.value)}
          />
        )}
        {formError && <ErrorMessage message={formError} />}
      </form>
    </Dialog>
  );
}
