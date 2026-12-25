use crate::{items, text};
use anyhow::{ensure, Context, Result};
use chrono::{DateTime, Datelike, Local, NaiveDate, NaiveDateTime, Timelike, Utc};
use serde_json::{json, Value};

const WEEK: [&str; 7] = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const UNITS: [(&str, &str); 4] = [
    ("day", "DAILY"),
    ("week", "WEEKLY"),
    ("month", "MONTHLY"),
    ("year", "YEARLY"),
];

pub fn wall_shift(previous: &Value, fields: &Value, key: &str) -> Result<i64> {
    ensure!(previous["allDay"]==fields["allDay"],"Switching a whole series between all-day and timed is not supported. Change this event only.");
    let wall = |value: &str| -> Result<i64> {
        let local = if value.len() == 10 {
            value.parse::<NaiveDate>()?.and_hms_opt(0, 0, 0).unwrap()
        } else {
            DateTime::parse_from_rfc3339(value)?
                .with_timezone(&Local)
                .naive_local()
                .with_second(0)
                .context("Invalid time")?
        };
        Ok(local.and_utc().timestamp())
    };
    Ok(wall(text(fields, key))? - wall(text(previous, key))?)
}

fn weekday(day: &Value) -> Result<&'static str> {
    WEEK.get(day.as_u64().context("Expected weekday")? as usize)
        .copied()
        .context("Invalid weekday")
}

pub fn encode(rule: &Value, all_day: bool) -> Result<String> {
    let freq = UNITS
        .iter()
        .find(|(k, _)| rule["unit"] == *k)
        .context("Unknown repeat rule")?
        .1;
    let mut parts = vec![format!("FREQ={freq}")];
    if let Some(interval) = rule.get("interval") {
        let interval = interval
            .as_u64()
            .filter(|n| *n > 0)
            .context("Invalid repeat interval")?;
        if interval > 1 {
            parts.push(format!("INTERVAL={interval}"))
        }
    }
    if freq == "WEEKLY" && !items(&rule["weekdays"]).is_empty() {
        let days = items(&rule["weekdays"])
            .iter()
            .map(weekday)
            .collect::<Result<Vec<_>>>()?;
        parts.push(format!("BYDAY={}", days.join(",")));
    }
    if freq == "MONTHLY" && rule["monthly"].is_object() {
        let nth = &rule["monthly"];
        let week = nth["week"].as_i64().context("Invalid week")?;
        ensure!(matches!(week, -1 | 1..=4), "Invalid week");
        parts.push(format!("BYDAY={week}{}", weekday(&nth["weekday"])?));
    }
    if let Some(count) = rule.get("count") {
        let count = count
            .as_u64()
            .filter(|n| *n > 0)
            .context("Invalid repeat count")?;
        parts.push(format!("COUNT={count}"))
    } else if let Some(until) = rule.get("until") {
        let day = until
            .as_str()
            .context("Invalid repeat end")?
            .parse::<NaiveDate>()?;
        let limit = if all_day {
            day.format("%Y%m%d").to_string()
        } else {
            day.and_hms_opt(23, 59, 59)
                .unwrap()
                .and_local_timezone(Local)
                .latest()
                .context("Invalid time")?
                .with_timezone(&Utc)
                .format("%Y%m%dT%H%M%SZ")
                .to_string()
        };
        parts.push(format!("UNTIL={limit}"));
    }
    Ok(parts.join(";"))
}

pub fn decode(lines: &[String], start: NaiveDate) -> Value {
    if lines.is_empty() {
        return Value::Null;
    }
    let mut rules = lines.iter().filter_map(|line| line.strip_prefix("RRULE:"));
    if let Some(rule) = rules.next() {
        if rules.next().is_none() && !lines.iter().any(|l| l.starts_with("RDATE")) {
            if let Some(value) = parse(rule, start) {
                return value;
            }
        }
    }
    json!("other")
}

fn parse(line: &str, start: NaiveDate) -> Option<Value> {
    let parts = line
        .split(';')
        .map(|s| s.split_once('='))
        .collect::<Option<Vec<_>>>()?;
    let freq = parts.iter().find(|(name, _)| *name == "FREQ")?.1;
    let unit = UNITS.iter().find(|(_, s)| *s == freq)?.0;
    let mut rule = json!({"unit":unit,"interval":1});
    let day = |name: &str| WEEK.iter().position(|v| *v == name);
    let mut seen = std::collections::HashSet::new();
    for (name, value) in parts {
        if !seen.insert(name) || (seen.contains("COUNT") && seen.contains("UNTIL")) {
            return None;
        }
        match name {
            "FREQ" | "WKST" => (),
            "INTERVAL" | "COUNT" => {
                let n = value.parse::<u32>().ok()?;
                if n == 0 {
                    return None;
                }
                rule[name.to_lowercase()] = json!(n);
            }
            "UNTIL" => {
                let date = if value.len() == 8 {
                    NaiveDate::parse_from_str(value, "%Y%m%d").ok()?
                } else {
                    NaiveDateTime::parse_from_str(value, "%Y%m%dT%H%M%SZ")
                        .ok()?
                        .and_utc()
                        .with_timezone(&Local)
                        .date_naive()
                };
                rule["until"] = json!(date.to_string());
            }
            "BYDAY" if unit == "week" => {
                let mut days = value.split(',').map(day).collect::<Option<Vec<_>>>()?;
                days.sort_unstable();
                rule["weekdays"] = json!(days);
            }
            "BYDAY" if unit == "month" => {
                let index = value.len().checked_sub(2)?;
                let ordinal = value.get(..index)?;
                if !matches!(ordinal, "-1" | "1" | "2" | "3" | "4") {
                    return None;
                }
                rule["monthly"] =
                    json!({"week":ordinal.parse::<i8>().ok()?,"weekday":day(value.get(index..)?)?});
            }
            "BYMONTHDAY"
                if matches!(unit, "month" | "year")
                    && value.parse::<u32>().ok()? == start.day() => {}
            "BYMONTH" if unit == "year" && value.parse::<u32>().ok()? == start.month() => (),
            _ => return None,
        }
    }
    Some(rule)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn independent_moves_and_resizes_do_not_switch_the_series_type() -> Result<()> {
        let before =
            json!({"start":"2026-11-18T08:00:00Z","end":"2026-11-18T09:00:00Z","allDay":false});
        let after =
            json!({"start":"2026-11-18T09:00:00Z","end":"2026-11-18T10:30:00Z","allDay":false});
        assert_eq!(wall_shift(&before, &after, "start")?, 3600);
        assert_eq!(wall_shift(&before, &after, "end")?, 5400);
        assert!(wall_shift(&before, &json!({"allDay":true}), "start").is_err());
        Ok(())
    }

    #[test]
    fn only_rules_the_form_can_represent_are_editable() -> Result<()> {
        let date = "2026-11-18".parse()?;
        let decoded = |line: &str| {
            decode(
                &[format!("RRULE:{line}"), "EXDATE;VALUE=DATE:20261125".into()],
                date,
            )
        };
        assert_eq!(
            decoded("FREQ=YEARLY;BYMONTH=11;BYMONTHDAY=18;WKST=MO"),
            json!({"unit":"year","interval":1})
        );
        assert_eq!(
            decoded("FREQ=WEEKLY;BYDAY=WE,MO;COUNT=3"),
            json!({"unit":"week","interval":1,"weekdays":[1,3],"count":3})
        );
        for rule in [
            "FREQ=MONTHLY;BYDAY=01WE",
            "FREQ=MONTHLY;BYDAY=MO;BYSETPOS=2",
            "FREQ=WEEKLY;FREQ=DAILY",
            "FREQ=DAILY;COUNT=2;UNTIL=20261118",
        ] {
            assert_eq!(decoded(rule), "other");
        }
        assert_eq!(
            encode(
                &json!({"unit":"week","weekdays":[1,3],"interval":2,"count":5,"until":"2026-11-18"}),
                false
            )?,
            "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;COUNT=5"
        );
        assert!(encode(&json!({"unit":"day","count":0}), false).is_err());
        Ok(())
    }

    #[test]
    fn supported_rules_round_trip_without_simplifying_other_series() -> Result<()> {
        let date = "2026-03-19".parse()?;
        for rule in [
            json!({"unit":"week","interval":2,"weekdays":[1,4],"until":"2026-10-25"}),
            json!({"unit":"month","interval":1,"monthly":{"week":-1,"weekday":5},"count":7}),
        ] {
            for all in [true, false] {
                assert_eq!(
                    decode(&[format!("RRULE:{}", encode(&rule, all)?)], date),
                    rule
                );
            }
        }
        assert_eq!(
            decode(&["RRULE:FREQ=MONTHLY;BYMONTHDAY=8".into()], date),
            "other"
        );
        assert_eq!(
            decode(&["RRULE:FREQ=WEEKLY".into(), "RDATE:20260601".into()], date),
            "other"
        );
        Ok(())
    }
}
