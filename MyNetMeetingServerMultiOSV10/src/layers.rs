//! Which picture each viewer gets. A camera sent in layers (simulcast: the same picture small,
//! medium and large, named `l`, `m` and `h`) is forwarded one layer at a time, chosen per viewer:
//! never larger than the viewer shows it, and never more than the viewer's connection carries.

use std::time::{Duration, Instant};

use str0m::media::Rid;

/// The order of a layer by its name (0 the smallest).
pub fn rank(rid: &Rid) -> u8 {
    match &**rid {
        "l" | "q" => 0,
        "m" => 1,
        _ => 2,
    }
}

/// The largest layer worth sending to a viewer that shows the picture `height` pixels high.
pub fn cap(height: Option<u32>) -> u8 {
    match height {
        None => 2,
        Some(h) if h <= 200 => 0,
        Some(h) if h <= 400 => 1,
        Some(_) => 2,
    }
}

/// How much one incoming stream (a layer, or a track that has none) carries, and whether it still comes.
pub struct Meter {
    pub rid: Option<Rid>,
    last: Instant,
    since: Instant,
    bytes: usize,
    bps: f64,
}

impl Meter {
    pub fn new(rid: Option<Rid>, now: Instant) -> Meter {
        Meter { rid, last: now, since: now, bytes: 0, bps: 0.0 }
    }

    pub fn add(&mut self, bytes: usize, now: Instant) {
        self.last = now;
        self.bytes += bytes;
        let d = now.saturating_duration_since(self.since);
        if d >= Duration::from_secs(1) {
            let rate = self.bytes as f64 * 8.0 / d.as_secs_f64();
            self.bps = if self.bps == 0.0 { rate } else { self.bps * 0.4 + rate * 0.6 };
            self.bytes = 0;
            self.since = now;
        }
    }

    pub fn bps(&self) -> f64 {
        self.bps
    }

    pub fn active(&self, now: Instant) -> bool {
        now.saturating_duration_since(self.last) < Duration::from_secs(2)
    }
}

/// A layer that comes in now.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Layer {
    pub rid: Rid,
    pub rank: u8,
    pub bps: f64,
}

/// One picture of a viewer: its layers (smallest first), the largest one wanted, the one shown now.
pub struct Ask<'a> {
    pub layers: &'a [Layer],
    pub cap: u8,
    pub current: Option<u8>,
    pub height: u32,
}

/// Shares `budget` (bits a second) over a viewer's pictures: everyone gets the smallest layer, then
/// the pictures go up a layer at a time, the largest shown first, while the budget carries them. A
/// layer above the current one must fit with room to spare. Returns an index into each `layers`.
pub fn share(budget: f64, asks: &[Ask]) -> Vec<usize> {
    let mut chosen = vec![0usize; asks.len()];
    let mut left = budget - asks.iter().filter_map(|a| a.layers.first()).map(|l| l.bps).sum::<f64>();
    let mut order: Vec<usize> = (0..asks.len()).collect();
    order.sort_by_key(|&i| std::cmp::Reverse(asks[i].height));
    loop {
        let mut raised = false;
        for &i in &order {
            let a = &asks[i];
            let (Some(now), Some(next)) = (a.layers.get(chosen[i]), a.layers.get(chosen[i] + 1)) else { continue };
            let more = (next.bps - now.bps).max(0.0);
            let room = if a.current.is_some_and(|c| next.rank <= c) { more } else { more * 1.15 };
            if next.rank <= a.cap && room <= left {
                left -= more;
                chosen[i] += 1;
                raised = true;
            }
        }
        if !raised {
            return chosen;
        }
    }
}

/// Passes one layer of a picture on and moves to another at that layer's key frame, with a media
/// time that runs on (each layer has a clock of its own).
#[derive(Default)]
pub struct Picker {
    pub current: Option<Rid>,
    pub want: Option<Rid>,
    /// After a step down for the connection's sake: no step up before this.
    pub hold: Option<Instant>,
    offset: i64,
    last: Option<(u64, Instant)>,
}

impl Picker {
    /// The time to send this frame with, or None when it is not this viewer's layer.
    pub fn pass(&mut self, rid: Rid, key: bool, time: u64, hz: u32, at: Instant) -> Option<u64> {
        if self.current != Some(rid) {
            if self.want != Some(rid) || !key {
                return None;
            }
            self.current = Some(rid);
            self.offset = match self.last {
                None => 0,
                Some((t, when)) => {
                    let gone = (at.saturating_duration_since(when).as_secs_f64() * f64::from(hz)) as u64;
                    (t + gone.max(1)) as i64 - time as i64
                }
            };
        }
        let out = (time as i64 + self.offset).max(0) as u64;
        if self.last.is_none_or(|(t, _)| out > t) {
            self.last = Some((out, at));
        }
        Some(out)
    }

    /// Takes a choice of `share`. `free` is what would be chosen with no limit of the connection.
    pub fn choose(&mut self, layers: &[Layer], index: usize, free: usize, now: Instant) {
        let Some(to) = layers.get(index) else { return };
        // Only a layer that still comes counts as the current one.
        let current = self.current.and_then(|c| layers.iter().find(|l| l.rid == c));
        if let Some(c) = current {
            if to.rank < c.rank && layers.get(free).is_some_and(|f| f.rank >= c.rank) {
                self.hold = Some(now + Duration::from_secs(5));
            } else if to.rank > c.rank && self.hold.is_some_and(|h| now < h) {
                self.want = Some(c.rid);
                return;
            }
        }
        self.want = Some(to.rid);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn layers() -> Vec<Layer> {
        [("l", 150e3), ("m", 500e3), ("h", 1200e3)].iter().map(|(r, bps)| Layer { rid: Rid::from(*r), rank: rank(&Rid::from(*r)), bps: *bps }).collect()
    }

    #[test]
    fn a_small_picture_gets_a_small_layer() {
        assert_eq!((cap(Some(0)), cap(Some(180)), cap(Some(360)), cap(Some(720)), cap(None)), (0, 0, 1, 2, 2));
        let l = layers();
        let ask = |h: u32| Ask { layers: &l, cap: cap(Some(h)), current: None, height: h };
        assert_eq!(share(f64::INFINITY, &[ask(150), ask(300), ask(900)]), vec![0, 1, 2]);
    }

    #[test]
    fn the_connection_limits_and_the_largest_picture_goes_first() {
        let l = layers();
        let ask = |h: u32, current: Option<u8>| Ask { layers: &l, cap: 2, current, height: h };
        // Nothing fits: still the smallest of each.
        assert_eq!(share(1e3, &[ask(500, None), ask(900, None)]), vec![0, 0]);
        // Room for one step: the larger picture takes it.
        assert_eq!(share(300e3 + 420e3, &[ask(500, None), ask(900, None)]), vec![0, 1]);
        // Everyone goes up one step before anyone goes up two.
        assert_eq!(share(300e3 + 900e3, &[ask(500, None), ask(900, None)]), vec![1, 1]);
        assert_eq!(share(1e9, &[ask(500, None), ask(900, None)]), vec![2, 2]);
        // What just fits is kept, but not stepped up to.
        assert_eq!(share(510e3, &[ask(900, None)]), vec![0]);
        assert_eq!(share(510e3, &[ask(900, Some(1))]), vec![1]);
    }

    #[test]
    fn a_step_down_for_the_connection_is_held_a_while() {
        let (l, t) = (layers(), Instant::now());
        let mut p = Picker { current: Some(Rid::from("h")), ..Picker::default() };
        p.choose(&l, 0, 2, t);
        assert_eq!(p.want, Some(Rid::from("l")));
        p.current = p.want;
        p.choose(&l, 2, 2, t + Duration::from_secs(2));
        assert_eq!(p.want, Some(Rid::from("l")), "not up again at once");
        p.choose(&l, 2, 2, t + Duration::from_secs(6));
        assert_eq!(p.want, Some(Rid::from("h")));
        // A smaller tile is no reason to wait.
        let mut p = Picker { current: Some(Rid::from("h")), ..Picker::default() };
        p.choose(&l, 0, 0, t);
        p.current = p.want;
        p.choose(&l, 2, 2, t + Duration::from_millis(300));
        assert_eq!(p.want, Some(Rid::from("h")));
    }

    #[test]
    fn a_change_of_layer_waits_for_its_key_frame_and_the_time_runs_on() {
        let (low, high, t) = (Rid::from("l"), Rid::from("h"), Instant::now());
        let at = |ms: u64| t + Duration::from_millis(ms);
        let mut p = Picker { want: Some(low), ..Picker::default() };
        assert_eq!(p.pass(low, false, 1000, 90_000, at(0)), None, "a picture starts with a key frame");
        assert_eq!(p.pass(low, true, 4000, 90_000, at(33)), Some(4000));
        assert_eq!(p.pass(high, true, 900_000, 90_000, at(33)), None, "one layer only");
        p.want = Some(high);
        assert_eq!(p.pass(low, false, 7000, 90_000, at(66)), Some(7000), "the old layer until the new one starts");
        assert_eq!(p.pass(high, false, 903_000, 90_000, at(67)), None);
        assert_eq!(p.pass(high, true, 906_000, 90_000, at(100)), Some(7000 + 3060));
        assert_eq!(p.pass(low, false, 10_000, 90_000, at(100)), None);
        assert_eq!(p.pass(high, false, 909_000, 90_000, at(133)), Some(7000 + 3060 + 3000));
        // Back to a layer whose clock is behind.
        p.want = Some(low);
        let out = p.pass(low, true, 13_000, 90_000, at(133)).unwrap();
        assert_eq!(out, 7000 + 3060 + 3000 + 1, "never back in time");
    }

    #[test]
    fn a_meter_measures_and_notices_silence() {
        let t = Instant::now();
        let mut m = Meter::new(None, t);
        for i in 1..=20u64 {
            m.add(1250, t + Duration::from_millis(i * 100));
        }
        assert!((m.bps() - 100_000.0).abs() < 1000.0, "{}", m.bps());
        assert!(m.active(t + Duration::from_secs(3)));
        assert!(!m.active(t + Duration::from_secs(5)));
    }
}
