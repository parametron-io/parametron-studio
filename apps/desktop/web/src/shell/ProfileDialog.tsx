import type { AuthStatusResponse } from "../lib/ipc";
import type { ThemePreference } from "../theme/theme";
import { Button, Dialog, ThemeSwitcher, catalogue } from "../ui";

export interface ProfileDialogProps {
  open: boolean;
  onClose: () => void;
  auth: AuthStatusResponse | null;
  authBusy: boolean;
  onSignOut: () => void;
  themePreference: ThemePreference;
  onThemeChange: (preference: ThemePreference) => void;
}

export function ProfileDialog({
  open,
  onClose,
  auth,
  authBusy,
  onSignOut,
  themePreference,
  onThemeChange,
}: ProfileDialogProps) {
  const authenticated = Boolean(auth?.authenticated);
  return (
    <Dialog
      open={open}
      title={catalogue.profile.title}
      onClose={onClose}
      footer={
        authenticated ? (
          <Button variant="secondary" disabled={authBusy} onClick={onSignOut}>
            {catalogue.profile.signOut}
          </Button>
        ) : undefined
      }
    >
      <div className="studio-profile-dialog">
        <div className="studio-profile-summary">
          {authenticated && auth?.user ? (
            <>
              <span className="studio-meta-label">{catalogue.profile.signedInLabel}</span>
              <strong>{auth.user.username}</strong>
              <span className="studio-muted">{auth.user.email}</span>
            </>
          ) : (
            <span className="studio-muted">{catalogue.profile.notSignedIn}</span>
          )}
        </div>
        <ThemeSwitcher preference={themePreference} onChange={onThemeChange} />
      </div>
    </Dialog>
  );
}
