//! The look of cells: Font, Interior, Borders, number formats, alignment and named styles.

use super::*;
use sheetcore::model::{BorderSide, Borders, Style};

const DEFAULT_FONT: &str = "Calibri";
const DEFAULT_SIZE: f64 = 11.0;

/// A line style and weight as the app's border style.
pub fn border_style(line: i64, weight: i64) -> &'static str {
    match (line, weight) {
        (-4119, _) => "double",
        (-4115 | 4 | 5 | 13, _) => "dashed",
        (-4118, _) => "dotted",
        (_, 1) => "hair",
        (_, -4138) => "medium",
        (_, 4) => "thick",
        _ => "thin",
    }
}
fn line_of(style: &str) -> i64 {
    match style {
        "double" => -4119,
        "dashed" => -4115,
        "dotted" => -4118,
        "" => -4142,
        _ => 1,
    }
}
fn weight_of(style: &str) -> i64 {
    match style {
        "hair" => 1,
        "medium" => -4138,
        "thick" | "double" => 4,
        _ => 2,
    }
}

const SIDES: [i32; 6] = [7, 8, 9, 10, 11, 12];

fn side_of(b: &Borders, i: i32) -> &Option<BorderSide> {
    match i {
        5 => &b.diag_down,
        6 => &b.diag_up,
        7 | 1 => &b.left,
        8 | 3 => &b.top,
        9 => &b.bottom,
        _ => &b.right,
    }
}

impl SheetHost {
    /// Changes the style of cells. Whole rows and columns reach as far as the used cells.
    pub(super) fn restyle(&mut self, r: &Rng, f: &mut dyn FnMut(&mut Style)) -> Run<()> {
        self.restyle_at(r, &mut |s, _, _, _| f(s), false)
    }

    /// The same with the cell's place in its area; `by_place`: the look depends on it.
    fn restyle_at(&mut self, r: &Rng, f: &mut dyn FnMut(&mut Style, u32, u32, &Rect), by_place: bool) -> Run<()> {
        self.guard()?;
        let si = self.si(r.sheet)?;
        if let Some(p) = &self.wb.doc.sheets[si].protection {
            if !p.format_cells && !self.open_sheets.contains(&r.sheet) {
                return Err(protected());
            }
        }
        self.settle();
        let mut cache: HashMap<u32, u32> = HashMap::new();
        for a in &r.areas {
            let a = ops::clip_to_used(&self.wb.doc.sheets[si], *a);
            for row in a.r1..=a.r2 {
                for c in a.c1..=a.c2 {
                    let old = self.wb.doc.sheets[si].get(row, c).map_or(0, |x| x.style);
                    let new = match cache.get(&old).filter(|_| !by_place) {
                        Some(n) => *n,
                        None => {
                            let mut s = self.wb.styles.get(old).clone();
                            f(&mut s, row, c, &a);
                            let n = self.wb.styles.add(s);
                            cache.insert(old, n);
                            n
                        }
                    };
                    if new != old {
                        let sheet = self.wb.doc.sheet_mut(si);
                        sheet.cell_mut(row, c).style = new;
                        sheet.tidy(row, c);
                        self.saved = false;
                    }
                }
            }
        }
        Ok(())
    }

    /// One thing of the style; Null when the cells differ.
    fn style_value(&self, r: &Rng, f: &dyn Fn(&Style) -> Value) -> Run<Value> {
        let sheet = &self.wb.doc.sheets[self.si(r.sheet)?];
        let mut styles: Vec<u32> = Vec::new();
        for a in &r.areas {
            let a = ops::clip_to_used(sheet, *a);
            if a.area() > 4_000_000 {
                continue;
            }
            for row in a.r1..=a.r2 {
                for c in a.c1..=a.c2 {
                    let s = sheet.get(row, c).map_or(0, |x| x.style);
                    if !styles.contains(&s) {
                        styles.push(s);
                    }
                }
            }
        }
        let mut it = styles.iter().map(|s| f(self.wb.styles.get(*s)));
        let first = it.next().unwrap_or_else(|| f(self.wb.styles.get(0)));
        let t = format!("{first:?}");
        Ok(if it.all(|v| format!("{v:?}") == t) { first } else { Value::Null })
    }

    /// Looks that are members of the range itself.
    pub(super) fn look_get(&mut self, r: &Rc<Rng>, name: &str) -> Run<Option<Value>> {
        let v = match name {
            "numberformat" | "numberformatlocal" => self.style_value(r, &|s| Value::str(s.num_fmt.as_deref().unwrap_or("General"))),
            "horizontalalignment" => self.style_value(r, &|s| {
                Value::Long(match s.h_align.as_deref() {
                    Some("left") => -4131,
                    Some("center") => -4108,
                    Some("right") => -4152,
                    Some("justify") => -4130,
                    Some("fill") => 5,
                    Some("distributed") => -4117,
                    Some("centerContinuous") => 7,
                    _ => 1,
                })
            }),
            "verticalalignment" => self.style_value(r, &|s| {
                Value::Long(match s.v_align.as_deref() {
                    Some("top") => -4160,
                    Some("middle" | "center") => -4108,
                    Some("justify") => -4130,
                    _ => -4107,
                })
            }),
            "wraptext" => self.style_value(r, &|s| Value::Bool(s.wrap == Some(true))),
            "shrinktofit" => Ok(Value::Bool(false)),
            "indentlevel" => self.style_value(r, &|s| Value::Long(s.indent.unwrap_or(0.0) as i32)),
            "orientation" => self.style_value(r, &|s| Value::Long(s.rotate.filter(|x| *x != 0.0).map_or(-4128, |x| x as i32))),
            "locked" => self.style_value(r, &|s| Value::Bool(s.locked != Some(false))),
            "formulahidden" => self.style_value(r, &|s| Value::Bool(s.hidden == Some(true))),
            "readingorder" => Ok(Value::Long(-5002)),
            "style" => {
                let names = self.style_value(r, &|s| Value::str(s.style_name.as_deref().unwrap_or("Normal")))?;
                return Ok(Some(match names {
                    Value::Str(s) => wrap(Node::Style(s.to_string())),
                    v => v,
                }));
            }
            "displayformat" => Ok(wrap(Node::Range(r.clone()))),
            _ => return Ok(None),
        };
        v.map(Some)
    }

    pub(super) fn look_put(&mut self, r: &Rc<Rng>, name: &str, v: Value) -> Run<()> {
        match name {
            "numberformat" | "numberformatlocal" => {
                let t = v.to_text()?.to_string();
                let t = if vba::run::korean() && t == "G/표준" { "General".into() } else { t };
                let f = (t != "General").then_some(t);
                self.restyle(r, &mut |s| s.num_fmt = f.clone())
            }
            "horizontalalignment" => {
                let a = match v.to_i32()? {
                    -4131 => Some("left"),
                    -4108 | 7 => Some("center"),
                    -4152 => Some("right"),
                    -4130 | -4117 => Some("justify"),
                    5 => Some("fill"),
                    1 => None,
                    _ => return Err(RtError::new(1004)),
                };
                self.restyle(r, &mut |s| s.h_align = a.map(String::from))
            }
            "verticalalignment" => {
                let a = match v.to_i32()? {
                    -4160 => "top",
                    -4108 | -4117 => "middle",
                    -4107 | -4130 => "bottom",
                    _ => return Err(RtError::new(1004)),
                };
                self.restyle(r, &mut |s| s.v_align = Some(a.into()))
            }
            "wraptext" => {
                let on = v.to_bool()?;
                self.restyle(r, &mut |s| s.wrap = on.then_some(true))
            }
            "shrinktofit" | "readingorder" | "addindent" => Ok(()),
            "indentlevel" => {
                let n = v.to_whole(0, 250)? as f64;
                self.restyle(r, &mut |s| s.indent = (n > 0.0).then_some(n))
            }
            "orientation" => {
                let n = match v.to_i32()? {
                    -4128 => 0.0,
                    -4171 | -4166 => 90.0,
                    -4170 => -90.0,
                    n if (-90..=90).contains(&n) => n as f64,
                    _ => return Err(RtError::new(1004)),
                };
                self.restyle(r, &mut |s| s.rotate = (n != 0.0).then_some(n))
            }
            "locked" => {
                let on = v.to_bool()?;
                self.restyle(r, &mut |s| s.locked = (!on).then_some(false))
            }
            "formulahidden" => {
                let on = v.to_bool()?;
                self.restyle(r, &mut |s| s.hidden = on.then_some(true))
            }
            "style" => {
                let t = v.to_text()?.to_string();
                let si = self.si(r.sheet)?;
                self.op(json!({ "op": "cellStyle", "sheet": si, "ranges": r.ranges(), "name": t }))
            }
            _ => Err(RtError::no_member("Range", name)),
        }
    }

    pub(super) fn theme_color(&self, n: i64, tint: f64) -> Run<(String, String)> {
        // The object model counts Dark1, Light1…; the theme's list has the light colours first.
        let i = match n {
            1..=12 => n - 1,
            _ => return Err(RtError::new(1004)),
        };
        let key = if tint == 0.0 { i.to_string() } else { format!("{i}:{tint}") };
        let hex = sheetcore::misc::theme_color(&sheetcore::misc::theme(&self.wb.doc), &key).unwrap_or_else(|| "#000000".into());
        Ok((hex, key))
    }

    pub(super) fn format_call(&mut self, n: &Node, name: &str, a: Args) -> Run<Outcome> {
        let col = |c: &Option<String>, none: i64| Value::int(c.as_deref().map_or(none, rgb_number));
        let theme_part = |t: &Option<String>, tint: bool| match t.as_deref().and_then(sheetcore::misc::theme_ref) {
            Some((i, x)) => {
                if tint {
                    Value::Double(x)
                } else {
                    Value::Long(i as i32 + 1)
                }
            }
            None => {
                if tint {
                    Value::Double(0.0)
                } else {
                    Value::Null
                }
            }
        };
        match n {
            Node::Font(r) => {
                let v = match name {
                    "name" | "" => self.style_value(r, &|s| Value::str(s.font.as_deref().unwrap_or(DEFAULT_FONT))),
                    "size" => self.style_value(r, &|s| Value::Double(s.size.unwrap_or(DEFAULT_SIZE))),
                    "bold" => self.style_value(r, &|s| Value::Bool(s.bold == Some(true))),
                    "italic" => self.style_value(r, &|s| Value::Bool(s.italic == Some(true))),
                    "underline" => self.style_value(r, &|s| Value::Long(if s.underline == Some(true) { 2 } else { -4142 })),
                    "strikethrough" => self.style_value(r, &|s| Value::Bool(s.strike == Some(true))),
                    "fontstyle" => self.style_value(r, &|s| {
                        Value::str(match (s.bold == Some(true), s.italic == Some(true)) {
                            (true, true) => "Bold Italic",
                            (true, _) => "Bold",
                            (_, true) => "Italic",
                            _ => "Regular",
                        })
                    }),
                    "color" => self.style_value(r, &|s| col(&s.color, 0)),
                    "colorindex" => self.style_value(r, &|s| Value::int(s.color.as_deref().map_or(-4105, palette_index))),
                    "themecolor" => self.style_value(r, &|s| theme_part(&s.color_theme, false)),
                    "tintandshade" => self.style_value(r, &|s| theme_part(&s.color_theme, true)),
                    "superscript" | "subscript" | "shadow" | "outlinefont" => Ok(Value::Bool(false)),
                    "themefont" => Ok(Value::Long(0)),
                    "parent" => return give(Node::Range(r.clone())),
                    _ => Err(RtError::no_member("Font", name)),
                }?;
                done(v)
            }
            Node::Interior(r) => {
                let v = match name {
                    "color" | "" => self.style_value(r, &|s| col(&s.fill, 0xFFFFFF)),
                    "colorindex" => self.style_value(r, &|s| Value::int(s.fill.as_deref().map_or(-4142, palette_index))),
                    "pattern" => self.style_value(r, &|s| Value::Long(if s.fill.is_some() { 1 } else { -4142 })),
                    "themecolor" => self.style_value(r, &|s| theme_part(&s.fill_theme, false)),
                    "tintandshade" => self.style_value(r, &|s| theme_part(&s.fill_theme, true)),
                    "patterncolor" => Ok(Value::Long(0)),
                    "patterncolorindex" => Ok(Value::Long(-4105)),
                    "parent" => return give(Node::Range(r.clone())),
                    _ => Err(RtError::no_member("Interior", name)),
                }?;
                done(v)
            }
            Node::Borders(r) => match name {
                "item" | "" => give(Node::Border(r.clone(), a.need(0, "index")?.to_i32()?)),
                "count" => long(6),
                _ => self.border_get(r, 7, name),
            },
            Node::Border(r, i) => self.border_get(r, *i, name),
            Node::Characters(r, s, len) => {
                let f = r.first();
                let t = self.wb.display(self.si(r.sheet)?, f.r1, f.c1);
                match name {
                    "text" | "caption" | "" => text(&t.chars().skip(*s).take(*len).collect::<String>()),
                    "count" => long(t.chars().skip(*s).take(*len).count() as i64),
                    // A cell has one look here; the font object of the whole cell.
                    "font" => {
                        if *s == 0 && *len >= t.chars().count() {
                            give(Node::Font(r.clone()))
                        } else {
                            Err(RtError::say(1004, "Part of a cell's text cannot have its own format here.", "여기서는 셀 텍스트의 일부만 따로 서식을 지정할 수 없습니다."))
                        }
                    }
                    "insert" | "delete" => {
                        let new: String = if name == "insert" { a.text(0, "string")?.unwrap_or_default() } else { String::new() };
                        let x: String = t.chars().take(*s).chain(new.chars()).chain(t.chars().skip(s.saturating_add(*len))).collect();
                        self.range_put(r, "value", Args::default(), Value::str(&x))?;
                        nothing()
                    }
                    _ => Err(RtError::no_member("Characters", name)),
                }
            }
            Node::Style(s) => match name {
                "name" | "namelocal" | "" | "value" => text(s),
                _ => Err(not_here(&format!("Style.{name}"))),
            },
            _ => Err(RtError::new(438)),
        }
    }

    fn border_get(&mut self, r: &Rc<Rng>, i: i32, name: &str) -> Run<Outcome> {
        let side = move |s: &Style| s.border.as_ref().and_then(|b| side_of(b, i).clone()).unwrap_or_default();
        done(match name {
            "linestyle" | "" => self.style_value(r, &|s| Value::int(line_of(&side(s).style)))?,
            "weight" => self.style_value(r, &|s| Value::int(weight_of(&side(s).style)))?,
            "color" => self.style_value(r, &|s| Value::int(side(s).color.as_deref().map_or(0, rgb_number)))?,
            "colorindex" => self.style_value(r, &|s| Value::int(side(s).color.as_deref().map_or(-4105, palette_index)))?,
            "tintandshade" => Value::Double(0.0),
            "themecolor" => Value::Null,
            _ => return Err(RtError::no_member("Border", name)),
        })
    }

    /// Changes one side (or an inner line) of every cell it belongs to.
    fn border_put(&mut self, r: &Rc<Rng>, i: i32, name: &str, v: &Value) -> Run<()> {
        let mut style: Option<Option<&'static str>> = None;
        let mut color: Option<Option<String>> = None;
        match name {
            "linestyle" | "" => {
                let n = v.to_i32()? as i64;
                style = Some(if n == -4142 || n == 0 { None } else { Some(border_style(n, 2)) });
            }
            "weight" => style = Some(Some(border_style(1, v.to_i32()? as i64))),
            "color" => color = Some(Some(hex_color(v.to_whole(i64::MIN, i64::MAX)?))),
            "colorindex" => {
                color = Some(match v.to_i32()? as i64 {
                    n @ 1..=56 => Some(palette_hex(n)?),
                    _ => None,
                })
            }
            "themecolor" => color = Some(Some(self.theme_color(v.to_i32()? as i64, 0.0)?.0)),
            "tintandshade" | "themefont" => return Ok(()),
            _ => return Err(RtError::no_member("Border", name)),
        }
        let keep_dash = name == "weight";
        self.restyle_at(
            r,
            &mut |s, row, c, a| {
                let mut b = s.border.clone().unwrap_or_default();
                let edit = |side: &mut Option<BorderSide>| {
                    if let Some(st) = style {
                        match st {
                            None => *side = None,
                            Some(st) => {
                                let old = side.take();
                                // A weight keeps a dashed or double line as it is.
                                let st = if keep_dash && old.as_ref().is_some_and(|o| matches!(o.style.as_str(), "dashed" | "dotted" | "double")) && st == "thin" { old.as_ref().map_or(st.to_string(), |o| o.style.clone()) } else { st.to_string() };
                                *side = Some(BorderSide { style: st, color: old.and_then(|o| o.color) });
                            }
                        }
                    }
                    if let Some(c) = &color {
                        let x = side.get_or_insert_with(|| BorderSide { style: "thin".into(), color: None });
                        x.color = c.clone();
                    }
                };
                match i {
                    5 => edit(&mut b.diag_down),
                    6 => edit(&mut b.diag_up),
                    7 if c == a.c1 => edit(&mut b.left),
                    8 if row == a.r1 => edit(&mut b.top),
                    9 if row == a.r2 => edit(&mut b.bottom),
                    10 if c == a.c2 => edit(&mut b.right),
                    11 => {
                        if c > a.c1 {
                            edit(&mut b.left);
                        }
                        if c < a.c2 {
                            edit(&mut b.right);
                        }
                    }
                    12 => {
                        if row > a.r1 {
                            edit(&mut b.top);
                        }
                        if row < a.r2 {
                            edit(&mut b.bottom);
                        }
                    }
                    // xlLeft… on the cells themselves
                    1 | -4131 => edit(&mut b.left),
                    2 | -4152 => edit(&mut b.right),
                    3 | -4160 => edit(&mut b.top),
                    4 | -4107 => edit(&mut b.bottom),
                    _ => {}
                }
                s.border = if b.is_empty() { None } else { Some(b) };
            },
            true,
        )
    }

    pub(super) fn format_put(&mut self, n: &Node, name: &str, v: Value) -> Run<()> {
        let v = self.plain(v)?;
        match n {
            Node::Font(r) => {
                let on = || Ok::<_, RtError>(v.to_f64()? != 0.0 && v.to_f64()? != -4142.0);
                match name {
                    "name" | "" => {
                        let t = v.to_text()?.to_string();
                        self.restyle(r, &mut |s| {
                            s.font = Some(t.clone());
                            s.font_theme = None;
                        })
                    }
                    "size" => {
                        let x = v.to_f64()?;
                        if !(1.0..=409.0).contains(&x) {
                            return Err(RtError::new(1004));
                        }
                        self.restyle(r, &mut |s| s.size = Some(x))
                    }
                    "bold" => {
                        let x = on()?;
                        self.restyle(r, &mut |s| s.bold = x.then_some(true))
                    }
                    "italic" => {
                        let x = on()?;
                        self.restyle(r, &mut |s| s.italic = x.then_some(true))
                    }
                    "underline" => {
                        let x = on()?;
                        self.restyle(r, &mut |s| s.underline = x.then_some(true))
                    }
                    "strikethrough" => {
                        let x = on()?;
                        self.restyle(r, &mut |s| s.strike = x.then_some(true))
                    }
                    "fontstyle" => {
                        let t = v.to_text()?.to_lowercase();
                        let (b, i) = (t.contains("bold") || t.contains("굵"), t.contains("italic") || t.contains("기울"));
                        self.restyle(r, &mut |s| {
                            s.bold = b.then_some(true);
                            s.italic = i.then_some(true);
                        })
                    }
                    "color" => {
                        let c = hex_color(v.to_whole(i64::MIN, i64::MAX)?);
                        self.restyle(r, &mut |s| {
                            s.color = Some(c.clone());
                            s.color_theme = None;
                        })
                    }
                    "colorindex" => {
                        let c = match v.to_i32()? as i64 {
                            x @ 1..=56 => Some(palette_hex(x)?),
                            _ => None,
                        };
                        self.restyle(r, &mut |s| {
                            s.color = c.clone();
                            s.color_theme = None;
                        })
                    }
                    "themecolor" => {
                        let (hex, key) = self.theme_color(v.to_i32()? as i64, 0.0)?;
                        self.restyle(r, &mut |s| {
                            s.color = Some(hex.clone());
                            s.color_theme = Some(key.clone());
                        })
                    }
                    "tintandshade" => self.tint(r, v.to_f64()?, false),
                    "themefont" | "shadow" | "outlinefont" => Ok(()),
                    "superscript" | "subscript" => {
                        if v.to_bool()? {
                            return Err(not_here(&format!("Font.{name}")));
                        }
                        Ok(())
                    }
                    _ => Err(RtError::no_member("Font", name)),
                }
            }
            Node::Interior(r) => match name {
                "color" | "" => {
                    let c = hex_color(v.to_whole(i64::MIN, i64::MAX)?);
                    self.restyle(r, &mut |s| {
                        s.fill = Some(c.clone());
                        s.fill_theme = None;
                    })
                }
                "colorindex" => {
                    let c = match v.to_i32()? as i64 {
                        x @ 1..=56 => Some(palette_hex(x)?),
                        _ => None,
                    };
                    self.restyle(r, &mut |s| {
                        s.fill = c.clone();
                        s.fill_theme = None;
                    })
                }
                "pattern" => {
                    let x = v.to_i32()?;
                    self.restyle(r, &mut |s| {
                        if x == -4142 {
                            s.fill = None;
                            s.fill_theme = None;
                        } else if s.fill.is_none() {
                            s.fill = Some("#ffffff".into());
                        }
                    })
                }
                "themecolor" => {
                    let (hex, key) = self.theme_color(v.to_i32()? as i64, 0.0)?;
                    self.restyle(r, &mut |s| {
                        s.fill = Some(hex.clone());
                        s.fill_theme = Some(key.clone());
                    })
                }
                "tintandshade" => self.tint(r, v.to_f64()?, true),
                "patterncolor" | "patterncolorindex" | "patterntintandshade" | "invertifnegative" | "patternthemecolor" => Ok(()),
                _ => Err(RtError::no_member("Interior", name)),
            },
            Node::Borders(r) => {
                for i in SIDES {
                    self.border_put(r, i, name, &v)?;
                }
                Ok(())
            }
            Node::Border(r, i) => self.border_put(r, *i, name, &v),
            Node::Characters(r, s, len) => {
                let f = r.first();
                let t = self.wb.display(self.si(r.sheet)?, f.r1, f.c1);
                let new = v.to_text()?;
                let x: String = t.chars().take(*s).chain(new.chars()).chain(t.chars().skip(s.saturating_add(*len))).collect();
                self.range_put(r, "value", Args::default(), Value::str(&x))
            }
            _ => Err(RtError::no_member(&n.type_name(), name)),
        }
    }

    fn tint(&mut self, r: &Rc<Rng>, t: f64, fill: bool) -> Run<()> {
        let theme = sheetcore::misc::theme(&self.wb.doc);
        self.restyle(r, &mut |s| {
            let key = if fill { &mut s.fill_theme } else { &mut s.color_theme };
            let Some((i, _)) = key.as_deref().and_then(sheetcore::misc::theme_ref) else { return };
            let new = if t == 0.0 { i.to_string() } else { format!("{i}:{t}") };
            let hex = sheetcore::misc::theme_color(&theme, &new);
            *key = Some(new);
            if fill {
                s.fill = hex;
            } else {
                s.color = hex;
            }
        })
    }
}
