//! The Electron app's encrypted service keys, shared with it.
//!
//! Electron's `safeStorage` encrypts with Chromium's macOS `v10` format: AES-128-CBC with a key
//! derived from a password in the login keychain, the generic password of service
//! `PDFMathReader Safe Storage` and account `PDFMathReader Key`. `service-credentials.mjs` keeps
//! `translation-service-credentials.enc`, the JSON `{engine: {service: {field: value}}}`, where
//! the engine `custom` holds the custom services' keys.
//!
//! The password stays in this module. Only the packaged app reads Electron's item; another run
//! takes `PMR_SAFE_STORAGE_PASSWORD`, or has no shared keys.

use std::path::Path;
use std::sync::Mutex;

use aes::Aes128;
use cbc::{Decryptor, Encryptor};
use cipher::{BlockModeDecrypt, BlockModeEncrypt, KeyIvInit, block_padding::Pkcs7};
use nsh_core::prelude::*;
use pbkdf2::pbkdf2_hmac;
use serde_json::{Map, Value};
use sha1::Sha1;

use crate::userdata;

const PREFIX: &[u8] = b"v10";
const IV: [u8; 16] = [b' '; 16];
const FILE: &str = "translation-service-credentials.enc";
/// Every file of Electron's that is encrypted with the password.
const ENCRYPTED: [&str; 3] = [FILE, "openai-key.enc", "chatgpt-subscription.enc"];

type Key = [u8; 16];

static KEY: Mutex<Option<Key>> = Mutex::new(None);
static CHANGES: Mutex<()> = Mutex::new(());

fn derive(password: &[u8]) -> Key {
    let mut key = [0; 16];
    pbkdf2_hmac::<Sha1>(password, b"saltysalt", 1003, &mut key);
    key
}

fn encrypt(key: &Key, plaintext: &[u8]) -> Vec<u8> {
    let body =
        Encryptor::<Aes128>::new(&(*key).into(), &IV.into()).encrypt_padded_vec::<Pkcs7>(plaintext);
    [PREFIX, body.as_slice()].concat()
}

fn decrypt(key: &Key, encrypted: &[u8]) -> Result<Vec<u8>, String> {
    let body = encrypted
        .strip_prefix(PREFIX)
        .ok_or("The saved service keys have an unknown format.")?;
    Decryptor::<Aes128>::new(&(*key).into(), &IV.into())
        .decrypt_padded_vec::<Pkcs7>(body)
        .map_err(|_| "The saved service keys could not be unlocked.".into())
}

/// Electron's password, made when there is none and nothing was encrypted with another yet.
fn password(root: &Path) -> Result<Vec<u8>, String> {
    if let Ok(password) = std::env::var("PMR_SAFE_STORAGE_PASSWORD") {
        return Ok(password.into_bytes());
    }
    if !userdata::is_shared() {
        return Err("Only the installed app shares keys with the Electron app.".into());
    }
    let encrypted = ENCRYPTED.iter().any(|name| root.join(name).exists());
    platform::password(!encrypted)
}

/// Whether this run has shared keys at all.
fn available() -> bool {
    userdata::is_shared() || std::env::var_os("PMR_SAFE_STORAGE_PASSWORD").is_some()
}

fn key() -> Result<Key, String> {
    let mut kept = KEY.lock().map_err(|_| "The key lock is poisoned.")?;
    if let Some(key) = *kept {
        return Ok(key);
    }
    let key = derive(&password(&userdata::root())?);
    *kept = Some(key);
    Ok(key)
}

fn read_store(path: &Path, key: &Key) -> Result<Map<String, Value>, String> {
    let encrypted = match std::fs::read(path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Map::new()),
        Err(error) => return Err(error.to_string()),
    };
    match serde_json::from_slice(&decrypt(key, &encrypted)?) {
        Ok(Value::Object(store)) => Ok(store),
        _ => Err("The saved service keys could not be read.".into()),
    }
}

/// `store` with one secret changed, or removed when `secret` is empty; what that leaves empty goes
/// too, as Electron's `clear` does. Whether anything changed.
fn change(
    store: &mut Map<String, Value>,
    engine: &str,
    service: &str,
    field: &str,
    secret: &str,
) -> bool {
    if secret.is_empty() {
        let Some(Value::Object(services)) = store.get_mut(engine) else {
            return false;
        };
        let Some(Value::Object(fields)) = services.get_mut(service) else {
            return false;
        };
        let removed = fields.remove(field).is_some();
        if fields.is_empty() {
            services.remove(service);
        }
        if services.is_empty() {
            store.remove(engine);
        }
        return removed;
    }
    let mut level = store;
    for name in [engine, service] {
        let next = level
            .entry(name)
            .or_insert_with(|| Value::Object(Map::new()));
        if !next.is_object() {
            *next = Value::Object(Map::new());
        }
        let Value::Object(next) = next else {
            return false;
        };
        level = next;
    }
    let value = Value::String(secret.to_owned());
    level.insert(field.to_owned(), value.clone()) != Some(value)
}

/// Electron's `SERVICE_ID` and `FIELD_ID`.
fn valid_id(id: &str, limit: usize) -> bool {
    id.len() <= limit
        && id.as_bytes().first().is_some_and(u8::is_ascii_alphanumeric)
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-'))
}

fn check(engine: &str, service: &str, field: &str, secret: &str) -> Result<(), String> {
    let engines = [
        "pdf_inspector",
        "pdf_math_fast",
        "pdf_math_precise",
        "custom",
    ];
    if !engines.contains(&engine) || !valid_id(service, 64) || !valid_id(field, 128) {
        return Err("Invalid service credentials.".into());
    }
    if secret.len() > 16384 || secret.contains(['\r', '\n']) {
        return Err("Enter a valid API key.".into());
    }
    Ok(())
}

/// The translation services' API keys, in the Electron app's own encrypted file.
#[module]
pub struct Credentials;

#[module]
impl Credentials {
    /// Every saved key as JSON, `{engine: {service: {field: secret}}}`; the engine `custom` has
    /// the custom services'. `null` for a run that shares none (a checkout, a test). Fails when the
    /// keychain or the file refuses; the file stays as it is.
    pub async fn load() -> Result<Option<String>, String> {
        blocking(|| {
            if !available() {
                return Ok(None);
            }
            let store = read_store(&userdata::root().join(FILE), &key()?)?;
            Ok(Some(Value::Object(store).to_string()))
        })
        .await
        .map_err(|error| error.to_string())?
    }

    /// Saves one key, or removes it when `secret` is empty. The other keys stay as they are.
    pub async fn set(
        engine: String,
        service: String,
        field: String,
        secret: String,
    ) -> Result<(), String> {
        check(&engine, &service, &field, &secret)?;
        blocking(move || {
            let _guard = CHANGES.lock().map_err(|_| "The key lock is poisoned.")?;
            let key = key()?;
            let mut store = read_store(&userdata::root().join(FILE), &key)?;
            if !change(&mut store, &engine, &service, &field, &secret) {
                return Ok(());
            }
            let text = Value::Object(store).to_string();
            userdata::write_bytes_atomically(FILE, &encrypt(&key, text.as_bytes()))
        })
        .await
        .map_err(|error| error.to_string())?
    }

    /// The key files of Electron's are encrypted with, as hex, for the backend process that keeps
    /// the ChatGPT Subscription account; `null` for a run that shares none.
    pub async fn account_key() -> Result<Option<String>, String> {
        blocking(|| {
            if available() {
                key().map(|key| Some(hex::encode(key)))
            } else {
                Ok(None)
            }
        })
        .await
        .map_err(|error| error.to_string())?
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use security_framework::passwords::{get_generic_password, set_generic_password};

    const SERVICE: &str = "PDFMathReader Safe Storage";
    const ACCOUNT: &str = "PDFMathReader Key";
    /// `errSecItemNotFound`.
    const NOT_FOUND: i32 = -25300;

    /// The item's password; with `create`, a new one (16 random bytes) when there is no
    /// item.
    pub fn password(create: bool) -> Result<Vec<u8>, String> {
        match get_generic_password(SERVICE, ACCOUNT) {
            Ok(password) => Ok(password),
            Err(error) if error.code() == NOT_FOUND && create => {
                let mut bytes = [0u8; 16];
                std::fs::File::open("/dev/urandom")
                    .and_then(|mut random| std::io::Read::read_exact(&mut random, &mut bytes))
                    .map_err(|error| error.to_string())?;
                let password = hex::encode(bytes);
                set_generic_password(SERVICE, ACCOUNT, password.as_bytes())
                    .map_err(|error| error.to_string())?;
                Ok(password.into_bytes())
            }
            Err(error) => Err(error.to_string()),
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod platform {
    pub fn password(_create: bool) -> Result<Vec<u8>, String> {
        Err("The keychain is only available on macOS.".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PLAIN: &[u8] = br#"{"engine":{"openai":{"key":"fixture"}}}"#;

    fn synthetic() -> Key {
        derive(b"synthetic-password")
    }

    #[test]
    fn matches_a_vector_made_by_node_crypto() {
        let expected = hex::decode("7631307a7ff7b9c537a1ddec57e9b40fc40c06c4da55c1575bddcf15df548bab446b4fd4ca03ef6630ff851a0d8faeb0a08598").unwrap();
        assert_eq!(encrypt(&synthetic(), PLAIN), expected);
        assert_eq!(decrypt(&synthetic(), &expected).unwrap(), PLAIN);
        assert!(decrypt(&synthetic(), b"v11xxxxxxxxxxxxxxxx").is_err());
        assert!(decrypt(&synthetic(), b"v10short").is_err());
    }

    #[test]
    fn a_file_under_another_password_is_an_error() {
        let path = std::env::temp_dir().join(format!("pmr-keys-{}", std::process::id()));
        std::fs::write(&path, encrypt(&derive(b"another"), PLAIN)).unwrap();
        assert!(read_store(&path, &synthetic()).is_err());
        assert!(read_store(&path, &derive(b"another")).is_ok());
        std::fs::remove_file(&path).unwrap();
        assert!(read_store(&path, &synthetic()).unwrap().is_empty());
    }

    #[test]
    fn a_change_leaves_the_other_keys() {
        let mut store = Map::new();
        assert!(change(&mut store, "custom", "custom-a", "key", "one"));
        assert!(change(
            &mut store,
            "pdf_math_fast",
            "openai",
            "api_key",
            "two"
        ));
        assert!(!change(&mut store, "custom", "custom-a", "key", "one"));
        assert!(change(&mut store, "custom", "custom-a", "key", ""));
        assert!(!change(&mut store, "custom", "custom-b", "key", ""));
        assert_eq!(
            Value::Object(store).to_string(),
            r#"{"pdf_math_fast":{"openai":{"api_key":"two"}}}"#
        );
    }

    #[test]
    fn rejects_what_electron_would_drop() {
        assert!(check("custom", "custom-6cc99f22cbb4", "key", "secret").is_ok());
        assert!(check("other", "openai", "key", "secret").is_err());
        assert!(check("custom", "../x", "key", "secret").is_err());
        assert!(check("custom", "custom-a", "key", "two\nlines").is_err());
    }
}
