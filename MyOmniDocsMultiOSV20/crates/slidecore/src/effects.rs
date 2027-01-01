//! The catalogue of effects, motion paths and transitions (effects.json): the page plays them from it
//! (`slide.effects`), the files are written from it. Each effect is a set of tracks over its time:
//! `x`, `y` (parts of the slide, or "off": in from outside on the side of `dir`), `w`, `h` and `s` (size),
//! `r` (degrees), `o` (opacity) and `f`, a filter that uncovers the element ("wipe({d})", "barn({o})" …).

use serde::Deserialize;
use serde_json::Value;
use std::sync::OnceLock;

pub type Track = Vec<(f64, f64)>;

#[derive(Deserialize, Debug, Clone, PartialEq)]
#[serde(untagged)]
pub enum Place {
    /// "off": from outside the slide.
    Off(String),
    Track(Track),
}

#[derive(Deserialize, Debug, Clone)]
pub struct Effect {
    pub id: String,
    /// The preset number presentation files know it by.
    pub n: u32,
    /// Its OpenDocument name ("ooo-entrance-…").
    pub ooo: String,
    pub dur: f64,
    /// A 3D model's animation (Arrive, Turntable…): files keep it with an ordinary effect as the
    /// fallback, so its number and OpenDocument name are that effect's.
    #[serde(default)]
    pub model: bool,
    #[serde(default)]
    pub dirs: Vec<String>,
    #[serde(default)]
    pub opts: Vec<String>,
    pub x: Option<Place>,
    pub y: Option<Place>,
    pub w: Option<Track>,
    pub h: Option<Track>,
    pub s: Option<Track>,
    pub r: Option<Track>,
    pub o: Option<Track>,
    pub f: Option<String>,
    /// Emphasis: the size in percent, the turn, the transparency, the font size, what a colour goes to.
    pub scale: Option<f64>,
    pub turn: Option<f64>,
    pub opacity: Option<f64>,
    pub font: Option<f64>,
    pub color: Option<String>,
    #[serde(default)]
    pub back: bool,
    #[serde(default)]
    pub bold: bool,
    #[serde(default)]
    pub under: bool,
    #[serde(default)]
    pub css: Vec<String>,
}

#[derive(Deserialize, Debug, Clone)]
pub struct MotionPath {
    pub id: String,
    pub n: u32,
    pub path: String,
}

#[derive(Deserialize, Debug, Clone)]
pub struct Trans {
    pub id: String,
    #[serde(default)]
    pub opts: Vec<String>,
    #[serde(default)]
    pub dirs: Vec<String>,
    pub dur: f64,
}

#[derive(Deserialize, Debug, Clone)]
pub struct Catalogue {
    pub entrance: Vec<Effect>,
    pub emphasis: Vec<Effect>,
    pub paths: Vec<MotionPath>,
    pub transitions: Vec<Trans>,
}

const TEXT: &str = include_str!("effects.json");

pub fn catalogue() -> &'static Catalogue {
    static C: OnceLock<Catalogue> = OnceLock::new();
    C.get_or_init(|| serde_json::from_str(TEXT).expect("effects.json"))
}

/// The catalogue as the page gets it.
pub fn json() -> Value {
    serde_json::from_str(TEXT).unwrap_or(Value::Null)
}

/// An effect by our name. Older names: "spin" and "grow" coming in are "growTurn".
pub fn effect(kind: &str, id: &str) -> Option<&'static Effect> {
    let c = catalogue();
    if kind == "emphasis" {
        return c.emphasis.iter().find(|e| e.id == id);
    }
    let id = match id {
        "spin" | "grow" => "growTurn",
        "pulse" => "fade",
        v => v,
    };
    c.entrance.iter().find(|e| e.id == id)
}

pub fn by_number(kind: &str, n: u32) -> Option<&'static Effect> {
    let c = catalogue();
    (if kind == "emphasis" { &c.emphasis } else { &c.entrance }).iter().find(|e| e.n == n)
}

/// By the OpenDocument preset id ("ooo-entrance-fly-in", "ooo-exit-fly-out", …).
pub fn by_odf(kind: &str, id: &str) -> Option<&'static Effect> {
    let name = id.strip_prefix("ooo-").and_then(|v| v.split_once('-')).map_or(id, |v| v.1);
    let c = catalogue();
    let list = if kind == "emphasis" { &c.emphasis } else { &c.entrance };
    list.iter().find(|e| e.ooo == name).or_else(|| {
        // The way out of a pair: "fly-out" ↔ "fly-in".
        let back = name.replace("-out", "-in");
        list.iter().find(|e| e.ooo == back)
    })
}

const SUBTYPES: [(&str, u32); 28] = [
    ("u", 1),
    ("r", 2),
    ("d", 4),
    ("l", 8),
    ("ur", 3),
    ("dr", 6),
    ("ul", 9),
    ("dl", 12),
    ("upRight", 3),
    ("downRight", 6),
    ("upLeft", 9),
    ("downLeft", 12),
    ("horizontal", 10),
    ("across", 10),
    ("vertical", 5),
    ("down", 5),
    ("in", 16),
    ("out", 32),
    ("inCenter", 528),
    ("inVertical", 21),
    ("inHorizontal", 26),
    ("outVertical", 37),
    ("outHorizontal", 42),
    ("1", 1),
    ("2", 2),
    ("3", 3),
    ("4", 4),
    ("8", 8),
];

/// The preset subtype of a direction or an option.
pub fn subtype(v: &str) -> u32 {
    SUBTYPES.iter().find(|s| s.0 == v).map_or(0, |s| s.1)
}

/// The direction and the option a subtype means for an effect.
pub fn from_subtype(e: &Effect, sub: u32) -> (String, String) {
    let pick = |list: &[String]| list.iter().find(|v| subtype(v) == sub).cloned().unwrap_or_default();
    (pick(&e.dirs), pick(&e.opts))
}

/// The filter of an effect with its direction and option put in.
pub fn filter(e: &Effect, dir: &str, option: &str) -> Option<String> {
    let f = e.f.as_ref()?;
    let dir = if dir.is_empty() { e.dirs.first().map_or("d", String::as_str) } else { dir };
    let (word, side) = match dir {
        "l" => ("left", "fromLeft"),
        "r" => ("right", "fromRight"),
        "u" => ("up", "fromTop"),
        _ => ("down", "fromBottom"),
    };
    let opt = if option.is_empty() { e.opts.first().cloned().unwrap_or_default() } else { option.to_string() };
    Some(f.replace("{d}", word).replace("{D}", side).replace("{o}", &opt))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_catalogue_is_whole() {
        let c = catalogue();
        assert!(c.entrance.len() >= 50 && c.emphasis.len() >= 30 && c.paths.len() >= 40 && c.transitions.len() >= 48);
        for e in c.entrance.iter().filter(|e| !e.model) {
            assert_eq!(by_number("entrance", e.n).unwrap().id, e.id);
            assert_eq!(by_odf("entrance", &format!("ooo-entrance-{}", e.ooo)).unwrap().id, e.id);
            for v in e.dirs.iter().chain(&e.opts) {
                let sub = subtype(v);
                assert!(sub > 0, "{v}");
                let (d, o) = from_subtype(e, sub);
                assert!(&d == v || &o == v, "{} {v}", e.id);
            }
        }
    }
}
