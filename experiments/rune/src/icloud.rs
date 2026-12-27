//! The form that connects an iCloud account, in a dialog of its own or in the account flow. As
//! `src/renderer/kit/forms/ICloudForm.tsx`.

use rune::{El, TextEdit, Tx, col};

use crate::ask::Ask;
use crate::kit::{self, Look, Sheet, button, field, flow, linked};
use crate::meeting::Part;
use crate::model::{Account, Connected};
use crate::state::State;
use crate::theme::Theme;

const APPLE_ACCOUNT: &str = "https://account.apple.com/account/manage";
const PASSWORD_HELP: &str = "https://support.apple.com/en-us/102654";

pub struct ICloud {
    /// The account to sign in to again; none for a new one.
    again: Option<Account>,
    email: TextEdit,
    password: TextEdit,
    busy: bool,
    error: Option<String>,
}

impl ICloud {
    pub fn new(again: Option<Account>) -> Self {
        let email = again.as_ref().map_or("", |account| &account.email);
        Self {
            email: TextEdit::new(email),
            password: TextEdit::new(""),
            again,
            busy: false,
            error: None,
        }
    }
}

fn form(s: &mut State) -> Option<&mut ICloud> {
    match s.asks.last_mut() {
        Some(Ask::ICloud(form)) => Some(form),
        Some(Ask::Flow(flow)) => flow.icloud(),
        _ => None,
    }
}

impl State {
    fn connect_icloud(&mut self, _: &mut Tx) {
        let Some(form) = form(self) else { return };
        let (email, password) = (
            form.email.text.clone(),
            form.password.text.trim().to_owned(),
        );
        if form.busy || email.trim().is_empty() || password.is_empty() {
            return;
        }
        form.password.replace_text("");
        (form.busy, form.error) = (true, None);
        let again = form.again.as_ref().map(|account| account.id.clone());
        let mut args = vec![email.into(), password.into()];
        args.extend(again.map(Into::into));
        self.ask(
            "connectICloud",
            args,
            |s, answer: Result<Connected, String>, tx| {
                // Closed before the answer came.
                let Some(form) = self::form(s).filter(|form| form.busy) else {
                    return;
                };
                form.busy = false;
                match answer {
                    Ok(account) if form.again.is_none() => s.flow_connected(account),
                    Ok(account) => {
                        s.asks.pop();
                        s.signed_in_again(&account.email, tx);
                    }
                    Err(message) => form.error = Some(message),
                }
            },
        );
    }
}

/// What the form holds, for a room of this width.
pub fn fields(s: &State, t: &Theme, form: &ICloud, width: f32) -> El {
    let part = |text: &str, url: Option<&str>| Part {
        text: text.into(),
        url: url.map(Into::into),
    };
    let about = [
        part("In your ", None),
        part("Apple Account", Some(APPLE_ACCOUNT)),
        part(
            ", open Sign-In and Security, then App-Specific Passwords, and create one named MyCal (",
            None,
        ),
        part("how", Some(PASSWORD_HELP)),
        part("). Do not enter your regular Apple Account password.", None),
    ];
    let line = |key, name, edit| {
        let line = field(t, s, key, name, edit, name)
            .required(true)
            .on_submit(State::connect_icloud);
        kit::off(line, form.busy)
    };
    let email = line("icloud-email", "Apple Account email", &form.email)
        .on_edit_opt(|s: &mut State| self::form(s).map(|form| &mut form.email));
    let password = line("icloud-password", "App-specific password", &form.password)
        .secure()
        .on_edit_opt(|s: &mut State| self::form(s).map(|form| &mut form.password));
    let label = if form.busy {
        "Checking iCloud…"
    } else {
        "Connect to iCloud"
    };
    let connect = button(
        t,
        "icloud-connect",
        label,
        Look::Primary,
        State::connect_icloud,
    );
    let style = t.font(t.control_text, 400.0);
    let error = form
        .error
        .as_ref()
        .map(|message| flow(t, message, style, t.text, width, |line, _| line).role("alert"));
    col()
        .w(width)
        .gap(12.0)
        .child(linked(t, &about, t.text, width))
        .child(email)
        .child(password)
        .children(error)
        .child(kit::off(connect.w(width), form.busy))
}

pub fn view(s: &State, t: &Theme, form: &ICloud, key: &str) -> Vec<El> {
    let sheet = Sheet {
        keeps: true,
        ..Sheet::new(key, "Reconnect iCloud", 448.0)
    };
    let width = sheet.width.min(s.window.0 - 32.0) - 32.0;
    kit::dialog(t, s, sheet, [fields(s, t, form, width)], |s, tx| {
        s.leave(tx);
    })
}
