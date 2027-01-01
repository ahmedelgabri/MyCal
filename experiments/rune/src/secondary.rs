//! Secondary dates label the grid's local days. Navigation and event times stay Gregorian.
use std::cell::RefCell;
use std::collections::VecDeque;

use chrono::NaiveDate;
use mycal::native::{SecondaryDate, secondary_dates};
use rune::tok::{Family, TextStyle};
use rune::{El, text};
use serde::{Deserialize, Serialize};

use crate::dates;
use crate::grid::{Grid, View};
use crate::prefs::Settings;
use crate::theme::Theme;

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Calendar {
    None,
    #[serde(rename = "islamic-umalqura")]
    UmmAlQura,
    #[serde(rename = "islamic-civil")]
    Civil,
    Hebrew,
    Persian,
    Chinese,
}

impl Calendar {
    pub fn hijri(self) -> bool {
        matches!(self, Self::UmmAlQura | Self::Civil)
    }
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
pub enum Language {
    #[serde(rename = "en-GB")]
    English,
    #[serde(rename = "ar")]
    Arabic,
}

struct Block {
    first: i32,
    calendar: Calendar,
    language: Language,
    dates: Vec<SecondaryDate>,
}

// Four 128-day blocks cover even a leap year starting near the end of a block.
thread_local! {
    static BLOCKS: RefCell<VecDeque<Block>> = const { RefCell::new(VecDeque::new()) };
}

impl Settings {
    pub fn secondary(&self, day: NaiveDate) -> Option<SecondaryDate> {
        let calendar = self.secondary_calendar;
        let kind = match calendar {
            Calendar::None => return None,
            Calendar::UmmAlQura => "islamic-umalqura",
            Calendar::Civil => "islamic-civil",
            Calendar::Hebrew => "hebrew",
            Calendar::Persian => "persian",
            Calendar::Chinese => "chinese",
        };
        let language = self.hijri_language;
        let first = day.to_epoch_days().div_euclid(128) * 128;
        let index = (day.to_epoch_days() - first) as usize;
        BLOCKS.with_borrow_mut(|blocks| {
            if let Some(block) = blocks.iter().find(|block| {
                block.first == first && block.calendar == calendar && block.language == language
            }) {
                return block.dates.get(index).cloned();
            }
            let locale = if language == Language::Arabic {
                "ar"
            } else {
                "en-GB"
            };
            let dates = secondary_dates(kind, locale, first).ok()?;
            let label = dates.get(index).cloned();
            blocks.truncate(3);
            blocks.push_front(Block {
                first,
                calendar,
                language,
                dates,
            });
            label
        })
    }

    pub fn secondary_style(&self, t: &Theme) -> TextStyle {
        if self.secondary_calendar.hijri() && self.hijri_language == Language::Arabic {
            TextStyle {
                family: Family::Named("system-ui"),
                ..t.lined(14.0, 400.0, 16.0)
            }
        } else {
            t.lined(12.0, 400.0, 16.0)
        }
    }

    pub fn secondary_label(&self, t: &Theme, label: String) -> El {
        text(label)
            .font(self.secondary_style(t))
            .color(t.text_2)
            .truncate()
    }

    pub fn secondary_months(&self, first: NaiveDate) -> Option<String> {
        let from = self.secondary(first)?;
        let to = self.secondary(dates::add(dates::add_months(first, 1), -1))?;
        Some(range(from.month, to.month))
    }

    pub fn secondary_title(&self, grid: &Grid) -> Option<String> {
        let (first, after) = match grid.view {
            View::Month => {
                let month = grid.focus();
                (month, dates::add_months(month, 1))
            }
            _ => grid.in_view(),
        };
        let from = self.secondary(first)?;
        let to = self.secondary(dates::add(after, -1))?;
        Some(if grid.view == View::Year {
            range(from.year, to.year)
        } else if from.year != to.year {
            format!("{} {} – {} {}", from.month, from.year, to.month, to.year)
        } else {
            format!("{} {}", range(from.month, to.month), to.year)
        })
    }
}

fn range(from: String, to: String) -> String {
    if from == to {
        from
    } else {
        format!("{from} – {to}")
    }
}
