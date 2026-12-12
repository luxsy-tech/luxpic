//! Video-Aufnahme: Bildschirm-Frames als H.264 in einen MP4-Container.
//!
//! Kodierung über Cisco OpenH264 (wird beim Kompilieren eingebaut), Container
//! über die `mp4`-Bibliothek – es wird kein externes Programm benötigt.
//!
//! Zeitstempel kommen aus der Echtzeit: Schafft die Aufnahme nur 15 fps statt
//! der angestrebten 30, bleibt das Video trotzdem in realer Geschwindigkeit
//! (kein Zeitraffer). Dafür wird jeder Frame erst geschrieben, wenn die Dauer
//! zum nächsten Frame feststeht; der letzte Frame bekommt die Nominaldauer.

use std::fs::File;
use std::io::BufWriter;
use std::path::Path;
use std::str::FromStr;

use image::RgbaImage;
use mp4::{
    AvcConfig, FourCC, MediaConfig, Mp4Config, Mp4Sample, Mp4Writer, TrackConfig, TrackType,
};
use openh264::encoder::{BitRate, Encoder, EncoderConfig, FrameRate, FrameType};
use openh264::formats::{RGBSource, YUVBuffer};
use openh264::{OpenH264API, Timestamp};

/// Ziel-Bildrate der Aufnahme.
pub const VIDEO_FPS: u64 = 30;
/// Nominale Frame-Dauer (ms) – für den ersten bzw. letzten Frame.
pub const NOMINAL_FRAME_MS: u64 = 1000 / VIDEO_FPS;

/// RGBA-Pixel des Frames als Quelle für den Encoder (volle Breite, ohne
/// Zeilenabstand – die Puffer von xcap sind lückenlos).
struct RgbaSource<'a> {
    width: usize,
    height: usize,
    data: &'a [u8],
}

impl RGBSource for RgbaSource<'_> {
    fn dimensions(&self) -> (usize, usize) {
        (self.width, self.height)
    }

    fn pixel_f32(&self, x: usize, y: usize) -> (f32, f32, f32) {
        let i = (y * self.width + x) * 4;
        (
            self.data[i] as f32,
            self.data[i + 1] as f32,
            self.data[i + 2] as f32,
        )
    }
}

/// Startcode (00 00 00 01 / 00 00 01) vor einer NAL-Einheit entfernen.
fn strip_start_code(nal: &[u8]) -> &[u8] {
    if nal.starts_with(&[0, 0, 0, 1]) {
        &nal[4..]
    } else if nal.starts_with(&[0, 0, 1]) {
        &nal[3..]
    } else {
        nal
    }
}

/// NAL-Typ (Bits 0..5 des Headers).
fn nal_type(nal: &[u8]) -> u8 {
    nal.first().map(|b| b & 0x1f).unwrap_or(0)
}

/// Aufnahme eines Bereichs als MP4-Datei.
pub struct VideoRecorder {
    encoder: Encoder,
    writer: Mp4Writer<BufWriter<File>>,
    track_added: bool,
    width: u32,
    height: u32,
    /// Anzahl bereits geschriebener Frames.
    frames: u64,
    /// Der zuletzt kodierte, noch nicht geschriebene Frame.
    pending: Option<PendingSample>,
    /// Akkumulierte Sample-Zeit (Timescale = ms).
    clock: u64,
}

struct PendingSample {
    bytes: Vec<u8>,
    start_time: u64,
    is_sync: bool,
}

impl VideoRecorder {
    /// Neue Aufnahme in `path`. Breite/Höhe müssen gerade sein (YUV420).
    pub fn new(path: &Path, width: u32, height: u32) -> Result<Self, String> {
        if width < 16 || height < 16 {
            return Err("Der Aufnahmebereich ist zu klein für ein Video.".into());
        }
        if width % 2 != 0 || height % 2 != 0 {
            return Err("Video-Breite und -Höhe müssen gerade sein.".into());
        }

        let file = File::create(path).map_err(|e| format!("Video-Datei: {e}"))?;
        let writer = Mp4Writer::write_start(
            BufWriter::new(file),
            &Mp4Config {
                major_brand: FourCC::from_str("isom").map_err(|e| format!("{e}"))?,
                minor_version: 512,
                compatible_brands: vec![
                    FourCC::from_str("isom").map_err(|e| format!("{e}"))?,
                    FourCC::from_str("iso2").map_err(|e| format!("{e}"))?,
                    FourCC::from_str("avc1").map_err(|e| format!("{e}"))?,
                    FourCC::from_str("mp41").map_err(|e| format!("{e}"))?,
                ],
                timescale: 1000, // Millisekunden
            },
        )
        .map_err(|e| format!("MP4-Header: {e}"))?;

        // Encoder-Konfiguration: Die Vorgaben des Encoders sind für große
        // Bildschirmregionen unbrauchbar (120 kbit/s, 0 fps, Frame-Skip erlaubt
        // → der Encoder liefert bei großen Bildern leere Frames). Deshalb:
        // Budget nach Bildfläche, feste Bildrate und KEIN Frame-Skip.
        // (`usage_type` bleibt unangetastet – der Screen-Modus 3 wird vom
        // mitgelieferten OpenH264 abgelehnt.)
        let bitrate = (u64::from(width) * u64::from(height) * VIDEO_FPS / 16)
            .clamp(1_000_000, 20_000_000) as u32;
        let config = EncoderConfig::new()
            .bitrate(BitRate::from_bps(bitrate))
            .max_frame_rate(FrameRate::from_hz(VIDEO_FPS as f32))
            .skip_frames(false);
        let encoder = Encoder::with_api_config(OpenH264API::from_source(), config)
            .map_err(|e| format!("Video-Encoder: {e}"))?;

        Ok(Self {
            encoder,
            writer,
            track_added: false,
            width,
            height,
            frames: 0,
            pending: None,
            clock: 0,
        })
    }

    /// Nächsten Frame mit Zeitstempel (ms seit Aufnahmebeginn) kodieren.
    pub fn push(&mut self, frame: &RgbaImage, pts_ms: u64) -> Result<(), String> {
        if frame.width() != self.width || frame.height() != self.height {
            return Err(format!(
                "Framegröße {}x{} passt nicht zu {}x{}.",
                frame.width(),
                frame.height(),
                self.width,
                self.height
            ));
        }

        let src = RgbaSource {
            width: self.width as usize,
            height: self.height as usize,
            data: frame.as_raw(),
        };
        let bitstream = self
            .encoder
            .encode_at(&YUVBuffer::from_rgb_source(src), Timestamp::from_millis(pts_ms))
            .map_err(|e| format!("Kodierung: {e}"))?;

        // Alle NAL-Einheiten sammeln (ohne Startcode, Länge voranstellen –
        // das verlangt der avc1-Container). WICHTIG: SPS/PPS liegen in
        // Layer 0, das OpenH264 als „nicht video" markiert – deshalb werden
        // alle Layer durchlaufen und nicht nach `is_video()` gefiltert.
        let mut bytes = Vec::new();
        let mut sps: Option<Vec<u8>> = None;
        let mut pps: Option<Vec<u8>> = None;
        for l in 0..bitstream.num_layers() {
            let Some(layer) = bitstream.layer(l) else {
                continue;
            };
            for n in 0..layer.nal_count() {
                let Some(raw) = layer.nal_unit(n) else {
                    continue;
                };
                let nal = strip_start_code(raw);
                if nal.is_empty() {
                    continue;
                }
                match nal_type(nal) {
                    7 => sps = Some(nal.to_vec()),
                    8 => pps = Some(nal.to_vec()),
                    _ => {}
                }
                bytes.extend_from_slice(&(nal.len() as u32).to_be_bytes());
                bytes.extend_from_slice(nal);
            }
        }
        if bytes.is_empty() {
            // Der Encoder darf einen Frame aus Rate-Control-Gründen leer
            // lassen. Solange schon Bilder geschrieben wurden, wird dieser
            // Frame übersprungen – die Zeitstempel bleiben echtzeit-correct,
            // der Folgeframe dehnt die Dauer automatisch. Nur wenn noch gar
            // kein Bild da ist, ist die Konfiguration kaputt → Abbruch.
            if self.frames > 0 || self.pending.is_some() {
                return Ok(());
            }
            return Err("Encoder lieferte keine Bilddaten.".into());
        }

        let is_sync = matches!(bitstream.frame_type(), FrameType::I | FrameType::IDR);

        // Track anlegen, sobald SPS/PPS bekannt sind (erster Keyframe).
        if !self.track_added {
            let (sps, pps) = match (sps, pps) {
                (Some(s), Some(p)) => (s, p),
                _ => return Err("Encoder lieferte keine SPS/PPS-Daten.".into()),
            };
            self.writer
                .add_track(&TrackConfig {
                    track_type: TrackType::Video,
                    timescale: 1000,
                    language: "und".to_string(),
                    media_conf: MediaConfig::AvcConfig(AvcConfig {
                        width: self.width as u16,
                        height: self.height as u16,
                        seq_param_set: sps,
                        pic_param_set: pps,
                    }),
                })
                .map_err(|e| format!("MP4-Track: {e}"))?;
            self.track_added = true;
        }

        // Vorherigen Frame jetzt schreiben, wo die Dauer bekannt ist.
        if let Some(prev) = self.pending.take() {
            let duration = pts_ms.saturating_sub(prev.start_time).max(1);
            self.write_sample(prev, duration)?;
        }
        self.pending = Some(PendingSample {
            bytes,
            start_time: pts_ms,
            is_sync,
        });
        Ok(())
    }

    fn write_sample(&mut self, sample: PendingSample, duration_ms: u64) -> Result<(), String> {
        // MP4-Samples zählen in u32-Einheiten (hier Millisekunden).
        let duration = duration_ms.clamp(1, u64::from(u32::MAX)) as u32;
        self.writer
            .write_sample(
                1,
                &Mp4Sample {
                    start_time: self.clock,
                    duration,
                    rendering_offset: 0,
                    is_sync: sample.is_sync,
                    bytes: sample.bytes.into(),
                },
            )
            .map_err(|e| format!("MP4-Sample: {e}"))?;
        self.clock = self.clock.saturating_add(u64::from(duration));
        self.frames += 1;
        Ok(())
    }

    /// Aufnahme abschließen und Datei finalisieren.
    pub fn finish(mut self) -> Result<u64, String> {
        if let Some(last) = self.pending.take() {
            // Letzter Frame: Die Dauer zum Folgeframe fehlt – nominale
            // Dauer, damit die Gesamtlänge stimmt.
            self.write_sample(last, NOMINAL_FRAME_MS)?;
        }
        if self.frames == 0 {
            return Err("Es wurde kein Frame aufgenommen.".into());
        }
        self.writer
            .write_end()
            .map_err(|e| format!("MP4 abschließen: {e}"))?;
        Ok(self.frames)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Enthält der Puffer die vier Byte eines MP4-Box-Typs?
    fn contains_box(hay: &[u8], needle: &[u8; 4]) -> bool {
        hay.windows(4).any(|w| w == needle)
    }

    #[test]
    fn frames_werden_zu_gueltigem_mp4() {
        let dir = std::env::temp_dir().join("luxpic_video_test");
        std::fs::create_dir_all(&dir).expect("Temp-Verzeichnis");
        let path = dir.join("smoke.mp4");
        let _ = std::fs::remove_file(&path);

        let mut rec = VideoRecorder::new(&path, 64, 64).expect("Recorder");
        for i in 0..12u32 {
            let frame = RgbaImage::from_fn(64, 64, |x, y| {
                image::Rgba([(x + i * 3) as u8, (y + i) as u8, 120u8, 255])
            });
            rec.push(&frame, u64::from(i) * NOMINAL_FRAME_MS)
                .expect("Frame");
        }
        let frames = rec.finish().expect("Abschluss");
        assert_eq!(frames, 12, "alle Frames müssen in der Datei landen");

        let bytes = std::fs::read(&path).expect("Datei lesen");
        assert!(bytes.len() > 1000, "MP4 zu klein: {} Bytes", bytes.len());
        assert_eq!(&bytes[4..8], b"ftyp", "MP4 beginnt mit ftyp");
        assert!(contains_box(&bytes, b"moov"), "moov-Box fehlt");
        assert!(contains_box(&bytes, b"mdat"), "mdat-Box fehlt");
        assert!(contains_box(&bytes, b"avc1"), "avc1-Track fehlt");

        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn ungerade_und_kleine_bereiche_werden_abgelehnt() {
        let dir = std::env::temp_dir().join("luxpic_video_test");
        std::fs::create_dir_all(&dir).expect("Temp-Verzeichnis");
        let path = dir.join("reject.mp4");

        assert!(VideoRecorder::new(&path, 641, 64).is_err(), "ungerade Breite");
        assert!(VideoRecorder::new(&path, 8, 8).is_err(), "zu klein");
        let _ = std::fs::remove_file(&path);
    }

    /// Regression: Bei großen Regionen darf der Encoder keine leeren Frames
    /// liefern (Standard-Konfiguration produzierte nur120 kbit/s bei0 fps –
    /// der Rate-Control hat Frames verworfen → „keine Bilddaten").
    #[test]
    fn grosse_bilder_liefern_keine_leeren_frames() {
        let dir = std::env::temp_dir().join("luxpic_video_test");
        std::fs::create_dir_all(&dir).expect("Temp-Verzeichnis");
        let path = dir.join("large.mp4");
        let _ = std::fs::remove_file(&path);

        let (w, h) = (1280, 720);
        let mut rec = VideoRecorder::new(&path, w, h).expect("Recorder");
        for i in 0..8u32 {
            // Bild mit echtem Inhalt (bewegtes Muster), nicht einfarbig
            let frame = RgbaImage::from_fn(w, h, |x, y| {
                image::Rgba([
                    ((x / 8 + u32::from(i)) % 256) as u8,
                    ((y / 8) % 256) as u8,
                    60u8,
                    255,
                ])
            });
            rec.push(&frame, u64::from(i) * NOMINAL_FRAME_MS)
                .expect("Großer Frame darf nicht leer sein");
        }
        let frames = rec.finish().expect("Abschluss");
        assert_eq!(frames, 8, "alle Frames müssen geschrieben werden");

        let bytes = std::fs::read(&path).expect("lesen");
        assert!(
            bytes.len() > 10_000,
            "1280x720 sollte deutlich mehr als10 KB sein: {} Bytes",
            bytes.len()
        );
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn startcode_wird_entfernt() {
        assert_eq!(strip_start_code(&[0, 0, 0, 1, 0x67, 9]), &[0x67, 9]);
        assert_eq!(strip_start_code(&[0, 0, 1, 0x68]), &[0x68]);
        assert_eq!(strip_start_code(&[0x65, 1, 2]), &[0x65, 1, 2]);
        assert_eq!(nal_type(&[0x67]), 7);
        assert_eq!(nal_type(&[0x68]), 8);
        assert_eq!(nal_type(&[0x65]), 5);
    }
}
