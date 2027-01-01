//! The door of the engine. A question is a JSON object with `do` and, after it, plain bytes (a tile,
//! a file, numbers). An answer is JSON and plain bytes too: see `App::answer` for how they are packed.
use crate::build;
use crate::buildings::{self, House};
use crate::dem::{self, Code, Mosaic};
use crate::geo::{self, Region};
use crate::import::{self, Own};
use crate::raster::Grid;
use crate::{ai, archive, cityscape, contour, export, measure, shadow, sources, sun, synth, things, town, R};
use serde_json::{json, Value};

#[derive(Default)]
pub struct App {
    mosaic: Option<Mosaic>,
    grid: Option<Grid>,
    own: Vec<Own>,
    houses: Vec<House>,
    /// Houses as the tiles have them, until all tiles are there.
    raw: Vec<town::Raw>,
    /// The same for trees, bridges and the rest.
    things: Vec<things::Raw>,
    names: Vec<Value>,
    /// The picture of the ground under a made-up city.
    ground: Vec<u8>,
    /// The land with the houses on it; none: no houses.
    tops: Option<Vec<f32>>,
    /// The same with trees and bridges, for the shadows alone.
    shade: Option<Vec<f32>>,
    /// Bridges, walls and masts as triangles, for files.
    more: (Vec<f32>, Vec<u32>),
}

type Out = (Value, Vec<u8>);
fn floats(v: &[f32]) -> Vec<u8> {
    v.iter().flat_map(|f| f.to_le_bytes()).collect()
}
fn words(v: &[u32]) -> Vec<u8> {
    v.iter().flat_map(|f| f.to_le_bytes()).collect()
}
fn only(v: Value) -> R<Out> {
    Ok((v, vec![]))
}

struct Q<'a>(&'a Value);
impl Q<'_> {
    fn n(&self, k: &str) -> R<f64> {
        self.0[k].as_f64().ok_or_else(|| format!("{k} is missing"))
    }
    fn or(&self, k: &str, v: f64) -> f64 {
        self.0[k].as_f64().unwrap_or(v)
    }
    fn t(&self, k: &str) -> &str {
        self.0[k].as_str().unwrap_or("")
    }
    fn region(&self) -> R<Region> {
        let r = &self.0["region"];
        let n = |k: &str| r[k].as_f64().filter(|v| v.is_finite()).ok_or_else(|| "the area is missing".to_string());
        Ok(Region { lon: n("lon")?.clamp(-180.0, 180.0), lat: n("lat")?.clamp(-84.0, 84.0), w: n("w")?.clamp(50.0, 2_000_000.0), h: n("h")?.clamp(50.0, 2_000_000.0) })
    }
    fn points(&self, k: &str, least: usize) -> R<Vec<[f64; 2]>> {
        let l: Vec<[f64; 2]> = self.0[k].as_array().into_iter().flatten().filter_map(|p| Some([p[0].as_f64()?, p[1].as_f64()?])).collect();
        if l.len() < least { Err("more points are needed".into()) } else { Ok(l) }
    }
}

impl App {
    fn grid(&self) -> R<&Grid> {
        self.grid.as_ref().ok_or_else(|| "there is no land yet".into())
    }
    fn tops<'a>(&'a self, g: &'a Grid) -> &'a [f32] {
        self.tops.as_deref().unwrap_or(&g.z)
    }
    fn set(&mut self, g: Grid, holes: f64, mended: f64) -> R<Out> {
        let [lo, hi] = g.range();
        let head = json!({ "nx": g.nx, "ny": g.ny, "min": lo, "max": hi, "holes": holes, "mended": mended, "cell": g.cell(), "step": contour::step(&g) });
        let b = floats(&g.z);
        self.grid = Some(g);
        self.mosaic = None;
        self.houses.clear();
        self.raw.clear();
        self.things.clear();
        self.names.clear();
        self.ground.clear();
        self.tops = None;
        self.shade = None;
        self.more = Default::default();
        Ok((head, b))
    }

    pub fn call(&mut self, v: &Value, data: &[u8]) -> R<Out> {
        let q = Q(v);
        match q.t("do") {
            // ── the world
            "catalog" => only(sources::catalog()),
            "url" => only(json!(sources::url(q.t("pattern"), q.n("z")? as u32, q.n("x")? as i64, q.n("y")? as i64, q.t("key"))?)),
            "check-url" => sources::check(q.t("pattern")).and_then(|()| only(json!(true))),
            "zone" => only(json!(geo::zone(q.n("lon")?, q.n("lat")?))),
            "distance" => {
                let p = q.points("points", 2)?;
                only(json!({ "length": p.windows(2).map(|w| geo::distance(w[0], w[1]).0).sum::<f64>(), "bearing": geo::distance(p[0], p[1]).1 }))
            }
            "place" => {
                let r = q.region()?;
                only(json!({ "bounds": r.bounds(), "scale": r.scale() }))
            }

            // ── an archive of tiles: its table as bytes, and where in the file a tile lies
            "archive" => {
                let h = archive::head(data)?;
                Ok((json!({ "leaves": h.leaves, "tiles": h.tiles, "max": h.max, "head": archive::HEAD }), h.table))
            }
            "archive-table" => Ok((json!(null), archive::unzip(data)?)),
            "archive-find" => only(match archive::find(data, archive::number(q.n("z")? as u32, q.n("x")? as u64, q.n("y")? as u64))? {
                archive::Place::Tile(at, long) => json!({ "tile": [at, long] }),
                archive::Place::Table(at, long) => json!({ "table": [at, long] }),
                archive::Place::None => json!({}),
            }),

            // ── the sun
            "sun" => {
                let s = sun::sun(q.n("t")?, q.n("lon")?, q.n("lat")?);
                only(json!({ "azimuth": s.azimuth, "altitude": s.altitude, "seen": s.seen, "declination": s.declination, "equation": s.equation, "distance": s.distance }))
            }
            "day" => {
                let (from, long, lon, lat) = (q.n("from")?, q.or("long", sun::DAY), q.n("lon")?, q.n("lat")?);
                let pass = |l: f64| sun::passes(from, long, lon, lat, l);
                let noon = sun::noon(from, long, lon, lat);
                let [rise, set] = pass(sun::RISE);
                let high = sun::sun(noon, lon, lat);
                // How long it is light, also where the sun stays up or down all day.
                let light = match (rise, set) {
                    (Some(a), Some(b)) => if b > a { b - a } else { long - (a - b) },
                    (Some(a), None) => from + long - a,
                    (None, Some(b)) => b - from,
                    _ => if high.altitude > sun::RISE { long } else { 0.0 },
                };
                let curve: Vec<f32> = (0..=144).flat_map(|i| { let s = sun::sun(from + long * f64::from(i) / 144.0, lon, lat); [s.azimuth as f32, s.seen as f32] }).collect();
                Ok((json!({ "rise": rise, "set": set, "noon": noon, "light": light, "high": high.seen, "azimuth": high.azimuth, "declination": high.declination, "civil": pass(-6.0), "nautical": pass(-12.0), "astronomical": pass(-18.0) }), floats(&curve)))
            }

            // ── heights
            "plan" => {
                let r = q.region()?;
                let (nx, ny) = dem::sides(&r, (q.or("n", 513.0) as usize).clamp(33, 2049));
                let (size, max) = (q.or("size", 256.0) as usize, q.or("max", 15.0) as u32);
                let z = dem::zoom(&r, r.w / (nx - 1) as f64, size, max.min(20), q.or("most", 64.0) as i64);
                self.mosaic = Some(Mosaic::new(r, z, size)?);
                only(json!({ "z": z, "tiles": dem::tiles(&r, z), "nx": nx, "ny": ny }))
            }
            "tile" => {
                let m = self.mosaic.as_mut().ok_or("no area was planned")?;
                let (n, h) = dem::decode(Code::named(q.t("code"))?, data)?;
                m.tile(q.n("z")? as u32, q.n("x")? as i64, q.n("y")? as i64, n, &h);
                only(json!(true))
            }
            "land" => {
                let m = self.mosaic.take().ok_or("no area was planned")?;
                let (mut g, holes, mended) = m.grid(q.n("nx")? as usize, q.n("ny")? as usize, &self.own)?;
                build::relief(&mut g, &v["relief"]);
                self.set(g, holes, mended)
            }
            // Land of one's own: no heights of a service, only what was put there.
            "blank" => {
                let r = q.region()?;
                let (nx, ny) = dem::sides(&r, (q.or("n", 513.0) as usize).clamp(33, 2049));
                let mut g = build::blank(r, nx, ny, q.t("ground"));
                build::relief(&mut g, &v["relief"]);
                self.set(g, 0.0, 0.0)
            }
            "kinds" => only(build::kinds()),

            // ── the AI
            "ai-question" => only(ai::question(q.t("language"), &v["now"])),
            "ai-read" => only(ai::read(q.t("answer"), &v["now"])?),
            "ai-place" => only(ai::place(&v["plan"], q.n("lon")?, q.n("lat")?)?),
            "ai-offline" => only(ai::offline(q.t("wish"), &v["now"])?),

            "synth" if cityscape::KINDS.contains(&q.t("kind")) => {
                let c = cityscape::city(q.t("kind"), (q.or("n", 385.0) as usize).clamp(65, 1025), q.region()?, q.or("seed", 1.0) as u64);
                let out = self.set(c.grid, 0.0, 0.0);
                (self.houses, self.ground) = (c.houses, c.ground);
                out
            }
            "ground" => Ok((json!({ "side": cityscape::DOTS }), std::mem::take(&mut self.ground))),
            "synth" => {
                let g = synth::land(q.t("kind"), (q.or("n", 257.0) as usize).clamp(17, 2049), q.region()?, q.or("seed", 1.0) as u64);
                self.set(g, 0.0, 0.0)
            }
            "slopes" => {
                let g = self.grid()?;
                let v: Vec<f32> = (0..g.nx * g.ny).flat_map(|k| g.slope(k % g.nx, k / g.nx)).collect();
                Ok((json!(null), floats(&v)))
            }
            "at" => {
                let g = self.grid()?;
                let [x, y] = g.region.to_xy(q.n("lon")?, q.n("lat")?);
                if !g.inside(x, y) {
                    return only(json!(null));
                }
                let [u, v] = g.place(x, y);
                let [a, b] = g.slope(u.round() as usize, v.round() as usize);
                let top = self.tops.as_ref().map(|t| t[v.round() as usize * g.nx + u.round() as usize] - g.z[v.round() as usize * g.nx + u.round() as usize]).filter(|h| *h > 1.0);
                only(json!({ "x": x, "y": y, "z": g.at(x, y), "slope": a.hypot(b).atan().to_degrees(), "aspect": (-a).atan2(-b).to_degrees().rem_euclid(360.0), "house": top }))
            }

            // ── light
            "sky" => {
                let g = self.grid()?;
                let (w, h, v) = shadow::sky(g, self.tops(g));
                Ok((json!({ "w": w, "h": h }), v))
            }
            "shadow" => {
                let g = self.grid()?;
                Ok((json!(null), floats(&shadow::depth(g, self.shade.as_deref().unwrap_or_else(|| self.tops(g)), q.n("azimuth")?, q.n("altitude")?))))
            }
            "hours" => {
                let g = self.grid()?;
                let (h, e) = shadow::hours(g, self.tops(g), q.n("from")?, q.or("long", sun::DAY), q.or("minutes", 15.0).clamp(1.0, 120.0));
                let top = |v: &[f32]| v.iter().copied().fold(0.0, f32::max);
                let mean = |v: &[f32]| v.iter().sum::<f32>() / v.len() as f32;
                let head = json!({ "most": top(&h), "mean": mean(&h), "energy": top(&e), "meanEnergy": mean(&e) });
                Ok((head, floats(if q.t("what") == "energy" { &e } else { &h })))
            }

            // ── houses and names
            "tiles" => only(json!(dem::tiles(&q.region()?, q.n("z")? as u32))),
            "town" => {
                self.houses.clear();
                self.raw.clear();
                self.things.clear();
                self.shade = None;
                self.more = Default::default();
                self.names.clear();
                self.tops = None;
                self.houses = build::houses(self.grid.as_ref().ok_or("there is no land yet")?, &v["buildings"]);
                only(json!(self.houses.len()))
            }
            "vector" => {
                let g = self.grid.as_ref().ok_or("there is no land yet")?;
                let (z, x, y) = (q.n("z")? as u32, q.n("x")? as i64, q.n("y")? as i64);
                if v["houses"] == true {
                    self.raw.extend(town::plain(g, z, x, y, data)?);
                }
                if v["names"] == true {
                    let l = buildings::names(g, z, x, y, data)?;
                    self.names.extend(l);
                }
                only(json!(true))
            }
            "buildings" => {
                let g = self.grid.as_ref().ok_or("there is no land yet")?;
                self.raw.extend(town::described(g, q.n("z")? as u32, q.n("x")? as i64, q.n("y")? as i64, data)?);
                only(json!(true))
            }
            "things" => {
                let g = self.grid.as_ref().ok_or("there is no land yet")?;
                self.things.extend(things::read(g, q.n("z")? as u32, q.n("x")? as i64, q.n("y")? as i64, data)?);
                only(json!(true))
            }
            "built" => {
                let g = self.grid.as_ref().ok_or("there is no land yet")?;
                let (real, told) = town::build(g, std::mem::take(&mut self.raw));
                self.houses.extend(real);
                build::clear(&mut self.houses);
                self.names.sort_by(|a, b| a["rank"].as_f64().unwrap_or(99.0).total_cmp(&b["rank"].as_f64().unwrap_or(99.0)));
                let mut seen = std::collections::HashSet::new();
                self.names.retain(|n| seen.insert((n["name"].to_string(), n["what"].to_string())));
                let clear = things::clear(g, &self.things, &mut self.houses);
                let (tops, mut lower) = if self.houses.is_empty() { (None, vec![]) } else { let (t, l) = buildings::tops(g, &self.houses); (Some(t), l) };
                self.tops = tops;
                let (mut v, mut t) = buildings::mesh(g, &self.houses);
                let more = things::build(clear.as_ref().map_or(g, |c| &c.0), std::mem::take(&mut self.things), &self.houses, self.tops.as_deref().unwrap_or(&g.z));
                lower.extend(clear.into_iter().flat_map(|c| c.1));
                let first = (v.len() / buildings::WIDE) as u32;
                v.extend(&more.v);
                t.extend(more.t.iter().map(|i| i + first));
                if !more.tops.is_empty() {
                    let mut shade = self.tops(g).to_vec();
                    for (k, z) in &more.tops { shade[*k] = shade[*k].max(*z) }
                    self.shade = Some(shade);
                }
                let (trees, told2) = (more.trees.len(), things::told(&more));
                let leaves = floats(&more.trees);
                self.more = (more.v, more.t);
                let mut b = floats(&v);
                b.extend(words(&t));
                b.extend(lower.iter().flat_map(|(k, _)| k.to_le_bytes()));
                b.extend(lower.iter().flat_map(|(_, z)| z.to_le_bytes()));
                b.extend(leaves);
                let tall = self.houses.iter().map(|h| h.height).fold(0.0, f64::max);
                Ok((json!({ "houses": self.houses.len(), "tall": tall, "told": { "measured": told.measured, "storeys": told.storeys, "guessed": told.guessed }, "numbers": v.len(), "corners": t.len(), "lower": lower.len(), "trees": trees, "things": told2, "names": self.names }), b))
            }

            // ── lines and measures
            "contours" => {
                let g = self.grid()?;
                let l = contour::lines(g, q.n("step")?.max(0.1), q.or("skip", 1.0) as usize);
                let head: Vec<Value> = l.iter().map(|l| json!([l.level, l.points.len()])).collect();
                let b: Vec<f32> = l.iter().flat_map(|l| l.points.iter().flatten().copied()).collect();
                Ok((json!(head), floats(&b)))
            }
            "profile" => {
                let (v, d, way) = measure::profile(self.grid()?, &q.points("points", 2)?, (q.or("n", 400.0) as usize).clamp(2, 5000), q.or("eye", 1.7));
                Ok((json!({ "sum": v, "way": way }), floats(&d)))
            }
            "field" => only(measure::field(self.grid()?, &q.points("points", 3)?, v["level"].as_f64())),
            "view" => {
                let g = self.grid()?;
                let (b, share) = measure::view(g, self.tops(g), q.n("lon")?, q.n("lat")?, q.or("eye", 1.7), q.or("reach", 1e9));
                Ok((json!({ "share": share, "area": share * g.region.w * g.region.h }), b))
            }

            // ── files
            "own-add" => {
                let o = import::heights(q.t("name"), data)?;
                let i = o.info();
                self.own.retain(|x| x.name != o.name);
                self.own.push(o);
                only(i)
            }
            "own-drop" => {
                self.own.retain(|o| o.name != q.t("name"));
                only(json!(true))
            }
            "own-list" => only(json!(self.own.iter().map(Own::info).collect::<Vec<_>>())),
            "ways" => only(import::ways(q.t("name"), &String::from_utf8_lossy(data))?),
            "export" => {
                let g = self.grid()?;
                let (most, up) = (q.or("most", 512.0) as usize, q.or("up", 1.0).clamp(0.1, 20.0));
                let none: &[House] = &[];
                let houses = if v["houses"] == false { none } else { &self.houses };
                let more = if v["houses"] == false { (&[][..], &[][..]) } else { (&self.more.0[..], &self.more.1[..]) };
                let lines = || contour::lines(g, q.or("step", contour::step(g)).max(0.1), 1);
                let b = match q.t("format") {
                    "stl" => export::stl(g, if houses.is_empty() { &g.z } else { self.tops(g) }, q.or("width", 150.0).clamp(10.0, 2000.0), q.or("base", 4.0).clamp(0.4, 200.0), up, most),
                    "glb" => export::glb(g, houses, more, up, most, data)?,
                    "obj" => export::obj(g, houses, more, up, most).into_bytes(),
                    "png16" => export::png16(g)?,
                    "tif" => export::geotiff(g)?,
                    "asc" => export::asc(g).into_bytes(),
                    "dxf" => export::dxf(&lines(), q.or("step", contour::step(g)) * 5.0).into_bytes(),
                    "geojson" => export::geojson(g, &lines()).into_bytes(),
                    _ => return Err("this kind of file is not written".into()),
                };
                Ok((json!(null), b))
            }
            other => Err(format!("unknown call {other}")),
        }
    }

    /// A question: length of the JSON (u32, little endian), the JSON, then the bytes.
    /// An answer: length of its JSON, the JSON filled up with blanks so that the bytes begin at a
    /// multiple of four, then the bytes. The JSON is { "ok": … } or { "error": "…" }.
    pub fn answer(&mut self, question: &[u8]) -> Vec<u8> {
        let r = (|| {
            let n = u32::from_le_bytes(question.get(..4).ok_or("an empty question")?.try_into().map_err(|_| "an empty question")?) as usize;
            let (text, data) = question[4..].split_at_checked(n).ok_or("the question is cut off")?;
            let v: Value = serde_json::from_slice(text).map_err(|e| e.to_string())?;
            self.call(&v, data)
        })();
        let (v, b) = match r {
            Ok((v, b)) => (json!({ "ok": v }), b),
            Err(e) => (json!({ "error": e }), vec![]),
        };
        let mut text = v.to_string().into_bytes();
        while text.len() % 4 != 0 {
            text.push(b' ');
        }
        let mut out = (text.len() as u32).to_le_bytes().to_vec();
        out.extend(text);
        out.extend(b);
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_whole_visit() {
        let mut a = App::default();
        assert!(a.call(&json!({ "do": "sky" }), &[]).is_err());
        let region = json!({ "lon": 128.4, "lat": 38.1, "w": 6000, "h": 6000 });
        let (p, _) = a.call(&json!({ "do": "plan", "region": region, "n": 129, "size": 256, "max": 15 }), &[]).unwrap();
        let t = dem::encode_terrarium(256, |_, _| 321.5);
        for xy in p["tiles"].as_array().unwrap() {
            a.call(&json!({ "do": "tile", "z": p["z"], "x": xy[0], "y": xy[1], "code": "terrarium" }), &t).unwrap();
        }
        let (h, b) = a.call(&json!({ "do": "land", "nx": p["nx"], "ny": p["ny"] }), &[]).unwrap();
        assert!((h["min"].as_f64().unwrap() - 321.5).abs() < 1e-3 && h["holes"] == 0.0 && b.len() == 129 * 129 * 4);
        let (s, _) = a.call(&json!({ "do": "at", "lon": 128.4, "lat": 38.1 }), &[]).unwrap();
        assert!((s["z"].as_f64().unwrap() - 321.5).abs() < 1e-3 && s["slope"].as_f64().unwrap() < 1e-3);
        for f in ["stl", "glb", "obj", "png16", "tif", "asc", "dxf", "geojson"] {
            assert!(!a.call(&json!({ "do": "export", "format": f }), &[]).unwrap().1.is_empty(), "{f}");
        }
        assert!(a.call(&json!({ "do": "fly" }), &[]).is_err());
    }
    #[test]
    fn packing() {
        let q = br#"{"do":"zone","lon":127,"lat":37.5}"#;
        let mut b = (q.len() as u32).to_le_bytes().to_vec();
        b.extend(q);
        let r = App::default().answer(&b);
        let n = u32::from_le_bytes(r[..4].try_into().unwrap()) as usize;
        assert!(n % 4 == 0 && std::str::from_utf8(&r[4..4 + n]).unwrap().contains("Asia/Seoul"));
        assert!(String::from_utf8_lossy(&App::default().answer(&[9, 0, 0, 0, 1])).contains("error"));
    }
}
