//! Makes whole buildings from a scheme: a few wings with a use, a size and a place. The scheme is
//! what the examples are written in and what an AI is asked for; the result is an ordinary model.
use crate::geom::*;
use crate::model::*;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default)]
pub struct Scheme {
    pub name: String,
    /// Storey height in mm.
    pub storey: f64,
    pub wings: Vec<Wing>,
    /// Trees, paths, parking around the building.
    pub garden: bool,
    /// Ducts, pipes and trays.
    pub services: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default)]
pub struct Wing {
    #[serde(rename = "use")]
    pub usage: String,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub d: f64,
    /// Degrees, about the corner (x, y).
    pub rot: f64,
    /// The first storey: 0 = ground, -1 = basement.
    pub from: i32,
    pub floors: u32,
    pub facade: String,
    pub roof: String,
    pub wall: String,
}

impl Default for Scheme {
    fn default() -> Scheme {
        Scheme { name: String::new(), storey: 3600.0, wings: vec![], garden: true, services: true }
    }
}
impl Default for Wing {
    fn default() -> Wing {
        Wing { usage: "office".into(), x: 0., y: 0., w: 24000., d: 15000., rot: 0., from: 0, floors: 1, facade: "window".into(), roof: "flat".into(), wall: "white".into() }
    }
}

pub const FACADES: &[&str] = &["window", "tall", "glass", "fin", "blank"];
pub const ROOFS: &[&str] = &["flat", "gable", "hip", "shed", "green", "none"];
pub const WALLS: &[&str] = &["brick", "stone", "wood", "white"];

/// A use: id, Korean, corridor width (0 = one hall), wanted room width, room kinds in turn.
/// The first list is the ground floor's, the second the other floors'.
type Usage = (&'static str, &'static str, f64, f64, &'static [&'static str], &'static [&'static str]);
pub const USES: &[Usage] = &[
    ("house", "주택", 1300., 4200., &["living", "kitchen", "dining", "study", "bath"], &["master", "bedroom", "bath", "study", "bedroom"]),
    ("apartment", "공동주택", 1800., 4500., &["living", "bedroom", "kitchen", "bath"], &["living", "bedroom", "kitchen", "master", "bath"]),
    ("hotel", "호텔", 1900., 4200., &["lounge", "cafe", "reception", "meeting"], &["guest"]),
    ("office", "업무", 2100., 7200., &["reception", "meeting", "cafe", "office"], &["office", "office", "meeting", "manager"]),
    ("school", "교육", 2700., 8400., &["class", "class", "staff", "lab"], &["class", "class", "library", "class"]),
    ("hospital", "의료", 2700., 6000., &["reception", "exam", "imaging", "exam"], &["ward", "ward", "nurse", "ward"]),
    ("lab", "연구", 2400., 7200., &["lab", "meeting", "office"], &["lab", "lab", "office"]),
    ("shop", "상업", 3600., 9000., &["shop", "cafe", "shop"], &["shop", "shop", "cafe"]),
    ("library", "도서관 홀", 0., 0., &["library"], &["library"]),
    ("hall", "공연·집회 홀", 0., 0., &["audience"], &["audience"]),
    ("gym", "체육관", 0., 0., &["sport"], &["sport"]),
    ("gallery", "전시", 0., 0., &["gallery"], &["gallery"]),
    ("factory", "공장", 0., 0., &["storage"], &["storage"]),
    ("parking", "주차장", 0., 0., &["parking"], &["parking"]),
    ("plant", "기계실", 0., 0., &["plant"], &["plant"]),
    ("lobby", "로비·연결부", 0., 0., &["lounge"], &["lounge"]),
];

/// Rooms: kind, Korean, floor type, furniture. A piece is `asset x y turn` in fractions of the
/// room (y: 0 at the corridor, 1 at the façade) or `asset*dx,dy turn`, repeated on a grid in mm.
const ROOMS: &[(&str, &str, &str, &str)] = &[
    ("living", "거실", "f-wood", "rug .5 .5 0;sofa3 .5 .22 180;coffee .5 .48 0;tvstand .5 .93 0;tv .5 .93 0;floorlamp .1 .15 0;plant .9 .9 0;pendant .5 .5 0"),
    ("kitchen", "주방", "f-tile", "fridge .16 .9 0;counter .5 .92 0;sink .82 .92 0;island .5 .5 0;stool .35 .32 0;stool .65 .32 0;pendant .5 .5 0"),
    ("dining", "식당", "f-wood", "table6 .5 .5 0;chair .35 .36 180;chair .65 .36 180;chair .35 .64 0;chair .65 .64 0;pendant .5 .5 0;plant .1 .9 0"),
    ("study", "서재", "f-wood", "desk .5 .85 180;taskchair .5 .68 180;bookcase .15 .1 180;bookcase .85 .1 180;armchair .8 .45 90;floorlamp .15 .5 0"),
    ("bath", "욕실", "f-tile", "toilet .15 .85 0;basin .45 .9 0;shower .82 .85 0;tub .5 .4 0"),
    ("master", "안방", "f-wood", "bed-king .5 .55 90;nightstand .85 .2 90;dresser .1 .5 90;wardrobe .3 .08 180;armchair .15 .88 0;pendant .4 .5 0"),
    ("bedroom", "침실", "f-wood", "bed-single .75 .7 0;desk .25 .9 180;taskchair .25 .72 180;wardrobe .3 .08 180;pendant .5 .5 0"),
    ("guest", "객실", "f-carpet", "bed-double .55 .6 90;nightstand .85 .35 90;tv .06 .6 270;desk .2 .93 180;armchair .75 .9 0;wardrobe .7 .08 180;picture .5 .02 180"),
    ("lounge", "라운지", "f-tile", "sofa2*6500,5200 0;plant .06 .9 0;plant .94 .9 0;pendant*5000,5000 0"),
    ("cafe", "카페", "f-tile", "checkout .3 .1 180;fridge .85 .1 180;table-round*2600,2600 0;pendant*3200,3200 0"),
    ("reception", "안내", "f-tile", "reception .5 .3 0;taskchair .5 .15 180;sofa2 .25 .85 180;sofa2 .75 .85 180;plant .06 .9 0;panel*2400,2400 0"),
    ("meeting", "회의실", "f-carpet", "meeting .5 .5 0;taskchair .3 .3 180;taskchair .5 .3 180;taskchair .7 .3 180;taskchair .3 .7 0;taskchair .5 .7 0;taskchair .7 .7 0;linear*2400,1800 0"),
    ("office", "사무실", "f-carpet", "desk*2100,2300 0;monitor*2100,2300 0;cabinet .1 .06 180;panel*2400,2400 0;diffuser*3600,3600 0;sprinkler*3000,3000 0"),
    ("manager", "임원실", "f-carpet", "desk .5 .75 180;taskchair .5 .9 0;sofa2 .3 .15 180;bookcase .85 .08 180;plant .9 .9 0;panel*2400,2400 0"),
    ("class", "교실", "f-wood", "board .5 .03 180;lectern .2 .16 180;schooldesk*1500,1400 0;linear*2400,2400 0"),
    ("staff", "교무실", "f-carpet", "desk*2100,2300 0;monitor*2100,2300 0;cabinet .12 .06 180;linear*2400,2400 0"),
    ("lab", "실험실", "f-tile", "island*3200,2600 0;sink .15 .93 0;oven .85 .93 0;cabinet .12 .07 180;panel*2400,2400 0;sprinkler*3000,3000 0"),
    ("exam", "진찰실", "f-tile", "desk .28 .75 180;taskchair .28 .55 0;monitor .28 .75 180;exam .82 .5 0;basin .3 .07 180;panel*2400,2400 0"),
    ("imaging", "영상의학실", "f-tile", "scanner .55 .6 0;cabinet .15 .08 180;panel*2400,2400 0"),
    ("ward", "병실", "f-tile", "hospitalbed*2600,3400 0;basin .15 .07 180;armchair .88 .1 180;panel*2400,2400 0;sprinkler*3000,3000 0"),
    ("nurse", "간호 스테이션", "f-tile", "reception .5 .25 0;taskchair .35 .45 0;taskchair .65 .45 0;cabinet .2 .92 0;cabinet .75 .92 0;panel*2400,2400 0"),
    ("shop", "매장", "f-tile", "display*2600,1900 0;checkout .5 .08 180;linear*2400,1900 0;sprinkler*3000,3000 0"),
    ("library", "열람실", "f-wood", "stack*3200,2700 0;linear*3200,2700 0;sprinkler*4000,4000 0"),
    ("audience", "객석", "f-carpet", "chair*750,1150 0;linear*4000,4000 0;sprinkler*4000,4000 0"),
    ("sport", "경기장", "f-wood", "bench .2 .04 180;bench .5 .04 180;bench .8 .04 180;linear*4500,4500 0"),
    ("gallery", "전시실", "f-wood", "bench*7000,6000 0;picture .2 .985 0;picture .5 .985 0;picture .8 .985 0;linear*3000,3000 0"),
    ("storage", "작업장", "f-conc", "rack*5200,4200 0;linear*5000,5000 0;sprinkler*4000,4000 0"),
    ("parking", "주차장", "f-conc", "car*2600,9000 0;linear*5200,5000 0;sprinkler*4000,4000 0"),
    ("plant", "기계실", "f-conc", "ahu .25 .3 0;chiller .7 .3 0;boiler .15 .8 0;boiler .3 .8 0;eps .8 .95 0;linear*3000,3000 0"),
];

/// The names of rooms in English, for a building that an English reader opens.
const ENGLISH: &[(&str, &str)] = &[
    ("거실", "Living room"), ("주방", "Kitchen"), ("식당", "Dining room"), ("서재", "Study"), ("욕실", "Bathroom"), ("안방", "Main bedroom"), ("침실", "Bedroom"),
    ("객실", "Guest room"), ("라운지", "Lounge"), ("카페", "Cafe"), ("안내", "Reception"), ("회의실", "Meeting room"), ("사무실", "Office"), ("임원실", "Manager's office"),
    ("교실", "Classroom"), ("교무실", "Staff room"), ("실험실", "Laboratory"), ("진찰실", "Consulting room"), ("영상의학실", "Imaging room"), ("병실", "Ward"),
    ("간호 스테이션", "Nurse station"), ("매장", "Shop"), ("열람실", "Reading room"), ("객석", "Auditorium"), ("경기장", "Sports hall"), ("전시실", "Gallery"),
    ("작업장", "Workshop"), ("주차장", "Parking"), ("기계실", "Plant room"), ("계단실", "Stairs"), ("복도", "Corridor"), ("승강로", "Lift shaft"),
    ("샤프트", "Duct shaft"), ("화장실", "Toilets"), ("실", "Room"),
];
/// Rooms with one of our own Korean names (a number may follow) get the English one.
pub fn in_english(d: &mut Doc) {
    for e in d.elems.values_mut().filter(|e| e.cat == "room") {
        let Some(name) = e.p.get("name").and_then(|v| v.as_str()) else { continue };
        let (word, number) = match name.rsplit_once(' ') {
            Some((w, n)) if n.parse::<u32>().is_ok() => (w, format!(" {n}")),
            _ => (name, String::new()),
        };
        if let Some((_, en)) = ENGLISH.iter().find(|r| r.0 == word) {
            e.p.insert("name".into(), format!("{en}{number}").into());
        }
    }
}

/// Puts limits on a scheme made by hand or by an AI, so that every one of them can be built.
pub fn tidy(s: &mut Scheme) -> Result<(), String> {
    let fit = |v: f64, lo: f64, hi: f64, or: f64| if v.is_finite() { v.clamp(lo, hi) } else { or };
    if s.wings.is_empty() {
        return Err("a scheme needs at least one wing".into());
    }
    s.wings.truncate(12);
    s.storey = fit(s.storey, 2800., 6000., 3600.);
    for w in &mut s.wings {
        let Some(u) = USES.iter().find(|u| u.0 == w.usage) else { return Err(format!("unknown use: {}", w.usage)) };
        let least = if u.2 > 0. { u.2 + 7600. } else { 4000. };
        w.w = fit(w.w, if u.2 > 0. { 12000. } else { 4000. }, 120_000., 24000.);
        w.d = fit(w.d, least, 60_000., 15000.);
        w.x = fit(w.x, -500_000., 500_000., 0.);
        w.y = fit(w.y, -500_000., 500_000., 0.);
        w.rot = fit(w.rot, -360., 360., 0.);
        w.from = w.from.clamp(-4, 40);
        w.floors = w.floors.clamp(1, 40);
        for (v, known) in [(&mut w.facade, FACADES), (&mut w.roof, ROOFS), (&mut w.wall, WALLS)] {
            if !known.contains(&v.as_str()) {
                *v = known[0].into();
            }
        }
    }
    Ok(())
}

struct Maker {
    d: Doc,
    o: P2,
    rot: f64,
    level: Id,
}

impl Maker {
    fn at(&self, x: f64, y: f64) -> P2 {
        self.o + p2(x, y).rotated(self.rot.to_radians())
    }
    fn put(&mut self, cat: &str, ty: &str, path: &[(f64, f64)], p: Value) -> Id {
        let path = path.iter().map(|q| self.at(q.0, q.1)).collect();
        self.d.add(Elem { cat: cat.into(), ty: ty.into(), level: self.level, path, p: p.as_object().cloned().unwrap_or_default(), ..Default::default() })
    }
    fn area(&mut self, cat: &str, ty: &str, r: [f64; 4], holes: &[[f64; 4]], p: Value) -> Id {
        let ring = |r: [f64; 4]| [(r[0], r[1]), (r[2], r[1]), (r[2], r[3]), (r[0], r[3])];
        let id = self.put(cat, ty, &ring(r), p);
        let holes = holes.iter().map(|h| ring(*h).iter().map(|q| self.at(q.0, q.1)).collect()).collect();
        self.d.elems.get_mut(&id).unwrap().holes = holes;
        id
    }
    fn hosted(&mut self, wall: Id, cat: &str, ty: &str, at: f64, p: Value) {
        let mut e = Elem { cat: cat.into(), ty: ty.into(), level: self.level, host: Some(wall), p: p.as_object().cloned().unwrap_or_default(), ..Default::default() };
        e.p.insert("at".into(), at.round().into());
        self.d.add(e);
    }
    fn asset(&mut self, id: &str, x: f64, y: f64, turn: f64, extra: Value) {
        let mut p = extra;
        p["rot"] = (turn + self.rot).rem_euclid(360.).into();
        self.put("asset", id, &[(x, y)], p);
    }

    /// Furniture of a room r = [x0, y0, x1, y1]; `up`: the façade is on the high-y side.
    fn furnish(&mut self, kit: &str, r: [f64; 4], up: bool, ceiling: f64) {
        let pad = 180.;
        let (w, d) = (r[2] - r[0] - pad * 2., r[3] - r[1] - pad * 2.);
        for piece in kit.split(';').filter(|p| !p.is_empty()) {
            let f: Vec<&str> = piece.split_whitespace().collect();
            let num = |s: &str| s.parse::<f64>().unwrap_or(0.);
            let (name, grid) = f[0].split_once('*').map_or((f[0], None), |(n, g)| (n, g.split_once(',')));
            let Some(a) = crate::assets::find(name) else { continue };
            // Things that hang reach to the ceiling of this room.
            let p = match name {
                "panel" | "linear" | "diffuser" | "sprinkler" | "pendant" => json!({ "offset": (ceiling - a.size[2]).round() }),
                _ => json!({}),
            };
            let turn = num(f[f.len() - 1]);
            let (sx, sy) = if (turn / 90.) as i32 % 2 == 0 { (a.size[0], a.size[1]) } else { (a.size[1], a.size[0]) };
            if sx > w || sy > d {
                continue;
            }
            let mut place = |x: f64, y: f64| {
                // Kept inside the room, whatever its size.
                let x = x.clamp(sx / 2., w - sx / 2.);
                let y = y.clamp(sy / 2., d - sy / 2.);
                let (px, py, t) = if up { (r[0] + pad + x, r[1] + pad + y, turn) } else { (r[2] - pad - x, r[3] - pad - y, turn + 180.) };
                self.asset(name, px, py, t, p.clone());
            };
            match grid {
                None => place(num(f[1]) * w, num(f[2]) * d),
                Some((gx, gy)) => {
                    let (gx, gy) = (num(gx), num(gy));
                    let edge = if a.group == "light" || a.group == "equip" { 0. } else { 900. };
                    let nx = ((w - sx) / gx).floor().min(24.) as usize + 1;
                    let ny = ((d - edge * 1.6 - sy) / gy).floor().clamp(0., 16.) as usize + 1;
                    for i in 0..nx {
                        for j in 0..ny {
                            place(w / 2. + (i as f64 - (nx as f64 - 1.) / 2.) * gx, (d + edge * 0.6) / 2. + (j as f64 - (ny as f64 - 1.) / 2.) * gy);
                        }
                    }
                }
            }
        }
    }
}

/// Splits a length into rooms of about the wanted width.
fn split(from: f64, to: f64, want: f64) -> Vec<(f64, f64)> {
    let l = to - from;
    if l < 2000. {
        return vec![];
    }
    let n = (l / want).round().max(1.) as usize;
    (0..n).map(|i| (from + l * i as f64 / n as f64, from + l * (i + 1) as f64 / n as f64)).collect()
}

pub fn build(scheme: &Scheme) -> Result<Doc, String> {
    let mut s = scheme.clone();
    tidy(&mut s)?;
    let mut d = Doc { name: s.name.clone(), ..Default::default() };
    d.levels.clear();
    let low = s.wings.iter().map(|w| w.from).min().unwrap_or(0).min(0);
    let high = s.wings.iter().map(|w| w.from + w.floors as i32).max().unwrap_or(1).max(1);
    // One level more than storeys: the roofs stand on it.
    for k in low..=high {
        let name = if k < 0 { format!("B{}", -k) } else if k == high { "RF".into() } else { format!("{}F", k + 1) };
        let id = d.fresh();
        d.levels.push(Level { id, name, z: k as f64 * s.storey });
    }
    let ids: Vec<Id> = d.levels.iter().map(|l| l.id).collect();
    let mut m = Maker { d, o: p2(0., 0.), rot: 0., level: 0 };
    for (i, w) in s.wings.iter().enumerate() {
        wing(&mut m, &s, w, i, |k| ids[(k - low) as usize]);
    }
    m.level = ids[-low as usize];
    m.o = p2(0., 0.);
    m.rot = 0.;
    if s.garden {
        garden(&mut m, &s);
    }
    m.d.info.insert("scheme".into(), serde_json::to_value(&s).unwrap_or_default());
    Ok(m.d)
}

fn wing(m: &mut Maker, s: &Scheme, w: &Wing, index: usize, level: impl Fn(i32) -> Id) {
    let u = USES.iter().find(|u| u.0 == w.usage).expect("tidied");
    let (h, slab, corridor) = (s.storey, 200., u.2);
    (m.o, m.rot) = (p2(w.x, w.y), w.rot);
    let (lx, ly) = (w.w, w.d);
    // The corridor lies in the middle, the core on the north side of it.
    let (c0, c1) = ((ly - corridor) / 2., (ly + corridor) / 2.);
    let house = u.0 == "house";
    let core_w = if corridor == 0. { 0. } else if house { 3000. } else { 9000_f64.min(lx - 3000.) };
    let core = (((lx - core_w) / 2. / 100.).round() * 100., core_w);
    let second = corridor > 0. && lx > 42000.;
    let stair_len = {
        let n = (h / 175.).ceil().max(2.);
        (n / 2.).ceil() * 280. + 1200.
    };
    let fits = corridor > 0. && ly - c1 > stair_len + 300.;
    // Bays of the frame.
    let nx = (lx / 7800.).ceil().max(1.) as usize;
    let xs: Vec<f64> = (0..=nx).map(|i| lx * i as f64 / nx as f64).collect();
    let ys: Vec<f64> = if corridor > 0. { vec![0., c0, c1, ly] } else if ly > 26000. && w.usage == "parking" { vec![0., ly / 3., ly * 2. / 3., ly] } else { vec![0., ly] };
    for (i, x) in xs.iter().enumerate() {
        let (a, b) = (m.at(*x, -2500.), m.at(*x, ly + 2500.));
        let id = m.d.fresh();
        m.d.grids.push(Grid { id, name: format!("{}{}", (b'A' + index as u8) as char, i + 1), a, b });
    }
    let ext = match w.wall.as_str() { "brick" => "w-ext", "stone" => "w-ext-stone", "wood" => "w-ext-wood", _ => "w-ext-white" };
    let clear = h - slab;
    let ceiling = if corridor > 0. { (clear - 750.).clamp(2300., 3000.) } else { clear - 900. };
    let floors = w.floors as i32;
    for k in w.from..w.from + floors {
        m.level = level(k);
        let below = k < 0;
        let ground = k == 0;
        let first = k == w.from;
        // Shafts through the floors: the stairs and the lift.
        let mut shafts = vec![];
        if fits && !first {
            shafts.push([core.0 + 150., c1 + 150., core.0 + 2850., c1 + 150. + stair_len]);
            if !house {
                shafts.push([core.0 + 3200., c1 + 200., core.0 + 5200., c1 + 2200.]);
            }
            if second {
                shafts.push([lx - 2850., c1 + 150., lx - 150., c1 + 150. + stair_len]);
            }
        }
        m.area("floor", "f-conc", [0., 0., lx, ly], &shafts, json!({}));

        // Outside.
        let sides = [((0., 0.), (lx, 0.)), ((lx, 0.), (lx, ly)), ((lx, ly), (0., ly)), ((0., ly), (0., 0.))];
        let mut out = vec![];
        for (n, (a, b)) in sides.iter().enumerate() {
            let glazed = !below && matches!(w.facade.as_str(), "glass" | "fin") && n % 2 == 0;
            // The outside of a wall is on its right when the building is drawn counter-clockwise.
            let id = if glazed {
                m.put("curtain", if w.facade == "fin" { "cw-fin" } else { "cw-glass" }, &[*a, *b], json!({ "height": clear }))
            } else {
                m.put("wall", if below { "w-core" } else { ext }, &[*a, *b], json!({ "height": clear, "flip": true }))
            };
            out.push((id, glazed));
        }

        // Rooms on both sides of the corridor, or one hall.
        let kinds = if first || ground { u.4 } else { u.5 };
        let mut cells: Vec<([f64; 4], bool, &str)> = vec![];
        if corridor == 0. {
            cells.push(([0., 0., lx, ly], true, kinds[0]));
        } else {
            let mut n = k.unsigned_abs() as usize;
            let mut next = || {
                n += 1;
                kinds[(n - 1) % kinds.len()]
            };
            for (a, b) in split(0., lx, u.3) {
                cells.push(([a, 0., b, c0], false, next()));
            }
            let end = if second && fits { lx - 3000. } else { lx };
            for (a, b) in split(0., core.0, u.3).into_iter().chain(split(core.0 + core_w, end, u.3)) {
                cells.push(([a, c1, b, ly], true, next()));
            }
            let low = m.put("wall", "w-part", &[(0., c0), (lx, c0)], json!({ "height": clear }));
            let high = m.put("wall", "w-part", &[(0., c1), (lx, c1)], json!({ "height": clear }));
            for (r, up, kind) in &cells {
                // The wall towards the next room.
                if r[2] < lx - 10. && !(*up && (r[2] - core.0).abs() < 10.) && !(*up && second && fits && (r[2] - end).abs() < 10.) {
                    m.put("wall", if *kind == "bath" { "w-tile" } else { "w-part" }, &[(r[2], r[1]), (r[2], r[3])], json!({ "height": clear }));
                }
                let wide = r[2] - r[0] > 5000. && matches!(*kind, "ward" | "class" | "shop" | "reception" | "cafe" | "office" | "lab");
                let ty = if wide { "d-double" } else { "d-single" };
                m.hosted(if *up { high } else { low }, "door", ty, r[0] + if wide { 1500. } else { 900. }, if wide { json!({"width": 1500}) } else { json!({}) });
            }
            core_rooms(m, core, [c1, ly], high, clear, (fits, house, k + 1 < w.from + floors, first), h, stair_len);
            if second && fits {
                m.put("wall", "w-core", &[(lx - 3000., c1), (lx - 3000., ly)], json!({ "height": clear }));
                m.hosted(high, "door", "d-fire", lx - 1500., json!({}));
                room(m, [lx - 3000., c1, lx, ly], "계단실 2", clear);
                if k + 1 < w.from + floors {
                    m.put("stair", "s-conc", &[(lx - 750., c1 + 150.), (lx - 750., ly)], json!({ "height": h, "shape": "u", "width": 1150 }));
                }
            }
            room(m, [0., c0, lx, c1], "복도", ceiling);
            m.area("ceiling", "c-tile", [60., c0 + 60., lx - 60., c1 - 60.], &[], json!({ "offset": ceiling }));
            m.furnish("linear*3600,9000 0;sprinkler*3600,9000 0", [0., c0, lx, c1], true, ceiling);
            if s.services {
                let z = clear - 700. + 125.;
                m.put("duct", "du-supply", &[(600., c0 + corridor * 0.3), (lx - 600., c0 + corridor * 0.3)], json!({ "offset": z.max(ceiling + 160.), "width": 450.min((corridor * 0.4) as i64) }));
                m.put("tray", "tr-power", &[(600., c1 - 260.), (lx - 600., c1 - 260.)], json!({ "offset": ceiling + 60., "width": 200 }));
                m.put("pipe", "pi-fire", &[(600., c0 + corridor * 0.62), (lx - 600., c0 + corridor * 0.62)], json!({ "offset": ceiling + 120. }));
            }
        }
        for (r, up, kind) in &cells {
            let (_, ko, fl, kit) = ROOMS.iter().find(|x| x.0 == *kind).expect("known room");
            let id = room(m, *r, ko, ceiling);
            m.d.elems.get_mut(&id).unwrap().p.insert("kind".into(), (*kind).into());
            m.d.elems.get_mut(&id).unwrap().p.insert("finish".into(), (*fl).into());
            if corridor > 0. {
                m.area("ceiling", if matches!(*kind, "office" | "ward" | "class" | "lab") { "c-tile" } else { "c-board" }, [r[0] + 200., r[1] + 200., r[2] - 200., r[3] - 200.], &[], json!({ "offset": ceiling }));
            }
            m.furnish(kit, *r, *up, ceiling);
        }

        // Windows, one group to a room; ends of the corridor get one too.
        if !below && w.facade != "blank" {
            let (ty, ww, wh, sill) = if w.facade == "tall" { ("n-tall", 2400., clear - 900., 150.) } else { ("n-double", 1800., (clear - 1600.).min(1600.), 900.) };
            let mut spots: Vec<(usize, f64, f64)> = vec![];
            for (r, up, kind) in &cells {
                let (n, a, b, len) = if *up && corridor > 0. { (2, lx - r[2], lx - r[0], lx) } else { (0, r[0], r[2], lx) };
                let small = matches!(*kind, "bath");
                let each = if small { 6000. } else { ww + 900. };
                let count = (((b - a) - 900.) / each).floor().max(1.) as usize;
                for i in 0..count {
                    let c = a + (b - a) * (i as f64 + 0.5) / count as f64;
                    spots.push((n, c.clamp(ww / 2. + 400., len - ww / 2. - 400.), if small { 900. } else { ww }));
                    if corridor == 0. {
                        spots.push((2, lx - c, ww));
                    }
                }
            }
            for (n, c, ww) in spots {
                // The entrance stands in the middle of the ground floor's south side.
                let entrance = ground && n == 0 && index_entrance(corridor, lx, u.3).is_some_and(|e| (e - c).abs() < 900. + ww / 2. + 100.);
                if !out[n].1 && !entrance {
                    m.hosted(out[n].0, "window", if ww < 1000. { "n-high" } else { ty }, c, if ww < 1000. { json!({"width": 900, "height": 600, "sill": 1500}) } else { json!({ "width": ww, "height": wh, "sill": sill }) });
                }
            }
        }
        if ground {
            // Doors to the outside: at both ends of the corridor, and into a hall from the south.
            let (e, at) = if corridor > 0. { ([3, 1], [ly / 2., ly / 2.]) } else { ([3, 1], [ly / 2., ly / 2.]) };
            for i in 0..2 {
                m.hosted(out[e[i]].0, "door", if house { "d-single" } else { "d-glass" }, at[i], if house { json!({}) } else { json!({"width": 1500_f64.min(corridor.max(2000.) - 300.), "height": 2300}) });
            }
            if let Some(c) = index_entrance(corridor, lx, u.3) {
                if !out[0].1 {
                    m.hosted(out[0].0, "door", "d-glass", c, json!({}));
                }
            }
        }

        // Frame.
        if !house {
            let long = corridor == 0.;
            let steel = matches!(w.usage.as_str(), "factory" | "gym" | "lobby");
            let size = (350. + 25. * (w.from + floors - k) as f64).min(900.);
            for x in &xs {
                for y in &ys {
                    m.put("column", if steel { "k-steel" } else { "k-rc" }, &[(*x, *y)], if steel { json!({ "height": clear, "rot": w.rot }) } else { json!({ "height": clear, "width": size, "depth": size, "rot": w.rot }) });
                    if first {
                        m.put("foundation", "fd-pad", &[(*x, *y)], json!({ "offset": -slab, "width": size * 4., "depth": size * 4., "height": 600, "rot": w.rot }));
                    }
                }
                for y in ys.windows(2) {
                    let deep = ((y[1] - y[0]) / if long { 22. } else { 16. }).clamp(300., 1200.);
                    m.put("beam", if steel { "b-steel" } else { "b-rc" }, &[(*x, y[0]), (*x, y[1])], json!({ "offset": clear, "depth": deep }));
                }
            }
            for y in &ys {
                for x in xs.windows(2) {
                    m.put("beam", if steel { "b-steel" } else { "b-rc" }, &[(x[0], *y), (x[1], *y)], json!({ "offset": clear, "depth": 450 }));
                }
            }
        }
    }

    // Top: the roof, a parapet or railing round a flat one, machines on it.
    m.level = level(w.from + floors);
    let ty = match w.roof.as_str() { "gable" => "r-gable", "hip" => "r-hip", "shed" => "r-shed", "green" => "r-green", _ => "r-flat" };
    if w.roof == "none" {
        // A wing that stands on exactly this one brings its own floor.
        let top = w.from + floors;
        if s.wings.iter().any(|o| o.from <= top && o.from + o.floors as i32 > top && (o.x, o.y, o.w, o.d, o.rot) == (w.x, w.y, w.w, w.d, w.rot)) {
            return;
        }
        m.area("floor", "f-conc", [0., 0., lx, ly], &[], json!({}));
        return;
    }
    let flat = matches!(ty, "r-flat" | "r-green");
    let slope: f64 = if ty == "r-shed" { 8. } else if ly > 16000. { 18. } else { 28. };
    m.area("roof", ty, [0., 0., lx, ly], &[], if flat { json!({ "offset": -slab }) } else { json!({ "offset": -slab, "slope": slope, "overhang": 600, "turn": ly > lx }) });
    if flat {
        for (a, b) in [((0., 0.), (lx, 0.)), ((lx, 0.), (lx, ly)), ((lx, ly), (0., ly)), ((0., ly), (0., 0.))] {
            m.put("wall", ext, &[a, b], json!({ "height": 900, "flip": true, "offset": 0 }));
        }
        if ty == "r-green" {
            for i in 0..(lx / 4000.) as usize {
                m.asset("shrub", 2000. + i as f64 * 4000., ly * if i % 2 == 0 { 0.3 } else { 0.7 }, 0., json!({ "offset": 250 }));
            }
        } else if !house && s.services {
            m.asset("ahu", lx * 0.3, ly / 2., 0., json!({ "offset": 120 }));
            m.asset("chiller", lx * 0.65, ly / 2., 0., json!({ "offset": 120 }));
        }
    } else if ty == "r-gable" {
        // The gable ends close the roof space, just below its underside.
        let (a, b, span) = if ly > lx { ([(0., 0.), (lx, 0.)], [(lx, ly), (0., ly)], lx) } else { ([(lx, 0.), (lx, ly)], [(0., ly), (0., 0.)], ly) };
        let t = slope.to_radians().tan();
        for side in [a, b] {
            m.put("wall", ext, &side, json!({ "offset": -slab, "height": (600. * t).max(50.), "peak": span / 2. * t, "flip": true }));
        }
    }
}

/// Where the main entrance goes on the south side.
fn index_entrance(corridor: f64, lx: f64, want: f64) -> Option<f64> {
    if corridor == 0. {
        return Some(lx / 2.);
    }
    let r = split(0., lx, want);
    r.get(r.len() / 2).map(|(a, b)| (a + b) / 2.)
}

fn room(m: &mut Maker, r: [f64; 4], name: &str, height: f64) -> Id {
    let n = m.d.elems.values().filter(|e| e.cat == "room" && e.level == m.level).count() + 1;
    let floor = m.d.level(m.level).map_or(String::new(), |l| l.name.replace('F', ""));
    m.area("room", "", r, &[], json!({ "name": name, "number": format!("{floor}{n:02}"), "height": height }))
}

#[allow(clippy::too_many_arguments)]
fn core_rooms(m: &mut Maker, core: (f64, f64), y: [f64; 2], corridor_wall: Id, clear: f64, (fits, house, goes_up, first): (bool, bool, bool, bool), h: f64, _len: f64) {
    let (x, w) = core;
    if w < 2900. {
        return;
    }
    let wall = |m: &mut Maker, x: f64| m.put("wall", "w-core", &[(x, y[0]), (x, y[1])], json!({ "height": clear }));
    wall(m, x);
    wall(m, x + w);
    m.hosted(corridor_wall, "door", if house { "d-single" } else { "d-fire" }, x + 1500., json!({}));
    room(m, [x, y[0], x + if house { w } else { 3000. }, y[1]], "계단실", clear);
    if fits && goes_up {
        m.put("stair", if house { "s-wood" } else { "s-conc" }, &[(x + 2250., y[0] + 150.), (x + 2250., y[1])], json!({ "height": h, "shape": "u", "width": 1150 }));
    }
    if house || w < 8000. {
        return;
    }
    wall(m, x + 3000.);
    let lift = y[0] + 2400.;
    m.put("wall", "w-core", &[(x + 5400., y[0]), (x + 5400., y[1])], json!({ "height": clear }));
    m.put("wall", "w-core", &[(x + 3000., lift), (x + 5400., lift)], json!({ "height": clear }));
    m.hosted(corridor_wall, "door", "d-slide", x + 4200., json!({ "width": 1100, "material": "steel" }));
    room(m, [x + 3000., y[0], x + 5400., lift], "승강로", clear);
    room(m, [x + 3000., lift, x + 5400., y[1]], "샤프트", clear);
    if first {
        m.asset("lift", x + 4200., y[0] + 1200., 0., json!({}));
    }
    m.put("pipe", "pi-cold", &[(x + 3400., lift + 500.), (x + 3400., lift + 900.)], json!({ "offset": 300, "rise": clear - 300. }));
    m.put("pipe", "pi-drain", &[(x + 3800., lift + 500.), (x + 3800., lift + 900.)], json!({ "offset": 300, "rise": clear - 300. }));
    m.asset("eps", x + 5100., lift + 900., 270., json!({}));
    // Toilets: women's and men's.
    let mid = (y[0] + y[1]) / 2.;
    m.hosted(corridor_wall, "door", "d-single", x + 5900. + (w - 5400. - 1000.) / 2., json!({}));
    let r = [x + 5400., y[0], x + w, y[1]];
    room(m, r, "화장실", clear);
    for i in 0..((w - 5400.) / 1100.) as usize {
        m.asset("toilet", r[0] + 700. + i as f64 * 1050., y[1] - 700., 0., json!({}));
        m.asset("basin", r[0] + 700. + i as f64 * 1050., mid, 0., json!({}));
    }
}

fn garden(m: &mut Maker, s: &Scheme) {
    let boxes: Vec<Vec<P2>> = s
        .wings
        .iter()
        .filter(|w| w.from <= 0)
        .map(|w| [(0., 0.), (w.w, 0.), (w.w, w.d), (0., w.d)].map(|(x, y)| p2(w.x, w.y) + p2(x, y).rotated(w.rot.to_radians())).to_vec())
        .collect();
    let Some((lo, hi)) = bounds(boxes.iter().flatten().copied()) else { return };
    let (lo, hi) = (lo - p2(14000., 16000.), hi + p2(14000., 12000.));
    let holes: Vec<Vec<P2>> = s.wings.iter().zip(&boxes).filter(|(w, _)| w.from < 0).map(|(_, b)| offset(b, 50.)).collect();
    // One hole at most: overlapping ones would tangle the outline.
    let site = m.area("site", "t-grass", [lo.x, lo.y, hi.x, hi.y], &[], json!({ "offset": -250 }));
    if holes.len() == 1 {
        m.d.elems.get_mut(&site).unwrap().holes = holes;
    }
    m.area("site", "t-road", [lo.x, lo.y - 7000., hi.x, lo.y], &[], json!({ "offset": -260 }));
    m.area("site", "t-paving", [lo.x, lo.y, hi.x, lo.y + 6000.], &[], json!({ "offset": -230, "thick": 320 }));
    let free = |p: P2| !boxes.iter().any(|b| contains(&offset(b, 3500.), p));
    let mut n = 0;
    let (mut x, step) = (lo.x + 4000., 9000.);
    while x < hi.x - 3000. {
        for y in [lo.y + 9000., hi.y - 4000., (lo.y + hi.y) / 2.] {
            if free(p2(x, y)) {
                n += 1;
                m.asset(if n % 4 == 0 { "bench" } else if n % 3 == 0 { "shrub" } else { "tree" }, x, y, 0., json!({ "offset": -250 }));
            }
        }
        if n % 2 == 0 {
            m.asset("car", x, lo.y + 3000., 0., json!({ "offset": -230 }));
        }
        x += step;
    }
}
