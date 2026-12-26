//! Finds the copies of one event among those shown and puts them in stacks. As `src/renderer/event-copies.ts`.

use std::collections::{HashMap, HashSet};

use crate::model::{Event, can_reply, is_icloud};

/// One event, and the others that are the same event on other calendars. The first is read and clicked.
#[derive(Clone, Debug)]
pub struct Stack<'a> {
    pub top: &'a Event,
    pub under: Vec<&'a Event>,
}

/// Two events are copies when they are at the same time and either have the same iCalendar UID, as each
/// guest's copy of an invitation has, or one is a block MyCal made for the other. An original goes on
/// top, then an iCloud copy that can reply, then an editable copy, then the order of the sidebar.
pub fn stacks<'a>(
    events: impl IntoIterator<Item = &'a Event>,
    order_of: impl Fn(&str) -> Option<usize>,
) -> Vec<Stack<'a>> {
    let events: Vec<&Event> = events.into_iter().collect();
    // Which group each event is in: the place of the group's first event.
    let mut group: Vec<usize> = (0..events.len()).collect();
    let join = |group: &mut Vec<usize>, a: usize, b: usize| {
        let (into, from) = (group[a].min(group[b]), group[a].max(group[b]));
        if into != from {
            group
                .iter_mut()
                .filter(|of| **of == from)
                .for_each(|of| *of = into);
        }
    };
    let mut by_uid: HashMap<(&str, &str, &str), Vec<usize>> = HashMap::new();
    for (at, event) in events.iter().enumerate() {
        if let Some(uid) = &event.uid {
            by_uid
                .entry((uid, &event.start, &event.end))
                .or_default()
                .push(at);
        }
    }
    for copies in by_uid.values().filter(|copies| copies.len() > 1) {
        let calendars: HashSet<&str> = copies
            .iter()
            .map(|at| events[*at].source_id.as_str())
            .collect();
        // Two occurrences can move to the same time. UID and time cannot tell a copy then.
        if calendars.len() == copies.len() {
            copies[1..]
                .iter()
                .for_each(|at| join(&mut group, copies[0], *at));
        }
    }
    if events.iter().any(|event| event.block_of.is_some()) {
        let by_id: HashMap<(&str, &str), usize> = events
            .iter()
            .enumerate()
            .map(|(at, event)| ((event.source_id.as_str(), event.id.as_str()), at))
            .collect();
        for (at, event) in events.iter().enumerate() {
            let Some(of) = &event.block_of else { continue };
            let Some(&original) = by_id.get(&(of.source_id.as_str(), of.id.as_str())) else {
                continue;
            };
            // A block that fell behind its original is at another time; the two then show apart.
            if events[original].start == event.start && events[original].end == event.end {
                join(&mut group, original, at);
            }
        }
    }
    let mut members: Vec<Vec<usize>> = vec![vec![]; events.len()];
    group
        .iter()
        .enumerate()
        .for_each(|(at, of)| members[*of].push(at));
    let rank = |at: &usize| {
        let event = events[*at];
        let replies = is_icloud(&event.source_id) && can_reply(event);
        (
            event.block_of.is_some(),
            !replies,
            !event.editable,
            order_of(&event.source_id),
        )
    };
    let stack = |mut group: Vec<usize>| {
        group.sort_by_key(rank);
        let mut copies = group.into_iter().map(|at| events[at]);
        copies.next().map(|top| Stack {
            top,
            under: copies.collect(),
        })
    };
    members.into_iter().filter_map(stack).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::EventKey;

    fn event(source: &str, id: &str, uid: Option<&str>) -> Event {
        Event {
            source_id: source.into(),
            id: id.into(),
            uid: uid.map(Into::into),
            start: "2026-12-30T10:00:00.000Z".into(),
            end: "2026-12-30T11:00:00.000Z".into(),
            ..Event::default()
        }
    }

    fn tops(events: &[Event]) -> Vec<(&str, usize)> {
        stacks(events, |_| Some(0))
            .iter()
            .map(|stack| (stack.top.id.as_str(), stack.under.len()))
            .collect()
    }

    #[test]
    fn invitations_and_blocks_go_under_the_event_they_are_of() {
        let invited = event("google:a/x", "guest", Some("u"));
        let own = Event {
            editable: true,
            ..event("google:b/y", "own", Some("u"))
        };
        let block = Event {
            block_of: Some(EventKey {
                source_id: "google:b/y".into(),
                id: "own".into(),
            }),
            editable: true,
            ..event("google:c/z", "block", None)
        };
        assert_eq!(tops(&[invited, block, own]), [("own", 2)]);
    }

    #[test]
    fn events_that_only_look_alike_stay_apart() {
        let two_of_one = [
            event("google:a/x", "1", Some("u")),
            event("google:a/x", "2", Some("u")),
        ];
        assert_eq!(tops(&two_of_one), [("1", 0), ("2", 0)]);
        let mut late = event("google:c/z", "block", None);
        late.block_of = Some(EventKey {
            source_id: "google:a/x".into(),
            id: "1".into(),
        });
        late.start = "2026-12-30T10:30:00.000Z".into();
        assert_eq!(
            tops(&[event("google:a/x", "1", None), late]),
            [("1", 0), ("block", 0)]
        );
    }
}
