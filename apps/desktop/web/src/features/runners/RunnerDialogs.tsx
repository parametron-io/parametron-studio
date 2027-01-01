import { useEffect, useId, useRef, useState, type FormEvent } from "react";

import { reportFrontendError } from "../../lib/diagnostics";
import { errorMessageOf } from "../../lib/errors";
import type { AuthConnectionRequest } from "../../lib/ipc";
import { errorCodeOf, reportNetworkError } from "../../lib/requestStatus";
import { defaultRunnerAddress } from "../../lib/runnerView";
import {
  runnerReconnect,
  runnerRemove,
  type Runner,
  type RunnerConnectResponse,
} from "../../lib/runners";
import { BusyLabel } from "../../shell/AuthCard";
import { Button, Dialog, ErrorMessage, catalogue } from "../../ui";
import { ActionButton } from "../admin/AdminParts";
import { fill } from "../admin/adminText";
import type { IssuedCommand } from "./RunnerConnect";
import { Command, CopyButton, StartFields, type StartValues } from "./RunnerParts";
import { checkAddress, fieldErrorOf } from "./runnerErrors";

const text = catalogue.runners;
const CLEAN_UP_COMMAND = "docker rm -f parametron-runner\ndocker volume rm parametron-runner";

interface RunnerDialogProps {
  connection: AuthConnectionRequest;
  runner: Runner;
  paused: boolean;
  onClose: () => void;
}

/** One request at a time. Its answer is dropped when the dialog is gone. */
function useRequest(component: string, fallback: string) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const activeRef = useRef(true);
  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
    };
  }, []);

  async function run<T>(
    request: () => Promise<T>,
    onDone: (answer: T) => void,
    onError?: (error: unknown) => boolean,
  ) {
    setBusy(true);
    setError(undefined);
    try {
      const answer = await request();
      if (activeRef.current) {
        onDone(answer);
      }
    } catch (problem: unknown) {
      if (!activeRef.current) {
        return;
      }
      setBusy(false);
      if (onError?.(problem)) {
        return;
      }
      setError(errorMessageOf(problem, fallback));
      reportNetworkError(problem);
      reportFrontendError(component, problem);
    }
  }
  return { busy, error, run };
}

export function RemoveRunnerDialog({
  connection,
  runner,
  paused,
  onClose,
  onRemoved,
}: RunnerDialogProps & { onRemoved: () => void }) {
  const { busy, error, run } = useRequest("runner-remove", text.removeFailed);
  const close = () => {
    if (!busy) {
      onClose();
    }
  };
  return (
    <Dialog
      open
      className="admin-dialog"
      closeButton={false}
      title={fill(text.removeTitle, { name: runner.name })}
      onClose={close}
      footer={
        <>
          <CopyButton command={CLEAN_UP_COMMAND} />
          <Button variant="secondary" data-dialog-focus disabled={busy} onClick={close}>
            {text.cancel}
          </Button>
          <ActionButton
            variant="danger"
            paused={paused}
            disabled={busy}
            onClick={() =>
              void run(
                () => runnerRemove({ connection, runnerId: runner.id }),
                onRemoved,
                (problem) => {
                  // Someone else removed it first.
                  const gone = errorCodeOf(problem) === "not_found";
                  if (gone) {
                    onRemoved();
                  }
                  return gone;
                },
              )
            }
          >
            {busy ? <BusyLabel>{text.removeRunner}</BusyLabel> : text.removeRunner}
          </ActionButton>
        </>
      }
    >
      <p>
        {text.removeText}
        {runner.currentJob && ` ${text.removeWorking}`}
      </p>
      <p>{text.removeCleanUp}</p>
      <Command label={text.cleanUpLabel}>{CLEAN_UP_COMMAND}</Command>
      {error && <ErrorMessage title={text.removeFailed} message={error} />}
    </Dialog>
  );
}

export function RenewRunnerDialog({
  connection,
  runner,
  issued,
  paused,
  onClose,
  onRenewed,
}: RunnerDialogProps & {
  issued: IssuedCommand | null;
  onRenewed: (response: RunnerConnectResponse, values: StartValues) => void;
}) {
  const formId = useId();
  const addressRef = useRef<HTMLInputElement>(null);
  const [values, setValues] = useState<StartValues>(() => ({
    address: issued?.address ?? defaultRunnerAddress(connection.baseUrl),
    // Until the runner connects with the new command, the server has the setting from before.
    allowCommands: issued && !runner.joinedAt ? issued.allowCommands : runner.allowsCommands,
  }));
  const [addressError, setAddressError] = useState<string>();
  const { busy, error, run } = useRequest("runner-reconnect", text.createFailed);
  const close = () => {
    if (!busy) {
      onClose();
    }
  };

  const refuse = (message: string) => {
    setAddressError(message);
    addressRef.current?.focus();
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (paused || busy) {
      return;
    }
    const found = checkAddress(values.address).address;
    if (found) {
      refuse(found);
      return;
    }
    void run(
      () =>
        runnerReconnect({
          connection,
          runnerId: runner.id,
          serverAddress: values.address.trim(),
          allowCommands: values.allowCommands,
        }),
      (response) => onRenewed(response, values),
      (problem) => {
        const refused = fieldErrorOf(problem)?.address;
        if (refused) {
          refuse(refused);
        }
        return Boolean(refused);
      },
    );
  };

  return (
    <Dialog
      open
      className="admin-dialog"
      closeButton={false}
      title={fill(text.renewTitle, { name: runner.name })}
      onClose={close}
      footer={
        <>
          <Button variant="secondary" data-dialog-focus disabled={busy} onClick={close}>
            {text.cancel}
          </Button>
          <ActionButton type="submit" form={formId} paused={paused} disabled={busy}>
            {busy ? <BusyLabel>{text.create}</BusyLabel> : text.create}
          </ActionButton>
        </>
      }
    >
      <form id={formId} className="runners-form" noValidate onSubmit={submit}>
        <p>{runner.joinedAt ? text.renewConnected : text.renewWaiting}</p>
        <StartFields
          values={values}
          addressError={addressError}
          paused={paused}
          addressRef={addressRef}
          onChange={(changed) => {
            setValues((previous) => ({ ...previous, ...changed }));
            if (changed.address !== undefined) {
              setAddressError(undefined);
            }
          }}
        />
        {error && <ErrorMessage title={text.createFailed} message={error} />}
      </form>
    </Dialog>
  );
}
