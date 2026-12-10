//! 時刻まわりの小さなユーティリティ。

/// 現在時刻の UNIX 秒。システム時計が UNIX epoch より前なら 0。
pub(crate) fn unix_now_secs() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 現在時刻のunix秒は2020年以降の値になる() {
        // 2020-01-01T00:00:00Z
        assert!(unix_now_secs() > 1_577_836_800);
    }
}
