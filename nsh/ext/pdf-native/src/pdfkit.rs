//! Documents through PDFKit, pages drawn with Core Graphics.

use std::{collections::VecDeque, sync::Mutex};

use objc2::{AllocAnyThread, rc::Retained};
use objc2_core_foundation::{CGAffineTransform, CGPoint, CGRect, CGSize};
use objc2_core_graphics::{
    CGBitmapContextCreate, CGColorSpace, CGContext, CGImageAlphaInfo, CGImageByteOrderInfo,
    CGPDFBox, CGPDFPage,
};
use objc2_foundation::{NSRange, NSString, NSURL};
use objc2_pdf_kit::{PDFDisplayBox, PDFDocument, PDFOutline, PDFPage};

use crate::{
    Geometry, Line, OutlineItem, PageLink, PageSize, PdfInfo,
    glyphs::{self, Crop, PageText, Rect},
    pdf_links::{self, PageFrame},
    store,
};

const OPEN_DOCUMENTS: usize = 4;
const MAX_RENDER_WIDTH: u32 = 4096;

struct OpenDocument {
    id: String,
    document: Retained<PDFDocument>,
}

// SAFETY: a document is only used while `DOCUMENTS` is locked, so one
// thread at a time touches it, which PDFKit allows off the main thread.
unsafe impl Send for OpenDocument {}

static DOCUMENTS: Mutex<VecDeque<OpenDocument>> = Mutex::new(VecDeque::new());

fn with_document<R>(
    id: &str,
    action: impl FnOnce(&PDFDocument) -> Result<R, String>,
) -> Result<R, String> {
    let mut documents = DOCUMENTS
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if let Some(position) = documents.iter().position(|open| open.id == id) {
        let open = documents.remove(position).expect("position is in range");
        documents.push_front(open);
    } else {
        let path = store::document_path(id)?;
        if !path.exists() {
            return Err("The document is no longer in the library.".into());
        }
        let path = path.to_str().ok_or("The library path is not UTF-8.")?;
        let url = NSURL::fileURLWithPath(&NSString::from_str(path));
        let document = unsafe { PDFDocument::initWithURL(PDFDocument::alloc(), &url) }
            .ok_or("PDFKit could not open the document.")?;
        if unsafe { document.isLocked() } {
            return Err("Password-protected documents are not supported yet.".into());
        }
        documents.push_front(OpenDocument {
            id: id.to_owned(),
            document,
        });
        documents.truncate(OPEN_DOCUMENTS);
    }
    action(&documents[0].document)
}

fn page_at(document: &PDFDocument, index: u32) -> Result<Retained<PDFPage>, String> {
    unsafe { document.pageAtIndex(index as usize) }.ok_or_else(|| format!("No page {}.", index + 1))
}

/// Closes the document `id` if it is open, as before discarding it.
pub fn forget(id: &str) {
    DOCUMENTS
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .retain(|open| open.id != id);
}

fn quarter_turns(page: &PDFPage) -> i64 {
    (unsafe { page.rotation() } as i64).rem_euclid(360) / 90
}

fn page_size(page: &PDFPage) -> PageSize {
    let bounds = unsafe { page.boundsForBox(PDFDisplayBox::CropBox) };
    let (width, height) = (bounds.size.width, bounds.size.height);
    if quarter_turns(page) % 2 == 1 {
        PageSize {
            width: height,
            height: width,
        }
    } else {
        PageSize { width, height }
    }
}

pub fn info(id: &str) -> Result<PdfInfo, String> {
    with_document(id, |document| {
        let count = unsafe { document.pageCount() } as u32;
        let pages = (0..count)
            .map(|index| page_at(document, index).map(|page| page_size(&page)))
            .collect::<Result<Vec<_>, _>>()?;
        Ok(PdfInfo {
            id: id.to_owned(),
            title: store::title(id),
            pages,
        })
    })
}

/// Maps the crop box `(x0, y0, w, h)` turned clockwise by `turns` quarter
/// turns onto a bitmap at `scale` pixels per point.
fn page_transform(crop: CGRect, turns: i64, scale: f64) -> CGAffineTransform {
    let (x0, y0) = (crop.origin.x, crop.origin.y);
    let (w, h) = (crop.size.width, crop.size.height);
    let s = scale;
    let (a, b, c, d, tx, ty) = match turns {
        1 => (0.0, -s, s, 0.0, -s * y0, s * (w + x0)),
        2 => (-s, 0.0, 0.0, -s, s * (w + x0), s * (h + y0)),
        3 => (0.0, s, -s, 0.0, s * (h + y0), -s * x0),
        _ => (s, 0.0, 0.0, s, -s * x0, -s * y0),
    };
    CGAffineTransform { a, b, c, d, tx, ty }
}

fn draw(
    page: &PDFPage,
    width: usize,
    letters: &[crate::fonts::Glyph],
) -> Result<(Vec<u8>, usize, usize), String> {
    let size = page_size(page);
    if size.width <= 0.0 || size.height <= 0.0 {
        return Err("The page has no area.".into());
    }
    let scale = width as f64 / size.width;
    let height = (size.height * scale).round().max(1.0) as usize;
    let cg_page = unsafe { page.pageRef() }.ok_or("The page has no content to draw.")?;
    let space = CGColorSpace::new_device_rgb().ok_or("No RGB color space.")?;
    let mut pixels = vec![0u8; width * height * 4];
    let context = unsafe {
        CGBitmapContextCreate(
            pixels.as_mut_ptr().cast(),
            width,
            height,
            8,
            width * 4,
            Some(&space),
            CGImageAlphaInfo::PremultipliedLast.0 | CGImageByteOrderInfo::Order32Big.0,
        )
    }
    .ok_or("Could not create a bitmap for the page.")?;
    CGContext::set_rgb_fill_color(Some(&context), 1.0, 1.0, 1.0, 1.0);
    CGContext::fill_rect(
        Some(&context),
        CGRect::new(
            CGPoint::new(0.0, 0.0),
            CGSize::new(width as f64, height as f64),
        ),
    );
    let crop = CGPDFPage::box_rect(Some(&cg_page), CGPDFBox::CropBox);
    let turns = (CGPDFPage::rotation_angle(Some(&cg_page)) as i64).rem_euclid(360) / 90;
    CGContext::concat_ctm(Some(&context), page_transform(crop, turns, scale));
    CGContext::draw_pdf_page(Some(&context), Some(&cg_page));
    crate::fonts::platform::paint(&context, letters);
    drop(context);
    Ok((pixels, width, height))
}

fn encode_png(rgba: &[u8], width: usize, height: usize) -> Result<Vec<u8>, String> {
    let rgb: Vec<u8> = rgba
        .chunks_exact(4)
        .flat_map(|pixel| [pixel[0], pixel[1], pixel[2]])
        .collect();
    let mut png = Vec::new();
    let mut encoder = png::Encoder::new(&mut png, width as u32, height as u32);
    encoder.set_color(png::ColorType::Rgb);
    encoder.set_depth(png::BitDepth::Eight);
    encoder.set_compression(png::Compression::Fast);
    let mut writer = encoder.write_header().map_err(|error| error.to_string())?;
    writer
        .write_image_data(&rgb)
        .map_err(|error| error.to_string())?;
    writer.finish().map_err(|error| error.to_string())?;
    Ok(png)
}

pub fn render(id: &str, index: u32, width: u32) -> Result<String, String> {
    let width = width.clamp(16, MAX_RENDER_WIDTH);
    let path = store::page_path(id, index, width)?;
    if !path.exists() {
        let letters = crate::fonts::glyphs_for(id, index);
        let (pixels, width, height) = with_document(id, |document| {
            let page = page_at(document, index)?;
            draw(&page, width as usize, &letters)
        })?;
        store::write_atomically(&path, &encode_png(&pixels, width, height)?)?;
    }
    path.to_str()
        .map(str::to_owned)
        .ok_or_else(|| "The cache path is not UTF-8.".into())
}

/// The page's lines in reading order with their positions; the page's
/// plain text, line by line, when PDFKit gives no line selections.
pub fn page_lines(id: &str, index: u32) -> Result<Vec<Line>, String> {
    with_document(id, |document| {
        let page = page_at(document, index)?;
        let bounds = unsafe { page.boundsForBox(PDFDisplayBox::MediaBox) };
        if let Some(selection) = unsafe { page.selectionForRect(bounds) } {
            let lines: Vec<Line> = unsafe { selection.selectionsByLine() }
                .iter()
                .filter_map(|line| {
                    let text = unsafe { line.string() }?.to_string();
                    let rect = unsafe { line.boundsForPage(&page) };
                    Some(Line {
                        text,
                        geometry: Some(Geometry {
                            left: rect.origin.x,
                            bottom: rect.origin.y,
                            height: rect.size.height,
                        }),
                    })
                })
                .collect();
            if !lines.is_empty() {
                return Ok(lines);
            }
        }
        let text = unsafe { page.string() }
            .map(|text| text.to_string())
            .unwrap_or_default();
        Ok(text
            .lines()
            .map(|line| Line {
                text: line.to_owned(),
                geometry: None,
            })
            .collect())
    })
}

fn collect_outline(
    document: &PDFDocument,
    node: &PDFOutline,
    depth: u32,
    items: &mut Vec<OutlineItem>,
) {
    for index in 0..unsafe { node.numberOfChildren() } {
        let Some(child) = (unsafe { node.childAtIndex(index) }) else {
            continue;
        };
        let label = unsafe { child.label() }.map(|label| label.to_string());
        let page = unsafe { child.destination() }
            .and_then(|destination| unsafe { destination.page() })
            .map(|page| unsafe { document.indexForPage(&page) } as u32);
        if let (Some(label), Some(page)) = (label, page) {
            items.push(OutlineItem {
                label: label.trim().to_owned(),
                page,
                depth,
            });
        }
        collect_outline(document, &child, depth + 1, items);
    }
}

pub fn outline(id: &str) -> Result<Vec<OutlineItem>, String> {
    with_document(id, |document| {
        let mut items = Vec::new();
        if let Some(root) = unsafe { document.outlineRoot() } {
            collect_outline(document, &root, 0, &mut items);
        }
        Ok(items)
    })
}

fn crop_of(page: &PDFPage) -> Crop {
    let bounds = unsafe { page.boundsForBox(PDFDisplayBox::CropBox) };
    Crop {
        x: bounds.origin.x,
        y: bounds.origin.y,
        w: bounds.size.width,
        h: bounds.size.height,
    }
}

/// The link annotations of page `index`, with where each goes.
pub fn page_links(id: &str, index: u32) -> Result<Vec<PageLink>, String> {
    with_document(id, |document| {
        page_at(document, index)?;
        let cg = unsafe { document.documentRef() }.ok_or("The document has no PDF data.")?;
        let frame = |page: u32| {
            page_at(document, page).ok().map(|page| PageFrame {
                crop: crop_of(&page),
                turns: quarter_turns(&page),
            })
        };
        Ok(pdf_links::page_links(&cg, index, &frame))
    })
}

/// The page's text with a box per UTF-16 unit in the frame `render` draws.
pub fn page_text(id: &str, index: u32) -> Result<PageText, String> {
    with_document(id, |document| {
        let page = page_at(document, index)?;
        let text = unsafe { page.string() }
            .map(|text| text.to_string())
            .unwrap_or_default();
        let units: Vec<u16> = text.encode_utf16().collect();
        let bounds = unsafe { page.boundsForBox(PDFDisplayBox::CropBox) };
        let crop = Crop {
            x: bounds.origin.x,
            y: bounds.origin.y,
            w: bounds.size.width,
            h: bounds.size.height,
        };
        let turns = quarter_turns(&page);
        let mut upright = vec![Rect::default(); units.len()];
        let mut index = 0;
        while index < units.len() {
            let length = if (0xd800..0xdc00).contains(&units[index]) {
                2
            } else {
                1
            };
            if !matches!(units[index], 0x0a | 0x0d) {
                let selection = unsafe { page.selectionForRange(NSRange::new(index, length)) };
                if let Some(selection) = selection {
                    let rect = unsafe { selection.boundsForPage(&page) };
                    upright[index] = glyphs::rect_to_view(
                        Rect {
                            x: rect.origin.x,
                            y: rect.origin.y,
                            w: rect.size.width,
                            h: rect.size.height,
                        },
                        crop,
                        0,
                    );
                }
            }
            index += length;
        }
        let rects: Vec<Rect> = upright
            .iter()
            .map(|rect| glyphs::turn(*rect, crop.w, crop.h, turns))
            .collect();
        Ok(glyphs::page_text(text, &upright, &rects, turns as u32))
    })
}

#[cfg(test)]
mod tests {
    use super::page_transform;
    use crate::glyphs::{Crop, to_view};
    use objc2_core_foundation::{CGPoint, CGRect, CGSize};

    fn apply(transform: objc2_core_foundation::CGAffineTransform, x: f64, y: f64) -> (f64, f64) {
        (
            transform.a * x + transform.c * y + transform.tx,
            transform.b * x + transform.d * y + transform.ty,
        )
    }

    #[test]
    fn quarter_turns_keep_the_page_inside_the_bitmap() {
        let crop = CGRect::new(CGPoint::new(10.0, 20.0), CGSize::new(100.0, 200.0));
        let corners = [(10.0, 20.0), (110.0, 20.0), (10.0, 220.0), (110.0, 220.0)];
        for (turns, (width, height)) in [
            (0, (200.0, 400.0)),
            (1, (400.0, 200.0)),
            (2, (200.0, 400.0)),
            (3, (400.0, 200.0)),
        ] {
            let transform = page_transform(crop, turns, 2.0);
            let mapped: Vec<_> = corners
                .iter()
                .map(|&(x, y)| apply(transform, x, y))
                .collect();
            let max_x = mapped.iter().map(|point| point.0).fold(f64::MIN, f64::max);
            let max_y = mapped.iter().map(|point| point.1).fold(f64::MIN, f64::max);
            let min_x = mapped.iter().map(|point| point.0).fold(f64::MAX, f64::min);
            let min_y = mapped.iter().map(|point| point.1).fold(f64::MAX, f64::min);
            assert_eq!(
                (min_x, min_y, max_x, max_y),
                (0.0, 0.0, width, height),
                "turns {turns}"
            );
        }
    }

    #[test]
    fn a_clockwise_turn_puts_the_top_left_corner_top_right() {
        let crop = CGRect::new(CGPoint::new(0.0, 0.0), CGSize::new(100.0, 200.0));
        assert_eq!(
            apply(page_transform(crop, 1, 1.0), 0.0, 200.0),
            (200.0, 100.0)
        );
    }

    /// Glyph boxes use the frame of the rendered image: the bitmap's
    /// transform with y flipped (bitmap rows run top down).
    #[test]
    fn glyph_frame_matches_the_render_transform() {
        let rect = CGRect::new(CGPoint::new(10.0, 20.0), CGSize::new(100.0, 200.0));
        let crop = Crop {
            x: 10.0,
            y: 20.0,
            w: 100.0,
            h: 200.0,
        };
        for turns in 0..4 {
            let height = if turns % 2 == 1 { 100.0 } else { 200.0 };
            for (x, y) in [(10.0, 20.0), (37.0, 151.0), (110.0, 220.0)] {
                let (bx, by) = apply(page_transform(rect, turns, 1.0), x, y);
                assert_eq!(
                    to_view(x, y, crop, turns),
                    (bx, height - by),
                    "turns {turns}"
                );
            }
        }
    }
    /// A one-page PDF with `HHHH HHHH` at (72, 700) and `/Rotate rotate`.
    fn sample_pdf(rotate: u32) -> Vec<u8> {
        let stream = "BT /F1 24 Tf 72 700 Td (HHHH HHHH) Tj ET";
        let objects = [
            "<< /Type /Catalog /Pages 2 0 R >>".to_owned(),
            "<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_owned(),
            format!(
                "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Rotate {rotate} \
                 /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>"
            ),
            "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>".to_owned(),
            format!(
                "<< /Length {} >>\nstream\n{stream}\nendstream",
                stream.len()
            ),
        ];
        let mut pdf = String::from("%PDF-1.4\n");
        let mut offsets = Vec::new();
        for (index, object) in objects.iter().enumerate() {
            offsets.push(pdf.len());
            pdf += &format!("{} 0 obj\n{object}\nendobj\n", index + 1);
        }
        let xref = pdf.len();
        pdf += &format!("xref\n0 {}\n0000000000 65535 f \n", objects.len() + 1);
        for offset in offsets {
            pdf += &format!("{offset:010} 00000 n \n");
        }
        pdf += &format!(
            "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n",
            objects.len() + 1
        );
        pdf.into_bytes()
    }

    /// The share of dark pixels of the page image `png` inside `rect`.
    fn darkness(png: &[u8], rect: (f64, f64, f64, f64)) -> f64 {
        let decoder = png::Decoder::new(png);
        let mut reader = decoder.read_info().unwrap();
        let mut pixels = vec![0; reader.output_buffer_size()];
        let info = reader.next_frame(&mut pixels).unwrap();
        let (x0, y0) = (rect.0.max(0.0) as usize, rect.1.max(0.0) as usize);
        let x1 = ((rect.0 + rect.2).max(0.0) as usize).min(info.width as usize);
        let y1 = ((rect.1 + rect.3).max(0.0) as usize).min(info.height as usize);
        let (mut dark, mut total) = (0, 0);
        for y in y0..y1 {
            for x in x0..x1 {
                total += 1;
                if pixels[(y * info.width as usize + x) * 3] < 128 {
                    dark += 1;
                }
            }
        }
        dark as f64 / total.max(1) as f64
    }

    /// Glyph boxes land on the glyphs `render` draws, upright and rotated.
    #[test]
    fn glyph_boxes_cover_rendered_glyphs() {
        let dir = std::env::temp_dir().join(format!("pdf-native-test-{}", std::process::id()));
        crate::store::configure(dir.join("data"), dir.join("cache")).unwrap();
        for rotate in [0, 90, 180, 270] {
            let id = crate::store::save(&sample_pdf(rotate)).unwrap();
            let text = super::page_text(&id, 0).unwrap();
            assert_eq!(text.text.trim(), "HHHH HHHH", "rotate {rotate}");
            assert_eq!(text.lines.len(), 1, "rotate {rotate}: {:?}", text.lines);
            let line = &text.lines[0];
            let size = super::info(&id).unwrap().pages[0].clone();
            let png = std::fs::read(super::render(&id, 0, size.width as u32).unwrap()).unwrap();
            let glyph = &text.glyphs[..4];
            let inside = darkness(&png, (glyph[0], glyph[1], glyph[2], glyph[3]));
            assert!(inside > 0.15, "rotate {rotate}: {inside} dark in {glyph:?}");
            let (x, y, w, h) = (line.x, line.y, line.w, line.h);
            let pad = 4.0;
            for rect in [
                (x - 40.0, y, 40.0 - pad, h),
                (x + w + pad, y, 40.0, h),
                (x, y - 40.0, w, 40.0 - pad),
                (x, y + h + pad, w, 40.0),
            ] {
                assert_eq!(
                    darkness(&png, rect),
                    0.0,
                    "rotate {rotate}: ink at {rect:?}"
                );
            }
        }
    }
}
