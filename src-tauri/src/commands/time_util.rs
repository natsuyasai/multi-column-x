//! 時刻まわりの小さなユーティリティ。

/// 現在時刻の UNIX 秒。システム時計が UNIX epoch より前なら 0。
pub(crate) fn unix_now_secs() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// UTC の Unix 秒からグレゴリオ暦の年月日を求める（Howard Hinnant の
/// civil_from_days アルゴリズム）。参考: http://howardhinnant.github.io/date_algorithms.html
fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    let y = if m <= 2 { y + 1 } else { y };
    (y, m, d)
}

/// UTC の Unix 秒を (年, 月, 日, 時, 分, 秒) に分解する（純粋関数）。
pub(crate) fn utc_datetime_parts(unix_secs: u64) -> (i64, u32, u32, u64, u64, u64) {
    let days = (unix_secs / 86400) as i64;
    let secs_of_day = unix_secs % 86400;
    let (year, month, day) = civil_from_days(days);
    let hour = secs_of_day / 3600;
    let minute = (secs_of_day % 3600) / 60;
    let second = secs_of_day % 60;
    (year, month, day, hour, minute, second)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 現在時刻のunix秒は2020年以降の値になる() {
        // 2020-01-01T00:00:00Z
        assert!(unix_now_secs() > 1_577_836_800);
    }

    #[test]
    fn unixエポックは1970年1月1日0時0分0秒になる() {
        assert_eq!(utc_datetime_parts(0), (1970, 1, 1, 0, 0, 0));
    }

    #[test]
    fn 既知の時刻を年月日時分秒に分解できる() {
        // 2023-11-14T22:13:20Z
        assert_eq!(
            utc_datetime_parts(1_700_000_000),
            (2023, 11, 14, 22, 13, 20)
        );
    }

    #[test]
    fn うるう日を正しく扱える() {
        // 2024-02-29T00:00:00Z と 2024-03-01T00:00:00Z
        assert_eq!(utc_datetime_parts(1_709_164_800), (2024, 2, 29, 0, 0, 0));
        assert_eq!(utc_datetime_parts(1_709_251_200), (2024, 3, 1, 0, 0, 0));
    }

    #[test]
    fn 日付の境界の直前は23時59分59秒になる() {
        assert_eq!(utc_datetime_parts(86_399), (1970, 1, 1, 23, 59, 59));
        assert_eq!(utc_datetime_parts(86_400), (1970, 1, 2, 0, 0, 0));
    }
}
