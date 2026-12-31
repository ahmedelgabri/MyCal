use crate::{list, text};
use anyhow::{ensure, Context, Result};
use serde_json::{json, Value};
use std::{
    path::PathBuf,
    process::{Output, Stdio},
    time::Duration,
};
use tokio::{
    io::{AsyncRead, AsyncReadExt, AsyncWriteExt},
    process::Command,
    time::timeout,
};

pub struct Helper {
    path: PathBuf,
}

#[derive(Clone, Debug)]
pub struct HelperError {
    pub command: String,
    pub timed_out: bool,
    pub message: String,
}
impl std::fmt::Display for HelperError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}
impl std::error::Error for HelperError {}

fn deadline(command: &str) -> Duration {
    Duration::from_secs(match command {
        "location" | "places" => 30,
        "contacts-request" => 0,
        _ => 15,
    })
}

pub fn failed(command: &str, error: anyhow::Error) -> anyhow::Error {
    let timed_out = error.is::<tokio::time::error::Elapsed>();
    let message = if timed_out {
        format!(
            "The helper's {command} took longer than {} ms.",
            deadline(command).as_millis()
        )
    } else {
        error.to_string()
    };
    HelperError {
        command: command.to_owned(),
        timed_out,
        message,
    }
    .into()
}

fn check_exit(output: &Output) -> Result<()> {
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let reason = stderr.trim();
        ensure!(
            !reason.is_empty(),
            "Contacts helper exited with {}.",
            output.status
        );
        anyhow::bail!("{reason}");
    }
    Ok(())
}

// Bound both streams while draining them. Returning early drops and kills the helper,
// including for permission prompts, which otherwise have no deadline.
async fn bounded(stream: impl AsyncRead + Unpin) -> std::io::Result<Vec<u8>> {
    const LIMIT: u64 = 32 * 1024 * 1024;
    let mut bytes = vec![];
    stream.take(LIMIT + 1).read_to_end(&mut bytes).await?;
    if bytes.len() as u64 > LIMIT {
        return Err(std::io::Error::other("Helper output too large"));
    }
    Ok(bytes)
}

fn optional(value: &Value, key: &str, check: fn(&Value) -> bool) -> bool {
    value.get(key).is_none_or(check)
}

fn contact(value: &Value) -> bool {
    value["email"].is_string() && optional(value, "name", Value::is_string)
}

fn decode(command: &str, bytes: &[u8]) -> Result<Value> {
    let reply: Value = serde_json::from_slice(bytes)?;
    let valid = match command {
        "contacts-request" | "contacts-status" | "location" => {
            matches!(
                text(&reply, "status"),
                "granted" | "notDetermined" | "denied" | "unsupported"
            ) && (command != "location"
                || (optional(&reply, "latitude", Value::is_number)
                    && optional(&reply, "longitude", Value::is_number)))
        }
        "contacts" => list(&reply, contact),
        "places" => list(&reply, |p| {
            p["title"].is_string() && p["subtitle"].is_string()
        }),
        _ => false,
    };
    ensure!(valid, "Unexpected fields.");
    Ok(reply)
}

impl Helper {
    pub fn new(path: PathBuf) -> Self {
        Self { path }
    }

    async fn run(&self, args: &[&str], input: Option<Value>) -> Result<Value> {
        let mut child = Command::new(&self.path)
            .args(args)
            .stdin(if input.is_some() {
                Stdio::piped()
            } else {
                Stdio::null()
            })
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true)
            .spawn()?;
        let stdin = child.stdin.take();
        let write = async move {
            if let (Some(mut pipe), Some(value)) = (stdin, input) {
                if let Err(error) = pipe.write_all(value.to_string().as_bytes()).await {
                    if error.kind() != std::io::ErrorKind::BrokenPipe {
                        return Err(error);
                    }
                }
            }
            Ok::<_, std::io::Error>(())
        };
        // If the helper refuses a write before reading stdin, keep its reason, not Broken pipe.
        let stdout = child.stdout.take().context("Missing helper output")?;
        let stderr = child.stderr.take().context("Missing helper diagnostics")?;
        let (_, status, stdout, stderr) =
            tokio::try_join!(write, child.wait(), bounded(stdout), bounded(stderr))?;
        let output = Output {
            status,
            stdout,
            stderr,
        };
        check_exit(&output)?;
        let command = args.first().copied().unwrap_or_default();
        decode(command, &output.stdout)
            .map_err(|error| anyhow::anyhow!("MyCal cannot read the helper's {command}: {error}"))
    }

    async fn call(&self, args: &[&str], input: Option<Value>) -> Result<Value> {
        let command = *args.first().context("Missing helper command")?;
        let run = self.run(args, input);
        let limit = deadline(command);
        let result = if limit.is_zero() {
            run.await
        } else {
            timeout(limit, run).await.unwrap_or_else(|e| Err(e.into()))
        };
        result.map_err(|e| failed(command, e))
    }

    pub async fn read(&self, args: &[&str]) -> Result<Value> {
        self.call(args, None).await
    }

    pub async fn contacts(&self, query: &str, limit: usize) -> Result<Value> {
        self.call(&["contacts"], Some(json!({"text":query,"limit":limit})))
            .await
    }

    // The test locator uses the same protocol as Electron's fake helper. The real one
    // must use the app process, not the helper's Location Services identity.
    pub async fn place(&self, ask: bool) -> Result<Value> {
        let found = self
            .read(&["location", if ask { "ask" } else { "read" }])
            .await?;
        let mut place = json!({"access":found["status"]});
        for key in ["latitude", "longitude"] {
            if let Some(value) = found.get(key) {
                place[key] = value.clone();
            }
        }
        Ok(place)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, os::unix::fs::PermissionsExt};

    fn fixture(script: &str) -> Result<(tempfile::TempDir, Helper)> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("helper");
        fs::write(
            &path,
            format!("#!/bin/sh\ncd \"${{0%/*}}\" || exit 1\n{script}\n"),
        )?;
        fs::set_permissions(&path, fs::Permissions::from_mode(0o700))?;
        Ok((dir, Helper::new(path)))
    }

    #[tokio::test]
    async fn broken_pipe_is_harmless_on_success_but_bad_replies_fail_with_the_command() -> Result<()>
    {
        let (_dir, helper) = fixture("echo '[]'")?;
        assert_eq!(
            helper.contacts(&"x".repeat(4 * 1024 * 1024), 8).await?,
            json!([])
        );
        let (_dir, helper) = fixture(r#"echo '{"status":"later"}'"#)?;
        let error = helper.read(&["contacts-status"]).await.unwrap_err();
        let failure = error.downcast_ref::<HelperError>().unwrap();
        assert_eq!(failure.command, "contacts-status");
        assert!(failure.message.contains("MyCal cannot read"));
        for (command, invalid) in [
            ("contacts", json!([{"email":false}])),
            ("places", json!([{"title":"A"}])),
        ] {
            assert!(decode(command, &serde_json::to_vec(&invalid)?).is_err());
        }
        Ok(())
    }

    #[tokio::test]
    async fn location_has_a_deadline_and_preserves_a_fake_fix_only_when_supplied() -> Result<()> {
        let (_dir, helper) = fixture(
            r#"
case "$2" in
   ask) echo '{"status":"granted","latitude":1.2,"longitude":3.4}' ;;
   read) echo '{"status":"notDetermined"}' ;;
esac"#,
        )?;
        assert_eq!(
            helper.place(false).await?,
            json!({"access":"notDetermined"})
        );
        assert_eq!(
            helper.place(true).await?,
            json!({"access":"granted","latitude":1.2,"longitude":3.4})
        );
        assert_eq!(deadline("location"), Duration::from_secs(30));
        assert_eq!(deadline("places"), Duration::from_secs(30));
        assert_eq!(deadline("contacts"), Duration::from_secs(15));
        assert!(deadline("contacts-request").is_zero());
        Ok(())
    }

    #[tokio::test]
    async fn a_refusal_before_reading_stdin_preserves_the_reason_and_command() -> Result<()> {
        let (_dir, helper) = fixture("echo 'No contacts access' >&2; exit 1")?;
        let error = helper
            .contacts(&"x".repeat(1024 * 1024), 8)
            .await
            .unwrap_err();
        let failure = error.downcast_ref::<HelperError>().unwrap();
        assert_eq!(failure.command, "contacts");
        assert!(!failure.timed_out);
        assert_eq!(failure.message, "No contacts access");
        let (_dir, helper) = fixture("echo '{}'")?;
        assert!(helper
            .read(&["contacts"])
            .await
            .unwrap_err()
            .is::<HelperError>());
        Ok(())
    }
}
