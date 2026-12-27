pub mod backend;
pub mod blocks;
pub mod cli;
pub mod commands;
pub mod eventkit;
pub mod google;
pub mod icloud;
pub mod ics;
pub mod import;
pub mod launch;
pub mod native;
pub mod network;
pub mod profile;
pub mod queue;
pub mod repeat;
pub mod secrets;
pub mod store;

use anyhow::{ensure, Context, Result};
use chrono::{DateTime, SecondsFormat, Utc};
use serde_json::Value;
use sha2::{Digest, Sha256};

#[cfg(not(feature = "rune"))]
mod identity {
    pub const NAME: &str = "MyCal Next";
    /// The shell command, as COMMAND in src/shared/channel.ts.
    pub const COMMAND: &str = "mycal-next";
    /// Of the links to an event.
    pub const SCHEME: &str = COMMAND;
    pub const BUNDLE_ID: &str = "com.ahmedelgabri.mycal-next";
    pub const SOCKET: &str = "mycal-next.sock";
}
#[cfg(feature = "rune")]
mod identity {
    pub const NAME: &str = "MyCal Rune";
    pub const COMMAND: &str = "mycal";
    /// macOS opens a `mycal:` link with MyCal, which can be installed too.
    pub const SCHEME: &str = "mycal-rune";
    pub const BUNDLE_ID: &str = "com.ahmedelgabri.mycal-rune";
    pub const SOCKET: &str = "mycal-rune.sock";
}
pub use identity::*;

pub fn text<'a>(object: &'a Value, key: &str) -> &'a str {
    object[key].as_str().unwrap_or_default()
}

pub fn items(value: &Value) -> &[Value] {
    value.as_array().map(Vec::as_slice).unwrap_or_default()
}

pub fn list(value: &Value, check: fn(&Value) -> bool) -> bool {
    value.as_array().is_some_and(|rows| rows.iter().all(check))
}

pub fn is_reply(value: &Value) -> bool {
    matches!(
        value.as_str(),
        Some("pending" | "accepted" | "declined" | "maybe")
    )
}

pub fn digest(value: &str) -> String {
    use std::fmt::Write;
    let mut hex = String::with_capacity(32);
    for byte in &Sha256::digest(value.as_bytes())[..16] {
        write!(hex, "{byte:02x}").unwrap();
    }
    hex
}

pub fn time(value: &str) -> Result<i64> {
    if value.len() == 10 {
        return commands::midnight(value.parse()?)
            .map(|at| at.timestamp_millis())
            .context("Invalid local day");
    }
    Ok(DateTime::parse_from_rfc3339(value)?.timestamp_millis())
}

pub fn iso(ms: i64) -> Result<String> {
    Ok(DateTime::<Utc>::from_timestamp_millis(ms)
        .ok_or_else(|| anyhow::anyhow!("Invalid time"))?
        .to_rfc3339_opts(SecondsFormat::Millis, true))
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Range {
    pub start: i64,
    pub end: i64,
}
impl Range {
    pub fn parse(from: &str, to: &str) -> Result<Self> {
        let range = Self {
            start: time(from)?,
            end: time(to)?,
        };
        ensure!(
            range.end > range.start,
            "The range is not two times, the first before the second."
        );
        Ok(range)
    }
    pub fn covers(self, other: Self) -> bool {
        self.start <= other.start && self.end >= other.end
    }
    pub fn overlaps(self, event: &Value) -> bool {
        time(text(event, "start")).is_ok_and(|at| at < self.end)
            && time(text(event, "end")).is_ok_and(|at| at > self.start)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // Only a signed release would show the difference: its first start would lose all sign-ins.
    #[test]
    fn the_key_helper_trusts_the_id_that_the_app_is_built_with() {
        #[cfg(not(feature = "rune"))]
        {
            let config: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
            assert_eq!(config["identifier"], BUNDLE_ID);
        }
        #[cfg(feature = "rune")]
        assert!(include_str!("../../experiments/rune/Info.plist")
            .contains(&format!("<string>{BUNDLE_ID}</string>")));
        assert!(include_str!("../../native/profile-key/main.m")
            .contains(&format!("identifier \\\"{BUNDLE_ID}\\\"")));
    }
}
