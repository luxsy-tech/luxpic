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

/// Maximale Anzahl Scroll-Schritte (Begrenzung; die Gesamthöhe begrenzt
/// ohnehin stärker).
pub const MAX_STEPS: u32 = 600;
/// Mindest-Scrollweite – kleinere Versätze sind Rauschen (1 px ist bei
/// manuellem Fein-Scrollen schon eine echte Bewegung).
pub const MIN_SCROLL_PX: u32 = 1;
/// Gesamthöhe des Ergebnisses (Begrenzung von Speicher und Canvas-Limits).
pub const MAX_TOTAL_H: u32 = 30000;
/// Zeilen des Vergleichsausschnitts (je mehr Kontext, desto eindeutiger
/// die Scrollweite – zu wenig führte zu Doppelungen an Listen-Strukturen).
const PROBE_ROWS: usize = 64;
/// Scrollweite bis zu diesem Wert wird gesucht (px) – groß genug für
/// schnelles Scrollen zwischen zwei Aufnahmen.
pub const MAX_SCROLL_PX: u32 = 3000;
/// Stillstand-Schwelle (mean abs diff 0..255): Inhalt hat sich nicht bewegt.
pub const STILL_THRESHOLD: f64 = 4.0;
/// Offset-Match gilt als zu ungenau (kein sauberer Anschluss möglich).
pub const MATCH_MAX_ERR: f64 = 45.0;

/// Mean absolute difference (0..255) zwischen `prev[y + shift]` und `next[y]`
/// über die VOLLE Bildbreite. Bewusst die ganze Breite (statt eines
/// Ausschnitts in der Mitte): In Listen/Tabellen ist die Mitte häufig nur
/// Hintergrund – dann wäre die Scrollweite mehrdeutig (Doppelungen).
fn diff_at(prev: &RgbaImage, next: &RgbaImage, shift: u32) -> f64 {
    let (pw, ph) = (prev.width() as usize, prev.height() as usize);
    let (nw, nh) = (next.width() as usize, next.height() as usize);
    let cols = pw.min(nw);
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
        let pbase = ((y + shift as usize) * pw) * 4;
        let nbase = (y * nw) * 4;
        for i in 0..cols * 4 {
            sum += pb[pbase + i].abs_diff(nb[nbase + i]) as u64;
        }
        count += (cols * 4) as u64;
    }
    sum as f64 / count as f64
}

/// Wie `diff_at`, aber über die VOLLE Überlappung (alle Zeilen) –
/// repräsentativer für die Endbewertung der Kandidaten.
fn diff_full(prev: &RgbaImage, next: &RgbaImage, shift: u32) -> f64 {
    let (pw, ph) = (prev.width() as usize, prev.height() as usize);
    let (nw, nh) = (next.width() as usize, next.height() as usize);
    let cols = pw.min(nw);
    let rows = (ph.saturating_sub(shift as usize)).min(nh);
    if rows == 0 || cols == 0 {
        return f64::INFINITY;
    }
    let pb = prev.as_raw();
    let nb = next.as_raw();
    let mut sum: u64 = 0;
    let mut count: u64 = 0;
    for y in 0..rows {
        let pbase = ((y + shift as usize) * pw) * 4;
        let nbase = (y * nw) * 4;
        for i in 0..cols * 4 {
            sum += pb[pbase + i].abs_diff(nb[nbase + i]) as u64;
        }
        count += (cols * 4) as u64;
    }
    sum as f64 / count as f64
}

/// Scrollweite zwischen zwei aufeinanderfolgenden Fotos suchen:
/// `next[y] == prev[y + s]`.
///
/// Phase1: Grobsuche über alle Kandidaten (volle Breite, erste PROBE_ROWS
/// Zeilen). Phase2: Die Top-3-Kandidaten werden über die VOLLE
/// Überlappung neu bewertet – das entscheidet verlässlicher zwischen
/// ähnlichen Kandidaten (sonst rutschte die Naht um einige Pixel, was
/// Doppelkonturen/„Unschärfe" erzeugte).
/// Gibt `(s, mean_error)` zurück; ein kleiner Fehler bedeutet sicheren
/// Anschluss.
pub fn find_scroll_offset(prev: &RgbaImage, next: &RgbaImage) -> (u32, f64) {
    let max = MAX_SCROLL_PX
        .min(prev.height().saturating_sub(8))
        .max(MIN_SCROLL_PX);

    // Phase1: Grobsuche über die ersten PROBE_ROWS Zeilen
    let mut all: Vec<(u32, f64)> = Vec::new();
    let mut s = MIN_SCROLL_PX;
    while s <= max {
        all.push((s, diff_at(prev, next, s)));
        s += 1;
    }
    if all.is_empty() {
        return (MIN_SCROLL_PX, f64::INFINITY);
    }
    all.sort_by(|a, b| a.1.partial_cmp(&b.1).unwrap_or(std::cmp::Ordering::Equal));

    // Phase2: Top-3 über die volle Überlappung neu bewerten
    let mut best = all[0].0;
    let mut best_err = diff_full(prev, next, all[0].0);
    for &(cand, _) in all.iter().take(3).skip(1) {
        let e = diff_full(prev, next, cand);
        if e < best_err {
            best_err = e;
            best = cand;
        }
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

/// Ist die Zeile ein weißes1-px-Artefakt? Kriterien: mehr als80 % der
/// Pixel weiß (z. B.98 % weiße Nahtzeile mit vereinzelten dunklen Resten)
/// ODER ein zusammenhängender weißer Lauf>=100px (z. B. nur rechte Hälfte).
fn row_is_white_artifact(buf: &[u8], width: usize, y: usize) -> bool {
    const MIN_RUN: usize = 100;
    if width < MIN_RUN {
        return false;
    }
    let start = y * width * 4;
    if start + width * 4 > buf.len() {
        return false;
    }
    let mut white = 0usize;
    let mut run = 0usize;
    let mut max_run = 0usize;
    for i in 0..width {
        let o = start + i * 4;
        let is_white = buf[o + 3] > 128 && buf[o] > 245 && buf[o + 1] > 245 && buf[o + 2] > 245;
        if is_white {
            white += 1;
            run += 1;
            max_run = max_run.max(run);
        } else {
            run = 0;
        }
    }
    white * 10 >= width * 8 || max_run >= MIN_RUN
}

/// Zeile `y` durch ihre Nachbarzeileersetzen (weißes1-px-Artefakt).
fn repair_row(buf: &mut [u8], width: usize, y: usize, height: usize) {
    if height < 2 {
        return;
    }
    let src = if y + 1 < height { y + 1 } else { y - 1 };
    if src == y {
        return;
    }
    let (from, to) = (src * width * 4, y * width * 4);
    buf.copy_within(from..from + width * 4, to);
}

/// Pixel-Differenz zweier Zeilen (volle Breite) – Mittelwert 0..255.
fn row_diff(a: &RgbaImage, a_y: u32, b: &RgbaImage, b_y: u32) -> f64 {
    let (aw, ah) = (a.width() as usize, a.height() as usize);
    let (bw, bh) = (b.width() as usize, b.height() as usize);
    if a_y as usize >= ah || b_y as usize >= bh {
        return f64::INFINITY;
    }
    let cols = aw.min(bw);
    if cols == 0 {
        return f64::INFINITY;
    }
    let pa = a.as_raw();
    let pb = b.as_raw();
    let ab = (a_y as usize * aw) * 4;
    let bb = (b_y as usize * bw) * 4;
    let mut sum: u64 = 0;
    for i in 0..cols * 4 {
        sum += pa[ab + i].abs_diff(pb[bb + i]) as u64;
    }
    sum as f64 / (cols * 4) as f64
}

/// Anschluss vor dem Anhängen prüfen und `skip` korrigieren.
///
/// Verglichen werden die letzten `CHECK_ROWS` acc-Zeilen mit `next` an der
/// erwarteten Stelle (`skip - CHECK_ROWS .. skip`). Liegen sie um `k` px
/// daneben, war die gemessene Scrollsumme um `k` zu klein (Lücke) bzw.
/// zu groß (Doppelung) – `skip` wird um `k` korrigiert. Die Mehrzeilen-
/// Prüfung entscheidet auch dann, wenn die eigentliche Nahtzeile leer/
/// monochrom ist (dann sagt nur der umgebende Text die Wahrheit).
pub fn correct_skip(acc: &RgbaImage, next: &RgbaImage, skip: u32) -> u32 {
    const CHECK_ROWS: u32 = 12;
    if acc.height() < CHECK_ROWS || skip < CHECK_ROWS || next.height() < CHECK_ROWS {
        return skip;
    }
    let start_a = acc.height() - CHECK_ROWS; // erste zu prüfende acc-Zeile
    let start_b = skip - CHECK_ROWS; // entsprechende Stelle in next

    let err_at = |k: i64| -> f64 {
        let mut sum = 0.0;
        let mut n = 0.0;
        for i in 0..CHECK_ROWS {
            let idx = start_b as i64 + i as i64 - k;
            if idx < 0 || idx as u32 >= next.height() {
                return f64::INFINITY;
            }
            let e = row_diff(acc, start_a + i, next, idx as u32);
            if !e.is_finite() {
                return f64::INFINITY;
            }
            sum += e;
            n += 1.0;
        }
        sum / n
    };

    let base_err = err_at(0);
    if base_err < 3.0 {
        return skip; // passt bereits
    }
    let mut best_k = 0i64;
    let mut best_err = base_err;
    for k in -600i64..=600i64 {
        if k == 0 {
            continue;
        }
        let e = err_at(k);
        if e < best_err || (e == best_err && k.abs() < best_k.abs()) {
            best_err = e;
            best_k = k;
        }
    }
    if best_k != 0 && best_err < 3.0 && best_err * 3.0 < base_err {
        eprintln!(
            "[LuxPic] Scrollbild: Naht korrigiert (skip {skip} -> {}, k={best_k}, err {base_err:.1}->{best_err:.1})",
            (skip as i64 - best_k) as u32
        );
        return ((skip as i64 - best_k).clamp(0, next.height() as i64)) as u32;
    }
    skip
}

/// Zeile `src_y` aus `src` nach Zeile `dst_y` in `dst` kopieren – genutzt,
/// um eine verdeckte Zeile aus einem anderen Foto mit dem sauberen
/// Seiteninhalt nachzuliefern.
pub fn copy_row(src: &RgbaImage, src_y: u32, dst: &mut RgbaImage, dst_y: u32) {
    if src_y >= src.height() || dst_y >= dst.height() {
        return;
    }
    let cols = src.width().min(dst.width());
    for x in 0..cols {
        let p = *src.get_pixel(x, src_y);
        dst.get_pixel_mut(x, dst_y).0 = p.0;
    }
}

/// Anteil der Spalten, die an identischer Bildschirmposition exakt
/// übereinstimmen (0..1). Ein fixiertes Element liefert hier einen hohen
/// Wert – selbst wenn der Hintergrund darunter um die Scrollweite gewandert
/// ist. Echter Inhalt wandert mit der Seite und stimmt spaltenweise fast nie
/// exakt überein.
fn same_column_fraction(a: &RgbaImage, a_y: u32, b: &RgbaImage, b_y: u32) -> f64 {
    let cols = a.width().min(b.width());
    if cols == 0 || a_y >= a.height() || b_y >= b.height() {
        return 0.0;
    }
    let ab = a.as_raw();
    let bb = b.as_raw();
    let ao = a_y as usize * a.width() as usize * 4;
    let bo = b_y as usize * b.width() as usize * 4;
    let mut hit = 0u32;
    for x in 0..cols as usize {
        let i = ao + x * 4;
        let j = bo + x * 4;
        if ab[i].abs_diff(bb[j]) <= 12
            && ab[i + 1].abs_diff(bb[j + 1]) <= 12
            && ab[i + 2].abs_diff(bb[j + 2]) <= 12
        {
            hit += 1;
        }
    }
    hit as f64 / cols as f64
}

/// Ergebnis der Suche nach fixierten Elementen in zwei aufeinanderfolgenden
/// Fotos (Overlay-Hinweis, Sticky-Header, Browser-Tooltip, Werbung).
#[derive(Default)]
pub struct FixedRows {
    /// Zeilen von `a`, die ein fixiertes Element zeigen – deren Seiteninhalt
    /// wird beim Anhängen aus `b` nachgeliefert.
    pub in_a: Vec<u32>,
    /// Zeilen von `b`, die ein fixiertes Element zeigen – dürfen NICHT als
    /// Quelle fürs Nachliefern dienen.
    pub in_b: Vec<u32>,
    /// Zeilen von `b`, die mit sehr guter Spaltenübereinstimmung zeigen,
    /// dass dort ein fixiertes Element sitzt – Grundlage fürs Abschneiden
    /// am Bildende, wenn kein Folgefoto mehr existiert.
    pub cut_b: Vec<u32>,
}

/// Zeilen, die in beiden Fotos an der gleichen Bildschirmposition stehen,
/// obwohl die Seite um `s` px gescrollt ist. Deren Seiteninhalt ist in dem
/// jeweiligen Foto verdeckt – die saubere Entsprechung liegt im anderen Foto
/// um `s` px versetzt.
pub fn find_fixed_rows(a: &RgbaImage, b: &RgbaImage, s: u32) -> FixedRows {
    /// Mindestanteil identischer Spalten (Elementbreite relativ zur Region).
    const SAME_FRAC: f64 = 0.06;
    /// Mindestunterschied zum echten Seiteninhalt (sonst nur Flächenton, der
    /// zufällig gleich aussieht).
    const PAGE_MIN: f64 = 12.0;

    let mut out = FixedRows::default();

    // a-Seite: nur Zeilen mit Seitenentsprechung in b (y >= s) – jüngere
    // Zeilen können ohnehin nicht nachgeliefert werden.
    for y in s..a.height() {
        if same_column_fraction(a, y, b, y) < SAME_FRAC {
            continue;
        }
        if row_diff(a, y, b, y - s) > PAGE_MIN {
            out.in_a.push(y);
        }
    }

    for y in 0..b.height() {
        let frac = same_column_fraction(b, y, a, y);
        if frac < SAME_FRAC {
            continue;
        }
        if y + s < a.height() {
            let page = row_diff(b, y, a, y + s);
            if page > PAGE_MIN {
                out.in_b.push(y);
                out.cut_b.push(y);
            }
        } else {
            // Kein Seitenvergleich möglich (b reicht weiter als a): Die
            // Spaltenübereinstimmung allein entscheidet – echter Inhalt
            // wandert mit der Seite und stimmt spaltenweise nicht exakt.
            out.cut_b.push(y);
        }
    }
    out
}

/// Nächstes Foto unter Berücksichtigung der Überlappung anhängen:
/// Die ersten `skip` Zeilen von `next` sind bereits in `acc` enthalten.
/// Repariert anschließend ein weißes Naht-Artefakt (1-px-Linie an der
/// Naht bzw. am Bildanfang), indem die betroffene Zeile durch ihre
/// Nachbarzeileersetzt wird.
pub fn append_scrolled(acc: &RgbaImage, next: &RgbaImage, skip: u32) -> RgbaImage {
    let w = acc.width().min(next.width()) as usize;
    let keep = next.height().saturating_sub(skip);
    let h_out = acc.height() + keep;
    let mut buf = vec![0u8; w * h_out as usize * 4];
    copy_rows(
        acc.as_raw(),
        acc.width(),
        0,
        &mut buf,
        w as u32,
        0,
        acc.height(),
    );
    copy_rows(
        next.as_raw(),
        next.width(),
        skip,
        &mut buf,
        w as u32,
        acc.height(),
        keep,
    );

    // Weiße Naht-/Anfangszeile reparieren (Artefakt, kein Seiteninhalt)
    let seam = acc.height() as usize; // erste angehängte Zeile
    for y in [0usize, seam] {
        if y < h_out as usize && row_is_white_artifact(&buf, w, y) {
            repair_row(&mut buf, w, y, h_out as usize);
        }
    }

    RgbaImage::from_raw(w as u32, h_out, buf).expect("Buffer passt zur Größe")
}

/// Weiße1-px-Artefakte im gesamten Bild entfernen (auch Nahtzeilen mit
/// vereinzelten dunklen Resten, z. B.98 % weiß – und der Bildanfang, der
/// nicht durch `append_scrolled` läuft).
pub fn repair_white_artifacts(img: &mut RgbaImage) {
    let (w, h) = (img.width() as usize, img.height() as usize);
    if w < 100 || h < 2 {
        return;
    }
    let mut data = img.as_raw().clone();
    for y in 0..h {
        if row_is_white_artifact(&data, w, y) {
            repair_row(&mut data, w, y, h);
        }
    }
    if let Some(new) = RgbaImage::from_raw(w as u32, h as u32, data) {
        *img = new;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::imageops::crop_imm;

    /// Deterministisches Musterbild (mit gebrochener Periode, damit
    /// y und y+256 nicht kollidieren).
    fn pattern(w: u32, h: u32, seed: u32) -> RgbaImage {
        RgbaImage::from_fn(w, h, |x, y| {
            let v = ((x.wrapping_mul(7) ^ y.wrapping_mul(13) ^ (y / 256).wrapping_mul(91)
                ^ seed.wrapping_mul(31))
                % 256) as u8;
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

    /// Listen-Struktur wie bei echten Docker-/Server-Listen: gleich hohe
    /// Zeilen mit wechselndem Hintergrund über die volle Breite, Text nur
    /// ganz links (Namen) und rechts (Pfade) – die Mitte ist informationsschwach.
    /// Genau diese Struktur machte einen Vergleichsausschnitt aus der Bildmitte
    /// mehrdeutig (Doppelungen im Ergebnis).
    fn list_image(w: u32, h: u32) -> RgbaImage {
        RgbaImage::from_fn(w, h, |x, y| {
            let row = y / 41; // Zeilenhöhe wie in echten Listen
            let bar = if row % 2 == 0 {
                [24u8, 38, 64, 255]
            } else {
                [30u8, 46, 74, 255]
            };
            if x > 140 && x < w.saturating_sub(140) {
                return image::Rgba(bar); // Mitte: nur Balken (kein Text)
            }
            // Eindeutiger „Text“ pro Zeile links/rechts
            let v = ((row.wrapping_mul(197) ^ (x as u32).wrapping_mul(7)) % 250) as u8 + 3;
            if x <= 140 {
                image::Rgba([v, v.wrapping_add(60), 230, 255])
            } else {
                image::Rgba([230, v, v.wrapping_add(40), 255])
            }
        })
    }

    #[test]
    fn listenstruktur_wird_exakt_gemessen() {
        // Scrollweite als Vielfaches der Zeilenhöhe – der harteste Fall,
        // weil Balken und Struktur dabei exakt gleich aussehen.
        let full = list_image(700, 3000);
        let scroll = 410u32; // 10 Zeilen
        let a = crop(&full, 0, 0, 700, 600);
        let b = crop(&full, 0, scroll, 700, 600);
        let (s, err) = find_scroll_offset(&a, &b);
        assert_eq!(s, scroll, "Scrollweite muss exakt sein (err={err:.2})");
        assert!(err < MATCH_MAX_ERR, "err={err:.2}");
    }

    #[test]
    fn weisse_anfangszeile_wird_repariert() {
        // Weißes1-px-Artefakt am Bildanfang (nur rechte Haelfte weiß)
        let mut img = pattern(300, 50, 7);
        for x in 0..300 {
            img.put_pixel(x, 0, image::Rgba([255u8, 255, 255, 255]));
        }
        assert!(row_is_white_artifact(img.as_raw(), 300, 0));
        repair_white_artifacts(&mut img);
        assert_ne!(
            img.get_pixel(150, 0),
            &image::Rgba([255u8, 255, 255, 255]),
            "weiße Anfangszeile muss entfernt sein"
        );
        // Nur die erste Zeile wird angefasst
        assert_ne!(img.get_pixel(150, 1), &image::Rgba([255u8, 255, 255, 255]));
    }

    #[test]
    fn fast_ganz_weisse_zeile_mit_dunklen_resten_wird_repariert() {
        // Realistischer Fall:98 % weiß, aber vereinzelte dunkle Pixel
        // unterbrechen den weißen Lauf (deshalb zaehlt der Weiß-Anteil).
        let mut img = pattern(300, 20, 9);
        for x in 0..300 {
            img.put_pixel(x, 5, image::Rgba([255u8, 255, 255, 255]));
        }
        for x in (20..300).step_by(30) {
            img.put_pixel(x, 5, image::Rgba([10u8, 10, 10, 255])); // dunkle Reste
        }
        assert!(row_is_white_artifact(img.as_raw(), 300, 5));
        repair_white_artifacts(&mut img);
        assert_ne!(
            img.get_pixel(150, 5),
            &image::Rgba([255u8, 255, 255, 255]),
            "weiße Nahtzeile muss entfernt sein"
        );
    }

    #[test]
    fn schmale_weisse_flecken_gelten_nicht_als_artefakt() {
        // Normaler heller Text/Bestandteil: kein breiter weißer Lauf
        let mut img = pattern(300, 20, 9);
        for x in 100..140 {
            // nur40 px breit
            img.put_pixel(x, 3, image::Rgba([255u8, 255, 255, 255]));
        }
        assert!(!row_is_white_artifact(img.as_raw(), 300, 3));
    }

    #[test]
    fn naht_korrektur_schliesst_luecke() {
        // acc endet bei Zeile A; next enthaelt die acc-letzte Zeile um k px
        // tiefer als erwartet (gemessene Scrollsumme war um k zu klein).
        let full = pattern(300, 1200, 21);
        let a = crop(&full, 0, 0, 300, 600); // Inhalt0..600
        let scroll = 400u32; // echte Scrollweite
        let next = crop(&full, 0, scroll, 300, 600); // Inhalt400..1000
        // skip so berechnen, als waere die Scrollsumme um120px zu klein gewesen
        let wrong_skip = 600u32 - (scroll - 120);
        let fixed = correct_skip(&a, &next, wrong_skip);
        assert_eq!(fixed, 600 - scroll, "skip muss auf den echten Wert korrigiert werden");
    }

    #[test]
    fn naht_korrektur_laesst_korrekten_skip_unangetastet() {
        let full = pattern(300, 1200, 22);
        let a = crop(&full, 0, 0, 300, 600);
        let next = crop(&full, 0, 400, 300, 600);
        let skip = 600u32 - 400;
        assert_eq!(correct_skip(&a, &next, skip), skip, "korrekter Skip bleibt");
    }

    #[test]
    fn scrollweite_ueber_frueherer_suchgrenze() {
        // Schnelles Scrollen zwischen zwei Aufnahmen: mehr als die fruehere
        // Grenze von 1200 px – sonst wurde die Naht falsch gesetzt.
        // Voraussetzung: Die Fotos ueberlappen sich noch (a hoeher als s).
        let full = list_image(700, 4000);
        let scroll = 1470u32;
        let a = crop(&full, 0, 0, 700, 2000);
        let b = crop(&full, 0, scroll, 700, 600);
        let (s, err) = find_scroll_offset(&a, &b);
        assert_eq!(s, scroll, "Scrollweite muss exakt sein (err={err:.2})");
        assert!(err < MATCH_MAX_ERR, "err={err:.2}");
    }

    /// Element an einer festen Bildschirmposition in BEIDE Fotos zeichnen
    /// (z. B. den Overlay-Hinweis, der in jedes Foto mitfotografiert wird).
    fn stamp_fixed(img: &mut RgbaImage, y0: u32, y1: u32, x0: u32, x1: u32) {
        for y in y0..y1.min(img.height()) {
            for x in x0..x1.min(img.width()) {
                img.put_pixel(x, y, image::Rgba([46u8, 46, 46, 255]));
            }
        }
    }

    #[test]
    fn fixierte_elemente_werden_in_beiden_fotos_erkannt() {
        let full = pattern(300, 1200, 41);
        let mut a = crop(&full, 0, 0, 300, 600); // Inhalt 0..600
        let mut b = crop(&full, 0, 200, 300, 600); // Scrollweite 200
        // Fixiertes Element an Bildschirmzeile 500..506 (nur mittig, wie ein
        // Hinweis-Balken auf ansonsten hellem Grund) – beide Fotos zeigen es
        // an derselben Stelle, nur der Seiteninhalt dahinter ist ein anderer.
        stamp_fixed(&mut a, 500, 506, 60, 240);
        stamp_fixed(&mut b, 500, 506, 60, 240);
        // Zweites Element weiter oben (Bildschirmzeile 100..106): In `a`
        // jünger als die Scrollweite – dort lässt sich nichts nachliefern,
        // als Quellen-Sperre für `b` muss es aber erkennbar sein.
        stamp_fixed(&mut a, 100, 106, 60, 240);
        stamp_fixed(&mut b, 100, 106, 60, 240);

        let fix = find_fixed_rows(&a, &b, 200);
        for y in 500..506 {
            assert!(
                fix.in_a.contains(&y),
                "a-Zeile {y} muss als fixiert gelten: {:?}",
                fix.in_a
            );
            assert!(
                fix.cut_b.contains(&y),
                "b-Zeile {y} muss fürs Abschneiden markiert sein: {:?}",
                fix.cut_b
            );
        }
        for y in 100..106 {
            assert!(
                fix.in_b.contains(&y),
                "b-Zeile {y} darf nicht als Quelle dienen: {:?}",
                fix.in_b
            );
            assert!(fix.cut_b.contains(&y), "b-Zeile {y} fehlt in cut_b");
        }
        // Echter Inhalt wandert mit der Seite und darf nicht als fixiert gelten
        for y in [250u32, 350] {
            assert!(
                !fix.in_a.contains(&y),
                "Inhaltszeile {y} ist kein Element: {:?}",
                fix.in_a
            );
            assert!(
                !fix.in_b.contains(&y),
                "Inhaltszeile {y} ist kein Element: {:?}",
                fix.in_b
            );
            assert!(
                !fix.cut_b.contains(&y),
                "Inhaltszeile {y} darf nicht abgeschnitten werden: {:?}",
                fix.cut_b
            );
        }
    }

    #[test]
    fn copy_row_lieferet_seiteninhalt_nach() {
        let full = pattern(200, 800, 42);
        let mut acc = crop(&full, 0, 0, 200, 400);
        let next = crop(&full, 0, 200, 200, 400);
        // acc-Zeile 350 verdeckt (Element), die saubere Entsprechung ist
        // in next an Zeile 350 - 200 = 150
        stamp_fixed(&mut acc, 350, 356, 0, 200);
        assert_ne!(acc.get_pixel(100, 350), next.get_pixel(100, 150));

        copy_row(&next, 150, &mut acc, 350);
        assert_eq!(
            acc.get_pixel(100, 350),
            next.get_pixel(100, 150),
            "verdeckte Zeile muss den Seiteninhalt enthalten"
        );
        assert_eq!(
            acc.get_pixel(100, 350),
            full.get_pixel(100, 350),
            "Seiteninhalt = Originalzeile"
        );
    }

    #[test]
    fn copy_row_ignoriert_unmoegliche_zeilen() {
        let mut a = pattern(50, 20, 43);
        let b = pattern(50, 20, 44);
        copy_row(&b, 999, &mut a, 0); // Quelle existiert nicht
        copy_row(&b, 0, &mut a, 999); // Ziel existiert nicht
        assert_eq!(a.height(), 20, "Bild darf unveraendert bleiben");
    }
}