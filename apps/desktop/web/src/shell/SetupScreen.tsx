import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";

import { reportFrontendError } from "../lib/diagnostics";
import { errorMessageOf } from "../lib/errors";
import { authLogin, type AuthConnectionRequest, type AuthStatusResponse } from "../lib/ipc";
import {
  detailsOf,
  errorCodeOf,
  isCredentialStoreError,
  isNetworkError,
} from "../lib/requestStatus";
import { hostOf } from "../lib/serverAddress";
import {
  NO_SECRETS,
  computerTimeZone,
  formatSetupCode,
  isCompleteSetupCode,
  isEmailAddress,
  logoBase64,
  passwordProblem,
  readLogo,
  timeIn,
  timeZones,
  usernameProblem,
  type SetupEntries,
  type SetupSecrets,
} from "../lib/serverSetup";
import {
  setupComplete,
  setupStatus,
  setupVerify,
  type SetupCheck,
  type SetupChecksResponse,
} from "../lib/setup";
import { showToast } from "../lib/toast";
import { Button, Input, Select, catalogue } from "../ui";
import { AuthBrand, AuthCard, BusyLabel, CompanyMark } from "./AuthCard";
import { connectFailureNote, type FailureNote } from "./connectFailure";

const text = catalogue.serverSetup;

const STEPS = ["code", "company", "administrator", "approvals", "review"] as const;
type Step = (typeof STEPS)[number];

type Field =
  | "code"
  | "companyName"
  | "logo"
  | "timeZone"
  | "username"
  | "email"
  | "password"
  | "passwordAgain"
  | "approvals";
type FieldErrors = Partial<Record<Field, string>>;

/** Where an entry that the server refused is, and what is said there. */
const REFUSED: Record<string, { step: Step; field: Field; message: string }> = {
  "company.name": { step: "company", field: "companyName", message: text.nameMissing },
  "company.time_zone": { step: "company", field: "timeZone", message: text.timeZoneUnknown },
  "company.logo_base64": { step: "company", field: "logo", message: text.logoFile },
  "administrator.username": {
    step: "administrator",
    field: "username",
    message: text.usernameCharacters,
  },
  "administrator.email": { step: "administrator", field: "email", message: text.emailWrong },
  "administrator.password": {
    step: "administrator",
    field: "password",
    message: text.passwordShort,
  },
  approvals: { step: "approvals", field: "approvals", message: text.approvalsMissing },
};

const NOT_ACCEPTED: FailureNote = { title: text.notFinished, message: text.notAccepted };
const NOTHING_SAVED: FailureNote = { title: text.notFinished, message: text.nothingSaved };
const NOT_CLEAR: FailureNote = { title: text.unreachable, message: text.notClear };

const MAX_LOCK_SECONDS = 3600;

function vaultNote(error: unknown): FailureNote & { hint?: string } {
  return {
    message: catalogue.signIn.credentialStoreUnavailable,
    hint: errorMessageOf(error, "") || undefined,
  };
}

export interface SetupScreenProps {
  connection: AuthConnectionRequest;
  /** Typed earlier for this server. */
  initialEntries?: SetupEntries;
  overlay?: boolean;
  onBack: (entries: SetupEntries) => void;
  onSignedIn: (status: AuthStatusResponse) => void;
  onGoToSignIn: () => void;
}

/** First setup of a new server. Nothing is saved before the last step. */
export function SetupScreen({
  connection,
  initialEntries,
  overlay = false,
  onBack,
  onSignedIn,
  onGoToSignIn,
}: SetupScreenProps) {
  const [step, setStep] = useState<Step>("code");
  const [entries, setEntries] = useState<SetupEntries>(
    () =>
      initialEntries ?? {
        companyName: "",
        logo: "",
        timeZone: computerTimeZone(),
        username: "",
        email: "",
        approvals: null,
      },
  );
  const [secrets, setSecrets] = useState<SetupSecrets>(NO_SECRETS);
  const [showPassword, setShowPassword] = useState(false);
  const [checks, setChecks] = useState<SetupChecksResponse | null>(null);
  const [toReview, setToReview] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [note, setNote] = useState<(FailureNote & { hint?: string }) | null>(null);
  const [lockedSeconds, setLockedSeconds] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [alreadySetUp, setAlreadySetUp] = useState(false);
  const [focusRequest, setFocusRequest] = useState(0);
  const formRef = useRef<HTMLFormElement>(null);
  const busyRef = useRef(false);
  const logoRequestRef = useRef(0);
  // An earlier try ended without a clear answer, so it may have been saved.
  const maybeSavedRef = useRef(false);
  const askFirstRef = useRef(false);

  useEffect(() => {
    const form = formRef.current;
    (
      form?.querySelector<HTMLElement>('[aria-invalid="true"], [data-invalid="true"]') ??
      form?.querySelector<HTMLElement>("[data-first]")
    )?.focus();
  }, [step, focusRequest]);

  useEffect(() => {
    if (lockedSeconds === null) {
      return;
    }
    const timer = window.setTimeout(() => {
      const focused = document.activeElement;
      setLockedSeconds(null);
      // Keep the focus of someone who is reading the command.
      if (!focused || focused === document.body || focused.matches("[data-first]")) {
        setFocusRequest((value) => value + 1);
      }
    }, lockedSeconds * 1000);
    return () => window.clearTimeout(timer);
  }, [lockedSeconds]);

  const goTo = (next: Step, nextErrors: FieldErrors = {}) => {
    setStep(next);
    setErrors(nextErrors);
    setNote(null);
    setFocusRequest((value) => value + 1);
  };

  const stay = (nextErrors: FieldErrors, nextNote: FailureNote | null = null) => {
    setErrors(nextErrors);
    setNote(nextNote);
    setFocusRequest((value) => value + 1);
  };

  const change = (values: Partial<SetupEntries>, field: Field) => {
    setEntries((previous) => ({ ...previous, ...values }));
    setErrors((previous) => ({ ...previous, [field]: undefined }));
  };

  const changeSecret = (field: keyof SetupSecrets, value: string) => {
    setSecrets((previous) => ({ ...previous, [field]: value }));
    setErrors((previous) => ({ ...previous, [field]: undefined }));
    setNote(null);
  };

  const showAlreadySetUp = () => {
    setSecrets(NO_SECRETS);
    setAlreadySetUp(true);
  };

  const signedIn = (status: AuthStatusResponse) => {
    setSecrets(NO_SECRETS);
    onSignedIn(status);
  };

  /** Answers that mean the same in the first and in the last step. */
  const handleCodeAnswer = (error: unknown): boolean => {
    switch (errorCodeOf(error)) {
      case "invalid_setup_code":
        goTo("code", { code: text.codeWrong });
        return true;
      case "setup_code_locked": {
        const seconds = detailsOf(error).retry_after_seconds;
        setSecrets((previous) => ({ ...previous, code: "" }));
        setLockedSeconds(
          Math.min(typeof seconds === "number" && seconds > 0 ? seconds : 60, MAX_LOCK_SECONDS),
        );
        goTo("code");
        return true;
      }
      default:
        return false;
    }
  };

  const verify = async () => {
    try {
      setChecks(await setupVerify({ connection, code: secrets.code }));
      goTo(toReview ? "review" : "company");
    } catch (error: unknown) {
      reportFrontendError("setup-verify", error);
      if (handleCodeAnswer(error)) {
        return;
      }
      if (errorCodeOf(error) === "setup_already_done") {
        showAlreadySetUp();
        return;
      }
      stay({}, connectFailureNote(error, connection.baseUrl) ?? NOT_ACCEPTED);
    }
  };

  /** The server is set up, maybe by this setup: only then the account works. */
  const trySignIn = async () => {
    try {
      signedIn(
        await authLogin({ connection, username: entries.username, password: secrets.password }),
      );
    } catch (error: unknown) {
      reportFrontendError("setup-sign-in", error);
      if (isCredentialStoreError(error)) {
        stay({}, vaultNote(error));
      } else if (isNetworkError(error)) {
        askFirstRef.current = true;
        stay({}, NOT_CLEAR);
      } else {
        showAlreadySetUp();
      }
    }
  };

  /** True when the server still waits for its setup. */
  const askServer = async (): Promise<boolean> => {
    let state;
    try {
      state = (await setupStatus(connection)).state;
    } catch (error: unknown) {
      reportFrontendError("setup-status", error);
      askFirstRef.current = true;
      stay({}, NOT_CLEAR);
      return false;
    }
    askFirstRef.current = false;
    if (state === "required") {
      return true;
    }
    await trySignIn();
    return false;
  };

  const finish = async () => {
    if (askFirstRef.current && !(await askServer())) {
      return;
    }
    try {
      signedIn(
        await setupComplete({
          connection,
          code: secrets.code,
          company: {
            name: entries.companyName,
            timeZone: entries.timeZone,
            logoBase64: logoBase64(entries.logo),
          },
          administrator: {
            username: entries.username,
            email: entries.email,
            password: secrets.password,
          },
          approvals: entries.approvals === 1 ? 1 : 0,
        }),
      );
    } catch (error: unknown) {
      reportFrontendError("setup-complete", error);
      const code = errorCodeOf(error);
      const refused = REFUSED[String(detailsOf(error).field)];
      if (handleCodeAnswer(error)) {
        setToReview(true);
      } else if (code === "setup_already_done") {
        await (maybeSavedRef.current ? trySignIn() : showAlreadySetUp());
      } else if (refused && (code === "invalid_request" || code === "user_exists")) {
        setToReview(true);
        goTo(refused.step, {
          [refused.field]: code === "user_exists" ? text.userExists : refused.message,
        });
      } else if (isNetworkError(error)) {
        maybeSavedRef.current = true;
        if (await askServer()) {
          stay({}, NOTHING_SAVED);
        }
      } else {
        maybeSavedRef.current = true;
        stay({}, isCredentialStoreError(error) ? vaultNote(error) : NOT_ACCEPTED);
      }
    }
  };

  /** Runs one request at a time, also for two clicks before the next render. */
  const run = async (action: () => Promise<void>) => {
    if (busyRef.current) {
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setErrors({});
    setNote(null);
    try {
      await action();
    } finally {
      busyRef.current = false;
      setBusy(false);
      setFocusRequest((value) => value + 1);
    }
  };

  const next = () => {
    if (busyRef.current) {
      return;
    }
    switch (step) {
      case "code":
        if (lockedSeconds !== null) {
          return;
        }
        if (!isCompleteSetupCode(secrets.code)) {
          stay({ code: text.codeIncomplete });
          return;
        }
        void run(verify);
        return;
      case "company": {
        const companyName = entries.companyName.replace(/\s+/g, " ").trim();
        if (!companyName) {
          stay({ companyName: text.nameMissing });
          return;
        }
        change({ companyName }, "companyName");
        goTo(toReview ? "review" : "administrator");
        return;
      }
      case "administrator": {
        const username = entries.username.trim();
        const email = entries.email.trim();
        const found: FieldErrors = {};
        const wrongUsername = usernameProblem(username);
        if (wrongUsername) {
          found.username = {
            missing: text.usernameMissing,
            characters: text.usernameCharacters,
            reserved: text.usernameReserved,
          }[wrongUsername];
        }
        if (!isEmailAddress(email)) {
          found.email = text.emailWrong;
        }
        const wrongPassword = passwordProblem(secrets.password);
        if (wrongPassword) {
          found.password = wrongPassword === "short" ? text.passwordShort : text.passwordLong;
        } else if (secrets.password !== secrets.passwordAgain) {
          found.passwordAgain = text.passwordsDiffer;
        }
        if (Object.keys(found).length > 0) {
          stay(found);
          return;
        }
        change({ username, email }, "username");
        goTo(toReview ? "review" : "approvals");
        return;
      }
      case "approvals":
        if (entries.approvals === null) {
          stay({ approvals: text.approvalsMissing });
          return;
        }
        goTo("review");
        return;
      case "review":
        void run(finish);
    }
  };

  const back = () => {
    setToReview(false);
    const previous = STEPS[STEPS.indexOf(step) - 1];
    if (previous) {
      goTo(previous);
    } else {
      onBack(entries);
    }
  };

  const chooseLogo = async (file: File) => {
    const request = ++logoRequestRef.current;
    const result = await readLogo(file);
    if (logoRequestRef.current !== request) {
      return;
    }
    if ("logo" in result) {
      change({ logo: result.logo }, "logo");
    } else {
      setErrors((previous) => ({
        ...previous,
        logo: result.problem === "file" ? text.logoFile : text.logoPixels,
      }));
    }
  };

  const copyCommand = () => {
    void navigator.clipboard.writeText(text.command).then(
      () => showToast(text.commandCopied),
      (error: unknown) => reportFrontendError("setup-copy", error),
    );
  };

  if (alreadySetUp) {
    return (
      <AuthCard label={text.alreadyTitle} overlay={overlay} onSubmit={onGoToSignIn}>
        <div>
          <h1>{text.alreadyTitle}</h1>
          <p className="studio-auth-lead">{text.alreadyLead}</p>
        </div>
        <p className="studio-setup-text">{text.alreadyText}</p>
        <Button type="submit" autoFocus>
          {text.goToSignIn}
        </Button>
      </AuthCard>
    );
  }

  const noteBox = note && (
    <div
      className="studio-auth-notice studio-auth-notice-bad"
      role="alert"
      tabIndex={-1}
      data-first={step === "review" ? true : undefined}
    >
      {note.title && <strong>{note.title}</strong>}
      <span>{note.message}</span>
      {note.hint && <span className="studio-auth-hint">{note.hint}</span>}
    </div>
  );

  const content: Record<Step, () => ReactNode> = {
    code: () => (
      <div className="studio-setup-columns">
        <div className="studio-setup-stack">
          {noteBox}
          {lockedSeconds !== null ? (
            <div
              className="studio-auth-notice studio-auth-notice-bad"
              role="alert"
              tabIndex={-1}
              data-first
            >
              <strong>{text.lockedTitle}</strong>
              <span>{text.lockedText}</span>
            </div>
          ) : (
            <Input
              label={text.codeLabel}
              className="studio-setup-code"
              placeholder="XXXX-XXXX"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              disabled={busy}
              value={secrets.code}
              hint={errors.code ? undefined : text.codeHint}
              error={errors.code}
              onChange={(event) => changeSecret("code", formatSetupCode(event.target.value))}
              data-first
            />
          )}
        </div>
        <div className="studio-setup-stack">
          <div>
            <strong className="studio-setup-label">{text.whereTitle}</strong>
            <p className="studio-setup-muted">
              {text.whereText} <code>compose.yaml</code>:
            </p>
          </div>
          <code className="studio-setup-command">{text.command}</code>
          <div>
            <Button variant="secondary" onClick={copyCommand}>
              {text.copyCommand}
            </Button>
          </div>
          <p className="studio-auth-hint">{text.whereOther}</p>
        </div>
      </div>
    ),
    company: () => (
      <CompanyStep
        entries={entries}
        errors={errors}
        onChange={change}
        onChooseLogo={(file) => void chooseLogo(file)}
        onRemoveLogo={() => {
          logoRequestRef.current += 1;
          change({ logo: "" }, "logo");
        }}
      />
    ),
    administrator: () => (
      <div className="studio-setup-stack studio-setup-narrow">
        <Input
          label={text.username}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          value={entries.username}
          hint={errors.username ? undefined : text.usernameHint}
          error={errors.username}
          onChange={(event) => change({ username: event.target.value }, "username")}
          data-first
        />
        <Input
          label={text.email}
          type="email"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          value={entries.email}
          error={errors.email}
          onChange={(event) => change({ email: event.target.value }, "email")}
        />
        <Input
          label={text.password}
          type={showPassword ? "text" : "password"}
          autoComplete="new-password"
          autoCapitalize="none"
          spellCheck={false}
          value={secrets.password}
          hint={errors.password ? undefined : text.passwordHint}
          error={errors.password}
          onChange={(event) => changeSecret("password", event.target.value)}
        />
        <Input
          label={text.passwordAgain}
          type={showPassword ? "text" : "password"}
          autoComplete="new-password"
          autoCapitalize="none"
          spellCheck={false}
          value={secrets.passwordAgain}
          error={errors.passwordAgain}
          onChange={(event) => changeSecret("passwordAgain", event.target.value)}
        />
        <label className="studio-auth-check">
          <input
            type="checkbox"
            checked={showPassword}
            onChange={(event) => setShowPassword(event.target.checked)}
          />
          <span>{text.showPassword}</span>
        </label>
        <p className="studio-auth-notice">{text.onlyAdministrator}</p>
      </div>
    ),
    approvals: () => (
      <fieldset
        className="studio-setup-choices"
        aria-describedby={errors.approvals ? "setup-approvals-error" : undefined}
      >
        <legend className={errors.approvals ? "ui-field-error" : "studio-auth-hint"}>
          <span
            id="setup-approvals-error"
            role={errors.approvals ? "alert" : undefined}
          >
            {errors.approvals ?? text.chooseOne}
          </span>
        </legend>
        {([0, 1] as const).map((approvals) => (
          <label key={approvals}>
            <svg viewBox="0 0 126 56" aria-hidden="true">
              {approvals === 0 ? (
                <>
                  <circle cx="60" cy="18" r="10" />
                  <path d="M40 52c0-26 40-26 40 0" />
                </>
              ) : (
                <>
                  <circle cx="30" cy="20" r="9" />
                  <path d="M12 52c0-24 36-24 36 0M52 28l8 8 14-16" />
                  <circle cx="96" cy="20" r="9" />
                  <path d="M78 52c0-24 36-24 36 0" />
                </>
              )}
            </svg>
            <span className="studio-setup-inline">
              <input
                type="radio"
                name="approvals"
                checked={entries.approvals === approvals}
                data-invalid={errors.approvals && approvals === 0 ? true : undefined}
                onChange={() => change({ approvals }, "approvals")}
              />
              <strong>{approvals === 0 ? text.alone : text.team}</strong>
            </span>
            <span className="studio-setup-muted">
              {approvals === 0 ? text.aloneText : text.teamText}
            </span>
          </label>
        ))}
      </fieldset>
    ),
    review: () => (
      <>
        {noteBox}
        <section className="studio-setup-box">
          <Row label={text.company} onChange={() => openFromReview("company")} disabled={busy}>
            <span className="studio-setup-inline">
              <CompanyMark name={entries.companyName} logo={entries.logo} />
              <span>
                <strong>{entries.companyName}</strong>
                <span className="studio-setup-second">{entries.timeZone}</span>
              </span>
            </span>
          </Row>
          <Row
            label={text.administrator}
            onChange={() => openFromReview("administrator")}
            disabled={busy}
          >
            <strong>{entries.username}</strong>
            <span className="studio-setup-second">{entries.email}</span>
          </Row>
          <Row label={text.approvals} onChange={() => openFromReview("approvals")} disabled={busy}>
            {entries.approvals === 0 ? text.approvalsNone : text.approvalsOne}
          </Row>
        </section>
        {checks && (
          <section className="studio-setup-box" aria-labelledby="setup-server-title">
            <header>
              <h2 id="setup-server-title">{text.thisServer}</h2>
            </header>
            <Row label={text.database}>
              <CheckState check={checks.database} />
            </Row>
            <Row label={text.storage}>
              <CheckState check={checks.storage} />
              {checks.storage === "error" && (
                <p className="studio-auth-hint">
                  {text.storageBroken} <code>compose.yaml</code>.
                </p>
              )}
            </Row>
            <Row label={text.email}>
              <CheckState check={checks.email} />
              {checks.email === "not_configured" && (
                <p className="studio-auth-hint">{text.emailMissing}</p>
              )}
            </Row>
          </section>
        )}
      </>
    ),
  };

  const openFromReview = (target: Step) => {
    setToReview(true);
    goTo(target);
  };

  const stepIndex = STEPS.indexOf(step);
  const submitLabel = busy ? (
    <BusyLabel>{step === "code" ? text.checking : text.settingUp}</BusyLabel>
  ) : step === "review" ? (
    text.finish
  ) : (
    text.continue
  );

  return (
    <main
      className={`studio-setup${overlay ? " studio-auth-overlay" : ""}`}
      id={overlay ? undefined : "studio-main"}
    >
      <aside className="studio-setup-rail">
        <AuthBrand />
        <ol>
          {STEPS.map((name, index) => (
            <li
              key={name}
              className={index === stepIndex ? "current" : index < stepIndex ? "done" : undefined}
              aria-current={index === stepIndex ? "step" : undefined}
            >
              <i aria-hidden="true" />
              <span>{text.steps[name]}</span>
            </li>
          ))}
        </ol>
        <footer>
          {text.settingUpHost.replace("{host}", hostOf(connection.baseUrl))}
          <br />
          {text.nothingSavedYet}
        </footer>
      </aside>
      <div className="studio-setup-pane" key={step}>
        <form
          ref={formRef}
          className="studio-setup-form"
          aria-labelledby="setup-title"
          noValidate
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            next();
          }}
        >
          <div>
            <h1
              id="setup-title"
              tabIndex={-1}
              data-first={
                step === "approvals" || (step === "review" && !note) ? true : undefined
              }
            >
              {text.titles[step]}
            </h1>
            <p className="studio-auth-lead">{text.leads[step]}</p>
          </div>
          {content[step]()}
          <div className="studio-setup-actions">
            <Button variant="secondary" disabled={busy} onClick={back}>
              {text.back}
            </Button>
            <Button
              type="submit"
              disabled={busy || (step === "code" && lockedSeconds !== null)}
            >
              {submitLabel}
            </Button>
          </div>
        </form>
      </div>
    </main>
  );
}

function CompanyStep({
  entries,
  errors,
  onChange,
  onChooseLogo,
  onRemoveLogo,
}: {
  entries: SetupEntries;
  errors: FieldErrors;
  onChange: (values: Partial<SetupEntries>, field: Field) => void;
  onChooseLogo: (file: File) => void;
  onRemoveLogo: () => void;
}) {
  const [zones] = useState(() => timeZones(entries.timeZone));
  const [now, setNow] = useState(() => new Date());
  const fileRef = useRef<HTMLInputElement>(null);
  const chooseRef = useRef<HTMLButtonElement>(null);
  const name = entries.companyName.trim() || text.yourCompany;

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 5000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div className="studio-setup-columns">
      <div className="studio-setup-stack">
        <Input
          label={text.companyName}
          autoComplete="off"
          spellCheck={false}
          maxLength={80}
          value={entries.companyName}
          error={errors.companyName}
          onChange={(event) => onChange({ companyName: event.target.value }, "companyName")}
          data-first
        />
        <div className="ui-field">
          <span className="ui-field-label" id="setup-logo-label">
            {text.logo}
          </span>
          <div className="studio-setup-inline">
            <CompanyMark name={name} logo={entries.logo} />
            <Button
              ref={chooseRef}
              variant="secondary"
              aria-describedby="setup-logo-label setup-logo-hint"
              data-invalid={errors.logo ? true : undefined}
              onClick={() => fileRef.current?.click()}
            >
              {entries.logo ? text.change : text.choosePicture}
            </Button>
            {entries.logo && (
              <Button
                variant="secondary"
                onClick={() => {
                  onRemoveLogo();
                  chooseRef.current?.focus();
                }}
              >
                {text.remove}
              </Button>
            )}
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg"
              hidden
              onChange={(event) => {
                const file = event.target.files?.[0];
                // The same file can be chosen again after an error.
                event.target.value = "";
                if (file) {
                  onChooseLogo(file);
                }
              }}
            />
          </div>
          <p
            id="setup-logo-hint"
            className={errors.logo ? "ui-field-error" : "ui-field-hint"}
            role={errors.logo ? "alert" : undefined}
          >
            {errors.logo ?? text.logoHint}
          </p>
        </div>
        <Select
          label={text.timeZone}
          options={zones.map((zone) => ({ value: zone, label: zone }))}
          value={entries.timeZone}
          hint={
            errors.timeZone
              ? undefined
              : text.timeZoneHint.replace("{time}", timeIn(entries.timeZone, now))
          }
          error={errors.timeZone}
          onChange={(event) => onChange({ timeZone: event.target.value }, "timeZone")}
        />
      </div>
      <div className="studio-setup-stack">
        <span className="studio-setup-muted">{text.preview}</span>
        <div className="studio-setup-preview">
          <CompanyMark name={name} logo={entries.logo} />
          <strong>{name}</strong>
          <span>{catalogue.signIn.username}</span>
          <span>{catalogue.signIn.password}</span>
          <span>{catalogue.signIn.signIn}</span>
        </div>
      </div>
    </div>
  );
}

function Row({
  label,
  onChange,
  disabled,
  children,
}: {
  label: string;
  onChange?: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="studio-setup-row">
      <span>{label}</span>
      <div>{children}</div>
      {onChange && (
        <Button
          variant="secondary"
          disabled={disabled}
          aria-label={`${text.change} ${label}`}
          onClick={onChange}
        >
          {text.change}
        </Button>
      )}
    </div>
  );
}

function CheckState({ check }: { check: SetupCheck }) {
  return (
    <span className={`studio-setup-check studio-setup-check-${check}`}>
      <i aria-hidden="true" />
      {{ ok: text.working, error: text.notWorking, not_configured: text.notSetUp }[check]}
    </span>
  );
}
