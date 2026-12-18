//! Secrets kept in the macOS Keychain as generic passwords of the
//! `PDFMathReader` service, one per account name (`openai-api-key`, say).
//! Other platforms have no store here: reads find nothing and writes fail.

use nsh_core::prelude::*;

const SERVICE: &str = "PDFMathReader";

/// Account names are short identifiers, so a caller cannot reach another
/// service's items through this module.
fn valid_account(account: &str) -> Result<String, String> {
    let valid = !account.is_empty()
        && account.len() <= 64
        && account
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b':'));
    if valid {
        Ok(account.to_owned())
    } else {
        Err(format!("Invalid keychain account {account:?}."))
    }
}

/// Reads, saves and deletes the app's secrets in the system keychain.
#[module]
pub struct Keychain;

#[module]
impl Keychain {
    /// The secret saved for `account`, or `null` when there is none.
    pub async fn get(account: String) -> Result<Option<String>, String> {
        let account = valid_account(&account)?;
        blocking(move || platform::get(&account))
            .await
            .map_err(|error| error.to_string())?
    }

    /// Saves `secret` for `account`, replacing what was there. An empty
    /// secret deletes the item.
    pub async fn set(account: String, secret: String) -> Result<(), String> {
        let account = valid_account(&account)?;
        blocking(move || {
            if secret.is_empty() {
                platform::delete(&account)
            } else {
                platform::set(&account, &secret)
            }
        })
        .await
        .map_err(|error| error.to_string())?
    }

    /// Deletes the secret saved for `account`; nothing happens when there is none.
    pub async fn delete(account: String) -> Result<(), String> {
        let account = valid_account(&account)?;
        blocking(move || platform::delete(&account))
            .await
            .map_err(|error| error.to_string())?
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use security_framework::passwords::{
        delete_generic_password, get_generic_password, set_generic_password,
    };

    use super::SERVICE;

    /// `errSecItemNotFound`.
    const NOT_FOUND: i32 = -25300;

    pub fn get(account: &str) -> Result<Option<String>, String> {
        match get_generic_password(SERVICE, account) {
            Ok(bytes) => String::from_utf8(bytes)
                .map(Some)
                .map_err(|_| "The keychain item is not text.".into()),
            Err(error) if error.code() == NOT_FOUND => Ok(None),
            Err(error) => Err(error.to_string()),
        }
    }

    pub fn set(account: &str, secret: &str) -> Result<(), String> {
        set_generic_password(SERVICE, account, secret.as_bytes()).map_err(|error| error.to_string())
    }

    pub fn delete(account: &str) -> Result<(), String> {
        match delete_generic_password(SERVICE, account) {
            Ok(()) => Ok(()),
            Err(error) if error.code() == NOT_FOUND => Ok(()),
            Err(error) => Err(error.to_string()),
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod platform {
    pub fn get(_account: &str) -> Result<Option<String>, String> {
        Ok(None)
    }

    pub fn set(_account: &str, _secret: &str) -> Result<(), String> {
        Err("The keychain is only available on macOS in this pilot.".into())
    }

    pub fn delete(_account: &str) -> Result<(), String> {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::valid_account;

    #[test]
    fn accepts_identifiers_only() {
        assert!(valid_account("openai-api-key").is_ok());
        assert!(valid_account("a.b_c-1").is_ok());
        assert!(valid_account("openai-api-key:pdf_math_precise").is_ok());
        assert!(valid_account("custom-service:custom-6497bce3d691").is_ok());
        assert!(valid_account("").is_err());
        assert!(valid_account("with space").is_err());
        assert!(valid_account("../other").is_err());
        assert!(valid_account(&"x".repeat(65)).is_err());
    }
}
