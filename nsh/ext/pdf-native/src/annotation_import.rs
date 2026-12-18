//! Annotations a PDF brings with it, as Electron's `annotation-import.mjs` reads them, and the
//! managed annotations Electron's `embedAnnotationDocument` writes back.
//!
//! A PDF opened in the app may carry other readers' `/Highlight` and `/Text` annotations and the
//! ones PDFMathReader wrote (`/NM` starting `PDFMathReader:`, the annotation as JSON under
//! `/PDFMathReader`). Both become the app's annotations: the native ones under the id
//! `native:<object> <generation> R`, the managed ones with their own ids. The copy the app keeps
//! leaves both out (`stripped`), as Electron shows its prepared bytes, so readers that draw
//! annotations do not draw them a second time. A device's transfer quick links come along as the
//! JSON list they were sent as (pages from 1).

use lopdf::{Dictionary, Document, Object, ObjectId, StringFormat};
use serde_json::{Map, Value, json};

const MANAGED_PREFIX: &str = "PDFMathReader:";
const TRANSFER_KEY: &[u8] = b"PDFMathReaderTransfer";
const TRANSFER_MARKER_KEY: &[u8] = b"PDFMathReaderTransferMetadata";
const TRANSFER_MARKER: &str = "PDFMathReaderTransferMetadata:v1";
const MAX_TRANSFER_BYTES: usize = 4 * 1024 * 1024;

/// What a PDF brings: annotations as the app keeps them (pages from 0), the references of the
/// native ones, the transfer quick links, and the bytes without either kind of annotation when
/// it had any.
#[derive(Default)]
pub struct Imported {
    pub annotations: Vec<Value>,
    pub native_refs: Vec<String>,
    pub transfer_quick_links: Option<String>,
    pub stripped: Option<Vec<u8>>,
}

/// PDFDocEncoding's characters at 0x80 to 0xA0 that differ from Latin-1.
const PDF_DOC: [u32; 33] = [
    0x2022, 0x2020, 0x2021, 0x2026, 0x2014, 0x2013, 0x0192, 0x2044, 0x2039, 0x203A, 0x2212, 0x2030,
    0x201E, 0x201C, 0x201D, 0x2018, 0x2019, 0x201A, 0x2122, 0xFB01, 0xFB02, 0x0141, 0x0152, 0x0160,
    0x0178, 0x017D, 0x0131, 0x0142, 0x0153, 0x0161, 0x017E, 0xFFFD, 0x20AC,
];

/// A PDF text string: UTF-16 with its byte order mark, UTF-8 with its mark, else PDFDocEncoding.
fn decode(bytes: &[u8]) -> String {
    if let Some(rest) = bytes.strip_prefix(&[0xFE, 0xFF]) {
        let units: Vec<u16> = rest
            .chunks_exact(2)
            .map(|pair| u16::from_be_bytes([pair[0], pair[1]]))
            .collect();
        return String::from_utf16_lossy(&units);
    }
    if let Some(rest) = bytes.strip_prefix(&[0xFF, 0xFE]) {
        let units: Vec<u16> = rest
            .chunks_exact(2)
            .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
            .collect();
        return String::from_utf16_lossy(&units);
    }
    if let Some(rest) = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]) {
        return String::from_utf8_lossy(rest).into_owned();
    }
    bytes
        .iter()
        .map(|&byte| match byte {
            0x80..=0xA0 => char::from_u32(PDF_DOC[(byte - 0x80) as usize]).unwrap_or('\u{FFFD}'),
            _ => byte as char,
        })
        .collect()
}

/// A text string as `PDFHexString.fromText` writes it: UTF-16BE with its mark.
fn encode(text: &str) -> Object {
    let mut bytes = vec![0xFE, 0xFF];
    for unit in text.encode_utf16() {
        bytes.extend_from_slice(&unit.to_be_bytes());
    }
    Object::String(bytes, StringFormat::Hexadecimal)
}

fn resolve<'a>(document: &'a Document, object: &'a Object) -> Option<&'a Object> {
    let mut current = object;
    for _ in 0..32 {
        match current {
            Object::Reference(id) => current = document.get_object(*id).ok()?,
            other => return Some(other),
        }
    }
    None
}

fn text(document: &Document, dict: &Dictionary, key: &[u8]) -> String {
    match dict
        .get(key)
        .ok()
        .and_then(|value| resolve(document, value))
    {
        Some(Object::String(bytes, _)) => decode(bytes),
        _ => String::new(),
    }
}

fn numbers(document: &Document, dict: &Dictionary, key: &[u8]) -> Vec<f64> {
    match dict
        .get(key)
        .ok()
        .and_then(|value| resolve(document, value))
    {
        Some(Object::Array(items)) => items
            .iter()
            .filter_map(|item| resolve(document, item)?.as_float_f64().ok())
            .collect(),
        _ => Vec::new(),
    }
}

fn name<'a>(document: &'a Document, dict: &'a Dictionary, key: &[u8]) -> Option<&'a [u8]> {
    match dict
        .get(key)
        .ok()
        .and_then(|value| resolve(document, value))
    {
        Some(Object::Name(name)) => Some(name),
        _ => None,
    }
}

/// A page's crop box (else its media box) and rotation, inherited as pdf-lib reads them, and its
/// size as shown.
struct Geometry {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    rotation: i64,
}

impl Geometry {
    fn of(document: &Document, page: ObjectId) -> Geometry {
        let inherited = |key: &[u8]| -> Option<&Object> {
            let mut node = Some(page);
            for _ in 0..64 {
                let dict = document.get_dictionary(node?).ok()?;
                if let Ok(value) = dict.get(key) {
                    return resolve(document, value);
                }
                node = dict.get(b"Parent").and_then(Object::as_reference).ok();
            }
            None
        };
        let rectangle = |key: &[u8]| -> Option<[f64; 4]> {
            let Object::Array(items) = inherited(key)? else {
                return None;
            };
            let values: Vec<f64> = items
                .iter()
                .filter_map(|item| resolve(document, item)?.as_float_f64().ok())
                .collect();
            (values.len() == 4).then(|| [values[0], values[1], values[2], values[3]])
        };
        let [x1, y1, x2, y2] = rectangle(b"CropBox")
            .or_else(|| rectangle(b"MediaBox"))
            .unwrap_or([0.0, 0.0, 612.0, 792.0]);
        let rotation = inherited(b"Rotate")
            .and_then(|value| value.as_float_f64().ok())
            .map(|angle| (angle as i64).rem_euclid(360))
            .unwrap_or(0);
        Geometry {
            x: x1.min(x2),
            y: y1.min(y2),
            width: (x2 - x1).abs(),
            height: (y2 - y1).abs(),
            rotation,
        }
    }

    fn shown(&self) -> (f64, f64) {
        if self.rotation % 180 != 0 {
            (self.height, self.width)
        } else {
            (self.width, self.height)
        }
    }

    /// A PDF point in page points from the shown page's top left (Electron's `viewport`).
    fn viewport(&self, x: f64, y: f64) -> (f64, f64) {
        match self.rotation {
            90 => (y - self.y, x - self.x),
            180 => (self.x + self.width - x, y - self.y),
            270 => (self.y + self.height - y, self.x + self.width - x),
            _ => (x - self.x, self.y + self.height - y),
        }
    }

    /// A point from the shown page's top left in PDF points (Electron's `viewportPointToPDF`).
    fn pdf(&self, x: f64, y: f64) -> (f64, f64) {
        match self.rotation {
            90 => (self.x + y, self.y + x),
            180 => (self.x + self.width - x, self.y + y),
            270 => (self.x + self.width - y, self.y + self.height - x),
            _ => (self.x + x, self.y + self.height - y),
        }
    }

    /// The box around `points` on the shown page, cut to it; `None` when nothing is left.
    fn bounds(&self, points: &[(f64, f64)]) -> Option<Value> {
        let (width, height) = self.shown();
        let converted: Vec<_> = points.iter().map(|&(x, y)| self.viewport(x, y)).collect();
        let min = |values: &mut dyn Iterator<Item = f64>| values.fold(f64::INFINITY, f64::min);
        let max = |values: &mut dyn Iterator<Item = f64>| values.fold(f64::NEG_INFINITY, f64::max);
        let x = min(&mut converted.iter().map(|point| point.0)).max(0.0);
        let y = min(&mut converted.iter().map(|point| point.1)).max(0.0);
        let right = max(&mut converted.iter().map(|point| point.0)).min(width);
        let bottom = max(&mut converted.iter().map(|point| point.1)).min(height);
        (right > x && bottom > y).then(|| rect_value(x, y, right - x, bottom - y))
    }
}

fn rect_value(x: f64, y: f64, width: f64, height: f64) -> Value {
    json!({ "x": x, "y": y, "width": width, "height": height })
}

/// Days since 1970-01-01 of a proleptic Gregorian date, and the reverse (Howard Hinnant's).
fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let year = if month <= 2 { year - 1 } else { year };
    let era = year.div_euclid(400);
    let of_era = year - era * 400;
    let of_year = (153 * ((month + 9) % 12) + 2) / 5 + day - 1;
    let of_cycle = of_era * 365 + of_era / 4 - of_era / 100 + of_year;
    era * 146_097 + of_cycle - 719_468
}

fn civil_from_days(days: i64) -> (i64, i64, i64) {
    let days = days + 719_468;
    let era = days.div_euclid(146_097);
    let of_era = days - era * 146_097;
    let year_of_era = (of_era - of_era / 1460 + of_era / 36_524 - of_era / 146_096) / 365;
    let of_year = of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_index = (5 * of_year + 2) / 153;
    let day = of_year - (153 * month_index + 2) / 5 + 1;
    let month = if month_index < 10 {
        month_index + 3
    } else {
        month_index - 9
    };
    let year = year_of_era + era * 400 + i64::from(month <= 2);
    (year, month, day)
}

fn iso(seconds: i64, millis: i64) -> String {
    let (year, month, day) = civil_from_days(seconds.div_euclid(86_400));
    let time = seconds.rem_euclid(86_400);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{millis:03}Z",
        time / 3600,
        time % 3600 / 60,
        time % 60
    )
}

/// Electron's `date`: the fields of a PDF date as UTC, its time zone left aside, else now.
fn date(value: &str) -> String {
    let digits = value.strip_prefix("D:").map(|rest| {
        rest.bytes()
            .take_while(u8::is_ascii_digit)
            .map(|byte| i64::from(byte - b'0'))
            .collect::<Vec<_>>()
    });
    let field = |digits: &[i64], start: usize, fallback: i64| -> i64 {
        if digits.len() >= start + 2 {
            digits[start] * 10 + digits[start + 1]
        } else {
            fallback
        }
    };
    match digits {
        Some(digits) if digits.len() >= 4 => {
            let year = digits[..4].iter().fold(0, |sum, digit| sum * 10 + digit);
            let month = field(&digits, 4, 1).clamp(1, 12);
            let day = field(&digits, 6, 1);
            let seconds = (days_from_civil(year, month, 1) + day - 1) * 86_400
                + field(&digits, 8, 0) * 3600
                + field(&digits, 10, 0) * 60
                + field(&digits, 12, 0);
            iso(seconds, 0)
        }
        _ => {
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default();
            iso(now.as_secs() as i64, i64::from(now.subsec_millis()))
        }
    }
}

/// A PDF date as `PDFString.fromDate` writes an ISO 8601 time.
fn pdf_date(value: &str) -> String {
    let digits: String = value
        .chars()
        .filter(char::is_ascii_digit)
        .take(14)
        .collect();
    if digits.len() == 14 {
        format!("D:{digits}Z")
    } else {
        "D:19700101000000Z".into()
    }
}

fn hex_color(components: &[f64]) -> String {
    let rgb: Vec<f64> = match components.len() {
        3 => components.to_vec(),
        1 => vec![components[0]; 3],
        4 => components[..3]
            .iter()
            .map(|value| (1.0 - value) * (1.0 - components[3]))
            .collect(),
        _ => vec![1.0, 0.95, 0.42],
    };
    let channels: String = rgb
        .iter()
        .map(|value| format!("{:02x}", (value.clamp(0.0, 1.0) * 255.0).round() as u8))
        .collect();
    format!("#{channels}")
}

/// The annotation references of each page, in page order: the page, its `/Annots` entries.
fn page_annotations(document: &Document) -> Vec<(ObjectId, Vec<Object>)> {
    document
        .get_pages()
        .into_values()
        .map(|page| {
            let items = document
                .get_dictionary(page)
                .ok()
                .and_then(|dict| dict.get(b"Annots").ok())
                .and_then(|value| resolve(document, value))
                .and_then(|value| value.as_array().ok())
                .cloned()
                .unwrap_or_default();
            (page, items)
        })
        .collect()
}

fn entry_dict<'a>(document: &'a Document, entry: &'a Object) -> Option<&'a Dictionary> {
    resolve(document, entry)?.as_dict().ok()
}

fn managed(document: &Document, dict: &Dictionary) -> bool {
    text(document, dict, b"NM").starts_with(MANAGED_PREFIX)
}

/// Electron's `transferText`: the document information's value, else the one every marked
/// annotation carries.
fn transfer_text(document: &Document) -> Option<String> {
    let info = document
        .trailer
        .get(b"Info")
        .ok()
        .and_then(|value| resolve(document, value))
        .and_then(|value| value.as_dict().ok());
    if let Some(info) = info
        && let Some(Object::String(bytes, _)) = info
            .get(TRANSFER_KEY)
            .ok()
            .and_then(|v| resolve(document, v))
    {
        return Some(decode(bytes));
    }
    let mut values = Vec::new();
    for (_, entries) in page_annotations(document) {
        for entry in &entries {
            let Some(dict) = entry_dict(document, entry) else {
                continue;
            };
            if text(document, dict, TRANSFER_MARKER_KEY) != TRANSFER_MARKER {
                continue;
            }
            let value = text(document, dict, TRANSFER_KEY);
            if !value.is_empty() {
                values.push(value);
            }
        }
    }
    let first = values.first()?.clone();
    values.iter().all(|value| *value == first).then_some(first)
}

/// Electron's `transferQuickLinks`: version 1's list, when every link lands on a page.
fn transfer_quick_links(document: &Document, pages: usize) -> Option<String> {
    let value = transfer_text(document)?;
    if value.len() > MAX_TRANSFER_BYTES {
        return None;
    }
    let payload: Value = serde_json::from_str(&value).ok()?;
    if payload.get("version")?.as_i64()? != 1 {
        return None;
    }
    let links = payload.get("quickLinks")?.as_array()?;
    let fits = |link: &Value, side: &str| {
        link.get(side)
            .and_then(|anchor| anchor.get("page"))
            .and_then(Value::as_i64)
            .is_some_and(|page| page >= 1 && page as usize <= pages)
    };
    if !links
        .iter()
        .all(|link| fits(link, "origin") && fits(link, "result"))
    {
        return None;
    }
    serde_json::to_string(links).ok()
}

/// A managed annotation's JSON (Electron's, pages from 1) as the app keeps it.
fn managed_annotation(json: &str, pages: usize) -> Option<Value> {
    let mut value: Value = serde_json::from_str(json).ok()?;
    let object = value.as_object_mut()?;
    object.get("id")?.as_str().filter(|id| !id.is_empty())?;
    let kind = object.get("kind")?.as_str()?;
    if kind != "highlight" && kind != "comment" {
        return None;
    }
    let page = object.get("page")?.as_i64()?;
    if page < 1 || page as usize > pages {
        return None;
    }
    if object.get("rects")?.as_array()?.is_empty() {
        return None;
    }
    object.insert("page".into(), json!(page - 1));
    object.remove("nativeRef");
    Some(value)
}

/// Reads what `data` brings. A PDF that cannot be read, or is encrypted, brings nothing.
pub fn import(data: &[u8]) -> Imported {
    let Ok(mut document) = Document::load_mem(data) else {
        return Imported::default();
    };
    if document.is_encrypted() || document.trailer.get(b"Encrypt").is_ok() {
        return Imported::default();
    }
    let pages = page_annotations(&document);
    let mut imported = Imported {
        transfer_quick_links: transfer_quick_links(&document, pages.len()),
        ..Imported::default()
    };
    let mut dropped: Vec<(ObjectId, Vec<usize>)> = Vec::new();
    let mut replaced = Vec::new();
    for (index, (page, entries)) in pages.iter().enumerate() {
        let geometry = Geometry::of(&document, *page);
        let mut drop = Vec::new();
        for (position, entry) in entries.iter().enumerate() {
            let Some(dict) = entry_dict(&document, entry) else {
                continue;
            };
            if managed(&document, dict) {
                drop.push(position);
                if let Some(annotation) =
                    managed_annotation(&text(&document, dict, b"PDFMathReader"), pages.len())
                {
                    imported.annotations.push(annotation);
                }
                continue;
            }
            let kind = match name(&document, dict, b"Subtype") {
                Some(b"Highlight") => "highlight",
                Some(b"Text") => "comment",
                _ => continue,
            };
            let rect = numbers(&document, dict, b"Rect");
            if rect.len() != 4 {
                continue;
            }
            let Some(source_rect) = geometry.bounds(&[(rect[0], rect[1]), (rect[2], rect[3])])
            else {
                continue;
            };
            let quads = if kind == "highlight" {
                numbers(&document, dict, b"QuadPoints")
            } else {
                Vec::new()
            };
            let mut rects: Vec<Value> = quads
                .chunks_exact(8)
                .filter_map(|quad| {
                    geometry.bounds(&[
                        (quad[0], quad[1]),
                        (quad[2], quad[3]),
                        (quad[4], quad[5]),
                        (quad[6], quad[7]),
                    ])
                })
                .collect();
            if rects.is_empty() {
                rects.push(source_rect.clone());
            }
            let Object::Reference(reference) = entry else {
                continue;
            };
            let native_ref = format!("{} {} R", reference.0, reference.1);
            let contents = text(&document, dict, b"Contents");
            let modified = text(&document, dict, b"M");
            let mut annotation = Map::new();
            annotation.insert("id".into(), json!(format!("native:{native_ref}")));
            annotation.insert("nativeRef".into(), json!(native_ref));
            annotation.insert("page".into(), json!(index));
            annotation.insert("kind".into(), json!(kind));
            annotation.insert("origin".into(), json!("source"));
            let (text_value, comment) = if kind == "highlight" {
                (contents, String::new())
            } else {
                (String::new(), contents)
            };
            annotation.insert("text".into(), json!(text_value));
            annotation.insert("comment".into(), json!(comment));
            annotation.insert(
                "color".into(),
                json!(hex_color(&numbers(&document, dict, b"C"))),
            );
            annotation.insert("rects".into(), Value::Array(rects));
            annotation.insert("sourceRect".into(), source_rect);
            annotation.insert("createdAt".into(), json!(date(&modified)));
            annotation.insert("author".into(), json!(text(&document, dict, b"T")));
            annotation.insert("dateUnknown".into(), json!(modified.is_empty()));
            imported.annotations.push(Value::Object(annotation));
            imported.native_refs.push(native_ref);
            replaced.push(*reference);
            drop.push(position);
        }
        dropped.push((*page, drop));
    }
    if dropped.iter().all(|(_, drop)| drop.is_empty()) {
        return imported;
    }
    for ((page, entries), (_, drop)) in pages.iter().zip(&dropped) {
        let kept: Vec<Object> = entries
            .iter()
            .enumerate()
            .filter(|(position, entry)| {
                if drop.contains(position) {
                    return false;
                }
                let Some(dict) = entry_dict(&document, entry) else {
                    return true;
                };
                let popup = name(&document, dict, b"Subtype") == Some(b"Popup");
                let parent = dict.get(b"Parent").and_then(Object::as_reference).ok();
                !(popup && parent.is_some_and(|parent| replaced.contains(&parent)))
            })
            .map(|(_, entry)| entry.clone())
            .collect();
        if kept.len() == entries.len() {
            continue;
        }
        set_annots(&mut document, *page, kept);
    }
    document.prune_objects();
    document.max_id = document.objects.keys().map(|id| id.0).max().unwrap_or(0);
    let mut bytes = Vec::new();
    if document.save_to(&mut bytes).is_ok() {
        imported.stripped = Some(bytes);
    }
    imported
}

/// Puts `entries` as page `page`'s annotations, in the array it refers to when it refers to one.
fn set_annots(document: &mut Document, page: ObjectId, entries: Vec<Object>) {
    let shared = document
        .get_dictionary(page)
        .ok()
        .and_then(|dict| dict.get(b"Annots").ok())
        .and_then(|value| value.as_reference().ok());
    if let Some(array) = shared
        && !entries.is_empty()
        && let Ok(object) = document.get_object_mut(array)
    {
        *object = Object::Array(entries);
        return;
    }
    if let Ok(dict) = document.get_dictionary_mut(page) {
        if entries.is_empty() {
            dict.remove(b"Annots");
        } else {
            dict.set("Annots", Object::Array(entries));
        }
    }
}

/// Electron's `annotationContents`.
fn contents(annotation: &Value) -> String {
    let field = |key: &str| annotation.get(key).and_then(Value::as_str).unwrap_or("");
    let highlight = field("kind") == "highlight";
    let operation = if highlight { "高亮" } else { "批注" };
    let origin = if field("origin") == "translation" {
        "译文"
    } else {
        "原文"
    };
    let color = if highlight {
        format!(" {}", field("color"))
    } else {
        String::new()
    };
    [
        format!("[{origin}{operation}{color}]"),
        field("text").into(),
        field("comment").into(),
    ]
    .into_iter()
    .filter(|part| !part.is_empty())
    .collect::<Vec<_>>()
    .join("\n")
}

fn rect_of(value: &Value) -> Option<[f64; 4]> {
    let number = |key: &str| value.get(key)?.as_f64();
    Some([
        number("x")?,
        number("y")?,
        number("width")?,
        number("height")?,
    ])
}

fn clamp(rect: [f64; 4], width: f64, height: f64) -> Option<[f64; 4]> {
    let left = rect[0].clamp(0.0, width);
    let top = rect[1].clamp(0.0, height);
    let right = (rect[0] + rect[2]).clamp(0.0, width);
    let bottom = (rect[1] + rect[3]).clamp(0.0, height);
    (right > left && bottom > top).then_some([left, top, right - left, bottom - top])
}

/// Electron's `viewportRectToPDF`, as `[x, y, width, height]` in PDF points.
fn to_pdf(rect: [f64; 4], geometry: &Geometry) -> [f64; 4] {
    let points = [
        geometry.pdf(rect[0], rect[1]),
        geometry.pdf(rect[0] + rect[2], rect[1]),
        geometry.pdf(rect[0], rect[1] + rect[3]),
        geometry.pdf(rect[0] + rect[2], rect[1] + rect[3]),
    ];
    let x = points.iter().map(|p| p.0).fold(f64::INFINITY, f64::min);
    let y = points.iter().map(|p| p.1).fold(f64::INFINITY, f64::min);
    let right = points.iter().map(|p| p.0).fold(f64::NEG_INFINITY, f64::max);
    let top = points.iter().map(|p| p.1).fold(f64::NEG_INFINITY, f64::max);
    [x, y, right - x, top - y]
}

fn reals(values: impl IntoIterator<Item = f64>) -> Object {
    Object::Array(
        values
            .into_iter()
            .map(|value| Object::Real(value))
            .collect(),
    )
}

/// Electron's `addManagedAnnotation`: `annotation` (pages from 0) as a `/Highlight`, or a
/// `/Text` note for a comment or a translation's highlight, with the annotation itself under
/// `/PDFMathReader` (pages from 1).
fn add_managed(
    document: &mut Document,
    page: ObjectId,
    annotation: &Value,
) -> Result<ObjectId, String> {
    let id = annotation.get("id").and_then(Value::as_str).unwrap_or("");
    let geometry = Geometry::of(document, page);
    let (width, height) = geometry.shown();
    let rects: Vec<[f64; 4]> = annotation
        .get("rects")
        .and_then(Value::as_array)
        .map(|rects| rects.iter().filter_map(rect_of).collect())
        .unwrap_or_default();
    let rectangles: Vec<[f64; 4]> = rects
        .iter()
        .filter_map(|rect| clamp(*rect, width, height))
        .map(|rect| to_pdf(rect, &geometry))
        .collect();
    if rectangles.is_empty() {
        return Err(format!("Annotation {id} is outside its PDF page."));
    }
    let kind = annotation.get("kind").and_then(Value::as_str).unwrap_or("");
    let translation = annotation.get("origin").and_then(Value::as_str) == Some("translation");
    let is_text = kind == "comment" || (translation && kind == "highlight");
    let marker = if is_text {
        let source = annotation.get("sourceRect").and_then(rect_of);
        let first = rects.first().copied();
        source
            .and_then(|rect| clamp(rect, width, height))
            .or_else(|| first.and_then(|rect| clamp(rect, width, height)))
            .map(|rect| to_pdf(rect, &geometry))
    } else {
        None
    };
    if is_text && marker.is_none() {
        return Err(format!("Annotation {id} has no usable source rectangle."));
    }
    let bounds = marker.unwrap_or_else(|| {
        let x = rectangles
            .iter()
            .map(|r| r[0])
            .fold(f64::INFINITY, f64::min);
        let y = rectangles
            .iter()
            .map(|r| r[1])
            .fold(f64::INFINITY, f64::min);
        let right = rectangles
            .iter()
            .map(|r| r[0] + r[2])
            .fold(f64::NEG_INFINITY, f64::max);
        let top = rectangles
            .iter()
            .map(|r| r[1] + r[3])
            .fold(f64::NEG_INFINITY, f64::max);
        [x, y, right - x, top - y]
    });
    let color = annotation
        .get("color")
        .and_then(Value::as_str)
        .unwrap_or("#ffff00");
    let channel = |index: usize| {
        color
            .get(1 + index * 2..3 + index * 2)
            .and_then(|hex| u8::from_str_radix(hex, 16).ok())
            .map_or(0.0, |value| f64::from(value) / 255.0)
    };
    let mut stored = annotation.clone();
    if let Some(object) = stored.as_object_mut() {
        let page = object.get("page").and_then(Value::as_i64).unwrap_or(0);
        object.insert("page".into(), json!(page + 1));
    }
    let author = annotation
        .get("author")
        .and_then(Value::as_str)
        .filter(|author| !author.is_empty())
        .unwrap_or("PDFMathReader");
    let modified = annotation
        .get("modifiedAt")
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
        .or_else(|| annotation.get("createdAt").and_then(Value::as_str))
        .unwrap_or("");
    let mut dict = Dictionary::new();
    dict.set("Type", Object::Name(b"Annot".to_vec()));
    let subtype: &[u8] = if is_text { b"Text" } else { b"Highlight" };
    dict.set("Subtype", Object::Name(subtype.to_vec()));
    dict.set(
        "Rect",
        reals([
            bounds[0],
            bounds[1],
            bounds[0] + bounds[2],
            bounds[1] + bounds[3],
        ]),
    );
    dict.set("F", Object::Integer(4));
    dict.set("C", reals([channel(0), channel(1), channel(2)]));
    dict.set("P", Object::Reference(page));
    dict.set("NM", encode(&format!("{MANAGED_PREFIX}{id}")));
    dict.set("T", encode(author));
    dict.set(
        "M",
        Object::String(pdf_date(modified).into_bytes(), StringFormat::Literal),
    );
    dict.set("Contents", encode(&contents(annotation)));
    dict.set("PDFMathReader", encode(&stored.to_string()));
    if is_text {
        dict.set("Name", Object::Name(b"Comment".to_vec()));
        dict.set("Open", Object::Boolean(false));
    } else {
        let quads = rectangles.iter().flat_map(|rect| {
            let (top, bottom) = (rect[1] + rect[3], rect[1]);
            [
                rect[0],
                top,
                rect[0] + rect[2],
                top,
                rect[0],
                bottom,
                rect[0] + rect[2],
                bottom,
            ]
        });
        dict.set("QuadPoints", reals(quads));
    }
    Ok(document.add_object(dict))
}

/// Electron's `embedAnnotationDocument`: `data` with its managed annotations replaced by
/// `annotations` (the app's JSON array, pages from 0). `data` itself when there is nothing to
/// remove or add.
pub fn embed(data: &[u8], annotations_json: &str) -> Result<Vec<u8>, String> {
    let annotations: Vec<Value> =
        serde_json::from_str(annotations_json).map_err(|error| error.to_string())?;
    let mut document = Document::load_mem(data).map_err(|error| error.to_string())?;
    if document.is_encrypted() {
        return Err("The PDF is encrypted.".into());
    }
    let pages = page_annotations(&document);
    let mut changed = !annotations.is_empty();
    for (page, entries) in &pages {
        let kept: Vec<Object> = entries
            .iter()
            .filter(|entry| {
                entry_dict(&document, entry).is_none_or(|dict| !managed(&document, dict))
            })
            .cloned()
            .collect();
        if kept.len() != entries.len() {
            changed = true;
            set_annots(&mut document, *page, kept);
        }
    }
    if !changed {
        return Ok(data.to_vec());
    }
    let page_ids: Vec<ObjectId> = pages.iter().map(|(page, _)| *page).collect();
    for annotation in &annotations {
        let index = annotation.get("page").and_then(Value::as_i64).unwrap_or(-1);
        let page = usize::try_from(index)
            .ok()
            .and_then(|index| page_ids.get(index))
            .copied()
            .ok_or_else(|| "An annotation references a missing PDF page.".to_string())?;
        let reference = add_managed(&mut document, page, annotation)?;
        let mut entries = page_annotations_of(&document, page);
        entries.push(Object::Reference(reference));
        if let Ok(dict) = document.get_dictionary_mut(page) {
            if !matches!(dict.get(b"Annots"), Ok(Object::Reference(_))) {
                dict.set("Annots", Object::Array(entries));
                continue;
            }
        }
        set_annots(&mut document, page, entries);
    }
    let mut bytes = Vec::new();
    document
        .save_to(&mut bytes)
        .map_err(|error| error.to_string())?;
    Ok(bytes)
}

/// `name` as a PDF file name: `.pdf` once at its end, `/`, `:` and control characters as `-`.
pub fn file_name(name: &str) -> String {
    let stem = name.trim();
    let stem = stem
        .strip_suffix(".pdf")
        .or_else(|| stem.strip_suffix(".PDF"))
        .unwrap_or(stem);
    let clean: String = stem
        .chars()
        .map(|c| {
            if c == '/' || c == ':' || c.is_control() {
                '-'
            } else {
                c
            }
        })
        .collect();
    let clean = clean.trim();
    format!("{}.pdf", if clean.is_empty() { "Document" } else { clean })
}

fn page_annotations_of(document: &Document, page: ObjectId) -> Vec<Object> {
    document
        .get_dictionary(page)
        .ok()
        .and_then(|dict| dict.get(b"Annots").ok())
        .and_then(|value| resolve(document, value))
        .and_then(|value| value.as_array().ok())
        .cloned()
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use lopdf::{Stream, dictionary};

    /// A PDF of `rotations.len()` Letter pages, each turned by its rotation, page `n`'s
    /// annotations being `annots(n, page)`.
    fn pdf(
        rotations: &[i64],
        annots: impl Fn(&mut Document, usize, ObjectId) -> Vec<Object>,
    ) -> Vec<u8> {
        let mut document = Document::with_version("1.5");
        let pages_id = document.new_object_id();
        let mut kids = Vec::new();
        for (index, rotation) in rotations.iter().enumerate() {
            let content = document.add_object(Stream::new(dictionary! {}, b"BT ET".to_vec()));
            let page = document.add_object(dictionary! {
                "Type" => "Page",
                "Parent" => pages_id,
                "MediaBox" => vec![0.into(), 0.into(), 612.into(), 792.into()],
                "Rotate" => *rotation,
                "Contents" => content,
            });
            let entries = annots(&mut document, index, page);
            if !entries.is_empty() {
                document
                    .get_dictionary_mut(page)
                    .unwrap()
                    .set("Annots", Object::Array(entries));
            }
            kids.push(Object::Reference(page));
        }
        let count = kids.len() as i64;
        document.objects.insert(
            pages_id,
            Object::Dictionary(dictionary! { "Type" => "Pages", "Kids" => kids, "Count" => count }),
        );
        let catalog = document.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages_id });
        document.trailer.set("Root", catalog);
        let mut bytes = Vec::new();
        document.save_to(&mut bytes).unwrap();
        bytes
    }

    fn literal(text: &str) -> Object {
        Object::String(text.as_bytes().to_vec(), StringFormat::Literal)
    }

    fn highlight(document: &mut Document, page: ObjectId) -> Object {
        let popup = document.new_object_id();
        let highlight = document.add_object(dictionary! {
            "Type" => "Annot",
            "Subtype" => "Highlight",
            "Rect" => vec![72.into(), 700.into(), 300.into(), 714.into()],
            "QuadPoints" => vec![
                72.into(), 714.into(), 300.into(), 714.into(), 72.into(), 700.into(), 300.into(), 700.into(),
            ],
            "C" => vec![1.into(), 1.into(), 0.into()],
            "Contents" => encode("Key idea – a weighted average"),
            "M" => literal("D:20261203101112+08'00'"),
            "T" => literal("Reader"),
            "P" => page,
            "Popup" => popup,
        });
        document.objects.insert(
            popup,
            Object::Dictionary(dictionary! {
                "Type" => "Annot",
                "Subtype" => "Popup",
                "Rect" => vec![300.into(), 600.into(), 400.into(), 700.into()],
                "Parent" => highlight,
            }),
        );
        Object::Reference(highlight)
    }

    fn note(document: &mut Document) -> Object {
        Object::Reference(document.add_object(dictionary! {
            "Type" => "Annot",
            "Subtype" => "Text",
            "Rect" => vec![500.into(), 742.into(), 520.into(), 762.into()],
            "C" => vec![0.5.into()],
            "Contents" => literal("A note"),
        }))
    }

    fn link(document: &mut Document) -> Object {
        Object::Reference(document.add_object(dictionary! {
            "Type" => "Annot",
            "Subtype" => "Link",
            "Rect" => vec![0.into(), 0.into(), 10.into(), 10.into()],
        }))
    }

    #[test]
    fn highlights_and_notes_come_in_and_leave_the_kept_copy() {
        let data = pdf(&[0, 90], |document, index, page| {
            if index == 0 {
                let mark = highlight(document, page);
                let popup = {
                    let reference = mark.as_reference().unwrap();
                    document
                        .get_dictionary(reference)
                        .unwrap()
                        .get(b"Popup")
                        .unwrap()
                        .clone()
                };
                vec![mark, popup, link(document)]
            } else {
                vec![note(document)]
            }
        });
        let imported = import(&data);
        assert_eq!(imported.annotations.len(), 2);
        let first = &imported.annotations[0];
        assert_eq!(first["kind"], "highlight");
        assert_eq!(first["page"], 0);
        assert_eq!(first["text"], "Key idea – a weighted average");
        assert_eq!(first["color"], "#ffff00");
        assert_eq!(first["author"], "Reader");
        assert_eq!(first["createdAt"], "2026-12-03T10:11:12.000Z");
        assert_eq!(first["dateUnknown"], false);
        assert_eq!(
            first["rects"][0],
            json!({ "x": 72.0, "y": 78.0, "width": 228.0, "height": 14.0 })
        );
        assert!(first["id"].as_str().unwrap().starts_with("native:"));
        let second = &imported.annotations[1];
        assert_eq!(second["kind"], "comment");
        assert_eq!(second["page"], 1);
        assert_eq!(second["comment"], "A note");
        assert_eq!(second["color"], "#808080");
        assert_eq!(second["dateUnknown"], true);
        assert_eq!(second["author"], "");
        assert_eq!(
            second["rects"][0],
            json!({ "x": 742.0, "y": 500.0, "width": 20.0, "height": 20.0 })
        );
        assert_eq!(imported.native_refs.len(), 2);
        let stripped = imported.stripped.expect("the kept copy leaves them out");
        let again = import(&stripped);
        assert!(again.annotations.is_empty());
        assert!(again.stripped.is_none());
        let document = Document::load_mem(&stripped).unwrap();
        let left: Vec<_> = page_annotations(&document)
            .into_iter()
            .map(|(_, entries)| entries.len())
            .collect();
        assert_eq!(left, vec![1, 0]);
        let orphaned = document.objects.values().any(|object| {
            object.as_dict().is_ok_and(|dict| {
                matches!(
                    dict.get(b"Subtype").and_then(Object::as_name),
                    Ok(b"Highlight" | b"Text" | b"Popup")
                )
            })
        });
        assert!(!orphaned);
        let highest = document.objects.keys().map(|id| id.0).max().unwrap();
        assert_eq!(
            document.trailer.get(b"Size").unwrap().as_i64().unwrap(),
            i64::from(highest) + 1
        );
    }

    #[test]
    fn a_pdf_without_annotations_is_kept_as_it_is() {
        let data = pdf(&[0], |document, _, _| vec![link(document)]);
        let imported = import(&data);
        assert!(imported.annotations.is_empty() && imported.stripped.is_none());
        assert!(import(b"not a pdf").annotations.is_empty());
    }

    #[test]
    fn the_app_s_annotations_come_back_from_its_export() {
        let data = pdf(&[0, 270], |_, _, _| Vec::new());
        let annotations = json!([
            {
                "id": "h1", "page": 0, "kind": "highlight", "origin": "source",
                "text": "Line 2", "comment": "", "color": "#FFFF00",
                "rects": [{ "x": 72.0, "y": 90.0, "width": 345.0, "height": 14.0 }],
                "createdAt": "2026-12-01T10:00:00.000Z", "modifiedAt": "2026-12-01T10:00:00.000Z"
            },
            {
                "id": "c1", "page": 1, "kind": "comment", "origin": "source",
                "text": "Line 4", "comment": "Which years?", "color": "#AF52DE",
                "rects": [{ "x": 40.0, "y": 100.0, "width": 200.0, "height": 14.0 }],
                "createdAt": "2026-12-02T10:00:00.000Z", "modifiedAt": "2026-12-02T11:00:00.000Z"
            }
        ]);
        let exported = embed(&data, &annotations.to_string()).unwrap();
        let imported = import(&exported);
        assert_eq!(Value::Array(imported.annotations), annotations);
        assert!(imported.native_refs.is_empty());
        let kept = imported.stripped.unwrap();
        assert!(import(&kept).annotations.is_empty());
        let replaced = embed(&exported, "[]").unwrap();
        assert!(import(&replaced).annotations.is_empty());
        let document = Document::load_mem(&exported).unwrap();
        let (_, entries) = &page_annotations(&document)[0];
        let dict = entry_dict(&document, &entries[0]).unwrap();
        assert_eq!(name(&document, dict, b"Subtype"), Some(&b"Highlight"[..]));
        assert_eq!(text(&document, dict, b"NM"), "PDFMathReader:h1");
        assert_eq!(
            text(&document, dict, b"Contents"),
            "[原文高亮 #FFFF00]\nLine 2"
        );
        assert_eq!(numbers(&document, dict, b"QuadPoints")[..2], [72.0, 702.0]);
        assert_eq!(embed(&data, "[]").unwrap(), data);
    }

    #[test]
    fn a_device_s_quick_links_come_along() {
        let payload = json!({
            "version": 1,
            "quickLinks": [{
                "id": "q1",
                "origin": { "page": 1, "box": { "x": 1, "y": 2, "width": 3, "height": 4 } },
                "result": { "page": 2, "box": { "x": 1, "y": 2, "width": 3, "height": 4 } }
            }]
        });
        let with_info = |payload: &Value| {
            let data = pdf(&[0, 0], |_, _, _| Vec::new());
            let mut document = Document::load_mem(&data).unwrap();
            let info = document.add_object(dictionary! {
                "PDFMathReaderTransfer" => encode(&payload.to_string()),
            });
            document.trailer.set("Info", info);
            let mut bytes = Vec::new();
            document.save_to(&mut bytes).unwrap();
            bytes
        };
        let links = import(&with_info(&payload)).transfer_quick_links.unwrap();
        assert_eq!(
            serde_json::from_str::<Value>(&links).unwrap(),
            payload["quickLinks"]
        );
        let mut beyond = payload.clone();
        beyond["quickLinks"][0]["result"]["page"] = json!(3);
        assert!(import(&with_info(&beyond)).transfer_quick_links.is_none());
    }

    #[test]
    fn reopening_adds_no_copies_and_a_deleted_native_stays_deleted() {
        use crate::store;
        let dir = std::env::temp_dir().join(format!("pdf-native-test-{}", std::process::id()));
        store::configure(dir.join("data"), dir.join("cache")).unwrap();
        let data = pdf(&[0, 0, 0], |document, index, page| {
            if index == 2 {
                vec![highlight(document, page), note(document)]
            } else {
                Vec::new()
            }
        });
        let open = |bytes: &[u8]| {
            let imported = import(bytes);
            let id = store::save_kept(bytes, imported.stripped.as_deref().unwrap()).unwrap();
            store::merge_imported(&id, &imported.annotations, &imported.native_refs).unwrap();
            id
        };
        let id = open(&data);
        assert_eq!(id, store::document_id(&data));
        let kept = std::fs::read(store::document_path(&id).unwrap()).unwrap();
        assert!(import(&kept).annotations.is_empty());
        let stored =
            || -> Vec<Value> { serde_json::from_str(&store::annotations(&id).unwrap()).unwrap() };
        assert_eq!(stored().len(), 2);
        assert_eq!(open(&data), id);
        assert_eq!(stored().len(), 2);
        let mut left = stored();
        left.remove(0);
        store::save_annotations(&id, &Value::Array(left).to_string()).unwrap();
        open(&data);
        assert_eq!(stored().len(), 1);
        assert_eq!(stored()[0]["kind"], "comment");
        store::discard(&id).unwrap();
    }

    #[test]
    fn dates_read_as_electron_reads_them() {
        assert_eq!(date("D:2026"), "2026-01-01T00:00:00.000Z");
        assert_eq!(date("D:20240229235959Z"), "2024-02-29T23:59:59.000Z");
        assert_eq!(pdf_date("2026-12-01T10:00:00.000Z"), "D:20261201100000Z");
        assert!(date("").ends_with('Z'));
        assert_eq!(decode(&[0x93, b'x']), "\u{FB01}x");
    }
}
