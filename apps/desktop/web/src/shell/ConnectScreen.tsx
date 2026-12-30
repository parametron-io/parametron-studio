import { useEffect, useRef, useState } from "react";

import { errorMessageOf } from "../lib/errors";
import type { AuthConnectionRequest } from "../lib/ipc";
import { errorCodeOf, isCertificateError, isNetworkError } from "../lib/requestStatus";
import { completeServerAddress, hostOf, isHttpAddress, isServerAddress } from "../lib/serverAddress";
import { setupStatus, type SetupStatusResponse } from "../lib/setup";
import { Button, Input, catalogue } from "../ui";
import { AuthCard, BusyLabel } from "./AuthCard";

export interface ServerChoice {
  serverUrl: string;
  allowInsecureHttp: boolean;
}

export interface ConnectScreenProps {
  initialServerUrl?: string;
  initialAllowInsecureHttp?: boolean;
  requestTimeoutMs: number;
  damagedWarning?: string | null;
  overlay?: boolean;
  /** Called only after the server answered. */
  onConnected: (server: ServerChoice, status: SetupStatusResponse) => Promise<void>;
}

type ConnectFailure =
  | { kind: "field"; message: string }
  | { kind: "note"; title?: string; message: string };

const WRONG_ADDRESS_CODES = new Set([
  "invalid_base_url",
  "unsupported_url_scheme",
  "url_credentials_not_allowed",
  "url_query_or_fragment_not_allowed",
]);

function failureOf(error: unknown, address: string): ConnectFailure {
  const text = catalogue.connect;
  const code = errorCodeOf(error);
  const note = (title: string, message: string): ConnectFailure => ({
    kind: "note",
    title: title.replace("{host}", hostOf(address)),
    message: message.replace("{host}", hostOf(address)),
  });
  if (WRONG_ADDRESS_CODES.has(code)) {
    return { kind: "field", message: text.wrongAddress };
  }
  if (isCertificateError(error)) {
    return note(text.certificateTitle, text.certificateText);
  }
  // A PDM server never answers with a redirect.
  if (code === "not_a_pdm_server" || code === "redirect_rejected") {
    return note(text.notPdmTitle, text.notPdmText);
  }
  if (isNetworkError(error)) {
    return note(text.noAnswerTitle, text.noAnswerText);
  }
  return { kind: "note", message: errorMessageOf(error, catalogue.errors.defaultTitle) };
}

export function ConnectScreen({
  initialServerUrl = "",
  initialAllowInsecureHttp = false,
  requestTimeoutMs,
  damagedWarning = null,
  overlay = false,
  onConnected,
}: ConnectScreenProps) {
  const text = catalogue.connect;
  const [address, setAddress] = useState(initialServerUrl);
  const [allowInsecureHttp, setAllowInsecureHttp] = useState(initialAllowInsecureHttp);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ConnectFailure | null>(null);
  const addressRef = useRef<HTMLInputElement>(null);
  const insecure = isHttpAddress(address);

  useEffect(() => {
    if (failure) {
      addressRef.current?.focus();
    }
  }, [failure]);

  const connect = async () => {
    const serverUrl = completeServerAddress(address);
    setAddress(serverUrl);
    if (!isServerAddress(serverUrl)) {
      setFailure({ kind: "field", message: text.wrongAddress });
      return;
    }
    const allowed = isHttpAddress(serverUrl) && allowInsecureHttp;
    if (isHttpAddress(serverUrl) && !allowed) {
      setFailure({ kind: "field", message: text.notEncrypted });
      return;
    }
    const connection: AuthConnectionRequest = {
      baseUrl: serverUrl,
      allowInsecureHttp: allowed,
      requestTimeoutMs,
    };
    setBusy(true);
    setFailure(null);
    try {
      const status = await setupStatus(connection);
      await onConnected({ serverUrl, allowInsecureHttp: allowed }, status);
    } catch (error: unknown) {
      setFailure(failureOf(error, serverUrl));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthCard label={text.title} overlay={overlay} onSubmit={() => void connect()}>
      <div>
        <h1>{text.title}</h1>
        <p className="studio-auth-lead">{text.lead}</p>
      </div>
      {damagedWarning && (
        <div className="studio-auth-notice studio-auth-notice-warn" role="alert">
          <strong>{catalogue.setup.damagedTitle}</strong>
          <span>{damagedWarning}</span>
        </div>
      )}
      <Input
        ref={addressRef}
        label={text.addressLabel}
        hint={failure?.kind === "field" ? undefined : text.addressHint}
        error={failure?.kind === "field" ? failure.message : undefined}
        inputMode="url"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        autoFocus
        disabled={busy}
        value={address}
        onChange={(event) => {
          setAddress(event.target.value);
          setFailure(null);
        }}
      />
      {insecure && (
        <label className="studio-auth-check">
          <input
            type="checkbox"
            checked={allowInsecureHttp}
            disabled={busy}
            onChange={(event) => {
              setAllowInsecureHttp(event.target.checked);
              setFailure(null);
            }}
          />
          <span>
            {text.allowInsecure}
            <span className="studio-auth-hint">{text.allowInsecureHint}</span>
          </span>
        </label>
      )}
      {failure?.kind === "note" && (
        <div className="studio-auth-notice studio-auth-notice-bad" role="alert">
          {failure.title && <strong>{failure.title}</strong>}
          <span>{failure.message}</span>
        </div>
      )}
      <Button type="submit" disabled={busy}>
        {busy ? (
          <BusyLabel>{text.connecting}</BusyLabel>
        ) : failure?.kind === "note" ? (
          text.tryAgain
        ) : (
          text.connect
        )}
      </Button>
    </AuthCard>
  );
}
