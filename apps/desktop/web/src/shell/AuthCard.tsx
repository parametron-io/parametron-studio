import type { FormEvent, ReactNode } from "react";

import markOnDark from "../assets/brand/parametron-mark-on-dark.svg";
import markOnLight from "../assets/brand/parametron-mark-on-light.svg";
import { catalogue } from "../ui";

export interface AuthCardProps {
  label: string;
  /** Shown over a page that stays in memory. */
  overlay?: boolean;
  onSubmit?: (event: FormEvent) => void;
  children: ReactNode;
}

/** Page with one centred form, used before the user is signed in. */
export function AuthCard({ label, overlay = false, onSubmit, children }: AuthCardProps) {
  return (
    <main
      className={`studio-auth-screen${overlay ? " studio-auth-overlay" : ""}`}
      id={overlay ? undefined : "studio-main"}
    >
      <form
        className="studio-auth-card"
        aria-label={label}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit?.(event);
        }}
      >
        <AuthBrand />
        {children}
      </form>
    </main>
  );
}

export function AuthBrand() {
  return (
    <div className="studio-auth-brand">
      <span className="studio-auth-mark" aria-hidden="true">
        <img className="studio-brand-mark-dark" src={markOnDark} alt="" width="32" height="32" />
        <img className="studio-brand-mark-light" src={markOnLight} alt="" width="32" height="32" />
      </span>
      <span>{catalogue.connect.brand}</span>
    </div>
  );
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

/** Logo of a company, or the first letters of its name. */
export function CompanyMark({ name, logo }: { name: string; logo?: string }) {
  return (
    <span className="studio-auth-logo" aria-hidden="true">
      {logo ? <img src={logo} alt="" /> : initialsOf(name)}
    </span>
  );
}

export function BusyLabel({ children }: { children: ReactNode }) {
  return (
    <span className="studio-auth-busy">
      <i className="studio-auth-spinner" aria-hidden="true" />
      {children}
    </span>
  );
}
