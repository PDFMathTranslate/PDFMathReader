//! Electron's Document fonts (`font-substitution.mjs`): the text of a page
//! drawn with installed fonts, each letter in its place and narrowed when the
//! installed face is wider. pdf.js swaps faces while it paints; here a copy
//! of the document is made where every letter to redraw is invisible (text
//! render mode 3 inside `/PMRSub` marked content, so its advance is kept),
//! and after Core Graphics paints a page of the copy, those letters are drawn
//! with Core Text at the positions the content stream gives them. The
//! families travel in the copy's catalog (`/PMRFonts`), so a copy draws the
//! same however it is reached. Math, symbol and dingbat faces, Type 3 fonts,
//! vertical text and characters outside letters, digits, punctuation and
//! spaces keep the PDF's own glyphs.

use lopdf::{
    Dictionary, Document, Encoding, Object, ObjectId, StringFormat,
    content::{Content, Operation},
};
use regex::Regex;
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    sync::{Arc, LazyLock, Mutex},
};

/// A PDF font's kind of face, as Electron's `pdfFontRole`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Role {
    Serif = 0,
    Sans = 1,
    Mono = 2,
}

/// The installed families for serif, sans-serif and monospaced text
/// (`text`) and for their Chinese, Japanese and Korean characters (`cjk`),
/// indexed by `Role`; empty keeps the PDF's font.
#[derive(Debug, Clone, Default, PartialEq, Eq, Hash)]
pub struct Families {
    pub text: [String; 3],
    pub cjk: [String; 3],
}

impl Families {
    pub fn is_empty(&self) -> bool {
        self.text
            .iter()
            .chain(&self.cjk)
            .all(|name| name.is_empty())
    }

    /// The family that draws `cjk` or other text of a font of `role`.
    pub fn family(&self, role: Role, cjk: bool) -> &str {
        if cjk {
            &self.cjk[role as usize]
        } else {
            &self.text[role as usize]
        }
    }

    fn key(&self) -> String {
        let mut hash = Sha256::new();
        for name in self.text.iter().chain(&self.cjk) {
            hash.update(name.as_bytes());
            hash.update([0]);
        }
        hex::encode(&hash.finalize()[..6])
    }

    const KEYS: [&'static [u8]; 6] = [
        b"Serif",
        b"Sans",
        b"Mono",
        b"CjkSerif",
        b"CjkSans",
        b"CjkMono",
    ];

    fn to_dictionary(&self) -> Dictionary {
        let mut dict = Dictionary::new();
        for (key, name) in Self::KEYS.iter().zip(self.text.iter().chain(&self.cjk)) {
            dict.set(
                *key,
                Object::String(name.as_bytes().to_vec(), StringFormat::Literal),
            );
        }
        dict
    }

    fn from_dictionary(dict: &Dictionary) -> Families {
        let mut names = Self::KEYS.iter().map(|key| match dict.get(key) {
            Ok(Object::String(bytes, _)) => String::from_utf8_lossy(bytes).into_owned(),
            _ => String::new(),
        });
        let mut next = || names.next().unwrap_or_default();
        Families {
            text: [next(), next(), next()],
            cjk: [next(), next(), next()],
        }
    }
}

static SYMBOL: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^(cm(mi|sy|ex|bsy|mib)|msam|msbm|eu(fm|fb|rm|sm|ex)|rsfs|stmary|wasy|lasy|esint|bbm|dsrom|txsy|txmi|txex|pxsy|pxmi|pxex|mtsy|mtmi|mtex)|math|symbol|dingbat|wingding|webding|zapf|marvosym|fontawesome|esstix|euclid").unwrap()
});
static MONOSPACE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"mono|courier|consol|menlo|^cmtt|^sftt|^ectt|inconsolata|typewriter|code").unwrap()
});
static SANS: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"sans|grotesk|grotesque|gothic|arial|helvetica|verdana|calibri|segoe|tahoma|trebuchet|myriad|frutiger|futura|gillsans|univers|avenir|roboto|lato|ubuntu|^cmss|^sfss|^lmss|nimbussan|yahei|simhei|heiti|hei$|dengxian|pingfang|hiraginokaku|meiryo|gulim|dotum|malgun|franklin|optima|candara|corbel|lucidagrande|sfpro|sfns|aptos").unwrap()
});
static SERIF: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"serif|times|roman|georgia|garamond|minion|palatino|antiqua|baskerville|caslon|cambria|charter|century|libertin|bodoni|didot|utopia|mercury|warnock|sabon|bembo|janson|cochin|hoefler|constantia|merriweather|lora|tiempos|literata|spectral|crimson|stix|nimbusrom|^cm(r|bx|ti|sl|csc|b|u|bxti|bxsl)\d|^sf(rm|bx|ti|sl|cc)\d|^ec(rm|bx|ti|sl|cc|bi)|^lmr|^txr|^pxr|mincho|song|simsun|ming|kai|batang|myungjo|charis|gentium|joanna|perpetua|plantin|electra|newsreader|iowan|sitka").unwrap()
});
static BOLD: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"bold|black|heavy|demi|[-,]medi(ital)?$|^cmbx|^cmb\d|^sfbx|^ecbx|^cmssbx").unwrap()
});
static ITALIC: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"ital|obliq|[-,][a-z]*it$|^cm(ti|sl|bxti|bxsl|ssi)|^sf(ti|sl)|^ec(ti|sl|bi)")
        .unwrap()
});
static TEXT: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[\p{L}\p{M}\p{N}\p{P}\p{Zs}]+$").unwrap());
static MATH_ALPHANUMERIC: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"[\x{1D400}-\x{1D7FF}]").unwrap());
static CJK: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"[\p{Han}\p{Hiragana}\p{Katakana}\p{Hangul}\p{Bopomofo}\x{3000}-\x{303f}\x{30fc}\x{ff00}-\x{ffef}]").unwrap()
});

const FIXED_PITCH: i64 = 1;
const SERIF_FLAG: i64 = 2;
const ITALIC_FLAG: i64 = 64;
const FORCE_BOLD: i64 = 1 << 18;

/// A font name without its subset prefix, lower case (Electron's `baseName`).
fn base_name(name: &str) -> String {
    let bytes = name.as_bytes();
    let subset =
        bytes.len() > 7 && bytes[6] == b'+' && bytes[..6].iter().all(u8::is_ascii_uppercase);
    (if subset { &name[7..] } else { name }).to_lowercase()
}

/// Electron's `pdfFontRole`: the kind of face a PDF font named `name` with
/// descriptor `flags` is, or `None` when it keeps its own glyphs.
pub fn font_role(name: &str, flags: i64) -> Option<Role> {
    let compact: String = base_name(name)
        .chars()
        .filter(|c| !matches!(c, ' ' | '_' | '-'))
        .collect();
    if SYMBOL.is_match(&compact) {
        return None;
    }
    if MONOSPACE.is_match(&compact) || flags & FIXED_PITCH != 0 {
        return Some(Role::Mono);
    }
    if SANS.is_match(&compact) {
        return Some(Role::Sans);
    }
    if SERIF.is_match(&compact) {
        return Some(Role::Serif);
    }
    Some(if flags & SERIF_FLAG != 0 {
        Role::Serif
    } else {
        Role::Sans
    })
}

/// Whether a PDF font is bold and whether it is italic, by its name and flags.
pub fn font_style(name: &str, flags: i64) -> (bool, bool) {
    let name = base_name(name);
    (
        flags & FORCE_BOLD != 0 || BOLD.is_match(&name),
        flags & ITALIC_FLAG != 0 || ITALIC.is_match(&name),
    )
}

/// Electron's `substituteKind`: `Some(true)` for a Chinese, Japanese or
/// Korean character, `Some(false)` for other text a local face can draw,
/// `None` for what keeps the PDF's glyph (math, symbols, nothing).
pub fn text_kind(text: &str) -> Option<bool> {
    if text.is_empty() || !TEXT.is_match(text) || MATH_ALPHANUMERIC.is_match(text) {
        return None;
    }
    Some(CJK.is_match(text))
}

type Matrix = [f64; 6];
const IDENTITY: Matrix = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];

/// `a` then `b`.
fn multiply(a: &Matrix, b: &Matrix) -> Matrix {
    [
        a[0] * b[0] + a[1] * b[2],
        a[0] * b[1] + a[1] * b[3],
        a[2] * b[0] + a[3] * b[2],
        a[2] * b[1] + a[3] * b[3],
        a[4] * b[0] + a[5] * b[2] + b[4],
        a[4] * b[1] + a[5] * b[3] + b[5],
    ]
}

fn resolve<'a>(doc: &'a Document, object: &'a Object) -> &'a Object {
    doc.dereference(object)
        .map(|(_, object)| object)
        .unwrap_or(object)
}

fn number(object: &Object) -> Option<f64> {
    match object {
        Object::Integer(value) => Some(*value as f64),
        Object::Real(value) => Some(*value as f64),
        _ => None,
    }
}

fn dict<'a>(doc: &'a Document, object: &'a Object) -> Option<&'a Dictionary> {
    match resolve(doc, object) {
        Object::Dictionary(dict) => Some(dict),
        Object::Stream(stream) => Some(&stream.dict),
        _ => None,
    }
}

fn get<'a>(doc: &'a Document, dict: &'a Dictionary, key: &[u8]) -> Option<&'a Object> {
    dict.get(key).ok().map(|object| resolve(doc, object))
}

fn get_number(doc: &Document, dict: &Dictionary, key: &[u8]) -> Option<f64> {
    get(doc, dict, key).and_then(number)
}

/// What the walk knows of one PDF font: its face, how its codes read and
/// how wide each is (em).
struct FontInfo<'a> {
    role: Option<Role>,
    bold: bool,
    italic: bool,
    two_byte: bool,
    widths: HashMap<u32, f64>,
    default_width: f64,
    encoding: Option<Encoding<'a>>,
}

impl<'a> FontInfo<'a> {
    fn read(doc: &'a Document, font: &'a Dictionary) -> FontInfo<'a> {
        let name = |dict: &Dictionary| match get(doc, dict, b"BaseFont") {
            Some(Object::Name(name)) => String::from_utf8_lossy(name).into_owned(),
            _ => String::new(),
        };
        let subtype = match get(doc, font, b"Subtype") {
            Some(Object::Name(name)) => name.as_slice(),
            _ => b"",
        };
        let mut info = FontInfo {
            role: None,
            bold: false,
            italic: false,
            two_byte: subtype == b"Type0",
            widths: HashMap::new(),
            default_width: 0.0,
            encoding: font.get_font_encoding(doc).ok(),
        };
        let (described, base) = if info.two_byte {
            let vertical = matches!(get(doc, font, b"Encoding"), Some(Object::Name(name)) if name.ends_with(b"-V"));
            let Some(Object::Array(descendants)) = get(doc, font, b"DescendantFonts") else {
                return info;
            };
            let Some(cid) = descendants.first().and_then(|d| dict(doc, d)) else {
                return info;
            };
            if vertical {
                return info;
            }
            info.default_width = get_number(doc, cid, b"DW").unwrap_or(1000.0) / 1000.0;
            if let Some(Object::Array(w)) = get(doc, cid, b"W") {
                let mut items = w.iter().map(|item| resolve(doc, item));
                while let Some(first) = items.next().and_then(number) {
                    match items.next() {
                        Some(Object::Array(list)) => {
                            for (offset, width) in list.iter().enumerate() {
                                if let Some(width) = number(resolve(doc, width)) {
                                    info.widths
                                        .insert(first as u32 + offset as u32, width / 1000.0);
                                }
                            }
                        }
                        Some(last) => {
                            let (Some(last), Some(width)) =
                                (number(last), items.next().and_then(number))
                            else {
                                break;
                            };
                            for code in first as u32..=(last as u32).min(first as u32 + 65535) {
                                info.widths.insert(code, width / 1000.0);
                            }
                        }
                        None => break,
                    }
                }
            }
            (cid, name(cid))
        } else {
            if subtype == b"Type3" {
                return info;
            }
            let Some(Object::Array(widths)) = get(doc, font, b"Widths") else {
                return info;
            };
            let first = get_number(doc, font, b"FirstChar").unwrap_or(0.0) as u32;
            for (offset, width) in widths.iter().enumerate() {
                if let Some(width) = number(resolve(doc, width)) {
                    info.widths.insert(first + offset as u32, width / 1000.0);
                }
            }
            (font, name(font))
        };
        let descriptor = get(doc, described, b"FontDescriptor").and_then(|d| match d {
            Object::Dictionary(d) => Some(d),
            _ => None,
        });
        let flags = descriptor
            .and_then(|d| get_number(doc, d, b"Flags"))
            .unwrap_or(0.0) as i64;
        if !info.two_byte {
            info.default_width = descriptor
                .and_then(|d| get_number(doc, d, b"MissingWidth"))
                .unwrap_or(0.0)
                / 1000.0;
        }
        let name = if base.is_empty() { name(font) } else { base };
        info.role = font_role(&name, flags);
        (info.bold, info.italic) = font_style(&name, flags);
        info
    }

    fn width(&self, code: u32) -> f64 {
        self.widths
            .get(&code)
            .copied()
            .unwrap_or(self.default_width)
    }

    /// The codes of a string: each code, its bytes and its text.
    fn codes(&self, bytes: &[u8]) -> Vec<(u32, Vec<u8>, String)> {
        let size = if self.two_byte { 2 } else { 1 };
        bytes
            .chunks(size)
            .map(|raw| {
                let code = raw
                    .iter()
                    .fold(0u32, |code, byte| code * 256 + *byte as u32);
                let text = self
                    .encoding
                    .as_ref()
                    .and_then(|encoding| encoding.bytes_to_string(raw).ok())
                    .filter(|text| !text.contains('\u{FFFD}'))
                    .unwrap_or_default();
                (code, raw.to_vec(), text)
            })
            .collect()
    }
}

/// The fonts of one walk, by the dictionary that holds them.
#[derive(Default)]
struct Fonts<'a> {
    known: HashMap<*const Dictionary, Arc<FontInfo<'a>>>,
}

impl<'a> Fonts<'a> {
    fn lookup(
        &mut self,
        doc: &'a Document,
        resources: &'a Dictionary,
        name: &[u8],
    ) -> Option<Arc<FontInfo<'a>>> {
        let group = dict(doc, resources.get(b"Font").ok()?)?;
        let font = dict(doc, group.get(name).ok()?)?;
        Some(
            self.known
                .entry(font as *const Dictionary)
                .or_insert_with(|| Arc::new(FontInfo::read(doc, font)))
                .clone(),
        )
    }
}

/// One piece of a shown string: a code (with whether it is redrawn) or a
/// `TJ` adjustment.
enum Piece {
    Code(Vec<u8>, bool),
    Adjust(Object),
}

fn show_operands(op: &Operation) -> Vec<Object> {
    match op.operator.as_str() {
        "Tj" | "'" => op.operands.first().cloned().into_iter().collect(),
        "\"" => op.operands.get(2).cloned().into_iter().collect(),
        "TJ" => match op.operands.first() {
            Some(Object::Array(items)) => items.clone(),
            _ => Vec::new(),
        },
        _ => Vec::new(),
    }
}

fn op(operator: &str, operands: Vec<Object>) -> Operation {
    Operation::new(operator, operands)
}

/// The marked-content tag of letters drawn again.
const TAG: &[u8] = b"PMRSub";

/// Rewrites one content stream: each run of letters `redraw` accepts is
/// shown invisibly inside `/PMRSub` marked content, every advance kept.
/// Returns `None` when nothing changes.
fn rewrite_ops<'a>(
    doc: &'a Document,
    resources: &'a Dictionary,
    ops: &[Operation],
    fonts: &mut Fonts<'a>,
    redraw: &dyn Fn(&FontInfo, &str) -> bool,
) -> Option<Vec<Operation>> {
    let mut out = Vec::with_capacity(ops.len());
    let mut font: Option<Arc<FontInfo>> = None;
    let mut mode = 0i64;
    let mut stack: Vec<(Option<Arc<FontInfo>>, i64)> = Vec::new();
    let mut changed = false;
    for operation in ops {
        match operation.operator.as_str() {
            "q" => stack.push((font.clone(), mode)),
            "Q" => {
                if let Some((f, m)) = stack.pop() {
                    (font, mode) = (f, m);
                }
            }
            "Tf" => {
                font = match operation.operands.first() {
                    Some(Object::Name(name)) => fonts.lookup(doc, resources, name),
                    _ => None,
                }
            }
            "Tr" => {
                mode = operation.operands.first().and_then(number).unwrap_or(0.0) as i64;
            }
            "Tj" | "TJ" | "'" | "\"" => {
                if let Some(info) = font
                    .as_ref()
                    .filter(|info| mode == 0 && info.role.is_some())
                {
                    let mut pieces = Vec::new();
                    for item in show_operands(operation) {
                        match item {
                            Object::String(bytes, _) => {
                                for (_, raw, text) in info.codes(&bytes) {
                                    pieces.push(Piece::Code(raw, redraw(info, &text)));
                                }
                            }
                            other => pieces.push(Piece::Adjust(other)),
                        }
                    }
                    if pieces
                        .iter()
                        .any(|piece| matches!(piece, Piece::Code(_, true)))
                    {
                        changed = true;
                        match operation.operator.as_str() {
                            "'" => out.push(op("T*", vec![])),
                            "\"" => {
                                out.push(op("Tw", vec![operation.operands[0].clone()]));
                                out.push(op("Tc", vec![operation.operands[1].clone()]));
                                out.push(op("T*", vec![]));
                            }
                            _ => {}
                        }
                        emit_groups(&mut out, pieces);
                        continue;
                    }
                }
            }
            _ => {}
        }
        out.push(operation.clone());
    }
    changed.then_some(out)
}

/// Shows `pieces` as `TJ` runs, the redrawn ones hidden in `/PMRSub`.
fn emit_groups(out: &mut Vec<Operation>, pieces: Vec<Piece>) {
    fn flush_text(group: &mut Vec<Object>, text: &mut Vec<u8>) {
        if !text.is_empty() {
            group.push(Object::String(
                std::mem::take(text),
                StringFormat::Hexadecimal,
            ));
        }
    }
    fn flush(out: &mut Vec<Operation>, group: &mut Vec<Object>, hidden: bool) {
        if group.is_empty() {
            return;
        }
        if hidden {
            out.push(op("BMC", vec![Object::Name(TAG.to_vec())]));
            out.push(op("Tr", vec![Object::Integer(3)]));
        }
        out.push(op("TJ", vec![Object::Array(std::mem::take(group))]));
        if hidden {
            out.push(op("Tr", vec![Object::Integer(0)]));
            out.push(op("EMC", vec![]));
        }
    }
    let mut group: Vec<Object> = Vec::new();
    let mut hidden = false;
    let mut text: Vec<u8> = Vec::new();
    for piece in pieces {
        match piece {
            Piece::Code(raw, redraw) => {
                if redraw != hidden {
                    flush_text(&mut group, &mut text);
                    flush(out, &mut group, hidden);
                    hidden = redraw;
                }
                text.extend(raw);
            }
            Piece::Adjust(adjust) => {
                flush_text(&mut group, &mut text);
                group.push(adjust);
            }
        }
    }
    flush_text(&mut group, &mut text);
    flush(out, &mut group, hidden);
}

fn page_resources(doc: &Document, page: ObjectId) -> Dictionary {
    let (direct, ids) = doc.get_page_resources(page).unwrap_or((None, Vec::new()));
    if let Some(direct) = direct {
        return direct.clone();
    }
    ids.first()
        .and_then(|id| doc.get_dictionary(*id).ok())
        .cloned()
        .unwrap_or_default()
}

fn encode(ops: Vec<Operation>) -> Result<Vec<u8>, String> {
    Content { operations: ops }
        .encode()
        .map_err(|error| error.to_string())
}

/// `doc` with the letters to redraw hidden (pages and form XObjects), and
/// `families` in its catalog; false when no letter is. `covers(family,
/// text)` says whether an installed `family` draws `text`.
pub fn rewrite(
    doc: &mut Document,
    families: &Families,
    covers: &dyn Fn(&str, &str) -> bool,
) -> Result<bool, String> {
    let redraw = |info: &FontInfo, text: &str| {
        let (Some(role), Some(cjk)) = (info.role, text_kind(text)) else {
            return false;
        };
        let family = families.family(role, cjk);
        !family.is_empty() && covers(family, text)
    };
    let mut pages: Vec<(ObjectId, Vec<u8>)> = Vec::new();
    let mut forms: Vec<(ObjectId, Vec<u8>)> = Vec::new();
    {
        let reader: &Document = doc;
        let mut fonts = Fonts::default();
        let page_ids: Vec<ObjectId> = reader.get_pages().values().copied().collect();
        let resources: Vec<Dictionary> = page_ids
            .iter()
            .map(|page| page_resources(reader, *page))
            .collect();
        for (page, resources) in page_ids.iter().zip(&resources) {
            let data = reader.get_page_content(*page);
            let Ok(content) = Content::decode(&data) else {
                continue;
            };
            if let Some(ops) =
                rewrite_ops(reader, resources, &content.operations, &mut fonts, &redraw)
            {
                pages.push((*page, encode(ops)?));
            }
        }
        for (id, object) in &reader.objects {
            let Object::Stream(stream) = object else {
                continue;
            };
            if !matches!(stream.dict.get(b"Subtype"), Ok(Object::Name(name)) if name == b"Form") {
                continue;
            }
            let Some(Object::Dictionary(resources)) = get(reader, &stream.dict, b"Resources")
            else {
                continue;
            };
            let data = stream
                .decompressed_content()
                .unwrap_or_else(|_| stream.content.clone());
            let Ok(content) = Content::decode(&data) else {
                continue;
            };
            if let Some(ops) =
                rewrite_ops(reader, resources, &content.operations, &mut fonts, &redraw)
            {
                forms.push((*id, encode(ops)?));
            }
        }
    }
    if pages.is_empty() && forms.is_empty() {
        return Ok(false);
    }
    for (page, data) in pages {
        doc.change_page_content(page, data)
            .map_err(|error| error.to_string())?;
    }
    for (id, data) in forms {
        if let Ok(stream) = doc.get_object_mut(id).and_then(Object::as_stream_mut) {
            stream.set_plain_content(data);
        }
    }
    let catalog = doc.catalog_mut().map_err(|error| error.to_string())?;
    catalog.set("PMRFonts", Object::Dictionary(families.to_dictionary()));
    Ok(true)
}

/// The families a copy `rewrite` made draws with, `None` for another document.
pub fn copy_families(doc: &Document) -> Option<Families> {
    let catalog = doc.catalog().ok()?;
    let fonts = dict(doc, catalog.get(b"PMRFonts").ok()?)?;
    Some(Families::from_dictionary(fonts))
}

/// A letter to draw: where its em square goes in page space (`matrix`, the
/// text rendering matrix of one em), its text, its PDF advance in em, the
/// face and colour.
#[derive(Debug, Clone, PartialEq)]
pub struct Glyph {
    pub matrix: Matrix,
    pub text: String,
    pub advance: f64,
    pub family: String,
    pub bold: bool,
    pub italic: bool,
    pub rgb: [f64; 3],
}

#[derive(Clone)]
struct State<'a> {
    ctm: Matrix,
    rgb: [f64; 3],
    font: Option<Arc<FontInfo<'a>>>,
    size: f64,
    char_space: f64,
    word_space: f64,
    scale: f64,
    leading: f64,
    rise: f64,
}

fn rgb_of(operands: &[Object]) -> Option<[f64; 3]> {
    let values: Vec<f64> = operands.iter().filter_map(number).collect();
    match values.as_slice() {
        [gray] => Some([*gray; 3]),
        [r, g, b] => Some([*r, *g, *b]),
        [c, m, y, k] => Some([
            (1.0 - c) * (1.0 - k),
            (1.0 - m) * (1.0 - k),
            (1.0 - y) * (1.0 - k),
        ]),
        _ => None,
    }
}

fn matrix_of(values: &[f64]) -> Option<Matrix> {
    (values.len() == 6).then(|| {
        [
            values[0], values[1], values[2], values[3], values[4], values[5],
        ]
    })
}

struct Walk<'a, 'f> {
    doc: &'a Document,
    families: &'f Families,
    fonts: Fonts<'a>,
    glyphs: Vec<Glyph>,
}

impl<'a> Walk<'a, '_> {
    fn walk(
        &mut self,
        ops: &[Operation],
        resources: &'a Dictionary,
        base: State<'a>,
        depth: usize,
        seen: &mut HashSet<ObjectId>,
    ) {
        let mut state = base;
        let mut stack: Vec<State<'a>> = Vec::new();
        let mut tm = IDENTITY;
        let mut tlm = IDENTITY;
        let mut marked: Vec<bool> = Vec::new();
        for operation in ops {
            let operands = &operation.operands;
            let numbers: Vec<f64> = operands.iter().filter_map(number).collect();
            match operation.operator.as_str() {
                "q" => stack.push(state.clone()),
                "Q" => {
                    if let Some(saved) = stack.pop() {
                        state = saved;
                    }
                }
                "cm" => {
                    if let Some(m) = matrix_of(&numbers) {
                        state.ctm = multiply(&m, &state.ctm);
                    }
                }
                "g" | "rg" | "k" | "sc" | "scn" => {
                    if let Some(rgb) = rgb_of(operands) {
                        state.rgb = rgb;
                    }
                }
                "cs" => state.rgb = [0.0; 3],
                "BT" => {
                    tm = IDENTITY;
                    tlm = IDENTITY;
                }
                "Tf" => {
                    state.font = match operands.first() {
                        Some(Object::Name(name)) => self.fonts.lookup(self.doc, resources, name),
                        _ => None,
                    };
                    state.size = numbers.first().copied().unwrap_or(state.size);
                }
                "Tc" => state.char_space = numbers.first().copied().unwrap_or(0.0),
                "Tw" => state.word_space = numbers.first().copied().unwrap_or(0.0),
                "Tz" => state.scale = numbers.first().copied().unwrap_or(100.0) / 100.0,
                "TL" => state.leading = numbers.first().copied().unwrap_or(0.0),
                "Ts" => state.rise = numbers.first().copied().unwrap_or(0.0),
                "Td" | "TD" if numbers.len() == 2 => {
                    if operation.operator == "TD" {
                        state.leading = -numbers[1];
                    }
                    tlm = multiply(&[1.0, 0.0, 0.0, 1.0, numbers[0], numbers[1]], &tlm);
                    tm = tlm;
                }
                "Tm" => {
                    if let Some(m) = matrix_of(&numbers) {
                        tlm = m;
                        tm = tlm;
                    }
                }
                "T*" => {
                    tlm = multiply(&[1.0, 0.0, 0.0, 1.0, 0.0, -state.leading], &tlm);
                    tm = tlm;
                }
                "BMC" | "BDC" => marked.push(
                    operation.operator == "BMC"
                        && matches!(operands.first(), Some(Object::Name(tag)) if tag == TAG),
                ),
                "EMC" => {
                    marked.pop();
                }
                "Tj" | "TJ" | "'" | "\"" => {
                    if operation.operator == "'" || operation.operator == "\"" {
                        if operation.operator == "\"" && numbers.len() >= 2 {
                            state.word_space = numbers[0];
                            state.char_space = numbers[1];
                        }
                        tlm = multiply(&[1.0, 0.0, 0.0, 1.0, 0.0, -state.leading], &tlm);
                        tm = tlm;
                    }
                    let draw = marked.iter().any(|&tagged| tagged);
                    self.show(&state, &mut tm, &show_operands(operation), draw);
                }
                "Do" if depth < 8 => {
                    if let Some(Object::Name(name)) = operands.first() {
                        self.form(resources, name, &state, depth, seen);
                    }
                }
                _ => {}
            }
        }
    }

    fn form(
        &mut self,
        resources: &'a Dictionary,
        name: &[u8],
        state: &State<'a>,
        depth: usize,
        seen: &mut HashSet<ObjectId>,
    ) {
        let doc = self.doc;
        let Some(Object::Reference(id)) = resources
            .get(b"XObject")
            .ok()
            .and_then(|group| dict(doc, group))
            .and_then(|group| group.get(name).ok())
        else {
            return;
        };
        if !seen.insert(*id) {
            return;
        }
        if let Ok(Object::Stream(stream)) = doc.get_object(*id)
            && matches!(stream.dict.get(b"Subtype"), Ok(Object::Name(kind)) if kind == b"Form")
        {
            let data = stream
                .decompressed_content()
                .unwrap_or_else(|_| stream.content.clone());
            if let Ok(content) = Content::decode(&data) {
                let matrix = match get(doc, &stream.dict, b"Matrix") {
                    Some(Object::Array(values)) => {
                        let values: Vec<f64> = values
                            .iter()
                            .filter_map(|v| number(resolve(doc, v)))
                            .collect();
                        matrix_of(&values).unwrap_or(IDENTITY)
                    }
                    _ => IDENTITY,
                };
                let inner = match get(doc, &stream.dict, b"Resources") {
                    Some(Object::Dictionary(inner)) => inner,
                    _ => resources,
                };
                let mut base = state.clone();
                base.ctm = multiply(&matrix, &state.ctm);
                self.walk(&content.operations, inner, base, depth + 1, seen);
            }
        }
        seen.remove(id);
    }

    fn show(&mut self, state: &State<'a>, tm: &mut Matrix, items: &[Object], draw: bool) {
        let Some(info) = state.font.clone() else {
            return;
        };
        let (size, scale) = (state.size, state.scale);
        for item in items {
            match item {
                Object::String(bytes, _) => {
                    for (code, raw, text) in info.codes(bytes) {
                        let advance = info.width(code);
                        if draw
                            && let (Some(role), Some(cjk)) = (info.role, text_kind(&text))
                            && !text.trim().is_empty()
                        {
                            let em = [size * scale, 0.0, 0.0, size, 0.0, state.rise];
                            self.glyphs.push(Glyph {
                                matrix: multiply(&multiply(&em, tm), &state.ctm),
                                text,
                                advance,
                                family: self.families.family(role, cjk).to_owned(),
                                bold: info.bold,
                                italic: info.italic,
                                rgb: state.rgb,
                            });
                        }
                        let space = if raw.len() == 1 && raw[0] == 32 {
                            state.word_space
                        } else {
                            0.0
                        };
                        let tx = (advance * size + state.char_space + space) * scale;
                        *tm = multiply(&[1.0, 0.0, 0.0, 1.0, tx, 0.0], tm);
                    }
                }
                other => {
                    if let Some(adjust) = number(other) {
                        let tx = -adjust / 1000.0 * size * scale;
                        *tm = multiply(&[1.0, 0.0, 0.0, 1.0, tx, 0.0], tm);
                    }
                }
            }
        }
    }
}

/// The letters of page `index` (zero-based) of a copy `rewrite` made, to
/// draw over the page in its user space.
pub fn page_glyphs(doc: &Document, index: u32) -> Vec<Glyph> {
    let Some(families) = copy_families(doc) else {
        return Vec::new();
    };
    let Some(page) = doc.get_pages().get(&(index + 1)).copied() else {
        return Vec::new();
    };
    let resources = page_resources(doc, page);
    let data = doc.get_page_content(page);
    let Ok(content) = Content::decode(&data) else {
        return Vec::new();
    };
    let mut walk = Walk {
        doc,
        families: &families,
        fonts: Fonts::default(),
        glyphs: Vec::new(),
    };
    let base = State {
        ctm: IDENTITY,
        rgb: [0.0; 3],
        font: None,
        size: 0.0,
        char_space: 0.0,
        word_space: 0.0,
        scale: 1.0,
        leading: 0.0,
        rise: 0.0,
    };
    walk.walk(
        &content.operations,
        &resources,
        base,
        0,
        &mut HashSet::new(),
    );
    walk.glyphs
}

const NO_FAMILIES: Families = Families {
    text: [String::new(), String::new(), String::new()],
    cjk: [String::new(), String::new(), String::new()],
};

/// The document fonts for original documents and for translated pages.
static FAMILIES: Mutex<(Families, Families)> = Mutex::new((NO_FAMILIES, NO_FAMILIES));
static TRANSLATED: Mutex<Option<HashSet<String>>> = Mutex::new(None);
static COPIES: Mutex<Option<HashMap<(String, String), String>>> = Mutex::new(None);

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Sets the families of original documents and of translated pages.
pub fn set_families(original: Families, translated: Families) {
    *lock(&FAMILIES) = (original, translated);
}

fn translated_list() -> Result<std::path::PathBuf, String> {
    crate::store::cache_path("fonts", "translated-pages.txt")
}

fn with_translated<R>(action: impl FnOnce(&mut HashSet<String>) -> R) -> R {
    let mut guard = lock(&TRANSLATED);
    let set = guard.get_or_insert_with(|| {
        translated_list()
            .ok()
            .and_then(|path| std::fs::read_to_string(path).ok())
            .map(|text| text.lines().map(str::to_owned).collect())
            .unwrap_or_default()
    });
    action(set)
}

/// Notes that `id` is a page a translation kernel made, drawn with the
/// translated document's fonts.
pub fn mark_translated(id: &str) {
    let added = with_translated(|set| set.insert(id.to_owned()).then(|| set.clone()));
    if let Some(set) = added
        && let Ok(path) = translated_list()
    {
        let mut lines: Vec<&str> = set.iter().map(String::as_str).collect();
        lines.sort();
        let _ = crate::store::write_atomically(&path, lines.join("\n").as_bytes());
    }
}

/// The library document whose pages are drawn for `id`: `id` while no
/// document font applies to it, else its copy with those fonts (made once
/// per set of families and remembered across launches).
pub fn source_id(id: &str) -> Result<String, String> {
    let translated = with_translated(|set| set.contains(id));
    let families = {
        let both = lock(&FAMILIES);
        if translated {
            both.1.clone()
        } else {
            both.0.clone()
        }
    };
    if families.is_empty() {
        return Ok(id.to_owned());
    }
    let key = families.key();
    let cache_key = (id.to_owned(), key.clone());
    if let Some(copy) = lock(&COPIES)
        .get_or_insert_with(HashMap::new)
        .get(&cache_key)
    {
        return Ok(copy.clone());
    }
    let marker = crate::store::page_path(id, 0, 1)?.with_file_name(format!("fonts-{key}.txt"));
    let remembered = std::fs::read_to_string(&marker)
        .ok()
        .map(|text| text.trim().to_owned())
        .filter(|copy| {
            copy == "none" || crate::store::document_path(copy).is_ok_and(|path| path.exists())
        });
    let copy = match remembered {
        Some(copy) => copy,
        None => {
            let data = std::fs::read(crate::store::document_path(id)?)
                .map_err(|_| format!("Unknown document id {id:?}."))?;
            let copy = match make_copy(&data, &families)? {
                Some(bytes) => crate::import_translated(&bytes)?.id,
                None => "none".to_owned(),
            };
            let _ = crate::store::write_atomically(&marker, copy.as_bytes());
            copy
        }
    };
    let shown = if copy == "none" { id.to_owned() } else { copy };
    lock(&COPIES)
        .get_or_insert_with(HashMap::new)
        .insert(cache_key, shown.clone());
    Ok(shown)
}

/// The copies `source_id` made of `id`, for discarding them with it.
pub fn remembered_copies(id: &str) -> Vec<String> {
    let Ok(dir) = crate::store::page_path(id, 0, 1).map(|path| path.with_file_name("")) else {
        return Vec::new();
    };
    std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|entry| {
            let name = entry.file_name().to_string_lossy().into_owned();
            name.starts_with("fonts-") && name.ends_with(".txt")
        })
        .filter_map(|entry| std::fs::read_to_string(entry.path()).ok())
        .map(|text| text.trim().to_owned())
        .filter(|copy| copy != "none" && copy != id)
        .collect()
}

fn make_copy(data: &[u8], families: &Families) -> Result<Option<Vec<u8>>, String> {
    let mut doc = Document::load_mem(data).map_err(|error| error.to_string())?;
    if !rewrite(&mut doc, families, &platform::covers)? {
        return Ok(None);
    }
    let mut out = Vec::new();
    doc.save_to(&mut out).map_err(|error| error.to_string())?;
    Ok(Some(out))
}

static LOADED: Mutex<Vec<(String, Arc<Document>)>> = Mutex::new(Vec::new());

/// The letters to draw over page `index` of library document `id`: none
/// unless `id` is a copy `source_id` made.
pub fn glyphs_for(id: &str, index: u32) -> Vec<Glyph> {
    let known = lock(&COPIES)
        .as_ref()
        .is_some_and(|copies| copies.values().any(|copy| copy == id));
    if !known {
        return Vec::new();
    }
    let doc = {
        let mut loaded = lock(&LOADED);
        if let Some(position) = loaded.iter().position(|(known, _)| known == id) {
            let entry = loaded.remove(position);
            loaded.insert(0, entry);
            loaded[0].1.clone()
        } else {
            let Ok(path) = crate::store::document_path(id) else {
                return Vec::new();
            };
            let Ok(doc) = Document::load(&path) else {
                return Vec::new();
            };
            if copy_families(&doc).is_none() {
                return Vec::new();
            }
            let doc = Arc::new(doc);
            loaded.insert(0, (id.to_owned(), doc.clone()));
            loaded.truncate(2);
            doc
        }
    };
    page_glyphs(&doc, index)
}

#[cfg(target_os = "macos")]
pub mod platform {
    use super::Glyph;
    use objc2_core_foundation::{CFRetained, CFString, CGAffineTransform, CGPoint, CGSize};
    use objc2_core_graphics::{CGContext, CGGlyph};
    use objc2_core_text::{CTFont, CTFontOrientation, CTFontSymbolicTraits};
    use std::collections::HashMap;
    use std::ptr::NonNull;
    use std::sync::Mutex;

    fn font(family: &str, size: f64) -> Option<CFRetained<CTFont>> {
        let font =
            unsafe { CTFont::with_name(&CFString::from_str(family), size, std::ptr::null()) };
        let found = unsafe { font.family_name() }.to_string();
        found.eq_ignore_ascii_case(family).then_some(font)
    }

    fn styled(family: &str, size: f64, bold: bool, italic: bool) -> Option<CFRetained<CTFont>> {
        let base = font(family, size)?;
        let mut traits = CTFontSymbolicTraits::empty();
        if bold {
            traits |= CTFontSymbolicTraits::TraitBold;
        }
        if italic {
            traits |= CTFontSymbolicTraits::TraitItalic;
        }
        if traits.is_empty() {
            return Some(base);
        }
        let mask = CTFontSymbolicTraits::TraitBold | CTFontSymbolicTraits::TraitItalic;
        Some(
            unsafe { base.copy_with_symbolic_traits(size, std::ptr::null(), traits, mask) }
                .unwrap_or(base),
        )
    }

    fn glyph(font: &CTFont, text: &str) -> Option<CGGlyph> {
        let mut units: Vec<u16> = text.encode_utf16().collect();
        if units.is_empty() || units.len() > 2 {
            return None;
        }
        let mut glyphs = [0 as CGGlyph; 2];
        let found = unsafe {
            font.glyphs_for_characters(
                NonNull::new(units.as_mut_ptr())?,
                NonNull::new(glyphs.as_mut_ptr())?,
                units.len() as isize,
            )
        };
        (found && glyphs[0] != 0).then_some(glyphs[0])
    }

    static COVERAGE: Mutex<Option<HashMap<(String, String), bool>>> = Mutex::new(None);

    /// Whether the installed `family` has a glyph for `text`.
    pub fn covers(family: &str, text: &str) -> bool {
        let key = (family.to_owned(), text.to_owned());
        let mut cache = super::lock(&COVERAGE);
        let cache = cache.get_or_insert_with(HashMap::new);
        if let Some(known) = cache.get(&key) {
            return *known;
        }
        let covered = font(family, 12.0).is_some_and(|font| glyph(&font, text).is_some());
        cache.insert(key, covered);
        covered
    }

    /// Draws `glyphs` into `context`, whose CTM maps the page's user space:
    /// each letter on its PDF origin, `matrix` giving its size, slant and
    /// direction, narrowed when the installed face is wider than the PDF's
    /// advance (Electron's substitution keeps every letter's place).
    pub fn paint(context: &CGContext, glyphs: &[Glyph]) {
        type Key = (String, bool, bool, i64);
        let mut faces: HashMap<Key, Option<CFRetained<CTFont>>> = HashMap::new();
        for item in glyphs {
            let [a, b, c, d, e, f] = item.matrix;
            let size = c.hypot(d);
            if size.is_nan() || size < 0.01 {
                continue;
            }
            let face = faces
                .entry((
                    item.family.clone(),
                    item.bold,
                    item.italic,
                    (size * 4.0).round() as i64,
                ))
                .or_insert_with(|| styled(&item.family, size, item.bold, item.italic));
            let Some(face) = face.as_ref() else {
                continue;
            };
            let Some(mut id) = glyph(face, &item.text) else {
                continue;
            };
            let mut advance = CGSize::new(0.0, 0.0);
            unsafe {
                face.advances_for_glyphs(
                    CTFontOrientation::Horizontal,
                    NonNull::from(&mut id),
                    &mut advance,
                    1,
                )
            };
            let em = advance.width / size;
            let squeeze = if item.advance > 0.0 && em > item.advance {
                item.advance / em
            } else {
                1.0
            };
            CGContext::save_g_state(Some(context));
            CGContext::concat_ctm(
                Some(context),
                CGAffineTransform {
                    a: a / size,
                    b: b / size,
                    c: c / size,
                    d: d / size,
                    tx: e,
                    ty: f,
                },
            );
            CGContext::scale_ctm(Some(context), squeeze, 1.0);
            CGContext::set_text_matrix(
                Some(context),
                CGAffineTransform {
                    a: 1.0,
                    b: 0.0,
                    c: 0.0,
                    d: 1.0,
                    tx: 0.0,
                    ty: 0.0,
                },
            );
            CGContext::set_rgb_fill_color(
                Some(context),
                item.rgb[0],
                item.rgb[1],
                item.rgb[2],
                1.0,
            );
            let mut origin = CGPoint::new(0.0, 0.0);
            unsafe {
                face.draw_glyphs(
                    NonNull::from(&mut id),
                    NonNull::from(&mut origin),
                    1,
                    context,
                )
            };
            CGContext::restore_g_state(Some(context));
        }
    }
}

#[cfg(not(target_os = "macos"))]
pub mod platform {
    pub fn covers(_family: &str, _text: &str) -> bool {
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roles_follow_electrons_names_and_flags() {
        assert_eq!(font_role("ABCDEF+Times-Roman", 0), Some(Role::Serif));
        assert_eq!(font_role("Helvetica-Bold", 0), Some(Role::Sans));
        assert_eq!(font_role("CMTT10", 0), Some(Role::Mono));
        assert_eq!(font_role("CMR10", 0), Some(Role::Serif));
        assert_eq!(font_role("CMMI10", 0), None);
        assert_eq!(font_role("Symbol", 0), None);
        assert_eq!(font_role("Unnamed", SERIF_FLAG), Some(Role::Serif));
        assert_eq!(font_role("Unnamed", FIXED_PITCH), Some(Role::Mono));
        assert_eq!(font_role("Unnamed", 0), Some(Role::Sans));
        assert_eq!(font_style("Times-BoldItalic", 0), (true, true));
        assert_eq!(font_style("CMBX12", 0), (true, false));
        assert_eq!(font_style("Times-Roman", 0), (false, false));
    }

    #[test]
    fn kinds_keep_math_and_symbols() {
        assert_eq!(text_kind("a"), Some(false));
        assert_eq!(text_kind("中"), Some(true));
        assert_eq!(text_kind("，"), Some(true));
        assert_eq!(text_kind("∑"), None);
        assert_eq!(text_kind("\u{1D465}"), None);
        assert_eq!(text_kind(""), None);
    }

    fn pdf(content: &str, font: &str) -> Vec<u8> {
        let objects = [
            "<< /Type /Catalog /Pages 2 0 R >>".to_owned(),
            "<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_owned(),
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>".to_owned(),
            font.to_owned(),
            format!("<< /Length {} >>\nstream\n{content}\nendstream", content.len()),
        ];
        let mut out = String::from("%PDF-1.4\n");
        let mut offsets = Vec::new();
        for (index, object) in objects.iter().enumerate() {
            offsets.push(out.len());
            out += &format!("{} 0 obj\n{object}\nendobj\n", index + 1);
        }
        let xref = out.len();
        out += &format!("xref\n0 {}\n0000000000 65535 f \n", objects.len() + 1);
        for offset in offsets {
            out += &format!("{offset:010} 00000 n \n");
        }
        out += &format!(
            "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n",
            objects.len() + 1
        );
        out.into_bytes()
    }

    const TIMES: &str = "<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding /WinAnsiEncoding /FirstChar 32 /LastChar 126 /Widths [250 333 408 500 500 833 778 180 333 333 500 564 250 333 250 278 500 500 500 500 500 500 500 500 500 500 278 278 564 564 564 444 921 722 667 667 722 611 556 722 722 333 389 722 611 889 722 722 556 722 667 556 611 722 722 944 722 722 611 333 278 333 469 500 333 444 500 444 500 444 333 500 500 278 278 500 278 778 500 500 500 500 333 389 278 500 444 722 500 500 444 480 200 480 541] >>";

    fn serif(name: &str) -> Families {
        Families {
            text: [name.to_owned(), String::new(), String::new()],
            cjk: Default::default(),
        }
    }

    #[test]
    fn letters_are_hidden_in_place_and_drawn_where_they_stood() {
        let data = pdf(
            "BT /F1 10 Tf 72 700 Td 0.2 0 0 rg [(Ab) -500 (c\\(1\\))] TJ ET",
            TIMES,
        );
        let mut doc = Document::load_mem(&data).unwrap();
        let covers = |_: &str, text: &str| text != "(";
        assert!(rewrite(&mut doc, &serif("Georgia"), &covers).unwrap());
        let page = *doc.get_pages().get(&1).unwrap();
        let content = Content::decode(&doc.get_page_content(page)).unwrap();
        let operators: Vec<&str> = content
            .operations
            .iter()
            .map(|op| op.operator.as_str())
            .collect();
        assert_eq!(
            operators,
            [
                "BT", "Tf", "Td", "rg", "BMC", "Tr", "TJ", "Tr", "EMC", "TJ", "BMC", "Tr", "TJ",
                "Tr", "EMC", "ET"
            ]
        );
        let mut out = Vec::new();
        doc.save_to(&mut out).unwrap();
        let copy = Document::load_mem(&out).unwrap();
        assert_eq!(copy_families(&copy), Some(serif("Georgia")));
        let glyphs = page_glyphs(&copy, 0);
        let texts: Vec<&str> = glyphs.iter().map(|g| g.text.as_str()).collect();
        assert_eq!(texts, ["A", "b", "c", "1", ")"]);
        assert!(
            glyphs
                .iter()
                .all(|g| g.family == "Georgia" && g.rgb == [0.2, 0.0, 0.0])
        );
        let x: Vec<f64> = glyphs
            .iter()
            .map(|g| (g.matrix[4] * 100.0).round() / 100.0)
            .collect();
        assert_eq!(x, [72.0, 79.22, 89.22, 96.99, 101.99]);
        assert!(
            glyphs
                .iter()
                .all(|g| g.matrix[5] == 700.0 && g.matrix[3] == 10.0)
        );
        assert_eq!(glyphs[0].advance, 0.722);
    }

    #[test]
    fn nothing_changes_without_a_family_or_for_invisible_text() {
        let data = pdf("BT /F1 10 Tf 3 Tr 72 700 Td (Hidden OCR) Tj ET", TIMES);
        let mut doc = Document::load_mem(&data).unwrap();
        assert!(!rewrite(&mut doc, &serif("Georgia"), &|_, _| true).unwrap());
        let data = pdf("BT /F1 10 Tf 72 700 Td (Shown) Tj ET", TIMES);
        let mut doc = Document::load_mem(&data).unwrap();
        let sans_only = Families {
            text: [String::new(), "Helvetica".into(), String::new()],
            cjk: Default::default(),
        };
        assert!(!rewrite(&mut doc, &sans_only, &|_, _| true).unwrap());
        let math = "<< /Type /Font /Subtype /Type1 /BaseFont /CMMI10 /FirstChar 32 /LastChar 126 /Widths [500] >>";
        let data = pdf("BT /F1 10 Tf 72 700 Td (x) Tj ET", math);
        let mut doc = Document::load_mem(&data).unwrap();
        assert!(!rewrite(&mut doc, &serif("Georgia"), &|_, _| true).unwrap());
    }

    #[test]
    fn quote_operators_keep_their_line_moves() {
        let data = pdf("BT /F1 10 Tf 14 TL 72 700 Td (A) ' 2 1 (B) \" ET", TIMES);
        let mut doc = Document::load_mem(&data).unwrap();
        assert!(rewrite(&mut doc, &serif("Georgia"), &|_, _| true).unwrap());
        let mut out = Vec::new();
        doc.save_to(&mut out).unwrap();
        let glyphs = page_glyphs(&Document::load_mem(&out).unwrap(), 0);
        let at: Vec<(f64, f64)> = glyphs.iter().map(|g| (g.matrix[4], g.matrix[5])).collect();
        assert_eq!(at, [(72.0, 686.0), (72.0, 672.0)]);
    }
}
