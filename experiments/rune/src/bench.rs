//! Drives the window for `scripts/measure/compare.ts`, which reads the BENCH lines.

use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use rune::{Tx, WakeKey};

use crate::state::State;
use crate::week;

/// The probe in MyCal Next waits this long after the first event too.
const SETTLE: Duration = Duration::from_millis(6500);
const PAUSE: Duration = Duration::from_millis(500);
const SCROLL_FRAMES: usize = 360;
const SETTLED: WakeKey = WakeKey::new(3);

enum Step {
    /// Waits for events, and then for the frame after the one that drew them.
    Start,
    Drawn,
    Settle,
    /// Where the calendar was. Rune shows a frame only when it changes something, so each one moves the
    /// calendar by a point.
    Frames(f32),
    Across,
    Down,
    Rest,
    Week,
    Pause,
    Form,
    Done,
}

pub struct Bench {
    step: Step,
    /// `MYCAL_MODE=scroll` scrolls; the other mode opens the form.
    scrolls: bool,
    started: Instant,
    frame: u64,
    last: Option<f64>,
    intervals: Vec<f64>,
}

fn epoch_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |t| t.as_millis())
}

impl Bench {
    pub fn from_env() -> Option<Self> {
        if !cfg!(feature = "measure") {
            return None;
        }
        Some(Self {
            step: Step::Start,
            scrolls: std::env::var("MYCAL_MODE").is_ok_and(|mode| mode == "scroll"),
            started: Instant::now(),
            frame: 0,
            last: None,
            intervals: vec![],
        })
    }
}

fn report(json: &serde_json::Value) {
    println!("BENCH {json}");
}

/// The frame times of one scroll, in milliseconds.
fn summary(name: &str, intervals: &mut Vec<f64>) {
    intervals.sort_by(f64::total_cmp);
    let at = |share: f64| intervals[((intervals.len() - 1) as f64 * share) as usize];
    let mean = intervals.iter().sum::<f64>() / intervals.len() as f64;
    let slow = intervals.iter().filter(|ms| **ms > 12.5).count();
    report(
        &serde_json::json!({ name: { "fps": 1000.0 / mean, "p95": at(0.95), "max": at(1.0), "slow": slow } }),
    );
    intervals.clear();
}

/// Runs once a frame while the benchmark asks for the next one; true when the view has to change.
pub fn poll(s: &mut State, now: f64, tx: &mut Tx) -> bool {
    let Some(mut bench) = s.bench.take() else {
        return false;
    };
    let again = bench.advance(s, now, tx);
    s.bench = Some(bench);
    again
}

impl Bench {
    fn next(&mut self, step: Step) {
        self.step = step;
        self.last = None;
        self.intervals.clear();
    }

    /// Reports how long the step took, and starts the clock again.
    fn took(&mut self, name: &str) {
        report(&serde_json::json!({ name: self.started.elapsed().as_secs_f64() * 1000.0 }));
        self.started = Instant::now();
    }

    fn go_on(&mut self, s: &mut State, tx: &mut Tx) -> bool {
        self.started = Instant::now();
        s.go_by(1, tx);
        self.next(Step::Week);
        true
    }

    fn advance(&mut self, s: &mut State, now: f64, tx: &mut Tx) -> bool {
        match self.step {
            Step::Start if s.grid.entries.is_empty() => return false,
            Step::Settle if self.started.elapsed() < SETTLE => {
                tx.wake_after_key(SETTLED, SETTLE.saturating_sub(self.started.elapsed()));
                return false;
            }
            Step::Done => return false,
            _ => {}
        }
        tx.request_poll();
        // Rune can poll a few times for one frame, and also between the frames, which has no number.
        if [0, self.frame].contains(&tx.frame_id()) {
            return false;
        }
        self.frame = tx.frame_id();
        if let Some(last) = self.last {
            self.intervals.push((now - last) * 1000.0);
        }
        self.last = Some(now);
        let frames = self.intervals.len();
        match self.step {
            Step::Start => self.next(Step::Drawn),
            Step::Drawn => {
                let event = epoch_ms() as u64;
                report(&serde_json::json!({ "event": event, "visibleEvent": event }));
                self.started = Instant::now();
                self.next(Step::Settle);
            }
            Step::Settle => {
                report(&serde_json::json!({ "count": s.grid.entries.len() }));
                self.started = Instant::now();
                self.next(if self.scrolls {
                    Step::Frames(s.scrolled[1])
                } else {
                    Step::Rest
                });
            }
            Step::Frames(_) if frames == 60 => {
                let time: f64 = self.intervals.iter().sum();
                report(&serde_json::json!({ "fps": frames as f64 * 1000.0 / time }));
                self.next(Step::Across);
            }
            Step::Frames(top) => tx.scroll_to_y(week::KEY, top + ((frames + 1) % 2) as f32),
            Step::Across if frames == SCROLL_FRAMES => {
                summary("across", &mut self.intervals);
                self.next(Step::Down);
            }
            Step::Across => {
                let measures = week::Measures::of(s);
                let start = s.grid.column(s.now.date()) as f32 * measures.day;
                tx.scroll_to_x(week::KEY, start + frames as f32 * 15.0);
            }
            Step::Down if frames == SCROLL_FRAMES => {
                summary("down", &mut self.intervals);
                s.go_today(tx);
                self.started = Instant::now();
                self.next(Step::Rest);
                return true;
            }
            // Up and down again, 400 points each way.
            Step::Down => tx.scroll_to_y(week::KEY, ((frames as f32 * 12.0) % 800.0 - 400.0).abs()),
            Step::Rest if self.started.elapsed() > PAUSE => return self.go_on(s, tx),
            // The probe in the other two apps waits until the middle of each new day is in view.
            Step::Week if frames > 0 && s.slide.now.abs() < week::Measures::of(s).day / 2.0 => {
                self.took("navigation");
                self.next(if self.scrolls {
                    Step::Done
                } else {
                    Step::Pause
                });
            }
            Step::Pause if self.started.elapsed() > PAUSE => {
                self.started = Instant::now();
                s.new_event(tx);
                self.next(Step::Form);
                return true;
            }
            Step::Form if frames > 0 => {
                self.took("editor");
                self.next(Step::Done);
            }
            _ => {}
        }
        false
    }
}
