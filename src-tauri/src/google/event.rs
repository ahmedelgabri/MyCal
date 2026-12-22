use crate::{iso, items, repeat, text, time};
use anyhow::{ensure, Context, Result};
use serde_json::{json, Map, Value};

const COLORS: [&str; 11] = [
    "#7986cb", "#33b679", "#8e24aa", "#e67c73", "#f6bf26", "#f4511e", "#039be5", "#616161",
    "#3f51b5", "#0b8043", "#d50000",
];

pub(super) fn popup(reminders: &Value) -> Value {
    Value::Array(
        items(reminders)
            .iter()
            .filter(|v| v["method"] == "popup" && v["minutes"].is_number())
            .map(|r| r["minutes"].clone())
            .collect(),
    )
}

pub fn google_time(t: &Value) -> Result<String> {
    if let Some(day) = t["date"].as_str() {
        time(day)?;
        return Ok(day.into());
    }
    iso(time(t["dateTime"].as_str().context(
        "Google returned an event without a start or end time",
    )?)?)
}

pub fn normalize(
    raw: &Value,
    source: &str,
    writable: bool,
    defaults: &Value,
) -> Result<Option<Value>> {
    if raw["status"] == "cancelled" {
        return Ok(None);
    }
    ensure!(!text(raw, "id").is_empty(), "Missing Google event ID");
    let own = raw["organizer"].is_null() || raw["organizer"]["self"] == true;
    let kind = text(raw, "eventType");
    let can_edit = writable && kind != "workingLocation";
    let mut event = json!({"id":raw["id"],"sourceId":source,"title":raw["summary"].as_str().unwrap_or("(no title)"),"start":google_time(&raw["start"])?,"end":google_time(&raw["end"])?,"allDay":raw["start"]["date"].is_string(),"busy":raw["transparency"]!="transparent","recurring":raw["recurringEventId"].is_string(),"editable":own&&can_edit});
    if can_edit && !own {
        event["deletable"] = json!(true)
    }
    if !own && raw["guestsCanModify"] == true {
        event["guestsCanModify"] = json!(true)
    }
    if matches!(kind, "outOfOffice" | "focusTime") {
        event["kind"] = json!(kind)
    }
    if kind == "workingLocation" {
        event["workingLocation"] = json!(match text(&raw["workingLocationProperties"], "type") {
            "homeOffice" => "home",
            "officeLocation" => "office",
            _ => "other",
        })
    }
    for (from, to) in [
        ("iCalUID", "uid"),
        ("etag", "revision"),
        ("location", "location"),
        ("description", "description"),
        ("htmlLink", "url"),
        ("hangoutLink", "videoUrl"),
    ] {
        if !text(raw, from).is_empty() {
            event[to] = raw[from].clone()
        }
    }
    if event["videoUrl"].is_null() {
        if let Some(video) = items(&raw["conferenceData"]["entryPoints"])
            .iter()
            .find(|p| p["entryPointType"] == "video" && p["uri"].is_string())
        {
            event["videoUrl"] = video["uri"].clone()
        }
    }
    if let Some(color) = text(raw, "colorId")
        .parse::<usize>()
        .ok()
        .and_then(|i| i.checked_sub(1))
        .and_then(|i| COLORS.get(i))
    {
        event["color"] = json!(color)
    }
    if let Some(private) = raw["extendedProperties"]["private"].as_object() {
        let tag: Map<_, _> = private
            .iter()
            .filter_map(|(k, v)| Some((k.strip_prefix("mycal-")?.to_owned(), v.clone())))
            .collect();
        if !tag.is_empty() {
            event["tag"] = Value::Object(tag)
        }
    }
    let alarms = if raw["reminders"]["useDefault"] == true {
        defaults.clone()
    } else {
        popup(&raw["reminders"]["overrides"])
    };
    if !items(&alarms).is_empty() {
        event["reminders"] = alarms
    }
    let mut rooms = vec![];
    let mut guests = vec![];
    for a in items(&raw["attendees"]) {
        let response = match text(a, "responseStatus") {
            "accepted" => "accepted",
            "declined" => "declined",
            "tentative" => "maybe",
            _ => "pending",
        };
        let email = text(a, "email");
        if a["resource"] == true {
            rooms.push(json!({"name":a["displayName"].as_str().unwrap_or(email),"email":email,"response":response}));
            continue;
        }
        let mut guest = json!({"email":email,"response":response});
        if a["displayName"].is_string() {
            guest["name"] = a["displayName"].clone()
        }
        if a["self"] == true {
            guest["self"] = json!(true);
            if a["responseStatus"].is_string() {
                event["response"] = json!(response)
            }
        }
        if a["organizer"] == true {
            guest["organizer"] = json!(true)
        }
        guests.push(guest);
    }
    if !rooms.is_empty() {
        event["rooms"] = Value::Array(rooms)
    }
    if !guests.is_empty() {
        event["guests"] = Value::Array(guests)
    }
    Ok(Some(event))
}

pub fn location(change: &Value, new: bool) -> Value {
    let label = text(change, "label").trim();
    let (kind, default) = match text(change, "kind") {
        "home" => ("homeOffice", "Home"),
        "office" => ("officeLocation", "Office"),
        _ => ("customLocation", "Other"),
    };
    let name = if label.is_empty() || kind == "homeOffice" {
        default
    } else {
        label
    };
    let mut props = if new {
        json!({})
    } else {
        json!({"homeOffice":null,"officeLocation":null,"customLocation":null})
    };
    props["type"] = json!(kind);
    props[kind] = if kind == "homeOffice" {
        json!({})
    } else {
        json!({"label":name})
    };
    let mut data = json!({"summary":name,"workingLocationProperties":props});
    if new {
        data["eventType"] = json!("workingLocation");
        data["visibility"] = json!("public");
        data["transparency"] = json!("transparent")
    }
    data
}

pub fn body(fields: &Value, previous: Option<&Value>) -> Result<Value> {
    let all = fields["allDay"] == true;
    let special = &fields["special"];
    let mut data = if previous.is_none() && special["kind"] == "workingLocation" {
        location(&special["location"], true)
    } else {
        let mut data = json!({"summary":fields["title"],"location":text(fields,"location"),"transparency":if fields["busy"]==true{"opaque"}else{"transparent"}});
        if previous.is_none_or(|old| old["description"] != fields["description"]) {
            data["description"] = json!(text(fields, "description"))
        }
        if let Some(rule) = fields.get("repeat").filter(|r| r.is_object()) {
            data["recurrence"] = json!([format!("RRULE:{}", repeat::encode(rule, all)?)])
        }
        if previous.is_none() && special.is_object() {
            let kind = text(special, "kind");
            ensure!(
                matches!(kind, "outOfOffice" | "focusTime"),
                "Unknown event type"
            );
            data["eventType"] = json!(kind);
            data["transparency"] = json!("opaque");
            let mut props = json!({"autoDeclineMode":match text(special,"autoDecline"){"all"=>"declineAllConflictingInvitations","new"=>"declineOnlyNewConflictingInvitations",_=>"declineNone"}});
            if !text(special, "declineMessage").trim().is_empty() {
                props["declineMessage"] = special["declineMessage"].clone()
            }
            if kind == "focusTime" {
                props["chatStatus"] = json!(if special["doNotDisturb"] == true {
                    "doNotDisturb"
                } else {
                    "available"
                })
            }
            data[format!("{kind}Properties")] = props;
        }
        data
    };
    if previous.is_none_or(|old| {
        ["start", "end", "allDay"]
            .iter()
            .any(|&k| old[k] != fields[k])
    }) {
        let zone = iana_time_zone::get_timezone()?;
        for key in ["start", "end"] {
            time(text(fields, key))?;
            data[key] = if all {
                json!({"date":fields[key],"dateTime":null,"timeZone":null})
            } else {
                json!({"date":null,"dateTime":fields[key],"timeZone":zone})
            };
        }
    }
    Ok(data)
}

pub fn attendees(raw: &Value, fields: &Value, previous: &Value) -> Value {
    let has = |list: &Value, email: &str| {
        items(list).iter().any(|g| {
            g.as_str()
                .unwrap_or_else(|| text(g, "email"))
                .eq_ignore_ascii_case(email)
        })
    };
    let mut kept: Vec<_> = items(&raw["attendees"])
        .iter()
        .filter(|a| {
            let email = text(a, "email");
            if a["resource"] == true {
                fields.get("rooms").is_none() || has(&fields["rooms"], email)
            } else {
                !has(&previous["guests"], email) || has(&fields["guests"], email)
            }
        })
        .cloned()
        .collect();
    for g in items(&fields["guests"])
        .iter()
        .chain(items(&fields["rooms"]))
    {
        let email = g.as_str().unwrap_or_else(|| text(g, "email"));
        if kept
            .iter()
            .any(|a| text(a, "email").eq_ignore_ascii_case(email))
        {
            continue;
        }
        kept.push(if g.is_string() {
            json!({"email":email})
        } else {
            json!({"resource":true,"email":email,"displayName":g["name"]})
        });
    }
    Value::Array(kept)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn invited_user_may_delete_but_not_edit_and_rooms_are_not_guests() -> Result<()> {
        let raw = json!({"id":"1","start":{"date":"2026-03-01"},"end":{"date":"2026-03-02"},"organizer":{"email":"b"},"attendees":[{"email":"a","self":true,"responseStatus":"tentative"},{"email":"r","resource":true}],"reminders":{"useDefault":true}});
        let shown = normalize(&raw, "s", true, &json!([10]))?.unwrap();
        assert_eq!(shown["editable"], false);
        assert_eq!(shown["deletable"], true);
        assert_eq!(shown["response"], "maybe");
        assert_eq!(items(&shown["guests"]).len(), 1);
        assert_eq!(shown["rooms"][0]["email"], "r");
        assert_eq!(shown["reminders"][0], 10);
        Ok(())
    }
    #[test]
    fn title_only_patch_keeps_html_zone_and_rsvps() -> Result<()> {
        let old = json!({"title":"before","description":"text","busy":true,"guests":["a"]});
        let mut fields = old.clone();
        fields["title"] = json!("after");
        let patch = body(&fields, Some(&old))?;
        assert!(patch.get("description").is_none() && patch.get("start").is_none());
        let raw = json!({"attendees":[{"email":"a","responseStatus":"accepted"},{"email":"b","organizer":true}]});
        fields["guests"] = json!(["A", "c"]);
        let next = attendees(&raw, &fields, &old);
        assert_eq!(next[0]["responseStatus"], "accepted");
        assert_eq!(next[1]["organizer"], true);
        assert_eq!(next[2]["email"], "c");
        Ok(())
    }
}
