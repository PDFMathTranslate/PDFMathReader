//! Which pixel rows of a rendered page hold ink, for Optimize Paragraph Gaps:
//! Electron's `occupiedRows` scan of its analysis canvas, done on the page's
//! cached render.

/// The width Electron renders a page at to find its blank rows: at most
/// 768 pixels, never more than one pixel a point.
pub fn scan_width(width_pt: f64) -> u32 {
    (width_pt.min(768.0)).ceil().max(16.0) as u32
}

/// For each row of an RGBA image `width` pixels wide, whether a pixel in it
/// is drawn and not white (alpha above 0 and a channel below 255).
pub fn ink_rows(rgba: &[u8], width: usize, height: usize) -> Vec<bool> {
    (0..height)
        .map(|row| {
            rgba[row * width * 4..(row + 1) * width * 4]
                .chunks_exact(4)
                .any(|pixel| pixel[3] > 0 && pixel[0].min(pixel[1]).min(pixel[2]) < 255)
        })
        .collect()
}

/// The ink rows of the PNG at `path`.
pub fn png_ink_rows(path: &std::path::Path) -> Result<Vec<bool>, String> {
    let data = std::fs::read(path).map_err(|error| error.to_string())?;
    let (pixels, width, height) = crate::emphasis::decode_png(&data)?;
    Ok(ink_rows(&pixels, width, height))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn marks_rows_with_a_non_white_pixel() {
        let (width, height) = (3, 4);
        let mut rgba = vec![255u8; width * height * 4];
        let set = |rgba: &mut Vec<u8>, row: usize, column: usize, value: [u8; 4]| {
            rgba[(row * width + column) * 4..(row * width + column + 1) * 4]
                .copy_from_slice(&value);
        };
        set(&mut rgba, 1, 2, [0, 0, 0, 255]);
        set(&mut rgba, 2, 0, [10, 10, 10, 0]);
        set(&mut rgba, 3, 1, [255, 254, 255, 255]);
        assert_eq!(
            ink_rows(&rgba, width, height),
            vec![false, true, false, true]
        );
    }

    #[test]
    fn scans_at_most_768_pixels_wide() {
        assert_eq!(scan_width(612.0), 612);
        assert_eq!(scan_width(1224.0), 768);
    }
}
