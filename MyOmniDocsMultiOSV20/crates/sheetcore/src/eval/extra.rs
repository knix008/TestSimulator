//! The rest of the worksheet functions of both standard formats: reading pivot tables, East Asian and Thai texts,
//! euro conversion, functions only the OpenFormula standard has, and the ones that need something outside the
//! workbook (services, files, quotes, cubes).
//!
//! A formula never reaches outside by itself. It notes what it wants in `WANT`; the page asks the user, fetches, and
//! gives the answer back through `sheet.outsideData`. Until then the cell keeps the value it last had.

use super::{arity, to_num, to_str, Arr, Ctx, NumOpts, V};
use crate::addr::Rect;
use crate::cjknum::{self, Lang};
use crate::dates;
use crate::formula::Expr;
use crate::tri;
use crate::value::{ErrKind, Value};
use std::cell::Cell;
use std::collections::{BTreeSet, HashMap};
use std::sync::{LazyLock, Mutex};

pub const NAMES: &[&str] = &[
    "B", "CEILING.XCL", "CHISQDIST", "CHISQINV", "COLOR", "CUBEKPIMEMBER", "CUBEMEMBER", "CUBEMEMBERPROPERTY", "CUBERANKEDMEMBER", "CUBESET",
    "CUBESETCOUNT", "CUBEVALUE", "CURRENT", "DATESTRING", "DAYSINMONTH", "DAYSINYEAR", "DDE", "DETECTLANGUAGE", "EASTERSUNDAY", "ECMA.CEILING",
    "ERRORTYPE", "EUROCONVERT", "FLOOR.XCL", "FORMULA", "FOURIER", "GETPIVOTDATA", "IMPORTCSV", "IMPORTTEXT", "ISLEAPYEAR", "ISTHAIDIGIT", "JIS",
    "LEGACY.CHIDIST", "LEGACY.CHIINV", "LEGACY.CHITEST", "LEGACY.FDIST", "LEGACY.FINV", "LEGACY.NORMSDIST", "LEGACY.NORMSINV", "LEGACY.TDIST",
    "MONTHS", "MULTIPLE.OPERATIONS", "NUMBERSTRING", "OPT_BARRIER", "OPT_PROB_HIT", "OPT_PROB_INMONEY", "OPT_TOUCH", "PHONETIC", "RAND.NV",
    "RANDBETWEEN.NV", "RAWSUBTRACT", "REGEX", "ROT13", "ROUNDBAHTDOWN", "ROUNDBAHTUP", "ROUNDSIG", "RTD", "SKEWP", "STOCKHISTORY", "STYLE",
    "THAIDAYOFWEEK", "THAIDIGIT", "THAIMONTHOFYEAR", "THAINUMSOUND", "THAINUMSTRING", "THAISTRINGLENGTH", "THAIYEAR", "TRANSLATE", "USDOLLAR",
    "WEEKNUM_OOO", "WEEKS", "WEEKSINYEAR", "WON", "YEARS", "YEN",
];

/// Names that are everyday words: written alone they are no functions (`=color` is an unknown name).
pub const PLAIN_WORDS: &[&str] = &["B", "COLOR", "CURRENT", "FORMULA", "STYLE", "WEEKS", "MONTHS", "YEARS", "WON", "YEN", "DDE", "REGEX"];

/// Functions there is nobody to ask for: they keep the value the file has.
const UNANSWERED: &[&str] =
    &["CUBEKPIMEMBER", "CUBEMEMBER", "CUBEMEMBERPROPERTY", "CUBERANKEDMEMBER", "CUBESET", "CUBESETCOUNT", "CUBEVALUE", "RTD", "DDE"];

/// Answers by (kind, what was asked); Err: it was asked and there is none.
type Answers = HashMap<(String, String), Result<String, ErrKind>>;
static GOT: LazyLock<Mutex<Answers>> = LazyLock::new(|| Mutex::new(HashMap::new()));
static WANT: LazyLock<Mutex<BTreeSet<(String, String)>>> = LazyLock::new(|| Mutex::new(BTreeSet::new()));

thread_local! {
    /// The formula being worked out lacks an answer.
    static MISSING: Cell<bool> = const { Cell::new(false) };
}

/// What formulas have asked for and not got yet.
pub fn wants() -> Vec<(String, String)> {
    WANT.lock().map(|w| w.iter().cloned().collect()).unwrap_or_default()
}

pub fn answer(kind: &str, key: &str, text: Result<String, ErrKind>) {
    if let Ok(mut w) = WANT.lock() {
        w.remove(&(kind.to_string(), key.to_string()));
    }
    if let Ok(mut g) = GOT.lock() {
        g.insert((kind.to_string(), key.to_string()), text);
    }
}

/// Forgets the answers, so that the next calculation asks again.
pub fn forget() {
    if let Ok(mut g) = GOT.lock() {
        g.clear();
    }
}

/// The answer to a question, noting the question when there is none.
pub(super) fn ask(kind: &str, key: &str) -> Result<String, ErrKind> {
    let k = (kind.to_string(), key.to_string());
    if let Some(a) = GOT.lock().ok().and_then(|g| g.get(&k).cloned()) {
        return a;
    }
    if let Ok(mut w) = WANT.lock() {
        w.insert(k);
    }
    MISSING.set(true);
    Err(ErrKind::Value)
}

/// Starts a formula.
pub(super) fn begin() {
    MISSING.set(false);
}

/// The value the formula's own cell has (from the file or from before), when the formula lacks an answer now.
pub(super) fn kept(ctx: &Ctx, e: &Expr) -> Option<V> {
    if !MISSING.get() {
        return None;
    }
    let cell = ctx.doc.sheets.get(ctx.sheet)?.get(ctx.row, ctx.col)?;
    if !std::ptr::eq(cell.formula.as_deref()?, e) {
        return None;
    }
    if matches!(cell.value, Value::Empty | Value::Err(_)) {
        return None;
    }
    Some(match cell.spill_size {
        Some((h, w)) if h * w > 1 => {
            V::arr(ctx.ref_arr(&super::Ref { sheet: ctx.sheet, rect: Rect::new(ctx.row, ctx.col, ctx.row + h - 1, ctx.col + w - 1) }))
        }
        _ => V::from_value(&cell.value),
    })
}

/// Notes that the formula reads a workbook nothing was read of.
pub fn unread() {
    MISSING.set(true);
}

type R<T> = Result<T, ErrKind>;

fn texted(ctx: &Ctx, args: &[Expr], f: &dyn Fn(&[V]) -> R<String>) -> V {
    ctx.lift_args(args, &|v| match v.iter().find_map(|x| x.err()) {
        Some(e) => V::Err(e),
        None => f(v).map_or_else(V::Err, V::Str),
    })
}

fn numbered(ctx: &Ctx, args: &[Expr], f: &dyn Fn(&[f64]) -> R<f64>) -> V {
    ctx.lift_args(args, &|v| {
        let mut n = Vec::with_capacity(v.len());
        for x in v {
            match to_num(x) {
                Ok(x) => n.push(x),
                Err(e) => return V::Err(e),
            }
        }
        V::from_result(f(&n))
    })
}

pub fn call(ctx: &Ctx, name: &str, args: &[Expr]) -> Option<V> {
    if !NAMES.contains(&name) {
        return None;
    }
    // The same functions under the names OpenFormula files have for them.
    let same = match name {
        "B" => Some("BINOM.DIST.RANGE"),
        "LEGACY.CHIDIST" => Some("CHIDIST"),
        "LEGACY.CHIINV" => Some("CHIINV"),
        "LEGACY.CHITEST" => Some("CHITEST"),
        "LEGACY.FDIST" => Some("FDIST"),
        "LEGACY.FINV" => Some("FINV"),
        "LEGACY.NORMSDIST" => Some("NORMSDIST"),
        "LEGACY.NORMSINV" => Some("NORMSINV"),
        "LEGACY.TDIST" => Some("TDIST"),
        "ERRORTYPE" => Some("ERROR.TYPE"),
        "FORMULA" => Some("FORMULATEXT"),
        "SKEWP" => Some("SKEW.P"),
        "JIS" => Some("DBCS"),
        "USDOLLAR" => Some("DOLLAR"),
        "CEILING.XCL" => Some("CEILING"),
        "FLOOR.XCL" => Some("FLOOR"),
        "ECMA.CEILING" => Some("ISO.CEILING"),
        "RAND.NV" => Some("RAND"),
        "RANDBETWEEN.NV" => Some("RANDBETWEEN"),
        "CHISQINV" => Some("CHISQ.INV"),
        _ => None,
    };
    if let Some(n) = same {
        return Some(super::call(ctx, n, args));
    }
    let (min, max) = match name {
        "CURRENT" => (0, 0),
        "GETPIVOTDATA" => (2, 255),
        "IMPORTTEXT" => (1, 7),
        "IMPORTCSV" => (1, 5),
        "STOCKHISTORY" => (2, 11),
        "CUBESET" | "CUBEVALUE" | "CUBEMEMBER" | "CUBERANKEDMEMBER" | "CUBEMEMBERPROPERTY" | "CUBEKPIMEMBER" | "RTD" | "DDE" | "CUBESETCOUNT" | "OPT_BARRIER"
        | "OPT_TOUCH" | "OPT_PROB_HIT" | "OPT_PROB_INMONEY" | "RAWSUBTRACT" => (1, 255),
        "NUMBERSTRING" | "ROUNDSIG" => (2, 2),
        "STYLE" => (1, 3),
        "WON" | "YEN" | "WEEKNUM_OOO" => (1, 2),
        "EUROCONVERT" => (3, 5),
        "TRANSLATE" => (1, 3),
        "REGEX" => (2, 4),
        "CHISQDIST" => (2, 3),
        "WEEKS" | "MONTHS" | "YEARS" => (3, 3),
        "COLOR" => (3, 4),
        "FOURIER" => (2, 5),
        "MULTIPLE.OPERATIONS" => (3, 5),
        _ => (1, 1),
    };
    if let Some(e) = arity(args, min, max) {
        return Some(e);
    }
    Some(dispatch(ctx, name, args))
}

fn date_text(n: f64) -> R<String> {
    if !(0.0..2_958_466.0).contains(&n) {
        return Err(ErrKind::Num);
    }
    let (y, m, d) = dates::ymd(n);
    Ok(format!("{y}년 {m:02}월 {d:02}일"))
}

fn money(a: &[V], sign: &str) -> R<String> {
    let x = to_num(&a[0])?;
    let d = match a.get(1) {
        None | Some(V::Empty) => 0.0,
        Some(v) => to_num(v)?.trunc(),
    };
    let r = super::math::round_to(x, d);
    let places = d.max(0.0) as usize;
    let body = if places > 0 { format!("#,##0.{}", "0".repeat(places)) } else { "#,##0".into() };
    Ok(crate::numfmt::format_number(r, &format!("\"{sign}\"{body};-\"{sign}\"{body}")).text)
}

const THAI_DAYS: [&str; 7] = ["อาทิตย์", "จันทร์", "อังคาร", "พุธ", "พฤหัสบดี", "ศุกร์", "เสาร์"];
const THAI_MONTHS: [&str; 12] =
    ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];

fn thai_digit(c: char) -> char {
    c.to_digit(10).and_then(|d| char::from_u32(0x0E50 + d)).unwrap_or(c)
}

/// 0 = Sunday.
fn day_of_week(n: f64) -> usize {
    ((n.floor() as i64 - 1).rem_euclid(7)) as usize
}

/// A number read out in Thai: the whole part, then the decimals one by one.
fn thai_words(n: f64) -> String {
    let t = crate::value::num_text(n.abs());
    let (whole, frac) = t.split_once('.').unwrap_or((&t, ""));
    let mut out = String::new();
    if n < 0.0 {
        out.push_str("ลบ");
    }
    let w: u64 = whole.parse().unwrap_or(0);
    out.push_str(&if w == 0 { "ศูนย์".to_string() } else { super::more::thai_number(w, false) });
    if !frac.is_empty() {
        out.push_str("จุด");
        for d in frac.bytes() {
            out.push_str(&if d == b'0' { "ศูนย์".to_string() } else { super::more::thai_number((d - b'0') as u64, false) });
        }
    }
    out
}

/// Euro members: units of the currency for one euro, and the decimals its amounts have.
const EURO: &[(&str, f64, i32)] = &[
    ("ATS", 13.7603, 2), ("BEF", 40.3399, 0), ("DEM", 1.95583, 2), ("ESP", 166.386, 0), ("FIM", 5.94573, 2), ("FRF", 6.55957, 2),
    ("IEP", 0.787564, 2), ("ITL", 1936.27, 0), ("LUF", 40.3399, 0), ("NLG", 2.20371, 2), ("PTE", 200.482, 0), ("GRD", 340.75, 0),
    ("SIT", 239.64, 2), ("MTL", 0.4293, 2), ("CYP", 0.585274, 2), ("SKK", 30.126, 2), ("EEK", 15.6466, 2), ("LVL", 0.702804, 2),
    ("LTL", 3.4528, 2), ("HRK", 7.5345, 2), ("BGN", 1.95583, 2), ("EUR", 1.0, 2),
];

fn euroconvert(a: &[V]) -> R<f64> {
    let x = to_num(&a[0])?;
    let of = |v: &V| -> R<(&str, f64, i32)> {
        let t = to_str(v)?.trim().to_uppercase();
        EURO.iter().find(|e| e.0 == t).copied().ok_or(ErrKind::Value)
    };
    let ((a1, from, _), (a2, to, places)) = (of(&a[1])?, of(&a[2])?);
    if a1 == a2 {
        return Ok(x);
    }
    let full = a.get(3).map_or(Ok(false), super::to_bool)?;
    let mut eur = x / from;
    if let Some(p) = a.get(4).filter(|v| !v.is_empty()) {
        let p = to_num(p)?.trunc();
        if p < 3.0 {
            return Err(ErrKind::Value);
        }
        eur = super::math::round_to(eur, p);
    }
    let r = eur * to;
    Ok(if full { r } else { super::math::round_to(r, places as f64) })
}

/// Easter Sunday of a year (the Gregorian computus).
fn easter(y: i64) -> Option<f64> {
    let (a, b, c) = (y % 19, y / 100, y % 100);
    let (d, e) = (b / 4, b % 4);
    let g = (8 * b + 13) / 25;
    let h = (19 * a + b - d - g + 15) % 30;
    let (i, k) = (c / 4, c % 4);
    let l = (32 + 2 * e + 2 * i - h - k) % 7;
    let m = (a + 11 * h + 19 * l) / 433;
    let month = (h + l - 7 * m + 90) / 25;
    let day = (h + l - 7 * m + 33 * month + 19) % 32;
    dates::serial(y, month, day)
}

/// What language a text looks to be in, by its letters and its most common little words.
fn language(t: &str) -> Option<&'static str> {
    let mut n: HashMap<&'static str, usize> = HashMap::new();
    for c in t.chars() {
        let k = match c as u32 {
            0xAC00..=0xD7A3 | 0x1100..=0x11FF | 0x3131..=0x318E => "ko",
            0x3040..=0x30FF => "ja",
            0x4E00..=0x9FFF | 0x3400..=0x4DBF => "zh",
            0x0E00..=0x0E7F => "th",
            0x0600..=0x06FF => "ar",
            0x0590..=0x05FF => "he",
            0x0370..=0x03FF => "el",
            0x0900..=0x097F => "hi",
            0x0400..=0x04FF => {
                if "іїєґІЇЄҐ".contains(c) {
                    *n.entry("uk").or_default() += 20;
                }
                "ru"
            }
            _ if c.is_alphabetic() => "latin",
            _ => continue,
        };
        *n.entry(k).or_default() += 1;
    }
    // Japanese has kana between its Chinese characters.
    if n.contains_key("ja") {
        return Some("ja");
    }
    let best = *n.iter().max_by_key(|x| x.1)?.0;
    if best == "zh" {
        // Characters only the traditional writing has.
        return Some(if t.chars().any(|c| "國學體會來對時說們這個為與無電車東門開關見長".contains(c)) { "zh-Hant" } else { "zh-Hans" });
    }
    if best != "latin" {
        return Some(best);
    }
    const WORDS: &[(&str, &[&str])] = &[
        ("en", &["the", "and", "of", "to", "is", "in", "you", "that", "it", "for", "with", "are", "hello"]),
        ("fr", &["le", "la", "les", "et", "des", "est", "une", "un", "vous", "je", "pour", "dans", "bonjour", "que"]),
        ("de", &["der", "die", "das", "und", "ist", "nicht", "ein", "eine", "ich", "mit", "zu", "guten", "für"]),
        ("es", &["el", "los", "las", "y", "es", "una", "que", "por", "para", "con", "hola", "del", "usted"]),
        ("it", &["il", "lo", "gli", "e", "è", "una", "che", "per", "con", "non", "ciao", "di", "sono"]),
        ("pt", &["o", "os", "as", "e", "é", "uma", "que", "por", "para", "com", "não", "olá", "você"]),
        ("nl", &["de", "het", "een", "en", "van", "ik", "niet", "dat", "zijn", "met", "hallo"]),
        ("vi", &["là", "và", "của", "không", "một", "có", "tôi", "xin", "chào"]),
    ];
    const LETTERS: &[(&str, &str)] =
        &[("ßäöü", "de"), ("ñ¿¡", "es"), ("çœêù", "fr"), ("ãõ", "pt"), ("ăđơưạảấầẩậắằặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ", "vi")];
    let low = t.to_lowercase();
    let mut top = (0, "en");
    for (l, w) in WORDS {
        let words = low.split(|c: char| !c.is_alphabetic()).filter(|x| w.contains(x)).count() * 10;
        let letters = LETTERS.iter().filter(|x| x.1 == *l).map(|x| low.chars().filter(|c| x.0.contains(*c)).count() * 5).sum::<usize>();
        if words + letters > top.0 {
            top = (words + letters, l);
        }
    }
    Some(top.1)
}

fn pivot_data(ctx: &Ctx, args: &[Expr]) -> R<V> {
    if args.len() % 2 == 1 {
        return Err(ErrKind::Value);
    }
    let want = to_str(&ctx.scalar(&args[0]))?;
    let V::Ref(at) = ctx.eval(&args[1]) else { return Err(ErrKind::Ref) };
    let sheet = &ctx.doc.sheets[at.sheet];
    let p = sheet.pivots.iter().find(|p| p.range.is_some_and(|r| r.intersects(&at.rect))).ok_or(ErrKind::Ref)?;
    // The captions are in the language the table was drawn in.
    let korean = |t: &str| t.starts_with("총합계") || t == "행 레이블" || t.contains(" : ");
    let ko = p.range.is_some_and(|r| sheet.cells_in(r).any(|(_, _, c)| matches!(&c.value, Value::Str(t) if korean(t))));
    let eng = crate::pivot::engine::Engine::new(ctx.doc, at.sheet, p, ko).map_err(|_| ErrKind::Ref)?;
    let lay = crate::pivot::layout(ctx.doc, at.sheet, p, ko).map_err(|_| ErrKind::Ref)?;
    let same = |a: &str, b: &str| a.trim().to_lowercase() == b.trim().to_lowercase();
    let j = (0..eng.vals.len())
        .find(|&j| same(&eng.vals[j].caption, &want))
        .or_else(|| p.values.iter().position(|v| same(&v.field, &want)))
        .ok_or(ErrKind::Ref)?;
    let mut a = vec![crate::pivot::engine::ANY; eng.axis.len()];
    for pair in args[2..].chunks(2) {
        let field = to_str(&ctx.scalar(&pair[0]))?;
        let item = ctx.scalar(&pair[1]);
        let f = eng.axis.iter().position(|x| same(&x.name, &field) || same(&x.set.caption, &field)).ok_or(ErrKind::Ref)?;
        let by = eng.data.group(eng.axis[f].col).map(|g| g.by.clone()).unwrap_or_default();
        let text = to_str(&item)?;
        let hit = |x: &crate::pivot::engine::Item| match (&x.value, &item) {
            (Value::Num(v), V::Num(w)) => (v - w).abs() < 1e-9,
            _ => same(&x.text, &text) || (!by.is_empty() && (same(&crate::pivot::data::shown(&by, &x.text, true), &text) || part_is(&by, &x.text, &item))),
        };
        a[f] = eng.axis[f].items.iter().position(hit).ok_or(ErrKind::Ref)? as u32;
    }
    // Only what the table shows can be asked for.
    let on = |lines: &[crate::pivot::layout::Line], r: std::ops::Range<usize>| lines.iter().any(|l| r.clone().all(|f| l.a[f] == a[f]));
    if !on(&lay.row_lines, 0..eng.nrow) || !on(&lay.col_lines, eng.nrow..a.len()) {
        return Err(ErrKind::Ref);
    }
    Ok(match V::from_value(&eng.shown(&a, j, None)) {
        V::Empty => V::Num(0.0),
        v => v,
    })
}

/// A month or quarter given by its number.
fn part_is(by: &str, text: &str, item: &V) -> bool {
    let V::Num(n) = item else { return false };
    match by {
        "months" => crate::pivot::data::MONTHS.iter().position(|m| *m == text).is_some_and(|i| i as f64 + 1.0 == *n),
        "quarters" => text.ends_with(&format!("{n}")),
        _ => false,
    }
}

/// The formula in `args[0]` with the cell in `args[1]` (and `args[3]`) taking the value of `args[2]` (`args[4]`).
fn multiple_operations(ctx: &Ctx, args: &[Expr]) -> R<V> {
    let cell = |e: &Expr| match ctx.eval(e) {
        V::Ref(r) if r.rect.area() == 1 => Ok((r.sheet, r.rect.r1, r.rect.c1)),
        V::Err(e) => Err(e),
        _ => Err(ErrKind::Value),
    };
    if args.len() == 4 {
        return Err(ErrKind::Value);
    }
    let target = cell(&args[0])?;
    let mut doc = ctx.doc.clone();
    let mut changed = Vec::new();
    for k in (1..args.len()).step_by(2) {
        let at = cell(&args[k])?;
        let v = ctx.scalar(&args[k + 1]).to_value();
        let c = doc.sheet_mut(at.0).cell_mut(at.1, at.2);
        c.value = v;
        c.formula = None;
        changed.push(at);
    }
    if let Some(c) = doc.sheet_mut(ctx.sheet).cells.get_mut(&(ctx.row, ctx.col)) {
        c.formula = None;
    }
    let ix = crate::calc::DepIndex::build(&doc);
    let dirty = ix.dirty(&doc, &changed);
    crate::calc::Recalc::plain(&mut doc, ctx.styles, ctx.now, 1).run(&ix, &dirty);
    Ok(V::from_value(doc.sheets[target.0].value(target.1, target.2)))
}

/// Discrete Fourier transform of one or two columns: (real, imaginary) rows, or (size, angle).
fn fourier(ctx: &Ctx, args: &[Expr]) -> R<V> {
    let a = ctx.to_arr(ctx.eval(&args[0]));
    let grouped = ctx.boolean(&args[1])?;
    let inverse = ctx.opt_bool(args, 2, false)?;
    let polar = ctx.opt_bool(args, 3, false)?;
    let min = ctx.opt_num(args, 4, 0.0)?;
    let a = if grouped { a } else { a.transpose() };
    if a.cols > 2 || a.rows > 20_000 {
        return Err(ErrKind::Value);
    }
    let n = a.rows;
    let at = |r: usize, c: usize| if c < a.cols { to_num(a.get(r, c)) } else { Ok(0.0) };
    let x: Vec<(f64, f64)> = (0..n).map(|r| Ok((at(r, 0)?, at(r, 1)?))).collect::<R<_>>()?;
    let sign = if inverse { 1.0 } else { -1.0 };
    let mut big = 0.0f64;
    let mut out = Vec::with_capacity(n);
    for k in 0..n {
        let (mut re, mut im) = (0.0, 0.0);
        for (t, (p, q)) in x.iter().enumerate() {
            let w = sign * 2.0 * std::f64::consts::PI * ((k * t) % n) as f64 / n as f64;
            re += p * w.cos() - q * w.sin();
            im += p * w.sin() + q * w.cos();
        }
        if inverse {
            re /= n as f64;
            im /= n as f64;
        }
        big = big.max(re.hypot(im));
        out.push((re, im));
    }
    let mut data = Vec::with_capacity(2 * n);
    for (re, im) in out {
        let z = |v: f64| if v.abs() < big * 1e-14 { 0.0 } else { v };
        let (re, im) = (z(re), z(im));
        if polar {
            let m = re.hypot(im);
            data.extend(if m < min { [V::Num(0.0), V::Num(0.0)] } else { [V::num(m), V::num(im.atan2(re))] });
        } else {
            data.extend([V::num(re), V::num(im)]);
        }
    }
    let r = Arr::new(n, 2, data);
    Ok(V::arr(if grouped { r } else { r.transpose() }))
}

/// The chance that a price never leaves (b1, b2) until t and ends between lo and hi (0: no wall).
#[allow(clippy::too_many_arguments)]
fn stays(s: f64, vol: f64, mu: f64, t: f64, b1: f64, b2: f64, lo: f64, hi: f64) -> f64 {
    if (b1 > 0.0 && s <= b1) || (b2 > 0.0 && s >= b2) {
        return 0.0;
    }
    if t == 0.0 {
        return f64::from(u8::from(s >= lo && s <= hi));
    }
    let m = mu - vol * vol / 2.0;
    let sd = vol * t.sqrt();
    let lo = if b1 > 0.0 { lo.max(b1) } else { lo };
    let hi = if b2 > 0.0 { hi.min(b2) } else { hi };
    if lo >= hi {
        return 0.0;
    }
    let (l, h) = (if lo > 0.0 { (lo / s).ln() } else { f64::NEG_INFINITY }, if hi.is_finite() { (hi / s).ln() } else { f64::INFINITY });
    let norm = |shift: f64| {
        let z = |x: f64| match x {
            f64::INFINITY => 1.0,
            f64::NEG_INFINITY => 0.0,
            x => super::stats::norm_s_cdf((x - shift - m * t) / sd),
        };
        z(h) - z(l)
    };
    // The same walk seen in a mirror at a wall.
    let image = |shift: f64| {
        let n = norm(shift);
        if n == 0.0 { 0.0 } else { (m * shift / (vol * vol)).exp() * n }
    };
    match (b1 > 0.0, b2 > 0.0) {
        (false, false) => norm(0.0),
        (true, false) => norm(0.0) - image(2.0 * (b1 / s).ln()),
        (false, true) => norm(0.0) - image(2.0 * (b2 / s).ln()),
        _ => {
            let (a, b) = ((b1 / s).ln(), (b2 / s).ln());
            (-40i32..=40).map(|k| k as f64 * 2.0 * (b - a)).map(|w| image(w) - image(2.0 * a + w)).sum()
        }
    }
}

/// OPT_PROB_HIT(S; vol; mu; T; B1; B2), OPT_PROB_INMONEY(S; vol; mu; T; B1; B2; [K]; [c|p]),
/// OPT_BARRIER(S; vol; r; rf; T; K; B1; B2; rebate; c|p; o|i; c) and OPT_TOUCH(S; vol; r; rf; T; B1; B2; f|d; o|i).
fn options(ctx: &Ctx, name: &str, args: &[Expr]) -> R<f64> {
    let (mut n, mut words) = (Vec::new(), Vec::new());
    for a in args.iter().filter(|a| !matches!(a, Expr::Missing)) {
        match ctx.scalar(a) {
            V::Str(s) if s.trim().parse::<f64>().is_err() => words.push(s.trim().to_lowercase()),
            v => n.push(to_num(&v)?),
        }
    }
    const WORDS: [&str; 15] = ["c", "call", "p", "put", "o", "out", "i", "in", "f", "foreign", "d", "domestic", "v", "value", "price"];
    if words.iter().any(|w| !WORDS.contains(&w.as_str())) {
        return Err(ErrKind::NA); // the sensitivities are not worked out
    }
    let word = |a: &str, b: &str| words.iter().any(|w| w == a || w == b);
    let least = match name {
        "OPT_BARRIER" => 9,
        "OPT_TOUCH" => 7,
        _ => 6,
    };
    if n.len() < least || n[0] <= 0.0 || n[1] <= 0.0 {
        return Err(ErrKind::Value);
    }
    let ends = |call: bool, k: f64| if call { (k, f64::INFINITY) } else { (0.0, if k > 0.0 { k } else { f64::INFINITY }) };
    if least == 6 {
        let (s, vol, mu, t, b1, b2) = (n[0], n[1], n[2], n[3], n[4], n[5]);
        if t < 0.0 {
            return Err(ErrKind::Value);
        }
        return Ok(if name == "OPT_PROB_HIT" {
            1.0 - stays(s, vol, mu, t, b1, b2, 0.0, f64::INFINITY)
        } else {
            let (lo, hi) = ends(!word("p", "put"), n.get(6).copied().unwrap_or(0.0));
            stays(s, vol, mu, t, b1, b2, lo, hi)
        });
    }
    let (s, vol, r, rf, t) = (n[0], n[1], n[2], n[3], n[4]);
    if t < 0.0 {
        return Err(ErrKind::Value);
    }
    let (inn, mu, df) = (word("i", "in"), r - rf, (-r * t).exp());
    if name == "OPT_BARRIER" {
        let (k, b1, b2, rebate) = (n[5], n[6], n[7], n[8]);
        let call = !word("p", "put");
        let (lo, hi) = ends(call, k);
        let price = |b1: f64, b2: f64| {
            // The share part is the same chance with the drift raised by the variance.
            let share = s * (mu * t).exp() * stays(s, vol, mu + vol * vol, t, b1, b2, lo, hi);
            let cash = k * stays(s, vol, mu, t, b1, b2, lo, hi);
            df * if call { share - cash } else { cash - share }
        };
        let alive = stays(s, vol, mu, t, b1, b2, 0.0, f64::INFINITY);
        let out = price(b1, b2);
        return Ok(if inn { price(0.0, 0.0) - out + rebate * df * alive } else { out + rebate * df * (1.0 - alive) });
    }
    let foreign = word("f", "foreign");
    let alive = stays(s, vol, if foreign { mu + vol * vol } else { mu }, t, n[5], n[6], 0.0, f64::INFINITY);
    Ok(if inn { 1.0 - alive } else { alive } * if foreign { s * (-rf * t).exp() } else { df })
}

fn dispatch(ctx: &Ctx, name: &str, args: &[Expr]) -> V {
    let one = |r: R<V>| r.unwrap_or_else(V::Err);
    match name {
        "GETPIVOTDATA" => one(pivot_data(ctx, args)),
        "NUMBERSTRING" => texted(ctx, args, &|a| {
            let (n, k) = (to_num(&a[0])?.trunc(), to_num(&a[1])?.trunc());
            if !(0.0..1e19).contains(&n) || !(1.0..=3.0).contains(&k) {
                return Err(ErrKind::Num);
            }
            let n = n as u64;
            Ok(match k as i64 {
                1 => cjknum::spell(n, 4, Lang::Ko),
                2 => cjknum::spell(n, 2, Lang::Ko),
                _ => cjknum::digits(&n.to_string(), 4, Lang::Ko),
            })
        }),
        "DATESTRING" => texted(ctx, args, &|a| date_text(to_num(&a[0])?)),
        "WON" => texted(ctx, args, &|a| money(a, "₩")),
        "YEN" => texted(ctx, args, &|a| money(a, "¥")),
        // The phonetic guides of the cells (their text where they have none), row by row.
        "PHONETIC" => match ctx.eval(&args[0]) {
            V::Ref(r) => match ctx.doc.sheets.get(r.sheet) {
                Some(sheet) => {
                    let mut out = String::new();
                    for row in r.rect.r1..=r.rect.r2.min(r.rect.r1 + 10_000) {
                        for col in r.rect.c1..=r.rect.c2.min(r.rect.c1 + 1_000) {
                            if let V::Str(_) = ctx.cell(r.sheet, row, col) {
                                out.push_str(&crate::calcx::phonetic_text(sheet, row, col));
                            }
                        }
                    }
                    V::Str(out.into())
                }
                None => V::Err(ErrKind::Ref),
            },
            V::Err(e) => V::Err(e),
            _ => V::Err(ErrKind::NA),
        },
        "ROUNDBAHTDOWN" => numbered(ctx, args, &|n| Ok((n[0] * 4.0).trunc() / 4.0)),
        "ROUNDBAHTUP" => numbered(ctx, args, &|n| Ok((n[0].abs() * 4.0 - 1e-9).ceil() / 4.0 * n[0].signum())),
        "THAIDAYOFWEEK" => texted(ctx, args, &|a| Ok(THAI_DAYS[day_of_week(to_num(&a[0])?)].into())),
        "THAIMONTHOFYEAR" => texted(ctx, args, &|a| Ok(THAI_MONTHS[dates::ymd(to_num(&a[0])?).1 as usize - 1].into())),
        "THAIYEAR" => numbered(ctx, args, &|n| if n[0] < 0.0 { Err(ErrKind::Num) } else { Ok(dates::ymd(n[0]).0 as f64 + 543.0) }),
        "THAIDIGIT" => texted(ctx, args, &|a| Ok(to_str(&a[0])?.chars().map(thai_digit).collect())),
        "ISTHAIDIGIT" => ctx.lift_args(args, &|a| match to_str(&a[0]) {
            Ok(s) => V::Bool(!s.is_empty() && s.chars().all(|c| ('๐'..='๙').contains(&c))),
            Err(e) => V::Err(e),
        }),
        "THAINUMSOUND" | "THAINUMSTRING" => texted(ctx, args, &|a| {
            let n = to_num(&a[0])?;
            if n.abs() >= 1e15 {
                return Err(ErrKind::Num);
            }
            Ok(thai_words(n))
        }),
        "THAISTRINGLENGTH" => ctx.lift_args(args, &|a| match to_str(&a[0]) {
            // Vowels and tone marks above and below a letter take no place of their own.
            Ok(s) => V::Num(s.chars().filter(|c| !matches!(*c as u32, 0x0E31 | 0x0E34..=0x0E3A | 0x0E47..=0x0E4E)).count() as f64),
            Err(e) => V::Err(e),
        }),
        "EUROCONVERT" => ctx.lift_args(args, &|a| V::from_result(euroconvert(a))),
        "EASTERSUNDAY" => numbered(ctx, args, &|n| {
            let y = n[0].trunc();
            let y = if (0.0..30.0).contains(&y) { y + 2000.0 } else if (30.0..100.0).contains(&y) { y + 1900.0 } else { y };
            if !(1583.0..=9956.0).contains(&y) {
                return Err(ErrKind::Num);
            }
            easter(y as i64).ok_or(ErrKind::Num)
        }),
        "ISLEAPYEAR" => numbered(ctx, args, &|n| Ok(f64::from(u8::from(dates::is_leap(dates::ymd(n[0]).0))))),
        "DAYSINMONTH" => numbered(ctx, args, &|n| {
            let (y, m, _) = dates::ymd(n[0]);
            Ok(dates::days_in_month(y, m) as f64)
        }),
        "DAYSINYEAR" => numbered(ctx, args, &|n| Ok(if dates::is_leap(dates::ymd(n[0]).0) { 366.0 } else { 365.0 })),
        "WEEKSINYEAR" => numbered(ctx, args, &|n| {
            // 53 when the year starts on a Thursday, or is a leap year that starts on a Wednesday.
            let y = dates::ymd(n[0]).0;
            let first = day_of_week(dates::serial(y, 1, 1).ok_or(ErrKind::Num)?);
            Ok(if first == 4 || (first == 3 && dates::is_leap(y)) { 53.0 } else { 52.0 })
        }),
        "WEEKS" | "MONTHS" | "YEARS" => numbered(ctx, args, &|n| {
            let (a, b, whole) = (n[0].floor(), n[1].floor(), n[2].trunc() == 0.0);
            if a < 0.0 || b < 0.0 {
                return Err(ErrKind::Num);
            }
            let ((y1, m1, d1), (y2, m2, d2)) = (dates::ymd(a), dates::ymd(b));
            let months = (y2 - y1) * 12 + m2 - m1;
            let done = months - i64::from(months > 0 && d2 < d1) + i64::from(months < 0 && d2 > d1);
            Ok(match (name, whole) {
                ("WEEKS", true) => ((b - a) / 7.0).trunc(),
                // Weeks that begin on Monday.
                ("WEEKS", false) => ((b - 2.0) / 7.0).floor() - ((a - 2.0) / 7.0).floor(),
                ("MONTHS", true) => done as f64,
                ("MONTHS", false) => months as f64,
                (_, true) => (done / 12) as f64,
                _ => (y2 - y1) as f64,
            })
        }),
        "WEEKNUM_OOO" => super::call(ctx, "WEEKNUM", args),
        "ROT13" => texted(ctx, args, &|a| {
            let turn = |c: char, base: u8| ((c as u8 - base + 13) % 26 + base) as char;
            let one = |c: char| match c {
                'a'..='z' => turn(c, b'a'),
                'A'..='Z' => turn(c, b'A'),
                c => c,
            };
            Ok(to_str(&a[0])?.chars().map(one).collect())
        }),
        "ROUNDSIG" => numbered(ctx, args, &|n| {
            let d = n[1].trunc();
            if d < 1.0 {
                return Err(ErrKind::Value);
            }
            Ok(if n[0] == 0.0 { 0.0 } else { super::math::round_to(n[0], d - 1.0 - n[0].abs().log10().floor()) })
        }),
        "RAWSUBTRACT" => match ctx.numbers(args, NumOpts::default()) {
            Ok(n) if n.is_empty() => V::Err(ErrKind::Value),
            Ok(n) => V::num(n[1..].iter().fold(n[0], |a, b| a - b)),
            Err(e) => V::Err(e),
        },
        "CHISQDIST" => {
            let mut a = args.to_vec();
            if a.len() == 2 {
                a.push(Expr::Bool(true));
            }
            super::call(ctx, "CHISQ.DIST", &a)
        }
        "COLOR" => numbered(ctx, args, &|n| {
            if n.iter().any(|v| !(0.0..256.0).contains(v)) {
                return Err(ErrKind::Value);
            }
            let b = |i: usize| n.get(i).copied().unwrap_or(0.0).trunc();
            Ok(b(3) * 16_777_216.0 + b(0) * 65_536.0 + b(1) * 256.0 + b(2))
        }),
        // CURRENT is the value so far, which is nothing at the start; STYLE adds nothing to a sum.
        "CURRENT" | "STYLE" => V::Num(0.0),
        "FOURIER" => one(fourier(ctx, args)),
        "MULTIPLE.OPERATIONS" => one(multiple_operations(ctx, args)),
        "REGEX" => {
            // REGEX(text; expression; [replacement]; [flags or which match])
            let t = |i: usize| args.get(i).filter(|a| !matches!(a, Expr::Missing)).map(|a| ctx.scalar(a));
            match (t(2), t(3)) {
                (Some(V::Err(e)), _) | (_, Some(V::Err(e))) => V::Err(e),
                (Some(_), which) => {
                    let nth = match which {
                        Some(V::Num(n)) => n,
                        Some(V::Str(f)) if f.contains('g') => 0.0,
                        _ => 1.0,
                    };
                    super::call(ctx, "REGEXREPLACE", &[args[0].clone(), args[1].clone(), args[2].clone(), Expr::Num(nth)])
                }
                (None, Some(V::Num(n))) if n >= 1.0 => match super::call(ctx, "REGEXEXTRACT", &[args[0].clone(), args[1].clone(), Expr::Num(1.0)]) {
                    V::Err(e) => V::Err(e),
                    v => ctx.to_arr(v).data.get(n as usize - 1).cloned().unwrap_or(V::Err(ErrKind::NA)),
                },
                _ => super::call(ctx, "REGEXEXTRACT", &args[..2]),
            }
        }
        "OPT_PROB_HIT" | "OPT_PROB_INMONEY" | "OPT_BARRIER" | "OPT_TOUCH" => V::from_result(options(ctx, name, args)),
        "DETECTLANGUAGE" => texted(ctx, args, &|a| language(&to_str(&a[0])?).map(String::from).ok_or(ErrKind::Value)),
        "TRANSLATE" => {
            let text = tri!(ctx.text(&args[0]));
            let from = tri!(ctx.opt_text(args, 1, ""));
            let to = tri!(ctx.opt_text(args, 2, ""));
            if text.trim().is_empty() || (!from.is_empty() && from.eq_ignore_ascii_case(&to)) {
                return V::Str(text);
            }
            ask("translate", &format!("{from}|{to}|{text}")).map_or_else(V::Err, V::Str)
        }
        "IMPORTTEXT" | "IMPORTCSV" => one(import(ctx, name, args)),
        "STOCKHISTORY" => {
            let mut key = Vec::new();
            for a in args {
                key.push(tri!(ctx.text(a)));
            }
            match ask("stock", &key.join("|")) {
                Ok(t) => rows_of(crate::io::csv::parse_rows(&t, Some(',')), 0, None),
                Err(e) => V::Err(e),
            }
        }
        n if UNANSWERED.contains(&n) => {
            // There is no data server or cube to ask: the standard's error for a connection that is not there.
            MISSING.set(true);
            V::Err(if matches!(n, "RTD" | "DDE") { ErrKind::NA } else { ErrKind::Name })
        }
        _ => V::Err(ErrKind::Name),
    }
}

fn rows_of(rows: Vec<Vec<String>>, skip: usize, take: Option<usize>) -> V {
    let rows: Vec<Vec<String>> = rows.into_iter().skip(skip).take(take.unwrap_or(usize::MAX)).collect();
    let cols = rows.iter().map(Vec::len).max().unwrap_or(0);
    let n = rows.len();
    let typed = |t: String| match crate::numfmt::parse_input(&t, 2000) {
        crate::numfmt::Parsed::Num(x, _) => V::Num(x),
        crate::numfmt::Parsed::Bool(b) => V::Bool(b),
        _ => V::Str(t),
    };
    let mut data = Vec::with_capacity(n * cols);
    for r in rows {
        let w = r.len();
        data.extend(r.into_iter().map(typed));
        data.extend((w..cols).map(|_| V::str("")));
    }
    V::arr(Arr::new(n, cols, data))
}

/// IMPORTTEXT(path, [delimiter], [skip_rows], [take_rows], …) and IMPORTCSV(path, [skip_rows], [take_rows], …).
fn import(ctx: &Ctx, name: &str, args: &[Expr]) -> R<V> {
    let path = ctx.text(&args[0])?;
    let text = ask("file", path.trim())?;
    let (sep, k) = if name == "IMPORTCSV" { (",".to_string(), 1) } else { (ctx.opt_text(args, 1, "\t")?, 2) };
    let skip = ctx.opt_num(args, k, 0.0)?.max(0.0) as usize;
    let take = ctx.opt_num(args, k + 1, 0.0)?;
    let rows = match sep.chars().next() {
        Some(c) => crate::io::csv::parse_rows(&text, Some(c)),
        None => text.lines().map(|l| vec![l.to_string()]).collect(),
    };
    Ok(rows_of(rows, skip, (take > 0.0).then_some(take as usize)))
}

#[cfg(test)]
mod tests {
    use crate::eval::testutil::{doc, eval};
    use crate::value::{ErrKind, Value};

    fn s(f: &str) -> String {
        match eval(&doc(&[]), f) {
            Value::Str(t) => t,
            v => format!("{v:?}"),
        }
    }
    fn n(f: &str) -> f64 {
        match eval(&doc(&[("A1", "5"), ("A2", "7")]), f) {
            Value::Num(x) => x,
            v => panic!("{f}: {v:?}"),
        }
    }
    fn near(f: &str, want: f64) {
        let got = n(f);
        assert!((got - want).abs() < 1e-9 * want.abs().max(1.0), "{f}: {got} / {want}");
    }

    #[test]
    fn korean_and_thai_texts() {
        assert_eq!(s("=NUMBERSTRING(1234567,1)"), "일백이십삼만사천오백육십칠");
        assert_eq!(s("=NUMBERSTRING(1234567,2)"), "壹百貳拾參萬四阡伍百六拾七");
        assert_eq!(s("=NUMBERSTRING(1234567,3)"), "일이삼사오육칠");
        assert_eq!(eval(&doc(&[]), "=NUMBERSTRING(-1,1)"), Value::Err(ErrKind::Num));
        assert_eq!(s("=DATESTRING(DATE(2026,3,5))"), "2026년 03월 05일");
        assert_eq!(s("=WON(1234567.8)"), "₩1,234,568");
        assert_eq!(s("=WON(-1234.5,1)"), "-₩1,234.5");
        assert_eq!(s("=YEN(1234.5)"), "¥1,235");
        assert_eq!(s("=USDOLLAR(1234.5)"), "$1,234.50");
        assert_eq!(s("=THAIDIGIT(2026)"), "๒๐๒๖");
        assert_eq!(s("=THAINUMSOUND(121.5)"), "หนึ่งร้อยยี่สิบเอ็ดจุดห้า");
        assert_eq!(s("=THAIMONTHOFYEAR(DATE(2026,2,1))"), "กุมภาพันธ์");
        assert_eq!(s("=THAIDAYOFWEEK(DATE(2026,12,18))"), "ศุกร์");
        assert_eq!(n("=THAIYEAR(DATE(2026,2,1))"), 2569.0);
        assert_eq!(n("=THAISTRINGLENGTH(\"ที่นี่\")"), 2.0);
        assert_eq!(n("=ROUNDBAHTDOWN(10.49)"), 10.25);
        assert_eq!(n("=ROUNDBAHTUP(10.26)"), 10.5);
        assert_eq!(n("=ROUNDBAHTUP(10.25)"), 10.25);
        for (t, l) in [
            ("안녕하세요", "ko"), ("こんにちは世界", "ja"), ("你好吗", "zh-Hans"), ("Guten Tag und danke", "de"), ("Hello to the world", "en"), ("Bonjour à vous", "fr"),
            ("Привет", "ru"),
        ] {
            assert_eq!(s(&format!("=DETECTLANGUAGE(\"{t}\")")), l);
        }
    }

    #[test]
    fn euro_dates_and_numbers() {
        // 1.95583 marks for a euro; francs to marks go through the euro.
        near("=EUROCONVERT(1.2,\"DEM\",\"EUR\")", 0.61);
        near("=EUROCONVERT(1,\"FRF\",\"EUR\",TRUE,3)", 0.152);
        near("=EUROCONVERT(1,\"FRF\",\"DEM\",TRUE,3)", 0.29728616);
        near("=EUROCONVERT(1,\"FRF\",\"EUR\",FALSE)", 0.15);
        assert_eq!(eval(&doc(&[]), "=EUROCONVERT(1,\"XXX\",\"EUR\")"), Value::Err(ErrKind::Value));
        // Known Easter Sundays.
        for (y, m, d) in [(2000, 4, 23), (2008, 3, 23), (2011, 4, 24), (2024, 3, 31), (2025, 4, 20), (2026, 4, 5), (2038, 4, 25)] {
            assert_eq!(n(&format!("=EASTERSUNDAY({y})")), crate::dates::serial(y, m, d).unwrap(), "{y}");
        }
        assert_eq!(n("=DAYSINMONTH(DATE(2024,2,3))"), 29.0);
        assert_eq!(n("=DAYSINYEAR(DATE(2024,2,3))"), 366.0);
        assert_eq!(n("=ISLEAPYEAR(DATE(2100,3,3))"), 0.0);
        // Thursday starts: 2026 and 2015; a leap year from Wednesday: 2020.
        assert_eq!((n("=WEEKSINYEAR(DATE(2020,5,5))"), n("=WEEKSINYEAR(DATE(2026,5,5))"), n("=WEEKSINYEAR(DATE(2025,5,5))")), (53.0, 53.0, 52.0));
        assert_eq!(n("=WEEKS(DATE(2026,12,18),DATE(2027,1,1),0)"), 2.0);
        // Friday to the Monday after it: no whole week, but the next one.
        assert_eq!(n("=WEEKS(DATE(2026,12,18),DATE(2026,12,21),0)"), 0.0);
        assert_eq!(n("=WEEKS(DATE(2026,12,18),DATE(2026,12,21),1)"), 1.0);
        assert_eq!(n("=MONTHS(DATE(2026,1,31),DATE(2026,3,30),0)"), 1.0);
        assert_eq!(n("=MONTHS(DATE(2026,1,31),DATE(2026,3,30),1)"), 2.0);
        assert_eq!(n("=YEARS(DATE(2024,5,5),DATE(2026,5,4),0)"), 1.0);
        assert_eq!(n("=YEARS(DATE(2024,5,5),DATE(2026,5,4),1)"), 2.0);
        assert_eq!(n("=ROUNDSIG(123456,3)"), 123000.0);
        near("=ROUNDSIG(0.00123456,2)", 0.0012);
        assert_eq!(s("=ROT13(\"Hello, 1\")"), "Uryyb, 1");
        assert_eq!(n("=RAWSUBTRACT(10,3,2)"), 5.0);
        assert!(n("=RAWSUBTRACT(0.3,0.2,0.1)") != 0.0);
        near("=B(10,0.5,3,5)", (120.0 + 210.0 + 252.0) / 1024.0);
        near("=CHISQDIST(3,2)", 1.0 - (-1.5f64).exp());
        near("=LEGACY.CHIDIST(3,2)", (-1.5f64).exp());
        assert_eq!(n("=COLOR(255,0,1)"), 16711681.0);
        assert_eq!(s("=REGEX(\"abc 123 456\",\"[0-9]+\")"), "123");
        assert_eq!(s("=REGEX(\"abc 123 456\",\"[0-9]+\",,2)"), "456");
        assert_eq!(s("=REGEX(\"abc 123 456\",\"[0-9]+\",\"#\")"), "abc # 456");
        assert_eq!(s("=REGEX(\"abc 123 456\",\"[0-9]+\",\"#\",\"g\")"), "abc # #");
        assert_eq!(eval(&doc(&[]), "=color"), Value::Err(ErrKind::Name));
    }

    #[test]
    fn fourier_and_options() {
        // 1,2,3,4 → 10, -2+2i, -2, -2-2i, and back.
        near("=INDEX(FOURIER({1;2;3;4},TRUE),1,1)", 10.0);
        near("=INDEX(FOURIER({1;2;3;4},TRUE),2,1)", -2.0);
        near("=INDEX(FOURIER({1;2;3;4},TRUE),2,2)", 2.0);
        near("=INDEX(FOURIER({1;2;3;4},TRUE),3,2)", 0.0);
        near("=INDEX(FOURIER(FOURIER({1;2;3;4},TRUE),TRUE,TRUE),3,1)", 3.0);
        // Without walls: the textbook price (S 100, K 100, 5 %, 20 %, one year).
        let bs = 10.450583572185565;
        assert!((n("=OPT_BARRIER(100,0.2,0.05,0,1,100,0,0,0,\"c\",\"o\",\"c\")") - bs).abs() < 1e-6);
        // In and out together are the plain option.
        let (i, o) = (n("=OPT_BARRIER(100,0.2,0.05,0,1,100,80,0,0,\"c\",\"i\",\"c\")"), n("=OPT_BARRIER(100,0.2,0.05,0,1,100,80,0,0,\"c\",\"o\",\"c\")"));
        assert!((i + o - bs).abs() < 1e-6 && i > 0.0 && o > 0.0);
        // Hitting one wall without drift of the logarithm: 2·N(ln(B/S)/σ√T), by the reflection rule.
        let hit = n("=OPT_PROB_HIT(100,0.2,0.02,1,80,0)");
        let want = 2.0 * crate::eval::stats::norm_s_cdf((0.8f64).ln() / 0.2);
        assert!((hit - want).abs() < 1e-9, "{hit} {want}");
        // A far second wall changes nothing.
        assert!((n("=OPT_PROB_HIT(100,0.2,0.02,1,80,100000)") - want).abs() < 1e-9);
        let t = n("=OPT_TOUCH(100,0.2,0.05,0,1,80,0,\"d\",\"i\")") + n("=OPT_TOUCH(100,0.2,0.05,0,1,80,0,\"d\",\"o\")");
        assert!((t - (-0.05f64).exp()).abs() < 1e-12);
    }

    #[test]
    fn outside_data_is_asked_for_and_kept() {
        let mut wb = doc(&[("A1", "=WEBSERVICE(\"https://example.com/q\")"), ("A2", "=IMPORTCSV(\"C:/x/t.csv\",1)"), ("A5", "=TRANSLATE(\"Hi\",\"en\",\"ko\")")]);
        assert!(super::wants().contains(&("web".into(), "https://example.com/q".into())));
        super::answer("web", "https://example.com/q", Ok("42 C".into()));
        super::answer("file", "C:/x/t.csv", Ok("h1,h2\n1,a\n2,b\n".into()));
        super::answer("translate", "en|ko|Hi", Ok("안녕".into()));
        wb.recalc_all();
        assert_eq!(wb.doc.sheets[0].value(0, 0), &Value::Str("42 C".into()));
        assert_eq!(wb.doc.sheets[0].value(2, 0), &Value::Num(2.0));
        assert_eq!(wb.doc.sheets[0].value(2, 1), &Value::Str("b".into()));
        assert_eq!(wb.doc.sheets[0].value(4, 0), &Value::Str("안녕".into()));
        // What a file says of a cube stays; a new formula has no connection to ask.
        let cell = wb.doc.sheet_mut(0).cell_mut(9, 0);
        cell.formula = Some(std::sync::Arc::new(crate::formula::parse("CUBEVALUE(\"c\",\"[m]\")").unwrap()));
        cell.value = Value::Num(12.0);
        wb.recalc_all();
        assert_eq!(wb.doc.sheets[0].value(9, 0), &Value::Num(12.0));
        wb.set_input(0, 9, 0, "=CUBEVALUE(\"c\",\"[m]\")").unwrap();
        wb.recalc_all();
        assert_eq!(wb.doc.sheets[0].value(9, 0), &Value::Err(ErrKind::Name));
    }

    #[test]
    fn a_pivot_table_is_read_by_names() {
        let mut wb = doc(&[
            ("A1", "Region"), ("B1", "Product"), ("C1", "Sales"), ("A2", "East"), ("B2", "Pen"), ("C2", "10"), ("A3", "West"), ("B3", "Pen"), ("C3", "20"),
            ("A4", "East"), ("B4", "Ink"), ("C4", "5"),
        ]);
        let pivot = serde_json::json!({ "id": "p", "source": "Sheet1!A1:C4", "r": 0, "c": 5, "rows": ["Region"], "cols": ["Product"], "values": [{ "field": "Sales", "func": "sum" }] });
        crate::ops::apply(&mut wb, &[serde_json::json!({ "op": "pivot", "sheet": 0, "id": "p", "pivot": pivot })]).unwrap();
        assert_eq!(eval(&wb, "=GETPIVOTDATA(\"Sales\",F1)"), Value::Num(35.0));
        assert_eq!(eval(&wb, "=GETPIVOTDATA(\"Sum of Sales\",F1,\"Region\",\"East\")"), Value::Num(15.0));
        assert_eq!(eval(&wb, "=GETPIVOTDATA(\"Sales\",F1,\"Region\",\"East\",\"Product\",\"Ink\")"), Value::Num(5.0));
        assert_eq!(eval(&wb, "=GETPIVOTDATA(\"Sales\",F1,\"Region\",\"North\")"), Value::Err(ErrKind::Ref));
        assert_eq!(eval(&wb, "=GETPIVOTDATA(\"Sales\",A1)"), Value::Err(ErrKind::Ref));
    }

    #[test]
    fn what_if_through_a_function() {
        let wb = doc(&[
            ("A1", "2"), ("A2", "3"), ("A3", "=A1*A2+1"), ("A4", "=A3*10"), ("B1", "5"), ("B2", "7"), ("C1", "=MULTIPLE.OPERATIONS(A4,A1,B1)"),
            ("C2", "=MULTIPLE.OPERATIONS(A4,A1,B1,A2,B2)"),
        ]);
        assert_eq!(wb.doc.sheets[0].value(0, 2), &Value::Num(160.0));
        assert_eq!(wb.doc.sheets[0].value(1, 2), &Value::Num(360.0));
    }
}
