//! PDF access for the NSH client of PDFMathReader, imported from TSX as
//! `pdf-native`. Documents are copied into the app's data directory under
//! the hash of their bytes; pages are rendered to PNG files in its cache
//! directory, which `<Image>` shows by path. Page text comes with a box per
//! character, for selecting and highlighting on the page image; highlights
//! are kept as JSON beside the library.

mod edit;
mod glyphs;
mod keychain;
mod paragraphs;
mod search;
mod store;

#[cfg(target_os = "macos")]
mod pdfkit;

use nsh_core::prelude::*;

pub use glyphs::{PageText, TextLine};
pub use keychain::Keychain;
pub use paragraphs::{Geometry, Line, paragraphs};
pub use search::{SearchMatch, SearchRect};

use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};

const CACHED_PAGE_TEXTS: usize = 48;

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
/// history-only.
fn import(data: &[u8], name: &str) -> Result<PdfInfo, String> {
    let id = store::save(data)?;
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

/// Discards the documents page edits made that `keep` does not name, and
/// returns their ids.
fn sweep_history(keep: &[String]) -> Result<Vec<String>, String> {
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
/// document `doc`, turned clockwise by `turns` quarter turns.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct PageRef {
    pub doc: String,
    pub page: u32,
    pub turns: u32,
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
    /// Sets where documents (`dataDir`) and page images (`cacheDir`) go.
    /// Call once before the other functions. A host without these
    /// directories (headless tests, some embedding hosts) gets
    /// `pdfmathreader-nsh/` in the system's temporary directory.
    pub fn configure(data_dir: Option<String>, cache_dir: Option<String>) -> Result<(), String> {
        let fallback = std::env::temp_dir().join("pdfmathreader-nsh");
        store::configure(
            data_dir.map_or_else(|| fallback.join("data"), Into::into),
            cache_dir.map_or_else(|| fallback.join("cache"), Into::into),
        )
    }

    /// The absolute path of the Node backend launcher in this checkout.
    pub fn backend_script() -> String {
        concat!(env!("CARGO_MANIFEST_DIR"), "/../../backend/serve.mjs").to_owned()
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

    /// Keeps a page translated by the Fast or Precise kernel (the PDF
    /// `/api/math-page` answers) so `renderPage` can draw it. It stays out of
    /// the library and goes at the next launch's `sweepHistoryDocuments`
    /// unless that is told to keep it.
    pub async fn import_translated_page(data: Vec<u8>) -> Result<PdfInfo, String> {
        blocking(move || import_translated(&data))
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
        blocking(move || platform::render(&id, index, width))
            .await
            .map_err(|error| error.to_string())?
    }

    /// The text of page `index`, joined into paragraphs.
    pub async fn page_paragraphs(id: String, index: u32) -> Result<Vec<String>, String> {
        blocking(move || platform::page_lines(&id, index).map(|lines| paragraphs(&lines)))
            .await
            .map_err(|error| error.to_string())?
    }

    /// The document's outline, flattened in reading order.
    pub async fn outline(id: String) -> Result<Vec<OutlineItem>, String> {
        blocking(move || platform::outline(&id))
            .await
            .map_err(|error| error.to_string())?
    }

    /// The text of page `index` with a box per UTF-16 unit and its lines,
    /// in page points from the top left corner of the page as rendered.
    pub async fn page_text(id: String, index: u32) -> Result<PageText, String> {
        blocking(move || cached_page_text(&id, index))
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
            Ok(search::find(&cached_page_text(&id, index)?, index, &query))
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
}

#[cfg(target_os = "macos")]
use pdfkit as platform;

#[cfg(not(target_os = "macos"))]
mod platform {
    use super::{Line, OutlineItem, PageText, PdfInfo};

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

    pub fn forget(_id: &str) {}
}
