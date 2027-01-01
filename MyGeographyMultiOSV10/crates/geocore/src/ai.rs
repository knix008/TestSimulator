//! The plan an AI answers with. The model never touches the program: it fills in a form (the schema
//! below), and everything in it is checked here and brought within bounds before anything is built.
//! Without a model a few rules read the wish by its words.
use crate::build::{MOST_HOUSES, MOST_RELIEF, RELIEF, SHAPES};
use crate::geo::Region;
use crate::R;
use serde_json::{json, Map, Value};

const MAPS: [(&str, &str); 5] = [("satellite", "esri-imagery"), ("street", "osm"), ("topographic", "opentopo"), ("light", "carto"), ("relief", "esri-topo")];
const SURFACES: [&str; 6] = ["map", "height", "slope", "aspect", "heat", "plain"];
const GROUNDS: [&str; 3] = ["real", "flat", "sea"];

/// Shows small models how an imagined place is put together.
const EXAMPLE: &str = r##"Example of a real place, for 'Table Mountain in the morning' (shortened): {"place":"Table Mountain, Cape Town, South Africa","lon":18.41,"lat":-33.96,"width_km":10,"height_km":10,"ground":"real","map":"satellite","surface":"map","exaggeration":1,"time":"08:30","relief":[],"buildings":[],"marks":[]}.
Example of made-up land, for 'an imaginary island with a hill and a lighthouse' (shortened): {"place":"","lon":0,"lat":0,"width_km":6,"height_km":6,"ground":"sea","map":"satellite","surface":"height","relief":[{"name":"island","kind":"plateau","east_m":0,"north_m":0,"radius_m":2200,"height_m":70,"length_m":0,"turn_deg":0,"roughness":0.4},{"name":"hill","kind":"hill","east_m":-500,"north_m":300,"radius_m":1200,"height_m":350,"length_m":0,"turn_deg":0,"roughness":0.5}],"buildings":[{"name":"lighthouse","shape":"round","east_m":1400,"north_m":-900,"width_m":12,"depth_m":12,"height_m":35,"base_m":0,"turn_deg":0,"taper":0.7,"color":"#f4f4f0"}]}. The sea is 40 m deep: an island starts with a plateau or hill of at least 70 m."##;

fn object(fields: &[(&str, Value)]) -> Value {
    let p: Map<String, Value> = fields.iter().map(|(k, v)| ((*k).to_string(), v.clone())).collect();
    json!({ "type": "object", "properties": p, "required": fields.iter().map(|f| f.0).collect::<Vec<_>>(), "additionalProperties": false })
}
/// The form, as JSON Schema that every service with structured answers takes: no bounds, no options.
pub fn schema() -> Value {
    let t = |d: &str| json!({ "type": "string", "description": d });
    let n = |d: &str| json!({ "type": "number", "description": d });
    let b = |d: &str| json!({ "type": "boolean", "description": d });
    let one = |l: &[&str], d: &str| json!({ "type": "string", "enum": l, "description": d });
    let list = |v: Value, d: &str| json!({ "type": "array", "items": v, "description": d });
    let east = || n("metres east of the middle of the area, negative is west");
    let north = || n("metres north of the middle of the area, negative is south");
    object(&[
        ("name", t("short title of the map")),
        ("summary", t("one or two sentences: what was made and why this way")),
        ("place", t("the real place to look up, as in an atlas, with its city or country; empty for made-up land or when the area stays")),
        ("lon", n("longitude of the middle of the area")),
        ("lat", n("latitude of the middle of the area")),
        ("width_km", n("west to east in kilometres, 0.5 to 200")),
        ("height_km", n("south to north in kilometres, 0.5 to 200, much like width_km; not a height above the sea")),
        ("ground", one(&GROUNDS, "real: the true heights of the place; flat: level ground; sea: open water, for made-up islands")),
        ("map", one(&MAPS.map(|m| m.0), "picture laid over the land")),
        ("surface", one(&SURFACES, "map: that picture; height: colours by height; slope: steepness; aspect: direction of slopes; heat: hours of sun; plain: plaster model")),
        ("exaggeration", n("heights times, 1 to 5; 1 for cities and steep mountains, 1.5 to 2 for gentle land")),
        ("contours", b("contour lines")),
        ("water_level_m", n("height of the water; 0 is the sea; higher to flood the land")),
        ("month_day", t("MM-DD")),
        ("time", t("local time HH:MM; a low sun in the morning or late afternoon shows the shape of the land")),
        ("camera_turn", n("direction the viewer looks, degrees clockwise from north")),
        ("camera_tilt", n("degrees down from the horizon: 25 to 35 for cities, 35 to 45 for mountains, 85 from above")),
        ("camera_distance", n("1.2 shows the whole area, 0.5 is close to its middle")),
        ("relief", list(object(&[
            ("name", t("what it is")), ("kind", one(&RELIEF, "hill, cone, crater (volcano with a hole), ridge, plateau: raise the land; basin: dig; level: make even")),
            ("east_m", east()), ("north_m", north()), ("radius_m", n("from its middle or line to where it ends")), ("height_m", n("how much higher, or deeper for a basin")),
            ("length_m", n("drawn out along a line, 0 for none")), ("turn_deg", n("direction of that line, clockwise from north")), ("roughness", n("0 smooth to 1 rugged")),
        ]), "changes of the land, in this order; empty for the land as it is")),
        ("buildings", list(object(&[
            ("name", t("what it is")), ("shape", one(&SHAPES, "outline")), ("east_m", east()), ("north_m", north()),
            ("width_m", n("west to east before turning")), ("depth_m", n("south to north before turning")), ("height_m", n("from its own foot to its roof")), ("base_m", n("height of its foot above the ground, to stack parts; else 0")),
            ("turn_deg", n("clockwise")), ("taper", n("size of the roof against the foot: 1 straight, 0.05 a spire or pyramid")), ("color", t("#rrggbb")),
        ]), "new buildings to put up; the real ones of a real place are there already")),
        ("marks", list(object(&[("name", t("what stands there")), ("lon", n("longitude")), ("lat", n("latitude"))]), "up to eight places worth pointing out")),
    ])
}

/// What the model is told, the form, and the present map written in the form.
pub fn question(language: &str, now: &Value) -> Value {
    let words = if language == "ko" { "Korean" } else { "English" };
    let system = format!("You plan 3D maps for a geography program. You are given a wish and answer with one JSON object that fills in the form; the program then fetches the real heights, map picture and buildings of the area and builds the 3D model.
Write name, summary and the names of things in {words}. Write place as an atlas would, so that a search finds it.
Choosing the area: 3 to 6 km for a city centre, 1 to 2 km for a single site, 8 to 15 km for a mountain, 20 to 60 km for a region or an island. Real buildings appear only up to 14 km. Keep the subject in the middle.
A wish that names an existing place is about a real place, also when it is a coast, a mountain or a city: ground is real, place has its name, relief and buildings stay empty unless the wish asks for something new there. Do not copy buildings that exist.
Made-up land: ground is sea for islands and coasts, flat for everything else; place is empty, lon and lat are 0 when the wish names no region; build the land from several relief entries that overlap (a big one, then smaller ones at its sides) with fitting radius and height, and choose surface height.
Buildings: positions are metres from the middle and must lie inside the area. Use real sizes (a storey is about 3.5 m). Make a landmark of several parts that share the same position, each with base_m at the top of the one below. Lay out a district as a grid with streets 15 to 30 m wide and varied heights and colours. At most 150 buildings.
Light: choose the date and time the wish suggests; else a clear late afternoon.
{EXAMPLE}
Numbers are plain numbers without units. Write name and summary in {words}. Answer with the JSON object only.");
    json!({ "system": system, "schema": schema(), "now": form_of(now) })
}

/// The map of the page (its document) in the words of the form; null: none.
pub fn form_of(d: &Value) -> Value {
    let Some(r) = region_of(d) else { return Value::Null };
    let round = |v: f64| (v * 10.0).round() / 10.0;
    let at = |x: &Value| { let [e, n] = r.to_xy(x["lon"].as_f64().unwrap_or(r.lon), x["lat"].as_f64().unwrap_or(r.lat)); (round(e), round(n)) };
    let all = |k: &str| d[k].as_array().cloned().unwrap_or_default();
    let n = |v: &Value, u: f64| v.as_f64().unwrap_or(u);
    let look = &d["look"];
    let m = n(&d["minutes"], 900.0) as i64;
    json!({
        "name": d["name"], "summary": "", "place": "", "lon": r.lon, "lat": r.lat, "width_km": r.w / 1000.0, "height_km": r.h / 1000.0,
        "ground": d["ground"].as_str().unwrap_or("real"), "map": MAPS.iter().find(|m| Some(m.1) == d["map"].as_str()).map_or("satellite", |m| m.0),
        "surface": look["mode"].as_str().unwrap_or("map"), "exaggeration": n(&look["up"], 1.0), "contours": look["contours"] == true, "water_level_m": n(&look["level"], 0.0),
        "month_day": d["date"].as_str().and_then(|t| t.get(5..)).unwrap_or("06-21"), "time": format!("{:02}:{:02}", m / 60, m % 60),
        "camera_turn": n(&d["camera"]["turn"], 20.0), "camera_tilt": n(&d["camera"]["tilt"], 36.0), "camera_distance": n(&d["camera"]["far"], 1.2),
        "relief": all("relief").iter().map(|f| { let (e, no) = at(f); json!({ "name": f["name"], "kind": f["kind"], "east_m": e, "north_m": no, "radius_m": f["r"], "height_m": f["h"], "length_m": n(&f["length"], 0.0), "turn_deg": n(&f["turn"], 0.0), "roughness": n(&f["rough"], 0.35) }) }).collect::<Vec<_>>(),
        "buildings": all("buildings").iter().map(|b| { let (e, no) = at(b); json!({ "name": b["name"], "shape": b["shape"], "east_m": e, "north_m": no, "width_m": b["w"], "depth_m": b["d"], "height_m": b["h"], "base_m": n(&b["from"], 0.0), "turn_deg": n(&b["turn"], 0.0), "taper": n(&b["taper"], 1.0), "color": b["color"] }) }).collect::<Vec<_>>(),
        "marks": all("marks").iter().map(|m| json!({ "name": m["name"], "lon": m["lon"], "lat": m["lat"] })).collect::<Vec<_>>(),
    })
}
fn region_of(d: &Value) -> Option<Region> {
    let r = &d["region"];
    Some(Region { lon: r["lon"].as_f64()?, lat: r["lat"].as_f64()?, w: r["w"].as_f64()?, h: r["h"].as_f64()? })
}

// ───────────── reading the answer

/// Small models write "12 km" or "0.5" where a number should be.
fn number(v: &Value) -> Option<f64> {
    match v {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => { let t = s.trim().replace(',', ""); let end = t.find(|c: char| !(c.is_ascii_digit() || matches!(c, '.' | '-' | '+'))).unwrap_or(t.len()); t[..end].parse().ok() }
        _ => None,
    }
    .filter(|n| n.is_finite())
}
fn words(v: &Value, most: usize) -> String {
    v.as_str().unwrap_or("").chars().filter(|c| !c.is_control()).take(most).collect::<String>().trim().to_string()
}
fn pick<'a>(v: &Value, list: &[&'a str], usual: &'a str) -> &'a str {
    let t = v.as_str().unwrap_or("").trim().to_lowercase();
    list.iter().find(|k| **k == t).copied().unwrap_or(usual)
}
fn month_day(t: &str) -> Option<String> {
    let (m, d) = t.trim().rsplit_once('-')?;
    let (m, d): (u32, u32) = (m.rsplit('-').next()?.parse().ok()?, d.parse().ok()?);
    ((1..=12).contains(&m) && (1..=[31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m as usize - 1]).contains(&d)).then(|| format!("{m:02}-{d:02}"))
}
fn clock(t: &str) -> Option<i64> {
    let mut p = t.trim().split(':');
    let (h, m): (i64, i64) = (p.next()?.trim().parse().ok()?, p.next().unwrap_or("0").trim().parse().ok()?);
    ((0..24).contains(&h) && (0..60).contains(&m)).then_some(h * 60 + m)
}

/// An answer → a plan with every value in its bounds. Positions stay metres from the middle (x east,
/// y north) until the place is known: see `place`. `now`: the present map, for what was left out.
pub fn read(answer: &str, now: &Value) -> R<Value> {
    let (a, b) = (answer.find('{').ok_or("the answer has no plan")?, answer.rfind('}').ok_or("the answer has no plan")?);
    let v: Value = serde_json::from_str(answer.get(a..=b).ok_or("the answer has no plan")?).map_err(|e| format!("the answer is not a plan: {e}"))?;
    let was = form_of(now);
    // A field that is missing keeps what the present map has.
    let f = |k: &str| match &v[k] { Value::Null => was[k].clone(), x => x.clone() };
    let n = |k: &str, usual: f64, lo: f64, hi: f64| number(&f(k)).unwrap_or(usual).clamp(lo, hi);
    if !["place", "lon", "ground", "buildings", "relief", "surface", "name"].iter().any(|k| !v[*k].is_null()) {
        return Err("the answer has no plan".into());
    }
    let w = n("width_km", 8.0, 0.5, 200.0) * 1000.0;
    let h = n("height_km", w / 1000.0, 0.5, 200.0) * 1000.0;
    // A strip of land is a slip of the model, not a wish.
    let (w, h) = (w.min(h * 3.0), h.min(w * 3.0));
    let at = number(&f("lon")).zip(number(&f("lat"))).filter(|(x, y)| x.abs() <= 180.0 && y.abs() <= 84.0 && (*x != 0.0 || *y != 0.0));
    let ground = pick(&f("ground"), &GROUNDS, "real");
    let relief: Vec<Value> = f("relief").as_array().into_iter().flatten().take(MOST_RELIEF).filter_map(|r| {
        let g = |k: &str, u: f64, lo: f64, hi: f64| number(&r[k]).unwrap_or(u).clamp(lo, hi);
        let (x, y) = (number(&r["east_m"])?, number(&r["north_m"])?);
        (x.abs() <= w && y.abs() <= h).then(|| json!({ "name": words(&r["name"], 60), "kind": pick(&r["kind"], &RELIEF, "hill"), "x": x, "y": y, "r": g("radius_m", w / 6.0, 10.0, 200_000.0), "h": g("height_m", 100.0, 0.0, 9000.0), "length": g("length_m", 0.0, 0.0, 400_000.0), "turn": g("turn_deg", 0.0, -360.0, 360.0), "rough": g("roughness", 0.35, 0.0, 1.0) }))
    }).collect();
    let given = f("buildings").as_array().map_or(0, Vec::len);
    let houses: Vec<Value> = f("buildings").as_array().into_iter().flatten().take(MOST_HOUSES).filter_map(|b| {
        let g = |k: &str, u: f64, lo: f64, hi: f64| number(&b[k]).unwrap_or(u).clamp(lo, hi);
        let (x, y, bw, bd) = (number(&b["east_m"])?, number(&b["north_m"])?, g("width_m", 30.0, 2.0, 3000.0), g("depth_m", 30.0, 2.0, 3000.0));
        let half = bw.hypot(bd) / 2.0;
        let color = b["color"].as_str().filter(|c| crate::build::colour(c).is_some()).unwrap_or("#c9c4ba");
        (x.abs() + half <= w / 2.0 && y.abs() + half <= h / 2.0).then(|| json!({ "name": words(&b["name"], 60), "shape": pick(&b["shape"], &SHAPES, "box"), "x": x, "y": y, "w": bw, "d": bd, "h": g("height_m", 20.0, 2.0, 2000.0), "from": g("base_m", 0.0, 0.0, 2000.0), "turn": g("turn_deg", 0.0, -360.0, 360.0), "taper": g("taper", 1.0, 0.02, 1.6), "color": color.to_lowercase() }))
    }).collect();
    let marks: Vec<Value> = f("marks").as_array().into_iter().flatten().take(8).filter_map(|m| {
        let (x, y) = (number(&m["lon"])?, number(&m["lat"])?);
        let name = words(&m["name"], 60);
        (!name.is_empty() && x.abs() <= 180.0 && y.abs() <= 84.0).then(|| json!({ "name": name, "lon": x, "lat": y }))
    }).collect();
    let mut mode = pick(&f("surface"), &SURFACES, "map");
    // A photo of the real place would lie about land that was made up.
    if ground == "sea" && mode == "map" {
        mode = "height";
    }
    Ok(json!({
        "name": words(&f("name"), 80), "summary": words(&v["summary"], 500), "place": if ground == "real" || (ground == "flat" && at.is_none()) { words(&v["place"], 120) } else { String::new() },
        "at": at.map(|(x, y)| json!({ "lon": x, "lat": y })), "w": w.round(), "h": h.round(), "ground": ground,
        "map": MAPS.iter().find(|m| m.0 == pick(&f("map"), &MAPS.map(|m| m.0), "satellite")).map(|m| m.1),
        "look": { "mode": mode, "up": n("exaggeration", 1.0, 0.5, 5.0), "contours": f("contours") == true, "level": n("water_level_m", 0.0, -500.0, 9000.0) },
        "date": f("month_day").as_str().and_then(month_day).unwrap_or_else(|| "06-21".into()), "minutes": f("time").as_str().and_then(clock).unwrap_or(960),
        "camera": { "x": 0, "y": 0, "turn": n("camera_turn", 20.0, -360.0, 360.0).rem_euclid(360.0), "tilt": n("camera_tilt", 34.0, 18.0, 89.0), "far": n("camera_distance", 1.1, 0.15, 2.0) },
        "left": given - houses.len(), "relief": relief, "buildings": houses, "marks": marks,
    }))
}

/// Metres from the middle → longitude and latitude, once the middle is known.
pub fn place(plan: &Value, lon: f64, lat: f64) -> R<Value> {
    let r = Region { lon, lat, w: plan["w"].as_f64().ok_or("no plan")?, h: plan["h"].as_f64().ok_or("no plan")? };
    let put = |k: &str| plan[k].as_array().into_iter().flatten().enumerate().map(|(i, x)| {
        let mut x = x.clone();
        let [a, b] = r.to_lonlat(x["x"].as_f64().unwrap_or(0.0), x["y"].as_f64().unwrap_or(0.0));
        if let Some(o) = x.as_object_mut() {
            o.remove("x");
            o.remove("y");
            o.insert("id".into(), json!(format!("{}{}", &k[..1], i + 1)));
            o.insert("lon".into(), json!((a * 1e6).round() / 1e6));
            o.insert("lat".into(), json!((b * 1e6).round() / 1e6));
        }
        x
    }).collect::<Vec<_>>();
    Ok(json!({ "region": { "lon": lon, "lat": lat, "w": r.w, "h": r.h }, "relief": put("relief"), "buildings": put("buildings"),
        "marks": plan["marks"].as_array().into_iter().flatten().filter(|m| { let [x, y] = r.to_xy(m["lon"].as_f64().unwrap_or(0.0), m["lat"].as_f64().unwrap_or(0.0)); x.abs() <= r.w / 2.0 && y.abs() <= r.h / 2.0 }).collect::<Vec<_>>() }))
}

// ───────────── without a model

/// Each number with the word behind it: "300m", "5 km", "12월", "20층".
fn numbers(t: &str) -> Vec<(f64, String)> {
    let c: Vec<char> = t.chars().collect();
    let (mut i, mut out) = (0, vec![]);
    while i < c.len() {
        if !c[i].is_ascii_digit() { i += 1; continue; }
        let from = i;
        while i < c.len() && (c[i].is_ascii_digit() || c[i] == '.' || c[i] == ':') { i += 1; }
        let v: String = c[from..i].iter().collect();
        while i < c.len() && c[i] == ' ' { i += 1; }
        let unit: String = c[i..].iter().take_while(|x| x.is_alphabetic() || **x == '×').collect();
        if let Some((h, m)) = v.split_once(':') {
            if let (Ok(h), Ok(m)) = (h.parse::<f64>(), m.parse::<f64>()) { out.push((h + m / 60.0, "시".into())); }
        } else if let Ok(v) = v.parse() { out.push((v, unit)); }
    }
    out
}
const SAID: &[(&str, &str, &str)] = &[
    ("경사", "surface", "slope"), ("slope", "surface", "slope"), ("steep", "surface", "slope"), ("햇빛 시간", "surface", "heat"), ("일조", "surface", "heat"), ("hours of sun", "surface", "heat"),
    ("석고", "surface", "plain"), ("plaster", "surface", "plain"), ("높이 색", "surface", "height"), ("height colour", "surface", "height"), ("height color", "surface", "height"),
    ("위성", "map", "satellite"), ("항공 사진", "map", "satellite"), ("satellite", "map", "satellite"), ("도로 지도", "map", "street"), ("street map", "map", "street"), ("지형도", "map", "topographic"), ("topographic", "map", "topographic"),
    ("해돋이", "time", "06:00"), ("일출", "time", "06:00"), ("sunrise", "time", "06:00"), ("아침", "time", "08:30"), ("morning", "time", "08:30"), ("정오", "time", "12:00"), ("noon", "time", "12:00"), ("저녁", "time", "18:30"), ("해질", "time", "18:30"), ("노을", "time", "18:30"), ("sunset", "time", "18:30"), ("evening", "time", "18:30"), ("야경", "time", "21:00"), ("밤", "time", "21:00"), ("night", "time", "21:00"), ("오후", "time", "15:30"), ("afternoon", "time", "15:30"),
    ("봄", "month_day", "04-15"), ("spring", "month_day", "04-15"), ("여름", "month_day", "07-15"), ("summer", "month_day", "07-15"), ("가을", "month_day", "10-20"), ("autumn", "month_day", "10-20"), ("겨울", "month_day", "12-21"), ("winter", "month_day", "12-21"), ("동지", "month_day", "12-21"), ("하지", "month_day", "06-21"), ("등고선", "contours", ""),
];
/// Words of a wish that are not the name of a place.
const OTHER: &[&str] = &["함께", "바꿔", "바꾸고", "바꿔줘", "heights", "times", "from", "3d", "지도", "지도를", "지도로", "모형", "모형을", "만들어", "만들기", "만들어줘", "보여", "보여줘", "주세요", "줘", "해줘", "해", "으로", "위에", "가운데", "가운데에", "옆에", "근처", "근처에", "주변", "그리고", "높이", "높이의", "크기", "크기로", "세워", "세우고", "세워줘", "지어", "지어줘", "추가", "추가해", "넣어", "넣어줘", "건물", "건물을", "타워", "타워를", "탑", "탑을", "빌딩", "빌딩을", "가상", "가상의", "상상", "상상의", "배로", "배", "과장", "물이", "물에", "잠기면", "잠긴", "홍수", "차오른", "contours", "contour", "lines", "with", "a", "an", "the", "of", "in", "at", "on", "and", "to", "me", "show", "make", "build", "map", "model", "tower", "building", "high", "tall", "please", "put", "add", "flooded", "imaginary"];
fn bare(w: &str) -> String {
    let count = |t: &str| t.chars().count();
    for end in ["에서", "에다", "을", "를", "의", "은", "는", "에", "도로", "로", "이", "가"] {
        if let Some(r) = w.strip_suffix(end) {
            if count(r) >= if matches!(end, "로" | "이" | "가" | "도로") { 3 } else { 2 } { return r.to_string(); }
        }
    }
    w.to_string()
}

/// Reads the wish by its words: place, size, season, time, look, water, one tower, a made-up island.
pub fn offline(wish: &str, now: &Value) -> R<Value> {
    let low = wish.to_lowercase();
    let has = |l: &[&str]| l.iter().any(|w| low.contains(w));
    let mut form = form_of(now);
    let refine = !form.is_null();
    if !refine { form = json!({ "width_km": 8.0, "month_day": "06-10", "time": "16:30", "buildings": [], "relief": [], "marks": [] }); }
    let mut rest = low.clone();
    let mut said = 0;
    for (w, k, v) in SAID.iter().copied() {
        if low.contains(w) {
            form[k] = if k == "contours" { json!(true) } else { json!(v) };
            rest = rest.replace(w, " ");
            said += 1;
        }
    }
    if low.contains("contour") { form["contours"] = json!(true); said += 1; }
    let built = has(&["타워", "탑을", "탑 ", "빌딩", "건물을", "tower", "building", "skyscraper"]);
    let water = has(&["물이", "물에", "잠기", "잠긴", "홍수", "해수면", "차오", "flood", "water level", "sea level"]);
    let (mut tall, mut month, mut day) = (None, None, None);
    for (v, unit) in numbers(&low) {
        let is = |l: &[&str]| l.iter().any(|u| unit.starts_with(u));
        let mut ok = true;
        if is(&["km", "킬로"]) { form["width_km"] = json!(v); form["height_km"] = json!(v); }
        else if is(&["층", "stor", "floor"]) { tall = Some(v * 3.6); }
        else if is(&["배", "times", "x", "×"]) { form["exaggeration"] = json!(v); }
        else if is(&["월"]) { month = Some(v); }
        else if is(&["일"]) { day = Some(v); }
        else if is(&["시", "pm", "am", "o"]) { let h = if (is(&["pm"]) || has(&["오후", "저녁", "밤"])) && v < 12.0 { v + 12.0 } else { v }; form["time"] = json!(format!("{:02}:{:02}", h as i64, (h.fract() * 60.0).round() as i64)); }
        else if is(&["m", "미터"]) { if water && !built { form["water_level_m"] = json!(v); } else { tall = Some(v); } }
        else { ok = false; }
        said += i32::from(ok);
    }
    if let Some(m) = month { form["month_day"] = json!(format!("{:02}-{:02}", m as i64, day.unwrap_or(15.0) as i64)); }
    let made_up = has(&["가상", "상상", "imaginary", "made-up", "fantasy"]);
    if made_up {
        if built && number(&form["width_km"]) == Some(8.0) { form["width_km"] = json!(5.0); form["height_km"] = json!(5.0); }
        let isle = has(&["섬", "바다", "island", "sea"]);
        let w = number(&form["width_km"]).unwrap_or(8.0) * 1000.0;
        let kind = if has(&["화산", "분화구", "volcano", "crater"]) { "crater" } else if has(&["능선", "산맥", "ridge", "range"]) { "ridge" } else { "cone" };
        let big = tall.filter(|_| !built).unwrap_or(w * 0.11);
        form["ground"] = json!(if isle { "sea" } else { "flat" });
        form["surface"] = json!("height");
        form["relief"] = json!([
            { "name": "", "kind": "hill", "east_m": 0, "north_m": 0, "radius_m": w * 0.42, "height_m": big * 0.35 + 50.0, "roughness": 0.7 },
            { "name": "", "kind": kind, "east_m": 0, "north_m": 0, "radius_m": w * 0.27, "height_m": big, "length_m": if kind == "ridge" { w * 0.4 } else { 0.0 }, "turn_deg": 60, "roughness": 0.5 },
            { "name": "", "kind": "hill", "east_m": w * 0.2, "north_m": -w * 0.16, "radius_m": w * 0.13, "height_m": big * 0.3, "roughness": 0.6 }]);
        said += 1;
    }
    if built {
        let h = tall.unwrap_or(120.0);
        let w = (h * 0.16).clamp(14.0, 70.0);
        let name = if wish.is_ascii() { "New tower" } else { "새 타워" };
        let part = |i: u8, k: f64, from: f64, to: f64, taper: f64| json!({ "name": format!("{name} {i}"), "shape": "box", "east_m": 0, "north_m": 0, "width_m": w * k, "depth_m": w * k, "height_m": h * (to - from), "base_m": h * from, "taper": taper, "color": "#9fb4c4" });
        let mut l = form["buildings"].as_array().cloned().unwrap_or_default();
        l.extend([part(1, 1.0, 0.0, 0.55, 1.0), part(2, 0.78, 0.55, 0.88, 1.0), part(3, 0.5, 0.88, 1.0, 0.1)]);
        form["buildings"] = json!(l);
        if !refine && !made_up && number(&form["width_km"]) == Some(8.0) { form["width_km"] = json!(3.0); form["height_km"] = json!(3.0); }
        said += 1;
    }
    let place: Vec<String> = rest.split(|c: char| c.is_whitespace() || matches!(c, ',' | '.' | '!' | '?' | '·')).filter(|w| !w.is_empty() && !w.starts_with(|c: char| c.is_ascii_digit()) && !OTHER.contains(w)).map(bare).filter(|w| !OTHER.contains(&w.as_str())).collect();
    // Nothing was said about the size: the place has one of its own.
    let fit = !refine && !made_up && !built && !numbers(&low).iter().any(|n| n.1.starts_with("km") || n.1.starts_with("킬로"));
    let place = if made_up || (refine && said > 0) { String::new() } else { place.join(" ") };
    if place.is_empty() && said == 0 {
        return Err("the wish names no place".into());
    }
    if place.is_empty() && !refine && !made_up {
        return Err("the wish names no place".into());
    }
    form["place"] = json!(place);
    form["name"] = if place.is_empty() && refine { form["name"].clone() } else { json!(if place.is_empty() { wish.chars().take(40).collect() } else { place }) };
    let mut p = read(&form.to_string(), &Value::Null)?;
    p["fit"] = json!(fit);
    Ok(p)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_form_is_strict_everywhere() {
        // Services refuse a form in which a field may be missing or others may appear.
        fn walk(v: &Value) {
            if v["type"] == "object" {
                assert_eq!(v["additionalProperties"], false);
                let (p, r) = (v["properties"].as_object().unwrap(), v["required"].as_array().unwrap());
                assert_eq!(p.len(), r.len());
                p.values().for_each(walk);
            }
            if v["type"] == "array" { walk(&v["items"]); }
            for k in ["minimum", "maximum", "nullable", "maxItems"] { assert!(v.get(k).is_none()); }
        }
        let q = question("ko", &Value::Null);
        walk(&q["schema"]);
        assert!(q["system"].as_str().unwrap().contains("Korean") && q["now"].is_null());
    }
    #[test]
    fn a_plan_is_brought_within_bounds() {
        let p = read("Here it is:\n```json\n{\"name\":\"t\",\"place\":\"Seoul\",\"lon\":\"126.98\",\"lat\":37.57,\"width_km\":\"4 km\",\"height_km\":9999,\"surface\":\"nonsense\",\"exaggeration\":50,\"month_day\":\"2027-13-40\",\"time\":\"25:00\",\"buildings\":[{\"name\":\"a\",\"east_m\":0,\"north_m\":0,\"width_m\":20,\"depth_m\":20,\"height_m\":1e9,\"color\":\"red\"},{\"name\":\"outside\",\"east_m\":9000,\"north_m\":0}]}\n```", &Value::Null).unwrap();
        assert_eq!((p["w"].as_f64(), p["h"].as_f64(), p["look"]["mode"].as_str(), p["look"]["up"].as_f64()), (Some(4000.0), Some(12000.0), Some("map"), Some(5.0)));
        assert_eq!((p["date"].as_str(), p["minutes"].as_i64(), p["left"].as_i64()), (Some("06-21"), Some(960), Some(1)));
        assert_eq!((p["buildings"][0]["h"].as_f64(), p["buildings"][0]["color"].as_str(), p["buildings"][0]["shape"].as_str()), (Some(2000.0), Some("#c9c4ba"), Some("box")));
        for bad in ["", "no", "{}", "{\"a\":1}", "}{", "{\"name\":"] { assert!(read(bad, &Value::Null).is_err(), "{bad}"); }
    }
    #[test]
    fn a_plan_lands_where_it_should_and_reads_back() {
        let p = read(r##"{"name":"섬","place":"","lon":0,"lat":0,"ground":"sea","surface":"map","width_km":6,"height_km":6,"relief":[{"name":"산","kind":"crater","east_m":1000,"north_m":-500,"radius_m":900,"height_m":700}],"buildings":[{"name":"등대","shape":"round","east_m":-800,"north_m":600,"width_m":10,"depth_m":10,"height_m":40,"color":"#FFFFFF"}],"marks":[]}"##, &Value::Null).unwrap();
        assert!(p["at"].is_null() && p["look"]["mode"] == "height");
        let d = place(&p, 127.0, 37.0).unwrap();
        let r = Region { lon: 127.0, lat: 37.0, w: 6000.0, h: 6000.0 };
        let [x, y] = r.to_xy(d["relief"][0]["lon"].as_f64().unwrap(), d["relief"][0]["lat"].as_f64().unwrap());
        assert!((x - 1000.0).abs() < 0.2 && (y + 500.0).abs() < 0.2, "{x} {y}");
        let mut now = d.clone();
        now["name"] = json!("섬"); now["ground"] = json!("sea"); now["look"] = p["look"].clone(); now["date"] = json!("2027-06-21");
        let f = form_of(&now);
        assert!((f["buildings"][0]["east_m"].as_f64().unwrap() + 800.0).abs() < 0.2 && f["month_day"] == "06-21" && f["surface"] == "height");
        // An answer that says only what changes keeps the rest.
        let long = read(r#"{"name":"x","width_km":15,"height_km":200}"#, &Value::Null).unwrap();
        assert_eq!((long["w"].as_f64(), long["h"].as_f64()), (Some(15000.0), Some(45000.0)));
        let q = read(r#"{"name":"섬 2","water_level_m":30}"#, &now).unwrap();
        assert!(q["relief"].as_array().unwrap().len() == 1 && q["look"]["level"] == 30.0 && q["w"] == 6000.0);
    }
    #[test]
    fn rules_read_a_wish() {
        let r = |t: &str| offline(t, &Value::Null).unwrap();
        let p = r("설악산을 가을 아침, 12km 크기로 등고선과 함께");
        assert_eq!((p["place"].as_str().unwrap().split(' ').next(), p["date"].as_str(), p["minutes"].as_i64(), p["w"].as_f64(), p["look"]["contours"].as_bool()), (Some("설악산"), Some("10-20"), Some(510), Some(12000.0), Some(true)));
        let p = r("서울 여의도에 300m 타워를 세워줘");
        assert_eq!((p["place"].as_str(), p["buildings"].as_array().map(Vec::len)), (Some("서울 여의도"), Some(3)));
        let p = r("Show me Matterhorn at sunset, heights 2 times");
        assert_eq!((p["minutes"].as_i64(), p["look"]["up"].as_f64()), (Some(1110), Some(2.0)));
        assert!(p["place"].as_str().unwrap().contains("matterhorn"));
        let p = r("가상의 화산섬");
        assert!(p["ground"] == "sea" && p["relief"][1]["kind"] == "crater" && p["place"] == "");
        assert!(offline("", &Value::Null).is_err() && offline("만들어 줘", &Value::Null).is_err());
        let now = json!({ "name": "서울", "region": { "lon": 127.0, "lat": 37.5, "w": 4000.0, "h": 4000.0 }, "look": { "mode": "map" } });
        let p = offline("밤으로 바꾸고 50층 건물을 추가", &now).unwrap();
        assert!(p["minutes"] == 1260 && p["buildings"].as_array().unwrap().len() == 3 && p["w"] == 4000.0 && p["name"] == "서울" && p["at"]["lon"] == 127.0);
    }
}
