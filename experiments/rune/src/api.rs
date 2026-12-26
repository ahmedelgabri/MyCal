//! How the window asks the backend for something. The answers come back on the window's thread.

use serde::de::DeserializeOwned;
use serde_json::Value;

use rune::Tx;

use crate::state::State;

pub type Answer = Result<Value, String>;
/// What an answer changes in the window.
pub type Change = Box<dyn FnOnce(&mut State, &mut Tx) + Send>;
/// Reads an answer away from the window's thread, which must not wait for a thousand events to parse.
pub type Reader = Box<dyn FnOnce(Answer) -> Change + Send>;

pub trait Bridge {
    fn ask(&self, name: &'static str, args: Vec<Value>, reader: Reader);
}

/// For a request without an answer that matters.
pub fn ignore(_: &mut State, _: Result<Value, String>, _: &mut Tx) {}

impl State {
    pub fn ask<T: DeserializeOwned + Send + 'static>(
        &self,
        name: &'static str,
        args: impl Into<Vec<Value>>,
        then: impl FnOnce(&mut State, Result<T, String>, &mut Tx) + Send + 'static,
    ) {
        let reader = move |answer: Answer| -> Change {
            let read = answer.and_then(|value| {
                serde_json::from_value::<T>(value)
                    .map_err(|error| format!("MyCal could not read an answer: {error}"))
            });
            Box::new(move |state, tx| then(state, read, tx))
        };
        self.bridge.ask(name, args.into(), Box::new(reader));
    }

    /// A request that only has something to say when it fails.
    pub fn tell(&self, name: &'static str, args: impl Into<Vec<Value>>) {
        self.ask(name, args, |state, answer: Result<Value, String>, tx| {
            if let Err(message) = answer {
                state.fail(message, tx);
            }
        });
    }
}

/// A bridge that keeps the requests, so a test can look at them and answer.
#[cfg(test)]
pub mod testing {
    use super::*;
    use std::cell::RefCell;
    use std::rc::Rc;

    pub struct Asked {
        pub name: &'static str,
        pub args: Vec<Value>,
        pub reader: Reader,
    }

    #[derive(Clone, Default)]
    pub struct Recorder(pub Rc<RefCell<Vec<Asked>>>);

    impl Bridge for Recorder {
        fn ask(&self, name: &'static str, args: Vec<Value>, reader: Reader) {
            self.0.borrow_mut().push(Asked { name, args, reader });
        }
    }

    impl Recorder {
        /// Takes the first waiting request with this name.
        pub fn take(&self, name: &str) -> Option<Asked> {
            let mut asked = self.0.borrow_mut();
            let at = asked.iter().position(|one| one.name == name)?;
            Some(asked.remove(at))
        }
    }
}
