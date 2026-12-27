mod accounts;
mod agenda;
mod blocks;
mod cloud;
mod desktop;
mod feeds;
mod requests;
mod search;
mod sync;
mod updates;

pub use search::rank;

use crate::{
    commands::{self, Request},
    eventkit::Helper,
    google::{self, Google},
    items, list, network,
    profile::{Account, Client, Profile},
    queue::{self, Pending},
    store::{Snapshot, Store},
    text, time, Range,
};
use accounts::account_of;
use anyhow::{ensure, Context, Result};
use chrono::{Datelike, Local, Months, Utc};
use futures_util::future::BoxFuture;
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    env, fs,
    os::unix::fs::MetadataExt,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex, MutexGuard,
    },
    time::Duration,
};
use tokio::{
    runtime,
    sync::{oneshot, Mutex as AsyncMutex},
    time::sleep,
};

fn now() -> i64 {
    Utc::now().timestamp_millis()
}
fn retained() -> Range {
    let month = Local::now().date_naive().with_day(1).unwrap();
    Range::parse(
        &(month - Months::new(3)).to_string(),
        &(month + Months::new(13)).to_string(),
    )
    .unwrap()
}

// Keep the same error envelopes as the Electron bridge. Missing optional
// fields are omitted, not encoded as null.
#[derive(Debug)]
struct Failure {
    tag: &'static str,
    message: String,
    file: Option<String>,
    id: Option<String>,
}
impl std::fmt::Display for Failure {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}
impl std::error::Error for Failure {}

fn typed_failure(error: &anyhow::Error) -> Option<Value> {
    let error = error.downcast_ref::<Failure>()?;
    let mut fields = json!({"message":error.message});
    if let Some(name) = &error.file {
        fields["file"] = json!(name);
    }
    if let Some(id) = &error.id {
        fields["id"] = json!(id);
    }
    Some(json!({"ok":false,"error":{"tag":error.tag,"fields":fields}}))
}
fn failed(tag: &'static str, message: impl ToString) -> anyhow::Error {
    Failure {
        tag,
        message: message.to_string(),
        file: None,
        id: None,
    }
    .into()
}
fn invalid(message: impl ToString) -> anyhow::Error {
    failed("InvalidInput", message)
}
fn unsupported(message: &str) -> anyhow::Error {
    failed("NotSupported", message)
}
fn unknown(id: &str, message: impl ToString) -> anyhow::Error {
    Failure {
        tag: "UnknownAccount",
        message: message.to_string(),
        file: None,
        id: Some(id.into()),
    }
    .into()
}

pub fn failure(name: &str, error: anyhow::Error) -> Value {
    if let Some(reply) = typed_failure(&error) {
        return reply;
    }
    if let Some(helper) = error.downcast_ref::<crate::eventkit::HelperError>() {
        return json!({"ok":false,"error":{"tag":if helper.timed_out {"HelperTimedOut"} else {"HelperFailed"},"fields":{"message":error.to_string(),"command":helper.command}}});
    }
    let status = network::status(&error);
    let tag = if error.is::<crate::profile::CredentialFailure>() {
        "KeychainFailed"
    } else if error.is::<rusqlite::Error>() {
        "StoreFailed"
    } else if status.is_some() {
        "ApiError"
    } else if error.is::<reqwest::Error>() {
        "Offline"
    } else {
        match name {
            "addAccount" | "reconnectAccount" | "connectICloud" => "SignInFailed",
            "setAutomaticUpdates" => "StoreFailed",
            "blockEvent" | "removeBlock" | "answerHeldBlocks" => "BlockFailed",
            "copyDebugInfo"
            | "copyText"
            | "openMacPrivacySettings"
            | "openLocationPrivacySettings"
            | "openNotificationSettings"
            | "commandLine"
            | "installCommandLine"
            | "removeCommandLine"
            | "checkForUpdate" => "DesktopFailed",
            _ => "Error",
        }
    };
    let mut fields = json!({"message":error.to_string()});
    if let Some(code) = status {
        fields["status"] = json!(code);
    }
    json!({"ok":false,"error":{"tag":tag,"fields":fields}})
}

/// The app around the calendar: its window, menu bar and updates.
pub trait Host: Send + Sync + 'static {
    /// The version of the app.
    fn version(&self) -> &'static str;
    /// The framework and its version, for the debug info.
    fn framework(&self) -> (&'static str, &'static str);
    fn opens_at_login(&self) -> bool;
    /// Sends a message to the window.
    fn emit(&self, message: &Value);
    /// Asks macOS for something. A message with an `id` is answered with a `reply` event.
    fn native(&self, message: Value);
    fn show(&self);
    /// Whether the person works in the window now.
    fn focused(&self) -> bool;
    fn quit(&self);
    /// Opens a web, mail or System Settings link.
    fn open(&self, url: &url::Url) -> bool;
    fn updates_enabled(&self) -> bool;
    /// The version that waits for a restart.
    fn update_ready(&self) -> Option<String>;
    fn download_update(&self) -> BoxFuture<'static, Result<Option<String>>>;
    fn restart_to_update(&self);
}

type Answer = std::result::Result<Value, String>;

pub struct Backend {
    host: Arc<dyn Host>,
    runtime: runtime::Handle,
    pending: Mutex<HashMap<u64, oneshot::Sender<Answer>>>,
    next_id: AtomicU64,
    flushing: AtomicBool,
    testing: bool,
    /// Tests cannot wait for the real timers. A measurement needs them.
    hurried: bool,
    profile: Arc<Profile>,
    socket_inode: std::sync::OnceLock<u64>,
    store: Mutex<Store>,
    google: Google,
    clouds: Mutex<HashMap<String, Arc<crate::icloud::Session>>>,
    revoked: Mutex<HashSet<String>>,
    // Links that need no block tag, for this launch. An unknown answer never gets in.
    settled_links: Mutex<HashSet<String>>,
    mac: Helper,
    // Lock order: queue, block pass, link edits, account, calendar.
    // A block pass never needs the queue, nor a new event the block pass.
    sync: AsyncMutex<()>,
    block_pass: AsyncMutex<()>,
    // EventKit edits must update blocks.json even while a remote write is stalled.
    link_edits: AsyncMutex<()>,
    feed_refresh: AsyncMutex<()>,
    feed_headers: Mutex<HashMap<String, reqwest::header::HeaderMap>>,
    state: Mutex<Value>,
    answers: Mutex<accounts::Answers>,
    feed_errors: Mutex<HashMap<String, String>>,
    people: Mutex<Vec<Value>>,
    opened: Mutex<Value>,
    selected: Mutex<Value>,
    agenda: agenda::Agenda,
    file: Mutex<Value>,
    watching: AtomicBool,
    asked_contacts: AtomicBool,
    login: AtomicBool,
    running: AtomicBool,
    automatic: Mutex<Option<bool>>,
    checking: updates::Checks,
    problems: Mutex<desktop::ProblemLog>,
    feed_cache: feeds::Cache,
    feed_timer: tokio::sync::Notify,
    search_cache: search::SearchCache,
    command_calendars: Mutex<Vec<Value>>,
    turns: sync::Turns,
}

impl Backend {
    pub fn new(
        host: Arc<dyn Host>,
        runtime: runtime::Handle,
        root: PathBuf,
        testing: bool,
    ) -> Result<Self> {
        let profile = Arc::new(Profile::new(root, testing)?);
        let store = Store::open(&profile.root.join("events.db"))?;
        profile.recover_removal(&store)?;
        let automatic = store.setting("automatic-updates")?.map(|s| s == "true");
        let fixture = if testing {
            Some(env::var("MYCAL_E2E_GOOGLE_URL")?)
        } else {
            None
        };
        let builtin = if testing {
            (env::var("MYCAL_E2E_GOOGLE_CLIENT").as_deref() != Ok("none")).then(|| Client {
                id: "mycal-e2e".into(),
                secret: "mycal-e2e".into(),
            })
        } else {
            option_env!("MAIN_VITE_GOOGLE_CLIENT_ID")
                .zip(option_env!("MAIN_VITE_GOOGLE_CLIENT_SECRET"))
                .filter(|(id, secret)| !id.is_empty() && !secret.is_empty())
                .map(|(id, secret)| Client {
                    id: id.into(),
                    secret: secret.into(),
                })
        };
        let google = Google::new(profile.clone(), builtin, fixture)?;
        let helper = if testing {
            PathBuf::from(env::var("MYCAL_E2E_HELPER")?)
        } else {
            env::current_exe()?.with_file_name("eventkit-helper")
        };
        ensure!(helper.is_absolute(), "Expected an absolute helper path");
        let people = search::load_people(&store)?;
        let calendars = profile
            .read("calendars.json")
            .unwrap_or_else(|_| {
                eprintln!("Cannot read calendars.json");
                None
            })
            .unwrap_or_default();
        let login = !testing && !cfg!(debug_assertions) && host.opens_at_login();
        Ok(Self {
            host,
            runtime,
            pending: Mutex::default(),
            next_id: AtomicU64::new(1),
            flushing: AtomicBool::new(false),
            testing,
            hurried: testing && std::env::var_os("MYCAL_E2E_PROBE").is_none(),
            profile,
            store: Mutex::new(store),
            socket_inode: std::sync::OnceLock::new(),
            google,
            clouds: Mutex::default(),
            revoked: Mutex::default(),
            settled_links: Mutex::default(),
            mac: Helper::new(helper),
            sync: AsyncMutex::default(),
            block_pass: AsyncMutex::default(),
            link_edits: AsyncMutex::default(),
            feed_refresh: AsyncMutex::default(),
            feed_headers: Mutex::default(),
            state: Mutex::new(json!({"state":"ok","lastSuccess":null,"message":""})),
            answers: Mutex::default(),
            feed_errors: Mutex::default(),
            people: Mutex::new(people),
            opened: Mutex::default(),
            selected: Mutex::default(),
            agenda: agenda::Agenda::default(),
            file: Mutex::default(),
            watching: AtomicBool::new(false),
            asked_contacts: AtomicBool::new(false),
            login: AtomicBool::new(login),
            running: AtomicBool::new(true),
            automatic: Mutex::new(automatic),
            checking: Default::default(),
            problems: Default::default(),
            feed_cache: Default::default(),
            feed_timer: Default::default(),
            search_cache: Default::default(),
            command_calendars: Mutex::new(calendars),
            turns: Default::default(),
        })
    }

    fn db(&self) -> MutexGuard<'_, Store> {
        self.store.lock().unwrap()
    }

    fn notify(&self, channel: &str, value: Value) {
        if matches!(
            channel,
            "accounts:changed" | "events:changed" | "feeds:changed"
        ) {
            self.search_cache.invalidate_events();
        }
        // The last renderer call can enqueue a write while the window is closing.
        if self.flushing.load(Ordering::Acquire) {
            return;
        }
        self.host.emit(&json!({"channel":channel,"value":value}));
    }
    fn changed(&self) {
        self.agenda.redraw.notify_one();
        self.notify("events:changed", Value::Null)
    }

    fn background<F, Fut>(self: &Arc<Self>, run: F)
    where
        F: FnOnce(Arc<Self>) -> Fut + Send + 'static,
        Fut: std::future::Future<Output = Result<()>> + Send + 'static,
    {
        let this = self.clone();
        self.runtime.spawn(async move {
            if let Err(e) = run(this.clone()).await {
                this.problem(&e.to_string());
            }
        });
    }

    pub fn start(self: &Arc<Self>, launch: crate::launch::Launch) {
        // Seed both handovers before starting the CLI listener or the renderer.
        *self.opened.lock().unwrap() = json!(launch.link);
        *self.file.lock().unwrap() = json!(launch.file);
        let backend = Arc::downgrade(self);
        self.google.on_expired(move || {
            if let Some(this) = backend.upgrade() {
                this.notify("accounts:changed", Value::Null);
            }
        });
        self.background(Self::agenda_loop);
        self.background(|this| async move {
            while this.running.load(Ordering::Acquire) {
                if let Err(error) = this.refresh_contacts().await {
                    this.problem(&error.to_string());
                }
                sleep(Duration::from_secs(if this.hurried { 1 } else { 3600 })).await;
            }
            Ok(())
        });
        self.background(|this| async move {
            while this.running.load(Ordering::Acquire) {
                if let Err(e) = this.refresh_feeds(true).await {
                    this.problem(&e.to_string());
                }
                loop {
                    tokio::select! {
                        _=sleep(Duration::from_secs(this.feed_minutes()? as u64*60))=>break,
                        _=this.feed_timer.notified()=>{}
                    }
                }
            }
            Ok(())
        });
        self.background(|this| async move {
            let socket = this.profile.root.join(crate::SOCKET);
            let listener = commands::bind(&socket)?;
            let _ = this.socket_inode.set(socket.symlink_metadata()?.ino());
            this.host.native(json!({"op":"ready"}));
            commands::listen(listener, move |request| {
                let host = this.clone();
                async move { host.command(request).await }
            })
            .await
        });
        self.background(|this| async move {
            if this.mac.calendars(false).await?["access"] == "granted" {
                this.watch()
            }
            Ok(())
        });
        self.background(|this| async move {
            while this.running.load(Ordering::Acquire) {
                if *this.automatic.lock().unwrap() == Some(true) {
                    let _ = this.check_updates().await;
                }
                sleep(Duration::from_secs(86400)).await;
            }
            Ok(())
        });
        self.start_sync();
    }

    fn watch(self: &Arc<Self>) {
        if self.watching.swap(true, Ordering::AcqRel) {
            return;
        }
        self.background(|this| async move {
            let result = this
                .mac
                .watch(
                    || {
                        this.notify("mac:changed", Value::Null);
                        this.changed()
                    },
                    |message| this.problem(message),
                )
                .await;
            this.watching.store(false, Ordering::Release);
            result
        });
    }

    /// Starts to quit: the window hears nothing more. False when it had started already.
    pub fn start_flushing(&self) -> bool {
        !self.flushing.swap(true, Ordering::SeqCst)
    }
    pub fn flushing(&self) -> bool {
        self.flushing.load(Ordering::SeqCst)
    }

    fn reply(&self, message: &Value) {
        let waiting = message["id"]
            .as_u64()
            .and_then(|id| self.pending.lock().unwrap().remove(&id));
        if let Some(reply) = waiting {
            let _ = reply.send(match message["error"].as_str() {
                Some(error) => Err(error.to_owned()),
                None => Ok(message["value"].clone()),
            });
        }
    }

    pub fn stop(&self) {
        self.pending.lock().unwrap().clear();
        self.running.store(false, Ordering::Release);
        self.agenda.redraw.notify_one();
        let socket = self.profile.root.join(crate::SOCKET);
        use std::os::unix::fs::FileTypeExt;
        if socket
            .symlink_metadata()
            .is_ok_and(|m| m.file_type().is_socket() && self.socket_inode.get() == Some(&m.ino()))
        {
            let _ = fs::remove_file(socket);
        }
        let _ = self.db().flush();
    }

    fn open(&self, link: Value) {
        if !link.as_str().is_some_and(|s| {
            s.split_once(':')
                .is_some_and(|(scheme, _)| scheme.eq_ignore_ascii_case(crate::COMMAND))
        }) {
            return;
        }
        *self.opened.lock().unwrap() = link;
        self.host.show();
        self.notify("notifications:show-event", Value::Null);
    }

    pub fn event(self: &Arc<Self>, message: Value) {
        let value = &message["value"];
        match text(&message, "event") {
            "reply" => self.reply(&message),
            "login" => self.login.store(*value == true, Ordering::Release),
            "link" => self.open(value.clone()),
            "file" => {
                *self.file.lock().unwrap() = value.clone();
                self.host.show();
                self.notify("import:file-opened", Value::Null)
            }
            "selected" => self.choose_event(value),
            "notice" => self.clicked(&message),
            "focus" => self.background(|this| async move { this.turn(true).await }),
            "resume" => {
                self.agenda.redraw.notify_one();
                self.background(|this| async move { this.refresh().await })
            }
            "zone" => self.background(|this| async move {
                this.mac.clear().await;
                this.changed();
                Ok(())
            }),
            "debug" => self.background(|this| async move { this.debug().await }),
            "report" => {
                let _ = self.browse("https://github.com/ahmedelgabri/MyCal/issues/new/choose");
            }
            "restart" => self.restart(),
            _ => (),
        }
    }

    fn set_calendars(&self, next: &[Value]) {
        let mut current = self.command_calendars.lock().unwrap();
        if *current == next {
            return;
        }
        *current = next.to_vec();
        if let Err(e) = self.profile.save("calendars.json", &*current) {
            self.problem(&e.to_string());
        }
        self.agenda.redraw.notify_one();
    }
    fn feed_minutes(&self) -> Result<i64> {
        Ok(self
            .db()
            .setting("feed-refresh-minutes")?
            .and_then(|v| v.parse().ok())
            .filter(|n| (1..=1440).contains(n))
            .unwrap_or(15))
    }
    async fn command(self: &Arc<Self>, request: Request) -> Result<Value> {
        let saved = self.command_calendars.lock().unwrap().clone();
        let mut result = match request {
            Request::Open { link } => {
                ensure!(commands::valid_link(&link), "Invalid event link.");
                self.open(json!(link));
                json!({"ok":true,"opened":true})
            }
            Request::Calendars => commands::calendars(&saved),
            Request::Events {
                from,
                to,
                refresh,
                filter,
            } => {
                filter.validate(&saved)?;
                let range = Range::parse(&from, &to).map_err(|_| {
                    anyhow::anyhow!("The range is not two times, the first before the second.")
                })?;
                if refresh {
                    self.refresh().await?
                }
                filter.events(self.held(Some(range)).await?, &saved, None, &[])?
            }
            Request::Next { refresh, filter } => {
                filter.validate(&saved)?;
                if refresh {
                    self.refresh().await?
                }
                let prefs = self.agenda_preferences("menu-bar.json");
                filter.events(
                    self.held(Some(commands::today()?)).await?,
                    &saved,
                    Some(now()),
                    items(&prefs["hidden"]),
                )?
            }
        };
        if let Some(version) = self.host.update_ready() {
            result["updateVersion"] = json!(version)
        }
        Ok(result)
    }
}
