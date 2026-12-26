//! Where events sit in a day column. The overlap rule is the one of `src/renderer/event-overlap.ts`.

use chrono::{Duration, NaiveDate, NaiveDateTime, NaiveTime};

pub const OVERLAP_INDENT: f32 = 12.0;
/// How much of a card shows when another one that starts with it lies over it.
const SHARED_OVERLAP: f32 = 0.5;
/// FullCalendar moves events by one of its slots.
pub const SNAP_MINUTES: i64 = 30;

/// Minutes from the start of the day.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Span {
    pub start: f32,
    pub end: f32,
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Placement {
    pub depth: usize,
    pub column: usize,
    pub columns: usize,
}

impl Placement {
    /// The left edge and the width of the card in a column `width` points wide.
    pub fn across(self, width: f32) -> (f32, f32) {
        let indent = self.depth as f32 * OVERLAP_INDENT;
        let share = (width - indent) / self.columns as f32;
        let left = indent + self.column as f32 * share;
        let after = (self.columns - self.column - 1) as f32;
        let right = (after - SHARED_OVERLAP).max(0.0) * share;
        (left, width - left - right)
    }
}

/// `together` is how long, in minutes, the title and time of an event are: an event that starts
/// later than that goes over the earlier one, and one that starts sooner shares the width with it.
pub fn place_overlaps(spans: &[Span], together: f32) -> Vec<Placement> {
    let mut order: Vec<usize> = (0..spans.len()).collect();
    order.sort_by(|&a, &b| {
        let (a, b) = (spans[a], spans[b]);
        a.start.total_cmp(&b.start).then(b.end.total_cmp(&a.end))
    });
    let mut placed = vec![Placement::default(); spans.len()];
    let mut active: Vec<usize> = vec![];
    for i in order {
        let span = spans[i];
        active.retain(|&j| spans[j].end > span.start);
        let depth = active
            .iter()
            .filter(|&&j| span.start - spans[j].start >= together)
            .map(|&j| placed[j].depth + 1)
            .max()
            .unwrap_or(0);
        let beside: Vec<usize> = active
            .iter()
            .copied()
            .filter(|&j| placed[j].depth == depth)
            .collect();
        let column = (0..)
            .find(|c| beside.iter().all(|&j| placed[j].column != *c))
            .unwrap_or(0);
        let columns = beside
            .iter()
            .map(|&j| placed[j].columns)
            .max()
            .unwrap_or(1)
            .max(column + 1);
        for j in beside {
            placed[j].columns = columns;
        }
        placed[i] = Placement {
            depth,
            column,
            columns,
        };
        active.push(i);
    }
    placed
}

/// The part of an event that falls on `day`.
pub fn on_day(start: NaiveDateTime, end: NaiveDateTime, day: NaiveDate) -> Option<Span> {
    let midnight = day.and_time(NaiveTime::MIN);
    let minutes =
        |t: NaiveDateTime| ((t - midnight).num_seconds() as f32 / 60.0).clamp(0.0, 1440.0);
    let span = Span {
        start: minutes(start),
        end: minutes(end),
    };
    (start < midnight + Duration::days(1) && (end > midnight || start == end && start >= midnight))
        .then_some(span)
}

/// How far a drag of `dx`, `dy` points moves an event: whole days, and minutes in steps.
pub fn dragged(dx: f32, dy: f32, day_width: f32, hour_height: f32) -> Duration {
    let days = (dx / day_width).round() as i64;
    let steps = (dy / hour_height * 60.0 / SNAP_MINUTES as f32).round() as i64;
    Duration::days(days) + Duration::minutes(steps * SNAP_MINUTES)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn placed(spans: &[(f32, f32)]) -> Vec<(usize, usize, usize)> {
        let spans: Vec<Span> = spans
            .iter()
            .map(|&(start, end)| Span { start, end })
            .collect();
        place_overlaps(&spans, 50.0)
            .iter()
            .map(|p| (p.depth, p.column, p.columns))
            .collect()
    }

    #[test]
    fn events_that_start_together_share_the_width() {
        assert_eq!(
            placed(&[(600.0, 660.0), (610.0, 670.0)]),
            [(0, 0, 2), (0, 1, 2)]
        );
    }

    #[test]
    fn a_later_event_goes_over_the_one_it_starts_in() {
        assert_eq!(
            placed(&[(600.0, 800.0), (660.0, 700.0)]),
            [(0, 0, 1), (1, 0, 1)]
        );
    }

    #[test]
    fn events_one_after_the_other_keep_the_whole_width() {
        assert_eq!(
            placed(&[(600.0, 660.0), (660.0, 700.0)]),
            [(0, 0, 1), (0, 0, 1)]
        );
    }

    #[test]
    fn a_card_reaches_half_under_the_next_one() {
        let first = Placement {
            depth: 0,
            column: 0,
            columns: 2,
        };
        let last = Placement {
            depth: 0,
            column: 1,
            columns: 2,
        };
        assert_eq!(first.across(100.0), (0.0, 75.0));
        assert_eq!(last.across(100.0), (50.0, 50.0));
    }

    #[test]
    fn an_event_past_midnight_is_cut_at_each_day() {
        let day = NaiveDate::from_ymd_opt(2026, 12, 28).unwrap();
        let start = day.and_hms_opt(23, 0, 0).unwrap();
        let end = start + Duration::hours(2);
        assert_eq!(
            on_day(start, end, day),
            Some(Span {
                start: 1380.0,
                end: 1440.0
            })
        );
        assert_eq!(
            on_day(start, end, day.succ_opt().unwrap()),
            Some(Span {
                start: 0.0,
                end: 60.0
            })
        );
        assert_eq!(on_day(start, end, day.pred_opt().unwrap()), None);
    }

    #[test]
    fn a_drag_moves_by_days_and_half_hours() {
        assert_eq!(
            dragged(-210.0, 22.0, 200.0, 48.0),
            Duration::days(-1) + Duration::minutes(30)
        );
        assert_eq!(dragged(40.0, 11.0, 200.0, 48.0), Duration::zero());
    }
}
