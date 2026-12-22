//! A document's scripts at work: field events (keystrokes, checks, calculations, formats), buttons and
//! the other triggers of widgets, pages opening and closing, the document opening, and the document's
//! own scripts. Scripts see the document through the objects of [`Session`]; whatever they change is
//! applied to the document afterwards, in order. Nothing here reaches a network or a file: addresses,
//! files and printing come back as requests (`notes`) for the editor, which asks the person.

use crate::forms::{self, Field};
use crate::js::{Hv, Interp, V};
use crate::obj::{name, text, Dict, Model, Obj};
use serde_json::{json, Map, Value};
use std::cell::Cell;
use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};

/// What `global` keeps between scripts (as the language's own persistent object does), for this run of the app.
static GLOBAL: LazyLock<Mutex<Map<String, Value>>> = LazyLock::new(|| Mutex::new(Map::new()));

thread_local! {
    /// Scripts that run while others are being applied (calculations started by them) go only so deep.
    static BUSY: Cell<u32> = const { Cell::new(0) };
}

/// The functions of forms (number, date and range formats, sums), written in the language itself over
/// the core's own formatting (`$af`).
const PRELUDE: &str = r#"
if (!global.setPersistent) global.setPersistent = function () {};
var display = { visible: 0, hidden: 1, noPrint: 2, noView: 3 };
var border = { s: "solid", b: "beveled", d: "dashed", i: "inset", u: "underline" };
var style = { ch: "check", cr: "cross", di: "diamond", ci: "circle", st: "star", sq: "square" };
var position = { textOnly: 0, iconOnly: 1, iconTextV: 2, textIconV: 3, iconTextH: 4, textIconH: 5, overlay: 6 };
var scaleWhen = { always: 0, never: 1, tooBig: 2, tooSmall: 3 };
var scaleHow = { proportional: 0, anamorphic: 1 };
var highlight = { n: "none", i: "invert", p: "push", o: "outline" };
var zoomtype = { none: "NoVary", fitP: "FitPage", fitW: "FitWidth", fitH: "FitHeight", fitV: "FitVisibleWidth", pref: "Preferred", refW: "ReflowWidth" };
var font = { Times: "Times-Roman", TimesB: "Times-Bold", TimesI: "Times-Italic", TimesBI: "Times-BoldItalic", Helv: "Helvetica", HelvB: "Helvetica-Bold", HelvI: "Helvetica-Oblique", HelvBI: "Helvetica-BoldOblique", Cour: "Courier", CourB: "Courier-Bold", CourI: "Courier-Oblique", CourBI: "Courier-BoldOblique", Symbol: "Symbol", ZapfD: "ZapfDingbats" };
var color = {
  transparent: ["T"], black: ["G", 0], white: ["G", 1], red: ["RGB", 1, 0, 0], green: ["RGB", 0, 1, 0], blue: ["RGB", 0, 0, 1],
  cyan: ["CMYK", 1, 0, 0, 0], magenta: ["CMYK", 0, 1, 0, 0], yellow: ["CMYK", 0, 0, 1, 0], dkGray: ["G", 0.25], gray: ["G", 0.5], ltGray: ["G", 0.75],
  convert: function (c, space) {
    var rgb;
    if (c[0] == "G") rgb = [c[1], c[1], c[1]];
    else if (c[0] == "RGB") rgb = [c[1], c[2], c[3]];
    else if (c[0] == "CMYK") rgb = [(1 - c[1]) * (1 - c[4]), (1 - c[2]) * (1 - c[4]), (1 - c[3]) * (1 - c[4])];
    else return ["T"];
    if (space == "G") return ["G", 0.3 * rgb[0] + 0.59 * rgb[1] + 0.11 * rgb[2]];
    if (space == "CMYK") { var k = 1 - Math.max(rgb[0], rgb[1], rgb[2]); return k == 1 ? ["CMYK", 0, 0, 0, 1] : ["CMYK", (1 - rgb[0] - k) / (1 - k), (1 - rgb[1] - k) / (1 - k), (1 - rgb[2] - k) / (1 - k), k]; }
    return ["RGB", rgb[0], rgb[1], rgb[2]];
  },
  equal: function (a, b) {
    var x = color.convert(a, "RGB"), y = color.convert(b, "RGB");
    if (x[0] != y[0]) return false;
    for (var i = 1; i < x.length; i++) if (Math.abs(x[i] - y[i]) > 0.001) return false;
    return true;
  }
};
function AFMakeNumber(s) {
  if (typeof s == "number") return s;
  if (s === null || s === undefined) return null;
  s = String(s).replace(/\s/g, "");
  if (s == "") return null;
  var n = Number(s.replace(",", "."));
  return isNaN(n) ? null : n;
}
function AFMergeChange(e) {
  var v = String(e.value);
  if (e.willCommit) return v;
  var a = e.selStart >= 0 ? e.selStart : v.length, b = e.selEnd >= 0 ? e.selEnd : v.length;
  return v.substring(0, a) + e.change + v.substring(b);
}
function AF$keys(kind, b) {
  if (event.willCommit) {
    if (String(event.value) == "") return;
    var r = $af.accept(b, String(event.value));
    if (r === null) { event.rc = false; $af.reject(kind, event.targetName); }
    else event.value = r;
  } else if (!$af.typing(b, AFMergeChange(event))) event.rc = false;
}
var AF$dates = ["m/d", "m/d/yy", "mm/dd/yy", "mm/yy", "d-mmm", "d-mmm-yy", "dd-mmm-yy", "yy-mm-dd", "mmm-yy", "mmmm-yy", "mmm d, yyyy", "mmmm d, yyyy", "m/d/yy h:MM tt", "m/d/yy HH:MM"];
var AF$times = ["HH:MM", "h:MM tt", "HH:MM:ss", "h:MM:ss tt"];
var AF$special = ["zip", "zip4", "phone", "ssn"];
function AF$num(d, sep, neg, str, pre) { return { format: { kind: "number", decimals: d, separators: sep, negative: neg, currency: str || "", before: pre !== false } }; }
function AFNumber_Format(d, sep, neg, cur, str, pre) { event.value = $af.shown(AF$num(d, sep, neg, str, pre), String(event.value)); }
function AFNumber_Keystroke(d, sep, neg, cur, str, pre) { AF$keys("number", AF$num(d, sep, neg, str, pre)); }
function AFPercent_Format(d, sep) { event.value = $af.shown({ format: { kind: "percent", decimals: d, separators: sep } }, String(event.value)); }
function AFPercent_Keystroke(d, sep) { AF$keys("number", { format: { kind: "percent", decimals: d, separators: sep } }); }
function AFDate_FormatEx(p) { event.value = $af.shown({ format: { kind: "date", pattern: p } }, String(event.value)); }
function AFDate_Format(i) { AFDate_FormatEx(AF$dates[i] || "m/d/yy"); }
function AFDate_KeystrokeEx(p) { AF$keys("date", { format: { kind: "date", pattern: p } }); }
function AFDate_Keystroke(i) { AFDate_KeystrokeEx(AF$dates[i] || "m/d/yy"); }
function AFTime_FormatEx(p) { event.value = $af.shown({ format: { kind: "time", pattern: p } }, String(event.value)); }
function AFTime_Format(i) { AFTime_FormatEx(AF$times[i] || "HH:MM"); }
function AFTime_KeystrokeEx(p) { AF$keys("time", { format: { kind: "time", pattern: p } }); }
function AFTime_Keystroke(i) { AFTime_KeystrokeEx(AF$times[i] || "HH:MM"); }
function AFSpecial_Format(w) { event.value = $af.shown({ format: { kind: "special", which: AF$special[w] || "zip" } }, String(event.value)); }
function AFSpecial_Keystroke(w) { AF$keys("number", { format: { kind: "special", which: AF$special[w] || "zip" } }); }
function AFSpecial_KeystrokeEx(mask) {
  if (!event.willCommit || String(event.value) == "") return;
  var out = util.printx(mask, String(event.value));
  if (out.replace(/[^0-9A-Za-z]/g, "").length < String(event.value).replace(/[^0-9A-Za-z]/g, "").length) { event.rc = false; $af.reject("number", event.targetName); }
  else event.value = out;
}
function AFRange_Validate(bGreater, nGreater, bLess, nLess) {
  if (String(event.value) == "") return;
  var v = AFMakeNumber(event.value);
  if (v === null) return;
  if ((bGreater && v < nGreater) || (bLess && v > nLess)) { event.rc = false; $af.reject("range", { min: bGreater ? nGreater : null, max: bLess ? nLess : null }); }
}
function AFSimple(op, a, b) {
  switch (op) { case "AVG": return (a + b) / 2; case "PRD": return a * b; case "MIN": return Math.min(a, b); case "MAX": return Math.max(a, b); default: return a + b; }
}
function AFSimple_Calculate(op, list) {
  if (typeof list == "string") list = list.split(/\s*,\s*/);
  var vals = [];
  for (var i = 0; i < list.length; i++) {
    var f = getField(list[i]);
    if (!f) continue;
    var kids = f.getArray();
    for (var k = 0; k < kids.length; k++) { var n = AFMakeNumber(kids[k].value); if (n !== null) vals.push(n); }
  }
  if (!vals.length) { event.value = ""; return; }
  var r = op == "AVG" ? 0 : vals[0];
  for (var j = op == "AVG" ? 0 : 1; j < vals.length; j++) r = op == "AVG" ? r + vals[j] : AFSimple(op, r, vals[j]);
  event.value = op == "AVG" ? r / vals.length : r;
}
function AFExtractNums(s) { return String(s).match(/\d+/g); }
function AFParseDateEx(s, p) { return $af.date(p, String(s)); }
function AFParseDate(s, p) { return $af.date(p, String(s)); }
"#;

/// What scripts asked for that the document cannot do itself.
#[derive(Default)]
struct Outcome {
    alerts: Vec<Value>,
    rejected: Option<Value>,
    go: Option<usize>,
    url: Option<String>,
    print: bool,
    submit: Option<Value>,
    named: Vec<String>,
    focus: Option<String>,
    file: Option<Value>,
    console: Vec<String>,
    errors: Vec<String>,
    ask: Option<Value>,
}

/// A change a script made, applied to the document when the scripts are done.
enum Write {
    Value(String, Value),
    Props(String, Value),
    Reset(Option<Vec<String>>),
    FieldScript(String, String, String),
    PageScript(usize, String, String),
    DocScript(String, String),
    DocAction(String, String),
    AddField(Value),
    RemoveField(String),
}

pub struct Session<'a> {
    m: &'a Model,
    fields: Vec<Field>,
    values: HashMap<String, Value>,
    /// Properties changed by scripts, for reading back.
    props: HashMap<String, Map<String, Value>>,
    writes: Vec<Write>,
    out: Outcome,
    answers: Vec<Value>,
    asked: usize,
    pub page: usize,
    name: String,
    /// Alerts and requests of scripts that run before each event (the document's own) are not shown again.
    quiet: bool,
    tz: f64,
    now: f64,
}

const ASK: &str = "\u{0}ask";

fn kind_name(k: &str) -> &'static str {
    match k {
        "text" => "text",
        "checkbox" => "checkbox",
        "radio" => "radiobutton",
        "combo" => "combobox",
        "list" => "listbox",
        "push" => "button",
        _ => "signature",
    }
}

/// A colour as the language writes it (`["RGB", r, g, b]`) from `#rrggbb`, and back.
fn color_arr(hex: Option<&str>) -> Value {
    match hex.and_then(crate::content::parse_color) {
        Some(c) => json!(["RGB", c[0], c[1], c[2]]),
        None => json!(["T"]),
    }
}
fn color_hex(v: &Value) -> Option<Value> {
    let a = v.as_array()?;
    let n = |i: usize| a.get(i).and_then(|x| x.as_f64()).unwrap_or(0.0).clamp(0.0, 1.0);
    let rgb = match a.first()?.as_str()? {
        "T" => return Some(Value::Null),
        "G" => [n(1); 3],
        "RGB" => [n(1), n(2), n(3)],
        "CMYK" => [(1.0 - n(1)) * (1.0 - n(4)), (1.0 - n(2)) * (1.0 - n(4)), (1.0 - n(3)) * (1.0 - n(4))],
        _ => return None,
    };
    Some(json!(crate::content::color_hex(rgb)))
}

/// Milliseconds of a date the language handed over (`{ "$date": ms }`), or a number.
fn date_ms(v: &Value) -> Option<f64> {
    v.get("$date").and_then(|x| x.as_f64()).or_else(|| v.as_f64())
}

/// `util.printf`: `%d`, `%f`, `%s`, `%x` with flags (`,0` … `,4` separators, `+`, ` `, `0`), width and precision.
pub fn printf(fmt: &str, args: &[Value]) -> String {
    let c: Vec<char> = fmt.chars().collect();
    let mut out = String::new();
    let mut i = 0;
    let mut k = 0;
    while i < c.len() {
        if c[i] != '%' {
            out.push(c[i]);
            i += 1;
            continue;
        }
        i += 1;
        if c.get(i) == Some(&'%') {
            out.push('%');
            i += 1;
            continue;
        }
        let (mut sep, mut plus, mut space, mut zero) = (None, false, false, false);
        loop {
            match c.get(i) {
                Some(',') => {
                    sep = c.get(i + 1).and_then(|d| d.to_digit(10));
                    i += 2;
                }
                Some('+') => {
                    plus = true;
                    i += 1;
                }
                Some(' ') => {
                    space = true;
                    i += 1;
                }
                Some('0') => {
                    zero = true;
                    i += 1;
                }
                Some('#') => i += 1,
                _ => break,
            }
        }
        let mut width = 0;
        while let Some(d) = c.get(i).and_then(|d| d.to_digit(10)) {
            width = width * 10 + d as usize;
            i += 1;
        }
        let mut prec = None;
        if c.get(i) == Some(&'.') {
            i += 1;
            let mut p = 0;
            while let Some(d) = c.get(i).and_then(|d| d.to_digit(10)) {
                p = p * 10 + d as usize;
                i += 1;
            }
            prec = Some(p);
        }
        let conv = c.get(i).copied().unwrap_or('s');
        i += 1;
        let a = args.get(k).cloned().unwrap_or(Value::Null);
        k += 1;
        let num = || match &a {
            Value::Number(n) => n.as_f64().unwrap_or(0.0),
            Value::String(s) => crate::formjs::plain(s).unwrap_or(0.0),
            Value::Bool(b) => f64::from(u8::from(*b)),
            _ => 0.0,
        };
        let mut s = match conv {
            'd' | 'i' => group(&format!("{}", num().trunc().abs() as i64), sep),
            'f' => {
                let p = prec.unwrap_or(6);
                let t = crate::js::fixed_str(num().abs(), p);
                let (int, frac) = t.split_once('.').unwrap_or((&t, ""));
                let point = if matches!(sep, Some(2) | Some(3)) { "," } else { "." };
                if frac.is_empty() {
                    group(int, sep)
                } else {
                    format!("{}{point}{frac}", group(int, sep))
                }
            }
            'x' => format!("{:x}", num() as i64),
            _ => match &a {
                Value::String(s) => s.clone(),
                Value::Null => String::new(),
                Value::Number(n) => crate::js::num_str(n.as_f64().unwrap_or(0.0)),
                o => o.to_string(),
            },
        };
        if let 'd' | 'i' | 'f' = conv {
            let neg = num() < 0.0;
            let sign = if neg { "-" } else if plus { "+" } else if space { " " } else { "" };
            if zero && s.len() + sign.len() < width {
                s = "0".repeat(width - s.len() - sign.len()) + &s;
            }
            s = format!("{sign}{s}");
        }
        if let (Some(p), 's') = (prec, conv) {
            s = s.chars().take(p).collect();
        }
        let n = s.chars().count();
        if n < width {
            s = " ".repeat(width - n) + &s;
        }
        out += &s;
    }
    out
}

fn group(int: &str, sep: Option<u32>) -> String {
    let g = match sep {
        Some(0) => ",",
        None => "",
        Some(1) | Some(3) => "",
        Some(2) => ".",
        _ => "'",
    };
    let mut out = String::new();
    for (i, ch) in int.chars().enumerate() {
        if i > 0 && (int.len() - i) % 3 == 0 {
            out += g;
        }
        out.push(ch);
    }
    out
}

/// `util.printx`: `9` a digit, `A` a letter, `X` a letter or digit, `?` anything, `*` the rest,
/// `<` / `>` lower / upper case from here, `=` as typed, `\` the next sign as it is.
pub fn printx(mask: &str, s: &str) -> String {
    let mut src = s.chars().peekable();
    let mut out = String::new();
    let mut case = 0;
    let mut m = mask.chars().peekable();
    let put = |c: char, case: i32, out: &mut String| match case {
        1 => out.extend(c.to_uppercase()),
        -1 => out.extend(c.to_lowercase()),
        _ => out.push(c),
    };
    while let Some(k) = m.next() {
        match k {
            '9' | 'A' | 'X' | '?' => {
                let ok = |c: &char| match k {
                    '9' => c.is_ascii_digit(),
                    'A' => c.is_alphabetic(),
                    'X' => c.is_alphanumeric(),
                    _ => true,
                };
                while src.peek().is_some_and(|c| !ok(c)) {
                    src.next();
                }
                match src.next() {
                    Some(c) => put(c, case, &mut out),
                    None => break,
                }
            }
            '*' => {
                for c in src.by_ref() {
                    put(c, case, &mut out);
                }
            }
            '<' => case = -1,
            '>' => case = 1,
            '=' => case = 0,
            '\\' => {
                if let Some(c) = m.next() {
                    out.push(c);
                }
            }
            c => out.push(c),
        }
    }
    out
}

impl<'a> Session<'a> {
    pub fn new(m: &'a Model, args: &Value) -> Session<'a> {
        Session {
            m,
            fields: forms::fields(m),
            values: HashMap::new(),
            props: HashMap::new(),
            writes: Vec::new(),
            out: Outcome::default(),
            answers: args.get("answers").and_then(|a| a.as_array()).cloned().unwrap_or_default(),
            asked: 0,
            page: args.get("page").and_then(|p| p.as_u64()).unwrap_or(0) as usize,
            name: args.get("name").and_then(|p| p.as_str()).unwrap_or("").to_string(),
            quiet: false,
            tz: args.get("tzOffset").and_then(|x| x.as_f64()).unwrap_or(0.0),
            now: args.get("time").and_then(|x| x.as_f64()).map(|t| t * 1000.0).unwrap_or_else(|| crate::sign::now(&Value::Null) as f64 * 1000.0),
        }
    }

    fn field(&self, nm: &str) -> Option<&Field> {
        self.fields.iter().find(|f| f.name == nm)
    }

    /// The fields a name stands for: itself, or those below it (`a` → `a.0`, `a.1`).
    fn family(&self, nm: &str) -> Vec<&Field> {
        match self.field(nm) {
            Some(f) => vec![f],
            None => self.fields.iter().filter(|f| f.name.strip_prefix(nm).is_some_and(|r| r.starts_with('.'))).collect(),
        }
    }

    /// The stored value: a string, or a list for list boxes.
    pub fn raw(&self, f: &Field) -> Value {
        if let Some(v) = self.values.get(&f.name) {
            return v.clone();
        }
        forms::value_json(self.m, f, "V")
    }

    fn as_text(v: &Value) -> String {
        match v {
            Value::String(s) => s.clone(),
            Value::Array(a) => a.first().and_then(|x| x.as_str()).unwrap_or("").to_string(),
            Value::Number(n) => crate::js::num_str(n.as_f64().unwrap_or(0.0)),
            Value::Bool(b) => if *b { "Yes" } else { "Off" }.to_string(),
            _ => String::new(),
        }
    }

    /// What `field.value` is: a number when a text field holds one.
    fn value_of(&self, f: &Field) -> Value {
        let v = self.raw(f);
        if let (Value::Array(a), true) = (&v, f.kind == "list") {
            if a.len() == 1 {
                return a[0].clone();
            }
            return v;
        }
        let s = Self::as_text(&v);
        if matches!(f.kind, "text" | "combo") {
            let t = s.trim();
            if !t.is_empty() && !t.starts_with('0') || t == "0" || t.starts_with("0.") {
                if let Some(n) = t.parse::<f64>().ok().filter(|n| n.is_finite() && !t.contains(['e', 'E', 'x', 'X']) && !t.ends_with('.')) {
                    return json!(n);
                }
            }
        }
        json!(s)
    }

    fn prop(&self, f: &Field, k: &str) -> Option<Value> {
        self.props.get(&f.name).and_then(|p| p.get(k)).cloned()
    }

    fn set_props(&mut self, nm: &str, props: Value) {
        if let Some(o) = props.as_object() {
            let e = self.props.entry(nm.to_string()).or_default();
            for (k, v) in o {
                e.insert(k.clone(), v.clone());
            }
        }
        self.writes.push(Write::Props(nm.to_string(), props));
    }

    /// The properties of one field as the form designer reads them (looked up when asked for).
    fn info(&self, f: &Field) -> Value {
        let mut v = json!({});
        let flags = forms::ff(self.m, f.obj);
        crate::formprops::read(self.m, f, flags, &mut v);
        v
    }

    fn field_get(&mut self, nm: &str, prop: &str) -> Option<Hv> {
        let f = self.field(nm).cloned().or_else(|| {
            // A group of fields (`a` for `a.0`, `a.1`): its name, and its kids.
            let fam = self.family(nm);
            fam.first().map(|x| Field { obj: 0, name: nm.to_string(), kind: x.kind, widgets: Vec::new() })
        })?;
        let flags = if f.obj == 0 { 0 } else { forms::ff(self.m, f.obj) };
        let flag = |k: &str, bit: i64| self.prop(&f, k).and_then(|x| x.as_bool()).unwrap_or(flags & bit != 0);
        let j = |v: Value| Some(Hv::J(v));
        match prop {
            "name" => j(json!(f.name)),
            "type" => j(json!(kind_name(f.kind))),
            "value" => j(self.value_of(&f)),
            "valueAsString" => j(json!(Self::as_text(&self.raw(&f)))),
            "defaultValue" => j(forms::value_json(self.m, &f, "DV")),
            "readonly" => j(json!(flag("readOnly", forms::FF_READONLY))),
            "required" => j(json!(flag("required", forms::FF_REQUIRED))),
            "multiline" => j(json!(flag("multiline", forms::FF_MULTILINE))),
            "password" => j(json!(flag("password", forms::FF_PASSWORD))),
            "display" | "hidden" => {
                let vis = self.prop(&f, "visibility").and_then(|x| x.as_str().map(String::from)).unwrap_or_else(|| self.info(&f)["visibility"].as_str().unwrap_or("visible").to_string());
                let d = match vis.as_str() {
                    "hidden" => 1,
                    "print" => 3,
                    "screen" => 2,
                    _ => 0,
                };
                j(if prop == "hidden" { json!(d == 1) } else { json!(d) })
            }
            "textColor" | "fgColor" => j(color_arr(self.prop(&f, "color").and_then(|x| x.as_str().map(String::from)).or_else(|| self.info(&f)["color"].as_str().map(String::from)).as_deref())),
            "fillColor" | "bgColor" => j(color_arr(self.prop(&f, "fill").map(|x| x.as_str().map(String::from)).unwrap_or_else(|| self.info(&f)["fill"].as_str().map(String::from)).as_deref())),
            "strokeColor" | "borderColor" => j(color_arr(self.prop(&f, "border").map(|x| x.as_str().map(String::from)).unwrap_or_else(|| self.info(&f)["border"].as_str().map(String::from)).as_deref())),
            "textSize" => j(self.prop(&f, "fontSize").unwrap_or_else(|| json!(forms::parse_da(&forms::da_of(self.m, f.obj)).0))),
            "textFont" => j(json!("Helvetica")),
            "userName" => j(self.prop(&f, "tooltip").unwrap_or_else(|| self.info(&f)["tooltip"].clone()).as_str().map_or(json!(""), |s| json!(s))),
            "charLimit" => j(self.prop(&f, "maxLen").unwrap_or_else(|| forms::inherited(self.m, f.obj, "MaxLen").and_then(|o| o.as_f64()).map_or(json!(0), |x| json!(x)))),
            "alignment" => j(json!(["left", "center", "right"][forms::inherited(self.m, f.obj, "Q").and_then(|o| o.as_f64()).unwrap_or(0.0).clamp(0.0, 2.0) as usize])),
            "borderStyle" => j(self.info(&f)["borderStyle"].clone()),
            "lineWidth" => j(self.info(&f)["borderWidth"].clone()),
            "editable" => j(json!(flags & (1 << 18) != 0)),
            "comb" => j(json!(flags & (1 << 24) != 0)),
            "doNotScroll" => j(json!(flags & (1 << 23) != 0)),
            "doNotSpellCheck" => j(json!(flags & (1 << 22) != 0)),
            "multipleSelection" => j(json!(flags & forms::FF_MULTISELECT != 0)),
            "numItems" => j(json!(forms::options(self.m, f.obj).len())),
            "exportValues" => j(json!(f.widgets.iter().filter_map(|&w| forms::on_state(self.m, w)).collect::<Vec<_>>())),
            "currentValueIndices" => {
                let opts = forms::options(self.m, f.obj);
                let v = self.raw(&f);
                let chosen: Vec<String> = match &v {
                    Value::Array(a) => a.iter().filter_map(|x| x.as_str().map(String::from)).collect(),
                    v => vec![Self::as_text(v)],
                };
                let idx: Vec<usize> = chosen.iter().filter_map(|c| opts.iter().position(|o| &o.0 == c)).collect();
                j(if idx.len() == 1 { json!(idx[0]) } else if idx.is_empty() { json!(-1) } else { json!(idx) })
            }
            "page" => {
                let pages = forms::widget_pages(self.m);
                let list: Vec<usize> = f.widgets.iter().filter_map(|w| pages.get(w).copied()).collect();
                j(if list.len() == 1 { json!(list[0]) } else { json!(list) })
            }
            "rect" => {
                let pages = forms::widget_pages(self.m);
                let w = *f.widgets.first()?;
                let r = self.m.dict(w).and_then(|d| self.m.rect(d.get("Rect")))?;
                let _ = pages;
                j(json!([r[0], r[3], r[2], r[1]]))
            }
            "calcOrderIndex" => {
                let co: Vec<u32> = forms::acroform_id(self.m).and_then(|a| self.m.dict(a)).and_then(|d| self.m.rarray(d.get("CO"))).map(|a| a.iter().filter_map(|o| o.as_ref_id()).collect()).unwrap_or_default();
                j(json!(co.iter().position(|c| *c == f.obj).map_or(-1, |p| p as i64)))
            }
            "buttonPosition" => j(json!(self.info(&f)["layout"].as_str().map_or(0, |l| crate::formprops::LAYOUTS.iter().position(|x| *x == l).unwrap_or(0)))),
            "setFocus" | "getArray" | "isBoxChecked" | "isDefaultChecked" | "checkThisBox" | "defaultIsChecked" | "getItemAt" | "setItems" | "clearItems" | "insertItemAt" | "deleteItemAt"
            | "buttonGetCaption" | "buttonSetCaption" | "setAction" | "getLock" | "setLock" | "buttonImportIcon" | "signatureInfo" | "browseForFileToSubmit" | "buttonGetIcon" | "buttonSetIcon"
            | "signatureValidate" | "getEmbeddedFile" => Some(Hv::Method),
            _ => None,
        }
    }

    fn field_set(&mut self, nm: &str, prop: &str, v: &Value) -> Result<bool, String> {
        let Some(f) = self.field(nm).cloned() else {
            // A group: what is set goes to each of its fields.
            let fam: Vec<String> = self.family(nm).iter().map(|f| f.name.clone()).collect();
            if fam.is_empty() {
                return Ok(false);
            }
            for k in fam {
                self.field_set(&k, prop, v)?;
            }
            return Ok(true);
        };
        let b = |x: &Value| x.as_bool().unwrap_or_else(|| x.as_f64().is_some_and(|n| n != 0.0));
        match prop {
            "value" => {
                if f.kind == "push" || f.kind == "signature" {
                    return Ok(true);
                }
                let val = match (f.kind, v) {
                    ("list", Value::Array(_)) => v.clone(),
                    ("checkbox" | "radio", Value::Bool(x)) => json!(if *x { f.widgets.first().and_then(|&w| forms::on_state(self.m, w)).unwrap_or_else(|| "Yes".into()) } else { "Off".into() }),
                    (_, Value::Null) => json!(""),
                    (_, v) => json!(Self::as_text(v)),
                };
                self.values.insert(f.name.clone(), val.clone());
                self.writes.push(Write::Value(f.name.clone(), val));
            }
            "readonly" => self.set_props(nm, json!({ "readOnly": b(v) })),
            "required" => self.set_props(nm, json!({ "required": b(v) })),
            "multiline" => self.set_props(nm, json!({ "multiline": b(v) })),
            "password" => self.set_props(nm, json!({ "password": b(v) })),
            "comb" => self.set_props(nm, json!({ "comb": b(v) })),
            "doNotScroll" => self.set_props(nm, json!({ "noScroll": b(v) })),
            "doNotSpellCheck" => self.set_props(nm, json!({ "noSpell": b(v) })),
            "editable" => self.set_props(nm, json!({ "editable": b(v) })),
            "multipleSelection" => self.set_props(nm, json!({ "multiSelect": b(v) })),
            "display" => {
                let k = match v.as_f64().unwrap_or(0.0) as i64 {
                    1 => "hidden",
                    2 => "screen",
                    3 => "print",
                    _ => "visible",
                };
                self.set_props(nm, json!({ "visibility": k }));
            }
            "hidden" => self.set_props(nm, json!({ "visibility": if b(v) { "hidden" } else { "visible" } })),
            "textColor" | "fgColor" => {
                if let Some(Value::String(c)) = color_hex(v) {
                    self.set_props(nm, json!({ "color": c }));
                }
            }
            "fillColor" | "bgColor" => {
                if let Some(c) = color_hex(v) {
                    self.set_props(nm, json!({ "fill": c }));
                }
            }
            "strokeColor" | "borderColor" => {
                if let Some(c) = color_hex(v) {
                    self.set_props(nm, json!({ "border": c }));
                }
            }
            "textSize" => self.set_props(nm, json!({ "fontSize": v.as_f64().unwrap_or(0.0).clamp(0.0, 400.0) })),
            "userName" => self.set_props(nm, json!({ "tooltip": Self::as_text(v) })),
            "charLimit" => self.set_props(nm, json!({ "maxLen": v.as_f64().unwrap_or(0.0).max(0.0) as u64 })),
            "alignment" => {
                let q = ["left", "center", "right"].iter().position(|x| v.as_str() == Some(x)).unwrap_or(0);
                self.set_props(nm, json!({ "align": q }));
            }
            "borderStyle" => self.set_props(nm, json!({ "borderStyle": v })),
            "lineWidth" => self.set_props(nm, json!({ "borderWidth": v.as_f64().unwrap_or(1.0) })),
            "currentValueIndices" => {
                let opts = forms::options(self.m, f.obj);
                let idx: Vec<usize> = match v {
                    Value::Array(a) => a.iter().filter_map(|x| x.as_u64()).map(|x| x as usize).collect(),
                    x => x.as_u64().map(|x| vec![x as usize]).unwrap_or_default(),
                };
                let vals: Vec<String> = idx.iter().filter_map(|i| opts.get(*i).map(|o| o.0.clone())).collect();
                let val = if f.kind == "list" { json!(vals) } else { json!(vals.first().cloned().unwrap_or_default()) };
                self.values.insert(f.name.clone(), val.clone());
                self.writes.push(Write::Value(f.name.clone(), val));
            }
            "calcOrderIndex" | "textFont" | "page" | "rect" | "name" | "type" | "numItems" => {}
            _ => return Ok(false),
        }
        Ok(true)
    }

    fn field_call(&mut self, nm: &str, method: &str, args: &[Value]) -> Result<Hv, String> {
        let f = self.field(nm).cloned();
        let a = |i: usize| args.get(i).cloned().unwrap_or(Value::Null);
        let j = |v: Value| Ok(Hv::J(v));
        match method {
            "setFocus" => {
                self.out.focus = Some(nm.to_string());
                j(Value::Null)
            }
            "getArray" => {
                let fam: Vec<String> = self.family(nm).iter().map(|f| f.name.clone()).collect();
                j(json!(fam.iter().map(|n| json!({ "$host": "field", "$key": n })).collect::<Vec<_>>()))
            }
            "isBoxChecked" | "isDefaultChecked" => {
                let Some(f) = f else { return j(json!(false)) };
                let i = a(0).as_u64().unwrap_or(0) as usize;
                let on = f.widgets.get(i).and_then(|&w| forms::on_state(self.m, w));
                let v = if method == "isBoxChecked" { Self::as_text(&self.raw(&f)) } else { Self::as_text(&forms::value_json(self.m, &f, "DV")) };
                j(json!(on.is_some_and(|o| o == v)))
            }
            "checkThisBox" | "defaultIsChecked" => {
                let Some(f) = f else { return j(Value::Null) };
                let i = a(0).as_u64().unwrap_or(0) as usize;
                let check = a(1).as_bool().unwrap_or(true);
                let on = f.widgets.get(i).and_then(|&w| forms::on_state(self.m, w)).unwrap_or_else(|| "Yes".into());
                if method == "checkThisBox" {
                    let val = json!(if check { on } else { "Off".to_string() });
                    self.values.insert(f.name.clone(), val.clone());
                    self.writes.push(Write::Value(f.name.clone(), val));
                } else {
                    self.set_props(nm, json!({ "defaultValue": if check { on } else { String::new() } }));
                }
                j(Value::Null)
            }
            "getItemAt" => {
                let Some(f) = f else { return j(Value::Null) };
                let opts = forms::options(self.m, f.obj);
                let i = a(0).as_i64().unwrap_or(-1);
                let i = if i < 0 { opts.len() as i64 - 1 } else { i };
                let export = a(1).as_bool().unwrap_or(true);
                j(opts.get(i as usize).map_or(Value::Null, |o| json!(if export { &o.0 } else { &o.1 })))
            }
            "setItems" | "clearItems" | "insertItemAt" | "deleteItemAt" => {
                let Some(f) = f else { return j(Value::Null) };
                let mut opts: Vec<Value> = self
                    .prop(&f, "options")
                    .and_then(|o| o.as_array().cloned())
                    .unwrap_or_else(|| forms::options(self.m, f.obj).into_iter().map(|(e, l)| json!({ "value": e, "label": l })).collect());
                let item = |x: &Value| match x {
                    Value::Array(p) if p.len() >= 2 => json!({ "label": Self::as_text(&p[0]), "value": Self::as_text(&p[1]) }),
                    x => json!(Self::as_text(x)),
                };
                match method {
                    "setItems" => opts = a(0).as_array().map(|l| l.iter().map(item).collect()).unwrap_or_default(),
                    "clearItems" => opts.clear(),
                    "insertItemAt" => {
                        let label = Self::as_text(&a(0));
                        let export = if a(1).is_null() { label.clone() } else { Self::as_text(&a(1)) };
                        let at = a(2).as_i64().unwrap_or(0);
                        let at = if at < 0 || at as usize > opts.len() { opts.len() } else { at as usize };
                        opts.insert(at, json!({ "label": label, "value": export }));
                    }
                    _ => {
                        let at = a(0).as_i64().unwrap_or(-1);
                        let at = if at < 0 { opts.len().saturating_sub(1) } else { at as usize };
                        if at < opts.len() {
                            opts.remove(at);
                        }
                    }
                }
                self.set_props(nm, json!({ "options": opts }));
                j(Value::Null)
            }
            "buttonGetCaption" => j(json!(f.and_then(|f| f.widgets.first().map(|&w| crate::formprops::caption(self.m, w))).unwrap_or_default())),
            "buttonSetCaption" => {
                self.set_props(nm, json!({ "caption": Self::as_text(&a(0)) }));
                j(Value::Null)
            }
            "setAction" => {
                let trig = match a(0).as_str().unwrap_or("") {
                    "MouseUp" => "U",
                    "MouseDown" => "D",
                    "MouseEnter" => "E",
                    "MouseExit" => "X",
                    "OnFocus" => "Fo",
                    "OnBlur" => "Bl",
                    "Keystroke" => "K",
                    "Validate" => "V",
                    "Calculate" => "C",
                    "Format" => "F",
                    t => return Err(format!("unknown trigger {t}")),
                };
                let js = Self::as_text(&a(1));
                crate::js::parse::Parser::program(&js).map_err(|e| format!("setAction: {e}"))?;
                self.writes.push(Write::FieldScript(nm.to_string(), trig.to_string(), js));
                j(Value::Null)
            }
            "getLock" => j(Value::Null),
            "buttonGetIcon" => j(Value::Null),
            m => Err(format!("{m} is not available here")),
        }
    }

    fn doc_get(&mut self, prop: &str) -> Option<Hv> {
        let meta = crate::meta::read(self.m);
        let j = |v: Value| Some(Hv::J(v));
        match prop {
            "numPages" => j(json!(self.m.pages.len())),
            "pageNum" => j(json!(self.out.go.unwrap_or(self.page))),
            "numFields" => j(json!(self.fields.len())),
            "documentFileName" => j(json!(self.name)),
            "path" => j(json!(format!("/{}", self.name))),
            "URL" => j(json!(format!("file:///{}", self.name))),
            "title" | "author" | "subject" | "keywords" | "creator" | "producer" => j(meta[prop].clone()),
            "creationDate" | "modDate" => {
                let iso = meta[if prop == "creationDate" { "created" } else { "modified" }].as_str().unwrap_or("").to_string();
                let t = crate::js::date_from_iso(&iso);
                t.map(Hv::Date).or(Some(Hv::J(Value::Null)))
            }
            "info" => j(json!({ "Title": meta["title"], "Author": meta["author"], "Subject": meta["subject"], "Keywords": meta["keywords"], "Creator": meta["creator"], "Producer": meta["producer"] })),
            "dirty" => j(json!(true)),
            "calculate" => j(json!(true)),
            "external" => j(json!(false)),
            "zoom" => j(json!(100)),
            "layout" => j(json!("SinglePage")),
            "filesize" => j(json!(0)),
            "getField" | "getNthFieldName" | "resetForm" | "print" | "submitForm" | "mailDoc" | "mailForm" | "calculateNow" | "gotoNamedDest" | "exportAsFDF" | "exportAsXFDF" | "addField"
            | "removeField" | "getAnnots" | "getAnnot" | "syncAnnotScan" | "closeDoc" | "saveAs" | "setPageAction" | "setAction" | "addScript" | "getPageRotation" | "getPageBox" | "importDataObject"
            | "getURL" | "getPageNthWord" | "getPageNumWords" | "flattenPages" | "deletePages" | "insertPages" | "spawnPageFromTemplate" | "resetForm2" | "bringToFront" | "selectPageNthWord" => Some(Hv::Method),
            _ => None,
        }
    }

    fn doc_set(&mut self, prop: &str, v: &Value) -> Result<bool, String> {
        match prop {
            "pageNum" => {
                let n = v.as_f64().unwrap_or(0.0).max(0.0) as usize;
                if !self.quiet {
                    self.out.go = Some(n.min(self.m.pages.len().saturating_sub(1)));
                }
                Ok(true)
            }
            "dirty" | "calculate" | "zoom" | "zoomType" | "layout" | "title" | "author" | "subject" | "keywords" | "creator" | "info" => Ok(true),
            _ => Ok(false),
        }
    }

    fn doc_call(&mut self, method: &str, args: &[Value]) -> Result<Hv, String> {
        let a = |i: usize| args.get(i).cloned().unwrap_or(Value::Null);
        let j = |v: Value| Ok(Hv::J(v));
        match method {
            "getField" => {
                let nm = Self::as_text(&a(0));
                if self.field(&nm).is_some() || !self.family(&nm).is_empty() {
                    Ok(Hv::Obj("field".into(), nm))
                } else {
                    j(Value::Null)
                }
            }
            "getNthFieldName" => j(a(0).as_u64().and_then(|i| self.fields.get(i as usize)).map_or(Value::Null, |f| json!(f.name))),
            "resetForm" => {
                let names: Option<Vec<String>> = match a(0) {
                    Value::Array(l) => Some(l.iter().map(Self::as_text).collect()),
                    Value::String(s) => Some(vec![s]),
                    _ => None,
                };
                let all: Vec<String> = match &names {
                    Some(l) => l.iter().flat_map(|n| self.family(n).into_iter().map(|f| f.name.clone()).collect::<Vec<_>>()).collect(),
                    None => self.fields.iter().map(|f| f.name.clone()).collect(),
                };
                for n in &all {
                    self.values.remove(n);
                }
                self.writes.push(Write::Reset(names.map(|_| all)));
                j(Value::Null)
            }
            "print" => {
                if !self.quiet {
                    self.out.print = true;
                }
                j(Value::Null)
            }
            "submitForm" | "mailForm" | "mailDoc" | "exportAsFDF" | "exportAsXFDF" => {
                let url = match a(0) {
                    Value::Object(o) => o.get("cURL").or_else(|| o.get("cTo")).and_then(|x| x.as_str()).unwrap_or("").to_string(),
                    v => Self::as_text(&v),
                };
                let url = if method.starts_with("mail") && !url.is_empty() && !url.starts_with("mailto:") { format!("mailto:{url}") } else { url };
                if !self.quiet {
                    self.out.submit = Some(json!({ "url": url, "format": if method.ends_with("XFDF") { "xfdf" } else { "fdf" } }));
                }
                j(Value::Null)
            }
            "calculateNow" => j(Value::Null),
            "gotoNamedDest" => {
                let nm = Self::as_text(&a(0));
                let page = crate::actions::destinations(self.m).iter().find(|d| d["name"] == nm).and_then(|d| d["page"].as_u64());
                if let (Some(p), false) = (page, self.quiet) {
                    self.out.go = Some(p as usize);
                }
                j(Value::Null)
            }
            "addField" => {
                let (nm, kind, page) = (Self::as_text(&a(0)), Self::as_text(&a(1)), a(2).as_u64().unwrap_or(0) as usize);
                let r: Vec<f64> = a(3).as_array().map(|l| l.iter().filter_map(|x| x.as_f64()).collect()).unwrap_or_default();
                if r.len() != 4 || page >= self.m.pages.len() {
                    return Err("addField: a page and a rectangle [left, top, right, bottom] are needed".into());
                }
                let t = match kind.as_str() {
                    "text" => "text",
                    "checkbox" => "checkbox",
                    "radiobutton" => "radio",
                    "combobox" => "combo",
                    "listbox" => "list",
                    "button" => "push",
                    "signature" => "signature",
                    k => return Err(format!("addField: unknown type {k}")),
                };
                let view = crate::geom::View::of(self.m, self.m.pages[page]);
                let vr = view.rect_to_view([r[0].min(r[2]), r[1].min(r[3]), r[0].max(r[2]), r[1].max(r[3])]);
                self.writes.push(Write::AddField(json!({ "type": t, "name": nm, "page": page, "rect": vr })));
                self.fields.push(Field { obj: 0, name: nm.clone(), kind: t, widgets: Vec::new() });
                Ok(Hv::Obj("field".into(), nm))
            }
            "removeField" => {
                let nm = Self::as_text(&a(0));
                self.fields.retain(|f| f.name != nm);
                self.writes.push(Write::RemoveField(nm));
                j(Value::Null)
            }
            "getAnnots" | "getAnnot" | "syncAnnotScan" | "bringToFront" | "selectPageNthWord" => j(Value::Null),
            "getPageRotation" => {
                let p = a(0).as_u64().unwrap_or(self.page as u64) as usize;
                j(json!(self.m.pages.get(p).and_then(|&pg| self.m.dict(pg)).and_then(|d| self.m.rnum(d.get("Rotate"))).unwrap_or(0.0)))
            }
            "getPageBox" => {
                let p = a(1).as_u64().unwrap_or(self.page as u64) as usize;
                let b = self.m.pages.get(p).map(|&pg| crate::geom::View::of(self.m, pg).bx).unwrap_or([0.0; 4]);
                j(json!([b[0], b[3], b[2], b[1]]))
            }
            "getPageNumWords" => j(json!(0)),
            "getPageNthWord" => j(json!("")),
            "setPageAction" => {
                let p = a(0).as_u64().unwrap_or(0) as usize;
                let trig = match a(1).as_str().unwrap_or("") {
                    "Open" => "O",
                    "Close" => "C",
                    t => return Err(format!("unknown page trigger {t}")),
                };
                let js = Self::as_text(&a(2));
                crate::js::parse::Parser::program(&js).map_err(|e| format!("setPageAction: {e}"))?;
                self.writes.push(Write::PageScript(p, trig.into(), js));
                j(Value::Null)
            }
            "setAction" => {
                let trig = match a(0).as_str().unwrap_or("") {
                    "WillClose" => "WC",
                    "WillSave" => "WS",
                    "DidSave" => "DS",
                    "WillPrint" => "WP",
                    "DidPrint" => "DP",
                    t => return Err(format!("unknown document trigger {t}")),
                };
                let js = Self::as_text(&a(1));
                crate::js::parse::Parser::program(&js).map_err(|e| format!("setAction: {e}"))?;
                self.writes.push(Write::DocAction(trig.into(), js));
                j(Value::Null)
            }
            "addScript" => {
                let js = Self::as_text(&a(1));
                crate::js::parse::Parser::program(&js).map_err(|e| format!("addScript: {e}"))?;
                self.writes.push(Write::DocScript(Self::as_text(&a(0)), js));
                j(Value::Null)
            }
            m => Err(format!("{m} is not allowed in this document's scripts")),
        }
    }

    /// An answer the person gave to an earlier question, or a question to ask now.
    fn answer(&mut self, question: Value) -> Result<Value, String> {
        if self.quiet {
            return Ok(question.get("default").cloned().unwrap_or(json!(1)));
        }
        let k = self.asked;
        self.asked += 1;
        match self.answers.get(k) {
            Some(a) => Ok(a.clone()),
            None => {
                self.out.ask = Some(question);
                Err(ASK.into())
            }
        }
    }

    fn app_call(&mut self, method: &str, args: &[Value]) -> Result<Hv, String> {
        let a = |i: usize| args.get(i).cloned().unwrap_or(Value::Null);
        let j = |v: Value| Ok(Hv::J(v));
        match method {
            "alert" => {
                let (msg, icon, kind, title) = match a(0) {
                    Value::Object(o) => (
                        o.get("cMsg").map(Self::as_text).unwrap_or_default(),
                        o.get("nIcon").and_then(Value::as_f64).map(|x| x as i64).unwrap_or(0),
                        o.get("nType").and_then(Value::as_f64).map(|x| x as i64).unwrap_or(0),
                        o.get("cTitle").map(Self::as_text).unwrap_or_default(),
                    ),
                    v => (Self::as_text(&v), a(1).as_f64().map_or(0, |x| x as i64), a(2).as_f64().map_or(0, |x| x as i64), Self::as_text(&a(3))),
                };
                let icon = ["error", "warning", "question", "info"].get(icon.clamp(0, 3) as usize).copied().unwrap_or("error");
                if kind <= 0 {
                    if !self.quiet {
                        self.out.alerts.push(json!({ "message": msg, "title": title, "icon": icon }));
                    }
                    return j(json!(1));
                }
                let buttons = ["ok", "okCancel", "yesNo", "yesNoCancel"][kind.clamp(0, 3) as usize];
                let ans = self.answer(json!({ "kind": "alert", "message": msg, "title": title, "icon": icon, "buttons": buttons, "default": if kind >= 2 { 4 } else { 1 } }))?;
                j(ans)
            }
            "response" => {
                let (q, title, def) = match a(0) {
                    Value::Object(o) => (o.get("cQuestion").map(Self::as_text).unwrap_or_default(), o.get("cTitle").map(Self::as_text).unwrap_or_default(), o.get("cDefault").map(Self::as_text).unwrap_or_default()),
                    v => (Self::as_text(&v), Self::as_text(&a(1)), Self::as_text(&a(2))),
                };
                let ans = self.answer(json!({ "kind": "response", "message": q, "title": title, "value": def, "default": def }))?;
                j(ans)
            }
            "beep" | "setTimeOut" | "setInterval" | "clearTimeOut" | "clearInterval" | "focusRect" | "runtimeHighlight" => j(Value::Null),
            "launchURL" | "mailMsg" | "getURL" => {
                let url = match a(0) {
                    Value::Object(o) => o.get("cURL").or_else(|| o.get("cTo")).map(Self::as_text).unwrap_or_default(),
                    v => Self::as_text(&v),
                };
                let url = if method == "mailMsg" && !url.starts_with("mailto:") { format!("mailto:{url}") } else { url };
                if !self.quiet {
                    self.out.url = Some(url);
                }
                j(Value::Null)
            }
            "execMenuItem" => {
                let item = Self::as_text(&a(0));
                if !self.quiet {
                    self.out.named.push(item);
                }
                j(Value::Null)
            }
            "goBack" | "goForward" => {
                if !self.quiet {
                    self.out.named.push(if method == "goBack" { "GoBack".into() } else { "GoForward".into() });
                }
                j(Value::Null)
            }
            "openDoc" | "openFDF" | "newDoc" | "browseForDoc" | "trustedFunction" | "trustPropagatorFunction" | "addMenuItem" | "addToolButton" | "addSubMenu" | "execDialog" | "printDoc" => {
                Err(format!("app.{method} is not allowed in a document's scripts"))
            }
            m => Err(format!("app.{m} is not available")),
        }
    }

    fn af_call(&mut self, method: &str, args: &[Value]) -> Result<Hv, String> {
        let a = |i: usize| args.get(i).cloned().unwrap_or(Value::Null);
        let j = |v: Value| Ok(Hv::J(v));
        match method {
            "shown" => j(json!(crate::formjs::shown(&a(0), &Self::as_text(&a(1))))),
            "accept" => j(crate::formjs::accept(&a(0), &Self::as_text(&a(1))).map_or(Value::Null, |s| json!(s))),
            "typing" => j(json!(crate::formjs::typing(&a(0), &Self::as_text(&a(1))))),
            "reject" => {
                let what = Self::as_text(&a(0));
                let mut r = json!({ "error": what, "field": self.name });
                if what == "range" {
                    r["validate"] = a(1);
                }
                if self.out.rejected.is_none() {
                    self.out.rejected = Some(r);
                }
                j(Value::Null)
            }
            "date" => Ok(crate::formjs::when(&Self::as_text(&a(1)), &Self::as_text(&a(0))).map(|p| Hv::Date(crate::js::make_local(p, self.tz))).unwrap_or(Hv::J(Value::Null))),
            m => Err(format!("{m} is not available")),
        }
    }

    fn util_call(&mut self, method: &str, args: &[Value]) -> Result<Hv, String> {
        let a = |i: usize| args.get(i).cloned().unwrap_or(Value::Null);
        let j = |v: Value| Ok(Hv::J(v));
        match method {
            "printf" => j(json!(printf(&Self::as_text(&a(0)), &args[1.min(args.len())..]))),
            "printx" => j(json!(printx(&Self::as_text(&a(0)), &Self::as_text(&a(1))))),
            "printd" => {
                let Some(ms) = date_ms(&a(1)) else { return j(json!("")) };
                let p = crate::js::local_parts(ms, self.tz);
                let s = match &a(0) {
                    Value::Number(n) => match n.as_i64().unwrap_or(0) {
                        0 => format!("D:{:04}{:02}{:02}{:02}{:02}{:02}", p[0], p[1], p[2], p[3], p[4], p[5]),
                        1 => format!("{:04}.{:02}.{:02} {:02}:{:02}:{:02}", p[0], p[1], p[2], p[3], p[4], p[5]),
                        _ => crate::formjs::print_date(p, "m/d/yy h:MM:ss tt"),
                    },
                    v => crate::formjs::print_date(p, &Self::as_text(v)),
                };
                j(json!(s))
            }
            "scand" => Ok(crate::formjs::when(&Self::as_text(&a(1)), &Self::as_text(&a(0))).map(|p| Hv::Date(crate::js::make_local(p, self.tz))).unwrap_or(Hv::J(Value::Null))),
            "byteToChar" => j(json!(char::from_u32(a(0).as_u64().unwrap_or(0) as u32).map(String::from).unwrap_or_default())),
            "charToByte" => j(json!(Self::as_text(&a(0)).chars().next().map_or(0, |c| c as u32))),
            "crackURL" => {
                let u = Self::as_text(&a(0));
                let (scheme, rest) = u.split_once("://").unwrap_or(("", &u));
                let (host, path) = rest.split_once('/').map_or((rest, String::new()), |(h, p)| (h, format!("/{p}")));
                j(json!({ "cScheme": scheme, "cHost": host, "cPath": path }))
            }
            m => Err(format!("util.{m} is not available")),
        }
    }
}

impl crate::js::Host for Session<'_> {
    fn get(&mut self, kind: &str, key: &str, prop: &str) -> Option<Hv> {
        match kind {
            "doc" => self.doc_get(prop),
            "field" => self.field_get(key, prop),
            "app" => match prop {
                "viewerType" => Some(Hv::J(json!("Exchange-Pro"))),
                "viewerVariation" => Some(Hv::J(json!("Full"))),
                "viewerVersion" | "formsVersion" => Some(Hv::J(json!(11))),
                "platform" => Some(Hv::J(json!(if cfg!(target_os = "macos") { "MAC" } else if cfg!(target_os = "linux") { "UNIX" } else { "WIN" }))),
                "language" => Some(Hv::J(json!("ENU"))),
                "calculate" | "runtimeHighlight" | "focusRect" => Some(Hv::J(json!(true))),
                "numPlugIns" => Some(Hv::J(json!(0))),
                "activeDocs" => Some(Hv::J(json!([]))),
                "fs" | "media" | "thermometer" | "toolbar" => Some(Hv::J(json!({}))),
                "alert" | "response" | "beep" | "launchURL" | "mailMsg" | "getURL" | "execMenuItem" | "goBack" | "goForward" | "setTimeOut" | "setInterval" | "clearTimeOut" | "clearInterval"
                | "openDoc" | "openFDF" | "newDoc" | "browseForDoc" | "trustedFunction" | "trustPropagatorFunction" | "addMenuItem" | "addToolButton" | "addSubMenu" | "execDialog" | "printDoc" => {
                    Some(Hv::Method)
                }
                _ => None,
            },
            "util" => matches!(prop, "printf" | "printx" | "printd" | "scand" | "byteToChar" | "charToByte" | "crackURL").then_some(Hv::Method),
            "console" => matches!(prop, "println" | "show" | "hide" | "clear").then_some(Hv::Method),
            "af" => matches!(prop, "shown" | "accept" | "typing" | "reject" | "date").then_some(Hv::Method),
            _ => None,
        }
    }

    fn set(&mut self, kind: &str, key: &str, prop: &str, v: &Value) -> Result<bool, String> {
        match kind {
            "doc" => self.doc_set(prop, v),
            "field" => self.field_set(key, prop, v),
            _ => Ok(false),
        }
    }

    fn call(&mut self, kind: &str, key: &str, method: &str, args: &[Value]) -> Result<Hv, String> {
        // A field handed back inside a list (getArray) is turned into the field object by the caller.
        match kind {
            "doc" => self.doc_call(method, args),
            "field" => self.field_call(key, method, args),
            "app" => self.app_call(method, args),
            "util" => self.util_call(method, args),
            "af" => self.af_call(method, args),
            "console" => {
                if method == "println" && !self.quiet {
                    self.out.console.push(args.first().map(Self::as_text).unwrap_or_default());
                }
                Ok(Hv::J(Value::Null))
            }
            _ => Err(format!("{method} is not available")),
        }
    }

    fn extra(&mut self, what: &str, v: &Value) -> Value {
        match what {
            "quiet" => {
                let old = self.quiet;
                self.quiet = v.as_bool().unwrap_or(false);
                json!(old)
            }
            "asked" => json!(self.out.ask.is_some()),
            "error" => {
                self.error(v.as_str().unwrap_or(""));
                Value::Null
            }
            "value" => {
                let (n, x) = (v["name"].as_str().unwrap_or("").to_string(), v["value"].clone());
                self.values.insert(n.clone(), x.clone());
                self.writes.push(Write::Value(n, x));
                Value::Null
            }
            "actions" => json!(run_actions(self, v.as_array().map(Vec::as_slice).unwrap_or(&[]))),
            _ => Value::Null,
        }
    }
}

// ───────────────────────── running

/// The event object handed to a script.
pub struct Ev {
    pub name: &'static str,
    pub kind: &'static str,
    pub target: Option<String>,
    pub value: Value,
    pub change: String,
    pub sel: (i64, i64),
    pub will_commit: bool,
    pub source: Option<String>,
}

impl Ev {
    pub fn new(name: &'static str, kind: &'static str) -> Ev {
        Ev { name, kind, target: None, value: json!(""), change: String::new(), sel: (-1, -1), will_commit: false, source: None }
    }
}

/// What a script left in the event.
pub struct After {
    pub rc: bool,
    pub value: Value,
    pub change: String,
}

/// The document's own scripts (the name tree `/JavaScript`), in order.
pub fn document_scripts(m: &Model) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let tree = m.catalog().and_then(|c| c.get("Names")).and_then(|o| m.rdict(o)).and_then(|n| n.get("JavaScript")).and_then(|o| m.rdict(o)).cloned();
    if let Some(t) = tree {
        crate::actions::name_tree(m, &t, 0, &mut |k, v| {
            if let Some(js) = m.rdict(v).and_then(|a| a.get("JS")).and_then(|o| crate::actions::script_text(m, o)) {
                out.push((k, js));
            }
        });
    }
    out
}

/// A script of a field's (or widget's) additional actions.
pub fn trigger_script(m: &Model, obj: u32, key: &str) -> Option<String> {
    let a = m.dict(obj)?.get("AA").and_then(|o| m.rdict(o))?.get(key)?;
    crate::actions::chain(m, Some(a)).iter().find(|d| d.is_type("S", "JavaScript")).and_then(|d| d.get("JS")).and_then(|o| crate::actions::script_text(m, o))
}

impl<'a> Session<'a> {
    /// A fresh interpreter with the document's objects and functions, and the document's scripts run.
    fn interp<'s>(&'s mut self, doc_scripts: bool) -> Interp<'s>
    where
        'a: 's,
    {
        let now = self.now;
        let tz = self.tz;
        let scripts = if doc_scripts { document_scripts(self.m) } else { Vec::new() };
        let loud = !self.quiet;
        let mut it = Interp::new(self);
        it.now = now;
        it.tz = tz;
        let doc = it.host_obj("doc", "");
        it.set_global_this(doc.clone());
        let g = it.global.clone();
        for (k, kind) in [("app", "app"), ("util", "util"), ("console", "console"), ("$af", "af")] {
            let o = it.host_obj(kind, "");
            g.borrow_mut().set_own(k, o);
        }
        for m in ["getField", "getNthFieldName", "resetForm", "print", "submitForm", "calculateNow", "mailDoc", "gotoNamedDest"] {
            let f = it.from_hv(Hv::Method, &doc, m);
            g.borrow_mut().set_own(m, f);
        }
        let global = {
            let map = GLOBAL.lock().map(|g| g.clone()).unwrap_or_default();
            it.from_json(&Value::Object(map))
        };
        g.borrow_mut().set_own("global", global);
        it.run(PRELUDE).expect("the prelude runs");
        // The document's scripts run first, without showing what they would show more than once.
        let before = it.host.extra("quiet", &json!(true));
        for (_, js) in scripts {
            it.resume();
            let _ = it.run(&js);
        }
        it.host.extra("quiet", &json!(before.as_bool().unwrap_or(false) || !loud));
        it
    }
}

/// Keeps `global` for later scripts.
fn keep_global(it: &mut Interp) {
    let g = V::Obj(it.global.clone());
    if let Ok(v) = it.get(&g, "global") {
        if let Ok(Value::Object(mut m)) = it.to_json(&v, 0) {
            m.retain(|_, x| !x.is_null() || true);
            if let Ok(mut store) = GLOBAL.lock() {
                for (k, x) in m {
                    store.insert(k, x);
                }
                while store.len() > 500 {
                    let k = store.keys().next().cloned();
                    if let Some(k) = k {
                        store.remove(&k);
                    }
                }
            }
        }
    }
}

/// Runs one script with an event; `None` when it failed (the reason is in the outcome).
fn run_event(it: &mut Interp, js: &str, ev: &Ev) -> Option<After> {
    // A question waits for the person: nothing more runs until it is answered.
    if it.host.extra("asked", &Value::Null).as_bool().unwrap_or(false) {
        return None;
    }
    it.resume();
    let e = it.plain();
    let set = |k: &str, v: V| e.borrow_mut().set_own(k, v);
    set("name", V::str(ev.name));
    set("type", V::str(ev.kind));
    set("rc", V::Bool(true));
    let value = it.from_json(&ev.value);
    set("value", value);
    set("change", V::str(&ev.change));
    set("changeEx", V::str(&ev.change));
    set("selStart", V::Num(ev.sel.0 as f64));
    set("selEnd", V::Num(ev.sel.1 as f64));
    set("willCommit", V::Bool(ev.will_commit));
    set("commitKey", V::Num(if ev.will_commit { 2.0 } else { 0.0 }));
    set("modifier", V::Bool(false));
    set("shift", V::Bool(false));
    set("keyDown", V::Bool(!ev.will_commit));
    set("fieldFull", V::Bool(false));
    let target = match &ev.target {
        Some(t) => it.host_obj("field", t),
        None => it.host_obj("doc", ""),
    };
    set("target", target.clone());
    set("targetName", ev.target.as_deref().map_or(V::Undef, V::str));
    if let Some(s) = &ev.source {
        let src = it.host_obj("field", s);
        set("source", src);
    }
    let ev_obj = V::Obj(e.clone());
    it.global.borrow_mut().set_own("event", ev_obj.clone());
    // In every event script `this` is the document; the field is `event.target`.
    let doc = it.host_obj("doc", "");
    let r = it.run_with_this(js, doc);
    let get = |it: &mut Interp, k: &str| it.get(&ev_obj, k).unwrap_or(V::Undef);
    let rc = get(it, "rc");
    let rc = !matches!(rc, V::Bool(false));
    let value = get(it, "value");
    let value = it.to_json(&value, 0).unwrap_or(Value::Null);
    let change = get(it, "change");
    let change = it.to_str(&change).map(|s| s.to_string()).unwrap_or_default();
    match r {
        Ok(_) => Some(After { rc, value, change }),
        Err(e) => {
            it.host.extra("error", &json!(e));
            None
        }
    }
}

/// The value a script left, as the field stores it (numbers written as numbers are).
fn stored(v: &Value) -> String {
    match v {
        Value::Number(n) => {
            let x = n.as_f64().unwrap_or(0.0);
            // Sums of decimal fractions without the last digits of noise.
            crate::js::num_str((x * 1e9).round() / 1e9)
        }
        Value::Null => String::new(),
        v => Session::as_text(v),
    }
}

impl Session<'_> {
    fn json(&mut self) -> Value {
        let o = std::mem::take(&mut self.out);
        let mut v = json!({ "op": "script", "alerts": o.alerts, "console": o.console, "errors": o.errors });
        let put = |v: &mut Value, k: &str, x: Option<Value>| {
            if let Some(x) = x {
                v[k] = x;
            }
        };
        put(&mut v, "rejected", o.rejected);
        put(&mut v, "go", o.go.map(|g| json!(g)));
        put(&mut v, "url", o.url.map(|u| json!(u)));
        put(&mut v, "submit", o.submit);
        put(&mut v, "focus", o.focus.map(|f| json!(f)));
        put(&mut v, "file", o.file);
        put(&mut v, "ask", o.ask);
        if o.print {
            v["print"] = json!(true);
        }
        if !o.named.is_empty() {
            v["named"] = json!(o.named);
        }
        v
    }
}

/// Applies what scripts changed; whether anything did.
fn apply(m: &mut Model, writes: Vec<Write>) -> Result<bool, String> {
    let any = !writes.is_empty();
    BUSY.with(|b| b.set(b.get() + 1));
    let r = (|| -> Result<(), String> {
        let mut values = Map::new();
        let flush = |m: &mut Model, values: &mut Map<String, Value>| -> Result<(), String> {
            if values.is_empty() {
                return Ok(());
            }
            forms::set_fields(m, &json!({ "values": std::mem::take(values) }))
        };
        for w in writes {
            if !matches!(w, Write::Value(..)) {
                flush(m, &mut values)?;
            }
            match w {
                Write::Value(n, v) => {
                    values.insert(n, v);
                }
                Write::Props(n, mut p) => {
                    if forms::find(m, &n).is_none() {
                        continue;
                    }
                    p["name"] = json!(n);
                    forms::update_field(m, &p)?;
                }
                Write::Reset(names) => forms::reset_fields(m, &json!({ "names": names }))?,
                Write::FieldScript(n, trig, js) => {
                    let Some(f) = forms::find(m, &n) else { continue };
                    let on_widget = matches!(trig.as_str(), "U" | "D" | "E" | "X" | "Fo" | "Bl");
                    let targets: Vec<u32> = if on_widget { f.widgets.clone() } else { vec![f.obj] };
                    for t in targets {
                        if trig == "U" {
                            if let Some(d) = m.dict_mut(t) {
                                d.set("A", Dict::new().with("Type", name("Action")).with("S", name("JavaScript")).with("JS", text(&js)));
                            }
                        } else {
                            set_aa(m, t, &trig, Some(&js));
                        }
                    }
                    if trig == "C" {
                        crate::formprops::order(m, f.obj, true);
                    }
                }
                Write::PageScript(p, trig, js) => {
                    if let Some(&pg) = m.pages.get(p) {
                        set_aa(m, pg, &trig, Some(&js));
                    }
                }
                Write::DocAction(trig, js) => {
                    let root = m.root;
                    set_aa(m, root, &trig, Some(&js));
                }
                Write::DocScript(n, js) => {
                    let mut list = document_scripts(m);
                    match list.iter_mut().find(|x| x.0 == n) {
                        Some(x) => x.1 = js,
                        None => list.push((n, js)),
                    }
                    set_document_scripts(m, &list);
                }
                Write::AddField(v) => {
                    forms::add_field(m, &v)?;
                }
                Write::RemoveField(n) => {
                    if forms::find(m, &n).is_some() {
                        forms::remove_field(m, &json!({ "name": n }))?;
                    }
                }
            }
        }
        flush(m, &mut values)
    })();
    BUSY.with(|b| b.set(b.get() - 1));
    r.map(|_| any)
}

/// Sets (or with `None` takes away) one script of an object's additional actions.
pub fn set_aa(m: &mut Model, obj: u32, trig: &str, js: Option<&str>) {
    let mut aa = m.dict(obj).and_then(|d| d.get("AA")).and_then(|o| m.rdict(o)).cloned().unwrap_or_default();
    match js {
        Some(js) if !js.trim().is_empty() => aa.set(trig, Dict::new().with("Type", name("Action")).with("S", name("JavaScript")).with("JS", text(js))),
        _ => {
            aa.remove(trig);
        }
    }
    if let Some(d) = m.dict_mut(obj) {
        if aa.0.is_empty() {
            d.remove("AA");
        } else {
            d.set("AA", aa);
        }
    }
}

/// Puts an action (JSON, see [`crate::actions`]) under one trigger of an object's additional actions.
pub fn set_aa_action(m: &mut Model, obj: u32, trig: &str, action: &Value) -> Result<(), String> {
    let a = crate::actions::write(m, action)?;
    let mut aa = m.dict(obj).and_then(|d| d.get("AA")).and_then(|o| m.rdict(o)).cloned().unwrap_or_default();
    match a {
        Some(a) => aa.set(trig, a),
        None => {
            aa.remove(trig);
        }
    }
    if let Some(d) = m.dict_mut(obj) {
        if aa.0.is_empty() {
            d.remove("AA");
        } else {
            d.set("AA", aa);
        }
    }
    Ok(())
}

/// The document's own scripts written anew (a flat name tree, sorted by name as the tree needs).
pub fn set_document_scripts(m: &mut Model, list: &[(String, String)]) {
    let mut list: Vec<&(String, String)> = list.iter().filter(|x| !x.1.trim().is_empty()).collect();
    list.sort_by(|a, b| a.0.as_bytes().cmp(b.0.as_bytes()));
    let mut names = Vec::new();
    for (n, js) in list {
        let a = m.add(Dict::new().with("Type", name("Action")).with("S", name("JavaScript")).with("JS", text(js)));
        names.push(text(n));
        names.push(Obj::Ref(a));
    }
    let root = m.root;
    let mut nd = m.catalog().and_then(|c| c.get("Names")).and_then(|o| m.rdict(o)).cloned().unwrap_or_default();
    if names.is_empty() {
        nd.remove("JavaScript");
    } else {
        nd.set("JavaScript", Dict::new().with("Names", Obj::Array(names)));
    }
    if let Some(c) = m.dict_mut(root) {
        if nd.0.is_empty() {
            c.remove("Names");
        } else {
            c.set("Names", nd);
        }
    }
}

/// Runs the actions of a chain (scripts, showing and hiding fields, resets); the others become requests.
fn run_actions(s: &mut Session, list: &[Value]) -> Vec<String> {
    let mut scripts = Vec::new();
    for v in list {
        if let (Some(js), false) = (v["script"].as_str(), s.quiet) {
            scripts.push(js.to_string());
            continue;
        }
        match v["kind"].as_str().unwrap_or("") {
            "hide" => {
                let hide = v["hide"].as_bool().unwrap_or(true);
                for n in v["fields"].as_array().cloned().unwrap_or_default() {
                    let n = n.as_str().unwrap_or("").to_string();
                    let fam: Vec<String> = s.family(&n).iter().map(|f| f.name.clone()).collect();
                    for k in fam {
                        s.set_props(&k, json!({ "visibility": if hide { "hidden" } else { "visible" } }));
                    }
                }
            }
            "reset" => {
                let listed: Vec<String> = v["fields"].as_array().map(|l| l.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default();
                let names = if listed.is_empty() {
                    None
                } else if v["except"].as_bool().unwrap_or(false) {
                    Some(s.fields.iter().map(|f| f.name.clone()).filter(|n| !listed.contains(n)).collect())
                } else {
                    Some(listed)
                };
                s.writes.push(Write::Reset(names));
            }
            "page" | "dest" => {
                if let Some(p) = v["page"].as_u64() {
                    s.out.go = Some(p as usize);
                }
            }
            "next" => s.out.go = Some((s.page + 1).min(s.m.pages.len().saturating_sub(1))),
            "prev" => s.out.go = Some(s.page.saturating_sub(1)),
            "first" => s.out.go = Some(0),
            "last" => s.out.go = Some(s.m.pages.len().saturating_sub(1)),
            "print" => s.out.print = true,
            "named" => s.out.named.push(v["name"].as_str().unwrap_or("").to_string()),
            "url" => s.out.url = Some(v["url"].as_str().unwrap_or("").to_string()),
            "submit" => s.out.submit = Some(v.clone()),
            "file" | "launch" => s.out.file = Some(v.clone()),
            _ => {}
        }
    }
    scripts
}

/// The actions of a chain as JSON, one after the other.
fn chain_json(m: &Model, a: Option<&Obj>) -> Vec<Value> {
    crate::actions::chain(m, a).iter().map(|d| crate::actions::one(m, d)).collect()
}

impl Session<'_> {
    fn error(&mut self, e: &str) {
        if e.is_empty() || e.contains(ASK) || self.out.ask.is_some() {
            return;
        }
        if !self.quiet {
            self.out.errors.push(e.to_string());
        }
    }
}

/// Runs an event (see `pdf.scriptEvent` in API.md) on the document; its outcome as JSON. The document
/// is changed only when no question is left to ask.
pub fn event(m: &mut Model, v: &Value) -> Result<Value, String> {
    let kind = v.get("kind").and_then(|k| k.as_str()).ok_or("kind missing")?;
    let field_name = v.get("field").and_then(|k| k.as_str()).unwrap_or("").to_string();
    let snapshot: &Model = m;
    let mut s = Session::new(snapshot, v);
    let f = forms::find(snapshot, &field_name);
    let mut result = json!({});
    {
        let mut it = s.interp(true);
        match kind {
            "keystroke" | "commit" => {
                let f = f.clone().ok_or_else(|| format!("no field {field_name}"))?;
                let value = v.get("value").cloned().unwrap_or(json!(""));
                let commit = kind == "commit";
                let mut ev = Ev::new("Keystroke", "Field");
                ev.target = Some(f.name.clone());
                ev.value = value.clone();
                ev.will_commit = commit;
                ev.change = v.get("change").and_then(|x| x.as_str()).unwrap_or("").to_string();
                ev.sel = (v.get("selStart").and_then(|x| x.as_i64()).unwrap_or(-1), v.get("selEnd").and_then(|x| x.as_i64()).unwrap_or(-1));
                let mut rc = true;
                let mut now = value;
                if let Some(js) = trigger_script(snapshot, f.obj, "K") {
                    match run_event(&mut it, &js, &ev) {
                        Some(a) => {
                            rc = a.rc;
                            if commit {
                                now = a.value;
                            } else {
                                result["change"] = json!(a.change);
                            }
                        }
                        None => rc = true,
                    }
                }
                if commit && rc {
                    if let Some(js) = trigger_script(snapshot, f.obj, "V") {
                        let mut ev = Ev::new("Validate", "Field");
                        ev.target = Some(f.name.clone());
                        ev.value = now.clone();
                        if let Some(a) = run_event(&mut it, &js, &ev) {
                            rc = a.rc;
                            now = a.value;
                        }
                    }
                }
                result["rc"] = json!(rc);
                result["value"] = json!(if f.kind == "list" && now.is_array() { now.clone() } else { json!(stored(&now)) });
                if commit && rc {
                    let val = result["value"].clone();
                    it.host.extra("value", &json!({ "name": f.name, "value": val }));
                }
            }
            "mouse" => {
                let f = f.clone().ok_or_else(|| format!("no field {field_name}"))?;
                let trig = v.get("trigger").and_then(|x| x.as_str()).unwrap_or("U");
                let w = v.get("widget").and_then(|x| x.as_str()).and_then(|w| w.parse::<u32>().ok()).filter(|w| f.widgets.contains(w)).or(f.widgets.first().copied()).unwrap_or(f.obj);
                let name: &'static str = match trig {
                    "D" => "Mouse Down",
                    "E" => "Mouse Enter",
                    "X" => "Mouse Exit",
                    "Fo" => "Focus",
                    "Bl" => "Blur",
                    _ => "Mouse Up",
                };
                let mut chain: Vec<Value> = Vec::new();
                for obj in [w, f.obj] {
                    if let Some(a) = snapshot.dict(obj).and_then(|d| d.get("AA")).and_then(|o| snapshot.rdict(o)).and_then(|aa| aa.get(trig)) {
                        chain = chain_json(snapshot, Some(a));
                        break;
                    }
                }
                if trig == "U" {
                    for obj in [w, f.obj] {
                        if let Some(a) = snapshot.dict(obj).and_then(|d| d.get("A")) {
                            chain.extend(chain_json(snapshot, Some(a)));
                            break;
                        }
                    }
                }
                let scripts: Vec<String> = serde_json::from_value(it.host.extra("actions", &json!(chain))).unwrap_or_default();
                let mut ev = Ev::new(name, "Field");
                ev.target = Some(f.name.clone());
                ev.value = forms::value_json(snapshot, &f, "V");
                for js in scripts {
                    run_event(&mut it, &js, &ev);
                }
            }
            "open" | "pageOpen" | "pageClose" | "doc" | "console" => {
                let page = v.get("page").and_then(|p| p.as_u64()).unwrap_or(0) as usize;
                let mut chain = Vec::new();
                let (name, ty): (&'static str, &'static str) = match kind {
                    "open" => {
                        // The document's scripts once more, now with what they show.
                        for (_, js) in document_scripts(snapshot) {
                            let ev = Ev::new("Init", "Doc");
                            run_event(&mut it, &js, &ev);
                        }
                        if let Some(a) = snapshot.catalog().and_then(|c| c.get("OpenAction")) {
                            if snapshot.rdict(a).is_some() {
                                chain = chain_json(snapshot, Some(a));
                            }
                        }
                        ("Open", "Doc")
                    }
                    "pageOpen" | "pageClose" => {
                        let key = if kind == "pageOpen" { "O" } else { "C" };
                        if let Some(a) = snapshot.pages.get(page).and_then(|&p| snapshot.dict(p)).and_then(|d| d.get("AA")).and_then(|o| snapshot.rdict(o)).and_then(|aa| aa.get(key)) {
                            chain = chain_json(snapshot, Some(a));
                        }
                        (if kind == "pageOpen" { "Open" } else { "Close" }, "Page")
                    }
                    "doc" => {
                        let trig = v.get("trigger").and_then(|x| x.as_str()).unwrap_or("WC");
                        if let Some(a) = snapshot.catalog().and_then(|c| c.get("AA")).and_then(|o| snapshot.rdict(o)).and_then(|aa| aa.get(trig)) {
                            chain = chain_json(snapshot, Some(a));
                        }
                        (
                            match trig {
                                "WS" => "WillSave",
                                "DS" => "DidSave",
                                "WP" => "WillPrint",
                                "DP" => "DidPrint",
                                _ => "WillClose",
                            },
                            "Doc",
                        )
                    }
                    _ => ("Exec", "Console"),
                };
                let mut scripts: Vec<String> = serde_json::from_value(it.host.extra("actions", &json!(chain))).unwrap_or_default();
                if kind == "console" {
                    scripts = vec![v.get("script").and_then(|x| x.as_str()).unwrap_or("").to_string()];
                }
                let ev = Ev::new(name, ty);
                for js in scripts {
                    if kind == "console" {
                        let doc = it.host_obj("doc", "");
                        match it.run_with_this(&js, doc) {
                            Ok(r) => {
                                let shown = it.to_str(&r).map(|s| s.to_string()).unwrap_or_default();
                                result["result"] = json!(shown);
                            }
                            Err(e) => {
                                it.host.extra("error", &json!(e));
                            }
                        }
                    } else {
                        run_event(&mut it, &js, &ev);
                    }
                }
            }
            k => return Err(format!("unknown event: {k}")),
        }
        keep_global(&mut it);
    }
    let mut out = s.json();
    for (k, x) in result.as_object().cloned().unwrap_or_default() {
        out[k] = x;
    }
    if out.get("ask").is_some() || kind == "keystroke" {
        return Ok(out);
    }
    let writes = std::mem::take(&mut s.writes);
    drop(s);
    out["changed"] = json!(apply(m, writes)?);
    Ok(out)
}

/// A calculation script's result for a field (`None`: it kept its value, or failed); what the
/// script did to other fields is applied to the document too.
pub fn calculate(m: &mut Model, f: &Field, js: &str) -> Option<String> {
    if BUSY.with(|b| b.get()) > 2 {
        return None;
    }
    let (value, writes) = {
        let snapshot: &Model = m;
        let mut s = Session::new(snapshot, &Value::Null);
        s.quiet = true;
        let r = {
            let mut it = s.interp(true);
            let mut ev = Ev::new("Calculate", "Field");
            ev.target = Some(f.name.clone());
            ev.value = forms::value_json(snapshot, f, "V");
            let r = run_event(&mut it, js, &ev);
            keep_global(&mut it);
            r
        };
        // The field's own value is the event's; what the script set on others stays.
        let own = f.name.clone();
        let writes: Vec<Write> = std::mem::take(&mut s.writes).into_iter().filter(|w| !matches!(w, Write::Value(n, _) if *n == own)).collect();
        (r.filter(|a| a.rc).map(|a| stored(&a.value)), writes)
    };
    if !writes.is_empty() {
        let _ = apply(m, writes);
    }
    value
}

/// The text a format script shows for a value (`None` when it failed).
pub fn format(m: &Model, f: &Field, js: &str, value: &str) -> Option<String> {
    if BUSY.with(|b| b.get()) > 3 {
        return None;
    }
    BUSY.with(|b| b.set(b.get() + 1));
    let mut s = Session::new(m, &Value::Null);
    s.quiet = true;
    let r = {
        let mut it = s.interp(true);
        let mut ev = Ev::new("Format", "Field");
        ev.target = Some(f.name.clone());
        ev.value = json!(value);
        run_event(&mut it, js, &ev)
    };
    BUSY.with(|b| b.set(b.get() - 1));
    r.map(|a| stored(&a.value))
}

/// `pdf.scripts`: the document's own scripts, what it does on opening and on its other triggers, the
/// pages with actions, and how many fields have scripts.
pub fn summary(m: &Model) -> Value {
    let cat = m.catalog();
    let aa = cat.and_then(|c| c.get("AA")).and_then(|o| m.rdict(o));
    let mut actions = json!({});
    for k in ["WC", "WS", "DS", "WP", "DP"] {
        actions[k] = json!(aa.and_then(|a| a.get(k)).and_then(|o| m.rdict(o)).and_then(|d| d.get("JS")).and_then(|o| crate::actions::script_text(m, o)).unwrap_or_default());
    }
    let open = cat.and_then(|c| c.get("OpenAction")).filter(|o| m.rdict(o).is_some());
    let pages: Vec<Value> = m
        .pages
        .iter()
        .enumerate()
        .filter_map(|(i, &p)| {
            let aa = m.dict(p)?.get("AA").and_then(|o| m.rdict(o))?;
            let (o, c) = (crate::actions::read(m, aa.get("O")), crate::actions::read(m, aa.get("C")));
            (!o.is_null() || !c.is_null()).then(|| json!({ "page": i, "open": o, "close": c }))
        })
        .collect();
    let fields = forms::fields(m)
        .iter()
        .filter(|f| {
            std::iter::once(f.obj).chain(f.widgets.iter().copied()).any(|o| m.dict(o).is_some_and(|d| d.contains("AA") || (f.kind == "push" && d.contains("A"))))
        })
        .count();
    json!({
        "document": document_scripts(m).into_iter().map(|(n, s)| json!({ "name": n, "script": s })).collect::<Vec<_>>(),
        "open": crate::actions::read(m, open),
        "actions": actions,
        "pages": pages,
        "fields": fields,
    })
}

/// `setScripts { document?: [{ name, script }], open?: action | null, actions?: { WC|WS|DS|WP|DP: script } }`.
pub fn set_scripts(m: &mut Model, v: &Value) -> Result<(), String> {
    if let Some(list) = v.get("document").and_then(|d| d.as_array()) {
        let mut out = Vec::new();
        for (i, x) in list.iter().enumerate() {
            let n = x.get("name").and_then(|n| n.as_str()).map(str::trim).filter(|n| !n.is_empty()).map(String::from).unwrap_or_else(|| format!("Script{}", i + 1));
            let js = x.get("script").and_then(|n| n.as_str()).unwrap_or("").to_string();
            crate::js::parse::Parser::program(&js).map_err(|e| format!("{n}: {e}"))?;
            if out.iter().any(|(k, _): &(String, String)| *k == n) {
                return Err(format!("two scripts are named {n}"));
            }
            out.push((n, js));
        }
        set_document_scripts(m, &out);
    }
    if let Some(o) = v.get("open") {
        let a = if o.is_null() { None } else { crate::actions::write(m, o)? };
        let root = m.root;
        if let Some(c) = m.dict_mut(root) {
            match a {
                Some(a) => c.set("OpenAction", a),
                None => {
                    // An opening that goes to a page and view is kept; only actions are taken away.
                    if c.get("OpenAction").is_some_and(|x| !matches!(x, Obj::Array(_))) {
                        c.remove("OpenAction");
                    }
                }
            }
        }
    }
    if let Some(a) = v.get("actions").and_then(|x| x.as_object()) {
        let root = m.root;
        for (k, js) in a {
            if !matches!(k.as_str(), "WC" | "WS" | "DS" | "WP" | "DP") {
                return Err(format!("unknown document trigger {k}"));
            }
            let js = js.as_str().unwrap_or("");
            crate::js::parse::Parser::program(js).map_err(|e| format!("{k}: {e}"))?;
            set_aa(m, root, k, Some(js));
        }
    }
    Ok(())
}

/// `setPageActions { page, open?: action | null, close?: action | null }`.
pub fn set_page_actions(m: &mut Model, v: &Value) -> Result<(), String> {
    let pi = v.get("page").and_then(|p| p.as_u64()).ok_or("page missing")? as usize;
    let page = *m.pages.get(pi).ok_or("page out of range")?;
    for (k, key) in [("open", "O"), ("close", "C")] {
        if let Some(a) = v.get(k) {
            let none = json!({ "kind": "none" });
            set_aa_action(m, page, key, if a.is_null() { &none } else { a })?;
        }
    }
    Ok(())
}

/// The methods of this part; `None` for others.
pub fn call(method: &str, args: &Value) -> Option<Result<Value, String>> {
    use crate::api::with_doc;
    Some(match method {
        "pdf.scripts" => with_doc(args, |_, d| Ok(summary(&d.model))),
        "pdf.destinations" => with_doc(args, |_, d| Ok(json!(crate::actions::destinations(&d.model)))),
        // Events that are no edit of the person's (opening the document or a page, a key typed): the
        // document changes without a step to undo.
        "pdf.scriptEvent" => with_doc(args, |_, d| {
            let mut m = (*d.model).clone();
            let out = event(&mut m, args)?;
            if out["changed"].as_bool().unwrap_or(false) {
                crate::api::adopt_model(d, m);
            }
            Ok(out)
        }),
        _ => return None,
    })
}

/// The operations of this part (`pdf.edit`); `None` for others.
pub fn op(m: &mut Model, kind: &str, op: &Value) -> Option<Result<(), String>> {
    Some(match kind {
        "fieldEvent" => event(m, op).map(|out| m.notes.push(out)),
        "setScripts" => set_scripts(m, op),
        "setPageActions" => set_page_actions(m, op),
        "setFieldAction" => set_field_action(m, op),
        _ => return None,
    })
}

/// `setFieldAction { name, trigger?: U|D|E|X|Fo|Bl|PO|PC|PV|PI, action }`: what a field's widgets do.
fn set_field_action(m: &mut Model, op: &Value) -> Result<(), String> {
    let nm = op.get("name").and_then(|x| x.as_str()).ok_or("name missing")?;
    let f = forms::find(m, nm).ok_or_else(|| format!("no field {nm}"))?;
    let trig = op.get("trigger").and_then(|x| x.as_str()).unwrap_or("U");
    if !["U", "D", "E", "X", "Fo", "Bl", "PO", "PC", "PV", "PI"].contains(&trig) {
        return Err(format!("unknown trigger {trig}"));
    }
    let action = op.get("action").cloned().unwrap_or(json!({ "kind": "none" }));
    for w in f.widgets.clone() {
        if trig == "U" {
            let a = crate::actions::write(m, &action)?;
            let mut aa = m.dict(w).and_then(|d| d.get("AA")).and_then(|o| m.rdict(o)).cloned();
            if let Some(x) = &mut aa {
                x.remove("U");
            }
            if let Some(d) = m.dict_mut(w) {
                match a {
                    Some(a) => d.set("A", a),
                    None => {
                        d.remove("A");
                    }
                }
                if let Some(x) = aa {
                    if x.0.is_empty() {
                        d.remove("AA");
                    } else {
                        d.set("AA", x);
                    }
                }
            }
        } else {
            set_aa_action(m, w, trig, &action)?;
        }
    }
    Ok(())
}


#[cfg(test)]
mod tests;
