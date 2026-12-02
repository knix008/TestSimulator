//! Package limits: every slide transition of the app ⇄ the format's own transition XML.
//!
//! The element names / attributes are exactly what is written for each standard entry effect
//! (collected from reference files: one slide per effect). Transitions the format does not
//! have (the app-only ones) go out as the closest standard transition; the slide's fidelity stash keeps
//! the exact one for this app.
//!
//! `native(effect, option)` → `(requires, choice element, fallback element)`: `requires` is the
//! namespace the Choice branch needs (`p14`, `p15` or `p159`); the fallback is a plain
//! PresentationML 2006 element for readers that do not know it.

/// l / r / u / d (and the diagonals lu / ru / ld / rd) of an app direction option.
pub fn side(o: &str) -> &'static str {
    match o {
        "right" => "r",
        "up" | "top" => "u",
        "down" | "bottom" => "d",
        "upLeft" => "lu",
        "upRight" => "ru",
        "downLeft" => "ld",
        "downRight" => "rd",
        _ => "l",
    }
}
fn lr(o: &str) -> &'static str {
    if matches!(o, "right" | "upRight" | "downRight") { "r" } else { "l" }
}
fn four(o: &str) -> &'static str {
    match side(o) {
        "lu" | "ld" => "l",
        "ru" | "rd" => "r",
        s => s,
    }
}
/// ` dir="x"` unless x is the element's default.
fn dir_attr(d: &str, default: &str) -> String {
    if d == default { String::new() } else { format!(" dir=\"{d}\"") }
}
fn vert(o: &str) -> &'static str {
    if o == "vertical" { " dir=\"vert\"" } else { "" }
}
fn p15(prst: &str, inv: bool) -> (&'static str, String, String) {
    ("p15", format!("<p15:prstTrans prst=\"{prst}\"{}/>", if inv { " invX=\"1\"" } else { "" }), "<p:fade/>".into())
}
fn p14(el: String, fallback: &str) -> (&'static str, String, String) {
    ("p14", el, fallback.to_string())
}
fn std(el: String) -> (&'static str, String, String) {
    ("p14", el.clone(), el)
}

/// The standard PPTX transition for an app transition `effect` with its option `o` (the model's
/// `transition.direction`). `None` only for `none`.
pub fn native(effect: &str, o: &str) -> Option<(&'static str, String, String)> {
    let s = side(o);
    Some(match effect {
        "none" => return None,
        // ── standard PPTX ──
        "transform" => ("p159", format!("<p159:morph option=\"{}\"/>", match o { "words" => "byWord", "characters" => "byChar", _ => "byObject" }), "<p:fade/>".into()),
        "fade" => std(if o == "throughBlack" { "<p:fade thruBlk=\"1\"/>".into() } else { "<p:fade/>".into() }),
        "fadeBlack" => std("<p:fade thruBlk=\"1\"/>".into()),
        "push" => std(format!("<p:push{}/>", dir_attr(four(o), "l"))),
        "wipe" => std(if s.len() == 2 { format!("<p:strips{}/>", dir_attr(s, "lu")) } else { format!("<p:wipe{}/>", dir_attr(s, "l")) }),
        "split" => std(match o {
            "horizontalIn" => "<p:split dir=\"in\"/>".into(),
            "verticalIn" => "<p:split orient=\"vert\" dir=\"in\"/>".into(),
            "verticalOut" => "<p:split orient=\"vert\"/>".into(),
            _ => "<p:split/>".into(),
        }),
        "reveal" => {
            let black = o.starts_with("black");
            let r = o.ends_with("Right");
            p14(format!("<p14:reveal{}{}/>", if black { " thruBlk=\"1\"" } else { "" }, if r { " dir=\"r\"" } else { "" }), if black { "<p:fade thruBlk=\"1\"/>" } else { "<p:fade/>" })
        }
        "cut" => std(if o == "throughBlack" { "<p:cut thruBlk=\"1\"/>".into() } else { "<p:cut/>".into() }),
        "randomBars" => std(format!("<p:randomBar{}/>", vert(o))),
        "shape" => std(match o {
            "diamond" => "<p:diamond/>".into(),
            "plus" => "<p:plus/>".into(),
            "boxIn" => "<p:zoom dir=\"in\"/>".into(),
            "boxOut" => "<p:zoom/>".into(),
            _ => "<p:circle/>".into(),
        }),
        "uncover" => std(format!("<p:pull{}/>", dir_attr(s, "l"))),
        "cover" => std(format!("<p:cover{}/>", dir_attr(s, "l"))),
        "flash" => p14("<p14:flash/>".into(), "<p:fade/>"),
        "fallOver" => p15("fallOver", lr(o) == "r"),
        "drape" => p15("drape", lr(o) == "r"),
        "curtains" => p15("curtains", false),
        "wind" => p15("wind", lr(o) == "l"),
        "prestige" => p15("prestige", false),
        "fracture" => p15("fracture", false),
        "crush" => p15("crush", false),
        "peelOff" => p15("peelOff", lr(o) == "r"),
        "pageCurl" => p15(if o.starts_with("single") { "pageCurlSingle" } else { "pageCurlDouble" }, o.ends_with("Right")),
        "airplane" => p15("airplane", lr(o) == "l"),
        "origami" => p15("origami", lr(o) == "l"),
        "dissolve" => std("<p:dissolve/>".into()),
        "checker" => std(format!("<p:checker{}/>", vert(o))),
        "blinds" => std(format!("<p:blinds{}/>", vert(o))),
        "clock" => match o {
            "counterclockwise" => p14("<p14:wheelReverse spokes=\"1\"/>".into(), "<p:wheel spokes=\"1\"/>"),
            "wedge" => std("<p:wedge/>".into()),
            _ => std("<p:wheel spokes=\"1\"/>".into()),
        },
        "ripple" => p14(format!("<p14:ripple{}/>", match o { "upLeft" => " dir=\"lu\"", "upRight" => " dir=\"ru\"", "downLeft" => " dir=\"ld\"", "downRight" => " dir=\"rd\"", _ => "" }), "<p:fade/>"),
        "honeycomb" => p14("<p14:honeycomb/>".into(), "<p:fade/>"),
        "glitter" => p14(format!("<p14:glitter{} pattern=\"hexagon\"/>", dir_attr(four(o), "l")), "<p:fade/>"),
        "vortex" => p14(format!("<p14:vortex{}/>", dir_attr(four(o), "l")), "<p:fade/>"),
        "shred" => match o {
            "particlesIn" => p14("<p14:shred pattern=\"rectangle\"/>".into(), "<p:fade/>"),
            "particlesOut" => p14("<p14:shred pattern=\"rectangle\" dir=\"out\"/>".into(), "<p:fade/>"),
            _ => p14("<p14:shred/>".into(), "<p:fade/>"),
        },
        "switch" | "swap" | "revolvingDoor" => p14(format!("<p14:switch dir=\"{}\"/>", lr(o)), "<p:fade/>"),
        "flip" | "objectFlip" | "twist" => p14(format!("<p14:flip dir=\"{}\"/>", lr(o)), "<p:fade/>"),
        "gallery" | "reflection" => p14(format!("<p14:gallery dir=\"{}\"/>", lr(o)), "<p:fade/>"),
        "cube" => p14(format!("<p14:prism{}/>", dir_attr(four(o), "l")), "<p:fade/>"),
        "doors" => p14(format!("<p14:doors{}/>", if o == "horizontal" { "" } else { " dir=\"vert\"" }), "<p:split orient=\"vert\"/>"),
        "box" => p14(format!("<p14:prism{} isInverted=\"1\"/>", dir_attr(four(o), "l")), "<p:fade/>"),
        "comb" => std(format!("<p:comb{}/>", vert(o))),
        "zoom" => match o {
            "out" => p14("<p14:warp/>".into(), "<p:zoom/>"),
            "zoomRotate" => std("<p:newsflash/>".into()),
            _ => p14("<p14:warp dir=\"in\"/>".into(), "<p:zoom dir=\"in\"/>"),
        },
        "random" => std("<p:random/>".into()),
        "pan" | "objectPush" => p14(format!("<p14:pan{}/>", dir_attr(four(o), "l")), "<p:push/>"),
        "ferrisWheel" | "ferris" | "objectRevolve" => p14(format!("<p14:ferris dir=\"{}\"/>", lr(o)), "<p:fade/>"),
        "conveyor" | "clothesline" => p14(format!("<p14:conveyor dir=\"{}\"/>", lr(o)), "<p:push/>"),
        "rotate" | "objectCube" => p14(format!("<p14:prism{} isContent=\"1\"/>", dir_attr(four(o), "l")), "<p:fade/>"),
        "window" => p14(format!("<p14:window{}/>", vert(o)), "<p:split/>"),
        "orbit" => p14(format!("<p14:prism{} isContent=\"1\" isInverted=\"1\"/>", dir_attr(four(o), "l")), "<p:fade/>"),
        "flyThrough" | "flythrough" => p14(
            match o {
                "inBounce" => "<p14:flythrough hasBounce=\"1\"/>".into(),
                "out" => "<p14:flythrough dir=\"out\"/>".into(),
                "outBounce" => "<p14:flythrough dir=\"out\" hasBounce=\"1\"/>".into(),
                _ => "<p14:flythrough/>".into(),
            },
            "<p:zoom/>",
        ),
        "warp" => p14("<p14:warp dir=\"in\"/>".into(), "<p:zoom dir=\"in\"/>"),
        "prism" => p14(format!("<p14:prism{}/>", dir_attr(four(o), "l")), "<p:fade/>"),
        // ── the app's own (closest standard transition; the stash keeps the exact one) ──
        "confetti" => p14("<p14:glitter/>".into(), "<p:dissolve/>"),
        "doorway" => p14("<p14:doors dir=\"vert\"/>".into(), "<p:split orient=\"vert\"/>"),
        "drop" => std("<p:cover dir=\"d\"/>".into()),
        "fall" => p15("fallOver", false),
        "grid" | "checkerboard" => std("<p:checker/>".into()),
        "mosaic" => p14(format!("<p14:glitter dir=\"{}\" pattern=\"hexagon\"/>", lr(o)), "<p:dissolve/>"),
        "objectPop" => p14("<p14:flythrough hasBounce=\"1\"/>".into(), "<p:zoom/>"),
        "objectZoom" => p14("<p14:flythrough/>".into(), "<p:zoom/>"),
        "pageFlip" => p15("pageCurlSingle", lr(o) == "r"),
        "scale" => p14("<p14:warp dir=\"in\"/>".into(), "<p:zoom dir=\"in\"/>"),
        "shimmer" => p14("<p14:shred pattern=\"rectangle\"/>".into(), "<p:dissolve/>"),
        "sparkle" => p14("<p14:shred pattern=\"rectangle\" dir=\"out\"/>".into(), "<p:dissolve/>"),
        "swing" => p15("drape", lr(o) == "r"),
        "swoosh" => p14("<p14:flythrough dir=\"out\"/>".into(), "<p:zoom/>"),
        "twirl" => p14("<p14:vortex/>".into(), "<p:fade/>"),
        "colorPlanes" => std(format!("<p:push{}/>", dir_attr(four(o), "l"))),
        "droplet" => p14("<p14:ripple/>".into(), "<p:fade/>"),
        "iris" => std("<p:circle/>".into()),
        "moveIn" => std(format!("<p:cover{}/>", dir_attr(four(o), "l"))),
        "pivot" => std("<p:wedge/>".into()),
        "fadeMove" => p14(format!("<p14:reveal{}/>", if lr(o) == "r" { " dir=\"r\"" } else { "" }), "<p:fade/>"),
        "fadeThroughColor" => std("<p:fade thruBlk=\"1\"/>".into()),
        "anagram" => ("p159", "<p159:morph option=\"byChar\"/>".into(), "<p:fade/>".into()),
        _ => std("<p:fade/>".into()),
    })
}

/// The app transition (`effect`, `direction` option) of a standard PPTX transition element (Choice
/// branch first). `None` for elements this table does not know.
pub fn from_native(name: &str, attr: &dyn Fn(&str) -> Option<String>) -> Option<(&'static str, String)> {
    let a = |k: &str| attr(k).unwrap_or_default();
    let d = a("dir");
    let dir4 = |d: &str| -> String {
        match d {
            "r" => "right",
            "u" => "up",
            "d" => "down",
            _ => "left",
        }
        .into()
    };
    let dir8 = |d: &str| -> String {
        match d {
            "lu" => "upLeft".into(),
            "ru" => "upRight".into(),
            "ld" => "downLeft".into(),
            "rd" => "downRight".into(),
            x => dir4(x),
        }
    };
    let hv = |d: &str| -> String { if d == "vert" { "vertical".into() } else { "horizontal".into() } };
    let on = |k: &str| matches!(a(k).as_str(), "1" | "true");
    Some(match name {
        "p159:morph" => ("transform", match a("option").as_str() { "byWord" => "words", "byChar" => "characters", _ => "objects" }.into()),
        "p:fade" => if on("thruBlk") { ("fadeBlack", "left".into()) } else { ("fade", "smoothly".into()) },
        "p:push" => ("push", dir4(&d)),
        "p:wipe" => ("wipe", dir4(&d)),
        "p:strips" => ("wipe", dir8(if d.is_empty() { "lu" } else { &d })),
        "p:split" => ("split", format!("{}{}", if a("orient") == "vert" { "vertical" } else { "horizontal" }, if d == "in" { "In" } else { "Out" })),
        "p14:reveal" => ("reveal", format!("{}{}", if on("thruBlk") { "black" } else { "smoothly" }, if d == "r" { "Right" } else { "Left" })),
        "p:cut" => ("cut", if on("thruBlk") { "throughBlack".into() } else { "plain".into() }),
        "p:randomBar" => ("randomBars", hv(&d)),
        "p:circle" => ("shape", "circle".into()),
        "p:diamond" => ("shape", "diamond".into()),
        "p:plus" => ("shape", "plus".into()),
        "p:zoom" => ("shape", if d == "in" { "boxIn".into() } else { "boxOut".into() }),
        "p:pull" => ("uncover", dir8(&d)),
        "p:cover" => ("cover", dir8(&d)),
        "p14:flash" => ("flash", "left".into()),
        "p15:prstTrans" => {
            let inv = on("invX");
            let lrv = |right_when_inv: bool| -> String { if inv == right_when_inv { "right".into() } else { "left".into() } };
            match a("prst").as_str() {
                "fallOver" => ("fallOver", lrv(true)),
                "drape" => ("drape", lrv(true)),
                "curtains" => ("curtains", "left".into()),
                "wind" => ("wind", lrv(false)),
                "prestige" => ("prestige", "left".into()),
                "crush" => ("crush", "left".into()),
                "peelOff" => ("peelOff", lrv(true)),
                "pageCurlSingle" => ("pageCurl", if inv { "singleRight".into() } else { "singleLeft".into() }),
                "pageCurlDouble" => ("pageCurl", if inv { "doubleRight".into() } else { "doubleLeft".into() }),
                "airplane" => ("airplane", lrv(false)),
                "origami" => ("origami", lrv(false)),
                _ => ("fracture", "left".into()),
            }
        }
        "p:dissolve" => ("dissolve", "left".into()),
        "p:checker" => ("checker", hv(&d)),
        "p:blinds" => ("blinds", hv(&d)),
        "p:wheel" => ("clock", "clockwise".into()),
        "p14:wheelReverse" => ("clock", "counterclockwise".into()),
        "p:wedge" => ("clock", "wedge".into()),
        "p14:ripple" => ("ripple", match d.as_str() { "lu" => "upLeft", "ru" => "upRight", "ld" => "downLeft", "rd" => "downRight", _ => "center" }.into()),
        "p14:honeycomb" => ("honeycomb", "left".into()),
        "p14:glitter" => ("glitter", dir4(&d)),
        "p14:vortex" => ("vortex", dir4(&d)),
        "p14:shred" => ("shred", if a("pattern") == "rectangle" { if d == "out" { "particlesOut".into() } else { "particlesIn".into() } } else { "strips".into() }),
        "p14:switch" => ("switch", dir4(&d)),
        "p14:flip" => ("flip", dir4(&d)),
        "p14:gallery" => ("gallery", dir4(&d)),
        "p14:prism" => (
            match (on("isContent"), on("isInverted")) {
                (true, true) => "orbit",
                (true, false) => "rotate",
                (false, true) => "box",
                _ => "cube",
            },
            dir4(&d),
        ),
        "p14:doors" => ("doors", hv(&d)),
        "p:comb" => ("comb", hv(&d)),
        "p14:warp" => ("zoom", if d == "in" { "in".into() } else { "out".into() }),
        "p:newsflash" => ("zoom", "zoomRotate".into()),
        "p:random" => ("random", "left".into()),
        "p14:pan" => ("pan", dir4(&d)),
        "p14:ferris" => ("ferrisWheel", dir4(&d)),
        "p14:conveyor" => ("conveyor", dir4(&d)),
        "p14:window" => ("window", hv(&d)),
        "p14:flythrough" => ("flyThrough", format!("{}{}", if d == "out" { "out" } else { "in" }, if on("hasBounce") { "Bounce" } else { "" })),
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn every_app_transition_has_a_native_one() {
        for e in ["clothesline", "confetti", "doorway", "drop", "fall", "grid", "mosaic", "objectCube", "objectFlip", "objectPop", "objectPush", "objectRevolve", "objectZoom", "pageFlip", "reflection", "revolvingDoor", "scale", "shimmer", "sparkle", "swap", "swing", "swoosh", "twirl", "twist", "colorPlanes", "droplet", "checkerboard", "iris", "moveIn", "pivot", "fadeMove", "fadeThroughColor", "anagram"] {
            let (_, c, _) = native(e, "left").unwrap();
            assert!(!c.contains("<p:fade/>"), "{e} became a plain fade");
        }
    }
    #[test]
    fn powerpoint_round_trip() {
        for (e, o) in [("rotate", "up"), ("box", "right"), ("orbit", "down"), ("cube", "left"), ("ferrisWheel", "right"), ("flyThrough", "outBounce"), ("zoom", "in"), ("zoom", "zoomRotate"), ("wipe", "downRight"), ("split", "verticalIn"), ("reveal", "blackRight"), ("cut", "throughBlack"), ("randomBars", "vertical"), ("clock", "counterclockwise"), ("pageCurl", "singleRight"), ("wind", "left"), ("airplane", "right"), ("shred", "particlesOut"), ("transform", "words"), ("comb", "vertical")] {
            let (_, c, _) = native(e, o).unwrap();
            let name: String = c[1..].chars().take_while(|ch| !ch.is_whitespace() && *ch != '/' && *ch != '>').collect();
            let attrs: Vec<(String, String)> = c.split(' ').skip(1).filter_map(|kv| kv.split_once('=')).map(|(k, v)| (k.to_string(), v.trim_end_matches("/>").trim_matches('"').to_string())).collect();
            let get = |k: &str| attrs.iter().find(|x| x.0 == k).map(|x| x.1.clone());
            let (e2, o2) = from_native(&name, &get).unwrap();
            assert_eq!((e2, o2.as_str()), (e, o), "{c}");
        }
    }
}
