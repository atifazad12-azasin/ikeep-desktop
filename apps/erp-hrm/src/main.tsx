import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { BootGuard, LicenseGate } from "@ikeep/core";
import "./styles.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <BootGuard><LicenseGate>
      <App />
    </LicenseGate></BootGuard>
  </React.StrictMode>,
);
