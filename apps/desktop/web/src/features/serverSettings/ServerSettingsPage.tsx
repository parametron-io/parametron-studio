import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

import {
  adminSettingsChangedBy,
  adminSettingsGet,
  adminSettingsLogo,
  adminSettingsSave,
  type AdminSettings,
  type SettingsPerson,
  type SettingValue,
} from "../../lib/adminSettings";
import type { AuthConnectionRequest } from "../../lib/ipc";
import { errorCodeOf } from "../../lib/requestStatus";
import { rememberSettingsSeen } from "../../lib/studioState";
import { logoBase64, readLogo } from "../../lib/serverSetup";
import type { SetupCompany } from "../../lib/setup";
import { showToast } from "../../lib/toast";
import { BusyLabel, CompanyMark } from "../../shell/AuthCard";
import type { AppRoute } from "../../shell/route";
import { Button, Dialog, ErrorNote, catalogue } from "../../ui";
import { AdminPage, type AdminView } from "../admin/AdminPage";
import { ActionButton, Box, LinkButton } from "../admin/AdminParts";
import { adminPageStatus } from "../admin/adminStatus";
import { fill } from "../admin/adminText";
import { useAdminData } from "../admin/useAdminData";
import { useRequest } from "../admin/useRequest";
import { Preview, Row, Setting, YamlDialog } from "./SettingsParts";
import {
  BOXES,
  SETTING_KEYS,
  changedKeys,
  controlId,
  problemText,
  refusedSetting,
  settingErrors,
  settingOf,
  valueText,
  withDrafts,
  type Drafts,
  type FieldErrors,
  type SettingKey,
} from "./settingsText";
import "./settings.css";

const text = catalogue.serverSettings;
const PAGE_INTERVAL_MS = 15000;

export interface ServerSettingsPageProps {
  connection: AuthConnectionRequest;
  authenticated: boolean;
  isInstanceAdmin: boolean;
  /** Another request, or the computer, has no connection. */
  offline: boolean;
  /** What the rest of Studio shows of the company. */
  company?: SetupCompany;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onNavigate: (route: AppRoute) => void;
  /** The company may be different now. `known` is already sure. */
  onCompanyChanged: (known?: Partial<SetupCompany>) => void;
  /** There are changes that are not saved. */
  onUnsaved: (unsaved: boolean) => void;
  /** The server answered. */
  onAnswer: () => void;
  /** The server says that the user is not an administrator. */
  onForbidden: () => void;
}

interface Loaded extends AdminSettings {
  /** Who made this revision, when it is not the one the page shows. */
  changedBy?: SettingsPerson;
}

/** Someone else saved while there were changes here. */
interface Conflict {
  by?: SettingsPerson;
  /** Settings that both changed. */
  keys: SettingKey[];
}

/** An empty `logo` asks whether to remove it. */
type LogoQuestion = { logo: string };

async function whoChanged(connection: AuthConnectionRequest): Promise<SettingsPerson | undefined> {
  // The name is only an extra: without it the page says "Someone".
  return adminSettingsChangedBy(connection).catch(() => undefined);
}

/** The company, and what new projects, repositories and users start with. */
export function ServerSettingsPage({
  connection,
  authenticated,
  isInstanceAdmin,
  offline,
  company,
  headingRef,
  onNavigate,
  onCompanyChanged,
  onUnsaved,
  onAnswer,
  onForbidden,
}: ServerSettingsPageProps) {
  /** What the page shows. New answers wait while something is saved. */
  const [base, setBase] = useState<Loaded | null>(null);
  const [drafts, setDrafts] = useState<Drafts>({});
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [logoError, setLogoError] = useState<string>();
  const [question, setQuestion] = useState<LogoQuestion | null>(null);
  const [yamlOpen, setYamlOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const logoButtonRef = useRef<HTMLButtonElement>(null);
  const activeRef = useRef(true);
  const baseRef = useRef<Loaded | null>(null);
  useEffect(() => {
    baseRef.current = base;
  }, [base]);
  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
    };
  }, []);

  const load = useCallback(async (): Promise<Loaded> => {
    const answer = await adminSettingsGet(connection);
    const shown = baseRef.current;
    return shown && shown.revision !== answer.revision
      ? { ...answer, changedBy: await whoChanged(connection) }
      : answer;
  }, [connection]);
  const { data, error, refresh, change } = useAdminData({
    load,
    enabled: authenticated && isInstanceAdmin,
    interval: PAGE_INTERVAL_MS,
    onAnswer,
    onForbidden,
  });
  const settingsRequest = useRequest("server-settings-save", problemText);
  const logoRequest = useRequest("server-settings-logo", problemText);
  const busy = settingsRequest.busy || logoRequest.busy;

  /** Show what someone else saved, with the changes made here on top. */
  const showNewer = (next: Loaded) => {
    setBase(next);
    if (!base) {
      return 0;
    }
    const kept = changedKeys(base.settings, drafts).filter((key) =>
      changedKeys(next.settings, drafts).includes(key),
    );
    setDrafts(Object.fromEntries(kept.map((key) => [key, drafts[key]])));
    if (next.revision !== base.revision) {
      const both = kept.filter(
        (key) =>
          conflict?.keys.includes(key) ||
          settingOf(base.settings, key) !== settingOf(next.settings, key),
      );
      setConflict(kept.length > 0 ? { by: next.changedBy, keys: both } : null);
    }
    return kept.length;
  };
  if (data && data !== base && !busy) {
    showNewer(data);
  }

  const changed = base ? changedKeys(base.settings, drafts) : [];
  const unsaved = changed.length > 0;
  useEffect(() => {
    onUnsaved(unsaved);
    return () => onUnsaved(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unsaved]);
  const revision = base ? (base.revision ?? "") : null;
  useEffect(() => {
    if (revision !== null) {
      onCompanyChanged();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revision]);

  const loaded = data !== null;
  useEffect(() => {
    if (loaded) {
      // A step for a new server on the overview.
      rememberSettingsSeen(connection.baseUrl);
    }
  }, [loaded, connection.baseUrl]);

  const status = adminPageStatus({ authenticated, isInstanceAdmin, offline, error });
  const { paused } = status;

  /** The answer to a save made here. */
  const showOwn = (answer: AdminSettings) => {
    change(() => answer);
    setBase(answer);
  };
  const edit = (key: SettingKey, value: SettingValue) => {
    setDrafts((previous) => ({ ...previous, [key]: value }));
    setErrors((previous) => ({ ...previous, [key]: undefined }));
  };
  const refuse = (found: FieldErrors) => {
    setErrors(found);
    const first = SETTING_KEYS.find((key) => found[key]);
    if (first) {
      document.getElementById(controlId(first))?.focus();
    }
  };
  const forget = () => {
    setDrafts({});
    setErrors({});
    setConflict(null);
    // The bar goes, so the focus needs another place.
    headingRef.current?.focus({ preventScroll: true });
  };

  const save = () => {
    if (!base) {
      return;
    }
    const settings = withDrafts(base.settings, drafts);
    const found = settingErrors(settings, changed);
    if (Object.keys(found).length > 0) {
      refuse(found);
      return;
    }
    void settingsRequest.run(
      text.failed.save,
      async () => {
        try {
          const answer = await adminSettingsSave({
            connection,
            revision: base.revision,
            settings,
          });
          return { answer, saved: true };
        } catch (problem: unknown) {
          if (errorCodeOf(problem) !== "settings_changed") {
            throw problem;
          }
          const [answer, changedBy] = await Promise.all([
            adminSettingsGet(connection),
            whoChanged(connection),
          ]);
          return { answer: { ...answer, changedBy }, saved: false };
        }
      },
      ({ answer, saved }) => {
        if (saved) {
          showOwn(answer);
          onCompanyChanged({ name: String(settingOf(answer.settings, "company.name")) });
          showToast(text.saved);
          // What was changed while it was saved stays.
          const sent = drafts;
          setDrafts((now) =>
            Object.fromEntries(
              Object.entries(now).filter(([key, value]) => sent[key as SettingKey] !== value),
            ),
          );
          setErrors({});
          setConflict(null);
          headingRef.current?.focus({ preventScroll: true });
        } else {
          change(() => answer);
          if (showNewer(answer) === 0) {
            const { changedBy } = answer as Loaded;
            showToast((changedBy?.username ?? text.someone) + text.changedMeantime);
          }
        }
      },
      (problem) => {
        const refused = refusedSetting(problem);
        if (refused) {
          refuse(refused);
        }
        return Boolean(refused);
      },
    );
  };

  const chooseLogo = async (file: File) => {
    const result = await readLogo(file);
    if (!activeRef.current) {
      return;
    }
    if ("problem" in result) {
      setLogoError(
        result.problem === "pixels"
          ? catalogue.serverSetup.logoPixels
          : catalogue.serverSetup.logoFile,
      );
    } else {
      setLogoError(undefined);
      setQuestion({ logo: result.logo });
    }
  };
  const saveLogo = ({ logo }: LogoQuestion) =>
    logoRequest.run(
      logo ? text.failed.logo : text.failed.remove,
      () =>
        adminSettingsLogo({ connection, revision: base?.revision, logoBase64: logoBase64(logo) }),
      (answer) => {
        showOwn(answer);
        onCompanyChanged({ logo: logo || undefined });
        setQuestion(null);
        setLogoError(undefined);
        showToast(logo ? text.logoSaved : text.logoRemoved);
      },
      (problem) => {
        if (errorCodeOf(problem) === "settings_changed") {
          void refresh();
        }
        if (errorCodeOf(problem) !== "invalid_request") {
          return false;
        }
        // The server checks the picture itself once more.
        setQuestion(null);
        setLogoError(catalogue.serverSetup.logoFile);
        return true;
      },
    );

  const viewOf = (loaded: Loaded): AdminView => {
    const settings = withDrafts(loaded.settings, drafts);
    const by = conflict?.by;
    const setting = (key: SettingKey) => (
      <Setting
        key={key}
        setting={key}
        saved={settingOf(loaded.settings, key)}
        value={drafts[key] ?? (key in drafts ? null : settingOf(loaded.settings, key))}
        changed={changed.includes(key)}
        error={errors[key]}
        note={
          conflict?.keys.includes(key) && changed.includes(key)
            ? fill(text.changedValue, {
                name: by?.username ?? text.someone,
                value: valueText(key, settingOf(loaded.settings, key)),
              })
            : undefined
        }
        paused={paused}
        onChange={(value) => edit(key, value)}
      />
    );
    const both = conflict?.keys.filter((key) => changed.includes(key)) ?? [];
    const noCompany = loaded.settings.company ? undefined : text.logoNeedsCompany;
    return {
      title: text.title,
      lead: text.lead,
      actions: (
        <Button variant="secondary" onClick={() => setYamlOpen(true)}>
          {text.view}
        </Button>
      ),
      body: (
        <>
          <div className="settings-columns">
            <div className="admin-column">
              <Box title={text.boxes.company} rows>
                {setting("company.name")}
                <Row label={text.logo} hint={noCompany ?? text.logoHint} error={logoError}>
                  {loaded.hasLogo && company?.logo && (
                    <CompanyMark name={company.name} logo={company.logo} />
                  )}
                  <ActionButton
                    ref={logoButtonRef}
                    variant="secondary"
                    paused={paused}
                    reason={noCompany}
                    aria-describedby="settings-logo-label settings-logo-hint"
                    onClick={() => fileRef.current?.click()}
                  >
                    {loaded.hasLogo ? text.change : text.choosePicture}
                  </ActionButton>
                  {loaded.hasLogo && (
                    <ActionButton
                      variant="secondary"
                      paused={paused}
                      aria-label={text.removeLabel}
                      onClick={() => setQuestion({ logo: "" })}
                    >
                      {text.remove}
                    </ActionButton>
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
                        void chooseLogo(file);
                      }
                    }}
                  />
                </Row>
                {setting("company.time_zone")}
              </Box>
              {BOXES.map(([box, keys]) => (
                <Box key={box} title={text.boxes[box]} rows>
                  {keys.map(setting)}
                </Box>
              ))}
            </div>
            <Preview settings={settings} />
          </div>
          {unsaved && (
            <div className="settings-save">
              {conflict && (
                <div role="status">
                  <p>
                    {by ? (
                      <LinkButton
                        onClick={() =>
                          onNavigate({ name: "user", userId: by.id, username: by.username })
                        }
                      >
                        {by.username}
                      </LinkButton>
                    ) : (
                      text.someone
                    )}
                    {text.changedMeantime} {text.changedKept}
                  </p>
                  {both.length > 0 && (
                    <p>
                      {fill(text.changedBoth, {
                        names: both.map((key) => text.labels[key]).join(", "),
                      })}
                    </p>
                  )}
                </div>
              )}
              {settingsRequest.error && <ErrorNote error={settingsRequest.error} />}
              <div className="settings-save-actions">
                <span role="status">
                  {changed.length === 1
                    ? text.unsavedOne
                    : fill(text.unsaved, { count: String(changed.length) })}
                </span>
                <Button variant="secondary" disabled={busy} onClick={forget}>
                  {text.discard}
                </Button>
                <ActionButton paused={paused} disabled={busy} onClick={save}>
                  {settingsRequest.busy ? <BusyLabel>{text.save}</BusyLabel> : text.save}
                </ActionButton>
              </div>
            </div>
          )}
        </>
      ),
    };
  };

  return (
    <>
      <AdminPage
        name={text.title}
        view={base && viewOf(base)}
        loaded={base !== null}
        error={error}
        errorTitle={text.errorTitle}
        errorText={text.errorText}
        status={status}
        headingRef={headingRef}
        onRetry={() => void refresh()}
      />
      {yamlOpen && base && !status.denied && (
        <YamlDialog yaml={base.text} onClose={() => setYamlOpen(false)} />
      )}
      {question && base && !status.denied && (
        <Dialog
          open
          className="admin-dialog"
          closeButton={false}
          title={question.logo ? text.useTitle : text.removeTitle}
          onClose={() => {
            if (!logoRequest.busy) {
              setQuestion(null);
              logoButtonRef.current?.focus();
            }
          }}
          footer={
            <>
              <Button
                variant="secondary"
                disabled={logoRequest.busy}
                data-dialog-focus
                onClick={() => setQuestion(null)}
              >
                {text.cancel}
              </Button>
              <ActionButton
                variant={question.logo ? "primary" : "danger"}
                paused={paused}
                disabled={busy}
                onClick={() => void saveLogo(question)}
              >
                {logoRequest.busy ? (
                  <BusyLabel>{question.logo ? text.use : text.remove}</BusyLabel>
                ) : question.logo ? (
                  text.use
                ) : (
                  text.remove
                )}
              </ActionButton>
            </>
          }
        >
          {question.logo && (
            <div className="settings-logo-preview">
              <CompanyMark name="" logo={question.logo} />
            </div>
          )}
          <p>{question.logo ? text.useText : text.removeText}</p>
          {logoRequest.error && <ErrorNote error={logoRequest.error} />}
        </Dialog>
      )}
    </>
  );
}
