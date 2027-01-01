//! The show side of legacy presentations: slide transitions, the effects of shapes (one entrance
//! effect each is what the format holds), links and actions, custom shows and how the show runs.

use crate::model::*;
use crate::util;

fn u16le(d: &[u8], i: usize) -> u16 {
    d.get(i..i + 2).map_or(0, |b| u16::from_le_bytes([b[0], b[1]]))
}
fn u32le(d: &[u8], i: usize) -> u32 {
    d.get(i..i + 4).map_or(0, |b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
}

/// Our transitions: kind, direction or option, the format's effect and direction.
const TRANSITIONS: &[(&str, &str, u8, u8)] = &[
    ("cut", "plain", 0, 0),
    ("cut", "black", 0, 1),
    ("random", "", 1, 0),
    ("blinds", "vertical", 2, 0),
    ("blinds", "horizontal", 2, 1),
    ("checker", "across", 3, 0),
    ("checker", "down", 3, 1),
    ("cover", "l", 4, 0),
    ("cover", "u", 4, 1),
    ("cover", "r", 4, 2),
    ("cover", "d", 4, 3),
    ("cover", "ul", 4, 4),
    ("cover", "ur", 4, 5),
    ("cover", "dl", 4, 6),
    ("cover", "dr", 4, 7),
    ("dissolve", "", 5, 0),
    ("fade", "", 23, 0),
    ("fade", "black", 6, 0),
    ("uncover", "l", 7, 0),
    ("uncover", "u", 7, 1),
    ("uncover", "r", 7, 2),
    ("uncover", "d", 7, 3),
    ("uncover", "ul", 7, 4),
    ("uncover", "ur", 7, 5),
    ("uncover", "dl", 7, 6),
    ("uncover", "dr", 7, 7),
    ("randomBars", "horizontal", 8, 0),
    ("randomBars", "vertical", 8, 1),
    ("strips", "ul", 9, 4),
    ("strips", "ur", 9, 5),
    ("strips", "dl", 9, 6),
    ("strips", "dr", 9, 7),
    ("wipe", "l", 10, 0),
    ("wipe", "u", 10, 1),
    ("wipe", "r", 10, 2),
    ("wipe", "d", 10, 3),
    ("shape", "out", 11, 0),
    ("shape", "in", 11, 1),
    ("split", "horizontalOut", 13, 0),
    ("split", "horizontalIn", 13, 1),
    ("split", "verticalOut", 13, 2),
    ("split", "verticalIn", 13, 3),
    ("shape", "diamond", 17, 0),
    ("shape", "plus", 18, 0),
    ("wedge", "", 19, 0),
    ("push", "l", 20, 0),
    ("push", "u", 20, 1),
    ("push", "r", 20, 2),
    ("push", "d", 20, 3),
    ("comb", "horizontal", 21, 0),
    ("comb", "vertical", 21, 1),
    ("news", "", 22, 0),
    ("clock", "clockwise", 26, 1),
    ("clock", "2", 26, 2),
    ("clock", "4", 26, 4),
    ("clock", "8", 26, 8),
    ("shape", "circle", 27, 0),
];

/// The data of a SlideShowSlideInfoAtom: hidden slides, the transition and automatic advance.
pub fn slide_info(slide: &Slide) -> Option<Vec<u8>> {
    if !slide.hidden && slide.transition.is_none() {
        return None;
    }
    let none = Transition { kind: "cut".into(), advance_on_click: true, ..Default::default() };
    let t = slide.transition.as_ref().unwrap_or(&none);
    let kind = match t.kind.as_str() {
        "" | "none" => "cut",
        k => k,
    };
    let list = || TRANSITIONS.iter().filter(|r| r.0 == kind);
    let spec = crate::effects::catalogue().transitions.iter().find(|x| x.id == kind);
    let usual = |v: &str| spec.is_some_and(|s| s.opts.first().or(s.dirs.first()).is_some_and(|d| d == v));
    // A crossfade stands in for what the format lacks.
    let r = list().find(|r| !r.1.is_empty() && (r.1 == t.option || r.1 == t.dir)).or_else(|| list().find(|r| usual(r.1))).or_else(|| list().next()).copied().unwrap_or(("fade", "", 23, 0));
    let after = t.advance_after.filter(|a| *a >= 0.0);
    let flags = u16::from(t.advance_on_click) | u16::from(slide.hidden) << 2 | if after.is_some() { 0x400 } else { 0 };
    let speed = if t.duration >= 1.0 {
        0
    } else if t.duration >= 0.6 {
        1
    } else {
        2
    };
    let mut b = after.map_or(0, |a| (a * 1000.0).round().min(f64::from(i32::MAX)) as i32).to_le_bytes().to_vec();
    b.extend([0, 0, 0, 0, r.3, r.2]);
    b.extend(flags.to_le_bytes());
    b.extend([speed, 0, 0, 0]);
    Some(b)
}

pub fn read_slide_info(d: &[u8], out: &mut Slide) {
    if d.len() < 13 {
        return;
    }
    let flags = u16le(d, 10);
    out.hidden = flags & 0x4 != 0;
    let auto = flags & 0x400 != 0;
    let (kind, way) = match (d[9], d[8]) {
        // Effect 0 is a plain cut whatever its direction says, but for 1 (through black).
        (0, w) if w != 1 => ("none", ""),
        (e, w) => TRANSITIONS.iter().find(|r| r.2 == e && r.3 == w).or_else(|| TRANSITIONS.iter().find(|r| r.2 == e)).map_or(("fade", ""), |r| (r.0, r.1)),
    };
    if kind == "none" && !auto {
        return;
    }
    let spec = crate::effects::catalogue().transitions.iter().find(|t| t.id == kind);
    let is_dir = spec.is_some_and(|t| t.dirs.iter().any(|v| v == way));
    // (The usual option says nothing.)
    let usual = spec.and_then(|t| t.opts.first()).is_some_and(|v| v == way);
    out.transition = Some(Transition {
        kind: kind.into(),
        dir: if is_dir { way.into() } else { String::new() },
        option: if is_dir || usual { String::new() } else { way.into() },
        duration: match d[12] {
            0 => 1.0,
            1 => 0.75,
            _ => 0.5,
        },
        advance_on_click: flags & 0x1 != 0,
        advance_after: auto.then(|| util::round2(f64::from((u32le(d, 0) as i32).max(0)) / 1000.0)),
        ..Default::default()
    });
}

/// Our entrance effects: effect, direction or option, the format's effect and direction.
const EFFECTS: &[(&str, &str, u8, u8)] = &[
    ("appear", "", 0x00, 0),
    ("random", "", 0x01, 0),
    ("blinds", "vertical", 0x02, 0),
    ("blinds", "horizontal", 0x02, 1),
    ("checkerboard", "across", 0x03, 0),
    ("checkerboard", "down", 0x03, 1),
    ("dissolve", "", 0x05, 0),
    ("randomBars", "horizontal", 0x08, 0),
    ("randomBars", "vertical", 0x08, 1),
    ("strips", "upLeft", 0x09, 4),
    ("strips", "upRight", 0x09, 5),
    ("strips", "downLeft", 0x09, 6),
    ("strips", "downRight", 0x09, 7),
    ("wipe", "l", 0x0A, 0),
    ("wipe", "u", 0x0A, 1),
    ("wipe", "r", 0x0A, 2),
    ("wipe", "d", 0x0A, 3),
    ("box", "out", 0x0B, 0),
    ("box", "in", 0x0B, 1),
    ("fly", "l", 0x0C, 0),
    ("fly", "u", 0x0C, 1),
    ("fly", "r", 0x0C, 2),
    ("fly", "d", 0x0C, 3),
    ("fly", "ul", 0x0C, 4),
    ("fly", "ur", 0x0C, 5),
    ("fly", "dl", 0x0C, 6),
    ("fly", "dr", 0x0C, 7),
    ("split", "outHorizontal", 0x0D, 0),
    ("split", "inHorizontal", 0x0D, 1),
    ("split", "outVertical", 0x0D, 2),
    ("split", "inVertical", 0x0D, 3),
    ("flashOnce", "", 0x0E, 1),
    ("diamond", "in", 0x11, 0),
    ("plus", "in", 0x12, 0),
    ("wedge", "", 0x13, 0),
    ("wheel", "1", 0x1A, 1),
    ("wheel", "2", 0x1A, 2),
    ("wheel", "3", 0x1A, 3),
    ("wheel", "4", 0x1A, 4),
    ("wheel", "8", 0x1A, 8),
    ("shapeCircle", "in", 0x1B, 0),
];

/// The data of an AnimationInfoAtom for a shape's first entrance; what the format has no effect
/// for simply appears.
pub fn effect_info(el: &El) -> Option<Vec<u8>> {
    let a = el.anim.iter().find(|a| a.kind == "entrance" && a.on_click.is_empty() && a.paras.is_none()).or_else(|| el.anim.iter().find(|a| a.kind == "entrance" && a.on_click.is_empty()))?;
    let list = || EFFECTS.iter().filter(|r| r.0 == a.effect);
    let spec = crate::effects::effect("entrance", &a.effect);
    let usual = |v: &str| spec.is_some_and(|s| s.opts.first().or(s.dirs.first()).is_some_and(|d| d == v));
    let r = list().find(|r| !r.1.is_empty() && (r.1 == a.dir || r.1 == a.option)).or_else(|| list().find(|r| usual(r.1))).or_else(|| list().next()).copied().unwrap_or(EFFECTS[0]);
    let auto = a.trigger != "click";
    // Automatic, played, hidden until then.
    let flags = u32::from(auto) << 2 | 1 << 8 | 1 << 12;
    let dim = util::rgb(&a.after_color).map_or(0x0700_0000, |(r, g, b)| u32::from(r) | u32::from(g) << 8 | u32::from(b) << 16 | 0xFE00_0000);
    let mut d = dim.to_le_bytes().to_vec();
    d.extend(flags.to_le_bytes());
    d.extend([0; 4]);
    d.extend(((a.delay.max(0.0) * 1000.0) as i32).to_le_bytes());
    d.extend((a.order.min(30_000) as u16 + 1).to_le_bytes());
    d.extend([1, 0]);
    // All at once, or by paragraphs down to a level.
    d.push(if a.by_paragraph || a.paras.is_some() { (if a.by_level == 0 { 5 } else { a.by_level.min(5) } + 1) as u8 } else { 1 });
    d.extend([r.2, r.3]);
    d.push(match a.after.as_str() {
        "dim" => 1,
        "hideClick" => 2,
        "hide" => 3,
        _ => 0,
    });
    d.push(match a.by.as_str() {
        "word" => 1,
        "letter" => 2,
        _ => 0,
    });
    d.extend([0, 0, 0]);
    Some(d)
}

pub fn read_effect(d: &[u8]) -> Option<Anim> {
    if d.len() < 25 || d[20] == 0 {
        return None;
    }
    let (effect, way) = (d[21], d[22]);
    let r = EFFECTS.iter().find(|r| r.2 == effect && r.3 == way).or_else(|| EFFECTS.iter().find(|r| r.2 == effect)).unwrap_or(&EFFECTS[0]);
    let fx = crate::effects::effect("entrance", r.0)?;
    let is_dir = fx.dirs.iter().any(|v| v == r.1);
    let flags = u32le(d, 4);
    let after = match d[23] {
        1 => "dim",
        2 => "hideClick",
        3 => "hide",
        _ => "",
    };
    Some(Anim {
        effect: r.0.into(),
        dir: if is_dir { r.1.into() } else { String::new() },
        option: if is_dir || fx.opts.first().is_some_and(|v| v == r.1) { String::new() } else { r.1.into() },
        trigger: if flags & 4 != 0 { "after" } else { "click" }.into(),
        delay: f64::from(u32le(d, 12) as i32).max(0.0) / 1000.0,
        duration: fx.dur,
        by_paragraph: d[20] >= 2,
        by_level: if (2..6).contains(&d[20]) { u32::from(d[20]) - 1 } else { 0 },
        order: u32::from(u16le(d, 16)).saturating_sub(1),
        after: after.into(),
        after_color: if after == "dim" && d[3] == 0xFE { format!("#{:02x}{:02x}{:02x}", d[0], d[1], d[2]) } else { String::new() },
        by: match d[24] {
            1 => "word",
            2 => "letter",
            _ => "",
        }
        .into(),
        ..Default::default()
    })
}

const JUMPS: [(&str, u8); 6] = [("#next", 1), ("#prev", 2), ("#first", 3), ("#last", 4), ("#back", 5), ("#end", 6)];

/// A link as the writer meets it: an address, or a slide by its number from 0.
#[derive(Clone, PartialEq)]
pub enum Target {
    Address(String),
    Slide(usize),
}

/// The data of an InteractiveInfoAtom; `id` gives an address or a slide its number in the list of links.
pub fn action(link: &str, slides: &[Slide], id: &mut dyn FnMut(Target) -> u32) -> Option<Vec<u8>> {
    let (link_id, act, jump, kind) = if let Some(j) = JUMPS.iter().find(|j| j.0 == link) {
        (0, 3, j.1, 0xFF)
    } else if let Some(s) = link.strip_prefix("#slide=") {
        (id(Target::Slide(slides.iter().position(|x| x.id == s)?)), 4, 0, 7)
    } else if link.starts_with('#') || link.is_empty() {
        return None;
    } else {
        (id(Target::Address(link.into())), 4, 0, 8)
    };
    let mut d = vec![0; 4];
    d.extend(link_id.to_le_bytes());
    d.extend([act, 0, jump, 0, kind, 0, 0, 0]);
    Some(d)
}

/// The link an InteractiveInfoAtom means; `links`: number → address or "#slide-number=N".
pub fn read_action(d: &[u8], links: &std::collections::HashMap<u32, String>) -> Option<String> {
    match *d.get(8)? {
        3 => JUMPS.iter().find(|j| Some(&j.1) == d.get(10)).map(|j| j.0.to_string()),
        4 => links.get(&u32le(d, 4)).cloned(),
        _ => None,
    }
}

/// The data of an SSDocInfoAtom.
pub fn show_settings(s: &ShowSettings) -> Vec<u8> {
    let (r, g, b) = util::rgb(&s.pen_color).unwrap_or((255, 0, 0));
    let mut d = vec![r, g, b, 0xFE];
    d.extend(0u32.to_le_bytes());
    d.extend((s.from.clamp(1, 30_000) as u16).to_le_bytes());
    d.extend((s.to.min(30_000) as u16).to_le_bytes());
    let mut name: Vec<u8> = s.custom.encode_utf16().take(31).flat_map(|u| u.to_le_bytes()).collect();
    name.resize(64, 0);
    d.extend(name);
    let bits = [s.use_timings, s.no_animation, s.from > 0 && s.custom.is_empty(), !s.custom.is_empty(), s.kind == "window", s.kind == "kiosk", s.no_narration, s.looping];
    d.extend(bits.iter().enumerate().fold(0u16, |v, (i, on)| v | u16::from(*on) << i).to_le_bytes());
    d.extend([0, 0]);
    d
}

pub fn read_show_settings(d: &[u8]) -> Option<ShowSettings> {
    if d.len() < 78 {
        return None;
    }
    let flags = u16le(d, 76);
    let on = |i: u16| flags & 1 << i != 0;
    let name: Vec<u16> = d[12..76].chunks(2).map(|b| u16::from_le_bytes([b[0], b[1]])).take_while(|c| *c != 0).collect();
    let range = on(2);
    let s = ShowSettings {
        use_timings: on(0),
        no_animation: on(1),
        from: if range { u32::from(u16le(d, 8)) } else { 0 },
        to: if range { u32::from(u16le(d, 10)) } else { 0 },
        custom: if on(3) { String::from_utf16_lossy(&name) } else { String::new() },
        kind: if on(5) {
            "kiosk"
        } else if on(4) {
            "window"
        } else {
            ""
        }
        .into(),
        no_narration: on(6),
        looping: on(7),
        ..Default::default()
    };
    (s != ShowSettings::default()).then_some(s)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn transitions_effects_and_settings_come_back() {
        for r in TRANSITIONS.iter().skip(1) {
            let t = Transition { kind: r.0.into(), option: r.1.into(), duration: 1.0, advance_on_click: true, ..Default::default() };
            let mut s = Slide { transition: Some(t), ..Default::default() };
            let d = slide_info(&s).unwrap();
            s.transition = None;
            read_slide_info(&d, &mut s);
            let t = s.transition.unwrap();
            let usual = crate::effects::catalogue().transitions.iter().find(|x| x.id == r.0).and_then(|x| x.opts.first()).is_some_and(|v| v == r.1);
            assert_eq!((t.kind.as_str(), format!("{}{}", t.dir, t.option)), (r.0, if usual { String::new() } else { r.1.to_string() }));
        }
        for r in EFFECTS {
            let mut e = El::new("shape", 0.0, 0.0, 1.0, 1.0);
            e.anim.push(Anim { effect: r.0.into(), option: r.1.into(), trigger: "after".into(), order: 3, ..Default::default() });
            let a = read_effect(&effect_info(&e).unwrap()).unwrap();
            let usual = crate::effects::effect("entrance", r.0).and_then(|x| x.opts.first()).is_some_and(|v| v == r.1);
            assert_eq!((a.effect.as_str(), format!("{}{}", a.dir, a.option), a.order, a.trigger.as_str()), (r.0, if usual { String::new() } else { r.1.to_string() }, 3, "after"));
        }
        let s = ShowSettings { kind: "kiosk".into(), custom: "Short".into(), looping: true, ..Default::default() };
        assert_eq!(read_show_settings(&show_settings(&s)), Some(s));
    }
}
