import { useState, type FormEvent } from "react";

import markOnDark from "../assets/brand/parametron-mark-on-dark.svg";
import markOnLight from "../assets/brand/parametron-mark-on-light.svg";
import {
  errorCodeOf,
  isCertificateError,
  isInvalidCredentialsError,
  isNetworkError,
} from "../lib/requestStatus";
import { Button, Input, catalogue } from "../ui";

export interface SignInScreenProps {
  serverUrl: string;
  allowInsecureHttp: boolean;
  username: string;
  password: string;
  busy: boolean;
  errorCode?: string;
  errorMessage?: string | null;
  sessionExpiredNotice?: boolean;
  overlay?: boolean;
  onUsernameChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
  onSubmit: (event: FormEvent) => void;
  onSaveServer: (serverUrl: string, allowInsecureHttp: boolean) => Promise<void>;
}

function isCredentialStoreError(code: string): boolean {
  return code === "credential_store_unavailable" || code === "credential_store_operation_failed";
}

export function SignInScreen({
  serverUrl,
  allowInsecureHttp,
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
  onSaveServer,
}: SignInScreenProps) {
  const [changingServer, setChangingServer] = useState(false);
  const [draftServerUrl, setDraftServerUrl] = useState(serverUrl);
  const [draftAllowInsecure, setDraftAllowInsecure] = useState(allowInsecureHttp);
  const [serverBusy, setServerBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const saveServer = async (event: FormEvent) => {
    event.preventDefault();
    setServerBusy(true);
    setServerError(null);
    try {
      await onSaveServer(draftServerUrl.trim(), draftAllowInsecure);
      setChangingServer(false);
    } catch (error: unknown) {
      const code = errorCodeOf(error);
      const message = error instanceof Error ? error.message : catalogue.signIn.serverUnreachable;
      if (code === "insecure_http_rejected") {
        setServerError(
          "HTTPS is required unless insecure HTTP is explicitly confirmed for this server.",
        );
      } else {
        setServerError(message || catalogue.signIn.serverUnreachable);
      }
    } finally {
      setServerBusy(false);
    }
  };

  const errorMessageForCode = (() => {
    if (isCredentialStoreError(errorCode)) {
      return catalogue.signIn.credentialStoreUnavailable;
    }
    if (isInvalidCredentialsError({ code: errorCode })) {
      return catalogue.signIn.wrongPassword;
    }
    if (isCertificateError({ code: errorCode })) {
      return catalogue.signIn.certificateProblem;
    }
    if (isNetworkError({ code: errorCode })) {
      return catalogue.signIn.serverUnreachable;
    }
    if (errorCode === "session_expired" || errorCode === "unauthorized") {
      return catalogue.signIn.sessionExpired;
    }
    return errorMessage || (errorCode ? catalogue.signIn.genericError : null);
  })();

  const classes = `studio-auth-screen${overlay ? " studio-auth-overlay" : ""}`;

  return (
    <main className={classes} id={overlay ? undefined : "studio-main"}>
      <div className="studio-auth-card">
        <span className="studio-auth-mark" aria-hidden="true">
          <img className="studio-brand-mark-dark" src={markOnDark} alt="" width="52" height="52" />
          <img className="studio-brand-mark-light" src={markOnLight} alt="" width="52" height="52" />
        </span>
        <h1>{catalogue.signIn.title}</h1>
        {sessionExpiredNotice && !errorCode && (
          <p className="studio-auth-notice" role="status">
            {catalogue.signIn.sessionExpired}
          </p>
        )}
        {changingServer ? (
          <form className="studio-auth-form" onSubmit={(event) => void saveServer(event)}>
            <Input
              label={catalogue.signIn.serverUrl}
              type="url"
              value={draftServerUrl}
              error={serverError ?? undefined}
              onChange={(event) => setDraftServerUrl(event.target.value)}
              placeholder="https://pdm.example.com"
            />
            <label className="studio-checkbox">
              <input
                type="checkbox"
                checked={draftAllowInsecure}
                onChange={(event) => setDraftAllowInsecure(event.target.checked)}
              />
              {catalogue.signIn.allowInsecureHttp}
            </label>
            <div className="studio-auth-actions">
              <Button
                variant="secondary"
                disabled={serverBusy}
                onClick={() => {
                  setChangingServer(false);
                  setDraftServerUrl(serverUrl);
                  setDraftAllowInsecure(allowInsecureHttp);
                  setServerError(null);
                }}
              >
                {catalogue.signIn.cancel}
              </Button>
              <Button type="submit" disabled={serverBusy || !draftServerUrl.trim()}>
                {catalogue.signIn.saveServer}
              </Button>
            </div>
          </form>
        ) : (
          <>
            <div className="studio-auth-server-row">
              <span className="studio-meta-label">{catalogue.signIn.serverLabel}:</span>
              <span className="studio-mono">{serverUrl}</span>
              <button
                type="button"
                className="studio-breadcrumb-link"
                onClick={() => {
                  setDraftServerUrl(serverUrl);
                  setDraftAllowInsecure(allowInsecureHttp);
                  setServerError(null);
                  setChangingServer(true);
                }}
              >
                {catalogue.signIn.change}
              </button>
            </div>
            <form className="studio-auth-form" onSubmit={onSubmit}>
              <Input
                label={catalogue.signIn.username}
                autoComplete="username"
                autoFocus
                value={username}
                onChange={(event) => onUsernameChange(event.target.value)}
              />
              <Input
                label={catalogue.signIn.password}
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => onPasswordChange(event.target.value)}
              />
              {errorMessageForCode && (
                <div className="ui-error" role="alert">
                  <span>{errorMessageForCode}</span>
                  {isCredentialStoreError(errorCode) && errorMessage && (
                    <span className="studio-auth-detail">{errorMessage}</span>
                  )}
                </div>
              )}
              <Button
                type="submit"
                className="studio-auth-submit"
                disabled={busy || !username.trim() || !password}
              >
                {busy ? catalogue.signIn.signingIn : catalogue.signIn.signIn}
              </Button>
            </form>
            <p className="studio-auth-footer">{catalogue.signIn.noAccount}</p>
          </>
        )}
      </div>
    </main>
  );
}
