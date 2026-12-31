import { useId, type MouseEvent, type ReactNode, type Ref } from "react";

import { reportFrontendError } from "../../lib/diagnostics";
import { webHost, type RunnerStatus } from "../../lib/runnerView";
import { showToast } from "../../lib/toast";
import { Button, Input, catalogue, type ButtonProps } from "../../ui";
import { PAUSED_ID } from "./runnerText";

const text = catalogue.runners;

/** While paused it keeps the focus, does nothing, and says why. */
export function ActionButton({ paused, onClick, ...props }: ButtonProps & { paused: boolean }) {
  return (
    <Button
      {...props}
      {...(paused
        ? { "aria-disabled": true, "aria-describedby": PAUSED_ID, title: text.noConnection }
        : {})}
      onClick={(event: MouseEvent<HTMLButtonElement>) => {
        if (paused) {
          event.preventDefault();
        } else {
          onClick?.(event);
        }
      }}
    />
  );
}

export function LinkButton({
  children,
  paused = false,
  onClick,
}: {
  children: ReactNode;
  paused?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="runners-link"
      {...(paused
        ? { "aria-disabled": true, "aria-describedby": PAUSED_ID, title: text.noConnection }
        : {})}
      onClick={paused ? undefined : onClick}
    >
      {children}
    </button>
  );
}

const DOTS: Record<RunnerStatus, string> = {
  ready: "",
  working: "",
  waiting: "runners-dot-open",
  checking: "runners-dot-open",
  unknown: "runners-dot-open",
  update_needed: "runners-dot-warn",
  offline: "runners-dot-bad",
  freecad_problem: "runners-dot-bad",
  storage_problem: "runners-dot-bad",
};

export function StatusText({ status }: { status: RunnerStatus }) {
  return (
    <span className="runners-status">
      <i className={`runners-dot ${DOTS[status]}`} aria-hidden="true" />
      {text.status[status]}
    </span>
  );
}

export function Box({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className="runners-box" aria-labelledby={id}>
      <header>
        <h2 id={id}>{title}</h2>
        {action}
      </header>
      <div className="runners-box-body">{children}</div>
    </section>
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
        <div className="runners-note runners-note-warn" role="status">
          {text.notEncrypted}
        </div>
      )}
      <label className="runners-check">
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
          <span className="runners-hint" id={commandsHintId}>
            {text.commandsHint}
          </span>
        </span>
      </label>
      {values.allowCommands && (
        <div className="runners-note runners-note-warn" role="status">
          {text.commandsWarning}
        </div>
      )}
    </>
  );
}
