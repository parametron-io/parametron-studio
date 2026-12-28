import { useId } from "react";

import { catalogue } from "./catalogue";
import type { ThemePreference } from "../theme/theme";

export interface ThemeSwitcherProps {
  preference: ThemePreference;
  onChange: (preference: ThemePreference) => void;
}

export function ThemeSwitcher({ preference, onChange }: ThemeSwitcherProps) {
  const labelId = useId();
  const options: Array<{ value: ThemePreference; label: string }> = [
    { value: "system", label: catalogue.theme.system },
    { value: "dark", label: catalogue.theme.dark },
    { value: "light", label: catalogue.theme.light },
  ];
  return (
    <div className="ui-theme-switcher">
      <span id={labelId} className="ui-theme-label">
        {catalogue.theme.label}
      </span>
      <div className="ui-theme-options" role="group" aria-labelledby={labelId}>
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            className={`ui-theme-option${preference === option.value ? " ui-theme-option-active" : ""}`}
            aria-pressed={preference === option.value}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}
