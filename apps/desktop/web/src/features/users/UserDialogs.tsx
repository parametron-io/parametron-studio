import { Fragment, useState } from "react";

import {
  adminUserDeactivate,
  adminUserPasswordSet,
  adminUserRelease,
  type AdminUser,
  type AdminUserDetail,
  type CheckedOut,
  type EmailResult,
  type UserOptions,
} from "../../lib/adminUsers";
import type { AuthConnectionRequest } from "../../lib/ipc";
import { BusyLabel } from "../../shell/AuthCard";
import { Button, Dialog, ErrorNote, catalogue } from "../../ui";
import { ActionButton } from "../admin/AdminParts";
import { fill, inSentence } from "../admin/adminText";
import { useRequest } from "../admin/useRequest";
import { Check, EmailCheck, Secret } from "./UserParts";
import { problemText, timeText } from "./userText";

const text = catalogue.users;

interface UserDialogProps {
  connection: AuthConnectionRequest;
  user: AdminUser;
  paused: boolean;
  onClose: () => void;
}

/** "a", "a and b", "a, b and c" in bold. */
function Names({ names }: { names: string[] }) {
  return names.map((name, index) => (
    <Fragment key={name}>
      {index > 0 && (index === names.length - 1 ? text.deactivateHas.and : ", ")}
      <b>{name}</b>
    </Fragment>
  ));
}

export function DeactivateDialog({
  connection,
  user,
  paused,
  checkedOut,
  onClose,
  onDone,
}: UserDialogProps & { checkedOut: CheckedOut[]; onDone: () => void }) {
  const [release, setRelease] = useState(true);
  const { busy, error, run } = useRequest("user-deactivate", problemText);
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
      title={fill(text.deactivateTitle, { name: user.username })}
      onClose={close}
      footer={
        <>
          <Button variant="secondary" data-dialog-focus disabled={busy} onClick={close}>
            {text.cancel}
          </Button>
          <ActionButton
            variant="danger"
            paused={paused}
            disabled={busy}
            onClick={() =>
              void run(
                text.failed.deactivate,
                () =>
                  adminUserDeactivate({
                    connection,
                    userId: user.id,
                    releaseCheckedOut: release,
                  }),
                onDone,
              )
            }
          >
            {busy ? <BusyLabel>{text.deactivateUser}</BusyLabel> : text.deactivateUser}
          </ActionButton>
        </>
      }
    >
      <p>{text.deactivateText}</p>
      {checkedOut.length > 0 && (
        <>
          <div className="admin-note admin-note-warn">
            {text.deactivateHas.before}
            <Names names={[...new Set(checkedOut.map(({ repository }) => repository))]} />
            {text.deactivateHas.after}
          </div>
          <Check
            label={text.alsoRelease}
            hint={text.alsoReleaseHint}
            checked={release}
            onChange={setRelease}
          />
        </>
      )}
      {error && <ErrorNote error={error} />}
    </Dialog>
  );
}

export function ReleaseDialog({
  connection,
  user,
  paused,
  entry,
  now,
  onClose,
  onDone,
}: UserDialogProps & { entry: CheckedOut; now: Date; onDone: () => void }) {
  const { busy, error, run } = useRequest("user-release", problemText);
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
      title={fill(text.releaseTitle, { repository: entry.repository })}
      onClose={close}
      footer={
        <>
          <Button variant="secondary" data-dialog-focus disabled={busy} onClick={close}>
            {text.cancel}
          </Button>
          <ActionButton
            variant="danger"
            paused={paused}
            disabled={busy}
            onClick={() =>
              void run(
                text.failed.release,
                () =>
                  adminUserRelease({
                    connection,
                    userId: user.id,
                    project: entry.project,
                    repository: entry.repository,
                  }),
                onDone,
              )
            }
          >
            {busy ? <BusyLabel>{text.release}</BusyLabel> : text.release}
          </ActionButton>
        </>
      }
    >
      <p>
        {fill(text.releaseText, {
          name: user.username,
          since: inSentence(timeText(entry.since, now)),
        })}
      </p>
      <div className="admin-note admin-note-warn">{text.releaseWarning}</div>
      {error && <ErrorNote error={error} />}
    </Dialog>
  );
}

export function PasswordDialog({
  connection,
  user,
  paused,
  options,
  onClose,
  onDone,
}: UserDialogProps & { options: UserOptions; onDone: () => void }) {
  const [wantEmail, setWantEmail] = useState(true);
  // The server can lose its email while this is open. Only what the tick shows is sent.
  const sendEmail = wantEmail && options.email === "ready";
  const [made, setMade] = useState<{ email: EmailResult; password?: string }>();
  const { busy, error, run } = useRequest("user-password", problemText);
  const close = () => {
    if (!busy) {
      onClose();
    }
  };
  if (made) {
    return (
      <Dialog
        key="made"
        open
        className="admin-dialog"
        closeButton={false}
        title={text.passwordSet}
        // A password that is shown only once does not go with a click beside it.
        onClose={made.password ? () => undefined : onClose}
        footer={<Button onClick={onClose}>{text.done}</Button>}
      >
        {made.password ? (
          <>
            <p>
              {made.email === "failed" && `${text.emailFailed} `}
              {fill(text.giveTo, { name: user.username })}
            </p>
            <Secret>{made.password}</Secret>
          </>
        ) : (
          <p>{fill(text.sentTo, { email: user.email })}</p>
        )}
      </Dialog>
    );
  }
  return (
    <Dialog
      key="ask"
      open
      className="admin-dialog"
      closeButton={false}
      title={text.passwordTitle}
      onClose={close}
      footer={
        <>
          <Button variant="secondary" data-dialog-focus disabled={busy} onClick={close}>
            {text.cancel}
          </Button>
          <ActionButton
            paused={paused}
            disabled={busy}
            onClick={() =>
              void run(
                text.failed.password,
                () => adminUserPasswordSet({ connection, userId: user.id, sendEmail }),
                (answer) => {
                  setMade(answer);
                  onDone();
                },
              )
            }
          >
            {busy ? <BusyLabel>{text.setPasswordShort}</BusyLabel> : text.setPasswordShort}
          </ActionButton>
        </>
      }
    >
      <p>{fill(text.passwordText, { name: user.username })}</p>
      <EmailCheck
        label={text.emailIt}
        options={options}
        address={connection.baseUrl}
        checked={sendEmail}
        paused={false}
        onChange={setWantEmail}
      />
      {error && <ErrorNote error={error} />}
    </Dialog>
  );
}

export type OpenUserDialog =
  | { kind: "new" }
  | { kind: "deactivate" }
  | { kind: "password" }
  | { kind: "release"; entry: CheckedOut };

/** The dialogs about one user. */
export function UserDialog({
  dialog,
  detail,
  onDeactivated,
  onReleased,
  onPasswordSet,
  ...props
}: {
  dialog: Exclude<OpenUserDialog, { kind: "new" }>;
  connection: AuthConnectionRequest;
  detail: AdminUserDetail;
  options: UserOptions;
  paused: boolean;
  now: Date;
  onClose: () => void;
  onDeactivated: () => void;
  onReleased: (entry: CheckedOut) => void;
  onPasswordSet: () => void;
}) {
  const { user } = detail;
  const { options, now, ...common } = props;
  switch (dialog.kind) {
    case "deactivate":
      return (
        <DeactivateDialog
          {...common}
          user={user}
          checkedOut={detail.checkedOut}
          onDone={onDeactivated}
        />
      );
    case "release":
      return (
        <ReleaseDialog
          {...common}
          user={user}
          now={now}
          entry={dialog.entry}
          onDone={() => onReleased(dialog.entry)}
        />
      );
    case "password":
      return <PasswordDialog {...common} user={user} options={options} onDone={onPasswordSet} />;
  }
}
