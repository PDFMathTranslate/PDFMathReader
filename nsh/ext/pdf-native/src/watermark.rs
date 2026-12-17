//! Watermark removal, as Electron's `watermark-analysis.mjs` and
//! `watermark-removal.mjs`: a watermark is text or an image that is
//! abnormally large for its page and also looks decorative (rotated off the
//! page axes, translucent, pale, or repeated at the same place on many
//! pages), or content in an optional-content layer named "watermark". Size
//! alone is never enough, so titles and opaque full-page scans stay.
//!
//! Electron skips the watermark's operators while pdf.js paints. PDFKit has
//! no such hook, so the operators are taken out of the page's (and its form
//! XObjects') content streams in a copy of the document, which is kept as a
//! history-only library document; while removal is on, the page renders and
//! texts of the original are served from that copy. The original file is
//! never changed.

use lopdf::{Dictionary, Document, Object, ObjectId, content::Content};
use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::rc::Rc;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};

/// Electron's `WATERMARK_RULES`.
pub mod rules {
    pub const TEXT_RATIO: f64 = 2.5;
    pub const MIN_TEXT_SIZE: f64 = 24.0;
    pub const MIN_IMAGE_COVERAGE: f64 = 0.08;
    pub const MAX_IMAGE_COVERAGE: f64 = 0.85;
    pub const TRANSLUCENT: f64 = 0.75;
    pub const PALE: f64 = 0.65;
    pub const DIAGONAL_FROM: f64 = 10.0;
    pub const DIAGONAL_TO: f64 = 80.0;
    pub const FALLBACK_BODY_SIZE: f64 = 10.0;
    pub const MIN_BODY_GLYPHS: f64 = 40.0;
    pub const REPEATED_PAGES: usize = 3;
    pub const SAMPLE_PAGES: usize = 10;
}

/// Forms nested deeper than this are not read.
const MAX_FORM_DEPTH: usize = 12;

/// Which content stream an operator is in: the page's (its streams joined)
/// or a form XObject's.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum Source {
    Page(ObjectId),
    Form(ObjectId),
}

/// An operator of a content stream.
pub type OpRef = (Source, usize);

#[derive(Debug, Clone, PartialEq)]
pub enum Kind {
    Text {
        text: String,
        size: f64,
        shade: Option<f64>,
    },
    Image {
        coverage: f64,
        pixels: String,
    },
}

/// Something a page paints: a run of text in one style, or an image.
#[derive(Debug, Clone, PartialEq)]
pub struct Item {
    pub kind: Kind,
    pub ops: Vec<OpRef>,
    pub angle: f64,
    pub alpha: f64,
    /// Where it starts (text) or its centre (image), as fractions of the page.
    pub x: f64,
    pub y: f64,
    style: String,
}

/// One page as the analysis reads it.
#[derive(Debug, Clone, Default)]
pub struct PageScan {
    pub items: Vec<Item>,
    pub body_glyphs: f64,
    pub body_size: f64,
    /// Operators of layers named as watermarks, always removed.
    pub layer_ops: Vec<OpRef>,
}

pub(crate) type Matrix = [f64; 6];
pub(crate) const IDENTITY: Matrix = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];

pub(crate) fn multiply(a: &Matrix, b: &Matrix) -> Matrix {
    [
        a[0] * b[0] + a[2] * b[1],
        a[1] * b[0] + a[3] * b[1],
        a[0] * b[2] + a[2] * b[3],
        a[1] * b[2] + a[3] * b[3],
        a[0] * b[4] + a[2] * b[5] + a[4],
        a[1] * b[4] + a[3] * b[5] + a[5],
    ]
}

pub(crate) fn apply(m: &Matrix, x: f64, y: f64) -> (f64, f64) {
    (m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5])
}

fn round(value: f64, step: f64) -> f64 {
    (value / step).round() * step
}

/// The smallest rotation from a page axis, in degrees (0–45).
pub fn axis_deviation(angle: f64) -> f64 {
    let turn = angle.abs() % 90.0;
    turn.min(90.0 - turn)
}

pub fn is_diagonal(angle: f64) -> bool {
    let turn = angle.abs() % 90.0;
    (rules::DIAGONAL_FROM..=rules::DIAGONAL_TO).contains(&turn)
}

pub(crate) fn number(object: &Object) -> Option<f64> {
    match object {
        Object::Integer(value) => Some(*value as f64),
        Object::Real(value) => Some(*value),
        _ => None,
    }
}

fn numbers(operands: &[Object]) -> Option<Vec<f64>> {
    operands.iter().map(number).collect()
}

pub(crate) fn matrix(operands: &[Object]) -> Option<Matrix> {
    let values = numbers(operands)?;
    (values.len() >= 6 && values.iter().all(|v| v.is_finite())).then(|| {
        [
            values[0], values[1], values[2], values[3], values[4], values[5],
        ]
    })
}

/// The luminance of a fill colour given in gray, RGB or CMYK components.
fn luminance(components: &[f64]) -> Option<f64> {
    let (r, g, b) = match components {
        [gray] => (*gray, *gray, *gray),
        [r, g, b] => (*r, *g, *b),
        [c, m, y, k] => (
            1.0 - (c + k).min(1.0),
            1.0 - (m + k).min(1.0),
            1.0 - (y + k).min(1.0),
        ),
        _ => return None,
    };
    let channel = |v: f64| (v.clamp(0.0, 1.0) * 255.0).round() / 255.0;
    Some(0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b))
}

fn weighted_median(entries: &mut [(f64, f64)]) -> f64 {
    let total: f64 = entries.iter().map(|e| e.1).sum();
    if total <= 0.0 {
        return 0.0;
    }
    entries.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut seen = 0.0;
    for (size, weight) in entries.iter() {
        seen += weight;
        if seen * 2.0 >= total {
            return *size;
        }
    }
    0.0
}

pub(crate) fn resolve<'a>(doc: &'a Document, object: &'a Object) -> Option<&'a Object> {
    doc.dereference(object).ok().map(|(_, object)| object)
}

pub(crate) fn dict<'a>(doc: &'a Document, object: &'a Object) -> Option<&'a Dictionary> {
    match resolve(doc, object)? {
        Object::Dictionary(dict) => Some(dict),
        Object::Stream(stream) => Some(&stream.dict),
        _ => None,
    }
}

fn entry<'a>(doc: &'a Document, dict: &'a Dictionary, key: &[u8]) -> Option<&'a Object> {
    resolve(doc, dict.get(key).ok()?)
}

pub(crate) fn resource<'a>(
    doc: &'a Document,
    resources: &'a Dictionary,
    category: &[u8],
    name: &[u8],
) -> Option<&'a Object> {
    let group = dict(doc, resources.get(category).ok()?)?;
    group.get(name).ok()
}

/// The optional-content groups named as watermarks.
pub fn watermark_layers(doc: &Document) -> HashSet<ObjectId> {
    let name = regex::Regex::new(r"(?i)water\s*mark|水印|浮水印").expect("pattern");
    let mut found = HashSet::new();
    let Some(properties) = doc
        .catalog()
        .ok()
        .and_then(|catalog| entry(doc, catalog, b"OCProperties"))
        .and_then(|object| dict(doc, object))
    else {
        return found;
    };
    let Some(Object::Array(groups)) = entry(doc, properties, b"OCGs") else {
        return found;
    };
    for group in groups {
        let Object::Reference(id) = group else {
            continue;
        };
        let label = doc
            .get_dictionary(*id)
            .ok()
            .and_then(|d| entry(doc, d, b"Name"))
            .and_then(|n| n.as_str().ok())
            .map(|bytes| String::from_utf8_lossy(bytes).into_owned())
            .unwrap_or_default();
        if name.is_match(&label) {
            found.insert(*id);
        }
    }
    found
}

fn in_layer(doc: &Document, object: Option<&Object>, layers: &HashSet<ObjectId>) -> bool {
    match object {
        Some(Object::Reference(id)) => layers.contains(id),
        Some(other) => dict(doc, other)
            .and_then(|d| d.get(b"OCGs").ok())
            .is_some_and(|groups| match groups {
                Object::Reference(id) => layers.contains(id),
                Object::Array(list) => list
                    .iter()
                    .any(|g| matches!(g, Object::Reference(id) if layers.contains(id))),
                _ => false,
            }),
        None => false,
    }
}

#[derive(Clone)]
struct GraphicsState {
    ctm: Matrix,
    fill_alpha: f64,
    stroke_alpha: f64,
    fill: Option<f64>,
    stroke: Option<f64>,
}

struct Walker<'a> {
    doc: &'a Document,
    layers: &'a HashSet<ObjectId>,
    forms: &'a FormCache,
    view: [f64; 4],
    items: Vec<Item>,
    body: Vec<(f64, f64, f64)>,
    layer_ops: Vec<OpRef>,
    run: Option<Item>,
}

impl<'a> Walker<'a> {
    fn place(&self, (x, y): (f64, f64)) -> (f64, f64) {
        let [x0, y0, x1, y1] = self.view;
        let width = (x1 - x0).abs().max(1.0);
        let height = (y1 - y0).abs().max(1.0);
        ((x - x0.min(x1)) / width, (y - y0.min(y1)) / height)
    }

    fn page_area(&self) -> f64 {
        let [x0, y0, x1, y1] = self.view;
        ((x1 - x0).abs() * (y1 - y0).abs()).max(1.0)
    }

    fn finish_run(&mut self) {
        if let Some(run) = self.run.take() {
            self.items.push(run);
        }
    }

    fn decode(&self, resources: &Dictionary, font: &[u8], bytes: &[u8]) -> String {
        let encoded = resource(self.doc, resources, b"Font", font)
            .and_then(|f| dict(self.doc, f))
            .and_then(|f| f.get_font_encoding(self.doc).ok())
            .and_then(|encoding| Document::decode_text(&encoding, bytes).ok());
        encoded.unwrap_or_else(|| bytes.iter().map(|&b| b as char).collect())
    }

    fn walk(
        &mut self,
        source: Source,
        ops: &[lopdf::content::Operation],
        resources: &Dictionary,
        base: GraphicsState,
        depth: usize,
        seen: &mut HashSet<ObjectId>,
    ) {
        let mut state = base;
        let mut stack: Vec<GraphicsState> = Vec::new();
        let mut tm = IDENTITY;
        let mut font_size = 0.0;
        let mut font: Vec<u8> = Vec::new();
        let mut mode = 0i64;
        let mut marked: Vec<bool> = Vec::new();
        for (index, op) in ops.iter().enumerate() {
            let operands = &op.operands;
            let hidden = marked.iter().any(|&layer| layer);
            match op.operator.as_str() {
                "BDC" | "BMC" => {
                    let layer = op.operator == "BDC"
                        && matches!(operands.first(), Some(Object::Name(tag)) if tag == b"OC")
                        && match operands.get(1) {
                            Some(Object::Name(name)) => in_layer(
                                self.doc,
                                resource(self.doc, resources, b"Properties", name),
                                self.layers,
                            ),
                            other => in_layer(self.doc, other, self.layers),
                        };
                    marked.push(layer);
                    if layer || hidden {
                        self.layer_ops.push((source, index));
                    }
                    continue;
                }
                "EMC" => {
                    if hidden {
                        self.layer_ops.push((source, index));
                    }
                    marked.pop();
                    continue;
                }
                _ => {}
            }
            if hidden {
                self.layer_ops.push((source, index));
                continue;
            }
            match op.operator.as_str() {
                "q" => stack.push(state.clone()),
                "Q" => {
                    if let Some(saved) = stack.pop() {
                        state = saved;
                    }
                }
                "cm" => {
                    if let Some(m) = matrix(operands) {
                        state.ctm = multiply(&state.ctm, &m);
                    }
                }
                "gs" => {
                    if let Some(Object::Name(name)) = operands.first()
                        && let Some(gs) = resource(self.doc, resources, b"ExtGState", name)
                            .and_then(|g| dict(self.doc, g))
                    {
                        if let Some(alpha) = gs.get(b"ca").ok().and_then(number) {
                            state.fill_alpha = alpha;
                        }
                        if let Some(alpha) = gs.get(b"CA").ok().and_then(number) {
                            state.stroke_alpha = alpha;
                        }
                    }
                }
                "g" | "rg" | "k" | "sc" | "scn" => {
                    if let Some(values) = numbers(operands) {
                        state.fill = luminance(&values);
                    }
                }
                "G" | "RG" | "K" | "SC" | "SCN" => {
                    if let Some(values) = numbers(operands) {
                        state.stroke = luminance(&values);
                    }
                }
                "BT" => {
                    self.finish_run();
                    tm = IDENTITY;
                }
                "ET" => self.finish_run(),
                "Tf" => {
                    if let Some(Object::Name(name)) = operands.first() {
                        font = name.clone();
                    }
                    font_size = operands.get(1).and_then(number).unwrap_or(0.0);
                }
                "Tr" => mode = operands.first().and_then(number).unwrap_or(0.0) as i64,
                "Tm" => {
                    if let Some(m) = matrix(operands) {
                        tm = m;
                    }
                }
                "Td" | "TD" => {
                    if let Some([tx, ty]) = numbers(operands).as_deref().map(|v| [v[0], v[1]]) {
                        tm = [
                            tm[0],
                            tm[1],
                            tm[2],
                            tm[3],
                            tm[4] + tx * tm[0] + ty * tm[2],
                            tm[5] + tx * tm[1] + ty * tm[3],
                        ];
                    }
                }
                "Do" => {
                    self.finish_run();
                    let Some(Object::Name(name)) = operands.first() else {
                        continue;
                    };
                    let Some(reference) = resource(self.doc, resources, b"XObject", name) else {
                        continue;
                    };
                    let Some(Object::Stream(stream)) = resolve(self.doc, reference) else {
                        continue;
                    };
                    if in_layer(self.doc, stream.dict.get(b"OC").ok(), self.layers) {
                        self.layer_ops.push((source, index));
                        continue;
                    }
                    let subtype = stream.dict.get(b"Subtype").and_then(Object::as_name).ok();
                    if subtype == Some(b"Image".as_slice()) {
                        let size =
                            |key: &[u8]| stream.dict.get(key).ok().and_then(number).unwrap_or(0.0);
                        let pixels = format!("{}x{}", size(b"Width"), size(b"Height"));
                        self.image(source, index, &state, pixels);
                    } else if subtype == Some(b"Form".as_slice())
                        && depth < MAX_FORM_DEPTH
                        && let Object::Reference(id) = reference
                        && seen.insert(*id)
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
                            .unwrap_or(resources);
                        let cached = self.forms.borrow().get(id).cloned();
                        let decoded = cached.unwrap_or_else(|| {
                            let decoded = stream
                                .decompressed_content()
                                .or_else(|_| Ok::<_, lopdf::Error>(stream.content.clone()))
                                .and_then(|data| Content::decode(&data))
                                .ok()
                                .map(Rc::new);
                            self.forms.borrow_mut().insert(*id, decoded.clone());
                            decoded
                        });
                        if let Some(content) = decoded {
                            let mut inner = state.clone();
                            inner.ctm = multiply(&state.ctm, &form_matrix);
                            self.walk(
                                Source::Form(*id),
                                &content.operations,
                                form_resources,
                                inner,
                                depth + 1,
                                seen,
                            );
                        }
                        seen.remove(id);
                    }
                }
                "BI" => {
                    self.finish_run();
                    if let Some(Object::Stream(image)) = operands.first() {
                        let size = |a: &[u8], b: &[u8]| {
                            image
                                .dict
                                .get(a)
                                .or_else(|_| image.dict.get(b))
                                .ok()
                                .and_then(number)
                                .unwrap_or(0.0)
                        };
                        let pixels = format!("{}x{}", size(b"W", b"Width"), size(b"H", b"Height"));
                        self.image(source, index, &state, pixels);
                    }
                }
                _ => {}
            }
            let shown = match op.operator.as_str() {
                "Tj" | "'" => operands.first(),
                "\"" => operands.get(2),
                "TJ" => operands.first(),
                _ => None,
            };
            let Some(shown) = shown else { continue };
            let mut text = String::new();
            match shown {
                Object::String(bytes, _) => text += &self.decode(resources, &font, bytes),
                Object::Array(parts) => {
                    for part in parts {
                        if let Object::String(bytes, _) = part {
                            text += &self.decode(resources, &font, bytes);
                        }
                    }
                }
                _ => {}
            }
            if mode == 3 || mode == 7 || text.trim().is_empty() {
                continue;
            }
            let combined = multiply(&state.ctm, &tm);
            let size = font_size.abs() * combined[2].hypot(combined[3]);
            let angle = combined[1].atan2(combined[0]).to_degrees();
            let stroked = mode == 1 || mode == 5;
            let alpha = if stroked {
                state.stroke_alpha
            } else {
                state.fill_alpha
            };
            let shade = if stroked { state.stroke } else { state.fill };
            let style = format!(
                "{}|{}|{}|{}",
                round(size, 0.5),
                round(angle, 1.0),
                alpha,
                shade
                    .map(|s| round(s, 0.05).to_string())
                    .unwrap_or_default()
            );
            let (x, y) = self.place(apply(&combined, 0.0, 0.0));
            let weight = text.chars().filter(|c| !c.is_whitespace()).count() as f64;
            self.body.push((size, weight, angle));
            if self.run.as_ref().map(|run| &run.style) != Some(&style) {
                self.finish_run();
                self.run = Some(Item {
                    kind: Kind::Text {
                        text: String::new(),
                        size,
                        shade,
                    },
                    ops: Vec::new(),
                    angle,
                    alpha,
                    x,
                    y,
                    style,
                });
            }
            if let Some(run) = self.run.as_mut() {
                run.ops.push((source, index));
                if let Kind::Text {
                    text: run_text,
                    size: run_size,
                    ..
                } = &mut run.kind
                {
                    run_text.push_str(&text);
                    *run_size = run_size.max(size);
                }
            }
        }
        self.finish_run();
    }

    fn image(&mut self, source: Source, index: usize, state: &GraphicsState, pixels: String) {
        let m = state.ctm;
        let coverage = (m[0] * m[3] - m[1] * m[2]).abs() / self.page_area();
        if !coverage.is_finite() || coverage <= 0.0 {
            return;
        }
        let (x, y) = self.place(apply(&m, 0.5, 0.5));
        self.items.push(Item {
            kind: Kind::Image { coverage, pixels },
            ops: vec![(source, index)],
            angle: m[1].atan2(m[0]).to_degrees(),
            alpha: state.fill_alpha,
            x,
            y,
            style: String::new(),
        });
    }
}

/// The page's crop box (its media box without one), as pdf.js's `page.view`.
pub(crate) fn page_view(doc: &Document, page: ObjectId) -> [f64; 4] {
    let mut node = doc.get_dictionary(page).ok();
    let mut depth = 0;
    while let Some(current) = node {
        for key in [b"CropBox".as_slice(), b"MediaBox".as_slice()] {
            if let Some(Object::Array(values)) = entry(doc, current, key)
                && let Some(values) = values
                    .iter()
                    .map(|v| resolve(doc, v).and_then(number))
                    .collect::<Option<Vec<_>>>()
                && values.len() == 4
            {
                return [values[0], values[1], values[2], values[3]];
            }
        }
        depth += 1;
        node = (depth < 32)
            .then(|| entry(doc, current, b"Parent").and_then(|p| dict(doc, p)))
            .flatten();
    }
    [0.0, 0.0, 612.0, 792.0]
}

pub(crate) fn page_resources(doc: &Document, page: ObjectId) -> Dictionary {
    let (direct, ids) = doc.get_page_resources(page).unwrap_or((None, Vec::new()));
    if let Some(direct) = direct {
        return direct.clone();
    }
    ids.first()
        .and_then(|id| doc.get_dictionary(*id).ok())
        .cloned()
        .unwrap_or_default()
}

/// Walks one page's operators once (forms included) and returns every text
/// run and image it paints, with the operators that paint them.
#[cfg(test)]
pub fn scan_page(doc: &Document, page: ObjectId, layers: &HashSet<ObjectId>) -> PageScan {
    scan_page_with(doc, page, layers, &FormCache::default())
}

/// Decoded form XObjects of one document, by object id: a form many pages
/// share (a stamp drawn as a form) is decoded once per document.
pub type FormCache = RefCell<HashMap<ObjectId, Option<Rc<Content>>>>;

/// `scan_page` with the document's decoded forms shared across pages.
pub fn scan_page_with(
    doc: &Document,
    page: ObjectId,
    layers: &HashSet<ObjectId>,
    forms: &FormCache,
) -> PageScan {
    let Ok(content) = Content::decode(&doc.get_page_content(page)) else {
        return PageScan::default();
    };
    let resources = page_resources(doc, page);
    let mut walker = Walker {
        doc,
        layers,
        forms,
        view: page_view(doc, page),
        items: Vec::new(),
        body: Vec::new(),
        layer_ops: Vec::new(),
        run: None,
    };
    let state = GraphicsState {
        ctm: IDENTITY,
        fill_alpha: 1.0,
        stroke_alpha: 1.0,
        fill: None,
        stroke: None,
    };
    walker.walk(
        Source::Page(page),
        &content.operations,
        &resources,
        state,
        0,
        &mut HashSet::new(),
    );
    let mut upright: Vec<(f64, f64)> = walker
        .body
        .iter()
        .filter(|(_, _, angle)| axis_deviation(*angle) < 5.0)
        .map(|(size, weight, _)| (*size, *weight))
        .collect();
    PageScan {
        items: walker.items,
        body_glyphs: upright.iter().map(|e| e.1).sum(),
        body_size: weighted_median(&mut upright),
        layer_ops: walker.layer_ops,
    }
}

/// Where the same item recurs: rounded to a tenth of the page so a small
/// drift between pages still matches.
pub fn signature(item: &Item) -> String {
    let place = format!("{:.1},{:.1}", round(item.x, 0.1), round(item.y, 0.1));
    match &item.kind {
        Kind::Text { text, size, .. } => {
            let squashed: String = text.chars().filter(|c| !c.is_whitespace()).collect();
            format!(
                "t|{squashed}|{}|{}|{place}",
                round(*size, 1.0),
                round(item.angle, 5.0)
            )
        }
        Kind::Image { coverage, pixels } => {
            format!("i|{pixels}|{:.2}|{place}", round(*coverage, 0.05))
        }
    }
}

/// What recurs across a sample of pages, and the typical body size.
pub struct Model {
    pub repeated: HashSet<String>,
    pub body_size: f64,
}

pub fn build_model(pages: &[PageScan]) -> Model {
    let mut counts: HashMap<String, usize> = HashMap::new();
    for page in pages {
        let signatures: HashSet<String> = page.items.iter().map(signature).collect();
        for key in signatures {
            *counts.entry(key).or_default() += 1;
        }
    }
    let needed = rules::REPEATED_PAGES.max(pages.len().div_ceil(2));
    let mut sized: Vec<(f64, f64)> = pages
        .iter()
        .filter(|page| page.body_glyphs >= rules::MIN_BODY_GLYPHS)
        .map(|page| (page.body_size, page.body_glyphs))
        .collect();
    let body = weighted_median(&mut sized);
    Model {
        repeated: counts
            .into_iter()
            .filter(|(_, n)| *n >= needed)
            .map(|(key, _)| key)
            .collect(),
        body_size: if body > 0.0 {
            body
        } else {
            rules::FALLBACK_BODY_SIZE
        },
    }
}

/// Why an item reads as a watermark; empty when it is ordinary content.
pub fn traits(item: &Item, page: &PageScan, model: &Model) -> Vec<&'static str> {
    let body = if page.body_glyphs >= rules::MIN_BODY_GLYPHS {
        page.body_size
    } else {
        model.body_size
    };
    let mut found = Vec::new();
    if is_diagonal(item.angle) {
        found.push("diagonal");
    }
    if item.alpha <= rules::TRANSLUCENT {
        found.push("translucent");
    }
    if let Kind::Text {
        shade: Some(shade), ..
    } = item.kind
        && shade >= rules::PALE
    {
        found.push("pale");
    }
    if model.repeated.contains(&signature(item)) {
        found.push("repeated");
    }
    match &item.kind {
        Kind::Image { coverage, .. } => {
            if *coverage < rules::MIN_IMAGE_COVERAGE {
                return Vec::new();
            }
            if *coverage < rules::MAX_IMAGE_COVERAGE || found.contains(&"translucent") {
                found
            } else {
                Vec::new()
            }
        }
        Kind::Text { size, .. } => {
            if *size >= rules::MIN_TEXT_SIZE.max(body * rules::TEXT_RATIO) {
                found
            } else if found.contains(&"diagonal")
                && found.contains(&"translucent")
                && *size >= body * 1.5
            {
                found
            } else {
                Vec::new()
            }
        }
    }
}

/// Up to ten pages spread evenly over `count`, one-based, as Electron samples.
pub fn sample_pages(count: usize) -> Vec<usize> {
    if count <= rules::SAMPLE_PAGES {
        return (1..=count).collect();
    }
    let picked: BTreeSet<usize> = (0..rules::SAMPLE_PAGES)
        .map(|i| {
            (1.0 + (i as f64 * (count - 1) as f64) / (rules::SAMPLE_PAGES - 1) as f64).round()
                as usize
        })
        .collect();
    picked.into_iter().collect()
}

/// The operators that paint watermarks on each page of `doc`, by content
/// stream.
#[cfg(test)]
pub fn watermark_operations(doc: &Document) -> BTreeMap<Source, BTreeSet<usize>> {
    analyse(doc).skip
}

/// What `analyse` finds in a document.
#[derive(Debug, Default)]
pub struct Analysis {
    /// The operators to take out, by content stream: a shared form's
    /// stream is listed (and later rewritten) once for the whole document.
    pub skip: BTreeMap<Source, BTreeSet<usize>>,
    /// The text of the watermark runs on each page (zero-based), as
    /// Electron's `hiddenTextMatcher` collects them.
    pub texts: BTreeMap<u32, Vec<String>>,
}

/// The watermark operators of every page, and the text they paint.
pub fn analyse(doc: &Document) -> Analysis {
    let pages = doc.get_pages();
    let layers = watermark_layers(doc);
    let forms = FormCache::default();
    let ids: Vec<ObjectId> = pages.values().copied().collect();
    let samples: Vec<PageScan> = sample_pages(ids.len())
        .into_iter()
        .map(|n| scan_page_with(doc, ids[n - 1], &layers, &forms))
        .collect();
    let model = build_model(&samples);
    let mut found = Analysis::default();
    for (index, id) in ids.into_iter().enumerate() {
        let page = scan_page_with(doc, id, &layers, &forms);
        let items: Vec<&Item> = page
            .items
            .iter()
            .filter(|item| !traits(item, &page, &model).is_empty())
            .collect();
        let texts: Vec<String> = items
            .iter()
            .filter_map(|item| match &item.kind {
                Kind::Text { text, .. } if !text.trim().is_empty() => Some(text.clone()),
                _ => None,
            })
            .collect();
        if !texts.is_empty() {
            found.texts.insert(index as u32, texts);
        }
        let marked = items.iter().flat_map(|item| item.ops.iter().copied());
        for (source, op) in marked.chain(page.layer_ops.iter().copied()) {
            found.skip.entry(source).or_default().insert(op);
        }
    }
    found
}

/// `doc` without the operators in `skip`; false when there was nothing to
/// remove or a stream could not be rewritten.
pub fn remove_operations(
    doc: &mut Document,
    skip: &BTreeMap<Source, BTreeSet<usize>>,
) -> Result<bool, String> {
    let mut changed = false;
    for (source, ops) in skip {
        if ops.is_empty() {
            continue;
        }
        let data = match source {
            Source::Page(id) => doc.get_page_content(*id),
            Source::Form(id) => {
                let stream = doc
                    .get_object(*id)
                    .and_then(Object::as_stream)
                    .map_err(|e| e.to_string())?;
                stream
                    .decompressed_content()
                    .unwrap_or_else(|_| stream.content.clone())
            }
        };
        let mut content = Content::decode(&data).map_err(|e| e.to_string())?;
        let mut index = 0;
        content.operations.retain(|_| {
            let keep = !ops.contains(&index);
            index += 1;
            keep
        });
        let encoded = content.encode().map_err(|e| e.to_string())?;
        match source {
            Source::Page(id) => doc
                .change_page_content(*id, encoded)
                .map_err(|e| e.to_string())?,
            Source::Form(id) => doc
                .get_object_mut(*id)
                .and_then(Object::as_stream_mut)
                .map_err(|e| e.to_string())?
                .set_plain_content(encoded),
        }
        changed = true;
    }
    Ok(changed)
}

/// The bytes of `data` without its watermarks, or `None` when it has none
/// or cannot be read.
#[cfg(test)]
pub fn clean_bytes(data: &[u8]) -> Option<Vec<u8>> {
    clean(data).map(|(bytes, _)| bytes)
}

/// `clean_bytes` with the watermark text of each page.
pub fn clean(data: &[u8]) -> Option<(Vec<u8>, BTreeMap<u32, Vec<String>>)> {
    let mut doc = Document::load_mem(data).ok()?;
    let found = analyse(&doc);
    if !remove_operations(&mut doc, &found.skip).ok()? {
        return None;
    }
    let mut out = Vec::new();
    doc.save_to(&mut out).ok()?;
    Some((out, found.texts))
}

static ENABLED: AtomicBool = AtomicBool::new(false);
static CLEAN: Mutex<Option<HashMap<String, Cleaned>>> = Mutex::new(None);

/// A document's cleaned copy (`None` when it has no watermark) and the
/// watermark text of its pages.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Cleaned {
    pub copy: Option<String>,
    pub texts: BTreeMap<u32, Vec<String>>,
}

impl Cleaned {
    /// The marker file's text: the copy's id or `none`, then one
    /// `page<TAB>text` line per watermark run.
    fn encode(&self) -> String {
        let mut out = self.copy.as_deref().unwrap_or("none").to_owned();
        for (page, texts) in &self.texts {
            for text in texts {
                let flat: String = text
                    .chars()
                    .map(|c| if c.is_control() { ' ' } else { c })
                    .collect();
                out += &format!("\n{page}\t{flat}");
            }
        }
        out
    }

    fn decode(text: &str) -> Option<Cleaned> {
        let mut lines = text.lines();
        let first = lines.next()?.trim();
        let copy = (first != "none").then(|| first.to_owned());
        let mut texts: BTreeMap<u32, Vec<String>> = BTreeMap::new();
        for line in lines {
            if let Some((page, text)) = line.split_once('\t')
                && let Ok(page) = page.parse()
            {
                texts.entry(page).or_default().push(text.to_owned());
            }
        }
        Some(Cleaned { copy, texts })
    }
}

fn marker(id: &str) -> Result<std::path::PathBuf, String> {
    Ok(crate::store::page_path(id, 0, 1)?.with_file_name("watermark-clean.txt"))
}

/// The cleaned copy a document has on disk, if any: the launch sweep keeps
/// it while it keeps the document, and discarding the document discards it.
pub fn remembered_copy(id: &str) -> Option<String> {
    let text = std::fs::read_to_string(marker(id).ok()?).ok()?;
    Cleaned::decode(&text)?.copy
}

/// Forgets what is known of `id` in memory (it was discarded).
pub fn forget(id: &str) {
    if let Some(map) = CLEAN
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .as_mut()
    {
        map.remove(id);
    }
}

/// Turns serving cleaned pages on or off.
pub fn set_enabled(enabled: bool) {
    ENABLED.store(enabled, Ordering::SeqCst);
}

pub fn enabled() -> bool {
    ENABLED.load(Ordering::SeqCst)
}

/// The library document whose pages are drawn for `id`: `id` itself while
/// removal is off or it has no watermark, else its cleaned copy (made once,
/// then remembered beside its page renders across launches).
pub fn source_id(id: &str) -> Result<String, String> {
    if !enabled() {
        return Ok(id.to_owned());
    }
    Ok(cleaned(id)?.copy.unwrap_or_else(|| id.to_owned()))
}

/// The watermark text runs of page `index` (zero-based) while removal is
/// on; none while it is off.
pub fn texts(id: &str, index: u32) -> Result<Vec<String>, String> {
    if !enabled() {
        return Ok(Vec::new());
    }
    Ok(cleaned(id)?.texts.remove(&index).unwrap_or_default())
}

/// What removal makes of `id`: analysed and cleaned once, then read from
/// memory or from the marker beside its page renders.
fn cleaned(id: &str) -> Result<Cleaned, String> {
    let mut cache = CLEAN
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let map = cache.get_or_insert_with(HashMap::new);
    if let Some(known) = map.get(id) {
        return Ok(known.clone());
    }
    let marker = marker(id)?;
    let remembered = std::fs::read_to_string(&marker)
        .ok()
        .and_then(|text| Cleaned::decode(&text));
    let clean = match remembered {
        Some(known)
            if known.copy.as_deref().is_none_or(|copy| {
                crate::store::document_path(copy).is_ok_and(|path| path.exists())
            }) =>
        {
            known
        }
        _ => {
            let data = std::fs::read(crate::store::document_path(id)?)
                .map_err(|_| format!("Unknown document id {id:?}."))?;
            let made = match clean(&data) {
                Some((bytes, texts)) => Cleaned {
                    copy: Some(crate::import_translated(&bytes)?.id),
                    texts,
                },
                None => Cleaned::default(),
            };
            let _ = crate::store::write_atomically(&marker, made.encode().as_bytes());
            made
        }
    };
    map.insert(id.to_owned(), clean.clone());
    Ok(clean)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pdf(pages: &[&str]) -> Vec<u8> {
        let mut objects: Vec<String> = vec![String::new(); 5 + pages.len() * 2];
        let ids: Vec<String> = (0..pages.len())
            .map(|i| format!("{} 0 R", 5 + i * 2))
            .collect();
        objects[1] = "<< /Type /Catalog /Pages 2 0 R >>".into();
        objects[2] = format!(
            "<< /Type /Pages /Kids [{}] /Count {} >>",
            ids.join(" "),
            pages.len()
        );
        objects[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>".into();
        objects[4] = "<< /GS1 << /ca 0.3 >> >>".into();
        for (i, content) in pages.iter().enumerate() {
            objects[5 + i * 2] = format!(
                "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> /ExtGState 4 0 R >> /Contents {} 0 R >>",
                6 + i * 2
            );
            objects[6 + i * 2] = format!(
                "<< /Length {} >>\nstream\n{content}\nendstream",
                content.len()
            );
        }
        let mut out = String::from("%PDF-1.4\n");
        let mut offsets = Vec::new();
        for (id, object) in objects.iter().enumerate().skip(1) {
            offsets.push(out.len());
            out += &format!("{id} 0 obj\n{object}\nendobj\n");
        }
        let xref = out.len();
        out += &format!("xref\n0 {}\n0000000000 65535 f \n", objects.len());
        for offset in offsets {
            out += &format!("{offset:010} 00000 n \n");
        }
        out += &format!(
            "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n",
            objects.len()
        );
        out.into_bytes()
    }

    const BODY: &str = "BT /F1 10 Tf 72 700 Td (Synthetic control methods compare a treated unit with a weighted donor pool) Tj ET";
    const STAMP: &str =
        "q /GS1 gs BT /F1 60 Tf 0.7071 0.7071 -0.7071 0.7071 150 250 Tm (CONFIDENTIAL) Tj ET Q";
    const TITLE: &str = "BT /F1 30 Tf 72 740 Td (A Large Title) Tj ET";

    #[test]
    fn finds_a_diagonal_translucent_stamp_and_keeps_titles() {
        let data = pdf(&[
            &format!("{TITLE}\n{BODY}\n{STAMP}"),
            &format!("{BODY}\n{STAMP}"),
        ]);
        let doc = Document::load_mem(&data).unwrap();
        let skip = watermark_operations(&doc);
        let pages: Vec<ObjectId> = doc.get_pages().values().copied().collect();
        let first = &skip[&Source::Page(pages[0])];
        let scan = scan_page(&doc, pages[0], &HashSet::new());
        let texts: Vec<String> = scan
            .items
            .iter()
            .filter_map(|item| match &item.kind {
                Kind::Text { text, .. } if item.ops.iter().all(|op| first.contains(&op.1)) => {
                    Some(text.clone())
                }
                _ => None,
            })
            .collect();
        assert_eq!(texts, vec!["CONFIDENTIAL".to_owned()]);
    }

    #[test]
    fn cleaned_copy_has_no_stamp_and_plain_pages_need_none() {
        let data = pdf(&[&format!("{BODY}\n{STAMP}")]);
        let clean = clean_bytes(&data).expect("a cleaned copy");
        let doc = Document::load_mem(&clean).unwrap();
        let page = *doc.get_pages().values().next().unwrap();
        let content = String::from_utf8_lossy(&doc.get_page_content(page)).into_owned();
        assert!(!content.contains("CONFIDENTIAL"));
        assert!(content.contains("Synthetic control"));
        assert!(clean_bytes(&pdf(&[BODY, TITLE])).is_none());
    }

    #[test]
    fn samples_ten_pages_evenly() {
        assert_eq!(sample_pages(3), vec![1, 2, 3]);
    }

    /// Three pages that draw one shared form holding the stamp.
    fn shared_form_pdf() -> Vec<u8> {
        use lopdf::{Stream, dictionary};
        let mut doc = Document::with_version("1.5");
        let pages_id = doc.new_object_id();
        let font = doc.add_object(dictionary! {
            "Type" => "Font", "Subtype" => "Type1", "BaseFont" => "Helvetica",
        });
        let gs = doc.add_object(dictionary! { "GS1" => dictionary! { "ca" => 0.3 } });
        let form = doc.add_object(Stream::new(
            dictionary! {
                "Type" => "XObject", "Subtype" => "Form", "BBox" => vec![0.into(), 0.into(), 612.into(), 792.into()],
                "Resources" => dictionary! { "Font" => dictionary! { "F1" => font }, "ExtGState" => gs },
            },
            STAMP.as_bytes().to_vec(),
        ));
        let mut kids = Vec::new();
        for _ in 0..3 {
            let content = doc.add_object(Stream::new(
                dictionary! {},
                format!("{BODY}\nq /Fm1 Do Q").into_bytes(),
            ));
            kids.push(Object::Reference(doc.add_object(dictionary! {
                "Type" => "Page", "Parent" => pages_id, "MediaBox" => vec![0.into(), 0.into(), 612.into(), 792.into()],
                "Contents" => content,
                "Resources" => dictionary! {
                    "Font" => dictionary! { "F1" => font },
                    "XObject" => dictionary! { "Fm1" => form },
                },
            })));
        }
        doc.objects.insert(
            pages_id,
            Object::Dictionary(dictionary! { "Type" => "Pages", "Kids" => kids, "Count" => 3 }),
        );
        let catalog = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages_id });
        doc.trailer.set("Root", catalog);
        let mut out = Vec::new();
        doc.save_to(&mut out).unwrap();
        out
    }

    #[test]
    fn a_shared_form_is_decoded_and_cleaned_once_per_document() {
        let doc = Document::load_mem(&shared_form_pdf()).unwrap();
        let forms = FormCache::default();
        let pages: Vec<ObjectId> = doc.get_pages().values().copied().collect();
        for page in &pages {
            let scan = scan_page_with(&doc, *page, &HashSet::new(), &forms);
            assert!(scan.items.iter().any(
                |item| matches!(&item.kind, Kind::Text { text, .. } if text == "CONFIDENTIAL")
            ));
        }
        assert_eq!(forms.borrow().len(), 1);
        let found = analyse(&doc);
        assert_eq!(found.skip.len(), 1);
        assert!(matches!(found.skip.keys().next(), Some(Source::Form(_))));
        assert_eq!(
            found.texts,
            (0..3)
                .map(|page| (page, vec!["CONFIDENTIAL".to_owned()]))
                .collect()
        );
        let (clean, _) = clean(&shared_form_pdf()).expect("a cleaned copy");
        let clean = Document::load_mem(&clean).unwrap();
        for page in clean.get_pages().values() {
            let scan = scan_page(&clean, *page, &HashSet::new());
            assert!(scan.items.iter().all(
                |item| !matches!(&item.kind, Kind::Text { text, .. } if text == "CONFIDENTIAL")
            ));
            assert!(scan.items.iter().any(
                |item| matches!(&item.kind, Kind::Text { text, .. } if text.contains("Synthetic"))
            ));
        }
    }

    #[test]
    fn the_marker_keeps_the_copy_and_the_texts() {
        let cleaned = Cleaned {
            copy: Some("0123456789abcdef".into()),
            texts: [
                (0, vec!["DRAFT".into()]),
                (4, vec!["A\tB".into(), "C".into()]),
            ]
            .into(),
        };
        let back = Cleaned::decode(&cleaned.encode()).unwrap();
        assert_eq!(back.copy, cleaned.copy);
        assert_eq!(back.texts[&4], vec!["A B".to_owned(), "C".to_owned()]);
        assert_eq!(Cleaned::decode("none").unwrap(), Cleaned::default());
        assert_eq!(
            Cleaned::decode("0123456789abcdef").unwrap().copy.as_deref(),
            Some("0123456789abcdef")
        );
    }

    #[test]
    fn samples_ten_pages_of_long_documents_evenly() {
        assert_eq!(
            sample_pages(100),
            vec![1, 12, 23, 34, 45, 56, 67, 78, 89, 100]
        );
    }
}
