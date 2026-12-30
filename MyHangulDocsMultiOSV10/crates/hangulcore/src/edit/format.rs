//! Looks of letters and paragraphs, styles, borders. Sizes and spaces are points, colours "#rrggbb".
use super::*;

pub const LANGS: [&str; 7] = ["hangul", "latin", "hanja", "japanese", "other", "symbol", "user"];
pub const ALIGNS: [&str; 6] = ["justify", "left", "right", "center", "distribute", "divide"];
pub const LINES: [&str; 14] = ["none", "solid", "longdash", "dot", "dashdot", "dashdotdot", "dash", "circle", "double", "thinthick", "thickthin", "triple", "wave", "doublewave"];
const HEADS: [&str; 4] = ["none", "outline", "number", "bullet"];
const SPACINGS: [&str; 4] = ["percent", "fixed", "between", "atleast"];

pub fn index(list: &[&str], v: &Value) -> Option<u32> {
    match v {
        Value::String(s) => list.iter().position(|x| x == s).map(|i| i as u32),
        Value::Number(n) => n.as_u64().map(|n| n as u32).filter(|n| (*n as usize) < list.len()),
        Value::Bool(b) => Some(*b as u32),
        _ => None,
    }
}
fn seven<T: Copy>(out: &mut [T; 7], v: &Value, f: impl Fn(f64) -> T) {
    match v {
        Value::Array(a) => a.iter().take(7).enumerate().for_each(|(i, x)| if let Some(n) = x.as_f64() { out[i] = f(n) }),
        v => if let Some(n) = v.as_f64() { *out = [f(n); 7] },
    }
}
fn same<T: Copy + PartialEq + serde::Serialize>(v: &[T; 7]) -> Value {
    if v.iter().all(|x| *x == v[0]) { json!(v[0]) } else { json!(v.to_vec()) }
}

// --- Letters --------------------------------------------------------------------------------------------------------

pub fn char_json(info: &DocInfo, c: &CharShape) -> Value {
    let names: Vec<&str> = (0..7).map(|l| info.font_name(l, c.fonts[l])).collect();
    let mut fonts = Map::new();
    for l in 0..7 {
        fonts.insert(LANGS[l].into(), json!(names[l]));
    }
    json!({
        "font": names[0], "fonts": fonts, "size": to_pt(c.size), "bold": c.bold() == 1, "italic": c.italic() == 1,
        "underline": match c.under() { 0 => "none", 1 => "bottom", _ => "top" }, "underline_kind": LINES[(c.under_kind() as usize + 1).min(13)], "underline_color": color_json(c.under_color),
        "strike": c.strike() != 0, "strike_kind": LINES[(c.strike_kind() as usize + 1).min(13)], "strike_color": color_json(c.strike_color),
        "color": color_json(c.color), "shade": color_json(c.shade), "outline": c.outline(), "shadow": c.shadow(), "shadow_color": color_json(c.shadow_color), "shadow_x": c.shadow_x, "shadow_y": c.shadow_y,
        "emboss": c.emboss() == 1, "engrave": c.engrave() == 1, "super": c.sup() == 1, "sub": c.sub() == 1,
        "ratio": same(&c.ratio), "spacing": same(&c.spacing), "rel_size": same(&c.rel), "offset": same(&c.offset),
        "emphasis": c.emph(), "kerning": c.kern() == 1, "font_space": c.font_space() == 1,
        "border": info.border(c.border).filter(|b| **b != BorderFill::default()).map(border_json),
    })
}
/// Changes a look; what is not named stays.
pub fn char_apply(doc: &mut Document, c: &mut CharShape, v: &Value) {
    let Some(m) = v.as_object() else { return };
    let on = |v: &Value| v.as_bool().unwrap_or_else(|| v.as_f64().is_some_and(|n| n != 0.0)) as u32;
    for (k, x) in m {
        match k.as_str() {
            "font" => if let Some(s) = x.as_str().filter(|s| !s.is_empty()) {
                for l in 0..7 { c.fonts[l] = doc.info_mut().font_id(l, s) }
            },
            "fonts" => if let Some(o) = x.as_object() {
                for (l, name) in LANGS.iter().enumerate() {
                    if let Some(s) = o.get(*name).and_then(|s| s.as_str()).filter(|s| !s.is_empty()) { c.fonts[l] = doc.info_mut().font_id(l, s) }
                }
            },
            "size" => if let Some(n) = x.as_f64() { c.size = (n.clamp(1.0, 4096.0) * 100.0).round() as i32 },
            "size_step" => if let Some(n) = x.as_f64() { c.size = (c.size + (n * 100.0) as i32).clamp(100, 409600) },
            "bold" => c.set_bold(on(x)),
            "italic" => c.set_italic(on(x)),
            "underline" => c.set_under(match x { Value::String(s) => match s.as_str() { "none" => 0, "top" => 3, _ => 1 }, x => on(x) }),
            "underline_kind" => if let Some(n) = index(&LINES, x) { c.set_under_kind(n.max(1) - 1) },
            "underline_color" => if let Some(n) = v.color(k) { c.under_color = n },
            "strike" => c.set_strike(on(x)),
            "strike_kind" => if let Some(n) = index(&LINES, x) { c.set_strike_kind(n.max(1) - 1) },
            "strike_color" => if let Some(n) = v.color(k) { c.strike_color = n },
            "color" => if let Some(n) = v.color(k) { c.color = if n == NO_COLOR { 0 } else { n } },
            "shade" => if let Some(n) = v.color(k) { c.shade = n },
            "outline" => c.set_outline(x.as_u64().unwrap_or(on(x) as u64) as u32),
            "shadow" => c.set_shadow(x.as_u64().unwrap_or(on(x) as u64) as u32),
            "shadow_color" => if let Some(n) = v.color(k) { c.shadow_color = n },
            "shadow_x" => c.shadow_x = x.as_i64().unwrap_or(10).clamp(-48, 48) as i8,
            "shadow_y" => c.shadow_y = x.as_i64().unwrap_or(10).clamp(-48, 48) as i8,
            "emboss" => { c.set_emboss(on(x)); if on(x) == 1 { c.set_engrave(0) } }
            "engrave" => { c.set_engrave(on(x)); if on(x) == 1 { c.set_emboss(0) } }
            "super" => { c.set_sup(on(x)); if on(x) == 1 { c.set_sub(0) } }
            "sub" => { c.set_sub(on(x)); if on(x) == 1 { c.set_sup(0) } }
            "ratio" => seven(&mut c.ratio, x, |n| n.clamp(50.0, 200.0) as u8),
            "ratio_step" => { let d = x.as_i64().unwrap_or(0); c.ratio.iter_mut().for_each(|r| *r = (*r as i64 + d).clamp(50, 200) as u8) }
            "spacing" => seven(&mut c.spacing, x, |n| n.clamp(-50.0, 50.0) as i8),
            "spacing_step" => { let d = x.as_i64().unwrap_or(0); c.spacing.iter_mut().for_each(|r| *r = (*r as i64 + d).clamp(-50, 50) as i8) }
            "rel_size" => seven(&mut c.rel, x, |n| n.clamp(10.0, 250.0) as u8),
            "offset" => seven(&mut c.offset, x, |n| n.clamp(-100.0, 100.0) as i8),
            "emphasis" => c.set_emph(x.as_u64().unwrap_or(0).min(12) as u32),
            "kerning" => c.set_kern(on(x)),
            "font_space" => c.set_font_space(on(x)),
            "border" => {
                let mut b = if x.is_null() { BorderFill::default() } else { doc.info.border(c.border).cloned().unwrap_or_default() };
                border_apply(doc, &mut b, x);
                c.border = doc.border_id(b);
            }
            _ => {}
        }
    }
}

// --- Borders and fills ------------------------------------------------------------------------------------------------

pub fn line_json(l: &Line) -> Value {
    json!({ "kind": LINES[(l.kind as usize).min(13)], "width": LINE_WIDTHS[(l.width as usize).min(15)], "color": color_json(l.color) })
}
pub fn line_apply(l: &mut Line, v: &Value) {
    if v.is_null() {
        *l = Line::default();
        return;
    }
    if let Some(k) = v.get("kind").and_then(|k| index(&LINES, k)) {
        l.kind = k as u8;
    }
    if let Some(w) = v.n("width") {
        l.width = (0..16).min_by(|a, b| (LINE_WIDTHS[*a] - w).abs().total_cmp(&(LINE_WIDTHS[*b] - w).abs())).unwrap() as u8;
    }
    if let Some(c) = v.color("color") {
        l.color = if c == NO_COLOR { 0 } else { c };
    }
}
pub fn fill_json(f: &Fill) -> Value {
    json!({
        "color": f.solid.as_ref().map(|s| color_json(s.back)), "pattern": f.solid.as_ref().map_or(-1, |s| s.pattern), "pattern_color": f.solid.as_ref().map(|s| color_json(s.pattern_color)),
        "gradient": f.grad.as_ref().map(|g| json!({ "kind": (["", "linear", "radial", "conical", "square"].get(g.kind as usize).unwrap_or(&"linear")), "angle": g.angle, "cx": g.cx, "cy": g.cy, "blur": g.blur, "center": g.center,
            "colors": g.colors.iter().map(|c| color_hex(*c)).collect::<Vec<_>>() })),
        "image": f.image.as_ref().map(|i| json!({ "mode": i.mode, "bright": i.bright, "contrast": i.contrast, "effect": i.effect, "bin": i.bin })),
        "alpha": f.alpha as f64 / 2.55,
    })
}
pub fn fill_apply(doc: &mut Document, f: &mut Fill, v: &Value) {
    if v.is_null() {
        *f = Fill::default();
        return;
    }
    if let Some(c) = v.color("color") {
        if c == NO_COLOR {
            f.solid = None;
        } else {
            match &mut f.solid {
                Some(s) => s.back = c,
                None => f.solid = Some(Solid { back: c, pattern_color: 0, pattern: -1 }),
            }
            if v.get("gradient").is_none() {
                f.grad = None;
            }
        }
    }
    if let Some(p) = v.i("pattern") {
        f.solid.get_or_insert(Solid { back: NO_COLOR, pattern_color: 0, pattern: -1 }).pattern = p as i32;
    }
    if let Some(c) = v.color("pattern_color") {
        if let Some(s) = &mut f.solid {
            s.pattern_color = if c == NO_COLOR { 0 } else { c };
        }
    }
    match v.get("gradient") {
        Some(Value::Null) => f.grad = None,
        Some(g) => {
            let mut n = f.grad.clone().unwrap_or(Grad { kind: 1, blur: 100, center: 50, cx: 50, cy: 50, colors: vec![0xFFFFFF, 0], ..Default::default() });
            if let Some(k) = g.get("kind").and_then(|k| index(&["", "linear", "radial", "conical", "square"], k)) { n.kind = k as u8 }
            if let Some(a) = g.i("angle") { n.angle = a as i32 }
            if let Some(a) = g.i("cx") { n.cx = a as i32 }
            if let Some(a) = g.i("cy") { n.cy = a as i32 }
            if let Some(a) = g.i("blur") { n.blur = a as i32 }
            if let Some(a) = g.i("center") { n.center = a as u8 }
            if let Some(a) = g.get("colors").and_then(|c| c.as_array()) {
                let c: Vec<u32> = a.iter().filter_map(|c| color_from(c.as_str()?)).collect();
                if c.len() > 1 { n.colors = c; n.stops.clear() }
            }
            f.solid = None;
            f.grad = Some(n);
        }
        None => {}
    }
    match v.get("image") {
        Some(Value::Null) => f.image = None,
        Some(i) => {
            let mut n = f.image.clone().unwrap_or(ImageFill { mode: 5, ..Default::default() });
            if let Some(d) = i.get("data").and_then(|d| d.as_str()) {
                if let Some(b) = crate::edit::object::from_base64(d) {
                    n.bin = doc.add_bin(crate::picture::kind(&b), b);
                }
            }
            if let Some(x) = i.i("bin") { n.bin = x as u16 }
            if let Some(x) = i.i("mode") { n.mode = x as u8 }
            if let Some(x) = i.i("bright") { n.bright = x as i8 }
            if let Some(x) = i.i("contrast") { n.contrast = x as i8 }
            if let Some(x) = i.i("effect") { n.effect = x as u8 }
            f.image = Some(n).filter(|n| n.bin > 0);
        }
        None => {}
    }
    if let Some(a) = v.n("alpha") {
        f.alpha = (a.clamp(0.0, 100.0) * 2.55).round() as u8;
    }
}
pub fn border_json(b: &BorderFill) -> Value {
    json!({ "left": line_json(&b.sides[0]), "right": line_json(&b.sides[1]), "top": line_json(&b.sides[2]), "bottom": line_json(&b.sides[3]),
        "slash": b.attr >> 2 & 7, "backslash": b.attr >> 5 & 7, "diagonal": line_json(&b.diag), "shadow": b.attr & 2 != 0, "effect3d": b.attr & 1 != 0, "fill": fill_json(&b.fill) })
}
pub fn border_apply(doc: &mut Document, b: &mut BorderFill, v: &Value) {
    if v.is_null() {
        return;
    }
    if let Some(a) = v.get("all") {
        b.sides.iter_mut().for_each(|s| line_apply(s, a));
    }
    for (i, k) in ["left", "right", "top", "bottom"].iter().enumerate() {
        if let Some(a) = v.get(*k) {
            line_apply(&mut b.sides[i], a);
        }
    }
    if let Some(a) = v.get("diagonal") {
        line_apply(&mut b.diag, a);
    }
    let mut attr = b.attr as u32;
    if let Some(n) = v.i("slash") { set_bits(&mut attr, 2, 3, n as u32); if n > 0 && b.diag.kind == 0 { b.diag = Line::solid(1, 0) } }
    if let Some(n) = v.i("backslash") { set_bits(&mut attr, 5, 3, n as u32); if n > 0 && b.diag.kind == 0 { b.diag = Line::solid(1, 0) } }
    if let Some(n) = v.b("shadow") { set_bits(&mut attr, 1, 1, n as u32) }
    if let Some(n) = v.b("effect3d") { set_bits(&mut attr, 0, 1, n as u32) }
    b.attr = attr as u16;
    if let Some(f) = v.get("fill") {
        fill_apply(doc, &mut b.fill, f);
    }
}

// --- Paragraphs -----------------------------------------------------------------------------------------------------

pub fn para_json(info: &DocInfo, p: &ParaShape) -> Value {
    let kind = p.spacing_kind();
    let head = p.head();
    json!({
        "align": ALIGNS[(p.align() as usize).min(5)], "left": to_pt(p.left) / 2.0, "right": to_pt(p.right) / 2.0, "indent": to_pt(p.indent) / 2.0, "before": to_pt(p.before) / 2.0, "after": to_pt(p.after) / 2.0,
        "line_spacing": if kind == 0 { p.spacing as f64 } else { to_pt(p.spacing) / 2.0 }, "line_spacing_kind": SPACINGS[(kind as usize).min(3)],
        "head": HEADS[head as usize], "level": p.level(), "numbering": p.numbering,
        "bullet": (head == 3).then(|| info.bullets.get((p.numbering as usize).wrapping_sub(1)).and_then(|b| char::from_u32(b.ch)).map(String::from)),
        "number_format": (head == 1 || head == 2).then(|| info.numberings.get((p.numbering.max(1) as usize) - 1).map(|n| n.levels.iter().map(|l| json!([l.format, l.look.attr >> 5 & 15])).collect::<Vec<_>>())),
        "tabs": info.tabs.get(p.tab as usize).map(|t| t.tabs.iter().map(|t| json!({ "at": to_pt(t.at) / 2.0, "kind": (["left", "right", "center", "decimal"][t.kind.min(3) as usize]), "leader": LINES[(t.leader as usize).min(13)] })).collect::<Vec<_>>()),
        "auto_tab": info.tabs.get(p.tab as usize).map_or(0, |t| t.attr),
        "border": info.border(p.border).filter(|b| b.sides.iter().any(|s| s.kind > 0) || !b.fill.is_none() && b.fill.solid.as_ref().is_none_or(|s| s.back != NO_COLOR)).map(border_json),
        "pad": p.pad.map(|v| to_pt(v as i32)).to_vec(), "border_join": p.join_border() == 1, "border_margin": p.border_margin() == 1,
        "widow": p.widow() == 1, "keep_next": p.keep_next() == 1, "keep_lines": p.keep_lines() == 1, "page_before": p.page_before() == 1,
        "valign": (["baseline", "top", "center", "bottom"][p.valign() as usize]), "latin_break": (["word", "hyphen", "letter"][p.latin_break().min(2) as usize]), "hangul_break": (["word", "letter"][p.hangul_break() as usize]),
        "grid": p.grid() == 1, "squeeze": p.squeeze(), "one_line": p.one_line() == 1, "auto_latin": p.auto_latin() == 1, "auto_digit": p.auto_digit() == 1, "font_height": p.font_height() == 1,
    })
}
pub fn para_apply(doc: &mut Document, p: &mut ParaShape, v: &Value) {
    let Some(m) = v.as_object() else { return };
    let double = |k: &str| v.n(k).map(|n| (n * 200.0).round() as i32);
    let on = |x: &Value| x.as_bool().unwrap_or(x.as_f64().is_some_and(|n| n != 0.0)) as u32;
    for (k, x) in m {
        match k.as_str() {
            "align" => if let Some(n) = index(&ALIGNS, x) { p.set_align(n) },
            "left" => p.left = double(k).unwrap_or(p.left),
            "left_step" => p.left = (p.left + double(k).unwrap_or(0)).max(0),
            "right" => p.right = double(k).unwrap_or(p.right),
            "indent" => p.indent = double(k).unwrap_or(p.indent),
            "indent_step" => p.indent += double(k).unwrap_or(0),
            "before" => p.before = double(k).unwrap_or(p.before),
            "after" => p.after = double(k).unwrap_or(p.after),
            "line_spacing_kind" => if let Some(n) = index(&SPACINGS, x) {
                if n != p.spacing_kind() && !m.contains_key("line_spacing") { p.spacing = if n == 0 { 160 } else { 3200 } }
                p.set_spacing_kind(n);
            },
            "line_spacing" => if let Some(n) = v.n(k) {
                let kind = m.get("line_spacing_kind").and_then(|k| index(&SPACINGS, k)).unwrap_or(p.spacing_kind());
                p.spacing = if kind == 0 { n.clamp(10.0, 500.0) as i32 } else { (n * 200.0).round() as i32 };
            },
            "line_spacing_step" => if p.spacing_kind() == 0 { p.spacing = (p.spacing + v.i(k).unwrap_or(0) as i32).clamp(10, 500) },
            "head" => if let Some(n) = index(&HEADS, x) {
                p.set_head(n);
                if n == 0 { p.numbering = 0 }
                if n >= 2 && p.numbering == 0 { p.numbering = 1 }
            },
            "level" => p.set_level(v.i(k).unwrap_or(0).clamp(0, 6) as u32),
            "level_step" => p.set_level((p.level() as i64 + v.i(k).unwrap_or(0)).clamp(0, 6) as u32),
            "numbering" => p.numbering = v.i(k).unwrap_or(0) as u16,
            "bullet" => if let Some(c) = x.as_str().and_then(|s| s.chars().next()) {
                p.set_head(3);
                p.numbering = intern(&mut doc.info_mut().bullets, Bullet { ch: c as u32, ..Default::default() }) as u16 + 1;
                if p.numbering > 0 && p.tab == 0 { p.tab = 0 }
            },
            // [["^1.", 0], …]: the text and the number format of each level.
            "number_format" => if let Some(a) = x.as_array() {
                let mut n = Numbering::outline();
                for (l, q) in n.levels.iter_mut().zip(a) {
                    l.format = q[0].as_str().unwrap_or("^1.").into();
                    set_bits(&mut l.look.attr, 5, 4, q[1].as_u64().unwrap_or(0) as u32);
                }
                if p.head() != 1 { p.set_head(2) }
                p.numbering = intern(&mut doc.info_mut().numberings, n) as u16 + 1;
            },
            "tabs" | "auto_tab" => {
                let mut t = doc.info.tabs.get(p.tab as usize).cloned().unwrap_or_default();
                if let Some(n) = v.i("auto_tab") { t.attr = n as u32 }
                if let Some(a) = v.get("tabs").and_then(|a| a.as_array()) {
                    t.tabs = a.iter().filter_map(|q| Some(TabStop { at: (q.n("at")? * 200.0) as i32, kind: q.get("kind").and_then(|k| index(&["left", "right", "center", "decimal"], k)).unwrap_or(0) as u8, leader: q.get("leader").and_then(|k| index(&LINES, k)).unwrap_or(0) as u8 })).collect();
                    t.tabs.sort_by_key(|t| t.at);
                }
                p.tab = intern(&mut doc.info_mut().tabs, t) as u16;
            }
            "border" => {
                let mut b = if x.is_null() { BorderFill::default() } else { doc.info.border(p.border).cloned().unwrap_or_default() };
                border_apply(doc, &mut b, x);
                p.border = doc.border_id(b);
            }
            "pad" => if let Some(a) = x.as_array() { for i in 0..4 { p.pad[i] = (a.get(i).and_then(|n| n.as_f64()).unwrap_or(0.0) * 100.0) as i16 } },
            "border_join" => p.set_join_border(on(x)),
            "border_margin" => p.set_border_margin(on(x)),
            "widow" => p.set_widow(on(x)),
            "keep_next" => p.set_keep_next(on(x)),
            "keep_lines" => p.set_keep_lines(on(x)),
            "page_before" => p.set_page_before(on(x)),
            "valign" => if let Some(n) = index(&["baseline", "top", "center", "bottom"], x) { p.set_valign(n) },
            "latin_break" => if let Some(n) = index(&["word", "hyphen", "letter"], x) { p.set_latin_break(n) },
            "hangul_break" => if let Some(n) = index(&["word", "letter"], x) { p.set_hangul_break(n) },
            "grid" => p.set_grid(on(x)),
            "squeeze" => p.set_squeeze(v.i(k).unwrap_or(0).clamp(0, 75) as u32),
            "one_line" => p.set_one_line(on(x)),
            "auto_latin" => p.set_auto_latin(on(x)),
            "auto_digit" => p.set_auto_digit(on(x)),
            "font_height" => p.set_font_height(on(x)),
            _ => {}
        }
    }
}

impl Editor {
    /// Changes every letter look in the stretches with `f`.
    pub fn map_chars(&mut self, v: &[Range], f: &mut dyn FnMut(&mut Document, &mut CharShape)) {
        let mut memo: HashMap<u32, u32> = HashMap::new();
        for r in v {
            // Tables and boxes inside the stretch change too.
            let Some(list) = self.doc.list_mut(r.sec, &r.steps) else { continue };
            let mut paras: Vec<(usize, Arc<Para>)> = (r.a.0..=r.b.0.min(list.len().saturating_sub(1))).map(|i| (i, list[i].clone())).collect();
            for (i, p) in &mut paras {
                let a = if *i == r.a.0 { r.a.1 } else { 0 };
                let b = if *i == r.b.0 { r.b.1 } else { p.len() };
                let end = *i != r.b.0 || a == 0 && b >= p.len();
                map_para(&mut self.doc, Arc::make_mut(p), a, b, end, &mut memo, f);
            }
            let list = self.doc.list_mut(r.sec, &r.steps).unwrap();
            for (i, p) in paras {
                list[i] = p;
            }
        }
        self.touch();
    }
    pub fn set_char(&mut self, v: &Value) -> Res {
        let r = self.ranges();
        let mut f = |d: &mut Document, c: &mut CharShape| char_apply(d, c, v);
        if r.is_empty() && self.sel.objs.is_empty() {
            let mut c = self.doc.info.cs(self.typing_cs()).clone();
            f(&mut self.doc, &mut c);
            let id = self.doc.cs_id(c);
            let h = self.sel.head.clone();
            if self.doc.para(&h).is_some_and(|p| p.is_empty()) {
                self.doc.para_mut(&h).unwrap().end_cs = id;
                self.touch();
            }
            self.pending = Some(id);
            return ok();
        }
        let r = if self.sel.objs.is_empty() { r } else { self.object_ranges() };
        self.map_chars(&r, &mut f);
        ok()
    }
    /// The texts inside the selected objects.
    pub fn object_ranges(&self) -> Vec<Range> {
        self.sel.objs.iter().flat_map(|o| {
            let n = self.doc.ctrl(o.sec, &o.steps, o.para, o.ctrl).map(|c| c.lists()).unwrap_or_default();
            n.into_iter().filter_map(|n| {
                let mut s = o.steps.clone();
                s.push((o.para as u32, o.ctrl as u32, n as u32));
                self.whole(o.sec, s)
            }).collect::<Vec<_>>()
        }).collect()
    }
    pub fn set_para(&mut self, v: &Value) -> Res {
        self.map_paras(&mut |d, p| {
            let mut s = d.info.ps(p.ps).clone();
            para_apply(d, &mut s, v);
            p.ps = d.ps_id(s);
        });
        ok()
    }
    pub fn map_paras(&mut self, f: &mut dyn FnMut(&mut Document, &mut Para)) {
        let v = if !self.sel.objs.is_empty() && !self.object_ranges().is_empty() && self.table_here().is_none() { self.object_ranges() } else { self.para_ranges() };
        for r in v {
            // A selection that ends in front of a paragraph leaves it out.
            let last = if r.b.1 == 0 && r.b.0 > r.a.0 && self.sel.cells.is_none() { r.b.0 - 1 } else { r.b.0 };
            for i in r.a.0..=last {
                let at = Pos::new(r.sec, &r.steps, i, 0);
                let Some(p) = self.doc.para(&at) else { continue };
                let mut p = (**p).clone();
                f(&mut self.doc, &mut p);
                p.rev = next_rev();
                self.doc.list_mut(r.sec, &r.steps).unwrap()[i] = Arc::new(p);
            }
        }
        self.touch();
    }
    /// What the selection looks like; `mixed` names the values that are not the same everywhere.
    pub fn format_json(&self) -> Value {
        let mut css: Vec<u32> = vec![];
        let mut pss: Vec<u16> = vec![];
        let mut styles: Vec<u8> = vec![];
        let r = if self.sel.objs.is_empty() { self.ranges() } else { self.object_ranges() };
        for r in &r {
            let Some(l) = self.doc.list(r.sec, &r.steps) else { continue };
            for i in r.a.0..=r.b.0.min(l.len().saturating_sub(1)) {
                let p = &l[i];
                let (a, b) = (if i == r.a.0 { r.a.1 } else { 0 }, if i == r.b.0 { r.b.1.min(p.len()) } else { p.len() });
                for u in &p.text[a.min(b)..b] {
                    if css.last() != Some(&u.cs) && !css.contains(&u.cs) { css.push(u.cs) }
                }
                if !pss.contains(&p.ps) { pss.push(p.ps) }
                if !styles.contains(&p.style) { styles.push(p.style) }
                if css.len() + pss.len() > 200 { break }
            }
        }
        if css.is_empty() || !self.has_range() && self.sel.objs.is_empty() {
            css = vec![self.typing_cs()];
        }
        if pss.is_empty() {
            let p = self.doc.para(&self.sel.head);
            pss = vec![p.map_or(0, |p| p.ps)];
            styles = vec![p.map_or(0, |p| p.style)];
        }
        let merge = |v: Vec<Value>| {
            let first = v[0].clone();
            let mixed: Vec<&String> = first.as_object().unwrap().iter().filter(|(k, x)| v[1..].iter().any(|y| &y[k.as_str()] != *x)).map(|(k, _)| k).collect();
            let mixed = json!(mixed);
            (first, mixed)
        };
        let i = &self.doc.info;
        let (c, cm) = merge(css.iter().map(|c| char_json(i, i.cs(*c))).collect());
        let (p, pm) = merge(pss.iter().map(|p| para_json(i, i.ps(*p))).collect());
        json!({ "char": c, "char_mixed": cm, "para": p, "para_mixed": pm, "style": styles[0], "style_mixed": styles.len() > 1 })
    }

    // --- Styles ---------------------------------------------------------------------------------------------------

    pub fn styles_json(&self) -> Value {
        let i = &self.doc.info;
        json!(i.styles.iter().enumerate().map(|(n, s)| json!({ "id": n, "name": s.name, "name_en": s.name_en, "kind": if s.kind == 0 { "para" } else { "char" }, "next": s.next, "char": char_json(i, i.cs(s.cs as u32)), "para": para_json(i, i.ps(s.ps)) })).collect::<Vec<_>>())
    }
    pub fn style_id(&self, v: &Value) -> Option<usize> {
        if let Some(n) = v.i("style").or(v.i("id")) {
            return Some(n as usize).filter(|n| *n < self.doc.info.styles.len());
        }
        let name = if v.s("name").is_empty() { v.s("style") } else { v.s("name") };
        self.doc.info.styles.iter().position(|s| s.name == name || !name.is_empty() && s.name_en == name)
    }
    pub fn apply_style(&mut self, n: usize) -> Res {
        let s = self.doc.info.styles.get(n).ok_or("no such style")?.clone();
        if s.kind == 1 {
            let c = self.doc.info.cs(s.cs as u32).clone();
            let r = self.ranges();
            if r.is_empty() {
                self.pending = Some(s.cs as u32);
            } else {
                self.map_chars(&r, &mut |_, x| *x = c.clone());
            }
            return ok();
        }
        self.map_paras(&mut |_, p| {
            p.style = n as u8;
            p.ps = s.ps;
            for u in &mut p.text { u.cs = s.cs as u32 }
            p.end_cs = s.cs as u32;
        });
        self.pending = None;
        ok()
    }
    /// Adds or changes a style. `from_selection` takes the look at the caret.
    pub fn set_style(&mut self, v: &Value) -> Res {
        let id = v.i("id").map(|n| n as usize);
        let mut s = match id {
            Some(n) => self.doc.info.styles.get(n).ok_or("no such style")?.clone(),
            None => Style { name: v.s("name").into(), next: self.doc.info.styles.len().min(255) as u8, lang: 1042, cs: self.typing_cs() as u16, ps: self.doc.para(&self.sel.head).map_or(0, |p| p.ps), ..Default::default() },
        };
        if s.name.is_empty() && v.s("name").is_empty() {
            return fail("a style needs a name");
        }
        let old = s.clone();
        if !v.s("name").is_empty() { s.name = v.s("name").into() }
        if v.get("name_en").is_some() { s.name_en = v.s("name_en").into() }
        if v.s("kind") == "char" { s.kind = 1 } else if v.s("kind") == "para" { s.kind = 0 }
        if let Some(n) = v.i("next") { s.next = n as u8 }
        if v.b("from_selection") == Some(true) {
            s.cs = self.typing_cs() as u16;
            s.ps = self.doc.para(&self.sel.head).map_or(s.ps, |p| p.ps);
        }
        if let Some(c) = v.get("char") {
            let mut x = self.doc.info.cs(s.cs as u32).clone();
            char_apply(&mut self.doc, &mut x, c);
            s.cs = self.doc.cs_id(x) as u16;
        }
        if let Some(c) = v.get("para") {
            let mut x = self.doc.info.ps(s.ps).clone();
            para_apply(&mut self.doc, &mut x, c);
            s.ps = self.doc.ps_id(x);
        }
        let n = match id {
            Some(n) => {
                // Everything that wears the style follows.
                let (new, old) = (s.clone(), old);
                self.doc.info_mut().styles[n] = s;
                if (new.cs, new.ps) != (old.cs, old.ps) {
                    self.every_para(&mut |p| {
                        if p.style as usize == n {
                            if p.ps == old.ps { p.ps = new.ps }
                            for u in &mut p.text { if u.cs == old.cs as u32 { u.cs = new.cs as u32 } }
                            if p.end_cs == old.cs as u32 { p.end_cs = new.cs as u32 }
                            p.rev = next_rev();
                        }
                    });
                }
                n
            }
            None => {
                if self.doc.info.styles.len() >= 255 { return fail("there are too many styles") }
                self.doc.info_mut().styles.push(s);
                self.doc.info.styles.len() - 1
            }
        };
        self.touch_all();
        Ok(json!({ "id": n }))
    }
    pub fn every_para(&mut self, f: &mut dyn FnMut(&mut Para)) {
        for s in &mut self.doc.sections {
            walk_mut(&mut s.paras, f);
            for m in &mut s.def.masters { walk_mut(&mut m.paras, f) }
            for m in &mut s.memos { walk_mut(&mut m.paras, f) }
        }
        self.touch();
    }
    pub fn delete_style(&mut self, n: usize) -> Res {
        if n == 0 || n >= self.doc.info.styles.len() {
            return fail("this style stays");
        }
        self.doc.info_mut().styles.remove(n);
        for s in &mut self.doc.info_mut().styles {
            if s.next as usize == n { s.next = 0 } else if s.next as usize > n { s.next -= 1 }
        }
        self.every_para(&mut |p| if p.style as usize == n { p.style = 0 } else if p.style as usize > n { p.style -= 1 });
        self.touch_all();
        ok()
    }
    pub fn move_style(&mut self, n: usize, to: usize) -> Res {
        let len = self.doc.info.styles.len();
        if n == 0 || to == 0 || n >= len || to >= len { return fail("this style stays") }
        let mut order: Vec<usize> = (0..len).collect();
        let x = order.remove(n);
        order.insert(to, x);
        let at = |i: u8| order.iter().position(|o| *o == i as usize).unwrap_or(0) as u8;
        let old = self.doc.info.styles.clone();
        self.doc.info_mut().styles = order.iter().map(|i| Style { next: at(old[*i].next), ..old[*i].clone() }).collect();
        self.every_para(&mut |p| p.style = at(p.style));
        self.touch_all();
        ok()
    }

    // --- Carrying looks -------------------------------------------------------------------------------------------

    pub fn copy_format(&mut self) -> Res {
        let p = self.doc.para(&self.sel.head).ok_or("no text")?;
        self.copied = Some((self.doc.info.cs(self.typing_cs()).clone(), self.doc.info.ps(p.ps).clone(), p.style));
        ok()
    }
    /// The look at the caret as a document of one paragraph, for the other documents.
    pub fn look(&self) -> Option<Document> {
        let p = Para::new(self.doc.para(&self.sel.head)?.ps, self.typing_cs());
        let mut d = self.doc.clone();
        d.sections = vec![Section { paras: vec![Arc::new(p)], ..Default::default() }];
        Some(d)
    }
    /// Takes over the look another document's `look` gave.
    pub fn take_look(&mut self, from: &Document) {
        let Some(p) = from.sections.first().and_then(|s| s.paras.first()) else { return };
        let mut im = list::Import::new(from);
        let (cs, ps) = (im.cs(&mut self.doc, p.end_cs), im.ps(&mut self.doc, p.ps));
        self.copied = Some((self.doc.info.cs(cs).clone(), self.doc.info.ps(ps).clone(), 0));
    }
    /// `what`: char, para, both.
    pub fn paste_format(&mut self, what: &str) -> Res {
        let Some((c, p, style)) = self.copied.clone() else { return fail("no look has been copied") };
        let r = self.ranges();
        if what != "para" && !r.is_empty() {
            self.map_chars(&r, &mut |_, x| *x = c.clone());
        }
        if what != "char" {
            let id = self.doc.ps_id(p);
            self.map_paras(&mut |_, q| { q.ps = id; q.style = style });
        }
        ok()
    }
    /// Back to the look of the paragraph's style.
    pub fn clear_format(&mut self) -> Res {
        let r = self.ranges();
        if r.is_empty() {
            let p = self.doc.para(&self.sel.head).ok_or("no text")?;
            self.pending = self.doc.info.styles.get(p.style as usize).map(|s| s.cs as u32);
            return ok();
        }
        for r in r {
            for i in r.a.0..=r.b.0 {
                let at = Pos::new(r.sec, &r.steps, i, 0);
                let Some(p) = self.doc.para(&at) else { continue };
                let cs = self.doc.info.styles.get(p.style as usize).map_or(0, |s| s.cs as u32);
                let (a, b) = (if i == r.a.0 { r.a.1 } else { 0 }, if i == r.b.0 { r.b.1.min(p.len()) } else { p.len() });
                let p = self.doc.para_mut(&at).unwrap();
                p.text[a..b].iter_mut().for_each(|u| u.cs = cs);
            }
        }
        self.touch();
        ok()
    }
}

fn map_para(doc: &mut Document, p: &mut Para, a: usize, b: usize, end: bool, memo: &mut HashMap<u32, u32>, f: &mut dyn FnMut(&mut Document, &mut CharShape)) {
    let mut to = |doc: &mut Document, id: u32, f: &mut dyn FnMut(&mut Document, &mut CharShape)| {
        *memo.entry(id).or_insert_with(|| {
            let mut c = doc.info.cs(id).clone();
            f(doc, &mut c);
            doc.cs_id(c)
        })
    };
    let b = b.min(p.text.len());
    let a = a.min(b);
    for u in &mut p.text[a..b] {
        u.cs = to(doc, u.cs, f);
    }
    if end {
        p.end_cs = to(doc, p.end_cs, f);
    }
    let (n, m) = (p.ctrl_index(a), p.ctrl_index(b));
    for c in &mut p.ctrls[n..m] {
        if !matches!(c, Ctrl::Table(_) | Ctrl::Shape(_)) {
            continue;
        }
        for l in c.lists() {
            for q in c.list_mut(l).into_iter().flatten() {
                let q = Arc::make_mut(q);
                let n = q.len();
                map_para(doc, q, 0, n, true, memo, f);
            }
        }
    }
    p.rev = next_rev();
}
