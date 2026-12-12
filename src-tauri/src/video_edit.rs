//! Video bearbeiten: Trimmen (Anfang/Ende) und Ausschnitt, Export als MP4.
//!
//! Ablauf: MP4 einlesen (`mp4`-Reader) → H.264-Samples der gewünschten
//! Zeitspanne dekodieren (OpenH264-Decoder, SPS/PPS werden aus der
//! `avcC`-Box vorgespeist, damit auch mitten in der Datei begonnen werden
//! kann) → optional zuschneiden → neu kodieren und als MP4 schreiben.
//!
//! Es werden keine neuen Abhängigkeiten gebraucht – Decoder, Encoder und
//! Container sind dieselben wie bei der Aufnahme.

use std::fs::File;
use std::io::BufReader;
use std::path::Path;

use image::RgbaImage;
use mp4::{Mp4Reader, TrackType};
use openh264::decoder::Decoder;

use crate::video_capture::VideoRecorder;

/// Ausschnitt in Video-Pixeln (oben links + Größe).
#[derive(Clone, Copy, Debug, serde::Serialize, serde::Deserialize)]
pub struct CropRect {
    pub x: u32,
    pub y: u32,
    pub w: u32,
    pub h: u32,
}

/// Ergebnis eines Exports.
#[derive(Debug, Clone, Copy)]
pub struct ExportInfo {
    pub frames: u64,
    pub width: u32,
    pub height: u32,
}

/// Länge-prefixierte NAL-Einheiten (avc1) in Startcode-Form (Annex B)
/// umwandeln – so erwartet der Decoder den Strom.
fn length_prefixed_to_annex_b(bytes: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(bytes.len() + 16);
    let mut i = 0usize;
    while i + 4 <= bytes.len() {
        let len = u32::from_be_bytes([bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]]) as usize;
        i += 4;
        if len == 0 || i + len > bytes.len() {
            break;
        }
        out.extend_from_slice(&[0, 0, 0, 1]);
        out.extend_from_slice(&bytes[i..i + len]);
        i += len;
    }
    out
}

/// Ausschnitt auf das Bild begrenzen und gerade machen (YUV420 verlangt
/// gerade Maße) – die Grundlage sowohl für die Zielgröße als auch fürs
/// Zuschnitten der einzelnen Frames.
fn clamp_crop(c: CropRect, w: u32, h: u32) -> Result<CropRect, String> {
    let x = c.x.min(w.saturating_sub(1)) & !1;
    let y = c.y.min(h.saturating_sub(1)) & !1;
    let cw = c.w.min(w - x) & !1;
    let ch = c.h.min(h - y) & !1;
    if cw < 16 || ch < 16 {
        return Err("Der Ausschnitt ist zu klein.".into());
    }
    Ok(CropRect {
        x,
        y,
        w: cw,
        h: ch,
    })
}

/// Frame auf den (bereits begrenzten) Ausschnitt zuschneiden.
fn crop_frame(img: &RgbaImage, c: CropRect) -> Result<RgbaImage, String> {
    let mut out = Vec::with_capacity((c.w * c.h * 4) as usize);
    for row in 0..c.h {
        for col in 0..c.w {
            let px = img
                .get_pixel_checked(c.x + col, c.y + row)
                .ok_or("Ausschnitt liegt außerhalb des Bildes.")?;
            out.extend_from_slice(&px.0);
        }
    }
    RgbaImage::from_raw(c.w, c.h, out).ok_or_else(|| "Bild konnte nicht erzeugt werden.".to_string())
}

/// Video schneiden und/oder zuschneiden und als MP4 speichern.
///
/// * `start_ms`/`end_ms` – Bereich in Millisekunden (0 bis Dateilänge)
/// * `crop` – optionaler Ausschnitt in Video-Pixeln
/// * `progress` – Fortschritt 0..1 (nach gelesenen Samples)
pub fn export_video(
    input: &Path,
    output: &Path,
    start_ms: u64,
    end_ms: u64,
    crop: Option<CropRect>,
    progress: impl FnMut(f32),
) -> Result<ExportInfo, String> {
    let result = export_inner(input, output, start_ms, end_ms, crop, progress);
    if result.is_err() {
        // Keine halbe oder leere Datei zurücklassen.
        let _ = std::fs::remove_file(output);
    }
    result
}

fn export_inner(
    input: &Path,
    output: &Path,
    start_ms: u64,
    end_ms: u64,
    crop: Option<CropRect>,
    mut progress: impl FnMut(f32),
) -> Result<ExportInfo, String> {
    let file = File::open(input).map_err(|e| format!("Video öffnen: {e}"))?;
    let size = file
        .metadata()
        .map_err(|e| format!("Videogröße: {e}"))?
        .len();
    let mut reader =
        Mp4Reader::read_header(BufReader::new(file), size).map_err(|e| format!("MP4 lesen: {e}"))?;

    // Videospur samt Zeiten und SPS/PPS ermitteln (Vorgreifen, weil danach
    // mutabel gelesen wird).
    let mut found: Option<(u32, u32, u32, u32, Vec<u8>, Vec<u8>)> = None;
    for (id, track) in reader.tracks() {
        if !matches!(track.track_type(), Ok(TrackType::Video)) {
            continue;
        }
        let timescale = track.trak.mdia.mdhd.timescale;
        let (w, h) = (u32::from(track.width()), u32::from(track.height()));
        let Some(avc1) = track.trak.mdia.minf.stbl.stsd.avc1.as_ref() else {
            continue;
        };
        let (Some(sps), Some(pps)) = (
            avc1
                .avcc
                .sequence_parameter_sets
                .get(0)
                .map(|n| n.bytes.clone()),
            avc1
                .avcc
                .picture_parameter_sets
                .get(0)
                .map(|n| n.bytes.clone()),
        ) else {
            continue;
        };
        found = Some((*id, timescale, w, h, sps, pps));
        break;
    }
    let (track_id, timescale, width, height, sps, pps) =
        found.ok_or("Die Datei enthält keine H.264-Videospur.")?;
    if timescale == 0 {
        return Err("Ungültige Zeiteinheit in der Datei.".into());
    }

    let count = reader
        .sample_count(track_id)
        .map_err(|e| format!("Samples zählen: {e}"))?;
    let to_units = |ms: u64| ms * u64::from(timescale) / 1000;
    let first_units = to_units(start_ms);
    let last_units = if end_ms > start_ms {
        to_units(end_ms)
    } else {
        u64::MAX
    };

    // Zielgröße bestimmen (ggf. beschnitten), gerade für YUV420.
    let eff_crop = match crop {
        Some(c) => Some(clamp_crop(c, width, height)?),
        None => None,
    };
    let (out_w, out_h) = match eff_crop {
        Some(c) => (c.w, c.h),
        None => (width & !1, height & !1),
    };

    let mut rec = VideoRecorder::new(output, out_w, out_h)?;

    // Decoder: SPS/PPS vorspeisen, damit auch ab der Mitte begonnen werden
    // kann (der erste Schlüsseltrag der Datei enthält sie nicht immer).
    let mut decoder = Decoder::new().map_err(|e| format!("Video-Decoder: {e}"))?;
    let mut priming = Vec::with_capacity(sps.len() + pps.len() + 8);
    priming.extend_from_slice(&[0, 0, 0, 1]);
    priming.extend_from_slice(&sps);
    priming.extend_from_slice(&[0, 0, 0, 1]);
    priming.extend_from_slice(&pps);
    let _ = decoder.decode(&priming);

    let mut frames: u64 = 0;
    let mut first_pts: Option<u64> = None;
    // Achtung: Sample-IDs sind in MP4 EINS-BASIERT (erstes Sample = 1).
    for i in 1..=count {
        let Some(sample) = reader
            .read_sample(track_id, i)
            .map_err(|e| format!("Sample {i} lesen: {e}"))?
        else {
            continue;
        };
        if sample.start_time < first_units || sample.start_time >= last_units {
            continue;
        }

        let annex_b = length_prefixed_to_annex_b(&sample.bytes);
        for packet in openh264::nal_units(&annex_b) {
            let Ok(Some(yuv)) = decoder.decode(packet) else {
                continue;
            };
            let mut rgba = vec![0u8; (width * height * 4) as usize];
            yuv.write_rgba8(&mut rgba);
            let img = RgbaImage::from_raw(width, height, rgba)
                .ok_or_else(|| "Dekodiertes Bild hat unerwartete Größe.".to_string())?;
            let frame = match eff_crop {
                Some(c) => crop_frame(&img, c)?,
                None => img,
            };

            let start = *first_pts.get_or_insert(sample.start_time);
            let pts = (sample.start_time - start) * 1000 / u64::from(timescale);
            rec.push(&frame, pts)?;
            frames += 1;
        }
        progress(i as f32 / count as f32);
    }

    if frames == 0 {
        return Err("Im gewählten Bereich liegt kein Bild.".into());
    }
    rec.finish()?;
    progress(1.0);

    Ok(ExportInfo {
        frames,
        width: out_w,
        height: out_h,
    })
}

/// Länge einer MP4-Datei in Millisekunden (0 bei Fehlern).
pub fn video_duration_ms(path: &Path) -> u64 {
    let Ok(file) = File::open(path) else {
        return 0;
    };
    let Ok(size) = file.metadata().map(|m| m.len()) else {
        return 0;
    };
    let Ok(reader) = Mp4Reader::read_header(BufReader::new(file), size) else {
        return 0;
    };
    reader.duration().as_millis() as u64
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::video_capture::NOMINAL_FRAME_MS;

    /// Kleines Testvideo (64x64, 15 Frames) erzeugen.
    fn make_video(path: &Path, frames: u32) {
        let _ = std::fs::remove_file(path);
        let mut rec = VideoRecorder::new(path, 64, 64).expect("Recorder");
        for i in 0..frames {
            let img = RgbaImage::from_fn(64, 64, |x, y| {
                image::Rgba([
                    ((x + i * 5) % 64) as u8 * 4,
                    ((y + i * 3) % 64) as u8 * 4,
                    90u8,
                    255,
                ])
            });
            rec.push(&img, u64::from(i) * NOMINAL_FRAME_MS).expect("Frame");
        }
        rec.finish().expect("Abschluss");
    }

    fn tmp(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join("luxpic_video_edit");
        std::fs::create_dir_all(&dir).expect("Temp-Verzeichnis");
        dir.join(name)
    }

    #[test]
    fn schneiden_ohne_ausschnitt_liefert_gueltiges_mp4() {
        let src = tmp("src_plain.mp4");
        let out = tmp("out_plain.mp4");
        make_video(&src, 15);

        let info = export_video(&src, &out, 0, 0, None, |_| {}).expect("Export");
        assert!(info.frames >= 10, "mindestens die Hälfte: {}", info.frames);
        assert_eq!((info.width, info.height), (64, 64));

        let bytes = std::fs::read(&out).expect("lesen");
        assert_eq!(&bytes[4..8], b"ftyp");
        assert!(bytes.windows(4).any(|w| w == b"moov"), "moov fehlt");
        assert!(bytes.windows(4).any(|w| w == b"mdat"), "mdat fehlt");

        // Dauer darf die Quelle nicht überschreiten
        assert!(
            video_duration_ms(&out) <= video_duration_ms(&src) + 100,
            "Export länger als Quelle"
        );
        let _ = std::fs::remove_file(&src);
        let _ = std::fs::remove_file(&out);
    }

    #[test]
    fn trimmen_kuerzt_die_dauer() {
        let src = tmp("src_trim.mp4");
        let out = tmp("out_trim.mp4");
        make_video(&src, 30); // ~1 s

        let info = export_video(&src, &out, 0, 3 * NOMINAL_FRAME_MS, None, |_| {})
            .expect("Export");
        assert_eq!(info.frames, 3, "genau drei Frames erwartet");

        let bytes = std::fs::read(&out).expect("lesen");
        assert_eq!(&bytes[4..8], b"ftyp");
        let _ = std::fs::remove_file(&src);
        let _ = std::fs::remove_file(&out);
    }

    #[test]
    fn ausschnitt_aendert_die_groesse() {
        let src = tmp("src_crop.mp4");
        let out = tmp("out_crop.mp4");
        make_video(&src, 10);

        let crop = CropRect {
            x: 8,
            y: 4,
            w: 32,
            h: 16,
        };
        let info = export_video(&src, &out, 0, 0, Some(crop), |_| {}).expect("Export");
        assert_eq!((info.width, info.height), (32, 16), "Ausschnittgröße");

        // Größe auch in der Datei nachprüfen
        let file = File::open(&out).expect("lesen");
        let size = file.metadata().expect("größe").len();
        let reader = Mp4Reader::read_header(BufReader::new(file), size).expect("Header");
        let track = reader
            .tracks()
            .values()
            .find(|t| matches!(t.track_type(), Ok(TrackType::Video)))
            .expect("Videospur");
        assert_eq!((track.width(), track.height()), (32, 16));

        let _ = std::fs::remove_file(&src);
        let _ = std::fs::remove_file(&out);
    }

    #[test]
    fn leerer_bereich_wird_abgelehnt() {
        let src = tmp("src_empty.mp4");
        let out = tmp("out_empty.mp4");
        make_video(&src, 10);

        // Bereich nach dem Ende der Datei
        let err = export_video(&src, &out, 60_000, 61_000, None, |_| {});
        assert!(err.is_err(), "leerer Bereich muss einen Fehler liefern");
        assert!(!out.exists(), "keine Datei anlegen");
        let _ = std::fs::remove_file(&src);
    }

    #[test]
    fn laengenprefix_wird_zu_startcode() {
        let mut input = Vec::new();
        input.extend_from_slice(&2u32.to_be_bytes());
        input.extend_from_slice(&[0x65, 0x11]);
        input.extend_from_slice(&3u32.to_be_bytes());
        input.extend_from_slice(&[0x67, 0x42, 0x00]);
        let out = length_prefixed_to_annex_b(&input);
        assert_eq!(out, vec![0, 0, 0, 1, 0x65, 0x11, 0, 0, 0, 1, 0x67, 0x42, 0x00]);
        // Unvollständige Einheit wird abgeschnitten, nicht panikt
        assert!(length_prefixed_to_annex_b(&[0, 0, 0, 9, 1, 2]).is_empty());
    }
}
