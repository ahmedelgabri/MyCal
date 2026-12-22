use crate::{digest, text};
use anyhow::{ensure, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashSet;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "camelCase")]
pub struct Key {
    pub source_id: String,
    pub id: String,
}

impl Key {
    pub fn from(v: &Value) -> Result<Self> {
        let key: Self = serde_json::from_value(v.clone())?;
        ensure!(
            !key.id.is_empty()
                && !key.source_id.is_empty()
                && plain(&key.id)
                && plain(&key.source_id),
            "Invalid event key."
        );
        Ok(key)
    }
    pub fn remote(&self) -> bool {
        self.source_id.starts_with("google:") || self.source_id.starts_with("icloud:")
    }
}

pub fn hash(kind: &str, value: &str) -> String {
    digest(&format!("mycal-v1\n{kind}\n{value}"))
}

fn plain(value: &str) -> bool {
    value.len() <= 1024 && !value.chars().any(char::is_control)
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Tag {
    pub cal: String,
    pub id: String,
    pub uidh: String,
    pub slot: String,
    pub series: String,
    pub mode: String,
    pub src: String,
}

impl Tag {
    pub fn new(key: &Key, original: &Value, mode: &str) -> Result<Self> {
        ensure!(
            matches!(mode, "busy" | "details")
                && !text(original, "uid").is_empty()
                && original["tag"].is_null()
                && original["response"] != "declined",
            "Cannot block this event."
        );
        let tag = Self {
            cal: hash("cal", &key.source_id),
            id: key.id.clone(),
            uidh: hash("uid", text(original, "uid")),
            slot: text(original, "slot").into(),
            series: text(original, "series").into(),
            mode: mode.into(),
            src: text(original, "revision").into(),
        };
        ensure!(tag.valid(), "Cannot identify the original event.");
        Ok(tag)
    }

    fn valid(&self) -> bool {
        let hex = |s: &str| {
            s.len() == 32
                && s.bytes()
                    .all(|b| b.is_ascii_digit() || matches!(b, b'a'..=b'f'))
        };
        hex(&self.cal)
            && hex(&self.uidh)
            && matches!(self.mode.as_str(), "busy" | "details")
            && !self.id.is_empty()
            && !self.src.is_empty()
            && [&self.slot, &self.series, &self.src, &self.id]
                .iter()
                .all(|s| plain(s))
    }

    pub fn read(key: &Key, event: &Value) -> Option<Self> {
        let tag = &event["tag"];
        if tag["v"] != "1" || tag["kind"] != "block" {
            return None;
        }
        let parsed: Self = serde_json::from_value(tag.clone()).ok()?;
        (parsed.valid() && !(parsed.cal == hash("cal", &key.source_id) && parsed.id == key.id))
            .then_some(parsed)
    }

    pub fn stored(&self) -> Value {
        let mut value = json!(self);
        value["v"] = json!("1");
        value["kind"] = json!("block");
        value
    }
    pub fn binding(&self) -> String {
        [
            &*self.cal,
            &self.id,
            &self.uidh,
            &self.slot,
            &self.series,
            &self.mode,
        ]
        .join("\n")
    }
    pub fn same_original(&self, event: &Value) -> bool {
        self.slot == text(event, "slot")
            && self.series == text(event, "series")
            && if text(event, "uid").is_empty() {
                event["cancelled"] == true
            } else {
                self.uidh == hash("uid", text(event, "uid"))
            }
    }
}

pub fn fields(original: &Value, mode: &str) -> Value {
    let mut result = json!({"start":original["start"],"end":original["end"],"allDay":original["allDay"],"busy":true,"title":"Busy"});
    if mode == "details" {
        for k in ["title", "location", "description"] {
            if let Some(v) = original.get(k) {
                result[k] = v.clone()
            }
        }
    }
    result
}

pub fn ordinary(block: &Value) -> bool {
    block["editable"] == true
        && block["recurring"] == false
        && block["guests"].is_null()
        && block["rooms"].is_null()
        && block["kind"].is_null()
        && block["workingLocation"].is_null()
        && block["scheduling"] != true
        && !text(block, "revision").is_empty()
}

pub fn holds(
    deletes: &HashSet<Key>,
    recent: &HashSet<Key>,
    waiting: bool,
    followed: usize,
) -> bool {
    let day = deletes.union(recent).count();
    waiting || day > 10 || (day >= 3 && day * 4 > followed)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_a_matching_identity_can_cancel_a_block() -> Result<()> {
        let e = json!({"id":"i","sourceId":"google:a/b","revision":"r","uid":"original","title":"Private","description":"Private","slot":"2026-03-01"});
        let key = Key::from(&e)?;
        let tag = Tag::new(&key, &e, "busy")?;
        assert!(!tag.same_original(&json!({"uid":"other","slot":"2026-03-01","cancelled":true})));
        assert!(!tag.same_original(&json!({"uid":"original","slot":"2026-03-02","cancelled":true})));
        assert!(tag.same_original(&json!({"slot":"2026-03-01","cancelled":true})));
        assert!(Tag::read(&key, &json!({"tag":tag.stored()})).is_none());
        assert!(!fields(&e, "busy").to_string().contains("Private"));
        Ok(())
    }
    #[test]
    fn deletion_guard_counts_distinct_blocks_including_unconfirmed_writes() {
        let ids: HashSet<_> = (0..3)
            .map(|id| Key {
                source_id: "s".into(),
                id: id.to_string(),
            })
            .collect();
        assert!(!holds(&ids, &ids, false, 12));
        assert!(holds(&ids, &ids, false, 11));
        assert!(holds(&HashSet::new(), &HashSet::new(), true, 100));
    }
}
