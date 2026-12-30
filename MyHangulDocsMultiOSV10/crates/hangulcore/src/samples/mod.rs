//! The documents of the start page, made with the editor's own commands.
use crate::api::run;
use crate::edit::format::{char_apply, para_apply};
use crate::edit::*;
use crate::model::*;
use serde_json::{json, Value};
use std::sync::Arc;

mod life;
mod office;
mod press;
mod school;

/// File name, Korean and English title, group, maker.
type Sample = (&'static str, &'static str, &'static str, &'static str, fn(&mut S));
pub const GROUPS: [(&str, &str, &str); 5] = [("office", "업무", "Work"), ("school", "학교", "School"), ("life", "생활", "Everyday"), ("press", "출판", "Publishing"), ("feature", "기능", "Features")];
pub const ALL: [Sample; 40] = [
    ("공문", "공문 (기안문)", "Official letter", "office", office::letter),
    ("보도자료", "보도자료", "Press release", "office", office::release),
    ("사업계획서", "사업 계획서", "Business plan", "office", office::plan),
    ("회의록", "회의록", "Meeting minutes", "office", office::minutes),
    ("주간업무보고", "주간 업무 보고", "Weekly report", "office", office::weekly),
    ("출장보고서", "출장 보고서", "Trip report", "office", office::trip),
    ("견적서", "견적서", "Quotation", "office", office::quote),
    ("거래명세서", "거래 명세서", "Delivery note", "office", office::delivery),
    ("표준계약서", "표준 계약서", "Contract", "office", office::contract),
    ("제품소개서", "제품 소개서", "Product brochure", "office", office::brochure),
    ("시험지", "국어 시험지", "Exam paper", "school", school::exam),
    ("수학문제", "수학 문제지", "Maths worksheet", "school", school::maths),
    ("실험보고서", "과학 실험 보고서", "Lab report", "school", school::lab),
    ("강의계획서", "강의 계획서", "Syllabus", "school", school::syllabus),
    ("학술논문", "학술 논문", "Research paper", "school", school::paper),
    ("가정통신문", "가정 통신문", "Letter to parents", "school", school::parents),
    ("성적표", "성적표 (표 계산)", "Grade sheet", "school", school::grades),
    ("시간표", "수업 시간표", "Timetable", "school", school::timetable),
    ("독서감상문", "독서 감상문", "Book review", "school", school::review),
    ("학급신문", "학급 신문", "Class newspaper", "school", school::classpaper),
    ("이력서", "이력서", "Résumé", "life", life::resume),
    ("자기소개서", "자기소개서", "Cover letter", "life", life::cover),
    ("초대장", "초대장", "Invitation", "life", life::invitation),
    ("상장", "상장", "Certificate", "life", life::award),
    ("편지", "편지", "Letter", "life", life::letter),
    ("여행계획", "여행 계획서", "Travel plan", "life", life::travel),
    ("요리법", "요리법", "Recipe", "life", life::recipe),
    ("달력", "탁상 달력", "Calendar", "life", life::calendar),
    ("가계부", "가계부", "Household book", "life", life::budget),
    ("이름표", "이름표", "Name tags", "life", life::tags),
    ("신문", "신문", "Newspaper", "press", press::newspaper),
    ("책", "책 (차례·바탕쪽)", "Book", "press", press::book),
    ("시집", "시집", "Poems", "press", press::poems),
    ("포스터", "행사 포스터", "Poster", "press", press::poster),
    ("안내책자", "안내 책자", "Leaflet", "press", press::leaflet),
    ("수식모음", "수식 모음", "Equations", "feature", press::equations),
    ("차트모음", "차트 모음", "Charts", "feature", press::charts),
    ("도형과글맵시", "도형과 글맵시", "Shapes and text art", "feature", press::shapes),
    ("신청서양식", "신청서 양식 (누름틀)", "Form to fill in", "feature", press::form),
    ("검토문서", "검토 문서 (메모·변경 추적)", "Reviewed document", "feature", press::reviewed),
];

pub fn list() -> Value {
    json!({
        "groups": GROUPS.iter().map(|g| json!({ "id": g.0, "ko": g.1, "en": g.2 })).collect::<Vec<_>>(),
        "samples": ALL.iter().enumerate().map(|(i, s)| json!({ "n": i, "file": format!("{:02}-{}.hwp", i + 1, s.0), "ko": s.1, "en": s.2, "group": s.3 })).collect::<Vec<_>>(),
    })
}
pub fn make(n: usize) -> Option<Document> {
    let s = ALL.get(n)?;
    let mut e = Editor::new(Document::blank());
    // The same bytes each time: the date is fixed.
    (e.now, e.zone, e.author) = (1_798_588_800, 540, "MyHangulDocs".into());
    let mut b = S { e, fresh: true, ch: json!({}), pa: json!({}) };
    b.e.doc.meta.title = s.1.into();
    b.e.doc.meta.author = "MyHangulDocs".into();
    s.4(&mut b);
    b.e.caret_to(Pos::default());
    let mut d = b.e.doc;
    (d.meta.created, d.meta.modified) = (1_798_588_800, 1_798_588_800);
    Some(d)
}

pub const SANS: &str = "함초롬돋움";
/// Colours that go together: dark, strong, pale.
pub const BLUE: [&str; 3] = ["#1f3864", "#2f6fd0", "#e8f0fb"];
pub const GREEN: [&str; 3] = ["#1c4a38", "#2a9d6f", "#e6f5ee"];
pub const RED: [&str; 3] = ["#6b1d24", "#d1495b", "#fbeaec"];
pub const GOLD: [&str; 3] = ["#5c4210", "#c98a1b", "#fbf3e0"];
pub const PURPLE: [&str; 3] = ["#3b2a66", "#7a5bd0", "#f0ebfb"];
pub const GRAY: [&str; 3] = ["#2f3640", "#6b7686", "#f1f3f6"];

pub struct S {
    pub e: Editor,
    /// The last paragraph waits for its words.
    fresh: bool,
    /// Looks all following paragraphs begin with.
    pub ch: Value,
    pub pa: Value,
}
pub fn join(a: &Value, b: &Value) -> Value {
    let mut o = a.as_object().cloned().unwrap_or_default();
    if let Some(m) = b.as_object() { o.extend(m.clone()) }
    Value::Object(o)
}
impl S {
    #[track_caller]
    pub fn run(&mut self, m: &str, v: Value) -> Value {
        match run(&mut self.e, m, &v) {
            Ok(r) => r,
            Err(x) => { if cfg!(debug_assertions) { panic!("{m} {v}: {x}") } Value::Null }
        }
    }
    pub fn page(&mut self, v: Value) { self.run("page_setup", v); }
    fn last(&self) -> Pos {
        let s = self.e.doc.sections.len() - 1;
        let n = self.e.doc.sections[s].paras.len() - 1;
        Pos::new(s, &[], n, self.e.doc.sections[s].paras[n].len())
    }
    pub fn end(&mut self) { let p = self.last(); self.e.caret_to(p) }
    /// A paragraph. `**` turns bold on and off, `##` the accent colour of `ch.accent`.
    pub fn p(&mut self, text: &str, pa: Value, ch: Value) -> &mut S { self.styled(0, text, pa, ch) }
    fn styled(&mut self, style: usize, text: &str, pa: Value, ch: Value) -> &mut S {
        let (pa, ch) = (join(&self.pa, &pa), join(&self.ch, &ch));
        let at = self.last();
        let d = &mut self.e.doc;
        let st = d.info.styles[style].clone();
        let mut q = d.info.ps(st.ps).clone();
        para_apply(d, &mut q, &pa);
        let ps = d.ps_id(q);
        let mut c = d.info.cs(st.cs as u32).clone();
        char_apply(d, &mut c, &ch);
        let mut b = c.clone();
        b.set_bold(1);
        if let Some(a) = ch.s("accent").strip_prefix('#') { b.color = color_from(a).or(color_from(&format!("#{a}"))).unwrap_or(b.color) }
        let (cs, bs) = (d.cs_id(c), d.cs_id(b));
        let l = &mut d.sections[at.sec].paras;
        if !self.fresh { l.push(Arc::new(Para::new(ps, cs))) }
        let p = Arc::make_mut(l.last_mut().unwrap());
        (p.style, p.ps, p.end_cs) = (style as u8, ps, cs);
        for (i, t) in text.split("**").enumerate() { p.push_str(t, if i % 2 == 1 { bs } else { cs }) }
        p.end_cs = cs;
        renew(p);
        self.fresh = false;
        self.e.touch();
        self.end();
        self
    }
    pub fn t(&mut self, text: &str) -> &mut S { self.p(text, json!({}), json!({})) }
    pub fn gap(&mut self, size: f64) -> &mut S { self.p("", json!({ "line_spacing": 100 }), json!({ "size": size })) }
    /// The large title.
    pub fn title(&mut self, text: &str, color: &str) -> &mut S { self.p(text, json!({ "align": "center", "after": 10, "before": 0, "indent": 0, "left": 0, "line_spacing": 130 }), json!({ "font": SANS, "size": 22, "bold": true, "color": color })) }
    /// A heading of the outline without a number.
    pub fn h(&mut self, level: usize, text: &str, color: &str) -> &mut S {
        let size = [16.0, 13.0, 11.5][level.min(3) - 1];
        self.styled(level + 1, text, json!({ "head": "none", "left": 0, "indent": 0, "align": "left", "before": if level == 1 { 14 } else { 9 }, "after": 4, "keep_next": true, "line_spacing": 130 }), json!({ "font": SANS, "size": size, "bold": true, "color": color }))
    }
    /// A heading with a bar under it.
    pub fn bar(&mut self, text: &str, color: &str) -> &mut S {
        self.styled(2, text, json!({ "head": "none", "left": 0, "indent": 0, "align": "left", "before": 12, "after": 5, "keep_next": true, "line_spacing": 130, "border": { "bottom": { "kind": "solid", "width": 0.5, "color": color } }, "pad": [0, 0, 0, 2] }), json!({ "font": SANS, "size": 13, "bold": true, "color": color }))
    }
    pub fn bullets(&mut self, mark: &str, v: &[&str]) -> &mut S {
        for s in v { self.p(s, json!({ "bullet": mark, "left": 18, "indent": -12 }), json!({})); }
        self
    }
    pub fn numbers(&mut self, format: &str, v: &[&str]) -> &mut S {
        for s in v { self.p(s, json!({ "number_format": [[format, 0]], "left": 20, "indent": -15 }), json!({})); }
        self
    }
    /// A table in a paragraph of its own; the caret stays in it for `cells`.
    pub fn table(&mut self, data: Value, v: Value) -> &mut S {
        self.table_in(data, v, json!({}))
    }
    pub fn table_in(&mut self, data: Value, v: Value, pa: Value) -> &mut S {
        self.p("", join(&json!({ "indent": 0, "left": 0, "before": 2, "after": 4, "line_spacing": 100 }), &pa), json!({}));
        self.e.sel = Sel { anchor: self.last(), head: self.last(), ..Default::default() };
        let mut v = join(&json!({ "border": { "all": { "kind": "solid", "width": 0.12, "color": "#8a94a3" } } }), &v);
        v["data"] = data;
        self.run("insert_table", v);
        self
    }
    /// Looks of cells by row and column: the cell's, the letters' and the paragraphs'.
    pub fn cells(&mut self, a: [u16; 4], cell: Value, ch: Value, pa: Value) -> &mut S {
        self.run("select_cells", json!({ "from": [a[0], a[1]], "to": [a[2], a[3]] }));
        if cell.as_object().is_some_and(|m| !m.is_empty()) { self.run("set_cells", cell); }
        if ch.as_object().is_some_and(|m| !m.is_empty()) { self.run("set_char", ch); }
        if pa.as_object().is_some_and(|m| !m.is_empty()) { self.run("set_para", pa); }
        self
    }
    pub fn merge(&mut self, a: [u16; 4]) -> &mut S {
        self.run("select_cells", json!({ "from": [a[0], a[1]], "to": [a[2], a[3]] }));
        self.run("table", json!({ "op": "merge", "merge_first": true }));
        self
    }
    /// Head row in colour, the first column pale.
    pub fn look(&mut self, c: [&str; 3], rows: u16, cols: u16, side: bool) -> &mut S {
        self.cells([0, 0, 0, cols - 1], json!({ "fill": { "color": c[0] } }), json!({ "color": "#ffffff", "bold": true, "font": SANS }), json!({ "align": "center" }));
        if side { self.cells([1, 0, rows - 1, 0], json!({ "fill": { "color": c[2] } }), json!({ "bold": true, "font": SANS }), json!({ "align": "center" })); }
        self
    }
    /// Table rows of one height, in mm.
    pub fn rows(&mut self, h: f64) -> &mut S {
        let t = self.run("table_info", json!({}));
        let (r, c) = (t.i("rows").unwrap_or(1) as u16, t.i("cols").unwrap_or(1) as u16);
        self.cells([0, 0, r - 1, c - 1], json!({ "height": h }), json!({}), json!({}))
    }
    pub fn formula(&mut self, r: u16, c: u16, f: &str) -> &mut S {
        self.run("select_cells", json!({ "from": [r, c] }));
        self.run("table", json!({ "op": "formula", "formula": f }));
        self
    }
    /// Something in the line at the end of the text, in a paragraph of its own.
    pub fn put(&mut self, m: &str, v: Value, pa: Value) -> &mut S {
        self.p("", join(&json!({ "indent": 0, "left": 0, "align": "center" }), &pa), json!({}));
        self.run(m, v);
        self.end();
        self
    }
    /// At the end of the last paragraph.
    pub fn add(&mut self, m: &str, v: Value) -> &mut S {
        self.end();
        self.run(m, v);
        self.end();
        self
    }
    /// A shape on the first page at a place from the paper's edge, behind or in front of the text.
    pub fn shape(&mut self, kind: &str, at: [f64; 4], v: Value, ch: Value, pa: Value) -> &mut S { self.shape_on(0, kind, at, v, ch, pa) }
    pub fn shape_on(&mut self, page: usize, kind: &str, at: [f64; 4], v: Value, ch: Value, pa: Value) -> &mut S {
        let v = join(&json!({ "kind": kind, "page": page, "x": at[0], "y": at[1], "width": at[2], "height": at[3], "wrap": "behind", "line": null }), &v);
        self.run("insert_shape", v);
        if ch.as_object().is_some_and(|m| !m.is_empty()) { self.run("set_char", ch); }
        if pa.as_object().is_some_and(|m| !m.is_empty()) { self.run("set_para", pa); }
        self.e.sel.objs.clear();
        self.end();
        self
    }
    pub fn head(&mut self, foot: bool, text: &str, align: &str, ch: Value) -> &mut S { self.head_on(foot, 0, text, align, ch) }
    pub fn head_on(&mut self, foot: bool, apply: u8, text: &str, align: &str, ch: Value) -> &mut S {
        self.end();
        self.run("header", json!({ "foot": foot, "apply": apply, "text": text, "align": align }));
        self.run("select_all", json!({}));
        if self.e.has_range() { self.run("set_char", join(&json!({ "size": 9, "color": "#66707d", "font": SANS }), &ch)); }
        self.end();
        self
    }
    pub fn number(&mut self, place: &str) -> &mut S { self.end(); self.run("insert_misc", json!({ "what": "page_number", "place": place })); self.end(); self }
    /// A break, and a new paragraph behind it.
    pub fn brk(&mut self, kind: &str) -> &mut S { self.end(); self.run("break", json!({ "kind": kind })); self.fresh = true; self.end(); self }
    pub fn chart(&mut self, c: Value, w: f64, h: f64) -> &mut S { self.put("insert_chart", json!({ "chart": c, "width": w, "height": h, "inline": true }), json!({ "before": 4, "after": 4 })) }
    pub fn eq(&mut self, s: &str, size: f64, pa: Value) -> &mut S { self.put("insert_equation", json!({ "script": s, "size": size }), pa) }
}
