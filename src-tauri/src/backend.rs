mod accounts;
mod agenda;
mod blocks;
mod cloud;
mod desktop;
mod feeds;
mod requests;
mod search;

use crate::{emit, external, native, show, updates, Service};
use anyhow::{ensure, Context, Result};
use chrono::{Datelike, Local, Months, Utc};
use mycal::{
    commands::{self, Request},
    eventkit::Helper,
    google::{self, Google},
    items, network,
    profile::{Client, Profile},
    queue::Pending,
    store::{Snapshot, Store},
    text, time, Range,
};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    env, fs,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, MutexGuard,
    },
    time::Duration,
};
use tauri::{AppHandle, Manager};
use tokio::{sync::Mutex as AsyncMutex, time::sleep};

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

pub fn failure(name: &str, error: anyhow::Error) -> Value {
    let status = network::status(&error);
    let tag = if status.is_some() {
        "ApiError"
    } else if error.is::<reqwest::Error>() {
        "Offline"
    } else {
        match name {
            "addAccount" | "reconnectAccount" => "SignInFailed",
            "setAutomaticUpdates" => "StoreFailed",
            "checkForUpdate" => "DesktopFailed",
            _ => "Error",
        }
    };
    json!({"ok":false,"error":{"tag":tag,"fields":{"message":error.to_string(),"status":status}}})
}

pub struct Backend {
    pub app: AppHandle,
    testing: bool,
    profile: Arc<Profile>,
    store: Mutex<Store>,
    google: Google,
    clouds: Mutex<HashMap<String, Arc<mycal::icloud::Session>>>,
    revoked: Mutex<HashSet<String>>,
    mac: Helper,
    sync: AsyncMutex<()>,
    drain: AsyncMutex<()>,
    feed_refresh: AsyncMutex<()>,
    feed_headers: Mutex<HashMap<String, reqwest::header::HeaderMap>>,
    state: Mutex<Value>,
    errors: Mutex<HashMap<String, String>>,
    people: Mutex<Vec<Value>>,
    opened: Mutex<Value>,
    selected: Mutex<Value>,
    agenda: agenda::Agenda,
    file: Mutex<Value>,
    watching: AtomicBool,
    login: AtomicBool,
    running: AtomicBool,
    automatic: Mutex<Option<bool>>,
    checking: AsyncMutex<()>,
}

impl Backend {
    pub fn new(app: AppHandle, testing: bool) -> Result<Self> {
        let root = if testing {
            PathBuf::from(env::var("MYCAL_E2E_USER_DATA")?)
        } else {
            app.path().app_data_dir()?
        };
        let profile = Arc::new(Profile::new(root, testing)?);
        let store = Store::open(&profile.root.join("events.db"))?;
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
        let mut people: Vec<Value> =
            serde_json::from_str(&store.setting("people")?.unwrap_or_else(|| "[]".into()))?;
        for p in &mut people {
            p["saved"] = json!(true)
        }
        Ok(Self {
            app,
            testing,
            profile,
            store: Mutex::new(store),
            google,
            clouds: Mutex::default(),
            revoked: Mutex::default(),
            mac: Helper::new(helper),
            sync: AsyncMutex::default(),
            drain: AsyncMutex::default(),
            feed_refresh: AsyncMutex::default(),
            feed_headers: Mutex::default(),
            state: Mutex::new(json!({"state":"ok","lastSuccess":null,"message":""})),
            errors: Mutex::default(),
            people: Mutex::new(people),
            opened: Mutex::default(),
            selected: Mutex::default(),
            agenda: agenda::Agenda::default(),
            file: Mutex::default(),
            watching: AtomicBool::new(false),
            login: AtomicBool::new(
                !testing && !cfg!(debug_assertions) && unsafe { crate::calendar_login() },
            ),
            running: AtomicBool::new(true),
            automatic: Mutex::new(automatic),
            checking: AsyncMutex::default(),
        })
    }

    fn db(&self) -> MutexGuard<'_, Store> {
        self.store.lock().unwrap()
    }

    fn notify(&self, channel: &str, value: Value) {
        // The last renderer call can enqueue a write while the window is closing.
        if self.app.state::<Service>().flushing.load(Ordering::Acquire) {
            return;
        }
        let _ = emit(&self.app, &json!({"channel":channel,"value":value}));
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
        tauri::async_runtime::spawn(async move {
            if let Err(e) = run(this.clone()).await {
                this.problem(&e.to_string());
            }
        });
    }

    pub fn start(self: &Arc<Self>) {
        self.background(Self::agenda_loop);
        self.background(|this| async move {
            while this.running.load(Ordering::Acquire) {
                if let Err(error) = this.refresh_contacts().await {
                    this.problem(&error.to_string());
                }
                sleep(Duration::from_secs(if this.testing { 1 } else { 3600 })).await;
            }
            Ok(())
        });
        self.background(|this| async move {
            while this.running.load(Ordering::Acquire) {
                this.refresh_feeds(false).await?;
                sleep(Duration::from_secs(60)).await;
            }
            Ok(())
        });
        self.background(|this| async move {
            let listener = commands::bind(&this.profile.root.join("mycal-next.sock"))?;
            native(&this.app, json!({"op":"ready"}));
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
        self.background(|this| async move {
            loop {
                if !this.running.load(Ordering::Acquire) {
                    break;
                }
                if let Err(e) = this.refresh().await {
                    this.problem(&e.to_string())
                }
                sleep(Duration::from_secs(if this.testing { 1 } else { 60 })).await;
            }
            Ok(())
        });
    }

    fn watch(self: &Arc<Self>) {
        if self.watching.swap(true, Ordering::AcqRel) {
            return;
        }
        self.background(|this| async move {
            let result = this
                .mac
                .watch(|| {
                    this.notify("mac:changed", Value::Null);
                    this.changed()
                })
                .await;
            this.watching.store(false, Ordering::Release);
            result
        });
    }

    pub fn stop(&self) {
        self.running.store(false, Ordering::Release);
        let _ = self.db().0.execute_batch("PRAGMA wal_checkpoint(PASSIVE)");
    }

    fn open(&self, link: Value) {
        if !commands::valid_link(link.as_str().unwrap_or_default()) {
            return;
        }
        *self.opened.lock().unwrap() = link;
        show(&self.app);
        self.notify("notifications:show-event", Value::Null);
    }

    pub fn event(self: &Arc<Self>, message: Value) {
        let value = &message["value"];
        match text(&message, "event") {
            "login" => self.login.store(*value == true, Ordering::Release),
            "link" => self.open(value.clone()),
            "file" => {
                *self.file.lock().unwrap() = value.clone();
                show(&self.app);
                self.notify("import:file-opened", Value::Null)
            }
            "selected" => self.choose_event(value),
            "notice" => self.clicked(&message),
            "resume" | "focus" => {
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

    async fn command(&self, request: Request) -> Result<Value> {
        let saved: Vec<Value> = self.profile.read("calendars.json")?.unwrap_or_default();
        let mut result = match request {
            Request::Open { link } => {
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
                let range = Range::parse(&from, &to)?;
                if refresh {
                    self.refresh().await?
                }
                filter.events(self.held(Some(range)).await?, &saved, None, &[])?
            }
            Request::Next { refresh, filter } => {
                if refresh {
                    self.refresh().await?
                }
                let prefs: Value = self.profile.read("menu-bar.json")?.unwrap_or_default();
                filter.events(
                    self.held(Some(commands::today()?)).await?,
                    &saved,
                    Some(now()),
                    items(&prefs["hidden"]),
                )?
            }
        };
        if let Some(version) = updates::version(&self.app) {
            result["updateVersion"] = json!(version)
        }
        Ok(result)
    }
}
