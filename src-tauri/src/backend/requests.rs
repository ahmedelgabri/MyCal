use super::*;

fn strings(value: &Value) -> bool {
    value
        .as_array()
        .is_some_and(|list| list.iter().all(Value::is_string))
}

fn basics(data: &Value) -> Result<()> {
    ensure!(
        data["title"].is_string() && data["allDay"].is_boolean() && data["busy"].is_boolean(),
        "Invalid event fields."
    );
    for name in ["location", "description"] {
        ensure!(
            data.get(name).is_none_or(Value::is_string),
            "Invalid {name}."
        );
    }
    for name in ["start", "end"] {
        ensure!(
            (text(data, name).len() == 10) == (data["allDay"] == true),
            "Invalid all-day dates."
        );
    }
    Range::parse(text(data, "start"), text(data, "end"))?;
    Ok(())
}

fn fields(data: &Value) -> Result<()> {
    basics(data)?;
    ensure!(
        data.get("guests").is_none_or(strings)
            && data.get("notifyGuests").is_none_or(Value::is_boolean),
        "Invalid guest list."
    );
    if let Some(rooms) = data.get("rooms") {
        ensure!(
            rooms.as_array().is_some_and(|list| list
                .iter()
                .all(|r| r["email"].is_string() && r["name"].is_string())),
            "Invalid room list."
        );
    }
    if let Some(rule) = data.get("repeat").filter(|r| !r.is_null()) {
        ensure!(
            rule["interval"].as_u64().is_some_and(|n| n > 0),
            "Invalid repeat interval."
        );
        mycal::repeat::encode(rule, data["allDay"] == true)?;
    }
    if let Some(special) = data.get("special") {
        let valid = match text(special, "kind") {
            "workingLocation" => matches!(
                text(&special["location"], "kind"),
                "home" | "office" | "other"
            ),
            kind @ ("outOfOffice" | "focusTime") => {
                matches!(text(special, "autoDecline"), "none" | "new" | "all")
                    && (kind != "focusTime" || special["doNotDisturb"].is_boolean())
            }
            _ => false,
        };
        ensure!(valid, "Invalid special event.");
    }
    ensure!(
        data.get("series").is_none(),
        "Imported series need the import command."
    );
    Ok(())
}

fn imported(data: &Value) -> Result<()> {
    basics(data)?;
    ensure!(
        data["uid"].is_string()
            && data["guests"].is_number()
            && data.get("special").is_none()
            && data.get("repeat").is_none(),
        "Invalid imported event."
    );
    if let Some(series) = data.get("series") {
        ensure!(
            strings(&series["lines"]) && strings(&series["skipped"]),
            "Invalid import series."
        );
        for line in items(&series["lines"]) {
            let line = line.as_str().context("Expected text")?;
            ensure!(
                !line.contains(['\n', '\r'])
                    && (line.starts_with("RRULE:")
                        || line.starts_with("RDATE:")
                        || line.starts_with("RDATE;")),
                "Invalid recurrence line."
            );
        }
        for skip in items(&series["skipped"]) {
            time(skip.as_str().context("Expected date")?)?;
        }
    }
    Ok(())
}

fn key(data: &Value) -> Result<(&str, &str)> {
    let source = text(data, "sourceId");
    let id = text(data, "id");
    ensure!(
        !source.is_empty() && !id.is_empty() && data.get("revision").is_none_or(Value::is_string),
        "Missing event identity."
    );
    Ok((source, id))
}

impl Backend {
    pub fn dispatch<'a>(
        self: &'a Arc<Self>,
        name: &'a str,
        args: Vec<Value>,
        missing: Vec<usize>,
    ) -> impl std::future::Future<Output = Result<Value>> + Send + 'a {
        async move {
            ensure!(
                missing.iter().all(|i| args.get(*i) == Some(&Value::Null)),
                "Invalid arguments"
            );
            let args = Value::Array(args);
            let string = |i: usize| args[i].as_str().context("Expected text");
            let flag = |i: usize| args[i].as_bool().context("Expected true or false");
            let first = &args[0];
            match name {
                "listAccounts" => {
                    ensure!(
                        first.is_null() || first.is_boolean(),
                        "Expected a cache flag"
                    );
                    return self.list(*first == true).await;
                }
                "connectICloud" => {
                    ensure!(
                        first.is_string()
                            && args[1].is_string()
                            && (args[2].is_null() || args[2].is_string()),
                        "Invalid iCloud sign-in details."
                    );
                    return self.connect(string(0)?, string(1)?, args[2].as_str()).await;
                }
                "addAccount" => {
                    ensure!(*first == "google", "Choose a provider.");
                    return self.login_google(None).await;
                }
                "reconnectAccount" => {
                    let account = self
                        .profile
                        .accounts()?
                        .into_iter()
                        .find(|a| *first == a.id)
                        .context("Unknown account")?;
                    self.login_google(Some(&account.email)).await?;
                }
                "reopenSignIn" => {
                    let browser = self.google.browser.lock().unwrap();
                    self.browse(browser.as_ref().context("No sign-in waiting")?.as_str())?;
                }
                "removeAccount" => {
                    ensure!(
                        args[1].is_null() || args[1].is_string(),
                        "Invalid block batch."
                    );
                    if let Some(batch) = args[1].as_str() {
                        let left = self.answer_blocks(Some(string(0)?), batch, false).await?;
                        if left > 0 {
                            self.notify(
                                "notice",
                                json!(format!(
                                    "{left} blocks could not be deleted and stay on their calendars."
                                )),
                            )
                        }
                    }
                    self.remove(string(0)?).await?;
                }
                "googleClient" => {
                    let own = self.profile.client()?;
                    return Ok(match own {
                        Some(client) => json!({"source":"saved","clientId":client.id}),
                        None => {
                            json!({"source":if self.google.credentials()?.is_some(){"built-in"}else{"none"},"clientId":""})
                        }
                    });
                }
                "saveGoogleClient" => {
                    ensure!(
                        args.get(0).is_some() && missing.is_empty(),
                        "Missing client details"
                    );
                    self.profile
                        .save_client(serde_json::from_value(first.clone())?)?
                }
                "events" => return self.events(Range::parse(string(0)?, string(1)?)?).await,
                "refresh" => {
                    self.refresh().await?;
                    self.refresh_feeds(true).await?;
                }
                "syncStatus" => return Ok(self.state.lock().unwrap().clone()),
                "macCalendars" | "requestMacAccess" => {
                    let result = self.mac.calendars(name == "requestMacAccess").await?;
                    if result["access"] == "granted" {
                        self.watch()
                    }
                    return Ok(result);
                }
                "requestMacContacts" => {
                    self.mac.read(&["contacts-request"]).await?;
                }
                "macPlace" => {
                    let ask = flag(0)?;
                    if self.testing {
                        return Ok(
                            json!({"access":self.mac.read(&[if ask{"location"}else{"location-status"}]).await?["status"]}),
                        );
                    }
                    return self.ask("locate", json!(ask)).await;
                }
                "createEvent" => {
                    let source = string(0)?;
                    fields(&args[1])?;
                    if source.starts_with("mac:") {
                        let event = self.mac.create(source, args[1].clone()).await?;
                        self.changed();
                        return Ok(event);
                    }
                    let temp = format!("pending-{}", uuid::Uuid::new_v4().simple());
                    return self
                        .submit(json!({"kind":"create","sourceId":source,"tempId":temp,"fields":args[1]})).await;
                }
                "updateEvent" => {
                    let (source, _) = key(first)?;
                    fields(&first["fields"])?;
                    fields(&first["previous"])?;
                    ensure!(
                        matches!(text(first, "scope"), "this" | "all"),
                        "Invalid edit scope"
                    );
                    if !source.starts_with("mac:") {
                        return self.submit(json!({"kind":"update","change":first})).await;
                    }
                    let _guard = self.sync.lock().await;
                    let updated = self.mac.update(first).await?;
                    // For a series the helper returns its first event, not the edited occurrence.
                    let id = if first["scope"] == "all" {
                        let key = mycal::eventkit::identifier(text(first, "id"))?;
                        let start = time(text(&first["fields"], "start"))?.div_euclid(1000);
                        format!("{key}@{start}")
                    } else {
                        updated["id"].as_str().context("Missing occurrence")?.to_owned()
                    };
                    let warnings = self.follow_links(first, Some(&id)).await?;
                    self.changed();
                    return Ok(warnings);
                }
                "deleteEvent" => {
                    let (source, id, start, scope) = (string(0)?, string(1)?, string(2)?, string(3)?);
                    ensure!(
                        !id.is_empty() && matches!(scope, "this" | "all"),
                        "Invalid delete request"
                    );
                    ensure!(
                        (args[4].is_null() || args[4].is_boolean())
                            && (5..=6).all(|i: usize| args[i].is_null() || args[i].is_string()),
                        "Invalid delete options."
                    );
                    time(start)?;
                    if !source.starts_with("mac:") {
                        let mut write =
                            json!({"kind":"delete","sourceId":source,"id":id,"start":start,"scope":scope});
                        for (i, key) in [(4, "notifyGuests"), (5, "revision"), (6, "uid")] {
                            if !args[i].is_null() {
                                write[key] = args[i].clone()
                            }
                        }
                        return self.submit(write).await;
                    }
                    let _guard = self.sync.lock().await;
                    self.mac.delete(id, start, scope).await?;
                    let key = json!({"sourceId":source,"id":id,"start":start});
                    let warnings = self.follow_links(&key, None).await?;
                    self.changed();
                    return Ok(warnings);
                }
                "repeatOf" => {
                    let (source, id) = key(first)?;
                    if source.starts_with("mac:") {
                        let response = self
                            .mac
                            .read(&["rule", mycal::eventkit::identifier(id)?, string(1)?])
                            .await?;
                        return Ok(if response["other"] == true {
                            json!("other")
                        } else {
                            response["rule"].clone()
                        });
                    }
                    if source.starts_with("icloud:") {
                        return self.cloud(source, false).await?.repeat(source, id).await;
                    }
                    return self.google.calendar(source)?.repeat(id).await;
                }
                "moveEvent" => {
                    let (source, id) = key(first)?;
                    if source.starts_with("mac:") {
                        let _guard = self.sync.lock().await;
                        let destination = string(2)?;
                        let event = self.mac.move_event(id, string(1)?, destination).await?;
                        let from = mycal::blocks::Key::from(first)?;
                        let mut to = from.clone();
                        to.source_id = destination.into();
                        to.id = event["id"].as_str().context("Missing occurrence")?.to_owned();
                        self.move_links(&from, &to)?;
                    } else {
                        self.move_original(first, string(2)?).await?;
                        self.refresh().await?;
                    }
                    self.changed();
                }
                "setWorkingLocation" | "respond" => {
                    let (source, id) = key(first)?;
                    ensure!(
                        !source.starts_with("mac:"),
                        "macOS does not let apps answer invitations. Answer in Calendar."
                    );
                    if name == "respond" {
                        ensure!(
                            matches!(string(1)?, "accepted" | "declined" | "maybe")
                                && matches!(string(2)?, "all" | "this"),
                            "Invalid reply."
                        );
                        if source.starts_with("icloud:") {
                            self.cloud(source, false)
                                .await?
                                .respond(
                                    source,
                                    id,
                                    text(first, "revision"),
                                    string(1)?,
                                    args[2] == "all",
                                )
                                .await?;
                        } else {
                            self.google
                                .calendar(source)?
                                .respond(id, string(1)?, args[2] == "all", args[3].as_str())
                                .await?;
                        }
                    } else {
                        ensure!(
                            args.get(1).is_some()
                                && !missing.contains(&1)
                                && (args[1].is_null()
                                    || matches!(text(&args[1], "kind"), "home" | "office" | "other")),
                            "Invalid working location."
                        );
                        self.google
                            .calendar(source)?
                            .working_location(id, &args[1])
                            .await?
                    }
                    self.db().invalidate(source)?;
                    self.refresh().await?;
                    self.changed();
                }
                "setCalendarColor" => {
                    let source = string(0)?;
                    if source.starts_with("ics:") {
                        self.db().0.execute(
                            "UPDATE feeds SET color=? WHERE source_id=?",
                            [string(1)?, source],
                        )?;
                    } else if source.starts_with("mac:") {
                        self.mac.color(source, string(1)?).await?;
                    } else {
                        self.account_color(source, string(1)?).await?
                    }
                }
                "dismissWriteIssue" => {
                    self.db()
                        .dismiss(first.as_i64().context("Invalid issue")?)?;
                    self.changed()
                }
                "lookUpPerson" | "savePerson" | "removePerson" => {
                    self.person(name, string(0)?, args[1] == true).await?
                }
                "searchPeople" | "searchEvents" | "searchContacts" | "searchPlaces" | "searchRooms" => {
                    return self.search(name, &args).await
                }
                "openMacPrivacySettings" => self
                    .browse("x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars")?,
                "openLocationPrivacySettings" => self.browse(
                    "x-apple.systempreferences:com.apple.preference.security?Privacy_LocationServices",
                )?,
                "testNotification" => self.send_notice(
                    Value::Null,
                    json!({"title":"MyCal","body":"Notifications work."}),
                ),
                "openNotificationSettings" => {
                    self.browse("x-apple.systempreferences:com.apple.Notifications-Settings.extension")?
                }
                "commandLine" | "installCommandLine" | "removeCommandLine" => {
                    return self.command_line(name)
                }
                "listFeeds" => return self.feeds(),
                "heldBlocks" => return self.asked_blocks(None),
                "blocksFromAccount" => return self.asked_blocks(Some(string(0)?)),
                "answerHeldBlocks" => {
                    ensure!(matches!(string(0)?, "delete" | "keep"), "Invalid choice");
                    return Ok(json!(
                        self.answer_blocks(None, string(1)?, string(0)? == "keep")
                            .await?
                    ));
                }
                "blockEvent" => {
                    fields(&args[1])?;
                    self.create_block(
                        mycal::blocks::Key::from(first)?,
                        &args[1],
                        string(2)?,
                        string(3)?,
                    )
                    .await?;
                }
                "removeBlock" => {
                    self.remove_block(mycal::blocks::Key::from(first)?, string(1)?, &args[2])
                        .await?
                }
                "takeImportFile" => return feeds::opened(&self.file.lock().unwrap().take()),
                "chooseImportFile" => return feeds::opened(&self.ask("choose", Value::Null).await?),
                "readImport" => return feeds::import_file(string(0)?, string(1)?),
                "importEvents" => {
                    ensure!(strings(&args[2]), "Invalid list of events to import again.");
                    let events = args[1].as_array().context("Expected events")?;
                    for event in events {
                        imported(event)?;
                    }
                    return self
                        .import_events(string(0)?, events, items(&args[2]))
                        .await;
                }
                "previewFeed" => return self.add_feed(string(0)?, None).await,
                "addFeed" => return self.add_feed(string(0)?, Some(string(1)?)).await,
                "removeFeed" => {
                    self.db()
                        .0
                        .execute("DELETE FROM feeds WHERE source_id=?", [string(0)?])?;
                    self.feed_headers.lock().unwrap().remove(string(0)?);
                    self.errors.lock().unwrap().remove(string(0)?);
                    self.changed();
                }
                "renameFeed" => {
                    let title = string(1)?.trim();
                    ensure!(!title.is_empty(), "Enter a title.");
                    self.db().0.execute(
                        "UPDATE feeds SET title=? WHERE source_id=?",
                        [title, string(0)?],
                    )?;
                }
                "takeOpenedLink" => return Ok(self.opened.lock().unwrap().take()),
                "takeEventToShow" => return Ok(self.selected.lock().unwrap().take()),
                "copyText" => self.copy(string(0)?).await?,
                "copyDebugInfo" => self.debug().await?,
                "noteProblem" => self.problem(&format!("Window: {}", string(0)?)),
                "appVersion" => return Ok(json!(env!("CARGO_PKG_VERSION"))),
                "setAutomaticUpdates" => {
                    ensure!(
                        matches!(string(1)?, "user" | "startup"),
                        "Invalid setting source"
                    );
                    return self.automatic(flag(0)?, string(1)?);
                }
                "checkForUpdate" => return self.check_updates().await,
                "readyUpdate" => return Ok(self.ready_update()),
                "restartToUpdate" => self.restart(),
                "setAppearance" | "setDockIcon" | "setMenuShortcuts" | "setOpenAtLogin" => {
                    let op = match name {
                        "setAppearance" => {
                            ensure!(
                                matches!(string(0)?, "light" | "dark" | "system"),
                                "Invalid theme"
                            );
                            "theme"
                        }
                        "setDockIcon" => {
                            string(0)?;
                            "dock"
                        }
                        "setMenuShortcuts" => {
                            ensure!(
                                first
                                    .as_object()
                                    .is_some_and(|o| o.values().all(Value::is_string)),
                                "Invalid shortcuts"
                            );
                            "menu"
                        }
                        _ => {
                            flag(0)?;
                            "login"
                        }
                    };
                    native(&self.app, json!({"op":op,"value":first}));
                }
                "setCalendarList" | "setMenuBar" | "setNotifications" => {
                    let file = match name {
                        "setCalendarList" => {
                            ensure!(
                                first.is_array()
                                    && items(first).iter().all(|v| ["sourceId", "title", "color"]
                                        .iter()
                                        .all(|&key| v[key].is_string())),
                                "Invalid calendars"
                            );
                            "calendars.json"
                        }
                        "setNotifications" => {
                            ensure!(
                                first["enabled"].is_boolean()
                                    && strings(&first["muted"])
                                    && first["use24Hour"].is_boolean(),
                                "Invalid notifications"
                            );
                            "notifications.json"
                        }
                        _ => {
                            ensure!(
                                first["days"].as_u64().is_some_and(|d| (1..=7).contains(&d))
                                    && strings(&first["hidden"])
                                    && first["allDay"].is_boolean()
                                    && first["use24Hour"].is_boolean(),
                                "Invalid menu preferences"
                            );
                            "menu-bar.json"
                        }
                    };
                    self.profile.save(file, first)?;
                    self.agenda.redraw.notify_one();
                }
                "setFeedRefreshMinutes" => {
                    let minutes = first
                        .as_i64()
                        .filter(|n| (1..=1440).contains(n))
                        .context("Invalid refresh interval")?;
                    self.db()
                        .save_setting("feed-refresh-minutes", &minutes.to_string())?;
                }
                _ => anyhow::bail!("Unknown calendar operation: {name}"),
            }
            Ok(Value::Null)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn imports_never_accept_guests_or_unrelated_calendar_properties() {
        let mut event = json!({"uid":"a","title":"Test","start":"2026-03-01","end":"2026-03-02","allDay":true,"busy":true,"guests":0,"series":{"lines":["RRULE:FREQ=DAILY"],"skipped":[]}});
        assert!(imported(&event).is_ok());
        assert!(fields(&event).is_err());
        event["series"]["lines"] = json!(["RRULE:FREQ=DAILY\r\nATTENDEE:bad"]);
        assert!(imported(&event).is_err());
        event["series"]["lines"] = json!([]);
        event["guests"] = json!(["guest@example.test"]);
        assert!(imported(&event).is_err());
    }
}
