use chrono::{
    DateTime, Datelike, Days, Duration, Local, NaiveDate, NaiveDateTime, NaiveTime, TimeZone,
    Weekday,
};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum Schedule {
    Once { start: String },
    Minutely { start: String, minutes: u16 },
    Hourly { start: String, hours: u16 },
    Daily { time: String },
    Weekly { time: String, weekday: u8 },
    Monthly { time: String, edge: MonthEdge },
}

#[derive(Clone, Copy, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum MonthEdge {
    First,
    Last,
}

// 国务院办公厅：国办发明电〔2025〕7号、国办发明电〔2026〕10号。
// 未覆盖的年份按周末判断，界面会标明日历覆盖范围。
const HOLIDAYS: &[(u32, u32, u32, u32)] = &[
    (2026, 1, 1, 3),
    (2026, 2, 15, 23),
    (2026, 4, 4, 6),
    (2026, 5, 1, 5),
    (2026, 6, 19, 21),
    (2026, 9, 25, 27),
    (2026, 10, 1, 7),
    (2027, 1, 1, 3),
    (2027, 2, 5, 13),
    (2027, 4, 3, 5),
    (2027, 5, 1, 5),
    (2027, 6, 9, 9),
    (2027, 9, 15, 15),
    (2027, 10, 1, 7),
];
const MAKEUP_DAYS: &[(u32, u32, u32)] = &[
    (2026, 1, 4),
    (2026, 2, 14),
    (2026, 2, 28),
    (2026, 5, 9),
    (2026, 9, 20),
    (2026, 10, 10),
    (2027, 1, 31),
    (2027, 2, 14),
    (2027, 5, 8),
    (2027, 9, 26),
    (2027, 10, 9),
];

fn is_workday(date: NaiveDate) -> bool {
    let (year, month, day) = (date.year() as u32, date.month(), date.day());
    if MAKEUP_DAYS.contains(&(year, month, day)) {
        return true;
    }
    !matches!(date.weekday(), Weekday::Sat | Weekday::Sun)
        && !HOLIDAYS.iter().any(|&(y, m, first, last)| {
            y == year && m == month && (first..=last).contains(&day)
        })
}

fn next_month(date: NaiveDate) -> Option<NaiveDate> {
    date.checked_add_months(chrono::Months::new(1))
}

fn month_workday(first: NaiveDate, edge: MonthEdge) -> Option<NaiveDate> {
    let mut day = match edge {
        MonthEdge::First => first,
        MonthEdge::Last => next_month(first)?.pred_opt()?,
    };
    while !is_workday(day) {
        day = match edge {
            MonthEdge::First => day.succ_opt()?,
            MonthEdge::Last => day.pred_opt()?,
        };
    }
    Some(day)
}

fn parse_time(value: &str) -> Result<NaiveTime, String> {
    NaiveTime::parse_from_str(value, "%H:%M").map_err(|_| "请输入有效的提醒时间".into())
}

fn parse_start(value: &str, zone: &impl TimeZone) -> Result<i64, String> {
    let start = NaiveDateTime::parse_from_str(value, "%Y-%m-%dT%H:%M")
        .map_err(|_| "请输入有效的开始日期和时间")?;
    zone.from_local_datetime(&start)
        .earliest()
        .map(|date| date.timestamp())
        .ok_or_else(|| "该时间在本地时区不存在，请换一个时间".into())
}

// 遇到夏令时跳过的时刻，使用当天第一个有效时刻；重叠的时刻只触发一次。
fn wall_time(zone: &impl TimeZone, day: NaiveDate, time: NaiveTime) -> Option<i64> {
    let mut at = day.and_time(time);
    while at.date() == day {
        if let Some(date) = zone.from_local_datetime(&at).earliest() {
            return Some(date.timestamp());
        }
        at = at.checked_add_signed(Duration::minutes(1))?;
    }
    None
}

fn interval_after(
    start: &str, interval: u16, seconds: i64, unit: &str, zone: &impl TimeZone, cursor: i64,
) -> Result<i64, String> {
    if !(1..=999).contains(&interval) {
        return Err(format!("重复间隔必须是 1 到 999 {unit}"));
    }
    let first = parse_start(start, zone)?;
    let step = i64::from(interval) * seconds;
    Ok(if first > cursor { first } else { first + ((cursor - first) / step + 1) * step })
}

impl Schedule {
    pub(super) fn polling_seconds(&self) -> Option<u64> {
        const MAX: u64 = 60 * 60;
        match self {
            Self::Once { .. } => None,
            Self::Minutely { minutes, .. } => Some((u64::from(*minutes).max(1) * 60).min(MAX)),
            Self::Hourly { .. } | Self::Daily { .. } | Self::Weekly { .. } | Self::Monthly { .. } => Some(MAX),
        }
    }

    pub(super) fn next_after(&self, after: DateTime<Local>) -> Result<Option<i64>, String> {
        self.next_in(after)
    }

    fn next_in<T: TimeZone>(&self, after: DateTime<T>) -> Result<Option<i64>, String> {
        let zone = after.timezone();
        let cursor = after.timestamp();
        let day = after.date_naive();
        let next = match self {
            Self::Once { start } => Some(parse_start(start, &zone)?).filter(|at| *at > cursor),
            Self::Minutely { start, minutes } => {
                Some(interval_after(start, *minutes, 60, "分钟", &zone, cursor)?)
            }
            Self::Hourly { start, hours } => {
                Some(interval_after(start, *hours, 3600, "小时", &zone, cursor)?)
            }
            Self::Daily { time } | Self::Weekly { time, .. } => {
                let time = parse_time(time)?;
                let (offset, step) = match self {
                    Self::Weekly { weekday, .. } if (1..=7).contains(weekday) => {
                        let today = day.weekday().number_from_monday() as i64;
                        ((i64::from(*weekday) - today).rem_euclid(7) as u64, 7)
                    }
                    Self::Weekly { .. } => return Err("请选择有效的星期".into()),
                    _ => (0, 1),
                };
                (0..3)
                    .filter_map(|n| day.checked_add_days(Days::new(offset + n * step)))
                    .filter_map(|date| wall_time(&zone, date, time))
                    .find(|at| *at > cursor)
            }
            Self::Monthly { time, edge } => {
                let time = parse_time(time)?;
                let first = day.with_day(1).ok_or("无法计算提醒日期")?;
                (0..3)
                    .filter_map(|n| first.checked_add_months(chrono::Months::new(n)))
                    .filter_map(|month| month_workday(month, *edge))
                    .filter_map(|date| wall_time(&zone, date, time))
                    .find(|at| *at > cursor)
            }
        };
        Ok(next)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::FixedOffset;

    fn at(value: &str) -> DateTime<FixedOffset> {
        FixedOffset::east_opt(8 * 3600)
            .unwrap()
            .from_local_datetime(&NaiveDateTime::parse_from_str(value, "%Y-%m-%d %H:%M").unwrap())
            .unwrap()
    }

    #[test]
    fn monthly_skips_weekends_and_holidays_but_honors_makeup_days() {
        let end = Schedule::Monthly { time: "09:00".into(), edge: MonthEdge::Last };
        let start = Schedule::Monthly { time: "09:00".into(), edge: MonthEdge::First };
        for (rule, from, expected) in [
            (&end, "2026-10-01 00:00", "2026-10-30 09:00"),
            (&start, "2026-10-01 00:00", "2026-10-08 09:00"),
            (&start, "2026-01-01 00:00", "2026-01-04 09:00"),
            (&end, "2026-02-01 00:00", "2026-02-28 09:00"),
            (&end, "2027-01-01 00:00", "2027-01-31 09:00"),
            (&start, "2027-05-01 00:00", "2027-05-06 09:00"),
            (&start, "2026-12-02 00:00", "2027-01-04 09:00"),
            (&end, "2026-10-30 09:00", "2026-11-30 09:00"),
        ] {
            assert_eq!(rule.next_in(at(from)).unwrap(), Some(at(expected).timestamp()));
        }
    }

    #[test]
    fn minutely_preserves_anchor_and_rejects_invalid_intervals() {
        let rule = |minutes| Schedule::Minutely { start: "2026-10-01T08:30".into(), minutes };
        let now = at("2026-10-01 08:35");
        assert_eq!(rule(1).next_in(now).unwrap(), Some(at("2026-10-01 08:36").timestamp()));
        assert_eq!(rule(2).next_in(now).unwrap(), Some(at("2026-10-01 08:36").timestamp()));
        assert!(rule(0).next_in(now).is_err());
        assert!(rule(1000).next_in(now).is_err());
    }

    #[test]
    fn hourly_preserves_anchor_after_missed_intervals() {
        let rule = Schedule::Hourly { start: "2026-10-01T08:30".into(), hours: 3 };
        assert_eq!(
            rule.next_in(at("2026-10-01 15:05")).unwrap(),
            Some(at("2026-10-01 17:30").timestamp())
        );
    }

    #[test]
    fn daily_weekly_and_once_advance_after_the_current_occurrence() {
        let now = at("2026-10-02 09:00"); // Friday
        let daily = Schedule::Daily { time: "09:00".into() };
        let weekly = Schedule::Weekly { time: "09:00".into(), weekday: 5 };
        let once = Schedule::Once { start: "2026-10-02T09:00".into() };
        assert_eq!(daily.next_in(now).unwrap(), Some(at("2026-10-03 09:00").timestamp()));
        assert_eq!(weekly.next_in(now).unwrap(), Some(at("2026-10-09 09:00").timestamp()));
        assert_eq!(once.next_in(now).unwrap(), None);
    }
}
