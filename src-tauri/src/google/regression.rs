use super::*;
use crate::{network, profile::Account, queue::Pending};
use std::time::Duration;
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::TcpListener,
    time::timeout,
};

const ACCOUNT: &str = "google:test";
const SOURCE: &str = "google:test/main";

// Exercise the real credential exchange and Calendar client against an isolated
// loopback server. A new connection per reply keeps the script deterministic.
pub(super) async fn reply(listener: &TcpListener, status: u16, body: &str) -> Result<String> {
    let (mut socket, _) = timeout(Duration::from_secs(3), listener.accept()).await??;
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
    let response = format!(
        "HTTP/1.1 {status} Fixture\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    socket.write_all(response.as_bytes()).await?;
    Ok(headers + &String::from_utf8(bytes)?)
}

struct Fixture {
    _dir: tempfile::TempDir,
    api: Google,
    requests: tokio::task::JoinHandle<Result<Vec<String>>>,
}

async fn fixture(answers: Vec<(u16, String)>) -> Result<Fixture> {
    let dir = tempfile::tempdir()?;
    let profile = Arc::new(Profile::new(dir.path().into(), true)?);
    profile.save_account(
        Account {
            id: ACCOUNT.into(),
            email: "test@example.test".into(),
            provider: "google".into(),
        },
        "test",
    )?;
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let api = Google::new(
        profile,
        Some(Client {
            id: "fixture".into(),
            secret: "fixture".into(),
        }),
        Some(format!("http://{}", listener.local_addr()?)),
    )?;
    let requests = tokio::spawn(async move {
        let token = reply(
            &listener,
            200,
            r#"{"access_token":"test","expires_in":3600}"#,
        )
        .await?;
        assert!(token.starts_with("POST /token "));
        let mut requests = Vec::new();
        for (status, data) in answers {
            requests.push(reply(&listener, status, &data).await?);
        }
        Ok(requests)
    });
    Ok(Fixture {
        _dir: dir,
        api,
        requests,
    })
}

fn sent(request: &str) -> Result<Value> {
    Ok(serde_json::from_str(
        request.split_once("\r\n\r\n").context("Missing headers")?.1,
    )?)
}

#[tokio::test]
async fn delta_follows_cursors_and_keeps_cancellations_and_new_types_not_malformed_items(
) -> Result<()> {
    let first = json!({"nextPageToken":"a&b", "items":[
        {"id":"bad","start":10,"end":11},
        {"id":"new","eventType":"future","start":{"date":"2026-03-19"},"end":{"date":"2026-03-20"}},
        {"id":"broken","attendees":[{"self":"no"}],"start":{"date":"2026-03-19"},"end":{"date":"2026-03-20"}}
    ]});
    let last = json!({"nextSyncToken":"new", "defaultReminders":[],"items":[{"id":"gone","status":"cancelled"}]});
    let f = fixture(vec![(200, first.to_string()), (200, last.to_string())]).await?;
    let range = Range::parse("2026-03-01", "2026-04-01")?;
    let page = f.api.events(ACCOUNT, "main", range, Some("x+y")).await?;
    assert_eq!(page.rows.len(), 2);
    assert_eq!(page.rows[0]["id"], "new");
    assert_eq!(page.rows[1]["id"], "gone");
    assert_eq!(page.token.as_deref(), Some("new"));
    assert_eq!(page.reminders, Some(json!([])));
    let calls = f.requests.await??;
    for request in &calls {
        assert!(request.contains("syncToken=x%2By") && request.contains("fields=nextPageToken"));
        assert!(!request.contains("timeMin=") && !request.contains("timeMax="));
    }
    assert!(calls[1].contains("pageToken=a%26b"));
    Ok(())
}

#[tokio::test]
async fn a_list_410_invalidates_only_a_delta_cursor() -> Result<()> {
    let f = fixture(vec![(410, String::new()), (410, String::new())]).await?;
    let range = Range::parse("2026-03-01", "2026-04-01")?;
    for token in [Some("expired"), None] {
        let error = f
            .api
            .events(ACCOUNT, "main", range, token)
            .await
            .err()
            .context("List unexpectedly succeeded")?;
        assert_eq!(network::status(&error), token.map(|_| 410));
    }
    f.requests.await??;
    Ok(())
}

#[tokio::test]
async fn calendar_list_skips_bad_entries_and_preserves_overrides_and_explicit_meet_denial(
) -> Result<()> {
    let list = json!({"items":[{"id":"bad"}, {"id":"shared","summary":"Team","summaryOverride":"Work","accessRole":"writer","conferenceProperties":{"allowedConferenceSolutionTypes":[]}}, {"id":"main","primary":true,"summary":"Main","defaultReminders":[{"method":"email","minutes":1},{"method":"popup","minutes":5}]}]});
    let f = fixture(vec![
        (200, list.to_string()),
        (403, "{}".into()),
        (200, r#"{"items":[{"resourceEmail":""}]}"#.into()),
    ])
    .await?;
    let calendars = f.api.calendars(ACCOUNT).await?;
    assert_eq!(calendars.len(), 2);
    assert_eq!(calendars[0]["defaultReminders"], json!([5]));
    assert_eq!(
        calendars[1],
        json!({"id":"shared","title":"Work","writable":true,"canAddMeet":false})
    );
    assert_eq!(
        network::status(&f.api.rooms(ACCOUNT).await.unwrap_err()),
        Some(403)
    );
    assert!(f.api.rooms(ACCOUNT).await?.is_empty());
    f.requests.await??;
    Ok(())
}

#[tokio::test]
async fn only_204_confirms_a_held_delete_and_a_block_patch_requires_an_event() -> Result<()> {
    let held = json!({"id":"event","iCalUID":"uid","etag":"rev"}).to_string();
    let f = fixture(vec![
        (200, held.clone()),
        (202, String::new()),
        (200, held),
        (204, String::new()),
        (200, "null".into()),
        (204, String::new()),
    ])
    .await?;
    let cal = f.api.calendar(SOURCE)?;
    let write = json!({"id":"event","uid":"uid","scope":"this","notifyGuests":true});
    assert!(cal.delete(&write).await.is_err());
    cal.delete(&write).await?;
    assert!(cal
        .send(Method::DELETE, Some("event"), "", None, Some("rev"))
        .await
        .is_err());
    assert!(cal
        .send(
            Method::PATCH,
            Some("event"),
            "",
            Some(&json!({"extendedProperties":{"private":{}}})),
            Some("rev")
        )
        .await
        .is_err());
    let calls = f.requests.await??;
    assert!(
        calls[1].starts_with("DELETE /calendar/v3/calendars/main/events/event?sendUpdates=all ")
    );
    assert!(calls[3].to_ascii_lowercase().contains("if-match: rev"));
    Ok(())
}

#[tokio::test]
async fn duplicate_create_reads_back_the_same_id_and_reuses_the_meet_request_id() -> Result<()> {
    let saved = json!({"id":"abc","start":{"date":"2026-03-19"},"end":{"date":"2026-03-20"}});
    let f = fixture(vec![(409, "{}".into()), (200, saved.to_string())]).await?;
    let fields = json!({"title":"Call", "start":"2026-03-19", "end":"2026-03-20", "allDay":true, "busy":true, "createGoogleMeet":true, "guests":["guest@example.test"], "notifyGuests":false});
    let created = f.api.calendar(SOURCE)?.create("abc", &fields, true).await?;
    assert_eq!(created["id"], "abc");
    let calls = f.requests.await??;
    assert!(calls[0].contains("?sendUpdates=none&conferenceDataVersion=1"));
    assert!(calls[1].starts_with("GET /calendar/v3/calendars/main/events/abc "));
    let body = sent(&calls[0])?;
    assert_eq!(body["conferenceData"]["createRequest"]["requestId"], "abc");
    assert!(body.get("reminders").is_none());
    Ok(())
}

#[tokio::test]
async fn rsvp_preserves_other_attendees_and_unknown_fields() -> Result<()> {
    let other = json!({"email":"guest@example.test","optional":true,"responseStatus":"accepted","additionalGuests":1});
    let event =
        json!({"id":"event","attendees":[{"self":true,"responseStatus":"needsAction"},other]});
    let f = fixture(vec![(200, event.to_string()), (200, "done".into())]).await?;
    f.api
        .calendar(SOURCE)?
        .respond("event", "maybe", false, Some("later"))
        .await?;
    let calls = f.requests.await??;
    assert!(calls[1].contains("?sendUpdates=all"));
    assert_eq!(
        sent(&calls[1])?,
        json!({"attendees":[{"self":true,"responseStatus":"tentative","comment":"later"},other]})
    );
    Ok(())
}

#[tokio::test]
async fn series_move_is_checkpointed_once_and_preserves_skipped_days() -> Result<()> {
    let occurrence = json!({"id":"instance","recurringEventId":"master"});
    let mut master = json!({"id":"master","start":{"date":"2026-03-01"},"end":{"date":"2026-03-02"},"recurrence":["RRULE:FREQ=WEEKLY","EXDATE;VALUE=DATE:20260329"]});
    let original = master.to_string();
    master["start"]["date"] = json!("2026-03-02");
    master["end"]["date"] = json!("2026-03-03");
    let f = fixture(vec![
        (200, occurrence.to_string()),
        (200, original),
        (200, "{}".into()),
        (200, master.to_string()),
        (200, "{}".into()),
    ])
    .await?;
    let cal = f.api.calendar(SOURCE)?;
    let mut pending = Pending {
        key: 1,
        write: json!({"kind":"update","change":{"sourceId":SOURCE,"id":"instance","scope":"all",
            "previous":{"title":"A","start":"2026-03-08","end":"2026-03-09","allDay":true},
            "fields":{"title":"B","start":"2026-03-09","end":"2026-03-10","allDay":true,"repeat":{"unit":"day","interval":1}}
        }}),
    };
    let mut checkpoints = 0;
    for _ in 0..2 {
        cal.update(&mut pending, |saved| {
            checkpoints += 1;
            assert_eq!(saved.write["series"]["masterId"], "master");
            Ok(())
        })
        .await?;
    }
    assert_eq!(checkpoints, 1);
    let requests = f.requests.await??;
    let first = sent(&requests[2])?;
    assert_eq!(first, sent(&requests[4])?);
    assert_eq!(first["start"], master["start"]);
    assert_eq!(
        first["recurrence"],
        json!(["RRULE:FREQ=DAILY", "EXDATE;VALUE=DATE:20260329"])
    );
    Ok(())
}
