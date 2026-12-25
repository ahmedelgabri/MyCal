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
    value.encode_utf16().count() <= 1024 && !value.chars().any(char::is_control)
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
                && original["response"] != "declined"
                && !gone(original),
            "Cannot block this event."
        );
        Self::for_link(key, original, mode)
    }

    // An existing link may refer to a cancelled occurrence. Only a known UID
    // lets migration hand it to the ordinary deletion guard.
    pub fn for_link(key: &Key, original: &Value, mode: &str) -> Result<Self> {
        ensure!(
            !text(original, "uid").is_empty()
                && original["tag"].is_null()
                && original["missing"] != true,
            "MyCal could not read the event to block. Try again."
        );
        let tag = Self {
            cal: hash("cal", &key.source_id),
            id: key.id.clone(),
            uidh: hash("uid", text(original, "uid")),
            slot: text(original, "slot").into(),
            series: text(original, "series").into(),
            mode: mode.into(),
            src: if original["cancelled"] == true {
                "none"
            } else {
                text(original, "revision")
            }
            .into(),
        };
        ensure!(
            tag.valid(),
            "MyCal could not read the event to block. Try again."
        );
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
        if event["missing"] == true {
            return event["whole"] == true || self.slot.is_empty() || event["slot"] == self.slot;
        }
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
            if let Some(v) = original
                .get(k)
                .filter(|v| k == "title" || v.as_str().is_some_and(|s| !s.is_empty()))
            {
                result[k] = v.clone()
            }
        }
    }
    result
}

pub fn gone(fact: &Value) -> bool {
    fact["missing"] == true || fact["cancelled"] == true
}

/// The only two reasons the guard can act on. Unknown identity must never
/// collapse into cancellation, including a 410 with no occurrence identity.
pub fn delete_reason(tag: &Tag, original: &Value) -> Result<Option<&'static str>> {
    ensure!(
        tag.same_original(original),
        "The original changed identity."
    );
    Ok(if gone(original) {
        Some("cancelled")
    } else if original["tag"].is_null() && original["response"] == "declined" {
        Some("declined")
    } else {
        None
    })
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
    fn tag_format_agrees_with_stable_and_rejects_partial_or_unsafe_bindings() -> Result<()> {
        assert_eq!(hash("uid", "ünï"), "348abc8a5b09323c8bc3a07951c02883");
        let event = json!({"sourceId":"google:a/b","id":"one","uid":"u","revision":"v1"});
        let target = Key::from(&json!({"sourceId":"google:a/c","id":"two"}))?;
        let tag = Tag::new(&Key::from(&event)?, &event, "busy")?;
        let mut stored = tag.stored();
        stored["src"] = json!("v2");
        assert_eq!(
            Tag::read(&target, &json!({"tag":stored}))
                .unwrap()
                .binding(),
            tag.binding()
        );
        for (key, value) in [
            ("v", "2"),
            ("kind", "other"),
            ("mode", "all"),
            ("id", ""),
            ("id", "a\r\nX-OTHER:1"),
            ("uidh", "legacy-unverified"),
            ("src", ""),
        ] {
            let mut bad = stored.clone();
            bad[key] = json!(value);
            assert!(Tag::read(&target, &json!({"tag":bad})).is_none());
        }
        Ok(())
    }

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
    fn cancellation_and_decline_are_bound_to_the_exact_occurrence() -> Result<()> {
        let mut original = json!({"id":"one","sourceId":"google:a/b","uid":"u","slot":"day","series":"s","cancelled":true});
        let tag = Tag::for_link(&Key::from(&original)?, &original, "busy")?;
        assert_eq!(tag.src, "none");
        assert!(delete_reason(&tag, &json!({"missing":true})).is_err());
        for deleted in [
            json!({"missing":true,"whole":true}),
            json!({"missing":true,"slot":"day"}),
            original.clone(),
        ] {
            assert_eq!(delete_reason(&tag, &deleted)?, Some("cancelled"));
        }
        original["cancelled"] = json!(false);
        original["response"] = json!("declined");
        assert_eq!(delete_reason(&tag, &original)?, Some("declined"));
        original["tag"] = json!({"v":"2"});
        assert_eq!(delete_reason(&tag, &original)?, None);
        original["series"] = json!("other");
        assert!(delete_reason(&tag, &original).is_err());
        Ok(())
    }
    #[test]
    fn empty_notes_and_location_do_not_trigger_writes() {
        assert_eq!(
            fields(
                &json!({"title":"Busy","location":"","description":""}),
                "details"
            ),
            fields(&Value::Null, "busy")
        );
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
