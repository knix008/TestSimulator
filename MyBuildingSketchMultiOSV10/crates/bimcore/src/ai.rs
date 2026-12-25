//! What an AI is asked for and how its answer is read. The answer is a scheme (gen.rs), never code.
//! Without an AI, `offline` reads the wish by its words.
use crate::gen::{self, Scheme, Wing};
use serde_json::{json, Value};

/// The instructions for the model. `korean`: the language of names.
pub fn instructions(korean: bool) -> String {
    let uses: Vec<String> = gen::USES.iter().map(|u| format!("{} ({})", u.0, if u.2 > 0. { "rooms along a corridor" } else { "one open hall" })).collect();
    format!(
        "You are an architect. Turn the wish into a building scheme and answer with JSON only, no other text.\n\
        {{\"name\": string, \"storey\": storey height in mm (2800-6000), \"garden\": bool, \"services\": bool, \"wings\": [ {{\"use\", \"x\", \"y\", \"w\", \"d\", \"rot\", \"from\", \"floors\", \"facade\", \"roof\", \"wall\"}} ]}}\n\
        Lengths are millimetres. x, y is the south-west corner of a wing, w its length along x (12000-120000), d its depth along y; rot turns it about that corner in degrees.\n\
        from is the first storey: 0 ground, -1 basement. floors counts storeys. Wings on the same storeys must not overlap; leave 600 between neighbours. A wing above another starts at the storey where the lower one ends.\n\
        use: {}.\nfacade: {}. roof: {} (none when another wing stands on it). wall: {}.\n\
        Wings with a corridor need d of at least 13000. Use 2 to 6 wings, each with a purpose, and write the name in {}.",
        uses.join(", "),
        gen::FACADES.join(", "),
        gen::ROOFS.join(", "),
        gen::WALLS.join(", "),
        if korean { "Korean" } else { "English" }
    )
}

/// The shape of the answer, for services that accept one.
pub fn schema() -> Value {
    let num = json!({"type": "number"});
    let pick = |v: Vec<&str>| json!({"type": "string", "enum": v});
    json!({
        "type": "object", "additionalProperties": false, "required": ["name", "storey", "garden", "services", "wings"],
        "properties": {
            "name": {"type": "string"}, "storey": num, "garden": {"type": "boolean"}, "services": {"type": "boolean"},
            "wings": {"type": "array", "items": {
                "type": "object", "additionalProperties": false,
                "required": ["use", "x", "y", "w", "d", "rot", "from", "floors", "facade", "roof", "wall"],
                "properties": {
                    "use": pick(gen::USES.iter().map(|u| u.0).collect()), "x": num, "y": num, "w": num, "d": num, "rot": num,
                    "from": {"type": "integer"}, "floors": {"type": "integer"},
                    "facade": pick(gen::FACADES.to_vec()), "roof": pick(gen::ROOFS.to_vec()), "wall": pick(gen::WALLS.to_vec())
                }
            }}
        }
    })
}

/// Reads a scheme out of an answer, also when there is text or a code fence around it.
pub fn read(answer: &str) -> Result<Scheme, String> {
    let from = answer.find('{').ok_or("the answer holds no scheme")?;
    let mut de = serde_json::Deserializer::from_str(&answer[from..]).into_iter::<Value>();
    let v = de.next().ok_or("the answer holds no scheme")?.map_err(|e| format!("the scheme cannot be read: {e}"))?;
    let mut s: Scheme = serde_json::from_value(v).map_err(|e| format!("the scheme cannot be read: {e}"))?;
    gen::tidy(&mut s)?;
    Ok(s)
}

/// A number written as a word at the end of a text: "six", "twenty-four", "다섯".
fn spelled(head: &str) -> Option<f64> {
    const WORDS: [&str; 20] = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"];
    const TENS: [(&str, f64); 3] = [("twenty", 20.), ("thirty", 30.), ("forty", 40.)];
    const KOREAN: [&str; 10] = ["한", "두", "세", "네", "다섯", "여섯", "일곱", "여덟", "아홉", "열"];
    let mut back = head.rsplit(|c: char| !c.is_alphabetic());
    let last = back.next()?;
    if let Some(i) = KOREAN.iter().position(|w| *w == last) {
        return Some(i as f64 + 1.);
    }
    if let Some(t) = TENS.iter().find(|t| t.0 == last) {
        return Some(t.1);
    }
    let one = WORDS.iter().position(|w| *w == last)? as f64 + 1.;
    let tens = back.next().and_then(|w| TENS.iter().find(|t| t.0 == w)).map_or(0., |t| t.1);
    Some(if one < 10. { tens + one } else { one })
}

/// The number written just before one of the words ("5층", "12 floors").
fn number(text: &str, words: &[&str]) -> Option<f64> {
    words.iter().find_map(|w| {
        text.match_indices(w).find_map(|(i, _)| {
            let head = text[..i].trim_end_matches([' ', '-']);
            let digits: String = head.chars().rev().take_while(|c| c.is_ascii_digit() || *c == '.').collect::<Vec<_>>().into_iter().rev().collect();
            digits.parse().ok().or_else(|| spelled(head))
        })
    })
}

/// A scheme from the words of a wish, without any AI.
pub fn offline(wish: &str) -> Scheme {
    let t = wish.to_lowercase();
    let has = |w: &[&str]| w.iter().any(|w| t.contains(w));
    let known: &[(&str, &[&str])] = &[
        ("hospital", &["병원", "의원", "보건", "요양", "hospital", "clinic"]),
        ("school", &["학교", "유치원", "학원", "교육", "school", "kindergarten"]),
        ("hotel", &["호텔", "리조트", "기숙사", "숙소", "hotel", "resort", "dormitory"]),
        ("apartment", &["아파트", "공동주택", "빌라", "오피스텔", "apartment", "flats"]),
        ("lab", &["연구", "실험", "laborator", "research"]),
        ("shop", &["상가", "쇼핑", "매장", "마트", "shop", "mall", "retail"]),
        ("library", &["도서관", "library"]),
        ("gallery", &["미술관", "전시", "박물관", "museum", "gallery"]),
        ("hall", &["공연", "극장", "강당", "교회", "성당", "theatre", "theater", "concert", "church"]),
        ("gym", &["체육관", "수영장", "gym", "sports"]),
        ("factory", &["공장", "물류", "창고", "factory", "warehouse"]),
        ("office", &["사무", "오피스", "사옥", "업무", "office", "headquarters"]),
        ("house", &["주택", "집", "별장", "전원", "house", "home", "villa"]),
    ];
    let mut uses: Vec<&str> = known.iter().filter(|(_, w)| has(w)).map(|(u, _)| *u).collect();
    if uses.len() > 1 {
        uses.retain(|u| *u != "house" || !has(&["공동주택"]));
    }
    if uses.is_empty() {
        uses.push("office");
    }
    let below = t.find("지하").and_then(|i| number(&t[i..], &["층"])).or_else(|| number(&t, &["basement", "underground"])).unwrap_or(0.);
    let above = t.find("지상").and_then(|i| number(&t[i..], &["층"])).or_else(|| number(&t, &["층", "storey", "stories", "story", "floor"]));
    let floors = above.unwrap_or(match uses[0] { "house" => 2., "gym" | "hall" | "factory" | "gallery" => 1., "apartment" => 12., _ => 4. }).clamp(1., 40.) as u32;
    let facade = if has(&["유리", "커튼월", "glass"]) { "glass" } else if has(&["통창", "전면창", "panoram"]) { "tall" } else { "window" };
    let roof = if has(&["박공", "gable"]) { "gable" } else if has(&["옥상 정원", "옥상정원", "녹화", "green roof", "roof garden"]) { "green" } else if has(&["모임", "hip roof"]) || uses[0] == "house" { "hip" } else { "flat" };
    let wall = if has(&["벽돌", "brick"]) { "brick" } else if has(&["목조", "나무", "목재", "timber", "wood"]) { "wood" } else if has(&["석재", "돌", "stone"]) { "stone" } else { "white" };
    // A floor area ("3000㎡", "100평") sets the size, otherwise what is usual.
    let area = number(&t, &["㎡", "m2", "m²", "제곱"]).or_else(|| number(&t, &["평"]).map(|p| p * 3.3058));
    let mut wings = vec![];
    let mut x = 0.;
    for (i, u) in uses.iter().take(4).enumerate() {
        let open = gen::USES.iter().any(|v| v.0 == *u && v.2 == 0.);
        let mut d = if *u == "house" { 10000. } else if open { 22000. } else { 17000. };
        let floors = if open { floors.min(3) } else { floors };
        let w = match area {
            Some(a) => {
                let each = a * 1e6 / uses.len().min(4) as f64 / floors as f64;
                if each < 12000. * d {
                    d = (each / 14000.).max(9000.);
                }
                (each / d).clamp(12000., 110_000.)
            }
            None => if *u == "house" { 16000. } else if open { 32000. } else { 42000. },
        };
        wings.push(Wing { usage: (*u).into(), x, w, d, y: if i % 2 == 1 { 3000. } else { 0. }, floors, facade: facade.into(), roof: roof.into(), wall: wall.into(), ..Default::default() });
        x += w + 800.;
    }
    if below > 0. || has(&["주차", "parking"]) {
        let n = below.clamp(1., 4.) as u32;
        let w = Wing { usage: "parking".into(), from: -(n as i32), floors: n, facade: "blank".into(), roof: "none".into(), ..wings[0].clone() };
        wings.push(w);
    }
    let mut s = Scheme { name: wish.chars().take(40).collect(), storey: if uses[0] == "house" || uses[0] == "apartment" { 3200. } else { 3900. }, wings, ..Default::default() };
    gen::tidy(&mut s).expect("made of known parts");
    s
}

/// What an AI has to know to change the building: the words it may use and the elements at hand.
pub fn edit_question(d: &crate::model::Doc, ids: &[crate::model::Id], level: crate::model::Id, korean: bool) -> String {
    use crate::model::*;
    let types: Vec<String> = d.types.iter().map(|t| format!("{}:{}", t.cat, t.id)).collect();
    let assets: Vec<&str> = crate::assets::ASSETS.iter().map(|a| a.id).collect();
    let level = d.elems.get(ids.first().unwrap_or(&0)).map(|e| e.level).unwrap_or(level);
    // The chosen ones, or what is on the level, as far as it fits into a question.
    let list: Vec<&Elem> = if ids.is_empty() { d.elems.values().filter(|e| e.level == level && e.cat != "site").take(250).collect() } else { ids.iter().filter_map(|i| d.elems.get(i)).take(250).collect() };
    let short: Vec<Value> = list.iter().map(|e| json!({"id": e.id, "cat": e.cat, "ty": e.ty, "level": e.level, "path": e.path.iter().map(|p| [p.x.round(), p.y.round()]).collect::<Vec<_>>(), "host": e.host, "p": e.p.iter().filter(|(k, _)| *k != "tris").map(|(k, v)| (k.clone(), v.clone())).collect::<serde_json::Map<String, Value>>()})).collect();
    format!(
        "You change a building model. Lengths are millimetres, x to the east, y to the north. Answer with one JSON object only: {{\"say\": \"what you did, in {}\", \"steps\": [...]}}.\n\
Steps, run in order: {{\"do\":\"add\",\"elem\":{{\"cat\",\"ty\",\"level\",\"path\":[[x,y],...],\"host\":wall id,\"p\":{{...}}}}}}, {{\"do\":\"set\",\"ids\":[..],\"key\":\"height\",\"value\":..}}, {{\"do\":\"move\",\"ids\":[..],\"by\":[dx,dy]}}, {{\"do\":\"copy\",\"ids\":[..],\"by\":[dx,dy],\"times\":n,\"level\":id}}, {{\"do\":\"rotate\",\"ids\":[..],\"center\":[x,y],\"angle\":deg}}, {{\"do\":\"remove\",\"ids\":[..]}}, {{\"do\":\"rooms\",\"level\":id}}.\n\
Walls, beams, stairs, ducts, pipes: path is a line. Floors, ceilings, roofs, rooms: an outline. Columns and furniture (cat asset): one point, p.rot in degrees. Doors and windows: no path, host is the wall and p.at the distance of their middle from the start of the wall. Keys: width depth height offset sill at rot slope ty.\n\
Levels: {}\nTypes: {}\nFurniture: {}\nElements: {}",
        if korean { "Korean" } else { "English" },
        serde_json::to_string(&d.levels).unwrap_or_default(),
        types.join(" "),
        assets.join(" "),
        serde_json::to_string(&short).unwrap_or_default()
    )
}

/// Runs the answer. Only changes of elements are possible, and all of them or none.
pub fn edit_run(d: &mut crate::model::Doc, answer: &str) -> Result<(String, usize), String> {
    let from = answer.find('{').ok_or("the answer holds no steps")?;
    let v: Value = serde_json::Deserializer::from_str(&answer[from..]).into_iter::<Value>().next().ok_or("the answer holds no steps")?.map_err(|e| format!("the steps cannot be read: {e}"))?;
    let steps = v["steps"].as_array().ok_or("the answer holds no steps")?;
    if steps.len() > 2000 {
        return Err("too many steps".into());
    }
    let mut app = crate::api::App::default();
    app.s = crate::edit::Session::open(std::mem::take(d));
    let run = steps.iter().enumerate().try_for_each(|(i, s)| {
        let name = s["do"].as_str().unwrap_or("");
        if !matches!(name, "add" | "set" | "move" | "copy" | "rotate" | "remove" | "rooms") {
            return Err(format!("step {}: {name} is not allowed", i + 1));
        }
        app.call(s).map(|_| ()).map_err(|e| format!("step {}: {e}", i + 1))
    });
    *d = std::mem::take(&mut app.s.doc);
    run.map(|_| (v["say"].as_str().unwrap_or("").to_string(), steps.len()))
}
