//! EPUB books as paged documents, as Electron's `epub-package.mjs` and `epub-converter.mjs`:
//! the archive is read (no ZIP64, no encryption, at most 20 000 entries and 1 GB), its package
//! gives the title, the spine of chapters and the table of contents, and each chapter becomes
//! a run of A5 pages that start on a new page. Electron prints the chapters with Chromium; this
//! app has no HTML printer, so the chapters' XHTML is read into blocks of styled text, images
//! and rules here and laid out with Core Text (`epub_layout`). The book's original file is
//! never changed.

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

/// A block of a chapter.
#[derive(Debug, Clone, PartialEq)]
pub enum Block {
    Text {
        kind: Kind,
        runs: Vec<Run>,
    },
    /// An image of the archive, by path.
    Image(String),
    /// A horizontal rule.
    Rule,
}

const SKIPPED: [&str; 6] = ["head", "script", "style", "title", "template", "noscript"];
const BLOCKS: [&str; 30] = [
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
];

fn local_name(name: &str) -> String {
    name.rsplit(':').next().unwrap_or(name).to_ascii_lowercase()
}

struct Reader {
    base: String,
    stack: Vec<String>,
    blocks: Vec<Block>,
    runs: Vec<Run>,
    kind: Kind,
    skip: usize,
    counters: Vec<usize>,
}

impl Reader {
    fn kind_now(&self) -> Kind {
        for name in self.stack.iter().rev() {
            match name.as_str() {
                "h1" | "h2" | "h3" | "h4" | "h5" | "h6" => {
                    return Kind::Heading(name.as_bytes()[1] - b'0');
                }
                "pre" => return Kind::Pre,
                "figcaption" => return Kind::Caption,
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
        if runs.iter().any(|run| !run.text.trim().is_empty()) {
            self.blocks.push(Block::Text {
                kind: self.kind,
                runs,
            });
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
        self.push(Run {
            text,
            ..self.style()
        });
    }

    /// An empty run in the style of the open elements.
    fn style(&self) -> Run {
        Run {
            text: String::new(),
            bold: self.has(&[
                "b", "strong", "h1", "h2", "h3", "h4", "h5", "h6", "th", "dt",
            ]),
            italic: self.has(&["i", "em", "cite", "var", "dfn"]),
            mono: self.has(&["code", "tt", "kbd", "samp", "pre"]),
            script: if self.has(&["sup"]) {
                1
            } else if self.has(&["sub"]) {
                -1
            } else {
                0
            },
        }
    }

    /// Appends `run`, joined to the last run when their styles match.
    fn push(&mut self, run: Run) {
        match self.runs.last_mut() {
            Some(last)
                if (last.bold, last.italic, last.mono, last.script)
                    == (run.bold, run.italic, run.mono, run.script) =>
            {
                last.text.push_str(&run.text);
            }
            _ => self.runs.push(run),
        }
    }

    fn open(&mut self, name: String, tag: &str, closed: bool) {
        if SKIPPED.contains(&name.as_str()) {
            if !closed {
                self.skip += 1;
                self.stack.push(name);
            }
            return;
        }
        if self.skip > 0 {
            if !closed {
                self.stack.push(name);
            }
            return;
        }
        match name.as_str() {
            "br" => {
                self.text_raw("\u{2028}");
                return;
            }
            "hr" => {
                self.flush();
                self.blocks.push(Block::Rule);
                return;
            }
            "img" | "image" => {
                let attrs = attributes(tag);
                let source = attrs
                    .get("src")
                    .or(attrs.get("xlink:href"))
                    .or(attrs.get("href"));
                if let Some((path, _)) = source.and_then(|src| resolve_href(&self.base, src)) {
                    self.flush();
                    self.blocks.push(Block::Image(path));
                }
                if !closed && name == "image" {
                    self.stack.push(name);
                }
                return;
            }
            _ => {}
        }
        if closed {
            return;
        }
        let block = BLOCKS.contains(&name.as_str());
        if block {
            self.flush();
        }
        if name == "ol" || name == "ul" {
            self.counters.push(0);
        }
        let is_item = name == "li";
        self.stack.push(name);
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
        let skipping = SKIPPED.contains(&name);
        let block = BLOCKS.contains(&name);
        if block && self.skip == 0 {
            self.flush();
        }
        for open in self.stack.drain(position..).collect::<Vec<_>>() {
            if SKIPPED.contains(&open.as_str()) {
                self.skip = self.skip.saturating_sub(1);
            }
            if (open == "ol" || open == "ul") && self.skip == 0 {
                self.counters.pop();
            }
        }
        if block || skipping {
            self.kind = self.kind_now();
        }
    }
}

/// A chapter's XHTML (the file `base` of the archive) as blocks of styled text, images and
/// rules, in reading order.
pub fn chapter_blocks(xhtml: &str, base: &str) -> Vec<Block> {
    static TOKEN: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?s)<!--.*?-->|<!\[CDATA\[(.*?)\]\]>|<[!?][^>]*>|<(/?)([A-Za-z][\w:.-]*)([^>]*?)(/?)>|[^<]+|<")
            .unwrap()
    });
    let mut reader = Reader {
        base: base.to_owned(),
        stack: Vec::new(),
        blocks: Vec::new(),
        runs: Vec::new(),
        kind: Kind::Body,
        skip: 0,
        counters: Vec::new(),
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
    reader.blocks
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
/// an entry repeated for the same place is left out, and nested entries start collapsed.
pub fn finish_pdf(
    pdf: &[u8],
    package: &Package,
    starts: &HashMap<String, usize>,
) -> Result<Vec<u8>, String> {
    use lopdf::{Dictionary, Object};
    let mut doc = lopdf::Document::load_mem(pdf).map_err(|e| e.to_string())?;
    let pages: Vec<lopdf::ObjectId> = doc.get_pages().values().copied().collect();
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
    let (pdf, starts) = crate::epub_layout::render(&zip, &package)?;
    Ok((finish_pdf(&pdf, &package, &starts)?, package.title))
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
                Block::Text { kind, runs } => format!(
                    "{kind:?}:{}",
                    runs.iter().map(|r| r.text.as_str()).collect::<String>()
                ),
                Block::Image(path) => format!("image:{path}"),
                Block::Rule => "rule".into(),
            })
            .collect();
        assert_eq!(
            texts,
            vec![
                "Heading(1):Chapter One",
                "Body:Synthetic control methods compare a treated unit\u{a0}with a weighted donor pool.",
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
        let Block::Text { runs, .. } = &blocks[2] else {
            panic!()
        };
        assert!(runs.iter().any(|r| r.script == 1 && r.text == "2"));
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
