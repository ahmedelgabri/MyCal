//! Copies the profile of the Electron app on the first start.
//!
//! The Electron app can be running, and its profile is only ever read. Everything is prepared in a
//! folder inside the new profile; `events.db` moves out last, so its presence means the copy is done.
use crate::store::Store;
use anyhow::{Context, Result};
use rusqlite::{Connection, OpenFlags};
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
    sync::OnceLock,
    time::Duration,
};

const DATABASE: &str = "events.db";
const STAGE: &str = "importing";
const COPIED: [&str; 4] = [
    "blocks.json",
    "calendars.json",
    "notifications.json",
    "menu-bar.json",
];
/// Chromium's name for the storage of a page loaded from a file.
const ORIGIN: &[u8] = b"_file://\0";

#[derive(Clone, Copy, Deserialize)]
pub struct Bounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

pub struct Import<'a> {
    pub source: PathBuf,
    pub target: PathBuf,
    /// Reads a secret as Electron stored it. None when macOS does not give the key.
    pub open: &'a dyn Fn(&str) -> Option<String>,
    /// Encrypts a secret as this app stores it.
    pub seal: &'a dyn Fn(&str) -> Result<String>,
    /// How many pixels a point has on the screen that shows a window.
    pub scale: &'a dyn Fn(Bounds) -> f64,
}

/// Copies the Electron app's profile at `source`, once, with the keys of this Mac. False when an account
/// needs a new sign-in.
pub fn once(
    source: PathBuf,
    target: PathBuf,
    testing: bool,
    scale: &dyn Fn(Bounds) -> f64,
) -> Result<bool> {
    let key = OnceLock::new();
    let open = |secret: &str| {
        if testing {
            return Some(secret.to_owned());
        }
        key.get_or_init(electron_key).as_ref()?.open(secret)
    };
    let seal = |plain: &str| {
        if testing {
            return Ok(plain.to_owned());
        }
        crate::secrets::process(true, plain)
            .map_err(|()| anyhow::anyhow!("MyCal could not use the Keychain."))
    };
    let import = Import {
        source,
        target,
        open: &open,
        seal: &seal,
        scale,
    };
    if !import.needed() {
        return Ok(true);
    }
    import.run().with_context(|| {
        let name = crate::NAME;
        format!("{name} could not copy your data from MyCal. Nothing in MyCal was changed. Open {name} again to retry.")
    })
}

fn electron_key() -> Option<ElectronKey> {
    let helper = std::env::current_exe().ok()?.with_file_name("profile-key");
    let answer = Command::new(helper).output().ok()?;
    if !answer.status.success() {
        eprint!("{}", String::from_utf8_lossy(&answer.stderr));
        return None;
    }
    Some(ElectronKey::new(&answer.stdout))
}

impl Import<'_> {
    pub fn needed(&self) -> bool {
        !self.target.join(DATABASE).exists() && self.source.join(DATABASE).exists()
    }

    /// False when a sign-in could not be read, so its account needs a new one.
    pub fn run(&self) -> Result<bool> {
        let stage = self.target.join(STAGE);
        if stage.exists() {
            fs::remove_dir_all(&stage)?;
        }
        fs::create_dir_all(&stage)?;
        let result = self.prepare(&stage).and_then(|signed_in| {
            let mut names = fs::read_dir(&stage)?
                .map(|entry| Ok(entry?.file_name()))
                .collect::<Result<Vec<_>>>()?;
            names.sort_by_key(|name| name == DATABASE);
            for name in names {
                fs::rename(stage.join(&name), self.target.join(&name))?;
            }
            Ok(signed_in)
        });
        fs::remove_dir_all(&stage)?;
        result
    }

    fn prepare(&self, stage: &Path) -> Result<bool> {
        let write = |name: &str, value: &Value| -> Result<()> {
            Ok(fs::write(stage.join(name), serde_json::to_vec(value)?)?)
        };
        let mut signed_in = self.database(stage)?;
        for name in COPIED {
            if let Some(value) = self.read(name)? {
                write(name, &value)?;
            }
        }
        if let Some(mut accounts) = self.read("accounts.json")? {
            for account in accounts
                .as_array_mut()
                .context("Cannot read accounts.json")?
            {
                signed_in &= self.reseal(&mut account["secret"])?;
            }
            write("accounts.json", &accounts)?;
        }
        if let Some(mut client) = self.read("google-client.json")? {
            // Without its secret the client is of no use, and a missing file asks for a new one.
            if self.reseal(&mut client["secret"])? {
                write("google-client.json", &client)?;
            } else {
                signed_in = false;
            }
        }
        if let Some(window) = self.read("window-state.json")? {
            let bounds = Bounds::deserialize(&window["bounds"])?;
            let factor = (self.scale)(bounds);
            let pixels = |points: f64| (points * factor).round() as i64;
            let (x, y) = (pixels(bounds.x), pixels(bounds.y));
            write(
                ".window-state.json",
                &json!({"main": {
                    "x": x, "y": y, "prev_x": x, "prev_y": y,
                    "width": pixels(bounds.width), "height": pixels(bounds.height),
                    "maximized": window["maximized"], "visible": false, "decorated": true, "fullscreen": false,
                }}),
            )?;
        }
        write(
            "window-import.json",
            &Value::Object(self.preferences(stage)?),
        )?;
        Ok(signed_in)
    }

    fn read(&self, name: &str) -> Result<Option<Value>> {
        let file = self.source.join(name);
        if !file.exists() {
            return Ok(None);
        }
        let value = serde_json::from_slice(&fs::read(file)?);
        value
            .with_context(|| format!("Cannot read {name}"))
            .map(Some)
    }

    /// An empty secret stands for one that could not be read: its account asks for a new sign-in.
    fn reseal(&self, secret: &mut Value) -> Result<bool> {
        let plain = secret.as_str().and_then(self.open);
        *secret = json!((self.seal)(plain.as_deref().unwrap_or_default())?);
        Ok(plain.is_some())
    }

    fn database(&self, stage: &Path) -> Result<bool> {
        let file = self.source.join(DATABASE);
        // A running Electron app has a write-ahead log, and SQLite's own locks give a consistent copy.
        // Without a log nothing writes, and `immutable` keeps SQLite from adding files of its own.
        let immutable = !self.source.join("events.db-wal").exists();
        let mut url = url::Url::from_file_path(&file)
            .map_err(|()| anyhow::anyhow!("Cannot read {}", file.display()))?;
        url.set_query(immutable.then_some("immutable=1"));
        let flags = OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_URI;
        let original = Connection::open_with_flags(url.as_str(), flags)?;
        original.busy_timeout(Duration::from_secs(5))?;
        let copy = stage.join(DATABASE);
        original.backup("main", &copy, None)?;
        let db = Store::open(&copy)?;
        anyhow::ensure!(
            db.healthy()?,
            "The copy of the calendar database is damaged"
        );
        // The Electron app still sends its own changes. Sending them from here too would do them twice.
        db.drop_unsent()?;
        let mut readable = true;
        for feed in db.feeds()? {
            let mut secret = json!(feed.secret_url);
            readable &= self.reseal(&mut secret)?;
            db.relink_feed(&feed.source_id, secret.as_str().unwrap_or_default())?;
        }
        // The file moves alone, so nothing can stay behind in a log next to it.
        db.flush()?;
        db.close()?;
        Ok(readable)
    }

    fn preferences(&self, stage: &Path) -> Result<Map<String, Value>> {
        let source = self.source.join("Local Storage/leveldb");
        if !source.exists() {
            return Ok(Map::new());
        }
        let copy = stage.join("leveldb");
        let mut tries = 0;
        let mut values = loop {
            // The Electron app can replace a file between two of these copies.
            match local_storage(&source, &copy) {
                Err(_) if tries < 5 => std::thread::sleep(Duration::from_millis(200)),
                result => break result.context("Cannot read the window's settings")?,
            }
            tries += 1;
        };
        fs::remove_dir_all(copy)?;
        if let Some(settings) = values.get_mut("settings") {
            let mut parsed: Value = serde_json::from_str(settings.as_str().unwrap_or_default())?;
            // The Electron app keeps its place in Login Items. Two calendars at login is the user's choice.
            if let Some(fields) = parsed.as_object_mut() {
                fields.remove("openAtLogin");
            }
            *settings = json!(parsed.to_string());
        }
        Ok(values)
    }
}

fn local_storage(source: &Path, copy: &Path) -> Result<Map<String, Value>> {
    if copy.exists() {
        fs::remove_dir_all(copy)?;
    }
    fs::create_dir(copy)?;
    for entry in fs::read_dir(source)? {
        let entry = entry?;
        if entry.file_name() != "LOCK" {
            fs::copy(entry.path(), copy.join(entry.file_name()))?;
        }
    }
    let options = rusty_leveldb::Options {
        create_if_missing: false,
        ..Default::default()
    };
    let mut db = rusty_leveldb::DB::open(copy, options)?;
    let mut rows = db.new_iter()?;
    let mut values = Map::new();
    while let Some((key, value)) = rusty_leveldb::LdbIterator::next(&mut rows) {
        if let Some(key) = key.strip_prefix(ORIGIN) {
            values.insert(chromium_text(key)?, json!(chromium_text(&value)?));
        }
    }
    Ok(values)
}

/// Chromium marks each text as Latin-1 (1) or UTF-16 (0).
fn chromium_text(bytes: &[u8]) -> Result<String> {
    match bytes.split_first() {
        Some((1, latin)) => Ok(latin.iter().map(|byte| char::from(*byte)).collect()),
        Some((0, wide)) => {
            let units: Vec<_> = wide
                .as_chunks()
                .0
                .iter()
                .map(|pair| u16::from_le_bytes(*pair))
                .collect();
            Ok(String::from_utf16(&units)?)
        }
        _ => anyhow::bail!("Unknown text in the window's settings"),
    }
}

/// What Electron's `safeStorage` does on a Mac, with the password it keeps in the Keychain.
pub struct ElectronKey([u8; 16]);

impl ElectronKey {
    pub fn new(password: &[u8]) -> Self {
        Self(pbkdf2::pbkdf2_hmac_array::<sha1::Sha1, 16>(
            password,
            b"saltysalt",
            1003,
        ))
    }

    pub fn open(&self, stored: &str) -> Option<String> {
        use aes::cipher::{block_padding::Pkcs7, BlockDecryptMut, KeyIvInit};
        use base64::{engine::general_purpose::STANDARD, Engine};
        let bytes = STANDARD.decode(stored).ok()?;
        let plain = cbc::Decryptor::<aes::Aes128>::new(&self.0.into(), &[b' '; 16].into())
            .decrypt_padded_vec_mut::<Pkcs7>(bytes.strip_prefix(b"v10")?)
            .ok()?;
        String::from_utf8(plain).ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture(root: &Path) -> Result<PathBuf> {
        let source = root.join("MyCal");
        fs::create_dir(&source)?;
        let store = Store::open(&source.join(DATABASE))?;
        store.save_calendars(
            "google:a",
            &[json!({"id":"one","title":"One","writable":true})],
        )?;
        store.enqueue(crate::queue::queued_create("google:a/one"))?;
        store.raw().execute_batch(
            r#"INSERT INTO block_deletes VALUES('google:a/one','sent','{"state":"confirmed"}'),('google:a/one','asked','{"state":"held"}');
            INSERT INTO feeds(source_id,title,secret_url,text,fetched_at) VALUES('feed:1','Feed','old:link','',0);"#,
        )?;
        for (name, text) in [
            (
                "accounts.json",
                r#"[{"id":"google:a","provider":"google","email":"a@example.test","secret":"old:token"}]"#,
            ),
            ("google-client.json", r#"{"secret":"old:client"}"#),
            ("menu-bar.json", r#"{"days":3}"#),
            (
                "window-state.json",
                r#"{"bounds":{"x":-10,"y":20,"width":900,"height":700},"maximized":false}"#,
            ),
        ] {
            fs::write(source.join(name), text)?;
        }
        let storage = source.join("Local Storage/leveldb");
        fs::create_dir_all(&storage)?;
        let mut db = rusty_leveldb::DB::open(storage, Default::default())?;
        db.put(
            b"_file://\0\x01settings",
            b"\x01{\"openAtLogin\":true,\"theme\":\"d\xfcne\"}",
        )?;
        db.put(b"_file://\0\x01hidden", b"\x00\x3d\xd8\x00\xde")?;
        db.put(b"_https://example.test\0\x01settings", b"\x01other")?;
        db.close()?;
        Ok(source)
    }

    fn import<'a>(root: &Path, open: &'a dyn Fn(&str) -> Option<String>) -> Import<'a> {
        Import {
            source: root.join("MyCal"),
            target: root.join("new"),
            open,
            seal: &|plain| Ok(format!("new:{plain}")),
            scale: &|_| 2.0,
        }
    }

    fn json_at(file: PathBuf) -> Result<Value> {
        Ok(serde_json::from_slice(&fs::read(file)?)?)
    }

    #[test]
    fn copies_everything_except_what_electron_still_has_to_send() -> Result<()> {
        let temp = tempfile::tempdir()?;
        let source = fixture(temp.path())?;
        // As in a running app: the last changes are only in the write-ahead log.
        let running = Store::open(&source.join(DATABASE))?;
        running.save_setting("recent", "yes")?;
        assert!(source.join("events.db-wal").metadata()?.len() > 0);
        let open = |secret: &str| secret.strip_prefix("old:").map(str::to_owned);
        let import = import(temp.path(), &open);
        assert!(import.needed());
        assert!(import.run()?);
        assert!(!import.needed());

        let target = &import.target;
        let db = Store::open(&target.join(DATABASE))?;
        assert_eq!(db.setting("recent")?.as_deref(), Some("yes"));
        assert_eq!(db.calendars("google:a")?.len(), 1);
        assert!(db.pending()?.is_empty());
        let deletes: String =
            db.raw()
                .query_row("SELECT group_concat(id) FROM block_deletes", [], |r| {
                    r.get(0)
                })?;
        assert_eq!(deletes, "sent");
        let link: String = db
            .raw()
            .query_row("SELECT secret_url FROM feeds", [], |r| r.get(0))?;
        assert_eq!(link, "new:link");
        assert_eq!(
            json_at(target.join("accounts.json"))?[0]["secret"],
            "new:token"
        );
        assert_eq!(
            json_at(target.join("google-client.json"))?["secret"],
            "new:client"
        );
        assert_eq!(json_at(target.join("menu-bar.json"))?, json!({"days":3}));
        let window = &json_at(target.join(".window-state.json"))?["main"];
        assert_eq!(
            (&window["x"], &window["width"]),
            (&json!(-20), &json!(1800))
        );
        assert_eq!(
            json_at(target.join("window-import.json"))?,
            json!({"settings":"{\"theme\":\"düne\"}","hidden":"😀"})
        );
        assert!(!target.join(STAGE).exists());
        // The Electron app keeps its own changes to send.
        assert_eq!(running.pending()?.len(), 1);
        Ok(())
    }

    #[test]
    fn leaves_a_closed_profile_as_it_was_and_asks_for_sign_ins_it_cannot_read() -> Result<()> {
        let temp = tempfile::tempdir()?;
        let source = fixture(temp.path())?;
        let state = || -> Result<Vec<_>> {
            let mut files = fs::read_dir(&source)?
                .map(|entry| {
                    let entry = entry?;
                    Ok((entry.file_name(), entry.metadata()?.modified()?))
                })
                .collect::<Result<Vec<_>>>()?;
            files.sort();
            Ok(files)
        };
        let before = state()?;
        let import = import(temp.path(), &|_| None);
        assert!(!import.run()?);
        assert_eq!(state()?, before);
        assert_eq!(
            json_at(import.target.join("accounts.json"))?[0]["secret"],
            "new:"
        );
        assert!(!import.target.join("google-client.json").exists());
        Ok(())
    }

    #[test]
    fn a_failed_copy_is_tried_again() -> Result<()> {
        let temp = tempfile::tempdir()?;
        let source = fixture(temp.path())?;
        let import = import(temp.path(), &|_| None);
        let good = fs::read(source.join("accounts.json"))?;
        fs::write(source.join("accounts.json"), "[")?;
        assert!(import.run().is_err());
        assert!(import.needed());
        fs::write(source.join("accounts.json"), good)?;
        import.run()?;
        assert!(!import.needed());
        Ok(())
    }

    #[test]
    fn opens_what_electron_encrypted() {
        // Made with OpenSSL from the password "peanuts", as Chromium does it.
        let key = ElectronKey::new(b"peanuts");
        let stored = include_str!("import-fixture.txt").trim();
        assert_eq!(key.open(stored).as_deref(), Some("a refresh token"));
        assert_eq!(ElectronKey::new(b"other").open(stored), None);
        assert_eq!(key.open("not base64!"), None);
    }
}
