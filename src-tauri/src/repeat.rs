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
    if let Some(interval) = rule["interval"].as_u64().filter(|v| *v > 1) {
        parts.push(format!("INTERVAL={interval}"))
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
    if let Some(count) = rule["count"].as_u64() {
        parts.push(format!("COUNT={count}"))
    } else if let Some(until) = rule["until"].as_str() {
        let day = until.parse::<NaiveDate>()?;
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
    for (name, value) in parts {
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
                let week = value.get(..index)?.parse::<i8>().ok()?;
                if !matches!(week, -1 | 1..=4) {
                    return None;
                }
                rule["monthly"] = json!({"week":week,"weekday":day(value.get(index..)?)?});
            }
            "BYMONTHDAY"
                if matches!(unit, "month" | "year")
                    && value.parse::<u32>().ok()? == start.day() =>
            {
                ()
            }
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
