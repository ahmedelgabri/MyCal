use crate::store::Store;
use anyhow::{ensure, Context, Result};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::{
    fs,
    io::{ErrorKind, Write},
    path::PathBuf,
    sync::Mutex,
};
use tempfile::NamedTempFile;

const ROLLBACK: &str = "accounts.rollback";
const REMOVAL: &str = "account-removal";

#[derive(Debug)]
pub struct CredentialFailure;
impl std::fmt::Display for CredentialFailure {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Cannot access the stored credential")
    }
}
impl std::error::Error for CredentialFailure {}

#[derive(Clone, Serialize, Deserialize)]
pub struct Account {
    pub id: String,
    pub provider: String,
    pub email: String,
}
#[derive(Serialize, Deserialize)]
struct Stored {
    #[serde(flatten)]
    account: Account,
    secret: String,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Client {
    pub id: String,
    pub secret: String,
}

#[derive(Serialize, Deserialize)]
struct Credential {
    secret: String,
}

pub struct Profile {
    pub root: PathBuf,
    testing: bool,
    changes: Mutex<()>,
}

impl Profile {
    pub fn new(root: PathBuf, testing: bool) -> Result<Self> {
        ensure!(
            !testing || cfg!(debug_assertions),
            "Tests require a development build"
        );
        fs::create_dir_all(&root)?;
        if testing {
            let tmp = std::env::temp_dir().canonicalize()?;
            let dir = root.canonicalize()?;
            ensure!(
                dir != tmp && dir.starts_with(tmp),
                "Expected a temporary profile"
            );
        }
        Ok(Self {
            root,
            testing,
            changes: Mutex::new(()),
        })
    }

    pub fn read<T: DeserializeOwned>(&self, file: &str) -> Result<Option<T>> {
        match fs::read(self.root.join(file)) {
            Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
            data => Ok(Some(
                serde_json::from_slice(&data?).with_context(|| format!("Cannot read {file}"))?,
            )),
        }
    }

    pub fn save(&self, file: &str, value: &impl Serialize) -> Result<()> {
        let mut tmp = NamedTempFile::new_in(&self.root)?;
        serde_json::to_writer(&mut tmp, value)?;
        tmp.flush()?;
        tmp.as_file().sync_all()?;
        tmp.persist(self.root.join(file))?;
        Ok(())
    }

    pub fn secret(&self, encrypt: bool, s: &str) -> Result<String> {
        if self.testing {
            return Ok(s.into());
        }
        crate::secrets::process(encrypt, s).map_err(|_| CredentialFailure.into())
    }

    fn stored(&self) -> Result<Vec<Stored>> {
        ensure!(
            !self.root.join(ROLLBACK).try_exists()?,
            "Restart MyCal to finish recovering the accounts file."
        );
        let rows: Vec<Stored> = self.read("accounts.json")?.unwrap_or_default();
        ensure!(
            rows.iter()
                .all(|row| matches!(row.account.provider.as_str(), "google" | "icloud")),
            "Cannot read accounts.json"
        );
        Ok(rows)
    }
    pub fn accounts(&self) -> Result<Vec<Account>> {
        let _lock = self.changes.lock().unwrap();
        Ok(self.stored()?.into_iter().map(|row| row.account).collect())
    }
    pub fn account(&self, id: &str) -> Result<Option<Account>> {
        Ok(self.accounts()?.into_iter().find(|a| a.id == id))
    }
    pub fn password(&self, id: &str) -> Result<String> {
        let _lock = self.changes.lock().unwrap();
        let row = self
            .stored()?
            .into_iter()
            .find(|row| row.account.id == id)
            .context("Unknown account")?;
        drop(_lock);
        self.secret(false, &row.secret)
    }
    pub fn save_account(&self, account: Account, password: &str) -> Result<Account> {
        let _lock = self.changes.lock().unwrap();
        let mut rows = self.stored()?;
        ensure!(
            matches!(account.provider.as_str(), "google" | "icloud"),
            "Unknown account provider"
        );
        // Google can return the same address with different casing. Source IDs,
        // pending edits and calendar preferences all refer to the original ID.
        let account = if account.provider == "google" {
            rows.iter()
                .map(|row| &row.account)
                .filter(|saved| {
                    saved.provider == "google" && saved.email.eq_ignore_ascii_case(&account.email)
                })
                .max_by_key(|saved| saved.id == account.id)
                .cloned()
                .unwrap_or(account)
        } else {
            account
        };
        rows.retain(|row| row.account.id != account.id);
        rows.push(Stored {
            account: account.clone(),
            secret: self.secret(true, password)?,
        });
        self.save("accounts.json", &rows)?;
        Ok(account)
    }
    pub fn rotate(&self, id: &str, password: &str) -> Result<()> {
        let _lock = self.changes.lock().unwrap();
        let mut rows = self.stored()?;
        if let Some(row) = rows.iter_mut().find(|r| r.account.id == id) {
            row.secret = self.secret(true, password)?;
            self.save("accounts.json", &rows)?;
        }
        Ok(())
    }
    pub fn remove(&self, db: &Store, id: &str) -> Result<()> {
        let _lock = self.changes.lock().unwrap();
        let result = self.stage_removal(db, id).and_then(|tx| Ok(tx.commit()?));
        self.recover_removal(db)?;
        result
    }

    fn stage_removal<'a>(&self, db: &'a Store, id: &str) -> Result<rusqlite::Transaction<'a>> {
        let mut rows = self.stored()?;
        ensure!(
            rows.iter().any(|row| row.account.id == id),
            "Unknown account"
        );
        rows.retain(|row| row.account.id != id);
        let accounts = self.root.join("accounts.json");
        // A hard link keeps the original private inode available even on a full disk.
        // The commit that forgets the edits also cancels the rollback instruction.
        ensure!(
            accounts.symlink_metadata()?.is_file(),
            "Invalid accounts file"
        );
        db.save_setting(REMOVAL, &crate::digest(&fs::read_to_string(&accounts)?))?;
        let tx = db.begin_forget(id)?;
        tx.execute("DELETE FROM settings WHERE name=?", [REMOVAL])?;
        fs::hard_link(&accounts, self.root.join(ROLLBACK))?;
        self.save("accounts.json", &rows)?;
        Ok(tx)
    }

    // Run before any readers or sync tasks start, and after every removal attempt.
    pub fn recover_removal(&self, db: &Store) -> Result<()> {
        ensure!(
            db.0.is_autocommit(),
            "Account removal transaction is still open."
        );
        let rollback = self.root.join(ROLLBACK);
        if let Some(expected) = db.setting(REMOVAL)? {
            // The marker can outlive a failed link or a completed rename.
            // Neither explains a missing backup AND a different live file.
            let live = self.root.join("accounts.json");
            let restore = rollback.try_exists()?;
            let original = if restore { &rollback } else { &live };
            ensure!(
                original.symlink_metadata()?.is_file()
                    && crate::digest(&fs::read_to_string(original)?) == expected,
                "Cannot verify the accounts file for recovery."
            );
            if restore {
                fs::rename(&rollback, live)?;
            }
            db.0.execute("DELETE FROM settings WHERE name=?", [REMOVAL])?;
        }
        // After commit, or if both names still referred to the same inode.
        if rollback.try_exists()? {
            fs::remove_file(rollback)?;
        }
        Ok(())
    }
    pub fn client(&self) -> Result<Option<Client>> {
        let Some(row) = self.read::<Credential>("google-client.json")? else {
            return Ok(None);
        };
        let client = serde_json::from_str(&self.secret(false, &row.secret)?)
            .map_err(|_| anyhow::anyhow!("Cannot read the saved Google client."))?;
        Ok(Some(client))
    }
    pub fn save_client(&self, client: Option<Client>) -> Result<()> {
        let _lock = self.changes.lock().unwrap();
        let file = "google-client.json";
        if let Some(client) = client {
            let trimmed = Client {
                id: client.id.trim().into(),
                secret: client.secret.trim().into(),
            };
            ensure!(
                !trimmed.id.is_empty() && !trimmed.secret.is_empty(),
                "Enter both the client ID and the secret."
            );
            let secret = self.secret(true, &serde_json::to_string(&trimmed)?)?;
            self.save(file, &Credential { secret })?;
        } else if let Err(e) = fs::remove_file(self.root.join(file)) {
            if e.kind() != ErrorKind::NotFound {
                return Err(e.into());
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::os::unix::fs::PermissionsExt;

    fn queued_account(tmp: &tempfile::TempDir) -> Result<(Profile, Store)> {
        let profile = Profile::new(tmp.path().join("profile"), true)?;
        let db = Store::open(&tmp.path().join("events.db"))?;
        profile.save_account(
            Account {
                id: "google:a".into(),
                provider: "google".into(),
                email: "a@example.test".into(),
            },
            "fake",
        )?;
        db.save_calendars(
            "google:a",
            &[json!({"id":"one","title":"One","writable":true})],
        )?;
        db.enqueue(crate::queue::queued_create("google:a/one"))?;
        Ok((profile, db))
    }

    #[test]
    fn failed_removal_keeps_the_credential_cache_and_unsent_edit() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let (profile, db) = queued_account(&tmp)?;
        let intact = || -> Result<()> {
            assert_eq!(profile.password("google:a")?, "fake");
            assert_eq!(db.calendars("google:a")?.len(), 1);
            assert_eq!(db.pending()?.len(), 1);
            assert!(!profile.root.join(ROLLBACK).try_exists()?);
            assert_eq!(db.setting(REMOVAL)?, None);
            Ok(())
        };
        // The database remains writable but the account directory does not.
        fs::set_permissions(&profile.root, fs::Permissions::from_mode(0o500))?;
        let result = profile.remove(&db, "google:a");
        fs::set_permissions(&profile.root, fs::Permissions::from_mode(0o700))?;
        assert_eq!(
            result
                .unwrap_err()
                .downcast_ref::<std::io::Error>()
                .unwrap()
                .kind(),
            ErrorKind::PermissionDenied
        );
        intact()?;

        // Let the DELETE and file replacement succeed, then fail only at COMMIT.
        db.0.execute_batch("PRAGMA foreign_keys=ON;
            CREATE TABLE guard(write_key INTEGER REFERENCES pending_writes(key) DEFERRABLE INITIALLY DEFERRED);
            INSERT INTO guard SELECT key FROM pending_writes;")?;
        let error = profile.remove(&db, "google:a").unwrap_err();
        assert!(error.is::<rusqlite::Error>());
        intact()?;
        db.0.execute_batch("DROP TABLE guard")?;
        profile.remove(&db, "google:a")?;
        assert!(profile.accounts()?.is_empty());
        assert!(db.pending()?.is_empty());
        Ok(())
    }

    #[test]
    fn interrupted_removal_restores_only_an_uncommitted_account() -> Result<()> {
        for committed in [false, true] {
            let tmp = tempfile::tempdir()?;
            let (profile, db) = queued_account(&tmp)?;
            let tx = profile.stage_removal(&db, "google:a")?;
            if committed {
                tx.commit()?;
            } else {
                drop(tx);
            }
            drop(db);
            let db = Store::open(&tmp.path().join("events.db"))?;
            profile.recover_removal(&db)?;
            assert_eq!(profile.accounts()?.is_empty(), committed);
            assert_eq!(db.pending()?.is_empty(), committed);
        }
        Ok(())
    }

    #[test]
    fn recovery_never_installs_a_substituted_accounts_file() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let (profile, db) = queued_account(&tmp)?;
        drop(profile.stage_removal(&db, "google:a")?);
        fs::write(profile.root.join(ROLLBACK), "[{}]")?;
        assert!(profile.recover_removal(&db).is_err());
        assert_eq!(
            fs::read_to_string(profile.root.join("accounts.json"))?,
            "[]"
        );
        assert_eq!(db.pending()?.len(), 1);
        Ok(())
    }

    #[test]
    fn recovery_never_accepts_a_missing_rollback_after_replacement() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let (profile, db) = queued_account(&tmp)?;
        drop(profile.stage_removal(&db, "google:a")?);
        fs::remove_file(profile.root.join(ROLLBACK))?;
        assert!(profile.recover_removal(&db).is_err());
        assert!(db.setting(REMOVAL)?.is_some());
        assert_eq!(db.pending()?.len(), 1);
        Ok(())
    }

    #[test]
    fn concurrent_sign_ins_survive_reopening_and_unknown_providers_are_not_overwritten(
    ) -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let profile = Profile::new(tmp.path().into(), true)?;
        assert!(profile.accounts()?.is_empty());
        std::thread::scope(|scope| {
            for id in ["a", "b", "c"] {
                let profile = &profile;
                scope.spawn(move || {
                    profile
                        .save_account(
                            Account {
                                id: format!("google:{id}"),
                                provider: "google".into(),
                                email: format!("{id}@example.test"),
                            },
                            id,
                        )
                        .unwrap()
                });
            }
        });
        let profile = Profile::new(tmp.path().into(), true)?;
        assert_eq!(profile.accounts()?.len(), 3);
        profile.rotate("google:a", "rotated")?;
        assert_eq!(profile.password("google:a")?, "rotated");
        assert_eq!(profile.password("google:b")?, "b");
        assert!(profile.password("google:unknown").is_err());
        let path = tmp.path().join("accounts.json");
        let original = fs::read_to_string(&path)?
            .replace("\"provider\":\"google\"", "\"provider\":\"unknown\"");
        fs::write(&path, &original)?;
        assert!(profile.accounts().is_err());
        assert!(profile.rotate("google:a", "ignored").is_err());
        assert_eq!(fs::read_to_string(path)?, original);
        Ok(())
    }

    #[test]
    fn reconnect_reuses_the_saved_google_identity() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let profile = Profile::new(tmp.path().into(), true)?;
        let google = |email: &str| Account {
            id: format!("google:{email}"),
            provider: "google".into(),
            email: email.into(),
        };
        let saved = profile.save_account(google("A@example.test"), "first")?;
        let again = profile.save_account(google("a@example.test"), "second")?;
        assert_eq!(saved.id, again.id);
        assert_eq!(profile.accounts()?.len(), 1);
        assert_eq!(profile.password(&again.id)?, "second");
        Ok(())
    }

    #[test]
    fn credentials_are_private_and_late_refresh_cannot_recreate_an_account() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let profile = Profile::new(tmp.path().into(), true)?;
        profile.save_account(
            Account {
                id: "a".into(),
                provider: "google".into(),
                email: "a@example.test".into(),
            },
            "fake",
        )?;
        let path = tmp.path().join("accounts.json");
        assert_eq!(path.metadata()?.permissions().mode() & 0o777, 0o600);
        assert!(!serde_json::to_string(&profile.accounts()?)?.contains("fake"));
        let db = Store::open(&tmp.path().join("events.db"))?;
        profile.remove(&db, "a")?;
        profile.rotate("a", "new")?;
        assert!(profile.accounts()?.is_empty());
        fs::write(&path, "[")?;
        assert!(profile.remove(&db, "a").is_err());
        assert_eq!(fs::read_to_string(path)?, "[");
        Ok(())
    }
}
