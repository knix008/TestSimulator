//! The example drawings and the library of parts, drawn with the tools of the program itself:
//! `cargo xtask samples` → samples/NAME.{ko,en}.mdc, their pictures, samples/parts/ and index.json.
use crate::util;
use anyhow::{anyhow, bail, Result};
use draftcore::api::App;
use serde_json::{json, Value};

/// A drawing in the making. Every method types what a user would type.
pub struct D {
    app: App,
    ko: bool,
    unit: &'static str,
}
type P = (f64, f64);
const O: P = (0.0, 0.0);
fn at(c: P, r: f64, deg: f64) -> P {
    (c.0 + r * deg.to_radians().cos(), c.1 + r * deg.to_radians().sin())
}
fn p(q: P) -> String {
    let n = |v: f64| { let r = (v * 1e6).round() / 1e6; if r == 0.0 { 0.0 } else { r } };
    format!("{},{}", n(q.0), n(q.1))
}
impl D {
    fn new(ko: bool, unit: &'static str) -> D {
        let mut d = D { app: App::default(), ko, unit };
        d.ask(json!({ "do": "set_doc", "unit": unit }));
        d
    }
    fn ask(&mut self, q: Value) -> Value {
        self.app.ask(q.clone()).unwrap_or_else(|e| panic!("{e:?} at {q}"))
    }
    fn run(&mut self, text: &str) {
        self.ask(json!({ "do": "script", "text": format!("{text}\nk") }));
    }
    fn w<'a>(&self, ko: &'a str, en: &'a str) -> &'a str {
        if self.ko { ko } else { en }
    }
    /// Goes to a layer, which is made when it is new.
    fn layer(&mut self, name: &str, color: &str, width: f64, line: &str) {
        let had = self.ask(json!({ "do": "layers" }))["layers"].as_array().unwrap().iter().any(|l| l["name"] == name);
        if !had {
            self.ask(json!({ "do": "layer_add", "layer": { "name": name, "color": color, "width": width, "line": line } }));
        }
        self.ask(json!({ "do": "layer_use", "name": name }));
    }
    fn solid(&mut self) { self.layer("visible", "#1f2937", 0.5, "continuous") }
    fn thin(&mut self) { self.layer("thin", "#5b6b80", 0.18, "continuous") }
    fn hidden(&mut self) { self.layer("hidden", "#2f6fe0", 0.25, "dashed") }
    fn axis(&mut self) { self.layer("centre", "#cf4336", 0.18, "center") }
    fn dims(&mut self) { self.layer("dimensions", "#2f8f4a", 0.18, "continuous") }
    fn filled(&mut self) { self.layer("hatch", "#96603a", 0.13, "continuous") }
    fn words(&mut self) { self.layer("text", "#8b4fd0", 0.25, "continuous") }

    fn line(&mut self, pts: &[P]) {
        let t = pts.iter().map(|q| p(*q)).collect::<Vec<_>>().join("; ");
        self.run(&format!("line; {t}\n"));
    }
    fn poly(&mut self, pts: &[P], closed: bool) {
        let t = pts.iter().map(|q| p(*q)).collect::<Vec<_>>().join("; ");
        self.run(&format!("polyline; {t}\n{}", if closed { "c" } else { "" }));
    }
    fn rect(&mut self, a: P, b: P) { self.run(&format!("rect; {}; {}", p(a), p(b))) }
    fn circle(&mut self, c: P, r: f64) { self.run(&format!("circle_r; radius={r}; {}", p(c))) }
    /// Anticlockwise, in degrees.
    fn arc(&mut self, c: P, r: f64, from: f64, to: f64) { self.run(&format!("arcc; {}; {}; {}", p(c), p(at(c, r, from)), p(at(c, r, to)))) }
    fn fit(&mut self, pts: &[P]) {
        let t = pts.iter().map(|q| p(*q)).collect::<Vec<_>>().join("; ");
        self.run(&format!("spline_fit; {t}\n"));
    }
    fn fill(&mut self, pts: &[P]) {
        let t = pts.iter().map(|q| p(*q)).collect::<Vec<_>>().join("; ");
        self.run(&format!("solid; {t}\n"));
    }
    fn hatch(&mut self, inside: P, pattern: &str, scale: f64) { self.run(&format!("hatch; pattern={pattern}; scale={scale}; {}", p(inside))) }
    fn text(&mut self, t: &str, q: P, high: f64, along: &str, turn: f64) { self.run(&format!("text\ntext={t}\nheight={high}\nalong={along}\nangle={turn}\n{}", p(q))) }
    fn mark(&mut self, t: &str, q: P, high: f64) { self.text(t, (q.0, q.1 - high * 0.36), high, "center", 0.0) }
    fn dh(&mut self, a: P, b: P, y: f64) { self.run(&format!("dim_h; {}; {}; {}", p(a), p(b), p(((a.0 + b.0) / 2.0, y)))) }
    fn dv(&mut self, a: P, b: P, x: f64) { self.run(&format!("dim_v; {}; {}; {}", p(a), p(b), p((x, (a.1 + b.1) / 2.0)))) }
    /// `on` lies on the circle.
    fn dia(&mut self, on: P, place: P, label: &str) { self.run(&format!("dim_diameter\nlabel={label}\n{}; {}", p(on), p(place))) }
    fn rad(&mut self, on: P, place: P) { self.run(&format!("dim_radius; {}; {}", p(on), p(place))) }
    fn cross(&mut self, c: P, r: f64) { self.axis(); self.line(&[(c.0 - r, c.1), (c.0 + r, c.1)]); self.line(&[(c.0, c.1 - r), (c.0, c.1 + r)]) }
    /// Dimensions for a sheet at 1 : `scale`; `more` changes further settings.
    fn style(&mut self, scale: f64, more: Value) {
        let mut d = self.ask(json!({ "do": "doc" }))["dims"].clone();
        d["scale"] = json!(scale / self.mm());
        if let Some(m) = more.as_object() { m.iter().for_each(|(k, v)| d[k] = v.clone()) }
        self.ask(json!({ "do": "set_doc", "dims": d }));
    }
    fn mm(&self) -> f64 { match self.unit { "m" => 1000.0, "cm" => 10.0, "in" => 25.4, _ => 1.0 } }
    /// The frame with its title block around what was drawn.
    fn sheet(&mut self, paper: &str, scale: f64, title: &str) -> Result<()> {
        let (w, h) = match paper { "A4" => (297.0, 210.0), "A3" => (420.0, 297.0), "A2" => (594.0, 420.0), _ => bail!("no paper {paper}") };
        let k = scale / self.mm();
        let b = self.ask(json!({ "do": "bounds" }));
        let v = |i: usize, j: usize| b[i][j].as_f64().unwrap();
        let (wide, high) = ((v(1, 0) - v(0, 0)) / k, (v(1, 1) - v(0, 1)) / k);
        // Above the title block, or beside it when that is where there is room.
        let above = high <= h - 62.0;
        if wide > w - 24.0 || (!above && (wide > w - 154.0 || high > h - 24.0)) { bail!("{title}: {wide:.0} × {high:.0} mm do not fit on {paper}") }
        let mid = if above { (w / 2.0, h / 2.0 + 16.0) } else { ((w - 120.0) / 2.0, h / 2.0) };
        let o = ((v(0, 0) + v(1, 0)) / 2.0 - mid.0 * k, (v(0, 1) + v(1, 1)) / 2.0 - mid.1 * k);
        let q = |x: f64, y: f64| (o.0 + x * k, o.1 + y * k);
        self.layer("frame", "#5b6b80", 0.5, "continuous");
        self.rect(q(10.0, 10.0), q(w - 10.0, h - 10.0));
        let (r, x) = (w - 10.0, w - 130.0);
        self.rect(q(x, 10.0), q(r, 42.0));
        for (a, c) in [((x, 26.0), (r, 26.0)), ((x + 84.0, 10.0), (x + 84.0, 42.0)), ((x + 42.0, 10.0), (x + 42.0, 26.0))] { self.line(&[q(a.0, a.1), q(c.0, c.1)]) }
        let small = |v: f64| if v < 1.0 { format!("{} : 1", 1.0 / v) } else { format!("1 : {v}") };
        let cells = [(self.w("도면 이름", "Title").to_string(), title.to_string(), 0.0, 26.0), (self.w("축척", "Scale").into(), small(scale), 84.0, 26.0), (self.w("그린이", "Drawn by").into(), "MyDraftCAD".into(), 0.0, 10.0), (self.w("용지", "Paper").into(), paper.into(), 42.0, 10.0), (self.w("번호", "Number").into(), "1 / 1".into(), 84.0, 10.0)];
        for (t, v, cx, cy) in cells {
            self.text(&t, q(x + cx + 2.0, cy + 12.0), 2.0 * k, "left", 0.0);
            self.text(&v, q(x + cx + 2.0, cy + 4.0), 4.0 * k, "left", 0.0);
        }
        let paper = json!({ "name": paper, "width": w, "height": h, "scale": scale, "origin": [o.0, o.1], "margins": [10, 10, 10, 10], "across": 1, "down": 1 });
        self.ask(json!({ "do": "set_doc", "paper": paper }));
        Ok(())
    }
}

/// id, group, names, paper, scale, unit, and how it is drawn.
type One = (&'static str, &'static str, &'static str, &'static str, &'static str, f64, &'static str, fn(&mut D));
const ALL: &[One] = &[
    ("flange", "machine", "플랜지", "Flange", "A3", 1.0, "mm", flange),
    ("gears", "machine", "맞물린 기어", "Pair of gears", "A3", 1.0, "mm", gears),
    ("bracket", "machine", "브래킷 삼면도", "Bracket in three views", "A3", 1.0, "mm", bracket),
    ("shaft", "machine", "단이 있는 축", "Stepped shaft", "A3", 1.0, "mm", shaft),
    ("bolt", "machine", "육각 볼트와 너트", "Hexagon bolt and nut", "A4", 0.5, "mm", bolt),
    ("house", "building", "단독주택 평면도", "House, floor plan", "A3", 50.0, "mm", house),
    ("front", "building", "주택 정면도", "House, front elevation", "A3", 50.0, "mm", front),
    ("stairs", "building", "계단 단면도", "Section of a stair", "A3", 25.0, "mm", stairs),
    ("roof", "building", "지붕 트러스", "Roof truss", "A3", 50.0, "mm", roof),
    ("site", "building", "배치도", "Site plan", "A2", 200.0, "m", site),
    ("motor", "electric", "전동기 기동 회로", "Motor starter", "A3", 1.0, "mm", motor),
    ("wiring", "electric", "주택 배선도", "Wiring of a flat", "A3", 50.0, "mm", wiring),
    ("amplifier", "electric", "트랜지스터 증폭기", "Transistor amplifier", "A4", 1.0, "mm", amplifier),
    ("panel", "electric", "배전반 배치", "Switchboard layout", "A3", 5.0, "mm", panel),
    ("logic", "electric", "반가산기 논리 회로", "Half adder", "A4", 1.0, "mm", logic),
    ("rosette", "pattern", "꽃 모양 장식", "Rosette", "A3", 1.0, "mm", rosette),
    ("snowflake", "pattern", "눈송이 곡선", "Snowflake curve", "A4", 1.0, "mm", snowflake),
    ("stars", "pattern", "별 타일", "Star tiles", "A3", 1.0, "mm", stars),
    ("curves", "pattern", "수식으로 그린 곡선", "Curves from formulas", "A3", 1.0, "mm", curves),
    ("cubes", "pattern", "등각 상자 쌓기", "Isometric boxes", "A4", 1.0, "mm", cubes),
    ("clock", "everyday", "벽시계 문자판", "Clock face", "A3", 1.0, "mm", clock),
    ("box", "everyday", "종이 상자 전개도", "Net of a carton", "A2", 1.0, "mm", carton),
    ("court", "everyday", "농구장", "Basketball court", "A3", 100.0, "m", court),
    ("chair", "everyday", "나무 의자", "Wooden chair", "A3", 5.0, "mm", chair),
    ("board", "everyday", "장기판과 체스판", "Game boards", "A3", 2.0, "mm", boards),
];

pub fn run(ids: &[String]) -> Result<()> {
    let root = util::root().join("samples");
    std::fs::create_dir_all(root.join("parts"))?;
    let mut list = vec![];
    for (id, group, ko, en, paper, scale, unit, draw) in ALL {
        let mut entry = json!({ "id": id, "group": group, "ko": ko, "en": en });
        let made = ids.is_empty() || ids.iter().any(|i| i == id);
        for korean in [true, false] {
            let tongue = if korean { "ko" } else { "en" };
            let file = root.join(format!("{id}.{tongue}.mdc"));
            if made {
                let mut d = D::new(korean, unit);
                d.style(*scale, json!({}));
                draw(&mut d);
                d.sheet(paper, *scale, if korean { ko } else { en })?;
                if let Some(lost) = d.ask(json!({ "do": "layers" }))["layers"].as_array().unwrap().iter().find(|l| l["name"] == "0" && l["count"] != 0) { bail!("{id}: {} entities on layer 0", lost["count"]) }
                let text = String::from_utf8(d.app.answer(br#"{"do":"save","kind":"mdc"}"#)[1..].to_vec())?;
                std::fs::write(&file, &text)?;
                if korean {
                    std::fs::write(root.join(format!("{id}.svg")), svg(&mut d, 150.0, &text)?)?;
                }
            }
            if korean {
                let text = std::fs::read_to_string(&file)?;
                let mut a = App::default();
                a.ask(json!({ "do": "open", "text": text })).map_err(|e| anyhow!("{id}: {e:?}"))?;
                entry["count"] = a.ask(json!({ "do": "state" })).unwrap()["count"].clone();
                entry["scale"] = json!(if *scale < 1.0 { format!("{} : 1", 1.0 / scale) } else { format!("1 : {scale}") });
            }
        }
        list.push(entry);
    }
    let mut groups = vec![];
    let mut n = 0;
    for (ko, en, parts) in PARTS {
        let mut items = vec![];
        for (id, pko, pen, what) in *parts {
            let mut d = D::new(true, "mm");
            part(&mut d, what)?;
            let text = String::from_utf8(d.app.answer(br#"{"do":"save","kind":"mdc"}"#)[1..].to_vec())?;
            std::fs::write(root.join(format!("parts/{id}.mdc")), &text)?;
            std::fs::write(root.join(format!("parts/{id}.svg")), svg(&mut d, 42.0, &text)?)?;
            items.push(json!({ "id": id, "ko": pko, "en": pen }));
            n += 1;
        }
        groups.push(json!({ "ko": ko, "en": en, "items": items }));
    }
    std::fs::write(root.join("index.json"), serde_json::to_string_pretty(&json!({ "samples": list, "parts": groups }))? + "\n")?;
    println!("samples/: {} drawings, {n} parts", list.len());
    Ok(())
}
fn svg(d: &mut D, size: f64, text: &str) -> Result<Vec<u8>> {
    let a = d.app.answer(serde_json::to_vec(&json!({ "do": "thumb", "size": size, "text": text }))?.as_slice());
    if a.first() != Some(&0) { bail!("no picture: {}", String::from_utf8_lossy(&a[..a.len().min(200)])) }
    Ok(a[1..].to_vec())
}

// ───────────── machines

fn flange(d: &mut D) {
    let c = O;
    d.solid();
    for r in [75.0, 40.0, 25.0] { d.circle(c, r) }
    d.circle((57.0, 0.0), 6.5);
    d.run("array_polar; 63.5,0\n\ncopies=8\n0,0");
    d.axis();
    d.circle(c, 57.0);
    d.cross(c, 82.0);
    // The section beside it.
    let x = 130.0;
    let top = [(x, 25.0), (x + 50.0, 25.0), (x + 50.0, 40.0), (x + 18.0, 40.0), (x + 18.0, 75.0), (x, 75.0)];
    d.solid();
    for s in [1.0, -1.0] {
        d.poly(&top.map(|q| (q.0, q.1 * s)), true);
        d.line(&[(x, 50.5 * s), (x + 18.0, 50.5 * s)]);
        d.line(&[(x, 63.5 * s), (x + 18.0, 63.5 * s)]);
    }
    for i in [x, x + 50.0] { d.line(&[(i, -25.0), (i, 25.0)]) }
    d.filled();
    for s in [1.0, -1.0] { for y in [30.0, 70.0] { d.hatch((x + 6.0, y * s), "ansi31", 1.0) } }
    d.axis();
    d.line(&[(x - 8.0, 0.0), (x + 58.0, 0.0)]);
    for s in [1.0, -1.0] { d.line(&[(x - 6.0, 57.0 * s), (x + 24.0, 57.0 * s)]) }
    d.dims();
    d.dh((x, -75.0), (x + 18.0, -75.0), -86.0);
    d.dh((x, -75.0), (x + 50.0, -40.0), -96.0);
    d.dv((x, -75.0), (x, 75.0), x - 24.0);
    d.dv((x, -57.0), (x, 57.0), x - 14.0);
    d.dv((x + 50.0, -40.0), (x + 50.0, 40.0), x + 72.0);
    d.dv((x + 50.0, -25.0), (x + 50.0, 25.0), x + 62.0);
    d.dia(at((57.0, 0.0), 6.5, 60.0), (92.0, 30.0), "8 × ⌀<>");
}
fn gears(d: &mut D) {
    let (m, a, b) = (4.0, 36.0, 21.0);
    let far = m * (a + b) / 2.0;
    d.solid();
    d.run(&format!("gear; module={m}; teeth={a}; 0,0"));
    d.run(&format!("gear; module={m}; teeth={b}; angle={}; {far},0", 180.0 + 180.0 / b));
    for (c, r, hub, hole) in [(O, m * a / 2.0, 22.0, 12.0), ((far, 0.0), m * b / 2.0, 15.0, 8.0)] {
        d.solid();
        d.circle(c, hub);
        d.circle(c, hole);
        if hub > 20.0 {
            for i in 0..5 { let q = at(c, 41.0, 90.0 + 72.0 * i as f64); d.circle(q, 11.0) }
        }
        d.cross(c, r + 10.0);
    }
    d.dims();
    d.dh(O, (far, 0.0), 94.0);
    d.words();
    d.text(d.w("m = 4   z = 36 / 21", "m = 4   z = 36 / 21"), (far / 2.0, -98.0), 5.0, "center", 0.0);
}
fn bracket(d: &mut D) {
    d.solid();
    // Front
    d.poly(&[(0.0, 0.0), (120.0, 0.0), (120.0, 14.0), (74.0, 14.0), (74.0, 70.0)], false);
    d.poly(&[(0.0, 0.0), (0.0, 14.0), (46.0, 14.0), (46.0, 70.0)], false);
    d.arc((60.0, 70.0), 14.0, 0.0, 180.0);
    d.circle((60.0, 70.0), 7.0);
    // Side
    let s = 160.0;
    d.poly(&[(s, 0.0), (s + 60.0, 0.0), (s + 60.0, 14.0), (s + 38.0, 14.0), (s + 38.0, 84.0), (s + 22.0, 84.0), (s + 22.0, 14.0), (s, 14.0)], true);
    // Above
    let t = -90.0;
    d.rect((0.0, t), (120.0, t + 60.0));
    d.rect((46.0, t + 22.0), (74.0, t + 38.0));
    for x in [18.0, 102.0] { d.circle((x, t + 30.0), 6.0) }
    d.hidden();
    for x in [12.0, 24.0, 96.0, 108.0] { d.line(&[(x, 0.0), (x, 14.0)]) }
    for y in [63.0, 77.0] { d.line(&[(s + 22.0, y), (s + 38.0, y)]) }
    for x in [53.0, 67.0] { d.line(&[(x, t + 22.0), (x, t + 38.0)]) }
    for x in [24.0, 36.0] { d.line(&[(s + x, 0.0), (s + x, 14.0)]) }
    d.cross((60.0, 70.0), 19.0);
    for x in [18.0, 102.0] { d.cross((x, t + 30.0), 10.0) }
    d.line(&[(s + 30.0, -6.0), (s + 30.0, 90.0)]);
    d.dims();
    d.dh((0.0, 0.0), (120.0, 0.0), -16.0);
    d.dv((0.0, 0.0), (46.0, 70.0), -14.0);
    d.dv((s + 60.0, 0.0), (s + 60.0, 14.0), s + 72.0);
    d.dh((s, 0.0), (s + 60.0, 0.0), -16.0);
    d.dh((18.0, t), (102.0, t), t - 12.0);
    d.dv((0.0, t), (0.0, t + 60.0), -14.0);
    d.rad(at((60.0, 70.0), 14.0, 45.0), (92.0, 98.0));
    d.dia(at((102.0, t + 30.0), 6.0, 40.0), (134.0, t + 52.0), "2 × ⌀<>");
}
fn shaft(d: &mut D) {
    let steps = [(0.0, 45.0, 15.0), (45.0, 100.0, 20.0), (100.0, 170.0, 27.5), (170.0, 215.0, 20.0), (215.0, 265.0, 14.0)];
    d.solid();
    for (a, b, r) in steps { d.rect((a, -r), (b, r)) }
    d.thin();
    d.solid();
    for (a, b, y) in [(8.0, 38.0, 0.0), (222.0, 258.0, 0.0)] {
        d.line(&[(a + 4.0, y + 4.0), (b - 4.0, y + 4.0)]);
        d.line(&[(a + 4.0, y - 4.0), (b - 4.0, y - 4.0)]);
        d.arc((a + 4.0, y), 4.0, 90.0, 270.0);
        d.arc((b - 4.0, y), 4.0, 270.0, 90.0);
    }
    d.axis();
    d.line(&[(-8.0, 0.0), (273.0, 0.0)]);
    d.dims();
    for (i, (a, b, r)) in steps.iter().enumerate() {
        d.dh((*a, -r), (*b, -r), -42.0);
        d.run(&format!("dim_v\nlabel=⌀<>\n{}; {}; {}", p(((a + b) / 2.0, -r)), p(((a + b) / 2.0, *r)), p(((a + b) / 2.0 + if i == 0 { -6.0 } else { 0.0 }, 2.0 * r))));
    }
    d.dh((0.0, -15.0), (265.0, -14.0), -54.0);
    // The keyway in section.
    let c = (60.0, -100.0);
    d.solid();
    let half = (4.0f64 / 15.0).asin().to_degrees();
    d.arc(c, 15.0, 90.0 + half, 90.0 - half);
    let y = (225.0f64 - 16.0).sqrt();
    d.poly(&[(c.0 - 4.0, c.1 + y), (c.0 - 4.0, c.1 + 11.0), (c.0 + 4.0, c.1 + 11.0), (c.0 + 4.0, c.1 + y)], false);
    d.filled();
    d.hatch(c, "ansi31", 1.0);
    d.cross(c, 20.0);
    d.dims();
    d.dh((c.0 - 4.0, c.1 + y), (c.0 + 4.0, c.1 + y), c.1 + 26.0);
    d.words();
    d.text("A – A", (c.0, c.1 - 30.0), 5.0, "center", 0.0);
}
fn bolt(d: &mut D) {
    // M12: head 7.5 high, 18 across the flats.
    let e = 18.0 / 3f64.sqrt();
    d.solid();
    d.poly(&[(0.0, e), (-7.5, e), (-7.5, -e), (0.0, -e)], true);
    for y in [e / 2.0, -e / 2.0] { d.line(&[(-7.5, y), (0.0, y)]) }
    d.poly(&[(0.0, 6.0), (48.5, 6.0), (50.0, 4.5), (50.0, -4.5), (48.5, -6.0), (0.0, -6.0)], false);
    d.line(&[(20.0, 6.0), (20.0, -6.0)]);
    d.line(&[(48.5, 6.0), (48.5, -6.0)]);
    d.thin();
    for y in [5.0, -5.0] { d.line(&[(20.0, y), (49.0, y)]) }
    for (x, nut) in [(-32.0, false), (72.0, true)] {
        d.solid();
        d.run(&format!("polygon; sides=6; {}; {}", p((x, 0.0)), p((x, e))));
        d.circle((x, 0.0), if nut { 5.0 } else { 8.5 });
        if nut { d.thin(); d.arc((x, 0.0), 6.0, 100.0, 10.0) }
        d.cross((x, 0.0), 14.0);
    }
    d.axis();
    d.line(&[(-11.0, 0.0), (54.0, 0.0)]);
    d.dims();
    d.dh((0.0, -6.0), (50.0, -4.5), -15.0);
    d.dh((20.0, 6.0), (50.0, 4.5), 13.0);
    d.dh((-7.5, -e), (0.0, -e), -15.0);
    d.run(&format!("dim_v\nlabel=M12\n30,-6; 30,6; {}", p((57.0, 0.0))));
    d.dh((-41.0, 0.0), (-23.0, 0.0), 17.0);
}

// ───────────── buildings

const WALL: f64 = 200.0;
/// The outlines of straight walls, closed with solid hatching left out for clearness: two lines each.
fn wall(d: &mut D, a: P, b: P, w: f64) {
    let l = ((b.0 - a.0).powi(2) + (b.1 - a.1).powi(2)).sqrt();
    let n = (-(b.1 - a.1) / l * w / 2.0, (b.0 - a.0) / l * w / 2.0);
    d.layer("walls", "#1f2937", 0.5, "continuous");
    let q = [(a.0 + n.0, a.1 + n.1), (b.0 + n.0, b.1 + n.1), (b.0 - n.0, b.1 - n.1), (a.0 - n.0, a.1 - n.1)];
    d.layer("poche", "#c9ced6", 0.1, "continuous");
    d.fill(&q);
    d.layer("walls", "#1f2937", 0.5, "continuous");
    d.poly(&q, true);
}
/// A door in a wall along x or y: hinge, width, where it opens (degrees of the leaf and of the wall).
fn door(d: &mut D, hinge: P, wide: f64, leaf: f64, along: f64) {
    d.layer("openings", "#2f6fe0", 0.25, "continuous");
    d.line(&[hinge, at(hinge, wide, leaf)]);
    let turn = ((leaf - along) % 360.0 + 360.0) % 360.0;
    if turn < 180.0 { d.arc(hinge, wide, along, leaf) } else { d.arc(hinge, wide, leaf, along) }
}
fn window(d: &mut D, a: P, b: P) {
    let up = (b.0 - a.0).abs() < 1.0;
    d.layer("openings", "#2f6fe0", 0.25, "continuous");
    let h = WALL / 2.0;
    if up { d.rect((a.0 - h, a.1), (b.0 + h, b.1)); d.line(&[a, b]) } else { d.rect((a.0, a.1 - h), (b.0, b.1 + h)); d.line(&[a, b]) }
}
fn plan(d: &mut D) {
    let w = WALL;
    // Outer walls with their openings, 10 × 7.5 m on the axes.
    for (a, b) in [((0.0, 0.0), (1500.0, 0.0)), ((3900.0, 0.0), (5600.0, 0.0)), ((6600.0, 0.0), (7400.0, 0.0)), ((9200.0, 0.0), (10000.0, 0.0)),
        ((0.0, 7500.0), (1000.0, 7500.0)), ((2800.0, 7500.0), (4700.0, 7500.0)), ((5500.0, 7500.0), (7300.0, 7500.0)), ((9100.0, 7500.0), (10000.0, 7500.0))] { wall(d, (a.0 - if a.0 == 0.0 { w / 2.0 } else { 0.0 }, a.1), (b.0 + if b.0 == 10000.0 { w / 2.0 } else { 0.0 }, b.1), w) }
    for (a, b) in [((0.0, 100.0), (0.0, 1600.0)), ((0.0, 3400.0), (0.0, 7400.0)), ((10000.0, 100.0), (10000.0, 2300.0)), ((10000.0, 3500.0), (10000.0, 7400.0)),
        ((5000.0, 100.0), (5000.0, 1500.0)), ((5000.0, 2400.0), (5000.0, 4100.0)), ((4000.0, 4300.0), (4000.0, 5200.0)), ((4000.0, 6000.0), (4000.0, 7400.0)), ((6200.0, 4300.0), (6200.0, 5200.0)), ((6200.0, 6000.0), (6200.0, 7400.0))] { wall(d, a, b, if a.0 == 0.0 || a.0 == 10000.0 { w } else { 120.0 }) }
    for (a, b) in [((100.0, 4200.0), (2700.0, 4200.0)), ((3600.0, 4200.0), (6900.0, 4200.0)), ((7800.0, 4200.0), (9900.0, 4200.0))] { wall(d, a, b, 120.0) }
    for (a, b) in [((1500.0, 0.0), (3900.0, 0.0)), ((7400.0, 0.0), (9200.0, 0.0)), ((1000.0, 7500.0), (2800.0, 7500.0)), ((4700.0, 7500.0), (5500.0, 7500.0)), ((7300.0, 7500.0), (9100.0, 7500.0)), ((0.0, 1600.0), (0.0, 3400.0)), ((10000.0, 2300.0), (10000.0, 3500.0))] { window(d, a, b) }
    door(d, (5600.0, 0.0), 1000.0, 90.0, 0.0);
    door(d, (5000.0, 1500.0), 900.0, 180.0, 90.0);
    door(d, (2700.0, 4200.0), 900.0, 90.0, 0.0);
    door(d, (7800.0, 4200.0), 900.0, 90.0, 180.0);
    door(d, (4000.0, 5200.0), 800.0, 0.0, 90.0);
}
fn house(d: &mut D) {
    d.style(50.0, json!({ "head": "tick", "decimals": 0 }));
    plan(d);
    d.layer("furniture", "#96603a", 0.18, "continuous");
    // Sofa, table with chairs, beds, kitchen, bath.
    d.rect((400.0, 700.0), (1250.0, 2900.0));
    d.rect((400.0, 700.0), (620.0, 2900.0));
    d.rect((1700.0, 1300.0), (2500.0, 2300.0));
    d.rect((8000.0, 1400.0), (9000.0, 3000.0));
    for y in [1800.0, 2600.0] { d.rect((7480.0, y - 220.0), (7900.0, y + 220.0)); d.rect((9100.0, y - 220.0), (9520.0, y + 220.0)) }
    d.rect((5160.0, 2700.0), (5760.0, 4100.0));
    for y in [3000.0, 3300.0] { d.circle((5460.0, y), 110.0) }
    d.rect((5260.0, 3600.0), (5660.0, 4000.0));
    for x in [300.0, 8200.0] {
        d.rect((x, 5000.0), (x + 1500.0, 7000.0));
        d.rect((x, 6500.0), (x + 1500.0, 7000.0));
        d.line(&[(x, 6000.0), (x + 1500.0, 6000.0)]);
    }
    d.rect((4200.0, 6700.0), (5900.0, 7340.0));
    d.run("rect; corner=round; size=180; 4270,6770; 5830,7270");
    d.run("rect; corner=sharp; 5600,4340; 6080,4560");
    d.run("ellipse; 5840,4780; 5840,5050; 6040,4780");
    d.words();
    for (t, e, q) in [("거실", "Living room", (3300.0, 3300.0)), ("주방·식당", "Kitchen", (6900.0, 3400.0)), ("침실 1", "Bedroom 1", (2800.0, 5700.0)), ("침실 2", "Bedroom 2", (7300.0, 5700.0)), ("욕실", "Bath", (4900.0, 5800.0))] { d.mark(d.w(t, e), q, 220.0) }
    d.dims();
    d.dh((0.0, 0.0), (5000.0, 0.0), -1000.0);
    d.dh((5000.0, 0.0), (10000.0, 0.0), -1000.0);
    d.dh((0.0, 0.0), (10000.0, 0.0), -1500.0);
    d.dv((0.0, 0.0), (0.0, 4200.0), -1000.0);
    d.dv((0.0, 4200.0), (0.0, 7500.0), -1000.0);
    d.dv((0.0, 0.0), (0.0, 7500.0), -1500.0);
}
fn front(d: &mut D) {
    d.style(50.0, json!({ "head": "tick", "decimals": 0 }));
    d.layer("walls", "#1f2937", 0.5, "continuous");
    d.rect((0.0, 0.0), (10200.0, 3000.0));
    d.poly(&[(-600.0, 2900.0), (2100.0, 5400.0), (8100.0, 5400.0), (10800.0, 2900.0)], true);
    d.poly(&[(7600.0, 5400.0), (7600.0, 6100.0), (8200.0, 6100.0), (8200.0, 5310.0)], false);
    d.rect((7540.0, 6100.0), (8260.0, 6200.0));
    d.rect((5500.0, 0.0), (6600.0, 2200.0));
    for x in [1600.0, 7500.0] { d.rect((x, 900.0), (x + 1900.0, 2200.0)) }
    d.thin();
    for x in [1600.0, 7500.0] { d.rect((x + 80.0, 980.0), (x + 910.0, 2120.0)); d.rect((x + 990.0, 980.0), (x + 1820.0, 2120.0)); d.rect((x - 100.0, 800.0), (x + 2000.0, 900.0)) }
    d.rect((5620.0, 200.0), (6000.0, 2080.0));
    d.rect((6100.0, 200.0), (6480.0, 2080.0));
    d.circle((6050.0, 1050.0), 40.0);
    d.filled();
    d.hatch((5000.0, 4600.0), "brick", 60.0);
    d.layer("ground", "#2f8f4a", 0.7, "continuous");
    d.line(&[(-2000.0, 0.0), (12200.0, 0.0)]);
    d.layer("trees", "#2f8f4a", 0.18, "continuous");
    for (x, r) in [(-1500.0, 900.0), (11700.0, 700.0)] {
        d.line(&[(x, 0.0), (x, 1700.0)]);
        let pts: Vec<P> = (0..=24).map(|i| at((x, 1700.0 + r), r * (1.0 + 0.08 * (i % 2) as f64), i as f64 * 15.0)).collect();
        d.fit(&pts);
    }
    d.dims();
    d.dv((10200.0, 0.0), (10200.0, 3000.0), 12900.0);
    d.dv((10200.0, 3000.0), (8100.0, 5400.0), 12900.0);
    d.dh((0.0, 0.0), (10200.0, 0.0), -900.0);
}
fn stairs(d: &mut D) {
    d.style(25.0, json!({ "head": "tick", "decimals": 0 }));
    let (n, r, g) = (16, 175.0, 270.0);
    let mut top = vec![O];
    for i in 0..n { let (x, y) = (i as f64 * g, i as f64 * r); top.push((x, y + r)); if i < n - 1 { top.push((x + g, y + r)) } }
    let end = ((n - 1) as f64 * g, n as f64 * r);
    d.layer("concrete", "#1f2937", 0.5, "continuous");
    let mut all = top.clone();
    all.extend([(end.0 + 900.0, end.1), (end.0 + 900.0, end.1 - 200.0), (end.0 + 130.0, end.1 - 200.0), (330.0, 0.0)]);
    d.poly(&all, true);
    d.rect((-900.0, -200.0), (end.0 + 900.0, 0.0));
    d.filled();
    d.hatch((1500.0, 850.0), "concrete", 25.0);
    d.hatch((-700.0, -100.0), "concrete", 25.0);
    d.layer("rail", "#2f6fe0", 0.35, "continuous");
    d.line(&[(130.0, 1075.0), (end.0 - 140.0, end.1 + 725.0), (end.0 + 800.0, end.1 + 900.0)]);
    for i in 0..n - 1 { let x = i as f64 * g + 130.0; let y = (i + 1) as f64 * r; d.line(&[(x, y), (x, 1075.0 + i as f64 * r)]) }
    d.dims();
    d.dh((0.0, 0.0), (end.0, 0.0), -550.0);
    d.dv((end.0 + 900.0, 0.0), (end.0 + 900.0, end.1), end.0 + 1350.0);
    d.dh((g * 5.0, r * 5.0), (g * 6.0, r * 6.0), r * 6.0 + 1300.0);
    d.words();
    d.text(&format!("{n} × {r} / {g}"), (300.0, 2600.0), 125.0, "left", 0.0);
}
fn roof(d: &mut D) {
    d.style(50.0, json!({ "head": "tick", "decimals": 0 }));
    let (l, h, n) = (12000.0, 2600.0, 8);
    let x = |i: usize| l * i as f64 / n as f64;
    let y = |i: usize| h * (1.0 - ((i as f64 - n as f64 / 2.0).abs() / (n as f64 / 2.0)));
    let bar = |d: &mut D, a: P, b: P, w: f64| {
        let len = ((b.0 - a.0).powi(2) + (b.1 - a.1).powi(2)).sqrt();
        let q = (-(b.1 - a.1) / len * w / 2.0, (b.0 - a.0) / len * w / 2.0);
        for s in [1.0, -1.0] { d.line(&[(a.0 + s * q.0, a.1 + s * q.1), (b.0 + s * q.0, b.1 + s * q.1)]) }
    };
    d.solid();
    bar(d, O, (l, 0.0), 160.0);
    bar(d, (-600.0, -260.0), (l / 2.0, h), 160.0);
    bar(d, (l + 600.0, -260.0), (l / 2.0, h), 160.0);
    d.thin();
    for i in 1..n { bar(d, (x(i), 80.0), (x(i), y(i) - 80.0), 100.0) }
    for i in 1..n { let j = if i < n / 2 { i + 1 } else if i > n / 2 { i - 1 } else { continue }; bar(d, (x(i), y(i) - 60.0), (x(j), 60.0), 80.0) }
    d.solid();
    for i in 0..=n { d.circle((x(i), 0.0), 60.0); if i > 0 && i < n { d.circle((x(i), y(i)), 60.0) } }
    for s in [0.0, l] { d.rect((s - 150.0, -580.0), (s + 150.0, -80.0)) }
    d.filled();
    for s in [0.0, l] { d.hatch((s, -400.0), "ansi31", 25.0) }
    d.dims();
    for i in 0..n { d.dh((x(i), 0.0), (x(i + 1), 0.0), -900.0) }
    d.dh(O, (l, 0.0), -1350.0);
    d.dv((l, 0.0), (l / 2.0, h), l + 1300.0);
}
fn site(d: &mut D) {
    d.style(200.0, json!({ "decimals": 1 }));
    d.layer("boundary", "#cf4336", 0.7, "dashdot");
    d.poly(&[(0.0, 0.0), (62.0, 0.0), (66.0, 38.0), (4.0, 42.0)], true);
    d.layer("roads", "#5b6b80", 0.35, "continuous");
    d.line(&[(-8.0, -2.0), (74.0, -2.0)]);
    d.line(&[(-8.0, -9.0), (74.0, -9.0)]);
    d.layer("roadaxis", "#5b6b80", 0.18, "dashed");
    d.line(&[(-8.0, -5.5), (74.0, -5.5)]);
    d.layer("buildings", "#1f2937", 0.5, "continuous");
    d.rect((12.0, 14.0), (34.0, 30.0));
    d.poly(&[(38.0, 20.0), (54.0, 20.0), (54.0, 32.0), (46.0, 32.0), (46.0, 27.0), (38.0, 27.0)], true);
    d.filled();
    d.hatch((20.0, 20.0), "ansi31", 250.0);
    d.hatch((50.0, 24.0), "ansi37", 250.0);
    d.layer("parking", "#2f6fe0", 0.25, "continuous");
    for i in 0..9 { let x = 14.0 + i as f64 * 2.5; d.line(&[(x, 2.0), (x, 7.0)]) }
    d.line(&[(14.0, 2.0), (34.0, 2.0)]);
    d.layer("trees", "#2f8f4a", 0.18, "continuous");
    for (i, q) in [(6.0, 8.0), (7.0, 18.0), (7.5, 28.0), (9.0, 37.0), (22.0, 36.0), (36.0, 36.0), (59.0, 34.0), (60.0, 24.0), (58.5, 13.0), (57.0, 5.0), (46.0, 8.0), (41.0, 12.0)].into_iter().enumerate() {
        let r = 1.5 + 0.35 * (i % 3) as f64;
        d.circle(q, r);
        for k in 0..6 { d.line(&[at(q, r * 0.2, k as f64 * 60.0), at(q, r * 0.85, k as f64 * 60.0 + 12.0)]) }
    }
    d.words();
    d.mark(d.w("본관 (4층)", "Main (4 floors)"), (23.0, 22.0), 1.4);
    d.mark(d.w("별관", "Annexe"), (46.0, 23.5), 1.2);
    d.mark(d.w("도로 7 m", "Road, 7 m"), (10.0, -4.0), 1.2);
    d.layer("north", "#1f2937", 0.35, "continuous");
    d.circle((71.0, 30.0), 3.0);
    d.fill(&[(71.0, 32.6), (72.2, 28.0), (71.0, 29.0)]);
    d.poly(&[(71.0, 32.6), (69.8, 28.0), (71.0, 29.0)], true);
    d.mark("N", (71.0, 34.6), 1.8);
    d.dims();
    d.dh((12.0, 30.0), (34.0, 30.0), 33.0);
    d.dv((12.0, 14.0), (12.0, 30.0), 10.0);
    d.dv((23.0, 0.0), (23.0, 14.0), 38.0);
    d.dh((0.0, 0.0), (62.0, 0.0), -14.0);
}

// ───────────── electricity

fn wire(d: &mut D, pts: &[P]) { d.layer("wires", "#1a8fc4", 0.25, "continuous"); d.line(pts) }
fn joint(d: &mut D, q: P) { d.layer("wires", "#1a8fc4", 0.25, "continuous"); d.fill(&(0..12).map(|i| at(q, 0.9, i as f64 * 30.0)).collect::<Vec<_>>()) }
fn sign(d: &mut D) { d.layer("symbols", "#1f2937", 0.35, "continuous") }
fn label(d: &mut D, t: &str, q: P) { d.words(); d.text(t, q, 3.0, "left", 0.0) }
fn motor(d: &mut D) {
    // Power on the left, control on the right.
    let xs = [0.0, 15.0, 30.0];
    for (i, x) in xs.iter().enumerate() {
        wire(d, &[(*x, 150.0), (*x, 140.0)]);
        label(d, ["L1", "L2", "L3"][i], (x - 2.5, 153.0));
        sign(d);
        d.circle((*x, 151.0), 1.0);
        for (top, name) in [(140.0, 0), (105.0, 1)] {
            let _ = name;
            d.line(&[(*x, top - 12.0), (x - 5.0, top - 1.0)]);
            d.line(&[(*x, top), (*x, top - 2.0)]);
        }
        wire(d, &[(*x, 128.0), (*x, 105.0)]);
        wire(d, &[(*x, 93.0), (*x, 76.0)]);
        sign(d);
        d.rect((x - 4.0, 64.0), (x + 4.0, 76.0));
        d.poly(&[(*x, 76.0), (*x, 73.0), (x + 2.0, 73.0), (x + 2.0, 67.0), (*x, 67.0), (*x, 64.0)], false);
        let foot = at((15.0, 32.0), 13.0, 90.0 + (1.0 - i as f64) * 40.0);
        wire(d, &[(*x, 64.0), (*x, 52.0), foot]);
    }
    sign(d);
    d.circle((15.0, 32.0), 13.0);
    d.words();
    d.mark("M", (15.0, 34.0), 7.0);
    d.mark("3 ~", (15.0, 26.0), 4.0);
    d.hidden();
    d.line(&[(-3.0, 133.0), (28.0, 133.0)]);
    d.line(&[(-3.0, 98.0), (28.0, 98.0)]);
    for (t, y) in [("Q1", 132.0), ("K1", 97.0), ("F2", 69.0)] { label(d, t, (38.0, y)) }
    // Control circuit.
    let (a, b) = (110.0, 210.0);
    wire(d, &[(a, 150.0), (b + 20.0, 150.0)]);
    wire(d, &[(a, 20.0), (b + 20.0, 20.0)]);
    label(d, "24 V", (a - 14.0, 149.0));
    label(d, "0 V", (a - 14.0, 19.0));
    let x = 150.0;
    wire(d, &[(x, 150.0), (x, 138.0)]);
    let no = |d: &mut D, x: f64, y: f64| { sign(d); d.line(&[(x, y), (x, y - 2.0)]); d.line(&[(x, y - 12.0), (x - 5.0, y - 1.0)]) };
    let nc = |d: &mut D, x: f64, y: f64| { sign(d); d.line(&[(x, y), (x, y - 2.0), (x + 5.0, y - 2.0)]); d.line(&[(x, y - 12.0), (x + 4.0, y - 0.5)]) };
    nc(d, x, 138.0);
    wire(d, &[(x, 126.0), (x, 116.0)]);
    nc(d, x, 116.0);
    wire(d, &[(x, 104.0), (x, 90.0)]);
    no(d, x, 90.0);
    wire(d, &[(x, 78.0), (x, 52.0)]);
    wire(d, &[(x, 96.0), (x + 28.0, 96.0), (x + 28.0, 90.0)]);
    no(d, x + 28.0, 90.0);
    wire(d, &[(x + 28.0, 78.0), (x + 28.0, 72.0), (x, 72.0)]);
    joint(d, (x, 96.0));
    joint(d, (x, 72.0));
    sign(d);
    d.rect((x - 8.0, 42.0), (x + 8.0, 52.0));
    wire(d, &[(x, 42.0), (x, 20.0)]);
    joint(d, (x, 20.0));
    joint(d, (x, 150.0));
    let y = b;
    wire(d, &[(y, 150.0), (y, 90.0)]);
    no(d, y, 90.0);
    wire(d, &[(y, 78.0), (y, 53.0)]);
    sign(d);
    d.circle((y, 47.0), 6.0);
    d.line(&[at((y, 47.0), 6.0, 45.0), at((y, 47.0), 6.0, 225.0)]);
    d.line(&[at((y, 47.0), 6.0, 135.0), at((y, 47.0), 6.0, 315.0)]);
    wire(d, &[(y, 41.0), (y, 20.0)]);
    joint(d, (y, 20.0));
    joint(d, (y, 150.0));
    for (t, q) in [("F2", (x - 13.0, 130.0)), (d.w("S0 정지", "S0 stop"), (x - 29.0, 108.0)), (d.w("S1 기동", "S1 start"), (x - 30.0, 82.0)), ("K1", (x + 32.0, 82.0)), ("K1", (x + 12.0, 46.0)), ("K1", (y + 5.0, 82.0)), (d.w("H1 운전 중", "H1 running"), (y + 10.0, 46.0))] { label(d, t, q) }
}
fn wiring(d: &mut D) {
    d.style(50.0, json!({ "head": "tick", "decimals": 0 }));
    plan(d);
    let lamps = [(2500.0, 2100.0), (7500.0, 2100.0), (2000.0, 5900.0), (8100.0, 5900.0), (5100.0, 5900.0)];
    let switches = [(4780.0, 2600.0), (5250.0, 300.0), (2500.0, 4420.0), (8000.0, 4420.0), (4200.0, 6200.0)];
    d.layer("cables", "#cf4336", 0.25, "dashed");
    for (a, b) in lamps.iter().zip(switches) {
        let m = ((a.0 + b.0) / 2.0 + (b.1 - a.1) * 0.18, (a.1 + b.1) / 2.0 - (b.0 - a.0) * 0.18);
        d.run(&format!("arc_3p; {}; {}; {}", p(*a), p(m), p(b)));
    }
    d.layer("lamps", "#b57d0c", 0.35, "continuous");
    for c in lamps { d.circle(c, 200.0); for k in [45.0, 135.0] { d.line(&[at(c, 200.0, k), at(c, 200.0, k + 180.0)]) } }
    d.layer("switches", "#2f6fe0", 0.35, "continuous");
    for c in switches { d.circle(c, 70.0); d.line(&[at(c, 70.0, 45.0), at(c, 330.0, 45.0), at(at(c, 330.0, 45.0), 110.0, -45.0)]) }
    d.layer("sockets", "#2f8f4a", 0.35, "continuous");
    for (c, turn) in [((100.0, 800.0), 0.0), ((100.0, 5000.0), 0.0), ((1200.0, 7400.0), 270.0), ((9900.0, 1200.0), 180.0), ((9900.0, 5000.0), 180.0), ((5070.0, 3500.0), 0.0), ((4600.0, 100.0), 90.0)] {
        let m = at(c, 180.0, turn);
        d.arc(m, 130.0, turn + 90.0, turn + 270.0);
        d.line(&[at(m, 130.0, turn + 90.0), at(m, 130.0, turn - 90.0)]);
        d.line(&[c, at(m, 130.0, turn + 180.0)]);
        d.line(&[at(m, -130.0, turn), m]);
    }
    d.words();
    let y = -900.0;
    for (i, (t, e)) in [("전등", "Lamp"), ("스위치", "Switch"), ("콘센트", "Socket")].into_iter().enumerate() {
        let x = 600.0 + i as f64 * 3000.0;
        d.text(d.w(t, e), (x + 500.0, y - 80.0), 200.0, "left", 0.0);
        match i {
            0 => { d.layer("lamps", "#b57d0c", 0.35, "continuous"); d.circle((x, y), 200.0); for k in [45.0, 135.0] { d.line(&[at((x, y), 200.0, k), at((x, y), 200.0, k + 180.0)]) } }
            1 => { d.layer("switches", "#2f6fe0", 0.35, "continuous"); d.circle((x, y), 70.0); d.line(&[at((x, y), 70.0, 45.0), at((x, y), 330.0, 45.0)]) }
            _ => { d.layer("sockets", "#2f8f4a", 0.35, "continuous"); d.arc((x, y), 150.0, 0.0, 180.0); d.line(&[(x - 150.0, y), (x + 150.0, y)]); d.line(&[(x, y + 150.0), (x, y + 300.0)]) }
        }
        d.words();
    }
}
fn resistor(d: &mut D, c: P, up: bool, name: &str, v: &str) {
    sign(d);
    if up { d.rect((c.0 - 3.0, c.1 - 8.0), (c.0 + 3.0, c.1 + 8.0)); label(d, name, (c.0 + 5.0, c.1 + 1.0)); label(d, v, (c.0 + 5.0, c.1 - 4.0)) } else { d.rect((c.0 - 8.0, c.1 - 3.0), (c.0 + 8.0, c.1 + 3.0)); label(d, name, (c.0 - 6.0, c.1 + 5.0)); label(d, v, (c.0 - 6.0, c.1 - 8.0)) }
}
fn condenser(d: &mut D, c: P, up: bool, name: &str, v: &str) {
    sign(d);
    for s in [-1.5, 1.5] { if up { d.line(&[(c.0 - 6.0, c.1 + s), (c.0 + 6.0, c.1 + s)]) } else { d.line(&[(c.0 + s, c.1 - 6.0), (c.0 + s, c.1 + 6.0)]) } }
    label(d, name, if up { (c.0 + 8.0, c.1 + 1.0) } else { (c.0 - 4.0, c.1 + 8.0) });
    label(d, v, if up { (c.0 + 8.0, c.1 - 4.0) } else { (c.0 - 5.0, c.1 - 11.0) });
}
fn earth(d: &mut D, q: P) { sign(d); for i in 0..3 { let w = 6.0 - 2.0 * i as f64; d.line(&[(q.0 - w, q.1 - i as f64 * 1.8), (q.0 + w, q.1 - i as f64 * 1.8)]) } }
fn amplifier(d: &mut D) {
    let t = (90.0, 55.0);
    sign(d);
    d.circle(t, 11.0);
    d.line(&[(t.0 - 4.0, t.1 - 7.0), (t.0 - 4.0, t.1 + 7.0)]);
    d.line(&[(t.0 - 4.0, t.1 + 3.0), (t.0 + 5.0, t.1 + 9.8)]);
    d.line(&[(t.0 - 4.0, t.1 - 3.0), (t.0 + 5.0, t.1 - 9.8)]);
    d.fill(&[(95.0, 45.2), (91.2, 46.4), (93.0, 48.8)]);
    let (c, e, b) = ((95.0, 64.8), (95.0, 45.2), (86.0, 55.0));
    wire(d, &[(20.0, 110.0), (150.0, 110.0)]);
    wire(d, &[(50.0, 110.0), (50.0, 95.0)]);
    resistor(d, (50.0, 87.0), true, "R1", "47k");
    wire(d, &[(50.0, 79.0), (50.0, 38.0)]);
    resistor(d, (50.0, 30.0), true, "R2", "10k");
    wire(d, &[(50.0, 22.0), (50.0, 8.0)]);
    wire(d, &[(50.0, 55.0), b]);
    wire(d, &[(50.0, 55.0), (31.5, 55.0)]);
    condenser(d, (30.0, 55.0), false, "C1", "1µ");
    wire(d, &[(28.5, 55.0), (12.0, 55.0)]);
    wire(d, &[(95.0, 110.0), (95.0, 95.0)]);
    resistor(d, (95.0, 87.0), true, "R3", "4k7");
    wire(d, &[(95.0, 79.0), c]);
    wire(d, &[(95.0, 72.0), (128.5, 72.0)]);
    condenser(d, (130.0, 72.0), false, "C2", "10µ");
    wire(d, &[(131.5, 72.0), (150.0, 72.0)]);
    wire(d, &[e, (95.0, 38.0)]);
    resistor(d, (95.0, 30.0), true, "R4", "1k");
    wire(d, &[(95.0, 22.0), (95.0, 8.0)]);
    wire(d, &[(95.0, 41.0), (118.0, 41.0), (118.0, 31.5)]);
    condenser(d, (118.0, 30.0), true, "C3", "100µ");
    wire(d, &[(118.0, 28.5), (118.0, 14.0), (95.0, 14.0)]);
    for q in [(50.0, 8.0), (95.0, 8.0)] { earth(d, q) }
    for q in [(50.0, 110.0), (95.0, 110.0), (50.0, 55.0), (95.0, 72.0), (95.0, 41.0), (95.0, 14.0)] { joint(d, q) }
    sign(d);
    for q in [(11.0, 55.0), (151.0, 72.0), (151.0, 110.0)] { d.circle(q, 1.0) }
    label(d, d.w("입력", "In"), (4.0, 59.0));
    label(d, d.w("출력", "Out"), (146.0, 76.0));
    label(d, "+12 V", (144.0, 114.0));
    label(d, "T1", (104.0, 54.0));
}
fn panel(d: &mut D) {
    d.style(5.0, json!({ "decimals": 0 }));
    d.solid();
    d.rect(O, (600.0, 800.0));
    d.rect((20.0, 20.0), (580.0, 780.0));
    d.thin();
    for (a, b) in [((40.0, 40.0), (80.0, 760.0)), ((520.0, 40.0), (560.0, 760.0)), ((80.0, 720.0), (520.0, 760.0)), ((80.0, 520.0), (520.0, 560.0)), ((80.0, 320.0), (520.0, 360.0)), ((80.0, 140.0), (520.0, 180.0))] {
        d.rect(a, b);
        let long = b.1 - a.1 > b.0 - a.0;
        let n = (if long { b.1 - a.1 } else { b.0 - a.0 }) / 20.0;
        for i in 1..n as i32 { let s = i as f64 * 20.0; if long { d.line(&[(a.0, a.1 + s), (a.0 + 8.0, a.1 + s)]); d.line(&[(b.0, a.1 + s), (b.0 - 8.0, a.1 + s)]) } else { d.line(&[(a.0 + s, a.1), (a.0 + s, a.1 + 8.0)]); d.line(&[(a.0 + s, b.1), (a.0 + s, b.1 - 8.0)]) } }
    }
    for y in [640.0, 440.0, 250.0, 90.0] { d.rect((90.0, y - 17.5), (510.0, y + 17.5)) }
    d.layer("devices", "#2f6fe0", 0.5, "continuous");
    let mut put = |x: f64, y: f64, w: f64, h: f64, t: &str| { d.layer("devices", "#2f6fe0", 0.5, "continuous"); d.rect((x, y - h / 2.0), (x + w, y + h / 2.0)); d.words(); d.mark(t, (x + w / 2.0, y), 12.0) };
    put(100.0, 640.0, 105.0, 130.0, "Q0");
    for i in 0..9 { put(225.0 + i as f64 * 30.0, 640.0, 27.0, 90.0, &format!("F{}", i + 1)) }
    for i in 0..5 { put(100.0 + i as f64 * 78.0, 440.0, 60.0, 100.0, &format!("K{}", i + 1)) }
    put(100.0, 250.0, 130.0, 110.0, "PLC");
    for i in 0..3 { put(236.0 + i as f64 * 52.0, 250.0, 46.0, 110.0, &format!("A{}", i + 1)) }
    put(410.0, 250.0, 90.0, 110.0, "24 V");
    for i in 0..20 { d.layer("devices", "#2f6fe0", 0.5, "continuous"); d.rect((100.0 + i as f64 * 20.0, 65.0), (118.0 + i as f64 * 20.0, 115.0)); d.circle((109.0 + i as f64 * 20.0, 90.0), 5.0) }
    d.dims();
    d.dh(O, (600.0, 0.0), -60.0);
    d.dv((600.0, 0.0), (600.0, 800.0), 660.0);
    for (a, b) in [(90.0, 250.0), (250.0, 440.0), (440.0, 640.0)] { d.dv((0.0, a), (0.0, b), -50.0) }
}
fn logic(d: &mut D) {
    let and = |d: &mut D, x: f64, y: f64| { sign(d); d.line(&[(x + 12.0, y + 10.0), (x, y + 10.0), (x, y - 10.0), (x + 12.0, y - 10.0)]); d.arc((x + 12.0, y), 10.0, 270.0, 90.0) };
    let (a, b) = (80.0, 40.0);
    and(d, 80.0, b);
    // Exclusive or
    sign(d);
    let (x, y) = (80.0, a);
    d.run(&format!("arc_3p; {}; {}; {}", p((x, y - 10.0)), p((x + 4.0, y)), p((x, y + 10.0))));
    d.run(&format!("arc_3p; {}; {}; {}", p((x - 4.0, y - 10.0)), p((x, y)), p((x - 4.0, y + 10.0))));
    for s in [1.0, -1.0] { d.run(&format!("arc_3p; {}; {}; {}", p((x, y + 10.0 * s)), p((x + 14.0, y + 7.0 * s)), p((x + 24.0, y)))) }
    wire(d, &[(20.0, a + 5.0), (79.0, a + 5.0)]);
    wire(d, &[(20.0, a - 5.0), (79.0, a - 5.0)]);
    wire(d, &[(50.0, a + 5.0), (50.0, b + 5.0), (80.0, b + 5.0)]);
    wire(d, &[(38.0, a - 5.0), (38.0, b - 5.0), (80.0, b - 5.0)]);
    wire(d, &[(104.0, a), (150.0, a)]);
    wire(d, &[(102.0, b), (150.0, b)]);
    joint(d, (50.0, a + 5.0));
    joint(d, (38.0, a - 5.0));
    sign(d);
    for q in [(19.0, a + 5.0), (19.0, a - 5.0), (151.0, a), (151.0, b)] { d.circle(q, 1.0) }
    for (t, q) in [("A", (12.0, a + 3.5)), ("B", (12.0, a - 6.5)), (d.w("S (합)", "S (sum)"), (156.0, a - 1.5)), (d.w("C (자리올림)", "C (carry)"), (156.0, b - 1.5))] { label(d, t, q) }
    // Truth table
    let t = (196.0, 85.0);
    d.thin();
    for i in 0..=5 { d.line(&[(t.0, t.1 - i as f64 * 10.0), (t.0 + 48.0, t.1 - i as f64 * 10.0)]) }
    for i in 0..=4 { d.line(&[(t.0 + i as f64 * 12.0, t.1), (t.0 + i as f64 * 12.0, t.1 - 50.0)]) }
    d.words();
    for (r, row) in ["ABSC", "0000", "0110", "1010", "1101"].iter().enumerate() { for (c, s) in row.chars().enumerate() { d.mark(&s.to_string(), (t.0 + 6.0 + c as f64 * 12.0, t.1 - 5.0 - r as f64 * 10.0), 4.0) } }
}

// ───────────── patterns

fn rosette(d: &mut D) {
    d.layer("petals", "#8b4fd0", 0.35, "continuous");
    let n = 12;
    for i in 0..n { let k = i as f64 * 360.0 / n as f64; d.circle(at(O, 30.0, k), 30.0) }
    d.layer("leaves", "#2f8f4a", 0.35, "continuous");
    for i in 0..n { let k = i as f64 * 30.0 + 15.0; d.run(&format!("ellipse; {}; {}; {}", p(at(O, 58.0, k)), p(at(O, 72.0, k)), p(at(at(O, 58.0, k), 5.0, k + 90.0)))) }
    d.layer("rings", "#cf4336", 0.5, "continuous");
    for r in [60.0, 73.0, 76.0] { d.circle(O, r) }
    d.run("star; sides=12; ratio=0.45; 0,0; 0,20");
}
fn snowflake(d: &mut D) {
    let koch = |n: usize, r: f64| {
        let mut q: Vec<P> = [90.0, -30.0, 210.0].map(|k| at(O, r, k)).to_vec();
        for _ in 0..n {
            q = (0..q.len()).flat_map(|i| {
                let (a, b) = (q[i], q[(i + 1) % q.len()]);
                let s = ((b.0 - a.0) / 3.0, (b.1 - a.1) / 3.0);
                let (c, e) = ((a.0 + s.0, a.1 + s.1), (a.0 + 2.0 * s.0, a.1 + 2.0 * s.1));
                [a, c, (c.0 + s.0 * 0.5 - s.1 * 0.866_025_403_8, c.1 + s.1 * 0.5 + s.0 * 0.866_025_403_8), e]
            }).collect();
        }
        q
    };
    for (i, (r, color)) in [(70.0, "#1a8fc4"), (46.0, "#5560d8"), (30.0, "#8b4fd0"), (20.0, "#c9437f")].into_iter().enumerate() {
        d.layer(&format!("curve {}", i + 1), color, 0.25, "continuous");
        d.poly(&koch(4 - i, r), true);
    }
}
fn stars(d: &mut D) {
    let s = 44.0;
    for i in 0..7 {
        for j in 0..4 {
            let c = (i as f64 * s, j as f64 * s);
            d.layer("stars", "#2f6fe0", 0.5, "continuous");
            let q: Vec<P> = (0..16).map(|k| at(c, if k % 2 == 0 { s / 2.0 } else { s / 2.0 * 0.7654 }, k as f64 * 22.5)).collect();
            d.poly(&q, true);
            d.layer("rosettes", "#e08a1e", 0.35, "continuous");
            d.poly(&(0..16).map(|k| at(c, if k % 2 == 0 { s * 0.29 } else { s * 0.2 }, k as f64 * 22.5 + 22.5)).collect::<Vec<_>>(), true);
            if (i + j) % 2 == 0 { d.layer("fill", "#9cc4f0", 0.1, "continuous"); d.fill(&(0..8).map(|k| at(c, s * 0.12, k as f64 * 45.0 + 22.5)).collect::<Vec<_>>()) }
        }
    }
    d.layer("edge", "#1f2937", 0.7, "continuous");
    d.rect((-s / 2.0, -s / 2.0), (6.5 * s, 3.5 * s));
}
fn curves(d: &mut D) {
    let list = [("#cf4336", "16*sin(t)^3*2.2", "(13*cos(t)-5*cos(2*t)-2*cos(3*t)-cos(4*t))*2.2", "2*pi"), ("#2f6fe0", "38*sin(3*t)", "38*sin(4*t)", "2*pi"), ("#2f8f4a", "38*cos(5*t)*cos(t)", "38*cos(5*t)*sin(t)", "pi"), ("#8b4fd0", "27*cos(t)+11*cos(27*t/4)", "27*sin(t)-11*sin(27*t/4)", "8*pi"), ("#e08a1e", "t*cos(t)", "t*sin(t)", "12*pi"), ("#12897c", "(24+10*cos(9*t/4))*cos(t)", "(24+10*cos(9*t/4))*sin(t)", "8*pi")];
    let names = [("심장", "Heart"), ("리사주", "Lissajous"), ("장미", "Rose"), ("외굴림", "Trochoid"), ("나선", "Spiral"), ("매듭", "Knot")];
    for (i, (color, x, y, last)) in list.into_iter().enumerate() {
        let c = ((i % 3) as f64 * 100.0, -((i / 3) as f64) * 100.0);
        d.layer(names[i].1, color, 0.35, "continuous");
        d.run(&format!("plot\nx={x}\ny={y}\nfirst=0\nlast={last}\nsteps=400\n{}", p(c)));
        d.thin();
        d.rect((c.0 - 46.0, c.1 - 44.0), (c.0 + 46.0, c.1 + 44.0));
        d.words();
        d.text(d.w(names[i].0, names[i].1), (c.0 - 43.0, c.1 - 41.0), 4.0, "left", 0.0);
    }
}
fn cubes(d: &mut D) {
    let s = 18.0;
    let (u, v, w) = ((s * 0.866_025_403_8, -s / 2.0), (-s * 0.866_025_403_8, -s / 2.0), (0.0, s));
    let q = |x: f64, y: f64, z: f64| (x * u.0 + y * v.0 + z * w.0, x * u.1 + y * v.1 + z * w.1);
    let high = [[4, 3, 2, 1], [3, 3, 1, 1], [2, 1, 1, 0], [1, 1, 0, 0]];
    // From the back to the front, so that near boxes cover far ones.
    for t in 0..7 { for i in 0..4usize { let Some(j) = (t as usize).checked_sub(i).filter(|j| *j < 4) else { continue }; for z in 0..high[i][j] {
        let (x, y, z) = (i as f64, j as f64, z as f64);
        for (name, color, f) in [("top", "#bcd6f7", [q(x, y, z + 1.0), q(x + 1.0, y, z + 1.0), q(x + 1.0, y + 1.0, z + 1.0), q(x, y + 1.0, z + 1.0)]), ("left side", "#6fa3e8", [q(x, y + 1.0, z), q(x + 1.0, y + 1.0, z), q(x + 1.0, y + 1.0, z + 1.0), q(x, y + 1.0, z + 1.0)]), ("right side", "#3a74c9", [q(x + 1.0, y, z), q(x + 1.0, y + 1.0, z), q(x + 1.0, y + 1.0, z + 1.0), q(x + 1.0, y, z + 1.0)])] {
            d.layer(name, color, 0.1, "continuous");
            d.fill(&f);
            d.layer("edges", "#1f2937", 0.35, "continuous");
            d.poly(&f, true);
        }
    } } }
}

// ───────────── everyday things

fn clock(d: &mut D) {
    d.solid();
    for r in [115.0, 110.0] { d.circle(O, r) }
    for i in 0..60 {
        let k = i as f64 * 6.0;
        if i % 5 == 0 { let (a, b) = (at(O, 106.0, k), at(O, 94.0, k)); let n = at(O, 1.5, k + 90.0); d.fill(&[(a.0 + n.0, a.1 + n.1), (b.0 + n.0, b.1 + n.1), (b.0 - n.0, b.1 - n.1), (a.0 - n.0, a.1 - n.1)]) } else { d.line(&[at(O, 106.0, k), at(O, 101.0, k)]) }
    }
    d.words();
    for i in 1..=12 { d.mark(&i.to_string(), at(O, 80.0, 90.0 - 30.0 * i as f64), 14.0) }
    d.layer("hands", "#2f6fe0", 0.5, "continuous");
    for (len, w, k) in [(55.0, 4.0, 90.0 - 305.0), (85.0, 3.0, 90.0 - 60.0)] { d.poly(&[at(O, 14.0, k + 180.0), at(O, w, k + 90.0), at(O, len, k), at(O, w, k - 90.0)], true) }
    d.layer("second", "#cf4336", 0.35, "continuous");
    d.line(&[at(O, 22.0, 40.0), at(O, 92.0, 220.0)]);
    d.circle(O, 5.0);
    d.dims();
    d.dia(at(O, 115.0, 20.0), (145.0, 62.0), "");
}
fn carton(d: &mut D) {
    let (a, b, h) = (120.0, 70.0, 150.0);
    let xs = [0.0, a, a + b, 2.0 * a + b, 2.0 * (a + b)];
    d.layer("cut", "#ff0000", 0.35, "continuous");
    let flap = 60.0;
    let mut top: Vec<P> = vec![(0.0, h)];
    for i in 0..4 { let (l, r) = (xs[i], xs[i + 1]); let f = if i % 2 == 0 { flap } else { 45.0 }; top.extend([(l + 3.0, h + f), (r - 3.0, h + f), (r, h)]) }
    d.poly(&top, false);
    d.poly(&top.iter().map(|q| (q.0, h - q.1)).collect::<Vec<_>>(), false);
    d.poly(&[(0.0, h), (-18.0, h - 14.0), (-18.0, 14.0), (0.0, 0.0)], false);
    d.line(&[(xs[4], 0.0), (xs[4], h)]);
    d.layer("fold", "#0000ff", 0.25, "dashed");
    for x in &xs[..4] { d.line(&[(*x, 0.0), (*x, h)]) }
    for y in [0.0, h] { d.line(&[(0.0, y), (xs[4], y)]) }
    d.words();
    for (i, (t, e)) in [("앞", "Front"), ("옆", "Side"), ("뒤", "Back"), ("옆", "Side")].into_iter().enumerate() { d.mark(d.w(t, e), ((xs[i] + xs[i + 1]) / 2.0, h / 2.0), 10.0) }
    d.text(d.w("풀칠", "Glue"), (-7.0, h / 2.0), 6.0, "center", 90.0);
    d.dims();
    d.dh((0.0, 0.0), (a, 0.0), -76.0);
    d.dh((a, 0.0), (a + b, 0.0), -76.0);
    d.dv((xs[4], 0.0), (xs[4], h), xs[4] + 16.0);
    d.dv((xs[2], h), (xs[2] + 3.0, h + flap), xs[4] + 16.0);
}
fn court(d: &mut D) {
    d.layer("lines", "#1f2937", 0.5, "continuous");
    d.rect(O, (28.0, 15.0));
    d.line(&[(14.0, 0.0), (14.0, 15.0)]);
    d.circle((14.0, 7.5), 1.8);
    for s in [1.0, -1.0] {
        let x = |v: f64| if s > 0.0 { v } else { 28.0 - v };
        let turn = |k: f64| if s > 0.0 { k } else { 180.0 - k };
        let arc = |d: &mut D, c: P, r: f64, a: f64, b: f64| if s > 0.0 { d.arc(c, r, a, b) } else { d.arc(c, r, turn(b), turn(a)) };
        d.layer("lines", "#1f2937", 0.5, "continuous");
        d.poly(&[(x(0.0), 5.05), (x(5.8), 5.05), (x(5.8), 9.95), (x(0.0), 9.95)], false);
        arc(d, (x(5.8), 7.5), 1.8, -90.0, 90.0);
        arc(d, (x(1.575), 7.5), 1.25, -90.0, 90.0);
        let k = (6.6f64 / 6.75).asin().to_degrees();
        let e = 1.575 + 6.75 * k.to_radians().cos();
        arc(d, (x(1.575), 7.5), 6.75, -k, k);
        for y in [0.9, 14.1] { d.line(&[(x(0.0), y), (x(e), y)]) }
        d.layer("basket", "#cf4336", 0.35, "continuous");
        d.circle((x(1.575), 7.5), 0.225);
        d.line(&[(x(1.2), 6.6), (x(1.2), 8.4)]);
    }
    d.dims();
    d.dh(O, (28.0, 0.0), -2.0);
    d.dv((28.0, 0.0), (28.0, 15.0), 30.0);
    d.dh((14.0, 15.0), (28.0, 15.0), 16.6);
}
fn chair(d: &mut D) {
    d.style(5.0, json!({ "decimals": 0 }));
    d.solid();
    // Front
    for x in [0.0, 410.0] { d.rect((x, 0.0), (x + 40.0, 430.0)) }
    d.rect((-10.0, 430.0), (460.0, 455.0));
    d.rect((40.0, 370.0), (410.0, 430.0));
    for x in [0.0, 410.0] { d.rect((x, 455.0), (x + 40.0, 860.0)) }
    for y in [560.0, 680.0, 800.0] { d.rect((40.0, y), (410.0, y + 45.0)) }
    d.rect((40.0, 180.0), (410.0, 210.0));
    // Side
    let s = 640.0;
    d.rect((s, 0.0), (s + 40.0, 430.0));
    d.poly(&[(s + 380.0, 0.0), (s + 420.0, 0.0), (s + 420.0, 455.0), (s + 480.0, 860.0), (s + 440.0, 860.0), (s + 380.0, 455.0)], true);
    d.rect((s - 20.0, 430.0), (s + 380.0, 455.0));
    d.rect((s + 40.0, 370.0), (s + 380.0, 430.0));
    d.rect((s + 40.0, 180.0), (s + 380.0, 210.0));
    d.filled();
    d.hatch((225.0, 442.0), "ansi31", 6.0);
    d.hatch((s + 150.0, 442.0), "ansi31", 6.0);
    d.dims();
    d.dh((0.0, 0.0), (450.0, 0.0), -70.0);
    d.dh((s, 0.0), (s + 420.0, 0.0), -70.0);
    d.dv((0.0, 0.0), (-10.0, 455.0), -90.0);
    d.dv((0.0, 0.0), (0.0, 860.0), -160.0);
}
fn boards(d: &mut D) {
    d.solid();
    // Eight by eight
    let s = 40.0;
    d.rect(O, (8.0 * s, 8.0 * s));
    d.rect((-14.0, -14.0), (8.0 * s + 14.0, 8.0 * s + 14.0));
    for i in 0..8 { for j in 0..8 { if (i + j) % 2 == 0 { d.layer("dark", "#b98a5a", 0.1, "continuous"); let (x, y) = (i as f64 * s, j as f64 * s); d.fill(&[(x, y), (x + s, y), (x + s, y + s), (x, y + s)]) } } }
    d.words();
    for i in 0..8 { d.mark(&((b'A' + i as u8) as char).to_string(), ((i as f64 + 0.5) * s, -7.0), 7.0); d.mark(&(i + 1).to_string(), (-7.0, (i as f64 + 0.5) * s), 7.0) }
    // Nine by ten lines with two palaces
    let (x, a) = (380.0, 34.0);
    d.solid();
    d.rect((x - 16.0, -16.0), (x + 8.0 * a + 16.0, 9.0 * a + 16.0));
    d.layer("grid", "#1f2937", 0.25, "continuous");
    for i in 0..9 { let q = x + i as f64 * a; d.line(&[(q, 0.0), (q, 9.0 * a)]) }
    for j in 0..10 { let y = j as f64 * a; d.line(&[(x, y), (x + 8.0 * a, y)]) }
    for y in [0.0, 7.0 * a] { d.line(&[(x + 3.0 * a, y), (x + 5.0 * a, y + 2.0 * a)]); d.line(&[(x + 5.0 * a, y), (x + 3.0 * a, y + 2.0 * a)]) }
    d.dims();
    d.dh((0.0, 0.0), (8.0 * s, 0.0), -34.0);
    d.dh((x, 0.0), (x + 8.0 * a, 0.0), -34.0);
}

// ───────────── the library of parts

/// Strokes in short: L lines, G closed polygon, R rectangle, C circle, A arc (from, to), F filled,
/// E ellipse (half axes), T text (height). A part is placed by its origin.
fn part(d: &mut D, what: &str) -> Result<()> {
    for stroke in what.split('/').map(str::trim).filter(|s| !s.is_empty()) {
        let (kind, rest) = stroke.split_at(1);
        let mut words = rest.split_whitespace();
        if kind == "T" {
            let (q, h) = (words.next().unwrap_or(""), words.next().unwrap_or("3"));
            let t = words.collect::<Vec<_>>().join(" ");
            let (x, y) = q.split_once(',').ok_or(anyhow!("{stroke}"))?;
            d.mark(&t, (x.parse()?, y.parse()?), h.parse()?);
            continue;
        }
        let n: Vec<f64> = rest.split([' ', ',']).filter(|s| !s.is_empty()).map(|s| s.parse::<f64>().map_err(|_| anyhow!("{stroke}"))).collect::<Result<_>>()?;
        let pts: Vec<P> = n.chunks(2).filter(|c| c.len() == 2).map(|c| (c[0], c[1])).collect();
        match kind {
            "L" => d.line(&pts),
            "G" => d.poly(&pts, true),
            "F" => d.fill(&pts),
            "R" => d.rect(pts[0], pts[1]),
            "C" => d.circle(pts[0], n[2]),
            "A" => d.arc(pts[0], n[2], n[3], n[4]),
            "E" => { let (c, a, b) = (pts[0], n[2], n[3]); let (q, r) = if a >= b { ((c.0 + a, c.1), (c.0, c.1 + b)) } else { ((c.0, c.1 + b), (c.0 + a, c.1)) }; d.run(&format!("ellipse; {}; {}; {}", p(c), p(q), p(r))) }
            _ => bail!("{stroke}"),
        }
    }
    Ok(())
}
type Part = (&'static str, &'static str, &'static str, &'static str);
const PARTS: &[(&str, &str, &[Part])] = &[
    ("전기 기호", "Electric symbols", &[
        ("resistor", "저항", "Resistor", "L 0,0 5,0/R 5,-2.5 20,2.5/L 20,0 25,0"),
        ("capacitor", "콘덴서", "Capacitor", "L 0,0 11,0/L 11,-5 11,5/L 14,-5 14,5/L 14,0 25,0"),
        ("coil", "코일", "Coil", "L 0,0 4.5,0/A 6.5,0 2 0 180/A 10.5,0 2 0 180/A 14.5,0 2 0 180/A 18.5,0 2 0 180/L 20.5,0 25,0"),
        ("diode", "다이오드", "Diode", "L 0,0 25,0/G 9,-4 9,4 16,0/L 16,-4 16,4"),
        ("led", "발광 다이오드", "LED", "L 0,0 25,0/G 9,-4 9,4 16,0/L 16,-4 16,4/L 13,6 17,10/L 17,10 15.2,9.6/L 17,10 16.6,8.2/L 17,5 21,9/L 21,9 19.2,8.6/L 21,9 20.6,7.2"),
        ("transistor", "트랜지스터", "Transistor", "C 10,0 8/L 0,0 7,0/L 7,-5 7,5/L 7,2 14,7 14,12/L 7,-2 14,-7 14,-12/F 14,-7 11.2,-6.3 12.6,-4.4"),
        ("battery", "전지", "Battery", "L 0,0 10,0/L 10,-6 10,6/L 13,-3 13,3/L 13,0 25,0/T 7,8 4 +"),
        ("switch", "스위치", "Switch", "L 0,0 6,0/C 7,0 1/L 7.8,0.6 18,6/C 18,0 1/L 19,0 25,0"),
        ("ground", "접지", "Earth", "L 0,0 0,-6/L -6,-6 6,-6/L -4,-8 4,-8/L -2,-10 2,-10"),
        ("lamp", "전등", "Lamp", "C 0,0 5/L -3.5355,-3.5355 3.5355,3.5355/L -3.5355,3.5355 3.5355,-3.5355"),
        ("motor", "전동기", "Motor", "C 0,0 8/T 0,0 7 M/L 0,8 0,14"),
        ("fuse", "퓨즈", "Fuse", "L 0,0 25,0/R 5,-2.5 20,2.5"),
    ]),
    ("창호 (mm)", "Doors and windows (mm)", &[
        ("door900", "여닫이문 900", "Door 900", "L 0,0 0,900/A 0,0 900 0 90/R -100,-100 0,100/R 900,-100 1000,100"),
        ("door2", "양여닫이문 1800", "Double door 1800", "L 0,0 0,900/A 0,0 900 0 90/L 1800,0 1800,900/A 1800,0 900 90 180/R -100,-100 0,100/R 1800,-100 1900,100"),
        ("slider", "미닫이문 1800", "Sliding door 1800", "R 0,0 950,40/R 850,-40 1800,0/L 0,-100 0,100/L 1800,-100 1800,100"),
        ("folding", "접이문 1200", "Folding door 1200", "L 0,0 300,300 600,0/L 1200,0 900,300 600,0/L 0,-100 0,100/L 1200,-100 1200,100"),
        ("window1500", "창 1500", "Window 1500", "R 0,-100 1500,100/L 0,-20 1500,-20/L 0,20 1500,20/L 750,-20 750,20"),
        ("window900", "창 900", "Window 900", "R 0,-100 900,100/L 0,0 900,0"),
        ("bay", "내민창", "Bay window", "L 0,0 400,-500 1600,-500 2000,0/L 0,-150 330,-560 1670,-560 2000,-150"),
        ("revolving", "회전문", "Revolving door", "A 0,0 1000 30 150/A 0,0 1000 210 330/L -707,-707 707,707/L -707,707 707,-707/C 0,0 60"),
    ]),
    ("가구와 위생 기구 (mm)", "Furniture and bathroom (mm)", &[
        ("bed1", "침대 1인", "Single bed", "R 0,0 1000,2000/R 150,1650 850,1920/L 0,1500 1000,1500/L 0,1500 300,1200 1000,1500"),
        ("bed2", "침대 2인", "Double bed", "R 0,0 1600,2000/R 120,1650 750,1920/R 850,1650 1480,1920/L 0,1500 1600,1500/L 0,1500 400,1150 1600,1500"),
        ("sofa", "소파", "Sofa", "R 0,0 2100,850/R 180,0 1920,620/L 760,0 760,620/L 1340,0 1340,620"),
        ("table4", "식탁 4인", "Table for 4", "R 0,0 1200,800/R 150,-420 550,-40/R 650,-420 1050,-40/R 150,840 550,1220/R 650,840 1050,1220"),
        ("round", "둥근 탁자", "Round table", "C 0,0 550/C 0,820 210/C 0,-820 210/C 820,0 210/C -820,0 210"),
        ("desk", "책상과 의자", "Desk and chair", "R 0,0 1400,700/C 700,-330 260/A 700,-330 320 200 340/R 1000,80 1350,620"),
        ("wardrobe", "옷장", "Wardrobe", "R 0,0 1800,600/L 0,300 1800,300/L 300,120 360,480/L 700,120 640,480/L 1100,120 1160,480/L 1500,120 1440,480"),
        ("toilet", "변기", "Toilet", "R -200,0 200,200/E 0,430 190,250/E 0,440 130,180"),
        ("basin", "세면대", "Wash basin", "R -300,0 300,480/E 0,230 230,170/C 0,230 25/C 0,430 25"),
        ("bath", "욕조", "Bath tub", "R 0,0 1700,750/A 320,375 280 90 270/A 1380,375 280 270 90/L 320,655 1380,655/L 320,95 1380,95/C 260,375 30"),
        ("shower", "샤워", "Shower", "R 0,0 900,900/L 0,0 900,900/L 0,900 900,0/C 450,450 50"),
        ("sink", "싱크대", "Kitchen sink", "R 0,0 1200,600/R 60,80 560,520/C 310,300 40/L 640,120 1140,120/L 640,240 1140,240/L 640,360 1140,360/L 640,480 1140,480"),
    ]),
    ("기계 요소 (mm)", "Machine elements (mm)", &[
        ("m8head", "볼트 머리 M8", "Bolt head M8", "G 7.506,0 3.753,6.5 -3.753,6.5 -7.506,0 -3.753,-6.5 3.753,-6.5/C 0,0 6"),
        ("m8nut", "너트 M8", "Nut M8", "G 7.506,0 3.753,6.5 -3.753,6.5 -7.506,0 -3.753,-6.5 3.753,-6.5/C 0,0 3.4/A 0,0 4 100 10"),
        ("m8side", "볼트 M8 × 40", "Bolt M8 × 40", "R -5.3,-7.506 0,7.506/L -5.3,3.753 0,3.753/L -5.3,-3.753 0,-3.753/L 0,4 39,4 40,3 40,-3 39,-4 0,-4/L 18,4 18,-4/L 18,3.4 39.4,3.4/L 18,-3.4 39.4,-3.4"),
        ("washer", "와셔 M8", "Washer M8", "C 0,0 8/C 0,0 4.2"),
        ("socket", "렌치 볼트 머리 M8", "Socket head M8", "C 0,0 6.5/G 3.464,0 1.732,3 -1.732,3 -3.464,0 -1.732,-3 1.732,-3"),
        ("bearing", "볼 베어링 단면", "Ball bearing, section", "R 0,0 15,42/R 0,10 15,17/R 0,35 15,42/R 0,0 15,10/C 7.5,26 6/L 0,20 3,20/L 12,20 15,20/L 0,32 3,32/L 12,32 15,32"),
        ("keyway", "축의 키 홈", "Keyway", "A 0,0 12 109.471 70.529/L -4,11.3137 -4,7 4,7 4,11.3137"),
        ("spring", "압축 스프링", "Compression spring", "L 0,0 20,0 0,4 20,8 0,12 20,16 0,20 20,24 0,28 20,32 0,36 20,36"),
        ("weldv", "용접 기호 V", "Weld symbol V", "L 0,0 12,12 40,12/L 22,17 26,12 30,17/F 0,0 1.2,3.2 3.2,1.2"),
        ("rough", "표면 거칠기", "Surface finish", "L -4,7 0,0 8,14 24,14/L -4,7 4,7/T 14,11 3.5 Ra"),
    ]),
    ("표시와 나침반", "Signs", &[
        ("north", "북쪽", "North", "C 0,0 10/F 0,9 4,-7 0,-4/G 0,9 -4,-7 0,-4/T 0,14 5 N"),
        ("arrow", "화살표", "Arrow", "F 0,0 -5,1.6 -5,-1.6/L -5,0 -20,0"),
        ("section", "단면 표시", "Section mark", "C 0,0 6/L -6,0 6,0/F 6,0 0,-6 0,-9 9,0/T 0,2.6 4 A"),
        ("levelmark", "높이 표시", "Level mark", "G 0,0 -3,5 3,5/L -3,5 18,5/L -8,0 8,0"),
        ("axisbubble", "축 번호", "Grid bubble", "C 0,0 5/T 0,0 5 1/L 0,-5 0,-20"),
        ("breakline", "파단선", "Break line", "L -20,0 -3,0 -1.5,6 1.5,-6 3,0 20,0"),
        ("tree", "나무 (위에서)", "Tree from above", "C 0,0 10/C 0,0 1/L 0,2 0,9/L 1.7,-1 7.8,-4.5/L -1.7,-1 -7.8,-4.5/L 1.8,0.9 5,7/L -1.8,0.9 -5,7/L 0,-2 0,-9"),
        ("car", "승용차 (위에서)", "Car from above", "R 0,0 45,18/R 12,2 33,16/L 12,2 9,3.5 9,14.5 12,16/L 33,2 37,3.5 37,14.5 33,16"),
    ]),
];

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn five_in_every_row() {
        let mut n = std::collections::BTreeMap::new();
        ALL.iter().for_each(|s| *n.entry(s.1).or_insert(0) += 1);
        assert!(n.values().all(|v| v % 5 == 0), "{n:?}");
    }
}
