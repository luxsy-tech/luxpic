//! Typisierte Zugriffe auf die Rust-Kommandos.

import { invoke } from "@tauri-apps/api/core";

export interface CaptureResult {
  width: number;
  height: number;
}

export interface SaveTarget {
  path: string;
  format: string;
}

export interface OpenTarget {
  path: string;
  mime: string;
}

export interface RegionRequest {
  x: number;
  y: number;
  w: number;
  h: number;
  vw: number;
  vh: number;
}

/** Verfügbares Update aus dem Feed. */
export interface UpdateInfo {
  version: string;
  notes: string | null;
  /** Das Paket wurde bereits heruntergeladen und signiert geprüft. */
  downloaded: boolean;
}

/** Ein aufgenommenes oder bearbeitetes Video (Vorschau im Editor). */
export interface VideoInfo {
  path: string;
  name: string;
  width: number;
  height: number;
  seconds: number;
  frames: number;
}

/** Ausschnitt in Video-Pixeln (oben links + Größe). */
export interface VideoCrop {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Anfrage zum Schneiden/Zuschneiden eines Videos. */
export interface VideoExportRequest {
  input: string;
  /** Anfang in Millisekunden. */
  start: number;
  /** Ende in Millisekunden. */
  end: number;
  crop: VideoCrop | null;
}

export const api = {
  newCapture: () => invoke<void>("new_capture"),
  cancelCapture: () => invoke<void>("cancel_capture"),
  captureRegion: (r: RegionRequest) => invoke<CaptureResult>("capture_region", { ...r }),
  captureScrollRegion: (r: RegionRequest) =>
    invoke<CaptureResult>("capture_scroll_region", { ...r }),
  captureVideoRegion: (r: RegionRequest) => invoke<void>("capture_video_region", { ...r }),
  finishScroll: () => invoke<void>("finish_scroll"),
  finishVideo: () => invoke<void>("finish_video"),
  exportVideo: (req: VideoExportRequest) => invoke<VideoInfo>("export_video", { req }),
  getCaptureB64: () => invoke<string>("get_capture_b64"),
  copyImage: (b64: string) => invoke<void>("copy_image", { b64 }),
  pickSavePath: (name: string) => invoke<SaveTarget | null>("pick_save_path", { name }),
  write: (path: string, b64: string) => invoke<void>("write_file", { path, b64 }),
  pickOpenPath: () => invoke<OpenTarget | null>("pick_open_path"),
  readFileB64: (path: string) => invoke<string>("read_file_b64", { path }),
  listMonitors: () => invoke<Array<{ x: number; y: number; width: number; height: number; name: string }>>(
    "list_monitors",
  ),
  getSettings: () =>
    invoke<{ hotkey: string; default: string; registered: boolean; version: string; update_url: string }>(
      "get_settings",
    ),
  setHotkey: (accel: string) => invoke<string>("set_hotkey", { accel }),
  setUpdateUrl: (value: string) => invoke<string>("set_update_url", { value }),
  checkForUpdate: () => invoke<UpdateInfo | null>("check_for_update"),
  installUpdate: () => invoke<void>("install_update"),
  readClipboardImage: () =>
    invoke<{ b64: string; width: number; height: number } | null>("read_clipboard_image"),
  listHistory: () =>
    invoke<Array<{ path: string; name: string; mtime: number }>>("list_history"),
  saveToHistory: (b64: string) => invoke<string>("save_to_history", { b64 }),
  autostartStatus: () =>
    invoke<{ enabled: boolean; path: string }>("autostart_status"),
  setAutostart: (enabled: boolean) => invoke<boolean>("set_autostart", { enabled }),
  log: (message: string) =>
    invoke<void>("log_message", { message }).catch(() => {
      /* Logging ist optional */
    }),
};
