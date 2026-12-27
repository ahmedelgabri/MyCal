//! Updates of MyCal Alpha itself. The feed, the archive and the signature are those of Tauri's updater, which
//! MyCal Next has, so both apps are released in the same way and with the same key.

use std::collections::HashMap;
use std::io::Write;
use std::os::unix::fs::MetadataExt;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, PoisonError};
use std::time::Duration;

use anyhow::{Context, ensure};
use base64::Engine;
use base64::prelude::BASE64_STANDARD;
use minisign_verify::{PublicKey, Signature};
use reqwest::{Client, Response};
use semver::Version;
use serde::Deserialize;
use serde_json::Value;

const FEED: &str =
    "https://raw.githubusercontent.com/ahmedelgabri/homebrew-tap/HEAD/updates/mycal-alpha.json";

/// Only `scripts/dist-alpha.sh` sets this: a build made on a Mac must not replace itself with a released one.
pub const ENABLED: bool = option_env!("MYCAL_ALPHA_RELEASE").is_some();

#[derive(Deserialize)]
struct Feed {
    version: String,
    platforms: HashMap<String, Build>,
}

#[derive(Deserialize)]
struct Build {
    url: String,
    signature: String,
}

struct Staged {
    version: String,
    archive: Vec<u8>,
}

pub struct Updates {
    feed: String,
    key: PublicKey,
    current: Version,
    client: Client,
    staged: Mutex<Option<Staged>>,
    restart: AtomicBool,
}

impl Updates {
    pub fn new() -> anyhow::Result<Self> {
        let release: Value = serde_json::from_str(include_str!("../../../src-tauri/release.json"))?;
        let key = decoded(mycal::text(&release["plugins"]["updater"], "pubkey"))?;
        let client = Client::builder().https_only(true);
        Self::with(FEED, &key, env!("CARGO_PKG_VERSION"), client)
    }

    fn with(
        feed: &str,
        key: &str,
        current: &str,
        client: reqwest::ClientBuilder,
    ) -> anyhow::Result<Self> {
        let patience = Duration::from_secs(30);
        Ok(Self {
            feed: feed.into(),
            key: PublicKey::decode(key)?,
            current: current.parse()?,
            // Not a limit for the whole download, which can take long.
            client: client
                .connect_timeout(patience)
                .read_timeout(patience)
                .build()?,
            staged: Mutex::default(),
            restart: AtomicBool::new(false),
        })
    }

    /// Gets a higher version, if there is one, and keeps it until MyCal quits.
    pub async fn download(&self) -> anyhow::Result<Option<String>> {
        let Feed {
            version,
            mut platforms,
        } = self.get(&self.feed).await?.json().await?;
        if version.parse::<Version>()? <= self.current {
            return Ok(None);
        }
        let build = platforms
            .remove("darwin-aarch64")
            .context("The update has no build for this Mac.")?;
        let archive = self.get(&build.url).await?.bytes().await?;
        let signature = Signature::decode(&decoded(&build.signature)?)?;
        self.key.verify(&archive, &signature, false)?;
        // The feed has no signature. Without this, a changed feed could give an old release a new number.
        let signed = format!("version:{version}");
        ensure!(
            signature
                .trusted_comment()
                .split('\t')
                .any(|part| part == signed),
            "The update is signed for another version."
        );
        *self.staged() = Some(Staged {
            version: version.clone(),
            archive: archive.into(),
        });
        Ok(Some(version))
    }

    async fn get(&self, url: &str) -> reqwest::Result<Response> {
        self.client.get(url).send().await?.error_for_status()
    }

    pub fn ready(&self) -> Option<String> {
        self.staged().as_ref().map(|staged| staged.version.clone())
    }

    pub fn restart_after(&self) {
        self.restart.store(true, Ordering::SeqCst);
    }

    /// Puts the update in the place of the app that this program is in. The error is for the user.
    pub fn install(&self, binary: &Path) -> Result<(), &'static str> {
        let Some(staged) = self.staged().take() else {
            return Ok(());
        };
        let told = |error: anyhow::Error, message| {
            eprintln!("Update: {error:#}");
            message
        };
        mycal::launch::bundle(binary)
            .and_then(|app| replace(app, &staged.archive))
            .map_err(|error| told(error, "MyCal could not install the update."))?;
        if self.restart.load(Ordering::SeqCst) {
            mycal::launch::again(binary).map_err(|error| {
                told(
                    error,
                    "MyCal could not restart after it installed the update.",
                )
            })?;
        }
        Ok(())
    }

    fn staged(&self) -> std::sync::MutexGuard<'_, Option<Staged>> {
        self.staged.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

fn decoded(text: &str) -> anyhow::Result<String> {
    Ok(String::from_utf8(BASE64_STANDARD.decode(text)?)?)
}

fn replace(app: &Path, archive: &[u8]) -> anyhow::Result<()> {
    // The app is moved by its name, which works only on one volume.
    let volume = app.metadata()?.dev();
    let beside = app.parent().context("Not an installed application")?;
    let temporary = std::env::temp_dir();
    let folder = [temporary.as_path(), beside]
        .into_iter()
        .find(|folder| folder.metadata().is_ok_and(|data| data.dev() == volume))
        .context("No folder on the volume of the app")?;
    let work = tempfile::tempdir_in(folder)?;
    let mut tar = Command::new("/usr/bin/tar")
        .args(["-xzf", "-", "-C"])
        .arg(work.path())
        .stdin(Stdio::piped())
        .spawn()?;
    let sent = tar.stdin.take().map(|mut input| input.write_all(archive));
    ensure!(tar.wait()?.success(), "The archive cannot be unpacked.");
    sent.transpose()?;
    let new = work.path().join(format!("{}.app", mycal::NAME));
    ensure!(new.is_dir(), "The archive has no app.");
    let old = work.path().join("old");
    std::fs::rename(app, &old)?;
    if let Err(error) = std::fs::rename(&new, app) {
        if std::fs::rename(&old, app).is_err() {
            // It holds the only copy of the app.
            let kept = work.keep();
            return Err(error).context(format!("The app is in {}", kept.display()));
        }
        return Err(error.into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::PathBuf;

    use minisign::{KeyAlgorithm, KeyPair};
    use serde_json::json;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    use super::*;

    /// A program in an app whose files say which version it is.
    fn app(folder: &Path, version: &str) -> PathBuf {
        let binary = folder.join("MyCal Alpha.app/Contents/MacOS/mycal-alpha");
        fs::create_dir_all(binary.parent().unwrap()).unwrap();
        fs::write(&binary, version).unwrap();
        binary
    }

    fn archive(version: &str) -> Vec<u8> {
        let folder = tempfile::tempdir().unwrap();
        app(folder.path(), version);
        let packed = Command::new("/usr/bin/tar")
            .args(["-czf", "-", "-C"])
            .arg(folder.path())
            .arg("MyCal Alpha.app")
            .output()
            .unwrap();
        assert!(packed.status.success());
        packed.stdout
    }

    /// An updater of version 0.6.0-alpha.9, and a server with one release that `signed` was signed for.
    async fn updater(announced: &str, signed: &str, sent: Vec<u8>, original: &[u8]) -> Updates {
        let KeyPair { pk, sk } =
            KeyPair::generate_unencrypted_keypair(KeyAlgorithm::Ed25519).unwrap();
        let comment = format!("timestamp:1\tfile:MyCal Alpha.app.tar.gz\tversion:{signed}");
        let signature = minisign::sign(Some(&pk), &sk, original, Some(&comment), None).unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let feed = json!({
            "version": announced,
            "platforms": { "darwin-aarch64": {
                "url": format!("{base}/archive"),
                "signature": BASE64_STANDARD.encode(signature.into_string()),
            } },
        });
        tokio::spawn(async move {
            while let Ok((mut socket, _)) = listener.accept().await {
                let mut request = [0; 1024];
                let length = socket.read(&mut request).await.unwrap();
                let body = if request[..length].starts_with(b"GET /archive ") {
                    sent.clone()
                } else {
                    feed.to_string().into_bytes()
                };
                let head = format!(
                    "HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: {}\r\n\r\n",
                    body.len()
                );
                socket.write_all(head.as_bytes()).await.unwrap();
                socket.write_all(&body).await.unwrap();
            }
        });
        let key = pk.to_box().unwrap().into_string();
        let client = Client::builder().no_proxy();
        Updates::with(&format!("{base}/feed"), &key, "0.6.0-alpha.9", client).unwrap()
    }

    #[tokio::test]
    async fn a_higher_version_takes_the_place_of_the_app_when_it_quits() {
        let new = archive("new");
        let updates = updater("0.6.0-alpha.10", "0.6.0-alpha.10", new.clone(), &new).await;
        let folder = tempfile::tempdir().unwrap();
        let binary = app(folder.path(), "old");
        // Nothing is ready yet.
        updates.install(&binary).unwrap();
        assert_eq!(fs::read_to_string(&binary).unwrap(), "old");

        let version = updates.download().await.unwrap();
        assert_eq!(version.as_deref(), Some("0.6.0-alpha.10"));
        assert_eq!(updates.ready(), version);
        assert_eq!(fs::read_to_string(&binary).unwrap(), "old");
        updates.install(&binary).unwrap();
        assert_eq!(fs::read_to_string(&binary).unwrap(), "new");
        assert_eq!(fs::read_dir(folder.path()).unwrap().count(), 1);
    }

    #[tokio::test]
    async fn a_version_that_is_not_higher_is_no_update() {
        for version in ["0.6.0-alpha.9", "0.6.0-alpha.8", "0.5.9"] {
            let updates = updater(version, version, vec![], &[]).await;
            assert_eq!(updates.download().await.unwrap(), None);
        }
    }

    #[tokio::test]
    async fn an_archive_that_was_changed_or_is_of_another_version_is_refused() {
        let (new, version) = (archive("new"), "0.6.0-alpha.10");
        let changed = updater(version, version, archive("changed"), &new).await;
        assert!(changed.download().await.is_err());
        let older = updater(version, "0.6.0-alpha.1", new.clone(), &new).await;
        let error = older.download().await.unwrap_err();
        assert_eq!(
            error.to_string(),
            "The update is signed for another version."
        );
        assert!(changed.ready().is_none() && older.ready().is_none());
    }

    #[test]
    fn an_update_that_cannot_be_unpacked_leaves_the_app_as_it_is() {
        let folder = tempfile::tempdir().unwrap();
        let binary = app(folder.path(), "old");
        let app = mycal::launch::bundle(&binary).unwrap();
        assert!(replace(app, b"not an archive").is_err());
        assert_eq!(fs::read_to_string(&binary).unwrap(), "old");
    }

    #[test]
    fn the_key_of_the_releases_can_be_read() {
        Updates::new().unwrap();
    }
}
