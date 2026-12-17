//! Where documents and page images live on disk.

use std::{
    collections::BTreeSet,
    fs,
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
};

use sha2::{Digest, Sha256};

struct Dirs {
    library: PathBuf,
    pages: PathBuf,
    annotations: PathBuf,
}

static DIRS: OnceLock<Dirs> = OnceLock::new();

pub fn configure(data_dir: PathBuf, cache_dir: PathBuf) -> Result<(), String> {
    let dirs = Dirs {
        library: data_dir.join("library"),
        pages: cache_dir.join("pages"),
        annotations: data_dir.join("annotations"),
    };
    for dir in [&dirs.library, &dirs.pages, &dirs.annotations] {
        fs::create_dir_all(dir).map_err(|error| format!("{}: {error}", dir.display()))?;
    }
    match DIRS.get() {
        Some(existing) if existing.library != dirs.library || existing.pages != dirs.pages => {
            Err("The PDF store is already configured with other directories.".into())
        }
        Some(_) => Ok(()),
        None => {
            let _ = DIRS.set(dirs);
            Ok(())
        }
    }
}

fn dirs() -> Result<&'static Dirs, String> {
    DIRS.get().ok_or_else(|| "Call Pdf.configure first.".into())
}

pub fn document_id(data: &[u8]) -> String {
    hex::encode(&Sha256::digest(data)[..8])
}

fn valid_id(id: &str) -> Result<&str, String> {
    if id.len() == 16 && id.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        Ok(id)
    } else {
        Err(format!("Unknown document id {id:?}."))
    }
}

pub fn document_path(id: &str) -> Result<PathBuf, String> {
    Ok(dirs()?.library.join(format!("{}.pdf", valid_id(id)?)))
}

fn title_path(id: &str) -> Result<PathBuf, String> {
    Ok(dirs()?.library.join(format!("{}.title", valid_id(id)?)))
}

pub fn page_path(id: &str, index: u32, width: u32) -> Result<PathBuf, String> {
    let dir = dirs()?.pages.join(valid_id(id)?);
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    Ok(dir.join(format!("{index}@{width}.png")))
}

/// A file `name` in the cache directory's `folder`, which is made when missing.
pub fn cache_path(folder: &str, name: &str) -> Result<PathBuf, String> {
    let pages = &dirs()?.pages;
    let dir = pages.parent().unwrap_or(pages).join(folder);
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    Ok(dir.join(name))
}

fn annotations_path(id: &str) -> Result<PathBuf, String> {
    Ok(dirs()?.annotations.join(format!("{}.json", valid_id(id)?)))
}

/// The document's annotations as the JSON the app saved, `[]` before any.
pub fn annotations(id: &str) -> Result<String, String> {
    match fs::read_to_string(annotations_path(id)?) {
        Ok(json) => Ok(json),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok("[]".into()),
        Err(error) => Err(error.to_string()),
    }
}

pub fn save_annotations(id: &str, json: &str) -> Result<(), String> {
    let json = json.trim();
    if !(json.starts_with('[') && json.ends_with(']')) {
        return Err("Annotations must be a JSON array.".into());
    }
    write_atomically(&annotations_path(id)?, json.as_bytes())
}

pub fn save(data: &[u8]) -> Result<String, String> {
    if !data.starts_with(b"%PDF-") {
        return Err("The file is not a PDF document.".into());
    }
    let id = document_id(data);
    let path = document_path(&id)?;
    if !path.exists() {
        write_atomically(&path, data)?;
    }
    Ok(id)
}

pub fn set_title(id: &str, file_name: &str) -> Result<(), String> {
    let title = file_name.trim();
    let title = title
        .strip_suffix(".pdf")
        .or_else(|| title.strip_suffix(".PDF"))
        .unwrap_or(title);
    if title.is_empty() {
        return Ok(());
    }
    write_atomically(&title_path(id)?, title.as_bytes())
}

pub fn title(id: &str) -> String {
    title_path(id)
        .ok()
        .and_then(|path| fs::read_to_string(path).ok())
        .unwrap_or_else(|| id.to_owned())
}

pub fn write_atomically(path: &Path, data: &[u8]) -> Result<(), String> {
    let partial = path.with_extension("partial");
    fs::write(&partial, data).map_err(|error| error.to_string())?;
    fs::rename(&partial, path).map_err(|error| error.to_string())
}

/// Removes a document from the library: its PDF, title, annotations and
/// rendered pages. A document that is not there is no error.
pub fn discard(id: &str) -> Result<(), String> {
    let dirs = dirs()?;
    let id = valid_id(id)?;
    set_history_only(id, false)?;
    for path in [document_path(id)?, title_path(id)?, annotations_path(id)?] {
        match fs::remove_file(&path) {
            Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
                return Err(format!("{}: {error}", path.display()));
            }
            _ => {}
        }
    }
    match fs::remove_dir_all(dirs.pages.join(id)) {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(error.to_string()),
        _ => Ok(()),
    }
}

static HISTORY_LOCK: Mutex<()> = Mutex::new(());

/// The ids page edits made and no import has brought in since, one per line
/// in `library/history-only.txt`: the documents an undo history may have left
/// behind when the app quit.
fn history_path() -> Result<PathBuf, String> {
    Ok(dirs()?.library.join("history-only.txt"))
}

fn read_history(path: &Path) -> BTreeSet<String> {
    fs::read_to_string(path)
        .unwrap_or_default()
        .lines()
        .filter(|line| valid_id(line).is_ok())
        .map(str::to_owned)
        .collect()
}

fn write_history(path: &Path, ids: &BTreeSet<String>) -> Result<(), String> {
    let mut text = String::new();
    for id in ids {
        text += id;
        text.push('\n');
    }
    write_atomically(path, text.as_bytes())
}

/// Marks `id` as made by a page edit (`true`) or brought in by the user
/// (`false`, which an import of the same bytes sets again).
pub fn set_history_only(id: &str, history_only: bool) -> Result<(), String> {
    let id = valid_id(id)?;
    let path = history_path()?;
    let _guard = HISTORY_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let mut ids = read_history(&path);
    let changed = if history_only {
        ids.insert(id.to_owned())
    } else {
        ids.remove(id)
    };
    if changed {
        write_history(&path, &ids)?;
    }
    Ok(())
}

/// The documents page edits made that no import has claimed since.
pub fn history_only() -> Result<BTreeSet<String>, String> {
    let path = history_path()?;
    let _guard = HISTORY_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    Ok(read_history(&path))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_are_short_content_hashes() {
        let id = document_id(b"%PDF-1.7 example");
        assert_eq!(id.len(), 16);
        assert_eq!(id, document_id(b"%PDF-1.7 example"));
        assert_ne!(id, document_id(b"%PDF-1.7 other"));
        assert!(valid_id(&id).is_ok());
    }

    #[test]
    fn ids_cannot_name_other_files() {
        assert!(valid_id("../../etc/passwd").is_err());
        assert!(valid_id("0123456789abcdeg").is_err());
    }
}
