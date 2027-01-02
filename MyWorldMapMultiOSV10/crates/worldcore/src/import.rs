//! Files from elsewhere: heights (GeoTIFF, HGT, ASCII grid) and ways (GPX, KML, GeoJSON).
use crate::geo::{self, Tm};
use crate::R;
use serde_json::{json, Value};
use std::io::Cursor;

#[derive(Clone, Copy, Debug)]
pub enum Frame {
    Degrees,
    WebMap,
    Tm(Tm),
}

/// Heights from a file, with the place of its first pixel's middle and the size of a pixel.
#[derive(Debug)]
pub struct Own {
    pub name: String,
    pub frame: Frame,
    pub x: f64,
    pub y: f64,
    pub dx: f64,
    pub dy: f64,
    pub nx: usize,
    pub ny: usize,
    pub z: Vec<f32>,
}

impl Own {
    fn place(&self, lon: f64, lat: f64) -> [f64; 2] {
        match self.frame {
            Frame::Degrees => [lon, lat],
            Frame::WebMap => { let [x, y] = geo::to_map(lon, lat); let c = 2.0 * std::f64::consts::PI * geo::A; [(x - 0.5) * c, (0.5 - y) * c] }
            Frame::Tm(t) => t.to_xy(lon, lat),
        }
    }
    pub fn at(&self, lon: f64, lat: f64) -> Option<f32> {
        let [x, y] = self.place(lon, lat);
        let (u, v) = ((x - self.x) / self.dx, (self.y - y) / self.dy);
        // Half a pixel more on each side belongs to the outer ones.
        if u < -0.5 || v < -0.5 || u > self.nx as f64 - 0.5 || v > self.ny as f64 - 0.5 {
            return None;
        }
        let (u, v) = (u.clamp(0.0, (self.nx - 1) as f64), v.clamp(0.0, (self.ny - 1) as f64));
        let h = crate::raster::sample(&self.z, self.nx, self.ny, u, v) as f32;
        let h = if h.is_finite() { h } else { self.z[v.round() as usize * self.nx + u.round() as usize] };
        h.is_finite().then_some(h)
    }
    /// What the user sees of it: the middle in degrees, the size in metres, the heights.
    pub fn info(&self) -> Value {
        let (w, h) = (self.dx * (self.nx - 1) as f64, self.dy * (self.ny - 1) as f64);
        let want = [self.x + w / 2.0, self.y - h / 2.0];
        // Walk back from the file's numbers to degrees.
        let mut p = match self.frame { Frame::Degrees => want, Frame::WebMap => { let c = 2.0 * std::f64::consts::PI * geo::A; geo::from_map(want[0] / c + 0.5, 0.5 - want[1] / c) } Frame::Tm(t) => [t.lon0, t.lat0.max(1.0)] };
        if let Frame::Tm(_) = self.frame {
            for _ in 0..30 {
                let q = self.place(p[0], p[1]);
                let (m, n) = geo::radii(p[1]);
                p = [p[0] + ((want[0] - q[0]) / (n * p[1].to_radians().cos())).to_degrees(), (p[1] + ((want[1] - q[1]) / m).to_degrees()).clamp(-84.0, 84.0)];
            }
        }
        let (m, n) = geo::radii(p[1]);
        let k = match self.frame { Frame::Degrees => [n * p[1].to_radians().cos() * 1f64.to_radians(), m * 1f64.to_radians()], Frame::WebMap => [p[1].to_radians().cos(); 2], Frame::Tm(_) => [1.0; 2] };
        let (lo, hi) = self.z.iter().filter(|z| z.is_finite()).fold((f32::MAX, f32::MIN), |(a, b), z| (a.min(*z), b.max(*z)));
        json!({ "name": self.name, "lon": p[0], "lat": p[1], "w": w * k[0], "h": h * k[1], "step": self.dx * k[0], "nx": self.nx, "ny": self.ny, "min": lo, "max": hi })
    }
}

/// The map series we know by their EPSG number.
fn frame(epsg: u32) -> R<Frame> {
    let korea = |lon0: f64| Tm { lon0, lat0: 38.0, k: 1.0, fe: 200_000.0, fn_: 600_000.0 };
    Ok(match epsg {
        4326 | 4269 | 4258 | 4737 | 4612 | 6668 | 4979 => Frame::Degrees,
        3857 | 900_913 | 102_100 => Frame::WebMap,
        5185 => Frame::Tm(korea(125.0)),
        5186 => Frame::Tm(korea(127.0)),
        5187 => Frame::Tm(korea(129.0)),
        5188 => Frame::Tm(korea(131.0)),
        5179 => Frame::Tm(Tm { lon0: 127.5, lat0: 38.0, k: 0.9996, fe: 1_000_000.0, fn_: 2_000_000.0 }),
        32601..=32660 | 32701..=32760 | 25828..=25838 | 26901..=26923 => {
            let south = (32701..=32760).contains(&epsg);
            Frame::Tm(Tm { lon0: f64::from(epsg % 100) * 6.0 - 183.0, lat0: 0.0, k: 0.9996, fe: 500_000.0, fn_: if south { 1e7 } else { 0.0 } })
        }
        _ => return Err(format!("this map projection is not known: EPSG:{epsg}")),
    })
}

pub fn heights(name: &str, b: &[u8]) -> R<Own> {
    let end = name.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    let mut o = match end.as_str() {
        "tif" | "tiff" => geotiff(b)?,
        "hgt" => hgt(name, b)?,
        "asc" | "txt" | "grd" => ascii(&String::from_utf8_lossy(b))?,
        _ => return Err("this kind of height file is not read".into()),
    };
    o.name = name.into();
    if o.nx < 2 || o.ny < 2 || o.z.len() != o.nx * o.ny {
        return Err("the height file is broken".into());
    }
    if !o.z.iter().any(|z| z.is_finite()) {
        return Err("there are no heights in the file".into());
    }
    Ok(o)
}

fn geotiff(b: &[u8]) -> R<Own> {
    use tiff::decoder::{ifd::Value as T, Decoder, DecodingResult as D, Limits};
    use tiff::tags::Tag;
    let bad = |_| "the GeoTIFF file cannot be read".to_string();
    let mut limits = Limits::default();
    limits.decoding_buffer_size = 1 << 30;
    let mut d = Decoder::new(Cursor::new(b)).map_err(bad)?.with_limits(limits);
    let (w, h) = d.dimensions().map_err(bad)?;
    let (nx, ny) = (w as usize, h as usize);
    let list = |d: &mut Decoder<Cursor<&[u8]>>, t: u16| d.get_tag(Tag::from_u16_exhaustive(t)).ok().and_then(|v: T| v.into_f64_vec().ok());
    let keys: Vec<u32> = d.get_tag(Tag::from_u16_exhaustive(34735)).ok().and_then(|v| v.into_u32_vec().ok()).unwrap_or_default();
    let key = |id: u32| keys.chunks_exact(4).skip(1).find(|k| k[0] == id && k[1] == 0).map(|k| k[3]);
    let scale = list(&mut d, 33550).filter(|s| s.len() >= 2 && s[0] > 0.0 && s[1] > 0.0);
    let tie = list(&mut d, 33922).filter(|t| t.len() >= 6);
    let all = list(&mut d, 34264).filter(|t| t.len() == 16);
    let (x, y, dx, dy) = match (scale, tie, all) {
        (Some(s), Some(t), _) => (t[3] - t[0] * s[0], t[4] + t[1] * s[1], s[0], s[1]),
        (_, _, Some(m)) if m[1] == 0.0 && m[4] == 0.0 => (m[3], m[7], m[0], -m[5]),
        _ => return Err("the picture does not say where it lies".into()),
    };
    let epsg = key(3072).filter(|k| *k != 32767).or(key(2048)).unwrap_or(if x.abs() <= 360.0 { 4326 } else { 0 });
    let none: Option<f32> = d.get_tag_ascii_string(Tag::from_u16_exhaustive(42113)).ok().and_then(|t| t.trim().trim_end_matches('\0').parse().ok());
    let mut z: Vec<f32> = match d.read_image().map_err(bad)? {
        D::F32(v) => v,
        D::F64(v) => v.into_iter().map(|v| v as f32).collect(),
        D::I16(v) => v.into_iter().map(f32::from).collect(),
        D::U16(v) => v.into_iter().map(f32::from).collect(),
        D::I32(v) => v.into_iter().map(|v| v as f32).collect(),
        D::U32(v) => v.into_iter().map(|v| v as f32).collect(),
        D::U8(v) => v.into_iter().map(f32::from).collect(),
        D::I8(v) => v.into_iter().map(f32::from).collect(),
        _ => return Err("the GeoTIFF file cannot be read".into()),
    };
    if z.len() > nx * ny && z.len() % (nx * ny) == 0 {
        return Err("this GeoTIFF is a picture, not heights".into());
    }
    for v in &mut z {
        if none.is_some_and(|n| *v == n) || *v <= -32768.0 || *v > 1e5 {
            *v = f32::NAN;
        }
    }
    // Places are corners of pixels unless the file says points.
    let half = if key(1025) == Some(2) { 0.0 } else { 0.5 };
    Ok(Own { name: String::new(), frame: frame(epsg)?, x: x + dx * half, y: y - dy * half, dx, dy, nx, ny, z })
}

fn hgt(name: &str, b: &[u8]) -> R<Own> {
    let n = ((b.len() / 2) as f64).sqrt() as usize;
    if n < 2 || n * n * 2 != b.len() {
        return Err("the height file is broken".into());
    }
    // N37E127.hgt is the south-west corner of a degree square.
    let base = name.rsplit(['/', '\\']).next().unwrap_or("").to_ascii_uppercase();
    let read = || -> Option<[f64; 2]> {
        let lat: f64 = base.get(1..3)?.parse().ok()?;
        let lon: f64 = base.get(4..7)?.parse().ok()?;
        Some([if base.get(3..4)? == "W" { -lon } else { lon }, if base.starts_with('S') { -lat } else { lat }])
    };
    let [lon, lat] = read().ok_or("the name of an HGT file says its place, such as N37E127.hgt")?;
    let z = b.chunks_exact(2).map(|c| i16::from_be_bytes([c[0], c[1]])).map(|v| if v == i16::MIN { f32::NAN } else { f32::from(v) }).collect();
    let d = 1.0 / (n - 1) as f64;
    Ok(Own { name: String::new(), frame: Frame::Degrees, x: lon, y: lat + 1.0, dx: d, dy: d, nx: n, ny: n, z })
}

fn ascii(t: &str) -> R<Own> {
    let mut head = std::collections::HashMap::new();
    let mut words = t.split_ascii_whitespace().peekable();
    while words.peek().is_some_and(|w| w.starts_with(|c: char| c.is_ascii_alphabetic()) && !w.eq_ignore_ascii_case("nan")) {
        let (k, v) = (words.next().unwrap_or("").to_ascii_lowercase(), words.next().and_then(|v| v.parse::<f64>().ok()).ok_or("the height file is broken")?);
        head.insert(k, v);
    }
    let g = |k: &str| head.get(k).copied();
    let (nx, ny) = (g("ncols").ok_or("the height file is broken")? as usize, g("nrows").ok_or("the height file is broken")? as usize);
    let dx = g("cellsize").or(g("dx")).filter(|d| *d > 0.0).ok_or("the height file is broken")?;
    let dy = g("dy").unwrap_or(dx);
    let (x, y) = (g("xllcenter").or(g("xllcorner").map(|x| x + dx / 2.0)).ok_or("the height file is broken")?, g("yllcenter").or(g("yllcorner").map(|y| y + dy / 2.0)).ok_or("the height file is broken")?);
    if x.abs() > 360.0 || y.abs() > 90.0 {
        return Err("the ASCII grid has to be in degrees".into());
    }
    let none = g("nodata_value").unwrap_or(-9999.0);
    let z: Vec<f32> = words.map(|w| w.parse::<f64>().map_or(f32::NAN, |v| if v == none { f32::NAN } else { v as f32 })).collect();
    Ok(Own { name: String::new(), frame: Frame::Degrees, x, y: y + dy * (ny.max(1) - 1) as f64, dx, dy, nx, ny, z })
}

/// Lines and points of a file: { lines: [{ name, points: [[lon, lat]] }], points: [{ name, lon, lat }] }.
pub fn ways(name: &str, text: &str) -> R<Value> {
    let (mut lines, mut points) = (vec![], vec![]);
    let good = |p: &[f64; 2]| p[0].abs() <= 360.0 && p[1].abs() <= 90.0;
    match name.rsplit('.').next().unwrap_or("").to_ascii_lowercase().as_str() {
        end @ ("gpx" | "kml") => {
            let d = roxmltree::Document::parse(text).map_err(|_| "the file cannot be read")?;
            let word = |n: roxmltree::Node, k: &str| n.children().find(|c| c.tag_name().name() == k).and_then(|c| c.text()).unwrap_or("").trim().to_string();
            let spot = |n: roxmltree::Node| Some([n.attribute("lon")?.parse().ok()?, n.attribute("lat")?.parse().ok()?]).filter(good);
            for n in d.descendants() {
                match (end, n.tag_name().name()) {
                    ("gpx", "trkseg" | "rte") => {
                        let l: Vec<[f64; 2]> = n.children().filter(|c| matches!(c.tag_name().name(), "trkpt" | "rtept")).filter_map(spot).collect();
                        let whose = if n.tag_name().name() == "rte" { Some(n) } else { n.parent() };
                        if l.len() > 1 { lines.push(json!({ "name": whose.map(|w| word(w, "name")).unwrap_or_default(), "points": l })) }
                    }
                    ("gpx", "wpt") => if let Some(p) = spot(n) { points.push(json!({ "name": word(n, "name"), "lon": p[0], "lat": p[1] })) },
                    ("kml", "coordinates") => {
                        let l: Vec<[f64; 2]> = n.text().unwrap_or("").split_ascii_whitespace().filter_map(|t| { let mut c = t.split(','); Some([c.next()?.parse().ok()?, c.next()?.parse().ok()?]) }).filter(good).collect();
                        let of = n.ancestors().find(|a| a.tag_name().name() == "Placemark").map(|p| word(p, "name")).unwrap_or_default();
                        match l[..] { [] => {} [p] => points.push(json!({ "name": of, "lon": p[0], "lat": p[1] })), _ => lines.push(json!({ "name": of, "points": l })) }
                    }
                    _ => {}
                }
            }
        }
        "geojson" | "json" => {
            fn line(v: &Value) -> Vec<[f64; 2]> {
                v.as_array().into_iter().flatten().filter_map(|p| Some([p[0].as_f64()?, p[1].as_f64()?])).filter(|p| p[0].abs() <= 360.0 && p[1].abs() <= 90.0).collect()
            }
            fn walk(v: &Value, name: &str, lines: &mut Vec<Value>, points: &mut Vec<Value>, deep: u8) {
                if deep > 20 {
                    return;
                }
                let c = &v["coordinates"];
                let mut add = |c: &Value| { let l = line(c); if l.len() > 1 { lines.push(json!({ "name": name, "points": l })) } };
                match v["type"].as_str().unwrap_or("") {
                    "FeatureCollection" => v["features"].as_array().into_iter().flatten().for_each(|f| walk(f, name, lines, points, deep + 1)),
                    "GeometryCollection" => v["geometries"].as_array().into_iter().flatten().for_each(|f| walk(f, name, lines, points, deep + 1)),
                    "Feature" => walk(&v["geometry"], v["properties"]["name"].as_str().unwrap_or(""), lines, points, deep + 1),
                    "LineString" => add(c),
                    "MultiLineString" | "Polygon" => c.as_array().into_iter().flatten().for_each(add),
                    "MultiPolygon" => c.as_array().into_iter().flatten().flat_map(|p| p.as_array().into_iter().flatten()).for_each(add),
                    "Point" => points.extend(line(&json!([c])).iter().map(|p| json!({ "name": name, "lon": p[0], "lat": p[1] }))),
                    "MultiPoint" => points.extend(line(c).iter().map(|p| json!({ "name": name, "lon": p[0], "lat": p[1] }))),
                    _ => {}
                }
            }
            walk(&serde_json::from_str(text).map_err(|_| "the file cannot be read")?, "", &mut lines, &mut points, 0);
        }
        _ => return Err("this kind of file is not read".into()),
    }
    if lines.is_empty() && points.is_empty() {
        return Err("there is nothing to show in the file".into());
    }
    Ok(json!({ "lines": lines, "points": points }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hgt_and_ascii() {
        let b: Vec<u8> = (0..9i16).flat_map(|v| (v * 10).to_be_bytes()).collect();
        let o = heights("a/N37E127.hgt", &b).unwrap();
        assert_eq!((o.at(127.0, 38.0), o.at(128.0, 37.0), o.at(127.5, 37.5), o.at(129.0, 37.5)), (Some(0.0), Some(80.0), Some(40.0), None));
        assert!(heights("x.hgt", &b).is_err());
        let o = heights("a.asc", b"ncols 2\nnrows 2\nxllcorner 10\nyllcorner 50\ncellsize 1\nNODATA_value -9999\n1 2\n3 -9999\n").unwrap();
        assert_eq!((o.at(10.5, 51.5), o.at(11.5, 51.5), o.at(10.5, 50.5), o.at(11.5, 50.5)), (Some(1.0), Some(2.0), Some(3.0), None));
        assert!(heights("a.doc", b"").is_err());
    }
    #[test]
    fn ways_of_every_kind() {
        let g = ways("a.gpx", r#"<gpx xmlns="http://www.topografix.com/GPX/1/1"><wpt lat="38.1" lon="128.4"><name>Top</name></wpt><trk><name>Up</name><trkseg><trkpt lat="38" lon="128"/><trkpt lat="38.1" lon="128.1"/></trkseg></trk></gpx>"#).unwrap();
        assert!(g["points"][0]["name"] == "Top" && g["lines"][0]["name"] == "Up" && g["lines"][0]["points"][1][0] == 128.1);
        let k = ways("a.kml", "<kml><Placemark><name>P</name><LineString><coordinates>1,2,3 4,5,6</coordinates></LineString></Placemark></kml>").unwrap();
        assert!(k["lines"][0]["name"] == "P" && k["lines"][0]["points"] == json!([[1.0, 2.0], [4.0, 5.0]]));
        let j = ways("a.geojson", r#"{"type":"FeatureCollection","features":[{"type":"Feature","properties":{"name":"R"},"geometry":{"type":"Polygon","coordinates":[[[0,0],[1,0],[1,1],[0,0]]]}},{"type":"Feature","properties":{},"geometry":{"type":"Point","coordinates":[5,6]}}]}"#).unwrap();
        assert!(j["lines"][0]["points"].as_array().unwrap().len() == 4 && j["points"][0]["lat"] == 6.0);
        assert!(ways("a.gpx", "<gpx/>").is_err() && ways("a.gpx", "<gpx").is_err() && ways("a.zip", "").is_err());
    }
}
