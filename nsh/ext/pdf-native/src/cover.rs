//! Settings › General › Show translations over the original (Electron's
//! `translation-cover.mjs`): on a page a Python kernel translated, the paper
//! colour is laid under each translated paragraph whose original text is part of
//! a page image (a scan or an OCR page), so only the translation shows. The cover
//! goes right after the image that holds the paragraph, so a figure drawn later
//! never hides text painted elsewhere. A covered copy of the page is made; the
//! translated file itself is never changed.

use crate::watermark::{
    IDENTITY, Matrix, apply, dict, matrix, multiply, page_resources, page_view, resolve, resource,
};
use lopdf::{Dictionary, Document, Object, ObjectId, Stream, content::Content, content::Operation};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::Mutex;

/// Electron's `SOURCE_IMAGE_OVERLAP`: the share of a paragraph's box an image must hold.
const SOURCE_IMAGE_OVERLAP: f64 = 0.8;
/// Electron's `PAPER_RANK`: the brightness rank of the paper among the pixels around a box.
const PAPER_RANK: f64 = 0.75;
/// Electron's `SAMPLE_SIDE`: the width the paper colour is read at.
const SAMPLE_SIDE: u32 = 512;
const MAX_FORM_DEPTH: usize = 8;
/// Numbers per paragraph in `covered_copy`'s `boxes`.
pub const BLOCK_NUMBERS: usize = 9;

/// A box in the page's top-left frame, in points (pdf.js's viewport at scale 1).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// A translated paragraph: where its original was, where its translation is, its font size.
#[derive(Clone, Copy, Debug)]
pub struct Block {
    pub source: Rect,
    pub translated: Rect,
    pub font_size: f64,
}

/// Where an operator is: the page's content (`None`) or a form's, and its index there.
pub type Place = (Option<ObjectId>, usize);

/// An image the page paints: where, the transformation then, and its bounds
/// (`left, top, right, bottom` in the top-left frame).
#[derive(Clone, Debug)]
pub struct PaintedImage {
    pub place: Place,
    pub ctm: Matrix,
    pub bounds: [f64; 4],
}

fn usable(rect: &Rect) -> bool {
    [rect.x, rect.y, rect.width, rect.height]
        .iter()
        .all(|v| v.is_finite())
        && rect.width > 0.0
        && rect.height > 0.0
}

/// Paragraphs from `boxes`: nine numbers each (the original's `x, y, width,
/// height`, the translation's, the font size); a box with no width is none.
pub fn blocks(boxes: &[f64]) -> Vec<Block> {
    boxes
        .chunks_exact(BLOCK_NUMBERS)
        .map(|b| Block {
            source: Rect {
                x: b[0],
                y: b[1],
                width: b[2],
                height: b[3],
            },
            translated: Rect {
                x: b[4],
                y: b[5],
                width: b[6],
                height: b[7],
            },
            font_size: b[8],
        })
        .collect()
}

/// Electron's `coverPlan`: for each image, the covers to paint right after it,
/// in the order the images are painted. A paragraph's cover spans its original
/// and its translation with a margin, clipped to the image, and goes after every
/// image holding at least 80 % of the original.
pub fn cover_plan(images: &[PaintedImage], blocks: &[Block]) -> Vec<(usize, Rect)> {
    let rects: Vec<(Rect, [f64; 4])> = blocks
        .iter()
        .filter_map(|block| {
            let boxes: Vec<Rect> = [block.source, block.translated]
                .into_iter()
                .filter(usable)
                .collect();
            let first = *boxes.first()?;
            let size = if block.font_size > 0.0 {
                block.font_size
            } else {
                10.0
            };
            let pad = (size * 0.28).max(2.0);
            let left = boxes.iter().map(|b| b.x).fold(f64::INFINITY, f64::min) - pad;
            let top = boxes.iter().map(|b| b.y).fold(f64::INFINITY, f64::min) - pad;
            let right = boxes
                .iter()
                .map(|b| b.x + b.width)
                .fold(f64::NEG_INFINITY, f64::max)
                + pad;
            let bottom = boxes
                .iter()
                .map(|b| b.y + b.height)
                .fold(f64::NEG_INFINITY, f64::max)
                + pad;
            Some((first, [left, top, right, bottom]))
        })
        .collect();
    let mut plan = Vec::new();
    for (index, image) in images.iter().enumerate() {
        let [i0, i1, i2, i3] = image.bounds;
        for (source, bounds) in &rects {
            let overlap_width = (source.x + source.width).min(i2) - source.x.max(i0);
            let overlap_height = (source.y + source.height).min(i3) - source.y.max(i1);
            if overlap_width <= 0.0
                || overlap_height <= 0.0
                || overlap_width * overlap_height
                    < SOURCE_IMAGE_OVERLAP * source.width * source.height
            {
                continue;
            }
            let left = bounds[0].max(i0);
            let top = bounds[1].max(i1);
            let right = bounds[2].min(i2);
            let bottom = bounds[3].min(i3);
            plan.push((
                index,
                Rect {
                    x: left,
                    y: top,
                    width: right - left,
                    height: bottom - top,
                },
            ));
        }
    }
    plan
}

/// Electron's `paperColor`: the colour at the 75 % brightness rank of the
/// pixels on a one-pixel ring around `rect` (RGBA, `rect` in pixels); white
/// when the ring is empty or transparent.
pub fn paper_color(data: &[u8], width: usize, height: usize, rect: &Rect) -> [u8; 3] {
    if width == 0 || height == 0 {
        return [255, 255, 255];
    }
    let x0 = (rect.x.floor() - 1.0).max(0.0) as usize;
    let y0 = (rect.y.floor() - 1.0).max(0.0) as usize;
    let x1 = ((rect.x + rect.width).ceil())
        .min(width as f64 - 1.0)
        .max(0.0) as usize;
    let y1 = ((rect.y + rect.height).ceil())
        .min(height as f64 - 1.0)
        .max(0.0) as usize;
    let mut ring: Vec<[u8; 3]> = Vec::new();
    let mut take = |x: usize, y: usize| {
        let i = (y * width + x) * 4;
        if let Some(pixel) = data.get(i..i + 4)
            && pixel[3] != 0
        {
            ring.push([pixel[0], pixel[1], pixel[2]]);
        }
    };
    if x0 <= x1 && y0 <= y1 {
        for x in x0..=x1 {
            take(x, y0);
            if y1 != y0 {
                take(x, y1);
            }
        }
        for y in (y0 + 1)..y1 {
            take(x0, y);
            if x1 != x0 {
                take(x1, y);
            }
        }
    }
    if ring.is_empty() {
        return [255, 255, 255];
    }
    let light = |p: &[u8; 3]| 0.2126 * p[0] as f64 + 0.7152 * p[1] as f64 + 0.0722 * p[2] as f64;
    ring.sort_by(|a, b| light(a).total_cmp(&light(b)));
    let index = ((ring.len() as f64 * PAPER_RANK).floor() as usize).min(ring.len() - 1);
    ring[index]
}

struct Walk<'a> {
    doc: &'a Document,
    left: f64,
    top: f64,
    images: Vec<PaintedImage>,
    seen: HashSet<ObjectId>,
}

impl Walk<'_> {
    fn walk(
        &mut self,
        source: Option<ObjectId>,
        ops: &[Operation],
        resources: &Dictionary,
        base: Matrix,
        depth: usize,
    ) {
        let mut ctm = base;
        let mut stack: Vec<Matrix> = Vec::new();
        for (index, op) in ops.iter().enumerate() {
            match op.operator.as_str() {
                "q" => stack.push(ctm),
                "Q" => ctm = stack.pop().unwrap_or(base),
                "cm" => {
                    if let Some(m) = matrix(&op.operands) {
                        ctm = multiply(&ctm, &m);
                    }
                }
                "Do" => {
                    let Some(Object::Name(name)) = op.operands.first() else {
                        continue;
                    };
                    let Some(reference) = resource(self.doc, resources, b"XObject", name) else {
                        continue;
                    };
                    let Some(Object::Stream(stream)) = resolve(self.doc, reference) else {
                        continue;
                    };
                    let subtype = stream.dict.get(b"Subtype").and_then(Object::as_name).ok();
                    if subtype == Some(b"Image".as_slice()) {
                        let corners = [(0.0, 0.0), (1.0, 0.0), (0.0, 1.0), (1.0, 1.0)]
                            .map(|(x, y)| apply(&ctm, x, y))
                            .map(|(x, y)| (x - self.left, self.top - y));
                        let xs = corners.map(|c| c.0);
                        let ys = corners.map(|c| c.1);
                        self.images.push(PaintedImage {
                            place: (source, index),
                            ctm,
                            bounds: [
                                xs.iter().copied().fold(f64::INFINITY, f64::min),
                                ys.iter().copied().fold(f64::INFINITY, f64::min),
                                xs.iter().copied().fold(f64::NEG_INFINITY, f64::max),
                                ys.iter().copied().fold(f64::NEG_INFINITY, f64::max),
                            ],
                        });
                    } else if subtype == Some(b"Form".as_slice())
                        && depth < MAX_FORM_DEPTH
                        && let Object::Reference(id) = reference
                        && self.seen.insert(*id)
                    {
                        let form_matrix = stream
                            .dict
                            .get(b"Matrix")
                            .ok()
                            .and_then(|m| m.as_array().ok())
                            .and_then(|m| matrix(m))
                            .unwrap_or(IDENTITY);
                        let form_resources = stream
                            .dict
                            .get(b"Resources")
                            .ok()
                            .and_then(|r| dict(self.doc, r))
                            .cloned()
                            .unwrap_or_else(|| resources.clone());
                        let content = stream
                            .decompressed_content()
                            .or_else(|_| Ok::<_, lopdf::Error>(stream.content.clone()))
                            .and_then(|data| Content::decode(&data));
                        if let Ok(content) = content {
                            self.walk(
                                Some(*id),
                                &content.operations,
                                &form_resources,
                                multiply(&ctm, &form_matrix),
                                depth + 1,
                            );
                        }
                    }
                }
                _ => {}
            }
        }
    }
}

fn invert(m: &Matrix) -> Option<Matrix> {
    let det = m[0] * m[3] - m[1] * m[2];
    if det.abs() < 1e-12 || !det.is_finite() {
        return None;
    }
    Some([
        m[3] / det,
        -m[1] / det,
        -m[2] / det,
        m[0] / det,
        (m[2] * m[5] - m[3] * m[4]) / det,
        (m[1] * m[4] - m[0] * m[5]) / det,
    ])
}

fn real(value: f64) -> Object {
    Object::Real(value)
}

/// The operators that lay `color` over `rect` (top-left frame) where the
/// transformation is `ctm`: back to page space, fill, restore.
fn cover_ops(ctm: &Matrix, rect: &Rect, color: [u8; 3], left: f64, top: f64) -> Vec<Operation> {
    let Some(inverse) = invert(ctm) else {
        return Vec::new();
    };
    let channel = |c: u8| real(c as f64 / 255.0);
    vec![
        Operation::new("q", vec![]),
        Operation::new("cm", inverse.iter().map(|&v| real(v)).collect()),
        Operation::new("rg", color.iter().map(|&c| channel(c)).collect()),
        Operation::new(
            "re",
            vec![
                real(left + rect.x),
                real(top - rect.y - rect.height),
                real(rect.width),
                real(rect.height),
            ],
        ),
        Operation::new("f", vec![]),
        Operation::new("Q", vec![]),
    ]
}

/// The first page of `data` with Electron's covers, or `None` when it has
/// nothing to cover. `colors` gives the paper colour for each cover.
pub fn covered(
    data: &[u8],
    blocks: &[Block],
    colors: impl FnOnce(&[Rect]) -> Vec<[u8; 3]>,
) -> Result<Option<Vec<u8>>, String> {
    let mut doc = Document::load_mem(data).map_err(|error| error.to_string())?;
    let Some(&page) = doc.get_pages().values().next() else {
        return Ok(None);
    };
    let [x0, y0, x1, y1] = page_view(&doc, page);
    let (left, top) = (x0.min(x1), y0.max(y1));
    let content =
        Content::decode(&doc.get_page_content(page)).map_err(|error| error.to_string())?;
    let resources = page_resources(&doc, page);
    let mut walk = Walk {
        doc: &doc,
        left,
        top,
        images: Vec::new(),
        seen: HashSet::new(),
    };
    walk.walk(None, &content.operations, &resources, IDENTITY, 0);
    let images = walk.images;
    let plan = cover_plan(&images, blocks);
    if plan.is_empty() {
        return Ok(None);
    }
    let rects: Vec<Rect> = plan.iter().map(|(_, rect)| *rect).collect();
    let paper = colors(&rects);
    let mut inserts: BTreeMap<Option<ObjectId>, BTreeMap<usize, Vec<Operation>>> = BTreeMap::new();
    for ((image, rect), color) in plan
        .iter()
        .zip(paper.iter().chain(std::iter::repeat(&[255; 3])))
    {
        let painted = &images[*image];
        let (source, index) = painted.place;
        inserts
            .entry(source)
            .or_default()
            .entry(index)
            .or_default()
            .extend(cover_ops(&painted.ctm, rect, *color, left, top));
    }
    let splice = |ops: &[Operation], at: &BTreeMap<usize, Vec<Operation>>| -> Vec<Operation> {
        let mut out = Vec::with_capacity(ops.len());
        for (index, op) in ops.iter().enumerate() {
            out.push(op.clone());
            if let Some(extra) = at.get(&index) {
                out.extend(extra.iter().cloned());
            }
        }
        out
    };
    for (source, at) in &inserts {
        match source {
            None => {
                let encoded = Content {
                    operations: splice(&content.operations, at),
                }
                .encode()
                .map_err(|error| error.to_string())?;
                let stream = doc.add_object(Stream::new(Dictionary::new(), encoded));
                doc.get_dictionary_mut(page)
                    .map_err(|error| error.to_string())?
                    .set("Contents", Object::Reference(stream));
            }
            Some(id) => {
                let Ok(Object::Stream(stream)) = doc.get_object_mut(*id) else {
                    continue;
                };
                let data = stream
                    .decompressed_content()
                    .unwrap_or_else(|_| stream.content.clone());
                let ops = Content::decode(&data)
                    .map_err(|error| error.to_string())?
                    .operations;
                let encoded = Content {
                    operations: splice(&ops, at),
                }
                .encode()
                .map_err(|error| error.to_string())?;
                stream.set_plain_content(encoded);
            }
        }
    }
    let mut out = Vec::new();
    doc.save_to(&mut out).map_err(|error| error.to_string())?;
    Ok(Some(out))
}

static COPIES: Mutex<Option<HashMap<String, String>>> = Mutex::new(None);

/// The id of translated page `id` with its covers (`boxes`: nine numbers per
/// translated paragraph, as `blocks` reads them), made at first use and kept;
/// `id` itself when nothing on the page needs a cover.
pub fn covered_copy(id: &str, boxes: &[f64]) -> Result<String, String> {
    let key = format!("{id}:{boxes:?}");
    if let Some(copy) = COPIES
        .lock()
        .ok()
        .and_then(|copies| copies.as_ref()?.get(&key).cloned())
    {
        return Ok(copy);
    }
    let data = std::fs::read(crate::store::document_path(id)?).map_err(|e| e.to_string())?;
    let made = covered(&data, &blocks(boxes), |rects| {
        let sample = (|| -> Result<Vec<[u8; 3]>, String> {
            let path = crate::platform::render(id, 0, SAMPLE_SIDE)?;
            let png = std::fs::read(path).map_err(|e| e.to_string())?;
            let (pixels, width, height) = crate::emphasis::decode_png(&png)?;
            let doc = Document::load_mem(&data).map_err(|e| e.to_string())?;
            let page = *doc
                .get_pages()
                .values()
                .next()
                .ok_or("The page is missing.")?;
            let [x0, _, x1, _] = page_view(&doc, page);
            let scale = width as f64 / (x1 - x0).abs().max(1.0);
            Ok(rects
                .iter()
                .map(|r| {
                    let pixels_rect = Rect {
                        x: r.x * scale,
                        y: r.y * scale,
                        width: r.width * scale,
                        height: r.height * scale,
                    };
                    paper_color(&pixels, width, height, &pixels_rect)
                })
                .collect())
        })();
        sample.unwrap_or_else(|_| vec![[255, 255, 255]; rects.len()])
    })?;
    let copy = match made {
        Some(bytes) => {
            let known = crate::store::document_path(&crate::store::document_id(&bytes))?.exists();
            let copy = crate::store::save(&bytes)?;
            if !known {
                crate::store::set_history_only(&copy, true)?;
            }
            crate::fonts::mark_translated(&copy);
            copy
        }
        None => id.to_owned(),
    };
    if let Ok(mut copies) = COPIES.lock() {
        copies
            .get_or_insert_with(HashMap::new)
            .insert(key, copy.clone());
    }
    Ok(copy)
}

#[cfg(test)]
mod tests {
    use super::*;
    use lopdf::dictionary;

    /// A one-page PDF whose page (or, `in_form`, a form on it) paints a scan
    /// filling the page and then a line of text.
    fn scanned_page(in_form: bool) -> Vec<u8> {
        let mut doc = Document::with_version("1.5");
        let pages_id = doc.new_object_id();
        let image = doc.add_object(Stream::new(
            dictionary! {
                "Type" => "XObject", "Subtype" => "Image", "Width" => 2, "Height" => 2,
                "ColorSpace" => "DeviceGray", "BitsPerComponent" => 8,
            },
            vec![230, 230, 230, 230],
        ));
        let scan = b"q 612 0 0 792 0 0 cm /Im0 Do Q".to_vec();
        let (contents, resources) = if in_form {
            let form = doc.add_object(Stream::new(
                dictionary! {
                    "Type" => "XObject", "Subtype" => "Form",
                    "BBox" => vec![0.into(), 0.into(), 612.into(), 792.into()],
                    "Resources" => dictionary! { "XObject" => dictionary! { "Im0" => image } },
                },
                scan,
            ));
            (
                b"q 1 0 0 1 0 0 cm /Fm0 Do Q".to_vec(),
                dictionary! { "XObject" => dictionary! { "Fm0" => form } },
            )
        } else {
            (
                scan,
                dictionary! { "XObject" => dictionary! { "Im0" => image } },
            )
        };
        let contents = doc.add_object(Stream::new(Dictionary::new(), contents));
        let page = doc.add_object(dictionary! {
            "Type" => "Page", "Parent" => pages_id,
            "MediaBox" => vec![0.into(), 0.into(), 612.into(), 792.into()],
            "Resources" => resources, "Contents" => contents,
        });
        doc.objects.insert(
            pages_id,
            Object::Dictionary(dictionary! {
                "Type" => "Pages", "Kids" => vec![page.into()], "Count" => 1,
            }),
        );
        let catalog = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages_id });
        doc.trailer.set("Root", catalog);
        let mut out = Vec::new();
        doc.save_to(&mut out).unwrap();
        out
    }

    fn block() -> Block {
        Block {
            source: Rect {
                x: 72.0,
                y: 100.0,
                width: 200.0,
                height: 40.0,
            },
            translated: Rect {
                x: 72.0,
                y: 100.0,
                width: 220.0,
                height: 48.0,
            },
            font_size: 10.0,
        }
    }

    fn ops_of(data: &[u8]) -> Vec<String> {
        let doc = Document::load_mem(data).unwrap();
        let page = *doc.get_pages().values().next().unwrap();
        let mut all = Content::decode(&doc.get_page_content(page))
            .unwrap()
            .operations;
        for object in doc.objects.values() {
            if let Object::Stream(stream) = object
                && stream.dict.get(b"Subtype").and_then(Object::as_name).ok() == Some(b"Form")
            {
                let data = stream
                    .decompressed_content()
                    .unwrap_or(stream.content.clone());
                all.extend(Content::decode(&data).unwrap().operations);
            }
        }
        all.iter()
            .map(|op| {
                let numbers: Vec<String> = op
                    .operands
                    .iter()
                    .filter_map(crate::watermark::number)
                    .map(|v| format!("{}", (v * 100.0).round() / 100.0))
                    .collect();
                format!("{} {}", numbers.join(" "), op.operator)
                    .trim()
                    .to_owned()
            })
            .collect()
    }

    #[test]
    fn the_plan_spans_both_boxes_with_a_margin_and_needs_most_of_the_original_in_the_image() {
        let image = |bounds| PaintedImage {
            place: (None, 0),
            ctm: IDENTITY,
            bounds,
        };
        let plan = cover_plan(&[image([0.0, 0.0, 612.0, 792.0])], &[block()]);
        assert_eq!(plan.len(), 1);
        let r = plan[0].1;
        let rounded = [r.x, r.y, r.width, r.height].map(|v| (v * 100.0).round() / 100.0);
        assert_eq!(rounded, [69.2, 97.2, 225.6, 53.6]);
        assert!(cover_plan(&[image([0.0, 0.0, 612.0, 110.0])], &[block()]).is_empty());
        let unchanged = Block {
            source: Rect {
                width: 0.0,
                ..block().source
            },
            ..block()
        };
        assert_eq!(
            cover_plan(&[image([0.0, 0.0, 612.0, 792.0])], &[unchanged]).len(),
            1
        );
    }

    #[test]
    fn paper_is_the_light_ring_around_the_box_not_its_text() {
        let (width, height) = (10, 10);
        let mut data = vec![0u8; width * height * 4];
        for y in 0..height {
            for x in 0..width {
                let i = (y * width + x) * 4;
                let ink = x == 2 && y == 2;
                let value = if ink { 20 } else { 240 };
                data[i..i + 4].copy_from_slice(&[value, value, value - 10, 255]);
            }
        }
        let rect = Rect {
            x: 3.0,
            y: 3.0,
            width: 4.0,
            height: 4.0,
        };
        assert_eq!(paper_color(&data, width, height, &rect), [240, 240, 230]);
        assert_eq!(paper_color(&[], 0, 0, &rect), [255, 255, 255]);
    }

    #[test]
    fn the_cover_is_filled_right_after_the_scan_in_page_space() {
        for in_form in [false, true] {
            let data = scanned_page(in_form);
            let made = covered(&data, &[block()], |rects| vec![[255, 0, 0]; rects.len()])
                .unwrap()
                .unwrap();
            let ops = ops_of(&made);
            let image = ops.iter().rposition(|op| op == "Do").unwrap();
            assert_eq!(ops[image + 1], "q", "{ops:?}");
            assert!(ops[image + 2].ends_with("cm"), "{ops:?}");
            assert_eq!(ops[image + 3], "1 0 0 rg");
            assert_eq!(ops[image + 4], "69.2 641.2 225.6 53.6 re", "{ops:?}");
            assert_eq!(ops[image + 5], "f");
        }
        let text_only = covered(&scanned_page(false), &[], |_| Vec::new()).unwrap();
        assert!(text_only.is_none());
    }
}
