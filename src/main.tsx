import React from "react";
import { createRoot } from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
import Editor from "./editor/Editor";
import Overlay from "./overlay/Overlay";
import { api } from "./api";
import { initLang } from "./i18n";
import "./styles.css";

// Spracheinstellung aus dem lokalen Speicher (oder Systemsprache) übernehmen.
initLang();

// Fehler sichtbar machen ( landen in der Konsole des Tauri-Prozesses )
window.addEventListener("error", (e) => {
  void api.log(`error: ${e.message} (${e.filename ?? ""}:${e.lineno ?? 0})`);
});
window.addEventListener("unhandledrejection", (e) => {
  void api.log(`rejection: ${String(e.reason)}`);
});

function currentLabel(): string {
  try {
    return getCurrentWindow().label;
  } catch {
    return "main"; // z. B. reiner Vite-Dev-Modus ohne Tauri
  }
}

const isOverlay = currentLabel() === "overlay";

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {isOverlay ? <Overlay /> : <Editor />}
  </React.StrictMode>,
);
