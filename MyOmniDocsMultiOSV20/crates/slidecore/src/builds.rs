//! Texts whose paragraphs come one after the other: which paragraphs an effect brings, and the way back
//! from a file's single effects to one effect "by paragraphs" where they are exactly that.

use crate::model::{Anim, TextBody};

/// The paragraphs with something in them: number and level. Empty ones never come on their own.
pub fn lines(text: &TextBody) -> Vec<(u32, u32)> {
    let full = |p: &crate::model::Para| p.runs.iter().any(|r| !r.text.is_empty() || r.field.is_some());
    text.paragraphs.iter().enumerate().filter(|(_, p)| full(p)).map(|(i, p)| (i as u32, p.level)).collect()
}

/// How the paragraph at `i` of `lines` starts: with the one before it when it is deeper than the levels that come on their own.
fn trigger<'a>(a: &'a Anim, lines: &[(u32, u32)], i: usize, by_level: u32) -> &'a str {
    if i > 0 && by_level > 0 && lines[i].1 >= by_level {
        "with"
    } else {
        &a.trigger
    }
}

/// The steps of an effect by paragraphs (first and last paragraph, how it starts); None when it is for
/// the whole element, an empty list when its paragraphs are not there any more.
pub fn steps<'a>(a: &'a Anim, lines: &[(u32, u32)]) -> Option<Vec<([u32; 2], &'a str)>> {
    if let Some([from, to]) = a.paras {
        let last = lines.iter().map(|l| l.0).filter(|n| (from..=to).contains(n)).next_back();
        return Some(last.map(|_| vec![([from, to.min(lines[lines.len() - 1].0)], a.trigger.as_str())]).unwrap_or_default());
    }
    (a.by_paragraph && !lines.is_empty()).then(|| lines.iter().enumerate().map(|(i, l)| ([l.0, l.0], trigger(a, lines, i, a.by_level))).collect())
}

/// Effects as a file lists them, one for each paragraph, put together where they are one effect by
/// paragraphs; everything else stays as it is.
pub fn gather(list: Vec<(String, Anim)>, lines_of: &dyn Fn(&str) -> Vec<(u32, u32)>) -> Vec<(String, Anim)> {
    let mut out: Vec<(String, Anim)> = Vec::new();
    let mut i = 0;
    while i < list.len() {
        let (id, first) = &list[i];
        let lines = if first.paras.is_some() { lines_of(id) } else { Vec::new() };
        let n = lines.len();
        let run = list.get(i..i + n).filter(|r| n > 0 && first.build.is_empty() && r.iter().zip(&lines).all(|((x, a), l)| x == id && a.paras == Some([l.0, l.0])));
        let level = run.and_then(|run| {
            let plain = |a: &Anim| Anim { order: 0, paras: None, trigger: String::new(), ..a.clone() };
            let same = run.iter().all(|r| plain(&r.1) == plain(first));
            same.then(|| (0..=5).find(|l| run.iter().enumerate().all(|(k, r)| r.1.trigger == trigger(first, &lines, k, *l)))).flatten()
        });
        let mut a = first.clone();
        a.order = out.len() as u32;
        match level {
            Some(level) => {
                a.paras = None;
                a.by_paragraph = true;
                a.by_level = level;
                i += n;
            }
            None => i += 1,
        }
        out.push((id.clone(), a));
    }
    out
}
