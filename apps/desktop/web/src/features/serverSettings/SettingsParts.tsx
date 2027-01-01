import type { ReactNode } from "react";

import type { SettingsTree, SettingValue } from "../../lib/adminSettings";
import { Button, Dialog, catalogue } from "../../ui";
import { Box, CopyButton } from "../admin/AdminParts";
import { fill } from "../admin/adminText";
import { TimeZonePicker } from "./TimeZonePicker";
import { choicesOf, controlId, fileSize, settingOf, valueText, type SettingKey } from "./settingsText";

const text = catalogue.serverSettings;

/** Label and hint on the left, the control on the right, and what is wrong below. */
export function Row({
  id,
  label,
  tag,
  hint,
  changed = false,
  narrow = false,
  error,
  note,
  children,
}: {
  /** Of the control. Without it the label is only text. */
  id?: string;
  label: string;
  /** After the label. */
  tag?: string;
  hint: string;
  changed?: boolean;
  /** The control is small and stays beside the label in a small window. */
  narrow?: boolean;
  error?: string;
  note?: ReactNode;
  children: ReactNode;
}) {
  const name = id ?? "settings-logo";
  return (
    <div
      className={`settings-row${changed ? " settings-row-changed" : ""}${narrow ? " settings-row-narrow" : ""}`}
    >
      <div>
        {id && !narrow ? (
          <label htmlFor={id}>{label}</label>
        ) : (
          <span className="settings-label" id={`${name}-label`}>
            {label}
          </span>
        )}
        {tag && (
          <>
            {" "}
            <span className="settings-tag settings-tag-warn">{tag}</span>
          </>
        )}
        <p className="admin-hint" id={`${name}-hint`}>
          {hint}
          {changed && <span className="admin-hidden"> {text.notSaved}</span>}
        </p>
      </div>
      <div className="settings-control">{children}</div>
      {error && (
        <p className="ui-field-error settings-wide" id={`${name}-error`} role="alert">
          {error}
        </p>
      )}
      {note && <p className="admin-warn settings-wide" id={`${name}-note`}>{note}</p>}
    </div>
  );
}

/** One setting. The kind of its control follows from its value. */
export function Setting({
  setting,
  saved,
  value,
  changed,
  error,
  note,
  paused,
  onChange,
}: {
  setting: SettingKey;
  saved: SettingValue;
  value: SettingValue;
  changed: boolean;
  error?: string;
  /** What someone else chose meanwhile. */
  note?: string;
  paused: boolean;
  onChange: (value: SettingValue) => void;
}) {
  const id = controlId(setting);
  const choices = choicesOf(setting, [saved, value]);
  const describedBy = [`${id}-hint`, error && `${id}-error`, note && `${id}-note`]
    .filter(Boolean)
    .join(" ");
  const common = {
    id,
    "aria-describedby": describedBy,
    "aria-invalid": error ? true : undefined,
  } as const;
  const invalid = error ? " ui-input-invalid" : "";
  return (
    <Row
      id={id}
      label={text.labels[setting]}
      hint={text.hints[setting]}
      changed={changed}
      narrow={typeof value === "boolean"}
      error={error}
      note={note}
    >
      {typeof value === "boolean" ? (
        <button
          type="button"
          className="settings-switch"
          role="switch"
          aria-checked={value}
          aria-labelledby={`${id}-label`}
          aria-disabled={paused || undefined}
          {...common}
          onClick={() => {
            if (!paused) onChange(!value);
          }}
        />
      ) : setting === "company.time_zone" ? (
        <TimeZonePicker
          id={id}
          value={String(value)}
          describedBy={describedBy}
          invalid={Boolean(error)}
          readOnly={paused}
          onChange={onChange}
        />
      ) : choices ? (
        <select
          {...common}
          className={`ui-input ui-select${invalid}`}
          value={String(value)}
          disabled={paused}
          onChange={(event) => {
            const chosen = choices.find((choice) => choice.value === event.target.value);
            if (chosen) onChange(chosen.setting);
          }}
        >
          {choices.map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </select>
      ) : (
        <input
          {...common}
          className={`ui-input${invalid}`}
          value={String(value)}
          maxLength={setting === "company.name" ? 80 : undefined}
          readOnly={paused}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </Row>
  );
}

const Tag = ({ children }: { children: ReactNode }) => (
  <span className="settings-tag">{children}</span>
);

/** What a project made now would be like, with the changes that are not saved yet. */
export function Preview({ settings }: { settings: SettingsTree }) {
  const words = text.preview;
  const at = (key: SettingKey) => settingOf(settings, key);
  const shown = (key: SettingKey) => valueText(key, at(key));
  const number = (key: SettingKey) => at(key) as number | null;

  const visibility = shown("defaults.project.visibility");
  const approvals = number("defaults.project.approvals") ?? 0;
  const again = at("defaults.project.ask_again") ? words.again : "";
  const repositories = number("defaults.project.max_repositories");
  const storage = number("defaults.project.storage_limit_gb");
  const file = number("defaults.repository.max_file_mb");
  const projects = number("defaults.user.max_projects");
  return (
    <Box title={words.title}>
      <div className="settings-preview">
        <div className="settings-preview-name">
          <b>{words.project}</b>
          <Tag>{visibility}</Tag>
        </div>
        <p>
          {approvals === 0
            ? words.noApproval
            : fill(approvals === 1 ? words.approvalOne : words.approval, {
                count: String(approvals),
                again,
              })}
        </p>
        <p>
          {fill(words.room, {
            repositories:
              repositories === null
                ? words.anyRepositories
                : repositories === 1
                  ? words.oneRepository
                  : fill(words.repositories, { count: String(repositories) }),
            storage:
              storage === null
                ? words.anyStorage
                : valueText("defaults.project.storage_limit_gb", storage),
          })}
        </p>
        <hr />
        <div className="settings-preview-name">
          <b>{words.repository}</b>
          <Tag>
            {at("defaults.repository.visibility") === "project"
              ? visibility
              : shown("defaults.repository.visibility")}
          </Tag>
        </div>
        <p>
          {words.startsOn}
          <span className="admin-mono">{shown("defaults.repository.main_branch")}</span>.{" "}
          {file === null ? words.anyFile : fill(words.files, { size: fileSize(file) })}{" "}
          {at("defaults.repository.delete_merged_branch")
            ? words.branchDeleted
            : words.branchStays}
        </p>
      </div>
      <p className="admin-hint">
        {fill(words.who, {
          limit:
            projects === null
              ? words.anyProjects
              : fill(words.projects, { count: String(projects) }),
        })}
      </p>
    </Box>
  );
}

export function YamlDialog({ yaml, onClose }: { yaml: string; onClose: () => void }) {
  return (
    <Dialog
      open
      className="admin-dialog settings-yaml"
      closeButton={false}
      title={text.yamlTitle}
      onClose={onClose}
      footer={
        <>
          <CopyButton
            text={yaml}
            label={text.copy}
            done={text.copied}
            component="server-settings-copy"
          />
          <Button data-dialog-focus onClick={onClose}>
            {text.close}
          </Button>
        </>
      }
    >
      <p className="admin-muted">{text.yamlText}</p>
      {/* The keyboard can scroll it. */}
      <pre className="admin-mono" tabIndex={0} aria-label={text.yamlTitle}>
        {yaml}
      </pre>
    </Dialog>
  );
}

export function LeaveDialog({ onStay, onLeave }: { onStay: () => void; onLeave: () => void }) {
  return (
    <Dialog
      open
      className="admin-dialog"
      closeButton={false}
      title={text.leaveTitle}
      onClose={onStay}
      footer={
        <>
          <Button variant="secondary" data-dialog-focus onClick={onStay}>
            {text.stay}
          </Button>
          <Button variant="danger" onClick={onLeave}>
            {text.leave}
          </Button>
        </>
      }
    >
      <p>{text.leaveText}</p>
    </Dialog>
  );
}
