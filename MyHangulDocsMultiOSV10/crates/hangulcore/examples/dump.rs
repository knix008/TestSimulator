//! Prints what the reader found: `dump file [paragraph numbers from-to] [full]`.
use hangulcore::*;
use model::*;
fn list(paras: &[std::sync::Arc<Para>], d: &Document, depth: usize, full: bool) {
    let pad = "  ".repeat(depth);
    for (i, p) in paras.iter().enumerate() {
        let t: String = p.text.iter().map(|u| if u.c == OBJ { '§' } else { u.c }).take(90).collect();
        let ps = d.info.ps(p.ps);
        let mut cs: Vec<i32> = p.text.iter().map(|u| d.info.cs(u.cs).size).collect(); cs.push(d.info.cs(p.end_cs).size); cs.dedup();
        println!("{pad}{i} ps{} brk{} ls{:?}/{} b{} a{} l{} r{} i{} al{} kn{} kl{} w{} pb{} size{cs:?} [{t}]", p.ps, p.brk, ps.spacing, ps.spacing_kind(), ps.before, ps.after, ps.left, ps.right, ps.indent, ps.align(), ps.keep_next(), ps.keep_lines(), ps.widow(), ps.page_before());
        for c in &p.ctrls {
            let mut s = format!("{c:?}");
            if !full {
                if let Some(o) = c.common() {
                    s = format!("{} wrap{} vrel{} hrel{} va{} ha{} xy{},{} wh{},{} m{:?} z{} inline{} over{} inside{}", s.split(['(', '{']).next().unwrap(), o.wrap(), o.vrel(), o.hrel(), o.valign(), o.halign(), o.x, o.y, o.w, o.h, o.margin, o.z, o.inline(), o.overlap(), o.inside());
                    if let Ctrl::Table(t) = c { s += &format!(" rows{} cols{} split{} repeat{}", t.rows, t.cols, t.split(), t.repeat()); }
                } else { s = s.chars().take(200).collect(); }
            }
            println!("{pad}  - {s}");
            for l in c.lists() {
                println!("{pad}    list {l}");
                list(c.list(l).unwrap(), d, depth + 3, full);
            }
        }
    }
}
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let b = std::fs::read(&a[1]).unwrap();
    let d = if b.starts_with(b"PK") { hwpx::read(&b, None) } else { hwp::read(&b, None) }.unwrap();
    let full = a.iter().any(|s| s == "full");
    let (from, to) = a.get(2).and_then(|s| s.split_once('-')).map_or((0, 60), |(x, y)| (x.parse().unwrap(), y.parse().unwrap()));
    for s in &d.sections {
        println!("== {:?} attr {:x} cols {:?}", s.def.page, s.def.attr, s.cols);
        list(&s.paras[from.min(s.paras.len())..s.paras.len().min(to)], &d, 0, full);
    }
}
