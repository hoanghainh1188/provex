//! The one timestamp format of the contracts: `2026-12-27T08:00:00.000Z`.

use crate::generated::Timestamp;

/// Milliseconds since the Unix epoch, or `None` when the text names no real instant.
///
/// The type already guarantees the format, so only the ranges are left to check. A leap second
/// or hour 24 is refused, as in `contracts/src/invariants.mjs`.
pub fn epoch_millis(timestamp: &Timestamp) -> Option<i64> {
    let text = timestamp.as_str();
    let number = |from: usize, to: usize| text.get(from..to)?.parse::<i64>().ok();
    let (year, month, day) = (number(0, 4)?, number(5, 7)?, number(8, 10)?);
    let (hour, minute, second) = (number(11, 13)?, number(14, 16)?, number(17, 19)?);
    let millis = number(20, 23)?;
    let is_real = (1..=12).contains(&month)
        && (1..=days_in_month(year, month)).contains(&day)
        && hour < 24
        && minute < 60
        && second < 60;
    is_real.then(|| {
        let days = days_since_epoch(year, month, day);
        (((days * 24 + hour) * 60 + minute) * 60 + second) * 1000 + millis
    })
}

/// The inverse of [`epoch_millis`]: `None` outside the years 0000 to 9999.
pub fn timestamp_at(epoch_ms: i64) -> Option<Timestamp> {
    const DAY_MS: i64 = 24 * 60 * 60 * 1000;
    let (days, ms) = (epoch_ms.div_euclid(DAY_MS), epoch_ms.rem_euclid(DAY_MS));
    // Every 400 years have the same number of days; the first guess is at most a year off.
    let guess = 1970 + (days * 400).div_euclid(146_097);
    let year = (guess - 1..=guess + 1)
        .rev()
        .find(|&y| days_since_epoch(y, 1, 1) <= days)?;
    let month = (1..=12)
        .rev()
        .find(|&m| days_since_epoch(year, m, 1) <= days)?;
    let day = days - days_since_epoch(year, month, 1) + 1;
    let (second, minute, hour) = (ms / 1000, ms / 60_000, ms / 3_600_000);
    format!(
        "{year:04}-{month:02}-{day:02}T{hour:02}:{:02}:{:02}.{:03}Z",
        minute % 60,
        second % 60,
        ms % 1000
    )
    .parse()
    .ok()
}

fn is_leap(year: i64) -> bool {
    year % 4 == 0 && (year % 100 != 0 || year % 400 == 0)
}

fn days_in_month(year: i64, month: i64) -> i64 {
    match month {
        2 if is_leap(year) => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    }
}

/// Days from 1970-01-01 in the proleptic Gregorian calendar.
fn days_since_epoch(year: i64, month: i64, day: i64) -> i64 {
    // Leap days before year `y`, counted from 400 years earlier so that year 0 works.
    let leap_days = |y: i64| {
        let last = y - 1 + 400;
        last / 4 - last / 100 + last / 400
    };
    let days_before_month: i64 = (1..month).map(|m| days_in_month(year, m)).sum();
    (year - 1970) * 365 + leap_days(year) - leap_days(1970) + days_before_month + day - 1
}

#[cfg(test)]
mod tests {
    use super::*;

    fn millis(text: &str) -> Option<i64> {
        epoch_millis(&text.parse().expect("timestamp format"))
    }

    /// Expected values from `Date.parse` in Node.
    #[test]
    fn real_instants() {
        for (text, expected) in [
            ("1970-01-01T00:00:00.000Z", 0),
            ("1970-01-02T00:00:00.001Z", 86_400_001),
            ("1969-12-31T23:59:59.999Z", -1),
            ("0000-01-01T00:00:00.000Z", -62_167_219_200_000),
            ("2000-03-01T00:00:00.000Z", 951_868_800_000),
            ("2026-12-28T00:00:00.000Z", 1_798_416_000_000),
            ("2028-02-29T23:59:59.999Z", 1_835_481_599_999),
        ] {
            assert_eq!(millis(text), Some(expected), "{text}");
        }
    }

    #[test]
    fn an_instant_is_written_as_it_is_read() {
        let day = 86_400_000;
        let (first, last) = (-62_167_219_200_000, 253_402_300_799_999);
        // Every 97th day, at another time of the day each.
        for n in 0..=(last - first) / (97 * day) {
            let ms = first + n * 97 * day + (n * 7_654_321) % day;
            let text = timestamp_at(ms).expect("in range");
            assert_eq!(epoch_millis(&text), Some(ms), "{}", text.as_str());
        }
        for (ms, text) in [
            (first, "0000-01-01T00:00:00.000Z"),
            (-1, "1969-12-31T23:59:59.999Z"),
            (1_835_481_599_999, "2028-02-29T23:59:59.999Z"),
            (last, "9999-12-31T23:59:59.999Z"),
        ] {
            assert_eq!(timestamp_at(ms).expect("in range").as_str(), text);
        }
        assert_eq!(timestamp_at(first - 1), None);
        assert_eq!(timestamp_at(last + 1), None);
    }

    #[test]
    fn impossible_instants() {
        for text in [
            "2026-02-29T00:00:00.000Z",
            "2100-02-29T00:00:00.000Z",
            "2026-02-30T00:00:00.000Z",
            "2026-04-31T00:00:00.000Z",
            "2026-13-01T00:00:00.000Z",
            "2026-00-10T00:00:00.000Z",
            "2026-01-00T00:00:00.000Z",
            "2026-12-27T24:00:00.000Z",
            "2026-12-27T23:60:00.000Z",
            "2026-12-27T23:59:60.000Z",
        ] {
            assert_eq!(millis(text), None, "{text}");
        }
    }
}
