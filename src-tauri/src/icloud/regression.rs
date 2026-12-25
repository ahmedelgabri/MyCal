use super::*;
use crate::{queue::Pending, Range};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::TcpListener,
    task::JoinHandle,
};

const READ_BACK: &str = "echo previous PUT";
const SOURCE: &str = "icloud:test/home";
const TAG: &str = "\"one\"";
const ITEM: &str = "BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:item\nDTSTART:20260322T080000Z\nDTEND:20260322T090000Z\nEND:VEVENT\nEND:VCALENDAR";
const SERIES: &str = "BEGIN:VCALENDAR
BEGIN:VTIMEZONE
TZID:Europe/Berlin
BEGIN:STANDARD
DTSTART:20251026T030000
TZOFFSETFROM:+0200
TZOFFSETTO:+0100
END:STANDARD
BEGIN:DAYLIGHT
DTSTART:20260329T020000
TZOFFSETFROM:+0100
TZOFFSETTO:+0200
END:DAYLIGHT
END:VTIMEZONE
BEGIN:VEVENT\nUID:item\nDTSTART;TZID=Europe/Berlin:20260322T090000\nDTEND;TZID=Europe/Berlin:20260322T100000\nRRULE:FREQ=WEEKLY;COUNT=3\nEND:VEVENT\nEND:VCALENDAR";
const SLOT: &str = "2026-03-29T07:00:00.000Z";

// A script of responses for the real DAV client. Status zero drops the response.
async fn fixture(
    replies: Vec<(u16, String)>,
) -> Result<(Session, JoinHandle<Result<Vec<String>>>)> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let local = Url::parse(&format!("http://{}/", listener.local_addr()?))?;
    let task = tokio::spawn(async move {
        let mut requests = vec![];
        for (status, data) in replies {
            let (mut socket, _) =
                tokio::time::timeout(std::time::Duration::from_secs(5), listener.accept())
                    .await??;
            let mut reader = BufReader::new(&mut socket);
            let mut headers = String::new();
            while reader.read_line(&mut headers).await? > 0 && !headers.ends_with("\r\n\r\n") {}
            let size = headers
                .to_ascii_lowercase()
                .lines()
                .find_map(|s| s.strip_prefix("content-length: "))
                .unwrap_or("0")
                .parse()?;
            let mut bytes = vec![0; size];
            reader.read_exact(&mut bytes).await?;
            requests.push(headers + &String::from_utf8(bytes)?);
            let data = if data == READ_BACK {
                let put = &requests[requests.len() - 2];
                ensure!(
                    put.starts_with("PUT ") && requests.last().unwrap().starts_with("GET "),
                    "Missing read-back"
                );
                sent(put).to_owned()
            } else {
                data
            };
            if status != 0 {
                socket.write_all(format!("HTTP/1.1 {status} Fixture\r\nETag: {TAG}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{data}",data.len()).as_bytes()).await?;
            }
        }
        Ok(requests)
    });
    let home = Url::parse(ROOT)?;
    let mut collections = HashMap::new();
    for id in ["home", "other"] {
        collections.insert(
            id.into(),
            Collection {
                url: home.join(&format!("{id}/"))?,
                create: true,
                edit: true,
                remove: true,
                own: true,
                delta: true,
                invite: true,
                reply: true,
                movable: true,
            },
        );
    }
    let session = Session {
        dav: Dav {
            http: network::client(true)?,
            fixture: Some(local),
            email: "user@example.test".into(),
            password: String::new(),
        },
        account: "icloud:test".into(),
        addresses: HashSet::from(["user@example.test".into(), "alias@example.test".into()]),
        home,
        outbox: None,
        collections,
        calendars: vec![],
    };
    Ok((session, task))
}

fn month() -> Result<Range> {
    Range::parse("2026-03-01", "2026-05-01")
}
fn sent(request: &str) -> &str {
    request.split_once("\r\n\r\n").unwrap().1
}

#[tokio::test]
async fn sync_depth_is_zero_and_an_unavailable_delta_falls_back_to_a_full_report() -> Result<()> {
    let empty = format!("<d:multistatus {NS}/>");
    let (session, requests) = fixture(vec![
        (400, String::new()),
        (405, String::new()),
        (207, empty),
    ])
    .await?;
    assert!(session.sync(SOURCE, month()?, "old").await?.is_none());
    assert!(session.collection_token(SOURCE).await?.is_none());
    let report = session.read_range(SOURCE, month()?).await?;
    assert!(report.token.is_none() && report.changed.is_none());
    let requests = requests.await??;
    assert!(requests[0]
        .to_ascii_lowercase()
        .contains("\r\ndepth: 0\r\n"));
    assert!(sent(&requests[0]).contains("<d:sync-level>1</d:sync-level>"));
    assert!(requests[2]
        .to_ascii_lowercase()
        .contains("\r\ndepth: 1\r\n"));
    Ok(())
}

#[tokio::test]
async fn block_tag_round_trips_escaped_text_and_empty_values() -> Result<()> {
    let (session, requests) = fixture(vec![(201, String::new()), (200, READ_BACK.into())]).await?;
    let tag = json!({"id":"a,b;c.ics","slot":"","src":"\"x\\n,y;z\""});
    let fields =
        json!({"start":"2026-03-26","end":"2026-03-27","title":"Busy","busy":true,"allDay":true});
    session
        .block_body(SOURCE, "item.ics", None, "item", &fields, &tag)
        .await?;
    let requests = requests.await??;
    let rows = session.project(SOURCE, "item.ics", TAG, sent(&requests[0]), month()?)?;
    for k in ["id", "slot", "src"] {
        assert_eq!(rows[0]["tag"][k], tag[k]);
    }
    assert_eq!(rows[0]["movable"], false);
    Ok(())
}

fn edit_item() -> Pending {
    let previous = json!({"title":"Event", "busy":true, "allDay":false,
        "start":"2026-03-22T08:00:00Z", "end":"2026-03-22T09:00:00Z"});
    let mut fields = previous.clone();
    fields["title"] = json!("Edited");
    Pending {
        key: 0,
        write: json!({"kind":"update", "change":{
            "sourceId":SOURCE, "id":"item.ics", "revision":TAG, "scope":"this",
            "previous":previous, "fields":fields
        }}),
    }
}

fn delete_item(key: i64) -> Pending {
    Pending {
        key,
        write: json!({"kind":"delete", "sourceId":SOURCE, "id":"item.ics", "scope":"this",
            "start":"2026-03-22T08:00:00Z", "revision":TAG, "uid":"item", "icloud":{"uid":"item"}}),
    }
}

#[tokio::test]
async fn only_a_direct_write_can_recover_an_evicted_base_at_the_shown_revision() -> Result<()> {
    let (session, requests) = fixture(vec![
        (200, ITEM.into()),
        (204, String::new()),
        (200, READ_BACK.into()),
        (200, ITEM.into()),
        (200, ITEM.replace("UID:item", "UID:replacement")),
    ])
    .await?;
    let mut edit = edit_item();
    assert_eq!(session.perform(&mut edit, |_| Ok(())).await?, (None, true));
    assert_eq!(edit.write["icloud"]["uid"], "item");
    let mut stale = edit_item();
    stale.write["change"]["revision"] = json!("\"old\"");
    let mut delete = delete_item(0);
    delete.write.as_object_mut().unwrap().remove("icloud");
    for mut row in [stale, delete] {
        let error = session
            .perform(&mut row, |_| panic!("unsafe write"))
            .await
            .unwrap_err();
        assert_eq!(network::status(&error), Some(412));
    }
    let mut queued = edit_item();
    queued.key = 1;
    let error = session
        .perform(&mut queued, |_| panic!("missing base"))
        .await
        .unwrap_err();
    assert_eq!(network::status(&error), Some(412));
    let requests = requests.await??;
    assert!(requests[1].starts_with("PUT /home/item.ics "));
    assert!(requests[1]
        .to_lowercase()
        .contains(&format!("\r\nif-match: {TAG}\r\n")));
    assert!(sent(&requests[1]).contains("SUMMARY:Edited"));
    Ok(())
}

#[tokio::test]
async fn only_an_acknowledged_delete_can_authorize_block_removal() -> Result<()> {
    for key in [0, 1] {
        for (status, acknowledged) in [(0, false), (204, true)] {
            let (session, requests) = fixture(vec![
                (200, ITEM.into()),
                (status, String::new()),
                (404, String::new()),
            ])
            .await?;
            let mut row = delete_item(key);
            assert_eq!(
                session.perform(&mut row, |_| Ok(())).await?,
                (None, acknowledged)
            );
            assert!(requests.await??[1].starts_with("DELETE "));
        }
    }
    let (session, requests) = fixture(vec![(200, ITEM.into()), (404, String::new())]).await?;
    let error = session
        .perform(&mut delete_item(1), |_| Ok(()))
        .await
        .unwrap_err();
    assert_eq!(network::status(&error), Some(404));
    assert!(requests.await??[1].starts_with("DELETE "));
    Ok(())
}

#[tokio::test]
async fn a_checkpoint_cannot_prove_delete_acknowledgement_after_restart() -> Result<()> {
    let (session, requests) = fixture(vec![
        (200, ITEM.into()),
        (204, String::new()),
        (503, String::new()),
    ])
    .await?;
    let checkpoint = std::cell::RefCell::new(Value::Null);
    let mut row = delete_item(1);
    let error = session
        .perform(&mut row, |row| {
            checkpoint.replace(row.write.clone());
            Ok(())
        })
        .await
        .unwrap_err();
    assert!(network::retry(&error));
    assert!(requests.await??[1].starts_with("DELETE "));
    let (session, requests) = fixture(vec![(404, String::new())]).await?;
    let mut row = Pending {
        key: 1,
        write: checkpoint.into_inner(),
    };
    assert_eq!(
        session
            .perform(&mut row, |_| panic!("must not resend"))
            .await?,
        (None, false)
    );
    assert!(requests.await??[0].starts_with("GET "));
    Ok(())
}

#[tokio::test]
async fn guest_edits_keep_owned_attendees_but_refuse_other_principals() -> Result<()> {
    for (address, owned) in [
        ("/123/", true),
        ("mailto:alias@example.test", true),
        ("/other/", false),
    ] {
        let attendee = format!("ATTENDEE;EMAIL=user@example.test;PARTSTAT=ACCEPTED:{address}");
        let data = ITEM.replace(
            "END:VEVENT",
            &format!("ORGANIZER:mailto:user@example.test\n{attendee}\nEND:VEVENT"),
        );
        let mut replies = vec![(200, data)];
        if owned {
            replies.extend([(204, String::new()), (200, READ_BACK.into())]);
        }
        let (mut session, requests) = fixture(replies).await?;
        session.addresses.insert("principal:/123/".into());
        let mut row = edit_item();
        row.write["icloud"] = json!({"uid":"item"});
        row.write["change"]["fields"]["guests"] = json!(["new@example.test"]);
        row.write["change"]["fields"]["notifyGuests"] = json!(true);
        let result = session.perform(&mut row, |_| Ok(())).await;
        let requests = requests.await??;
        if owned {
            assert_eq!(result?, (None, true));
            let body = sent(&requests[1]);
            assert!(crate::ics::unfold(body).contains(&attendee));
            assert!(body.contains("mailto:new@example.test"));
        } else {
            assert!(result.unwrap_err().to_string().contains("guest list"));
            assert_eq!(requests.len(), 1);
        }
    }
    Ok(())
}

fn shift() -> Pending {
    Pending {
        key: 0,
        write: json!({"icloud":{"uid":"item"},"kind":"update","change":{
            "id":format!("item.ics/{SLOT}"),"sourceId":SOURCE,"revision":TAG,"scope":"all",
            "previous":{"start":SLOT,"end":"2026-03-29T08:00:00.000Z","allDay":false,"title":"Event","busy":true},
            "fields":{"start":"2026-03-29T08:00:00.000Z","end":"2026-03-29T09:00:00.000Z","allDay":false,"title":"Event","busy":true}
        }}),
    }
}

#[tokio::test]
async fn time_only_series_edit_preserves_the_master_clock_across_dst() -> Result<()> {
    let (session, requests) = fixture(vec![
        (200, SERIES.into()),
        (204, String::new()),
        (200, READ_BACK.into()),
    ])
    .await?;
    session.perform(&mut shift(), |_| Ok(())).await?;
    let requests = requests.await??;
    let data = sent(&requests[1]);
    assert!(data.contains("DTSTART;TZID=Europe/Berlin:20260322T100000"));
    assert_eq!(data.matches("BEGIN:VTIMEZONE").count(), 1);
    let rows = session.project(SOURCE, "item.ics", TAG, data, month()?)?;
    assert_eq!(rows.len(), 3);
    assert_eq!(rows[0]["start"], "2026-03-22T09:00:00.000Z");
    assert_eq!(rows[1]["start"], "2026-03-29T08:00:00.000Z");
    Ok(())
}

#[tokio::test]
async fn series_edits_never_detach_or_erase_exceptions() -> Result<()> {
    let moved = "END:VEVENT\nBEGIN:VEVENT\nUID:item\nRECURRENCE-ID:20260405T070000Z\nDTSTART:20260405T140000Z";
    for extra in ["EXDATE:20260405T070000Z", "RDATE:20260408T070000Z", moved] {
        let body = SERIES.replace("END:VEVENT", &format!("{extra}\nEND:VEVENT"));
        for remove_rule in [false, true] {
            let mut row = shift();
            if remove_rule {
                let change = &mut row.write["change"];
                change["fields"] = change["previous"].clone();
                change["fields"]["repeat"] = Value::Null;
            }
            let (session, requests) = fixture(vec![(200, body.clone())]).await?;
            let result = session
                .perform(&mut row, |_| panic!("unsafe write prepared"))
                .await;
            assert!(result.unwrap_err().to_string().contains("one occurrence"));
            assert_eq!(requests.await??.len(), 1);
        }
    }
    Ok(())
}

#[tokio::test]
async fn deleting_a_moved_override_excludes_only_its_original_slot() -> Result<()> {
    let body=SERIES.replace("END:VCALENDAR", "BEGIN:VEVENT\nUID:item\nRECURRENCE-ID:20260329T070000Z\nDTSTART:20260401T150000Z\nEND:VEVENT\nEND:VCALENDAR");
    let (session, requests) = fixture(vec![
        (200, body),
        (204, String::new()),
        (200, READ_BACK.into()),
    ])
    .await?;
    let mut row = Pending {
        key: 0,
        write: json!({"kind":"delete","sourceId":SOURCE,"id":format!("item.ics/{SLOT}"),"revision":TAG,"uid":"item","icloud":{"uid":"item"},"scope":"this","start":"2026-04-01T15:00:00.000Z"}),
    };
    assert_eq!(session.perform(&mut row, |_| Ok(())).await?, (None, true));
    let requests = requests.await??;
    let body = sent(&requests[1]);
    assert!(body.contains("EXDATE;TZID=Europe/Berlin:20260329T090000"));
    assert!(!body.contains("RECURRENCE-ID"));
    assert_eq!(
        session
            .project(SOURCE, "item.ics", TAG, body, month()?)?
            .len(),
        2
    );
    Ok(())
}

#[tokio::test]
async fn a_single_reply_keeps_alarm_properties_and_the_original_slot() -> Result<()> {
    let data=SERIES.replace("END:VEVENT", "ORGANIZER:mailto:host@example.test\nATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:alias@example.test\nBEGIN:VALARM\nACTION:EMAIL\nATTENDEE:mailto:alias@example.test\nDURATION:PT5M\nTRIGGER:-PT15M\nEND:VALARM\nEND:VEVENT");
    let (session, requests) = fixture(vec![
        (200, data),
        (204, String::new()),
        (200, READ_BACK.into()),
    ])
    .await?;
    session
        .respond(SOURCE, &format!("item.ics/{SLOT}"), TAG, "accepted", false)
        .await?;
    let requests = requests.await??;
    let data = sent(&requests[1]);
    assert_eq!(data.matches("DURATION:PT5M").count(), 2);
    assert_eq!(data.matches("PARTSTAT=ACCEPTED").count(), 1);
    assert!(data.contains("RECURRENCE-ID;TZID=Europe/Berlin:20260329T090000"));
    let rows = session.project(SOURCE, "item.ics", TAG, data, month()?)?;
    assert_eq!(rows.len(), 3);
    assert_eq!(
        rows.iter().find(|row| row["start"] == SLOT).unwrap()["response"],
        "accepted"
    );
    Ok(())
}

#[tokio::test]
async fn move_confirms_both_sides_after_a_lost_response() -> Result<()> {
    for (moved, success) in [
        (ITEM.to_owned(), true),
        (ITEM.replace("UID:item", "UID:other"), false),
    ] {
        let (session, requests) = fixture(vec![
            (200, ITEM.into()),
            (0, String::new()),
            (404, String::new()),
            (200, moved),
        ])
        .await?;
        let result = session
            .move_event(SOURCE, "item.ics", TAG, "icloud:test/other")
            .await;
        assert_eq!(result.is_ok(), success);
        let requests = requests.await??;
        assert!(requests[1].starts_with("MOVE "));
        assert!(requests[2].starts_with("GET /home/"));
        assert!(requests[3].starts_with("GET /other/"));
    }
    Ok(())
}

#[test]
fn new_series_include_every_referenced_zone_and_reject_unknown_zones() -> Result<()> {
    let mut fields = json!({"start":"2026-03-22T08:00:00Z","end":"2026-03-22T09:00:00Z","allDay":false,"timeZone":"Europe/Berlin","series":{"lines":["RRULE:FREQ=WEEKLY;COUNT=4", "RDATE;TZID=America/New_York:20260323T090000"],"skipped":[SLOT]}});
    let data = changes::fresh("item", &fields, "")?;
    assert!(data.contains("TZID:America/New_York\r\n"));
    assert!(data.contains("TZID:Europe/Berlin\r\n"));
    assert!(data.contains("EXDATE;TZID=Europe/Berlin:20260329T090000"));
    fields["timeZone"] = json!("Unsupported/Custom");
    assert!(changes::fresh("item", &fields, "").is_err());
    Ok(())
}

#[test]
fn outbox_permissions_must_belong_to_the_requested_url_and_namespace() -> Result<()> {
    let xml = format!(
        r#"<d:multistatus {NS}><d:response><d:href>/box/</d:href><d:propstat><d:prop><d:current-user-privilege-set><d:privilege><c:schedule-send-reply/></d:privilege><d:privilege><d:schedule-send-invite/></d:privilege></d:current-user-privilege-set></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>"#
    );
    let root = Url::parse(ROOT)?;
    assert_eq!(
        outbox_permissions(&xml, &root.join("box/")?)?,
        HashSet::from(["schedule-send-reply".into()])
    );
    assert!(outbox_permissions(&xml, &root.join("wrong/")?).is_err());
    Ok(())
}

#[test]
fn cancelled_masters_suppress_overrides_and_ambiguous_instances_are_rejected() -> Result<()> {
    let moved="BEGIN:VEVENT\nUID:item\nRECURRENCE-ID:20260329T070000Z\nDTSTART:20260329T150000Z\nEND:VEVENT";
    let data = SERIES.replace("END:VCALENDAR", &format!("{moved}\nEND:VCALENDAR"));
    let cancelled = Calendar::resource(&data.replace("RRULE:", "STATUS:CANCELLED\nRRULE:"))?;
    assert!(cancelled.expand(SOURCE, month()?)?.is_empty());
    assert!(cancelled.import()?.is_empty());
    assert!(Calendar::resource(&data.replace(moved, &format!("{moved}\n{moved}"))).is_err());
    assert!(Calendar::resource(
        &data.replace("RECURRENCE-ID:", "RECURRENCE-ID;RANGE=THISANDFUTURE:")
    )
    .is_err());
    Ok(())
}

#[tokio::test]
async fn a_refused_create_is_safe_to_retry_after_reauthentication() -> Result<()> {
    for (status, uncertain) in [(401, false), (429, false), (503, true)] {
        let mut replies = vec![(404, String::new()), (status, String::new())];
        if uncertain {
            replies.push((404, String::new()));
        }
        let (session, requests) = fixture(replies).await?;
        let mut row = Pending {
            key: 1,
            write: json!({"kind":"create","sourceId":SOURCE,"icloud":{"uid":"item"},"fields":{"start":"2026-03-26","end":"2026-03-27","allDay":true,"busy":true,"title":"Pending"}}),
        };
        let checkpoint = std::cell::Cell::new(false);
        let result = session
            .perform(&mut row, |row| {
                checkpoint.set(row.write["icloud"]["attempt"].is_object());
                Ok(())
            })
            .await;
        let error = result.unwrap_err();
        if uncertain {
            assert!(error.to_string().contains("may have applied"));
        } else {
            assert_eq!(network::status(&error), Some(status));
        }
        assert_eq!(checkpoint.get(), uncertain);
        assert_eq!(requests.await??.len(), if uncertain { 3 } else { 2 });
    }
    Ok(())
}

#[tokio::test]
async fn block_facts_distinguish_skipped_occurrences_from_missing_slots() -> Result<()> {
    let (session, server) = fixture(vec![]).await?;
    let id = format!("item.ics/{SLOT}");
    let event = session.fact(SOURCE, &id, TAG, SERIES)?;
    assert_eq!(event["slot"], SLOT);
    assert_eq!(event["series"], "item.ics");
    let skipped = SERIES.replace(
        "END:VEVENT",
        "EXDATE;TZID=Europe/Berlin:20260329T090000\nEND:VEVENT",
    );
    let cancelled = session.fact(SOURCE, &id, TAG, &skipped)?;
    assert_eq!(cancelled["cancelled"], true);
    assert_eq!(cancelled["uid"], "item");
    assert_eq!(cancelled["slot"], SLOT);
    assert!(session
        .fact(SOURCE, &id, TAG, &SERIES.replace("COUNT=3", "COUNT=1"))
        .is_err());
    let future = ITEM.replace("2026", "2040");
    assert_eq!(
        session.fact(SOURCE, "item.ics", TAG, &future)?["uid"],
        "item"
    );
    server.await??;
    Ok(())
}

fn member_xml(name: &str, data: &str) -> String {
    format!(
        r#"<d:response><d:href>/home/{name}</d:href><d:propstat><d:prop><d:getetag>{TAG}</d:getetag><c:calendar-data><![CDATA[{data}]]></c:calendar-data></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>"#
    )
}

#[tokio::test]
async fn report_isolates_bad_resources_but_not_bad_dav_envelopes() -> Result<()> {
    let good = member_xml("valid:1,2=3%25.ics", ITEM);
    let bad = member_xml("bad.ics", &ITEM.replace("UID:item\n", ""));
    let orphan = member_xml(
        "orphan.ics",
        &ITEM.replace("END:VEVENT", "RECURRENCE-ID:20260322T080000Z\nEND:VEVENT"),
    );
    let xml = |rows: &str| format!("<d:multistatus {NS}>{rows}</d:multistatus>");
    let invalid = [
        format!("{good}{good}"),
        good.replace("d:getetag", "c:getetag"),
        good.replace("HTTP/1.1 200", "HTTP/1.1 404"),
        good.replace("HTTP/1.1", "invalid"),
        format!("{good}<d:error/>"),
        format!("{good}<d:sync-token/><d:sync-token/>"),
    ];
    let mut replies = vec![(207, xml(&format!("{good}{bad}{orphan}")))];
    replies.extend(invalid.iter().map(|row| (207, xml(row))));
    let (session, requests) = fixture(replies).await?;
    let report = session.read_range(SOURCE, month()?).await?;
    assert_eq!(report.unreadable, ["bad.ics"]);
    assert_eq!(report.events.len(), 2);
    assert_eq!(report.events[0]["id"], "valid:1,2=3%25.ics");
    assert_eq!(report.events[0]["editable"], true);
    assert_eq!(report.events[1]["editable"], false);
    assert!(report.events[1].get("revision").is_none());
    for _ in invalid {
        assert!(session.read_range(SOURCE, month()?).await.is_err());
    }
    requests.await??;
    Ok(())
}

#[tokio::test]
async fn truncated_or_unreadable_delta_requests_a_snapshot_but_auth_errors_surface() -> Result<()> {
    let xml = |rows: &str| format!("<d:multistatus {NS}>{rows}</d:multistatus>");
    let member = member_xml("a.ics", ITEM);
    let delta = xml(&format!("{member}<d:sync-token>new</d:sync-token>"));
    let (session, requests) = fixture(vec![
        (207, xml(&member)),
        (207, delta.clone()),
        (207, xml(&member_xml("a.ics", "invalid"))),
        (207, delta),
        (207, xml(&member)),
        (401, String::new()),
    ])
    .await?;
    for _ in 0..2 {
        assert!(session.sync(SOURCE, month()?, "old").await?.is_none());
    }
    let fresh = session.sync(SOURCE, month()?, "old").await?.unwrap();
    assert_eq!(fresh.token.as_deref(), Some("new"));
    assert_eq!(fresh.changed.unwrap(), ["a.ics"]);
    assert_eq!(fresh.events[0]["id"], "a.ics");
    assert_eq!(
        network::status(&session.sync(SOURCE, month()?, "new").await.err().unwrap()),
        Some(401)
    );
    requests.await??;
    Ok(())
}

#[tokio::test]
async fn uncertain_create_requires_exact_content_and_import_reuse_requires_no_meeting() -> Result<()>
{
    let fields = json!({"title":"Original","start":"2026-03-26","end":"2026-03-27","allDay":true,"busy":true});
    for (body, ok) in [(READ_BACK, true), (ITEM, false)] {
        let (session, requests) = fixture(vec![
            (404, String::new()),
            (0, String::new()),
            (200, body.into()),
        ])
        .await?;
        let mut row = Pending {
            key: 1,
            write: json!({"kind":"create","sourceId":SOURCE,"icloud":{"uid":"item"},"fields":fields}),
        };
        assert_eq!(session.perform(&mut row, |_| Ok(())).await.is_ok(), ok);
        assert_eq!(requests.await??.len(), 3);
    }
    for (body, ok) in [
        (ITEM.to_owned(), true),
        (
            ITEM.replace("UID:item", "UID:item\nORGANIZER:mailto:host@example.test"),
            false,
        ),
    ] {
        let (session, requests) = fixture(vec![(412, String::new()), (200, body)]).await?;
        assert_eq!(
            session.import(SOURCE, "item", &fields, true).await.is_ok(),
            ok
        );
        assert_eq!(requests.await??.len(), 2);
    }
    Ok(())
}

#[tokio::test]
async fn until_moves_with_the_series_clock_and_preserves_the_last_occurrence() -> Result<()> {
    for (start, end, until, expected) in [
        ("2026-03-22", "2026-03-23", "20260324", "20260325"),
        (
            "2026-03-22T08:00:00.000Z",
            "2026-03-22T09:00:00.000Z",
            "20260324T080000Z",
            "20260325T080000Z",
        ),
    ] {
        let all = start.len() == 10;
        let data = if all {
            ITEM.replace("DTSTART:20260322T080000Z", "DTSTART;VALUE=DATE:20260322")
                .replace("DTEND:20260322T090000Z", "DTEND;VALUE=DATE:20260323")
        } else {
            ITEM.to_owned()
        };
        let data = data.replace(
            "END:VEVENT",
            &format!("RRULE:FREQ=DAILY;UNTIL={until}\nEND:VEVENT"),
        );
        let (session, requests) = fixture(vec![
            (200, data),
            (204, String::new()),
            (200, READ_BACK.into()),
        ])
        .await?;
        let mut row = shift();
        row.write["change"]["id"] = json!(format!("item.ics/{start}"));
        row.write["change"]["previous"] =
            json!({"allDay":all,"start":start,"end":end,"title":"Event","busy":true});
        row.write["change"]["fields"] = json!({"allDay":all,"start":start.replace("03-22","03-23"),"end":if all {"2026-03-24"} else {"2026-03-23T09:00:00.000Z"},"title":"Event","busy":true});
        session.perform(&mut row, |_| Ok(())).await?;
        let requests = requests.await??;
        let body = sent(&requests[1]);
        assert!(body.contains(&format!("UNTIL={expected}")));
        assert_eq!(
            session
                .project(SOURCE, "item.ics", TAG, body, month()?)?
                .len(),
            3
        );
    }
    Ok(())
}

#[tokio::test]
async fn journalled_mutations_only_read_and_only_an_unchanged_edit_becomes_retryable() -> Result<()>
{
    let (session, requests) = fixture(vec![(200, ITEM.into()), (404, String::new())]).await?;
    let mut row = Pending {
        key: 1,
        write: json!({"kind":"update","icloud":{"uid":"item","attempt":{"digest":"unknown"}},"change":{"sourceId":SOURCE,"id":"a.ics","revision":TAG,"fields":{"title":"Changed"}}}),
    };
    let retry = session
        .perform(&mut row, |row| {
            ensure!(
                row.write["icloud"].get("attempt").is_none(),
                "Still pending"
            );
            Ok(())
        })
        .await
        .unwrap_err();
    assert_eq!(network::status(&retry), Some(503));
    assert!(retry.is::<changes::NotApplied>());
    row.write = json!({"kind":"create","sourceId":SOURCE,"icloud":{"uid":"item","attempt":{"digest":"unknown"}}});
    let unknown = session
        .perform(&mut row, |_| panic!("must not resend"))
        .await
        .unwrap_err();
    assert_eq!(network::status(&unknown), Some(0));
    assert!(requests.await??.iter().all(|r| r.starts_with("GET ")));
    Ok(())
}

#[tokio::test]
async fn verification_tries_another_calendar_but_stops_on_a_bad_password() -> Result<()> {
    for first in [403, 401] {
        let mut replies = vec![(first, String::new())];
        if first == 403 {
            replies.push((207, format!("<d:multistatus {NS}/>")));
        }
        let (mut session, requests) = fixture(replies).await?;
        session.calendars = vec![json!({"id":"home"}), json!({"id":"other"})];
        let result = session.verify().await;
        if first == 403 {
            result?;
        } else {
            assert_eq!(network::status(&result.unwrap_err()), Some(401));
        }
        assert_eq!(requests.await??.len(), if first == 403 { 2 } else { 1 });
    }
    Ok(())
}

#[tokio::test]
async fn advertised_principal_is_an_attendee_and_reply_requires_confirmation() -> Result<()> {
    let data=ITEM.replace("END:VEVENT", "ORGANIZER:mailto:host@example.test\nATTENDEE;EMAIL=user@example.test;PARTSTAT=NEEDS-ACTION:/principal/\nCONFERENCE:https://example.test/meet\nEND:VEVENT");
    let (mut session, requests) = fixture(vec![
        (200, data.clone()),
        (204, String::new()),
        (200, data.clone()),
    ])
    .await?;
    session.addresses.insert("principal:/principal/".into());
    let rows = session.project(SOURCE, "item.ics", TAG, &data, month()?)?;
    assert_eq!(rows[0]["guests"][0]["self"], true);
    assert_eq!(rows[0]["videoUrl"], "https://example.test/meet");
    assert_eq!(rows[0]["replyable"], true);
    let error = session
        .respond(SOURCE, "item.ics", TAG, "accepted", false)
        .await
        .unwrap_err();
    assert_eq!(network::status(&error), Some(0));
    assert!(sent(&requests.await??[1]).contains("PARTSTAT=ACCEPTED"));
    Ok(())
}
