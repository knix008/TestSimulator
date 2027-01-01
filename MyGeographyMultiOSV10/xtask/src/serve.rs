//! The web version from the sources as they are (index.html, src/, doc/, assets/ and public/ at the
//! top; nothing cached, so a reload shows the latest code), and a map service of our own under
//! `fake/` for the tests: a made-up land with houses and names, so that they need no network.
use crate::util;
use anyhow::Result;
use geocore::{dem, mvt};
use geoserver::http;
use std::sync::Arc;

pub struct Server {
    pub url: String,
}

/// These come from the project folder, everything else from public/.
pub const SOURCE_TOPS: [&str; 7] = ["index.html", "print.html", "guide.html", "src", "doc", "assets", "samples"];

/// Starts serving on 127.0.0.1:`port` (0: any free port) in the background.
pub fn start(port: u16) -> Result<Server> {
    let files: http::Files = Arc::new(|path: &str| {
        if let Some(p) = path.strip_prefix("fake/") {
            return fake(p);
        }
        let top = path.split('/').next().unwrap_or("");
        let file = if SOURCE_TOPS.contains(&top) { util::root().join(path) } else { util::root().join("public").join(path) };
        std::fs::read(file).ok()
    });
    let port = http::start("127.0.0.1", port, files)?;
    Ok(Server { url: format!("http://127.0.0.1:{port}/") })
}

/// The height of the made-up land at a place of the world map (0…1): hills, a ridge and a lake.
pub fn height(u: f64, v: f64) -> f64 {
    let (x, y) = (u * 40_075_016.0, v * 40_075_016.0);
    500.0 + 260.0 * (x / 2600.0).sin() * (y / 3100.0).cos() + 130.0 * (x / 900.0 + y / 1300.0).sin() + 40.0 * (x / 310.0).sin() * (y / 270.0).sin()
}

/// `kind/z/x/y` or `search`.
fn fake(path: &str) -> Option<Vec<u8>> {
    if path == "search" {
        return Some(r#"[{"display_name":"시험산, 시험군, 시험도","lon":"127.5","lat":"37.5","boundingbox":["37.45","37.55","127.44","127.56"]},{"display_name":"시험시, 시험도","lon":"127.0","lat":"37.2","boundingbox":["37.1","37.3","126.9","127.1"]}]"#.into());
    }
    let mut parts = path.split('/');
    let kind = parts.next()?;
    let mut number = || parts.next()?.parse::<i64>().ok();
    let (z, x, y) = (number()?, number()?, number()?);
    let n = (1i64 << z) as f64;
    let at = move |i: u32, j: u32| ((x as f64 + (f64::from(i) + 0.5) / 256.0) / n, (y as f64 + (f64::from(j) + 0.5) / 256.0) / n);
    Some(match kind {
        "height" => dem::encode_terrarium(256, |i, j| { let (u, v) = at(i, j); height(u, v) }),
        "map" => dem::encode_picture(256, |i, j| {
            let (u, v) = at(i, j);
            let h = height(u, v) / 1000.0;
            let line = if i == 0 || j == 0 { 0.8 } else { 1.0 };
            [90.0 + 130.0 * h, 150.0 + 60.0 * h, 90.0 + 60.0 * h, 255.0].map(|c| (c * line) as u8)
        }),
        "overlay" => dem::encode_picture(256, |i, j| if (i + j) % 64 < 3 { [200, 40, 160, 255] } else { [0; 4] }),
        "vector" => {
            let mut list = vec![("place", 1u64, vec![("name", mvt::V::Text("시험마을".into())), ("name:en", mvt::V::Text("Testville".into())), ("class", mvt::V::Text("village".into()))], vec![vec![[0.5, 0.5]]])];
            if z == 14 {
                for i in 0..36 {
                    let (a, b) = (0.1 + 0.14 * f64::from(i % 6), 0.1 + 0.14 * f64::from(i / 6));
                    list.push(("building", 3, vec![("render_height", mvt::V::Number(f64::from(10 + i * 3)))], vec![vec![[a, b], [a + 0.03, b], [a + 0.03, b + 0.02], [a, b + 0.02]]]));
                }
            }
            mvt::write(&list)
        }
        // Houses with roofs, one of parts, one without a height, on other places than the plain ones.
        "buildings" => {
            let text = |t: &str| mvt::V::Text(t.into());
            let mut list = vec![];
            for i in 0..36 {
                let (a, b) = (0.1 + 0.14 * f64::from(i % 6), 0.1 + 0.14 * f64::from(i / 6));
                let ring = |w: f64, d: f64| vec![vec![[a, b], [a + w, b], [a + w, b + d], [a, b + d]]];
                let id = format!("{x}-{y}-{i}");
                let high = mvt::V::Number(f64::from(10 + i * 3));
                let roof = ["gabled", "hipped", "pyramidal", "dome", "mansard", "flat"][i as usize % 6];
                match i % 7 {
                    0 => list.push(("building", 3, vec![("id", text(&id))], ring(0.006, 0.005))),
                    1 => {
                        list.push(("building", 3, vec![("id", text(&id)), ("has_parts", mvt::V::Bool(true)), ("height", high.clone())], ring(0.03, 0.02)));
                        list.push(("building_part", 3, vec![("id", text(&format!("{id}a"))), ("building_id", text(&id)), ("height", mvt::V::Number(8.0))], ring(0.03, 0.02)));
                        list.push(("building_part", 3, vec![("id", text(&format!("{id}b"))), ("building_id", text(&id)), ("min_height", mvt::V::Number(8.0)), ("height", high)], ring(0.012, 0.012)));
                    }
                    2 => list.push(("building", 3, vec![("id", text(&id)), ("num_floors", mvt::V::Number(f64::from(3 + i)))], ring(0.03, 0.02))),
                    _ => list.push(("building", 3, vec![("id", text(&id)), ("height", high), ("roof_shape", text(roof))], ring(0.03, 0.02))),
                }
            }
            if z == 14 { mvt::write(&list) } else { return None }
        }
        // Trees, a row of them, a wood, a bridge, a wall, a mast and wires.
        "things" => {
            let text = |t: &str| mvt::V::Text(t.into());
            let of = |class: &str, tags: &str| vec![("id", text(&format!("{x}-{y}-{class}"))), ("class", text(class)), ("source_tags", text(tags))];
            let mut list = vec![];
            for i in 0..20 { list.push(("land", 1, of("tree", "{\"height\":\"12\"}"), vec![vec![[0.05 + 0.04 * f64::from(i), 0.07]]])); }
            list.push(("land", 2, of("tree_row", "{}"), vec![vec![[0.05, 0.9], [0.3, 0.9]]]));
            list.push(("land", 3, of("wood", "{}"), vec![vec![[0.5, 0.86], [0.6, 0.86], [0.6, 0.95], [0.5, 0.95]]]));
            list.push(("infrastructure", 2, of("bridge", "{\"highway\":\"primary\",\"lanes\":\"4\"}"), vec![vec![[0.3, 0.45], [0.4, 0.47]]]));
            list.push(("infrastructure", 2, of("city_wall", "{}"), vec![vec![[0.7, 0.45], [0.8, 0.5]]]));
            list.push(("infrastructure", 1, of("power_tower", "{}"), vec![vec![[0.45, 0.3]]]));
            list.push(("infrastructure", 2, of("power_line", "{}"), vec![vec![[0.45, 0.3], [0.55, 0.3]]]));
            if z == 13 { mvt::write(&list) } else { return None }
        }
        _ => return None,
    })
}
