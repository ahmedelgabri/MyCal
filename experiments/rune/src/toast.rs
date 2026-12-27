//! A short message at the bottom of the window that goes by itself.

use rune::{El, Transition, Tx, row};

use crate::kit::{pressable, raised, words};
use crate::menu::Act;
use crate::state::State;
use crate::theme::Theme;

const SHOWN_MS: u64 = 6000;

pub struct Toast {
    message: String,
    /// What it offers, such as "Undo".
    action: Option<(&'static str, Act)>,
}

impl State {
    pub fn toast(&mut self, message: impl Into<String>, tx: &mut Tx) {
        self.toast_with(message, None, SHOWN_MS, tx);
    }

    pub fn toast_with(
        &mut self,
        message: impl Into<String>,
        action: Option<(&'static str, Act)>,
        ms: u64,
        tx: &mut Tx,
    ) {
        self.toast = Some(Toast {
            message: message.into(),
            action,
        });
        self.after(ms, "toast", |s, _| s.toast = None, tx);
    }
}

pub fn view(s: &State, t: &Theme) -> Option<El> {
    let toast = s.toast.as_ref()?;
    let mut card = row()
        .key("toast")
        .role("status")
        .max_w((s.window.0 - 40.0).min(480.0))
        .items_center()
        .gap(12.0)
        .radius(t.r_l)
        .fill(t.text)
        .py(9.0)
        .pl(14.0)
        .pr(10.0)
        .child(
            words(t, toast.message.as_str(), t.control_text, 400.0, t.canvas)
                .wrap()
                .shrink(),
        );
    if let Some((label, _)) = toast.action {
        let press = |s: &mut State, tx: &mut Tx| {
            if let Some((_, act)) = s.toast.take().and_then(|toast| toast.action) {
                act(s, tx);
            }
        };
        card = card.child(
            pressable(t, "toast-action", label, press)
                .px(9.0)
                .py(3.0)
                .radius(t.r_s)
                .fill(t.canvas.alpha(0.16))
                .child(words(t, label, t.control_text, 600.0, t.canvas)),
        );
    }
    let away = Transition::offset(0.0, t.rise * t.pace * 1.5);
    let place = row()
        .key("toast-place")
        .pin(Some(0.0), None, Some(0.0), Some(20.0))
        .justify_center()
        .instant_changes()
        .transition(away.combined(Transition::opacity()))
        .transition_motion(t.enter(), t.enter());
    Some(place.child(raised(t, card)))
}
