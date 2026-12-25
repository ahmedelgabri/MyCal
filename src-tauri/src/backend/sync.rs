use super::*;
use cloud::Fetch;
use futures_util::{future::join_all, stream, StreamExt};
use tokio::sync::{Notify, OwnedRwLockReadGuard, RwLock};

const MINUTE: i64 = 60_000;
const FILL_AFTER: i64 = 6 * 60 * MINUTE;

#[derive(Clone, Copy, Default, Debug)]
struct Poll {
    next: i64,
    success: Option<i64>,
    failures: u32,
}

impl Poll {
    fn due(self, at: i64, watched: bool) -> bool {
        self.next <= at || (watched && self.success.is_some_and(|last| last + MINUTE <= at))
    }

    fn answered(self, at: i64, success: bool, disconnected: bool, hurried: bool) -> Self {
        let period = if hurried { 1000 } else { 5 * MINUTE };
        if success {
            return Self {
                next: at + period,
                success: Some(at),
                failures: 0,
            };
        }
        let failures = if disconnected {
            0
        } else {
            (self.failures + 1).min(3)
        };
        let wait = if disconnected {
            period.min(MINUTE)
        } else if hurried {
            1000
        } else {
            period << failures
        };
        Self {
            next: at + wait,
            success: None,
            failures,
        }
    }
}

type Order = HashMap<String, usize>;
type View = indexmap::IndexMap<String, Order>;

#[derive(Default)]
pub(super) struct Fetched {
    pub changed: bool,
    pub order: Order,
}

#[derive(Default)]
pub(super) struct Turns {
    // Each iCloud account is serial, including the cache commit. Google
    // calendars can be read concurrently. Disconnect waits only for its own
    // account. Never hold an account permit while acquiring the write queue.
    gates: Mutex<HashMap<String, Arc<RwLock<()>>>>,
    pub(super) retry: Notify,
    last_watched: AsyncMutex<Option<i64>>,
    filling: AtomicBool,
    polls: Mutex<HashMap<String, Poll>>,
    refreshed: Mutex<HashMap<String, i64>>,
    refreshing: Mutex<HashSet<(String, i64, i64)>>,
}

fn skip_focus(last: Option<i64>, at: i64) -> bool {
    last.is_some_and(|last| at - last < 30_000)
}

impl Backend {
    pub(super) fn account_gate(&self, source: &str) -> Arc<RwLock<()>> {
        self.gate(source.split('/').next().unwrap_or(source))
    }

    // Account removal takes the exclusive account permit. While holding
    // a shared one, Google lists and queued writes only contend on their
    // own calendar, through the cache commit or invalidation.
    pub(super) fn gate(&self, id: &str) -> Arc<RwLock<()>> {
        self.turns
            .gates
            .lock()
            .unwrap()
            .entry(id.into())
            .or_default()
            .clone()
    }

    pub(super) async fn read_account(&self, source: &str) -> OwnedRwLockReadGuard<()> {
        let gate = self.account_gate(source);
        if source.starts_with("icloud:") {
            // Every DAV caller takes the exclusive side, even for a read.
            gate.write_owned().await.downgrade()
        } else {
            gate.read_owned().await
        }
    }

    pub(super) fn start_sync(self: &Arc<Self>) {
        self.background(|this| async move {
            this.settle(true).await?;
            Ok(())
        });
        self.background(|this| async move {
            let mut beat =
                tokio::time::interval(Duration::from_secs(if this.hurried { 1 } else { 60 }));
            beat.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            beat.tick().await;
            while this.running.load(Ordering::Acquire) {
                beat.tick().await;
                if this.running.load(Ordering::Acquire) {
                    this.background(|this| async move { this.turn(false).await });
                }
            }
            Ok(())
        });
        self.background(|this| async move {
            while this.running.load(Ordering::Acquire) {
                sleep(Duration::from_secs(30 * 60)).await;
                if this.running.load(Ordering::Acquire) {
                    this.fill_store();
                }
            }
            Ok(())
        });
        self.background(|this| async move {
            let mut beat = tokio::time::interval(Duration::from_secs(30));
            beat.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            beat.tick().await;
            while this.running.load(Ordering::Acquire) {
                tokio::select! {
                    _ = beat.tick() => (),
                    _ = this.turns.retry.notified() => (),
                }
                if this.running.load(Ordering::Acquire) {
                    if let Err(e) = this.settle(false).await {
                        this.problem(&e.to_string());
                    }
                }
            }
            Ok(())
        });
    }

    pub(super) async fn turn(&self, focus: bool) -> Result<()> {
        let mut last = if focus {
            self.turns.last_watched.lock().await
        } else if let Ok(permit) = self.turns.last_watched.try_lock() {
            permit
        } else {
            return Ok(());
        };
        let at = now();
        if focus && skip_focus(*last, at) {
            return Ok(());
        }
        let watched = self
            .app
            .get_webview_window("main")
            .is_some_and(|w| w.is_focused().unwrap_or(false));
        if watched {
            *last = Some(at);
        }
        self.every_calendar(Fetch::Poll, watched).await?;
        self.follow(false).await
    }

    pub(super) fn fill_store(self: &Arc<Self>) {
        if self.turns.filling.swap(true, Ordering::AcqRel) {
            return;
        }
        self.background(|this| async move {
            let result = this.every_calendar(Fetch::Fill, false).await;
            this.turns.filling.store(false, Ordering::Release);
            result
        });
    }

    pub(super) fn after_connect(self: &Arc<Self>, reconnect: bool) {
        self.search_cache.invalidate_accounts();
        self.fill_store();
        if reconnect {
            self.background(|this| async move {
                this.flush_writes().await;
                this.every_calendar(Fetch::Poll, false).await
            });
        }
    }

    pub(super) async fn settle(&self, startup: bool) -> Result<()> {
        let changed = {
            let _guard = self.sync.lock().await;
            self.drain().await?
        };
        if changed {
            self.changed();
        }
        if changed || startup {
            self.follow(false).await?;
        }
        Ok(())
    }

    // Manual refresh, CLI --refresh and wake catch up; timers do not retry failed blocks.
    pub(super) async fn refresh(self: &Arc<Self>) -> Result<()> {
        self.fill_store();
        self.changed();
        let accounts = async {
            // Each provider commits under its own gate. Other calendars
            // need not wait for the pending queue to finish.
            let (_, refreshed) = tokio::join!(
                self.flush_writes(),
                self.every_calendar(Fetch::Manual, false)
            );
            refreshed?;
            self.follow(true).await
        };
        let (accounts, feeds) = tokio::join!(accounts, self.refresh_feeds(true));
        for result in [accounts, feeds] {
            if let Err(e) = result {
                self.problem(&e.to_string());
            }
        }
        Ok(())
    }

    pub(super) fn reset_cloud_poll(&self, account: &str) {
        self.turns
            .polls
            .lock()
            .unwrap()
            .retain(|id, _| !id.starts_with(&format!("{account}/")));
        self.turns
            .refreshed
            .lock()
            .unwrap()
            .retain(|id, _| !id.starts_with(&format!("{account}/")));
    }

    pub(super) fn invalidate_source(&self, source: &str) -> Result<()> {
        self.turns.polls.lock().unwrap().remove(source);
        self.turns.refreshed.lock().unwrap().remove(source);
        self.db().invalidate(source, source.starts_with("icloud:"))
    }

    // Keep source failures local to the view that asked. Only the account's
    // last answer contributes to the application-wide connection indicator.
    async fn fetch(
        &self,
        cal: &Value,
        range: Range,
        mode: Fetch,
        watched: bool,
    ) -> Result<Fetched> {
        let id = text(cal, "id");
        let result = if id.starts_with("icloud:") {
            let poll = matches!(mode, Fetch::Poll | Fetch::Manual);
            let last = self
                .turns
                .polls
                .lock()
                .unwrap()
                .get(id)
                .copied()
                .unwrap_or_default();
            if mode == Fetch::Poll && !last.due(now(), watched) {
                return Ok(Fetched::default());
            }
            let result = self.fetch_cloud(id, range, mode).await;
            self.check_cloud_access(id, &result);
            if poll {
                let disconnected = result.as_ref().is_err_and(|e| {
                    e.is::<reqwest::Error>()
                        || network::status(e) == Some(401)
                        || self
                            .revoked
                            .lock()
                            .unwrap()
                            .contains(id.split('/').next().unwrap_or_default())
                });
                self.turns.polls.lock().unwrap().insert(
                    id.into(),
                    last.answered(now(), result.is_ok(), disconnected, self.hurried),
                );
            }
            result.map(|changed| Fetched {
                changed,
                ..Default::default()
            })
        } else {
            let _calendar = self.gate(id).read_owned().await;
            let cursor = if matches!(mode, Fetch::Poll | Fetch::Manual) {
                let Some(cursor) = self.db().cursor(id)? else {
                    return Ok(Fetched::default());
                };
                Some(cursor)
            } else {
                None
            };
            self.fetch_google(cal, range, cursor, mode != Fetch::View)
                .await
        };
        self.result(id, result.as_ref().err());
        result
    }

    async fn every_calendar(&self, mode: Fetch, watched: bool) -> Result<()> {
        let at = now();
        let range = retained();
        // One CalDAV session per account. Google permits four in-flight
        // calendars; a slow calendar must not serialize the other accounts.
        let accounts = self.profile.accounts()?;
        let results = join_all(accounts.into_iter().map(|account| async move {
            let concurrency = if account.provider == "icloud" { 1 } else { 4 };
            let calendars = self.sources(&account.id)?;
            let answers = stream::iter(calendars)
                .map(|cal| async move {
                    let id = text(&cal, "id");
                    let _access = self.read_account(id).await;
                    if !self.active_source(id)? {
                        return Ok(false);
                    }
                    if mode == Fetch::Fill
                        && self
                            .db()
                            .oldest(id, range)?
                            .is_some_and(|last| at - last < FILL_AFTER)
                    {
                        return Ok(false);
                    }
                    Ok::<_, anyhow::Error>(
                        self.fetch(&cal, range, mode, watched)
                            .await
                            .is_ok_and(|f| f.changed),
                    )
                })
                .buffer_unordered(concurrency)
                .collect::<Vec<_>>()
                .await;
            Ok::<_, anyhow::Error>(
                answers
                    .into_iter()
                    .collect::<Result<Vec<_>>>()?
                    .contains(&true),
            )
        }))
        .await;
        if results
            .into_iter()
            .collect::<Result<Vec<_>>>()?
            .contains(&true)
        {
            self.changed();
        }
        Ok(())
    }

    pub(super) async fn reread(&self, source: &str, range: Range) -> Result<Order> {
        let _access = self.read_account(source).await;
        let account = source.split_once('/').context("Missing account")?.0;
        let cal = self
            .sources(account)?
            .into_iter()
            .find(|c| c["id"] == source)
            .context("Unknown calendar")?;
        let fetched = self.fetch(&cal, range, Fetch::View, false).await?;
        if fetched.changed {
            self.changed();
        }
        Ok(fetched.order)
    }

    async fn revalidate(&self, cal: &Value, range: Range) -> Result<()> {
        let id = text(cal, "id");
        let _access = self.read_account(id).await;
        if !self.active_source(id)? {
            return Ok(());
        }
        let covered = self
            .db()
            .cursor(id)?
            .is_some_and(|(span, _)| span.start <= range.start && span.end >= range.end);
        let mode = if covered && (!id.starts_with("icloud:") || cal["syncCollection"] == true) {
            Fetch::Poll
        } else {
            Fetch::View
        };
        let target = if mode == Fetch::Poll {
            retained()
        } else {
            range
        };
        let changed = self.fetch(cal, target, mode, true).await?.changed;
        self.turns
            .refreshed
            .lock()
            .unwrap()
            .insert(id.into(), now());
        if changed {
            self.changed();
        }
        Ok(())
    }

    fn active_source(&self, id: &str) -> Result<bool> {
        let (account, _) = id.split_once('/').context("Missing account")?;
        Ok(self.sources(account)?.iter().any(|c| c["id"] == id))
    }

    // Some(error) means the source contributed no rows at all. A warning
    // about an unreadable DAV resource is separate and keeps readable rows.
    async fn view_calendar(
        self: &Arc<Self>,
        cal: &Value,
        range: Range,
    ) -> Result<(Order, Option<Value>)> {
        let id = text(cal, "id");
        let held = self.db().oldest(id, range)?;
        if let Some(at) = held {
            let refreshed = self
                .turns
                .refreshed
                .lock()
                .unwrap()
                .get(id)
                .copied()
                .unwrap_or(0);
            let key = (id.to_owned(), range.start, range.end);
            if (self.hurried || now() - at.max(refreshed) >= 20_000)
                && self.turns.refreshing.lock().unwrap().insert(key.clone())
            {
                let calendar = cal.clone();
                self.background(move |this| async move {
                    let _ = this.revalidate(&calendar, range).await;
                    this.turns.refreshing.lock().unwrap().remove(&key);
                    Ok(())
                });
            }
        } else {
            let _access = self.read_account(id).await;
            let missing = self.db().oldest(id, range)?.is_none();
            if missing && self.active_source(id)? {
                match self.fetch(cal, range, Fetch::View, false).await {
                    Ok(fetched) => return Ok((fetched.order, None)),
                    Err(e) if !self.db().partially_held(id, range)? => {
                        return Ok((
                            Order::new(),
                            Some(json!({"sourceId":id,"message":e.to_string()})),
                        ));
                    }
                    Err(_) => (),
                }
            }
        }
        Ok((Order::new(), None))
    }

    pub(super) async fn view(self: &Arc<Self>, range: Range) -> Result<(View, Vec<Value>)> {
        let mut calendars = Vec::new();
        for account in self.profile.accounts()? {
            calendars.extend(self.sources(&account.id)?);
        }
        // Like settleEach, run independent requests together but consume
        // their results in the calendar list's order, not completion order.
        let answers = join_all(calendars.iter().map(|cal| self.view_calendar(cal, range))).await;
        let mut included = View::new();
        let mut errors = Vec::new();
        for (cal, answer) in calendars.iter().zip(answers) {
            let id = text(cal, "id");
            let (order, error) = answer?;
            if let Some(error) = error {
                errors.push(error);
            } else {
                included.insert(id.to_owned(), order);
            }
            if id.starts_with("icloud:") {
                if let Some(warning) = self.cloud_warning(id)? {
                    errors.push(warning);
                }
            }
        }
        Ok((included, errors))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn focus_waits_thirty_seconds_and_only_shortens_successful_polls() {
        assert!(!skip_focus(None, 0));
        assert!(skip_focus(Some(1), 30_000));
        assert!(!skip_focus(Some(1), 30_001));
        let p = Poll::default().answered(0, true, false, false);
        assert!(!p.due(59_999, true));
        assert!(p.due(60_000, true));
        assert!(!p.due(299_999, false));
        assert!(p.due(300_000, false));
        let mut p = p;
        for wait in [10, 20, 40, 40] {
            p = p.answered(0, false, false, false);
            assert!(!p.due(wait * MINUTE - 1, true));
            assert!(p.due(wait * MINUTE, false));
        }
        let p = p.answered(0, false, true, false);
        assert_eq!(p.failures, 0);
        assert_eq!(p.next, MINUTE);
        assert_eq!(p.answered(0, false, false, true).next, 1000);
    }
}
