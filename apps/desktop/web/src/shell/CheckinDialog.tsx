import { useEffect, useRef, useState, type FormEvent } from "react";

import {
  CHECKIN_MESSAGE_MAX_LENGTH,
  checkinMessageForSubmit,
  checkinMessageLength,
  normalizeCheckinMessageInput,
} from "../lib/checkinMessage";
import type { WorkspaceChangeIpc } from "../lib/workspace";
import { limitTitleOf } from "../lib/limits";
import { Button, Dialog, ErrorMessage, catalogue } from "../ui";

export interface CheckinDialogError {
  code: string;
  message: string;
}

export interface CheckinDialogProps {
  branch: string;
  baseCommitSha: string;
  /** `null` while the working files are being checked. */
  changes: WorkspaceChangeIpc[] | null;
  busy: boolean;
  online: boolean;
  error: CheckinDialogError | null;
  onClose: () => void;
  onSubmit: (message: string | undefined) => Promise<void>;
}

export function CheckinDialog({
  branch,
  baseCommitSha,
  changes,
  busy,
  online,
  error,
  onClose,
  onSubmit,
}: CheckinDialogProps) {
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const mountedRef = useRef(true);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    mountedRef.current = true;
    textareaRef.current?.focus();
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (submittingRef.current || busy || !online) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      await onSubmit(checkinMessageForSubmit(message));
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) setSubmitting(false);
    }
  };

  const disabled = busy || submitting || !online;
  const length = checkinMessageLength(message);

  return (
    <Dialog
      open
      title={catalogue.workspace.checkinTitle}
      onClose={() => {
        if (!disabled) onClose();
      }}
      footer={
        <>
          <Button variant="secondary" disabled={disabled} onClick={onClose}>
            {catalogue.workspace.cancel}
          </Button>
          <Button type="submit" disabled={disabled} onClick={() => void submit()}>
            {busy || submitting ? catalogue.workspace.checkinRunning : catalogue.workspace.checkin}
          </Button>
        </>
      }
    >
      <form className="studio-new-project-form workspace-checkin-form" onSubmit={(event) => void submit(event)}>
        <p className="studio-muted">
          {catalogue.workspace.checkinIntro} <span className="studio-mono">{branch}</span> @{" "}
          <span className="studio-mono">{baseCommitSha || "unborn"}</span>
        </p>
        {!changes && (
          <p className="studio-muted" role="status">
            {catalogue.workspace.checkingFiles}
          </p>
        )}
        {changes && changes.length > 0 && (
          <ul className="workspace-change-summary" aria-label={catalogue.workspace.checkinChangedFiles}>
            {changes.map((change) => (
              <li key={`${change.action}:${change.path}`}>
                <span className="workspace-badge">{change.action}</span>
                <span className="workspace-file-path">{change.path}</span>
              </li>
            ))}
          </ul>
        )}
        <label className="workspace-field workspace-field-wide">
          <span>{catalogue.workspace.checkinMessageLabel}</span>
          <textarea
            ref={textareaRef}
            aria-label={catalogue.workspace.checkinMessageLabel}
            rows={5}
            maxLength={CHECKIN_MESSAGE_MAX_LENGTH}
            value={message}
            placeholder={catalogue.workspace.checkinMessagePlaceholder}
            disabled={disabled}
            onChange={(event) => setMessage(normalizeCheckinMessageInput(event.target.value))}
          />
        </label>
        <p className="workspace-checkin-hint">
          {catalogue.workspace.checkinMessageHint}{" "}
          <span className="workspace-mono">
            {length} / {CHECKIN_MESSAGE_MAX_LENGTH}
          </span>
        </p>
        {error && <ErrorMessage title={limitTitleOf(error.code) ?? error.code} message={error.message} />}
      </form>
    </Dialog>
  );
}
