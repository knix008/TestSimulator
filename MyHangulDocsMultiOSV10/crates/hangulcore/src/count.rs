//! Everything that counts by itself: paragraph numbers, bullets, notes, captions, cross references.
use crate::model::*;
use crate::text::{Counted, Head};
use std::hash::{Hash, Hasher};

struct State {
    /// The running numbers of each numbering, by its number.
    lists: std::collections::HashMap<u16, ([u32; 10], bool)>,
    outline: [u32; 10],
    notes: [u32; 7],
}

pub fn count(doc: &Document) -> Counted {
    let s = &doc.info.starts;
    let mut st = State { lists: Default::default(), outline: [0; 10], notes: [1, s[1].max(1) as u32, s[2].max(1) as u32, s[3].max(1) as u32, s[4].max(1) as u32, s[5].max(1) as u32, 1] };
    let mut out = Counted::default();
    for sec in &doc.sections {
        if sec.def.footnote.attr >> 10 & 3 == 1 {
            st.notes[1] = sec.def.footnote.start.max(1) as u32;
        }
        if sec.def.endnote.attr >> 10 & 3 == 1 {
            st.notes[2] = sec.def.endnote.start.max(1) as u32;
        }
        for (k, i) in [(1, 3), (2, 4), (3, 5)] {
            if sec.def.starts[k] > 0 {
                st.notes[i] = sec.def.starts[k] as u32;
            }
        }
        list(doc, sec, &sec.paras, &mut st, &mut out);
        for m in &sec.def.masters {
            list(doc, sec, &m.paras, &mut st, &mut out);
        }
    }
    out
}

fn list(doc: &Document, sec: &Section, paras: &[std::sync::Arc<Para>], st: &mut State, out: &mut Counted) -> u64 {
    let mut all = 0u64;
    for p in paras {
        let mut h = std::collections::hash_map::DefaultHasher::new();
        if let Some(head) = head(doc, sec, p, st) {
            head.hash(&mut h);
            out.heads.insert(p.rev, head);
        }
        for (i, c) in p.ctrls.iter().enumerate() {
            match c {
                Ctrl::NewNum { kind, num } => {
                    if let Some(n) = st.notes.get_mut(*kind as usize) {
                        *n = (*num).max(1) as u32;
                    }
                }
                Ctrl::Note { end, paras, .. } => {
                    let k = 1 + *end as usize;
                    let shape = if *end { &sec.def.endnote } else { &sec.def.footnote };
                    let n = st.notes[k];
                    st.notes[k] += 1;
                    let text = note_mark(shape, n);
                    text.hash(&mut h);
                    out.autos.insert((p.rev, i), text);
                    // The same number stands inside the note.
                    note_number(paras, n, out);
                    list(doc, sec, paras, st, out).hash(&mut h);
                    continue;
                }
                Ctrl::AutoNum { kind, fmt, before, after, .. } if !matches!(kind, 0..=2 | 6) => {
                    let n = st.notes[*kind as usize];
                    st.notes[*kind as usize] += 1;
                    let text = wrap(number(n, *fmt as u32), *before, *after);
                    text.hash(&mut h);
                    out.autos.insert((p.rev, i), text);
                }
                _ => {}
            }
            for n in c.lists() {
                if let Some(l) = c.list(n) {
                    list(doc, sec, l, st, out).hash(&mut h);
                }
            }
        }
        let sum = h.finish();
        out.sums.insert(p.rev, sum);
        all = all.rotate_left(5) ^ sum;
    }
    all
}
fn wrap(s: String, before: u16, after: u16) -> String {
    let c = |v: u16| char::from_u32(v as u32).filter(|c| *c >= ' ').map(String::from).unwrap_or_default();
    format!("{}{s}{}", c(before), c(after))
}
pub fn note_mark(shape: &NoteShape, n: u32) -> String {
    wrap(number(n, shape.attr & 255), shape.before, shape.after)
}
fn note_number(paras: &[std::sync::Arc<Para>], n: u32, out: &mut Counted) {
    for p in paras {
        for (i, c) in p.ctrls.iter().enumerate() {
            if let Ctrl::AutoNum { kind: 1 | 2, fmt, before, after, .. } = c {
                out.autos.insert((p.rev, i), wrap(number(n, *fmt as u32), *before, *after));
            }
        }
    }
}

fn head(doc: &Document, sec: &Section, p: &Para, st: &mut State) -> Option<Head> {
    let ps = doc.info.ps(p.ps);
    let level = ps.level() as usize;
    match ps.head() {
        3 => {
            let b = doc.info.bullets.get((ps.numbering as usize).checked_sub(1)?)?;
            let c = char::from_u32(b.ch).filter(|c| *c > ' ').unwrap_or('●');
            // Bullets of the old symbol font lie in the private area.
            let c = if c < '\u{F0000}' { crate::font::symbol(c).unwrap_or(c) } else { c };
            Some(Head { text: c.into(), cs: b.look.cs, attr: b.look.attr, adjust: b.look.width_adjust as i32, distance: b.look.distance as i32 })
        }
        k @ (1 | 2) => {
            let id = if k == 1 && ps.numbering == 0 { sec.def.numbering } else { ps.numbering };
            let nb = doc.info.numberings.get((id as usize).checked_sub(1)?)?;
            let counts = if k == 1 { &mut st.outline } else {
                let e = st.lists.entry(id).or_default();
                &mut e.0
            };
            let start = |l: usize| nb.levels.get(l).map_or(1, |x| x.start.max(1));
            counts[level] = if counts[level] == 0 { start(level) } else { counts[level] + 1 };
            counts[level + 1..].iter_mut().for_each(|c| *c = 0);
            for l in 0..level {
                if counts[l] == 0 {
                    counts[l] = start(l);
                }
            }
            let l = nb.levels.get(level)?;
            let mut text = String::new();
            let mut it = l.format.chars().peekable();
            while let Some(c) = it.next() {
                if c != '^' {
                    text.push(c);
                    continue;
                }
                match it.next() {
                    Some('n') => text += &(0..=level).map(|i| counts[i].to_string()).collect::<Vec<_>>().join("."),
                    Some('N') => text += &((0..=level).map(|i| counts[i].to_string()).collect::<Vec<_>>().join(".") + "."),
                    Some(d) if d.is_ascii_digit() && d != '0' => {
                        let i = d as usize - '1' as usize;
                        let fmt = nb.levels.get(i).map_or(0, |x| x.look.attr >> 5 & 15);
                        text += &number(counts[i.min(9)].max(1), fmt);
                    }
                    Some(o) => text.push(o),
                    None => text.push('^'),
                }
            }
            if text.is_empty() {
                return None;
            }
            Some(Head { text, cs: l.look.cs, attr: l.look.attr, adjust: l.look.width_adjust as i32, distance: l.look.distance as i32 })
        }
        _ => None,
    }
}
