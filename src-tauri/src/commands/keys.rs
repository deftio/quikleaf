//! LLM API keys: where they are kept and how a request finds its key.
//!
//! The webview never holds a stored key. Settings hands a key to
//! `api_key_set` (or `api_key_write_env`) once; from then on the webview
//! only learns whether a key is there (`api_key_status`). Each LLM request
//! carries a `KeyAuth` saying where to look, and the backend reads the key
//! itself just before the request goes out.
//!
//! Two stores:
//!
//! * **Keychain** (the default): the OS credential store, through the
//!   `keyring` crate. One entry per host origin (`https://api.anthropic.com`),
//!   service `com.deftio.quikleaf`, account `llm-api-key:<origin>`. The origin
//!   is taken from the URL being requested, not from anything the webview
//!   says, so a key saved for one host is never sent to another.
//! * **Environment** (opt-in): `QUIKLEAF_API_KEY` from the process
//!   environment, else from a `.env` file (`KEY=value` lines). The file is
//!   the one named in Settings, or `.env` in the app's config folder. This
//!   key is sent to whichever host is configured.
//!
//! docs/key-management.md is the user-facing account of all of this.

use reqwest::Url;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::Manager;

/// Keychain service name: the app's bundle identifier.
pub const KEYCHAIN_SERVICE: &str = "com.deftio.quikleaf";
/// The one variable quikleaf reads from the environment or a `.env` file.
pub const ENV_VAR: &str = "QUIKLEAF_API_KEY";

/// Where a request's key comes from, as the frontend asks for it.
#[derive(Deserialize, Serialize, Clone, Copy, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum KeySource {
    /// No key: local servers, auto-detect probes.
    #[default]
    None,
    /// The OS keychain entry for the request URL's origin.
    Keychain,
    /// `QUIKLEAF_API_KEY` from the environment or the `.env` file.
    Env,
}

#[derive(Deserialize, Serialize, Clone, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct KeyAuth {
    #[serde(default)]
    pub source: KeySource,
    /// The `.env` file for `source: env`; empty or missing means the default.
    #[serde(default)]
    pub env_file: Option<String>,
}

/// What Settings shows: whether a key is there and where, never the key.
#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct KeyStatus {
    pub source: KeySource,
    /// The origin a keychain key belongs to (`https://api.anthropic.com`).
    pub origin: Option<String>,
    pub found: bool,
    /// Where it was found or looked for, in words ("macOS Keychain", "/path/.env").
    pub location: String,
    /// The `.env` file used when Settings names none.
    pub default_env_file: String,
    pub error: Option<String>,
}

// --- Origins ------------------------------------------------------------------

/// The origin a key is stored under: `scheme://host[:port]`, lower-case host,
/// default port left out. Paths, queries and credentials in the URL are ignored.
pub fn origin_of(url: &str) -> Result<String, String> {
    let parsed = Url::parse(url.trim()).map_err(|e| format!("Not a valid URL ({e}): {url}"))?;
    match parsed.scheme() {
        "http" | "https" => {}
        other => return Err(format!("Only http and https hosts can hold a key, not {other}:")),
    }
    let origin = parsed.origin();
    if !origin.is_tuple() {
        return Err(format!("This URL has no host: {url}"));
    }
    Ok(origin.ascii_serialization())
}

fn keychain_account(origin: &str) -> String {
    format!("llm-api-key:{origin}")
}

// --- The keychain ---------------------------------------------------------------

/// The credential store behind `KeySource::Keychain`. A trait so the tests
/// run against memory, never the real keychain.
pub trait SecretStore {
    fn get(&self, account: &str) -> Result<Option<String>, String>;
    fn set(&self, account: &str, secret: &str) -> Result<(), String>;
    fn delete(&self, account: &str) -> Result<(), String>;
    /// Name of the store for messages ("macOS Keychain").
    fn name(&self) -> &'static str;
}

/// The OS keychain through the `keyring` crate.
pub struct OsKeychain;

impl OsKeychain {
    fn entry(account: &str) -> Result<keyring::Entry, String> {
        keyring::Entry::new(KEYCHAIN_SERVICE, account).map_err(|e| keychain_error(&e))
    }
}

fn keychain_error(e: &keyring::Error) -> String {
    match e {
        keyring::Error::NoDefaultStore => format!(
            "The {} is not available on this system ({e}). Choose \"Environment or .env file\" under Settings → LLM provider → Key storage.",
            OsKeychain.name()
        ),
        _ => format!("{}: {e}", OsKeychain.name()),
    }
}

impl SecretStore for OsKeychain {
    fn get(&self, account: &str) -> Result<Option<String>, String> {
        match Self::entry(account)?.get_password() {
            Ok(s) => Ok(Some(s)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(keychain_error(&e)),
        }
    }
    fn set(&self, account: &str, secret: &str) -> Result<(), String> {
        Self::entry(account)?.set_password(secret).map_err(|e| keychain_error(&e))
    }
    fn delete(&self, account: &str) -> Result<(), String> {
        match Self::entry(account)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(keychain_error(&e)),
        }
    }
    fn name(&self) -> &'static str {
        if cfg!(target_os = "macos") {
            "macOS Keychain"
        } else if cfg!(target_os = "windows") {
            "Windows Credential Manager"
        } else {
            "Secret Service keyring"
        }
    }
}

// --- .env files -----------------------------------------------------------------

/// The value of `name` in `.env` text: `NAME=value` or `export NAME=value`,
/// optional single or double quotes, `#` comments on their own line or after
/// an unquoted value. The last assignment wins, as in a shell.
pub fn parse_env(text: &str, name: &str) -> Option<String> {
    let mut found = None;
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let line = line.strip_prefix("export ").map(str::trim_start).unwrap_or(line);
        let Some((k, v)) = line.split_once('=') else { continue };
        if k.trim() != name {
            continue;
        }
        let v = v.trim();
        let value = if let Some(inner) = v.strip_prefix('"').and_then(|r| r.split_once('"')) {
            inner.0.to_string()
        } else if let Some(inner) = v.strip_prefix('\'').and_then(|r| r.split_once('\'')) {
            inner.0.to_string()
        } else {
            v.split(" #").next().unwrap_or("").trim().to_string()
        };
        found = Some(value);
    }
    found.filter(|v| !v.is_empty())
}

/// `.env` text with `name` set to `value`: the first assignment is replaced in
/// place (later ones removed), or a line is appended. Other lines are kept.
pub fn upsert_env(text: &str, name: &str, value: &str) -> String {
    let assigns = |line: &str| {
        let l = line.trim();
        let l = l.strip_prefix("export ").map(str::trim_start).unwrap_or(l);
        l.split_once('=').map(|(k, _)| k.trim() == name).unwrap_or(false)
    };
    let new_line = format!("{name}=\"{}\"", value.replace('"', ""));
    let mut out: Vec<String> = Vec::new();
    let mut replaced = false;
    for line in text.lines() {
        if assigns(line) {
            if !replaced {
                out.push(new_line.clone());
                replaced = true;
            }
        } else {
            out.push(line.to_string());
        }
    }
    if !replaced {
        out.push(new_line);
    }
    let mut s = out.join("\n");
    s.push('\n');
    s
}

/// `.env` text with every assignment of `name` removed.
pub fn remove_env(text: &str, name: &str) -> String {
    let kept: Vec<&str> = text
        .lines()
        .filter(|line| {
            let l = line.trim();
            let l = l.strip_prefix("export ").map(str::trim_start).unwrap_or(l);
            !l.split_once('=').map(|(k, _)| k.trim() == name).unwrap_or(false)
        })
        .collect();
    if kept.is_empty() {
        String::new()
    } else {
        kept.join("\n") + "\n"
    }
}

/// Write a `.env` file readable by its owner only (0600 on Unix), creating the folder.
pub fn write_private(path: &Path, text: &str) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| format!("Cannot create {}: {e}", dir.display()))?;
    }
    #[cfg(unix)]
    {
        use std::io::Write;
        use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
        let mut f = fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(path)
            .map_err(|e| format!("Cannot write {}: {e}", path.display()))?;
        // An existing file keeps its mode on open; tighten it.
        fs::set_permissions(path, fs::Permissions::from_mode(0o600))
            .map_err(|e| format!("Cannot restrict {}: {e}", path.display()))?;
        f.write_all(text.as_bytes()).map_err(|e| format!("Cannot write {}: {e}", path.display()))
    }
    #[cfg(not(unix))]
    {
        fs::write(path, text).map_err(|e| format!("Cannot write {}: {e}", path.display()))
    }
}

/// The `.env` file `auth` points at: the one Settings names, or the default.
pub fn env_file_for(auth: &KeyAuth, default_file: &Path) -> PathBuf {
    match auth.env_file.as_deref().map(str::trim) {
        Some(p) if !p.is_empty() => expand_home(p),
        _ => default_file.to_path_buf(),
    }
}

fn expand_home(p: &str) -> PathBuf {
    if let Some(rest) = p.strip_prefix("~/") {
        if let Some(home) = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")) {
            return PathBuf::from(home).join(rest);
        }
    }
    PathBuf::from(p)
}

// --- Resolution -------------------------------------------------------------------

/// The key for a request to `url`, or None to send it without one.
///
/// `env_var` is the process environment's `QUIKLEAF_API_KEY` (passed in so
/// tests need not set real variables). In env mode it wins over the file.
pub fn resolve_key(
    auth: &KeyAuth,
    url: &str,
    store: &dyn SecretStore,
    env_var: Option<String>,
    default_env_file: &Path,
) -> Result<Option<String>, String> {
    match auth.source {
        KeySource::None => Ok(None),
        KeySource::Keychain => {
            let origin = origin_of(url)?;
            store.get(&keychain_account(&origin))
        }
        KeySource::Env => {
            if let Some(v) = env_var.map(|v| v.trim().to_string()).filter(|v| !v.is_empty()) {
                return Ok(Some(v));
            }
            let path = env_file_for(auth, default_env_file);
            match fs::read_to_string(&path) {
                Ok(text) => Ok(parse_env(&text, ENV_VAR)),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
                Err(e) => Err(format!("Cannot read {}: {e}", path.display())),
            }
        }
    }
}

/// `resolve_key` against the OS keychain and the real environment.
pub fn resolve_for_request(app: &tauri::AppHandle, auth: &KeyAuth, url: &str) -> Result<Option<String>, String> {
    resolve_key(auth, url, &OsKeychain, std::env::var(ENV_VAR).ok(), &default_env_file(app))
}

/// `.env` in the app's config folder (`~/Library/Application Support/com.deftio.quikleaf/.env` on macOS).
pub fn default_env_file(app: &tauri::AppHandle) -> PathBuf {
    app.path()
        .app_config_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
        .join(".env")
}

pub fn status(
    auth: &KeyAuth,
    host: &str,
    store: &dyn SecretStore,
    env_var: Option<String>,
    default_env_file: &Path,
) -> KeyStatus {
    let default_env = default_env_file.display().to_string();
    let origin = origin_of(host).ok();
    let (location, found, error) = match auth.source {
        KeySource::None => ("no key".to_string(), false, None),
        KeySource::Keychain => match origin.as_deref() {
            None => (store.name().to_string(), false, origin_of(host).err()),
            Some(o) => match store.get(&keychain_account(o)) {
                Ok(v) => (store.name().to_string(), v.is_some(), None),
                Err(e) => (store.name().to_string(), false, Some(e)),
            },
        },
        KeySource::Env => {
            if env_var.as_deref().map(str::trim).is_some_and(|v| !v.is_empty()) {
                (format!("environment variable {ENV_VAR}"), true, None)
            } else {
                let path = env_file_for(auth, default_env_file);
                let shown = path.display().to_string();
                match fs::read_to_string(&path) {
                    Ok(text) => (shown, parse_env(&text, ENV_VAR).is_some(), None),
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => (shown, false, None),
                    Err(e) => (shown.clone(), false, Some(format!("Cannot read {shown}: {e}"))),
                }
            }
        }
    };
    KeyStatus { source: auth.source, origin, found, location, default_env_file: default_env, error }
}

// --- Commands ----------------------------------------------------------------------

/// Keychain calls can block (Secret Service talks D-Bus): keep them off the async runtime.
async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())
}

/// Store `key` in the keychain for `host`'s origin, replacing any key there.
#[tauri::command]
pub async fn api_key_set(host: String, key: String) -> Result<(), String> {
    let key = key.trim().to_string();
    if key.is_empty() {
        return Err("The key is empty.".into());
    }
    let account = keychain_account(&origin_of(&host)?);
    blocking(move || OsKeychain.set(&account, &key)).await?
}

/// Remove the keychain key for `host`'s origin. No key there is not an error.
#[tauri::command]
pub async fn api_key_delete(host: String) -> Result<(), String> {
    let account = keychain_account(&origin_of(&host)?);
    blocking(move || OsKeychain.delete(&account)).await?
}

/// Whether a key is there for `host` under `auth`, and where. Never the key.
#[tauri::command]
pub async fn api_key_status(app: tauri::AppHandle, host: String, auth: KeyAuth) -> Result<KeyStatus, String> {
    let default_env = default_env_file(&app);
    blocking(move || status(&auth, &host, &OsKeychain, std::env::var(ENV_VAR).ok(), &default_env)).await
}

/// Set `QUIKLEAF_API_KEY` in the `.env` file (the named one or the default),
/// keeping its other lines; the file is made owner-only. Returns its path.
#[tauri::command]
pub fn api_key_write_env(app: tauri::AppHandle, env_file: Option<String>, key: String) -> Result<String, String> {
    let key = key.trim();
    if key.is_empty() {
        return Err("The key is empty.".into());
    }
    let auth = KeyAuth { source: KeySource::Env, env_file };
    let path = env_file_for(&auth, &default_env_file(&app));
    let old = fs::read_to_string(&path).unwrap_or_default();
    write_private(&path, &upsert_env(&old, ENV_VAR, key))?;
    Ok(path.display().to_string())
}

/// Remove `QUIKLEAF_API_KEY` from the `.env` file, keeping its other lines.
#[tauri::command]
pub fn api_key_clear_env(app: tauri::AppHandle, env_file: Option<String>) -> Result<(), String> {
    let auth = KeyAuth { source: KeySource::Env, env_file };
    let path = env_file_for(&auth, &default_env_file(&app));
    match fs::read_to_string(&path) {
        Ok(old) => write_private(&path, &remove_env(&old, ENV_VAR)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("Cannot read {}: {e}", path.display())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use std::collections::HashMap;

    #[derive(Default)]
    struct MemStore {
        items: RefCell<HashMap<String, String>>,
        fail: Option<String>,
    }
    impl SecretStore for MemStore {
        fn get(&self, account: &str) -> Result<Option<String>, String> {
            if let Some(e) = &self.fail {
                return Err(e.clone());
            }
            Ok(self.items.borrow().get(account).cloned())
        }
        fn set(&self, account: &str, secret: &str) -> Result<(), String> {
            self.items.borrow_mut().insert(account.into(), secret.into());
            Ok(())
        }
        fn delete(&self, account: &str) -> Result<(), String> {
            self.items.borrow_mut().remove(account);
            Ok(())
        }
        fn name(&self) -> &'static str {
            "test store"
        }
    }

    fn auth(source: KeySource) -> KeyAuth {
        KeyAuth { source, env_file: None }
    }

    #[test]
    fn origin_drops_path_query_credentials_and_default_port() {
        assert_eq!(origin_of("https://api.anthropic.com/v1/messages").unwrap(), "https://api.anthropic.com");
        assert_eq!(origin_of("https://OpenRouter.ai/api/v1/chat/completions?x=1").unwrap(), "https://openrouter.ai");
        assert_eq!(origin_of("https://user:pw@example.com:443/x").unwrap(), "https://example.com");
        assert_eq!(origin_of("http://localhost:11434/v1").unwrap(), "http://localhost:11434");
        assert_eq!(origin_of("http://192.168.1.50:8080").unwrap(), "http://192.168.1.50:8080");
        assert!(origin_of("file:///etc/passwd").is_err());
        assert!(origin_of("not a url").is_err());
    }

    #[test]
    fn a_keychain_key_only_goes_to_the_origin_it_was_saved_for() {
        let store = MemStore::default();
        store.set(&keychain_account("https://api.anthropic.com"), "sk-ant-1").unwrap();
        let d = Path::new("/nonexistent/.env");
        let k = |url: &str| resolve_key(&auth(KeySource::Keychain), url, &store, None, d).unwrap();
        assert_eq!(k("https://api.anthropic.com/v1/messages"), Some("sk-ant-1".into()));
        assert_eq!(k("https://openrouter.ai/api/v1/chat/completions"), None);
        assert_eq!(k("http://api.anthropic.com/v1/messages"), None, "scheme is part of the origin");
        assert_eq!(k("https://api.anthropic.com.evil.example/v1"), None);
    }

    #[test]
    fn source_none_never_reads_a_key_and_keychain_errors_surface() {
        let store = MemStore { fail: Some("locked".into()), ..Default::default() };
        let d = Path::new("/nonexistent/.env");
        assert_eq!(resolve_key(&auth(KeySource::None), "https://x.example", &store, Some("k".into()), d).unwrap(), None);
        assert_eq!(resolve_key(&auth(KeySource::Keychain), "https://x.example", &store, None, d).unwrap_err(), "locked");
    }

    #[test]
    fn env_mode_prefers_the_variable_then_the_file() {
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join(".env");
        let store = MemStore::default();
        let a = auth(KeySource::Env);
        let url = "https://openrouter.ai/api/v1";
        assert_eq!(resolve_key(&a, url, &store, None, &file).unwrap(), None, "no file is no key");
        fs::write(&file, "QUIKLEAF_API_KEY=from-file\n").unwrap();
        assert_eq!(resolve_key(&a, url, &store, None, &file).unwrap(), Some("from-file".into()));
        assert_eq!(resolve_key(&a, url, &store, Some(" from-var ".into()), &file).unwrap(), Some("from-var".into()));
        assert_eq!(resolve_key(&a, url, &store, Some("  ".into()), &file).unwrap(), Some("from-file".into()));
        let named = tmp.path().join("other.env");
        fs::write(&named, "export QUIKLEAF_API_KEY='named'\n").unwrap();
        let a2 = KeyAuth { source: KeySource::Env, env_file: Some(named.display().to_string()) };
        assert_eq!(resolve_key(&a2, url, &store, None, &file).unwrap(), Some("named".into()));
    }

    #[test]
    fn parse_env_handles_quotes_export_comments_and_last_wins() {
        let text = "# comment\nOTHER=1\nexport QUIKLEAF_API_KEY = \"a b\"\nQUIKLEAF_API_KEY=plain # trailing\n";
        assert_eq!(parse_env(text, ENV_VAR), Some("plain".into()));
        assert_eq!(parse_env("QUIKLEAF_API_KEY='x#y'", ENV_VAR), Some("x#y".into()));
        assert_eq!(parse_env("QUIKLEAF_API_KEY=", ENV_VAR), None);
        assert_eq!(parse_env("QUIKLEAF_API_KEYS=x\nNOPE", ENV_VAR), None);
        assert_eq!(parse_env("QUIKLEAF_API_KEY=a=b", ENV_VAR), Some("a=b".into()));
    }

    #[test]
    fn upsert_and_remove_keep_other_lines() {
        let old = "A=1\nQUIKLEAF_API_KEY=old\nB=2\nexport QUIKLEAF_API_KEY=dup\n";
        assert_eq!(upsert_env(old, ENV_VAR, "new"), "A=1\nQUIKLEAF_API_KEY=\"new\"\nB=2\n");
        assert_eq!(upsert_env("", ENV_VAR, "k"), "QUIKLEAF_API_KEY=\"k\"\n");
        assert_eq!(upsert_env("A=1", ENV_VAR, "k"), "A=1\nQUIKLEAF_API_KEY=\"k\"\n");
        assert_eq!(parse_env(&upsert_env(old, ENV_VAR, "new"), ENV_VAR), Some("new".into()));
        assert_eq!(remove_env(old, ENV_VAR), "A=1\nB=2\n");
        assert_eq!(remove_env("QUIKLEAF_API_KEY=x\n", ENV_VAR), "");
    }

    #[cfg(unix)]
    #[test]
    fn env_files_are_written_owner_only_even_if_they_existed() {
        use std::os::unix::fs::PermissionsExt;
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join("sub").join(".env");
        write_private(&file, "QUIKLEAF_API_KEY=\"k\"\n").unwrap();
        assert_eq!(fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o600);
        fs::set_permissions(&file, fs::Permissions::from_mode(0o644)).unwrap();
        write_private(&file, "X=1\n").unwrap();
        assert_eq!(fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o600);
        assert_eq!(fs::read_to_string(&file).unwrap(), "X=1\n");
    }

    #[test]
    fn status_reports_presence_and_place_never_the_key() {
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join(".env");
        let store = MemStore::default();
        let s = status(&auth(KeySource::Keychain), "https://api.anthropic.com", &store, None, &file);
        assert_eq!((s.found, s.origin.as_deref(), s.location.as_str()), (false, Some("https://api.anthropic.com"), "test store"));
        store.set(&keychain_account("https://api.anthropic.com"), "sk-secret").unwrap();
        let s = status(&auth(KeySource::Keychain), "https://api.anthropic.com/", &store, None, &file);
        assert!(s.found);
        assert!(!serde_json::to_string(&s).unwrap().contains("sk-secret"));

        let s = status(&auth(KeySource::Env), "https://openrouter.ai/api/v1", &store, None, &file);
        assert_eq!((s.found, s.location.clone()), (false, file.display().to_string()));
        assert_eq!(s.default_env_file, file.display().to_string());
        let s = status(&auth(KeySource::Env), "https://openrouter.ai/api/v1", &store, Some("v".into()), &file);
        assert_eq!((s.found, s.location.as_str()), (true, "environment variable QUIKLEAF_API_KEY"));

        let bad = status(&auth(KeySource::Keychain), "nope", &store, None, &file);
        assert!(!bad.found && bad.error.is_some());
        let locked = MemStore { fail: Some("locked".into()), ..Default::default() };
        assert_eq!(status(&auth(KeySource::Keychain), "https://a.example", &locked, None, &file).error.as_deref(), Some("locked"));
    }

    #[test]
    fn key_auth_deserialises_from_the_frontend_shape() {
        let a: KeyAuth = serde_json::from_str(r#"{"source":"env","envFile":"~/x.env"}"#).unwrap();
        assert_eq!(a, KeyAuth { source: KeySource::Env, env_file: Some("~/x.env".into()) });
        let d: KeyAuth = serde_json::from_str("{}").unwrap();
        assert_eq!(d.source, KeySource::None);
        assert!(serde_json::from_str::<KeyAuth>(r#"{"source":"inline"}"#).is_err());
    }

    /// Against the real OS keychain; run by hand: `cargo test os_keychain -- --ignored`.
    #[test]
    #[ignore]
    fn os_keychain_round_trip() {
        let account = keychain_account("https://quikleaf-selftest.invalid");
        OsKeychain.delete(&account).unwrap();
        assert_eq!(OsKeychain.get(&account).unwrap(), None);
        OsKeychain.set(&account, "selftest-value").unwrap();
        assert_eq!(OsKeychain.get(&account).unwrap().as_deref(), Some("selftest-value"));
        OsKeychain.delete(&account).unwrap();
        assert_eq!(OsKeychain.get(&account).unwrap(), None);
    }

    #[test]
    fn env_file_for_expands_home_and_falls_back_to_the_default() {
        let d = Path::new("/cfg/.env");
        assert_eq!(env_file_for(&auth(KeySource::Env), d), d);
        let blank = KeyAuth { source: KeySource::Env, env_file: Some("  ".into()) };
        assert_eq!(env_file_for(&blank, d), d);
        if let Some(home) = std::env::var_os("HOME") {
            let a = KeyAuth { source: KeySource::Env, env_file: Some("~/k.env".into()) };
            assert_eq!(env_file_for(&a, d), PathBuf::from(home).join("k.env"));
        }
    }
}
