use super::*;
use mycal::queue::{basics, fields, strings};

fn occurrence_id(id: &str, start: &str) -> Result<String> {
    let key = mycal::eventkit::identifier(id)?;
    Ok(format!("{key}@{}", time(start)?.div_euclid(1000)))
}

fn google_client(value: &Value) -> Result<Option<Client>> {
    // Serde's type errors can include the supplied value. Never echo it to IPC.
    serde_json::from_value(value.clone()).map_err(|_| invalid("Invalid Google client details."))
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
                    let cached = *first == true;
                    let accounts = self.list(cached).await?;
                    if !cached {
                        self.fill_store();
                    }
                    return Ok(accounts);
                }
                "connectICloud" => {
                    ensure!(
                        first.is_string()
                            && args[1].is_string()
                            && (args[2].is_null() || args[2].is_string()),
                        invalid("Invalid iCloud sign-in details.")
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
                        .find(|a| *first == a.id && a.provider == "google")
                        .ok_or_else(|| unknown(first.as_str().unwrap_or_default(),"That account is no longer in MyCal."))?;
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
                    let id = string(0)?;
                    let _guard = self.sync.lock().await;
                    // What waits for the account gets one last chance to be sent.
                    if self.drain().await? {
                        self.changed();
                    }
                    let _blocks = self.block_pass.lock().await;
                    if let Some(batch) = args[1].as_str() {
                        let left = self.answer_blocks(Some(id), batch, false).await?;
                        if left > 0 {
                            self.notify(
                                "notice",
                                json!(format!(
                                    "{left} blocks could not be deleted and stay on their calendars."
                                )),
                            )
                        }
                    }
                    self.remove(id).await?;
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
                    let client = google_client(first)?;
                    if client.as_ref().is_some_and(|c| c.id.trim().is_empty() || c.secret.trim().is_empty()) {
                        return Err(invalid("Enter both the client ID and the secret."));
                    }
                    self.profile.save_client(client)?
                }
                "events" => {
                    let range = Range::parse(string(0)?, string(1)?).map_err(|_| invalid("Invalid date range."))?;
                    return self.events(range).await;
                }
                "refresh" => {
                    self.refresh().await?;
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
                        return self.mac.place(ask).await;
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
                    let updated = self.mac.update(first).await?;
                    // For a series the helper returns its first event, not the edited occurrence.
                    let id = if first["scope"] == "all" {
                        occurrence_id(text(first,"id"), text(&first["fields"],"start"))?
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
                        ensure!(
                            !text(&write, "uid").is_empty(),
                            mycal::network::Refusal(412, "MyCal cannot tell which event this was. Open it and delete it again.".into())
                        );
                        return self.submit(write).await;
                    }
                    // No queue protects this write: reach the helper before waiting on remote work.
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
                    let _access = self.read_account(source).await;
                    let result = if source.starts_with("icloud:") {
                        self.cloud(source, false).await?.repeat(source, id).await
                    } else {
                        self.google.calendar(source)?.repeat(id).await
                    };
                    return self.reached(source, result);
                }
                "moveEvent" => {
                    let (source, id) = key(first)?;
                    let destination = string(2)?;
                    ensure!(
                        source.split_once('/').is_some_and(|(account,_)| destination.split_once('/').is_some_and(|(to,_)| account == to))
                            || (source.starts_with("mac:") && destination.starts_with("mac:")),
                        unsupported("Events can only move between calendars of one account, or between calendars on this Mac.")
                    );
                    if source.starts_with("mac:") {
                        // A combined edit has already moved the occurrence in
                        // time. The editor still passes the pre-edit event ID.
                        let start = string(1)?;
                        let from = mycal::blocks::Key { source_id: source.into(), id: occurrence_id(id, start)? };
                        let event = self.mac.move_event(id, start, destination).await?;
                        let mut to = from.clone();
                        to.source_id = destination.into();
                        to.id = event["id"].as_str().context("Missing occurrence")?.to_owned();
                        self.move_links(&from, &to).await?;
                    } else {
                        self.move_original(first, destination).await?;
                    }
                    self.changed();
                }
                "setWorkingLocation" | "respond" => {
                    let (source, id) = key(first)?;
                    ensure!(
                        !source.starts_with("mac:"),
                        unsupported("macOS does not let apps answer invitations. Answer in Calendar.")
                    );
                    if name == "respond" {
                        ensure!(
                            matches!(string(1)?, "accepted" | "declined" | "maybe")
                                && matches!(string(2)?, "all" | "this")
                                && (args[3].is_null() || args[3].is_string()),
                            "Invalid reply."
                        );
                        ensure!(!source.starts_with("icloud:") || args[3].is_null(), unsupported("iCloud does not support reply notes in MyCal."));
                    } else {
                        ensure!(
                            args.get(1).is_some()
                                && !missing.contains(&1)
                                && (args[1].is_null()
                                    || matches!(text(&args[1], "kind"), "home" | "office" | "other")),
                            "Invalid working location."
                        );
                    }
                    let guard = self.sync.lock().await;
                    self.before_direct_write(source).await?;
                    let _blocks = self.block_pass.lock().await;
                    let access = self.account_gate(source).write_owned().await;
                    let result = if name == "respond" {
                        if source.starts_with("icloud:") {
                            self.cloud_for_write(source)
                                .await?
                                .respond(
                                    source,
                                    id,
                                    text(first, "revision"),
                                    string(1)?,
                                    args[2] == "all",
                                )
                                .await
                        } else {
                            self.google
                                .calendar(source)?
                                .respond(id, string(1)?, args[2] == "all", args[3].as_str())
                                .await
                        }
                    } else {
                        self.google
                            .calendar(source)?
                            .working_location(id, &args[1])
                            .await
                    };
                    self.after_write(source, result)?;
                    drop(access);
                    if let Err(error) = self.trigger_blocks(first) {
                        self.problem(&error.to_string());
                    }
                    drop(guard);
                    self.background(|this| async move { this.follow(false).await });
                    self.changed();
                }
                "setCalendarColor" => {
                    let source = string(0)?;
                    if source.starts_with("ics:") {
                        if self.db().0.execute(
                            "UPDATE feeds SET color=? WHERE source_id=?",
                            [string(1)?, source],
                        )? == 0 {
                            return Err(invalid("That calendar is no longer in MyCal."));
                        }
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
                    let saved = name == "lookUpPerson" && flag(1)?;
                    self.person(name, string(0)?, saved).await?
                }
                "searchPeople" | "searchEvents" | "searchContacts" | "searchPlaces" | "searchRooms" => {
                    if name == "searchPlaces" {
                        flag(1)?;
                    }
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
                    return self.command_line(name).await
                }
                "listFeeds" => return self.feeds(),
                "heldBlocks" => return self.asked_blocks(None),
                "blocksFromAccount" => {
                    let id = string(0)?;
                    return self.asked_blocks(Some(id));
                }
                "answerHeldBlocks" => {
                    ensure!(matches!(string(0)?, "delete" | "keep"), "Invalid choice");
                    let _guard = self.sync.lock().await;
                    let _blocks = self.block_pass.lock().await;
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
                    let source = string(0)?;
                    let _guard = if source.starts_with("mac:") {
                        None
                    } else {
                        let guard = self.sync.lock().await;
                        self.before_direct_write(source).await?;
                        Some((guard, self.account_gate(source).write_owned().await))
                    };
                    return self
                        .import_events(source, events, items(&args[2]))
                        .await;
                }
                "previewFeed" => return self.add_feed(string(0)?, None).await,
                "addFeed" => return self.add_feed(string(0)?, Some(string(1)?)).await,
                "removeFeed" => {
                    self.db()
                        .0
                        .execute("DELETE FROM feeds WHERE source_id=?", [string(0)?])?;
                    self.feed_cache.remove(string(0)?);
                    self.feed_headers.lock().unwrap().remove(string(0)?);
                    self.feed_errors.lock().unwrap().remove(string(0)?);
                    self.changed();
                }
                "renameFeed" => {
                    let title = string(1)?.trim();
                    if title.is_empty() {
                        return Err(invalid("A calendar needs a name."));
                    }
                    if self.db().0.execute(
                        "UPDATE feeds SET title=? WHERE source_id=?",
                        [title, string(0)?],
                    )? == 0 {
                        return Err(invalid("That calendar is no longer in MyCal."));
                    }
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
                                agenda::valid_preferences("notifications.json", first),
                                "Invalid notifications"
                            );
                            "notifications.json"
                        }
                        _ => {
                            ensure!(
                                agenda::valid_preferences("menu-bar.json", first),
                                "Invalid menu preferences"
                            );
                            "menu-bar.json"
                        }
                    };
                    if name == "setCalendarList" {
                        self.set_calendars(items(first));
                    } else {
                        self.set_agenda_preferences(file, first);
                    }
                }
                "setFeedRefreshMinutes" => {
                    let minutes = first
                        .as_i64()
                        .filter(|n| (1..=1440).contains(n))
                        .context("Invalid refresh interval")?;
                    if self.feed_minutes()? != minutes {
                        self.db().save_setting("feed-refresh-minutes", &minutes.to_string())?;
                        self.feed_timer.notify_one();
                    }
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
    fn malformed_google_client_errors_never_quote_the_input() {
        for input in [
            json!("synthetic-secret"),
            json!({"id":"a","secret":{"value":"synthetic-secret"}}),
        ] {
            let error = google_client(&input).err().unwrap();
            assert_eq!(error.to_string(), "Invalid Google client details.");
            assert!(!format!("{error:?}").contains("synthetic-secret"));
        }
        assert!(google_client(&Value::Null).unwrap().is_none());
    }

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
