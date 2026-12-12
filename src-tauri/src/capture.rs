//! Bildschirm-Erfassung über xcap (physische Pixel, virtueller Bildschirm).

use image::RgbaImage;

/// Zusammenfassung aller Monitore (virtueller Bildschirm) in physischen Pixeln.
#[derive(Clone, Copy, Debug)]
pub struct Bounds {
    pub x: i32,
    pub y: i32,
    pub w: u32,
    pub h: u32,
}

fn err<E: std::fmt::Display>(e: E) -> String {
    format!("{e}")
}

/// Union aller Monitore (kann negative Koordinaten haben).
pub fn virtual_bounds() -> Result<Bounds, String> {
    let monitors = xcap::Monitor::all().map_err(err)?;
    let mut min_x = i32::MAX;
    let mut min_y = i32::MAX;
    let mut max_x = i32::MIN;
    let mut max_y = i32::MIN;

    for m in &monitors {
        let x = m.x().map_err(err)?;
        let y = m.y().map_err(err)?;
        let w = m.width().map_err(err)? as i32;
        let h = m.height().map_err(err)? as i32;
        min_x = min_x.min(x);
        min_y = min_y.min(y);
        max_x = max_x.max(x + w);
        max_y = max_y.max(y + h);
    }

    if min_x >= max_x || min_y >= max_y {
        return Err("Kein Monitor gefunden.".into());
    }

    Ok(Bounds {
        x: min_x,
        y: min_y,
        w: (max_x - min_x) as u32,
        h: (max_y - min_y) as u32,
    })
}

/// Nimmt einen Bereich in physischen Virtuell-Bildschirm-Koordinaten auf.
/// Ein Bereich kann mehrere Monitore überspannen; die Teilstücke werden
/// zu einem Bild zusammengesetzt (Lücken bleiben schwarz).
pub fn capture_region_abs(x: i32, y: i32, w: u32, h: u32) -> Result<RgbaImage, String> {
    let monitors = xcap::Monitor::all().map_err(err)?;
    capture_region_from(&monitors, x, y, w, h)
}

/// Wie [`capture_region_abs`], aber mit bereits ermittelten Monitoren.
///
/// Beim Video (30 fps) würde `Monitor::all()` pro Frame zu lange dauern –
/// die Liste wird einmalig vor der Aufnahme geholt und wiederverwendet.
pub fn capture_region_from(
    monitors: &[xcap::Monitor],
    x: i32,
    y: i32,
    w: u32,
    h: u32,
) -> Result<RgbaImage, String> {
    if w == 0 || h == 0 {
        return Err("Der Auswahlbereich ist leer.".into());
    }
    let mut out = vec![0u8; (w as usize) * (h as usize) * 4];
    let mut any = false;

    let x1 = x.saturating_add(w as i32);
    let y1 = y.saturating_add(h as i32);

    for m in monitors {
        let mx = m.x().map_err(err)?;
        let my = m.y().map_err(err)?;
        let mw = m.width().map_err(err)? as i32;
        let mh = m.height().map_err(err)? as i32;

        let ix0 = x.max(mx);
        let iy0 = y.max(my);
        let ix1 = x1.min(mx + mw);
        let iy1 = y1.min(mh + my);
        if ix1 <= ix0 || iy1 <= iy0 {
            continue;
        }

        let iw = (ix1 - ix0) as u32;
        let ih = (iy1 - iy0) as u32;
        // Lokale Monitor-Koordinaten sind durch die Schnittmenge immer >= 0.
        let local_x = (ix0 - mx) as u32;
        let local_y = (iy0 - my) as u32;
        let img = m.capture_region(local_x, local_y, iw, ih).map_err(err)?;

        let src: &[u8] = img.as_raw();
        let src_stride = img.width() as usize * 4;
        let dst_x = (ix0 - x) as usize;
        let dst_y = (iy0 - y) as usize;
        let row_bytes = iw as usize * 4;
        for row in 0..ih as usize {
            let s = row * src_stride;
            let d = ((dst_y + row) * w as usize + dst_x) * 4;
            if s + row_bytes <= src.len() && d + row_bytes <= out.len() {
                out[d..d + row_bytes].copy_from_slice(&src[s..s + row_bytes]);
            }
        }
        any = true;
    }

    if !any {
        return Err("Der Auswahlbereich liegt außerhalb aller Monitore.".into());
    }

    RgbaImage::from_raw(w, h, out).ok_or_else(|| "Bild konnte nicht erzeugt werden.".into())
}

/// PNG-Kodierung eines RGBA-Bildes.
pub fn encode_png(img: &RgbaImage) -> Result<Vec<u8>, String> {
    let mut buf = Vec::with_capacity(img.width() as usize * img.height() as usize / 4);
    image::DynamicImage::ImageRgba8(img.clone())
        .write_to(&mut std::io::Cursor::new(&mut buf), image::ImageFormat::Png)
        .map_err(err)?;
    Ok(buf)
}
