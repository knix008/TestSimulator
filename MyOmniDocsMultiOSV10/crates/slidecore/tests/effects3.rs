//! Glow, soft edges, reflection, inner shadow, bevel and turns; recoloured pictures; lines across cells.

#[allow(dead_code)]
mod common;

use slidecore::model::*;

const PNG: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==";

fn deck() -> Pres {
    let mut p = common::sample();
    p.slides.truncate(1);
    let s = &mut p.slides[0];
    s.elements.clear();
    let fx = Effects {
        glow: Some(Glow { color: "#ff0000".into(), radius: 12.0, alpha: 0.4 }),
        soft: 5.0,
        reflection: Some(Reflection { alpha: 0.5, size: 0.35, gap: 4.0, blur: 0.5 }),
        inner: Some(Shadow { color: "#112233".into(), blur: 5.0, dx: 0.0, dy: 3.0, alpha: 0.5 }),
        bevel: Some(Bevel { kind: "relaxedInset".into(), w: 8.0, h: 4.0 }),
        turn: Some(Turn { x: -20.0, y: 40.0, z: 0.0, perspective: 45.0 }),
        fill_alpha: Some(0.3),
        recolor: String::new(),
    };
    s.elements.push(El { id: "a".into(), shape: Some("rect".into()), fill: Some(Fill::Image { src: PNG.into(), fit: Some("stretch".into()) }), shadow: Some(Shadow { dx: 0.0, dy: 4.0, ..Default::default() }), effects: Some(fx), ..Default::default() });
    for (i, r) in ["gray", "bw:0.6", "duo:#102030:#f0e0d0"].iter().enumerate() {
        s.elements.push(El { id: format!("p{i}"), kind: "image".into(), src: Some(PNG.into()), effects: Some(Effects { recolor: r.to_string(), ..Default::default() }), ..Default::default() });
    }
    let cell = Cell { borders: Some(Borders { down: Some(Line::new("#ff0000", 2.0)), up: Some(Line::new("#00ff00", 1.0)), ..Default::default() }), ..Default::default() };
    s.elements.push(El { id: "t".into(), kind: "table".into(), table: Some(Table { rows: vec![vec![cell]], col_widths: vec![100.0], row_heights: vec![40.0], ..Default::default() }), ..Default::default() });
    p
}

#[test]
fn looks_come_back() {
    let want = deck();
    for f in ["pptx", "odp", "ppt"] {
        let bytes = slidecore::export(&want, f).unwrap();
        let got = slidecore::import(&format!("a.{f}"), &bytes).unwrap();
        for (g, w) in got.slides[0].elements.iter().zip(&want.slides[0].elements) {
            assert_eq!(g.effects, w.effects, "{f} {}", w.id);
            assert_eq!(g.shadow, w.shadow, "{f}");
        }
        let b = got.slides[0].elements.last().unwrap().table.as_ref().unwrap().rows[0][0].borders.clone().unwrap();
        assert_eq!((b.down.unwrap().color, b.up.unwrap().width), ("#ff0000".to_string(), 1.0), "{f}");
    }
    // What another program sees in .odp.
    let odp = slidecore::import_native("a.odp", &slidecore::export(&want, "odp").unwrap()).unwrap();
    let fx = odp.slides[0].elements[0].effects.clone().unwrap();
    assert_eq!((fx.glow.map(|g| g.color), fx.soft), (Some("#ff0000".to_string()), 5.0));
}
