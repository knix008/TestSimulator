//! Slide transitions and uncovering filters by their smil types and subtypes.

use crate::effects;
use crate::model::Transition;
use crate::util::{attr, children, Node};

/// A filter ("wipe(left)") as a smil type, its subtype and whether it runs backwards.
pub fn smil_filter(f: &str) -> (&'static str, &'static str, bool) {
    let (name, arg) = f.split_once('(').map_or((f, ""), |(n, a)| (n, a.trim_end_matches(')')));
    let way = if arg == "vertical" { "vertical" } else { "horizontal" };
    match (name, arg) {
        ("wipe", "left") => ("barWipe", "leftToRight", false),
        ("wipe", "right") => ("barWipe", "leftToRight", true),
        ("wipe", "up") => ("barWipe", "topToBottom", false),
        ("wipe", _) => ("barWipe", "topToBottom", true),
        ("barn", a) => ("barnDoorWipe", if a.ends_with("Vertical") { "vertical" } else { "horizontal" }, a.starts_with("in")),
        ("circle", a) => ("ellipseWipe", "horizontal", a == "in"),
        ("box", a) => ("irisWipe", "rectangle", a == "in"),
        ("diamond", a) => ("irisWipe", "diamond", a == "in"),
        ("plus", a) => ("fourBoxWipe", "cornersOut", a == "in"),
        ("wheel", a) => {
            let blades = match a {
                "2" => "twoBladeVertical",
                "3" => "threeBlade",
                "4" => "fourBlade",
                "8" => "eightBlade",
                _ => "oneBlade",
            };
            ("pinWheelWipe", blades, false)
        }
        ("randombar", _) => ("randomBarWipe", way, false),
        ("blinds", _) => ("blindsWipe", way, false),
        ("checkerboard", a) => ("checkerBoardWipe", if a == "down" { "down" } else { "across" }, false),
        ("dissolve", _) => ("dissolve", "", false),
        ("slide", "fromLeft") => ("slideWipe", "fromLeft", false),
        ("slide", "fromRight") => ("slideWipe", "fromRight", false),
        ("slide", "fromTop") => ("slideWipe", "fromTop", false),
        ("slide", _) => ("slideWipe", "fromBottom", false),
        ("strips", a) => ("waterfallWipe", if a.ends_with("Left") { "horizontalRight" } else { "horizontalLeft" }, a.starts_with("up")),
        ("wedge", _) => ("fanWipe", "centerTop", false),
        _ => ("fade", "crossfade", false),
    }
}

/// Our transitions: kind, direction or option, type, subtype, backwards.
const TRANSITIONS: &[(&str, &str, &str, &str, bool)] = &[
    ("fade", "", "fade", "crossfade", false),
    ("fade", "black", "fade", "fadeOverColor", false),
    ("push", "l", "pushWipe", "fromLeft", false),
    ("push", "r", "pushWipe", "fromRight", false),
    ("push", "u", "pushWipe", "fromTop", false),
    ("push", "d", "pushWipe", "fromBottom", false),
    ("wipe", "l", "barWipe", "leftToRight", false),
    ("wipe", "r", "barWipe", "leftToRight", true),
    ("wipe", "u", "barWipe", "topToBottom", false),
    ("wipe", "d", "barWipe", "topToBottom", true),
    ("wipe", "ul", "diagonalWipe", "topLeft", false),
    ("wipe", "ur", "diagonalWipe", "topRight", false),
    ("wipe", "dl", "diagonalWipe", "topRight", true),
    ("wipe", "dr", "diagonalWipe", "topLeft", true),
    ("split", "verticalOut", "barnDoorWipe", "vertical", false),
    ("split", "verticalIn", "barnDoorWipe", "vertical", true),
    ("split", "horizontalOut", "barnDoorWipe", "horizontal", false),
    ("split", "horizontalIn", "barnDoorWipe", "horizontal", true),
    ("cover", "l", "slideWipe", "fromLeft", false),
    ("cover", "r", "slideWipe", "fromRight", false),
    ("cover", "u", "slideWipe", "fromTop", false),
    ("cover", "d", "slideWipe", "fromBottom", false),
    ("cover", "ul", "slideWipe", "fromTopLeft", false),
    ("cover", "ur", "slideWipe", "fromTopRight", false),
    ("cover", "dl", "slideWipe", "fromBottomLeft", false),
    ("cover", "dr", "slideWipe", "fromBottomRight", false),
    ("uncover", "l", "slideWipe", "fromLeft", true),
    ("uncover", "r", "slideWipe", "fromRight", true),
    ("uncover", "u", "slideWipe", "fromTop", true),
    ("uncover", "d", "slideWipe", "fromBottom", true),
    ("uncover", "ul", "slideWipe", "fromTopLeft", true),
    ("uncover", "ur", "slideWipe", "fromTopRight", true),
    ("uncover", "dl", "slideWipe", "fromBottomLeft", true),
    ("uncover", "dr", "slideWipe", "fromBottomRight", true),
    ("shape", "circle", "ellipseWipe", "circle", false),
    ("shape", "diamond", "irisWipe", "diamond", false),
    ("shape", "plus", "fourBoxWipe", "cornersOut", false),
    ("shape", "out", "irisWipe", "rectangle", false),
    ("shape", "in", "irisWipe", "rectangle", true),
    ("randomBars", "vertical", "randomBarWipe", "vertical", false),
    ("randomBars", "horizontal", "randomBarWipe", "horizontal", false),
    ("strips", "dl", "waterfallWipe", "horizontalRight", false),
    ("strips", "dr", "waterfallWipe", "horizontalLeft", false),
    ("strips", "ur", "waterfallWipe", "horizontalRight", true),
    ("strips", "ul", "waterfallWipe", "horizontalLeft", true),
    ("wedge", "", "fanWipe", "centerTop", false),
    ("dissolve", "", "dissolve", "", false),
    ("checker", "across", "checkerBoardWipe", "across", false),
    ("checker", "down", "checkerBoardWipe", "down", false),
    ("blinds", "vertical", "blindsWipe", "vertical", false),
    ("blinds", "horizontal", "blindsWipe", "horizontal", false),
    ("clock", "clockwise", "clockWipe", "clockwiseTwelve", false),
    ("clock", "counter", "clockWipe", "clockwiseTwelve", true),
    ("clock", "2", "pinWheelWipe", "twoBladeVertical", false),
    ("clock", "4", "pinWheelWipe", "fourBlade", false),
    ("clock", "8", "pinWheelWipe", "eightBlade", false),
    ("comb", "horizontal", "pushWipe", "combHorizontal", false),
    ("comb", "vertical", "pushWipe", "combVertical", false),
    ("news", "", "zoom", "rotateIn", false),
    ("random", "", "random", "", false),
];

/// (type, subtype, backwards); what OpenDocument has no name for is a crossfade there.
pub fn to_smil(t: &Transition) -> (&'static str, &'static str, bool) {
    let list = || TRANSITIONS.iter().filter(|r| r.0 == t.kind);
    let r = list().find(|r| !r.1.is_empty() && (r.1 == t.option || r.1 == t.dir)).or_else(|| list().next()).unwrap_or(&TRANSITIONS[0]);
    (r.2, r.3, r.4)
}

/// (kind, direction, option).
pub fn from_smil(ty: &str, sub: &str, back: bool) -> (&'static str, String, String) {
    let list = || TRANSITIONS.iter().filter(|r| r.2 == ty);
    let Some(r) = list().find(|r| r.3 == sub && r.4 == back).or_else(|| list().find(|r| r.3 == sub)).or_else(|| list().next()) else {
        let option = |k: &'static str, o: &str| (k, String::new(), o.to_string());
        return match ty {
            "doubleBarnDoorWipe" => option("split", "verticalOut"),
            "doubleFanWipe" | "singleSweepWipe" | "parallelSnakesWipe" | "spiralWipe" | "boxSnakesWipe" => option("clock", "clockwise"),
            "veeWipe" | "triangleWipe" | "arrowHeadWipe" | "pentagonWipe" | "hexagonWipe" | "starWipe" | "roundRectWipe" | "eyeWipe" | "miscShapeWipe" | "miscDiagonalWipe" => option("shape", "circle"),
            _ => option("fade", ""),
        };
    };
    if effects::catalogue().transitions.iter().any(|t| t.id == r.0 && t.dirs.iter().any(|d| d == r.1)) {
        (r.0, r.1.into(), String::new())
    } else {
        (r.0, String::new(), r.1.into())
    }
}

/// The page's transition when it is written in the animation tree.
pub fn page_filter<'a, 'i: 'a>(page: Node<'a, 'i>) -> Option<Node<'a, 'i>> {
    let root = children(page, "par").next()?;
    let found = root.descendants().find(|n| n.tag_name().name() == "transitionFilter" && attr(*n, "targetElement").is_none());
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn transitions_come_back() {
        for r in TRANSITIONS {
            let t = Transition { kind: r.0.into(), option: r.1.into(), ..Default::default() };
            let (ty, sub, back) = to_smil(&t);
            let (kind, dir, option) = from_smil(ty, sub, back);
            assert_eq!((kind, if dir.is_empty() { option } else { dir }), (r.0, r.1.to_string()));
        }
    }
}
