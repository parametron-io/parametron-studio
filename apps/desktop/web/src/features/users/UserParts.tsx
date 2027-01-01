import { useId } from "react";

import type { AdminUser, UserOptions } from "../../lib/adminUsers";
import { catalogue } from "../../ui";
import { CopyButton } from "../admin/AdminParts";
import { emailOffText, initialsOf, userStatus } from "./userText";

const text = catalogue.users;

export function Avatar({ username }: { username: string }) {
  return (
    <span className="users-avatar" aria-hidden="true">
      {initialsOf(username)}
    </span>
  );
}

export function UserStatusText({ user }: { user: AdminUser }) {
  const status = userStatus(user);
  return (
    <span className="admin-status">
      <i
        className={`admin-dot ${status === "active" ? "" : "admin-dot-open"}`}
        aria-hidden="true"
      />
      {text.status[status]}
    </span>
  );
}

export function Check({
  label,
  hint,
  checked,
  disabled = false,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  /** `hint` says why. */
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  const hintId = useId();
  return (
    <label className="admin-check">
      <input
        type="checkbox"
        checked={checked}
        aria-disabled={disabled || undefined}
        aria-label={label}
        aria-describedby={hint ? hintId : undefined}
        onChange={(event) => {
          if (!disabled) {
            onChange(event.target.checked);
          }
        }}
      />
      <span>
        {label}
        {hint && (
          <span className="admin-hint" id={hintId}>
            {hint}
          </span>
        )}
      </span>
    </label>
  );
}

/** Whether to email a password. Off, with the reason, when the server cannot. */
export function EmailCheck({
  label,
  options,
  address,
  checked,
  paused,
  onChange,
}: {
  label: string;
  options: UserOptions;
  address: string;
  checked: boolean;
  paused: boolean;
  onChange: (checked: boolean) => void;
}) {
  const reason = emailOffText(options, address);
  return (
    <Check
      label={label}
      hint={reason}
      checked={checked && !reason}
      disabled={paused || Boolean(reason)}
      onChange={onChange}
    />
  );
}

/** A password that is shown only here and only now. */
export function Secret({ children }: { children: string }) {
  return (
    <div className="users-secret" role="group" aria-label={text.temporaryPassword}>
      <span className="admin-mono">{children}</span>
      <CopyButton
        text={children}
        label={text.copy}
        done={text.passwordCopied}
        component="user-password-copy"
      />
    </div>
  );
}
