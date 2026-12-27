//! What the window asks before it goes on: a question with a button for each answer, a line of text, or a
//! form. They stand over each other, the last one on top.

use std::rc::Rc;

use rune::{El, Key, KeyEvent, TextEdit, Tx, col, el, icon, row};

use crate::blocking::{self, Blocking};
use crate::editing::Scope;
use crate::flow::{self, Flow};
use crate::form::{self, Draft};
use crate::google_form::{self, GoogleForm};
use crate::icloud::{self, ICloud};
use crate::icons;
use crate::importing::{self, Import};
use crate::kit::{self, Look, Sheet, button, dialog, pressable, words};
use crate::menu::Act;
use crate::palette::{self, Palette};
use crate::settings_view::{self, Opened};
use crate::state::State;
use crate::theme::Theme;

pub struct Answer {
    label: &'static str,
    look: Look,
    act: Act,
}

impl Answer {
    pub fn new(
        label: &'static str,
        look: Look,
        act: impl Fn(&mut State, &mut Tx) + 'static,
    ) -> Self {
        Self {
            label,
            look,
            act: Rc::new(act),
        }
    }
}

type With<T> = Rc<dyn Fn(&mut State, T, &mut Tx)>;

pub enum Ask {
    Question {
        title: String,
        about: String,
        answers: Vec<Answer>,
    },
    /// What to delete of an event that repeats.
    Delete {
        title: String,
        scope: Scope,
        act: With<Scope>,
    },
    Text {
        title: String,
        label: &'static str,
        initial: String,
        edit: TextEdit,
        several: bool,
        act: With<String>,
    },
    /// A new event, or one to change.
    Event(Box<Draft>),
    /// Where to block the time of an event.
    Block(Box<Blocking>),
    /// To sign in to an iCloud account again.
    ICloud(Box<ICloud>),
    /// A file of events, and where they go.
    Import(Box<Import>),
    /// The steps that add an account.
    Flow(Box<Flow>),
    Settings(Box<Opened>),
    /// The Google project that MyCal signs in with.
    Google(Box<GoogleForm>),
    /// The command menu.
    Palette(Box<Palette>),
}

impl Ask {
    /// Whether the user has typed something that a stray Escape must not throw away.
    fn dirty(&self) -> bool {
        match self {
            Self::Text { initial, edit, .. } => edit.text != *initial,
            Self::Event(draft) => draft.dirty(),
            Self::Block(blocking) => blocking.dirty(),
            Self::Google(form) => form.dirty(),
            _ => false,
        }
    }

    const fn kind(&self) -> &'static str {
        match self {
            Self::Question { .. } => "question",
            Self::Settings(_) => "settings",
            Self::Google(_) => "google",
            Self::Flow(_) => "flow",
            Self::Palette(_) => "palette",
            _ => "ask",
        }
    }

    pub const fn is_settings(&self) -> bool {
        matches!(self, Self::Settings(_))
    }
}

impl State {
    pub fn ask_question(
        &mut self,
        title: impl Into<String>,
        about: impl Into<String>,
        answers: Vec<Answer>,
    ) {
        self.asks.push(Ask::Question {
            title: title.into(),
            about: about.into(),
            answers,
        });
    }

    /// Asks before something that cannot be taken back.
    pub fn confirm(
        &mut self,
        question: impl Into<String>,
        action: &'static str,
        note: impl Into<String>,
        act: impl Fn(&mut State, &mut Tx) + 'static,
    ) {
        self.ask_question(question, note, vec![Answer::new(action, Look::Danger, act)]);
    }

    pub fn ask_text(
        &mut self,
        title: impl Into<String>,
        label: &'static str,
        initial: &str,
        several: bool,
        act: impl Fn(&mut State, String, &mut Tx) + 'static,
    ) {
        self.asks.push(Ask::Text {
            title: title.into(),
            label,
            initial: initial.into(),
            edit: TextEdit::new(initial),
            several,
            act: Rc::new(act),
        });
    }

    /// Leaves what is on top, after a question when that would throw something away.
    pub fn leave(&mut self, tx: &mut Tx) {
        if self.asks.last().is_some_and(Ask::dirty) {
            self.confirm("Discard your changes?", "Discard", "", |s, _| {
                s.asks.pop();
            });
            // Escape brought it, and the keys go on in it.
            tx.focus_when_shown(format!("question-{}-cancel", self.asks.len() - 1), true);
        } else {
            self.dismiss();
        }
    }

    /// Closes what is on top without an answer: nothing is changed.
    pub fn dismiss(&mut self) {
        self.asks.pop();
        if self.asks.is_empty() {
            self.put_back();
        }
    }

    fn answer(&mut self, at: usize, tx: &mut Tx) {
        if let Some(Ask::Question { mut answers, .. }) = self.asks.pop() {
            // A press outside the card closes it, also one on a question about its event.
            self.close_details(tx);
            (answers.swap_remove(at).act)(self, tx);
        }
    }

    fn save(&mut self, tx: &mut Tx) {
        match self.asks.pop() {
            Some(Ask::Delete { scope, act, .. }) => act(self, scope, tx),
            Some(Ask::Text { edit, act, .. }) => act(self, edit.text.trim().to_owned(), tx),
            _ => {}
        }
    }
}

fn typed(s: &mut State) -> Option<&mut TextEdit> {
    match s.asks.last_mut() {
        Some(Ask::Text { edit, .. }) => Some(edit),
        _ => None,
    }
}

pub fn cancel(t: &Theme, key: &str) -> El {
    // The button leaves at once; only Escape asks.
    button(t, format!("{key}-cancel"), "Cancel", Look::Plain, |s, _| {
        s.dismiss();
    })
}

pub fn view(s: &State, t: &Theme) -> Vec<El> {
    s.asks
        .iter()
        .enumerate()
        .flat_map(|(at, ask)| drawn(s, t, ask, at))
        .collect()
}

fn drawn(s: &State, t: &Theme, ask: &Ask, at: usize) -> Vec<El> {
    // Settings is a dialog by itself, not a form that this one asks about.
    let within = at > 0 && !s.asks[at - 1].is_settings();
    // A dialog of another kind is another card, with its own way in and out.
    let key = &*format!("{}-{at}", ask.kind());
    let close = |s: &mut State, tx: &mut Tx| s.leave(tx);
    match ask {
        Ask::Question {
            title,
            about,
            answers,
        } => {
            let answers = answers.iter().enumerate().map(|(at, answer)| {
                button(
                    t,
                    format!("{key}-{}", answer.label),
                    answer.label,
                    answer.look,
                    move |s, tx| s.answer(at, tx),
                )
            });
            let buttons = kit::actions([cancel(t, key).autofocus()].into_iter().chain(answers));
            let sheet = Sheet {
                about,
                within,
                ..Sheet::new(key, title, 384.0)
            };
            dialog(t, s, sheet, [buttons], close)
        }
        Ask::Delete { title, scope, .. } => {
            let title = format!("Delete “{title}”?");
            let sheet = Sheet {
                about: "It repeats. Choose what to delete.",
                ..Sheet::new(key, &title, 384.0)
            };
            let choices = [(Scope::This, "This event"), (Scope::All, "All events")];
            let choices = choices.map(|(one, label)| {
                let line = pressable(t, format!("{key}-{label}"), label, move |s, _| {
                    if let Some(Ask::Delete { scope, .. }) = s.asks.last_mut() {
                        *scope = one;
                    }
                })
                .role("radio")
                .checked(one == *scope)
                .h(28.0)
                .px(8.0)
                .items_center()
                .radius(t.r_s)
                .hover(t.hover)
                .child(words(t, label, t.control_text, 400.0, t.text))
                .child(el().grow(1.0));
                if one == *scope {
                    line.fill(t.selected)
                        .autofocus()
                        .child(icon(&icons::TICK, 14.0).color(t.accent))
                } else {
                    line
                }
            });
            let choices = col()
                .role("radiogroup")
                .label("What to delete")
                .focus_group()
                .gap(1.0)
                .children(choices);
            let buttons = kit::actions([
                cancel(t, key),
                button(
                    t,
                    format!("{key}-delete"),
                    "Delete",
                    Look::Danger,
                    |s, tx| s.save(tx),
                ),
            ]);
            dialog(t, s, sheet, [choices, buttons], close)
        }
        Ask::Text {
            title,
            label,
            edit,
            several,
            ..
        } => {
            let name = format!("{key}-text");
            let field = if *several {
                kit::text_area(t, s, &name, label, edit, "").on_input_key(
                    |s: &mut State, event: &KeyEvent, tx: &mut Tx| {
                        let saves = event.key == Key::Enter && event.mods.cmd;
                        if saves {
                            s.save(tx);
                        }
                        saves
                    },
                )
            } else {
                kit::field(t, s, &name, label, edit, "")
                    .select_all_on_focus(true)
                    .on_submit(State::save)
            };
            let field = field.on_edit_opt(typed).autofocus();
            let buttons = kit::actions([
                cancel(t, key),
                button(t, format!("{key}-save"), "Save", Look::Primary, |s, tx| {
                    s.save(tx)
                }),
            ]);
            let sheet = Sheet {
                keeps: true,
                ..Sheet::new(key, title, 384.0)
            };
            dialog(t, s, sheet, [field, row().w_full().child(buttons)], close)
        }
        Ask::Event(draft) => form::view(s, t, draft, key),
        Ask::Block(blocking) => blocking::view(s, t, blocking, key),
        Ask::ICloud(form) => icloud::view(s, t, form, key),
        Ask::Import(import) => importing::view(s, t, import, key),
        Ask::Flow(flow) => flow::view(s, t, flow, key),
        Ask::Settings(opened) => settings_view::view(s, t, opened, key),
        Ask::Google(form) => google_form::view(s, t, form, key),
        Ask::Palette(open) => palette::view(s, t, open, key),
    }
}
