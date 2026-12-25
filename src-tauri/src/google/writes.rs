use super::{attendees, body, escape, events_path, google_time, location, normalize, Google};
use crate::{
    items,
    network::{discard, status, Refusal},
    queue::Pending,
    repeat, text, time,
};
use anyhow::{ensure, Context, Result};
use chrono::{DateTime, Local, NaiveDate, NaiveDateTime, TimeDelta};
use reqwest::Method;
use serde_json::{json, Value};

fn send_updates(fields: &Value, previous: &Value) -> String {
    if items(&fields["guests"]).is_empty() && items(&previous["guests"]).is_empty() {
        return String::new();
    }
    format!(
        "?sendUpdates={}",
        if fields["notifyGuests"] == false {
            "none"
        } else {
            "all"
        }
    )
}

fn exdate(start: &str) -> Result<String> {
    if start.len() == 10 {
        return Ok(format!(
            "EXDATE;VALUE=DATE:{}",
            start.parse::<NaiveDate>()?.format("%Y%m%d")
        ));
    }
    Ok(format!(
        "EXDATE:{}",
        DateTime::parse_from_rfc3339(start)?
            .to_utc()
            .format("%Y%m%dT%H%M%SZ")
    ))
}

fn shifted(t: &Value, seconds: i64) -> Result<Value> {
    let delta = TimeDelta::try_seconds(seconds).context("Invalid shift")?;
    if let Some(day) = t["date"].as_str() {
        let next = day
            .parse::<NaiveDate>()?
            .checked_add_signed(delta)
            .context("Invalid date")?;
        return Ok(json!({"date":next.to_string()}));
    }
    let at = text(t, "dateTime");
    let naive =
        NaiveDateTime::parse_from_str(at.get(..19).context("Invalid time")?, "%Y-%m-%dT%H:%M:%S")?;
    let next = naive
        .checked_add_signed(delta)
        .context("Invalid time")?
        .format("%Y-%m-%dT%H:%M:%S")
        .to_string();
    if t["timeZone"].is_null() && at.ends_with('Z') {
        return Ok(json!({"dateTime":format!("{next}Z")}));
    }
    let zone = match t["timeZone"].as_str() {
        Some(zone) => zone.to_owned(),
        None => iana_time_zone::get_timezone()?,
    };
    Ok(json!({"dateTime":next,"timeZone":zone}))
}

// Only copy the file's visible fields and recurrence, never guests, special
// event properties or conference requests from an imported object.
fn import_body(event: &Value, keep: bool) -> Result<Value> {
    let mut data = json!({
        "summary":event["title"], "location":text(event,"location"),
        "description":text(event,"description"),
        "transparency":if event["busy"] == true {"opaque"} else {"transparent"}
    });
    let zone = match event["timeZone"].as_str() {
        Some(zone) => zone.to_owned(),
        None if event["allDay"] == true => String::new(),
        None => iana_time_zone::get_timezone()?,
    };
    for key in ["start", "end"] {
        time(text(event, key))?;
        data[key] = if event["allDay"] == true {
            json!({"date":event[key]})
        } else {
            json!({"dateTime":event[key],"timeZone":zone})
        };
    }
    if let Some(series) = event.get("series") {
        let mut lines = items(&series["lines"]).to_vec();
        for skip in items(&series["skipped"]) {
            lines.push(json!(exdate(skip.as_str().context("Invalid exclusion")?)?))
        }
        data["recurrence"] = Value::Array(lines);
    }
    if keep {
        data["iCalUID"] = event["uid"].clone()
    }
    Ok(data)
}

pub struct Calendar<'a> {
    api: &'a Google,
    account: &'a str,
    id: &'a str,
    source: &'a str,
}

impl Google {
    pub fn calendar<'a>(&'a self, source: &'a str) -> Result<Calendar<'a>> {
        let (account, id) = source.split_once('/').context("Missing calendar ID")?;
        ensure!(
            account.starts_with("google:") && !matches!(id, "" | "." | ".."),
            "Not a Google calendar"
        );
        Ok(Calendar {
            api: self,
            account,
            id,
            source,
        })
    }
}

impl Calendar<'_> {
    pub async fn raw(&self, id: &str) -> Result<Value> {
        let event = self
            .api
            .get(self.account, &events_path(self.id, Some(id))?)
            .await?;
        ensure!(
            super::decode::event(&event) && event["id"] == id,
            "Google did not return the requested event."
        );
        Ok(event)
    }

    pub async fn send(
        &self,
        method: Method,
        id: Option<&str>,
        query: &str,
        data: Option<&Value>,
        revision: Option<&str>,
    ) -> Result<Value> {
        let path = format!("{}{query}", events_path(self.id, id)?);
        let event = self
            .api
            .request(self.account, method, &path, data, revision)
            .await?;
        // Unlike ordinary patches, a block write needs an identifiable event
        // back. An empty or malformed success leaves the outcome unclear.
        if data.is_some_and(|body| body.get("extendedProperties").is_some()) {
            let expected = id.or_else(|| data?.get("id")?.as_str());
            ensure!(
                super::decode::listed_event(&event) && event["id"].as_str() == expected,
                "Google did not confirm the block write."
            );
        }
        Ok(event)
    }

    // Most writes do not promise an event in reply. Drain the body without
    // interpreting a non-JSON success as a failed write.
    async fn write(
        &self,
        method: Method,
        id: Option<&str>,
        query: &str,
        data: Option<&Value>,
        revision: Option<&str>,
    ) -> Result<()> {
        let path = format!("{}{query}", events_path(self.id, id)?);
        discard(
            self.api
                .fetch(self.account, method, &path, data, revision)
                .await?,
        )
        .await
    }

    async fn master(&self, id: &str, all: bool) -> Result<Value> {
        let raw = self.raw(id).await?;
        if all {
            if let Some(series) = raw["recurringEventId"].as_str() {
                return self.raw(series).await;
            }
        }
        Ok(raw)
    }

    pub async fn create(&self, id: &str, fields: &Value, meet: bool) -> Result<Value> {
        let mut data = body(fields, None)?;
        data["id"] = json!(id);
        let mut query = send_updates(fields, &Value::Null);
        if meet && fields["createGoogleMeet"] == true && fields["special"].is_null() {
            query.push(if query.is_empty() { '?' } else { '&' });
            query.push_str("conferenceDataVersion=1");
            data["conferenceData"] = json!({"createRequest":{"requestId":id,"conferenceSolutionKey":{"type":"hangoutsMeet"}}});
        }
        if !items(&fields["guests"]).is_empty() || !items(&fields["rooms"]).is_empty() {
            data["attendees"] = attendees(&Value::Null, fields, &Value::Null)
        }
        let raw = match self
            .send(Method::POST, None, &query, Some(&data), None)
            .await
        {
            Err(e) if status(&e) == Some(409) => self.raw(id).await?,
            result => result?,
        };
        ensure!(
            super::decode::event(&raw) && raw["id"] == id,
            "Google did not confirm the new event."
        );
        normalize(&raw, self.source, true, &Value::Null)?
            .context("Google returned the new event as cancelled")
    }

    pub async fn update(
        &self,
        pending: &mut Pending,
        checkpoint: impl FnOnce(&Pending) -> Result<()>,
    ) -> Result<()> {
        let change = &pending.write["change"];
        let fields = &change["fields"];
        let old = &change["previous"];
        let all = change["scope"] == "all";
        let id = text(change, "id");
        let guests = ["guests", "rooms"]
            .iter()
            .any(|&key| super::event::list_changed(fields, old, key));
        let mut data = body(fields, Some(old))?;
        let mut target = id.to_owned();
        let query = send_updates(fields, old);
        let mut revision = None;
        if all || guests {
            let kept = &pending.write["series"];
            let raw = if kept.is_object() {
                self.raw(text(kept, "masterId")).await?
            } else {
                self.master(id, all).await?
            };
            target = raw["id"].as_str().context("Missing event ID")?.into();
            if guests {
                revision = raw["etag"].as_str().map(str::to_owned);
                data["attendees"] = attendees(&raw, fields, old)
            }
            if all {
                if let Some(repeat) = fields.get("repeat") {
                    if repeat.is_null() {
                        data["recurrence"] = json!([])
                    } else {
                        let lines = data["recurrence"]
                            .as_array_mut()
                            .context("Invalid recurrence")?;
                        lines.extend(
                            items(&raw["recurrence"])
                                .iter()
                                .filter(|v| !v.as_str().unwrap_or("").starts_with("RRULE:"))
                                .cloned(),
                        );
                    }
                }
                if kept.is_object() || data.get("start").is_some() {
                    if !kept.is_object() {
                        let shift =
                            |name| shifted(&raw[name], repeat::wall_shift(old, fields, name)?);
                        let movement =
                            json!({"masterId":target,"start":shift("start")?,"end":shift("end")?});
                        pending.write["series"] = movement;
                        checkpoint(pending)?;
                    }
                    for key in ["start", "end"] {
                        data[key] = pending.write["series"][key].clone()
                    }
                }
            }
        }
        self.write(
            Method::PATCH,
            Some(&target),
            &query,
            Some(&data),
            revision.as_deref(),
        )
        .await
    }

    pub async fn delete(&self, w: &Value) -> Result<()> {
        let raw = self.master(text(w, "id"), w["scope"] == "all").await?;
        if text(w, "uid").is_empty() || w["uid"] != raw["iCalUID"] || text(&raw, "etag").is_empty()
        {
            return Err(Refusal(
                412,
                "The event changed at Google. Refresh and try again.".into(),
            )
            .into());
        }
        let query = if w["notifyGuests"] == true {
            "?sendUpdates=all"
        } else {
            ""
        };
        let id = raw["id"].as_str().context("Missing event ID")?;
        let response = self
            .send(Method::DELETE, Some(id), query, None, raw["etag"].as_str())
            .await?;
        ensure!(response.is_null(), "Google did not confirm the delete.");
        Ok(())
    }

    pub async fn repeat(&self, id: &str) -> Result<Value> {
        let master = self.master(id, true).await?;
        if items(&master["recurrence"]).is_empty() {
            return Ok(Value::Null);
        }
        let at = time(&google_time(&master["start"])?)?;
        let date = DateTime::from_timestamp_millis(at)
            .context("Invalid time")?
            .with_timezone(&Local)
            .date_naive();
        Ok(repeat::decode(
            &serde_json::from_value::<Vec<String>>(master["recurrence"].clone())?,
            date,
        ))
    }

    pub async fn respond(
        &self,
        id: &str,
        reply: &str,
        all: bool,
        note: Option<&str>,
    ) -> Result<()> {
        let mut raw = self.master(id, all).await?;
        let status = match reply {
            "maybe" => "tentative",
            "accepted" | "declined" => reply,
            _ => anyhow::bail!("Invalid reply."),
        };
        let mut attendees = raw["attendees"].take();
        let mut found = false;
        if let Some(list) = attendees.as_array_mut() {
            for guest in list.iter_mut().filter(|g| g["self"] == true) {
                found = true;
                guest["responseStatus"] = json!(status);
                if let Some(note) = note {
                    guest["comment"] = json!(note);
                }
            }
        }
        ensure!(found, "You are not on the guest list of this event.");
        self.write(
            Method::PATCH,
            Some(text(&raw, "id")),
            "?sendUpdates=all",
            Some(&json!({"attendees":attendees})),
            raw["etag"].as_str(),
        )
        .await
    }

    pub async fn working_location(&self, id: &str, change: &Value) -> Result<()> {
        let raw = self.raw(id).await?;
        ensure!(
            raw["eventType"] == "workingLocation" && raw["status"] != "cancelled",
            "The working location has changed."
        );
        if let Some(master) = raw["recurringEventId"].as_str() {
            let start = google_time(raw.get("originalStartTime").unwrap_or(&raw["start"]))?;
            let skipped = json!(exdate(&start)?);
            if !change.is_null() {
                let mut data = location(change, true);
                for key in ["start", "end"] {
                    data[key] = raw[key].clone()
                }
                self.write(Method::POST, None, "", Some(&data), None)
                    .await?;
            }
            let series = self.raw(master).await?;
            let mut lines = items(&series["recurrence"]).to_vec();
            if lines.contains(&skipped) {
                return Ok(());
            }
            lines.push(skipped);
            self.write(
                Method::PATCH,
                Some(master),
                "",
                Some(&json!({"recurrence":lines})),
                series["etag"].as_str(),
            )
            .await?;
        } else if change.is_null() {
            self.write(Method::DELETE, Some(id), "", None, raw["etag"].as_str())
                .await?;
        } else {
            self.write(
                Method::PATCH,
                Some(id),
                "",
                Some(&location(change, false)),
                raw["etag"].as_str(),
            )
            .await?;
        }
        Ok(())
    }

    pub async fn move_event(&self, id: &str, to: &str) -> Result<()> {
        let target = self.api.calendar(to)?;
        ensure!(
            self.account == target.account,
            "Events can only move between calendars of one account."
        );
        self.write(
            Method::POST,
            Some(id),
            &format!("/move?destination={}", escape(target.id)),
            None,
            None,
        )
        .await?;
        Ok(())
    }

    pub async fn color(&self, color: &str) -> Result<()> {
        let path = format!(
            "/calendar/v3/users/me/calendarList/{}?colorRgbFormat=true",
            escape(self.id)
        );
        let response = self
            .api
            .fetch(
                self.account,
                Method::PATCH,
                &path,
                Some(&json!({"backgroundColor":color,"foregroundColor":"#ffffff"})),
                None,
            )
            .await?;
        discard(response).await
    }

    pub async fn import(&self, event: &Value, keep: bool) -> Result<()> {
        let data = import_body(event, keep)?;
        self.write(
            Method::POST,
            None,
            if keep { "/import" } else { "" },
            Some(&data),
            None,
        )
        .await?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn private_import_keeps_zone_and_skips_but_never_invites_or_copies_extras() -> Result<()> {
        let event = json!({"title":"Training", "uid":"u", "busy":true, "start":"2026-03-19T13:00:00Z", "end":"2026-03-19T14:00:00Z", "timeZone":"Europe/Berlin", "guests":2, "special":{"kind":"focusTime"}, "series":{"lines":["RRULE:FREQ=WEEKLY"], "skipped":["2026-03-26T14:00:00+01:00"]}});
        let data = import_body(&event, true)?;
        assert_eq!(data["iCalUID"], "u");
        assert_eq!(
            data["recurrence"],
            json!(["RRULE:FREQ=WEEKLY", "EXDATE:20260326T130000Z"])
        );
        assert_eq!(
            data["start"],
            json!({"dateTime":"2026-03-19T13:00:00Z", "timeZone":"Europe/Berlin"})
        );
        assert!(data.get("attendees").is_none() && data.get("eventType").is_none());
        assert!(import_body(&event, false)?.get("iCalUID").is_none());
        assert_eq!(exdate("2026-03-26")?, "EXDATE;VALUE=DATE:20260326");
        Ok(())
    }

    #[test]
    fn invalid_ids_never_change_the_target_resource() {
        for invalid in ["", ".", ".."] {
            assert!(events_path(invalid, None).is_err());
            assert!(events_path("primary", Some(invalid)).is_err());
        }
    }
    #[test]
    fn series_shift_preserves_the_original_zone_and_local_hour() -> Result<()> {
        assert_eq!(
            shifted(
                &json!({"dateTime":"2026-03-22T09:00:00+01:00","timeZone":"Europe/Berlin"}),
                7 * 86400
            )?,
            json!({"dateTime":"2026-03-29T09:00:00","timeZone":"Europe/Berlin"})
        );
        assert_eq!(
            exdate("2026-03-29T11:00:00+02:00")?,
            "EXDATE:20260329T090000Z"
        );
        Ok(())
    }
}
