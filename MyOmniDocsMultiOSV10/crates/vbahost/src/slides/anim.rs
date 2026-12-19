//! Animations and transitions: the sequences of a slide, their effects and timing, by the numbers macros use.

use super::shapes::{label, one_shape};
use super::*;
use slidecore::effects;
use slidecore::model::Anim;

/// Entrances (and ways out), emphases and motion paths by number.
const IN: &[(i64, &str)] = &[
    (1, "appear"), (2, "fly"), (3, "blinds"), (4, "box"), (5, "checkerboard"), (6, "shapeCircle"), (7, "crawl"), (8, "diamond"), (9, "dissolve"), (10, "fade"), (11, "flashOnce"), (12, "peek"), (13, "plus"), (14, "randomBars"), (15, "spiral"), (16, "split"), (17, "stretch"), (18, "strips"), (19, "swivel"), (20, "wedge"), (21, "wheel"), (22, "wipe"), (23, "zoomBasic"),
    (24, "random"), (25, "boomerang"), (26, "bounce"), (28, "credits"), (29, "easeIn"), (30, "floatCurved"), (31, "growTurn"), (32, "lightSpeed"), (33, "pinwheel"), (34, "riseUp"), (35, "swish"), (36, "thinLine"), (37, "unfold"), (38, "whip"), (39, "float"), (40, "centerRevolve"), (41, "fadeSwivel"), (42, "descend"), (43, "sling"), (44, "spinner"), (45, "compress"),
    (46, "zip"), (47, "curveUp"), (48, "zoom"), (49, "glide"), (50, "expand"), (51, "flip"), (53, "fold"),
];
const STRESS: &[(i64, &str)] = &[
    (54, "fillColor"), (56, "fontColor"), (57, "fontSize"), (58, "fontStyle"), (59, "grow"), (60, "lineColor"), (61, "spin"), (62, "transparency"), (63, "boldFlash"), (64, "blast"), (65, "boldReveal"), (66, "brushColor"), (67, "underline"), (68, "colorBlend"), (69, "colorWave"), (70, "complementary"), (71, "complementary2"), (72, "contrasting"), (73, "darken"),
    (74, "desaturate"), (75, "pulse"), (76, "colorPulse"), (77, "growColor"), (78, "lighten"), (79, "styleEmphasis"), (80, "teeter"), (81, "verticalGrow"), (82, "wave"), (52, "shimmer"),
    // (No number of its own in the files' list.)
    (1035, "blink"),
];
/// Paths the catalogue has, then the others drawn here (points from where the shape stands).
const PATHS: &[(i64, &str)] = &[
    (86, "circle"), (87, "rightTriangle"), (88, "diamond"), (89, "hexagon"), (90, "star5"), (91, "crescent"), (92, "square"), (93, "trapezoid"), (94, "heart"), (95, "octagon"), (96, "star6"), (98, "triangle"), (99, "parallelogram"), (100, "pentagon"), (101, "star4"), (102, "star8"), (103, "teardrop"), (109, "loop"), (111, "figure8"), (112, "peanut"),
    (120, "left"), (122, "arcDown"), (123, "zigzag"), (124, "sCurve2"), (125, "sine"), (126, "bounceLeft"), (127, "down"), (128, "turnUp"), (129, "arc"), (130, "heartbeat"), (131, "spiralRight"), (132, "wave"), (134, "diagonal"), (135, "turnDown"), (136, "arcLeft"), (137, "funnel"), (138, "spring"), (139, "bounceRight"), (140, "spiralLeft"), (141, "diagonalUpRight"),
    (143, "arcRight"), (144, "sCurve1"), (145, "decaying"), (147, "stairs"), (148, "up"), (149, "right"),
];
const DRAWN: &[(i64, &str)] = &[
    (97, "M0 0 C50 -70 130 -70 180 0 C130 70 50 70 0 0 Z"),
    (104, "M0 0 L14 66 L80 80 L14 94 L0 160 L-14 94 L-80 80 L-14 66 Z"),
    (105, "M0 0 C50 20 90 20 140 0 C120 50 120 90 140 140 C90 120 50 120 0 140 C20 90 20 50 0 0 Z"),
    (106, "M0 0 C20 50 60 50 80 0 C60 60 100 80 140 70 C90 90 80 110 120 150 C80 120 40 120 0 150 C40 110 30 90 -20 70 C20 80 30 50 0 0 Z"),
    (107, "M0 0 C-70 0 -70 70 0 100 C70 130 70 200 0 200 C-70 200 -70 130 0 100 C70 70 70 0 0 0 Z"),
    (108, "M0 0 C20 40 50 50 90 50 C60 80 60 110 80 150 C40 130 -40 130 -80 150 C-60 110 -60 80 -90 50 C-50 50 -20 40 0 0 Z"),
    (110, "M0 0 C10 30 40 40 70 20 C60 50 80 80 110 80 C80 90 70 120 80 150 C50 130 20 140 0 170 C-10 140 -40 130 -70 150 C-60 120 -80 90 -110 90 C-80 80 -70 50 -80 20 C-50 40 -20 30 0 0 Z"),
    (113, "M0 0 C-60 -60 -60 60 0 0 C-60 60 60 60 0 0 C60 60 60 -60 0 0 C60 -60 -60 -60 0 0 Z"),
    (114, "M0 0 C90 0 90 60 0 60 C-90 60 -90 0 0 0 C60 30 60 130 0 130 C-60 130 -60 30 0 0 Z"),
    (115, "M0 0 C60 60 140 60 220 -40 C150 100 50 110 0 0 Z"),
    (116, "M0 0 C40 -50 120 -40 130 20 C140 80 70 110 40 70 C20 50 -30 50 0 0 Z"),
    (117, "M0 0 L50 0 L50 50 L100 50 L100 100 L50 100 L50 150 L0 150 L0 100 L-50 100 L-50 50 L0 50 Z"),
    (118, "M0 0 L69.3 -120 L-69.3 -120 Z"),
    (119, "M0 0 L-140 0 L-140 -140 L0 -140 Z"),
    (121, "M0 0 L0 -70 C0 -110 30 -130 120 -130"),
    (133, "M0 0 C-50 40 50 80 0 120 C-40 150 -40 170 0 200"),
    (142, "M0 0 L60 0 C100 0 120 -20 120 -60 L120 -120"),
    (146, "M0 0 C50 40 -50 80 0 120 C40 150 40 170 0 200"),
];
/// msoAnimDirection: up, right, down, left, the corners, then the variants.
const DIRECTIONS: &[(i64, &str)] = &[
    (1, "u"), (2, "r"), (3, "d"), (4, "l"), (6, "ul"), (7, "ur"), (8, "dr"), (9, "dl"), (6, "upLeft"), (7, "upRight"), (8, "downRight"), (9, "downLeft"), (10, "u"), (11, "d"), (12, "ul"), (13, "ur"), (14, "dr"), (15, "dl"), (16, "horizontal"), (17, "vertical"), (18, "across"), (3, "down"), (19, "in"), (20, "out"), (23, "inHorizontal"), (24, "outHorizontal"), (25, "inVertical"), (26, "outVertical"), (30, "inCenter"), (28, "inCenter"),
];

/// Entry effects of a slide: number, transition, direction, variant.
const ENTRY: &[(i64, &str, &str, &str)] = &[
    (0, "none", "", ""), (257, "cut", "", "plain"), (258, "cut", "", "black"), (513, "random", "", ""), (769, "blinds", "", "horizontal"), (770, "blinds", "", "vertical"), (1025, "checker", "", "across"), (1026, "checker", "", "down"),
    (1281, "cover", "r", ""), (1282, "cover", "d", ""), (1283, "cover", "l", ""), (1284, "cover", "u", ""), (1285, "cover", "ul", ""), (1286, "cover", "ur", ""), (1287, "cover", "dl", ""), (1288, "cover", "dr", ""), (1537, "dissolve", "", ""), (1793, "fade", "", "black"), (3849, "fade", "", "smooth"), (3844, "cut", "", "plain"),
    (2049, "uncover", "r", ""), (2050, "uncover", "d", ""), (2051, "uncover", "l", ""), (2052, "uncover", "u", ""), (2053, "uncover", "ul", ""), (2054, "uncover", "ur", ""), (2055, "uncover", "dl", ""), (2056, "uncover", "dr", ""), (2305, "randomBars", "", "horizontal"), (2306, "randomBars", "", "vertical"),
    (2561, "strips", "ul", ""), (2562, "strips", "ur", ""), (2563, "strips", "dl", ""), (2564, "strips", "dr", ""), (2565, "strips", "ul", ""), (2566, "strips", "ur", ""), (2567, "strips", "dl", ""), (2568, "strips", "dr", ""), (2817, "wipe", "r", ""), (2818, "wipe", "d", ""), (2819, "wipe", "l", ""), (2820, "wipe", "u", ""),
    (3073, "shape", "", "out"), (3074, "shape", "", "in"), (3585, "split", "", "horizontalOut"), (3586, "split", "", "horizontalIn"), (3587, "split", "", "verticalOut"), (3588, "split", "", "verticalIn"), (3345, "zoom", "", "in"), (3347, "zoom", "", "out"), (3845, "shape", "", "circle"), (3846, "shape", "", "diamond"), (3851, "shape", "", "plus"), (3847, "comb", "", "horizontal"), (3848, "comb", "", "vertical"),
    (3850, "news", "", ""), (3852, "push", "u", ""), (3853, "push", "r", ""), (3854, "push", "l", ""), (3855, "push", "d", ""), (3856, "wedge", "", ""), (3857, "clock", "", "clockwise"), (3858, "clock", "", "2"), (3859, "clock", "", "4"), (3860, "clock", "", "4"), (3861, "clock", "", "8"),
    (3862, "reveal", "l", "smooth"), (3863, "reveal", "r", "smooth"), (3864, "reveal", "l", "black"), (3865, "reveal", "r", "black"), (3866, "vortex", "l", ""), (3867, "vortex", "u", ""), (3868, "vortex", "r", ""), (3869, "vortex", "d", ""), (3870, "ripple", "", "center"), (3871, "ripple", "ur", ""), (3872, "ripple", "ul", ""), (3873, "ripple", "dl", ""), (3874, "ripple", "dr", ""),
    (3875, "honeycomb", "", ""), (3876, "glitter", "l", "diamond"), (3877, "glitter", "u", "diamond"), (3878, "glitter", "r", "diamond"), (3879, "glitter", "d", "diamond"), (3880, "glitter", "l", "hexagon"), (3881, "glitter", "u", "hexagon"), (3882, "glitter", "r", "hexagon"), (3883, "glitter", "d", "hexagon"), (3884, "gallery", "l", ""), (3885, "gallery", "r", ""), (3886, "conveyor", "l", ""), (3887, "conveyor", "r", ""),
    (3888, "doors", "", "vertical"), (3889, "doors", "", "horizontal"), (3890, "window", "", "vertical"), (3891, "window", "", "horizontal"), (3892, "fallOver", "l", ""), (3893, "fallOver", "r", ""), (3954, "morph", "", "byObject"), (3955, "morph", "", "byWord"), (3956, "morph", "", "byChar"),
];
pub(super) const CUSTOM: i64 = 0;

/// The kind and name of an effect by its number; a path drawn here has the path too.
fn effect_of(n: i64) -> Option<(&'static str, &'static str, &'static str)> {
    let named = |l: &[(i64, &'static str)]| l.iter().find(|x| x.0 == n).map(|x| x.1);
    if let Some(e) = named(IN) {
        return Some(("entrance", e, ""));
    }
    if let Some(e) = named(STRESS) {
        return Some(("emphasis", e, ""));
    }
    if let Some(p) = named(PATHS) {
        let path = effects::catalogue().paths.iter().find(|x| x.id == p).map_or("", |x| x.path.as_str());
        return Some(("path", p, path));
    }
    let media = match n { 83 => "play", 84 => "pause", 85 => "stop", _ => return named(DRAWN).map(|p| ("path", "", p)) };
    Some(("media", media, ""))
}
fn number_of(x: &Anim) -> i64 {
    match x.kind.as_str() {
        "emphasis" => STRESS.iter().find(|k| k.1 == x.effect).map_or(CUSTOM, |k| k.0),
        "path" => PATHS.iter().find(|k| !x.option.is_empty() && k.1 == x.option).or_else(|| DRAWN.iter().find(|k| k.1 == x.path)).map_or(CUSTOM, |k| k.0),
        "media" => match x.effect.as_str() { "pause" => 84, "stop" => 85, _ => 83 },
        _ => {
            let id = effects::effect("entrance", &x.effect).map_or(x.effect.as_str(), |e| e.id.as_str());
            IN.iter().find(|k| k.1 == id).map_or(CUSTOM, |k| k.0)
        }
    }
}
/// Gives an animation another effect, with that effect's own time and first direction.
fn put_effect(x: &mut Anim, n: i64) -> Run<()> {
    if n == CUSTOM {
        (x.kind, x.effect, x.option, x.duration) = ("path".into(), "path".into(), String::new(), 2.0);
        return Ok(());
    }
    let (kind, name, path) = effect_of(n).ok_or_else(|| RtError::new(5))?;
    if kind == "path" {
        (x.kind, x.effect, x.option, x.path, x.duration) = ("path".into(), "path".into(), name.into(), path.into(), 2.0);
        return Ok(());
    }
    if kind == "media" {
        (x.kind, x.effect, x.option, x.duration) = (kind.into(), name.into(), String::new(), 0.0);
        return Ok(());
    }
    let exit = x.kind == "exit" && kind == "entrance";
    let e = effects::effect(kind, name).ok_or_else(|| RtError::new(5))?;
    x.kind = if exit { "exit" } else { kind }.into();
    (x.effect, x.duration, x.path) = (name.into(), e.dur, String::new());
    x.dir = e.dirs.first().cloned().unwrap_or_default();
    x.option = e.opts.first().cloned().unwrap_or_default();
    x.amount = e.scale.or(e.turn).unwrap_or(0.0);
    x.color.clear();
    Ok(())
}

pub(super) fn entry_number(t: &Transition) -> i64 {
    let of = |same: &dyn Fn(&&(i64, &str, &str, &str)) -> bool| ENTRY.iter().find(same).map(|e| e.0);
    of(&|e| e.1 == t.kind && e.2 == t.dir && e.3 == t.option).or_else(|| of(&|e| e.1 == t.kind && (e.2 == t.dir || e.2.is_empty()))).or_else(|| of(&|e| e.1 == t.kind)).unwrap_or(0)
}
pub(super) fn put_entry(t: &mut Transition, n: i64) -> Run<()> {
    // The fly, peek, crawl… numbers belong to the old animations of shapes.
    let e = ENTRY.iter().find(|e| e.0 == n).ok_or_else(|| RtError::new(5))?;
    (t.kind, t.dir, t.option) = (e.1.into(), e.2.into(), e.3.into());
    if let Some(x) = effects::catalogue().transitions.iter().find(|x| x.id == t.kind) {
        t.duration = x.dur;
    }
    Ok(())
}
/// The old numbers of a shape's entrance (AnimationSettings.EntryEffect).
pub(super) fn old_entry(n: i64) -> (&'static str, &'static str, &'static str, f64) {
    let side = |i: i64| ["l", "u", "r", "d", "ul", "ur", "dl", "dr"][(i & 7) as usize];
    match n {
        0 | 257 | 258 | 3844 => ("appear", "", "", 0.0),
        513 => ("random", "", "", 0.5),
        769 => ("blinds", "", "horizontal", 0.5),
        770 => ("blinds", "", "vertical", 0.5),
        1025 => ("checkerboard", "", "across", 0.5),
        1026 => ("checkerboard", "", "down", 0.5),
        1537 => ("dissolve", "", "", 0.5),
        2305 => ("randomBars", "", "horizontal", 0.5),
        2306 => ("randomBars", "", "vertical", 0.5),
        2561..=2568 => ("strips", "", ["upLeft", "upRight", "downLeft", "downRight"][((n - 2561) & 3) as usize], 0.5),
        2817..=2820 => ("wipe", side(n - 2817), "", 0.5),
        3073 => ("box", "", "out", 0.5),
        3074 => ("box", "", "in", 0.5),
        3329..=3336 => ("fly", side(n - 3329), "", 0.5),
        3337..=3340 => ("peek", ["l", "d", "r", "u"][(n - 3337) as usize], "", 0.5),
        3341..=3344 => ("crawl", side(n - 3341), "", 5.0),
        3345 | 3346 | 3349 | 3350 => ("zoomBasic", "", "in", 0.5),
        3347 | 3348 => ("zoomBasic", "", "out", 0.5),
        3351 => ("stretch", "", "across", 0.5),
        3352..=3355 => ("stretch", "", side(n - 3352), 0.5),
        3356 => ("swivel", "", "horizontal", 1.0),
        3357 => ("spiral", "", "", 1.0),
        3585 => ("split", "", "outHorizontal", 0.5),
        3586 => ("split", "", "inHorizontal", 0.5),
        3587 => ("split", "", "outVertical", 0.5),
        3588 => ("split", "", "inVertical", 0.5),
        3841..=3843 => ("flashOnce", "", "", 1.0),
        3845 => ("shapeCircle", "", "out", 2.0),
        3846 => ("diamond", "", "out", 2.0),
        3851 => ("plus", "", "out", 2.0),
        3856 => ("wedge", "", "", 2.0),
        3857 => ("wheel", "", "1", 2.0),
        3858 => ("wheel", "", "2", 2.0),
        3859 => ("wheel", "", "3", 2.0),
        3860 => ("wheel", "", "4", 2.0),
        3861 => ("wheel", "", "8", 2.0),
        _ => ("fade", "", "", 0.5),
    }
}
pub(super) fn old_number(x: &Anim) -> i64 {
    (0..8000).filter(|n| *n == 3844 || (500..3900).contains(n)).find(|n| {
        let o = old_entry(*n);
        o.0 == x.effect && o.0 != "fade" && (o.1.is_empty() || o.1 == x.dir) && (o.2.is_empty() || o.2 == x.option)
    }).unwrap_or(if x.effect == "appear" { 3844 } else { 1793 })
}

/// SVG path data with every number changed (by turns x and y).
fn scale_path(path: &str, kx: f64, ky: f64) -> String {
    let mut out = String::new();
    let mut num = String::new();
    let mut i = 0;
    let mut flush = |num: &mut String, out: &mut String| {
        if let Ok(n) = num.parse::<f64>() {
            let v = n * if i % 2 == 0 { kx } else { ky };
            i += 1;
            out.push_str(&format!("{} ", (v * 100_000.0).round() / 100_000.0));
        }
        num.clear();
    };
    for c in path.chars() {
        match c {
            '0'..='9' | '.' | '-' | '+' => {
                if c == '-' && !num.is_empty() && !num.ends_with(['e', 'E']) {
                    flush(&mut num, &mut out);
                }
                num.push(c);
            }
            'e' | 'E' if !num.is_empty() => num.push(c),
            c if c.is_ascii_alphabetic() => {
                flush(&mut num, &mut out);
                out.push(c);
                out.push(' ');
            }
            _ => flush(&mut num, &mut out),
        }
    }
    flush(&mut num, &mut out);
    out.trim_end().to_string()
}

impl SlideHost {
    /// The animations of one sequence in their order: shape and which of its own.
    /// `by`: the shape whose click starts them (empty: the main sequence).
    fn effects(&self, id: &Id, by: &str) -> Run<Vec<(Id, usize)>> {
        let mut all: Vec<(u32, Id, usize)> = Vec::new();
        for e in &self.slide(id)?.elements {
            e.walk(&mut |e| all.extend(e.anim.iter().enumerate().filter(|(_, x)| x.on_click == by).map(|(i, x)| (x.order, Rc::from(e.id.as_str()), i))));
        }
        all.sort_by_key(|x| x.0);
        Ok(all.into_iter().map(|(_, e, i)| (e, i)).collect())
    }
    fn next_order(&self, id: &Id) -> Run<u32> {
        let mut n = 0;
        for e in &self.slide(id)?.elements {
            e.walk(&mut |e| n = e.anim.iter().map(|x| x.order + 1).fold(n, u32::max));
        }
        Ok(n)
    }
    /// The shapes whose click starts something, in the order of what they start.
    fn triggers(&self, id: &Id) -> Run<Vec<String>> {
        let mut all: Vec<(u32, String)> = Vec::new();
        for e in &self.slide(id)?.elements {
            e.walk(&mut |e| all.extend(e.anim.iter().filter(|x| !x.on_click.is_empty()).map(|x| (x.order, x.on_click.clone()))));
        }
        all.sort_by_key(|x| x.0);
        let mut out: Vec<String> = Vec::new();
        for (_, t) in all {
            if !out.contains(&t) {
                out.push(t);
            }
        }
        Ok(out)
    }
    /// Which shape starts the sequence a macro holds: a new one has none until an effect is in it.
    fn starter(&self, by: &Id) -> String {
        self.sequences.get(&**by).cloned().unwrap_or_else(|| by.to_string())
    }
    /// Puts effects into this order; they keep the places they had together.
    fn reorder(&mut self, id: &Id, list: Vec<(Id, usize)>) -> Run<()> {
        let o = Owner::Slide(id.clone());
        let mut places = list.iter().map(|(e, k)| Ok(self.shape(&o, e)?.anim[*k].order)).collect::<Run<Vec<u32>>>()?;
        places.sort();
        // (Two with one number: told apart from here on.)
        for i in 1..places.len() {
            places[i] = places[i].max(places[i - 1] + 1);
        }
        for ((e, k), n) in list.into_iter().zip(places) {
            self.shape_mut(&o, &e)?.anim[k].order = n;
        }
        Ok(())
    }
    fn effect(&self, at: &(Id, Id, usize)) -> Run<&Anim> {
        self.shape(&Owner::Slide(at.0.clone()), &at.1)?.anim.get(at.2).ok_or_else(no_item)
    }
    fn effect_mut(&mut self, at: &(Id, Id, usize)) -> Run<&mut Anim> {
        self.shape_mut(&Owner::Slide(at.0.clone()), &at.1)?.anim.get_mut(at.2).ok_or_else(no_item)
    }

    fn add_effect(&mut self, id: &Id, by: &Id, a: &Args, trigger: Option<Value>) -> Run<Outcome> {
        let (o, el) = one_shape(a.get(0, "shape"))?;
        if o != Owner::Slide(id.clone()) {
            return Err(RtError::new(5));
        }
        let mut x = Anim { order: self.next_order(id)?, ..Default::default() };
        put_effect(&mut x, a.need(1, "effectid")?.to_i32()? as i64)?;
        // AddEffect: Shape, EffectId, Level, trigger, Index. AddTriggerEffect: pShape, effectId, trigger, pTriggerShape, …
        let (level, how, index) = if trigger.is_some() { (None, a.int(2, "trigger")?, None) } else { (a.int(2, "level")?, a.int(3, "trigger")?, a.int(4, "index")?) };
        x.by_paragraph = level.unwrap_or(0) > 0;
        x.trigger = match how.unwrap_or(1) { 2 => "with", 3 => "after", _ => "click" }.into();
        let start = match trigger {
            Some(t) => one_shape(Some(t))?.1.to_string(),
            None if self.sequences.contains_key(&**by) && self.starter(by).is_empty() => el.to_string(),
            None => self.starter(by),
        };
        if let Some(s) = self.sequences.get_mut(&**by) {
            *s = start.clone();
        }
        x.on_click = start.clone();
        let e = self.shape_mut(&Owner::Slide(id.clone()), &el)?;
        e.anim.push(x);
        let i = e.anim.len() - 1;
        if let Some(to) = index.filter(|n| *n >= 1) {
            let mut all = self.effects(id, &start)?;
            let one = all.pop().ok_or_else(no_item)?;
            all.insert((to as usize - 1).min(all.len()), one);
            self.reorder(id, all)?;
        }
        give(Node::Effect(id.clone(), el, i))
    }

    pub(super) fn anim_call(&mut self, n: &Node, name: &str, a: Args) -> Run<Outcome> {
        match n {
            Node::Timeline(id) => match name {
                "mainsequence" => self.maybe_item(Node::Effects(id.clone(), Rc::from("")), a),
                "interactivesequences" => self.maybe_item(Node::Sequences(id.clone()), a),
                _ => Err(RtError::no_member("TimeLine", name)),
            },
            Node::Sequences(id) => {
                let all = self.triggers(id)?;
                match name {
                    "count" => long(all.len() as i64),
                    "item" | "" => give(Node::Effects(id.clone(), Rc::from(all[item_at(&self.plain(a.need(0, "index")?)?, all.len())?].as_str()))),
                    "add" => {
                        let key = format!("new {}", self.sequences.len());
                        self.sequences.insert(key.clone(), String::new());
                        give(Node::Effects(id.clone(), Rc::from(key.as_str())))
                    }
                    _ => Err(RtError::no_member("Sequences", name)),
                }
            }
            Node::Effects(id, by) => {
                let start = self.starter(by);
                // A new sequence has none yet; the main one is not it.
                let all = if start.is_empty() && !by.is_empty() { Vec::new() } else { self.effects(id, &start)? };
                let given = |h: &Self, v: Option<Value>| -> Run<(Id, Id, usize)> {
                    let Some(Value::Object(Some(Obj::Host(x)))) = v else { return Err(RtError::new(13)) };
                    let Node::Effect(s, e, i) = node::<Node>(&x)? else { return Err(RtError::new(13)) };
                    h.effect(&(s.clone(), e.clone(), i)).map(|_| (s.clone(), e.clone(), i))
                };
                let found = |x: Option<&(Id, usize)>| match x {
                    Some((e, i)) => give(Node::Effect(id.clone(), e.clone(), *i)),
                    None => done(Value::Object(None)),
                };
                match name {
                    "count" => long(all.len() as i64),
                    "item" | "" => {
                        let (e, i) = all[item_at(&self.plain(a.need(0, "index")?)?, all.len())?].clone();
                        give(Node::Effect(id.clone(), e, i))
                    }
                    "addeffect" => self.add_effect(id, by, &a, None),
                    "addtriggereffect" => {
                        let t = a.need(3, "ptriggershape")?;
                        self.add_effect(id, by, &a, Some(t))
                    }
                    "clone" => {
                        let at = given(self, a.get(0, "effect"))?;
                        let x = Anim { order: self.next_order(id)?, on_click: start, ..self.effect(&at)?.clone() };
                        let e = self.shape_mut(&Owner::Slide(id.clone()), &at.1)?;
                        e.anim.push(x);
                        let i = e.anim.len() - 1;
                        give(Node::Effect(id.clone(), at.1, i))
                    }
                    "findfirstanimationfor" => {
                        let (_, el) = one_shape(a.get(0, "shape"))?;
                        found(all.iter().find(|x| x.0 == el))
                    }
                    "findfirstanimationforclick" => {
                        let want = a.need(0, "click")?.to_i32()?;
                        let mut click = 0;
                        for x in &all {
                            click += i32::from(self.effect(&(id.clone(), x.0.clone(), x.1))?.trigger == "click");
                            if click == want {
                                return found(Some(x));
                            }
                        }
                        found(None)
                    }
                    "converttobuildlevel" | "converttotextuniteffect" | "converttoaftereffect" => {
                        let at = given(self, a.get(0, "effect"))?;
                        let what = a.need(1, "how")?.to_i32()?;
                        let dim = a.int(2, "dimcolor")?;
                        let x = self.effect_mut(&at)?;
                        match name {
                            "converttobuildlevel" => x.by_paragraph = what > 0,
                            "converttotextuniteffect" => x.by = text_unit(what).into(),
                            _ => {
                                x.after = after_name(what).into();
                                if let Some(c) = dim {
                                    x.after_color = crate::obj::hex_color(c);
                                }
                            }
                        }
                        give(Node::Effect(at.0, at.1, at.2))
                    }
                    "converttoanimatebackground" | "converttoanimateinreverse" => Err(not_here(&format!("Sequence.{name}"))),
                    "parent" => give(Node::Timeline(id.clone())),
                    _ => Err(RtError::no_member("Sequence", name)),
                }
            }
            Node::Effect(id, el, i) => {
                let o = Owner::Slide(id.clone());
                let at = (id.clone(), el.clone(), *i);
                let x = self.effect(&at)?.clone();
                let part = |p: &'static str| give(Node::EffectPart(id.clone(), el.clone(), *i, p));
                match name {
                    "shape" => self.shape_node(&o, el),
                    "timing" => give(Node::Timing(id.clone(), el.clone(), *i)),
                    "effecttype" => long(number_of(&x)),
                    "effectparameters" => part("parameters"),
                    "effectinformation" => part("information"),
                    "behaviors" => if a.is_empty() { part("behaviors") } else { self.anim_call(&Node::EffectPart(id.clone(), el.clone(), *i, "behaviors"), "item", a) },
                    "exit" => tri(x.kind == "exit"),
                    "paragraph" => long(0),
                    "index" => long(self.effects(id, &x.on_click)?.iter().position(|(e, k)| e == el && k == i).map_or(0, |k| k as i64 + 1)),
                    "displayname" => text(&label(self.shape(&o, el)?)),
                    "delete" => {
                        self.shape_mut(&o, el)?.anim.remove(*i);
                        let rest = self.effects(id, &x.on_click)?;
                        self.reorder(id, rest)?;
                        nothing()
                    }
                    "moveto" | "movebefore" | "moveafter" => {
                        let mut all = self.effects(id, &x.on_click)?;
                        let from = all.iter().position(|(e, k)| e == el && k == i).ok_or_else(no_item)?;
                        let to = if name == "moveto" { item_at(&a.need(0, "topos")?, all.len())? } else {
                            let Some(Value::Object(Some(Obj::Host(h)))) = a.get(0, "effect") else { return Err(RtError::new(13)) };
                            let Node::Effect(_, e2, i2) = node::<Node>(&h)? else { return Err(RtError::new(13)) };
                            let k = all.iter().position(|x| *x == (e2.clone(), i2)).ok_or_else(no_item)?;
                            let k = if name == "moveafter" { k + 1 } else { k };
                            if k > from { k - 1 } else { k }
                        };
                        let one = all.remove(from);
                        all.insert(to, one);
                        self.reorder(id, all)?;
                        nothing()
                    }
                    "parent" => give(Node::Effects(id.clone(), Rc::from(x.on_click.as_str()))),
                    _ => Err(RtError::no_member("Effect", name)),
                }
            }
            Node::Timing(id, el, i) => {
                let x = self.effect(&(id.clone(), el.clone(), *i))?.clone();
                let single = |v: f64| done(Value::Single(v as f32));
                match name {
                    "duration" => single(x.duration),
                    "triggertype" => long(match x.trigger.as_str() { _ if !x.on_click.is_empty() && x.trigger == "click" => 4, "with" => 2, "after" => 3, _ => 1 }),
                    "triggerdelaytime" => single(x.delay),
                    "triggershape" => if x.on_click.is_empty() { done(Value::Object(None)) } else { self.shape_node(&Owner::Slide(id.clone()), &Rc::from(x.on_click.as_str())) },
                    "triggerbookmark" => text(&x.bookmark),
                    "repeatcount" => long(if x.until.is_empty() { x.repeat.max(1.0) as i64 } else { i32::MAX as i64 }),
                    "repeatduration" => single(0.0),
                    "autoreverse" => tri(x.reverse),
                    "rewindatend" => tri(x.rewind),
                    "accelerate" => single(x.accel),
                    "decelerate" => single(x.decel),
                    "smoothstart" => tri(x.accel > 0.0),
                    "smoothend" => tri(x.decel > 0.0),
                    "speed" => single(1.0),
                    "restart" => long(1),
                    _ => Err(RtError::no_member("Timing", name)),
                }
            }
            Node::EffectPart(id, el, i, what) => {
                let x = self.effect(&(id.clone(), el.clone(), *i))?.clone();
                let part = |p: &'static str| give(Node::EffectPart(id.clone(), el.clone(), *i, p));
                let single = |v: f64| done(Value::Single(v as f32));
                let (w, h) = (self.pres.width, self.pres.height);
                match (*what, name) {
                    ("parameters", "direction") => long(DIRECTIONS.iter().find(|d| !d.1.is_empty() && (d.1 == x.dir || d.1 == x.option)).map_or(0, |d| d.0)),
                    ("parameters", "amount") => single(if x.effect == "wheel" { x.option.parse().unwrap_or(1.0) } else { x.amount }),
                    ("parameters", "size") => single(x.amount),
                    ("parameters", "relative") => tri(true),
                    ("parameters", "fontname") => text(""),
                    ("parameters", "color2") => part("color"),
                    ("information", "aftereffect") => long(match x.after.as_str() { "dim" => 1, "hide" => 2, "hideClick" => 3, _ => 0 }),
                    ("information", "dim") => part("dim"),
                    ("information", "textuniteffect") => long(match x.by.as_str() { "letter" => 1, "word" => 2, _ => 0 }),
                    ("information", "buildbyleveleffect") => long(if x.by_paragraph { 2 } else { 0 }),
                    ("information", "animatebackground") => tri(true),
                    ("information", "animatetextinreverse") => tri(false),
                    ("information", "playsettings") => give(Node::Play(Owner::Slide(id.clone()), el.clone())),
                    ("information", "soundeffect") => give(Node::Sound(SoundAt::Effect(id.clone(), el.clone(), *i))),
                    ("color" | "dim", "rgb" | "") => {
                        let c = if *what == "color" { &x.color } else { &x.after_color };
                        long(crate::obj::rgb_number(if c.is_empty() { "#000000" } else { c }))
                    }
                    ("color" | "dim", "type") => long(1),
                    // What an effect does in itself: one behavior, the one its kind has.
                    ("behaviors", "count") => long(1),
                    ("behaviors", "item" | "" | "add") => part("behavior"),
                    ("behavior", "type") => long(match x.kind.as_str() { "path" => 1, "emphasis" => match x.effect.as_str() { "grow" => 3, "spin" => 4, _ if !x.color.is_empty() => 2, _ => 5 }, _ => 7 }),
                    ("behavior", "motioneffect") => part("motion"),
                    ("behavior", "scaleeffect") => part("scale"),
                    ("behavior", "rotationeffect") => part("rotation"),
                    ("behavior", "coloreffect") => part("to"),
                    ("behavior", "timing") => give(Node::Timing(id.clone(), el.clone(), *i)),
                    ("motion", "path") => text(&scale_path(&x.path, 1.0 / w, 1.0 / h)),
                    ("motion", "byx" | "tox" | "byy" | "toy") => {
                        let ends = scale_path(&x.path, 100.0 / w, 100.0 / h);
                        let n: Vec<f64> = ends.split(' ').filter_map(|t| t.parse().ok()).collect();
                        single(if n.len() < 2 { 0.0 } else if name.ends_with('x') { n[n.len() - 2] } else { n[n.len() - 1] })
                    }
                    ("scale", "byx" | "byy" | "tox" | "toy") => single(if x.amount > 0.0 { x.amount } else { 100.0 }),
                    ("rotation", "by" | "to") => single(x.amount),
                    ("to", "to" | "by") => part("color"),
                    _ => Err(RtError::no_member(&n.type_name(), name)),
                }
            }
            Node::Animation(o, id) => {
                let e = self.shape(o, id)?;
                let first = e.anim.iter().find(|x| x.kind == "entrance");
                match name {
                    "animate" => tri(first.is_some()),
                    "animationorder" => long(first.map_or(0, |x| x.order as i64 + 1)),
                    "entryeffect" => long(first.map_or(0, old_number)),
                    "advancemode" => long(if first.is_some_and(|x| x.trigger != "click") { 2 } else { 1 }),
                    "advancetime" => done(Value::Single(first.map_or(0.0, |x| x.delay) as f32)),
                    "textleveleffect" => long(if first.is_some_and(|x| x.by_paragraph) { 1 } else { 0 }),
                    "textuniteffect" => long(match first.map(|x| x.by.as_str()) { Some("letter") => 1, Some("word") => 2, _ => 0 }),
                    "aftereffect" => long(match first.map(|x| x.after.as_str()) { Some("dim") => 2, Some("hide") => 1, Some("hideClick") => 3, _ => 0 }),
                    "playsettings" => give(Node::Play(o.clone(), id.clone())),
                    "soundeffect" => {
                        let Owner::Slide(s) = o else { return Err(RtError::new(5)) };
                        let i = e.anim.iter().position(|x| x.kind == "entrance").ok_or_else(no_item)?;
                        give(Node::Sound(SoundAt::Effect(s.clone(), id.clone(), i)))
                    }
                    "dimcolor" => {
                        let Owner::Slide(s) = o else { return Err(RtError::new(5)) };
                        let i = e.anim.iter().position(|x| x.kind == "entrance").ok_or_else(no_item)?;
                        give(Node::EffectPart(s.clone(), id.clone(), i, "dim"))
                    }
                    _ => Err(RtError::no_member("AnimationSettings", name)),
                }
            }
            _ => Err(RtError::new(438)),
        }
    }

    pub(super) fn anim_put(&mut self, n: &Node, name: &str, v: Value) -> Run<()> {
        match n {
            Node::Animation(o, id) => {
                let next = if let Owner::Slide(s) = o { self.next_order(s)? } else { 0 };
                let e = self.shape_mut(o, id)?;
                let at = e.anim.iter().position(|x| x.kind == "entrance");
                if name == "animate" && !v.to_bool()? {
                    e.anim.retain(|x| x.kind != "entrance");
                    return Ok(());
                }
                let at = at.unwrap_or_else(|| {
                    e.anim.push(Anim { effect: "appear".into(), duration: 0.0, order: next, ..Default::default() });
                    e.anim.len() - 1
                });
                let x = &mut e.anim[at];
                match name {
                    "animate" => {}
                    "entryeffect" => {
                        let (effect, dir, option, time) = old_entry(v.to_i32()? as i64);
                        (x.effect, x.dir, x.option, x.duration) = (effect.into(), dir.into(), option.into(), time);
                    }
                    "advancemode" => x.trigger = if v.to_i32()? == 2 { "after" } else { "click" }.into(),
                    "advancetime" => x.delay = v.to_f64()?.max(0.0),
                    "textlevleeffect" | "textleveleffect" => x.by_paragraph = v.to_i32()? > 0,
                    "textuniteffect" => x.by = text_unit(v.to_i32()?).into(),
                    "aftereffect" => x.after = match v.to_i32()? { 1 => "hide", 2 => "dim", 3 => "hideClick", _ => "" }.into(),
                    "animationorder" => {
                        let Owner::Slide(s) = o.clone() else { return Err(RtError::new(5)) };
                        let mut all = self.effects(&s, "")?;
                        let to = item_at(&v, all.len())?;
                        let from = all.iter().position(|x| x.0 == *id && x.1 == at).ok_or_else(no_item)?;
                        let one = all.remove(from);
                        all.insert(to, one);
                        self.reorder(&s, all)?;
                    }
                    "animatebackground" => {}
                    "animatetextinreverse" if !v.to_bool()? => {}
                    "animatetextinreverse" => return Err(not_here("AnimationSettings.AnimateTextInReverse")),
                    _ => return Err(RtError::no_member("AnimationSettings", name)),
                }
                Ok(())
            }
            Node::Effect(id, el, i) => {
                let at = (id.clone(), el.clone(), *i);
                match name {
                    "exit" => {
                        let on = v.to_bool()?;
                        let x = self.effect_mut(&at)?;
                        if !matches!(x.kind.as_str(), "entrance" | "exit") {
                            return Err(RtError::say(-2147188160, "Only an entrance effect can be turned into an exit.", "나타내기 효과만 끝내기로 바꿀 수 있습니다."));
                        }
                        x.kind = if on { "exit" } else { "entrance" }.into();
                    }
                    "effecttype" => put_effect(self.effect_mut(&at)?, v.to_i32()? as i64)?,
                    "shape" => {
                        let (o, to) = one_shape(Some(v))?;
                        if o != Owner::Slide(id.clone()) {
                            return Err(RtError::new(5));
                        }
                        let x = self.shape_mut(&o, el)?.anim.remove(*i);
                        self.shape_mut(&o, &to)?.anim.push(x);
                    }
                    "paragraph" => self.effect_mut(&at)?.by_paragraph = true,
                    _ => return Err(RtError::no_member("Effect", name)),
                }
                Ok(())
            }
            Node::Timing(id, el, i) => {
                let at = (id.clone(), el.clone(), *i);
                if name == "triggershape" {
                    let (_, to) = one_shape(Some(v))?;
                    let was = std::mem::replace(&mut self.effect_mut(&at)?.on_click, to.to_string());
                    // The sequence a macro began with this effect is the one of the new shape now.
                    self.sequences.values_mut().filter(|s| !was.is_empty() && **s == was).for_each(|s| *s = to.to_string());
                    return Ok(());
                }
                let x = self.effect_mut(&at)?;
                if name == "triggerbookmark" {
                    x.bookmark = v.to_text()?.to_string();
                    return Ok(());
                }
                let k = v.to_f64()?;
                match name {
                    "duration" => x.duration = k.max(0.0),
                    "triggerdelaytime" => x.delay = k.max(0.0),
                    "triggertype" => x.trigger = match k as i64 { 2 => "with", 3 => "after", _ => "click" }.into(),
                    // (The largest number means: until the slide ends.)
                    "repeatcount" => (x.repeat, x.until) = if k >= 100_000.0 { (0.0, "slide".into()) } else { (k.max(0.0), String::new()) },
                    "repeatduration" => x.repeat = if x.duration > 0.0 { k / x.duration } else { 0.0 },
                    "autoreverse" => x.reverse = k != 0.0,
                    "rewindatend" => x.rewind = k != 0.0,
                    "accelerate" => x.accel = k.clamp(0.0, 1.0),
                    "decelerate" => x.decel = k.clamp(0.0, 1.0),
                    "smoothstart" => x.accel = if k != 0.0 { 0.33 } else { 0.0 },
                    "smoothend" => x.decel = if k != 0.0 { 0.33 } else { 0.0 },
                    "speed" if k > 0.0 => x.duration /= k,
                    "speed" | "restart" | "bounceend" | "bounceendintensity" => {}
                    _ => return Err(RtError::no_member("Timing", name)),
                }
                Ok(())
            }
            Node::EffectPart(id, el, i, what) => {
                let (w, h) = (self.pres.width, self.pres.height);
                let x = self.effect_mut(&(id.clone(), el.clone(), *i))?;
                match (*what, name) {
                    ("parameters", "direction") => {
                        let n = v.to_i32()? as i64;
                        let e = effects::effect(&x.kind, &x.effect).ok_or_else(|| RtError::new(5))?;
                        let mut can = DIRECTIONS.iter().filter(|d| d.0 == n);
                        let d = can.clone().find(|d| e.dirs.iter().any(|o| o == d.1));
                        match d {
                            Some(d) => x.dir = d.1.into(),
                            None => x.option = can.find(|d| e.opts.iter().any(|o| o == d.1)).ok_or_else(|| RtError::new(5))?.1.into(),
                        }
                    }
                    ("parameters", "amount" | "size") if x.effect == "wheel" => x.option = (v.to_i32()?.clamp(1, 8)).to_string(),
                    ("parameters", "amount" | "size") => x.amount = v.to_f64()?,
                    ("parameters", "relative") => {}
                    ("parameters", "color2") | ("color", "rgb" | "") => x.color = crate::obj::hex_color(v.to_whole(i64::MIN, i64::MAX)?),
                    ("dim", "rgb" | "") => (x.after_color, x.after) = (crate::obj::hex_color(v.to_whole(i64::MIN, i64::MAX)?), "dim".into()),
                    ("motion", "path") => (x.kind, x.effect, x.option, x.path) = ("path".into(), "path".into(), String::new(), scale_path(&v.to_text()?, w, h)),
                    ("motion", "byx" | "byy" | "tox" | "toy") => {
                        let n: Vec<f64> = x.path.split(|c: char| c == ' ' || c.is_ascii_alphabetic()).filter_map(|t| t.parse().ok()).collect();
                        let (mut px, mut py) = if n.len() == 4 && !x.path.contains('C') { (n[2], n[3]) } else { (0.0, 0.0) };
                        let k = v.to_f64()? / 100.0;
                        if name.ends_with('x') { px = k * w } else { py = k * h }
                        (x.kind, x.effect, x.option, x.path) = ("path".into(), "path".into(), String::new(), format!("M0 0 L{px} {py}"));
                    }
                    ("motion", "fromx" | "fromy") => {}
                    ("scale", "byx" | "byy" | "tox" | "toy") => x.amount = v.to_f64()?,
                    ("rotation", "by" | "to") => x.amount = v.to_f64()?,
                    _ => return Err(RtError::no_member(&n.type_name(), name)),
                }
                Ok(())
            }
            _ => Err(RtError::no_member(&n.type_name(), name)),
        }
    }
}

fn text_unit(n: i32) -> &'static str {
    match n {
        1 => "letter",
        2 => "word",
        _ => "",
    }
}
fn after_name(n: i32) -> &'static str {
    match n {
        1 => "dim",
        2 => "hide",
        3 => "hideClick",
        _ => "",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_number_has_an_effect_of_the_catalogue() {
        let c = effects::catalogue();
        for (n, id) in IN {
            assert!(c.entrance.iter().any(|e| e.id == *id), "{n} {id}");
        }
        for (n, id) in STRESS {
            assert!(c.emphasis.iter().any(|e| e.id == *id), "{n} {id}");
        }
        for (n, id) in PATHS {
            assert!(c.paths.iter().any(|e| e.id == *id), "{n} {id}");
        }
        for e in ENTRY.iter().skip(1) {
            let t = c.transitions.iter().find(|t| t.id == e.1).unwrap_or_else(|| panic!("{e:?}"));
            assert!(e.2.is_empty() || t.dirs.iter().any(|d| d == e.2), "{e:?}");
            assert!(e.3.is_empty() || t.opts.iter().any(|d| d == e.3), "{e:?}");
        }
        // And the other way: what the editor has, macros can reach.
        for e in &c.entrance {
            assert!(IN.iter().any(|x| x.1 == e.id), "{}", e.id);
        }
        for e in &c.emphasis {
            assert!(STRESS.iter().any(|x| x.1 == e.id), "{}", e.id);
        }
        for n in [1, 23, 59, 97, 120, 149] {
            let mut x = Anim::default();
            put_effect(&mut x, n).unwrap();
            assert_eq!(number_of(&x), n);
        }
        for n in [3329, 3332, 2818, 3587, 3860, 3844] {
            let (effect, dir, option, _) = old_entry(n);
            assert_eq!(old_number(&Anim { effect: effect.into(), dir: dir.into(), option: option.into(), ..Default::default() }), n);
        }
        assert_eq!(scale_path("M0 0 L96 -54", 1.0 / 960.0, 1.0 / 540.0), "M 0 0 L 0.1 -0.1");
    }
}
