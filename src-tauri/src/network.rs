use anyhow::{ensure, Result};
use reqwest::{Client, Response};
use serde_json::Value;
use std::time::Duration;
use url::Url;

#[derive(Debug)]
pub struct Refusal(pub u16, pub String);
impl std::fmt::Display for Refusal {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.1)
    }
}
impl std::error::Error for Refusal {}
// Failing to obtain access is not a response from the calendar. In particular,
// a 410 from an OAuth endpoint says nothing about a particular event.
#[derive(Debug)]
struct Unavailable(String);
impl std::fmt::Display for Unavailable {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}
pub fn unavailable(error: anyhow::Error) -> anyhow::Error {
    let message = error.to_string();
    error.context(Unavailable(message))
}
pub fn status(error: &anyhow::Error) -> Option<u16> {
    if error.is::<Unavailable>() {
        return None;
    }
    error.downcast_ref::<Refusal>().map(|e| e.0)
}
pub fn retry(error: &anyhow::Error) -> bool {
    error.is::<Unavailable>()
        || error.is::<crate::profile::CredentialFailure>()
        || error.is::<rusqlite::Error>()
        || error.is::<reqwest::Error>()
        || matches!(status(error), Some(401 | 408 | 429 | 500..=599))
}
pub fn local(url: &Url) -> bool {
    matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"))
        && matches!(url.scheme(), "http" | "https")
}
pub fn client(testing: bool) -> Result<Client> {
    let builder = Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(30));
    Ok(if testing {
        builder.no_proxy()
    } else {
        builder.https_only(true)
    }
    .build()?)
}
pub(crate) async fn read(mut response: Response, limit: usize) -> Result<Vec<u8>> {
    let mut data = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(reqwest::Error::without_url)?
    {
        ensure!(
            chunk.len() <= limit - data.len(),
            "Provider response too large"
        );
        data.extend_from_slice(&chunk);
    }
    Ok(data)
}

const RESPONSE_LIMIT: usize = 64 * 1024 * 1024;

// A client configuration failure (including a 401 invalid_client) is not a
// revoked account. Only the OAuth server's invalid_grant means sign in again.
#[derive(Debug)]
pub(crate) struct InvalidGrant;
impl std::fmt::Display for InvalidGrant {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Sign in to this account again.")
    }
}

fn refusal(status: u16, data: &[u8], oauth: bool) -> anyhow::Error {
    let body: Value = serde_json::from_slice(data).unwrap_or_default();
    let description = body["error_description"].as_str();
    if oauth {
        let code = body["error"].as_str();
        let message = description
            .or(code)
            .map(str::to_owned)
            .unwrap_or_else(|| status.to_string());
        let refusal = Refusal(status, format!("Token request failed: {message}"));
        return if code == Some("invalid_grant") {
            anyhow::Error::new(refusal).context(InvalidGrant)
        } else {
            refusal.into()
        };
    }
    // Never echo raw response bodies (possibly a proxy's HTML or credentials).
    let message = body["error"]["message"]
        .as_str()
        .or(description)
        .or_else(|| body["error"].as_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("no details");
    Refusal(
        status,
        format!("Google Calendar: {message} (error {status})"),
    )
    .into()
}

async fn received(response: Response, oauth: bool) -> Result<Vec<u8>> {
    let code = response.status();
    let data = read(response, RESPONSE_LIMIT).await?;
    if !code.is_success() {
        return Err(refusal(code.as_u16(), &data, oauth));
    }
    Ok(data)
}

pub(crate) async fn token_answer(response: Response) -> Result<Value> {
    let data = received(response, true).await?;
    Ok(serde_json::from_slice(&data)?)
}

pub(crate) async fn discard(response: Response) -> Result<()> {
    received(response, false).await?;
    Ok(())
}

pub async fn answer(response: Response) -> Result<Value> {
    let data = received(response, false).await?;
    if data.is_empty() {
        return Ok(Value::Null);
    }
    Ok(serde_json::from_slice(&data)?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        net::TcpListener,
    };

    #[test]
    fn errors_keep_status_and_explanation_but_not_raw_bodies() {
        let denied = refusal(403, br#"{"error":{"message":"Not shared"}}"#, false);
        assert_eq!(
            denied.to_string(),
            "Google Calendar: Not shared (error 403)"
        );
        assert_eq!(status(&denied), Some(403));
        let other = refusal(401, br#"{"error":"invalid_client"}"#, true);
        assert!(!other.is::<InvalidGrant>());
        assert_eq!(other.to_string(), "Token request failed: invalid_client");
        let gone = refusal(400, br#"{"error":"invalid_grant"}"#, true);
        assert!(gone.is::<InvalidGrant>());
        assert!(!refusal(502, b"proxy details", false)
            .to_string()
            .contains("proxy"));
    }

    #[test]
    fn only_event_responses_can_prove_an_event_is_gone() {
        let error = Refusal(410, "gone".into()).into();
        assert_eq!(status(&error), Some(410));
        assert!(!retry(&error));
        let auth = unavailable(error);
        assert_eq!(status(&auth), None);
        assert!(retry(&auth));
    }

    #[tokio::test]
    async fn chunked_limit_is_enforced_before_the_server_finishes() -> Result<()> {
        let listener = TcpListener::bind("127.0.0.1:0").await?;
        let get = client(true)?.get(format!("http://{}/", listener.local_addr()?));
        let (response, socket) = tokio::join!(get.send(), async {
            let (mut socket, _) = listener.accept().await?;
            let _request = socket.read(&mut [0; 1024]).await?;
            socket.write_all(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n3\r\nabc\r\n3\r\ndef\r\n").await?;
            Ok::<_, std::io::Error>(socket)
        });
        let _still_open = socket?;
        let result = tokio::time::timeout(Duration::from_secs(2), read(response?, 5)).await?;
        assert_eq!(
            result.unwrap_err().to_string(),
            "Provider response too large"
        );
        Ok(())
    }
}
