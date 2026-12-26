//! Lines over the calendar that stay until their cause is gone: an account that is signed out, and an
//! update that waits. As `Banner` in `src/renderer/kit/Notice.tsx`.

use rune::{Color, El, el, row};

use crate::icons;
use crate::kit::{Look, small_button, small_icon_button, wide, written};
use crate::model::{Account, Provider};
use crate::state::State;
use crate::theme::{Theme, blend, css};

const LINE: f32 = 18.2;
const LEFT: f32 = 20.0;
const RIGHT: f32 = 14.0;
const GAP: f32 = 10.0;
const DOT: f32 = 8.0;

struct Banner<'a> {
    key: String,
    urgent: bool,
    bold: String,
    more: &'static str,
    actions: Vec<Action<'a>>,
}

enum Action<'a> {
    Restart,
    Notes(&'a str),
    Dismiss,
    SignIn(&'a Account),
}

impl Action<'_> {
    const fn label(&self) -> &'static str {
        match self {
            Self::Restart => "Restart to Update",
            Self::Notes(_) => "Release notes",
            Self::Dismiss => "Dismiss update",
            Self::SignIn(_) => "Sign in again",
        }
    }

    fn width(&self, t: &Theme) -> f32 {
        if matches!(self, Self::Dismiss) {
            t.control_small
        } else {
            16.0 + wide(self.label(), t.font(t.control_text, 500.0))
        }
    }

    fn view(&self, t: &Theme) -> El {
        let label = self.label();
        match *self {
            Self::Restart => small_button(t, "restart", label, Look::Plain, |s, _| {
                s.tell("restartToUpdate", []);
            }),
            Self::Notes(url) => {
                let to = url.to_owned();
                small_button(t, "release-notes", label, Look::Quiet, move |s, tx| {
                    s.open_url(&to, tx);
                })
                .role("link")
            }
            Self::Dismiss => {
                small_icon_button(t, "dismiss-update", &icons::CROSS, label, |s, _| {
                    s.prefs.dismissed_update = s.update.take().map(|update| update.version);
                    s.prefs.save();
                })
            }
            Self::SignIn(account) => {
                let again = account.clone();
                let key = format!("sign-in-{}", account.id);
                small_button(t, key, label, Look::Plain, move |s, tx| {
                    s.sign_in_again(&again, tx);
                })
            }
        }
    }
}

fn banners(s: &State) -> Vec<Banner<'_>> {
    let update = s.update.as_ref();
    let update = update.filter(|update| s.prefs.dismissed_update.as_ref() != Some(&update.version));
    let update = update.map(|update| Banner {
        key: "update-banner".into(),
        urgent: false,
        bold: format!("MyCal {} is ready.", update.version),
        more: "",
        actions: vec![Action::Restart, Action::Notes(&update.url), Action::Dismiss],
    });
    let accounts = s.sources.accounts.iter().flat_map(|all| &all.accounts);
    let signed_out = accounts
        .filter(|account| account.needs_sign_in)
        .map(|account| Banner {
            key: format!("signed-out-{}", account.id),
            urgent: true,
            bold: format!("{} is signed out.", account.email),
            more: if account.provider == Provider::ICloud {
                " Its events may be out of date. Reconnect to make changes."
            } else {
                " Its events may be out of date, and changes wait until you sign in."
            },
            actions: vec![Action::SignIn(account)],
        });
    update.into_iter().chain(signed_out).collect()
}

impl Banner<'_> {
    /// Its words, how wide they may be, and how high it is.
    fn laid(&self, t: &Theme, width: f32) -> (El, f32, f32) {
        let actions: f32 = self.actions.iter().map(|action| action.width(t)).sum();
        let actions = actions + 8.0 * (self.actions.len() - 1) as f32;
        let room = width - LEFT - DOT - 2.0 * GAP - actions - RIGHT;
        let style = |weight| t.lined(13.0, weight, css(LINE));
        let parts = [
            (self.bold.as_str(), style(700.0), t.text),
            (self.more, style(400.0), t.text),
        ];
        let (words, lines) = written(&parts, room);
        let inside = (lines as f32 * css(LINE)).max(t.control_small);
        (words, room, 16.0 + inside + 1.0)
    }
}

pub fn height(s: &State, width: f32) -> f32 {
    let banners = banners(s);
    if banners.is_empty() {
        return 0.0;
    }
    let t = s.theme(false);
    banners.iter().map(|banner| banner.laid(&t, width).2).sum()
}

pub fn view(s: &State, t: &Theme, width: f32) -> Vec<El> {
    let mut y = 0.0;
    let drawn = banners(s).into_iter().map(|banner| {
        let (words, room, height) = banner.laid(t, width);
        let (color, share): (Color, f32) = if banner.urgent {
            (t.bad, 0.09)
        } else {
            (t.accent, 0.08)
        };
        let line = el().absolute(0.0, height - 1.0).size(width, 1.0);
        let actions = row()
            .gap(8.0)
            .children(banner.actions.iter().map(|action| action.view(t)));
        let banner = row()
            .key(banner.key)
            .role(if banner.urgent { "alert" } else { "status" })
            .absolute(0.0, y)
            .size(width, height)
            .pl(LEFT)
            .pr(RIGHT)
            .pb(1.0)
            .gap(GAP)
            .items_center()
            .fill(blend(t.card, color, share))
            .child(el().size(DOT, DOT).radius(DOT / 2.0).fill(color))
            .child(el().w(room).child(words))
            .child(actions)
            .child(line.fill(t.line));
        y += height;
        banner
    });
    drawn.collect()
}
