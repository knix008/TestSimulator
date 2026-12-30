//! Lists documents with page numbers: name, page height, bottom and footer margins, place.
use hangulcore::model::*;
fn main() {
    let mut a = std::env::args().skip(1);
    for f in std::fs::read_dir(a.next().unwrap()).unwrap().flatten() {
        let Ok(d) = std::fs::read(f.path()) else { continue };
        let Ok(d) = hangulcore::convert::open(&f.file_name().to_string_lossy(), &d, "") else { continue };
        let g = &d.sections[0].def.page;
        let mut p = None;
        for q in &d.sections[0].paras { for c in &q.ctrls { if let Ctrl::PageNum { pos, .. } = c { p = Some(*pos) } } }
        if let Some(p) = p.filter(|p| *p > 0) { println!("{}|{}|{}|{}|{}|{}|{p}", f.file_name().to_string_lossy(), g.size().1, g.bottom, g.footer, g.top, g.header) }
    }
}
