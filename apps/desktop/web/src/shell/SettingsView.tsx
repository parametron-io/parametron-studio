import type { FormEvent } from "react";

import type { AuthConnectionRequest, AuthStatusResponse } from "../lib/ipc";
import { Button, ErrorMessage, Input, catalogue } from "../ui";

export interface SettingsViewProps {
  draftConnection: AuthConnectionRequest;
  onDraftConnectionChange: (connection: AuthConnectionRequest) => void;
  onApplyConnection: (event: FormEvent) => void;
  auth: AuthStatusResponse | null;
  authError: string | null;
  authBusy: boolean;
  username: string;
  password: string;
  onUsernameChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
  onSignIn: (event: FormEvent) => void;
  onSignOut: () => void;
  diagnosticsBusy: boolean;
  onExportDiagnostics: () => void;
}

export function SettingsView({
  draftConnection,
  onDraftConnectionChange,
  onApplyConnection,
  auth,
  authError,
  authBusy,
  username,
  password,
  onUsernameChange,
  onPasswordChange,
  onSignIn,
  onSignOut,
  diagnosticsBusy,
  onExportDiagnostics,
}: SettingsViewProps) {
  const authenticated = Boolean(auth?.authenticated);
  return (
    <div className="studio-settings-grid">
      <section className="studio-card studio-settings-card" aria-label={catalogue.settings.connectionTitle}>
        <h2>{catalogue.settings.connectionTitle}</h2>
        <p>{catalogue.settings.connectionDescription}</p>
        <form className="studio-settings-form" onSubmit={onApplyConnection}>
          <Input
            label={catalogue.settings.serverUrl}
            type="url"
            value={draftConnection.baseUrl}
            onChange={(event) =>
              onDraftConnectionChange({
                ...draftConnection,
                baseUrl: event.target.value,
              })
            }
            placeholder="https://pdm.example.com"
          />
          <label className="studio-checkbox">
            <input
              type="checkbox"
              checked={Boolean(draftConnection.allowInsecureHttp)}
              onChange={(event) =>
                onDraftConnectionChange({
                  ...draftConnection,
                  allowInsecureHttp: event.target.checked,
                })
              }
            />
            {catalogue.settings.allowInsecureHttp}
          </label>
          <div className="studio-settings-actions">
            <Button type="submit">{catalogue.settings.applyConnection}</Button>
          </div>
        </form>
      </section>

      <section className="studio-card studio-settings-card" aria-label={catalogue.settings.accountTitle}>
        <h2>{catalogue.settings.accountTitle}</h2>
        {authError && <ErrorMessage message={authError} />}
        {authenticated && auth?.user ? (
          <div className="studio-auth-row">
            <span>
              {catalogue.settings.signedInAs} <strong>{auth.user.username}</strong> ({auth.user.email})
            </span>
            <Button variant="secondary" disabled={authBusy} onClick={onSignOut}>
              {catalogue.settings.signOut}
            </Button>
          </div>
        ) : (
          <form className="studio-settings-form" onSubmit={onSignIn}>
            <Input
              label={catalogue.settings.username}
              autoComplete="username"
              value={username}
              onChange={(event) => onUsernameChange(event.target.value)}
            />
            <Input
              label={catalogue.settings.password}
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => onPasswordChange(event.target.value)}
            />
            <div className="studio-settings-actions">
              <Button type="submit" disabled={authBusy || !username || !password}>
                {catalogue.settings.signIn}
              </Button>
            </div>
          </form>
        )}
      </section>

      <section className="studio-card studio-settings-card" aria-label={catalogue.settings.diagnosticsTitle}>
        <h2>{catalogue.settings.diagnosticsTitle}</h2>
        <p>{catalogue.settings.diagnosticsDescription}</p>
        <div className="studio-settings-actions">
          <Button
            variant="secondary"
            disabled={diagnosticsBusy}
            onClick={onExportDiagnostics}
          >
            {catalogue.settings.exportDiagnostics}
          </Button>
        </div>
      </section>
    </div>
  );
}
