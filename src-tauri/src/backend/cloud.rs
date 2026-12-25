use super::*;
use mycal::{
    icloud::{self, Session},
    profile::Account,
};

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Fetch {
    Manual,
    Poll,
    Fill,
    View,
}

fn near_range(day: chrono::NaiveDate) -> Result<Range> {
    use chrono::Days;
    Range::parse(
        &(day - Days::new(1)).to_string(),
        &(day + Days::new(2)).to_string(),
    )
}

#[derive(Default, serde::Deserialize, serde::Serialize)]
struct CloudSnapshot {
    at: i64,
    unreadable: usize,
}

impl CloudSnapshot {
    fn load(db: &Store, source: &str) -> Result<Self> {
        Ok(db
            .json_setting::<Self>(&format!("icloud-snapshot:{source}"))?
            .unwrap_or_default())
    }

    fn fresh(&self, now: i64) -> bool {
        self.at > 0 && (0..6 * 60 * 60 * 1000).contains(&now.saturating_sub(self.at))
    }

    fn warning(&self, source: &str) -> Option<Value> {
        let (events, subject) = match self.unreadable {
            0 => return None,
            1 => ("1 event".to_owned(), "It"),
            count => (format!("{count} events"), "They"),
        };
        Some(
            json!({"sourceId":source, "readWarning":true, "message":format!("MyCal could not read {events} on this iCloud calendar. {subject} may be out of date or missing.")}),
        )
    }
}

fn store_cloud(
    db: &Store,
    source: &str,
    range: Range,
    report: &icloud::Report,
    snapshot: bool,
    at: i64,
) -> Result<bool> {
    let mode = match &report.changed {
        Some(names) => Snapshot::Delta { names },
        None if snapshot => Snapshot::Reset {
            unreadable: &report.unreadable,
        },
        None => Snapshot::Full {
            unreadable: &report.unreadable,
        },
    };
    let changed = db.write(
        source,
        range,
        &report.events,
        at,
        report.token.as_deref(),
        mode,
    )?;
    // A view, or even an empty delta, updates coverage but cannot replace
    // the count or extend the six-hour lifetime of the last baseline.
    if !snapshot || report.changed.is_some() {
        return Ok(changed);
    }
    let previous = CloudSnapshot::load(db, source)?;
    let next = CloudSnapshot {
        at: if report.token.is_some() {
            at
        } else {
            previous.at
        },
        unreadable: report.unreadable.len(),
    };
    db.save_setting(
        &format!("icloud-snapshot:{source}"),
        &serde_json::to_string(&next)?,
    )?;
    Ok(changed || previous.unreadable != next.unreadable)
}

impl Backend {
    fn fixture(&self) -> Result<Option<url::Url>> {
        if self.testing {
            return Ok(Some(env::var("MYCAL_E2E_ICLOUD_URL")?.parse()?));
        }
        Ok(None)
    }
    pub(super) async fn connect(
        self: &Arc<Self>,
        email: &str,
        password: &str,
        prior: Option<&str>,
    ) -> Result<Value> {
        let email = email.trim();
        let password = icloud::password(email, password.trim())?;
        if let Some(id) = prior {
            let known = self
                .profile
                .accounts()?
                .into_iter()
                .find(|a| a.id == id)
                .context("That account is no longer in MyCal.")?;
            ensure!(known.provider == "icloud", "This is not an iCloud account.");
        }
        let session = Arc::new(Session::connect(email, &password, prior, self.fixture()?).await?);
        session.verify().await?;
        let account = Account {
            id: session.account.clone(),
            provider: "icloud".into(),
            email: email.into(),
        };
        {
            let _guard = self.sync.lock().await;
            let _blocks = self.block_pass.lock().await;
            let _access = self.account_gate(&account.id).write_owned().await;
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
            // Never resume an old cursor under a newly supplied password.
            self.db().0.execute(
                "DELETE FROM sync_tokens WHERE instr(source_id,?)=1",
                [format!("{}/", account.id)],
            )?;
            self.reset_cloud_poll(&account.id);
            self.clouds
                .lock()
                .unwrap()
                .insert(account.id.clone(), session);
            self.revoked.lock().unwrap().remove(&account.id);
            self.result(&account.id, None);
        }
        self.notify("accounts:changed", Value::Null);
        self.after_connect(prior.is_some());
        Ok(serde_json::to_value(account)?)
    }

    pub(super) fn check_cloud_access<T>(&self, source: &str, result: &Result<T>) {
        if result
            .as_ref()
            .is_err_and(|e| network::status(e) == Some(401))
        {
            let id = source.split('/').next().unwrap_or_default();
            self.clouds.lock().unwrap().remove(id);
            if self.revoked.lock().unwrap().insert(id.into()) {
                self.notify("accounts:changed", Value::Null);
            }
        }
    }

    pub(super) async fn cloud(&self, source: &str, reload: bool) -> Result<Arc<Session>> {
        let id = source.split('/').next().context("Unknown account")?;
        if self.revoked.lock().unwrap().contains(id) {
            return Err(network::Refusal(
                401,
                "MyCal is signed out of iCloud. Sign in again to see and change its events.".into(),
            )
            .into());
        }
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
        self.check_cloud_access(id, &result);
        let session = Arc::new(result?);
        self.clouds
            .lock()
            .unwrap()
            .insert(id.into(), session.clone());
        Ok(session)
    }

    pub(super) async fn cloud_for_write(&self, source: &str) -> Result<Arc<Session>> {
        self.cloud(source, true).await.map_err(|error| {
            // Discovery failed before any mutation. Report it without
            // invalidating the calendar or claiming the write was refused.
            self.result(source, Some(&error));
            if error.is::<reqwest::Error>() {
                error.context("No response from iCloud Calendar.")
            } else {
                error
            }
        })
    }

    pub(super) fn cloud_warning(&self, source: &str) -> Result<Option<Value>> {
        Ok(CloudSnapshot::load(&self.db(), source)?.warning(source))
    }

    pub(super) async fn fetch_cloud(
        &self,
        source: &str,
        range: Range,
        mode: Fetch,
    ) -> Result<bool> {
        let session = self.cloud(source, false).await?;
        let sync = mode != Fetch::View && session.collection(source)?.delta;
        let today = Local::now().date_naive();
        if sync && mode != Fetch::Manual {
            let cursor = {
                let db = self.db();
                if CloudSnapshot::load(&db, source)?.fresh(now()) {
                    db.token(source, range)?
                } else {
                    None
                }
            };
            if let Some(cursor) = cursor {
                if let Some(delta) = session.sync(source, range, &cursor).await? {
                    return store_cloud(&self.db(), source, range, &delta, false, now());
                }
            }
        }
        // Observe the cursor before the REPORT so a concurrent change is
        // included either in this snapshot or in the next delta.
        let token = if sync {
            session.collection_token(source).await?
        } else {
            None
        };
        let narrow = token.is_none() && (mode == Fetch::Poll || (sync && mode == Fetch::Fill));
        let range = if narrow { near_range(today)? } else { range };
        let mut report = session.read_range(source, range).await?;
        report.token = token;
        let snapshot = sync || matches!(mode, Fetch::Manual | Fetch::Fill);
        store_cloud(&self.db(), source, range, &report, snapshot, now())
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
        ensure!(icloud::strong(text(target, "revision")), icloud::CHANGED);
        // A missing or stale cache entry rules out queuing, not an online
        // write. Session::perform checks that exact revision and identity.
        let Some(event) = self
            .db()
            .event(text(target, "sourceId"), text(target, "id"))?
            .filter(|event| {
                target["revision"] == event["revision"]
                    && !text(event, "uid").is_empty()
                    && if update {
                        event["editable"] == true
                    } else {
                        event["deletable"] == true && event["uid"] == target["uid"]
                    }
            })
        else {
            return Ok(false);
        };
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
        let source = row.source().to_owned();
        self.before_direct_write(&source).await?;
        let _blocks = self.block_pass.lock().await;
        let access = self.account_gate(&source).write_owned().await;
        let session = self.cloud_for_write(&source).await?;
        let result = session.perform(&mut row, |_| Ok(())).await;
        let (created, acknowledged) = self.after_write(&source, result)?;
        drop(access);
        if row.write["kind"] != "create" {
            return self.follow_write(&row, acknowledged).await;
        }
        created.context(icloud::CHANGED)
    }

    pub(super) async fn follow_write(&self, row: &Pending, acknowledged: bool) -> Result<Value> {
        // Absence can settle the original write, but only an acknowledged
        // delete authorizes immediate removal of remote blocks by UID.
        if row.write["kind"] == "delete" && !acknowledged {
            let mut change = row.target().clone();
            change
                .as_object_mut()
                .context("Invalid delete")?
                .remove("uid");
            return self.follow_links(&change, None).await;
        }
        self.follow_links(row.target(), None).await
    }

    pub(super) async fn import_cloud(&self, source: &str, event: &Value, keep: bool) -> Result<()> {
        let session = self.cloud_for_write(source).await?;
        let uid = if keep {
            text(event, "uid").to_owned()
        } else {
            uuid::Uuid::new_v4().to_string()
        };
        ensure!(!uid.is_empty(), "Missing UID");
        let result = session.import(source, &uid, event, keep).await;
        self.after_write(source, result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cloud_snapshot_survives_restart_view_and_delta_without_losing_coverage() -> Result<()> {
        let root = tempfile::tempdir()?;
        let path = root.path().join("dav.db");
        let source = "icloud:fixture/home";
        let range = Range::parse("2026-03-01", "2026-05-01")?;
        let db = Store::open(&path)?;
        let mut report = icloud::Report {
            events: vec![],
            token: Some("one".into()),
            changed: None,
            unreadable: vec!["bad.ics".into()],
        };
        assert!(store_cloud(&db, source, range, &report, true, 100)?);
        drop(db);
        let db = Store::open(&path)?;
        let snapshot = CloudSnapshot::load(&db, source)?;
        assert_eq!(
            snapshot.warning(source).unwrap(),
            json!({"sourceId":source,"readWarning":true,"message":"MyCal could not read 1 event on this iCloud calendar. It may be out of date or missing."})
        );
        assert!(snapshot.fresh(100 + 21_599_999));
        assert!(!snapshot.fresh(100 + 21_600_000));
        assert_eq!(db.oldest(source, range)?, Some(100));
        report.token = None;
        report.unreadable.clear();
        let near = near_range("2026-03-29".parse()?)?;
        assert_eq!(near, Range::parse("2026-03-28", "2026-03-31")?);
        store_cloud(&db, source, near, &report, false, 200)?;
        assert_eq!(db.token(source, range)?.as_deref(), Some("one"));
        report.changed = Some(vec![]);
        report.token = Some("two".into());
        store_cloud(&db, source, range, &report, false, 300)?;
        assert_eq!(db.token(source, range)?.as_deref(), Some("two"));
        assert_eq!(db.oldest(source, range)?, Some(300));
        let snapshot = CloudSnapshot::load(&db, source)?;
        assert_eq!((snapshot.at, snapshot.unreadable), (100, 1));
        report.changed = None;
        report.token = None;
        assert!(store_cloud(&db, source, range, &report, true, 400)?);
        assert!(CloudSnapshot::load(&db, source)?.warning(source).is_none());
        assert!(db.token(source, range)?.is_none());
        Ok(())
    }
}
