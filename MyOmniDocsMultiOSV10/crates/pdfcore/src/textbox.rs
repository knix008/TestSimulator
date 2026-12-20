//! Text edited by the paragraph: what stands in a paragraph, with its looks; and a paragraph (or a new
//! text box) set anew, its lines broken to the width.

use crate::content::{color_hex, n, parse_color, rgb_op};
use crate::edit::{cm, overlay};
use crate::fonts::{find, page_font, Query, Writer};
use crate::geom::View;
use crate::layout::{self, Block, Para, Scene};
use crate::obj::Model;
use crate::sfnt::Face;
use crate::text::r2;
use hayro::hayro_syntax::page::Page;
use serde_json::{json, Value};
use std::sync::Arc;

fn rgb(c: [u8; 3]) -> String {
    color_hex(c.map(|v| f64::from(v) / 255.0))
}

/// The usual extra space between the letters of these lines (one look, no word gaps), 0 without any.
fn spacing(s: &Scene, letters: &[usize]) -> f64 {
    let mut gaps: Vec<f64> = letters
        .windows(2)
        .filter_map(|w| {
            let (a, b) = (&s.letters[w[0]], &s.letters[w[1]]);
            let words = |t: &str| t.trim().is_empty();
            (a.style == b.style && (a.y - b.y).abs() < 0.5 && b.x > a.x && !words(&a.text) && !words(&b.text)).then(|| b.x - a.x - a.w)
        })
        .collect();
    if gaps.len() < 3 {
        return 0.0;
    }
    gaps.sort_by(|a, b| a.total_cmp(b));
    let (size, mid) = (s.letters[letters[0]].size, gaps[gaps.len() / 2]);
    // Pairs set closer (kerning) differ from letter to letter; set spacing is the same nearly everywhere.
    let same = gaps.iter().filter(|g| (*g - mid).abs() < size * 0.012).count();
    if mid.abs() > size * 0.015 && mid < size && same * 10 >= gaps.len() * 7 { (mid * 100.0).round() / 100.0 } else { 0.0 }
}

fn para_json(s: &Scene, p: &Para, cell: bool) -> Option<Value> {
    let r = p.lines.iter().map(|l| l.r).reduce(|a, b| [a[0].min(b[0]), a[1].min(b[1]), a[2].max(b[2]), a[3].max(b[3])])?;
    let mut runs: Vec<(usize, i64, String)> = Vec::new();
    let mut of: Vec<Vec<usize>> = Vec::new();
    let wide = spacing(s, &p.lines.iter().flat_map(|l| l.l.iter().copied()).collect::<Vec<_>>());
    for (k, l) in p.lines.iter().enumerate() {
        for (j, &i) in l.l.iter().enumerate() {
            let g = &s.letters[i];
            let mut t = String::new();
            if j > 0 && layout::space_between(s, l.l[j - 1], i) && s.letters[i].x - s.letters[l.l[j - 1]].x - s.letters[l.l[j - 1]].w > wide + 0.12 * g.size {
                t.push(' ');
            }
            t += &g.text;
            let size = (g.size * 2.0).round() as i64;
            match runs.last_mut().filter(|r| r.0 == g.style && r.1 == size || t.trim().is_empty()) {
                Some(r) => r.2 += &t,
                None => {
                    runs.push((g.style, size, t));
                    of.push(Vec::new());
                }
            }
            if let Some(o) = of.last_mut() {
                o.push(i);
            }
        }
        if k + 1 < p.lines.len() {
            // Lines run on: a space, unless the script has none there or the word was divided.
            let last = runs.last_mut()?;
            let next = p.lines[k + 1].l.first().map(|&i| s.letters[i].text.clone()).unwrap_or_default();
            let (a, b) = (last.2.chars().last(), next.chars().next());
            if a == Some('-') && b.is_some_and(char::is_lowercase) {
                last.2.pop();
            } else if a.is_some_and(|c| !c.is_whitespace()) && !(a.is_some_and(ideograph) && b.is_some_and(ideograph)) {
                last.2.push(' ');
            }
        }
    }
    let pitch = if p.lines.len() > 1 { (p.lines[p.lines.len() - 1].y - p.lines[0].y) / (p.lines.len() - 1) as f64 } else { p.lines[0].size * 1.3 };
    let col = p.col;
    let (left, right) = (p.lines.iter().map(|l| l.r[0] - col[0]).fold(f64::MAX, f64::min), p.lines.iter().map(|l| col[1] - l.r[2]).fold(f64::MAX, f64::min));
    let even = |f: &dyn Fn(&layout::Line) -> f64| {
        let v: Vec<f64> = p.lines.iter().map(f).collect();
        v.iter().copied().fold(f64::MIN, f64::max) - v.iter().copied().fold(f64::MAX, f64::min) < 2.0
    };
    let leftward = crate::shape::from_right(&runs.iter().map(|r| r.2.as_str()).collect::<String>());
    let align = if p.lines.iter().all(|l| ((l.r[0] - col[0]) - (col[1] - l.r[2])).abs() < 3.0 && l.r[0] - col[0] > l.size) {
        "center"
    } else if (left > right + 12.0 || leftward) && even(&|l| l.r[2]) {
        "right"
    } else if p.lines.len() > 2 && {
        let body = &p.lines[..p.lines.len() - 1];
        let hi = body.iter().map(|l| l.r[2]).fold(f64::MIN, f64::max);
        body.iter().all(|l| hi - l.r[2] < 2.0)
    } {
        "justify"
    } else {
        "left"
    };
    let indent = match p.lines.len() > 1 && align != "center" {
        true if leftward => p.lines[1].r[2] - p.lines[0].r[2],
        true => p.lines[0].r[0] - p.lines[1].r[0],
        false => 0.0,
    };
    let width = (col[1] - r[0]).max(r[2] - r[0]);
    Some(json!({
        "dir": if leftward { "rtl" } else { "ltr" },
        "rect": [r2(r[0]), r2(r[1]), r2(if align == "left" || align == "justify" { width } else { r[2] - r[0] }), r2(r[3] - r[1])],
        "lines": p.lines.iter().map(|l| [r2(l.r[0]), r2(l.r[1]), r2(l.r[2] - l.r[0]), r2(l.r[3] - l.r[1])]).collect::<Vec<_>>(),
        "baseline": r2(p.lines[0].y),
        "pitch": r2(pitch),
        "align": align,
        "indent": r2(if indent.abs() < 1.0 { 0.0 } else { indent }),
        "col": col.map(r2),
        "cell": cell,
        "runs": runs.iter().zip(&of).map(|((st, size, t), letters)| {
            let y = &s.styles[*st];
            let gap = if letters.len() > 3 { spacing(s, letters) } else { wide };
            json!({ "text": t, "font": y.font, "size": *size as f64 / 2.0, "bold": y.bold, "italic": y.italic, "color": rgb(y.color), "spacing": gap })
        }).collect::<Vec<_>>(),
    }))
}

/// `pdf.paragraphs { id, page }`: the page's paragraphs (those of tables too) with their places and looks.
pub fn read(page: &Page<'_>, m: &Model, id: u32) -> Vec<Value> {
    let mut s = layout::scan(page, false);
    layout::name_fonts(&mut s, m, id);
    s.rules.retain(|r| r.r.iter().all(|v| v.is_finite()));
    let blocks = layout::blocks(&mut s, &[], &|_, _| false);
    let mut out = Vec::new();
    for b in &blocks {
        match b {
            Block::Para(p) => out.extend(para_json(&s, p, false)),
            Block::Table(t) => t.each_cell(&mut |c| out.extend(c.paras.iter().filter_map(|p| para_json(&s, p, true)))),
            Block::Figure(..) => {}
        }
    }
    out
}

fn ideograph(c: char) -> bool {
    matches!(c as u32, 0x3040..=0x30ff | 0x3400..=0x9fff | 0xf900..=0xfaff | 0x20000..=0x3ffff)
}

struct Run {
    text: String,
    face: Option<Arc<Face>>,
    bold: bool,
    italic: bool,
    size: f64,
    color: [f64; 3],
    underline: bool,
    /// Extra space after each letter.
    spacing: f64,
}

impl Run {
    /// Width of a letter at the run's size.
    fn width(&self, c: char) -> f64 {
        self.spacing + match &self.face {
            Some(f) => f.width(f.gid(c)) * self.size / 1000.0,
            None => crate::content::width(&crate::content::winansi(&c.to_string()), self.bold) * self.size / 1000.0,
        }
    }
}

fn runs_of(v: &Value) -> Vec<Run> {
    let s = |o: &Value, k: &str| o.get(k).or_else(|| v.get(k)).cloned().unwrap_or(Value::Null);
    let one = [v.clone()];
    let list: &[Value] = v.get("runs").and_then(|r| r.as_array()).map_or(&one, |a| a);
    list.iter()
        .filter_map(|r| {
            let text = r.get("text")?.as_str()?.replace('\r', "").replace('\t', "    ");
            let bold = s(r, "bold").as_bool().unwrap_or(false);
            let italic = s(r, "italic").as_bool().unwrap_or(false);
            let family = s(r, "font").as_str().unwrap_or("").to_string();
            let mut chars: Vec<char> = text.chars().filter(|c| !c.is_whitespace()).collect();
            chars.sort_unstable();
            chars.dedup();
            let chars: String = chars.into_iter().collect();
            let face = if chars.is_empty() && family.is_empty() {
                None
            } else {
                let q = Query { chars: if chars.is_empty() { " ".into() } else { chars.clone() }, bold, italic, family: family.clone(), ..Default::default() };
                // Letters the standard font has, asked for by no name: that one.
                find(&q).filter(|f| !(family.is_empty() && crate::fonts::standard_can_show(&chars) && f.covers(&chars)))
            };
            Some(Run {
                text,
                face,
                bold,
                italic,
                size: s(r, "size").as_f64().unwrap_or(11.0).clamp(1.0, 1000.0),
                color: s(r, "color").as_str().and_then(parse_color).unwrap_or([0.0; 3]),
                underline: s(r, "underline").as_bool().unwrap_or(false),
                spacing: s(r, "spacing").as_f64().unwrap_or(0.0).clamp(-100.0, 100.0),
            })
        })
        .collect()
}

/// A letter: its run and width.
type Letter = (char, usize, f64);

/// Letters broken into lines; `true` where a paragraph ends.
fn break_lines(runs: &[Run], width: f64, indent: f64) -> Vec<(Vec<Letter>, bool)> {
    let all: Vec<Letter> = runs.iter().enumerate().flat_map(|(i, r)| r.text.chars().map(move |c| (c, i, if c == '\n' { 0.0 } else { r.width(c) }))).collect();
    let mut out: Vec<(Vec<Letter>, bool)> = Vec::new();
    let mut line: Vec<Letter> = Vec::new();
    let mut w = 0.0;
    let mut first = true;
    let mut brk: Option<usize> = None;
    for l in all {
        if l.0 == '\n' {
            out.push((std::mem::take(&mut line), true));
            (w, brk, first) = (0.0, None, true);
            continue;
        }
        // A line may end after a space, and on either side of an ideograph.
        if line.last().is_some_and(|p| p.0 == ' ' && l.0 != ' ' || (ideograph(p.0) || ideograph(l.0)) && !"、。，．）」』】!?,.".contains(l.0)) {
            brk = Some(line.len());
        }
        let room = width - if first { indent } else { 0.0 };
        if w + l.2 > room + 0.01 && !line.is_empty() && !l.0.is_whitespace() {
            let at = match brk {
                Some(b) if b > 0 => b,
                _ => line.len(),
            };
            let rest = line.split_off(at);
            while line.last().is_some_and(|x| x.0 == ' ') {
                line.pop();
            }
            out.push((std::mem::replace(&mut line, rest), false));
            w = line.iter().map(|x| x.2).sum();
            first = false;
            brk = None;
        }
        w += l.2;
        line.push(l);
    }
    out.push((line, true));
    out
}

/// `setText { page, rect: [x, y, w, h?], runs: [{ text, font, size, bold, italic, underline, color }], align?, pitch?,
/// indent?, baseline?, erase?: [[x, y, w, h]], flow?: { last, col: [x0, x1] } }`: text broken to the width of `rect`; what stood in `erase`
/// (a paragraph being edited) goes first. Each run may have `spacing` between its letters, in points. With
/// `flow` what stands below in the same column goes along when the text gets taller or shorter: `last` is the
/// baseline of its last line before.
pub fn set(m: &mut Model, v: &Value) -> Result<(), String> {
    let pi = crate::edit::usize_arg(v, "page")?;
    let page = *m.pages.get(pi).ok_or("page out of range")?;
    let rect4 = |v: &Value| -> Vec<f64> { v.as_array().map(|a| a.iter().filter_map(|x| x.as_f64()).collect()).unwrap_or_default() };
    let r = v.get("rect").map(rect4).unwrap_or_default();
    if r.len() < 3 || r[2] < 1.0 {
        return Err("setText.rect must be [x, y, w]".into());
    }
    let gone: Vec<[f64; 4]> = v.get("erase").and_then(|e| e.as_array()).map(|a| a.iter().map(rect4).filter(|r| r.len() == 4).map(|r| [r[0], r[1], r[2], r[3]]).collect()).unwrap_or_default();
    if !gone.is_empty() {
        crate::redact::erase_text(m, pi, &gone)?;
    }
    let runs = runs_of(v);
    if runs.iter().all(|r| r.text.trim().is_empty()) {
        return if gone.is_empty() { Err("there is no text".into()) } else { Ok(()) };
    }
    let leftward = crate::shape::from_right(&runs.iter().map(|r| r.text.as_str()).collect::<String>());
    let align = v.get("align").and_then(|a| a.as_str()).unwrap_or(if leftward { "right" } else { "left" });
    let indent = v.get("indent").and_then(|x| x.as_f64()).unwrap_or(0.0);
    let lines = break_lines(&runs, r[2], indent);
    let biggest = |l: &[Letter]| l.iter().map(|x| runs[x.1].size).fold(0.0, f64::max);
    let s0 = match biggest(&lines[0].0) {
        s if s > 0.0 => s,
        _ => runs[0].size,
    };
    // The distance of lines goes with the size when that changes.
    let pitch = v.get("pitch").and_then(|x| x.as_f64()).filter(|p| *p > 0.0);
    let mut y = v.get("baseline").and_then(|x| x.as_f64()).unwrap_or(r[1] + s0 * 0.85);
    let view = View::of(m, page);
    let (_, vh) = view.size();
    let mut c = format!("q {}\n", cm(view.up_matrix()));
    let (mut plain, mut strong) = (Writer::new(false), Writer::new(true));
    let mut first = true;
    for (k, (l, ends)) in lines.iter().enumerate() {
        let size = match biggest(l) {
            s if s > 0.0 => s,
            _ => s0,
        };
        if k > 0 {
            y += pitch.unwrap_or(size * 1.3);
        }
        let lead = if first { indent } else { 0.0 };
        first = *ends;
        let w: f64 = l.iter().map(|x| x.2).sum();
        let room = r[2] - lead;
        let mut x = r[0]
            + lead
            + match align {
                "center" => (room - w) / 2.0,
                "right" => room - w,
                _ => 0.0,
            };
        if l.iter().any(|x| crate::shape::rtl(x.0)) {
            // A line with letters that run to the left: its pieces as they stand, each with the width it really has.
            let mut at = Vec::with_capacity(l.len() + 1);
            let mut text = String::new();
            for x in l {
                at.push(text.len());
                text.push(x.0);
            }
            let mut pieces = Vec::new();
            for (part, left) in crate::shape::runs(&text, Some(leftward)) {
                let inside: Vec<usize> = (0..l.len()).filter(|k| part.contains(&at[*k])).collect();
                let mut looks: Vec<Vec<usize>> = Vec::new();
                for k in inside {
                    match looks.last_mut().filter(|p| p.last().is_some_and(|b| l[*b].1 == l[k].1)) {
                        Some(p) => p.push(k),
                        None => looks.push(vec![k]),
                    }
                }
                if left {
                    looks.reverse();
                }
                for p in looks {
                    let run = &runs[l[p[0]].1];
                    let t: String = p.iter().map(|k| l[*k].0).collect();
                    let wr = if run.bold { &mut strong } else { &mut plain };
                    let shaped = match &run.face {
                        Some(f) => wr.shape_toward(m, f, &t, Some(left)),
                        None => wr.shape(m, &t),
                    };
                    pieces.push((run, shaped));
                }
            }
            let w: f64 = pieces.iter().map(|(r, s)| s.width(r.size)).sum();
            let mut x = match (align, leftward) {
                ("center", _) => r[0] + (r[2] - w) / 2.0,
                ("right", _) | ("justify", true) => r[0] + r[2] - w - if leftward { lead } else { 0.0 },
                _ => r[0] + if leftward { 0.0 } else { lead },
            };
            for (run, shaped) in pieces {
                let fname = page_font(m, page, shaped.font);
                let pw = shaped.width(run.size);
                let heavy = run.bold && run.face.as_ref().is_some_and(|f| f.weight < 600);
                let slant = if run.italic && !run.face.as_ref().is_some_and(|f| f.italic) { 0.21 } else { 0.0 };
                let thick = if heavy { format!("{} {} w 2 Tr ", rgb_op(run.color, true), n(run.size * 0.03)) } else { String::new() };
                c += &format!("BT {} {thick}/{fname} {} Tf 1 0 {} 1 {} {} Tm {} {}ET\n", rgb_op(run.color, false), n(run.size), n(slant), n(x), n(vh - y), shaped.paint(run.size), if heavy { "0 Tr " } else { "" });
                if run.underline {
                    c += &format!("{} {} {} {} {} re f\n", rgb_op(run.color, false), n(x), n(vh - y - run.size * 0.14), n(pw), n(run.size * 0.055));
                }
                x += pw;
            }
            continue;
        }
        let gaps = l.iter().filter(|x| x.0 == ' ').count();
        let stretch = if align == "justify" && !ends && gaps > 0 { ((room - w) / gaps as f64).max(0.0) } else { 0.0 };
        let mut i = 0;
        while i < l.len() {
            // Letters of one look; a stretched space ends the piece.
            let ri = l[i].1;
            let mut j = i;
            let mut pw = 0.0;
            while j < l.len() && l[j].1 == ri {
                pw += l[j].2;
                j += 1;
                if stretch > 0.0 && l[j - 1].0 == ' ' {
                    pw += stretch;
                    break;
                }
            }
            let t: String = l[i..j].iter().map(|x| x.0).collect();
            let run = &runs[ri];
            let wr = if run.bold { &mut strong } else { &mut plain };
            let shaped = match &run.face {
                Some(f) => wr.shape_with(m, f, &t),
                None => wr.shape(m, &t),
            };
            let fname = page_font(m, page, shaped.font);
            let slant = if run.italic && !run.face.as_ref().is_some_and(|f| f.italic) { 0.21 } else { 0.0 };
            let heavy = run.bold && run.face.as_ref().is_some_and(|f| f.weight < 600);
            c += &format!("BT {} ", rgb_op(run.color, false));
            if heavy {
                c += &format!("{} {} w 2 Tr ", rgb_op(run.color, true), n(run.size * 0.03));
            }
            c += &format!("/{fname} {} Tf 1 0 {} 1 {} {} Tm {}{} ", n(run.size), n(slant), n(x), n(vh - y), if run.spacing == 0.0 { String::new() } else { format!("{} Tc ", n(run.spacing)) }, shaped.paint(run.size));
            if heavy {
                c += "0 Tr ";
            }
            if run.spacing != 0.0 {
                c += "0 Tc ";
            }
            c += "ET\n";
            if run.underline {
                c += &format!("{} {} {} {} {} re f\n", rgb_op(run.color, false), n(x), n(vh - y - run.size * 0.14), n(pw), n(run.size * 0.055));
            }
            x += pw;
            i = j;
        }
    }
    c += "Q\n";
    if let Some(f) = v.get("flow").filter(|f| f.is_object()) {
        let col: Vec<f64> = f.get("col").and_then(|c| c.as_array()).map(|a| a.iter().filter_map(|x| x.as_f64()).collect()).unwrap_or_default();
        if let (Some(last), [a, b]) = (f.get("last").and_then(|x| x.as_f64()), col.as_slice()) {
            below(m, pi, last, y - last, [a.min(r[0]), b.max(r[0] + r[2])], y)?;
        }
    }
    overlay(m, page, &c);
    Ok(())
}

/// Moves what stands below the line at `last` in the column `col` by `dy`; `now`: where the text ends now.
/// It stops above what reaches into other columns, and above the foot of the page. The notes of the edit tell
/// by how much the column is longer than its room.
fn below(m: &mut Model, pi: usize, last: f64, dy: f64, col: [f64; 2], now: f64) -> Result<(), String> {
    if dy.abs() < 0.3 {
        return Ok(());
    }
    let pdf = crate::api::single_page(m, pi, |_, _| {})?;
    let Some(p) = pdf.pages().first() else { return Ok(()) };
    let s = layout::scan(p, false);
    let ids: Vec<usize> = (0..s.letters.len()).collect();
    let lines = layout::lines(&s, &ids, 1.1);
    let mut things: Vec<([f64; 4], bool)> = lines.iter().map(|l| (l.r, true)).collect();
    things.extend(s.pictures.iter().map(|p| p.0).chain(s.rules.iter().map(|r| r.r)).chain(s.shapes.iter().copied()).chain(s.fills.iter().map(|f| f.0)).map(|r| (r, false)));
    // Only what begins below; the page's own colour and frames around the text stay.
    things.retain(|t| t.0[1] > last - 1.0 && t.0[0] < col[1] - 1.0 && t.0[2] > col[0] + 1.0);
    things.sort_by(|a, b| a.0[1].total_cmp(&b.0[1]));
    let mut limit = f64::MAX;
    if let Some(t) = things.iter().find(|t| t.0[0] < col[0] - 6.0 || t.0[2] > col[1] + 6.0) {
        limit = t.0[1];
    }
    // The foot: a line or two near the edge, apart from the text.
    let words: Vec<[f64; 4]> = things.iter().filter(|t| t.1 && t.0[1] < limit).map(|t| t.0).collect();
    for (k, w) in words.iter().enumerate().rev().take(2) {
        let above = if k > 0 { words[k - 1][3] } else { last };
        if w[1] > s.h * 0.9 && w[1] - above > 1.6 * (w[3] - w[1]) {
            limit = limit.min(w[1] - 1.0);
            break;
        }
    }
    let moving: Vec<[f64; 4]> = things.iter().map(|t| t.0).filter(|r| r[3] < limit).collect();
    let end = moving.iter().map(|r| r[3]).fold(f64::MIN, f64::max).max(now - dy);
    let room = if limit < f64::MAX { limit } else { s.h - 18.0_f64.min((s.h - end).max(0.0)) };
    if !moving.is_empty() {
        crate::shapes::shift(m, pi, [col[0] - 6.0, last + 0.5, col[1] + 6.0, limit.min(s.h)], dy)?;
    }
    crate::annot::shift(m, pi, [col[0] - 8.0, last - 1.0, col[1] + 8.0, limit.min(s.h)], dy);
    m.notes.push(json!({ "op": "flow", "moved": moving.len(), "over": r2((end + dy - room).max(0.0)) }));
    Ok(())
}

/// `autoLinks { pages? }`: web and mail addresses written on the pages become links.
pub fn links(m: &mut Model, v: &Value) -> Result<(), String> {
    let pdf = hayro::hayro_syntax::Pdf::new(m.write()).map_err(|_| "invalid PDF")?;
    let cache = hayro::hayro_interpret::InterpreterCache::new();
    for p in crate::edit::pages_arg(m, v, "pages")? {
        let Some(page) = pdf.pages().get(p) else { continue };
        let s = layout::scan_with(page, false, &cache);
        let ids: Vec<usize> = (0..s.letters.len()).collect();
        let have: Vec<[f64; 4]> = crate::annot::read(m, p)
            .iter()
            .filter(|a| a["type"] == "link")
            .filter_map(|a| Some([a["rect"][0].as_f64()?, a["rect"][1].as_f64()?, a["rect"][2].as_f64()?, a["rect"][3].as_f64()?]))
            .collect();
        for l in layout::lines(&s, &ids, 1.1) {
            // Words of the line with their letters.
            let mut words: Vec<Vec<usize>> = vec![Vec::new()];
            for (k, &i) in l.l.iter().enumerate() {
                if s.letters[i].text.trim().is_empty() || k > 0 && layout::space_between(&s, l.l[k - 1], i) {
                    words.push(Vec::new());
                }
                if !s.letters[i].text.trim().is_empty() {
                    if let Some(w) = words.last_mut() {
                        w.push(i);
                    }
                }
            }
            for w in words {
                let t: String = w.iter().map(|&i| s.letters[i].text.as_str()).collect();
                let Some((from, to, url)) = address(&t) else { continue };
                // Letters that make the address (a letter may be several characters).
                let mut at = 0;
                let hit: Vec<usize> = w.iter().copied().filter(|&i| { let a = at; at += s.letters[i].text.len(); a >= from && a < to }).collect();
                let (Some(&a), Some(&b)) = (hit.first(), hit.last()) else { continue };
                let (a, b) = (&s.letters[a], &s.letters[b]);
                let r = [a.x, l.r[1], b.x + b.w - a.x, l.r[3] - l.r[1]];
                let mid = (r[0] + r[2] / 2.0, r[1] + r[3] / 2.0);
                if have.iter().any(|h| mid.0 > h[0] && mid.0 < h[0] + h[2] && mid.1 > h[1] && mid.1 < h[1] + h[3]) {
                    continue;
                }
                crate::annot::add(m, &json!({ "type": "link", "page": p, "rect": r.map(r2), "uri": url }))?;
            }
        }
    }
    Ok(())
}

/// A web or mail address in a word: where it stands (bytes) and where it leads.
fn address(t: &str) -> Option<(usize, usize, String)> {
    let from = ["https://", "http://", "www."].iter().filter_map(|k| t.find(k)).min();
    let ok = |c: char| c.is_ascii_alphanumeric() || "-._~:/?#[]@!$&'()*+,;=%".contains(c);
    if let Some(a) = from {
        let len: usize = t[a..].chars().take_while(|c| ok(*c)).map(char::len_utf8).sum();
        let u = t[a..a + len].trim_end_matches(['.', ',', ';', ':', ')', ']', '\'', '!', '?']);
        let host = u.trim_start_matches("https://").trim_start_matches("http://").split('/').next().unwrap_or("");
        return (host.contains('.') && host.len() > 3).then(|| (a, a + u.len(), if u.starts_with("www.") { format!("https://{u}") } else { u.to_string() }));
    }
    let at = t.find('@')?;
    let name = |c: char| c.is_ascii_alphanumeric() || "._%+-".contains(c);
    let a = at - t[..at].chars().rev().take_while(|c| name(*c)).count();
    let host: String = t[at + 1..].chars().take_while(|c| c.is_ascii_alphanumeric() || ".-".contains(*c)).collect();
    let host = host.trim_end_matches(['.', '-']);
    let top = host.rsplit('.').next().unwrap_or("");
    (a < at && host.contains('.') && top.len() > 1 && top.chars().all(|c| c.is_ascii_alphabetic())).then(|| (a, at + 1 + host.len(), format!("mailto:{}@{host}", &t[a..at])))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn addresses_in_words() {
        let a = |t: &str| address(t).map(|x| (t[x.0..x.1].to_string(), x.2));
        assert_eq!(a("(https://a.org/b?c=1)."), Some(("https://a.org/b?c=1".into(), "https://a.org/b?c=1".into())));
        assert_eq!(a("www.example.com,"), Some(("www.example.com".into(), "https://www.example.com".into())));
        assert_eq!(a("메일:me.x@example.co.kr로"), Some(("me.x@example.co.kr".into(), "mailto:me.x@example.co.kr".into())));
        assert_eq!((a("@home"), a("a@b"), a("http://x")), (None, None, None));
    }

    #[test]
    fn lines_break_at_spaces_and_ideographs() {
        let run = |t: &str| vec![Run { text: t.into(), face: None, bold: false, italic: false, size: 10.0, color: [0.0; 3], underline: false, spacing: 0.0 }];
        let text = |l: &[(Vec<Letter>, bool)]| l.iter().map(|x| x.0.iter().map(|c| c.0).collect::<String>()).collect::<Vec<_>>();
        let l = break_lines(&run("aaa bbb ccc\nd"), 40.0, 0.0);
        assert_eq!(text(&l), ["aaa bbb", "ccc", "d"]);
        assert_eq!(l.iter().map(|x| x.1).collect::<Vec<_>>(), [false, true, true]);
        // A word wider than the line is divided.
        assert!(text(&break_lines(&run("mmmmmmmmmm"), 30.0, 0.0)).len() > 2);
    }
}
