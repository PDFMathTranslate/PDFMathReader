//! EPUB books as paged documents, as Electron's `epub-package.mjs` and `epub-converter.mjs`:
//! the archive is read (no ZIP64, no encryption, at most 20 000 entries and 1 GB), its package
//! gives the title, the spine of chapters and the table of contents, and each chapter becomes
//! a run of A5 pages that start on a new page. Electron prints the chapters with Chromium; this
//! app has no HTML printer, so the chapters' XHTML is read into blocks of styled text, images
//! and rules here and laid out with Core Text (`epub_layout`). The book's original file is
//! never changed.

pub use crate::epub_css::Align;
use crate::epub_css::{
    Color, Decls, Element, FontFace, Length, Node, Rule, cascade, first_letter, font_faces, sheet,
};
use regex::Regex;
use std::collections::HashMap;
use std::io::Read;
use std::sync::LazyLock;

const MAX_ENTRIES: usize = 20_000;
const MAX_UNCOMPRESSED_BYTES: usize = 1024 * 1024 * 1024;
const RENDERABLE_TYPES: [&str; 3] = ["application/xhtml+xml", "text/html", "image/svg+xml"];

fn u16_at(data: &[u8], at: usize) -> Option<usize> {
    Some(u16::from_le_bytes(data.get(at..at + 2)?.try_into().ok()?) as usize)
}

fn u32_at(data: &[u8], at: usize) -> Option<usize> {
    Some(u32::from_le_bytes(data.get(at..at + 4)?.try_into().ok()?) as usize)
}

/// An archive name as a normalized relative path, or `None` when it would leave the archive.
pub fn safe_path(name: &str) -> Option<String> {
    if name.is_empty() || name.contains('\0') || name.contains('\\') {
        return None;
    }
    let mut parts: Vec<&str> = Vec::new();
    for part in name.trim_start_matches('/').split('/') {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            part => parts.push(part),
        }
    }
    (!parts.is_empty()).then(|| parts.join("/"))
}

struct Entry {
    flags: usize,
    method: usize,
    compressed: usize,
    size: usize,
    local: usize,
}

/// A ZIP archive read in memory.
pub struct Zip<'a> {
    data: &'a [u8],
    entries: HashMap<String, Entry>,
}

impl<'a> Zip<'a> {
    pub fn open(data: &'a [u8]) -> Result<Self, String> {
        let damaged = || "This EPUB archive is damaged.".to_owned();
        let floor = data.len().saturating_sub(0xffff + 22);
        let end = (floor..data.len().saturating_sub(21))
            .rev()
            .find(|&at| u32_at(data, at) == Some(0x0605_4b50))
            .ok_or("This EPUB is not a readable ZIP archive.")?;
        let count = u16_at(data, end + 10).ok_or_else(damaged)?;
        let mut offset = u32_at(data, end + 16).ok_or_else(damaged)?;
        if count == 0xffff || offset == 0xffff_ffff {
            return Err("ZIP64 EPUB files are not supported.".into());
        }
        if count > MAX_ENTRIES {
            return Err("This EPUB contains too many files.".into());
        }
        let mut entries = HashMap::new();
        let mut total = 0usize;
        for _ in 0..count {
            if u32_at(data, offset) != Some(0x0201_4b50) {
                return Err(damaged());
            }
            let field = |at: usize| u16_at(data, offset + at).ok_or_else(damaged);
            let wide = |at: usize| u32_at(data, offset + at).ok_or_else(damaged);
            let (name_length, extra, comment) = (field(28)?, field(30)?, field(32)?);
            let raw = data
                .get(offset + 46..offset + 46 + name_length)
                .ok_or_else(damaged)?;
            let raw = String::from_utf8_lossy(raw).into_owned();
            let entry = Entry {
                flags: field(8)?,
                method: field(10)?,
                compressed: wide(20)?,
                size: wide(24)?,
                local: wide(42)?,
            };
            offset += 46 + name_length + extra + comment;
            let Some(name) = safe_path(&raw).filter(|_| !raw.ends_with('/')) else {
                continue;
            };
            total += entry.size;
            if total > MAX_UNCOMPRESSED_BYTES {
                return Err("This EPUB expands beyond 1 GB.".into());
            }
            entries.insert(name, entry);
        }
        Ok(Zip { data, entries })
    }

    pub fn has(&self, name: &str) -> bool {
        self.entries.contains_key(name)
    }

    pub fn read(&self, name: &str) -> Result<Vec<u8>, String> {
        let damaged = || "This EPUB archive is damaged.".to_owned();
        let entry = self
            .entries
            .get(name)
            .ok_or_else(|| format!("Missing EPUB file: {name}"))?;
        if entry.flags & 1 != 0 {
            return Err("Encrypted EPUB files are not supported.".into());
        }
        if u32_at(self.data, entry.local) != Some(0x0403_4b50) {
            return Err(damaged());
        }
        let start = entry.local
            + 30
            + u16_at(self.data, entry.local + 26).ok_or_else(damaged)?
            + u16_at(self.data, entry.local + 28).ok_or_else(damaged)?;
        let packed = self
            .data
            .get(start..start + entry.compressed)
            .ok_or("This EPUB archive is truncated.")?;
        let bytes = match entry.method {
            0 => packed.to_vec(),
            8 => {
                let mut out = Vec::with_capacity(entry.size);
                flate2::read::DeflateDecoder::new(packed)
                    .take(entry.size as u64 + 1)
                    .read_to_end(&mut out)
                    .map_err(|_| damaged())?;
                out
            }
            _ => return Err("This EPUB uses an unsupported compression method.".into()),
        };
        if bytes.len() != entry.size {
            return Err(damaged());
        }
        Ok(bytes)
    }

    pub fn read_text(&self, name: &str) -> Result<String, String> {
        Ok(String::from_utf8_lossy(&self.read(name)?).into_owned())
    }
}

/// `&amp;`, `&#160;` and the like as their characters (unknown ones stay as written).
pub fn decode_entities(value: &str) -> String {
    static ENTITY: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"&(#[xX][0-9a-fA-F]+|#\d+|[a-zA-Z]+);").unwrap());
    ENTITY
        .replace_all(value, |caps: &regex::Captures| {
            let entity = &caps[1];
            let named = match entity.to_ascii_lowercase().as_str() {
                "amp" => Some('&'),
                "lt" => Some('<'),
                "gt" => Some('>'),
                "quot" => Some('"'),
                "apos" => Some('\''),
                "nbsp" => Some('\u{a0}'),
                "mdash" => Some('—'),
                "ndash" => Some('–'),
                "hellip" => Some('…'),
                "lsquo" => Some('‘'),
                "rsquo" => Some('’'),
                "ldquo" => Some('“'),
                "rdquo" => Some('”'),
                "copy" => Some('©'),
                "shy" => Some('\u{ad}'),
                _ => None,
            };
            let code = if let Some(hex) = entity.strip_prefix("#x").or(entity.strip_prefix("#X")) {
                u32::from_str_radix(hex, 16).ok()
            } else {
                entity.strip_prefix('#').and_then(|n| n.parse().ok())
            };
            named
                .or_else(|| code.and_then(char::from_u32))
                .map(String::from)
                .unwrap_or_else(|| caps[0].to_owned())
        })
        .into_owned()
}

/// The text of markup: tags dropped, entities decoded, white space collapsed.
pub fn text_content(value: &str) -> String {
    static CDATA: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"<!\[CDATA\[([\s\S]*?)\]\]>").unwrap());
    static TAG: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"<[^>]*>").unwrap());
    let plain = TAG
        .replace_all(&CDATA.replace_all(value, "$1"), "")
        .into_owned();
    decode_entities(&plain)
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// A tag's attributes, names in lower case.
pub fn attributes(tag: &str) -> HashMap<String, String> {
    static ATTRIBUTE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r#"([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')"#).unwrap());
    ATTRIBUTE
        .captures_iter(tag)
        .map(|caps| {
            let value = caps.get(2).or(caps.get(3)).map_or("", |m| m.as_str());
            (caps[1].to_ascii_lowercase(), decode_entities(value))
        })
        .collect()
}

/// Every start tag named `name` (any namespace prefix), as written.
fn tags<'x>(xml: &'x str, name: &str) -> Vec<&'x str> {
    Regex::new(&format!(r"(?i)<(?:[\w-]+:)?{name}\b[^>]*>"))
        .unwrap()
        .find_iter(xml)
        .map(|m| m.as_str())
        .collect()
}

fn percent_decode(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%'
            && let Some(byte) = value
                .get(index + 1..index + 3)
                .and_then(|hex| u8::from_str_radix(hex, 16).ok())
        {
            out.push(byte);
            index += 3;
            continue;
        }
        out.push(bytes[index]);
        index += 1;
    }
    String::from_utf8(out).unwrap_or_else(|_| value.to_owned())
}

/// `href` from the file `base` as an archive path and its fragment; `None` for a URL with a
/// scheme or a path that leaves the archive.
pub fn resolve_href(base: &str, href: &str) -> Option<(String, String)> {
    static SCHEME: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^[a-zA-Z][a-zA-Z\d+.-]*:").unwrap());
    if SCHEME.is_match(href) {
        return None;
    }
    let (path, fragment) = href.split_once('#').unwrap_or((href, ""));
    let decoded = percent_decode(path);
    let joined = if decoded.is_empty() {
        base.to_owned()
    } else {
        match base.rfind('/') {
            Some(slash) => format!("{}/{decoded}", &base[..slash]),
            None => decoded,
        }
    };
    Some((safe_path(&joined)?, fragment.to_owned()))
}

/// An entry of the book's table of contents.
#[derive(Debug, Clone, PartialEq)]
pub struct TocEntry {
    pub title: String,
    pub path: String,
    pub fragment: String,
    pub depth: usize,
}

/// What a book's package says: its title, language, chapters in reading order and contents.
#[derive(Debug, Clone, PartialEq)]
pub struct Package {
    pub title: String,
    pub language: String,
    pub spine: Vec<String>,
    pub toc: Vec<TocEntry>,
}

fn navigation_entries(xml: &str, base: &str) -> Vec<TocEntry> {
    static TOC_NAV: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(
            r#"(?is)<nav\b[^>]*epub:type\s*=\s*["'][^"']*\btoc\b[^"']*["'][^>]*>(.*?)</nav>"#,
        )
        .unwrap()
    });
    static ANY_NAV: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?is)<nav\b[^>]*>(.*?)</nav>").unwrap());
    static LINK: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?is)<a\b([^>]*)>(.*?)</a>").unwrap());
    static OPEN: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)<ol\b").unwrap());
    static CLOSE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)</ol>").unwrap());
    let Some(body) = TOC_NAV
        .captures(xml)
        .or_else(|| ANY_NAV.captures(xml))
        .map(|caps| caps.get(1).unwrap().as_str())
    else {
        return Vec::new();
    };
    LINK.captures_iter(body)
        .filter_map(|caps| {
            let before = &body[..caps.get(0).unwrap().start()];
            let depth = OPEN.find_iter(before).count() as isize
                - CLOSE.find_iter(before).count() as isize
                - 1;
            let href = attributes(&caps[1]).remove("href")?;
            let (path, fragment) = resolve_href(base, &href)?;
            let title = text_content(&caps[2]);
            (!title.is_empty()).then(|| TocEntry {
                title,
                path,
                fragment,
                depth: depth.max(0) as usize,
            })
        })
        .collect()
}

fn ncx_entries(xml: &str, base: &str) -> Vec<TocEntry> {
    static TOKEN: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i)<(/?)(?:[\w-]+:)?(navPoint|text|content)\b([^>]*?)/?>").unwrap()
    });
    static TEXT_END: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)</(?:[\w-]+:)?text>").unwrap());
    let mut entries: Vec<TocEntry> = Vec::new();
    let mut stack: Vec<usize> = Vec::new();
    for caps in TOKEN.captures_iter(xml) {
        let closing = !caps[1].is_empty();
        match caps[2].to_ascii_lowercase().as_str() {
            "navpoint" if closing => {
                stack.pop();
            }
            "navpoint" => {
                stack.push(entries.len());
                entries.push(TocEntry {
                    title: String::new(),
                    path: String::new(),
                    fragment: String::new(),
                    depth: stack.len() - 1,
                });
            }
            "text" if !closing => {
                if let Some(&top) = stack.last()
                    && entries[top].title.is_empty()
                {
                    let start = caps.get(0).unwrap().end();
                    let end = TEXT_END
                        .find(&xml[start..])
                        .map_or(start, |m| start + m.start());
                    entries[top].title = text_content(&xml[start..end]);
                }
            }
            "content" if !closing => {
                if let Some(&top) = stack.last()
                    && entries[top].path.is_empty()
                    && let Some(src) = attributes(&caps[3]).remove("src")
                    && let Some((path, fragment)) = resolve_href(base, &src)
                {
                    entries[top].path = path;
                    entries[top].fragment = fragment;
                }
            }
            _ => {}
        }
    }
    entries
        .into_iter()
        .filter(|entry| !entry.title.is_empty() && !entry.path.is_empty())
        .collect()
}

struct Item {
    path: String,
    media_type: String,
    properties: Vec<String>,
}

/// Reads a book's container and package, as Electron's `readEPUBPackage`.
pub fn read_package(zip: &Zip) -> Result<Package, String> {
    if !zip.has("META-INF/container.xml") {
        return Err("This EPUB has no container manifest.".into());
    }
    let container = zip.read_text("META-INF/container.xml")?;
    let package_path = tags(&container, "rootfile")
        .into_iter()
        .map(attributes)
        .find(|attrs| {
            attrs
                .get("media-type")
                .is_none_or(|kind| kind == "application/oebps-package+xml")
        })
        .and_then(|attrs| safe_path(attrs.get("full-path")?))
        .filter(|path| zip.has(path))
        .ok_or("This EPUB has no package document.")?;
    let opf = zip.read_text(&package_path)?;
    let mut manifest: HashMap<String, Item> = HashMap::new();
    for tag in tags(&opf, "item") {
        let attrs = attributes(tag);
        if let (Some(id), Some((path, _))) = (
            attrs.get("id"),
            attrs
                .get("href")
                .and_then(|href| resolve_href(&package_path, href)),
        ) {
            manifest.insert(
                id.clone(),
                Item {
                    path,
                    media_type: attrs
                        .get("media-type")
                        .map(|kind| kind.to_ascii_lowercase())
                        .unwrap_or_default(),
                    properties: attrs
                        .get("properties")
                        .map(|p| p.split_whitespace().map(str::to_owned).collect())
                        .unwrap_or_default(),
                },
            );
        }
    }
    let spine: Vec<String> = tags(&opf, "itemref")
        .into_iter()
        .map(attributes)
        .filter(|attrs| attrs.get("linear").is_none_or(|linear| linear != "no"))
        .filter_map(|attrs| manifest.get(attrs.get("idref")?))
        .filter(|item| RENDERABLE_TYPES.contains(&item.media_type.as_str()) && zip.has(&item.path))
        .map(|item| item.path.clone())
        .collect();
    if spine.is_empty() {
        return Err("This EPUB has no readable chapters.".into());
    }
    if zip.has("META-INF/encryption.xml") {
        let encryption = zip.read_text("META-INF/encryption.xml")?;
        let encrypted: Vec<String> = tags(&encryption, "CipherReference")
            .into_iter()
            .filter_map(|tag| safe_path(&percent_decode(attributes(tag).get("uri")?)))
            .collect();
        if spine.iter().any(|path| encrypted.contains(path)) {
            return Err("DRM-protected EPUB files are not supported.".into());
        }
    }
    let mut toc = manifest
        .values()
        .find(|item| item.properties.iter().any(|p| p == "nav") && zip.has(&item.path))
        .and_then(|nav| {
            Some(navigation_entries(
                &zip.read_text(&nav.path).ok()?,
                &nav.path,
            ))
        })
        .unwrap_or_default();
    if toc.is_empty() {
        let spine_tag = tags(&opf, "spine").into_iter().next().unwrap_or("");
        let ncx = attributes(spine_tag)
            .get("toc")
            .and_then(|id| manifest.get(id))
            .or_else(|| {
                manifest
                    .values()
                    .find(|item| item.media_type == "application/x-dtbncx+xml")
            });
        if let Some(ncx) = ncx.filter(|item| zip.has(&item.path)) {
            toc = ncx_entries(&zip.read_text(&ncx.path)?, &ncx.path);
        }
    }
    let metadata = |name: &str| {
        Regex::new(&format!(r"(?is)<dc:{name}\b[^>]*>(.*?)</dc:{name}>"))
            .unwrap()
            .captures(&opf)
            .map(|caps| text_content(&caps[1]))
            .unwrap_or_default()
    };
    Ok(Package {
        title: metadata("title"),
        language: metadata("language"),
        spine,
        toc,
    })
}

/// A piece of text with one style.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Run {
    pub text: String,
    pub bold: bool,
    pub italic: bool,
    pub mono: bool,
    /// 1 for a superscript, -1 for a subscript.
    pub script: i8,
    /// The font size in points a style sheet gave the text; `None` for the paragraph's own.
    pub size: Option<f32>,
    /// Where a link in the text goes: `path#fragment` in the archive, or a web address.
    pub link: Option<String>,
    /// The style sheets' `font-family` list; `None` for Times (or Menlo for code).
    pub family: Option<Vec<String>>,
}

/// What a paragraph is, which sets its font size, spacing and indent.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Kind {
    Body,
    Heading(u8),
    Pre,
    Quote,
    Caption,
    /// A list item at a nesting depth (1 for a top-level list).
    Item(u8),
}

/// What a book's style sheets change of a paragraph, in points; `None` keeps the kind's own.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Para {
    pub align: Option<Align>,
    /// The first line's indent.
    pub indent: Option<f32>,
    pub before: Option<f32>,
    pub after: Option<f32>,
    /// Left margins of the paragraph and the blocks around it, added to the kind's indent.
    pub left: f32,
}

/// An image of a chapter: its archive path, the size the book gives it in points (either may
/// be missing, the other then follows the image's shape), where its line puts it, and whether
/// it floats to a side with the text beside it.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Picture {
    pub path: String,
    pub width: Option<f32>,
    pub height: Option<f32>,
    pub align: Option<Align>,
    /// The line's start: left margins and the first-line indent.
    pub left: f32,
    pub float: Option<Align>,
    /// A floating image's margin on the side of the text beside it, in points.
    pub margin: f32,
    /// The margins of the block it stands in, in points.
    pub before: f32,
    pub after: f32,
}

/// A table cell.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Cell {
    /// A `th`: bold and centred.
    pub header: bool,
    pub align: Option<Align>,
    /// The style sheets' padding in points, top and bottom then left and right.
    pub padding: Option<(f32, f32)>,
    /// Its border's colour on each side (top, right, bottom, left): the cell's own, else the
    /// table's; `None` draws in the text's colour, black.
    pub border_color: [Option<Color>; 4],
    pub runs: Vec<Run>,
}

/// A block of a chapter.
#[derive(Debug, Clone, PartialEq)]
pub enum Block {
    Text {
        kind: Kind,
        runs: Vec<Run>,
        para: Para,
    },
    /// An image of the archive.
    Image(Picture),
    /// A horizontal rule.
    Rule,
    /// A table's rows of cells, with lines around the cells when the book draws borders, which
    /// adjacent cells share when the book collapses them; `para` keeps its margins.
    Table {
        rows: Vec<Vec<Cell>>,
        borders: bool,
        collapse: bool,
        para: Para,
    },
    /// Where an element with an id starts, as `path#id`, for links to it.
    Anchor(String),
}

const SKIPPED: [&str; 6] = ["head", "script", "style", "title", "template", "noscript"];
const BLOCKS: [&str; 31] = [
    "p",
    "div",
    "section",
    "article",
    "header",
    "footer",
    "aside",
    "nav",
    "main",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "li",
    "ul",
    "ol",
    "dl",
    "dt",
    "dd",
    "blockquote",
    "pre",
    "figure",
    "figcaption",
    "table",
    "tr",
    "td",
    "th",
    "body",
    "caption",
];
const BOLD: [&str; 10] = [
    "b", "strong", "h1", "h2", "h3", "h4", "h5", "h6", "th", "dt",
];
const ITALIC: [&str; 5] = ["i", "em", "cite", "var", "dfn"];

fn local_name(name: &str) -> String {
    name.rsplit(':').next().unwrap_or(name).to_ascii_lowercase()
}

/// Chromium's default font size of a tag against its parent's.
fn tag_scale(name: &str) -> f32 {
    match name {
        "h1" => 2.0,
        "h2" => 1.5,
        "h3" => 1.17,
        "h5" => 0.83,
        "h6" => 0.67,
        "small" => 0.83,
        "big" => 1.2,
        _ => 1.0,
    }
}

/// Chromium's default top and bottom margin of a block tag, in `em`; read when a style sheet
/// changed the block's font size, as the layout's own margins assume the default size.
fn tag_margin(name: &str) -> Option<f32> {
    Some(match name {
        "h1" => 0.67,
        "h2" => 0.83,
        "h3" => 1.0,
        "h4" => 1.33,
        "h5" => 1.67,
        "h6" => 2.33,
        "p" | "blockquote" | "ul" | "ol" | "dl" | "pre" | "figure" => 1.0,
        _ => return None,
    })
}

/// An open element: what selectors see of it, its declarations and font size.
#[derive(Debug, Clone, Default)]
struct Open {
    element: Element,
    decls: Decls,
    /// Font size in points.
    size: f32,
    /// Whether a style sheet set a font size here or above.
    sized: bool,
    /// `display: none`: its content is left out.
    hidden: bool,
    /// Opened inside content that is left out.
    inert: bool,
    link: Option<String>,
    /// Where it stands among its parent's children.
    index: usize,
    /// Its `::first-letter` declarations.
    first_letter: Option<Decls>,
}

/// A table being read: rows so far, the open cell, and blocks found in it outside any cell.
#[derive(Default)]
struct TableBuild {
    rows: Vec<Vec<Cell>>,
    cell: Option<Cell>,
    borders: bool,
    collapse: bool,
    /// The table's own border colours, which its cells take where they set none.
    border_color: [Option<Color>; 4],
    para: Para,
    before: Vec<Block>,
    after: Vec<Block>,
}

struct Reader {
    base: String,
    rules: Vec<Rule>,
    stack: Vec<String>,
    open: Vec<Open>,
    /// The elements under the document and under each open element so far, for selectors
    /// that look at earlier siblings.
    children: Vec<Vec<Element>>,
    blocks: Vec<Block>,
    runs: Vec<Run>,
    kind: Kind,
    skip: usize,
    counters: Vec<usize>,
    anchors: Vec<String>,
    table: Option<TableBuild>,
    tables: usize,
}

impl Reader {
    fn kind_now(&self) -> Kind {
        for name in self.stack.iter().rev() {
            match name.as_str() {
                "h1" | "h2" | "h3" | "h4" | "h5" | "h6" => {
                    return Kind::Heading(name.as_bytes()[1] - b'0');
                }
                "pre" => return Kind::Pre,
                "figcaption" | "caption" => return Kind::Caption,
                "li" => {
                    let depth = self
                        .stack
                        .iter()
                        .filter(|n| *n == "ul" || *n == "ol")
                        .count();
                    return Kind::Item(depth.clamp(1, 6) as u8);
                }
                "blockquote" => return Kind::Quote,
                _ => {}
            }
        }
        Kind::Body
    }

    fn has(&self, names: &[&str]) -> bool {
        self.stack.iter().any(|name| names.contains(&name.as_str()))
    }

    /// Where a block goes: in a table, before or after it; else the chapter.
    fn emit(&mut self, block: Block) {
        match &mut self.table {
            Some(table) if table.rows.is_empty() => table.before.push(block),
            Some(table) => table.after.push(block),
            None => self.blocks.push(block),
        }
    }

    /// The paragraph style of the open blocks: the innermost one's vertical margins, the
    /// nearest alignment and indent, and every block's left margin; `em` as `em_size` takes it.
    fn para(&self) -> Para {
        let mut para = Para::default();
        if let Some(depth) = self
            .open
            .iter()
            .rposition(|open| BLOCKS.contains(&open.element.tag.as_str()))
        {
            let open = &self.open[depth];
            let size = self.em_size(depth);
            let own = open.sized.then(|| tag_margin(&open.element.tag)).flatten();
            para.before = open
                .decls
                .margin_top
                .map(|l| l.points(size))
                .or(own.map(|em| em * size));
            para.after = open
                .decls
                .margin_bottom
                .map(|l| l.points(size))
                .or(own.map(|em| em * size));
        }
        para.align = self.open.iter().rev().find_map(|open| open.decls.align);
        para.indent = (0..self.open.len()).rev().find_map(|depth| {
            self.open[depth]
                .decls
                .indent
                .map(|l| l.points(self.em_size(depth)))
        });
        para.left = self
            .open
            .iter()
            .enumerate()
            .filter_map(|(depth, open)| {
                open.decls
                    .margin_left
                    .map(|l| l.points(self.em_size(depth)))
            })
            .sum::<f32>()
            .max(0.0);
        para
    }

    /// The font size in points that `em` is of in the open element at `depth`: its size, or
    /// 13/16 of it when its font is the generic `monospace` and no style sheet sized it, as
    /// Chromium sets such text at its 13 px fixed-width default.
    fn em_size(&self, depth: usize) -> f32 {
        let open = &self.open[depth];
        let mono = self.open[..=depth]
            .iter()
            .rev()
            .find_map(|open| open.decls.family.as_ref())
            .is_some_and(|family| family.len() == 1 && family[0].eq_ignore_ascii_case("monospace"));
        if mono && !open.sized {
            open.size * 0.8125
        } else {
            open.size
        }
    }

    fn flush(&mut self) {
        let mut runs = std::mem::take(&mut self.runs);
        if self.kind != Kind::Pre {
            if let Some(first) = runs.first_mut() {
                first.text = first.text.trim_start().to_owned();
            }
            if let Some(last) = runs.last_mut() {
                last.text = last.text.trim_end().to_owned();
            }
        }
        runs.retain(|run| !run.text.is_empty());
        let text = runs.iter().any(|run| !run.text.trim().is_empty());
        for anchor in std::mem::take(&mut self.anchors) {
            self.emit(Block::Anchor(anchor));
        }
        if text {
            if let Some(cell) = self.table.as_mut().and_then(|table| table.cell.as_mut()) {
                if !cell.runs.is_empty() {
                    cell.runs.push(Run {
                        text: "\u{2028}".into(),
                        ..runs[0].clone()
                    });
                }
                cell.runs.extend(runs);
            } else {
                let para = self.para();
                self.emit(Block::Text {
                    kind: self.kind,
                    runs,
                    para,
                });
            }
        }
        self.kind = self.kind_now();
    }

    fn text(&mut self, raw: &str) {
        if self.skip > 0 {
            return;
        }
        let decoded = decode_entities(raw);
        let pre = self.has(&["pre"]);
        let text = if pre {
            decoded.replace("\r\n", "\n").replace('\n', "\u{2028}")
        } else {
            let mut collapsed = String::with_capacity(decoded.len());
            let mut space = self
                .runs
                .last()
                .is_none_or(|run| run.text.ends_with([' ', '\u{2028}']));
            for character in decoded.chars() {
                if character.is_whitespace() && character != '\u{a0}' {
                    if !space {
                        collapsed.push(' ');
                    }
                    space = true;
                } else {
                    collapsed.push(character);
                    space = false;
                }
            }
            collapsed
        };
        if text.is_empty() {
            return;
        }
        let style = self.style();
        let letter = self
            .open
            .iter()
            .rev()
            .find_map(|open| open.first_letter.clone().map(|decls| (decls, open.size)))
            .filter(|_| self.runs.iter().all(|run| run.text.trim().is_empty()));
        if let Some((decls, parent)) = letter {
            let lead = text.len() - text.trim_start().len();
            if let Some(character) = text[lead..].chars().next() {
                let end = lead + character.len_utf8();
                let size = decls
                    .font_size
                    .map(|length| length.points(parent).max(1.0))
                    .or(style.size);
                self.push(Run {
                    text: text[..end].to_owned(),
                    bold: decls.bold.unwrap_or(style.bold),
                    italic: decls.italic.unwrap_or(style.italic),
                    size,
                    family: decls.family.clone().or_else(|| style.family.clone()),
                    ..style.clone()
                });
                if end < text.len() {
                    self.push(Run {
                        text: text[end..].to_owned(),
                        ..style
                    });
                }
                return;
            }
        }
        self.push(Run { text, ..style });
    }

    /// An empty run in the style of the open elements: the tags' weight and slant, then the
    /// style sheets', element by element.
    fn style(&self) -> Run {
        let mut bold = false;
        let mut italic = false;
        for open in &self.open {
            let tag = open.element.tag.as_str();
            bold = open.decls.bold.unwrap_or(bold || BOLD.contains(&tag));
            italic = open.decls.italic.unwrap_or(italic || ITALIC.contains(&tag));
        }
        let last = self.open.last();
        Run {
            text: String::new(),
            bold,
            italic,
            mono: self.has(&["code", "tt", "kbd", "samp", "pre"]),
            script: if self.has(&["sup"]) {
                1
            } else if self.has(&["sub"]) {
                -1
            } else {
                0
            },
            size: last.filter(|open| open.sized).map(|open| open.size),
            link: self.open.iter().rev().find_map(|open| open.link.clone()),
            family: self
                .open
                .iter()
                .rev()
                .find_map(|open| open.decls.family.clone()),
        }
    }

    /// Appends `run`, joined to the last run when their styles match.
    fn push(&mut self, run: Run) {
        match self.runs.last_mut() {
            Some(last)
                if (last.bold, last.italic, last.mono, last.script)
                    == (run.bold, run.italic, run.mono, run.script)
                    && (last.size, &last.link, &last.family)
                        == (run.size, &run.link, &run.family) =>
            {
                last.text.push_str(&run.text);
            }
            _ => self.runs.push(run),
        }
    }

    /// The element `name` with the attributes of `tag`, styled by the book's rules.
    fn element(&self, name: &str, tag: &str) -> Open {
        let attrs = attributes(tag);
        let element = Element {
            tag: name.to_owned(),
            id: attrs.get("id").cloned(),
            classes: attrs
                .get("class")
                .map(|class| class.split_whitespace().map(str::to_owned).collect())
                .unwrap_or_default(),
            attributes: attrs.clone(),
        };
        let mut path: Vec<Node> = self
            .open
            .iter()
            .enumerate()
            .map(|(depth, open)| Node {
                element: &open.element,
                before: &self.children[depth][..open.index.min(self.children[depth].len())],
            })
            .collect();
        path.push(Node {
            element: &element,
            before: &self.children[self.open.len()],
        });
        let decls = cascade(&self.rules, &path, attrs.get("style").map(String::as_str));
        let first_letter = first_letter(&self.rules, &path);
        let parent = self.open.last();
        let parent_size = parent.map_or(12.0, |open| open.size);
        let (size, sized) = match decls.font_size {
            Some(length) => (length.points(parent_size).max(1.0), true),
            None => (
                parent_size * tag_scale(name),
                parent.is_some_and(|open| open.sized),
            ),
        };
        let link = (name == "a")
            .then(|| attrs.get("href"))
            .flatten()
            .and_then(|href| {
                let lower = href.to_ascii_lowercase();
                if ["http://", "https://", "mailto:"]
                    .iter()
                    .any(|scheme| lower.starts_with(scheme))
                {
                    Some(href.clone())
                } else {
                    resolve_href(&self.base, href)
                        .map(|(path, fragment)| format!("{path}#{fragment}"))
                }
            });
        let hidden = decls.hidden == Some(true) || attrs.contains_key("hidden");
        Open {
            element,
            decls,
            size,
            sized,
            hidden,
            inert: false,
            link,
            index: 0,
            first_letter,
        }
    }

    /// Counts `element` among the children of the innermost open element.
    fn sibling(&mut self, element: Element) -> usize {
        let list = &mut self.children[self.open.len()];
        list.push(element);
        list.len() - 1
    }

    /// Opens `open`, named `name`: one more element whose content follows.
    fn enter(&mut self, name: String, mut open: Open) {
        let element = if open.inert {
            Element {
                tag: name.clone(),
                ..Element::default()
            }
        } else {
            open.element.clone()
        };
        open.index = self.sibling(element);
        self.stack.push(name);
        self.open.push(open);
        self.children.push(Vec::new());
    }

    /// The image `path` as the element `open` shows it, with the attributes of `tag`.
    fn picture(&self, path: String, open: &Open, tag: &str) -> Picture {
        let attrs = attributes(tag);
        let dimension = |css: Option<Length>, attribute: &str| {
            css.or_else(|| {
                let value = attrs.get(attribute)?.trim().to_owned();
                if value.ends_with('%') {
                    crate::epub_css::length(&value)
                } else {
                    crate::epub_css::length(&format!("{}px", value.trim_end_matches("px")))
                }
            })
            .map(|length| length.points(open.size))
        };
        let para = self.para();
        let block = self
            .open
            .iter()
            .rev()
            .find(|open| BLOCKS.contains(&open.element.tag.as_str()));
        let margin = |css: Option<f32>| {
            css.or_else(|| {
                block.and_then(|open| tag_margin(&open.element.tag).map(|em| em * open.size))
            })
            .unwrap_or(0.0)
        };
        Picture {
            before: margin(para.before),
            after: margin(para.after),
            path,
            width: dimension(open.decls.width, "width"),
            height: dimension(open.decls.height, "height"),
            align: para.align,
            left: para.left
                + if self.runs.is_empty() {
                    para.indent.unwrap_or(0.0)
                } else {
                    0.0
                },
            float: open.decls.float,
            margin: match open.decls.float {
                Some(Align::Left) => open.decls.margin_right,
                Some(_) => open.decls.margin_left,
                None => None,
            }
            .map_or(0.0, |length| length.points(open.size).max(0.0)),
        }
    }

    fn open(&mut self, name: String, tag: &str, closed: bool) {
        if SKIPPED.contains(&name.as_str()) {
            if !closed {
                self.skip += 1;
                self.enter(
                    name,
                    Open {
                        inert: true,
                        ..Open::default()
                    },
                );
            }
            return;
        }
        if self.skip > 0 {
            if !closed {
                self.enter(
                    name,
                    Open {
                        inert: true,
                        ..Open::default()
                    },
                );
            }
            return;
        }
        let open = self.element(&name, tag);
        if closed || matches!(name.as_str(), "br" | "hr" | "img") {
            self.sibling(open.element.clone());
        }
        match name.as_str() {
            "br" => {
                self.text_raw("\u{2028}");
                return;
            }
            "hr" => {
                if !open.hidden {
                    self.flush();
                    self.emit(Block::Rule);
                }
                return;
            }
            "img" | "image" => {
                let attrs = attributes(tag);
                let source = attrs
                    .get("src")
                    .or(attrs.get("xlink:href"))
                    .or(attrs.get("href"));
                if !open.hidden
                    && let Some((path, _)) = source.and_then(|src| resolve_href(&self.base, src))
                {
                    let picture = self.picture(path, &open, tag);
                    self.flush();
                    self.emit(Block::Image(picture));
                }
                if !closed && name == "image" {
                    self.enter(name, open);
                }
                return;
            }
            _ => {}
        }
        if closed {
            if let Some(id) = &open.element.id {
                self.anchors.push(format!("{}#{id}", self.base));
            }
            return;
        }
        let block = BLOCKS.contains(&name.as_str());
        if block || open.hidden {
            self.flush();
        }
        if let Some(id) = open.element.id.clone().filter(|_| !open.hidden) {
            self.anchors.push(format!("{}#{id}", self.base));
        }
        if open.hidden {
            self.skip += 1;
            self.enter(name, open);
            return;
        }
        self.open_table_part(&name, &open);
        if name == "ol" || name == "ul" {
            self.counters.push(0);
        }
        let is_item = name == "li";
        self.enter(name, open);
        if block {
            self.kind = self.kind_now();
        }
        if is_item {
            let ordered = self
                .stack
                .iter()
                .rev()
                .find(|n| *n == "ol" || *n == "ul")
                .is_some_and(|n| n == "ol");
            let marker = match self.counters.last_mut() {
                Some(count) if ordered => {
                    *count += 1;
                    format!("{count}. ")
                }
                _ => "• ".to_owned(),
            };
            self.text_raw(&marker);
        }
    }

    /// Starts a table, a row or a cell of the outermost table; inner tables read as text in
    /// their cell.
    fn open_table_part(&mut self, name: &str, open: &Open) {
        if name == "table" {
            self.tables += 1;
            if self.tables == 1 {
                let size = open.size;
                self.table = Some(TableBuild {
                    borders: open.decls.border == Some(true),
                    border_color: open.decls.border_color,
                    collapse: open.decls.collapse == Some(true),
                    para: Para {
                        before: open.decls.margin_top.map(|l| l.points(size)),
                        after: open.decls.margin_bottom.map(|l| l.points(size)),
                        left: open.decls.margin_left.map_or(0.0, |l| l.points(size)),
                        ..Para::default()
                    },
                    ..TableBuild::default()
                });
            }
            return;
        }
        if self.tables != 1 {
            return;
        }
        let align = self.open.iter().rev().find_map(|open| open.decls.align);
        let Some(table) = self.table.as_mut() else {
            return;
        };
        match name {
            "tr" => {
                if let Some(cell) = table.cell.take()
                    && let Some(row) = table.rows.last_mut()
                {
                    row.push(cell);
                }
                table.rows.push(Vec::new());
            }
            "td" | "th" => {
                if let Some(cell) = table.cell.take()
                    && let Some(row) = table.rows.last_mut()
                {
                    row.push(cell);
                }
                if table.rows.is_empty() {
                    table.rows.push(Vec::new());
                }
                table.borders |= open.decls.border == Some(true);
                table.cell = Some(Cell {
                    header: name == "th",
                    align: open.decls.align.or(align),
                    padding: open
                        .decls
                        .padding
                        .map(|(v, h)| (v.points(open.size), h.points(open.size))),
                    border_color: std::array::from_fn(|side| {
                        open.decls.border_color[side].or(table.border_color[side])
                    }),
                    runs: Vec::new(),
                });
            }
            _ => {}
        }
    }

    /// Text the reader adds itself (markers, line breaks), styled as the text around it.
    fn text_raw(&mut self, text: &str) {
        if self.skip > 0 {
            return;
        }
        let script = 0;
        self.push(Run {
            text: text.to_owned(),
            script,
            ..self.style()
        });
    }

    fn close(&mut self, name: &str) {
        let Some(position) = self.stack.iter().rposition(|open| open == name) else {
            return;
        };
        let skipping = SKIPPED.contains(&name) || self.open[position].hidden;
        let block = BLOCKS.contains(&name);
        if block && self.skip == 0 {
            self.flush();
        }
        let closed: Vec<Open> = self.open.drain(position..).collect();
        self.children.truncate(position + 1);
        for (open, details) in self
            .stack
            .drain(position..)
            .collect::<Vec<_>>()
            .into_iter()
            .zip(closed)
        {
            if SKIPPED.contains(&open.as_str()) || details.hidden {
                self.skip = self.skip.saturating_sub(1);
                continue;
            }
            if details.inert {
                continue;
            }
            if open == "ol" || open == "ul" {
                self.counters.pop();
            }
            self.close_table_part(&open);
        }
        if block || skipping {
            self.kind = self.kind_now();
        }
    }

    /// Ends a cell, or the outermost table, which becomes a block.
    fn close_table_part(&mut self, name: &str) {
        match name {
            "td" | "th" if self.tables == 1 => {
                if let Some(table) = self.table.as_mut()
                    && let Some(cell) = table.cell.take()
                    && let Some(row) = table.rows.last_mut()
                {
                    row.push(cell);
                }
            }
            "table" => {
                self.tables = self.tables.saturating_sub(1);
                if self.tables > 0 {
                    return;
                }
                let Some(mut table) = self.table.take() else {
                    return;
                };
                if let Some(cell) = table.cell.take()
                    && let Some(row) = table.rows.last_mut()
                {
                    row.push(cell);
                }
                table.rows.retain(|row| !row.is_empty());
                self.blocks.extend(table.before);
                if !table.rows.is_empty() {
                    self.blocks.push(Block::Table {
                        rows: table.rows,
                        borders: table.borders,
                        collapse: table.collapse,
                        para: table.para,
                    });
                }
                self.blocks.extend(table.after);
            }
            _ => {}
        }
    }
}

/// The text of a chapter's style sheets: linked files of the archive, then `<style>` blocks.
pub fn chapter_styles(zip: &Zip, xhtml: &str, base: &str) -> String {
    static STYLE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?is)<style\b[^>]*>(.*?)</style>").unwrap());
    let mut text = String::new();
    for tag in tags(xhtml, "link") {
        let attrs = attributes(tag);
        if !attrs
            .get("rel")
            .is_some_and(|rel| rel.to_ascii_lowercase().contains("stylesheet"))
        {
            continue;
        }
        if let Some((path, _)) = attrs.get("href").and_then(|href| resolve_href(base, href))
            && let Ok(css) = zip.read_text(&path)
        {
            text.push_str(&css);
            text.push('\n');
        }
    }
    for caps in STYLE.captures_iter(xhtml) {
        text.push_str(&caps[1]);
        text.push('\n');
    }
    text
}

/// The `@font-face` rules of a chapter's style sheets, each font file as an archive path
/// (resolved from the sheet that names it).
pub fn chapter_fonts(zip: &Zip, xhtml: &str, base: &str) -> Vec<FontFace> {
    static STYLE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?is)<style\b[^>]*>(.*?)</style>").unwrap());
    let mut sheets: Vec<(String, String)> = Vec::new();
    for tag in tags(xhtml, "link") {
        let attrs = attributes(tag);
        if attrs
            .get("rel")
            .is_some_and(|rel| rel.to_ascii_lowercase().contains("stylesheet"))
            && let Some((path, _)) = attrs.get("href").and_then(|href| resolve_href(base, href))
            && let Ok(css) = zip.read_text(&path)
        {
            sheets.push((path, css));
        }
    }
    for caps in STYLE.captures_iter(xhtml) {
        sheets.push((base.to_owned(), caps[1].to_owned()));
    }
    sheets
        .iter()
        .flat_map(|(path, css)| {
            font_faces(css).into_iter().filter_map(|face| {
                let (source, _) = resolve_href(path, &face.source)?;
                Some(FontFace { source, ..face })
            })
        })
        .collect()
}

/// A chapter's XHTML (the file `base` of the archive) as blocks of styled text, images and
/// rules, in reading order, styled by its own `<style>` blocks.
#[cfg(test)]
pub fn chapter_blocks(xhtml: &str, base: &str) -> Vec<Block> {
    static STYLE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?is)<style\b[^>]*>(.*?)</style>").unwrap());
    let css: String = STYLE
        .captures_iter(xhtml)
        .map(|caps| caps[1].to_owned())
        .collect::<Vec<_>>()
        .join("\n");
    styled_blocks(xhtml, base, &css)
}

/// A chapter's XHTML as blocks, styled by the style sheet text `css` (`chapter_styles`).
pub fn styled_blocks(xhtml: &str, base: &str, css: &str) -> Vec<Block> {
    static TOKEN: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?s)<!--.*?-->|<!\[CDATA\[(.*?)\]\]>|<[!?][^>]*>|<(/?)([A-Za-z][\w:.-]*)([^>]*?)(/?)>|[^<]+|<")
            .unwrap()
    });
    let mut reader = Reader {
        base: base.to_owned(),
        rules: sheet(css, 0),
        stack: Vec::new(),
        open: Vec::new(),
        children: vec![Vec::new()],
        blocks: Vec::new(),
        runs: Vec::new(),
        kind: Kind::Body,
        skip: 0,
        counters: Vec::new(),
        anchors: Vec::new(),
        table: None,
        tables: 0,
    };
    for caps in TOKEN.captures_iter(xhtml) {
        let whole = caps.get(0).unwrap().as_str();
        if let Some(cdata) = caps.get(1) {
            reader.text(cdata.as_str());
        } else if let Some(name) = caps.get(3) {
            let name = local_name(name.as_str());
            if !caps[2].is_empty() {
                reader.close(&name);
            } else {
                let closed = !caps[5].is_empty();
                reader.open(name, whole, closed);
            }
        } else if !whole.starts_with("<!") && !whole.starts_with("<?") {
            reader.text(whole);
        }
    }
    reader.flush();
    if let Some(table) = reader.table.take() {
        reader.blocks.extend(table.before);
        reader.blocks.extend(table.after);
    }
    reader.blocks
}

/// A link on a page of the converted book: its rectangle in PDF points (left, bottom, right,
/// top) and where it goes, as `Run::link`.
#[derive(Debug, Clone, PartialEq)]
pub struct PageLink {
    pub page: usize,
    pub rect: [f64; 4],
    pub target: String,
}

/// What the layout found for links: where each anchor (`path#id`) landed, as a page and the
/// height from the page's bottom, and the links drawn.
#[derive(Debug, Clone, Default)]
pub struct Links {
    pub anchors: HashMap<String, (usize, f64)>,
    pub links: Vec<PageLink>,
}

/// A PDF text string: plain when it is ASCII, else UTF-16BE with its byte-order mark.
fn pdf_text(text: &str) -> lopdf::Object {
    if text.is_ascii() {
        return lopdf::Object::String(text.as_bytes().to_vec(), lopdf::StringFormat::Literal);
    }
    let mut bytes = vec![0xfe, 0xff];
    for unit in text.encode_utf16() {
        bytes.extend(unit.to_be_bytes());
    }
    lopdf::Object::String(bytes, lopdf::StringFormat::Hexadecimal)
}

/// `pdf` with the book's contents as its outline and its title, language and producer, as
/// Electron's `addOutline` and `renderBook`: each entry goes to the first page of its chapter,
/// an entry repeated for the same place is left out, and nested entries start collapsed. The
/// links of `links` become link annotations: one into the book goes to its anchor, or to the
/// first page of its chapter, and one to the web opens the address.
pub fn finish_pdf(
    pdf: &[u8],
    package: &Package,
    starts: &HashMap<String, usize>,
    links: &Links,
) -> Result<Vec<u8>, String> {
    use lopdf::{Dictionary, Object};
    let mut doc = lopdf::Document::load_mem(pdf).map_err(|e| e.to_string())?;
    let pages: Vec<lopdf::ObjectId> = doc.get_pages().values().copied().collect();
    let mut annotations: HashMap<usize, Vec<Object>> = HashMap::new();
    for link in &links.links {
        if link.page >= pages.len() {
            continue;
        }
        let mut annotation = Dictionary::new();
        annotation.set("Type", Object::Name(b"Annot".to_vec()));
        annotation.set("Subtype", Object::Name(b"Link".to_vec()));
        annotation.set(
            "Rect",
            link.rect
                .iter()
                .map(|value| Object::Real(*value))
                .collect::<Vec<_>>(),
        );
        annotation.set(
            "Border",
            vec![Object::Integer(0), Object::Integer(0), Object::Integer(0)],
        );
        if link.target.contains("://") || link.target.starts_with("mailto:") {
            let mut action = Dictionary::new();
            action.set("S", Object::Name(b"URI".to_vec()));
            action.set(
                "URI",
                Object::String(
                    link.target.as_bytes().to_vec(),
                    lopdf::StringFormat::Literal,
                ),
            );
            annotation.set("A", Object::Dictionary(action));
        } else {
            let path = link.target.split('#').next().unwrap_or("");
            let place = links
                .anchors
                .get(&link.target)
                .copied()
                .or_else(|| starts.get(path).map(|page| (*page, f64::NAN)));
            let Some((page, top)) = place.filter(|(page, _)| *page < pages.len()) else {
                continue;
            };
            annotation.set(
                "Dest",
                vec![
                    Object::Reference(pages[page]),
                    Object::Name(b"XYZ".to_vec()),
                    Object::Null,
                    if top.is_nan() {
                        Object::Null
                    } else {
                        Object::Real(top)
                    },
                    Object::Null,
                ],
            );
        }
        let id = doc.add_object(Object::Dictionary(annotation));
        annotations
            .entry(link.page)
            .or_default()
            .push(Object::Reference(id));
    }
    for (page, list) in annotations {
        doc.get_dictionary_mut(pages[page])
            .map_err(|e| e.to_string())?
            .set("Annots", list);
    }
    let mut seen = std::collections::HashSet::new();
    let entries: Vec<(&TocEntry, usize)> = package
        .toc
        .iter()
        .filter_map(|entry| Some((entry, *starts.get(&entry.path)?)))
        .filter(|(entry, page)| {
            *page < pages.len() && seen.insert(format!("{}#{}", entry.path, entry.fragment))
        })
        .collect();
    let catalog = doc
        .trailer
        .get(b"Root")
        .and_then(Object::as_reference)
        .map_err(|e| e.to_string())?;
    if !entries.is_empty() {
        let outlines = doc.new_object_id();
        let ids: Vec<lopdf::ObjectId> = entries.iter().map(|_| doc.new_object_id()).collect();
        let depth = |index: usize| entries[index].0.depth;
        let mut items: Vec<Dictionary> = Vec::new();
        let mut parents: Vec<usize> = Vec::new();
        let mut parent_of = vec![None; entries.len()];
        for index in 0..entries.len() {
            while let Some(&top) = parents.last() {
                if depth(top) >= depth(index) {
                    parents.pop();
                } else {
                    break;
                }
            }
            parent_of[index] = parents.last().copied();
            parents.push(index);
        }
        let children = |parent: Option<usize>| -> Vec<usize> {
            (0..entries.len())
                .filter(|&i| parent_of[i] == parent)
                .collect()
        };
        for (index, (entry, page)) in entries.iter().enumerate() {
            let mut item = Dictionary::new();
            item.set("Title", pdf_text(&entry.title));
            item.set(
                "Parent",
                Object::Reference(parent_of[index].map_or(outlines, |p| ids[p])),
            );
            item.set(
                "Dest",
                vec![
                    Object::Reference(pages[*page]),
                    Object::Name(b"XYZ".to_vec()),
                    Object::Null,
                    Object::Null,
                    Object::Null,
                ],
            );
            let siblings = children(parent_of[index]);
            let at = siblings.iter().position(|&i| i == index).unwrap();
            if at > 0 {
                item.set("Prev", Object::Reference(ids[siblings[at - 1]]));
            }
            if let Some(&next) = siblings.get(at + 1) {
                item.set("Next", Object::Reference(ids[next]));
            }
            let own = children(Some(index));
            if let (Some(&first), Some(&last)) = (own.first(), own.last()) {
                item.set("First", Object::Reference(ids[first]));
                item.set("Last", Object::Reference(ids[last]));
                item.set("Count", Object::Integer(-(own.len() as i64)));
            }
            items.push(item);
        }
        for (id, item) in ids.iter().zip(items) {
            doc.objects.insert(*id, Object::Dictionary(item));
        }
        let top = children(None);
        let mut root = Dictionary::new();
        root.set("Type", Object::Name(b"Outlines".to_vec()));
        root.set("First", Object::Reference(ids[top[0]]));
        root.set("Last", Object::Reference(ids[*top.last().unwrap()]));
        root.set("Count", Object::Integer(top.len() as i64));
        doc.objects.insert(outlines, Object::Dictionary(root));
        doc.get_dictionary_mut(catalog)
            .map_err(|e| e.to_string())?
            .set("Outlines", Object::Reference(outlines));
    }
    if !package.language.is_empty() {
        doc.get_dictionary_mut(catalog)
            .map_err(|e| e.to_string())?
            .set("Lang", pdf_text(&package.language));
    }
    let mut info = Dictionary::new();
    if !package.title.is_empty() {
        info.set("Title", pdf_text(&package.title));
    }
    info.set("Producer", pdf_text("PDFMathReader EPUB"));
    let info = doc.add_object(Object::Dictionary(info));
    doc.trailer.set("Info", Object::Reference(info));
    let mut out = Vec::new();
    doc.save_to(&mut out).map_err(|e| e.to_string())?;
    Ok(out)
}

/// An EPUB's bytes as a PDF with its outline and title, and the book's title.
#[cfg(target_os = "macos")]
pub fn convert(data: &[u8]) -> Result<(Vec<u8>, String), String> {
    let zip = Zip::open(data)?;
    let package = read_package(&zip)?;
    let (pdf, starts, links) = crate::epub_layout::render(&zip, &package)?;
    Ok((finish_pdf(&pdf, &package, &starts, &links)?, package.title))
}

#[cfg(not(target_os = "macos"))]
pub fn convert(_data: &[u8]) -> Result<(Vec<u8>, String), String> {
    Err("EPUB files can be opened on macOS only.".into())
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use std::io::Write;

    /// A ZIP archive of `files`, the first stored and the rest deflated.
    pub fn zip(files: &[(&str, &str)]) -> Vec<u8> {
        let mut out = Vec::new();
        let mut central = Vec::new();
        for (index, (name, content)) in files.iter().enumerate() {
            let (method, data) = if index == 0 {
                (0u16, content.as_bytes().to_vec())
            } else {
                let mut encoder =
                    flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::default());
                encoder.write_all(content.as_bytes()).unwrap();
                (8u16, encoder.finish().unwrap())
            };
            let local = out.len() as u32;
            out.extend(0x0403_4b50u32.to_le_bytes());
            out.extend([20, 0, 0, 0]);
            out.extend(method.to_le_bytes());
            out.extend([0; 8]);
            out.extend((data.len() as u32).to_le_bytes());
            out.extend((content.len() as u32).to_le_bytes());
            out.extend((name.len() as u16).to_le_bytes());
            out.extend([0, 0]);
            out.extend(name.as_bytes());
            out.extend(&data);
            central.extend(0x0201_4b50u32.to_le_bytes());
            central.extend([20, 0, 20, 0, 0, 0]);
            central.extend(method.to_le_bytes());
            central.extend([0; 8]);
            central.extend((data.len() as u32).to_le_bytes());
            central.extend((content.len() as u32).to_le_bytes());
            central.extend((name.len() as u16).to_le_bytes());
            central.extend([0; 12]);
            central.extend(local.to_le_bytes());
            central.extend(name.as_bytes());
        }
        let start = out.len() as u32;
        out.extend(&central);
        out.extend(0x0605_4b50u32.to_le_bytes());
        out.extend([0; 4]);
        out.extend((files.len() as u16).to_le_bytes());
        out.extend((files.len() as u16).to_le_bytes());
        out.extend((central.len() as u32).to_le_bytes());
        out.extend(start.to_le_bytes());
        out.extend([0, 0]);
        out
    }

    /// A small book: two chapters, a nav document and an image.
    pub fn book() -> Vec<u8> {
        zip(&[
            ("mimetype", "application/epub+zip"),
            (
                "META-INF/container.xml",
                r#"<container><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>"#,
            ),
            (
                "OEBPS/content.opf",
                r#"<package><metadata><dc:title>A Small &amp; Brief Book</dc:title><dc:language>en</dc:language></metadata>
<manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
<item id="c1" href="text/one.xhtml" media-type="application/xhtml+xml"/>
<item id="c2" href="text/two%20b.xhtml" media-type="application/xhtml+xml"/></manifest>
<spine><itemref idref="nav" linear="no"/><itemref idref="c1"/><itemref idref="c2"/></spine></package>"#,
            ),
            (
                "OEBPS/nav.xhtml",
                r#"<html><body><nav epub:type="toc"><ol><li><a href="text/one.xhtml">Chapter One</a><ol><li><a href="text/one.xhtml#s2">Section</a></li></ol></li><li><a href="text/two%20b.xhtml">Chapter Two</a></li></ol></nav></body></html>"#,
            ),
            (
                "OEBPS/text/one.xhtml",
                r#"<?xml version="1.0"?><html><head><title>One</title><style>p{}</style></head><body><h1>Chapter One</h1>
<p>Synthetic control methods <em>compare</em> a treated unit&#160;with a <b>weighted</b> donor pool.</p>
<p id="s2">E = mc<sup>2</sup><br/>next line</p><ul><li>first</li><li>second</li></ul><ol><li>alpha</li></ol>
<pre>a  b
c</pre><hr/><img src="../img/dot.png" alt=""/></body></html>"#,
            ),
            (
                "OEBPS/text/two b.xhtml",
                "<html><body><h2>Chapter Two</h2><p>The donors are weighted so the synthetic unit tracks the treated one before the intervention.</p></body></html>",
            ),
        ])
    }

    #[test]
    fn paths_stay_inside_the_archive() {
        assert_eq!(safe_path("a/./b/../c.xhtml").as_deref(), Some("a/c.xhtml"));
        assert_eq!(safe_path("../etc/passwd"), None);
        assert_eq!(safe_path("a\\b"), None);
        assert_eq!(
            resolve_href("OEBPS/text/one.xhtml", "../img/a%20b.png#x"),
            Some(("OEBPS/img/a b.png".into(), "x".into()))
        );
        assert_eq!(resolve_href("OEBPS/a.xhtml", "https://example.com/"), None);
    }

    #[test]
    fn reads_the_package_spine_and_contents() {
        let data = book();
        let zip = Zip::open(&data).unwrap();
        assert_eq!(zip.read_text("mimetype").unwrap(), "application/epub+zip");
        let package = read_package(&zip).unwrap();
        assert_eq!(package.title, "A Small & Brief Book");
        assert_eq!(package.language, "en");
        assert_eq!(
            package.spine,
            vec!["OEBPS/text/one.xhtml", "OEBPS/text/two b.xhtml"]
        );
        let toc: Vec<(&str, &str, usize)> = package
            .toc
            .iter()
            .map(|e| (e.title.as_str(), e.fragment.as_str(), e.depth))
            .collect();
        assert_eq!(
            toc,
            vec![
                ("Chapter One", "", 0),
                ("Section", "s2", 1),
                ("Chapter Two", "", 0)
            ]
        );
    }

    #[test]
    fn ncx_contents_when_there_is_no_nav() {
        let ncx = r#"<ncx><navMap><navPoint id="a"><navLabel><text>Part I</text></navLabel><content src="p1.xhtml"/>
<navPoint id="b"><navLabel><text>One</text></navLabel><content src="c1.xhtml#x"/></navPoint></navPoint></navMap></ncx>"#;
        let entries = ncx_entries(ncx, "OEBPS/toc.ncx");
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[1].path, "OEBPS/c1.xhtml");
        assert_eq!((entries[1].fragment.as_str(), entries[1].depth), ("x", 1));
    }

    #[test]
    fn chapters_become_styled_blocks() {
        let data = book();
        let zip = Zip::open(&data).unwrap();
        let blocks = chapter_blocks(
            &zip.read_text("OEBPS/text/one.xhtml").unwrap(),
            "OEBPS/text/one.xhtml",
        );
        let texts: Vec<String> = blocks
            .iter()
            .map(|block| match block {
                Block::Text { kind, runs, .. } => format!(
                    "{kind:?}:{}",
                    runs.iter().map(|r| r.text.as_str()).collect::<String>()
                ),
                Block::Image(picture) => format!("image:{}", picture.path),
                Block::Rule => "rule".into(),
                Block::Table { .. } => "table".into(),
                Block::Anchor(key) => format!("anchor:{key}"),
            })
            .collect();
        assert_eq!(
            texts,
            vec![
                "Heading(1):Chapter One",
                "Body:Synthetic control methods compare a treated unit\u{a0}with a weighted donor pool.",
                "anchor:OEBPS/text/one.xhtml#s2",
                "Body:E = mc2\u{2028}next line",
                "Item(1):• first",
                "Item(1):• second",
                "Item(1):1. alpha",
                "Pre:a  b\u{2028}c",
                "rule",
                "image:OEBPS/img/dot.png",
            ]
        );
        let Block::Text { runs, .. } = &blocks[1] else {
            panic!()
        };
        assert!(runs.iter().any(|r| r.italic && r.text == "compare"));
        assert!(runs.iter().any(|r| r.bold && r.text == "weighted"));
        let Block::Text { runs, .. } = &blocks[3] else {
            panic!()
        };
        assert!(runs.iter().any(|r| r.script == 1 && r.text == "2"));
    }

    #[test]
    fn style_sheets_set_sizes_margins_alignment_and_hidden_content() {
        let css = "p { text-indent: 2em; margin: 0 } .c { text-align: center; text-indent: 0 } \
                   .big { font-size: 150% } .gone { display: none } h2 { font-weight: normal }";
        let xhtml = r#"<html><body style="margin-left: 1em"><h2>Plain heading</h2>
<p>First <span class="big">large</span> text.</p><p class="c">Centred</p>
<div class="gone"><p>Hidden</p></div><p style="margin-top: 24px; text-align: justify">Last</p></body></html>"#;
        let blocks = styled_blocks(xhtml, "a.xhtml", css);
        let texts: Vec<(&Vec<Run>, &Para)> = blocks
            .iter()
            .filter_map(|block| match block {
                Block::Text { runs, para, .. } => Some((runs, para)),
                _ => None,
            })
            .collect();
        assert_eq!(texts.len(), 4, "{blocks:?}");
        assert!(!texts[0].0[0].bold);
        let (runs, para) = texts[1];
        assert_eq!(
            (para.indent, para.before, para.after, para.left),
            (Some(24.0), Some(0.0), Some(0.0), 12.0)
        );
        assert!(
            runs.iter()
                .any(|run| run.text == "large" && run.size == Some(18.0))
        );
        assert!(
            runs.iter()
                .any(|run| run.text == "First " && run.size.is_none())
        );
        assert_eq!(
            (texts[2].1.align, texts[2].1.indent),
            (Some(Align::Center), Some(0.0))
        );
        assert_eq!(
            (texts[3].1.align, texts[3].1.before),
            (Some(Align::Justify), Some(18.0))
        );
        assert!(
            !blocks
                .iter()
                .any(|block| format!("{block:?}").contains("Hidden"))
        );
    }

    #[test]
    fn cells_take_their_border_colours_or_the_tables() {
        let css = "table { border-collapse: collapse; border-color: blue } \
                   td { border: 1px solid #444 } td.plain { border: 1px solid; border-top-color: red }";
        let xhtml = r#"<html><body><table><tr><td>a</td><td class="plain">b</td><th>c</th></tr></table></body></html>"#;
        let blocks = styled_blocks(xhtml, "OEBPS/a.xhtml", css);
        let Some(Block::Table { rows, borders, .. }) = blocks
            .iter()
            .find(|block| matches!(block, Block::Table { .. }))
        else {
            panic!("{blocks:?}")
        };
        assert!(*borders);
        let grey = Some([68.0 / 255.0, 68.0 / 255.0, 68.0 / 255.0, 1.0]);
        assert_eq!(rows[0][0].border_color, [grey; 4]);
        let black = Some([0.0, 0.0, 0.0, 1.0]);
        assert_eq!(
            rows[0][1].border_color,
            [Some([1.0, 0.0, 0.0, 1.0]), black, black, black]
        );
        assert_eq!(rows[0][2].border_color, [Some([0.0, 0.0, 1.0, 1.0]); 4]);
    }

    #[test]
    fn monospace_ems_and_float_margins() {
        let css = "p { text-indent: 1.5em; margin: 0 } .code { font-family: monospace } \
                   img { float: left; margin: 0 6px 0 2px }";
        let xhtml = r#"<html><body><p class="code">Une ligne</p><p>Text <img src="i.png"/>beside</p></body></html>"#;
        let blocks = styled_blocks(xhtml, "OEBPS/a.xhtml", css);
        let Block::Text { para, .. } = &blocks[0] else {
            panic!("{blocks:?}")
        };
        assert_eq!(para.indent, Some(1.5 * 9.75));
        let Some(Block::Image(picture)) =
            blocks.iter().find(|block| matches!(block, Block::Image(_)))
        else {
            panic!("{blocks:?}")
        };
        assert_eq!((picture.float, picture.margin), (Some(Align::Left), 4.5));
    }

    #[test]
    fn tables_links_and_anchors() {
        let xhtml = r#"<html><body><table border="1" style="border: 1px solid"><caption>Table 1</caption>
<tr><th>Name</th><th>Value</th></tr><tr><td>alpha</td><td><p>1</p><p>2</p></td></tr></table>
<p>See <a href="b.xhtml#part">part two</a> and <a href="https://example.com/">the web</a>.</p>
<h2 id="end">End</h2></body></html>"#;
        let blocks = styled_blocks(xhtml, "OEBPS/a.xhtml", "");
        let Some(Block::Table { rows, borders, .. }) = blocks
            .iter()
            .find(|block| matches!(block, Block::Table { .. }))
        else {
            panic!("{blocks:?}")
        };
        assert!(*borders);
        assert_eq!(rows.len(), 2);
        assert!(rows[0][0].header && rows[0][0].runs[0].bold);
        let cell: String = rows[1][1]
            .runs
            .iter()
            .map(|run| run.text.as_str())
            .collect();
        assert_eq!(cell, "1\u{2028}2");
        assert!(matches!(
            &blocks[0],
            Block::Text {
                kind: Kind::Caption,
                ..
            }
        ));
        let links: Vec<(&str, &str)> = blocks
            .iter()
            .flat_map(|block| match block {
                Block::Text { runs, .. } => runs.clone(),
                _ => Vec::new(),
            })
            .filter_map(|run| Some((run.text.clone(), run.link.clone()?)))
            .map(|(text, link)| {
                (
                    Box::leak(text.into_boxed_str()) as &str,
                    Box::leak(link.into_boxed_str()) as &str,
                )
            })
            .collect();
        assert_eq!(
            links,
            vec![
                ("part two", "OEBPS/b.xhtml#part"),
                ("the web", "https://example.com/")
            ]
        );
        assert!(blocks.contains(&Block::Anchor("OEBPS/a.xhtml#end".into())));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn links_in_a_book_become_link_annotations() {
        let data = zip(&[
            ("mimetype", "application/epub+zip"),
            (
                "META-INF/container.xml",
                r#"<container><rootfiles><rootfile full-path="content.opf"/></rootfiles></container>"#,
            ),
            (
                "content.opf",
                r#"<package><metadata><dc:title>Links</dc:title></metadata><manifest>
<item id="a" href="a.xhtml" media-type="application/xhtml+xml"/><item id="b" href="b.xhtml" media-type="application/xhtml+xml"/>
<item id="css" href="book.css" media-type="text/css"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>"#,
            ),
            ("book.css", "p { text-indent: 1.5em }"),
            (
                "a.xhtml",
                r#"<html><head><link rel="stylesheet" href="book.css"/></head><body><p>Go to <a href="b.xhtml#part">the part</a> or <a href="https://example.com/">away</a>.</p></body></html>"#,
            ),
            (
                "b.xhtml",
                r#"<html><body><p>Intro</p><table border="1"><tr><td>x</td><td>y</td></tr></table><h2 id="part">Part</h2></body></html>"#,
            ),
        ]);
        let (pdf, _) = convert(&data).unwrap();
        let doc = lopdf::Document::load_mem(&pdf).unwrap();
        let pages: Vec<_> = doc.get_pages().values().copied().collect();
        assert_eq!(pages.len(), 2);
        let annots = doc
            .get_dictionary(pages[0])
            .unwrap()
            .get(b"Annots")
            .unwrap()
            .as_array()
            .unwrap()
            .clone();
        assert_eq!(annots.len(), 2);
        let first = doc
            .get_dictionary(annots[0].as_reference().unwrap())
            .unwrap();
        let dest = first.get(b"Dest").unwrap().as_array().unwrap();
        assert_eq!(dest[0].as_reference().unwrap(), pages[1]);
        let top = dest[3].as_float().unwrap();
        assert!(top < 595.0 - 43.2 - 20.0, "{top}");
        let second = doc
            .get_dictionary(annots[1].as_reference().unwrap())
            .unwrap();
        let action = second.get(b"A").unwrap().as_dict().unwrap();
        assert_eq!(
            action.get(b"URI").unwrap().as_str().unwrap(),
            b"https://example.com/"
        );
        let text = doc.extract_text(&[2]).unwrap();
        assert!(text.contains('x') && text.contains("Part"), "{text}");
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn converts_a_book_into_pages_with_its_outline() {
        let (pdf, title) = convert(&book()).unwrap();
        assert_eq!(title, "A Small & Brief Book");
        let doc = lopdf::Document::load_mem(&pdf).unwrap();
        let pages: Vec<_> = doc.get_pages().values().copied().collect();
        assert_eq!(pages.len(), 2);
        let first = doc.extract_text(&[1]).unwrap();
        assert!(first.contains("Synthetic control"), "{first}");
        let second = doc.extract_text(&[2]).unwrap();
        assert!(second.contains("donors are weighted"), "{second}");
        let catalog = doc.catalog().unwrap();
        let outlines = doc
            .get_dictionary(catalog.get(b"Outlines").unwrap().as_reference().unwrap())
            .unwrap();
        assert_eq!(outlines.get(b"Count").unwrap().as_i64().unwrap(), 2);
        let last = doc
            .get_dictionary(outlines.get(b"Last").unwrap().as_reference().unwrap())
            .unwrap();
        let dest = last.get(b"Dest").unwrap().as_array().unwrap();
        assert_eq!(dest[0].as_reference().unwrap(), pages[1]);
    }

    #[test]
    fn refuses_what_electron_refuses() {
        assert!(Zip::open(b"not a zip").is_err());
        let data = zip(&[("mimetype", "application/epub+zip")]);
        let zip = Zip::open(&data).unwrap();
        assert_eq!(
            read_package(&zip).unwrap_err(),
            "This EPUB has no container manifest."
        );
    }
}

#[cfg(test)]
mod scratch_convert {
    #[test]
    #[ignore]
    fn convert_file() {
        let input = std::env::var("EPUB_IN").unwrap();
        let (pdf, _) = super::convert(&std::fs::read(input).unwrap()).unwrap();
        std::fs::write(std::env::var("EPUB_OUT").unwrap(), pdf).unwrap();
    }
}
