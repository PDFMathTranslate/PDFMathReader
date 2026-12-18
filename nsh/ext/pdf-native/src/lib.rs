//! PDF access for the NSH client of PDFMathReader, imported from TSX as
//! `pdf-native`. Documents are copied into the app's data directory under
//! the hash of their bytes; pages are rendered to PNG files in its cache
//! directory, which `<Image>` shows by path. Page text comes with a box per
//! character, for selecting and highlighting on the page image; highlights
//! are kept as JSON beside the library.

mod annotation_import;
mod appshell;
mod bundle;
mod cover;
mod diagnostics;
mod edit;
mod emphasis;
mod epub;
mod epub_css;
#[cfg(target_os = "macos")]
mod epub_layout;
mod fonts;
mod glyphs;
mod ink;
mod keychain;
mod links;
mod paragraphs;
mod region;
mod safe_storage;
mod search;
mod store;
mod translated_pdf;
mod userdata;
mod watermark;

#[cfg(target_os = "macos")]
mod pdf_links;
#[cfg(target_os = "macos")]
mod pdfkit;

use nsh_core::file_dialog::{FileFilter, OpenDialog};
use nsh_core::prelude::*;

pub use appshell::AppShell;
pub use diagnostics::Diagnostics;
pub use glyphs::{PageText, TextLine};
pub use keychain::Keychain;
pub use links::PageLink;
pub use paragraphs::{Geometry, Line, paragraphs};
pub use safe_storage::Credentials;
pub use search::{SearchMatch, SearchRect};
pub use userdata::UserData;

use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};

const CACHED_PAGE_TEXTS: usize = 48;
/// Electron's sample document, which the start page offers (`Pdf.importSample`).
const SAMPLE_PDF: &[u8] = include_bytes!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../../public/sample.pdf"
));

type PageTexts = HashMap<(String, u32), Arc<PageText>>;

static PAGE_TEXTS: Mutex<Option<PageTexts>> = Mutex::new(None);

fn cached_page_text(id: &str, index: u32) -> Result<PageText, String> {
    let key = (id.to_owned(), index);
    let lock = || {
        PAGE_TEXTS
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    };
    if let Some(text) = lock().as_ref().and_then(|cache| cache.get(&key)) {
        return Ok(PageText::clone(text));
    }
    let text = Arc::new(platform::page_text(id, index)?);
    let mut cache = lock();
    let cache = cache.get_or_insert_with(HashMap::new);
    if cache.len() >= CACHED_PAGE_TEXTS {
        cache.clear();
    }
    cache.insert(key, text.clone());
    Ok(PageText::clone(&text))
}

/// Removes `id` from the library and from every cache of this process.
fn discard(id: &str) -> Result<(), String> {
    if let Some(copy) = watermark::remembered_copy(id)
        && copy != id
        && store::history_only()?.contains(&copy)
    {
        discard(&copy)?;
    }
    for copy in fonts::remembered_copies(id) {
        if store::history_only()?.contains(&copy) {
            discard(&copy)?;
        }
    }
    watermark::forget(id);
    platform::forget(id);
    if let Some(cache) = PAGE_TEXTS
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .as_mut()
    {
        cache.retain(|(doc, _), _| doc != id);
    }
    store::discard(id)
}

/// Imports a document the user picked, dropped or opened: an import claims
/// the bytes, so a page edit that made the same document no longer marks it
/// history-only. The highlights and notes the PDF carries join the document's
/// annotations and leave the copy the library keeps (`annotation_import`).
fn import(data: &[u8], name: &str) -> Result<PdfInfo, String> {
    let imported = annotation_import::import(data);
    let id = match &imported.stripped {
        Some(kept) => store::save_kept(data, kept)?,
        None => store::save(data)?,
    };
    store::merge_imported(&id, &imported.annotations, &imported.native_refs)?;
    if let Some(links) = &imported.transfer_quick_links {
        store::save_transfer(&id, links)?;
    }
    store::set_history_only(&id, false)?;
    store::set_title(&id, name)?;
    platform::info(&id)
}

/// Keeps a page a translation kernel made, as a document the launch sweep
/// discards (`sweep_history`) unless it was already in the library.
fn import_translated(data: &[u8]) -> Result<PdfInfo, String> {
    let known = store::document_path(&store::document_id(data))?.exists();
    let id = store::save(data)?;
    if !known {
        store::set_history_only(&id, true)?;
    }
    platform::info(&id)
}

/// The largest PDF an EPUB may become, as Electron's converter.
const MAX_EPUB_PDF_BYTES: usize = 200 * 1024 * 1024;
/// Raised when the layout changes, so books are converted again (Electron's
/// `CONVERTER_VERSION`).
const EPUB_CONVERTER_VERSION: u32 = 6;

/// Imports an EPUB book as the paged PDF `epub::convert` makes of it, titled by its file name
/// with `.epub`, as Electron names it (`basename(path)`), or the book's title when there is no
/// name. A book converted before opens its earlier PDF, retitled so: the conversion is
/// remembered beside the library's documents, keyed by the book's bytes and the converter's
/// version.
fn import_epub(data: &[u8], name: &str) -> Result<PdfInfo, String> {
    let marker = store::document_path(&store::document_id(data))?
        .with_extension(format!("epub{EPUB_CONVERTER_VERSION}"));
    if let Ok(id) = std::fs::read_to_string(&marker) {
        let id = id.trim();
        if store::document_path(id).is_ok_and(|path| path.exists()) {
            store::set_history_only(id, false)?;
            if !name.trim().is_empty() {
                store::set_title(id, &epub_file_name(name, ""))?;
            }
            return platform::info(id);
        }
    }
    let (pdf, title) = epub::convert(data)?;
    if pdf.len() > MAX_EPUB_PDF_BYTES {
        return Err("The converted EPUB exceeds 200 MB.".into());
    }
    let info = import(&pdf, &epub_file_name(name, &title))?;
    store::write_atomically(&marker, info.id.as_bytes())?;
    Ok(info)
}

/// The name a converted book is shown by: its file name, ending in `.epub`, or `title` with
/// `.epub` when the file has no name.
fn epub_file_name(name: &str, title: &str) -> String {
    let stem = name.trim();
    let stem = stem
        .strip_suffix(".epub")
        .or_else(|| stem.strip_suffix(".EPUB"))
        .unwrap_or(stem);
    let stem = if stem.is_empty() { title.trim() } else { stem };
    format!("{stem}.epub")
}

/// Discards the documents page edits made that `keep` does not name, and
/// returns their ids.
fn sweep_history(keep: &[String]) -> Result<Vec<String>, String> {
    let mut keep = keep.to_vec();
    keep.extend(
        keep.clone()
            .iter()
            .filter_map(|id| watermark::remembered_copy(id)),
    );
    let mut swept = Vec::new();
    for id in store::history_only()? {
        if !keep.contains(&id) {
            discard(&id)?;
            swept.push(id);
        }
    }
    Ok(swept)
}

#[native_module("pdf-native")]
fn native(registry: &mut Registry) {
    registry.module::<Pdf>();
    registry.module::<Keychain>();
    registry.module::<UserData>();
    registry.module::<Credentials>();
    registry.module::<AppShell>();
    registry.module::<Diagnostics>();
}

/// A document in the library.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct PdfInfo {
    /// The first 16 hex digits of the SHA-256 of its bytes.
    pub id: String,
    /// The file name it was imported under, without `.pdf`.
    pub title: String,
    /// The size of each page in points, rotation applied.
    pub pages: Vec<PageSize>,
}

/// A page's size in points.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct PageSize {
    pub width: f64,
    pub height: f64,
}

/// One page of an edited document: page `page` (zero-based) of the library
/// document `doc`, turned clockwise by `turns` quarter turns and scaled by
/// `scale` (1 keeps its size; Electron's Align Page Widths and Heights).
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct PageRef {
    pub doc: String,
    pub page: u32,
    pub turns: u32,
    pub scale: f64,
}

/// One paragraph translation drawn over its page in a translated PDF (Electron's
/// `paragraphOverlay`): its box in points from the shown page's top left, the original's font
/// size, whether it is bold, its alignment (`left`, `center` or `right`) and the translation.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct OverlayParagraph {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub size: f64,
    pub bold: bool,
    pub align: String,
    pub text: String,
}

/// One page of a translated PDF: the first page of library document `kernel` (a page the Fast
/// or Precise kernel translated), or else the original page with `paragraphs` drawn over it.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct TranslatedPage {
    pub kernel: Option<String>,
    pub paragraphs: Vec<OverlayParagraph>,
}

/// One entry of the document's outline.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct OutlineItem {
    pub label: String,
    /// The zero-based page it points to.
    pub page: u32,
    /// 0 for top-level entries.
    pub depth: u32,
}

/// Imports, renders and reads PDF documents.
#[module]
pub struct Pdf;

#[module]
impl Pdf {
    /// The SHA-256 of the file at `path` in hex, Electron's `contentHash`; `null` when it cannot
    /// be read. It starts with the id of the copy `import_opened_path` makes of the same bytes.
    pub async fn file_hash(path: String) -> Result<Option<String>, String> {
        blocking(move || {
            use sha2::{Digest, Sha256};
            let mut digest = Sha256::new();
            std::fs::File::open(path)
                .and_then(|mut file| std::io::copy(&mut file, &mut digest))
                .ok()
                .map(|_| hex::encode(digest.finalize()))
        })
        .await
        .map_err(|error| error.to_string())
    }

    /// Shows a native open panel and returns the selected document's absolute path.
    /// Unlike `Picker.pickFiles`, this keeps the path so Electron can share the same
    /// recent-document entry and observe changes to the original file.
    pub async fn pick_document_path() -> Result<Option<String>, String> {
        let picked = pick_paths(
            OpenDialog::files()
                .filter(FileFilter::new("PDF documents", ["pdf", "epub"]))
                .button_label("Open"),
        )
        .await
        .map_err(|error| error.to_string())?;
        Ok(picked.and_then(|paths| {
            paths
                .into_iter()
                .next()
                .map(|path| path.to_string_lossy().into_owned())
        }))
    }

    /// Sets where documents (`dataDir`) and page images (`cacheDir`) go.
    /// Call once before the other functions. A host without these
    /// directories (headless tests, some embedding hosts) gets
    /// `pdfmathreader-nsh-<pid>/` in the system's temporary directory, one per
    /// process so parallel test runs do not sweep each other's documents.
    pub fn configure(data_dir: Option<String>, cache_dir: Option<String>) -> Result<(), String> {
        let fallback =
            std::env::temp_dir().join(format!("pdfmathreader-nsh-{}", std::process::id()));
        store::configure(
            data_dir.map_or_else(|| fallback.join("data"), Into::into),
            cache_dir.map_or_else(|| fallback.join("cache"), Into::into),
        )
    }

    /// The absolute path of the Node backend launcher: the packaged app's
    /// own, or this checkout's when the app runs from one.
    pub fn backend_script() -> Result<String, String> {
        bundle::backend_script().map(|path| path.to_string_lossy().into_owned())
    }

    /// Makes `node` mean the packaged app's own Node from here on.
    pub fn use_packaged_node() {
        bundle::use_packaged_node();
    }

    /// The absolute path of a library document's PDF file.
    pub fn document_path(id: String) -> Result<String, String> {
        let path = store::document_path(&id)?;
        if !path.exists() {
            return Err(format!("Unknown document id {id:?}."));
        }
        path.to_str()
            .map(str::to_owned)
            .ok_or_else(|| "The library path is not UTF-8.".into())
    }

    /// The bytes of a library document's PDF file.
    pub async fn document_bytes(id: String) -> Result<Vec<u8>, String> {
        blocking(move || {
            let path = store::document_path(&id)?;
            std::fs::read(&path).map_err(|_| format!("Unknown document id {id:?}."))
        })
        .await
        .map_err(|error| error.to_string())?
    }

    /// Imports a document from its bytes (a file picked in the open panel).
    pub async fn import_bytes(name: String, data: Vec<u8>) -> Result<PdfInfo, String> {
        blocking(move || import(&data, &name))
            .await
            .map_err(|error| error.to_string())?
    }

    /// Imports the sample document the start page offers while there are no recent documents
    /// (Electron's Try a sample document, `public/sample.pdf`).
    pub async fn import_sample() -> Result<PdfInfo, String> {
        blocking(|| import(SAMPLE_PDF, "A quieter way to read.pdf"))
            .await
            .map_err(|error| error.to_string())?
    }

    /// Imports an EPUB book (picked in the open panel) as a paged document: its chapters laid
    /// out on A5 pages with its contents as the outline (Settings › Experimental › Support
    /// EPUB files). The first opening takes a few seconds; later ones reuse the conversion.
    pub async fn import_epub_bytes(name: String, data: Vec<u8>) -> Result<PdfInfo, String> {
        blocking(move || import_epub(&data, &name))
            .await
            .map_err(|error| error.to_string())?
    }

    /// `importEpubBytes` for a book the user dropped, which NSH grants `fs.read`.
    pub async fn import_epub_path(sys: System, path: String) -> Result<PdfInfo, JsError> {
        let path = sys.readable_file(&path)?;
        blocking(move || {
            let data = std::fs::read(&path).map_err(|error| error.to_string())?;
            let name = path
                .file_name()
                .map(|name| name.to_string_lossy().into_owned());
            import_epub(&data, &name.unwrap_or_default())
        })
        .await
        .map_err(|error| JsError::Error(error.to_string()))?
        .map_err(JsError::Error)
    }

    /// `importEpubBytes` for a book the system handed the app (Finder, Open With, the Dock),
    /// as `importOpenedPath`: the path must name an existing regular file ending in `.epub`.
    pub async fn import_opened_epub_path(path: String) -> Result<PdfInfo, String> {
        blocking(move || {
            let path = std::fs::canonicalize(&path).map_err(|error| error.to_string())?;
            let is_epub = path
                .extension()
                .is_some_and(|extension| extension.eq_ignore_ascii_case("epub"));
            if !is_epub || !path.is_file() {
                return Err(format!("{} is not an EPUB file.", path.display()));
            }
            let data = std::fs::read(&path).map_err(|error| error.to_string())?;
            let name = path
                .file_name()
                .map(|name| name.to_string_lossy().into_owned());
            import_epub(&data, &name.unwrap_or_default())
        })
        .await
        .map_err(|error| error.to_string())?
    }

    /// Keeps a page translated by the Fast or Precise kernel (the PDF
    /// `/api/math-page` answers) so `renderPage` can draw it. It stays out of
    /// the library and goes at the next launch's `sweepHistoryDocuments`
    /// unless that is told to keep it.
    pub async fn import_translated_page(data: Vec<u8>) -> Result<PdfInfo, String> {
        blocking(move || {
            let info = import_translated(&data)?;
            fonts::mark_translated(&info.id);
            Ok(info)
        })
        .await
        .map_err(|error| error.to_string())?
    }

    /// Imports a document from a path the app may read (a dropped file or
    /// one the system asked the app to open).
    pub async fn import_path(sys: System, path: String) -> Result<PdfInfo, JsError> {
        let path = sys.readable_file(&path)?;
        blocking(move || {
            let data = std::fs::read(&path).map_err(|error| error.to_string())?;
            let name = path
                .file_name()
                .map(|name| name.to_string_lossy().into_owned());
            import(&data, &name.unwrap_or_default())
        })
        .await
        .map_err(|error| JsError::Error(error.to_string()))?
        .map_err(JsError::Error)
    }

    /// Imports a PDF the system handed the app (`Application.on("openFiles")`:
    /// a Finder double-click, Open With, a file dropped on the Dock icon).
    /// NSH grants `fs.read` only to files the user dropped, pasted or picked,
    /// so these come through here: the path must name an existing regular
    /// file ending in `.pdf`, and only its bytes are read.
    pub async fn import_opened_path(path: String) -> Result<PdfInfo, String> {
        blocking(move || {
            let path = std::fs::canonicalize(&path).map_err(|error| error.to_string())?;
            let is_pdf = path
                .extension()
                .is_some_and(|extension| extension.eq_ignore_ascii_case("pdf"));
            if !is_pdf || !path.is_file() {
                return Err(format!("{} is not a PDF file.", path.display()));
            }
            let data = std::fs::read(&path).map_err(|error| error.to_string())?;
            let name = path
                .file_name()
                .map(|name| name.to_string_lossy().into_owned());
            import(&data, &name.unwrap_or_default())
        })
        .await
        .map_err(|error| error.to_string())?
    }

    /// A document of the library, by id.
    pub async fn open(id: String) -> Result<PdfInfo, String> {
        blocking(move || platform::info(&id))
            .await
            .map_err(|error| error.to_string())?
    }

    /// Renders page `index` `width` pixels wide and resolves with the PNG's
    /// absolute path. Renders are kept, so asking again is a file lookup.
    pub async fn render_page(id: String, index: u32, width: u32) -> Result<String, String> {
        blocking(move || {
            platform::render(
                &fonts::source_id(&watermark::source_id(&id)?)?,
                index,
                width,
            )
        })
        .await
        .map_err(|error| error.to_string())?
    }

    /// Renders page `index` as `renderPage` does, but always in the PDF's
    /// own fonts: the sidebar's thumbnails, the page gallery and the library's
    /// covers, which Electron draws from the original document whatever
    /// document fonts the reader uses. Watermark removal still applies.
    pub async fn render_thumbnail(id: String, index: u32, width: u32) -> Result<String, String> {
        blocking(move || platform::render(&watermark::source_id(&id)?, index, width))
            .await
            .map_err(|error| error.to_string())?
    }

    /// Settings › General › Show translations over the original: the id of
    /// translated page `id` (one `importTranslatedPage` made) with the paper
    /// colour laid under each translated paragraph whose original is part of a
    /// page image, as Electron's `translation-cover.mjs`. `boxes` holds nine
    /// numbers per translated paragraph: the original's `x, y, width, height` in
    /// points from the page's top left, the translation's, and the font size.
    /// Resolves with `id` itself when nothing needs a cover.
    pub async fn cover_translated_page(id: String, boxes: Vec<f64>) -> Result<String, String> {
        blocking(move || cover::covered_copy(&id, &boxes))
            .await
            .map_err(|error| error.to_string())?
    }

    /// Renders page `index` `width` pixels wide, as `renderPage`, and
    /// resolves with the path of a transparent PNG of the same size holding
    /// only what makes the glyphs in `boxes` bolder: five numbers per box,
    /// `x, y, width, height` as fractions of the page's size and the ink's
    /// growth as a fraction of its width. Drawn over the page image, it is
    /// bionic reading's and TF-IDF weighting's bold. Kept, like renders.
    pub async fn render_glyph_emphasis(
        id: String,
        index: u32,
        width: u32,
        boxes: Vec<f64>,
    ) -> Result<String, String> {
        blocking(move || {
            let source = fonts::source_id(&watermark::source_id(&id)?)?;
            let page = platform::render(&source, index, width)?;
            let path = emphasis::emphasis_image(std::path::Path::new(&page), &boxes)?;
            path.to_str()
                .map(str::to_owned)
                .ok_or_else(|| "The cache path is not UTF-8.".into())
        })
        .await
        .map_err(|error| error.to_string())?
    }

    /// The PNG of the box `x, y, w, h` (page points from the top left, as
    /// `pageText`) of page `index`, for formula OCR: rendered at Electron's
    /// resolution for the region (up to 3 pixels per point, about 4 Mpx at
    /// most), flattened on white with an 8-pixel white margin.
    pub async fn render_region_png(
        id: String,
        index: u32,
        x: f64,
        y: f64,
        w: f64,
        h: f64,
    ) -> Result<Vec<u8>, String> {
        blocking(move || {
            let source = watermark::source_id(&id)?;
            let info = platform::info(&source)?;
            let size = info
                .pages
                .get(index as usize)
                .ok_or_else(|| format!("No page {index}."))?;
            let width = region::render_width(size.width, w, h);
            let page = platform::render(&source, index, width)?;
            region::region_png(
                std::path::Path::new(&page),
                (
                    x / size.width,
                    y / size.height,
                    w / size.width,
                    h / size.height,
                ),
            )
        })
        .await
        .map_err(|error| error.to_string())?
    }

    /// Which pixel rows of page `index` hold ink, top to bottom, scanned on
    /// a render at most 768 pixels wide (one row per pixel; the page's height
    /// in points over the row count is the scale), for Optimize Paragraph
    /// Gaps: Electron's scan of the rendered page for blank bands.
    pub async fn ink_rows(id: String, index: u32) -> Result<Vec<bool>, String> {
        blocking(move || {
            let source = watermark::source_id(&id)?;
            let info = platform::info(&source)?;
            let size = info
                .pages
                .get(index as usize)
                .ok_or_else(|| format!("No page {index}."))?;
            let page = platform::render(&source, index, ink::scan_width(size.width))?;
            ink::png_ink_rows(std::path::Path::new(&page))
        })
        .await
        .map_err(|error| error.to_string())?
    }

    /// Sets Settings › Appearance › Document fonts: six family names each for
    /// original documents and for pages a translation kernel made (serif,
    /// sans-serif, monospaced, then the same for CJK characters; empty keeps
    /// the PDF's font). While any applies, `renderPage` and
    /// `renderGlyphEmphasis` draw that text with the installed fonts, from a
    /// copy of the document made once per set of families and kept.
    pub fn set_document_fonts(original: Vec<String>, translated: Vec<String>) {
        let families = |names: Vec<String>| {
            let mut names = names.into_iter().map(|name| name.trim().to_owned());
            let mut next = || names.next().unwrap_or_default();
            fonts::Families {
                text: [next(), next(), next()],
                cjk: [next(), next(), next()],
            }
        };
        fonts::set_families(families(original), families(translated));
    }

    /// Turns watermark removal on or off (Settings › Experimental › Remove
    /// watermarks). While it is on, `renderPage`, `renderGlyphEmphasis`,
    /// `pageText`, `pageParagraphs` and `searchPage` serve a copy of the
    /// document without its watermarks, made at first use and kept; a
    /// document without watermarks is served as it is.
    pub fn set_watermark_removal(enabled: bool) {
        watermark::set_enabled(enabled);
    }

    /// The text runs watermark removal takes off page `index` of `id`
    /// (zero-based), for leaving the backend's layout paragraphs that only
    /// hold a watermark untranslated, as Electron's `withoutWatermarks`. None
    /// while removal is off or the page has no watermark text.
    pub async fn watermark_texts(id: String, index: u32) -> Result<Vec<String>, String> {
        blocking(move || watermark::texts(&id, index))
            .await
            .map_err(|error| error.to_string())?
    }

    /// The text of page `index`, joined into paragraphs.
    pub async fn page_paragraphs(id: String, index: u32) -> Result<Vec<String>, String> {
        blocking(move || {
            platform::page_lines(&watermark::source_id(&id)?, index).map(|lines| paragraphs(&lines))
        })
        .await
        .map_err(|error| error.to_string())?
    }

    /// The document's outline, flattened in reading order.
    pub async fn outline(id: String) -> Result<Vec<OutlineItem>, String> {
        blocking(move || platform::outline(&id))
            .await
            .map_err(|error| error.to_string())?
    }

    /// The links of page `index` (internal destinations and URLs), in the
    /// frame of `pageText`, top to bottom.
    pub async fn page_links(id: String, index: u32) -> Result<Vec<PageLink>, String> {
        blocking(move || platform::page_links(&id, index).map(links::tidy))
            .await
            .map_err(|error| error.to_string())?
    }

    /// The text of page `index` with a box per UTF-16 unit and its lines,
    /// in page points from the top left corner of the page as rendered.
    pub async fn page_text(id: String, index: u32) -> Result<PageText, String> {
        blocking(move || cached_page_text(&watermark::source_id(&id)?, index))
            .await
            .map_err(|error| error.to_string())?
    }

    /// The matches of `query` on page `index`, in text order, each boxed
    /// per line in the frame of `pageText`. `mode` is `"fuzzy"` (case,
    /// width and spaces ignored; several words meet in one paragraph),
    /// `"exact"` (ignoring case) or `"regex"` (Rust syntax, ignoring case).
    /// A bad pattern fails with a message starting `Invalid regular
    /// expression`.
    pub async fn search_page(
        id: String,
        index: u32,
        query: String,
        mode: String,
    ) -> Result<Vec<SearchMatch>, String> {
        blocking(move || {
            let Some(query) = search::Query::new(&query, search::Mode::parse(&mode)?)? else {
                return Ok(Vec::new());
            };
            Ok(search::find(
                &cached_page_text(&watermark::source_id(&id)?, index)?,
                index,
                &query,
            ))
        })
        .await
        .map_err(|error| error.to_string())?
    }

    /// The document's annotations, the JSON array `saveAnnotations` wrote
    /// (`[]` before any).
    pub async fn annotations(id: String) -> Result<String, String> {
        blocking(move || store::annotations(&id))
            .await
            .map_err(|error| error.to_string())?
    }

    /// Replaces the document's annotations with `json`, a JSON array.
    pub async fn save_annotations(id: String, json: String) -> Result<(), String> {
        blocking(move || store::save_annotations(&id, &json))
            .await
            .map_err(|error| error.to_string())?
    }

    /// Makes a document of `pages`, taken from `id` and any other library
    /// documents, and resolves with it: a new library document under the
    /// title of `id`. `id` itself stays as it was; annotations are the
    /// app's to carry over (`saveAnnotations` on the new id).
    pub async fn edit_pages(id: String, pages: Vec<PageRef>) -> Result<PdfInfo, String> {
        blocking(move || edit::edit(&id, &pages))
            .await
            .map_err(|error| error.to_string())?
    }

    /// Removes a library document with its annotations and rendered pages,
    /// as an edit's undo history lets go of it.
    pub async fn discard_document(id: String) -> Result<(), String> {
        blocking(move || discard(&id))
            .await
            .map_err(|error| error.to_string())?
    }

    /// Discards the documents page edits made (kept only for an undo
    /// history) that `keep` does not name, and resolves with their ids. Call
    /// it at launch, before any edit, with the ids the library lists and the
    /// tabs show. A document the user imported is never discarded here.
    pub async fn sweep_history_documents(keep: Vec<String>) -> Result<Vec<String>, String> {
        blocking(move || sweep_history(&keep))
            .await
            .map_err(|error| error.to_string())?
    }

    /// Writes the translated PDF of document `id` (File › View Translated File in Finder and
    /// AirDrop Translated File), one entry of `pages` per page, as `<name>-translated.pdf` in
    /// the data directory's `translated-files/<id>/`, and resolves with its path.
    pub async fn write_translated_pdf(
        id: String,
        name: String,
        pages: Vec<TranslatedPage>,
    ) -> Result<String, String> {
        blocking(move || {
            let library = store::document_path(&id)?;
            let data = library
                .parent()
                .and_then(|folder| folder.parent())
                .ok_or("The data directory is unknown.")?;
            let path = data
                .join("translated-files")
                .join(&id)
                .join(translated_pdf::file_name(&name));
            translated_pdf::write(&id, &pages, &path)?;
            Ok(path.to_string_lossy().into_owned())
        })
        .await
        .map_err(|error| error.to_string())?
    }

    /// The quick links a device sent along in document `id`'s PDF, as the JSON list it sent
    /// (pages from 1), or `""` when none came: Electron's transfer quick links, which a
    /// document without quick links of its own takes.
    pub async fn transfer_quick_links(id: String) -> Result<String, String> {
        blocking(move || store::transfer(&id))
            .await
            .map_err(|error| error.to_string())?
    }

    /// Writes document `id`'s PDF with its annotations in, as Electron keeps them in the file
    /// (`embedAnnotationDocument`: a highlight as `/Highlight`, a note as `/Text`, each with the
    /// annotation itself, so the app reads them back), as `<name>.pdf` in the app's data folder.
    /// Resolves with its path; a document without annotations is its library copy.
    pub async fn write_annotated_pdf(id: String, name: String) -> Result<String, String> {
        blocking(move || {
            let library = store::document_path(&id)?;
            let json = store::annotations(&id)?;
            if json.trim() == "[]" {
                return Ok(library.to_string_lossy().into_owned());
            }
            let data = std::fs::read(&library).map_err(|error| error.to_string())?;
            let bytes = annotation_import::embed(&data, &json)?;
            let folder = library
                .parent()
                .and_then(|folder| folder.parent())
                .ok_or("The data directory is unknown.")?
                .join("annotated-files")
                .join(&id);
            std::fs::create_dir_all(&folder).map_err(|error| error.to_string())?;
            let path = folder.join(annotation_import::file_name(&name));
            store::write_atomically(&path, &bytes)?;
            Ok(path.to_string_lossy().into_owned())
        })
        .await
        .map_err(|error| error.to_string())?
    }

    /// Writes an annotation export, `text`, to `path`: the file the user
    /// chose in the save dialog (`pickSavePath`), which NSH grants the app
    /// no `fs.write` for outside the folders nsh.json names. Only an
    /// absolute path ending in `.md` or `.txt` is written.
    pub async fn write_export(path: String, text: String) -> Result<(), String> {
        blocking(move || {
            let path = std::path::PathBuf::from(path);
            let text_file = path.extension().is_some_and(|extension| {
                ["md", "txt"]
                    .iter()
                    .any(|allowed| extension.eq_ignore_ascii_case(allowed))
            });
            if !path.is_absolute() || !text_file {
                return Err("Exports are written only to Markdown or text files.".to_owned());
            }
            std::fs::write(&path, text).map_err(|error| error.to_string())
        })
        .await
        .map_err(|error| error.to_string())?
    }
}

#[cfg(target_os = "macos")]
use pdfkit as platform;

#[cfg(not(target_os = "macos"))]
mod platform {
    use super::{Line, OutlineItem, PageLink, PageText, PdfInfo};

    const UNSUPPORTED: &str = "PDF rendering is only implemented on macOS in this pilot.";

    pub fn info(_id: &str) -> Result<PdfInfo, String> {
        Err(UNSUPPORTED.into())
    }

    pub fn render(_id: &str, _index: u32, _width: u32) -> Result<String, String> {
        Err(UNSUPPORTED.into())
    }

    pub fn page_lines(_id: &str, _index: u32) -> Result<Vec<Line>, String> {
        Err(UNSUPPORTED.into())
    }

    pub fn outline(_id: &str) -> Result<Vec<OutlineItem>, String> {
        Err(UNSUPPORTED.into())
    }

    pub fn page_text(_id: &str, _index: u32) -> Result<PageText, String> {
        Err(UNSUPPORTED.into())
    }

    pub fn page_links(_id: &str, _index: u32) -> Result<Vec<PageLink>, String> {
        Err(UNSUPPORTED.into())
    }

    pub fn forget(_id: &str) {}
}
