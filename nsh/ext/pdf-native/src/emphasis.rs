//! Bolder glyphs on a rendered page, for bionic reading and TF-IDF weighting
//! of original pages. Electron strokes chosen glyphs while pdf.js paints them
//! (`lineWidth = 0.035 em × strength`); a PDFKit page is a bitmap, so the ink
//! inside each chosen glyph box is dilated by half that width instead, and
//! only what the dilation adds is kept: a transparent PNG drawn over the page.

use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};

/// One glyph box to embolden, as fractions of the page's width and height
/// (`x`, `y`, `w`, `h`), and how far its ink grows, as a fraction of the
/// page's width (`radius`).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct GlyphBox {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub radius: f64,
}

/// Reads boxes from the flat list JS passes: five numbers per box.
pub fn boxes(values: &[f64]) -> Vec<GlyphBox> {
    values
        .chunks_exact(5)
        .map(|v| GlyphBox {
            x: v[0],
            y: v[1],
            w: v[2],
            h: v[3],
            radius: v[4],
        })
        .filter(|b| b.w > 0.0 && b.h > 0.0 && b.radius > 0.0)
        .collect()
}

fn darkness(pixel: &[u8]) -> f64 {
    let luminance = 0.2126 * pixel[0] as f64 + 0.7152 * pixel[1] as f64 + 0.0722 * pixel[2] as f64;
    (1.0 - luminance / 255.0) * pixel[3] as f64 / 255.0
}

/// What dilating the ink inside `boxes` adds to an RGBA image of `width` by
/// `height` pixels: an RGBA image of the same size, transparent wherever the
/// page keeps its own pixel. A pixel grows to the darkest ink within the
/// radius, a neighbour at a fractional distance counted in part, so radii
/// under a pixel still thicken strokes.
pub fn overlay(rgba: &[u8], width: usize, height: usize, boxes: &[GlyphBox]) -> Vec<u8> {
    let mut out = vec![0u8; width * height * 4];
    if width == 0 || height == 0 || rgba.len() < width * height * 4 {
        return out;
    }
    let dark: Vec<f64> = rgba.chunks_exact(4).map(darkness).collect();
    for glyph in boxes {
        let radius = glyph.radius * width as f64;
        let reach = radius.ceil().max(1.0) as isize;
        let left = ((glyph.x * width as f64).floor() as isize - reach).max(0) as usize;
        let top = ((glyph.y * height as f64).floor() as isize - reach).max(0) as usize;
        let right =
            (((glyph.x + glyph.w) * width as f64).ceil() as isize + reach).min(width as isize);
        let bottom =
            (((glyph.y + glyph.h) * height as f64).ceil() as isize + reach).min(height as isize);
        let (Ok(right), Ok(bottom)) = (usize::try_from(right), usize::try_from(bottom)) else {
            continue;
        };
        let src_left = (glyph.x * width as f64).floor().max(0.0) as usize;
        let src_top = (glyph.y * height as f64).floor().max(0.0) as usize;
        let src_right = (((glyph.x + glyph.w) * width as f64).ceil() as usize).min(width);
        let src_bottom = (((glyph.y + glyph.h) * height as f64).ceil() as usize).min(height);
        let kernel: Vec<(isize, isize, f64)> = (-reach..=reach)
            .flat_map(|dy| (-reach..=reach).map(move |dx| (dx, dy)))
            .filter(|&(dx, dy)| dx != 0 || dy != 0)
            .filter_map(|(dx, dy)| {
                let distance = ((dx * dx + dy * dy) as f64).sqrt();
                let weight = (radius + 1.0 - distance).clamp(0.0, 1.0);
                (weight > 0.0).then_some((dx, dy, weight))
            })
            .collect();
        for y in top..bottom {
            for x in left..right {
                let own = dark[y * width + x];
                if own > 0.98 {
                    continue;
                }
                let mut best = own;
                let mut from = None;
                for &(dx, dy, weight) in &kernel {
                    let (nx, ny) = (x as isize + dx, y as isize + dy);
                    if nx < src_left as isize
                        || ny < src_top as isize
                        || nx >= src_right as isize
                        || ny >= src_bottom as isize
                    {
                        continue;
                    }
                    let index = ny as usize * width + nx as usize;
                    let grown = weight * dark[index];
                    if grown > best {
                        best = grown;
                        from = Some(index);
                    }
                }
                let Some(index) = from else { continue };
                let ink = dark[index];
                if ink - own < 1e-3 {
                    continue;
                }
                let alpha = ((best - own) / (ink - own)).clamp(0.0, 1.0);
                let at = (y * width + x) * 4;
                let previous = out[at + 3] as f64 / 255.0;
                if alpha <= previous {
                    continue;
                }
                out[at..at + 3].copy_from_slice(&rgba[index * 4..index * 4 + 3]);
                out[at + 3] = (alpha * 255.0).round() as u8;
            }
        }
    }
    out
}

/// Where the overlay of `boxes` over the page image at `page` is kept: beside
/// it, named by a hash of the boxes.
pub fn overlay_path(page: &Path, values: &[f64]) -> PathBuf {
    let mut hash = Sha256::new();
    for value in values {
        hash.update(value.to_le_bytes());
    }
    let digest = hex::encode(&hash.finalize()[..8]);
    let stem = page
        .file_stem()
        .map(|stem| stem.to_string_lossy().into_owned())
        .unwrap_or_default();
    page.with_file_name(format!("{stem}-emphasis-{digest}.png"))
}

/// Decodes an RGBA or RGB PNG into RGBA pixels and its size.
pub fn decode_png(data: &[u8]) -> Result<(Vec<u8>, usize, usize), String> {
    let mut decoder = png::Decoder::new(data);
    decoder.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut reader = decoder.read_info().map_err(|error| error.to_string())?;
    let mut buffer = vec![0; reader.output_buffer_size()];
    let info = reader
        .next_frame(&mut buffer)
        .map_err(|error| error.to_string())?;
    let (width, height) = (info.width as usize, info.height as usize);
    let pixels = match info.color_type {
        png::ColorType::Rgba => buffer[..width * height * 4].to_vec(),
        png::ColorType::Rgb => buffer[..width * height * 3]
            .chunks_exact(3)
            .flat_map(|p| [p[0], p[1], p[2], 255])
            .collect(),
        png::ColorType::GrayscaleAlpha => buffer[..width * height * 2]
            .chunks_exact(2)
            .flat_map(|p| [p[0], p[0], p[0], p[1]])
            .collect(),
        png::ColorType::Grayscale => buffer[..width * height]
            .iter()
            .flat_map(|&g| [g, g, g, 255])
            .collect(),
        other => return Err(format!("Unsupported page image colour type {other:?}.")),
    };
    Ok((pixels, width, height))
}

/// Encodes RGBA pixels as a PNG.
pub fn encode_png(pixels: &[u8], width: usize, height: usize) -> Result<Vec<u8>, String> {
    let mut data = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut data, width as u32, height as u32);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder.write_header().map_err(|error| error.to_string())?;
        writer
            .write_image_data(pixels)
            .map_err(|error| error.to_string())?;
    }
    Ok(data)
}

/// The overlay PNG of `values` (see `boxes`) over the page image at `page`,
/// made once and kept beside it; resolves with its path.
pub fn emphasis_image(page: &Path, values: &[f64]) -> Result<PathBuf, String> {
    let path = overlay_path(page, values);
    if !path.exists() {
        let data = std::fs::read(page).map_err(|error| error.to_string())?;
        let (pixels, width, height) = decode_png(&data)?;
        let added = overlay(&pixels, width, height, &boxes(values));
        crate::store::write_atomically(&path, &encode_png(&added, width, height)?)?;
    }
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn page(width: usize, height: usize, ink: &[(usize, usize)]) -> Vec<u8> {
        let mut rgba = vec![255u8; width * height * 4];
        for &(x, y) in ink {
            let at = (y * width + x) * 4;
            rgba[at..at + 3].copy_from_slice(&[0, 0, 0]);
        }
        rgba
    }

    #[test]
    fn grows_ink_inside_the_box_only() {
        let rgba = page(10, 10, &[(2, 5), (7, 5)]);
        let glyph = GlyphBox {
            x: 0.0,
            y: 0.0,
            w: 0.5,
            h: 1.0,
            radius: 0.1,
        };
        let out = overlay(&rgba, 10, 10, &[glyph]);
        let alpha = |x: usize, y: usize| out[(y * 10 + x) * 4 + 3];
        assert_eq!(alpha(2, 5), 0, "existing ink is left as it is");
        assert_eq!(alpha(3, 5), 255);
        assert_eq!(alpha(1, 5), 255);
        assert_eq!(alpha(8, 5), 0, "ink outside every box does not grow");
        assert_eq!(&out[(5 * 10 + 3) * 4..(5 * 10 + 3) * 4 + 3], &[0, 0, 0]);
    }

    #[test]
    fn sub_pixel_radius_adds_partial_ink() {
        let rgba = page(10, 10, &[(5, 5)]);
        let glyph = GlyphBox {
            x: 0.0,
            y: 0.0,
            w: 1.0,
            h: 1.0,
            radius: 0.05,
        };
        let out = overlay(&rgba, 10, 10, &[glyph]);
        let alpha = out[(5 * 10 + 6) * 4 + 3];
        assert!(alpha > 100 && alpha < 160, "alpha {alpha}");
    }

    #[test]
    fn reads_boxes_and_round_trips_png() {
        assert_eq!(
            boxes(&[0.1, 0.1, 0.2, 0.2, 0.01, 0.0, 0.0, 0.0, 1.0, 1.0]).len(),
            1
        );
        let rgba = page(4, 3, &[(1, 1)]);
        let (decoded, width, height) = decode_png(&encode_png(&rgba, 4, 3).unwrap()).unwrap();
        assert_eq!((width, height), (4, 3));
        assert_eq!(decoded, rgba);
    }
}
