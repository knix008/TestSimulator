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
pub(crate) const ENGLISH: &[(&str, &str)] = &[
    ("거실", "Living room"), ("주방", "Kitchen"), ("식당", "Dining room"), ("서재", "Study"), ("욕실", "Bathroom"), ("안방", "Main bedroom"), ("침실", "Bedroom"),
    ("객실", "Guest room"), ("라운지", "Lounge"), ("카페", "Cafe"), ("안내", "Reception"), ("회의실", "Meeting room"), ("사무실", "Office"), ("임원실", "Manager's office"),
    ("교실", "Classroom"), ("교무실", "Staff room"), ("실험실", "Laboratory"), ("진찰실", "Consulting room"), ("영상의학실", "Imaging room"), ("병실", "Ward"),
    ("간호 스테이션", "Nurse station"), ("매장", "Shop"), ("열람실", "Reading room"), ("객석", "Auditorium"), ("경기장", "Sports hall"), ("전시실", "Gallery"),
    ("작업장", "Workshop"), ("주차장", "Parking"), ("기계실", "Plant room"), ("계단실", "Stairs"), ("복도", "Corridor"), ("승강로", "Lift shaft"),
    ("샤프트", "Duct shaft"), ("로비", "Lobby"), ("창고", "Store"), ("화장실", "Toilets"), ("실", "Room"),
];
/// The name of a room for finding out its use, in small letters. One of our own names comes in both
/// languages, so a building behaves the same whichever of them it is opened in.
pub fn both(name: &str) -> String {
    let word = name.trim_end_matches(|c: char| c.is_ascii_digit()).trim().to_lowercase();
    match ENGLISH.iter().find(|r| r.0 == word || r.1.to_lowercase() == word) {
        Some((ko, en)) => format!("{ko} / {}", en.to_lowercase()),
        None => name.to_lowercase(),
    }
}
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
    /// A point of the building, seen from the corner of this wing.
    fn local(&self, p: P2) -> P2 {
        (p - self.o).rotated(-self.rot.to_radians())
    }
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
    clear_away(&mut m.d);
    crate::size::join(&mut m.d);
    crate::energy::insulate(&mut m.d);
    settle(&mut m.d);
    let soil = basis_soil(&s);
    if soil > 300. {
        // High buildings go down to rock.
        m.d.info.insert("soil".into(), soil.into());
        m.d.info.insert("quakeGround".into(), 2.into());
    }
    m.d.info.insert("scheme".into(), serde_json::to_value(&s).unwrap_or_default());
    Ok(m.d)
}

/// Where the corridor, the core and the frame of a wing lie, from its corner.
struct Lay {
    corridor: f64,
    c0: f64,
    c1: f64,
    house: bool,
    /// Its left side and width
    core: (f64, f64),
    second: bool,
    stair_len: f64,
    /// Free floor in front of the first step
    land: f64,
    fits: bool,
    /// The stair of a hall: in its far corner
    corner: Option<[f64; 4]>,
    xs: Vec<f64>,
    ys: Vec<f64>,
    /// Halls without columns inside
    wide: bool,
    steel: bool,
}
fn lay(s: &Scheme, w: &Wing) -> Lay {
    let u = USES.iter().find(|u| u.0 == w.usage).expect("tidied");
    let (lx, ly, corridor) = (w.w, w.d, u.2);
    // The corridor lies in the middle, the core on the north side of it.
    let house = u.0 == "house";
    let core_w = if corridor == 0. { 0. } else if house { 3000. } else { 9000_f64.min(lx - 3000.) };
    let n = (s.storey / 175.).ceil().max(2.);
    let stair_len = (n / 2.).ceil() * 280. + 1200.;
    // It moves to the south where the stairs would not fit beside it.
    let c1 = (ly + corridor) / 2.;
    let c1 = if corridor > 0. && ly - c1 <= stair_len + 300. { let to = ly - stair_len - 350.; if to - corridor > 3000. { to } else { c1 } } else { c1 };
    let c0 = c1 - corridor;
    let wide = matches!(w.usage.as_str(), "hall" | "gym" | "factory") || corridor == 0. && ly < 9500.;
    // Thick columns of high buildings stand in the rooms, not in the corridor.
    let inset = if w.floors > 8 { ((8.0 * 14.0 * 6000.0 * w.floors as f64 / 9.0).sqrt() * 0.75 / 2.0 - 150.0).clamp(0.0, 400.0).round() } else { 0. };
    // No span over nine metres where columns may stand.
    let part = |a: f64, b: f64, most: f64| { let n = ((b - a) / most).ceil().max(1.) as usize; (0..n).map(move |i| a + (b - a) * i as f64 / n as f64).collect::<Vec<_>>() };
    let mut ys = if corridor > 0. { [part(0., c0 - inset, 9000.), vec![c0 - inset], part(c1, ly, 9000.)].concat() } else if wide { part(0., ly, if w.usage == "factory" && w.floors > 1 { 11_000. } else { 31_000. }) } else { part(0., ly, 8500.) };
    ys.push(ly);
    let mut xs = part(0., lx, 7800.);
    xs.push(lx);
    // A second stair needs something under it.
    let second = corridor > 0. && lx > 42000. && (w.from <= 0 || s.wings.iter().any(|o| o.from < w.from && o.from + o.floors as i32 >= w.from && o.rot == w.rot && { let p = (p2(w.x, w.y) - p2(o.x, o.y)).rotated(-w.rot.to_radians()) + p2(lx - 1500., c1 + 1500.); p.x > 0. && p.x < o.w && p.y > 0. && p.y < o.d }));
    // A hall of several storeys, or one above the ground or below it.
    let corner = (corridor == 0. && (w.floors > 1 || w.from != 0) && lx > 7000. && ly > stair_len + 1450.).then(|| [lx - 3000., ly - stair_len - 1450., lx, ly]);
    // A basement that the cores of the buildings above come down into needs no stair of its own.
    let corner = corner.filter(|_| w.from + w.floors as i32 != 0 || !s.wings.iter().filter(|g| g.from >= 0 && g.rot == w.rot).any(|g| {
        let l = lay(s, g);
        let from = (p2(g.x, g.y) - p2(w.x, w.y)).rotated(-w.rot.to_radians());
        let foot = foot_of(s, g, l.corner.map_or(p2(l.core.0 + 1500., l.c1 + 1500.), |b| p2(b[0] + 1500., b[1] + 1500.)));
        foot <= w.from && Guest { w: g, l, o: from, foot, top: i32::MAX }.boxes().iter().any(|b| b[0] > -10. && b[2] < lx + 10. && b[1] > -10. && b[3] < ly + 10.)
    }));
    Lay { corridor, c0, c1, house, core: (((lx - core_w) / 2. / 100.).round() * 100., core_w), second, stair_len, land: if corridor > 0. { (ly - c1 - stair_len - 150.).clamp(150., 1300.) } else { 1300. }, fits: corridor > 0. && ly - c1 > stair_len + 300., corner, xs, ys, wide, steel: matches!(w.usage.as_str(), "factory" | "gym" | "lobby" | "hall") }
}

/// A wing further up whose core and frame come down through this one.
struct Guest<'a> {
    w: &'a Wing,
    l: Lay,
    /// Its corner seen from this wing's
    o: P2,
    /// Its lowest storey, where it stands on the ground
    foot: i32,
    /// The last storey its shafts reach; for a stair that comes up out of a basement
    top: i32,
}
impl Guest<'_> {
    /// Its cores: the first, and the one with the second stair.
    fn boxes(&self) -> Vec<[f64; 4]> {
        let l = &self.l;
        let mut out = vec![];
        out.extend(l.corner);
        if l.core.1 >= 2900. && !l.house {
            out.push([l.core.0, l.c1, l.core.0 + l.core.1, self.w.d]);
            if l.second && l.fits {
                out.push([self.w.w - 3000., l.c1, self.w.w, self.w.d]);
            }
        }
        out.iter().map(|b| [b[0] + self.o.x, b[1] + self.o.y, b[2] + self.o.x, b[3] + self.o.y]).collect()
    }
}
/// The lowest storey below a place of a wing that other wings reach without a gap.
fn foot_of(s: &Scheme, w: &Wing, at: P2) -> i32 {
    let p = p2(w.x, w.y) + at.rotated(w.rot.to_radians());
    let mut k = w.from;
    while let Some(o) = s.wings.iter().find(|o| o.from < k && o.from + o.floors as i32 >= k && { let q = (p - p2(o.x, o.y)).rotated(-o.rot.to_radians()); q.x > -10. && q.x < o.w + 10. && q.y > -10. && q.y < o.d + 10. }) {
        k = o.from;
    }
    k
}

/// Holes in the floors: stairs and the lift.
fn shafts(l: &Lay, lx: f64, c1: f64) -> Vec<[f64; 4]> {
    let mut out = vec![];
    if let Some(b) = l.corner {
        out.push([b[0] + 150., b[1] + l.land, b[2] - 150., b[1] + l.land + l.stair_len]);
    }
    if l.fits {
        out.push([l.core.0 + 150., c1 + l.land, l.core.0 + 2850., c1 + l.land + l.stair_len]);
        if !l.house {
            out.push([l.core.0 + 3200., c1 + 200., l.core.0 + 5200., c1 + 2200.]);
        }
        if l.second {
            out.push([lx - 2850., c1 + l.land, lx - 150., c1 + l.land + l.stair_len]);
        }
    }
    out
}

fn wing(m: &mut Maker, s: &Scheme, w: &Wing, index: usize, level: impl Fn(i32) -> Id) {
    let u = USES.iter().find(|u| u.0 == w.usage).expect("tidied");
    let (h, slab) = (s.storey, 200.);
    (m.o, m.rot) = (p2(w.x, w.y), w.rot);
    let (lx, ly) = (w.w, w.d);
    let mut plan = lay(s, w);
    let Lay { corridor, c0, c1, house, core, second, fits, .. } = plan;
    let core_w = core.1;
    let (xs, ys) = (plan.xs.clone(), plan.ys.clone());
    // Wings that stand on this one, straight above.
    let mut guests: Vec<Guest> = s.wings.iter().filter(|o| o.from >= w.from + w.floors as i32 && o.rot == w.rot).filter_map(|o| {
        let l = lay(s, o);
        let from = (p2(o.x, o.y) - p2(w.x, w.y)).rotated(-w.rot.to_radians());
        let foot = foot_of(s, o, l.corner.map_or(p2(l.core.0 + 1500., l.c1 + 1500.), |b| p2(b[0] + 1500., b[1] + 1500.)));
        Some(Guest { w: o, l, o: from, foot, top: i32::MAX })
    }).collect();
    // The core of the highest counts where two would come down in one place.
    guests.sort_by_key(|g| -g.w.from);
    // Stairs out of the basements below end here.
    if w.from == 0 {
        guests.extend(s.wings.iter().filter(|o| o.from + o.floors as i32 == 0 && o.rot == w.rot).map(|o| (o, lay(s, o))).filter(|(_, l)| l.corner.is_some()).map(|(o, l)| Guest { w: o, l, o: (p2(o.x, o.y) - p2(w.x, w.y)).rotated(-w.rot.to_radians()), foot: o.from, top: 0 }));
    }
    let foot = if corridor > 0. { foot_of(s, w, p2(core.0 + 1500., c1 + 1500.)) } else { plan.corner.map_or(w.from, |b| foot_of(s, w, p2(b[0] + 1500., b[1] + 1500.))) };
    // A corridor of another width moves the front of a core, not the core.
    // Nor does a building above that is set back from ours: its core ends earlier, the stair and the lift are where ours are.
    let same = |a: &[f64; 4], b: &[f64; 4]| (0..4).all(|i| (a[i] - b[i]).abs() < if i == 1 { 1300. } else { 100. } || i == 3 && fits && a[3] > b[3] && (a[1] - b[1]).abs() < 1300.);
    let own_boxes = Guest { w, l: lay(s, w), o: p2(0., 0.), foot, top: i32::MAX }.boxes();
    // The flights lie above each other, wherever the corridor ends.
    if let Some((g, b)) = guests.iter().filter(|g| g.l.fits && fits).find_map(|g| Some((g, g.boxes().into_iter().find(|b| own_boxes.first().is_some_and(|o| same(o, b)))?))) {
        plan.land = (b[1] + g.l.land - c1).max(150.);
    }
    // Only cores that lie inside, stand on this storey and are not here already.
    let through: Vec<(usize, usize, [f64; 4])> = guests.iter().enumerate().flat_map(|(i, g)| g.boxes().into_iter().enumerate().map(move |(n, b)| (i, n, b))).filter(|(i, _, b)| guests[*i].foot <= w.from && b[0] > -10. && b[2] < lx + 10. && b[1] > if corridor > 0. { c1 } else { 0. } - 10. && b[3] < ly + 10. && !own_boxes.iter().any(|o| same(o, b))).fold(vec![], |mut v: Vec<(usize, usize, [f64; 4])>, x| { if !v.iter().any(|y| y.2[0] < x.2[2] && x.2[0] < y.2[2] && y.2[1] < x.2[3] && x.2[1] < y.2[3]) { v.push(x) } v });
    // Does one of our stairs go on into a wing that stands on this one?
    let goes_on = |n: usize| own_boxes.get(n).is_some_and(|o| guests.iter().any(|g| g.top > 0 && g.boxes().iter().any(|b| same(o, b))));
    let storeys: u32 = w.floors + guests.iter().filter(|g| g.top > 0 && g.w.usage != "hall").map(|g| g.w.floors).max().unwrap_or(0);
    // The higher, the thicker the core.
    let core_ty = |m: &mut Maker, n: u32| crate::size::thick(&mut m.d, "w-core", (200. + n as f64 * 8.).div_euclid(50.) * 50.).unwrap_or("w-core".into());
    for (i, x) in xs.iter().enumerate() {
        let (a, b) = (m.at(*x, -2500.), m.at(*x, ly + 2500.));
        let id = m.d.fresh();
        m.d.grids.push(Grid { id, name: format!("{}{}", (b'A' + index as u8) as char, i + 1), a, b });
    }
    let ext = ext_of(&w.wall, u.2);
    let clear = h - slab;
    let ceiling = if corridor > 0. { (clear - 750.).clamp(2300., 3000.) } else { clear - 900. };
    let floors = w.floors as i32;
    for k in w.from..w.from + floors {
        m.level = level(k);
        let through: Vec<_> = through.iter().filter(|t| guests[t.0].top >= k).copied().collect();
        let below = k < 0;
        let ground = k == 0;
        let first = k == w.from;
        // The first storey of all those above each other: here the stairs begin.
        let bottom = k == foot;
        let wall_ty = core_ty(m, (w.from + w.floors as i32 - k) as u32 + storeys - w.floors);
        // Shafts through the floors: the stairs and the lift, also of what stands above.
        let mut holes = if bottom { vec![] } else { shafts(&plan, lx, c1) };
        for (g, _, b) in through.iter().filter(|t| guests[t.0].foot < k) {
            let g = &guests[*g];
            holes.extend(shafts(&g.l, g.w.w, g.l.c1).iter().map(|h| [h[0] + g.o.x, h[1] + g.o.y, h[2] + g.o.x, h[3] + g.o.y]).filter(|h| h[0] >= b[0] && h[2] <= b[2]));
        }
        m.area("floor", "f-conc", [0., 0., lx, ly], &holes, json!({}));

        // Outside.
        let sides = [((0., 0.), (lx, 0.)), ((lx, 0.), (lx, ly)), ((lx, ly), (0., ly)), ((0., ly), (0., 0.))];
        let mut out = vec![];
        for (n, (a, b)) in sides.iter().enumerate() {
            let glazed = !below && matches!(w.facade.as_str(), "glass" | "fin") && n % 2 == 0;
            // The outside of a wall is on its right when the building is drawn counter-clockwise.
            let glass = if w.facade == "fin" { "cw-fin" } else { "cw-glass" };
            // A hall has no core: its outer walls keep it from swaying, on the glazed sides the end bays.
            let stiff = corridor == 0. && k >= 0 && w.from <= 0;
            let id = if glazed && stiff && xs.len() > 3 {
                let (p, q) = (xs[1], xs[xs.len() - 2]);
                let y = a.1;
                for (x0, x1) in if n == 0 { [(0., p), (q, lx)] } else { [(lx, q), (p, 0.)] } {
                    m.put("wall", ext, &[(x0, y), (x1, y)], json!({ "height": clear, "flip": true, "structural": true }));
                }
                m.put("curtain", glass, &if n == 0 { [(p, y), (q, y)] } else { [(q, y), (p, y)] }, json!({ "height": clear }))
            } else if glazed {
                m.put("curtain", glass, &[*a, *b], json!({ "height": clear }))
            } else {
                m.put("wall", if below { wall_ty.as_str() } else { ext }, &[*a, *b], if stiff { json!({ "height": clear, "flip": true, "structural": true }) } else if corridor == 0. && w.from > 0 { json!({ "height": clear, "flip": true, "structural": false }) } else { json!({ "height": clear, "flip": true }) })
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
            // What the cores leave free on the north side.
            let mut taken: Vec<(f64, f64)> = through.iter().map(|t| (t.2[0], t.2[2])).chain([(core.0, core.0 + core_w), (end, lx + 1.)]).collect();
            taken.sort_by(|a, b| a.0.total_cmp(&b.0));
            let mut from = 0.;
            let mut ends = vec![];
            for (a, b) in taken {
                let parts = split(from, a, u.3);
                ends.extend(parts.last().map(|p| p.1));
                parts.into_iter().for_each(|(a, b)| cells.push(([a, c1, b, ly], true, next())));
                from = b.max(from);
            }
            let inner = if house { "w-bear" } else { "w-part" };
            let low = m.put("wall", inner, &[(0., c0), (lx, c0)], json!({ "height": clear }));
            // In front of the core the wall is part of it.
            let cored = core_w >= 2900. && !house;
            let high = m.put("wall", inner, &[(0., c1), (if cored { core.0 } else { lx }, c1)], json!({ "height": clear }));
            let (more, front) = if cored { (m.put("wall", inner, &[(core.0 + core_w, c1), (lx, c1)], json!({ "height": clear })), m.put("wall", &wall_ty, &[(core.0, c1), (core.0 + core_w, c1)], json!({ "height": clear }))) } else { (high, high) };
            // The wall a place on the north side of the corridor belongs to, and where on it.
            let north = |x: f64| if !cored || x < core.0 { (high, x) } else if x > core.0 + core_w { (more, x - core.0 - core_w) } else { (front, x - core.0) };
            for (r, up, kind) in &cells {
                // The wall towards the next room.
                if r[2] < lx - 10. && !(*up && ends.iter().any(|e| (r[2] - e).abs() < 10.)) {
                    m.put("wall", if *kind == "bath" { "w-tile" } else { "w-part" }, &[(r[2], r[1]), (r[2], r[3])], json!({ "height": clear }));
                }
                let wide = r[2] - r[0] > 5000. && matches!(*kind, "ward" | "class" | "shop" | "reception" | "cafe" | "office" | "lab");
                let ty = if wide { "d-double" } else { "d-single" };
                let at = r[0] + if wide { 1500. } else { 900. };
                let (wall, at) = if *up { north(at) } else { (low, at) };
                m.hosted(wall, "door", ty, at, if wide { json!({"width": 1500}) } else { json!({}) });
            }
            core_rooms(m, core, [c1, ly], (front, if cored { core.0 } else { 0. }), clear, (fits, house, k + 1 < w.from + floors || goes_on(0), bottom), (h, plan.land), &wall_ty);
            if second && fits {
                let (wall, at) = north(lx - 1500.);
                second_stair(m, lx - 3000., [c1, ly], (wall, at), clear, k + 1 < w.from + floors || goes_on(1), (h, plan.land), &wall_ty);
            }
            room(m, [0., c0, lx, c1], "복도", ceiling);
            m.area("ceiling", "c-tile", [60., c0 + 60., lx - 60., c1 - 60.], &[], json!({ "offset": ceiling }));
            m.furnish(if s.services { "linear*3600,9000 0;sprinkler*3600,9000 0" } else { "linear*3600,9000 0" }, [0., c0, lx, c1], true, ceiling);
        }
        for (g, n, b) in &through {
            let (g, home) = (&guests[*g], m.o);
            let corner = g.o;
            if corridor > 0. {
                // Between the corridor and that core a lobby, behind it a store.
                for x in [b[0], b[2]] {
                    for (y0, y1) in [(c1, b[1]), (b[3], ly)].iter().filter(|y| y.1 - y.0 > 500.) {
                        m.put("wall", "w-part", &[(x, *y0), (x, *y1)], json!({ "height": clear }));
                    }
                }
                let mid = (b[0] + b[2]) / 2.;
                let host = m.d.elems.values().filter(|e| e.level == m.level && e.cat == "wall" && e.path.len() == 2).find(|e| { let (p, t) = project(e.path[0], e.path[1], m.at(mid, c1)); p.dist(m.at(mid, c1)) < 10. && t > 0.01 && t < 0.99 }).map(|e| (e.id, e.path[0].dist(m.at(mid, c1))));
                if let Some((host, at)) = host {
                    m.hosted(host, "door", "d-double", at, json!({"width": 1500}));
                }
                if b[1] - c1 > 500. {
                    room(m, [b[0], c1, b[2], b[1]], "로비", ceiling);
                }
                if ly - b[3] > 1500. {
                    room(m, [b[0], b[3], b[2], ly], "창고", ceiling);
                }
            }
            m.o = m.at(corner.x, corner.y);
            let c = [g.l.c1, g.w.d];
            let ty = core_ty(m, (w.from + w.floors as i32 - k) as u32 + g.w.floors);
            if let Some(b) = g.l.corner {
                corner_stair(m, b, clear, k < g.top, (h, g.l.land), &ty);
                m.o = home;
                continue;
            }
            if *n == 0 {
                let front = m.put("wall", &ty, &[(g.l.core.0, c[0]), (g.l.core.0 + g.l.core.1, c[0])], json!({ "height": clear }));
                core_rooms(m, g.l.core, c, (front, g.l.core.0), clear, (g.l.fits, false, true, k == g.foot), (h, g.l.land), &ty);
            } else {
                let x = g.w.w - 3000.;
                let front = m.put("wall", &ty, &[(x, c[0]), (g.w.w, c[0])], json!({ "height": clear }));
                second_stair(m, x, c, (front, 1500.), clear, true, (h, g.l.land), &ty);
                m.put("wall", &ty, &[(g.w.w, c[0]), (g.w.w, c[1])], json!({ "height": clear }));
            }
            if g.o.y + g.w.d < ly - 300. {
                let (a, e) = (b[0] - g.o.x, b[2] - g.o.x);
                m.put("wall", &ty, &[(a, c[1]), (e, c[1])], json!({ "height": clear }));
            }
            m.o = home;
        }
        if let Some(b) = plan.corner {
            corner_stair(m, b, clear, k + 1 < w.from + floors || goes_on(0) || k == -1, (h, plan.land), &wall_ty);
        }
        for (r, up, kind) in &cells {
            let (_, ko, fl, kit) = ROOMS.iter().find(|x| x.0 == *kind).expect("known room");
            let id = room(m, *r, ko, ceiling);
            if corridor == 0. {
                let cut: Vec<Vec<P2>> = through.iter().map(|t| t.2).chain(plan.corner).map(|b| { [(b[0], b[1]), (b[2], b[1]), (b[2], b[3]), (b[0], b[3])].map(|q| m.at(q.0.clamp(20., lx - 20.), q.1.clamp(20., ly - 20.))).to_vec() }).collect();
                m.d.elems.get_mut(&id).unwrap().holes = cut;
            }
            m.d.elems.get_mut(&id).unwrap().p.insert("kind".into(), (*kind).into());
            m.d.elems.get_mut(&id).unwrap().p.insert("finish".into(), (*fl).into());
            if corridor > 0. {
                m.area("ceiling", if matches!(*kind, "office" | "ward" | "class" | "lab") { "c-tile" } else { "c-board" }, [r[0] + 200., r[1] + 200., r[2] - 200., r[3] - 200.], &[], json!({ "offset": ceiling }));
            }
            let before = m.d.next;
            let kit = if s.services { kit.to_string() } else { kit.split(';').filter(|p| !p.starts_with("sprinkler") && !p.starts_with("diffuser")).collect::<Vec<_>>().join(";") };
            m.furnish(&kit, *r, *up, ceiling);
            if corridor > 0. {
                serve_room(m, before, (*up, c0, corridor), (clear, ceiling));
            } else {
                // Nothing stands in the stairs.
                let boxes: Vec<[f64; 4]> = through.iter().map(|t| t.2).chain(plan.corner).collect();
                let gone: Vec<Id> = m.d.elems.range(before..).filter(|(_, e)| e.cat == "asset").filter(|(_, e)| { let q = m.local(e.path[0]); boxes.iter().any(|b| q.x > b[0] - 700. && q.x < b[2] + 700. && q.y > b[1] - 900. && q.y < b[3] + 300.) }).map(|e| *e.0).collect();
                m.d.remove(&gone);
                serve_hall(m, before, ceiling, &boxes);
            }
        }
        if corridor > 0. {
            mains(m, (c0, corridor, lx), if core_w >= 8000. { Some(core.0 + 3600.) } else { None }, s.services, (clear, ceiling));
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
            let (e, at) = if corridor > 0. { ([3, 1], [ly - (c0 + c1) / 2., (c0 + c1) / 2.]) } else { ([3, 1], [ly / 2., ly / 2.]) };
            for i in 0..2 {
                m.hosted(out[e[i]].0, "door", if house { "d-single" } else { "d-glass" }, at[i], if house { json!({}) } else { json!({"width": 1500_f64.min(corridor.max(2000.) - 300.), "height": 2300}) });
            }
            if let Some(c) = index_entrance(corridor, lx, u.3) {
                if !out[0].1 {
                    m.hosted(out[0].0, "door", "d-glass", c, json!({}));
                }
            }
        }

        // Strips under the walls that carry.
        let grounded = first && w.from <= 0;
        if grounded {
            let lines: Vec<Vec<P2>> = m.d.elems.values().filter(|e| e.level == m.level && e.cat == "wall" && m.d.flag(e, "structural") | (house && m.d.flag(e, "exterior"))).filter(|e| { let q = (e.path[0].lerp(e.path[1], 0.5) - m.o).rotated(-m.rot.to_radians()); q.x > -10. && q.x < lx + 10. && q.y > -10. && q.y < ly + 10. }).map(|e| e.path.clone()).collect();
            // A core turns less on a slab.
            let cores: Vec<[f64; 4]> = own_boxes.iter().copied().chain(through.iter().map(|t| t.2)).collect();
            for c in &cores {
                let out = 1000. + 100. * storeys as f64;
                m.area("mat", "fd-mat", [c[0] - out, c[1] - out, c[2] + out, c[3] + out], &[], json!({ "offset": -slab, "height": (500. + 50. * storeys as f64).min(2000.) }));
            }
            for path in lines {
                let q = (path[0].lerp(path[1], 0.5) - m.o).rotated(-m.rot.to_radians());
                if cores.iter().any(|c| q.x > c[0] - 100. && q.x < c[2] + 100. && q.y > c[1] - 100. && q.y < c[3] + 100.) {
                    continue;
                }
                let id = m.put("strip", "fd-strip", &[(0., 0.), (1., 0.)], json!({ "offset": -slab, "width": 800, "height": 400 }));
                m.d.elems.get_mut(&id).unwrap().path = path;
            }
        }

        // A glazed side of a house stands on slender posts.
        if house && matches!(w.facade.as_str(), "glass" | "fin") && !below {
            let n = (lx / 5200.).ceil();
            for y in [150., ly - 150.] {
                for i in 0..=n as usize {
                    let x = (lx * i as f64 / n).clamp(150., lx - 150.);
                    m.put("column", "k-steel", &[(x, y)], json!({ "height": clear, "width": 200, "depth": 200, "rot": w.rot }));
                    if first {
                        m.put("foundation", "fd-pad", &[(x, y)], json!({ "offset": -slab, "width": 1200, "depth": 1200, "height": 400, "rot": w.rot }));
                    }
                    if i > 0 {
                        m.put("beam", "b-steel", &[((lx * (i as f64 - 1.) / n).max(150.), y), (x, y)], json!({ "offset": clear, "width": 150, "depth": 300 }));
                    }
                }
            }
        }

        // Frame.
        if !house {
            // Storeys on top of this one, those of other wings above it too.
            // Those that stand on us, without the basements whose stairs end here.
            let standing = &guests[..guests.iter().filter(|g| g.top > 0).count()];
            let above = |p: P2, own: i32| own + standing.iter().filter(|g| { let q = p - g.o; q.x > -10. && q.x < g.w.w + 10. && q.y > -10. && q.y < g.w.d + 10. }).map(|g| g.w.floors as i32).sum::<i32>();
            // Where a wing above brings its own columns down, ours give way.
            let given = |p: P2| standing.iter().any(|g| !g.l.wide && !g.l.house && { let q = p - g.o; q.x > -600. && q.x < g.w.w + 600. && q.y > -600. && q.y < g.w.d + 600. });
            let grid = |xs: &[f64], ys: &[f64], o: P2| -> Vec<Vec<P2>> { ys.iter().map(|y| xs.iter().map(|x| p2(*x, *y) + o).collect()).collect() };
            let mut frames = vec![(grid(&xs, &ys, p2(0., 0.)), plan.steel, true)];
            for g in standing {
                frames.push((grid(&g.l.xs, &g.l.ys, g.o), false, g.l.wide));
            }
            for (i, (net, steel, plain)) in frames.iter().enumerate() {
                let own = i == 0;
                let inside = |p: P2| own || (p.x > -10. && p.x < lx + 10. && p.y > -10. && p.y < ly + 10.);
                // Our column, if it is not given up; that of a guest, if it stands on us.
                let there = |p: P2| if own { !given(p) } else { inside(p) && !standing.iter().any(|g| g.w.from > standing[i - 1].w.from && !g.l.wide && { let q = p - g.o; q.x > -600. && q.x < g.w.w + 600. && q.y > -600. && q.y < g.w.d + 600. }) };
                let near = |v: &[f64], x: f64| { let i = v.iter().position(|a| (a - x).abs() < 1.).unwrap_or(0); (v[(i + 1).min(v.len() - 1)] - v[i.max(1) - 1]) / 2. };
                for (row, line) in net.iter().enumerate() {
                    for (c, p) in line.iter().enumerate().filter(|p| there(*p.1)) {
                        let ys: Vec<f64> = net.iter().map(|l| l[0].y).collect();
                        let xs: Vec<f64> = line.iter().map(|q| q.x).collect();
                        let area = near(&xs, p.x) * near(&ys, p.y) / 1e6;
                        let floors = above(*p, w.from + floors - k);
                        // 14 kN on each m², and half of what the section takes.
                        let load = area * 14. * floors as f64;
                        let side = ((load * 1e3 / 9.) .sqrt() / 50.).ceil().mul_add(50., 0.).clamp(400., 1400.);
                        let q = (p.x, p.y);
                        if m.d.elems.values().any(|e| e.cat == "column" && e.level == m.level && e.path[0].dist(m.at(q.0, q.1)) < 100.) {
                            continue;
                        }
                        m.put("column", if *steel { "k-steel" } else { "k-rc" }, &[q], if *steel { json!({ "height": clear, "rot": w.rot }) } else { json!({ "height": clear, "width": side, "depth": side, "rot": w.rot }) });
                        if first && w.from <= 0 {
                            let wide = ((load / basis_soil(s)).sqrt() * 10.).ceil().max(12.) * 100.;
                            m.put("foundation", "fd-pad", &[q], json!({ "offset": -slab, "width": wide, "depth": wide, "height": ((wide / 5. / 50.).ceil() * 50.).max(500.), "rot": w.rot }));
                        }
                        // Beams to the next column to the right and up.
                        if !own && *plain {
                            continue;
                        }
                        for o in [line.get(c + 1), net.get(row + 1).map(|l| &l[c])].into_iter().flatten().filter(|o| there(**o)) {
                            let span = p.dist(*o);
                            let deep = if span < 3200. { 400. } else { ((span / if *steel { 20. } else { 13. } / 50.).ceil() * 50.).clamp(450., 1400.) };
                            m.put("beam", if *steel { "b-steel" } else { "b-rc" }, &[q, (o.x, o.y)], if *steel { json!({ "offset": clear, "depth": deep, "width": (deep * 0.4 / 50.).ceil() * 50. }) } else { json!({ "offset": clear, "depth": deep, "width": 350 }) });
                        }
                    }
                }
            }
        }
    }
    // Columns of an overhang go down to the ground outside, with beams under its floor.
    if !house && w.from > 0 {
        let out = |p: P2| { let q = m.at(p.x, p.y); !s.wings.iter().any(|o| o.from < w.from && o.from + o.floors as i32 >= w.from && { let q = (q - p2(o.x, o.y)).rotated(-o.rot.to_radians()); q.x > -10. && q.x < o.w + 10. && q.y > -10. && q.y < o.d + 10. }) };
        let mut beams = vec![];
        for (j, y) in ys.iter().enumerate() {
            for (i, x) in xs.iter().enumerate() {
                let p = p2(*x, *y);
                for o in [xs.get(i + 1).map(|x| p2(*x, *y)), ys.get(j + 1).map(|y| p2(*x, *y))].into_iter().flatten().filter(|o| out(p) || out(*o)) {
                    beams.push((p, o));
                }
            }
        }
        m.level = level(w.from - 1);
        for (p, o) in beams {
            m.put("beam", "b-rc", &[(p.x, p.y), (o.x, o.y)], json!({ "offset": h - slab, "depth": if p.dist(o) < 3200. { 400. } else { 700. }, "width": 350 }));
        }
        for p in ys.iter().flat_map(|y| xs.iter().map(move |x| p2(*x, *y))) {
            let world = m.at(p.x, p.y);
            for k in (0..w.from).rev() {
                let covered = s.wings.iter().any(|o| o.from <= k && o.from + o.floors as i32 > k && { let q = (world - p2(o.x, o.y)).rotated(-o.rot.to_radians()); q.x > -10. && q.x < o.w + 10. && q.y > -10. && q.y < o.d + 10. });
                if covered {
                    break;
                }
                m.level = level(k);
                m.put("column", "k-rc", &[(p.x, p.y)], json!({ "height": h - slab, "width": 700, "depth": 700, "rot": w.rot }));
                if k == 0 {
                    m.put("foundation", "fd-pad", &[(p.x, p.y)], json!({ "offset": -slab, "width": 3000, "depth": 3000, "height": 700, "rot": w.rot }));
                }
            }
        }
    }

    // Top: the roof, a parapet or railing round a flat one, machines on it.
    m.level = level(w.from + floors);
    let ty = match w.roof.as_str() { "gable" => "r-gable", "hip" => "r-hip", "shed" => "r-shed", "green" => "r-green", _ => "r-flat" };
    let level_up = w.from + floors;
    // Is a wing standing on this place?
    let under = |x: f64, y: f64| { let q = p2(w.x, w.y) + p2(x, y).rotated(w.rot.to_radians()); s.wings.iter().any(|o| o.from <= level_up && o.from + o.floors as i32 > level_up && { let q = (q - p2(o.x, o.y)).rotated(-o.rot.to_radians()); q.x > -10. && q.x < o.w + 10. && q.y > -10. && q.y < o.d + 10. }) };
    // Stairs and lifts go through it, those of the wings above and our own.
    let mut holes: Vec<[f64; 4]> = vec![];
    for g in guests.iter().filter(|g| g.top >= level_up && g.foot <= w.from) {
        for h in shafts(&g.l, g.w.w, g.l.c1).iter().map(|h| [h[0] + g.o.x, h[1] + g.o.y, h[2] + g.o.x, h[3] + g.o.y]) {
            if h[0] > 0. && h[1] > 0. && h[2] < lx && h[3] < ly && !holes.iter().any(|o| o[0] < h[2] && h[0] < o[2] && o[1] < h[3] && h[1] < o[3]) {
                holes.push(h);
            }
        }
    }
    if let Some(b) = plan.corner.filter(|_| level_up == 0) {
        // Out of the basement into the open.
        holes.extend(shafts(&plan, lx, c1));
        if !under((b[0] + b[2]) / 2., (b[1] + b[3]) / 2.) {
            // A small house over it.
            let high = 2700.;
            let ring = [(b[0], b[1]), (b[2], b[1]), (b[2], b[3]), (b[0], b[3])];
            for i in 0..4 {
                let wall = m.put("wall", ext_of(&w.wall, u.2), &[ring[i], ring[(i + 1) % 4]], json!({ "height": high }));
                if i == 0 {
                    m.hosted(wall, "door", "d-fire", 1500., json!({}));
                }
            }
            room(m, b, "계단실", high);
            m.area("roof", "r-flat", b, &[], json!({ "offset": high }));
        }
    }
    if w.roof == "none" {
        // A wing that stands on exactly this one brings its own floor.
        if s.wings.iter().any(|o| o.from <= level_up && o.from + o.floors as i32 > level_up && (o.x, o.y, o.w, o.d, o.rot) == (w.x, w.y, w.w, w.d, w.rot)) {
            return;
        }
        m.area("floor", "f-conc", [0., 0., lx, ly], &holes, json!({}));
        return;
    }
    let flat = matches!(ty, "r-flat" | "r-green");
    if [(0., 0.), (lx, 0.), (lx, ly), (0., ly), (lx / 2., ly / 2.)].iter().all(|q| under(q.0, q.1)) {
        // Its floor is our roof.
        return;
    }
    let slope: f64 = if ty == "r-shed" { 8. } else if ly > 16000. { 18. } else { 28. };
    m.area("roof", ty, [0., 0., lx, ly], &holes, if flat { json!({ "offset": -slab }) } else { json!({ "offset": -slab, "slope": slope, "overhang": 600, "turn": ly > lx }) });
    if flat {
        for (a, b) in [((0., 0.), (lx, 0.)), ((lx, 0.), (lx, ly)), ((lx, ly), (0., ly)), ((0., ly), (0., 0.))] {
            // Only where nothing stands on the roof.
            let n = (((b.0 - a.0).abs() + (b.1 - a.1).abs()) / 500.).ceil().max(1.) as usize;
            let at = |i: usize| (a.0 + (b.0 - a.0) * i as f64 / n as f64, a.1 + (b.1 - a.1) * i as f64 / n as f64);
            let mut from = None;
            for i in 0..=n {
                let free = i < n && { let (p, q) = (at(i), at(i + 1)); !under((p.0 + q.0) / 2., (p.1 + q.1) / 2.) };
                match (free, from) {
                    (true, None) => from = Some(i),
                    (false, Some(k)) => { if i > k + 1 { m.put("wall", ext, &[at(k), at(i)], json!({ "height": 900, "flip": true, "offset": 0 })); } from = None; }
                    _ => {}
                }
            }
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

/// What the ground under it has to bear, kN/m²: rock under high buildings.
fn basis_soil(s: &Scheme) -> f64 {
    let top = s.wings.iter().map(|w| w.from + w.floors as i32).max().unwrap_or(1);
    if top > 14 { 1500. } else if top > 6 { 600. } else { 300. }
}

/// Furniture and lights where a column or the wall of a core stands now are taken away.
fn clear_away(d: &mut Doc) {
    let mut by: std::collections::BTreeMap<Id, Vec<(P2, f64)>> = Default::default();
    for e in d.elems.values() {
        match e.cat.as_str() {
            "column" => by.entry(e.level).or_default().push((e.path[0], d.num(e, "width") / 2.)),
            "wall" if e.ty.starts_with("w-core") && e.path.len() == 2 => {
                let n = (e.path[0].dist(e.path[1]) / 300.).ceil().max(1.) as usize;
                by.entry(e.level).or_default().extend((0..=n).map(|i| (e.path[0].lerp(e.path[1], i as f64 / n as f64), d.thickness(e) / 2.)));
            }
            _ => {}
        }
    }
    let gone: Vec<Id> = d.elems.values().filter(|e| e.cat == "asset" && !matches!(e.ty.as_str(), "lift" | "eps" | "toilet" | "basin")).filter(|e| {
        let Some(a) = crate::assets::find(&e.ty) else { return false };
        by.get(&e.level).is_some_and(|l| l.iter().any(|(p, r)| { let q = (*p - e.path[0]).rotated(-d.num(e, "rot").to_radians()); q.x.abs() < a.size[0] / 2. + r && q.y.abs() < a.size[1] / 2. + r }))
    }).map(|e| e.id).collect();
    d.remove(&gone);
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

/// The stair at the end of a long corridor.
#[allow(clippy::too_many_arguments)]
fn second_stair(m: &mut Maker, x: f64, y: [f64; 2], door: (Id, f64), clear: f64, goes_up: bool, tall: (f64, f64), ty: &str) {
    m.put("wall", ty, &[(x, y[0]), (x, y[1])], json!({ "height": clear }));
    m.hosted(door.0, "door", "d-fire", door.1, json!({}));
    room(m, [x, y[0], x + 3000., y[1]], "계단실 2", clear);
    if goes_up {
        flights(m, "s-conc", x, y, tall, ty);
    }
}

/// The outside wall of a kind; halls without a corridor need one that carries.
fn ext_of(wall: &str, corridor: f64) -> &'static str {
    match wall { "brick" => "w-ext", "stone" => "w-ext-stone", "wood" if corridor == 0. => "w-ext-clad", "wood" => "w-ext-wood", _ => "w-ext-white" }
}

/// Two flights side by side in a stairwell 3 m wide: they turn to the right at the landing.
/// `tall`: the height of the storey and the free floor in front.
fn flights(m: &mut Maker, stair: &str, x: f64, y: [f64; 2], tall: (f64, f64), wall: &str) {
    let t = m.d.ty(wall).map_or(200., |t| t.thickness());
    let w = (((2850. - t) / 2. / 10.).floor() * 10.).min(1200.);
    let at = x + (3000. - 2. * w - 150.) / 2. + w / 2.;
    m.put("stair", stair, &[(at, y[0] + tall.1), (at, y[1])], json!({ "height": tall.0, "shape": "u", "width": w }));
}

/// The stair of a hall, with its own walls in a corner. Outside walls close the other two sides.
fn corner_stair(m: &mut Maker, b: [f64; 4], clear: f64, goes_up: bool, tall: (f64, f64), ty: &str) {
    let front = m.put("wall", ty, &[(b[0], b[1]), (b[2], b[1])], json!({ "height": clear }));
    m.put("wall", ty, &[(b[0], b[1]), (b[0], b[3])], json!({ "height": clear }));
    m.hosted(front, "door", "d-fire", 1500., json!({}));
    room(m, b, "계단실", clear);
    if goes_up {
        flights(m, "s-conc", b[0], [b[1], b[3]], tall, ty);
    }
}

/// Pipes and ducts from the lines in the corridor to what hangs and stands in a room, one for each row.
/// `side`: the room lies on the north side; where the corridor begins and how wide it is.
fn serve_room(m: &mut Maker, before: Id, (up, c0, corridor): (bool, f64, f64), (clear, ceiling): (f64, f64)) {
    let new: Vec<(String, P2)> = m.d.elems.range(before..).filter(|(_, e)| e.cat == "asset").map(|(_, e)| (e.ty.clone(), m.local(e.path[0]))).collect();
    for (what, cat, ty) in [("sprinkler", "pipe", "pi-fire"), ("diffuser", "duct", "du-supply")] {
        // Rows that run away from the corridor.
        let mut rows: std::collections::BTreeMap<i64, Vec<P2>> = Default::default();
        new.iter().filter(|a| a.0 == what).for_each(|a| rows.entry(a.1.x.round() as i64).or_default().push(a.1));
        for l in rows.values() {
            let from = lane(c0, corridor, ty);
            let far = l.iter().map(|p| p.y).fold(from, |a, b| if (b - from).abs() > (a - from).abs() { b } else { a });
            let p = if cat == "pipe" { json!({ "offset": over(ty, clear, ceiling), "width": 32, "flow": 1.33 * l.len() as f64 }) } else { json!({ "offset": over(ty, clear, ceiling), "width": 200, "depth": 200, "flow": 60. * l.len() as f64 }) };
            m.put(cat, ty, &[(l[0].x, from), (l[0].x, far)], p);
        }
    }
    for (ty, _) in WATER {
        let mut wet: Vec<P2> = new.iter().filter(|a| crate::spaces::needs(&a.0).iter().any(|n| n.1 == *ty)).map(|a| a.1).collect();
        if wet.is_empty() {
            continue;
        }
        wet.sort_by(|a, b| a.x.total_cmp(&b.x));
        // Hot, cold and drain lie side by side, along the row and back to the corridor.
        let off = match *ty { "pi-hot" => 120., "pi-drain" => 260., _ => 0. };
        let y = if up { wet.iter().map(|p| p.y).fold(f64::MIN, f64::max) - off } else { wet.iter().map(|p| p.y).fold(f64::MAX, f64::min) + off };
        let x = wet[0].x + off;
        let mut path = vec![(x, lane(c0, corridor, ty)), (x, y)];
        if wet[wet.len() - 1].x > x + 100. {
            path.push((wet[wet.len() - 1].x, y));
        }
        let flow = wet.len() as f64 * if *ty == "pi-drain" { 0.8 } else { 0.2 };
        m.put("pipe", ty, &path, json!({ "offset": over(ty, clear, ceiling), "width": if *ty == "pi-drain" { 100 } else { 25 }, "flow": flow }));
        // Fixtures away from the row get their own piece.
        for p in wet.iter().filter(|p| (p.y - y).abs() > 600.) {
            m.put("pipe", ty, &[(p.x + off, y), (p.x + off, p.y)], json!({ "offset": over(ty, clear, ceiling), "width": if *ty == "pi-drain" { 100 } else { 20 }, "flow": if *ty == "pi-drain" { 0.8 } else { 0.2 } }));
        }
    }
}
const WATER: &[(&str, f64)] = &[("pi-cold", 0.), ("pi-hot", 0.), ("pi-drain", 0.)];

/// Where the lines lie across a corridor: air to the south, then water, power to the north.
fn lane(c0: f64, corridor: f64, ty: &str) -> f64 {
    c0 + corridor * match ty { "du-supply" => 0.36, "pi-fire" => 0.58, "pi-cold" => 0.62, "pi-hot" => 0.66, "pi-drain" => 0.52, _ => 0.76 }
}
/// How high they lie over the floor: above the ceiling, drains under the floor.
fn over(ty: &str, clear: f64, ceiling: f64) -> f64 {
    let top = (clear - 600.).max(ceiling + 40.);
    match ty { "du-supply" => top.max(ceiling + 140.), "pi-fire" => top + 60., "pi-cold" => top + 120., "pi-hot" => top + 180., "pi-drain" => -330., _ => top }
}

/// The lines along a corridor that the rooms hang on, from the shaft of the core outwards, with their sizes.
fn mains(m: &mut Maker, (c0, corridor, lx): (f64, f64, f64), shaft: Option<f64>, all: bool, (clear, ceiling): (f64, f64)) {
    let mut first = vec![];
    for ty in ["du-supply", "pi-fire", "pi-cold", "pi-hot", "pi-drain", "tr-power"] {
        let y = lane(c0, corridor, ty);
        // Ends of branches that start on this line.
        let used: Vec<f64> = m.d.elems.values().filter(|e| e.level == m.level && e.ty == ty && e.path.len() > 1).map(|e| m.local(e.path[0])).filter(|p| (p.y - y).abs() < 5. && p.x > -10. && p.x < lx + 10.).map(|p| p.x).collect();
        if ty == "tr-power" {
            if all {
                m.put("tray", ty, &[(600., y), (lx - 600., y)], json!({ "offset": over(ty, clear, ceiling), "width": 200 }));
            }
            continue;
        }
        // Low storeys have no room for a duct.
        if used.is_empty() && !(all && (ty == "pi-fire" || ty == "du-supply" && clear > 3150.)) {
            continue;
        }
        let from = shaft.unwrap_or(600.);
        let (lo, hi) = if used.is_empty() || ty == "pi-fire" { (600., lx - 600.) } else { (used.iter().copied().fold(f64::MAX, f64::min), used.iter().copied().fold(f64::MIN, f64::max)) };
        for end in [lo - 100., hi + 100.] {
            if (end - from).abs() < 300. || shaft.is_none() && end < from + 300. {
                continue;
            }
            // Branches right at the start hang on the first of the two.
            let from = if first.last().is_some_and(|f: &Id| m.d.elems[f].ty == ty) { from } else { from + if end < from { 80. } else { -80. } };
            let p = if ty == "du-supply" { json!({ "offset": over(ty, clear, ceiling), "width": 450, "depth": 250 }) } else { json!({ "offset": over(ty, clear, ceiling), "width": 80 }) };
            first.push(m.put(if ty == "du-supply" { "duct" } else { "pipe" }, ty, &[(from, y), (end, y)], p));
        }
    }
    for id in first {
        let _ = crate::mep::size(&mut m.d, id);
    }
}

/// Sprinklers of a hall: a line through each row, and one across that feeds them.
fn serve_hall(m: &mut Maker, before: Id, ceiling: f64, boxes: &[[f64; 4]]) {
    let mut rows: std::collections::BTreeMap<i64, Vec<P2>> = Default::default();
    m.d.elems.range(before..).filter(|(_, e)| e.ty == "sprinkler").map(|(_, e)| m.local(e.path[0])).for_each(|p| rows.entry(p.y.round() as i64).or_default().push(p));
    if rows.is_empty() {
        return;
    }
    let x = rows.values().flatten().map(|p| p.x).fold(f64::MAX, f64::min);
    let ys: Vec<f64> = rows.keys().map(|y| *y as f64).collect();
    let z = ceiling + 90.;
    let main = m.put("pipe", "pi-fire", &[(x, ys[0] - 100.), (x, ys[ys.len() - 1] + 100.)], json!({ "offset": z, "width": 100 }));
    for l in rows.values() {
        let far = l.iter().map(|p| p.x).fold(f64::MIN, f64::max);
        if far > x + 100. {
            let y = l[0].y;
            let mut path = vec![(x, y)];
            // Around the stairs and lifts that stand in the row.
            let mut on: Vec<&[f64; 4]> = boxes.iter().filter(|b| b[1] < y + 200. && b[3] > y - 200. && b[0] > x && b[0] < far).collect();
            on.sort_by(|a, b| a[0].total_cmp(&b[0]));
            for b in on {
                let side = if b[1] > 900. { b[1] - 500. } else { b[3] + 500. };
                path.extend([(b[0] - 500., y), (b[0] - 500., side)]);
                if b[2] + 500. < far {
                    path.extend([(b[2] + 500., side), (b[2] + 500., y)]);
                }
            }
            if path[path.len() - 1].1 == y {
                path.push((far, y));
            }
            m.put("pipe", "pi-fire", &path, json!({ "offset": z, "width": 50, "flow": 1.33 * l.len() as f64 }));
        }
    }
    let _ = crate::mep::size(&mut m.d, main);
}

/// Once the beams have their sizes: ducts, pipes and trays that would run through one go under it, and
/// ceilings with all that hangs from them make room.
pub fn settle(d: &mut Doc) {
    // Drains hang clear of the floor over them, however thick it has become.
    let mut thick: std::collections::BTreeMap<Id, f64> = Default::default();
    for e in d.elems.values().filter(|e| e.cat == "floor") {
        let v = thick.entry(e.level).or_default();
        *v = v.max(d.thickness(e));
    }
    for e in d.elems.values_mut().filter(|e| e.ty == "pi-drain") {
        let n = |k: &str| e.p.get(k).and_then(|v| v.as_f64()).unwrap_or(0.);
        let to = -(thick.get(&e.level).copied().unwrap_or(0.) + n("width") / 2. + 20.);
        if n("offset") < 0. && n("offset") > to {
            e.p.insert("offset".into(), to.into());
        }
    }
    aside(d);
    free_doors(d);
    let beams: Vec<(P2, P2, f64, f64, f64)> = d.elems.values().filter(|e| e.cat == "beam" && e.path.len() > 1).map(|e| { let top = d.base(e); (e.path[0], e.path[e.path.len() - 1], top - d.num(e, "depth"), top, d.num(e, "width") / 2.) }).collect();
    let mut moved: Vec<(Id, f64)> = vec![];
    // What a ceiling at a height of a level has to come down to.
    let mut low: std::collections::BTreeMap<(Id, i64), f64> = Default::default();
    let ceilings: Vec<(Id, i64, Vec<P2>)> = d.elems.values().filter(|e| e.cat == "ceiling").map(|e| (e.level, d.num(e, "offset").round() as i64, e.path.clone())).collect();
    for e in d.elems.values().filter(|e| matches!(e.cat.as_str(), "duct" | "pipe" | "tray") && e.path.len() > 1) {
        let (w, half) = (d.num(e, "width") / 2., match e.cat.as_str() { "pipe" => d.num(e, "width") / 2., "duct" => d.num(e, "depth") / 2., _ => 100. });
        let z = d.base(e);
        let mut under = z;
        for (a, b, lo, hi, bw) in &beams {
            if under + half > lo - 5. && under - half < *hi && e.path.windows(2).any(|s| near(*a, *b, s[0], s[1]) < bw + w) {
                let to = under.min(lo - half - 20.);
                // Lower than a door nothing goes; there it has to go through the beam.
                if d.num(e, "offset") < 0. || d.num(e, "offset") - (z - to) - half > 2240. {
                    under = to;
                }
            }
        }
        let room = d.num(e, "offset") - (z - under);
        if under < z - 0.5 {
            moved.push((e.id, room.floor()));
            let mid = e.path[0].lerp(e.path[1], 0.5);
            for (l, c, _) in ceilings.iter().filter(|c| c.0 == e.level && (contains(&c.2, mid) || contains(&c.2, e.path[1]) || contains(&c.2, e.path[0]))) {
                let v = low.entry((*l, *c)).or_insert(f64::MAX);
                *v = v.min((room - half - 30.).floor());
            }
        }
    }
    for (id, z) in moved {
        d.elems.get_mut(&id).unwrap().p.insert("offset".into(), z.into());
    }
    let ids: Vec<Id> = d.elems.values().filter(|e| matches!(e.cat.as_str(), "ceiling" | "asset" | "room")).map(|e| e.id).collect();
    for ((level, was), to) in low {
        if to >= was as f64 {
            continue;
        }
        let by = to - was as f64;
        for id in &ids {
            let e = &d.elems[id];
            if e.level != level {
                continue;
            }
            let (key, v) = if e.cat == "room" { ("height", d.num(e, "height")) } else { ("offset", d.num(e, "offset")) };
            let top = if e.cat == "asset" { v + crate::assets::find(&e.ty).map_or(0., |a| a.size[2]) } else { v };
            if v > 1500. && (top - was as f64).abs() < 3. {
                d.elems.get_mut(id).unwrap().p.insert(key.into(), (v + by).round().into());
            }
        }
    }
    // Fire stays on its side of a wall, in the ducts too.
    crate::runs::dampers(d);
}
/// A column as an obstacle: its middle, half its sides, how it is turned, from where to where it stands.
struct Post {
    at: P2,
    half: P2,
    turn: f64,
    from: f64,
    to: f64,
}
impl Post {
    fn reach(&self) -> f64 {
        self.half.x.max(self.half.y)
    }
    /// Does a line that keeps `clear` to its sides run into it?
    fn stops(&self, a: P2, b: P2, clear: f64) -> bool {
        let [a, b] = [a, b].map(|p| (p - self.at).rotated(-self.turn));
        let (mut lo, mut hi) = (0_f64, 1_f64);
        for (p, q, h) in [(a.x, b.x, self.half.x + clear), (a.y, b.y, self.half.y + clear)] {
            let d = q - p;
            if d.abs() < 1e-9 {
                if p.abs() >= h {
                    return false;
                }
                continue;
            }
            let (s, t) = ((-h - p) / d, (h - p) / d);
            (lo, hi) = (lo.max(s.min(t)), hi.min(s.max(t)));
        }
        lo < hi
    }
}
fn posts(d: &Doc) -> Vec<Post> {
    d.elems.values().filter(|e| e.cat == "column").map(|e| { let z = d.base(e); Post { at: e.path[0], half: p2(d.num(e, "width") / 2., d.num(e, "depth") / 2.), turn: d.num(e, "rot").to_radians(), from: z, to: z + d.num(e, "height") } }).collect()
}

/// Pieces of runs that would go through a column step to its side; what hangs on them follows.
fn aside(d: &mut Doc) {
    let posts = posts(d);
    let runs: Vec<(Id, usize)> = d.elems.values().filter(|e| matches!(e.cat.as_str(), "duct" | "pipe" | "tray")).flat_map(|e| (1..e.path.len()).map(|i| (e.id, i))).collect();
    for (id, i) in runs {
        let e = &d.elems[&id];
        let (a, b, w, z) = (e.path[i - 1], e.path[i], d.num(e, "width") / 2., d.base(e));
        // Drains hang under the floor, between the columns of the storey below.
        let list: Vec<&Post> = posts.iter().filter(|p| z > p.from - 150. && z < p.to + 150.).collect();
        let side = (b - a).unit().left();
        let free = |by: f64| { let v = side * by; list.iter().all(|p| !p.stops(a + v, b + v, w + 15.)) };
        // What hangs on air and fire lines is served from less than a metre away.
        let steps = if matches!(e.ty.as_str(), "pi-fire" | "du-supply") { 30 } else { 40 };
        let Some(by) = (0..=steps).flat_map(|k| [k as f64 * 25., k as f64 * -25.]).find(|v| free(*v)) else { continue };
        if by == 0. {
            continue;
        }
        let v = side * by;
        let (ty, level) = (e.ty.clone(), e.level);
        for o in d.elems.values_mut().filter(|o| o.level == level && o.ty == ty && o.id != id && o.path.len() > 1) {
            for p in [0, o.path.len() - 1] {
                let q = o.path[p];
                if project(a, b, q).0.dist(q) < 60. {
                    o.path[p] = q + v;
                }
            }
        }
        let e = d.elems.get_mut(&id).unwrap();
        e.path[i - 1] = a + v;
        e.path[i] = b + v;
    }
}

/// Doors that a column blocks move along their wall.
fn free_doors(d: &mut Doc) {
    let posts = posts(d);
    let mut moves = vec![];
    for e in d.elems.values().filter(|e| e.cat == "door") {
        let Some(w) = e.host.and_then(|h| d.elems.get(&h)).filter(|w| w.path.len() == 2) else { continue };
        let z = d.base(w);
        let list: Vec<(P2, f64)> = posts.iter().filter(|p| z > p.from - 150. && z < p.to - 150.).map(|p| (p.at, p.reach())).collect();
        let (a, u, l) = (w.path[0], (w.path[1] - w.path[0]).unit(), w.path[0].dist(w.path[1]));
        let (at, half) = (d.num(e, "at"), d.num(e, "width") / 2.);
        let free = |s: f64| s > half + 100. && s < l - half - 100. && list.iter().all(|(p, h)| { let q = *p - a; (q.dot(u) - s).abs() > half + h + 60. || q.dot(u.left()).abs() > h + 700. });
        if free(at) {
            continue;
        }
        // Walls that end on this one, and what is in it already.
        let ends: Vec<f64> = d.elems.values().filter(|o| o.level == w.level && o.id != w.id && matches!(o.cat.as_str(), "wall" | "curtain")).flat_map(|o| o.path.clone()).filter(|p| project(w.path[0], w.path[1], *p).0.dist(*p) < 150.).map(|p| (p - a).dot(u)).collect();
        let others: Vec<(f64, f64)> = d.hosted(w.id).filter(|o| o.id != e.id).map(|o| (d.num(o, "at"), d.num(o, "width") / 2.)).collect();
        let fits = |s: f64| free(s) && ends.iter().all(|x| (x - s).abs() > half + 120. && (x - s).signum() == (x - at).signum()) && others.iter().all(|(o, h)| (o - s).abs() > h + half + 100.);
        if let Some(s) = (1..40).flat_map(|k| [at + k as f64 * 100., at - k as f64 * 100.]).find(|s| fits(*s)) {
            moves.push((e.id, s));
        }
    }
    for (id, s) in moves {
        d.elems.get_mut(&id).unwrap().p.insert("at".into(), s.round().into());
    }
}
/// How near two lines come to each other.
fn near(a: P2, b: P2, c: P2, d: P2) -> f64 {
    if line_hit(a, b - a, c, d - c).is_some_and(|(t, s)| (0.0..=1.0).contains(&t) && (0.0..=1.0).contains(&s)) {
        return 0.0;
    }
    [project(a, b, c).0.dist(c), project(a, b, d).0.dist(d), project(c, d, a).0.dist(a), project(c, d, b).0.dist(b)].into_iter().fold(f64::MAX, f64::min)
}

/// `door_wall`: the wall towards the corridor and where it begins; `ty`: the walls of the core.
#[allow(clippy::too_many_arguments)]
fn core_rooms(m: &mut Maker, core: (f64, f64), y: [f64; 2], door_wall: (Id, f64), clear: f64, (fits, house, goes_up, first): (bool, bool, bool, bool), tall: (f64, f64), ty: &str) {
    let (x, w) = core;
    let (corridor_wall, from) = door_wall;
    if w < 2900. {
        return;
    }
    let wall = |m: &mut Maker, x: f64| m.put("wall", ty, &[(x, y[0]), (x, y[1])], json!({ "height": clear }));
    wall(m, x);
    wall(m, x + w);
    m.hosted(corridor_wall, "door", if house { "d-single" } else { "d-fire" }, x - from + 1500., json!({}));
    room(m, [x, y[0], x + if house { w } else { 3000. }, y[1]], "계단실", clear);
    if fits && goes_up {
        flights(m, if house { "s-wood" } else { "s-conc" }, x, y, tall, ty);
    }
    if house || w < 8000. {
        return;
    }
    wall(m, x + 3000.);
    let lift = y[0] + 2400.;
    m.put("wall", ty, &[(x + 5400., y[0]), (x + 5400., y[1])], json!({ "height": clear }));
    m.put("wall", ty, &[(x + 3000., lift), (x + 5400., lift)], json!({ "height": clear }));
    m.hosted(corridor_wall, "door", "d-slide", x - from + 4200., json!({ "width": 1100, "material": "steel" }));
    room(m, [x + 3000., y[0], x + 5400., lift], "승강로", clear);
    room(m, [x + 3000., lift, x + 5400., y[1]], "샤프트", clear);
    if first {
        m.asset("lift", x + 4200., y[0] + 1200., 0., json!({}));
    }
    m.put("pipe", "pi-hot", &[(x + 3600., lift + 500.), (x + 3600., lift + 900.)], json!({ "offset": 300, "rise": clear - 300. }));
    m.put("pipe", "pi-cold", &[(x + 3400., lift + 500.), (x + 3400., lift + 900.)], json!({ "offset": 300, "rise": clear - 300. }));
    m.put("pipe", "pi-drain", &[(x + 3800., lift + 500.), (x + 3800., lift + 900.)], json!({ "offset": 300, "rise": clear - 300. }));
    m.asset("eps", x + 5100., lift + 900., 270., json!({}));
    // Toilets: women's and men's.
    let mid = (y[0] + y[1]) / 2.;
    m.hosted(corridor_wall, "door", "d-single", x - from + 5900. + (w - 5400. - 1000.) / 2., json!({}));
    let r = [x + 5400., y[0], x + w, y[1]];
    room(m, r, "화장실", clear);
    let n = ((w - 5400.) / 1100.) as usize;
    for i in 0..n {
        m.asset("toilet", r[0] + 700. + i as f64 * 1050., y[1] - 700., 0., json!({}));
        m.asset("basin", r[0] + 700. + i as f64 * 1050., mid, 0., json!({}));
    }
    // Water to both rows and drains from them, from the shaft on.
    let end = r[0] + 700. + n.saturating_sub(1) as f64 * 1050. + 200.;
    for (ty, at, high) in [("pi-cold", y[1] - 420., 1100.), ("pi-drain", y[1] - 560., -330.), ("pi-cold", mid + 260., 520.), ("pi-hot", mid + 330., 600.), ("pi-drain", mid + 120., -330.)] {
        let drain = ty == "pi-drain";
        m.put("pipe", ty, &[(x + 5460., at), (end, at)], json!({ "offset": high, "width": if drain { 100 } else { 32 }, "flow": n as f64 * if drain { 1.5 } else { 0.2 } }));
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
