//! Two small helpers for houses and things: is a place inside a ring, and colours as words.

/// "#rrggbb" → 0…1 each.
pub fn colour(t: &str) -> Option<[f32; 3]> {
    let v = t.strip_prefix('#').filter(|h| h.len() == 6).and_then(|h| u32::from_str_radix(h, 16).ok())?;
    Some([16, 8, 0].map(|s| (v >> s & 255) as f32 / 255.0))
}
pub fn within(r: &[[f64; 2]], p: [f64; 2]) -> bool {
    (0..r.len()).filter(|i| { let (a, b) = (r[*i], r[(i + 1) % r.len()]); (a[1] > p[1]) != (b[1] > p[1]) && p[0] < a[0] + (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) }).count() % 2 == 1
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn colours_and_rings() {
        assert_eq!(colour("#ff0000"), Some([1.0, 0.0, 0.0]));
        assert!(colour("red").is_none() && colour("#12345").is_none());
        let r = [[0.0, 0.0], [0.0, 4.0], [4.0, 4.0], [4.0, 0.0]];
        assert!(within(&r, [1.0, 3.0]) && !within(&r, [5.0, 3.0]));
    }
}
