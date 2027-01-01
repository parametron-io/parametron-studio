import { useEffect, useRef, useState } from "react";

import { reportFrontendError } from "../lib/diagnostics";
import { errorViewOf, type ErrorView } from "../lib/errors";
import {
  authChangePassword,
  authValidateSession,
  type AuthConnectionRequest,
  type AuthStatusResponse,
} from "../lib/ipc";
import {
  detailsOf,
  errorCodeOf,
  isCertificateError,
  isCredentialStoreError,
  isNetworkError,
  isSessionError,
  isSignedOutError,
  type ServerStatus,
} from "../lib/requestStatus";
import { MIN_PASSWORD_LENGTH, passwordProblem } from "../lib/serverSetup";
import { Button, ErrorNote, Input, catalogue } from "../ui";
import { BusyLabel } from "./AuthCard";
import { AccountBar } from "./TopBar";

const text = catalogue.newPassword;

export interface NewPasswordScreenProps {
  connection: AuthConnectionRequest;
  username: string;
  serverStatus: ServerStatus;
  /** From the sign-in just now. Without it the screen asks for it. */
  temporaryPassword: string;
  minLength?: number;
  overlay?: boolean;
  signingOut: boolean;
  signOutError?: string | null;
  /** Ends when no check of the session is on its way any more. */
  waitForSessionCheck: () => Promise<void>;
  /** `chosen` is false when an earlier password counts, not the one typed now. */
  onSaved: (status: AuthStatusResponse, chosen: boolean) => void;
  onTemporaryPasswordRefused: () => void;
  onSessionEnded: () => void;
  onServerStatus: (status: ServerStatus) => void;
  onSignOut: () => void;
}

interface Problems {
  next?: string;
  again?: string;
  temporary?: string;
}

function networkText(error: unknown): string | null {
  if (isCertificateError(error)) {
    return catalogue.signIn.certificateProblem;
  }
  if (isCredentialStoreError(error)) {
    return catalogue.signIn.credentialStoreUnavailable;
  }
  return isNetworkError(error) ? text.noConnection : null;
}

/** Nothing else of Studio can be reached until a new password is saved. */
export function NewPasswordScreen({
  connection,
  username,
  serverStatus,
  temporaryPassword,
  minLength = MIN_PASSWORD_LENGTH,
  overlay = false,
  signingOut,
  signOutError = null,
  waitForSessionCheck,
  onSaved,
  onTemporaryPasswordRefused,
  onSessionEnded,
  onServerStatus,
  onSignOut,
}: NewPasswordScreenProps) {
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [temporary, setTemporary] = useState("");
  /** The server knows a newer length than the sign-in. */
  const [serverLength, setServerLength] = useState<number | null>(null);
  const [problems, setProblems] = useState<Problems>({});
  const [failure, setFailure] = useState<ErrorView | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  /** An earlier request may have changed the password without an answer. */
  const unsureRef = useRef(!temporaryPassword);
  const triedRef = useRef("");
  const nextRef = useRef<HTMLInputElement>(null);
  const againRef = useRef<HTMLInputElement>(null);
  const temporaryRef = useRef<HTMLInputElement>(null);
  const failureRef = useRef<HTMLDivElement>(null);

  const length = serverLength ?? minLength;
  const tooShort = (shortest: number) => text.tooShort.replace("{length}", String(shortest));
  const locked = busy || signingOut;

  useEffect(() => {
    if (problems.next) {
      nextRef.current?.focus();
    } else if (problems.again) {
      againRef.current?.focus();
    } else if (problems.temporary) {
      temporaryRef.current?.focus();
    } else if (failure) {
      failureRef.current?.focus();
    }
  }, [failure, problems]);

  const problemsOfEntries = (): Problems => {
    const current = temporaryPassword || temporary;
    const wrong = passwordProblem(next, length);
    const found: Problems = {};
    if (wrong) {
      found.next = wrong === "short" ? tooShort(length) : catalogue.serverSetup.passwordLong;
    } else if (next === current) {
      found.next = text.unchanged;
    }
    if (next !== again) {
      found.again = text.different;
    }
    if (!current) {
      found.temporary = text.temporaryMissing;
    }
    return found;
  };

  const showFailure = (error: unknown) => {
    const code = errorCodeOf(error);
    onServerStatus(isNetworkError(error) ? "offline" : "connected");
    if (isSessionError(error) || (isSignedOutError(error) && !isCredentialStoreError(error))) {
      onSessionEnded();
    } else if (code === "wrong_password") {
      setTemporary("");
      onTemporaryPasswordRefused();
      setProblems({ temporary: text.temporaryWrong });
    } else if (code === "password_unchanged") {
      setProblems({ next: text.unchanged });
    } else if (code === "invalid_password") {
      const shortest = Number(detailsOf(error).minLength) || length;
      setServerLength(shortest);
      setProblems({ next: tooShort(shortest) });
    } else {
      // The server may have saved the password all the same.
      unsureRef.current = true;
      setFailure(errorViewOf(error, text.failed, networkText(error)));
    }
  };

  const save = async () => {
    if (busyRef.current || signingOut) {
      return;
    }
    const found = problemsOfEntries();
    setProblems(found);
    setFailure(null);
    if (Object.keys(found).length > 0) {
      return;
    }
    busyRef.current = true;
    setBusy(true);
    try {
      if (unsureRef.current) {
        await waitForSessionCheck();
        const checked = await authValidateSession(connection);
        if (!checked.authenticated) {
          onSessionEnded();
          return;
        }
        if (!checked.user?.mustChangePassword) {
          onSaved(checked, triedRef.current === next);
          return;
        }
        unsureRef.current = false;
      }
      triedRef.current = next;
      const status = await authChangePassword({
        connection,
        currentPassword: temporaryPassword || temporary,
        newPassword: next,
      });
      onSaved(status, true);
    } catch (error: unknown) {
      reportFrontendError("new-password", error);
      showFailure(error);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <div className={`studio-new-password${overlay ? " studio-auth-overlay" : ""}`}>
      <AccountBar serverStatus={serverStatus} username={username} />
      <main id={overlay ? undefined : "studio-main"}>
        <form
          className="studio-auth-card studio-new-password-box"
          aria-label={text.title}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <div>
            <h1>{text.title}</h1>
            <p className="studio-auth-lead">{text.lead}</p>
          </div>
          <Input
            ref={nextRef}
            label={text.next}
            hint={problems.next ? undefined : text.hint.replace("{length}", String(length))}
            error={problems.next}
            type="password"
            autoComplete="new-password"
            autoFocus
            disabled={locked}
            value={next}
            onChange={(event) => {
              setNext(event.target.value);
              setProblems({ ...problems, next: undefined });
            }}
          />
          <Input
            ref={againRef}
            label={text.again}
            error={problems.again}
            type="password"
            autoComplete="new-password"
            disabled={locked}
            value={again}
            onChange={(event) => {
              setAgain(event.target.value);
              setProblems({ ...problems, again: undefined });
            }}
          />
          {!temporaryPassword && (
            <Input
              ref={temporaryRef}
              label={text.temporary}
              error={problems.temporary}
              type="password"
              autoComplete="current-password"
              disabled={locked}
              value={temporary}
              onChange={(event) => {
                setTemporary(event.target.value);
                setProblems({ ...problems, temporary: undefined });
              }}
            />
          )}
          {failure && (
            <div ref={failureRef} tabIndex={-1}>
              <ErrorNote error={failure} />
            </div>
          )}
          {signOutError && (
            <div className="studio-auth-notice studio-auth-notice-bad" role="alert">
              <span>{signOutError}</span>
            </div>
          )}
          <div className="studio-new-password-actions">
            <Button type="submit" disabled={locked}>
              {busy ? <BusyLabel>{text.saving}</BusyLabel> : text.save}
            </Button>
            <Button variant="secondary" disabled={locked} onClick={onSignOut}>
              {text.signOut}
            </Button>
          </div>
        </form>
      </main>
    </div>
  );
}
