//! The Google setup in three steps: make a project, paste its two values, sign in. As
//! `src/renderer/kit/forms/GoogleForm.tsx`.

use rune::{El, TextEdit, Tx, col, icon, row, text};
use serde_json::{Value, json};

use crate::ask::{self, Ask};
use crate::flow::GUIDE;
use crate::icons;
use crate::kit::{self, Look, Sheet, button, field, linked, ring_inside, words};
use crate::meeting::Part;
use crate::settings_view::GoogleClient;
use crate::state::State;
use crate::theme::Theme;

const NUMBER: f32 = 22.0;
const LEAD: f32 = NUMBER + 10.0;

pub struct GoogleForm {
    client: GoogleClient,
    id: TextEdit,
    secret: TextEdit,
    error: Option<String>,
}

impl GoogleForm {
    pub fn dirty(&self) -> bool {
        self.id.text != self.client.client_id || !self.secret.text.is_empty()
    }
}

fn form(s: &mut State) -> Option<&mut GoogleForm> {
    match s.asks.last_mut() {
        Some(Ask::Google(form)) => Some(form),
        _ => None,
    }
}

impl State {
    pub fn open_google(&mut self, _: &mut Tx) {
        self.ask(
            "googleClient",
            [],
            |s, client: Result<GoogleClient, String>, tx| match client {
                Ok(client) => {
                    let form = GoogleForm {
                        id: TextEdit::new(&*client.client_id),
                        secret: TextEdit::new(""),
                        client,
                        error: None,
                    };
                    s.asks.push(Ask::Google(Box::new(form)));
                }
                Err(message) => s.toast(message, tx),
            },
        );
    }

    /// Saves the two values and goes on to sign in, or removes those saved before.
    fn save_google(&mut self, keeps: bool) {
        let Some(form) = form(self) else { return };
        let client = if keeps {
            json!({ "id": form.id.text, "secret": form.secret.text })
        } else {
            Value::Null
        };
        self.ask(
            "saveGoogleClient",
            [client],
            move |s, saved: Result<Value, String>, tx| {
                // Closed before the answer came.
                let Some(form) = self::form(s) else { return };
                if let Err(message) = saved {
                    form.error = Some(message);
                    return;
                }
                s.dismiss();
                s.ask_google_client();
                if keeps {
                    s.asks.retain(|ask| !ask.is_settings());
                    s.open_flow_at_google(tx);
                }
            },
        );
    }
}

/// One numbered step. One that is done has a tick in place of its number.
fn step(
    t: &Theme,
    at: usize,
    done: bool,
    name: &str,
    width: f32,
    content: impl IntoIterator<Item = El>,
) -> El {
    let number = row().size(NUMBER, NUMBER).center().radius(NUMBER / 2.0);
    let number = if done {
        number
            .role("img")
            .label("Done")
            .fill(t.accent)
            .child(icon(&icons::STEP_DONE, 12.0).color(t.on_accent))
    } else {
        number
            .fill(t.field)
            .box_shadow(ring_inside(1.0, t.line))
            .child(words(t, at.to_string(), 11.5, 600.0, t.text_2))
    };
    let head = row()
        .h(NUMBER)
        .gap(LEAD - NUMBER)
        .items_center()
        .child(number)
        .child(words(t, name, t.control_text, 600.0, t.text));
    let content = col().ml(LEAD).w(width - LEAD).gap(6.0).children(content);
    col().w(width).gap(4.0).child(head).child(content)
}

/// A field with its small name over it.
fn named(t: &Theme, name: &str, field: El) -> El {
    let style = t.lined(12.0, 400.0, 16.0);
    let name = text(name.to_owned()).font(style).color(t.text_2).nowrap();
    col().w_full().gap(4.0).child(name).child(field)
}

pub fn view(s: &State, t: &Theme, form: &GoogleForm, key: &str) -> Vec<El> {
    let sheet = Sheet {
        about: "Google lets an app sign in only through a project. MyCal uses one that is yours, so nobody else is between you and your calendar.",
        keeps: true,
        ..Sheet::new(key, "Connect MyCal to Google", 448.0)
    };
    let width = sheet.width.min(s.window.0 - 32.0) - 32.0;
    let room = width - LEAD;
    let typed = !form.id.text.trim().is_empty();
    let told = |content: &str| {
        let parts = [Part {
            text: content.into(),
            url: None,
        }];
        linked(t, &parts, t.text_2, room)
    };
    let guide = [
        Part {
            text: "Enable the Calendar, People and Admin SDK APIs. ".into(),
            url: None,
        },
        Part {
            text: "Open the guide".into(),
            url: Some(GUIDE.into()),
        },
    ];
    let line = |key, name, edit, hint| {
        // The letters have the ink of the step that the field stands in.
        let field = field(t, s, key, name, edit, hint).color(t.text_2);
        field.on_submit(|s: &mut State, _: &mut Tx| {
            s.save_google(true);
        })
    };
    let id = line(
        "google-id",
        "Client ID",
        &form.id,
        "…apps.googleusercontent.com",
    )
    .spellcheck(false)
    .on_edit_opt(|s: &mut State| self::form(s).map(|form| &mut form.id));
    let secret = line(
        "google-secret",
        "Client secret",
        &form.secret,
        "Shown once, when you make the client",
    )
    .secure()
    .on_edit_opt(|s: &mut State| self::form(s).map(|form| &mut form.secret));
    let steps = col()
        .gap(12.0)
        .child(step(
            t,
            1,
            form.client.source != "none" || typed,
            "Make a project in Google Cloud",
            width,
            [linked(t, &guide, t.text_2, room)],
        ))
        .child(step(
            t,
            2,
            typed && !form.secret.text.is_empty(),
            "Paste what the project gave you",
            width,
            [
                named(t, "Client ID", id),
                named(t, "Client secret", secret),
                told("Both stay on this Mac, encrypted."),
            ],
        ))
        .child(step(
            t,
            3,
            false,
            "Sign in",
            width,
            [told(
                "In your browser, allow calendar access and read-only access to contacts and Workspace directories.",
            )],
        ));
    let error = form.error.as_ref();
    let error = error.map(|message| kit::problem(t, message, width));
    let remove = (form.client.source == "saved").then(|| {
        button(t, format!("{key}-remove"), "Remove", Look::Quiet, |s, _| {
            s.save_google(false);
        })
    });
    let save = button(
        t,
        format!("{key}-save"),
        "Save and sign in",
        Look::Primary,
        |s, _| s.save_google(true),
    );
    let buttons = row().gap(8.0).child(ask::cancel(t, key)).child(save);
    let foot = row()
        .w(width)
        .mt(4.0)
        .justify_between()
        .child(remove.unwrap_or_else(rune::el))
        .child(buttons);
    let content = col().gap(12.0).child(steps).children(error).child(foot);
    kit::dialog(t, s, sheet, [content], |s, tx| s.leave(tx))
}
