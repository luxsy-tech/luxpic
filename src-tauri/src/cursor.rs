//! Mauszeiger in Video-Frames einblenden.
//!
//! xcap bildet den Systemzeiger nicht ab – wir zeichnen ihn deshalb mit
//! Windows-GDI selbst in den Frame: Der Zeiger wird geholt (`GetCursorInfo`),
//! seine Bilddaten landen über `DrawIconEx` in einem DIB, der zuvor mit dem
//! Frame-Inhalt gefüllt wurde (damit transparente Stellen korrekt
//! durchschimmern). Nur wenn der Zeiger sichtbar und innerhalb der Region
//! liegt, wird gezeichnet.
//!
//! Auf anderen Plattformen ist das ein No-Op.

#[cfg(not(windows))]
use image::RgbaImage;

/// Größte Box, die für einen Zeiger vorgesehen ist (auch bei hoher DPI-
/// Skalierung deutlich größer als jeder Standardzeiger).
const BOX: i32 = 192;
/// Rand, damit der Zeiger auch dann noch in den DIB passt, wenn er an der
/// linken/oberen Kante der Region nur teilweise sichtbar ist.
const PAD: i32 = BOX;
/// Kantenlänge des DIB (Rand + Box).
const DIB: i32 = PAD + BOX;

#[cfg(windows)]
mod imp {
    use super::{BOX, DIB, PAD};
    use image::RgbaImage;
    use windows_sys::Win32::Graphics::Gdi::{
        CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, SelectObject, BITMAPINFO,
        BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HDC, HGDIOBJ, RGBQUAD,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        DrawIconEx, GetCursorInfo, GetIconInfo, CURSORINFO, DI_NORMAL, HCURSOR, ICONINFO,
    };

    /// `CURSORINFO_SHOWING`: Der Zeiger wird aktuell angezeigt.
    const CURSORINFO_SHOWING: u32 = 0x0000_0001;

    /// Hält GDI-Objekte für die Dauer einer Aufnahme (ein DIB, in den der
    /// Zeiger gezeichnet wird – einmal anlegen, pro Frame wiederverwenden).
    pub struct CursorPainter {
        dc: HDC,
        dib: HGDIOBJ,
        old: HGDIOBJ,
        bits: *mut u8,
        width: i32,
        height: i32,
    }

    // Sicher: Der Painter wird nur in einem einzigen Aufnahme-Thread benutzt
    // (die Aufnahme-Schleife), nie gleichzeitig von zwei Threads.
    unsafe impl Send for CursorPainter {}

    impl CursorPainter {
        pub fn new(width: u32, height: u32) -> Result<Self, String> {
            unsafe {
                let dc = CreateCompatibleDC(std::ptr::null_mut());
                if dc.is_null() {
                    return Err("GDI-Speicher-DC nicht verfügbar.".into());
                }
                let bmi = BITMAPINFO {
                    bmiHeader: BITMAPINFOHEADER {
                        biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                        biWidth: DIB,
                        biHeight: -DIB, // top-down
                        biPlanes: 1,
                        biBitCount: 32,
                        biCompression: BI_RGB as u32,
                        biSizeImage: 0,
                        biXPelsPerMeter: 0,
                        biYPelsPerMeter: 0,
                        biClrUsed: 0,
                        biClrImportant: 0,
                    },
                    bmiColors: [RGBQUAD {
                        rgbBlue: 0,
                        rgbGreen: 0,
                        rgbRed: 0,
                        rgbReserved: 0,
                    }],
                };
                let mut bits: *mut std::ffi::c_void = std::ptr::null_mut();
                let dib =
                    CreateDIBSection(dc, &bmi, DIB_RGB_COLORS, &mut bits, std::ptr::null_mut(), 0);
                if dib.is_null() || bits.is_null() {
                    DeleteDC(dc);
                    return Err("Video-DIB konnte nicht angelegt werden.".into());
                }
                let old = SelectObject(dc, dib);
                Ok(Self {
                    dc,
                    dib,
                    old,
                    bits: bits as *mut u8,
                    width: width as i32,
                    height: height as i32,
                })
            }
        }

        /// Zeichnet den Systemzeiger in `frame` (Region beginnt bei
        /// `region_x`/`region_y` in Virtuell-Bildschirm-Koordinaten).
        /// Gibt zurück, ob etwas gezeichnet wurde.
        pub fn apply(&mut self, frame: &mut RgbaImage, region_x: i32, region_y: i32) -> bool {
            if frame.width() as i32 != self.width || frame.height() as i32 != self.height {
                return false;
            }
            unsafe {
                let mut ci: CURSORINFO = std::mem::zeroed();
                ci.cbSize = std::mem::size_of::<CURSORINFO>() as u32;
                if GetCursorInfo(&mut ci) == 0 || ci.flags & CURSORINFO_SHOWING == 0 {
                    return false;
                }

                // Hotspot, damit die Zeigerspitze an der richtigen Stelle sitzt.
                let mut ii: ICONINFO = std::mem::zeroed();
                if GetIconInfo(ci.hCursor, &mut ii) == 0 {
                    return false;
                }
                let hot_x = ii.xHotspot as i32;
                let hot_y = ii.yHotspot as i32;
                if !ii.hbmMask.is_null() {
                    DeleteObject(ii.hbmMask);
                }
                if !ii.hbmColor.is_null() {
                    DeleteObject(ii.hbmColor);
                }

                // Box um den Zeiger (in Region-Koordinaten) und ihr Ausschnitt.
                let bx = ci.ptScreenPos.x - region_x - hot_x;
                let by = ci.ptScreenPos.y - region_y - hot_y;
                let cx0 = bx.max(0);
                let cy0 = by.max(0);
                let cx1 = (bx + BOX).min(self.width);
                let cy1 = (by + BOX).min(self.height);
                if cx1 <= cx0 || cy1 <= cy0 {
                    return false; // Zeiger liegt komplett außerhalb
                }
                let cw = (cx1 - cx0) as usize;
                let ch = (cy1 - cy0) as usize;
                let dx = (cx0 - bx) as usize; // Versatz innerhalb der Box
                let dy = (cy0 - by) as usize;

                // 1) Frame-Ausschnitt als BGRA in den DIB kopieren.
                for row in 0..ch {
                    for col in 0..cw {
                        let px = frame.get_pixel(cx0 as u32 + col as u32, cy0 as u32 + row as u32);
                        let o = ((PAD as usize + dy + row) * DIB as usize
                            + PAD as usize
                            + dx
                            + col)
                            * 4;
                        *self.bits.add(o) = px.0[2];
                        *self.bits.add(o + 1) = px.0[1];
                        *self.bits.add(o + 2) = px.0[0];
                        *self.bits.add(o + 3) = 255;
                    }
                }

                // 2) Zeiger darauf zeichnen (transparente Stellen mischen
                //    mit dem soeben kopierten Hintergrund).
                DrawIconEx(
                    self.dc,
                    PAD - dx as i32,
                    PAD - dy as i32,
                    ci.hCursor as HCURSOR,
                    0,
                    0,
                    0,
                    std::ptr::null_mut(),
                    DI_NORMAL,
                );

                // 3) Ergebnis zurück in den Frame (BGRA → RGBA).
                for row in 0..ch {
                    for col in 0..cw {
                        let o = ((PAD as usize + dy + row) * DIB as usize
                            + PAD as usize
                            + dx
                            + col)
                            * 4;
                        let px =
                            frame.get_pixel_mut(cx0 as u32 + col as u32, cy0 as u32 + row as u32);
                        px.0 = [
                            *self.bits.add(o + 2),
                            *self.bits.add(o + 1),
                            *self.bits.add(o),
                            255,
                        ];
                    }
                }
                true
            }
        }
    }

    impl Drop for CursorPainter {
        fn drop(&mut self) {
            unsafe {
                SelectObject(self.dc, self.old);
                DeleteObject(self.dib);
                DeleteDC(self.dc);
            }
        }
    }
}

#[cfg(windows)]
pub use imp::CursorPainter;

#[cfg(not(windows))]
pub struct CursorPainter;

#[cfg(not(windows))]
impl CursorPainter {
    pub fn new(_width: u32, _height: u32) -> Result<Self, String> {
        Ok(Self)
    }

    pub fn apply(&mut self, _frame: &mut RgbaImage, _region_x: i32, _region_y: i32) -> bool {
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::RgbaImage;

    /// Der Painter darf keinen Fehler werfen – ob tatsächlich gezeichnet
    /// wird, hängt davon ab, ob auf dem Rechner ein sichtbarer Zeiger existiert.
    #[test]
    fn painter_arbeitet_ohne_panik() {
        let mut painter = match CursorPainter::new(320, 200) {
            Ok(p) => p,
            Err(e) => {
                // Ohne Desktop (z.B. CI) ist das unkritisch.
                eprintln!("Kein Desktop verfügbar: {e}");
                return;
            }
        };
        let mut frame = RgbaImage::from_pixel(320, 200, image::Rgba([10u8, 20, 30, 255]));
        let drawn = painter.apply(&mut frame, 0, 0);
        eprintln!("Zeiger gezeichnet: {drawn}");
        // Rahmenbedingungen: Bild bleibt gültig.
        assert_eq!(frame.width(), 320);
        assert_eq!(frame.height(), 200);
    }

    /// Zeiger komplett außerhalb der Region → nichts wird geändert.
    #[test]
    fn zeiger_ausserhalb_wird_ignoriert() {
        let Ok(mut painter) = CursorPainter::new(64, 64) else {
            return;
        };
        let mut frame = RgbaImage::from_pixel(64, 64, image::Rgba([10u8, 20, 30, 255]));
        // Region weit weg vom Zeiger (minus -100000 → Zeiger liegt rechts
        // außerhalb, sofern er nicht ohnehin dort ist).
        let drawn = painter.apply(&mut frame, -100_000, -100_000);
        if !drawn {
            assert_eq!(
                frame.get_pixel(0, 0),
                &image::Rgba([10u8, 20, 30, 255]),
                "Frame darf unverändert bleiben"
            );
        }
    }
}
