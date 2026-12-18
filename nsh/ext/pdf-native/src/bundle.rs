//! Where the Node backend and its Node runtime are: in the packaged app's
//! `Contents/Resources/backend/`, which `scripts/package.mjs` fills, else in
//! the checkout the crate was built from.

use std::{
    env,
    path::{Path, PathBuf},
    sync::Once,
};

const CHECKOUT_SCRIPT: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../backend/serve.mjs");

/// The `Contents/Resources/` of the packaged app `executable` belongs to, or
/// `None` for anything else, such as NSH's development host: a package holds
/// its app under `Resources/nsh/`.
pub(crate) fn packaged_resources(executable: &Path) -> Option<PathBuf> {
    let resources = executable.parent()?.parent()?.join("Resources");
    resources
        .join("nsh/app.json")
        .is_file()
        .then_some(resources)
}

fn script_for(executable: &Path) -> Result<PathBuf, String> {
    let Some(resources) = packaged_resources(executable) else {
        return Ok(CHECKOUT_SCRIPT.into());
    };
    let script = resources.join("backend/nsh/backend/serve.mjs");
    if script.is_file() {
        Ok(script)
    } else {
        Err("This copy of the app has no backend. Build it with nsh/scripts/package.mjs.".into())
    }
}

/// The launcher of the Node backend, `serve.mjs`.
pub fn backend_script() -> Result<PathBuf, String> {
    script_for(&env::current_exe().map_err(|error| error.to_string())?)
}

/// Puts the packaged app's own Node first on this process's `PATH`, where
/// NSH looks up the `node` that `nsh.json` grants; the app may be anywhere,
/// so a grant cannot name the path. Does nothing in a checkout.
pub fn use_packaged_node() {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| {
        let Some(directory) = env::current_exe()
            .ok()
            .and_then(|executable| packaged_resources(&executable))
            .map(|resources| resources.join("backend/bin"))
            .filter(|directory| directory.join("node").is_file())
        else {
            return;
        };
        let path = env::var_os("PATH").unwrap_or_default();
        if let Ok(joined) =
            env::join_paths(std::iter::once(directory).chain(env::split_paths(&path)))
        {
            // SAFETY: macOS's setenv and getenv take the same lock, and the
            // crate reads no environment block directly.
            unsafe { env::set_var("PATH", joined) };
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn finds_the_backend_in_a_package_and_the_checkout_elsewhere() {
        let root = env::temp_dir().join(format!("pmr-bundle-{}", std::process::id()));
        let contents = root.join("Reader.app/Contents");
        let executable = contents.join("MacOS/Reader");
        assert_eq!(script_for(&executable), Ok(CHECKOUT_SCRIPT.into()));

        fs::create_dir_all(contents.join("Resources/nsh")).unwrap();
        fs::write(contents.join("Resources/nsh/app.json"), "{}").unwrap();
        assert!(script_for(&executable).is_err());

        let script = contents.join("Resources/backend/nsh/backend/serve.mjs");
        fs::create_dir_all(script.parent().unwrap()).unwrap();
        fs::write(&script, "").unwrap();
        assert_eq!(script_for(&executable), Ok(script));
        fs::remove_dir_all(root).unwrap();
    }
}
