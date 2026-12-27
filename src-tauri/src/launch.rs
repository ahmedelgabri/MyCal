use std::path::PathBuf;

// macOS delivers files and links before Ready. The singleton listener can
// also receive a second launch while the first is still copying a profile.
// Keep the latest of each kind, as Electron's handOver does, until the window
// can take them. The mutex also covers the switch to live delivery.
#[derive(Default)]
pub struct Launch {
    pub reopen: bool,
    pub link: Option<String>,
    pub file: Option<PathBuf>,
}

impl Launch {
    pub fn receive(&mut self, url: url::Url) {
        // Apple Events belong to the renderer, including links it needs to
        // diagnose. CLI requests are validated separately before delivery.
        if url.scheme() == crate::COMMAND {
            self.link = Some(url.into());
        } else if let Ok(path) = url.to_file_path() {
            if path
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("ics"))
            {
                self.file = Some(path);
            }
        }
    }

    pub fn foreground(&self, background: bool) -> bool {
        !background || self.reopen || self.link.is_some() || self.file.is_some()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cold_open_keeps_one_of_each_kind_until_the_service_is_ready() {
        let mut launch = Launch::default();
        assert!(!launch.foreground(true));
        assert!(launch.foreground(false));
        launch.receive("file:///tmp/other.txt".parse().unwrap());
        launch.receive(
            "mycal://event?source=a&id=b&start=2026-01-02"
                .parse()
                .unwrap(),
        );
        assert!(!launch.foreground(true));
        let link = format!("{}://event?source=a&id=b&start=2026-01-02", crate::COMMAND);
        launch.receive(link.parse().unwrap());
        launch.receive("file:///tmp/old.ics".parse().unwrap());
        launch.receive("file:///tmp/Calendar%20file.ICS".parse().unwrap());
        assert!(launch.foreground(true));
        assert_eq!(launch.link, Some(link));
        assert_eq!(
            launch.file.unwrap(),
            std::path::Path::new("/tmp/Calendar file.ICS")
        );
        assert!(Launch {
            reopen: true,
            ..Launch::default()
        }
        .foreground(true));
    }

    #[test]
    fn apple_events_deliver_invalid_own_links_but_the_cli_rejects_them() {
        let mut launch = Launch::default();
        for malformed in [
            "//event",
            "//other",
            "//event?source=a&id=b&start=bad",
            "broken",
        ] {
            let malformed = format!("{}:{malformed}", crate::COMMAND);
            assert!(!crate::commands::valid_link(&malformed));
            launch.receive(malformed.parse().unwrap());
            launch.receive("mycal://event".parse().unwrap());
            launch.receive("https://example.org/other.ics".parse().unwrap());
            assert!(launch.foreground(true));
            assert_eq!(launch.link, Some(malformed));
            assert!(launch.file.is_none());
        }
    }
}
