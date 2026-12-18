use nsh_core::prelude::*;
use std::fs::{self, OpenOptions};
use std::io::Write;
#[cfg(unix)]
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

static DATA_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
static TEMP_COUNTER: OnceLock<Mutex<u64>> = OnceLock::new();

/// Whether this is the installed app rather than a checkout or a test.
fn packaged() -> bool {
    std::env::current_exe()
        .is_ok_and(|executable| crate::bundle::packaged_resources(&executable).is_some())
}

/// Whether the root is the Electron app's own data directory.
pub fn is_shared() -> bool {
    std::env::var_os("PMR_USER_DATA").is_none() && packaged()
}

fn root_path() -> PathBuf {
    if let Ok(path) = std::env::var("PMR_USER_DATA") {
        return PathBuf::from(path);
    }
    if packaged()
        && let Some(home) = std::env::var_os("HOME")
    {
        return PathBuf::from(home).join("Library/Application Support/PDFMathReader");
    }
    if let Some(path) = nsh_core::data_dir() {
        return path.join("electron");
    }
    std::env::temp_dir().join(format!("pdfmathreader-nsh-{}-electron", std::process::id()))
}

pub fn root() -> PathBuf {
    root_path()
}

fn relative(name: &str) -> Result<PathBuf, String> {
    let path = Path::new(name);
    if name.is_empty()
        || path.is_absolute()
        || path.components().any(|part| {
            matches!(
                part,
                std::path::Component::ParentDir | std::path::Component::RootDir
            )
        })
    {
        return Err("User-data path must be relative and cannot contain '..'.".into());
    }
    let destination = root().join(path);
    let mut current = root();
    for component in path.components() {
        current.push(component.as_os_str());
        if fs::symlink_metadata(&current).is_ok_and(|meta| meta.file_type().is_symlink()) {
            return Err("User-data path cannot traverse a symlink.".into());
        }
    }
    Ok(destination)
}

fn copy_tree(source: &Path, target: &Path) -> Result<(), String> {
    fs::create_dir_all(target).map_err(|e| e.to_string())?;
    for entry in fs::read_dir(source).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        if entry.file_type().map_err(|e| e.to_string())?.is_symlink() {
            continue;
        }
        let target_entry = target.join(entry.file_name());
        if entry.file_type().map_err(|e| e.to_string())?.is_dir() {
            copy_tree(&entry.path(), &target_entry)?;
        } else {
            let name = entry.file_name().to_string_lossy().into_owned();
            if !(name.ends_with(".json") || name.ends_with(".enc")) {
                continue;
            }
            fs::copy(entry.path(), target_entry).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

fn backup_once_in(base: &Path) -> Result<(), String> {
    if !base.exists() {
        return Ok(());
    }
    let backups = base.join("backups");
    if fs::read_dir(&backups).ok().is_some_and(|entries| {
        entries.flatten().any(|entry| {
            entry
                .file_name()
                .to_string_lossy()
                .starts_with("before-nsh-")
        })
    }) {
        return Ok(());
    }
    let has_data = fs::read_dir(&base)
        .map_err(|e| e.to_string())?
        .flatten()
        .any(|entry| entry.file_name() != "backups");
    if !has_data {
        return Ok(());
    }
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_millis();
    let partial = backups.join(format!(
        ".partial-before-nsh-{stamp}-{}",
        std::process::id()
    ));
    let destination = backups.join(format!("before-nsh-{stamp}-{}", std::process::id()));
    fs::create_dir_all(&partial).map_err(|e| e.to_string())?;
    let result = (|| {
        for entry in fs::read_dir(&base).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            let name = entry.file_name().to_string_lossy().into_owned();
            if !(name.ends_with(".json")
                || name.ends_with(".enc")
                || name == "annotations"
                || name == "quick-links")
            {
                continue;
            }
            if entry.file_type().map_err(|e| e.to_string())?.is_symlink() {
                continue;
            }
            let target = partial.join(entry.file_name());
            if entry.file_type().map_err(|e| e.to_string())?.is_dir() {
                copy_tree(&entry.path(), &target)?;
            } else {
                fs::copy(entry.path(), target).map_err(|e| e.to_string())?;
            }
        }
        Ok::<(), String>(())
    })();
    if result.is_err() {
        let _ = fs::remove_dir_all(&partial);
        return result;
    }
    fs::rename(partial, destination).map_err(|e| e.to_string())
}
fn backup_once() -> Result<(), String> {
    backup_once_in(&root())
}

fn write_bytes_in(base: &Path, name: &str, bytes: &[u8]) -> Result<(), String> {
    let _guard = DATA_LOCK
        .get_or_init(|| Mutex::new(()))
        .lock()
        .map_err(|_| "User-data lock poisoned.".to_string())?;
    backup_once_in(base)?;
    let path = base.join(
        relative(name)?
            .strip_prefix(root())
            .map_err(|e| e.to_string())?,
    );
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let permissions = fs::metadata(&path)
        .ok()
        .map(|metadata| metadata.permissions());
    let counter = TEMP_COUNTER.get_or_init(|| Mutex::new(0));
    let mut number = counter
        .lock()
        .map_err(|_| "User-data lock poisoned.".to_string())?;
    *number += 1;
    let temporary = path.with_file_name(format!(
        ".{}.tmp-{}-{}",
        path.file_name().unwrap().to_string_lossy(),
        std::process::id(),
        *number
    ));
    let mut file = OpenOptions::new()
        .create_new(true)
        .write(true)
        .mode(0o600)
        .open(&temporary)
        .map_err(|e| e.to_string())?;
    #[cfg(not(unix))]
    if permissions.is_none() {
        file.set_permissions(fs::Permissions::readonly())
            .map_err(|e| e.to_string())?;
    }
    if let Err(error) = file.write_all(bytes) {
        let _ = fs::remove_file(&temporary);
        return Err(error.to_string());
    }
    if let Err(error) = file.sync_all() {
        let _ = fs::remove_file(&temporary);
        return Err(error.to_string());
    }
    drop(file);
    if let Some(mode) = permissions {
        if let Err(error) = fs::set_permissions(&temporary, mode) {
            let _ = fs::remove_file(&temporary);
            return Err(error.to_string());
        }
    }
    if let Err(error) = fs::rename(&temporary, &path) {
        let _ = fs::remove_file(&temporary);
        return Err(error.to_string());
    }
    Ok(())
}
pub fn write_bytes_atomically(name: &str, bytes: &[u8]) -> Result<(), String> {
    write_bytes_in(&root(), name, bytes)
}
/// Writes bytes atomically below the user-data root.
pub fn write_atomically(name: &str, bytes: &[u8]) -> Result<(), String> {
    write_bytes_atomically(name, bytes)
}

fn process_alive(pid: u32) -> bool {
    std::process::Command::new("kill")
        .args(["-0", &pid.to_string()])
        .status()
        .is_ok_and(|status| status.success())
}

#[module]
/// Access to the Electron-compatible user-data directory.
pub struct UserData;
#[module]
impl UserData {
    /// Returns the Electron-compatible user-data root.
    pub fn root() -> Result<String, String> {
        Ok(root().to_string_lossy().into_owned())
    }
    /// Makes the backup that comes before the first change to existing Electron data, for a
    /// process that writes there itself, and returns the directory.
    pub async fn prepare() -> Result<String, String> {
        blocking(|| {
            let _guard = DATA_LOCK
                .get_or_init(|| Mutex::new(()))
                .lock()
                .map_err(|_| "User-data lock poisoned.".to_string())?;
            backup_once()?;
            Ok(root().to_string_lossy().into_owned())
        })
        .await
        .map_err(|e| e.to_string())?
    }
    /// Reads a UTF-8 file, or returns null when it does not exist.
    pub async fn read(name: String) -> Result<Option<String>, String> {
        blocking(move || match fs::read(relative(&name)?) {
            Ok(bytes) => String::from_utf8(bytes)
                .map(Some)
                .map_err(|_| "User-data file is not UTF-8.".into()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(error.to_string()),
        })
        .await
        .map_err(|e| e.to_string())?
    }
    /// Reads a binary file, or returns null when it does not exist.
    pub async fn read_bytes(name: String) -> Result<Option<Vec<u8>>, String> {
        blocking(move || match fs::read(relative(&name)?) {
            Ok(bytes) => Ok(Some(bytes)),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(error.to_string()),
        })
        .await
        .map_err(|e| e.to_string())?
    }
    /// Writes a UTF-8 file atomically.
    pub async fn write(name: String, text: String) -> Result<(), String> {
        blocking(move || write_atomically(&name, text.as_bytes()))
            .await
            .map_err(|e| e.to_string())?
    }
    /// Writes a binary file atomically.
    pub async fn write_bytes(name: String, bytes: Vec<u8>) -> Result<(), String> {
        blocking(move || write_bytes_atomically(&name, &bytes))
            .await
            .map_err(|e| e.to_string())?
    }
    /// Removes a file if it exists.
    pub async fn remove(name: String) -> Result<(), String> {
        blocking(move || {
            let _guard = DATA_LOCK
                .get_or_init(|| Mutex::new(()))
                .lock()
                .map_err(|_| "User-data lock poisoned.".to_string())?;
            backup_once()?;
            match fs::remove_file(relative(&name)?) {
                Ok(()) => Ok(()),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
                Err(error) => Err(error.to_string()),
            }
        })
        .await
        .map_err(|e| e.to_string())?
    }
    /// Lists immediate child names, returning an empty list for a missing directory.
    pub async fn list(dir: String) -> Result<Vec<String>, String> {
        blocking(move || {
            let mut result = Vec::new();
            let entries = match fs::read_dir(relative(&dir)?) {
                Ok(entries) => entries,
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
                Err(error) => return Err(error.to_string()),
            };
            for item in entries {
                result.push(
                    item.map_err(|e| e.to_string())?
                        .file_name()
                        .to_string_lossy()
                        .into_owned(),
                );
            }
            result.sort();
            Ok(result)
        })
        .await
        .map_err(|e| e.to_string())?
    }
    /// Returns the modification time in Unix seconds, or null when absent.
    pub async fn modified(name: String) -> Result<Option<f64>, String> {
        blocking(move || {
            let time = match fs::metadata(relative(&name)?) {
                Ok(metadata) => metadata.modified().map_err(|e| e.to_string())?,
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
                Err(error) => return Err(error.to_string()),
            };
            Ok(Some(
                time.duration_since(UNIX_EPOCH)
                    .map_err(|e| e.to_string())?
                    .as_secs_f64(),
            ))
        })
        .await
        .map_err(|e| e.to_string())?
    }
    /// Reports whether Electron's SingletonLock names a live process.
    pub fn electron_running() -> bool {
        let lock = root().join("SingletonLock");
        let Ok(target) = fs::read_link(lock) else {
            return false;
        };
        target
            .file_name()
            .and_then(|name| name.to_str())
            .and_then(|name| name.rsplit_once('-'))
            .and_then(|(_, pid)| pid.parse().ok())
            .is_some_and(process_alive)
    }
}

#[cfg(test)]
mod tests {
    use super::{backup_once_in, relative};
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn fixture() -> std::path::PathBuf {
        let path = std::env::temp_dir().join(format!(
            "pmr-userdata-test-{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(path.join("annotations")).unwrap();
        fs::create_dir_all(path.join("quick-links")).unwrap();
        path
    }
    #[test]
    fn rejects_escape_paths() {
        assert!(relative("../x").is_err());
        assert!(relative("/tmp/x").is_err());
        assert!(relative("ok/x").is_ok());
    }

    #[test]
    fn backup_keeps_sidecars_and_excludes_pdfs() {
        let root = fixture();
        fs::write(root.join("reader-preferences.json"), "{}").unwrap();
        fs::write(root.join("annotations/a.json"), "{}").unwrap();
        fs::write(root.join("annotations/a.pdf"), "pdf").unwrap();
        fs::write(root.join("quick-links/a.json"), "{}").unwrap();
        backup_once_in(&root).unwrap();
        let backup = fs::read_dir(root.join("backups"))
            .unwrap()
            .next()
            .unwrap()
            .unwrap()
            .path();
        assert!(backup.join("reader-preferences.json").is_file());
        assert!(backup.join("annotations/a.json").is_file());
        assert!(!backup.join("annotations/a.pdf").exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn interrupted_backup_is_retried() {
        let root = fixture();
        fs::write(root.join("reader-preferences.json"), "{}").unwrap();
        fs::create_dir_all(root.join("backups/.partial-before-nsh-old")).unwrap();
        backup_once_in(&root).unwrap();
        assert!(
            fs::read_dir(root.join("backups"))
                .unwrap()
                .flatten()
                .any(|entry| entry
                    .file_name()
                    .to_string_lossy()
                    .starts_with("before-nsh-"))
        );
        fs::remove_dir_all(root).unwrap();
    }
}
