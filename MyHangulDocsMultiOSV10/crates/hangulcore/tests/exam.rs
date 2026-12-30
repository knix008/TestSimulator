//! What exam papers need: master pages of single pages, tables that split by row, and columns below a wide title.
use hangulcore::{convert, layout, model::*};
use std::sync::Arc;

fn words(s: &str) -> Arc<Para> {
    Arc::new(Para::with(s, 0, 0))
}
fn master(apply: u8, page: u16, s: &str) -> Master {
    Master { apply, page, over: false, w: 40000, h: 60000, paras: vec![words(s)] }
}
fn text(items: &[layout::Item], y0: i32, out: &mut Vec<(i32, String)>) {
    for i in items {
        match i {
            layout::Item::Row { lay, row, y, .. } => {
                let r = &lay.rows[*row as usize];
                out.push((y0 + y, lay.para.text[r.from..r.to].iter().map(|u| u.c).collect()));
            }
            layout::Item::Group { items, y, .. } => text(items, y0 + y, out),
            _ => {}
        }
    }
}

#[test]
fn master_pages_and_table_splits_are_kept() {
    let mut d = Document::blank();
    d.sections[0].paras = (0..200).map(|n| words(&format!("줄 {n}"))).collect();
    d.sections[0].def.masters = vec![master(0, 0, "모두"), master(3, 0, "끝 쪽"), master(4, 2, "둘째 쪽")];
    let mut t = Table { rows: 1, cols: 1, ..Default::default() };
    t.common.w = 20000;
    t.common.h = 2000;
    t.cells.push(Cell { rs: 1, cs: 1, w: 20000, h: 2000, paras: vec![words("칸")], ..Default::default() });
    for split in 0..3 {
        t.attr = split;
        let mut p = Para::new(0, 0);
        p.text.push(Unit { c: OBJ, cs: 0 });
    p.ctrls.push(Ctrl::Table(Box::new(t.clone())));
        d.sections[0].paras.push(Arc::new(p));
    }
    for ext in ["hwp", "hwpx"] {
        let data = convert::save(&d, ext, &serde_json::json!({})).unwrap();
        let b = convert::open(&format!("x.{ext}"), &data, "").unwrap();
        let had: Vec<_> = b.sections[0].def.masters.iter().map(|m| (m.apply, m.page, m.paras[0].text.iter().map(|u| u.c).collect::<String>())).collect();
        assert_eq!(had, [(0, 0, "모두".into()), (3, 0, "끝 쪽".into()), (4, 2, "둘째 쪽".into())], "{ext}");
        assert_eq!(b.sections[0].paras.len(), d.sections[0].paras.len(), "{ext}");
        let splits: Vec<u32> = b.sections[0].paras.iter().flat_map(|p| p.ctrls.iter()).filter_map(|c| if let Ctrl::Table(t) = c { Some(t.split()) } else { None }).collect();
        assert_eq!(splits, [0, 1, 2], "{ext}");
        if ext == "hwpx" {
            // The names mean the same as in the binary format: 1 between rows, 2 inside cells.
            let mut z = zip::ZipArchive::new(std::io::Cursor::new(data)).unwrap();
            let mut s = String::new();
            std::io::Read::read_to_string(&mut z.by_name("Contents/section0.xml").unwrap(), &mut s).unwrap();
            let at: Vec<_> = ["pageBreak=\"NONE\"", "pageBreak=\"TABLE\"", "pageBreak=\"CELL\""].iter().map(|k| s.find(k).unwrap()).collect();
            assert!(at.is_sorted(), "{at:?}");
        }
        // Each page shows the nearest of its master pages.
        let l = layout::layout(&b, &Default::default(), 0);
        let n = l.pages.len();
        assert!(n > 3);
        for (i, g) in l.pages.iter().enumerate() {
            let mut v = vec![];
            text(&g.items, 0, &mut v);
            let want = if i == 1 { "둘째 쪽" } else if i + 1 == n { "끝 쪽" } else { "모두" };
            let got: Vec<_> = v.iter().map(|r| r.1.as_str()).filter(|s| ["모두", "끝 쪽", "둘째 쪽"].contains(s)).collect();
            assert_eq!(got, [want], "{ext} page {}", i + 1);
        }
    }
}

#[test]
fn the_second_column_begins_below_a_wide_title() {
    let mut d = Document::blank();
    let area = { let g = &d.sections[0].def.page; (g.left, g.top + g.header) };
    let mut p = Para::new(0, 0);
    let mut t = Table { rows: 1, cols: 1, ..Default::default() };
    // Between the text, measured from the paper, across both columns.
    t.common.attr = 0;
    t.common.set_wrap(1);
    (t.common.x, t.common.y, t.common.w, t.common.h) = (area.0, area.1, 40000, 9000);
    t.cells.push(Cell { rs: 1, cs: 1, w: 40000, h: 9000, paras: vec![words("제목")], ..Default::default() });
    p.text.push(Unit { c: OBJ, cs: 0 });
    p.ctrls.push(Ctrl::Table(Box::new(t)));
    d.sections[0].paras = std::iter::once(Arc::new(p)).chain((0..90).map(|n| words(&format!("줄 {n}")))).collect();
    let c = &mut d.sections[0].cols;
    c.set_count(2);
    c.set_same(1);
    c.gap = 2000;
    let l = layout::layout(&d, &Default::default(), 0);
    let mut v = vec![];
    text(&l.pages[0].items, 0, &mut v);
    let rows: Vec<_> = v.iter().filter(|r| r.1.starts_with('줄')).collect();
    let second = rows.windows(2).find(|w| w[1].0 < w[0].0).expect("a second column")[1];
    assert!(rows.iter().all(|r| r.0 >= area.1 + 9000), "a row lies over the title: {:?}", rows.iter().map(|r| r.0).min());
    // The first column has the empty row of the title before its text.
    assert!(second.0 <= rows[0].0, "the second column begins at {}, the first at {}", second.0, rows[0].0);
}
