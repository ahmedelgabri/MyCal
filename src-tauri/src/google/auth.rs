use super::Google;
use crate::{
    network::{local, token_answer, InvalidGrant},
    profile::{Account, Client},
    text,
};
use aes_gcm::aead::{rand_core::RngCore, OsRng};
use anyhow::{ensure, Context, Result};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as BASE64, Engine};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::time::{Duration, Instant};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::TcpListener,
    time::timeout,
};
use url::Url;

const CALENDAR: &str = "https://www.googleapis.com/auth/calendar";
const CONTACTS: &str = "https://www.googleapis.com/auth/contacts.readonly";
const SCOPES: [&str; 7] = [
    "openid",
    "email",
    CALENDAR,
    CONTACTS,
    "https://www.googleapis.com/auth/contacts.other.readonly",
    "https://www.googleapis.com/auth/directory.readonly",
    "https://www.googleapis.com/auth/admin.directory.resource.calendar.readonly",
];

pub(super) struct Token {
    value: String,
    expires: Instant,
}
impl Token {
    fn parse(data: &Value) -> Result<Self> {
        ensure!(
            ["refresh_token", "scope", "id_token"]
                .iter()
                .all(|&key| data.get(key).is_none_or(Value::is_string)),
            "Malformed token response"
        );
        let seconds = data["expires_in"]
            .as_u64()
            .context("Missing token lifetime")?;
        Ok(Self {
            value: data["access_token"]
                .as_str()
                .filter(|value| !value.is_empty())
                .context("Missing access token")?
                .to_owned(),
            expires: Instant::now() + Duration::from_secs(seconds.min(86400).saturating_sub(60)),
        })
    }
}

fn redirect_outcome(url: &Url, expected: &str) -> (&'static str, Result<String>) {
    // Reject ambiguous replies rather than accepting one of two state or code fields.
    let one = |key: &str| {
        let mut values = url.query_pairs().filter(|(k, _)| k == key);
        let (_, value) = values.next()?;
        values.next().is_none().then(|| value.into_owned())
    };
    if one("state").as_deref() != Some(expected) {
        return (
            "Sign-in failed: the response did not match this request.",
            Err(anyhow::anyhow!("OAuth state mismatch")),
        );
    }
    if url.query_pairs().any(|(key, _)| key == "error") {
        let reason = one("error_description")
            .or_else(|| one("error"))
            .unwrap_or_else(|| "invalid response".into());
        return (
            "Sign-in was cancelled or failed. You can close this tab.",
            Err(anyhow::anyhow!("OAuth error: {reason}")),
        );
    }
    match one("code").filter(|c| !c.is_empty()) {
        None => (
            "Sign-in failed: no code in the response.",
            Err(anyhow::anyhow!("OAuth redirect had no code")),
        ),
        Some(code) => ("Signed in. You can close this tab.", Ok(code)),
    }
}

async fn callback(listener: TcpListener, state: &str, idle: Duration) -> Result<String> {
    loop {
        let (mut socket, _) = listener.accept().await?;
        let mut line = String::new();
        // Browsers can open an idle connection before sending the redirect on
        // another socket. Only the overall sign-in deadline ends the wait.
        let Ok(Ok(_)) = timeout(
            idle,
            BufReader::new((&mut socket).take(8192)).read_line(&mut line),
        )
        .await
        else {
            continue;
        };
        if !line.ends_with('\n') {
            continue;
        }
        let Some(path) = line
            .strip_prefix("GET ")
            .and_then(|v| v.split_once(' '))
            .map(|p| p.0)
            .filter(|s| *s == "/" || s.starts_with("/?"))
        else {
            let _ = socket
                .write_all(b"HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n")
                .await;
            continue;
        };
        let Ok(url) = Url::parse(&format!("http://127.0.0.1{path}")) else {
            continue;
        };
        let (page, result) = redirect_outcome(&url, state);
        let _ = socket.write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nConnection: close\r\n\r\n{page}").as_bytes()).await;
        return result;
    }
}

impl Google {
    pub fn credentials(&self) -> Result<Option<Client>> {
        Ok(self.profile.client()?.or_else(|| self.builtin.clone()))
    }
    async fn exchange(&self, client: &Client, fields: &[(&str, &str)]) -> Result<Value> {
        let mut form = fields.to_vec();
        form.extend([
            ("client_id", client.id.as_str()),
            ("client_secret", client.secret.as_str()),
        ]);
        let res = self
            .http
            .post(self.endpoint("oauth2.googleapis.com", "/token"))
            .form(&form)
            .send()
            .await
            .map_err(reqwest::Error::without_url)?;
        token_answer(res).await
    }

    pub fn on_expired(&self, callback: impl Fn() + Send + Sync + 'static) {
        let _ = self.on_expired.set(Box::new(callback));
    }

    pub async fn forget(&self, id: &str) {
        self.tokens.lock().await.remove(id);
        self.expired.lock().await.remove(id);
    }
    pub async fn signed_out(&self, id: &str) -> bool {
        self.expired.lock().await.contains(id)
    }

    pub(super) async fn invalidate(&self, id: &str, rejected: &str) {
        // A parallel request may already have refreshed the rejected token.
        let mut tokens = self.tokens.lock().await;
        if tokens.get(id).is_some_and(|t| t.value == rejected) {
            tokens.remove(id);
        }
    }

    pub(super) async fn access(&self, id: &str) -> Result<String> {
        let mut tokens = self.tokens.lock().await;
        if let Some(token) = tokens.get(id).filter(|t| t.expires > Instant::now()) {
            return Ok(token.value.clone());
        }
        ensure!(!self.signed_out(id).await, "Sign in to this account again.");
        let client = self
            .credentials()?
            .context("MyCal needs a Google client ID and secret first. Add them in Settings.")?;
        let refresh = self.profile.password(id)?;
        let result = if refresh.is_empty() {
            // The import could not read this sign-in.
            Err(anyhow::Error::msg(InvalidGrant))
        } else {
            self.exchange(
                &client,
                &[("grant_type", "refresh_token"), ("refresh_token", &refresh)],
            )
            .await
        };
        if result.as_ref().is_err_and(|e| e.is::<InvalidGrant>()) {
            if self.expired.lock().await.insert(id.into()) {
                if let Some(notify) = self.on_expired.get() {
                    notify();
                }
            }
            anyhow::bail!("Sign in to this account again.");
        }
        let data = result?;
        let token = Token::parse(&data)?;
        let value = token.value.clone();
        let rotated = text(&data, "refresh_token");
        if !rotated.is_empty() {
            self.profile.rotate(id, rotated)?
        }
        tokens.insert(id.to_owned(), token);
        Ok(value)
    }

    pub async fn sign_in(
        &self,
        hint: Option<&str>,
        open: impl FnOnce(&Url) -> Result<()>,
    ) -> Result<(Account, bool)> {
        let _one = self
            .signing
            .try_lock()
            .context("A sign-in is already in progress.")?;
        let client = self
            .credentials()?
            .context("MyCal needs a Google client ID and secret first. Add them in Settings.")?;
        let listener = TcpListener::bind("127.0.0.1:0").await?;
        let redirect = format!("http://{}/", listener.local_addr()?);
        let mut bytes = [0u8; 32];
        OsRng.fill_bytes(&mut bytes);
        let verifier = BASE64.encode(bytes);
        let challenge = BASE64.encode(Sha256::digest(verifier.as_bytes()));
        OsRng.fill_bytes(&mut bytes);
        let state = BASE64.encode(bytes);
        let mut url = Url::parse(&self.endpoint("accounts.google.com", "/o/oauth2/v2/auth"))?;
        url.query_pairs_mut().extend_pairs([
            ("client_id", &*client.id),
            ("redirect_uri", &redirect),
            ("response_type", "code"),
            ("scope", &SCOPES.join(" ")),
            ("state", &state),
            ("code_challenge", &challenge),
            ("code_challenge_method", "S256"),
            ("access_type", "offline"),
            ("prompt", "select_account consent"),
        ]);
        if let Some(email) = hint {
            url.query_pairs_mut().append_pair("login_hint", email);
        }
        let idle = Duration::from_secs(1);
        let receive = async {
            if self.fixture.is_some() {
                let res = self
                    .http
                    .get(url.clone())
                    .send()
                    .await
                    .map_err(reqwest::Error::without_url)?;
                let target = Url::parse(
                    res.headers()
                        .get("location")
                        .context("No authorization redirect")?
                        .to_str()?,
                )?;
                ensure!(
                    local(&target) && target.port() == Some(listener.local_addr()?.port()),
                    "Invalid test redirect"
                );
                let (response, code) = tokio::join!(
                    self.http.get(target).send(),
                    callback(listener, &state, idle)
                );
                response.map_err(reqwest::Error::without_url)?;
                code
            } else {
                open(&url)?;
                callback(listener, &state, idle).await
            }
        };
        *self.browser.lock().unwrap() = Some(url.clone());
        let reply = timeout(Duration::from_secs(300), receive).await;
        *self.browser.lock().unwrap() = None;
        let code = reply.context("Sign-in timed out")??;
        let data = self
            .exchange(
                &client,
                &[
                    ("grant_type", "authorization_code"),
                    ("code", &code),
                    ("code_verifier", &verifier),
                    ("redirect_uri", &redirect),
                ],
            )
            .await
            .map_err(crate::network::unavailable)?;
        let token = Token::parse(&data)?;
        let scopes = data["scope"].as_str();
        // Like the Electron app, accept a missing scope list for Calendar, but never
        // retain or fetch optional contacts without an explicit grant.
        ensure!(scopes.is_none() || granted(scopes, CALENDAR),"MyCal did not get access to your calendars. Sign in again and tick the box for Calendar.");
        let refresh = text(&data, "refresh_token");
        ensure!(
            !refresh.is_empty() && !text(&data, "id_token").is_empty(),
            "The provider did not return an ID token and a refresh token"
        );
        // Only accept the ID token from the direct TLS token exchange, never from the browser.
        let payload = text(&data, "id_token")
            .split('.')
            .nth(1)
            .filter(|v| !v.is_empty())
            .context("Malformed ID token")?;
        let claims: Value =
            serde_json::from_slice(&BASE64.decode(payload).context("Malformed ID token")?)
                .context("Malformed ID token")?;
        let email = text(&claims, "email");
        ensure!(
            !email.trim().is_empty()
                && !email.contains('/')
                && hint.is_none_or(|h| h.eq_ignore_ascii_case(email)),
            "Sign in with the same account."
        );
        let email = hint.unwrap_or(email);
        let account = Account {
            id: format!("google:{email}"),
            provider: "google".into(),
            email: email.into(),
        };
        let mut tokens = self.tokens.lock().await;
        let account = self.profile.save_account(account, refresh)?;
        tokens.insert(account.id.clone(), token);
        self.expired.lock().await.remove(&account.id);
        Ok((account, granted(scopes, CONTACTS)))
    }
}

fn granted(scopes: Option<&str>, scope: &str) -> bool {
    scopes.is_some_and(|s| s.split_ascii_whitespace().any(|v| v == scope))
}

#[cfg(test)]
mod tests {
    #[test]
    fn redirect_checks_state_before_errors_and_requires_a_single_code() -> Result<()> {
        for (query, expected) in [
            ("state=a&state=b&code=c", "OAuth state mismatch"),
            ("state=b&error=denied", "OAuth state mismatch"),
            (
                "state=a&error=denied&error_description=Not+allowed",
                "OAuth error: Not allowed",
            ),
            ("state=a", "OAuth redirect had no code"),
            ("state=a&code=", "OAuth redirect had no code"),
            ("state=a&code=1&code=2", "OAuth redirect had no code"),
        ] {
            let url = Url::parse(&format!("http://127.0.0.1/?{query}"))?;
            assert_eq!(
                redirect_outcome(&url, "a").1.unwrap_err().to_string(),
                expected
            );
        }
        Ok(())
    }

    #[test]
    fn malformed_grants_cannot_be_treated_as_omitted_scopes() {
        let grant = serde_json::json!({"access_token":"test","expires_in":3600,"scope":false});
        assert!(Token::parse(&grant).is_err());
    }

    #[test]
    fn optional_contacts_require_an_explicit_grant() {
        assert!(!granted(None, CONTACTS));
        assert!(!granted(Some(CALENDAR), CONTACTS));
        assert!(granted(Some(CONTACTS), CONTACTS));
    }
    use super::*;
    use std::sync::{
        atomic::{AtomicUsize, Ordering},
        Arc,
    };

    #[tokio::test]
    async fn failed_refresh_cannot_confirm_a_deletion_and_notifies_expiry_once() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let profile = Arc::new(crate::profile::Profile::new(tmp.path().into(), true)?);
        let account = profile.save_account(
            Account {
                id: "google:a".into(),
                provider: "google".into(),
                email: "a@example.test".into(),
            },
            "test",
        )?;
        let listener = TcpListener::bind("127.0.0.1:0").await?;
        let google = Google::new(
            profile.clone(),
            Some(Client {
                id: "id".into(),
                secret: "test".into(),
            }),
            Some(format!("http://{}", listener.local_addr()?)),
        )?;
        let count = Arc::new(AtomicUsize::new(0));
        let notifications = count.clone();
        google.on_expired(move || {
            notifications.fetch_add(1, Ordering::SeqCst);
        });
        let cal = google.calendar("google:a/calendar")?;
        profile.save(
            "google-client.json",
            &serde_json::json!({"secret":"\"synthetic-secret\""}),
        )?;
        let local = cal.raw("event").await.unwrap_err();
        assert!(crate::network::retry(&local));
        assert!(!format!("{local:?}").contains("synthetic-secret"));
        profile.save_client(None)?;
        for (code, body, expired) in [
            (410, "{}", false),
            (401, r#"{"error":"invalid_client"}"#, false),
            (400, r#"{"error":"invalid_grant"}"#, true),
        ] {
            let (result, served) = tokio::join!(
                cal.raw("event"),
                crate::google::regression::reply(&listener, code, body)
            );
            assert!(served?.starts_with("POST /token "));
            let error = result.unwrap_err();
            assert_eq!(crate::network::status(&error), None);
            assert!(crate::network::retry(&error));
            assert_eq!(google.signed_out(&account.id).await, expired);
        }
        drop(listener);
        assert!(cal.raw("event").await.is_err());
        assert_eq!(count.load(Ordering::SeqCst), 1);
        Ok(())
    }

    #[tokio::test]
    async fn idle_and_broken_connections_do_not_cancel_the_redirect() -> Result<()> {
        let listener = TcpListener::bind("127.0.0.1:0").await?;
        let address = listener.local_addr()?;
        let _idle = tokio::net::TcpStream::connect(address).await?;
        let mut invalid = tokio::net::TcpStream::connect(address).await?;
        invalid.write_all(b"\xff\n").await?;
        let url = format!("http://{address}/?code=fake&state=expected");
        let (result, response) = tokio::join!(
            timeout(
                Duration::from_secs(3),
                callback(listener, "expected", Duration::from_millis(100))
            ),
            crate::network::client(true)?.get(url).send()
        );
        assert_eq!(result??, "fake");
        assert!(response?.text().await?.contains("Signed in"));
        Ok(())
    }

    #[tokio::test]
    async fn wrong_state_cannot_complete_sign_in() -> Result<()> {
        let listener = TcpListener::bind("127.0.0.1:0").await?;
        let url = format!("http://{}/?code=fake&state=wrong", listener.local_addr()?);
        let (result, response) = tokio::join!(
            callback(listener, "expected", Duration::from_secs(1)),
            crate::network::client(true)?.get(url).send()
        );
        assert_eq!(result.unwrap_err().to_string(), "OAuth state mismatch");
        assert!(response?.text().await?.contains("failed"));
        Ok(())
    }
}
