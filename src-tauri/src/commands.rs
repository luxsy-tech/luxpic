//! IPC-Kommandos für das Frontend.

use std::borrow::Cow;
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_global_shortcut::GlobalShortcutExt;

use crate::{
    capture,
    cursor::CursorPainter,
    scroll_capture,
    video_capture::VideoRecorder,
    CaptureInfo, LuxState, VideoState,
};

fn b64_err<E: std::fmt::Display>(e: E) -> String {
    format!("{e}")
}

/// Dauerhafter Verzeichnis für Screenshots: Pictures\LuxPic
/// (angelegt beim ersten Bedarf; hier lebt die komplette History).
fn luxpic_dir(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    let base = app
        .path()
        .picture_dir()
        .or_else(|_| app.path().app_data_dir())
        .map_err(b64_err)?;
    let dir = base.join("LuxPic");
    std::fs::create_dir_all(&dir).map_err(b64_err)?;
    Ok(dir)
}

#[derive(Serialize, Clone)]
pub struct CaptureResult {
    pub width: u32,
    pub height: u32,
}

#[derive(Serialize)]
pub struct SaveTarget {
    pub path: String,
    pub format: String,
}

#[derive(Serialize)]
pub struct OpenTarget {
    pub path: String,
    pub mime: String,
}

#[derive(Serialize)]
pub struct MonitorInfo {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub name: String,
}

/// Overlay über den virtuellen Bildschirm zeigen (vom Hotkey/Button aufgerufen).
/// Läuft gerade eine Scroll-Aufnahme, meldet der Hotkey stattdessen „fertig"
/// (das Ergebnis wird übernommen).
#[tauri::command]
pub async fn new_capture(app: AppHandle, state: State<'_, LuxState>) -> Result<(), String> {
    if state.scroll_active.load(std::sync::atomic::Ordering::SeqCst) {
        state.scroll_finish.store(true, std::sync::atomic::Ordering::SeqCst);
        eprintln!("[LuxPic] Hotkey: Scroll-Aufnahme fertigstellen");
        return Ok(());
    }
    if state.video.active.load(std::sync::atomic::Ordering::SeqCst) {
        state.video.finish.store(true, std::sync::atomic::Ordering::SeqCst);
        eprintln!("[LuxPic] Hotkey: Videoaufnahme beenden");
        return Ok(());
    }
    crate::start_capture(&app);
    Ok(())
}

/// Aufnahme abbrechen und Overlay verstecken (Esc: laufende Aufnahme verwerfen).
#[tauri::command]
pub async fn cancel_capture(app: AppHandle, state: State<'_, LuxState>) -> Result<(), String> {
    state.scroll_abort.store(true, std::sync::atomic::Ordering::SeqCst);
    state.video.abort.store(true, std::sync::atomic::Ordering::SeqCst);
    crate::hide_overlay(&app);
    Ok(())
}

/// Laufende Scroll-Aufnahme fertigstellen (Enter) – das Ergebnis wird
/// bis hierhin übernommen und im Editor geöffnet.
#[tauri::command]
pub async fn finish_scroll(state: State<'_, LuxState>) -> Result<(), String> {
    state.scroll_finish.store(true, std::sync::atomic::Ordering::SeqCst);
    Ok(())
}

/// Laufende Video-Aufnahme beenden (Enter) – die Datei wird gespeichert
/// und über „video:ready" an den Editor gemeldet.
#[tauri::command]
pub async fn finish_video(state: State<'_, LuxState>) -> Result<(), String> {
    state.video.finish.store(true, std::sync::atomic::Ordering::SeqCst);
    Ok(())
}

/// Wartet, bis das Overlay-Fenster nicht mehr sichtbar ist (höchstens
/// `timeout_ms`). `hide()` meldet nur den Wunsch an – bis das Fenster
/// tatsächlich weg ist, kann es dauern (der Haupt-Thread kann beschäftigt
/// sein). Wird zu früh fotografiert, landet das Overlay im Screenshot.
fn wait_overlay_hidden(app: &AppHandle, timeout_ms: u64) -> bool {
    let start = std::time::Instant::now();
    loop {
        let hidden = app
            .get_webview_window("overlay")
            .map(|w| !w.is_visible().unwrap_or(false))
            .unwrap_or(true);
        if hidden {
            return true;
        }
        if start.elapsed().as_millis() >= u128::from(timeout_ms) {
            return false;
        }
        std::thread::sleep(std::time::Duration::from_millis(16));
    }
}

/// Auswahlbereich (CSS-Pixel des Overlays) aufnehmen, PNG speichern,
/// Editor-Fenster anzeigen und "capture:ready" senden.
#[tauri::command]
pub async fn capture_region(
    app: AppHandle,
    state: State<'_, LuxState>,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    vw: f64,
    vh: f64,
) -> Result<CaptureResult, String> {
    let info = state
        .overlay
        .lock()
        .unwrap()
        .ok_or_else(|| "Aufnahme wurde nicht vorbereitet.".to_string())?;

    if vw <= 0.0 || vh <= 0.0 || w <= 0.0 || h <= 0.0 {
        return Err("Der Auswahlbereich ist leer.".into());
    }

    // CSS → physische Virtuell-Bildschirm-Koordinaten
    let sx = info.w as f64 / vw;
    let sy = info.h as f64 / vh;
    let mut ax = (info.x as f64 + x * sx).round() as i32;
    let mut ay = (info.y as f64 + y * sy).round() as i32;
    let mut aw = (w * sx).round().max(1.0) as u32;
    let mut ah = (h * sy).round().max(1.0) as u32;

    // Auf den Overlay-Bereich begrenzen
    ax = ax.clamp(info.x, info.x.saturating_add(info.w as i32).saturating_sub(1));
    ay = ay.clamp(info.y, info.y.saturating_add(info.h as i32).saturating_sub(1));
    aw = aw.min((info.x as i64 + info.w as i64 - ax as i64).max(1) as u32);
    ah = ah.min((info.y as i64 + info.h as i64 - ay as i64).max(1) as u32);

    // Eigenes Overlay zuerst verstecken: sonst wäre der Abdunkler mit im Bild.
    // WICHTIG: Erst wenn das Fenster wirklich verschwunden ist UND der
    // Compositor das Bild aktualisiert hat, darf fotografiert werden – sonst
    // landen Rahmen, Griffpunkte und Badge selbst im Screenshot.
    crate::hide_overlay(&app);
    wait_overlay_hidden(&app, 800);
    std::thread::sleep(std::time::Duration::from_millis(250));

    let img = match capture::capture_region_abs(ax, ay, aw, ah) {
        Ok(img) => img,
        Err(e) => {
            // Fehlerfall: Overlay wieder zeigen, damit erneut versucht werden kann.
            crate::show_overlay_window(&app);
            return Err(e);
        }
    };

    let png = capture::encode_png(&img)?;
    let now = chrono::Local::now();
    let name = format!(
        "LuxPic_{}.png",
        now.format("%Y-%m-%d_%H-%M-%S-%3f")
    );
    let path = luxpic_dir(&app)?.join(name);
    std::fs::write(&path, &png).map_err(b64_err)?;

    *state.capture.lock().unwrap() = Some(CaptureInfo {
        path,
        width: img.width(),
        height: img.height(),
    });

    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }

    let result = CaptureResult {
        width: img.width(),
        height: img.height(),
    };
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.emit("capture:ready", result.clone());
    }

    Ok(result)
}

/// Scroll-Aufnahme (manuell): Der Nutzer scrollt selbst über den markierten
/// Bereich; alle `TICK_MS` wird fotografiert und bei Inhaltänderung
/// angehängt. Das Overlay bleibt dabei sichtbar (die Region ist im Foto
/// sauber, da der Rahmen außen liegt), die Maus geht hindurch.
/// Beenden: Enter/Hotkey („fertig") oder Esc („verwerfen").
/// Siehe `scroll_capture` für Stitching und Offset-Suche.
#[tauri::command]
pub async fn capture_scroll_region(
    app: AppHandle,
    state: State<'_, LuxState>,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    vw: f64,
    vh: f64,
) -> Result<CaptureResult, String> {
    let info = state
        .overlay
        .lock()
        .unwrap()
        .ok_or_else(|| "Aufnahme wurde nicht vorbereitet.".to_string())?;

    if vw <= 0.0 || vh <= 0.0 || w <= 0.0 || h <= 0.0 {
        return Err("Der Auswahlbereich ist leer.".into());
    }

    // CSS → physische Virtuell-Bildschirm-Koordinaten (wie capture_region)
    let sx = info.w as f64 / vw;
    let sy = info.h as f64 / vh;
    let mut ax = (info.x as f64 + x * sx).round() as i32;
    let mut ay = (info.y as f64 + y * sy).round() as i32;
    let mut aw = (w * sx).round().max(1.0) as u32;
    let mut ah = (h * sy).round().max(1.0) as u32;

    ax = ax.clamp(info.x, info.x.saturating_add(info.w as i32).saturating_sub(1));
    ay = ay.clamp(info.y, info.y.saturating_add(info.h as i32).saturating_sub(1));
    aw = aw.min((info.x as i64 + info.w as i64 - ax as i64).max(1) as u32);
    ah = ah.min((info.y as i64 + info.h as i64 - ay as i64).max(1) as u32);

    // Status-Flags zurücksetzen (Hotkey = fertig, Esc = verwerfen)
    state.scroll_abort.store(false, std::sync::atomic::Ordering::SeqCst);
    state.scroll_finish.store(false, std::sync::atomic::Ordering::SeqCst);
    state.scroll_active.store(true, std::sync::atomic::Ordering::SeqCst);

    // Overlay bleibt sichtbar (der Nutzer sieht die Region weiterhin);
    // die Maus geht hindurch, damit er darüber scrollen kann.
    if let Some(win) = app.get_webview_window("overlay") {
        let _ = win.set_ignore_cursor_events(true);
    }

    let outcome = manual_scroll_loop(&state, ax, ay, aw, ah).await;

    state.scroll_active.store(false, std::sync::atomic::Ordering::SeqCst);
    if let Some(win) = app.get_webview_window("overlay") {
        let _ = win.set_ignore_cursor_events(false);
    }

    let (mut img, steps) = match outcome {
        Ok(v) => v,
        Err(e) => {
            // Abbruch (Esc): Auswahl wieder freigeben.
            crate::show_overlay_window(&app);
            return Err(e);
        }
    };

    // Weiße1-px-Artefakte im gesamten Bild nachbessern
    scroll_capture::repair_white_artifacts(&mut img);

    // Fertig: Overlay weg, Editor auf.
    crate::hide_overlay(&app);

    eprintln!(
        "[LuxPic] Scroll-Aufnahme fertig: {steps} Schritt(e), {}x{} px",
        img.width(),
        img.height()
    );

    let png = capture::encode_png(&img)?;
    let now = chrono::Local::now();
    let name = format!(
        "LuxPic_{}.png",
        now.format("%Y-%m-%d_%H-%M-%S-%3f")
    );
    let path = luxpic_dir(&app)?.join(name);
    std::fs::write(&path, &png).map_err(b64_err)?;

    *state.capture.lock().unwrap() = Some(CaptureInfo {
        path,
        width: img.width(),
        height: img.height(),
    });

    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }

    let result = CaptureResult {
        width: img.width(),
        height: img.height(),
    };
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.emit("capture:ready", result.clone());
    }

    Ok(result)
}

/// Ergebnis einer Video-Aufnahme (an den Editor gemeldet).
#[derive(Serialize, Clone)]
pub struct VideoResult {
    pub path: String,
    pub name: String,
    pub width: u32,
    pub height: u32,
    pub seconds: f64,
    pub frames: u64,
}

/// Video-Aufnahme (manuell): Im markierten Bereich wird mit 30 fps
/// aufgenommen, jeder Frame enthält den Mauszeiger. Die Maus geht hindurch,
/// damit in der Seite geklickt und gescrollt werden kann; der Rahmen liegt
/// wie beim Scrollbild außerhalb der Region und ist deshalb nicht im Bild.
/// Beenden: Enter/Hotkey („beenden"), Esc = verwerfen (Datei wird gelöscht).
#[tauri::command]
pub async fn capture_video_region(
    app: AppHandle,
    state: State<'_, LuxState>,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    vw: f64,
    vh: f64,
) -> Result<(), String> {
    let info = state
        .overlay
        .lock()
        .unwrap()
        .ok_or_else(|| "Aufnahme wurde nicht vorbereitet.".to_string())?;

    if vw <= 0.0 || vh <= 0.0 || w <= 0.0 || h <= 0.0 {
        return Err("Der Auswahlbereich ist leer.".into());
    }

    // CSS → physische Virtuell-Bildschirm-Koordinaten (wie capture_region)
    let sx = info.w as f64 / vw;
    let sy = info.h as f64 / vh;
    let mut ax = (info.x as f64 + x * sx).round() as i32;
    let mut ay = (info.y as f64 + y * sy).round() as i32;
    let mut aw = (w * sx).round().max(1.0) as u32;
    let mut ah = (h * sy).round().max(1.0) as u32;

    ax = ax.clamp(info.x, info.x.saturating_add(info.w as i32).saturating_sub(1));
    ay = ay.clamp(info.y, info.y.saturating_add(info.h as i32).saturating_sub(1));
    aw = aw.min((info.x as i64 + info.w as i64 - ax as i64).max(1) as u32);
    ah = ah.min((info.y as i64 + info.h as i64 - ay as i64).max(1) as u32);

    // H.264 (YUV420) braucht gerade Maße – nach unten auf gerade runden.
    aw &= !1;
    ah &= !1;
    if aw < 16 || ah < 16 {
        return Err("Der Auswahlbereich ist zu klein für ein Video.".into());
    }

    // Status-Flags zurücksetzen (Enter/Hotkey = fertig, Esc = verwerfen)
    state.video.abort.store(false, std::sync::atomic::Ordering::SeqCst);
    state.video.finish.store(false, std::sync::atomic::Ordering::SeqCst);
    state.video.active.store(true, std::sync::atomic::Ordering::SeqCst);

    // Wie beim Scrollbild: Rahmen bleibt sichtbar (liegt außerhalb der
    // Region), die Maus geht hindurch, damit in der Seite gearbeitet wird.
    if let Some(win) = app.get_webview_window("overlay") {
        let _ = win.set_ignore_cursor_events(true);
    }

    // Zeit, damit das Frontend den Rahmen umschaltet (250 ms wie beim Scrollbild).
    tokio::time::sleep(std::time::Duration::from_millis(250)).await;

    // Aufnahme in einem eigenen Thread: Kodieren und Bildschirmzugriffe
    // dürfen die Laufzeit nicht blockieren.
    let video_state = state.video.clone();
    let handle = app.clone();
    let outcome =
        tokio::task::spawn_blocking(move || video_loop(handle, video_state, ax, ay, aw, ah)).await;

    state.video.active.store(false, std::sync::atomic::Ordering::SeqCst);
    if let Some(win) = app.get_webview_window("overlay") {
        let _ = win.set_ignore_cursor_events(false);
    }

    match outcome {
        Ok(result) => {
            if result.is_err() {
                // Abbruch/Fehler: Auswahl wieder freigeben.
                crate::show_overlay_window(&app);
            }
            result
        }
        Err(e) => {
            crate::show_overlay_window(&app);
            Err(format!("Aufnahme-Thread: {e}"))
        }
    }
}

/// Aufnahme-Schleife (läuft in einem Blocking-Thread): bis Enter/Hotkey
/// Frames holen, Mauszeiger einzeichnen, kodieren und ins MP4 schreiben.
fn video_loop(
    app: AppHandle,
    vs: std::sync::Arc<VideoState>,
    ax: i32,
    ay: i32,
    aw: u32,
    ah: u32,
) -> Result<(), String> {
    let monitors = xcap::Monitor::all().map_err(|e| format!("{e}"))?;
    let dir = luxpic_dir(&app)?;
    let name = format!(
        "LuxPic_{}.mp4",
        chrono::Local::now().format("%Y-%m-%d_%H-%M-%S-%3f")
    );
    let path = dir.join(&name);
    let tmp = dir.join(format!("{name}.part"));

    let outcome = record_video(&vs, &monitors, &tmp, ax, ay, aw, ah);

    match outcome {
        Ok((frames, millis)) => {
            std::fs::rename(&tmp, &path).map_err(|e| format!("Video speichern: {e}"))?;
            eprintln!("[LuxPic] Video fertig: {name} ({frames} Frames, {millis} ms)");

            // Fertig: Overlay weg, Editor auf und Ergebnis melden.
            crate::hide_overlay(&app);
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.show();
                let _ = win.unminimize();
                let _ = win.set_focus();
            }
            let result = VideoResult {
                path: path.to_string_lossy().into_owned(),
                name,
                width: aw,
                height: ah,
                seconds: millis as f64 / 1000.0,
                frames,
            };
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.emit("video:ready", result);
            }
            Ok(())
        }
        Err(e) => {
            // Abbruch oder Fehler: keine halbe Datei zurücklassen.
            let _ = std::fs::remove_file(&tmp);
            Err(e)
        }
    }
}

/// Eigentliche Aufnahme: Frames holen, Mauszeiger einzeichnen, kodieren.
/// Läuft bis `finish` gesetzt ist; bei `abort` wird verworfen (die Datei
/// bleibt als `.part` liegen und wird von `video_loop` entfernt).
/// Gibt `(Frames, Dauer in ms)` zurück.
fn record_video(
    vs: &VideoState,
    monitors: &[xcap::Monitor],
    tmp: &std::path::Path,
    ax: i32,
    ay: i32,
    aw: u32,
    ah: u32,
) -> Result<(u64, u64), String> {
    use std::sync::atomic::Ordering;
    use std::time::{Duration, Instant};

    let mut rec = VideoRecorder::new(tmp, aw, ah)?;
    // Zeiger optional: ohne GDI läuft die Aufnahme trotzdem weiter.
    let mut painter = match CursorPainter::new(aw, ah) {
        Ok(p) => Some(p),
        Err(e) => {
            eprintln!("[LuxPic] Mauszeiger nicht verfügbar: {e}");
            None
        }
    };

    let start = Instant::now();
    let interval = Duration::from_nanos(1_000_000_000 / crate::video_capture::VIDEO_FPS);
    let mut next = start;
    loop {
        if vs.abort.load(Ordering::SeqCst) {
            return Err("Aufnahme abgebrochen.".into());
        }
        if vs.finish.load(Ordering::SeqCst) {
            break;
        }
        let now = Instant::now();
        if now < next {
            std::thread::sleep(next - now);
        }
        let t0 = Instant::now();
        let mut frame = capture::capture_region_from(monitors, ax, ay, aw, ah)?;
        if let Some(p) = painter.as_mut() {
            p.apply(&mut frame, ax, ay);
        }
        // Zeitstempel aus der Echtzeit: bleibt die Aufnahme hinterher, werden
        // Frames übersprungen – das Video bleibt aber echtzeit-correct.
        let pts = t0.duration_since(start).as_millis() as u64;
        rec.push(&frame, pts)?;
        next += interval;
        if next < Instant::now() {
            next = Instant::now();
        }
    }

    let frames = rec.finish()?;
    Ok((frames, start.elapsed().as_millis() as u64))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::Ordering;
    use std::sync::Arc;
    use std::time::Duration;

    /// Ende-zu-Ende ohne Oberfläche: Bildschirmbereich aufnehmen, Mauszeiger
    /// einzeichnen, als MP4 schreiben – die komplette Kette der Video-Funktion.
    #[test]
    fn video_aufnahme_laeuft_end_to_end() {
        // Monitore nur zur Positionsbestimmung holen – `xcap::Monitor` ist
        // nicht Send und darf deshalb nicht in den Aufnahme-Thread wandern.
        let Ok(monitors) = xcap::Monitor::all() else {
            eprintln!("Kein Monitor verfügbar – Test übersprungen");
            return;
        };
        let Some(first) = monitors.first() else {
            eprintln!("Kein Monitor verfügbar – Test übersprungen");
            return;
        };
        let (Ok(mx), Ok(my)) = (first.x(), first.y()) else {
            eprintln!("Monitorposition nicht ermittelbar – Test übersprungen");
            return;
        };
        let mw = first.width().unwrap_or(640) as i32;
        let mh = first.height().unwrap_or(480) as i32;
        // Bereich in der Monitormitte (320x200 sind gerade).
        let ax = mx + (mw - 320).max(0) / 2;
        let ay = my + (mh - 200).max(0) / 2;

        let dir = std::env::temp_dir().join("luxpic_video_e2e");
        std::fs::create_dir_all(&dir).expect("Temp-Verzeichnis");
        let path = dir.join("e2e.mp4");
        let _ = std::fs::remove_file(&path);

        let vs = Arc::new(VideoState::new());
        let worker = vs.clone();
        let thread_path = path.clone();
        let thread = std::thread::spawn(move || {
            let monitors = xcap::Monitor::all().map_err(|e| format!("{e}"))?;
            record_video(&worker, &monitors, &thread_path, ax, ay, 320, 200)
        });

        std::thread::sleep(Duration::from_millis(700));
        vs.finish.store(true, Ordering::SeqCst);

        let (frames, millis) = thread.join().expect("Aufnahme-Thread").expect("Aufnahme");
        assert!(frames >= 5, "mindestens 5 Frames erwartet, bekam {frames}");
        assert!(millis >= 500, "Dauer sollte ~700 ms betragen, war {millis} ms");

        let bytes = std::fs::read(&path).expect("MP4 lesen");
        assert!(bytes.len() > 2_000, "MP4 zu klein: {} Bytes", bytes.len());
        assert_eq!(&bytes[4..8], b"ftyp", "MP4 beginnt mit ftyp");
        let has = |needle: &[u8; 4]| bytes.windows(4).any(|w| w == needle);
        assert!(has(b"moov"), "moov-Box fehlt");
        assert!(has(b"mdat"), "mdat-Box fehlt");
        assert!(has(b"avc1"), "avc1-Track fehlt");

        let _ = std::fs::remove_file(&path);
    }
}

/// Anfrage zum Schneiden/Zuschneiden eines Videos.
#[derive(serde::Deserialize)]
pub struct VideoExportRequest {
    pub input: String,
    /// Anfang in Millisekunden.
    pub start: u64,
    /// Ende in Millisekunden.
    pub end: u64,
    pub crop: Option<crate::video_edit::CropRect>,
}

/// Video schneiden und/oder zuschneiden und als neue Datei speichern.
///
/// Fortschritt über „video:progress" (0..100), Ergebnis über „video:ready" –
/// die Vorschau wechselt danach automatisch auf die neue Datei. Die
/// Ursprungsdatei bleibt unverändert.
#[tauri::command]
pub async fn export_video(app: AppHandle, req: VideoExportRequest) -> Result<VideoResult, String> {
    let input = std::path::PathBuf::from(&req.input);
    if !input.is_file() {
        return Err("Die Video-Datei wurde nicht gefunden.".into());
    }
    let dir = luxpic_dir(&app)?;
    let name = format!(
        "LuxPic_{}_geschnitten.mp4",
        chrono::Local::now().format("%Y-%m-%d_%H-%M-%S-%3f")
    );
    let out = dir.join(&name);
    let out_thread = out.clone();

    let handle = app.clone();
    let progress = move |v: f32| {
        if let Some(win) = handle.get_webview_window("main") {
            let _ = win.emit("video:progress", (v * 100.0).round() as u32);
        }
    };

    // Kodieren ist rechenintensiv → eigener Thread, damit die Oberfläche
    // reagieren und den Fortschritt anzeigen kann.
    let outcome = tokio::task::spawn_blocking(move || {
        crate::video_edit::export_video(
            &input,
            &out_thread,
            req.start,
            req.end,
            req.crop,
            progress,
        )
    })
    .await
    .map_err(|e| format!("Export-Thread: {e}"))?;
    let info = outcome?;

    let result = VideoResult {
        path: out.to_string_lossy().into_owned(),
        name,
        width: info.width,
        height: info.height,
        seconds: crate::video_edit::video_duration_ms(&out) as f64 / 1000.0,
        frames: info.frames,
    };
    eprintln!(
        "[LuxPic] Video exportiert: {} ({} Frames, {}x{})",
        result.name, result.frames, result.width, result.height
    );
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.emit("video:ready", result.clone());
    }
    Ok(result)
}

/// Manuelle Schleife: Der Nutzer scrollt selbst über den sichtbaren
/// Bereich; alle `TICK_MS` wird fotografiert und bei Inhaltänderung
/// angehängt. Läuft, bis Enter/Hotkey „fertig" meldet (`scroll_finish`),
/// bis Esc verwirft (`scroll_abort`) oder bis eine Grenze erreicht ist
/// (Schritte/Höhe; `MAX_TICKS` nur als Notbremse).
async fn manual_scroll_loop(
    state: &State<'_, LuxState>,
    ax: i32,
    ay: i32,
    aw: u32,
    ah: u32,
) -> Result<(image::RgbaImage, u32), String> {
    use std::sync::atomic::Ordering;

    const TICK_MS: u64 = 500;
    /// Notbremse gegen ein Vergessen des Endes (~12 min).
    const MAX_TICKS: u32 = 2000;

    let aborted = || state.scroll_abort.load(Ordering::SeqCst);
    let finished = || state.scroll_finish.load(Ordering::SeqCst);
    let shot = || capture::capture_region_abs(ax, ay, aw, ah);

    // Dem Frontend Zeit geben, die Griffpunkte/Handles nach dem Klick zu
    // entfernen – sonst landen weiße Quadrate im ersten Foto.
    tokio::time::sleep(std::time::Duration::from_millis(250)).await;

    let mut acc = shot()?;
    let mut prev = acc.clone();
    let mut total: u32 = 0;
    let mut steps: u32 = 0;
    let mut ticks: u32 = 0;
    // Verdeckte (fixierte) Zeilen des zuletzt angehängten Fotos + dessen
    // Skip – für das Abschneiden am Bildende, wenn kein Folgefoto mehr
    // den sauberen Seiteninhalt liefern kann.
    let mut last_fixed: Vec<u32> = Vec::new();
    let mut last_skip: u32 = 0;

    while ticks < MAX_TICKS
        && steps < scroll_capture::MAX_STEPS
        && acc.height() < scroll_capture::MAX_TOTAL_H
    {
        tokio::time::sleep(std::time::Duration::from_millis(TICK_MS)).await;
        if aborted() {
            return Err("Aufnahme abgebrochen.".into());
        }
        if finished() {
            break; // Enter/Hotkey → Ergebnis fertigstellen
        }
        ticks += 1;

        let next = match shot() {
            Ok(img) => img,
            Err(e) => return Err(e),
        };

        // Inhalt unverändert – der Nutzer scrollt gerade nicht: weiterwarten
        if scroll_capture::is_still(&prev, &next) {
            continue;
        }

        let (s, err) = scroll_capture::find_scroll_offset(&prev, &next);
        if err > scroll_capture::MATCH_MAX_ERR {
            // Kein sauberer Anschluss → Ergebnis bis hierhin behalten
            eprintln!("[LuxPic] Scrollbild: Anschluss unsicher (err={err:.1})");
            break;
        }

        // Fixierte Elemente (Overlay-Hinweis, Sticky-Header, Browser-Tooltip):
        // In `prev` verdeckte Zeilen aus `next` nachliefern. Die Seite ist an
        // dieser Stelle um `s` px weiter – die Quelle selbst ist nicht
        // verdeckt, weil das Element in `next` um `s` px tiefer hängt.
        let fix = scroll_capture::find_fixed_rows(&prev, &next, s);
        let base_prev = acc.height().saturating_sub(prev.height());
        for &y in &fix.in_a {
            if y < s {
                continue; // Seitenzeile liegt noch vor `next`s Anfang
            }
            let src = y - s;
            if fix.in_b.contains(&src) {
                continue; // Quelle selbst verdeckt
            }
            scroll_capture::copy_row(&next, src, &mut acc, base_prev + y);
        }

        total += s;
        let mut skip = acc.height().saturating_sub(total);
        skip = scroll_capture::correct_skip(&acc, &next, skip);
        acc = scroll_capture::append_scrolled(&acc, &next, skip);
        last_fixed = fix.cut_b;
        last_skip = skip;
        prev = next;
        steps += 1;
    }

    // Letztes Foto: verdeckte Zeilen am Bildende abschneiden – für sie gibt
    // es kein Folgefoto mehr, aus dem der saubere Seiteninhalt käme.
    let h = prev.height();
    if h > 0 && !last_fixed.is_empty() {
        let base = acc.height().saturating_sub(h);
        let mut y0 = h;
        while y0 > 0 && last_fixed.contains(&(y0 - 1)) {
            y0 -= 1;
        }
        if y0 < h && y0 >= last_skip && h - y0 <= 128 {
            let keep = base + y0;
            if keep > 0 && keep < acc.height() {
                eprintln!(
                    "[LuxPic] Scrollbild: {} Zeilen mit fixiertem Element am Ende abgeschnitten",
                    h - y0
                );
                acc = image::imageops::crop_imm(&acc, 0, 0, acc.width(), keep).to_image();
            }
        }
    }

    Ok((acc, steps))
}

/// Lettes Capture als Base64-PNG (das Frontend zeigt es als <img> an).
#[tauri::command]
pub async fn get_capture_b64(state: State<'_, LuxState>) -> Result<String, String> {
    let path = state
        .capture
        .lock()
        .unwrap()
        .as_ref()
        .map(|c| c.path.clone())
        .ok_or_else(|| "Kein Screenshot vorhanden.".to_string())?;
    let bytes = std::fs::read(&path).map_err(b64_err)?;
    Ok(B64.encode(bytes))
}

/// Komponiertes Bild (PNG-Bytes als Base64) in die Zwischenablage legen.
#[tauri::command]
pub async fn copy_image(b64: String) -> Result<(), String> {
    let bytes = B64.decode(b64).map_err(b64_err)?;
    let img = image::load_from_memory(&bytes)
        .map_err(b64_err)?
        .to_rgba8();

    let mut clipboard = arboard::Clipboard::new().map_err(b64_err)?;
    clipboard
        .set_image(arboard::ImageData {
            width: img.width() as usize,
            height: img.height() as usize,
            bytes: Cow::Owned(img.into_raw()),
        })
        .map_err(b64_err)?;
    // Clipboard erst nach dem Setzen schließen
    drop(clipboard);
    Ok(())
}

/// Speichern-Dialog (PNG/JPEG) – Rückgabe: Ziel Pfad + gewähltes Format.
#[tauri::command]
pub async fn pick_save_path(name: String) -> Result<Option<SaveTarget>, String> {
    let dialog = rfd::FileDialog::new()
        .set_title("Screenshot speichern")
        .set_file_name(&name)
        .add_filter("PNG-Bild", &["png"])
        .add_filter("JPEG-Bild", &["jpg", "jpeg"]);

    match dialog.save_file() {
        Some(path) => {
            let ext = path
                .extension()
                .map(|e| e.to_string_lossy().to_lowercase())
                .unwrap_or_default();
            let format = match ext.as_str() {
                "jpg" | "jpeg" => "jpg".to_string(),
                _ => "png".to_string(),
            };
            Ok(Some(SaveTarget {
                path: path.to_string_lossy().into_owned(),
                format,
            }))
        }
        None => Ok(None),
    }
}

/// Öffnen-Dialog für Bilder – liefert Pfad + MIME-Typ.
#[tauri::command]
pub async fn pick_open_path() -> Result<Option<OpenTarget>, String> {
    let dialog = rfd::FileDialog::new()
        .set_title("Bild öffnen")
        .add_filter("Bilder", &["png", "jpg", "jpeg", "webp", "bmp", "gif"]);

    match dialog.pick_file() {
        Some(path) => {
            let ext = path
                .extension()
                .map(|e| e.to_string_lossy().to_lowercase())
                .unwrap_or_default();
            let mime = match ext.as_str() {
                "png" => "image/png",
                "jpg" | "jpeg" => "image/jpeg",
                "webp" => "image/webp",
                "gif" => "image/gif",
                "bmp" => "image/bmp",
                _ => "application/octet-stream",
            };
            Ok(Some(OpenTarget {
                path: path.to_string_lossy().into_owned(),
                mime: mime.to_string(),
            }))
        }
        None => Ok(None),
    }
}

/// Beliebige Datei (vom eigenen Dialog gewählt) als Base64 lesen.
#[tauri::command]
pub async fn read_file_b64(path: String) -> Result<String, String> {
    let bytes = std::fs::read(&path).map_err(b64_err)?;
    Ok(B64.encode(bytes))
}

/// Datei (vom eigenen Dialog gewählt) schreiben.
#[tauri::command]
pub async fn write_file(path: String, b64: String) -> Result<(), String> {
    if path.is_empty() {
        return Err("Kein Ziel Pfad.".into());
    }
    let bytes = B64.decode(b64).map_err(b64_err)?;
    std::fs::write(&path, bytes).map_err(b64_err)
}

/// Diagnose: alle Monitore mit Koordinaten.
#[tauri::command]
pub async fn list_monitors() -> Result<Vec<MonitorInfo>, String> {
    let monitors = xcap::Monitor::all().map_err(|e| format!("{e}"))?;
    let mut out = Vec::new();
    for m in monitors {
        out.push(MonitorInfo {
            x: m.x().map_err(|e| format!("{e}"))?,
            y: m.y().map_err(|e| format!("{e}"))?,
            width: m.width().map_err(|e| format!("{e}"))?,
            height: m.height().map_err(|e| format!("{e}"))?,
            name: m.name().unwrap_or_else(|_| "?".into()),
        });
    }
    Ok(out)
}

/// Frontend-Fehler in die Konsole des laufenden Prozesses schreiben.
#[tauri::command]
pub async fn log_message(message: String) -> Result<(), String> {
    eprintln!("[LuxPic Frontend] {message}");
    Ok(())
}

#[derive(Serialize)]
pub struct SettingsInfo {
    pub hotkey: String,
    #[serde(rename = "default")]
    pub default_hotkey: String,
    pub registered: bool,
    pub version: String,
    pub update_url: String,
}

/// Aktuelle Einstellungen (Hotkey, Update-URL, Versionsstand) liefern.
#[tauri::command]
pub async fn get_settings(
    app: AppHandle,
    state: State<'_, LuxState>,
) -> Result<SettingsInfo, String> {
    let hotkey = state.hotkey.lock().unwrap().clone();
    let registered = app.global_shortcut().is_registered(hotkey.as_str());
    let stored = crate::load_settings(&app);
    // Effektive URL anzeigen: leer = GitHub-Standard-Feed
    let update_url = if stored.update_url.trim().is_empty() {
        crate::DEFAULT_UPDATE_URL.to_string()
    } else {
        stored.update_url
    };
    Ok(SettingsInfo {
        hotkey,
        default_hotkey: crate::DEFAULT_HOTKEY.to_string(),
        registered,
        version: env!("CARGO_PKG_VERSION").to_string(),
        update_url,
    })
}

/// Hotkey ändern: neuen registrieren (validiert), alten freigeben, speichern.
/// Schlägt die Registrierung fehl, bleibt der alte Hotkey aktiv.
#[tauri::command]
pub async fn set_hotkey(
    app: AppHandle,
    state: State<'_, LuxState>,
    accel: String,
) -> Result<String, String> {
    let accel = accel.trim().to_string();
    if accel.is_empty() {
        return Err("Keine Tastenkombination angegeben.".into());
    }
    let current = state.hotkey.lock().unwrap().clone();
    if accel == current {
        return Ok(accel);
    }

    // Zuerst registrieren: validiert die Kombination und ob sie frei ist.
    crate::register_hotkey(&app, &accel)?;
    // Dann die alte Belegung freigeben.
    let _ = app.global_shortcut().unregister(current.as_str());

    *state.hotkey.lock().unwrap() = accel.clone();

    let mut settings = crate::load_settings(&app);
    settings.hotkey = accel.clone();
    if let Err(e) = crate::save_settings(&app, &settings) {
        eprintln!("[LuxPic] Einstellungen konnten nicht gespeichert werden: {e}");
    }
    Ok(accel)
}

#[derive(Serialize)]
pub struct ClipboardImage {
    pub b64: String,
    pub width: u32,
    pub height: u32,
}

/// Bild aus der Zwischenablage lesen (Strg+V).
/// Liefert None, wenn dort kein Bild liegt.
#[tauri::command]
pub async fn read_clipboard_image() -> Result<Option<ClipboardImage>, String> {
    let mut clipboard = arboard::Clipboard::new().map_err(b64_err)?;
    let image = match clipboard.get_image() {
        Ok(img) => img,
        Err(e) => {
            // Kein Bild (oder Zwischenablage nicht lesbar) – als leer melden.
            eprintln!("[LuxPic] Zwischenablage: {e}");
            return Ok(None);
        }
    };
    drop(clipboard);

    let w = image.width as u32;
    let h = image.height as u32;
    let need = w as usize * h as usize * 4;
    if w == 0 || h == 0 || need == 0 {
        return Err("Zwischenablage-Bild ist leer.".into());
    }

    let mut rgba = image.bytes.into_owned();
    if rgba.len() < need {
        return Err("Zwischenablage-Bild ist unvollständig.".into());
    }
    rgba.truncate(need);
    // Windows liefert den Alpha-Kanal oft als 0 – Screenshots sind opak.
    for px in rgba.chunks_mut(4) {
        px[3] = 255;
    }

    let img =
        image::RgbaImage::from_raw(w, h, rgba).ok_or("Zwischenablage-Bild ungültig.".to_string())?;
    let png = capture::encode_png(&img)?;
    Ok(Some(ClipboardImage {
        b64: B64.encode(png),
        width: w,
        height: h,
    }))
}

/* ------------------------------ Auto-Update ----------------------------- */

#[derive(Serialize)]
pub struct UpdateInfo {
    pub version: String,
    pub notes: Option<String>,
    /// Paket liegt bereits (signiert geprüft) im Speicher.
    pub downloaded: bool,
}

/// Update-Feed-URL aus den Einstellungen – leer = GitHub-Standard-Feed.
fn update_endpoint(app: &AppHandle) -> Result<url::Url, String> {
    let stored = crate::load_settings(app).update_url.trim().to_string();
    let raw = if stored.is_empty() {
        crate::DEFAULT_UPDATE_URL.to_string()
    } else {
        stored
    };
    url::Url::parse(&raw).map_err(|e| format!("Ungültige Update-URL: {e}"))
}

fn build_updater(
    app: &AppHandle,
    endpoint: url::Url,
) -> Result<tauri_plugin_updater::Updater, String> {
    use tauri_plugin_updater::UpdaterExt;
    app.updater_builder()
        .endpoints(vec![endpoint])
        .map_err(|e| format!("{e}"))?
        .build()
        .map_err(|e| format!("{e}"))
}

/// Nach einem Update suchen. Liefert None, wenn kein Update verfügbar ist.
/// Bei Fund wird das Paket automatisch im Hintergrund geladen (Signatur-
/// prüfung beim Download) – Ereignisse: update:progress / update:ready /
/// update:error.
#[tauri::command]
pub async fn check_for_update(
    app: AppHandle,
    state: State<'_, LuxState>,
) -> Result<Option<UpdateInfo>, String> {
    let endpoint = update_endpoint(&app)?;
    let updater = build_updater(&app, endpoint)?;
    let Some(update) = updater
        .check()
        .await
        .map_err(|e| format!("Update-Suche fehlgeschlagen: {e}"))?
    else {
        return Ok(None);
    };

    let already = {
        let pending = state.pending.lock().unwrap();
        pending.as_ref().is_some_and(|p| p.update.version == update.version)
    };
    if already {
        eprintln!("[LuxPic] Update {} bereits geladen.", update.version);
        return Ok(Some(UpdateInfo {
            version: update.version,
            notes: update.body,
            downloaded: true,
        }));
    }

    // Auto-Download (wie bei Luxbox): nur starten, wenn nicht schon am Laufen.
    let should_spawn = {
        let mut dl = state.downloading.lock().unwrap();
        if dl.as_deref() == Some(update.version.as_str()) {
            false
        } else {
            *dl = Some(update.version.clone());
            true
        }
    };
    let info = UpdateInfo {
        version: update.version.clone(),
        notes: update.body.clone(),
        downloaded: false,
    };
    if should_spawn {
        let app2 = app.clone();
        let upd = update.clone();
        tauri::async_runtime::spawn(async move {
            let st = app2.state::<LuxState>();
            let version = upd.version.clone();
            let result = upd
                .download(
                    |done, total| {
                        let _ = app2.emit(
                            "update:progress",
                            serde_json::json!({ "done": done, "total": total }),
                        );
                    },
                    || {},
                )
                .await;
            {
                let mut dl = st.downloading.lock().unwrap();
                if dl.as_deref() == Some(version.as_str()) {
                    *dl = None;
                }
            }
            match result {
                Ok(bytes) => {
                    *st.pending.lock().unwrap() = Some(crate::PendingUpdate { update: upd, bytes });
                    eprintln!("[LuxPic] Update {version} heruntergeladen und signiert geprüft.");
                    let _ = app2.emit("update:ready", serde_json::json!({ "version": version }));
                }
                Err(e) => {
                    eprintln!("[LuxPic] Update-Download fehlgeschlagen: {e}");
                    let _ = app2.emit(
                        "update:error",
                        serde_json::json!({ "message": format!("{e}") }),
                    );
                }
            }
        });
    }
    eprintln!(
        "[LuxPic] Update verfügbar: {} (aktuell {})",
        update.version, update.current_version
    );
    Ok(Some(info))
}

/// Update installieren. Nutzt das bereits geladen (und signiert geprüfte)
/// Paket; sonst wird es hier noch einmal frisch geladen.
#[tauri::command]
pub async fn install_update(
    app: AppHandle,
    state: State<'_, LuxState>,
) -> Result<(), String> {
    let endpoint = update_endpoint(&app)?;
    let updater = build_updater(&app, endpoint)?;
    let Some(update) = updater
        .check()
        .await
        .map_err(|e| format!("Update-Suche fehlgeschlagen: {e}"))?
    else {
        return Err("Kein Update verfügbar.".into());
    };

    let cached = {
        let mut pending = state.pending.lock().unwrap();
        match pending.take() {
            Some(p) if p.update.version == update.version => Some(p.bytes),
            _ => None,
        }
    };
    let bytes = match cached {
        Some(bytes) => bytes,
        None => update
            .download(|_, _| {}, || {})
            .await
            .map_err(|e| format!("Update-Download fehlgeschlagen: {e}"))?,
    };

    eprintln!("[LuxPic] Installiere Update {} …", update.version);
    update
        .install(&bytes)
        .map_err(|e| format!("Update-Installation fehlgeschlagen: {e}"))?;
    // Unter Windows wird die App hier vom Installer beendet und neu gestartet.
    Ok(())
}

/// Update-Feed-URL speichern (leer = GitHub-Standard-Feed).
#[tauri::command]
pub async fn set_update_url(app: AppHandle, value: String) -> Result<String, String> {
    let value = value.trim().to_string();
    if !value.is_empty() {
        let parsed = url::Url::parse(&value).map_err(|e| format!("Ungültige Update-URL: {e}"))?;
        let scheme = parsed.scheme();
        if scheme != "http" && scheme != "https" {
            return Err("Die Update-URL muss mit http:// oder https:// beginnen.".into());
        }
    }
    let mut settings = crate::load_settings(&app);
    settings.update_url = value.clone();
    crate::save_settings(&app, &settings)?;
    Ok(value)
}

/* ------------------------- Persistenter Verlauf -------------------------- */

#[derive(Serialize)]
pub struct HistoryItem {
    pub path: String,
    pub name: String,
    pub mtime: u64,
}

/// Alle PNGs aus Pictures\LuxPic, chronologisch sortiert (älteste zuerst).
#[tauri::command]
pub async fn list_history(app: AppHandle) -> Result<Vec<HistoryItem>, String> {
    let dir = luxpic_dir(&app)?;
    let mut items: Vec<HistoryItem> = Vec::new();
    if let Ok(rd) = std::fs::read_dir(&dir) {
        for entry in rd.flatten() {
            let p = entry.path();
            if p
                .extension()
                .map(|e| e.eq_ignore_ascii_case("png"))
                .unwrap_or(false)
            {
                let name = p
                    .file_stem()
                    .map(|s| s.to_string_lossy().into_owned())
                    .unwrap_or_default();
                let mtime = entry
                    .metadata()
                    .ok()
                    .and_then(|m| m.modified().ok())
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|d| d.as_secs())
                    .unwrap_or(0);
                items.push(HistoryItem {
                    path: p.to_string_lossy().into_owned(),
                    name,
                    mtime,
                });
            }
        }
    }
    items.sort_by_key(|i| i.mtime);
    Ok(items)
}

/// Ein zusammengesetztes Bild dauerhaft im Verlauf ablegen (Pfad zurück).
#[tauri::command]
pub async fn save_to_history(app: AppHandle, b64: String) -> Result<String, String> {
    let bytes = B64.decode(b64).map_err(b64_err)?;
    let now = chrono::Local::now();
    let name = format!("LuxPic_Kombi_{}.png", now.format("%Y-%m-%d_%H-%M-%S-%3f"));
    let path = luxpic_dir(&app)?.join(name);
    std::fs::write(&path, bytes).map_err(b64_err)?;
    Ok(path.to_string_lossy().into_owned())
}

/* ------------------------------ Autostart ------------------------------ */

const AUTOSTART_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
const AUTOSTART_NAME: &str = "LuxPic";

/// reg.exe ohne Konsolenfenster ausführen (CREATE_NO_WINDOW).
#[cfg(windows)]
fn reg_run(args: &[&str]) -> Result<String, String> {
    use std::os::windows::process::CommandExt;
    use std::process::{Command, Stdio};
    let out = Command::new("reg")
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .creation_flags(0x0800_0000) // CREATE_NO_WINDOW
        .output()
        .map_err(|e| format!("reg nicht ausführbar: {e}"))?;
    let mut text = String::from_utf8_lossy(&out.stdout).into_owned();
    text.push_str(&String::from_utf8_lossy(&out.stderr));
    Ok(text)
}

#[cfg(windows)]
fn autostart_enabled() -> Result<bool, String> {
    let out = reg_run(&["query", AUTOSTART_KEY, "/v", AUTOSTART_NAME])?;
    Ok(out
        .lines()
        .any(|l| l.trim().starts_with(AUTOSTART_NAME) && l.contains("REG_SZ")))
}

#[cfg(not(windows))]
fn autostart_enabled() -> Result<bool, String> {
    Ok(false)
}

#[derive(Serialize)]
pub struct AutostartInfo {
    pub enabled: bool,
    pub path: String,
}

/// Ist der Autostart aktiv? (Pfad der angemeldeten EXE zum Anzeigen.)
#[tauri::command]
pub async fn autostart_status() -> Result<AutostartInfo, String> {
    let exe = std::env::current_exe()
        .map_err(|e| format!("EXE-Pfad nicht ermittelbar: {e}"))?
        .to_string_lossy()
        .into_owned();
    Ok(AutostartInfo {
        enabled: autostart_enabled()?,
        path: exe,
    })
}

/// Autostart aktivieren/deaktivieren (HKCU-Run-Schlüssel, kein Admin nötig).
/// Aktiviert meldet die EXE mit "--hidden" an, damit LuxPic ohne Fenster
/// startet (nur Tray + Hotkey).
#[tauri::command]
pub async fn set_autostart(enabled: bool) -> Result<bool, String> {
    set_autostart_impl(enabled).await
}

#[cfg(windows)]
async fn set_autostart_impl(enabled: bool) -> Result<bool, String> {
    if enabled {
        let exe = std::env::current_exe()
            .map_err(|e| format!("EXE-Pfad nicht ermittelbar: {e}"))?
            .to_string_lossy()
            .into_owned();
        let data = format!("\"{exe}\" --hidden");
        let out = reg_run(&[
            "add", AUTOSTART_KEY, "/v", AUTOSTART_NAME, "/t", "REG_SZ", "/d", &data, "/f",
        ])?;
        if !autostart_enabled()? {
            return Err(format!("Autostart konnte nicht gesetzt werden: {out}"));
        }
        Ok(true)
    } else {
        let _ = reg_run(&["delete", AUTOSTART_KEY, "/v", AUTOSTART_NAME, "/f"]);
        // Locale-unabhängig prüfen: wirklich weg?
        if autostart_enabled()? {
            return Err("Autostart konnte nicht entfernt werden.".into());
        }
        Ok(false)
    }
}

#[cfg(not(windows))]
async fn set_autostart_impl(_enabled: bool) -> Result<bool, String> {
    Err("Autostart wird nur unter Windows unterstützt.".into())
}
