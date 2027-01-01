import { useId, useRef, useState, type FormEvent } from "react";

import { adminTaskSchedule, type AdminTask, type TaskSchedule } from "../../lib/adminTasks";
import type { AuthConnectionRequest } from "../../lib/ipc";
import { sizeText } from "../../lib/limits";
import { Button, Dialog, ErrorNote, Input, Select, catalogue } from "../../ui";
import { ActionButton } from "../admin/AdminParts";
import { fill } from "../admin/adminText";
import { useRequest } from "../admin/useRequest";
import { Check } from "../users/UserParts";
import { keepChoices, taskProblemText, timeOf, type TaskId } from "./taskText";

const text = catalogue.tasks;

/** When a task runs by itself. What is typed stays while the page refreshes. */
export function ScheduleDialog({
  connection,
  task,
  schedule,
  timeZone,
  paused,
  onClose,
  onSaved,
}: {
  connection: AuthConnectionRequest;
  task: AdminTask & { id: TaskId };
  /** As it was when the dialog opened. */
  schedule: TaskSchedule;
  timeZone: string;
  paused: boolean;
  onClose: () => void;
  onSaved: (task: AdminTask) => void;
}) {
  const { busy, error, run } = useRequest("admin-task-schedule", taskProblemText);
  const formId = useId();
  const timeRef = useRef<HTMLInputElement>(null);
  // Who opens this while it is off wants to turn it on.
  const [on, setOn] = useState(true);
  const [every, setEvery] = useState(schedule.every === "sunday" ? "sunday" : "day");
  const [at, setAt] = useState(schedule.at);
  const [keep, setKeep] = useState(schedule.keep);
  const [timeError, setTimeError] = useState<string>();
  const size = task.lastRun?.sizeBytes;

  const close = () => {
    if (!busy) {
      onClose();
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (paused || busy) {
      return;
    }
    const time = timeOf(at);
    if (on && time === null) {
      setTimeError(text.timeInvalid);
      timeRef.current?.focus();
      return;
    }
    const wanted: TaskSchedule = {
      every: !on ? "never" : every === "sunday" ? "sunday" : "day",
      at: time ?? schedule.at,
      ...(keep === undefined ? {} : { keep }),
    };
    void run(
      text.saveFailed,
      () => adminTaskSchedule({ connection, task: task.id, schedule: wanted }),
      onSaved,
    );
  };

  return (
    <Dialog
      open
      className="admin-dialog"
      closeButton={false}
      title={text.names[task.id]}
      onClose={close}
      footer={
        <>
          <Button variant="secondary" disabled={busy} onClick={close}>
            {text.cancel}
          </Button>
          <ActionButton type="submit" form={formId} paused={paused} disabled={busy}>
            {text.save}
          </ActionButton>
        </>
      }
    >
      <p className="admin-muted">{text.descriptions[task.id]}</p>
      <form id={formId} className="tasks-form" noValidate onSubmit={submit}>
        <Check label={text.byItself} checked={on} onChange={setOn} />
        {on ? (
          <>
            <Select
              label={text.howOften}
              value={every}
              options={[
                { value: "day", label: text.everyDay },
                { value: "sunday", label: text.everySunday },
              ]}
              onChange={(event) => setEvery(event.target.value)}
            />
            <Input
              ref={timeRef}
              label={text.time}
              type="time"
              value={at}
              hint={fill(text.timeHint, { zone: timeZone })}
              error={timeError}
              onChange={(event) => {
                setAt(event.target.value);
                setTimeError(undefined);
              }}
            />
            {keep !== undefined && schedule.keep !== undefined && (
              <Select
                label={text.keep}
                value={String(keep)}
                options={keepChoices(schedule.keep).map((value) => ({
                  value: String(value),
                  label:
                    value === 1 ? text.lastBackup : fill(text.lastBackups, { count: String(value) }),
                }))}
                hint={
                  size === undefined
                    ? text.keepHint
                    : fill(text.keepHintSize, { size: sizeText(size) })
                }
                onChange={(event) => setKeep(Number(event.target.value))}
              />
            )}
          </>
        ) : (
          <div className="admin-note admin-note-warn">{text.onlyByHand}</div>
        )}
      </form>
      {error && <ErrorNote error={error} />}
    </Dialog>
  );
}
