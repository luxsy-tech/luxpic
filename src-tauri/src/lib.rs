mod capture;
mod commands;
mod cursor;
mod scroll_capture;
mod video_capture;
mod video_edit;

use std::sync::Mutex;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use std::time::{Duration, SystemTime};

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{Emitter, Manager, PhysicalPosition, PhysicalSize, Runtime};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

/// Standard-Tastenkombination für eine neue Aufnahme.
pub const DEFAULT_HOTKEY: &str = "Ctrl+Shift+A";

/// Standard-Update-Feed (GitHub Releases, wie bei Luxbox) – gilt, solange
/// in den Einstellungen keine eigene URL eingetragen ist.
pub const DEFAULT_UPDATE_URL: &str =
    "https://github.com/luxsy-tech/luxpic/releases/latest/download/update.json";

/// Zustand der Anwendung (Zugriff aus Commands und Hotkey-Handler).
pub struct LuxState {
    /// Geometrie des sichtbaren Auswahl-Overlays (physische Pixel).
    pub overlay: Mutex<Option<OverlayInfo>>,
    /// Pfad und Größe des letzten Captures.
    pub capture: Mutex<Option<CaptureInfo>>,
    /// Derzeit registrierte Tastenkombination.
    pub hotkey: Mutex<String>,
    /// Heruntergeladenes Update (signiert verifiziert), wartet auf Installation.
    pub pending: Mutex<Option<PendingUpdate>>,
    /// Version, deren Download gerade läuft (verhindert Doppel-Downloads).
    pub downloading: Mutex<Option<String>>,
    /// Läuft gerade eine Scroll-Aufnahme? (Hotkey meldet dann „fertig")
    pub scroll_active: AtomicBool,
    /// Abbruch-Signal für die laufende Scroll-Aufnahme (Esc → verwerfen).
    pub scroll_abort: AtomicBool,
    /// Fertig-Signal für die laufende Scroll-Aufnahme (Enter/Hotkey).
    pub scroll_finish: AtomicBool,
    /// Zustand der laufenden Video-Aufnahme. Steht in einem `Arc`, weil die
    /// Aufnahme-Schleife in einem eigenen Thread läuft und darauf
    /// zugreifen muss (während das Kommando darauf wartet).
    pub video: Arc<VideoState>,
}

/// Steuersignale einer laufenden Video-Aufnahme.
pub struct VideoState {
    /// Läuft gerade eine Video-Aufnahme? (Hotkey meldet dann „beenden")
    pub active: AtomicBool,
    /// Abbruch-Signal (Esc → verwerfen, Datei wird gelöscht).
    pub abort: AtomicBool,
    /// Fertig-Signal (Enter/Hotkey → speichern).
    pub finish: AtomicBool,
}

impl VideoState {
    pub fn new() -> Self {
        Self {
            active: AtomicBool::new(false),
            abort: AtomicBool::new(false),
            finish: AtomicBool::new(false),
        }
    }
}

/// Ein im Hintergrund geladenes, signiertes Update.
pub struct PendingUpdate {
    pub update: tauri_plugin_updater::Update,
    pub bytes: Vec<u8>,
}

/// Persistente Einstellungen (settings.json im Konfigurationsverzeichnis).
#[derive(serde::Serialize, serde::Deserialize, Clone)]
pub struct Settings {
    pub hotkey: String,
    /// Feed-URL für Auto-Updates (leer = GitHub-Standard).
    #[serde(default)]
    pub update_url: String,
}

fn settings_path<R: Runtime>(app: &tauri::AppHandle<R>) -> Option<std::path::PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("settings.json"))
}

pub fn load_settings<R: Runtime>(app: &tauri::AppHandle<R>) -> Settings {
    if let Some(path) = settings_path(app) {
        if let Ok(text) = std::fs::read_to_string(&path) {
            if let Ok(settings) = serde_json::from_str::<Settings>(&text) {
                if !settings.hotkey.is_empty() {
                    return settings;
                }
            }
        }
    }
    Settings {
        hotkey: DEFAULT_HOTKEY.to_string(),
        update_url: DEFAULT_UPDATE_URL.to_string(),
    }
}

pub fn save_settings<R: Runtime>(
    app: &tauri::AppHandle<R>,
    settings: &Settings,
) -> Result<(), String> {
    let path =
        settings_path(app).ok_or_else(|| "Konfigurationsverzeichnis nicht gefunden.".to_string())?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("{e}"))?;
    }
    let json = serde_json::to_string_pretty(settings).map_err(|e| format!("{e}"))?;
    std::fs::write(&path, json).map_err(|e| format!("{e}"))
}

/// Aktion von Hotkey/Tray: Läuft eine Aufnahme, wird sie fertiggestellt –
/// sonst startet eine neue Auswahl.
pub fn trigger_capture<R: Runtime>(app: &tauri::AppHandle<R>) {
    use std::sync::atomic::Ordering;
    let state = app.state::<LuxState>();
    if state.scroll_active.load(Ordering::SeqCst) {
        state.scroll_finish.store(true, Ordering::SeqCst);
        eprintln!("[LuxPic] Hotkey: Scroll-Aufnahme fertigstellen");
        return;
    }
    if state.video.active.load(Ordering::SeqCst) {
        state.video.finish.store(true, Ordering::SeqCst);
        eprintln!("[LuxPic] Hotkey: Videoaufnahme beenden");
        return;
    }
    start_capture(app);
}

/// Registriert einen globalen Hotkey mit Aufnahme-Handler.
/// Fehler = ungültige Kombination oder bereits durch andere Belegung.
pub fn register_hotkey<R: Runtime>(app: &tauri::AppHandle<R>, accel: &str) -> Result<(), String> {
    let label = accel.to_string();
    app.global_shortcut()
        .on_shortcut(accel, move |app, _shortcut, event| {
            if event.state == ShortcutState::Pressed {
                eprintln!("[LuxPic] Hotkey ausgeloest ({label})");
                trigger_capture(app);
            }
        })
        .map_err(|e| format!("{e}"))
}

#[derive(Clone, Copy)]
pub struct OverlayInfo {
    pub x: i32,
    pub y: i32,
    pub w: u32,
    pub h: u32,
}

pub struct CaptureInfo {
    pub path: std::path::PathBuf,
    pub width: u32,
    pub height: u32,
}

/// Auswahl-Overlay über den gesamten (virtuellen) Bildschirm anzeigen.
pub fn start_capture<R: Runtime>(app: &tauri::AppHandle<R>) {
    let bounds = match capture::virtual_bounds() {
        Ok(b) => b,
        Err(e) => {
            eprintln!("[LuxPic] Monitore konnten nicht ermittelt werden: {e}");
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.show();
                let _ = win.set_focus();
                let _ = win.emit(
                    "capture:error",
                    format!("Bildschirm konnte nicht ermittelt werden: {e}"),
                );
            }
            return;
        }
    };

    let Some(win) = app.get_webview_window("overlay") else {
        eprintln!("[LuxPic] Overlay-Fenster fehlt.");
        return;
    };

    if let Err(e) = position_overlay(&win, bounds.x, bounds.y, bounds.w, bounds.h) {
        eprintln!("[LuxPic] Overlay konnte nicht angezeigt werden: {e}");
        return;
    }
    eprintln!(
        "[LuxPic] Overlay angezeigt: {}x{} at {},{}",
        bounds.w, bounds.h, bounds.x, bounds.y
    );

    *app.state::<LuxState>().overlay.lock().unwrap() = Some(OverlayInfo {
        x: bounds.x,
        y: bounds.y,
        w: bounds.w,
        h: bounds.h,
    });

    let _ = win.emit("overlay:begin", ());
}

fn position_overlay<R: Runtime>(
    win: &tauri::WebviewWindow<R>,
    x: i32,
    y: i32,
    w: u32,
    h: u32,
) -> Result<(), String> {
    let map = |e: tauri::Error| format!("{e}");
    win.set_position(PhysicalPosition::new(x, y)).map_err(map)?;
    win.set_size(PhysicalSize::new(w, h)).map_err(map)?;
    win.show().map_err(map)?;
    win.set_focus().map_err(map)?;

    // Windows kann nach dem Anzeigen DPI-bedingt anpassen – in dem Fall
    // einmal hart korrigieren, damit das Overlay genau den Bildschirm deckt.
    let needs_fix = match (win.outer_position(), win.inner_size()) {
        (Ok(p), Ok(s)) => p.x != x || p.y != y || s.width != w || s.height != h,
        _ => false,
    };
    if needs_fix {
        win.set_position(PhysicalPosition::new(x, y)).map_err(map)?;
        win.set_size(PhysicalSize::new(w, h)).map_err(map)?;
    }
    Ok(())
}

/// Overlay verstecken (Abbruch oder nach erfolgreicher Aufnahme).
pub fn hide_overlay<R: Runtime>(app: &tauri::AppHandle<R>) {
    if let Some(win) = app.get_webview_window("overlay") {
        let _ = win.hide();
    }
}

/// Overlay nach einem Fehler wieder zeigen (erneuter Versuch möglich).
pub fn show_overlay_window<R: Runtime>(app: &tauri::AppHandle<R>) {
    let Some(win) = app.get_webview_window("overlay") else {
        return;
    };
    let info = *app.state::<LuxState>().overlay.lock().unwrap();
    if let Some(info) = info {
        let _ = position_overlay(&win, info.x, info.y, info.w, info.h);
        let _ = win.emit("overlay:begin", ());
    }
}

fn setup_tray<R: Runtime>(app: &tauri::AppHandle<R>) -> tauri::Result<()> {
    let shot = MenuItem::with_id(app, "capture", "Neue Aufnahme", true, None::<&str>)?;
    let show = MenuItem::with_id(app, "show", "Editor öffnen", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Beenden", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(app, &[&shot, &show, &sep, &quit])?;

    let icon = match app.default_window_icon() {
        Some(icon) => icon.clone(),
        None => tauri::image::Image::from_bytes(include_bytes!("../icons/32x32.png"))
            .expect("eingebettetes Icon ist ungültig"),
    };

    TrayIconBuilder::with_id("main-tray")
        .icon(icon)
        .tooltip("LuxPic")
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "capture" => trigger_capture(app),
            "show" => {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.show();
                    let _ = win.unminimize();
                    let _ = win.set_focus();
                }
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .build(app)?;
    Ok(())
}

/// Temporäre Captures entfernen, die älter als 48 Stunden sind.
fn cleanup_captures<R: Runtime>(app: &tauri::AppHandle<R>) {
    let Ok(dir) = app.path().app_data_dir().map(|d| d.join("captures")) else {
        return;
    };
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let now = SystemTime::now();
    for entry in entries.flatten() {
        let Ok(md) = entry.metadata() else { continue };
        let Ok(modified) = md.modified() else { continue };
        let expired = now
            .duration_since(modified)
            .map(|d| d > Duration::from_secs(48 * 3600))
            .unwrap_or(false);
        if expired && md.is_file() {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

#[cfg(test)]
mod tests {
    use tauri_plugin_global_shortcut::ShortcutWrapper;

    fn parses(s: &str) -> bool {
        ShortcutWrapper::try_from(s).is_ok()
    }

    #[test]
    fn beschleuniger_strings() {
        let cases = [
            "Ctrl+Shift+A",
            "F8",
            "Ctrl+F2",
            "Alt+ArrowUp",
            "Ctrl+Space",
            "Ctrl+5",
            "Alt+Q",
            "Super+S",
            "Ctrl+Comma",
            "Ctrl+PrintScreen",
            "Alt+Shift+Enter",
            "Ctrl+PageUp",
            "Ctrl+Numpad5",
            "Ctrl+Shift+KeyB",
            "CmdOrControl+Shift+S",
            "Alt+Shift+Escape",
        ];
        for c in cases {
            println!("PARSE {c}: {}", parses(c));
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(LuxState {
            overlay: Mutex::new(None),
            capture: Mutex::new(None),
            hotkey: Mutex::new(DEFAULT_HOTKEY.to_string()),
            pending: Mutex::new(None),
            downloading: Mutex::new(None),
            scroll_active: AtomicBool::new(false),
            scroll_abort: AtomicBool::new(false),
            scroll_finish: AtomicBool::new(false),
            video: Arc::new(VideoState::new()),
        })
        .setup(|app| {
            let handle = app.handle().clone();

            if let Err(e) = setup_tray(&handle) {
                eprintln!("[LuxPic] Tray konnte nicht erstellt werden: {e}");
            }

            // Autostart (--hidden): Fenster bleibt im Tray (nur Hotkey aktiv).
            // Regulärer Start: Editor wie gewohnt anzeigen.
            if !std::env::args().any(|a| a == "--hidden") {
                if let Some(win) = handle.get_webview_window("main") {
                    let _ = win.show();
                    let _ = win.unminimize();
                    let _ = win.set_focus();
                }
            }

            // Hotkey: gespeicherte Einstellung zuerst, sonst Standard.
            let stored = load_settings(&handle);
            let mut candidates: Vec<&str> = vec![stored.hotkey.as_str(), DEFAULT_HOTKEY];
            candidates.dedup();
            let mut aktiv: Option<String> = None;
            for cand in candidates {
                match register_hotkey(&handle, cand) {
                    Ok(()) => {
                        aktiv = Some(cand.to_string());
                        break;
                    }
                    Err(e) => eprintln!("[LuxPic] Hotkey {cand} nicht verfügbar: {e}"),
                }
            }
            let aktiv = aktiv.unwrap_or_else(|| DEFAULT_HOTKEY.to_string());
            *handle.state::<LuxState>().hotkey.lock().unwrap() = aktiv.clone();
            eprintln!("[LuxPic] Hotkey registriert: {aktiv}");

            cleanup_captures(&handle);
            Ok(())
        })
        .on_window_event(|window, event| {
            // Editor schließen → im Tray weiterlaufen (Hotkey bleibt aktiv).
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::new_capture,
            commands::cancel_capture,
            commands::capture_region,
            commands::capture_scroll_region,
            commands::capture_video_region,
            commands::finish_scroll,
            commands::finish_video,
            commands::export_video,
            commands::get_capture_b64,
            commands::copy_image,
            commands::pick_save_path,
            commands::pick_open_path,
            commands::read_file_b64,
            commands::write_file,
            commands::list_monitors,
            commands::log_message,
            commands::get_settings,
            commands::set_hotkey,
            commands::read_clipboard_image,
            commands::set_update_url,
            commands::check_for_update,
            commands::install_update,
            commands::list_history,
            commands::save_to_history,
            commands::autostart_status,
            commands::set_autostart,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
