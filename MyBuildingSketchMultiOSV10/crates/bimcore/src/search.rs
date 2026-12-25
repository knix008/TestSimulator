//! Looks for good shapes of a building: many schemes for one wish, each built and measured, the
//! best ones by what counts most.
use crate::energy;
use crate::gen::{self, Scheme, Wing};
use crate::geom::*;
use crate::model::Doc;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default)]
pub struct Wish {
    #[serde(rename = "use")]
    pub usage: String,
    /// Floor area wanted, m²
    pub area: f64,
    /// The site, mm
    pub width: f64,
    pub depth: f64,
    pub floors: u32,
    /// Coverage allowed, %
    pub coverage: f64,
    pub count: usize,
    pub seed: u32,
    /// What counts: energy, cost, light, garden; 0 … 1 each.
    pub energy: f64,
    pub cost: f64,
    pub light: f64,
    pub garden: f64,
}

impl Default for Wish {
    fn default() -> Wish {
        Wish { usage: "office".into(), area: 3000., width: 50_000., depth: 40_000., floors: 12, coverage: 60., count: 24, seed: 1, energy: 1., cost: 1., light: 1., garden: 0.5 }
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct Found {
    pub scheme: Scheme,
    pub shape: &'static str,
    pub area: f64,
    pub floors: u32,
    pub coverage: f64,
    /// kWh/m² a year
    pub energy: f64,
    /// Compared with others only: 1 is a plain square block.
    pub cost: f64,
    /// Share of the floor within 7 m of a window, %
    pub light: f64,
    pub score: f64,
    /// Nothing else is better in every way.
    pub best: bool,
}

struct Dice(u32);
impl Dice {
    fn roll(&mut self) -> f64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 17;
        self.0 ^= self.0 << 5;
        self.0 as f64 / u32::MAX as f64
    }
    fn of<'a, T>(&mut self, l: &'a [T]) -> &'a T {
        &l[((self.roll() * l.len() as f64) as usize).min(l.len() - 1)]
    }
}

fn wings(shape: &str, w: f64, d: f64, thick: f64) -> Vec<(f64, f64, f64, f64)> {
    match shape {
        "l" => vec![(0., 0., w, thick), (0., thick, thick, d - thick)],
        "u" => vec![(0., 0., w, thick), (0., thick, thick, d - thick), (w - thick, thick, thick, d - thick)],
        "court" => vec![(0., 0., w, thick), (0., thick, thick, d - 2. * thick), (w - thick, thick, thick, d - 2. * thick), (0., d - thick, w, thick)],
        "h" => vec![(0., 0., thick, d), (w - thick, 0., thick, d), (thick, (d - thick) / 2., w - 2. * thick, thick)],
        _ => vec![(0., 0., w, d)],
    }
}

pub fn run(q: &Wish) -> Result<Vec<Found>, String> {
    if !gen::USES.iter().any(|u| u.0 == q.usage) {
        return Err("unknown use".into());
    }
    if !(50.0..=200_000.0).contains(&q.area) || !(8000.0..=500_000.0).contains(&q.width) || !(8000.0..=500_000.0).contains(&q.depth) {
        return Err("the site or the area does not work".into());
    }
    let mut dice = Dice(q.seed.wrapping_mul(2_654_435_761) | 1);
    let mut out: Vec<Found> = vec![];
    let most = q.width * q.depth / 1e6 * (q.coverage.clamp(5., 100.) / 100.0);
    for _ in 0..q.count.clamp(4, 80) * 12 {
        if out.len() >= q.count.clamp(4, 80) {
            break;
        }
        let shape = *dice.of(&["bar", "square", "l", "u", "court", "h", "tower"]);
        let floors = 1 + (dice.roll() * q.floors.clamp(1, 60) as f64) as u32;
        let floors = floors.min(q.floors.clamp(1, 60));
        let foot = q.area / floors as f64;
        let thick = *dice.of(&[12_000., 14_400., 16_800., 19_200.]);
        // The outline that gives the floor area wanted.
        let ratio = match shape { "bar" => 2.2 + dice.roll() * 2., "tower" | "square" => 1. + dice.roll() * 0.3, _ => 1. + dice.roll() * 0.7 };
        let real = |k: f64| wings(shape, k * ratio, k, thick).iter().map(|w| w.2 * w.3).sum::<f64>() / 1e6;
        let (mut lo, mut hi) = (if matches!(shape, "bar" | "square" | "tower") { 7000. } else { thick * 2.0 + 6000. }, q.depth);
        if real(lo) > foot * 1.15 || real(hi) < foot * 0.85 {
            continue;
        }
        for _ in 0..30 {
            let k = (lo + hi) / 2.0;
            if real(k) < foot { lo = k } else { hi = k }
        }
        let (w, d) = (((lo * ratio) / 600.).round() * 600., (lo / 600.).round() * 600.);
        let list = wings(shape, w, d, thick);
        let ground = list.iter().map(|w| w.2 * w.3).sum::<f64>() / 1e6;
        if w > q.width || d > q.depth || ground > most * 1.001 || list.iter().any(|w| w.2 < 5000. || w.3 < 5000.) {
            continue;
        }
        let facade = *dice.of(&["window", "tall", "glass", "fin"]);
        let wall = *dice.of(gen::WALLS);
        let roof = *dice.of(&["flat", "green"]);
        let (x, y) = ((q.width - w) / 2., (q.depth - d) / 2.);
        let scheme = Scheme { name: String::new(), storey: 3600., garden: false, services: false, wings: list.iter().map(|r| Wing { usage: q.usage.clone(), x: x + r.0, y: y + r.1, w: r.2, d: r.3, rot: 0., from: 0, floors, facade: facade.into(), roof: roof.into(), wall: wall.into() }).collect() };
        let Ok(doc) = gen::build(&scheme) else { continue };
        let Ok(e) = energy::rough(&doc) else { continue };
        let skin = skin(&doc);
        // Rough prices: each m² of floor 1, of wall 0.9, of glass wall 1.6; higher costs more.
        let price = (e.area * (1. + floors as f64 * 0.006) + skin.0 * 0.45 + skin.1 * 0.9 + ground * 0.8) / e.area;
        let near: f64 = list.iter().map(|r| { let (a, b) = ((r.2 - 14_000.).max(0.), (r.3 - 14_000.).max(0.)); (r.2 * r.3 - a * b) / 1e6 }).sum::<f64>() / ground;
        let bright = match facade { "glass" => 1.0, "fin" => 0.95, "tall" => 0.9, _ => 0.75 };
        out.push(Found { scheme, shape, area: ground * floors as f64, floors, coverage: ground / (q.width * q.depth / 1e6) * 100., energy: e.each, cost: price, light: near * bright * 100., score: 0., best: false });
    }
    if out.is_empty() {
        return Err("nothing fits: allow more storeys or less area".into());
    }
    let span = |f: &dyn Fn(&Found) -> f64| out.iter().map(f).fold((f64::MAX, f64::MIN), |r, v| (r.0.min(v), r.1.max(v)));
    let (e, c, l, g) = (span(&|f| f.energy), span(&|f| f.cost), span(&|f| f.light), span(&|f| f.coverage));
    // 0 … 1, the higher the better.
    let good = |v: f64, r: (f64, f64), low: bool| if r.1 - r.0 < 1e-9 { 1.0 } else if low { (r.1 - v) / (r.1 - r.0) } else { (v - r.0) / (r.1 - r.0) };
    let marks: Vec<[f64; 4]> = out.iter().map(|f| [good(f.energy, e, true), good(f.cost, c, true), good(f.light, l, false), good(f.coverage, g, true)]).collect();
    let weight = [q.energy, q.cost, q.light, q.garden].map(|w| w.clamp(0., 1.));
    let sum: f64 = weight.iter().sum::<f64>().max(1e-9);
    for (i, f) in out.iter_mut().enumerate() {
        f.score = (0..4).map(|k| marks[i][k] * weight[k]).sum::<f64>() / sum * 100.;
        f.best = !marks.iter().any(|o| (0..4).all(|k| o[k] >= marks[i][k]) && (0..4).any(|k| o[k] > marks[i][k]));
    }
    out.sort_by(|a, b| b.score.total_cmp(&a.score));
    for (i, f) in out.iter_mut().enumerate() {
        f.scheme.name = format!("대안 {}", i + 1);
        f.scheme.garden = true;
        f.scheme.services = true;
    }
    Ok(out)
}

/// Wall and glass wall, m².
fn skin(d: &Doc) -> (f64, f64) {
    let sum = |cat: &str| d.elems.values().filter(|e| e.cat == cat && (cat == "curtain" || d.flag(e, "exterior"))).map(|e| d.track(e).len() * d.num(e, "height") / 1e6).sum::<f64>();
    (sum("wall"), sum("curtain"))
}

/// The outline of a scheme for a little picture.
pub fn outline(s: &Scheme) -> Vec<Vec<P2>> {
    s.wings.iter().map(|w| [(0., 0.), (w.w, 0.), (w.w, w.d), (0., w.d)].map(|p| p2(w.x, w.y) + p2(p.0, p.1).rotated(w.rot.to_radians())).to_vec()).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn alternatives_are_found_and_ranked() {
        let q = Wish { area: 2400., count: 10, floors: 8, ..Default::default() };
        let f = run(&q).unwrap();
        assert!(f.len() >= 8, "{}", f.len());
        assert!(f.iter().all(|f| (f.area / 2400. - 1.).abs() < 0.25 && f.coverage <= 60.1 && f.floors <= 8));
        assert!(f.windows(2).all(|w| w[0].score >= w[1].score) && f.iter().any(|f| f.best));
        // The same wish finds the same, another weight another order.
        assert_eq!(run(&q).unwrap()[0].score, f[0].score);
        let green = run(&Wish { energy: 0., cost: 0., light: 0., garden: 1., ..q.clone() }).unwrap();
        assert!(green[0].coverage <= green[green.len() - 1].coverage);
        assert!(run(&Wish { area: 90_000., floors: 2, ..q }).is_err());
    }
}
