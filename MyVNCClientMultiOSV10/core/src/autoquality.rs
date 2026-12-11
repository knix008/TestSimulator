//! Automatic picture quality: the line's speed, measured from the screen updates themselves, picks
//! the JPEG quality and the zlib level. A fast line gets a sharp picture; a slow one a lighter picture
//! that still moves. Small updates say little about the line (mostly the round trip), so only large
//! ones count, and the level changes at most every few seconds so the picture does not flicker.

use std::time::{Duration, Instant};

/// Updates smaller than this are not measured.
pub const MIN_SAMPLE_BYTES: u64 = 48 * 1024;
/// The level changes at most this often.
pub const SETTLE: Duration = Duration::from_secs(3);

/// The (JPEG quality 0–9, zlib level 0–9) for a line of `bits_per_second`.
pub fn level_for(bits_per_second: f64) -> (u8, u8) {
    if bits_per_second >= 50e6 {
        (9, 1)
    } else if bits_per_second >= 10e6 {
        (8, 3)
    } else if bits_per_second >= 3e6 {
        (6, 6)
    } else if bits_per_second >= 1e6 {
        (4, 8)
    } else {
        (2, 9)
    }
}

#[derive(Default)]
pub struct AutoQuality {
    rate: Option<f64>,
    level: Option<(u8, u8)>,
    changed: Option<Instant>,
}

impl AutoQuality {
    /// One screen update of `bytes` that took `elapsed` to arrive (and be drawn). Returns the new
    /// (quality, compress) when the level should change.
    pub fn sample(&mut self, bytes: u64, elapsed: Duration, now: Instant) -> Option<(u8, u8)> {
        if bytes < MIN_SAMPLE_BYTES {
            return None;
        }
        // A near server can send a whole update in no measurable time: count it as one millisecond.
        let seconds = elapsed.as_secs_f64().max(0.001);
        let bps = bytes as f64 * 8.0 / seconds;
        let rate = self.rate.map(|r| r * 0.7 + bps * 0.3).unwrap_or(bps);
        self.rate = Some(rate);
        let want = level_for(rate);
        if self.level == Some(want) {
            return None;
        }
        if self.changed.is_some_and(|t| now.duration_since(t) < SETTLE) {
            return None;
        }
        self.level = Some(want);
        self.changed = Some(now);
        Some(want)
    }

    /// The measured speed in bits per second, once there is one.
    pub fn rate(&self) -> Option<f64> {
        self.rate
    }

    /// The level in use: (quality, compress).
    pub fn level(&self) -> Option<(u8, u8)> {
        self.level
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn faster_lines_get_sharper_pictures() {
        let levels: Vec<(u8, u8)> = [200e6, 20e6, 5e6, 2e6, 300e3].iter().map(|b| level_for(*b)).collect();
        assert_eq!(levels, vec![(9, 1), (8, 3), (6, 6), (4, 8), (2, 9)]);
        for pair in levels.windows(2) {
            assert!(pair[0].0 > pair[1].0 && pair[0].1 < pair[1].1, "{pair:?}");
        }
    }

    #[test]
    fn small_updates_are_not_measured_and_changes_wait_to_settle() {
        let mut a = AutoQuality::default();
        let t0 = Instant::now();
        assert_eq!(a.sample(1000, Duration::from_secs(1), t0), None, "a small update says nothing");
        // 1 MB in one second: 8 Mbit/s.
        assert_eq!(a.sample(1_000_000, Duration::from_secs(1), t0), Some((6, 6)));
        // The line gets much faster at once: the level waits for SETTLE.
        assert_eq!(a.sample(10_000_000, Duration::from_millis(100), t0 + Duration::from_secs(1)), None);
        let later = t0 + SETTLE + Duration::from_millis(10);
        let mut got = None;
        for i in 0..10 {
            got = got.or(a.sample(10_000_000, Duration::from_millis(100), later + Duration::from_millis(i)));
        }
        assert_eq!(got, Some((9, 1)));
        assert!(a.rate().unwrap() > 50e6);
        assert_eq!(a.level(), Some((9, 1)));
    }

    #[test]
    fn an_update_with_no_measurable_time_counts_as_fast() {
        let mut a = AutoQuality::default();
        assert_eq!(a.sample(100_000, Duration::ZERO, Instant::now()), Some((9, 1)));
    }
}
