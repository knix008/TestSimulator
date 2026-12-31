//! Every command as menus, the AI and other programs send it.
use hangulcore::api::{App, COMMANDS};
use serde_json::{json, Value};

pub struct T(App);
impl T {
    fn new() -> T {
        for f in ["C:/Windows/Fonts/malgun.ttf", "C:/Windows/Fonts/batang.ttc"] { if let Ok(d) = std::fs::read(f) { hangulcore::font::with(|b| b.add(d.clone(), None)); } }
        let mut a = App::new();
        a.call("setup", &json!({ "now": 1798600000000i64, "zone": 540, "author": "Tester" }), &[]).unwrap();
        a.call("new", &json!({}), &[]).unwrap();
        T(a)
    }
    #[track_caller]
    fn go(&mut self, m: &str, v: Value) -> Value {
        match self.0.call(m, &v, &[]) { Ok(r) => r.0, Err(e) => panic!("{m} {v}: {e}") }
    }
    fn err(&mut self, m: &str, v: Value) -> String { self.0.call(m, &v, &[]).map(|r| r.0).unwrap_err() }
    #[track_caller]
    fn save(&mut self, f: &str) -> Vec<u8> { self.0.call("save", &json!({ "format": f, "copy": true }), &[]).unwrap_or_else(|e| panic!("{f}: {e}")).1 }
    fn open(&mut self, name: &str, d: &[u8]) -> Value { self.0.call("open", &json!({ "name": name }), d).unwrap_or_else(|e| panic!("{name}: {e}")).0 }
    fn paras(&mut self) -> Vec<String> { self.go("read", json!({}))["paragraphs"].as_array().unwrap().iter().map(|p| p["text"].as_str().unwrap().to_string()).collect() }
    fn state(&mut self) -> Value { self.go("state", json!({})) }
}

#[test]
fn typing_undo_redo() {
    let mut t = T::new();
    t.go("insert_text", json!({ "text": "첫째 줄\n둘째 줄" }));
    assert_eq!(t.paras(), ["첫째 줄", "둘째 줄"]);
    t.go("enter", json!({}));
    t.go("compose", json!({ "text": "하" }));
    t.go("compose", json!({ "text": "한" }));
    t.go("compose", json!({ "text": "한", "done": true }));
    assert_eq!(t.paras()[2], "한");
    t.go("backspace", json!({}));
    assert_eq!(t.paras()[2], "");
    t.go("backspace", json!({}));
    assert_eq!(t.paras().len(), 2);
    for _ in 0..20 { if t.state()["undo"].is_null() { break } t.go("undo", json!({})); }
    assert_eq!(t.paras(), [""]);
    for _ in 0..20 { if t.state()["redo"].is_null() { break } t.go("redo", json!({})); }
    assert_eq!(t.paras(), ["첫째 줄", "둘째 줄"]);
    t.go("caret", json!({ "pos": [0, 0, 2] }));
    t.go("enter", json!({}));
    assert_eq!(t.paras(), ["첫째", " 줄", "둘째 줄"]);
    t.go("delete", json!({ "unit": "word" }));
    t.go("select_para", json!({ "para": 0, "to": 1 }));
    t.go("delete", json!({}));
    assert_eq!(t.paras().len(), 2);
    t.go("move", json!({ "unit": "document" }));
    let s = t.state();
    assert_eq!(s["head"], json!([0, 1, 4]));
    for u in ["char", "word", "line", "line_edge", "para", "page", "document"] { for b in [true, false] { for x in [false, true] { t.go("move", json!({ "unit": u, "back": b, "extend": x })); } } }
}

/// A look copied in one document goes on in another; three objects get the same space between them.
#[test]
fn looks_between_documents_and_even_spaces() {
    let mut t = T::new();
    t.go("insert_text", json!({ "text": "가나다" }));
    t.go("select_all", json!({}));
    t.go("set_char", json!({ "bold": true, "size": 20, "font": "바탕" }));
    t.go("set_para", json!({ "align": "center" }));
    t.go("copy_format", json!({}));
    t.go("new", json!({}));
    t.go("insert_text", json!({ "text": "라마바" }));
    t.go("select_all", json!({}));
    t.go("paste_format", json!({ "what": "both" }));
    let f = t.state()["format"].clone();
    assert_eq!((&f["char"]["bold"], &f["char"]["size"], &f["para"]["align"]), (&json!(true), &json!(20.0), &json!("center")), "{f}");
    t.go("new", json!({}));
    for _ in 0..3 { t.go("insert_shape", json!({ "kind": "rect", "width": 20, "height": 10 })); }
    let all: Vec<Value> = t.go("objects", json!({})).as_array().unwrap().iter().map(|o| o["obj"].clone()).collect();
    t.go("select_objects", json!({ "objs": all }));
    for how in ["left", "center", "right", "top", "middle", "bottom", "across", "down"] { t.go("align_objects", json!({ "how": how })); }
}
#[test]
fn letters_and_paragraphs() {
    let mut t = T::new();
    t.go("insert_text", json!({ "text": "가나다라 abc\n마바사" }));
    t.go("select", json!({ "from": [0, 0, 0], "to": [0, 0, 4] }));
    t.go("set_char", json!({ "font": "맑은 고딕", "size": 20, "bold": true, "italic": true, "underline": "bottom", "strike": true, "color": "#ff0000", "shade": "#ffff00", "super": true, "spacing": -5, "ratio": 90, "outline": true, "emboss": true }));
    let f = t.go("format", json!({}));
    println!("{f}");
    let c = &f["char"];
    assert_eq!((c["size"].as_f64(), c["bold"].as_bool(), c["color"].as_str(), c["font"].as_str()), (Some(20.0), Some(true), Some("#ff0000"), Some("맑은 고딕")));
    t.go("set_para", json!({ "align": "center", "left": 10, "indent": -5, "before": 3, "after": 6, "line_spacing": 200, "bullet": "●" }));
    let f = t.go("format", json!({}));
    let p = &f["para"];
    assert_eq!((p["align"].as_str(), p["left"].as_f64(), p["indent"].as_f64(), p["line_spacing"].as_f64()), (Some("center"), Some(10.0), Some(-5.0), Some(200.0)));
    t.go("copy_format", json!({}));
    t.go("select_para", json!({ "para": 1 }));
    t.go("paste_format", json!({ "what": "all" }));
    assert_eq!(t.go("format", json!({}))["para"]["align"], "center");
    t.go("set_style", json!({ "name": "내 스타일", "from_selection": true }));
    t.go("clear_format", json!({}));
    t.go("apply_style", json!({ "name": "내 스타일" }));
    assert!(t.go("styles", json!({})).as_array().unwrap().iter().any(|s| s["name"] == "내 스타일"));
    t.go("delete_style", json!({ "name": "내 스타일" }));
    t.go("grow", json!({ "by": 2 }));
    t.go("highlight", json!({ "color": "#ffff00" }));
    t.go("change_case", json!({ "to": "wide" }));
    t.go("select_para", json!({ "para": 0 }));
    t.go("change_case", json!({ "to": "upper" }));
    assert_eq!(t.paras()[0], "가나다라 ABC");
    t.go("set_para", json!({ "number_format": "decimal", "level": 0, "bullet": null }));
    t.go("caret", json!({ "pos": [0, 1, 0] }));
    t.go("drop_cap", json!({ "lines": 2 }));
}

#[test]
fn tables() {
    let mut t = T::new();
    t.go("insert_table", json!({ "rows": 3, "cols": 3, "data": [["이름", "값", "합"], ["a", "10", ""], ["b", "32", ""]], "header": true }));
    let cell = |t: &mut T, r: usize, c: usize| t.go("read", json!({}))["paragraphs"][0]["holds"][0]["cells"].as_array().unwrap().iter().find(|x| x[0] == r && x[1] == c).map(|x| x[2].as_str().unwrap().to_string());
    assert_eq!(cell(&mut t, 2, 1).unwrap(), "32");
    t.go("set_cell", json!({ "row": 2, "col": 0, "text": "가" }));
    assert_eq!(cell(&mut t, 2, 0).unwrap(), "가");
    let size = |t: &mut T| { let i = t.go("table_info", json!({})); (i["rows"].as_u64().unwrap(), i["cols"].as_u64().unwrap()) };
    for (op, want) in [("insert_row_below", (4, 3)), ("insert_row_above", (5, 3)), ("insert_col_left", (5, 4)), ("insert_col_right", (5, 5)), ("delete_col", (5, 4)), ("delete_row", (4, 4))] {
        t.go("table", json!({ "op": op }));
        assert_eq!(size(&mut t), want, "{op}");
    }
    t.go("select_cells", json!({ "from": [0, 0], "to": [1, 1] }));
    t.go("table", json!({ "op": "merge" }));
    t.go("table", json!({ "op": "split", "rows": 2, "cols": 2 }));
    for op in ["same_width", "same_height", "transpose"] { t.go("select_cells", json!({ "from": [0, 0], "to": [2, 2] })); t.go("table", json!({ "op": op })); }
    t.go("set_cells", json!({ "fill": { "color": "#ddeeff" }, "valign": "center", "border": { "kind": "solid", "width": 0.4, "color": "#112233" } }));
    t.go("set_table", json!({ "repeat_title": true, "split": "row" }));
    t.go("table", json!({ "op": "style", "n": 1 }));
    t.go("select_cells", json!({ "from": [0, 0], "to": [1, 1] }));
    t.go("copy", json!({}));
    t.go("paste", json!({}));
    t.go("table", json!({ "op": "delete_table" }));
    t.go("move", json!({ "unit": "document" }));

    t.go("insert_table", json!({ "data": [["3"], ["1"], ["2"], [""]] }));
    t.go("select_cells", json!({ "from": [3, 0] }));
    t.go("table", json!({ "op": "formula", "formula": "=SUM(A1:A3)" }));
    let all = t.go("read", json!({})).to_string();
    assert!(all.contains("[3,0,\"6\""), "{all}");
    t.go("select_cells", json!({ "from": [0, 0], "to": [2, 0] }));
    t.go("table", json!({ "op": "sort" }));
    let all = t.go("read", json!({})).to_string();
    assert!(all.contains("[0,0,\"1\"") && all.contains("[2,0,\"3\""), "{all}");
    t.go("table", json!({ "op": "to_text" }));
    let s = t.paras().join("|");
    assert!(s.contains("1|2|3|6"), "{s}");
    t.go("select_all", json!({}));
    t.go("text_to_table", json!({ "separator": "tab" }));
}

const PNG: &str = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==";

fn rich(t: &mut T) {
    t.go("set_meta", json!({ "title": "종합 문서", "author": "Tester" }));
    t.go("insert_text", json!({ "text": "종합 문서" }));
    t.go("apply_style", json!({ "id": 2 }));
    t.go("enter", json!({}));
    t.go("apply_style", json!({ "id": 0 }));
    t.go("insert_markdown", json!({ "text": "본문에 **굵은 글자**와 *기울인 글자*가 있습니다.\n\n## 목록\n\n- 하나\n- 둘\n  - 둘의 하나\n\n1. 첫째\n2. 둘째\n\n| 과목 | 점수 |\n|---|--:|\n| 국어 | 90 |\n| 수학 | 85 |\n\n식 $x^2$ 은 다음과 같다.\n\n$$\\frac{a}{b}=\\sqrt{c}$$\n\n[누리집](https://example.com/a)을 본다.\n" }));
    t.go("append", json!({ "text": "각주가 있는 문장" }));
    t.go("insert_note", json!({ "text": "각주 내용" }));
    t.go("leave", json!({}));
    t.go("append", json!({ "text": "그림:" }));
    t.go("insert_picture", json!({ "data": PNG, "width": 20, "height": 20, "desc": "네모" }));
    t.go("append", json!({ "text": "글상자:" }));
    t.go("insert_shape", json!({ "kind": "rect", "width": 40, "height": 15, "text": "상자 글" }));
    t.go("append", json!({ "text": "차트:" }));
    t.go("insert_chart", json!({ "chart": { "kind": "bar", "title": "판매", "cats": ["1월", "2월"], "series": [["서울", [3, 5]], ["부산", [2, 4]]], "legend": "right" } }));
    t.go("header", json!({ "text": "머리말 글" }));
    t.go("leave", json!({}));
    t.go("header", json!({ "foot": true, "text": "꼬리말 글" }));
    t.go("leave", json!({}));
    t.go("append", json!({ "text": "끝 문장" }));
}

#[test]
fn conversions() {
    let mut t = T::new();
    rich(&mut t);
    let doc = t.0.cur;
    let words = ["종합 문서", "굵은 글자", "목록", "둘의 하나", "둘째", "국어", "85", "누리집", "각주 내용", "상자 글", "끝 문장"];
    let mut bad = vec![];
    if let Ok(d) = std::env::var("HANGUL_OUT") { std::fs::create_dir_all(&d).unwrap(); }
    for f in ["hwp", "hwpx", "docx", "odt", "rtf", "epub", "html", "md", "txt", "pdf"] {
        t.go("use", json!({ "doc": doc }));
        let d = t.save(f);
        if let Ok(o) = std::env::var("HANGUL_OUT") { std::fs::write(format!("{o}/rich.{f}"), &d).unwrap(); }
        t.open(&format!("a.{f}"), &d);
        if f == "pdf" { t.go("pdf_edit", json!({})); }
        let s = t.go("read", json!({}));
        let all = s.to_string();
        for w in words { if !all.contains(w) { bad.push(format!("{f}: '{w}' is lost")) } }
        if f != "txt" { if !all.contains("\"table\"") { bad.push(format!("{f}: no table")) } }
        if !matches!(f, "txt" | "pdf") {
            if !all.contains("\"equation\"") { bad.push(format!("{f}: no equation")) }
            if !all.contains("\"picture\"") { bad.push(format!("{f}: no picture")) }
        }
        if matches!(f, "hwp" | "hwpx" | "docx" | "odt" | "rtf") { for w in ["머리말 글", "꼬리말 글"] { if !all.contains(w) { bad.push(format!("{f}: '{w}' is lost")) } } }
        if matches!(f, "hwp" | "hwpx") && !all.contains("\"chart\"") { bad.push(format!("{f}: no chart")) }
        // Again, to see that what was read can be written.
        let _ = t.save("hwpx");
    }
    assert!(bad.is_empty(), "\n{}", bad.join("\n"));
}

#[test]
fn objects_fields_review() {
    let mut t = T::new();
    rich(&mut t);
    let l = t.go("objects", json!({}));
    let l = l.as_array().unwrap().clone();
    println!("{}", l.iter().map(|o| o["kind"].to_string()).collect::<Vec<_>>().join(" "));
    for o in &l {
        t.go("select_objects", json!({ "objs": [o["obj"]] }));
        t.go("object_info", json!({ "obj": o["obj"] }));
        if o["kind"] == "table" || o["kind"] == "equation" { continue }
        t.go("set_object", json!({ "width": 30, "height": 25, "angle": 0, "inline": false, "wrap": "square", "x": 50, "y": 60, "caption": { "text": "설명", "side": "bottom" } }));
        for to in ["front", "back", "forward", "backward", "in_front_of_text", "behind_text"] { t.go("order", json!({ "to": to })); }
        t.go("copy", json!({}));
        t.go("paste", json!({}));
        t.go("undo", json!({}));
    }
    t.go("caret", json!({ "pos": [0, 1, 0] }));
    t.go("insert_shape", json!({ "kind": "ellipse", "width": 20, "height": 20, "page": 0, "x": 30, "y": 30 }));
    t.go("insert_shape", json!({ "kind": "line", "width": 20, "height": 20, "page": 0, "x": 60, "y": 30 }));
    let l = t.go("objects", json!({}));
    let two: Vec<Value> = l.as_array().unwrap().iter().filter(|o| o["kind"] == "shape" || o["kind"] == "line").map(|o| o["obj"].clone()).collect();
    assert_eq!(two.len(), 2, "{l}");
    t.go("select_objects", json!({ "objs": two }));
    t.go("align_objects", json!({ "how": "top" }));
    t.go("group", json!({}));
    t.go("ungroup", json!({}));
    t.go("delete_objects", json!({}));
    t.go("append", json!({ "text": "여기" }));
    for v in [json!({ "kind": "hyperlink", "url": "https://example.com", "text": "가기" }), json!({ "kind": "press_here", "guide": "이름을 쓰세요", "name": "성명" }), json!({ "kind": "date" }), json!({ "kind": "summary", "what": "title" }), json!({ "kind": "mail_merge", "name": "받는이" })] { t.go("insert_field", v); t.go("move", json!({ "unit": "document" })); t.go("enter", json!({})); }
    for w in ["page_number", "auto_number", "new_number", "page_hide", "page_odd", "bookmark", "index_mark", "overlap", "ruby", "comment"] { t.go("insert_misc", json!({ "what": w, "text": "가", "name": "표시", "base": "漢", "place": "bottom_center", "kind": "page" })); }
    t.go("goto", json!({ "bookmark": "표시" }));
    assert!(!t.go("bookmarks", json!({})).as_array().unwrap().is_empty());
    t.go("fill_fields", json!({ "values": { "성명": "홍길동" } }));
    assert!(t.paras().join("|").contains("홍길동"));
    t.go("caret", json!({ "pos": [0, 0, 0] }));
    t.go("insert_toc", json!({ "depth": 3 }));
    t.go("update_fields", json!({}));
    t.go("append", json!({ "text": "x" }));
    t.go("insert_index", json!({}));
    for k in ["button", "check", "radio", "combo", "edit"] { t.go("insert_form", json!({ "kind": k, "name": k, "text": k, "items": ["a", "b"] })); }
    t.go("fields", json!({}));
    t.go("insert_textart", json!({ "text": "글맵시" }));
    t.go("insert_equation", json!({ "latex": "\\sum_{i=1}^{n} i" }));
    t.go("select_para", json!({ "para": 1 }));
    t.go("insert_memo", json!({ "text": "메모" }));
    assert_eq!(t.go("memos", json!({})).as_array().unwrap().len(), 1);
    for f in ["hwp", "hwpx"] { let d = t.save(f); let id = t.0.cur; t.open(&format!("b.{f}"), &d); assert_eq!(t.go("memos", json!({})).as_array().unwrap().len(), 1, "{f}"); t.go("use", json!({ "doc": id })); }
    let r = t.go("mail_merge", json!({ "rows": [{ "받는이": "갑" }, { "받는이": "을" }] }));
    let s = (0..t.go("info", json!({}))["sections"].as_array().unwrap().len()).map(|s| t.go("read", json!({ "section": s })).to_string()).collect::<String>();
    assert!(s.contains('갑') && s.contains('을'), "{r}");
}

#[test]
fn changes_find_page() {
    let mut t = T::new();
    t.go("insert_text", json!({ "text": "하나 둘 셋 둘 넷" }));
    let n = t.go("find", json!({ "text": "둘" }));
    println!("{n}");
    t.go("replace", json!({ "text": "둘", "with": "2", "all": true }));
    assert_eq!(t.paras(), ["하나 2 셋 2 넷"]);
    t.go("replace", json!({ "text": "(\\d) 셋", "with": "$1 three", "all": true, "regex": true }));
    assert_eq!(t.paras(), ["하나 2 three 2 넷"]);
    t.go("track", json!({ "on": true }));
    t.go("select", json!({ "from": [0, 0, 0], "to": [0, 0, 2] }));
    t.go("insert_text", json!({ "text": "일" }));
    assert!(t.go("changes", json!({})).as_array().unwrap().len() >= 2);
    t.go("settle", json!({ "accept": false, "all": true }));
    assert_eq!(t.paras(), ["하나 2 three 2 넷"]);
    t.go("select", json!({ "from": [0, 0, 0], "to": [0, 0, 2] }));
    t.go("insert_text", json!({ "text": "일" }));
    t.go("settle", json!({ "accept": true, "all": true }));
    assert_eq!(t.paras(), ["일 2 three 2 넷"]);
    t.go("track", json!({ "on": false }));
    t.go("page_setup", json!({ "paper": "A5", "landscape": true, "margins": { "left": 10, "right": 10 }, "columns": { "count": 2, "gap": 8 } }));
    let p = t.go("pages", json!({}));
    assert!(p[0][0].as_f64() > p[0][1].as_f64(), "{p}");
    for k in ["line", "page", "column", "columns", "section"] { t.go("break", json!({ "kind": k })); t.go("insert_text", json!({ "text": k })); }
    assert_eq!(t.state()["sections"], 2);
    let before = t.go("read", json!({}));
    t.err("batch", json!({ "commands": [{ "method": "insert_text", "args": { "text": "zzz" } }, { "method": "apply_style", "args": { "id": 999 } }] }));
    assert_eq!(before, t.go("read", json!({})));
    t.go("batch", json!({ "commands": [{ "method": "append", "args": { "text": "가" } }, { "method": "append", "args": { "text": "나" } }] }));
    t.go("undo", json!({}));
    assert_eq!(before, t.go("read", json!({})));
    t.go("record", json!({ "on": true }));
    t.go("insert_text", json!({ "text": "m" }));
    let r = t.go("record", json!({ "on": false }));
    t.go("play", json!({ "commands": r }));
    assert_eq!(t.go("commands", json!({})).as_array().unwrap().len(), COMMANDS.len());
}

#[test]
fn window_and_print() {
    let mut t = T::new();
    rich(&mut t);
    let pages = t.go("pages", json!({})).as_array().unwrap().len();
    for p in 0..pages { assert!(!t.0.call("ops", &json!({ "page": p }), &[]).unwrap().1.is_empty()); }
    let mut seen = std::collections::BTreeSet::new();
    let mut y = 0.0;
    while y < 84000.0 { let mut x = 0.0; while x < 59000.0 {
        let h = t.go("hit", json!({ "page": 0, "x": x, "y": y }));
        seen.insert(h["zone"].to_string());
        for m in ["down", "extend", "word", "para"] { t.go("click", json!({ "page": 0, "x": x, "y": y, "mode": m })); }
        t.go("quads", json!({ "from": 0, "to": pages }));
        x += 9000.0 } y += 4000.0 }
    println!("{seen:?}");
    for v in [json!({}), json!({ "per_sheet": 2 }), json!({ "per_sheet": 4, "border": true, "watermark": "초안" }), json!({ "booklet": true }), json!({ "pages": "1", "scale": "fit", "paper": { "w": 148, "h": 210 }, "copies": 2, "spread_copies": true })] {
        let (r, d) = t.0.call("print", &v, &[]).unwrap();
        assert!(d.starts_with(b"%PDF"), "{r}");
        let (_, png) = t.0.call("print_page", &{ let mut v = v.clone(); v["sheet"] = json!(0); v["dots"] = json!(0.5); v }, &[]).unwrap();
        assert!(png.starts_with(b"\x89PNG"));
    }
    assert!(t.err("print", json!({ "pages": "abc" })).contains("page range"));
    t.0.call("page_png", &json!({ "page": 0, "scale": 1 }), &[]).unwrap();
}

/// Lines of a table moved with the mouse: rows go by the height that is seen, chosen columns and rows change together.
#[test]
fn table_lines_move() {
    let mut t = T::new();
    t.go("insert_table", json!({ "rows": 4, "cols": 4, "data": [["가\n나\n다", "b", "c", "d"]] }));
    let o = t.state()["table"]["obj"].clone();
    let sizes = |t: &mut T, k: &str| -> Vec<f64> { t.go("table_info", json!({}))[k].as_array().unwrap().iter().map(|x| x.as_f64().unwrap()).collect() };
    let near = |a: f64, b: f64| assert!((a - b).abs() < 0.1, "{a} is not {b}");
    let rows = |t: &mut T| -> Vec<f64> { t.go("table_lines", json!({ "obj": o, "from": 0, "to": 0 }))["parts"][0]["rows"].as_array().unwrap().iter().map(|r| (r[3].as_f64().unwrap() - r[2].as_f64().unwrap()) / 7200.0 * 25.4).collect() };
    // Three lines are higher than the height that is kept: 3 mm more are seen as 3 mm more.
    let a = rows(&mut t);
    t.go("table", json!({ "op": "move_row", "obj": o, "index": 0, "by": 3 }));
    let b = rows(&mut t);
    near(b[0], a[0] + 3.0); near(b[1], a[1]);
    t.go("table", json!({ "op": "move_row", "obj": o, "index": 0, "by": -50 }));
    near(rows(&mut t)[0], a[0]);
    // One line alone: its neighbour gives.
    let w = sizes(&mut t, "col_widths");
    t.go("table", json!({ "op": "move_col", "obj": o, "index": 1, "by": 5 }));
    let n = sizes(&mut t, "col_widths");
    near(n[1], w[1] + 5.0); near(n[2], w[2] - 5.0); near(n[0], w[0]);
    t.go("undo", json!({}));
    // Columns 0 to 2 together: the line behind column 1 goes 6 mm, each gets 3 mm, the last gives 9.
    t.go("select_cells", json!({ "obj": o, "from": [0, 0], "to": [3, 2] }));
    t.go("table", json!({ "op": "move_col", "obj": o, "index": 1, "by": 6 }));
    let n = sizes(&mut t, "col_widths");
    for i in 0..3 { near(n[i], w[i] + 3.0) }
    near(n[3], w[3] - 9.0);
    t.go("table", json!({ "op": "move_col", "obj": o, "index": 1, "by": -500 }));
    assert!(sizes(&mut t, "col_widths").iter().all(|x| *x > 2.9));
    near(sizes(&mut t, "col_widths").iter().sum(), w.iter().sum());
    t.go("undo", json!({})); t.go("undo", json!({}));
    // Rows 1 to 3 together.
    t.go("select_cells", json!({ "obj": o, "from": [1, 0], "to": [3, 0] }));
    let a = rows(&mut t);
    t.go("table", json!({ "op": "move_row", "obj": o, "index": 3, "by": 9 }));
    let b = rows(&mut t);
    near(b[0], a[0]); for i in 1..4 { near(b[i], a[i] + 3.0) }
    t.go("select_cells", json!({ "obj": o, "from": [0, 0], "to": [3, 0] }));
    t.go("table", json!({ "op": "same_height" }));
    let b = rows(&mut t); for i in 1..4 { near(b[i], b[0]) }
}

/// Under a last table or framed paragraph one can write: pointing there, going down, or an empty line ends the frame.
#[test]
fn a_new_page() {
    let mut t = T::new();
    t.go("insert_text", json!({ "text": "하나" })); t.go("enter", json!({})); t.go("insert_text", json!({ "text": "둘" }));
    t.go("move", json!({ "unit": "document", "back": true }));
    t.go("new_page", json!({}));
    assert_eq!((t.go("state", json!({}))["pages"].as_i64(), t.paras()), (Some(2), vec!["하나".to_string(), "둘".into(), "".into()]));
    t.go("insert_text", json!({ "text": "셋" }));
    // Between two pages: the second one goes on after the empty page.
    t.go("caret", json!({ "pos": [0, 0, 0] }));
    t.go("new_page", json!({}));
    assert_eq!((t.go("state", json!({}))["pages"].as_i64(), t.paras()[2].as_str(), t.paras()[3].as_str()), (Some(3), "", "셋"));
    t.go("undo", json!({}));
    assert_eq!(t.go("state", json!({}))["pages"], 2);
}

#[test]
fn words_over_a_picture() {
    let mut t = T::new();
    t.go("insert_text", json!({ "text": "그림 위에 놓인 글" }));
    let at = t.go("set_view", json!({ "page": 0 })); let _ = at;
    t.go("insert_shape", json!({ "kind": "rect", "width": 160, "height": 100, "page": 0, "x": 20, "y": 20 }));
    t.go("set_object", json!({ "fill": "#ffcc00", "wrap": "front" }));
    let (words, empty) = (json!({ "page": 0, "x": 9500.0, "y": 10600.0 }), json!({ "page": 0, "x": 40000.0, "y": 20000.0 }));
    assert!(t.go("hit", words.clone())["obj"].is_array(), "in front the shape answers");
    for deep in [false, true] {
        t.go("order", json!({ "to": "behind_text" }));
        assert!(t.go("hit", words.clone())["obj"].is_null(), "the words answer");
        assert!(t.go("hit", empty.clone())["obj"].is_array(), "beside the words the shape answers");
        assert!(t.go("hit", json!({ "page": 0, "x": 9500.0, "y": 10600.0, "things": true }))["obj"].is_array());
        t.go("click", words.clone());
        t.go("insert_text", json!({ "text": if deep { "나" } else { "가" } }));
        assert!(t.paras()[0].contains(if deep { "나" } else { "가" }), "{:?}", t.paras());
        t.go("click", empty.clone());
        t.go("order", json!({ "to": "in_front_of_text" }));
    }
}

#[test]
fn writing_below_the_end() {
    let page_h = |t: &mut T| t.go("pages", json!({}))[0][1].as_f64().unwrap();
    // The weekly report ends with a framed paragraph.
    let mut t = T::new();
    t.go("sample", json!({ "n": 4, "name": "w" }));
    let n = t.paras().len();
    let h = page_h(&mut t);
    let below = json!({ "page": 0, "x": 20000, "y": h - 9000.0, "mode": "down" });
    t.go("click", below.clone());
    t.go("insert_text", json!({ "text": "아래에 쓴 글" }));
    let p = t.paras();
    assert_eq!((p.len(), p[n].as_str()), (n + 1, "아래에 쓴 글"));
    assert_eq!(t.go("format", json!({}))["para"]["border"], t.go("format", json!({ "pos": { "sec": 0, "steps": [], "para": 0, "off": 0 } }))["para"]["border"]);
    t.go("click", below.clone());
    assert_eq!(t.paras().len(), n + 1, "a second click adds nothing");
    t.go("undo", json!({})); t.go("undo", json!({}));
    assert_eq!(t.paras().len(), n);
    // Enter twice at the end of the frame leaves it.
    t.go("move", json!({ "unit": "document" }));
    t.go("enter", json!({})); let inside = t.go("format", json!({}))["para"]["border"].clone();
    t.go("enter", json!({}));
    assert_eq!(t.paras().len(), n + 1);
    assert_ne!(t.go("format", json!({}))["para"]["border"], inside);
    // A table at the very end, by the mouse and by the keys.
    for keys in [false, true] {
        let mut t = T::new();
        t.go("insert_table", json!({ "rows": 2, "cols": 2 }));
        let h = page_h(&mut t);
        if keys { t.go("move", json!({ "unit": "line" })); t.go("move", json!({ "unit": "line" })); } else { t.go("click", json!({ "page": 0, "x": 20000, "y": h / 2.0, "mode": "down" })); }
        t.go("insert_text", json!({ "text": "표 아래" }));
        assert!(t.paras().iter().any(|p| p == "표 아래"), "{keys} {:?}", t.paras());
        assert!(t.state()["table"].is_null());
    }
}

#[test]
fn structure_of_the_document() {
    let mut t = T::new();
    let seen = |t: &mut T| t.go("structure", json!({})).as_array().unwrap().iter().map(|n| format!("{}{}:{}", " ".repeat(n["depth"].as_u64().unwrap() as usize), n["kind"].as_str().unwrap(), n["text"].as_str().unwrap())).collect::<Vec<_>>();
    // Without headings the paragraphs stand for them; empty ones are left out.
    t.go("insert_text", json!({ "text": "첫 글\n\n둘째 글" }));
    assert_eq!(seen(&mut t), ["text:첫 글", "text:둘째 글"]);
    t.0.call("new", &json!({}), &[]).unwrap();
    // A level that is skipped (1 → 3) stands one step in.
    for (level, text) in [(1, "하나"), (3, "속"), (1, "둘")] {
        t.go("insert_text", json!({ "text": text }));
        t.go("apply_style", json!({ "name": format!("개요 {level}") }));
        t.go("insert_text", json!({ "text": "\n" }));
        t.go("apply_style", json!({ "name": "바탕글" }));
        t.go("insert_text", json!({ "text": "본문\n" }));
        if level == 3 { t.go("insert_table", json!({ "rows": 1, "cols": 2, "data": [["가", "나"]] })); t.go("move", json!({ "unit": "document" })); }
    }
    let s = seen(&mut t);
    assert_eq!(s.iter().map(|x| x.split(' ').next_back().unwrap()).filter(|x| x.contains("하나") || x.contains("속") || x.contains("둘")).count(), 3, "{s:?}");
    let n = t.go("structure", json!({}));
    let depth = |kind: &str| n.as_array().unwrap().iter().filter(|x| x["kind"] == kind).map(|x| x["depth"].as_u64().unwrap()).collect::<Vec<_>>();
    assert_eq!((depth("heading"), depth("table"), depth("text")), (vec![0, 1, 0], vec![2], vec![]), "{s:?}");
    let table = n.as_array().unwrap().iter().find(|x| x["kind"] == "table").unwrap();
    assert_eq!(table["text"], "가 나");
    t.go("select_objects", json!({ "objs": [table["obj"]] }));
    // The bookmarks of the PDF made of it are the headings.
    let d = t.save("pdf");
    let pdf = t.open("a.pdf", &d);
    let marks = t.go("pdf_outline", json!({ "pdf": pdf["pdf"] }));
    let marks: Vec<_> = marks.as_array().unwrap().iter().map(|m| (m["depth"].as_u64().unwrap(), m["text"].as_str().unwrap().split(' ').next_back().unwrap(), m["page"].as_u64(), m["y"].is_number())).collect();
    assert_eq!(marks, [(0, "하나", Some(0), true), (1, "속", Some(0), true), (0, "둘", Some(0), true)]);
}
