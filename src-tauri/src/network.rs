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
pub fn status(error: &anyhow::Error) -> Option<u16> {
    error.downcast_ref::<Refusal>().map(|e| e.0)
}
pub fn retry(error: &anyhow::Error) -> bool {
    error.is::<reqwest::Error>() || matches!(status(error), Some(401 | 408 | 429 | 500..=599))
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
pub async fn answer(response: Response) -> Result<Value> {
    let code = response.status();
    let data = response
        .bytes()
        .await
        .map_err(reqwest::Error::without_url)?;
    ensure!(data.len() < 64 * 1024 * 1024, "Provider response too large");
    if !code.is_success() {
        let body: Value = serde_json::from_slice(&data).unwrap_or_default();
        let message = body["error"]["message"]
            .as_str()
            .or_else(|| body["error_description"].as_str())
            .or_else(|| body["error"].as_str())
            .unwrap_or("The account refused the request.");
        return Err(Refusal(
            if body["error"] == "invalid_grant" {
                401
            } else {
                code.as_u16()
            },
            message.to_owned(),
        )
        .into());
    }
    if data.is_empty() {
        return Ok(Value::Null);
    }
    Ok(serde_json::from_slice(&data)?)
}
