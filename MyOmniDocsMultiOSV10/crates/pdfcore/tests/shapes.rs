//! The drawings of a page: found, moved, sized, recoloured, removed.
mod common;
use common::*;
use serde_json::{json, Value};

const PAGE: &str = "1 1 0.8 rg 0 0 400 400 re f\n\
 0.8 0 0 rg 40 300 60 50 re f\n\
 q 1 0 0 1 200 300 cm 0 0 1 RG 4 w 0 0 m 50 40 l S Q\n\
 0 0.5 0 rg q 50 180 60 40 re W n q 1 0 0 1 10 0 cm 0 0.6 1 rg 30 170 100 60 re f Q 20 20 m 60 200 l 110 180 l h f Q\n\
 q 200 180 m 260 180 l 230 230 l h W n /Sh1 sh Q\n\
 q 1 0 0 1 20 40 cm /Fm1 Do Q\n\
 q 1 0 0 1 120 40 cm /Fm1 Do Q\n\
 /Pattern cs /P1 scn 220 40 60 50 re f\n\
 0.5 0 0.5 rg 320 40 30 30 re f\n";

fn page(rotate: i32) -> Vec<u8> {
    let f = "/FunctionType 2 /Domain [0 1] /C0 [1 0 0] /C1 [0 0 1] /N 1";
    assemble(
        &[
            b"<< /Type /Catalog /Pages 2 0 R >>".to_vec(),
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_vec(),
            format!("<< /Type /Page /Parent 2 0 R /Rotate {rotate} /MediaBox [0 0 400 400] /Contents 4 0 R /Resources << /XObject << /Fm1 5 0 R >> /Shading << /Sh1 6 0 R >> /Pattern << /P1 7 0 R >> >> >>").into_bytes(),
            stream("", PAGE.as_bytes()),
            stream("/Type /XObject /Subtype /Form /BBox [0 0 60 60]", b"1 0.5 0 rg 5 5 40 40 re f 0 g 20 20 10 10 re f"),
            format!("<< /ShadingType 2 /ColorSpace /DeviceRGB /Coords [200 180 260 180] /Function << {f} >> /Extend [true true] >>").into_bytes(),
            format!("<< /PatternType 2 /Shading << /ShadingType 2 /ColorSpace /DeviceRGB /Coords [220 40 280 40] /Function << {f} >> /Extend [true true] >> >>").into_bytes(),
        ],
        "",
    )
}

struct Pic {
    w: usize,
    d: Vec<u8>,
}

impl Pic {
    fn at(&self, x: f64, y: f64) -> [u8; 3] {
        let i = (y as usize * self.w + x as usize) * 4;
        [self.d[i], self.d[i + 1], self.d[i + 2]]
    }
}

fn pic(id: u32) -> Pic {
    let r = call("pdf.render", json!({ "id": id, "page": 0, "scale": 1 }));
    let png = unb64(&r["png"]);
    let mut d = png::Decoder::new(std::io::Cursor::new(png));
    d.set_transformations(png::Transformations::EXPAND);
    let mut rd = d.read_info().unwrap();
    let mut buf = vec![0; rd.output_buffer_size().unwrap()];
    let i = rd.next_frame(&mut buf).unwrap();
    let d = match i.color_type {
        png::ColorType::Rgb => buf[..i.buffer_size()].chunks(3).flat_map(|p| [p[0], p[1], p[2], 255]).collect(),
        _ => buf[..i.buffer_size()].to_vec(),
    };
    Pic { w: i.width as usize, d }
}

fn near(a: [u8; 3], b: [u8; 3]) -> bool {
    a.iter().zip(b).all(|(x, y)| x.abs_diff(y) < 26)
}

/// Everything but the boxes `moved` looks as before, and what stood in `from` stands in `to`.
fn went(a: &Pic, b: &Pic, from: [f64; 4], to: [f64; 4]) {
    let within = |r: [f64; 4], x: f64, y: f64| x > r[0] - 2.0 && y > r[1] - 2.0 && x < r[0] + r[2] + 2.0 && y < r[1] + r[3] + 2.0;
    let mut bad = 0;
    for y in 0..400 {
        for x in 0..400 {
            let (x, y) = (f64::from(x) + 0.5, f64::from(y) + 0.5);
            if !within(from, x, y) && !within(to, x, y) && !near(a.at(x, y), b.at(x, y)) {
                bad += 1;
            }
        }
    }
    assert_eq!(bad, 0, "the rest of the page changed");
    for i in 1..8 {
        for k in 1..8 {
            let (u, v) = (f64::from(i) / 8.0, f64::from(k) / 8.0);
            let (p, q) = (a.at(from[0] + u * from[2], from[1] + v * from[3]), b.at(to[0] + u * to[2], to[1] + v * to[3]));
            assert!(near(p, q), "at {u} {v}: {p:?} became {q:?}");
        }
    }
}

fn find(id: u32, at: [f64; 2]) -> Value {
    call("pdf.shapes", json!({ "id": id, "page": 0, "at": at }))[0].clone()
}

fn four(v: &Value) -> [f64; 4] {
    [0, 1, 2, 3].map(|k| v[k].as_f64().unwrap())
}

#[test]
fn drawings_are_found_with_their_looks() {
    let (id, _) = open(&page(0));
    let l = call("pdf.shapes", json!({ "id": id, "page": 0 }));
    // The page's colour is left out; the form drawn twice counts twice.
    assert_eq!(l.as_array().unwrap().len(), 11, "{l}");
    assert_eq!(call("pdf.shapes", json!({ "id": id, "page": 0, "back": true })).as_array().unwrap().len(), 12);
    let b = find(id, [60.0, 70.0]);
    assert_eq!((&b["rect"], &b["fill"], &b["stroke"]), (&json!([40.0, 50.0, 60.0, 50.0]), &json!("#cc0000"), &Value::Null));
    let l = find(id, [225.0, 80.0]);
    assert_eq!((&l["kind"], &l["stroke"], &l["width"]), (&json!("line"), &json!("#0000ff"), &json!(4.0)));
    assert_eq!(find(id, [230.0, 66.0]), Value::Null, "beside the line");
    assert_eq!(find(id, [225.0, 215.0])["kind"], "blend");
    assert_eq!(find(id, [250.0, 340.0])["fill"], "pattern");
    let f = find(id, [35.0, 345.0]);
    assert_eq!((&f["fill"], f["key"].as_str().unwrap().contains('/')), (&json!("#ff8000"), true));
    let inside = call("pdf.shapes", json!({ "id": id, "page": 0, "rect": [0, 0, 300, 150] }));
    assert_eq!(inside.as_array().unwrap().len(), 2);
}

#[test]
fn a_moved_drawing_keeps_its_look_and_leaves_the_rest() {
    // A plain box, one clipped in nested states, a blend, one inside a form that is drawn twice, a pattern.
    for rotate in [0, 90] {
        for (at, d) in [([60.0, 70.0], [200.0, 40.0]), ([100.0, 190.0], [60.0, -60.0]), ([225.0, 215.0], [90.0, 20.0]), ([28.0, 345.0], [10.0, -120.0]), ([250.0, 340.0], [40.0, -40.0]), ([225.0, 80.0], [20.0, 10.0])] {
            let (id, _) = open(&page(rotate));
            let (at, d) = if rotate == 90 { ([400.0 - at[1], at[0]], [-d[1], d[0]]) } else { (at, d) };
            let s = find(id, at);
            let a = pic(id);
            let from = four(&s["rect"]);
            let to = [from[0] + d[0], from[1] + d[1], from[2], from[3]];
            // Both drawings of the clipped place at once.
            let keys = match s["key"].as_str() {
                Some("23") => json!(["23", "29"]),
                Some("42/2") => json!(["42/2", "42/5"]),
                _ => json!([s["key"]]),
            };
            let doc = edit(id, json!([{ "op": "editShapes", "page": 0, "keys": keys, "from": from, "rect": to }]));
            went(&a, &pic(id), from, to);
            let now = call("pdf.shapes", json!({ "id": id, "page": 0, "keys": [doc["notes"][0]["keys"][0]] }));
            assert!(four(&now[0]["rect"]).iter().zip(to).all(|(a, b)| (a - b).abs() < 0.1), "{} {to:?}", now[0]["rect"]);
            assert_eq!(now[0]["fill"], s["fill"]);
            // Once more, and back.
            let doc = edit(id, json!([{ "op": "editShapes", "page": 0, "keys": doc["notes"][0]["keys"], "from": to, "rect": from }]));
            assert_eq!(doc["notes"][0]["keys"].as_array().unwrap().len(), keys.as_array().unwrap().len());
            let (b, mut off) = (pic(id), 0);
            for i in 0..a.d.len() / 4 {
                off += usize::from((0..3).any(|k| a.d[i * 4 + k].abs_diff(b.d[i * 4 + k]) > 40));
            }
            assert!(off < 30, "{off} pixels differ after moving back");
        }
    }
}

#[test]
fn drawings_take_colours_and_go() {
    let (id, _) = open(&page(0));
    let keys: Vec<Value> = [[60.0, 70.0], [225.0, 215.0], [35.0, 345.0], [250.0, 340.0]].iter().map(|p| find(id, *p)["key"].clone()).collect();
    let d = edit(id, json!([{ "op": "editShapes", "page": 0, "keys": keys, "fill": "#00ff00" }]));
    let p = pic(id);
    for at in [(60.0, 70.0), (230.0, 210.0), (28.0, 345.0), (250.0, 340.0)] {
        assert!(near(p.at(at.0, at.1), [0, 255, 0]), "{at:?} {:?}", p.at(at.0, at.1));
    }
    // The other place the form is drawn at, and what is drawn after, keep their colours.
    assert!(near(p.at(128.0, 345.0), [255, 128, 0]) && near(p.at(330.0, 345.0), [128, 0, 128]));
    edit(id, json!([{ "op": "editShapes", "page": 0, "keys": [d["notes"][0]["keys"][0]], "fill": "none", "stroke": "#0000ff", "width": 6 }]));
    let s = find(id, [40.0, 70.0]);
    assert_eq!((&s["fill"], &s["stroke"], &s["width"]), (&Value::Null, &json!("#0000ff"), &json!(6.0)));
    edit(id, json!([{ "op": "editShapes", "page": 0, "keys": [s["key"]], "remove": true }]));
    assert_eq!(find(id, [40.0, 70.0]), Value::Null);
    let (id, _) = open(&unb64(&call("pdf.save", json!({ "id": id }))));
    assert_eq!(call("pdf.shapes", json!({ "id": id, "page": 0 })).as_array().unwrap().len(), 10);
}

#[test]
fn sized_and_turned() {
    let (id, _) = open(&page(0));
    let s = find(id, [60.0, 70.0]);
    edit(id, json!([{ "op": "editShapes", "page": 0, "keys": [s["key"]], "from": [40, 50, 60, 50], "rect": [100, 50, 120, 20], "angle": 90 }]));
    let r = four(&find(id, [160.0, 60.0])["rect"]);
    assert!(r.iter().zip([150.0, 0.0, 20.0, 120.0]).all(|(a, b)| (a - b).abs() < 0.1), "{r:?}");
    let e = pdfcore::call("pdf.edit", &json!({ "id": id, "ops": [{ "op": "editShapes", "page": 0, "keys": ["99999"], "fill": "#000" }] })).unwrap_err();
    assert!(e.contains("no drawing"), "{e}");
}
