//! Text functions.

use super::criteria::wildcard;
use super::{arity, to_num, to_str, Arr, Ctx, V};
use crate::formula::Expr;
use crate::numfmt;
use crate::tri;
use crate::value::ErrKind;

pub const NAMES: &[&str] = &[
    "LEN", "LEFT", "RIGHT", "MID", "LOWER", "UPPER", "PROPER", "TRIM", "CLEAN", "CONCAT", "CONCATENATE", "TEXTJOIN", "TEXT", "VALUE",
    "NUMBERVALUE", "FIND", "SEARCH", "REPLACE", "SUBSTITUTE", "REPT", "EXACT", "CHAR", "CODE", "UNICHAR", "UNICODE", "FIXED", "DOLLAR", "T",
    "TEXTBEFORE", "TEXTAFTER", "TEXTSPLIT", "LENB", "LEFTB", "RIGHTB", "MIDB", "FINDB", "SEARCHB", "REPLACEB", "VALUETOTEXT", "ARRAYTOTEXT",
];

type RS = Result<String, ErrKind>;

/// Width in "bytes" of a character for the *B functions (double-byte for wide characters).
fn bw(c: char) -> usize {
    if (c as u32) < 0x80 {
        1
    } else {
        2
    }
}

/// A function of scalar arguments lifted over arrays. `min` required, `max` total.
fn lifted(ctx: &Ctx, args: &[Expr], min: usize, max: usize, f: &dyn Fn(&[V]) -> V) -> V {
    if let Some(e) = arity(args, min, max) {
        return e;
    }
    ctx.lift_args(args, &|v| {
        if let Some(e) = v.iter().find_map(|x| x.err()) {
            return V::Err(e);
        }
        f(v)
    })
}

fn s(v: &V) -> RS {
    to_str(v)
}
fn n(v: &V) -> Result<f64, ErrKind> {
    to_num(v)
}
fn opt_n(v: &[V], i: usize, d: f64) -> Result<f64, ErrKind> {
    match v.get(i) {
        None | Some(V::Empty) => Ok(d),
        Some(x) => to_num(x),
    }
}

fn out(r: RS) -> V {
    match r {
        Ok(s) => V::Str(s),
        Err(e) => V::Err(e),
    }
}

fn left(t: &str, k: f64, bytes: bool) -> RS {
    if k < 0.0 {
        return Err(ErrKind::Value);
    }
    let k = k.trunc() as usize;
    if bytes {
        let mut w = 0;
        Ok(t.chars().take_while(|c| {
            w += bw(*c);
            w <= k
        })
        .collect())
    } else {
        Ok(t.chars().take(k).collect())
    }
}

fn right(t: &str, k: f64, bytes: bool) -> RS {
    if k < 0.0 {
        return Err(ErrKind::Value);
    }
    let k = k.trunc() as usize;
    let chars: Vec<char> = t.chars().collect();
    if bytes {
        let mut w = 0;
        let mut start = chars.len();
        while start > 0 && w + bw(chars[start - 1]) <= k {
            w += bw(chars[start - 1]);
            start -= 1;
        }
        Ok(chars[start..].iter().collect())
    } else {
        Ok(chars[chars.len().saturating_sub(k)..].iter().collect())
    }
}

fn mid(t: &str, start: f64, k: f64, bytes: bool) -> RS {
    if start < 1.0 || k < 0.0 {
        return Err(ErrKind::Value);
    }
    let (start, k) = (start.trunc() as usize, k.trunc() as usize);
    if bytes {
        let mut out = String::new();
        let mut pos = 1;
        for c in t.chars() {
            let w = bw(c);
            if pos >= start && pos + w <= start + k {
                out.push(c);
            }
            pos += w;
        }
        Ok(out)
    } else {
        Ok(t.chars().skip(start - 1).take(k).collect())
    }
}

/// 1-based char position of `needle` in `hay` from `start`.
fn find(needle: &str, hay: &str, start: f64, case: bool, wild: bool) -> Result<f64, ErrKind> {
    let hay_chars: Vec<char> = hay.chars().collect();
    if start < 1.0 || start.trunc() as usize > hay_chars.len() + 1 {
        return Err(ErrKind::Value);
    }
    let start = start.trunc() as usize - 1;
    if needle.is_empty() {
        return Ok(start as f64 + 1.0);
    }
    let (h, nd) = if case { (hay.to_string(), needle.to_string()) } else { (hay.to_lowercase(), needle.to_lowercase()) };
    let hc: Vec<char> = h.chars().collect();
    if wild && needle.contains(['*', '?', '~']) {
        // The shortest match at each start.
        for i in start..hc.len() {
            for j in i..=hc.len() {
                let sub: String = hc[i..j].iter().collect();
                if wildcard(&nd, &sub) {
                    return Ok(i as f64 + 1.0);
                }
            }
        }
        return Err(ErrKind::Value);
    }
    let ndc: Vec<char> = nd.chars().collect();
    if ndc.len() > hc.len() {
        return Err(ErrKind::Value);
    }
    for i in start..=hc.len() - ndc.len() {
        if hc[i..i + ndc.len()] == ndc[..] {
            return Ok(i as f64 + 1.0);
        }
    }
    Err(ErrKind::Value)
}

/// Char position → byte position for the *B find functions.
fn char_to_bytes(t: &str, pos: f64) -> f64 {
    let k = pos as usize - 1;
    t.chars().take(k).map(bw).sum::<usize>() as f64 + 1.0
}

fn replace(t: &str, start: f64, k: f64, new: &str) -> RS {
    if start < 1.0 || k < 0.0 {
        return Err(ErrKind::Value);
    }
    let chars: Vec<char> = t.chars().collect();
    let st = (start.trunc() as usize - 1).min(chars.len());
    let en = (st + k.trunc() as usize).min(chars.len());
    let mut out: String = chars[..st].iter().collect();
    out.push_str(new);
    out.extend(chars[en..].iter());
    Ok(out)
}

fn substitute(t: &str, old: &str, new: &str, inst: Option<f64>) -> RS {
    if old.is_empty() {
        return Ok(t.to_string());
    }
    match inst {
        None => Ok(t.replace(old, new)),
        Some(i) => {
            if i < 1.0 {
                return Err(ErrKind::Value);
            }
            let i = i.trunc() as usize;
            let mut count = 0;
            let mut out = String::new();
            let mut rest = t;
            while let Some(p) = rest.find(old) {
                count += 1;
                out.push_str(&rest[..p]);
                if count == i {
                    out.push_str(new);
                } else {
                    out.push_str(old);
                }
                rest = &rest[p + old.len()..];
            }
            out.push_str(rest);
            Ok(out)
        }
    }
}

fn proper(t: &str) -> String {
    let mut out = String::with_capacity(t.len());
    let mut prev_letter = false;
    for c in t.chars() {
        if c.is_alphabetic() {
            if prev_letter {
                out.extend(c.to_lowercase());
            } else {
                out.extend(c.to_uppercase());
            }
            prev_letter = true;
        } else {
            out.push(c);
            prev_letter = false;
        }
    }
    out
}

fn fixed(x: f64, dec: f64, no_commas: bool) -> String {
    let dec = dec.trunc().min(127.0) as i32;
    let r = super::math::round_to(x, dec as f64);
    let d = dec.max(0) as usize;
    let code = if no_commas {
        if d > 0 {
            format!("0.{}", "0".repeat(d))
        } else {
            "0".into()
        }
    } else if d > 0 {
        format!("#,##0.{}", "0".repeat(d))
    } else {
        "#,##0".into()
    };
    numfmt::format_number(r, &code).text
}

/// Delimiters: a text or an array of texts.
fn delims(ctx: &Ctx, e: Option<&Expr>) -> Result<Vec<String>, ErrKind> {
    match e {
        None | Some(Expr::Missing) => Ok(Vec::new()),
        Some(e) => {
            let a = ctx.to_arr(ctx.eval(e));
            a.data.iter().map(to_str).collect()
        }
    }
}

/// Byte offset of the `inst`-th match of any delimiter (negative counts from the end).
fn nth_delim(t: &str, ds: &[String], inst: i64, case_insens: bool) -> Option<(usize, usize)> {
    let hay = if case_insens { t.to_lowercase() } else { t.to_string() };
    let mut hits: Vec<(usize, usize)> = Vec::new();
    let mut i = 0;
    while i <= hay.len() {
        let mut found = None;
        for d in ds {
            let d = if case_insens { d.to_lowercase() } else { d.clone() };
            if !d.is_empty() && hay[i..].starts_with(&d) {
                found = Some(d.len());
                break;
            }
        }
        match found {
            Some(len) => {
                hits.push((i, len));
                i += len;
            }
            None => {
                i += hay[i..].chars().next().map_or(1, |c| c.len_utf8());
            }
        }
    }
    if inst > 0 {
        hits.get(inst as usize - 1).copied()
    } else {
        let k = hits.len() as i64 + inst;
        if k >= 0 {
            hits.get(k as usize).copied()
        } else {
            None
        }
    }
}

fn text_before_after(ctx: &Ctx, args: &[Expr], before: bool) -> V {
    if let Some(e) = arity(args, 2, 6) {
        return e;
    }
    let t = tri!(ctx.text(&args[0]));
    let ds = tri!(delims(ctx, args.get(1)));
    let inst = tri!(ctx.opt_num(args, 2, 1.0)) as i64;
    let mode = tri!(ctx.opt_num(args, 3, 0.0)) != 0.0;
    let match_end = tri!(ctx.opt_num(args, 4, 0.0)) != 0.0;
    if inst == 0 {
        return V::Err(ErrKind::Value);
    }
    if ds.iter().all(|d| d.is_empty()) {
        return V::Str(if before { String::new() } else { t });
    }
    let hit = nth_delim(&t, &ds, inst, mode).or({
        if match_end {
            if inst > 0 {
                Some((t.len(), 0))
            } else {
                Some((0, 0))
            }
        } else {
            None
        }
    });
    match hit {
        Some((pos, len)) => V::Str(if before { t[..pos].to_string() } else { t[pos + len..].to_string() }),
        None => match args.get(5) {
            Some(e) if !matches!(e, Expr::Missing) => ctx.eval(e),
            _ => V::Err(ErrKind::NA),
        },
    }
}

fn split_by(t: &str, ds: &[String], case_insens: bool) -> Vec<String> {
    if ds.iter().all(|d| d.is_empty()) {
        return vec![t.to_string()];
    }
    let mut out = Vec::new();
    let mut rest = t;
    while let Some((p, len)) = nth_delim(rest, ds, 1, case_insens) {
        out.push(rest[..p].to_string());
        rest = &rest[p + len..];
    }
    out.push(rest.to_string());
    out
}

fn textsplit(ctx: &Ctx, args: &[Expr]) -> V {
    if let Some(e) = arity(args, 2, 6) {
        return e;
    }
    let t = tri!(ctx.text(&args[0]));
    let cd = tri!(delims(ctx, args.get(1)));
    let rd = tri!(delims(ctx, args.get(2)));
    let ignore = tri!(ctx.opt_bool(args, 3, false));
    let mode = tri!(ctx.opt_num(args, 4, 0.0)) != 0.0;
    let pad = match args.get(5) {
        Some(e) if !matches!(e, Expr::Missing) => ctx.scalar(e),
        _ => V::Err(ErrKind::NA),
    };
    let rows: Vec<String> = if rd.is_empty() { vec![t] } else { split_by(&t, &rd, mode) };
    let mut grid: Vec<Vec<String>> = Vec::new();
    for r in rows {
        if ignore && r.is_empty() {
            continue;
        }
        let mut cells = split_by(&r, &cd, mode);
        if ignore {
            cells.retain(|c| !c.is_empty());
        }
        grid.push(cells);
    }
    if grid.is_empty() {
        return V::Err(ErrKind::Calc);
    }
    let w = grid.iter().map(|r| r.len()).max().unwrap_or(1);
    let mut a = Arr::filled(grid.len(), w, pad);
    for (i, row) in grid.into_iter().enumerate() {
        for (j, c) in row.into_iter().enumerate() {
            a.data[i * w + j] = V::Str(c);
        }
    }
    V::arr(a)
}

fn value_text(v: &V, strict: bool) -> String {
    match v {
        V::Str(s) => {
            if strict {
                format!("\"{}\"", s.replace('"', "\"\""))
            } else {
                s.clone()
            }
        }
        V::Err(e) => e.text().into(),
        other => to_str(other).unwrap_or_default(),
    }
}

fn number_value(t: &str, dec: &str, group: &str) -> Result<f64, ErrKind> {
    let dec = dec.chars().next().unwrap_or('.');
    let group = group.chars().next().unwrap_or(',');
    let mut s: String = t.chars().filter(|c| !c.is_whitespace() && *c != group).collect();
    if dec != '.' {
        s = s.replace(dec, ".");
    }
    if s.is_empty() {
        return Ok(0.0);
    }
    let mut pct = 0;
    while s.ends_with('%') {
        s.pop();
        pct += 1;
    }
    let v: f64 = s.parse().map_err(|_| ErrKind::Value)?;
    Ok(v / 100f64.powi(pct))
}

pub fn call(ctx: &Ctx, name: &str, args: &[Expr]) -> Option<V> {
    if !NAMES.contains(&name) {
        return None;
    }
    Some(dispatch(ctx, name, args))
}

fn dispatch(ctx: &Ctx, name: &str, args: &[Expr]) -> V {
    match name {
        "LEN" => lifted(ctx, args, 1, 1, &|v| match s(&v[0]) {
            Ok(t) => V::Num(t.chars().count() as f64),
            Err(e) => V::Err(e),
        }),
        "LENB" => lifted(ctx, args, 1, 1, &|v| match s(&v[0]) {
            Ok(t) => V::Num(t.chars().map(bw).sum::<usize>() as f64),
            Err(e) => V::Err(e),
        }),
        "LEFT" | "LEFTB" => {
            let b = name == "LEFTB";
            lifted(ctx, args, 1, 2, &|v| out(s(&v[0]).and_then(|t| left(&t, opt_n(v, 1, 1.0)?, b))))
        }
        "RIGHT" | "RIGHTB" => {
            let b = name == "RIGHTB";
            lifted(ctx, args, 1, 2, &|v| out(s(&v[0]).and_then(|t| right(&t, opt_n(v, 1, 1.0)?, b))))
        }
        "MID" | "MIDB" => {
            let b = name == "MIDB";
            lifted(ctx, args, 3, 3, &|v| out(s(&v[0]).and_then(|t| mid(&t, n(&v[1])?, n(&v[2])?, b))))
        }
        "LOWER" => lifted(ctx, args, 1, 1, &|v| out(s(&v[0]).map(|t| t.to_lowercase()))),
        "UPPER" => lifted(ctx, args, 1, 1, &|v| out(s(&v[0]).map(|t| t.to_uppercase()))),
        "PROPER" => lifted(ctx, args, 1, 1, &|v| out(s(&v[0]).map(|t| proper(&t)))),
        "TRIM" => lifted(ctx, args, 1, 1, &|v| out(s(&v[0]).map(|t| t.split(' ').filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" ")))),
        "CLEAN" => lifted(ctx, args, 1, 1, &|v| out(s(&v[0]).map(|t| t.chars().filter(|c| (*c as u32) >= 32).collect()))),
        "CONCATENATE" => {
            if args.is_empty() {
                return V::Err(ErrKind::Value);
            }
            ctx.lift_args(args, &|v| {
                let mut o = String::new();
                for x in v {
                    match s(x) {
                        Ok(t) => o.push_str(&t),
                        Err(e) => return V::Err(e),
                    }
                }
                V::Str(o)
            })
        }
        "CONCAT" | "TEXTJOIN" => {
            let (delim, ignore, items) = if name == "TEXTJOIN" {
                if args.len() < 3 {
                    return V::Err(ErrKind::Value);
                }
                let d = ctx.to_arr(ctx.eval(&args[0]));
                let ds: Vec<String> = tri!(d.data.iter().map(to_str).collect::<Result<_, _>>());
                (ds, tri!(ctx.boolean(&args[1])), &args[2..])
            } else {
                (vec![String::new()], false, args)
            };
            let mut parts: Vec<String> = Vec::new();
            for a in items {
                let v = ctx.eval(a);
                let vals: Vec<V> = match v {
                    V::Ref(_) | V::Arr(_) => ctx.to_arr(v).data,
                    other => vec![other],
                };
                for x in vals {
                    let t = tri!(to_str(&x));
                    if ignore && t.is_empty() {
                        continue;
                    }
                    parts.push(t);
                }
            }
            let mut o = String::new();
            for (i, p) in parts.iter().enumerate() {
                if i > 0 && !delim.is_empty() {
                    o.push_str(&delim[(i - 1) % delim.len()]);
                }
                o.push_str(p);
            }
            if o.chars().count() > 32767 {
                return V::Err(ErrKind::Value);
            }
            V::Str(o)
        }
        "TEXT" => lifted(ctx, args, 2, 2, &|v| {
            let code = match s(&v[1]) {
                Ok(c) => c,
                Err(e) => return V::Err(e),
            };
            match &v[0] {
                V::Str(t) => match numfmt::parse_number_text(t, 2000) {
                    Some((x, _)) => V::Str(numfmt::format_number(x, &code).text),
                    None => V::Str(numfmt::format_text(t, &code).text),
                },
                V::Bool(b) => V::Str(if *b { "TRUE" } else { "FALSE" }.into()),
                other => match n(other) {
                    Ok(x) => V::Str(numfmt::format_number(x, &code).text),
                    Err(e) => V::Err(e),
                },
            }
        }),
        "VALUE" => lifted(ctx, args, 1, 1, &|v| match &v[0] {
            V::Num(x) => V::Num(*x),
            V::Empty => V::Num(0.0),
            V::Bool(_) => V::Err(ErrKind::Value),
            other => match s(other) {
                Ok(t) => match numfmt::parse_number_text(&t, 2000) {
                    Some((x, _)) => V::Num(x),
                    None => V::Err(ErrKind::Value),
                },
                Err(e) => V::Err(e),
            },
        }),
        "NUMBERVALUE" => lifted(ctx, args, 1, 3, &|v| {
            let t = match s(&v[0]) {
                Ok(t) => t,
                Err(e) => return V::Err(e),
            };
            let d = v.get(1).map(|x| s(x).unwrap_or_default()).filter(|x| !x.is_empty()).unwrap_or(".".into());
            let g = v.get(2).map(|x| s(x).unwrap_or_default()).filter(|x| !x.is_empty()).unwrap_or(",".into());
            V::from_result(number_value(&t, &d, &g))
        }),
        "FIND" | "SEARCH" | "FINDB" | "SEARCHB" => {
            let case = name.starts_with("FIND");
            let bytes = name.ends_with('B');
            lifted(ctx, args, 2, 3, &|v| {
                let (nd, hay) = match (s(&v[0]), s(&v[1])) {
                    (Ok(a), Ok(b)) => (a, b),
                    (Err(e), _) | (_, Err(e)) => return V::Err(e),
                };
                let st = match opt_n(v, 2, 1.0) {
                    Ok(x) => x,
                    Err(e) => return V::Err(e),
                };
                match find(&nd, &hay, st, case, !case) {
                    Ok(p) => V::Num(if bytes { char_to_bytes(&hay, p) } else { p }),
                    Err(e) => V::Err(e),
                }
            })
        }
        "REPLACE" | "REPLACEB" => lifted(ctx, args, 4, 4, &|v| {
            out((|| {
                let t = s(&v[0])?;
                let (st, k) = (n(&v[1])?, n(&v[2])?);
                let new = s(&v[3])?;
                replace(&t, st, k, &new)
            })())
        }),
        "SUBSTITUTE" => lifted(ctx, args, 3, 4, &|v| {
            out((|| {
                let inst = match v.get(3) {
                    None | Some(V::Empty) => None,
                    Some(x) => Some(n(x)?),
                };
                substitute(&s(&v[0])?, &s(&v[1])?, &s(&v[2])?, inst)
            })())
        }),
        "REPT" => lifted(ctx, args, 2, 2, &|v| {
            out((|| {
                let t = s(&v[0])?;
                let k = n(&v[1])?;
                if k < 0.0 || t.chars().count() as f64 * k > 32767.0 {
                    return Err(ErrKind::Value);
                }
                Ok(t.repeat(k.trunc() as usize))
            })())
        }),
        "EXACT" => lifted(ctx, args, 2, 2, &|v| match (s(&v[0]), s(&v[1])) {
            (Ok(a), Ok(b)) => V::Bool(a == b),
            (Err(e), _) | (_, Err(e)) => V::Err(e),
        }),
        "CHAR" | "UNICHAR" => {
            let uni = name == "UNICHAR";
            lifted(ctx, args, 1, 1, &|v| match n(&v[0]) {
                Ok(x) => {
                    let k = x.trunc() as i64;
                    if k < 1 || (!uni && k > 255) || k > 0x10FFFF {
                        return V::Err(ErrKind::Value);
                    }
                    match char::from_u32(k as u32) {
                        Some(c) => V::Str(c.to_string()),
                        None => V::Err(ErrKind::Value),
                    }
                }
                Err(e) => V::Err(e),
            })
        }
        "CODE" | "UNICODE" => lifted(ctx, args, 1, 1, &|v| match s(&v[0]) {
            Ok(t) => match t.chars().next() {
                Some(c) => V::Num(c as u32 as f64),
                None => V::Err(ErrKind::Value),
            },
            Err(e) => V::Err(e),
        }),
        "FIXED" => lifted(ctx, args, 1, 3, &|v| {
            let x = match n(&v[0]) {
                Ok(x) => x,
                Err(e) => return V::Err(e),
            };
            let d = opt_n(v, 1, 2.0).unwrap_or(2.0);
            let nc = matches!(v.get(2), Some(V::Bool(true))) || matches!(v.get(2), Some(V::Num(k)) if *k != 0.0);
            V::Str(fixed(x, d, nc))
        }),
        "DOLLAR" => lifted(ctx, args, 1, 2, &|v| {
            let x = match n(&v[0]) {
                Ok(x) => x,
                Err(e) => return V::Err(e),
            };
            let d = opt_n(v, 1, 2.0).unwrap_or(2.0).trunc();
            let r = super::math::round_to(x, d);
            let dd = d.max(0.0) as usize;
            let body = if dd > 0 { format!("#,##0.{}", "0".repeat(dd)) } else { "#,##0".into() };
            V::Str(numfmt::format_number(r, &format!("${body};(${body})")).text)
        }),
        "T" => match args.first().map(|a| ctx.scalar(a)) {
            Some(V::Str(t)) => V::Str(t),
            Some(V::Err(e)) => V::Err(e),
            _ => V::Str(String::new()),
        },
        "TEXTBEFORE" => text_before_after(ctx, args, true),
        "TEXTAFTER" => text_before_after(ctx, args, false),
        "TEXTSPLIT" => textsplit(ctx, args),
        "VALUETOTEXT" => {
            if let Some(e) = arity(args, 1, 2) {
                return e;
            }
            let strict = tri!(ctx.opt_num(args, 1, 0.0)) == 1.0;
            let v = ctx.val(&args[0]);
            ctx.lift(vec![v], &|x| V::Str(value_text(&x[0], strict)))
        }
        "ARRAYTOTEXT" => {
            if let Some(e) = arity(args, 1, 2) {
                return e;
            }
            let strict = tri!(ctx.opt_num(args, 1, 0.0)) == 1.0;
            let a = ctx.to_arr(ctx.eval(&args[0]));
            if strict {
                let rows: Vec<String> = (0..a.rows).map(|r| a.row(r).iter().map(|x| value_text(x, true)).collect::<Vec<_>>().join(",")).collect();
                V::Str(format!("{{{}}}", rows.join(";")))
            } else {
                V::Str(a.data.iter().map(|x| value_text(x, false)).collect::<Vec<_>>().join(", "))
            }
        }
        _ => V::Err(ErrKind::Name),
    }
}

#[cfg(test)]
mod tests {
    use crate::eval::testutil::{doc, eval};
    use crate::value::{ErrKind, Value};

    fn st(s: &str) -> Value {
        Value::Str(s.into())
    }

    #[test]
    fn text() {
        let wb = doc(&[("A1", "Hello World"), ("A2", "  a  b  "), ("A3", "1234.567"), ("A4", "한글abc"), ("B1", "x"), ("B2", ""), ("B3", "z")]);
        assert_eq!(eval(&wb, "=LEN(A1)"), Value::Num(11.0));
        assert_eq!(eval(&wb, "=LEN(A4)"), Value::Num(5.0));
        assert_eq!(eval(&wb, "=LENB(A4)"), Value::Num(7.0));
        assert_eq!(eval(&wb, "=LEFT(A1,5)"), st("Hello"));
        assert_eq!(eval(&wb, "=LEFT(A1)"), st("H"));
        assert_eq!(eval(&wb, "=RIGHT(A1,5)"), st("World"));
        assert_eq!(eval(&wb, "=MID(A1,7,3)"), st("Wor"));
        assert_eq!(eval(&wb, "=LEFTB(A4,4)"), st("한글"));
        assert_eq!(eval(&wb, "=MIDB(A4,5,2)"), st("ab"));
        assert_eq!(eval(&wb, "=LEFT(A1,-1)"), Value::Err(ErrKind::Value));
        assert_eq!(eval(&wb, "=LOWER(A1)"), st("hello world"));
        assert_eq!(eval(&wb, "=UPPER(A1)"), st("HELLO WORLD"));
        assert_eq!(eval(&wb, "=PROPER(\"hello wORLD o'neil\")"), st("Hello World O'Neil"));
        assert_eq!(eval(&wb, "=TRIM(A2)"), st("a b"));
        assert_eq!(eval(&wb, "=CLEAN(\"a\"&CHAR(10)&\"b\")"), st("ab"));
        assert_eq!(eval(&wb, "=CONCAT(B1:B3,1)"), st("xz1"));
        assert_eq!(eval(&wb, "=CONCATENATE(\"a\",1,TRUE)"), st("a1TRUE"));
        assert_eq!(eval(&wb, "=TEXTJOIN(\"-\",TRUE,B1:B3)"), st("x-z"));
        assert_eq!(eval(&wb, "=TEXTJOIN(\"-\",FALSE,B1:B3)"), st("x--z"));
        assert_eq!(eval(&wb, "=TEXT(A3,\"#,##0.00\")"), st("1,234.57"));
        assert_eq!(eval(&wb, "=TEXT(0.25,\"0%\")"), st("25%"));
        assert_eq!(eval(&wb, "=TEXT(DATE(2026,12,18),\"yyyy-mm-dd ddd\")"), st("2026-12-18 Fri"));
        assert_eq!(eval(&wb, "=VALUE(\"1,234\")"), Value::Num(1234.0));
        assert_eq!(eval(&wb, "=VALUE(\"50%\")"), Value::Num(0.5));
        assert_eq!(eval(&wb, "=VALUE(\"abc\")"), Value::Err(ErrKind::Value));
        assert_eq!(eval(&wb, "=NUMBERVALUE(\"1.234,5\",\",\",\".\")"), Value::Num(1234.5));
        assert_eq!(eval(&wb, "=FIND(\"o\",A1)"), Value::Num(5.0));
        assert_eq!(eval(&wb, "=FIND(\"o\",A1,6)"), Value::Num(8.0));
        assert_eq!(eval(&wb, "=FIND(\"O\",A1)"), Value::Err(ErrKind::Value));
        assert_eq!(eval(&wb, "=SEARCH(\"O\",A1)"), Value::Num(5.0));
        assert_eq!(eval(&wb, "=SEARCH(\"w*d\",A1)"), Value::Num(7.0));
        assert_eq!(eval(&wb, "=FINDB(\"a\",A4)"), Value::Num(5.0));
        assert_eq!(eval(&wb, "=REPLACE(A1,1,5,\"Bye\")"), st("Bye World"));
        assert_eq!(eval(&wb, "=SUBSTITUTE(\"a-b-c\",\"-\",\"+\")"), st("a+b+c"));
        assert_eq!(eval(&wb, "=SUBSTITUTE(\"a-b-c\",\"-\",\"+\",2)"), st("a-b+c"));
        assert_eq!(eval(&wb, "=REPT(\"ab\",3)"), st("ababab"));
        assert_eq!(eval(&wb, "=EXACT(\"a\",\"A\")"), Value::Bool(false));
        assert_eq!(eval(&wb, "=CHAR(65)"), st("A"));
        assert_eq!(eval(&wb, "=CODE(\"A\")"), Value::Num(65.0));
        assert_eq!(eval(&wb, "=UNICHAR(54620)"), st("한"));
        assert_eq!(eval(&wb, "=UNICODE(\"한\")"), Value::Num(54620.0));
        assert_eq!(eval(&wb, "=FIXED(1234.567,1)"), st("1,234.6"));
        assert_eq!(eval(&wb, "=FIXED(1234.567,-2,TRUE)"), st("1200"));
        assert_eq!(eval(&wb, "=DOLLAR(-1234.567)"), st("($1,234.57)"));
        assert_eq!(eval(&wb, "=T(A1)"), st("Hello World"));
        assert_eq!(eval(&wb, "=T(5)"), st(""));
        assert_eq!(eval(&wb, "=TEXTBEFORE(\"a.b.c\",\".\")"), st("a"));
        assert_eq!(eval(&wb, "=TEXTBEFORE(\"a.b.c\",\".\",-1)"), st("a.b"));
        assert_eq!(eval(&wb, "=TEXTAFTER(\"a.b.c\",\".\",2)"), st("c"));
        assert_eq!(eval(&wb, "=TEXTAFTER(\"abc\",\".\")"), Value::Err(ErrKind::NA));
        assert_eq!(eval(&wb, "=TEXTAFTER(\"aXb\",\"x\",1,1)"), st("b"));
        assert_eq!(eval(&wb, "=COLUMNS(TEXTSPLIT(\"a,b,c\",\",\"))"), Value::Num(3.0));
        assert_eq!(eval(&wb, "=ROWS(TEXTSPLIT(\"a,b;c,d\",\",\",\";\"))"), Value::Num(2.0));
        assert_eq!(eval(&wb, "=INDEX(TEXTSPLIT(\"a,b;c\",\",\",\";\"),2,2)"), Value::Err(ErrKind::NA));
        assert_eq!(eval(&wb, "=ARRAYTOTEXT({1,\"a\";2,\"b\"},1)"), st("{1,\"a\";2,\"b\"}"));
        assert_eq!(eval(&wb, "=ARRAYTOTEXT({1,2})"), st("1, 2"));
        assert_eq!(eval(&wb, "=VALUETOTEXT(\"x\",1)"), st("\"x\""));
        assert_eq!(eval(&wb, "=\"a\"&1.5&TRUE"), st("a1.5TRUE"));
        assert_eq!(eval(&wb, "=SUM(LEN({\"ab\",\"c\"}))"), Value::Num(3.0));
    }
}
