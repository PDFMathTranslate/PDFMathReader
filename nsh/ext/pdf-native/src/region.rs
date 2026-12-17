//! A region of a rendered page as a PNG of its own, for formula OCR: the
//! box is cut from the page image, flattened on white, with a white margin,
//! as Electron's `FormulaOcrRegion` renders it for `/api/formula-ocr/recognize`.

use crate::emphasis::encode_png;

/// White pixels around the region, as Electron's canvas padding.
pub const PADDING: usize = 8;

/// Cuts the box `x, y, w, h` (fractions of the image's width and height)
/// out of an RGBA image of `width` by `height` pixels, flattens it on white
/// and surrounds it with `PADDING` white pixels. Returns the pixels and size.
pub fn crop(
    rgba: &[u8],
    width: usize,
    height: usize,
    (x, y, w, h): (f64, f64, f64, f64),
) -> Result<(Vec<u8>, usize, usize), String> {
    let left = ((x * width as f64).floor().max(0.0) as usize).min(width);
    let top = ((y * height as f64).floor().max(0.0) as usize).min(height);
    let right = (((x + w) * width as f64).ceil() as usize).clamp(left, width);
    let bottom = (((y + h) * height as f64).ceil() as usize).clamp(top, height);
    if right == left || bottom == top {
        return Err("The formula region is outside the page.".into());
    }
    let (out_w, out_h) = (right - left + 2 * PADDING, bottom - top + 2 * PADDING);
    let mut out = vec![255u8; out_w * out_h * 4];
    for row in top..bottom {
        for column in left..right {
            let from = (row * width + column) * 4;
            let to = ((row - top + PADDING) * out_w + column - left + PADDING) * 4;
            let alpha = rgba[from + 3] as u32;
            for channel in 0..3 {
                let value = rgba[from + channel] as u32;
                out[to + channel] = ((value * alpha + 255 * (255 - alpha)) / 255) as u8;
            }
        }
    }
    Ok((out, out_w, out_h))
}

/// The pixel width to render a page `width_pt` wide at for a region of
/// `w_pt` by `h_pt`: Electron's `min(3, sqrt(4 Mpx / area))` points-to-pixels
/// scale, independent of the reading zoom.
pub fn render_width(width_pt: f64, w_pt: f64, h_pt: f64) -> u32 {
    let area = (w_pt * h_pt).max(1.0);
    let scale = (4.0 * 1024.0 * 1024.0 / area).sqrt().min(3.0);
    (width_pt * scale).ceil().max(16.0) as u32
}

/// The PNG of a box of the page image at `page` (`x, y, w, h` as fractions).
pub fn region_png(page: &std::path::Path, bounds: (f64, f64, f64, f64)) -> Result<Vec<u8>, String> {
    let data = std::fs::read(page).map_err(|error| error.to_string())?;
    let (pixels, width, height) = crate::emphasis::decode_png(&data)?;
    let (cut, out_w, out_h) = crop(&pixels, width, height, bounds)?;
    encode_png(&cut, out_w, out_h)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crops_with_a_white_margin() {
        let mut rgba = vec![0u8; 10 * 10 * 4];
        for pixel in rgba.chunks_exact_mut(4) {
            pixel[3] = 255;
        }
        let (out, w, h) = crop(&rgba, 10, 10, (0.2, 0.3, 0.5, 0.2)).unwrap();
        assert_eq!((w, h), (5 + 2 * PADDING, 2 + 2 * PADDING));
        assert_eq!(&out[..4], &[255, 255, 255, 255]);
        let inside = (PADDING * w + PADDING) * 4;
        assert_eq!(&out[inside..inside + 4], &[0, 0, 0, 255]);
        assert!(crop(&rgba, 10, 10, (1.2, 0.0, 0.1, 0.1)).is_err());
    }

    #[test]
    fn render_width_caps_the_scale() {
        assert_eq!(render_width(612.0, 100.0, 20.0), 1836);
        assert_eq!(render_width(612.0, 1500.0, 1500.0), 836);
    }
}
