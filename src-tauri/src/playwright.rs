//! Playwright can drive WebKit, but not a macOS WKWebView. Use private pipes instead
//! of the webview's IPC for those tests. The packaged WKWebView suite uses neither.
use super::{calendar, event, menu, AppHandle, Manager, Value};
use serde::Deserialize;
use serde_json::json;
use std::io;

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "lowercase")]
enum Input {
    Request {
        id: u64,
        name: String,
        args: Vec<Value>,
        missing: Vec<usize>,
    },
    Menu {
        id: String,
    },
    Flushed,
    Quit,
}

pub fn start(app: AppHandle) {
    std::thread::spawn(move || {
        for line in io::stdin().lines().map_while(Result::ok) {
            match serde_json::from_str::<Input>(&line).expect("test command") {
                Input::Request {
                    id,
                    name,
                    args,
                    missing,
                } => {
                    let handle = app.clone();
                    tauri::async_runtime::spawn(async move {
                        let answer = calendar(handle.state(), name, args, missing).await;
                        println!("{}", json!({"id":id,"answer":answer}));
                    });
                }
                Input::Menu { id } => menu::handle(&app, &id),
                Input::Flushed => event(&app, "flushed"),
                Input::Quit => event(&app, "quit"),
            }
        }
        event(&app, "quit");
    });
}

pub fn update_feed() -> Option<String> {
    if std::env::var("MYCAL_E2E_UPDATES").as_deref() != Ok("1") {
        return None;
    }
    let base = std::env::var("MYCAL_E2E_GOOGLE_URL").ok()?;
    let url = tauri::Url::parse(&base).ok()?;
    (url.host_str() == Some("127.0.0.1")).then(|| format!("{base}/tauri.json"))
}
