import { useEffect, useRef, useState } from "react";

import {
  isCertificateError,
  isInvalidCredentialsError,
  isNetworkError,
} from "../lib/requestStatus";
import { hostOf } from "../lib/serverAddress";
import type { SetupCompany } from "../lib/setup";
import { Button, Input, catalogue } from "../ui";
import { AuthCard, BusyLabel } from "./AuthCard";

export interface SignInScreenProps {
  serverUrl: string;
  /** Company of this server, when the server told it. */
  company?: SetupCompany;
  username: string;
  password: string;
  busy: boolean;
  errorCode?: string;
  errorMessage?: string | null;
  sessionExpiredNotice?: boolean;
  overlay?: boolean;
  onUsernameChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
  onSubmit: () => void;
  onUseAnotherServer: () => void;
}

function isCredentialStoreError(code: string): boolean {
  return code === "credential_store_unavailable" || code === "credential_store_operation_failed";
}

function initialsOf(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => Array.from(word)[0] ?? "")
    .join("")
    .toUpperCase();
}

export function SignInScreen({
  serverUrl,
  company,
  username,
  password,
  busy,
  errorCode = "",
  errorMessage = null,
  sessionExpiredNotice = false,
  overlay = false,
  onUsernameChange,
  onPasswordChange,
  onSubmit,
  onUseAnotherServer,
}: SignInScreenProps) {
  const text = catalogue.signIn;
  const [missing, setMissing] = useState({ username: false, password: false });
  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const wrongPassword = isInvalidCredentialsError({ code: errorCode });

  // The fields lose the focus while a sign-in runs.
  const wasBusyRef = useRef(false);
  useEffect(() => {
    if (wasBusyRef.current && !busy) {
      passwordRef.current?.focus();
    }
    wasBusyRef.current = busy;
  }, [busy]);

  const errorText = (() => {
    if (isCredentialStoreError(errorCode)) {
      return text.credentialStoreUnavailable;
    }
    if (wrongPassword) {
      return text.wrongPassword;
    }
    if (isCertificateError({ code: errorCode })) {
      return text.certificateProblem;
    }
    if (isNetworkError({ code: errorCode })) {
      return text.serverUnreachable;
    }
    if (errorCode === "session_expired" || errorCode === "unauthorized") {
      return text.sessionExpired;
    }
    return errorMessage || (errorCode ? text.genericError : null);
  })();

  const submit = () => {
    const next = { username: !username.trim(), password: !password };
    setMissing(next);
    if (next.username) {
      usernameRef.current?.focus();
    } else if (next.password) {
      passwordRef.current?.focus();
    } else {
      onSubmit();
    }
  };

  const host = hostOf(serverUrl);

  return (
    <AuthCard label={text.signIn} overlay={overlay} onSubmit={submit}>
      <div className="studio-auth-company">
        {company && (
          <span className="studio-auth-logo" aria-hidden="true">
            {company.logo ? <img src={company.logo} alt="" /> : initialsOf(company.name)}
          </span>
        )}
        <div>
          <h1>{company ? company.name : host}</h1>
          {company && <p>{host}</p>}
        </div>
      </div>
      {sessionExpiredNotice && !errorCode && (
        <p className="studio-auth-notice" role="status">
          {text.sessionExpired}
        </p>
      )}
      <Input
        ref={usernameRef}
        label={text.username}
        autoComplete="username"
        autoCapitalize="none"
        spellCheck={false}
        autoFocus
        disabled={busy}
        value={username}
        error={missing.username ? text.usernameMissing : undefined}
        onChange={(event) => {
          setMissing((previous) => ({ ...previous, username: false }));
          onUsernameChange(event.target.value);
        }}
      />
      <Input
        ref={passwordRef}
        label={text.password}
        type="password"
        autoComplete="current-password"
        disabled={busy}
        value={password}
        error={missing.password ? text.passwordMissing : undefined}
        onChange={(event) => {
          setMissing((previous) => ({ ...previous, password: false }));
          onPasswordChange(event.target.value);
        }}
      />
      {errorText && (
        <div className="studio-auth-notice studio-auth-notice-bad" role="alert">
          <span>{errorText}</span>
          {isCredentialStoreError(errorCode) && errorMessage && (
            <span className="studio-auth-hint">{errorMessage}</span>
          )}
        </div>
      )}
      <Button type="submit" disabled={busy}>
        {busy ? <BusyLabel>{text.signingIn}</BusyLabel> : text.signIn}
      </Button>
      <p className="studio-auth-hint">{text.noAccount}</p>
      <div>
        <Button variant="secondary" disabled={busy} onClick={onUseAnotherServer}>
          {text.useAnotherServer}
        </Button>
      </div>
    </AuthCard>
  );
}

export interface ServerNotSetUpScreenProps {
  overlay?: boolean;
  onUseAnotherServer: () => void;
}

/** Shown until Studio can set up a new server itself (#61). */
export function ServerNotSetUpScreen({ overlay, onUseAnotherServer }: ServerNotSetUpScreenProps) {
  return (
    <AuthCard label={catalogue.connect.notSetUp} overlay={overlay} onSubmit={onUseAnotherServer}>
      <h1>{catalogue.connect.notSetUp}</h1>
      <Button type="submit" autoFocus>
        {catalogue.signIn.useAnotherServer}
      </Button>
    </AuthCard>
  );
}
