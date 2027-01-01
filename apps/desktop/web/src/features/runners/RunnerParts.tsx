import { useId, type Ref } from "react";

import { reportFrontendError } from "../../lib/diagnostics";
import { webHost, type RunnerStatus } from "../../lib/runnerView";
import { showToast } from "../../lib/toast";
import { Button, Input, catalogue } from "../../ui";

const text = catalogue.runners;

const DOTS: Record<RunnerStatus, string> = {
  ready: "",
  working: "",
  waiting: "admin-dot-open",
  checking: "admin-dot-open",
  unknown: "admin-dot-open",
  update_needed: "admin-dot-warn",
  offline: "admin-dot-bad",
  freecad_problem: "admin-dot-bad",
  storage_problem: "admin-dot-bad",
};

export function StatusText({ status }: { status: RunnerStatus }) {
  return (
    <span className="admin-status">
      <i className={`admin-dot ${DOTS[status]}`} aria-hidden="true" />
      {text.status[status]}
    </span>
  );
}

export function Command({ label, children }: { label: string; children: string }) {
  return (
    <pre className="runners-command" tabIndex={0} role="group" aria-label={label}>
      {children}
    </pre>
  );
}

export function CopyButton({ command, primary = false }: { command: string; primary?: boolean }) {
  return (
    <Button
      variant={primary ? "primary" : "secondary"}
      onClick={() => {
        void navigator.clipboard.writeText(command).then(
          () => showToast(text.commandCopied),
          (error: unknown) => reportFrontendError("runner-copy", error),
        );
      }}
    >
      {text.copyCommand}
    </Button>
  );
}

export interface StartValues {
  address: string;
  allowCommands: boolean;
}

/** Address and permission of a runner, asked for each command. */
export function StartFields({
  values,
  addressError,
  paused,
  addressRef,
  onChange,
}: {
  values: StartValues;
  addressError?: string;
  paused: boolean;
  addressRef?: Ref<HTMLInputElement>;
  onChange: (values: Partial<StartValues>) => void;
}) {
  const host = webHost(values.address);
  const commandsHintId = useId();
  return (
    <>
      <Input
        ref={addressRef}
        label={text.address}
        hint={addressError ? undefined : text.addressHint}
        error={addressError}
        value={values.address}
        readOnly={paused}
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => onChange({ address: event.target.value })}
      />
      {host && !host.encrypted && !addressError && (
        <div className="admin-note admin-note-warn" role="status">
          {text.notEncrypted}
        </div>
      )}
      <label className="admin-check">
        <input
          type="checkbox"
          checked={values.allowCommands}
          aria-disabled={paused || undefined}
          aria-label={text.commands}
          aria-describedby={commandsHintId}
          onChange={(event) => {
            if (!paused) {
              onChange({ allowCommands: event.target.checked });
            }
          }}
        />
        <span>
          {text.commands}
          <span className="admin-hint" id={commandsHintId}>
            {text.commandsHint}
          </span>
        </span>
      </label>
      {values.allowCommands && (
        <div className="admin-note admin-note-warn" role="status">
          {text.commandsWarning}
        </div>
      )}
    </>
  );
}
