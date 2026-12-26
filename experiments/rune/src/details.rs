//! The card with what an event says, and what can be done with it.

use rune::{El, Tx};

use crate::editing::Fields;
use crate::model::Event;
use crate::state::State;
use crate::theme::Theme;

impl State {
    pub fn close_details(&mut self, _: &mut Tx) {}
    pub fn open_new(&mut self, _: Fields, _: &mut Tx) {}
    pub fn edit_event(&mut self, _: Event, _: &mut Tx) {}
    pub fn block_event(&mut self, _: &Event, _: &mut Tx) {}
    pub fn pick_color(&mut self, _: &str, _: [f32; 4]) {}
    pub fn rename_feed(&mut self, _: &str) {}
}

pub fn view(_: &State, _: &Theme) -> Option<El> {
    None
}
