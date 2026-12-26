pub mod blocks;
pub mod commands;
pub mod eventkit;
pub mod google;
pub mod icloud;
pub mod ics;
pub mod import;
pub mod network;
pub mod profile;
pub mod queue;
pub mod repeat;
pub mod secrets;
pub mod store;

use anyhow::{ensure, Result};
use chrono::{DateTime, Local, NaiveDate, SecondsFormat, Utc};
use serde_json::Value;
use sha2::{Digest, Sha256};

/// The link scheme and the shell command, as COMMAND in src/shared/channel.ts.
pub const COMMAND: &str = "mycal-next";
pub const BUNDLE_ID: &str = "com.ahmedelgabri.mycal-next";
pub const SOCKET: &str = "mycal-next.sock";

pub fn text<'a>(object: &'a Value, key: &str) -> &'a str {
    object[key].as_str().unwrap_or_default()
}

pub fn items(value: &Value) -> &[Value] {
    value.as_array().map(Vec::as_slice).unwrap_or_default()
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
        let day = value.parse::<NaiveDate>()?;
        let midnight = day.and_hms_opt(0, 0, 0).unwrap();
        return midnight
            .and_local_timezone(Local)
            .earliest()
            .map(|at| at.timestamp_millis())
            .ok_or_else(|| anyhow::anyhow!("Invalid local day"));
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
        let config: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(config["identifier"], BUNDLE_ID);
        assert!(include_str!("../../native/profile-key/main.m")
            .contains(&format!("identifier \\\"{BUNDLE_ID}\\\"")));
    }
}
