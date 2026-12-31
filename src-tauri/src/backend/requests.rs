use super::*;
use crate::queue::{basics, fields, strings};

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
                        .account(first.as_str().unwrap_or_default())?
                        .filter(|a| a.provider == "google")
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
                "requestMacContacts" => {
                    self.mac.read(&["contacts-request"]).await?;
                }
                "secondaryDates" => {
                    let start = i32::try_from(args[2].as_i64().context("Expected first day")?)?;
                    let dates = crate::native::secondary_dates(string(0)?, string(1)?, start)?;
                    ensure!(!dates.is_empty(), "Invalid calendar or date");
                    return Ok(json!(dates));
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
                    let temp = format!("pending-{}", uuid::Uuid::new_v4().simple());
                    return self
                        .submit(json!({"kind":"create","sourceId":source,"tempId":temp,"fields":args[1]})).await;
                }
                "updateEvent" => {
                    key(first)?;
                    fields(&first["fields"])?;
                    fields(&first["previous"])?;
                    ensure!(
                        matches!(text(first, "scope"), "this" | "all"),
                        "Invalid edit scope"
                    );
                        return self.submit(json!({"kind":"update","change":first})).await;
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
                        let mut write =
                            json!({"kind":"delete","sourceId":source,"id":id,"start":start,"scope":scope});
                        for (i, key) in [(4, "notifyGuests"), (5, "revision"), (6, "uid")] {
                            if !args[i].is_null() {
                                write[key] = args[i].clone()
                            }
                        }
                        ensure!(
                            !text(&write, "uid").is_empty(),
                            crate::network::Refusal(412, "MyCal cannot tell which event this was. Open it and delete it again.".into())
                        );
                        return self.submit(write).await;
                }
                "repeatOf" => {
                    let (source, id) = key(first)?;
                    let _access = self.read_account(source).await;
                    let result = if source.starts_with("icloud:") {
                        self.cloud(source, false).await?.repeat(source, id).await
                    } else {
                        self.google.calendar(source)?.repeat(id).await
                    };
                    return self.reached(source, result);
                }
                "moveEvent" => {
                    let (source, _) = key(first)?;
                    let destination = string(1)?;
                    ensure!(
                        source.split_once('/').is_some_and(|(account,_)| destination.split_once('/').is_some_and(|(to,_)| account == to)),
                        unsupported("Events can only move between calendars of one account.")
                    );
                    self.move_original(first, destination).await?;
                    self.changed();
                }
                "setWorkingLocation" | "respond" => {
                    let (source, id) = key(first)?;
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
                        if !self.db().color_feed(source, string(1)?)? {
                            return Err(invalid("That calendar is no longer in MyCal."));
                        }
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
                        crate::blocks::Key::from(first)?,
                        &args[1],
                        string(2)?,
                        string(3)?,
                    )
                    .await?;
                }
                "removeBlock" => {
                    self.remove_block(crate::blocks::Key::from(first)?, &args[1])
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
                    let _guard = self.sync.lock().await;
                    self.before_direct_write(source).await?;
                    let _account = self.account_gate(source).write_owned().await;
                    return self
                        .import_events(source, events, items(&args[2]))
                        .await;
                }
                "previewFeed" => return self.add_feed(string(0)?, None).await,
                "addFeed" => return self.add_feed(string(0)?, Some(string(1)?)).await,
                "removeFeed" => {
                    self.db().remove_feed(string(0)?)?;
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
                    if !self.db().rename_feed(string(0)?, title)? {
                        return Err(invalid("That calendar is no longer in MyCal."));
                    }
                }
                "takeOpenedLink" => return Ok(self.opened.lock().unwrap().take()),
                "takeEventToShow" => return Ok(self.selected.lock().unwrap().take()),
                "copyText" => self.copy(string(0)?).await?,
                "copyDebugInfo" => self.debug().await?,
                "noteProblem" => self.problem(&format!("Window: {}", string(0)?)),
                "appVersion" => return Ok(json!(self.host.version())),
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
                    self.host.native(json!({"op":op,"value":first}));
                }
                "setCalendarList" => {
                    ensure!(
                        list(first, |v| ["sourceId", "title", "color"]
                            .iter()
                            .all(|&key| v[key].is_string())),
                        "Invalid calendars"
                    );
                    self.set_calendars(items(first));
                }
                "setMenuBar" | "setNotifications" => {
                    let (file, invalid) = if name == "setMenuBar" {
                        ("menu-bar.json", "Invalid menu preferences")
                    } else {
                        ("notifications.json", "Invalid notifications")
                    };
                    ensure!(agenda::valid_preferences(file, first), invalid);
                    self.set_agenda_preferences(file, first);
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
