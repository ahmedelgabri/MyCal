//! Check only the fields MyCal reads. In particular, keep unknown attendee fields
//! intact: a guest edit or RSVP replaces the entire list at Google.
use crate::{iso, text, time};
use anyhow::{ensure, Context, Result};
use serde_json::{json, Value};

fn strings(row: &Value, names: &[&str]) -> bool {
    row.is_object()
        && names
            .iter()
            .all(|key| row.get(*key).is_none_or(Value::is_string))
}

fn array(value: &Value, valid: fn(&Value) -> bool) -> bool {
    value.as_array().is_some_and(|rows| rows.iter().all(valid))
}

fn reminders(value: &Value) -> bool {
    array(value, |r| {
        strings(r, &["method"]) && r.get("minutes").is_none_or(Value::is_number)
    })
}

pub(super) fn page(value: &Value, key: &str) -> bool {
    strings(value, &["nextPageToken", "nextSyncToken"])
        && value.get(key).is_none_or(Value::is_array)
        && value.get("defaultReminders").is_none_or(reminders)
}

pub(super) fn calendar(row: &Value) -> bool {
    !matches!(text(row, "id"), "" | "." | "..")
        && row["summary"].is_string()
        && strings(row, &["summaryOverride", "backgroundColor", "accessRole"])
        && row.get("primary").is_none_or(Value::is_boolean)
        && row.get("conferenceProperties").is_none_or(|props| {
            props.is_object()
                && props
                    .get("allowedConferenceSolutionTypes")
                    .is_none_or(|v| array(v, Value::is_string))
        })
        && row.get("defaultReminders").is_none_or(reminders)
}

pub(super) fn room(row: &Value) -> bool {
    !text(row, "resourceEmail").is_empty()
        && strings(row, &["resourceName", "generatedResourceName"])
}

pub(super) fn person(row: &Value) -> bool {
    row.is_object()
        && row
            .get("names")
            .is_none_or(|v| array(v, |n| strings(n, &["displayName"])))
        && row
            .get("emailAddresses")
            .is_none_or(|v| array(v, |a| strings(a, &["value"])))
}

pub(super) fn event(row: &Value) -> bool {
    !matches!(text(row, "id"), "" | "." | "..")
        && strings(
            row,
            &[
                "etag",
                "status",
                "summary",
                "transparency",
                "recurringEventId",
                "iCalUID",
                "location",
                "description",
                "htmlLink",
                "hangoutLink",
                "eventType",
                "colorId",
            ],
        )
        && ["start", "end", "originalStartTime"].iter().all(|key| {
            row.get(*key)
                .is_none_or(|v| strings(v, &["date", "dateTime", "timeZone"]))
        })
        && row
            .get("organizer")
            .is_none_or(|v| v.is_object() && v.get("self").is_none_or(Value::is_boolean))
        && row.get("guestsCanModify").is_none_or(Value::is_boolean)
        && row.get("attendees").is_none_or(|v| {
            array(v, |a| {
                strings(a, &["email", "displayName", "responseStatus"])
                    && ["self", "organizer", "resource"]
                        .iter()
                        .all(|key| a.get(*key).is_none_or(Value::is_boolean))
            })
        })
        && row
            .get("recurrence")
            .is_none_or(|v| array(v, Value::is_string))
        && row.get("reminders").is_none_or(|r| {
            r.is_object()
                && r.get("useDefault").is_none_or(Value::is_boolean)
                && r.get("overrides").is_none_or(reminders)
        })
        && row.get("conferenceData").is_none_or(|c| {
            c.is_object()
                && c.get("entryPoints")
                    .is_none_or(|v| array(v, |p| strings(p, &["entryPointType", "uri"])))
        })
        && row
            .get("workingLocationProperties")
            .is_none_or(|v| strings(v, &["type"]))
        && row.get("extendedProperties").is_none_or(|p| {
            p.is_object()
                && p.get("private").is_none_or(|v| {
                    v.as_object()
                        .is_some_and(|tags| tags.values().all(Value::is_string))
                })
        })
}

pub(super) fn listed_event(row: &Value) -> bool {
    event(row)
        && (row["status"] == "cancelled"
            || ["start", "end"]
                .iter()
                .all(|&key| super::google_time(&row[key]).is_ok()))
}

// A missing calendar is unknown. A malformed busy list must never mean "free".
pub(super) fn availability(mut data: Value) -> Result<Value> {
    ensure!(data.is_object(), "Missing availability");
    if data.get("calendars").is_none() {
        return Ok(json!({}));
    }
    let mut calendars = data["calendars"].take();
    for calendar in calendars
        .as_object_mut()
        .context("Invalid availability")?
        .values_mut()
    {
        ensure!(
            calendar.is_object() && calendar.get("errors").is_none_or(Value::is_array),
            "Invalid availability"
        );
        if let Some(busy) = calendar.get_mut("busy") {
            for slot in busy.as_array_mut().context("Invalid busy list")? {
                for key in ["start", "end"] {
                    let at = text(slot, key);
                    ensure!(at.len() > 10, "Invalid busy time");
                    slot[key] = json!(iso(time(at)?)?);
                }
            }
        }
    }
    Ok(calendars)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn page_metadata_is_not_optional_when_present() {
        assert!(page(&json!({"defaultReminders":[]}), "items"));
        for bad in [
            json!({"nextPageToken":42}),
            json!({"nextSyncToken":null}),
            json!({"items":{}}),
            json!({"defaultReminders":[{"minutes":"5"}]}),
        ] {
            assert!(!page(&bad, "items"));
        }
    }

    #[test]
    fn unknown_and_broken_availability_are_not_free() -> Result<()> {
        assert_eq!(availability(json!({}))?, json!({}));
        let values = availability(
            json!({"calendars":{"room":{"busy":[{"start":"2026-03-19T13:00:00+01:00","end":"2026-03-19T13:30:00+01:00"}]},"private":{"errors":[{}]}}}),
        )?;
        assert_eq!(
            values["room"]["busy"][0]["start"],
            "2026-03-19T12:00:00.000Z"
        );
        assert_eq!(crate::items(&values["private"]["errors"]).len(), 1);
        assert!(availability(json!({"calendars":{"room":{"busy":false}}})).is_err());
        assert!(availability(json!({"calendars":{"room":{"busy":[{}]}}})).is_err());
        Ok(())
    }
}
