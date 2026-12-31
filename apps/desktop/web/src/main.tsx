import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./App";
import { setUpBrowserMenu } from "./lib/browserMenu";

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("root element is missing");
}

setUpBrowserMenu();

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
