use super::Google;
use crate::{
    network::{answer, local, status},
    profile::{Account, Client},
    text,
};
use aes_gcm::aead::{rand_core::RngCore, OsRng};
use anyhow::{ensure, Context, Result};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as BASE64, Engine};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    time::{Duration, Instant},
};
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
        let seconds = data["expires_in"]
            .as_u64()
            .context("Missing token lifetime")?;
        Ok(Self {
            value: data["access_token"]
                .as_str()
                .context("Missing access token")?
                .to_owned(),
            expires: Instant::now() + Duration::from_secs(seconds.min(86400).saturating_sub(60)),
        })
    }
}

async fn callback(listener: TcpListener, state: &str) -> Result<String> {
    loop {
        let (mut socket, _) = listener.accept().await?;
        let mut line = String::new();
        timeout(
            Duration::from_secs(5),
            BufReader::new((&mut socket).take(8192)).read_line(&mut line),
        )
        .await??;
        let Some(path) = line
            .strip_prefix("GET ")
            .and_then(|v| v.split_once(' '))
            .map(|p| p.0)
            .filter(|s| s.starts_with("/?"))
        else {
            socket
                .write_all(b"HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n")
                .await?;
            continue;
        };
        let url = Url::parse(&format!("http://127.0.0.1{path}"))?;
        let params: HashMap<_, _> = url.query_pairs().collect();
        let result = (|| -> Result<String> {
            ensure!(
                params.get("state").is_some_and(|v| v == state),
                "OAuth state mismatch"
            );
            if let Some(error) = params.get("error") {
                anyhow::bail!("OAuth error: {error}")
            }
            Ok(params
                .get("code")
                .context("OAuth redirect had no code")?
                .to_string())
        })();
        let page = if result.is_ok() {
            "Signed in. You can close this tab."
        } else {
            "Sign-in was cancelled or failed. You can close this tab."
        };
        socket.write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nConnection: close\r\n\r\n{page}").as_bytes()).await?;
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
        answer(res).await
    }

    pub async fn forget(&self, id: &str) {
        self.tokens.lock().await.remove(id);
        self.expired.lock().await.remove(id);
    }
    pub async fn signed_out(&self, id: &str) -> bool {
        self.expired.lock().await.contains(id)
    }

    pub(super) async fn access(&self, id: &str) -> Result<String> {
        let mut tokens = self.tokens.lock().await;
        if let Some(token) = tokens.get(id).filter(|t| t.expires > Instant::now()) {
            return Ok(token.value.clone());
        }
        ensure!(!self.signed_out(id).await, "Sign in to this account again.");
        let client = self.credentials()?.context("Set up Google first.")?;
        let refresh = self.profile.password(id)?;
        let result = self
            .exchange(
                &client,
                &[("grant_type", "refresh_token"), ("refresh_token", &refresh)],
            )
            .await;
        if result.as_ref().is_err_and(|e| status(e) == Some(401)) {
            self.expired.lock().await.insert(id.into());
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
        let client = self.credentials()?.context("Set up Google first.")?;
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
                let (response, code) =
                    tokio::join!(self.http.get(target).send(), callback(listener, &state));
                response.map_err(reqwest::Error::without_url)?;
                code
            } else {
                open(&url)?;
                callback(listener, &state).await
            }
        };
        *self.browser.lock().unwrap() = Some(url.clone());
        let reply = timeout(Duration::from_secs(300), receive).await;
        *self.browser.lock().unwrap() = None;
        let code = reply??;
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
            .await?;
        let granted = |scope: &str| {
            data["scope"]
                .as_str()
                .is_none_or(|s| s.split_ascii_whitespace().any(|v| v == scope))
        };
        ensure!(granted(CALENDAR),"MyCal did not get access to your calendars. Sign in again and tick the box for Calendar.");
        let refresh = text(&data, "refresh_token");
        ensure!(
            !refresh.is_empty(),
            "The provider did not return a refresh token"
        );
        // Only accept the ID token from the direct TLS token exchange, never from the browser.
        let payload = text(&data, "id_token")
            .split('.')
            .nth(1)
            .context("Malformed ID token")?;
        let claims: Value = serde_json::from_slice(&BASE64.decode(payload)?)?;
        let email = text(&claims, "email");
        ensure!(
            !email.is_empty() && hint.is_none_or(|h| h.eq_ignore_ascii_case(email)),
            "Sign in with the same account."
        );
        let account = Account {
            id: format!("google:{email}"),
            provider: "google".into(),
            email: email.into(),
        };
        let token = Token::parse(&data)?;
        let mut tokens = self.tokens.lock().await;
        self.profile.save_account(account.clone(), refresh)?;
        tokens.insert(account.id.clone(), token);
        self.expired.lock().await.remove(&account.id);
        Ok((account, granted(CONTACTS)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn wrong_state_cannot_complete_sign_in() -> Result<()> {
        let listener = TcpListener::bind("127.0.0.1:0").await?;
        let url = format!("http://{}/?code=fake&state=wrong", listener.local_addr()?);
        let (result, response) = tokio::join!(
            callback(listener, "expected"),
            crate::network::client(true)?.get(url).send()
        );
        assert_eq!(result.unwrap_err().to_string(), "OAuth state mismatch");
        assert!(response?.text().await?.contains("failed"));
        Ok(())
    }
}
