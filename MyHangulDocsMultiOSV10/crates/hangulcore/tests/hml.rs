//! The older XML form: text, looks, paper, tables, pictures and equations arrive.
use hangulcore::{convert, model::*};

#[test]
fn the_older_xml_form() {
    let s = std::fs::read(format!("{}/tests/files/old.hml", env!("CARGO_MANIFEST_DIR"))).unwrap();
    for name in ["old.hml", "unknown.xml"] {
        let d = convert::open(name, &s, "").unwrap();
        assert_eq!((d.meta.title.as_str(), d.meta.author.as_str()), ("옛 문서", "홍길동"));
        let g = &d.sections[0].def.page;
        assert_eq!((g.w, g.h, g.left, g.top), (42000, 59500, 5000, 4000));
        let l = &d.sections[0].paras;
        assert_eq!(l[0].plain(), "붉은 제목");
        let c = d.info.cs(l[0].cs_at(0));
        assert_eq!((c.size, c.color, c.bold()), (1600, 255, 1));
        assert_eq!(d.info.fonts[0][c.fonts[0] as usize].name, "바탕");
        assert_eq!(d.info.ps(l[0].ps).align(), 3);
        assert!(l.iter().any(|p| p.text.iter().any(|u| u.c == TAB) && p.ctrls.iter().any(|c| matches!(c, Ctrl::Equation(e) if e.script == "a over b"))));
        let t = l.iter().flat_map(|p| &p.ctrls).find_map(|c| if let Ctrl::Table(t) = c { Some(t) } else { None }).expect("a table");
        assert_eq!((t.rows, t.cols, t.cells[0].w, t.cells[1].paras[0].plain()), (1, 2, 5000, "오른쪽".to_string()));
        assert!(l.iter().flat_map(|p| &p.ctrls).any(|c| matches!(c, Ctrl::Shape(s) if s.common.w == 3000)), "the picture");
    }
}
