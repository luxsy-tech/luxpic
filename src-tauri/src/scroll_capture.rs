//! Scroll-Aufnahme: einen markierten Bereich mehrfach beim automatischen
//! Scrollen fotografieren und die Einzelbilder zu einem langen Screenshot
//! zusammensetzen ("Stitching").
//!
//! Ablauf pro Schritt: Maus in die Mitte der Region, Wheel senden, warten,
//! erneut fotografieren. Die Scrollweite wird aus den Bildern selbst
//! bestimmt (Übereinstimmung der letzten Zeilen des Vorgänger-Fotos mit den
//! ersten des neuen), sodass die Ergebnisse auch bei unterschiedlicher
//! Scrollgeschwindigkeit sauber aneinanderhängen.

use image::RgbaImage;

/// Maximale Anzahl Scroll-Schritte.
pub const MAX_STEPS: u32 = 40;
/// Maximale Scrollweite pro Schritt in Pixeln (Suchbereich).
pub const MAX_SCROLL_PX: u32 = 1200;
/// Mindest-Scrollweite – kleinere Versätze sind Rauschen (1 px ist bei
/// manuellem Fein-Scrollen schon eine echte Bewegung).
pub const MIN_SCROLL_PX: u32 = 1;
/// Gesamthöhe des Ergebnisses (Begrenzung von Speicher und Canvas-Limits).
pub const MAX_TOTAL_H: u32 = 30000;
/// Zeilen des Vergleichsausschnitts.
const PROBE_ROWS: usize = 48;
/// Breite des Vergleichsausschnitts (Mitte des Bildes).
const PROBE_COLS: usize = 400;
/// Stillstand-Schwelle (mean abs diff 0..255): Inhalt hat sich nicht bewegt.
pub const STILL_THRESHOLD: f64 = 4.0;
/// Offset-Match gilt als zu ungenau (kein sauberer Anschluss möglich).
pub const MATCH_MAX_ERR: f64 = 45.0;

/// Mean absolute difference (0..255) zwischen `prev[y + shift]` und `next[y]`
/// über einen Ausschnitt in der Bildmitte. `f64::INFINITY` bei leerem Vergleich.
fn diff_at(prev: &RgbaImage, next: &RgbaImage, shift: u32) -> f64 {
    let (pw, ph) = (prev.width() as usize, prev.height() as usize);
    let (nw, nh) = (next.width() as usize, next.height() as usize);
    let w = pw.min(nw);
    let cols = w.min(PROBE_COLS);
    let x0 = (w - cols) / 2;
    let rows = PROBE_ROWS
        .min(ph.saturating_sub(shift as usize))
        .min(nh);
    if rows == 0 || cols == 0 {
        return f64::INFINITY;
    }
    let pb = prev.as_raw();
    let nb = next.as_raw();
    let mut sum: u64 = 0;
    let mut count: u64 = 0;
    for y in 0..rows {
        let pbase = ((y + shift as usize) * pw + x0) * 4;
        let nbase = (y * nw + x0) * 4;
        for i in 0..cols * 4 {
            sum += pb[pbase + i].abs_diff(nb[nbase + i]) as u64;
        }
        count += (cols * 4) as u64;
    }
    sum as f64 / count as f64
}

/// Scrollweite zwischen zwei aufeinanderfolgenden Fotos suchen:
/// `next[y] == prev[y + s]`. Gibt `(s, mean_error)` zurück; ein kleiner
/// Fehler bedeutet sicheren Anschluss.
pub fn find_scroll_offset(prev: &RgbaImage, next: &RgbaImage) -> (u32, f64) {
    let max = MAX_SCROLL_PX
        .min(prev.height().saturating_sub(8))
        .max(MIN_SCROLL_PX);
    let mut best = MIN_SCROLL_PX;
    let mut best_err = f64::INFINITY;
    let mut s = MIN_SCROLL_PX;
    while s <= max {
        let e = diff_at(prev, next, s);
        if e < best_err {
            best_err = e;
            best = s;
        }
        s += 1;
    }
    (best, best_err)
}

/// Haben sich zwei Fotos (gleiche Bildschirmposition) praktisch nicht
/// verändert? Dann ist der Inhalt am Ende – Aufnahme stoppen.
pub fn is_still(a: &RgbaImage, b: &RgbaImage) -> bool {
    diff_at(a, b, 0) < STILL_THRESHOLD
}

/// Zeilen `src_y0..src_y0+rows` aus `src` (Breite `src_w`) nach Zeile
/// `dst_y0` in `dst` (Breite `dst_w`) kopieren – zeilenweise via rohem Buffer.
fn copy_rows(
    src: &[u8],
    src_w: u32,
    src_y0: u32,
    dst: &mut [u8],
    dst_w: u32,
    dst_y0: u32,
    rows: u32,
) {
    let sw = src_w as usize;
    let dw = dst_w as usize;
    let n = sw.min(dw) * 4;
    for y in 0..rows as usize {
        let s = ((src_y0 as usize + y) * sw) * 4;
        let d = ((dst_y0 as usize + y) * dw) * 4;
        dst[d..d + n].copy_from_slice(&src[s..s + n]);
    }
}

/// Nächstes Foto unter Berücksichtigung der Überlappung anhängen:
/// Die ersten `skip` Zeilen von `next` sind bereits in `acc` enthalten.
pub fn append_scrolled(acc: &RgbaImage, next: &RgbaImage, skip: u32) -> RgbaImage {
    let w = acc.width().min(next.width());
    let keep = next.height().saturating_sub(skip);
    let h_out = acc.height() + keep;
    let mut buf = vec![0u8; w as usize * h_out as usize * 4];
    copy_rows(
        acc.as_raw(),
        acc.width(),
        0,
        &mut buf,
        w,
        0,
        acc.height(),
    );
    copy_rows(
        next.as_raw(),
        next.width(),
        skip,
        &mut buf,
        w,
        acc.height(),
        keep,
    );
    RgbaImage::from_raw(w, h_out, buf).expect("Buffer passt zur Größe")
}

/// Maus in (cx,cy) positionieren und `notches` Radschritte senden (Windows).
///
/// Das Wheel wird ZWEIFACH ausgelöst, damit es in jedem Fall am Ziel ankommt:
/// 1. per `PostMessage(WM_MOUSEWHEEL)` direkt an das Fenster unter der Maus –
///    unabhängig davon, welches Fenster gerade den Fokus hat (sonst scrollt
///    das fokussierte Fenster, nicht der markierte Bereich), und
/// 2. als echtes Wheel-Input über `mouse_event` (fängt Fokus-Faelle ab).
/// Die tatsächliche Scrollweite wird anschließend aus den Bildern gemessen;
/// ein Doppel-Scroll ist damit unkritisch.
#[cfg(windows)]
pub fn scroll_wheel(cx: i32, cy: i32, notches: i32) -> Result<(), String> {
    use windows_sys::Win32::Foundation::POINT;
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{mouse_event, MOUSEEVENTF_WHEEL};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetAncestor, PostMessageW, SetCursorPos, WindowFromPoint, GA_ROOT, WM_MOUSEWHEEL,
    };
    let delta = notches * 120; // WHEEL_DELTA = 120 je Notch
    unsafe {
        if SetCursorPos(cx, cy) == 0 {
            return Err("Mauszeiger konnte nicht positioniert werden.".into());
        }

        // 1) Wheel direkt ans Fenster unter dem Zeiger posten (fokusunabhaengig)
        let hit = WindowFromPoint(POINT { x: cx, y: cy });
        if !hit.is_null() {
            let root = GetAncestor(hit, GA_ROOT);
            let target = if root.is_null() { hit } else { root };
            // wParam: Wheel-Distanz im High-Word, lParam: Mausposition (Screen)
            let lparam = (((cy as u32) << 16) | ((cx as u32) & 0xFFFF)) as isize;
            PostMessageW(target, WM_MOUSEWHEEL, (delta as usize) << 16, lparam);
        }

        // 2) Zusätzlich echtes Wheel-Input
        mouse_event(MOUSEEVENTF_WHEEL, 0, 0, delta as i32, 0);
    }
    Ok(())
}

#[cfg(not(windows))]
pub fn scroll_wheel(_cx: i32, _cy: i32, _notches: i32) -> Result<(), String> {
    Err("Die Scroll-Aufnahme wird nur unter Windows unterstützt.".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::imageops::crop_imm;

    /// Deterministisches Musterbild.
    fn pattern(w: u32, h: u32, seed: u32) -> RgbaImage {
        RgbaImage::from_fn(w, h, |x, y| {
            let v = ((x.wrapping_mul(7) ^ y.wrapping_mul(13) ^ seed.wrapping_mul(31)) % 256) as u8;
            image::Rgba([v, v.wrapping_add(40), v.wrapping_add(90), 255])
        })
    }

    fn crop(img: &RgbaImage, x: u32, y: u32, w: u32, h: u32) -> RgbaImage {
        crop_imm(img, x, y, w, h).to_image()
    }

    #[test]
    fn scrollweite_wird_erkannt() {
        let full = pattern(200, 400, 1);
        let a = crop(&full, 0, 0, 200, 200); // Inhalt 0..200
        let b = crop(&full, 0, 80, 200, 200); // Inhalt 80..280 -> Scrollweite 80
        let (s, err) = find_scroll_offset(&a, &b);
        assert_eq!(s, 80, "Scrollweite erkannt (err={err:.2})");
        assert!(err < 1.0, "sollte exakt passen, err={err:.2}");
    }

    #[test]
    fn stillstand_wird_erkannt() {
        let a = pattern(200, 200, 2);
        assert!(is_still(&a, &a.clone()));
        let b = pattern(200, 200, 9);
        assert!(!is_still(&a, &b));
    }

    #[test]
    fn anfuegen_mit_ueberlappung() {
        let full = pattern(60, 500, 3);
        let s1 = crop(&full, 0, 0, 60, 200); // Inhalt 0..200
        let s2 = crop(&full, 0, 90, 60, 200); // Inhalt 90..290
        let (s, _) = find_scroll_offset(&s1, &s2);
        assert_eq!(s, 90);

        // Ueberlappung: acc deckt [0,200), Foto beginnt bei 90 -> skip = 110
        let skip = 200u32.saturating_sub(s);
        let stitched = append_scrolled(&s1, &s2, skip);
        assert_eq!(stitched.height(), 200 + (200 - skip));
        // Nahtstelle und Enden muessen dem Original entsprechen
        assert_eq!(stitched.get_pixel(30, 0), full.get_pixel(30, 0));
        assert_eq!(stitched.get_pixel(30, 199), full.get_pixel(30, 199));
        assert_eq!(stitched.get_pixel(30, 200), full.get_pixel(30, 200));
        assert_eq!(
            stitched.get_pixel(30, stitched.height() - 1),
            full.get_pixel(30, 289)
        );
    }

    #[test]
    fn kette_aus_drei_schritten_bleibt_lueckenfrei() {
        let full = pattern(80, 600, 5);
        let shot1 = crop(&full, 0, 0, 80, 200); // Inhalt 0..200
        let shot2 = crop(&full, 0, 90, 80, 200); // Inhalt 90..290
        let shot3 = crop(&full, 0, 175, 80, 200); // Inhalt 175..375

        let mut acc = shot1.clone();
        let mut prev = shot1;
        let mut total: u32 = 0; // kumulierter Bildschirm-Scroll
        for next in [shot2, shot3] {
            let (s, err) = find_scroll_offset(&prev, &next);
            assert!(err < MATCH_MAX_ERR, "Anschluss muess passen, err={err:.2}");
            total += s;
            let skip = acc.height().saturating_sub(total);
            acc = append_scrolled(&acc, &next, skip);
            prev = next;
        }

        // 200 + (200 - skip1) + (200 - skip2): skip1=110, skip2=115 -> 375
        // Zeilen, lueckenfrei = full[0..375]
        assert_eq!(acc.height(), 375);
        for y in [0u32, 99, 200, 300, 374] {
            assert_eq!(acc.get_pixel(40, y), full.get_pixel(40, y), "y={y}");
        }
    }

    #[test]
    fn grosses_offset_wird_nicht_auf_guete_vorgetaeuscht() {
        // Vollstaendig anderer Inhalt (Farben invertiert): Fehler muess hoch sein
        let a = pattern(150, 150, 11);
        let b = RgbaImage::from_fn(150, 150, |x, y| {
            let v =
                ((x.wrapping_mul(7) ^ y.wrapping_mul(13) ^ 11u32.wrapping_mul(31)) % 256) as u8;
            image::Rgba([255 - v, 255 - v, v, 255])
        });
        let (_s, err) = find_scroll_offset(&a, &b);
        assert!(err > MATCH_MAX_ERR, "err={err:.2} sollte hoch sein");
    }
}
