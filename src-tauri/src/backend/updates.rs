use std::sync::Mutex;
use tokio::{
    sync::watch,
    time::{timeout_at, Instant},
};

const FAILED: &str = "MyCal could not download the update.";
const TIMED_OUT: &str = "Update check timed out.";
type Outcome = Result<Option<String>, &'static str>;
type Check = (Instant, watch::Receiver<Option<Outcome>>);

#[derive(Default)]
pub struct Checks(Mutex<Option<Check>>);

impl Checks {
    // One staged download, including when a renderer goes away. A deadline releases
    // all waiters but not the download: a late verified release still gets announced.
    pub async fn check(
        &self,
        limit: std::time::Duration,
        download: impl std::future::Future<Output = anyhow::Result<Option<String>>> + Send + 'static,
    ) -> anyhow::Result<Option<String>> {
        let (deadline, mut answer) = {
            let mut slot = self.0.lock().unwrap();
            if let Some((deadline, reply)) = slot
                .as_ref()
                .filter(|(_, reply)| reply.has_changed().is_ok() && reply.borrow().is_none())
            {
                (*deadline, reply.clone())
            } else {
                let (send, reply) = watch::channel(None);
                tokio::spawn(async move {
                    let _ = send.send(Some(download.await.map_err(|_| FAILED)));
                });
                let deadline = Instant::now() + limit;
                *slot = Some((deadline, reply.clone()));
                (deadline, reply)
            }
        };
        timeout_at(deadline, answer.changed())
            .await
            .map_err(|_| anyhow::anyhow!(TIMED_OUT))?
            .map_err(|_| anyhow::anyhow!(FAILED))?;
        let result = answer.borrow().clone().unwrap_or(Err(FAILED));
        result.map_err(anyhow::Error::msg)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn concurrent_checks_share_failures_and_allow_a_retry() -> anyhow::Result<()> {
        let checks = Checks::default();
        let limit = std::time::Duration::from_secs(2);
        let (first, second) = tokio::join!(
            biased;
            checks.check(limit, async { anyhow::bail!("offline") }),
            checks.check(limit, async { panic!("duplicate download") })
        );
        assert_eq!(first.unwrap_err().to_string(), FAILED);
        assert_eq!(second.unwrap_err().to_string(), FAILED);
        assert_eq!(checks.check(limit, async { Ok(None) }).await?, None);
        Ok(())
    }

    #[tokio::test]
    async fn late_download_outlives_the_deadline_and_is_not_duplicated() {
        let checks = Checks::default();
        let (send, wait) = tokio::sync::oneshot::channel();
        let (finish, done) = tokio::sync::oneshot::channel();
        let first = checks
            .check(std::time::Duration::ZERO, async move {
                wait.await?;
                finish.send(()).unwrap();
                Ok(Some("0.6.1".into()))
            })
            .await;
        assert_eq!(first.unwrap_err().to_string(), TIMED_OUT);
        let second = checks
            .check(std::time::Duration::from_secs(1), async { Ok(None) })
            .await;
        assert_eq!(second.unwrap_err().to_string(), TIMED_OUT);
        send.send(()).unwrap();
        done.await.unwrap();
    }
}
