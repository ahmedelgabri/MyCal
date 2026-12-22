use super::*;
use mycal::{
    icloud::{self, Session},
    profile::Account,
};

impl Backend {
    fn fixture(&self) -> Result<Option<url::Url>> {
        if self.testing {
            return Ok(Some(env::var("MYCAL_E2E_ICLOUD_URL")?.parse()?));
        }
        Ok(None)
    }
    pub(super) async fn connect(
        &self,
        email: &str,
        password: &str,
        prior: Option<&str>,
    ) -> Result<Value> {
        let email = email.trim();
        let password = icloud::password(email, password.trim())?;
        let session = Arc::new(Session::connect(email, &password, prior, self.fixture()?).await?);
        let account = Account {
            id: session.account.clone(),
            provider: "icloud".into(),
            email: email.into(),
        };
        {
            let _guard = self.sync.lock().await;
            if let Some(id) = prior {
                ensure!(
                    self.profile
                        .accounts()?
                        .iter()
                        .any(|a| a.id == id && a.provider == "icloud"),
                    "That account is no longer in MyCal."
                )
            }
            self.profile.save_account(account.clone(), &password)?;
            self.db().save_calendars(&account.id, &session.calendars)?;
            self.clouds
                .lock()
                .unwrap()
                .insert(account.id.clone(), session);
            self.revoked.lock().unwrap().remove(&account.id);
            self.result(&account.id, None);
        }
        self.notify("accounts:changed", Value::Null);
        self.refresh().await?;
        Ok(serde_json::to_value(account)?)
    }

    pub(super) async fn cloud(&self, source: &str, reload: bool) -> Result<Arc<Session>> {
        let id = source.split('/').next().context("Unknown account")?;
        if !reload {
            if let Some(session) = self.clouds.lock().unwrap().get(id) {
                return Ok(session.clone());
            }
        }
        let account = self
            .profile
            .accounts()?
            .into_iter()
            .find(|a| a.id == id && a.provider == "icloud")
            .context("Unknown iCloud account")?;
        let password = self.profile.password(id)?;
        let result = Session::connect(&account.email, &password, Some(id), self.fixture()?).await;
        if result
            .as_ref()
            .is_err_and(|e| network::status(e) == Some(401))
        {
            self.clouds.lock().unwrap().remove(id);
            if self.revoked.lock().unwrap().insert(id.into()) {
                self.notify("accounts:changed", Value::Null);
            }
        }
        let session = Arc::new(result?);
        self.clouds
            .lock()
            .unwrap()
            .insert(id.into(), session.clone());
        Ok(session)
    }

    pub(super) async fn fetch_cloud(&self, source: &str, range: Range) -> Result<bool> {
        let session = self.cloud(source, false).await?;
        let token = self.db().token(source, range)?;
        let report = session.fetch(source, range, token.as_deref()).await?;
        let mode = match &report.changed {
            Some(names) => Snapshot::Delta { names },
            None => Snapshot::Full {
                unreadable: &report.unreadable,
            },
        };
        let changed = self.db().write(
            source,
            range,
            &report.events,
            now(),
            report.token.as_deref(),
            mode,
        )?;
        if !report.unreadable.is_empty() {
            self.db().invalidate(source)?;
            anyhow::bail!("Some events could not be read. MyCal kept the copies it had.")
        }
        Ok(changed)
    }

    pub(super) fn prepare_cloud(&self, write: &mut Value) -> Result<bool> {
        let ordinary = |fields: &Value| {
            items(&fields["guests"]).is_empty()
                && fields["notifyGuests"] != true
                && fields["repeat"].is_null()
                && fields["special"].is_null()
        };
        if write["kind"] == "create" {
            write["icloud"] = json!({"uid":uuid::Uuid::new_v4().to_string()});
            return Ok(ordinary(&write["fields"]));
        }
        let update = write["kind"] == "update";
        let target = if update { &write["change"] } else { &*write };
        let event = self
            .db()
            .event(text(target, "sourceId"), text(target, "id"))?
            .context(icloud::CHANGED)?;
        ensure!(
            icloud::strong(text(target, "revision"))
                && target["revision"] == event["revision"]
                && event["uid"].is_string(),
            icloud::CHANGED
        );
        ensure!(
            if update {
                event["editable"] == true
            } else {
                event["deletable"] == true && event["uid"] == target["uid"]
            },
            icloud::CHANGED
        );
        let queueable = event["scheduling"] == false
            && event["recurring"] == false
            && if update {
                ordinary(&target["fields"]) && ordinary(&target["previous"])
            } else {
                target["notifyGuests"] != true
            };
        write["icloud"] = json!({"uid":event["uid"],"title":event["title"]});
        Ok(queueable)
    }

    pub(super) async fn send_cloud_now(&self, write: Value) -> Result<Value> {
        // Invitations and series changes must never be replayed after reconnect.
        let _guard = self.sync.lock().await;
        let mut row = Pending { key: 0, write };
        row.validate()?;
        let source = row.source().to_owned();
        let session = self.cloud(&source, false).await?;
        session.perform(&mut row, |_| Ok(())).await?;
        self.db().invalidate(&source)?;
        self.changed();
        if row.write["kind"] != "create" {
            return self.follow_links(row.target(), None).await;
        }
        let uid = text(&row.write["icloud"], "uid");
        let name = icloud::changes::resource_name(uid);
        let fields = &row.write["fields"];
        let range = Range::parse(text(fields, "start"), text(fields, "end"))?;
        let (etag, body) = session
            .read(&source, &name)
            .await?
            .context(icloud::CHANGED)?;
        session
            .project(&source, &name, &etag, &body, range)?
            .into_iter()
            .find(|event| event["uid"] == uid)
            .context(icloud::CHANGED)
    }

    pub(super) async fn import_cloud(&self, source: &str, event: &Value, keep: bool) -> Result<()> {
        let session = self.cloud(source, false).await?;
        let uid = if keep {
            text(event, "uid").to_owned()
        } else {
            uuid::Uuid::new_v4().to_string()
        };
        ensure!(!uid.is_empty(), "Missing UID");
        let body = icloud::changes::fresh(&uid, event, "")?;
        session
            .conditional(
                source,
                &icloud::changes::resource_name(&uid),
                None,
                Some(&body),
            )
            .await?;
        self.db().invalidate(source)
    }
}
