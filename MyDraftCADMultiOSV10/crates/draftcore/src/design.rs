//! A design as lines of words, written by an AI: each line is a whole command of the command line, or
//! one of the words below. All of them are carried out as one step of undo, or none.
use crate::geom::P;
use crate::model::*;
use crate::session::Session;
use crate::tools::Fail;
use serde_json::{json, Value};

/// The words beside the tools, for the question put to the AI: how to write them, what they do.
pub const WORDS: [[&str; 2]; 7] = [
    ["layer NAME color=#rrggbb width=0.5 line=center", "makes or changes a layer; what follows is drawn on it. width in mm"],
    ["pen color=#rrggbb width=0.5 line=dash", "pen of what follows instead of the layer's; `pen` alone goes back to the layer's"],
    ["select all | none | new | last | ids 3 8 12 | layer NAME | window x1,y1 x2,y2", "what the next tool works on; new: made by this design, last: made by the line before"],
    ["delete", "takes the selected entities away"],
    ["sheet NAME scale=50", "paper A0 to A5, or as it is with `sheet scale=50`; drawing units for one mm on paper. Dimensions and line types grow with it"],
    ["unit mm", "unit of the drawing: mm, cm, m or in"],
    ["name=12.5", "keeps a value: later lines can use the name in every number and place"],
];
const SHEETS: [(&str, f64, f64); 6] = [("A0", 1189.0, 841.0), ("A1", 841.0, 594.0), ("A2", 594.0, 420.0), ("A3", 420.0, 297.0), ("A4", 297.0, 210.0), ("A5", 210.0, 148.0)];

fn colour(v: &str) -> Result<String, Fail> {
    let hex = v.strip_prefix('#').filter(|h| h.len() == 6 && h.chars().all(|c| c.is_ascii_hexdigit()));
    hex.map(|h| format!("#{}", h.to_lowercase())).ok_or(("색은 #rrggbb 로 씁니다", "A colour is written #rrggbb"))
}
fn above_zero(v: &str) -> Result<f64, Fail> {
    v.parse().ok().filter(|v: &f64| v.is_finite() && *v > 0.0).ok_or(("0보다 큰 숫자여야 합니다", "This has to be a number greater than 0"))
}
fn dashed(v: &str) -> Result<String, Fail> {
    LINES.iter().find(|l| l.0 == v).map(|l| l.0.to_string()).ok_or(("없는 선 종류입니다", "There is no such type of line"))
}
/// `A name with spaces k=v k=v` → the name, and the pairs.
fn pairs(text: &str) -> (String, Vec<(String, String)>) {
    let mut name = vec![];
    let mut all = vec![];
    for w in text.split_whitespace() {
        match w.split_once('=') { Some((k, v)) => all.push((k.to_lowercase(), v.trim_matches('"').to_string())), None => name.push(w) }
    }
    (name.join(" ").trim_matches('"').to_string(), all)
}
fn unknown<T>() -> Result<T, Fail> {
    Err(("모르는 설정입니다", "There is no such setting"))
}

/// Numbers to a thousandth, long texts and pictures cut, nothing that is empty.
fn short(v: Value) -> Value {
    match v {
        Value::Number(n) if n.is_f64() => json!((n.as_f64().unwrap_or(0.0) * 1000.0).round() / 1000.0),
        Value::String(s) if s.len() > 200 => json!(s.chars().take(60).collect::<String>() + "…"),
        Value::Array(a) => { let n = a.len(); a.into_iter().take(60).map(short).chain((n > 60).then(|| json!(format!("… {n} in all")))).collect() }
        Value::Object(o) => o.into_iter().filter(|(_, v)| !v.is_null() && v.as_array().is_none_or(|a| !a.is_empty())).map(|(k, v)| (k, short(v))).collect(),
        v => v,
    }
}

impl Session {
    /// Carries the lines out. At the first that fails everything is as before, and its number is told.
    pub fn design(&mut self, lines: &[String]) -> Result<Value, (usize, Fail)> {
        self.stop();
        let before = self.keep();
        // A design is written in the coordinates of the drawing.
        self.doc.frame.clear();
        let first = self.doc.next;
        for (i, l) in lines.iter().enumerate() {
            if let Err(e) = self.design_line(l.trim(), first) { self.bring_back(before, false); return Err((i + 1, e)) }
        }
        let known: std::collections::BTreeSet<u32> = before.doc.entities.iter().map(|e| e.id).collect();
        let kept = self.doc.entities.iter().filter(|e| known.contains(&e.id)).count();
        let new: Vec<u32> = self.doc.entities.iter().map(|e| e.id).filter(|i| !known.contains(i)).collect();
        let answer = json!({ "new": new, "gone": known.len() - kept, "all": self.doc.entities.len() });
        self.bring_back(before, true);
        Ok(answer)
    }
    fn design_line(&mut self, l: &str, first: u32) -> Result<(), Fail> {
        if l.is_empty() || l.starts_with('#') { return Ok(()) }
        let (word, rest) = l.split_once(char::is_whitespace).map_or((l, ""), |(a, b)| (a, b.trim()));
        match word.to_lowercase().as_str() {
            "layer" => {
                let (name, set) = pairs(rest);
                if name.is_empty() { return Err(("레이어 이름이 없습니다", "The layer has no name")) }
                let mut new = self.doc.layer(&name).cloned().unwrap_or_else(|| Layer::new(&name));
                for (k, v) in set { match k.as_str() { "color" => new.color = colour(&v)?, "width" => new.width = above_zero(&v)?, "line" => new.line = dashed(&v)?, _ => return unknown() } }
                self.change(|d| { d.current.clone_from(&name); match d.layers.iter_mut().find(|l| l.name == name) { Some(o) => *o = new, None => d.layers.push(new) } });
            }
            "pen" => {
                let mut pen = Pen::default();
                for (k, v) in pairs(rest).1 { match k.as_str() { "color" => pen.color = Some(colour(&v)?), "width" => pen.width = Some(above_zero(&v)?), "line" => pen.line = Some(dashed(&v)?), _ => return unknown() } }
                self.doc.pen = pen;
            }
            "unit" => {
                if !["mm", "cm", "m", "in"].contains(&rest) { return Err(("단위는 mm, cm, m, in 가운데 하나입니다", "A unit is mm, cm, m or in")) }
                self.change(|d| d.unit = rest.into());
            }
            "sheet" => {
                let (name, set) = pairs(rest);
                let size = match SHEETS.iter().find(|s| s.0.eq_ignore_ascii_case(&name)) { Some(s) => Some(*s), None if name.is_empty() => None, None => return Err(("용지는 A0에서 A5까지입니다", "The paper is one of A0 to A5")) };
                let mut scale = None;
                for (k, v) in set { match k.as_str() { "scale" => scale = Some(above_zero(&v)?), _ => return unknown() } }
                self.change(|d| {
                    if let Some((n, w, h)) = size { d.paper.name = n.into(); d.paper.width = w; d.paper.height = h }
                    if let Some(s) = scale { d.paper.scale = s; d.dims.scale = s; d.styles.values_mut().for_each(|d| d.scale = s) }
                });
            }
            "select" => {
                let (what, more) = rest.split_once(char::is_whitespace).map_or((rest, ""), |(a, b)| (a, b.trim()));
                let free = |s: &Session, f: &dyn Fn(&Entity) -> bool| -> Vec<u32> { s.doc.entities.iter().filter(|e| f(e) && s.doc.free(e)).map(|e| e.id).collect() };
                self.selection = match what {
                    "all" => free(self, &|_| true),
                    "none" => { self.selection.clear(); return Ok(()) }
                    "new" => free(self, &|e| e.id >= first),
                    "last" => { let from = self.line_began; free(self, &|e| e.id >= from) }
                    "layer" => free(self, &|e| e.layer == more.trim_matches('"')),
                    "ids" => { let ids: Vec<u32> = more.split([' ', ',']).filter_map(|w| w.parse().ok()).collect(); free(self, &|e| ids.contains(&e.id)) }
                    "window" => {
                        let two: Vec<P> = more.split_whitespace().filter_map(|w| crate::calc::point(w, P(0.0, 0.0), &self.vars)).collect();
                        let [a, b] = two[..] else { return Err(("창은 두 점으로 씁니다", "A window is written with two points")) };
                        self.selection.clear();
                        self.window(a, b, false);
                        self.selection.clone()
                    }
                    _ => return Err(("모르는 선택 방법입니다", "There is no such way to select")),
                };
                if self.selection.is_empty() { return Err(("고른 것이 없습니다", "Nothing was selected")) }
            }
            _ => {
                self.line_began = self.doc.next;
                return self.whole(l);
            }
        }
        Ok(())
    }
    /// The drawing in numbers, for an AI that is to go on with it: the selection first, then the newest, at most `most`.
    pub fn told_in_numbers(&self, most: usize) -> Value {
        let d = &self.doc;
        let mut list: Vec<&Entity> = d.entities.iter().map(|e| &**e).filter(|e| d.visible(e)).collect();
        list.sort_by_key(|e| (!self.selection.contains(&e.id), std::cmp::Reverse(e.id)));
        let left = list.len().saturating_sub(most);
        list.truncate(most);
        let b = d.bounds();
        let entities: Vec<Value> = list.iter().map(|e| { let mut j = short(json!(e.shape)); j["id"] = json!(e.id); j["layer"] = json!(e.layer); j }).collect();
        json!({ "unit": d.unit, "sheet": [d.paper.name, d.paper.width, d.paper.height], "scale": d.paper.scale, "bounds": if b.empty() { Value::Null } else { short(json!([b.min, b.max])) },
            "layers": d.layers.iter().map(|l| json!([l.name, l.color, l.width, l.line])).collect::<Vec<_>>(), "current": d.current, "blocks": d.blocks.keys().filter(|k| !k.starts_with('*')).collect::<Vec<_>>(),
            "selected": self.selection, "entities": entities, "not listed": left })
    }
    /// One command from its name to its end. Its settings begin as the program has them, and nothing is left at work.
    fn whole(&mut self, l: &str) -> Result<(), Fail> {
        self.forget_options();
        self.told.clear();
        let stamp = self.stamp;
        let sel = crate::table::named(&l.split(';').next().unwrap_or("").trim().to_lowercase()).is_some_and(|t| t.sel);
        if sel && self.selection.is_empty() { return Err(("이 도구 앞에서 먼저 골라야 합니다 (select …)", "This tool works on a selection: put a select line before it")) }
        self.type_in(l)?;
        if self.tool().is_some() && self.ready() { self.finish()? }
        let idle = self.stamp == stamp && self.told.is_empty();
        let left = self.tool().is_some();
        self.drop_tool();
        if left && idle { return Err(("점이나 값이 모자라 아무것도 만들지 못했습니다", "Nothing came of this line: points or values are missing, or it changes nothing")) }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn lines(t: &str) -> Vec<String> { t.lines().map(Into::into).collect() }

    #[test]
    fn a_design_is_one_step_or_none() {
        let mut s = Session::new(Doc::default(), "");
        s.script("ci; 0,0; 5; k").unwrap();
        let r = s.design(&lines("# plate\nw=120\nlayer Outline color=#1F4E79 width=0.5\nrec; corner=round; size=8; 0,0; w,80\ncc; radius=5; 15,15\nselect last\narray; cols=2; rows=2; dx=w-30; dy=50\nlayer Centre lines color=#c0392b width=0.18 line=center\nline; -5,40; w+5,40\ndh; 0,0; w,0; 60,-15")).unwrap();
        assert_eq!(r["new"].as_array().unwrap().len(), 7, "{r}");
        assert_eq!(s.doc.layers.iter().map(|l| l.name.as_str()).collect::<Vec<_>>(), ["0", "Outline", "Centre lines"]);
        assert_eq!((s.doc.current.as_str(), s.doc.entities.len()), ("0", 8));
        assert!(s.tool().is_none() && s.selection.is_empty());
        assert!(s.undo());
        assert_eq!((s.doc.entities.len(), s.doc.layers.len()), (1, 1), "one step back takes all of it");
        assert!(s.undo() && s.doc.entities.is_empty(), "what was drawn before keeps its own step");
    }
    #[test]
    fn a_bad_line_changes_nothing_and_is_named() {
        let mut s = Session::new(Doc::default(), "");
        s.script("ci; 0,0; 5; k").unwrap();
        let before = s.doc.clone();
        for (bad, at) in [("rec; 0,0; 9,9\nfoo; 1,1", 2), ("rec; 0,0", 1), ("line; 0,0", 1), ("move; 0,0; 5,5", 1), ("layer X color=red", 1), ("select layer Nope", 1), ("line; 0,0; 5,5\n\nunit mile", 3), ("select all\ndelete\nfi; radius=2; 0,0; 1,1", 3)] {
            assert_eq!(s.design(&lines(bad)).unwrap_err().0, at, "{bad}");
            assert!(s.doc == before && s.can().0 && !s.can().1 && s.tool().is_none(), "{bad}");
        }
    }
    #[test]
    fn a_design_changes_what_is_there() {
        let mut s = Session::new(Doc::default(), "");
        s.script("rec; 0,0; 10,10; k; ci; 30,5; 5; k").unwrap();
        s.design(&lines("select window -1,-1 11,11\nmove; keep=1; 0,0; 0,50\nselect ids 2\ndelete\nsheet A3 scale=2")).unwrap();
        assert_eq!((s.doc.entities.len(), s.doc.paper.name.as_str(), s.doc.dims.scale), (2, "A3", 2.0));
        let r = s.design(&lines("select all\ndelete")).unwrap();
        assert_eq!(s.told_in_numbers(5)["entities"], json!([]));
        s.undo();
        let n = s.told_in_numbers(1);
        assert_eq!((n["entities"].as_array().unwrap().len(), n["not listed"].as_u64(), n["scale"].as_f64()), (1, Some(1), Some(2.0)), "{n}");
        assert_eq!((r["gone"].as_u64(), r["all"].as_u64()), (Some(2), Some(0)));
    }
}
