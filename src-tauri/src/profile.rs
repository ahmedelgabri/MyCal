use anyhow::{ensure, Context, Result};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::{
    fs,
    io::{ErrorKind, Write},
    path::PathBuf,
    sync::Mutex,
};
use tempfile::NamedTempFile;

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
        crate::secrets::process(encrypt, s)
            .map_err(|_| anyhow::anyhow!("Cannot access the stored credential"))
    }

    fn stored(&self) -> Result<Vec<Stored>> {
        Ok(self.read("accounts.json")?.unwrap_or_default())
    }
    pub fn accounts(&self) -> Result<Vec<Account>> {
        Ok(self.stored()?.into_iter().map(|row| row.account).collect())
    }
    pub fn password(&self, id: &str) -> Result<String> {
        let row = self
            .stored()?
            .into_iter()
            .find(|row| row.account.id == id)
            .context("Unknown account")?;
        self.secret(false, &row.secret)
    }
    pub fn save_account(&self, account: Account, password: &str) -> Result<()> {
        let _lock = self.changes.lock().unwrap();
        let mut rows = self.stored()?;
        rows.retain(|row| row.account.id != account.id);
        rows.push(Stored {
            account,
            secret: self.secret(true, password)?,
        });
        self.save("accounts.json", &rows)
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
    pub fn remove(&self, id: &str) -> Result<()> {
        let _lock = self.changes.lock().unwrap();
        let mut rows = self.stored()?;
        rows.retain(|row| row.account.id != id);
        self.save("accounts.json", &rows)
    }
    pub fn client(&self) -> Result<Option<Client>> {
        let Some(row) = self.read::<Credential>("google-client.json")? else {
            return Ok(None);
        };
        Ok(Some(serde_json::from_str(
            &self.secret(false, &row.secret)?,
        )?))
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
    use std::os::unix::fs::PermissionsExt;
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
        profile.remove("a")?;
        profile.rotate("a", "new")?;
        assert!(profile.accounts()?.is_empty());
        fs::write(&path, "[")?;
        assert!(profile.remove("a").is_err());
        assert_eq!(fs::read_to_string(path)?, "[");
        Ok(())
    }
}
