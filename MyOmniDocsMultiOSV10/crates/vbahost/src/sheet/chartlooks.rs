//! Chart parts with texts of their own: the letters of titles, axes and labels, and a series as a formula.

use super::charts::{num_json, PT};
use super::refs::address;
use super::*;
use sheetcore::chartx::series_refs;
use sheetcore::model::Chart;

/// What a series is given instead of cells: an array, or a text such as `={1,2,3}` or `="A"`.
pub(super) fn literal(v: &Value) -> Run<Vec<String>> {
    Ok(match v {
        Value::Array(a) => a.data.iter().map(|v| if matches!(v, Value::Empty | Value::Null) { Ok(String::new()) } else { v.to_text().map(|t| t.to_string()) }).collect::<Run<_>>()?,
        Value::Str(s) => {
            let t = s.trim_start_matches('=').trim();
            let t = t.strip_prefix('{').and_then(|t| t.strip_suffix('}')).unwrap_or(t);
            parts(t, &[',', ';']).iter().map(|x| unquote(x)).collect()
        }
        v => vec![v.to_text()?.to_string()],
    })
}

/// Splits at marks outside quotes and brackets.
fn parts(t: &str, marks: &[char]) -> Vec<String> {
    let (mut out, mut now, mut quote, mut deep) = (Vec::new(), String::new(), None, 0);
    for c in t.chars() {
        match (quote, c) {
            (Some(q), c) if c == q => quote = None,
            (None, '"' | '\'') => quote = Some(c),
            (None, '{' | '(') => deep += 1,
            (None, '}' | ')') => deep -= 1,
            (None, c) if deep == 0 && marks.contains(&c) => {
                out.push(std::mem::take(&mut now).trim().to_string());
                continue;
            }
            _ => {}
        }
        now.push(c);
    }
    out.push(now.trim().to_string());
    out
}
fn unquote(t: &str) -> String {
    let t = t.trim();
    t.strip_prefix('"').and_then(|x| x.strip_suffix('"')).map_or_else(|| t.to_string(), |x| x.replace("\"\"", "\""))
}

impl SheetHost {
    /// `=SERIES(name, categories, values, order)`.
    pub(super) fn series_formula(&self, uid: u32, o: &Json, i: usize) -> Run<String> {
        let own = self.sheet_prefix(uid)?;
        let cells = |k: &str| {
            let t = o[k].as_str().unwrap_or("");
            let (home, r) = t.rfind('!').map_or((own.as_str(), t), |i| t.split_at(i + 1));
            Rect::parse(r).map(|r| format!("{home}{}", address(&r, true, true, false, (0, 0))))
        };
        let list = |k: &str| {
            o[k].as_array().map(|l| {
                let l: Vec<String> = l
                    .iter()
                    .map(|v| match v {
                        Json::String(s) if s.parse::<f64>().is_err() => format!("\"{}\"", s.replace('"', "\"\"")),
                        Json::String(s) => s.clone(),
                        Json::Null => "0".into(),
                        v => v.to_string(),
                    })
                    .collect();
                format!("{{{}}}", l.join(","))
            })
        };
        let name = cells("nameRef").unwrap_or_else(|| o["name"].as_str().filter(|n| !n.is_empty()).map_or_else(String::new, |n| format!("\"{}\"", n.replace('"', "\"\""))));
        let cats = list("catsList").or_else(|| cells("cats")).unwrap_or_default();
        let values = list("valuesList").or_else(|| cells("values")).unwrap_or_default();
        Ok(format!("=SERIES({name},{cats},{values},{})", i + 1))
    }

    pub(super) fn put_series_formula(&mut self, uid: u32, id: &str, i: usize, t: &str) -> Run<()> {
        let bad = || RtError::say(1004, "The SERIES formula is not correct.", "SERIES 수식이 올바르지 않습니다.");
        let inner = t.trim().trim_start_matches('=').trim();
        let inner = inner.get(..7).filter(|h| h.eq_ignore_ascii_case("series(")).and_then(|_| inner[7..].strip_suffix(')')).ok_or_else(bad)?;
        let p = parts(inner, &[',']);
        if p.len() < 3 {
            return Err(bad());
        }
        let mut o = json!({});
        for (text, cells, list) in [(&p[0], "nameRef", "name"), (&p[1], "cats", "catsList"), (&p[2], "values", "valuesList")] {
            if text.is_empty() {
                continue;
            }
            if text.starts_with(['{', '"']) || text.parse::<f64>().is_ok() {
                let l = literal(&Value::str(text))?;
                o[list] = match list {
                    "name" => json!(l.join(", ")),
                    "valuesList" => json!(l.iter().map(|v| v.parse::<f64>().map_or(Json::Null, num_json)).collect::<Vec<_>>()),
                    _ => json!(l),
                };
            } else {
                o[cells] = json!(self.series_ref(uid, &Value::str(&format!("={text}")))?);
            }
        }
        self.settle();
        let c = self.chart(uid, id)?.clone();
        let si = self.si(uid)?;
        let mut refs = series_refs(&self.wb.doc.sheets, &self.wb.doc.sheets[si], &c, &self.wb.styles);
        *refs.get_mut(i).ok_or_else(|| RtError::new(424))? = o;
        self.edit_chart(uid, id, &mut |c| drop(c.extra.insert("seriesRefs".into(), json!(refs))))
    }

    // ───────────────────────── letters

    pub(super) fn chart_font(&self, uid: u32, id: &str, c: &Chart, key: &'static str, name: &str) -> Run<Outcome> {
        // A part without looks of its own has the chart's.
        let of = |k: &str| {
            let f = c.extra.get("fonts");
            let v = f.map_or(Json::Null, |f| f[key][k].clone());
            if v.is_null() { f.map_or(Json::Null, |f| f["all"][k].clone()) } else { v }
        };
        let on = |k: &str| of(k).as_bool() == Some(true);
        match name {
            "size" => double(of("size").as_f64().unwrap_or(if key == "title" { 14.0 } else { 10.0 })),
            "bold" => boolean(on("bold")),
            "italic" => boolean(on("italic")),
            "underline" => long(if on("underline") { 2 } else { -4142 }),
            "underlinestyle" => long(if on("underline") { 2 } else { 0 }),
            "color" | "rgb" => long(of("color").as_str().map_or(0, rgb_number)),
            "colorindex" => long(of("color").as_str().map_or(-4105, palette_index)),
            "name" | "nameascii" | "namefareast" | "" => text(of("font").as_str().unwrap_or("")),
            "strikethrough" | "superscript" | "subscript" => boolean(false),
            "objectthemecolor" => long(0),
            "visible" => long(-1),
            _ => give(Node::Chart(uid, id.to_string(), charts::ChartPart::Font(key))),
        }
    }

    pub(super) fn put_chart_font(&mut self, uid: u32, id: &str, key: &str, name: &str, v: &Value) -> Run<()> {
        let (k, x) = match name {
            "size" => ("size", num_json(v.to_f64()?)),
            "bold" | "italic" => (if name == "bold" { "bold" } else { "italic" }, json!(v.to_f64()? != 0.0)),
            "underline" | "underlinestyle" => ("underline", json!(!matches!(v.to_i32()?, 0 | -4142))),
            "color" | "rgb" | "forecolor" | "fill" => ("color", json!(hex_color(v.to_whole(i64::MIN, i64::MAX)?))),
            "colorindex" => (
                "color",
                match v.to_i32()? as i64 {
                    n @ 1..=56 => json!(palette_hex(n)?),
                    _ => Json::Null,
                },
            ),
            "objectthemecolor" | "themecolor" | "schemecolor" => {
                let scheme = crate::el::scheme_of(v.to_i32()? as i64).ok_or_else(|| RtError::new(380))?;
                let theme = serde_json::to_value(&sheetcore::shapes::slide_theme(&self.wb.doc).colors).unwrap_or_default();
                ("color", theme[scheme].clone())
            }
            "name" | "nameascii" | "namefareast" | "namecomplexscript" | "nameother" => ("font", json!(v.to_text()?.to_string())),
            _ => return Ok(()),
        };
        self.edit_chart(uid, id, &mut |c| {
            let f = c.extra.entry("fonts").or_insert_with(|| json!({}));
            if !f[key].is_object() {
                f[key] = json!({});
            }
            if let Some(m) = f[key].as_object_mut() {
                if x.is_null() {
                    m.remove(k);
                } else {
                    m.insert(k.into(), x.clone());
                }
            }
        })
    }

    /// The width (pixels) or dash of a series' line.
    pub(super) fn put_line_look(&mut self, uid: u32, id: &str, p: charts::Paint, key: &str, v: Json) -> Run<()> {
        match p {
            charts::Paint::Series(i) => self.series_option(uid, id, i, &mut |m| drop(m.insert(key.into(), v.clone()))),
            _ => Ok(()),
        }
    }

    /// Chart.Location: to another sheet, or to a sheet of its own.
    pub(super) fn chart_location(&mut self, uid: u32, id: &str, a: &Args) -> Run<Outcome> {
        let new_sheet = a.need(0, "where")?.to_i32()? == 1;
        let name = a.text(1, "name")?;
        let mut c = self.chart(uid, id)?.clone();
        // What it shows stays where it is.
        let home = self.sheet_prefix(uid)?;
        let keep = |v: &mut String| {
            if !v.is_empty() && !v.contains('!') {
                *v = format!("{home}{v}");
            }
        };
        keep(&mut c.data);
        if let Some(l) = c.extra.get_mut("seriesRefs").and_then(Json::as_array_mut) {
            for o in l {
                for k in ["nameRef", "cats", "values"] {
                    if let Some(mut t) = o[k].as_str().map(String::from) {
                        keep(&mut t);
                        o[k] = json!(t);
                    }
                }
            }
        }
        let from = self.si(uid)?;
        let to = if new_sheet {
            let name = match name {
                Some(n) => n,
                None => (1..).map(|n| format!("Chart{n}")).find(|n| self.wb.doc.sheet_index(n).is_none()).unwrap_or_default(),
            };
            self.op(json!({ "op": "addSheet", "name": name, "at": from }))?;
            (c.x, c.y, c.w, c.h) = (0.0, 0.0, 960.0, 600.0);
            from
        } else {
            let name = name.ok_or_else(|| RtError::new(449))?;
            self.wb.doc.sheet_index(&name).ok_or_else(|| RtError::new(9))?
        };
        let uid2 = self.uid(to);
        let from = self.si(uid)?;
        if uid2 == uid {
            return give(Node::Chart(uid, id.to_string(), charts::ChartPart::Chart));
        }
        let new = self.free_id(to, 'c');
        c.id.clone_from(&new);
        self.op_list(vec![json!({ "op": "chart", "sheet": from, "id": id, "chart": null }), json!({ "op": "chart", "sheet": to, "id": new, "chart": c })])?;
        self.active_chart = Some((uid2, new.clone()));
        self.activate_sheet(to);
        give(Node::Chart(uid2, new, charts::ChartPart::Chart))
    }

    /// A size in points as the page's pixels.
    pub(super) fn px(n: f64) -> f64 {
        n / PT
    }
}
