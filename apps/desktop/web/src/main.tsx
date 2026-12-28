import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./App";
import {
  applyResolvedTheme,
  loadThemePreference,
  resolveTheme,
  systemPrefersLight,
} from "./theme/theme";

// Apply the stored or System-resolved theme before React renders to avoid a
// dark first-frame flash when the persisted preference/system theme is light.
applyResolvedTheme(resolveTheme(loadThemePreference(), systemPrefersLight()));

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("root element is missing");
}

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
