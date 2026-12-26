//! Which events of a row of days show, and where: a port of the "sliced" layout of FullCalendar 7
//! (`buildPixelLimitedLayout` and `buildLevelLimitedLayout` in its day grid). An event with no room on
//! some of its days is cut there, and shows on its other days.

use std::collections::HashMap;

/// The days of an event in a row, counted from the row's first, and how high it is drawn.
#[derive(Clone, Copy, Debug)]
pub struct Bar {
    pub start: usize,
    pub end: usize,
    pub height: f32,
}

/// A part of an event: all of its days in the row, or some that lie next to each other.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Piece {
    /// The place of the event in the list given.
    pub bar: usize,
    pub start: usize,
    pub end: usize,
    whole: bool,
}

pub struct Rows {
    /// What shows, each with its place from the top.
    pub shown: Vec<(Piece, f32)>,
    pub hidden: Vec<Piece>,
}

impl Rows {
    /// Under the last event of a day.
    pub fn bottom(&self, bars: &[Bar], day: usize) -> f32 {
        self.shown
            .iter()
            .filter(|(piece, _)| piece.touches(day, day + 1))
            .map(|(piece, top)| top + bars[piece.bar].height)
            .fold(0.0, f32::max)
    }

    pub fn hidden_on(&self, day: usize) -> usize {
        self.hidden
            .iter()
            .filter(|piece| piece.touches(day, day + 1))
            .count()
    }
}

type Key = (usize, Option<usize>);
type Levels = Vec<Vec<Piece>>;
type Tops = HashMap<Key, f32>;
type Span = (usize, usize);

/// For adding up heights.
const NEAR: f32 = 0.001;

impl Piece {
    fn key(&self) -> Key {
        (self.bar, (!self.whole).then_some(self.start))
    }

    const fn touches(&self, start: usize, end: usize) -> bool {
        self.start < end && start < self.end
    }

    const fn order(&self) -> (usize, usize) {
        (self.bar, self.start)
    }

    const fn cut(self, (start, end): Span) -> Self {
        Self {
            bar: self.bar,
            start,
            end,
            whole: self.whole && start == self.start && end == self.end,
        }
    }

    const fn span(&self) -> Span {
        (self.start, self.end)
    }

    /// The parts of this piece outside the spans.
    fn without(self, covered: &[Span]) -> Vec<Self> {
        without(self.span(), covered)
            .into_iter()
            .map(|span| self.cut(span))
            .collect()
    }
}

/// The parts of a span outside other spans.
fn without((start, end): Span, covered: &[Span]) -> Vec<Span> {
    let mut covered = covered.to_vec();
    covered.sort_unstable();
    let (mut from, mut rest) = (start, vec![]);
    for (first, after) in covered
        .into_iter()
        .filter(|(first, after)| *first < end && start < *after)
    {
        if first > from {
            rest.push((from, first));
        }
        from = from.max(after);
    }
    if from < end {
        rest.push((from, end));
    }
    rest
}

fn insert(level: &mut Vec<Piece>, piece: Piece) {
    let at = level.partition_point(|other| other.start < piece.start);
    level.insert(at, piece);
}

fn is_free(level: &[Piece], piece: &Piece) -> bool {
    !level
        .iter()
        .any(|other| other.touches(piece.start, piece.end))
}

/// Each event in the first level with room for it; the rest when there is no such level.
fn levels_of(bars: &[Bar], most: usize) -> (Levels, Vec<Piece>) {
    let (mut levels, mut left) = (Levels::new(), vec![]);
    for (at, bar) in bars.iter().enumerate() {
        let piece = Piece {
            bar: at,
            start: bar.start,
            end: bar.end,
            whole: true,
        };
        let level = levels
            .iter()
            .position(|level| is_free(level, &piece))
            .unwrap_or(levels.len());
        if level >= most {
            left.push(piece);
            continue;
        }
        if level == levels.len() {
            levels.push(vec![]);
        }
        insert(&mut levels[level], piece);
    }
    (levels, left)
}

struct Placed {
    levels: Levels,
    tops: Tops,
    left: Vec<Piece>,
}

/// Puts every piece right under those over its days. A piece that would reach under `most` is left out.
fn stack(levels: &Levels, bars: &[Bar], most: f32) -> Placed {
    let mut placed = Placed {
        levels: vec![],
        tops: Tops::new(),
        left: vec![],
    };
    for piece in levels.iter().flatten() {
        let (mut top, mut at) = (0.0_f32, 0);
        for (level, others) in placed.levels.iter().enumerate() {
            for other in others
                .iter()
                .filter(|other| other.touches(piece.start, piece.end))
            {
                top = top.max(placed.tops[&other.key()] + bars[other.bar].height);
                at = level + 1;
            }
        }
        if top + bars[piece.bar].height > most + NEAR {
            placed.left.push(*piece);
            continue;
        }
        if at == placed.levels.len() {
            placed.levels.push(vec![]);
        }
        insert(&mut placed.levels[at], *piece);
        placed.tops.insert(piece.key(), top);
    }
    placed
}

/// Takes the days of a piece into those with a "more" link, and says which are new.
fn cover(links: &mut Vec<Span>, piece: &Piece) -> Vec<Span> {
    let new = without(piece.span(), links);
    let (mut start, mut end) = piece.span();
    links.retain(|link| {
        let touches = link.0 < piece.end && piece.start < link.1;
        if touches {
            (start, end) = (start.min(link.0), end.max(link.1));
        }
        !touches
    });
    links.push((start, end));
    links.sort_unstable();
    new
}

enum Work {
    Place(Piece),
    Link(Span),
}

/// Finds room for pieces that were left out, cut into parts where that helps. A "more" link takes the
/// level that `link_level` gives, and what stood there moves. Without it, a link stands under the levels.
fn place(
    levels: &mut Levels,
    extra: Vec<Piece>,
    link_level: Option<&dyn Fn(Span, &Levels) -> usize>,
) -> Vec<Piece> {
    let (mut hidden, mut links, mut taken) = (vec![], vec![], Vec::<(Span, usize)>::new());
    let mut work: Vec<Work> = extra.into_iter().rev().map(Work::Place).collect();
    while let Some(next) = work.pop() {
        let mut hide = |piece: Piece, work: &mut Vec<Work>| {
            if link_level.is_some() {
                work.extend(cover(&mut links, &piece).into_iter().rev().map(Work::Link));
            }
            hidden.push(piece);
        };
        match next {
            Work::Place(piece) => {
                let end = lowest_free(&taken, piece.span(), levels.len());
                if let Some(level) = levels[..end]
                    .iter_mut()
                    .find(|level| is_free(level, &piece))
                {
                    insert(level, piece);
                    continue;
                }
                let Some((level, parts)) = best_cut(piece, levels, &taken) else {
                    hide(piece, &mut work);
                    continue;
                };
                let kept: Vec<Span> = parts.iter().map(Piece::span).collect();
                for part in parts {
                    insert(&mut levels[level], part);
                }
                for rest in piece.without(&kept) {
                    hide(rest, &mut work);
                }
            }
            Work::Link(span) => {
                let Some(from) = link_level
                    .filter(|_| !levels.is_empty())
                    .map(|level| level(span, levels))
                else {
                    continue;
                };
                taken.push((span, from));
                for level in levels.iter_mut().skip(from) {
                    let (out, stay): (Vec<Piece>, _) = level
                        .iter()
                        .partition(|piece| piece.touches(span.0, span.1));
                    *level = stay;
                    for piece in out {
                        hide(
                            piece.cut((piece.start.max(span.0), piece.end.min(span.1))),
                            &mut work,
                        );
                        work.extend(piece.without(&[span]).into_iter().rev().map(Work::Place));
                    }
                }
            }
        }
    }
    hidden
}

/// The first level that a "more" link over these days has taken.
fn lowest_free(taken: &[(Span, usize)], (start, end): Span, levels: usize) -> usize {
    taken
        .iter()
        .filter(|(span, _)| span.0 < end && start < span.1)
        .map(|(_, level)| *level)
        .fold(levels, usize::min)
}

/// The level where most of an event shows in at most three parts. Each part more has its price.
fn best_cut(piece: Piece, levels: &Levels, taken: &[(Span, usize)]) -> Option<(usize, Vec<Piece>)> {
    let length = (piece.end - piece.start) as f32;
    let mut best: Option<(f32, usize, Vec<Piece>)> = None;
    for (at, level) in levels.iter().enumerate() {
        let mut blocked: Vec<Span> = level.iter().map(Piece::span).collect();
        blocked.extend(
            taken
                .iter()
                .filter(|(_, from)| at >= *from)
                .map(|(span, _)| *span),
        );
        let mut runs = piece.without(&blocked);
        runs.sort_by_key(|run| (std::cmp::Reverse(run.end - run.start), run.start));
        let mut shown = 0;
        for count in 1..=runs.len().min(3) {
            shown += runs[count - 1].end - runs[count - 1].start;
            if shown == piece.end - piece.start {
                break;
            }
            let score = shown as f32 / length - 0.15 * (count - 1) as f32;
            if best.as_ref().is_none_or(|(most, _, parts)| {
                score > *most || (score == *most && count < parts.len())
            }) {
                best = Some((score, at, runs[..count].to_vec()));
            }
        }
    }
    best.map(|(_, level, mut parts)| {
        parts.sort_by_key(Piece::order);
        (level, parts)
    })
}

/// As many events as fit in `room`, with a link of the height `link` under those of a day with more.
pub fn within(bars: &[Bar], room: f32, link: f32) -> Rows {
    let lowest = bars
        .iter()
        .map(|bar| bar.height)
        .fold(f32::INFINITY, f32::min);
    let (levels, beyond) = levels_of(bars, ((room / lowest).ceil() as usize).max(8));
    let whole = stack(&levels, bars, room);
    let mut extra: Vec<Piece> = whole.left.iter().copied().chain(beyond).collect();
    extra.sort_by_key(Piece::order);
    let over_link = (room - link).max(0.0);
    let is_over_link = |piece: &Piece| {
        whole
            .tops
            .get(&piece.key())
            .is_some_and(|top| top + bars[piece.bar].height <= over_link + NEAR)
    };
    let mut levels = whole.levels.clone();
    let mut hidden = place(
        &mut levels,
        extra,
        Some(&|(start, end), levels: &Levels| {
            let last = levels
                .iter()
                .enumerate()
                .rev()
                .find(|(_, level)| level.iter().any(|piece| piece.touches(start, end)));
            last.map_or(0, |(at, level)| {
                at + usize::from(
                    level
                        .iter()
                        .filter(|piece| piece.touches(start, end))
                        .all(is_over_link),
                )
            })
        }),
    );

    let mut tops = stack(&levels, bars, f32::INFINITY).tops;
    let mut links = vec![];
    for piece in &hidden {
        cover(&mut links, piece);
    }
    let is_out = |piece: &Piece, tops: &Tops, links: &[Span]| {
        tops.get(&piece.key()).is_some_and(|top| {
            let bottom = top + bars[piece.bar].height;
            bottom > room + NEAR
                || (bottom > over_link + NEAR
                    && links.iter().any(|link| piece.touches(link.0, link.1)))
        })
    };
    let all: Vec<Piece> = levels.iter().flatten().copied().collect();
    let mut queue: std::collections::VecDeque<Piece> = all
        .iter()
        .filter(|piece| is_out(piece, &tops, &links))
        .copied()
        .collect();
    while let Some(piece) = queue.pop_front() {
        if !is_out(&piece, &tops, &links) {
            continue;
        }
        tops.remove(&piece.key());
        hidden.push(piece);
        let new = cover(&mut links, &piece);
        let left: Levels = levels
            .iter()
            .map(|level| {
                level
                    .iter()
                    .filter(|piece| tops.contains_key(&piece.key()))
                    .copied()
                    .collect()
            })
            .collect();
        tops.extend(stack(&left, bars, f32::INFINITY).tops);
        for span in new {
            queue.extend(
                all.iter()
                    .filter(|piece| piece.touches(span.0, span.1) && is_out(piece, &tops, &links)),
            );
        }
    }
    finish(all, &tops, hidden)
}

/// At most `lines` lines. A "more" link takes the last of them, or stands under them.
pub fn lines(bars: &[Bar], lines: usize, link_inside: bool) -> Rows {
    let (mut levels, extra) = levels_of(bars, lines);
    let last = |_, levels: &Levels| levels.len() - 1;
    let hidden = place(
        &mut levels,
        extra,
        if link_inside { Some(&last) } else { None },
    );
    let tops = stack(&levels, bars, f32::INFINITY).tops;
    finish(levels.into_iter().flatten().collect(), &tops, hidden)
}

fn finish(all: Vec<Piece>, tops: &Tops, hidden: Vec<Piece>) -> Rows {
    let mut shown: Vec<(Piece, f32)> = all
        .into_iter()
        .filter_map(|piece| Some((piece, *tops.get(&piece.key())?)))
        .collect();
    // The order they are drawn in: each day has the events that start in it.
    shown.sort_by_key(|(piece, _)| (piece.start, piece.bar));
    Rows { shown, hidden }
}

#[cfg(test)]
mod tests {
    use super::*;

    const fn bar(start: usize, end: usize, height: f32) -> Bar {
        Bar { start, end, height }
    }

    fn shown(rows: &Rows) -> Vec<(usize, usize, usize, f32)> {
        let mut shown: Vec<_> = rows
            .shown
            .iter()
            .map(|(piece, top)| (piece.bar, piece.start, piece.end, *top))
            .collect();
        shown.sort_by_key(|(bar, start, ..)| (*bar, *start));
        shown
    }

    #[test]
    fn what_fits_shows_without_a_link() {
        let rows = within(&[bar(0, 1, 21.0); 4], 88.0, 24.0);
        assert_eq!(
            shown(&rows),
            [
                (0, 0, 1, 0.0),
                (1, 0, 1, 21.0),
                (2, 0, 1, 42.0),
                (3, 0, 1, 63.0)
            ]
        );
        assert!(rows.hidden.is_empty());
    }

    #[test]
    fn a_link_needs_room_of_its_own() {
        let rows = within(
            &[
                bar(3, 4, 23.0),
                bar(3, 4, 21.0),
                bar(3, 4, 21.0),
                bar(3, 4, 21.0),
                bar(3, 4, 21.0),
            ],
            88.0,
            24.0,
        );
        assert_eq!(shown(&rows), [(0, 3, 4, 0.0), (1, 3, 4, 23.0)]);
        assert_eq!((rows.hidden_on(3), rows.hidden_on(2)), (3, 0));
    }

    #[test]
    fn a_long_event_shows_on_the_days_with_room() {
        let mut bars = vec![bar(0, 1, 21.0); 4];
        bars.push(bar(0, 3, 21.0));
        let rows = within(&bars, 88.0, 24.0);
        assert!(shown(&rows).contains(&(4, 1, 3, 0.0)), "{:?}", shown(&rows));
        assert_eq!((rows.hidden_on(0), rows.hidden_on(1)), (2, 0));
    }

    #[test]
    fn a_folded_row_has_one_line_or_a_link() {
        let rows = lines(
            &[bar(0, 2, 23.0), bar(1, 2, 23.0), bar(3, 4, 23.0)],
            1,
            true,
        );
        assert_eq!(shown(&rows), [(0, 0, 1, 0.0), (2, 3, 4, 0.0)]);
        assert_eq!(
            (rows.hidden_on(0), rows.hidden_on(1), rows.hidden_on(3)),
            (0, 2, 0)
        );
    }
}
