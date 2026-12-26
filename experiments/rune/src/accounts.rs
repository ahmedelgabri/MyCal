//! Signing in to an account again, and taking an account or a link away: as `src/renderer/main.tsx`.

use rune::Tx;
use serde_json::Value;

use crate::ask::{Answer, Ask};
use crate::icloud::ICloud;
use crate::kit::Look;
use crate::model::{Account, AskedBlocks, Feed, Provider};
use crate::state::State;

pub fn counted(count: usize, thing: &str) -> String {
    let end = if count == 1 { "" } else { "s" };
    format!("{count} {thing}{end}")
}

impl State {
    pub fn sign_in_again(&mut self, account: &Account, _: &mut Tx) {
        if account.provider == Provider::ICloud {
            self.asks
                .push(Ask::ICloud(Box::new(ICloud::new(Some(account.clone())))));
            return;
        }
        let email = account.email.clone();
        self.ask(
            "reconnectAccount",
            [account.id.as_str().into()],
            move |s, answer: Result<Value, String>, tx| match answer {
                Ok(_) => s.signed_in_again(&email, tx),
                Err(message) => s.toast(message, tx),
            },
        );
    }

    pub fn signed_in_again(&mut self, email: &str, tx: &mut Tx) {
        self.toast(format!("Signed in to {email} again"), tx);
    }

    pub fn dismiss_issue(&mut self, issue: i64, _: &mut Tx) {
        self.tell("dismissWriteIssue", [issue.into()]);
    }

    pub fn remove_feed(&mut self, feed: &Feed) {
        let id = feed.id.clone();
        self.confirm(
            format!("Remove {} from this computer?", feed.title),
            "Remove",
            "The calendar itself does not change.",
            move |s, _| {
                let ask = [id.as_str().into()];
                s.ask(
                    "removeFeed",
                    ask,
                    |s, answer: Result<Value, String>, tx| match answer {
                        Ok(_) => s.load_feeds(),
                        Err(message) => s.toast(message, tx),
                    },
                );
            },
        );
    }

    pub fn remove_account(&mut self, account: &Account) {
        let gone = account.clone();
        let note = if account.provider == Provider::ICloud {
            "Its events stay in iCloud. Revoke the MyCal app-specific password in your Apple Account."
        } else {
            "Its events stay at Google."
        };
        self.confirm(
            format!("Remove {} from this computer?", account.email),
            "Remove",
            note,
            move |s, _| {
                let (gone, ask) = (gone.clone(), [gone.id.as_str().into()]);
                s.ask(
                    "blocksFromAccount",
                    ask,
                    move |s, blocks: Result<AskedBlocks, String>, tx| match blocks {
                        Ok(blocks) => s.ask_about_blocks_from(&gone, blocks),
                        Err(message) => s.toast(message, tx),
                    },
                );
            },
        );
    }

    fn ask_about_blocks_from(&mut self, account: &Account, blocks: AskedBlocks) {
        let id = account.id.clone();
        if blocks.count == 0 {
            self.forget_account(&id, None);
            return;
        }
        let note = format!(
            "At least {} on other calendars {} made from events of {}. Kept blocks stay on their calendars.",
            counted(blocks.count, "block"),
            if blocks.count == 1 { "was" } else { "were" },
            account.email,
        );
        self.ask_about_blocks(
            "Delete the blocks made from this account’s events?".into(),
            note,
            move |s, delete, _| {
                s.forget_account(&id, delete.then_some(blocks.batch.as_str()));
            },
        );
    }

    fn forget_account(&mut self, id: &str, batch: Option<&str>) {
        self.ask(
            "removeAccount",
            [id.into(), batch.into()],
            |s, answer: Result<Value, String>, tx| match answer {
                Ok(_) => s.load_accounts(),
                Err(message) => s.toast(message, tx),
            },
        );
    }

    /// Asks whether to delete blocks or keep them as plain events. Keep is the main answer: it loses
    /// nothing.
    fn ask_about_blocks(
        &mut self,
        question: String,
        note: String,
        act: impl Fn(&mut Self, bool, &mut Tx) + Clone + 'static,
    ) {
        let keep = act.clone();
        self.ask_question(
            question,
            note,
            vec![
                Answer::new("Delete them", Look::Danger, move |s, tx| act(s, true, tx)),
                Answer::new("Keep them", Look::Primary, move |s, tx| keep(s, false, tx)),
            ],
        );
    }

    /// Asks about block deletes that wait for the user. Cancel leaves them waiting, until the next start.
    pub fn ask_about_held_blocks(&mut self, held: AskedBlocks) {
        if held.count == 0 {
            return;
        }
        self.ask_about_blocks(
            format!("MyCal wants to delete {}", counted(held.count, "block")),
            "Their events were cancelled or declined. Kept blocks become plain events and no longer follow anything.".into(),
            move |s, delete, _| {
                let choice = if delete { "delete" } else { "keep" };
                s.ask(
                    "answerHeldBlocks",
                    [choice.into(), held.batch.as_str().into()],
                    |s, left: Result<usize, String>, tx| match left {
                        Ok(0) => {}
                        Ok(left) => {
                            let stay = if left == 1 { "it stays" } else { "they stay" };
                            let left = counted(left, "block");
                            s.toast(format!("MyCal could not check {left}, so {stay}. It asks again when MyCal starts."), tx);
                        }
                        Err(message) => s.toast(message, tx),
                    },
                );
            },
        );
    }
}
