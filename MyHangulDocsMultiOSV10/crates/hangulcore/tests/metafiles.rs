//! Drawings in Windows metafiles come out as pictures: the right size, the right colours in the right places.
use hangulcore::picture::{decode, for_screen, kind};

#[test]
fn drawings_are_played() {
    for (name, spots) in [
        ("drawing.emf", vec![(0.06, 0.6, [255, 255, 224]), (0.22, 0.27, [255, 99, 71]), (0.55, 0.35, [46, 139, 87]), (0.026, 0.8, [0, 0, 128])]),
        ("drawing.wmf", vec![(0.1, 0.3, [160, 216, 240]), (0.65, 0.6, [64, 160, 64]), (0.75, 0.67, [160, 216, 240])]),
    ] {
        let d = std::fs::read(format!("{}/tests/files/{name}", env!("CARGO_MANIFEST_DIR"))).unwrap();
        assert_eq!(kind(&d), name.rsplit('.').next().unwrap());
        let p = decode(&d).unwrap_or_else(|| panic!("{name} is not drawn"));
        let (w, h) = p.dimensions();
        assert!((w as f64 / h as f64 - 4.0 / 3.0).abs() < 0.02, "{name}: {w} x {h}");
        for (x, y, want) in spots {
            let got = p.get_pixel((x * w as f64) as u32, (y * h as f64) as u32).0;
            assert!((0..3).all(|i| (got[i] as i32 - want[i] as i32).abs() < 12), "{name} at {x}, {y}: {got:?}, not {want:?}");
        }
        assert_eq!(for_screen(&d, 0, 0, 0).unwrap().0, "png");
        // Broken files are refused or drawn in part, never a crash.
        for n in (0..d.len()).step_by(d.len() / 40) { let _ = decode(&d[..n]); }
        let mut bad = d.clone();
        for i in (60..bad.len()).step_by(7) { bad[i] ^= 0x5A }
        let _ = decode(&bad);
    }
}
