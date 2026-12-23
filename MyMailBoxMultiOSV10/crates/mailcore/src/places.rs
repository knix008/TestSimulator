//! Where an event takes place: looking a place up by its words, and the map's pictures. Everything comes
//! from OpenStreetMap's free services, within their rules: while somebody types only Photon is asked
//! (Nominatim does not allow that), finished words go to Nominatim, which is exact; the map's pictures
//! are kept on disk and asked for again only when they are old.
use crate::engine::Engine;
use crate::error::{err, Result};
use crate::web;
use base64::Engine as _;
use serde_json::{json, Value};
use std::sync::{Mutex, Once};
use std::time::{Duration, Instant, SystemTime};

const KEEP: Duration = Duration::from_secs(30 * 86400);

/// { places: [{ name, address, lat, lon, country }], near }: `near` when only similar names were found.
pub fn search(e: &Engine, words: &str, korean: bool, typing: bool) -> Result<Value> {
    let words = words.split_whitespace().collect::<Vec<_>>().join(" ");
    if words.chars().count() < 2 || words.len() > 300 {
        return Ok(json!({ "places": [], "near": false }));
    }
    online(e)?;
    if !typing {
        // At most one question a second, as the service asks.
        static LAST: Mutex<Option<Instant>> = Mutex::new(None);
        let mut last = LAST.lock().unwrap_or_else(|p| p.into_inner());
        if let Some(wait) = last.and_then(|t| Duration::from_millis(1050).checked_sub(t.elapsed())) {
            std::thread::sleep(wait);
        }
        let url = format!("https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=5&accept-language={}&q={}", if korean { "ko" } else { "en" }, web::encode(&words));
        let found = ask(&url).map(|v| nominatim(&v));
        *last = Some(Instant::now());
        if let Some(l) = found.ok().filter(|l| !l.is_empty()) {
            return Ok(json!({ "places": l, "near": false }));
        }
    }
    let v = ask(&format!("https://photon.komoot.io/api/?limit=5&q={}{}", web::encode(&words), if korean { "" } else { "&lang=en" }))?;
    Ok(json!({ "places": photon(&v), "near": true }))
}

fn online(e: &Engine) -> Result<()> {
    if e.offline.load(std::sync::atomic::Ordering::SeqCst) { err("offline", "map") } else { Ok(()) }
}

fn ask(url: &str) -> Result<Value> {
    let a = web::request("GET", url, None, &[("Accept", "application/json")], "")?;
    if a.status != 200 { return err("server", format!("map search: {}", a.status)); }
    serde_json::from_str(&a.body).map_err(|e| crate::error::Error::new("data", e))
}

fn place(name: &str, address: &str, lat: f64, lon: f64, country: &str) -> Value {
    json!({ "name": name, "address": address, "lat": lat, "lon": lon, "country": country.to_uppercase() })
}

/// The same place is often in the map more than once (a building, its station, its stop).
fn distinct(l: Vec<Value>) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::new();
    for p in l {
        if !out.iter().any(|x| x["name"] == p["name"] && x["address"] == p["address"]) { out.push(p); }
    }
    out
}

fn nominatim(v: &Value) -> Vec<Value> {
    distinct(v.as_array().into_iter().flatten().filter_map(|x| {
        let number = |k: &str| x[k].as_str().and_then(|s| s.parse::<f64>().ok());
        let full = x["display_name"].as_str()?;
        let (first, rest) = full.split_once(", ").unwrap_or((full, ""));
        let name = x["name"].as_str().filter(|n| !n.is_empty()).unwrap_or(first);
        let a = &x["address"];
        let country = a["country_code"].as_str().unwrap_or("");
        Some(place(name, &short(a, country).unwrap_or_else(|| rest.to_string()), number("lat")?, number("lon")?, country))
    }).collect())
}

/// Korean addresses are written from the large to the small: "서울특별시 강남구 영동대로 513".
fn short(a: &Value, country: &str) -> Option<String> {
    if country != "kr" { return None; }
    let get = |keys: &[&str]| keys.iter().find_map(|k| a[*k].as_str()).map(str::to_string);
    let hangul = a["road"].as_str().or(a["city"].as_str())?.chars().any(|c| ('가'..='힣').contains(&c));
    if !hangul { return None; }
    let mut parts: Vec<String> = Vec::new();
    for p in [get(&["province", "state"]), get(&["city", "town", "county"]), get(&["borough", "city_district"]), get(&["road", "suburb", "quarter"]), get(&["house_number"])].into_iter().flatten() {
        if !parts.contains(&p) { parts.push(p); }
    }
    (parts.len() > 1).then(|| parts.join(" "))
}

fn photon(v: &Value) -> Vec<Value> {
    distinct(v["features"].as_array().into_iter().flatten().filter_map(|x| {
        let p = &x["properties"];
        let get = |k: &str| p[k].as_str().unwrap_or("").to_string();
        let at = &x["geometry"]["coordinates"];
        let korean = get("countrycode") == "KR" && get("country") != "South Korea";
        let mut parts = vec![get("state"), get("city"), get("district"), get("street"), get("housenumber")];
        if !korean { parts.reverse(); parts.push(get("country")); }
        let mut seen: Vec<String> = Vec::new();
        for s in parts { if !s.is_empty() && !seen.contains(&s) { seen.push(s); } }
        let address = seen.join(if korean { " " } else { ", " });
        let name = if get("name").is_empty() { address.clone() } else { get("name") };
        (!name.is_empty()).then_some(())?;
        Some(place(&name, &address, at[1].as_f64()?, at[0].as_f64()?, &get("countrycode")))
    }).collect())
}

/// One square of the map as base64 of a PNG.
pub fn tile(e: &Engine, z: u64, x: u64, y: u64) -> Result<String> {
    if z > 19 || x >= 1 << z || y >= 1 << z { return err("data", format!("{z}/{x}/{y}")); }
    let dir = e.dir.join("maps");
    let file = dir.join(format!("{z}-{x}-{y}.png"));
    let age = |f: &std::path::Path| std::fs::metadata(f).and_then(|m| m.modified()).ok().and_then(|t| SystemTime::now().duration_since(t).ok());
    let b64 = |b: &[u8]| base64::engine::general_purpose::STANDARD.encode(b);
    let kept = std::fs::read(&file).ok();
    if let Some(b) = kept.as_ref().filter(|_| age(&file).is_some_and(|a| a < KEEP)) { return Ok(b64(b)); }
    static TIDY: Once = Once::new();
    TIDY.call_once(|| for f in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
        if f.path() != file && age(&f.path()).is_some_and(|a| a > KEEP) { let _ = std::fs::remove_file(f.path()); }
    });
    let fresh = online(e).and_then(|_| web::download(&format!("https://tile.openstreetmap.org/{z}/{x}/{y}.png")));
    match (fresh, kept) {
        (Ok(b), _) if b.starts_with(b"\x89PNG") => {
            let _ = std::fs::create_dir_all(&dir).and_then(|_| std::fs::write(&file, &b));
            Ok(b64(&b))
        }
        (_, Some(b)) => Ok(b64(&b)),
        (Err(x), None) => Err(x),
        (Ok(_), None) => err("server", "map picture"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn places_are_read_from_both_services() {
        let one = json!({ "name": "코엑스", "display_name": "코엑스, 513, 영동대로, 삼성동, 강남구, 서울특별시, 06164, 대한민국", "lat": "37.5118", "lon": "127.0592", "address": { "house_number": "513", "road": "영동대로", "suburb": "삼성동", "borough": "강남구", "city": "서울특별시", "country_code": "kr" } });
        let l = nominatim(&json!([one, one, { "display_name": "Eiffel Tower, 5, Avenue Anatole France, Paris, France", "name": "Eiffel Tower", "lat": "48.85", "lon": "2.29", "address": { "country_code": "fr" } }, { "display_name": "no place" }]));
        assert_eq!(l.len(), 2);
        assert_eq!((l[0]["address"].as_str(), l[0]["country"].as_str(), l[0]["lat"].as_f64()), (Some("서울특별시 강남구 영동대로 513"), Some("KR"), Some(37.5118)));
        assert_eq!(l[1]["address"], "5, Avenue Anatole France, Paris, France");
        let l = photon(&json!({ "features": [{ "geometry": { "coordinates": [129.13, 35.16] }, "properties": { "name": "벡스코", "city": "부산광역시", "street": "해운대로", "country": "대한민국", "countrycode": "KR" } }, { "geometry": {}, "properties": { "name": "x" } }] }));
        assert_eq!(l, vec![place("벡스코", "부산광역시 해운대로", 35.16, 129.13, "KR")]);
    }
}
