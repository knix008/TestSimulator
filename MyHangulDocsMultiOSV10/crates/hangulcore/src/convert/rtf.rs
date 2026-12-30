//! Rich text.
use super::*;
use crate::edit::table::new_cell;

pub fn read(data: &[u8]) -> Result<Document, String> {
    let mut b = Build::new();
    let s: Vec<u8> = data.to_vec();
    #[derive(Clone, Default)]
    struct St { ch: serde_json::Map<String, Value>, pa: serde_json::Map<String, Value>, skip: bool, uc: usize, table: bool, dest: u8, charset: u32, part: u32, link: u32 }
    let mut st = St { uc: 1, ..Default::default() };
    let mut stack: Vec<St> = vec![];
    let mut fonts: HashMap<i64, (String, u32)> = HashMap::new();
    let (mut colors, mut rgb3): (Vec<Option<String>>, [i64; 3]) = (vec![], [-1; 3]);
    let mut cur_font = 0i64;
    let mut name = vec![];
    let mut bytes: Vec<u8> = vec![];
    let mut pict = String::new();
    let (mut pw, mut ph) = (0i64, 0i64);
    let mut code = 1252i64;
    // Rows of a table: the edges of its cells and what has been read.
    type Edge = (i64, u8, Option<String>);
    type Row = (Vec<Edge>, Vec<Vec<Arc<Para>>>);
    let mut edges: Vec<Edge> = vec![];
    let mut edge: (u8, Option<String>) = (0, None);
    let mut row: Vec<Vec<Arc<Para>>> = vec![];
    let mut rows: Vec<Row> = vec![];
    // Notes, headers and footers interrupt the text: what was being read waits here.
    let mut parts: Vec<(u32, bool, Vec<Row>, Vec<Vec<Arc<Para>>>, u8)> = vec![];
    let mut heads: Vec<Ctrl> = vec![];
    let (mut order, mut end_note, mut script, mut inst) = (0u32, false, String::new(), String::new());
    let mut page = [0i64; 7];
    let mut in_cell = false;
    let mut skip = 0usize;
    fn dec(b: &[u8], charset: u32, code: i64) -> String {
        let e = match (charset, code) { (129, _) | (0 | 1, 949) => encoding_rs::EUC_KR, (128, _) | (0 | 1, 932) => encoding_rs::SHIFT_JIS, (134, _) | (0 | 1, 936) => encoding_rs::GBK, (136, _) | (0 | 1, 950) => encoding_rs::BIG5, _ if b.windows(2).any(|w| w[0] > 0xA0 && w[1] > 0xA0) && code == 949 => encoding_rs::EUC_KR, _ => encoding_rs::WINDOWS_1252 };
        e.decode(b).0.into()
    }
    fn finish(b: &mut Build, rows: &mut Vec<Row>) {
        if rows.is_empty() { return }
        let mut xs: Vec<i64> = rows.iter().flat_map(|r| r.0.iter().map(|e| e.0)).chain([0]).collect();
        xs.sort();
        xs.dedup_by(|a, b| (*a - *b).abs() < 30);
        let near = |x: i64| xs.iter().enumerate().min_by_key(|e| (e.1 - x).abs()).unwrap().0 as u16;
        let border = b.border(&json!({ "all": { "kind": "solid", "width": 0.12, "color": "#000000" } }));
        let mut cells: Vec<Cell> = vec![];
        for (r, (e, c)) in rows.drain(..).enumerate() {
            let mut from = 0;
            for (i, p) in c.into_iter().enumerate() {
                let last = (xs[xs.len() - 1] + 1000, 0, None);
                let (x, merged, fill) = e.get(i).unwrap_or(&last);
                let to = near(*x);
                if to <= from { continue }
                if *merged == 2 {
                    if let Some(q) = cells.iter_mut().rev().find(|q| q.col == from && q.row + q.rs == r as u16) { q.rs += 1; from = to; continue }
                }
                let border = match fill { Some(c) => b.border(&json!({ "all": { "kind": "solid", "width": 0.12, "color": "#000000" }, "fill": { "color": c } })), None => border };
                let mut q = new_cell(r as u16, from, 0, 0, border, 0, 0);
                (q.cs, q.paras) = (to - from, p);
                cells.push(q);
                from = to;
            }
        }
        let cols = xs.windows(2).map(|w| ((w[1] - w[0]) * 5) as i32).collect();
        let w = b.width;
        b.table(cells, cols, w);
    }
    macro_rules! flush { () => { if !bytes.is_empty() { let t = dec(&bytes, st.charset, code); bytes.clear(); match st.dest { 0 if !st.skip => { if !b.is_open() { if !st.table && !in_cell { finish(&mut b, &mut rows) } b.open(0, &Value::Object(st.pa.clone())) } b.words(&t, &Value::Object(st.ch.clone())) } 1 => name.extend(t.chars()), 3 => pict += &t, 6 => script += &t, 5 => inst += &t, _ => {} } } } }
    let mut i = 0;
    while i < s.len() {
        let c = s[i];
        i += 1;
        match c {
            b'{' => { flush!(); stack.push(st.clone()) }
            b'}' => {
                flush!();
                if st.dest == 3 && !pict.is_empty() && stack.last().is_none_or(|p| p.dest != 3) {
                    let h: Vec<u8> = pict.bytes().filter(|c| c.is_ascii_hexdigit()).collect();
                    let d: Vec<u8> = h.chunks(2).filter_map(|c| u8::from_str_radix(std::str::from_utf8(c).ok()?, 16).ok()).collect();
                    pict.clear();
                    b.picture(d, Some((pw * 5) as i32).filter(|v| *v > 0), Some((ph * 5) as i32).filter(|v| *v > 0), "");
                }
                if st.dest == 1 && !name.is_empty() { let n: String = name.drain(..).collect(); fonts.insert(cur_font, (n.trim_end_matches(';').trim().into(), st.charset)); }
                let up = stack.pop().unwrap_or_default();
                if st.dest == 6 && up.dest != 6 && !script.is_empty() { b.equation(script.trim()); script.clear() }
                if st.link != up.link && st.link != 0 { b.ctrl(Ctrl::FieldEnd(st.link)) }
                if st.part != up.part {
                    if let Some((_, cell, r, o, kind)) = parts.pop() {
                        if in_cell { b.leave(); }
                        finish(&mut b, &mut rows);
                        let mut v = b.leave();
                        if v.len() > 1 && v.last().is_some_and(|p| p.is_empty()) { v.pop(); }
                        (in_cell, rows, row) = (cell, r, o);
                        if kind == 0 { b.note(end_note, v) } else if kind < 7 { heads.push(Ctrl::Header { foot: kind > 3, apply: [0, 0, 1, 2, 0, 1, 2][kind as usize], paras: v }) }
                    }
                }
                st = up;
            }
            b'\\' => {
                let Some(n) = s.get(i).copied() else { break };
                if !n.is_ascii_alphabetic() {
                    i += 1;
                    match n {
                        b'\'' => { let v = s.get(i..i + 2).and_then(|h| u8::from_str_radix(std::str::from_utf8(h).ok()?, 16).ok()); i += 2; if skip > 0 { skip -= 1 } else if let Some(v) = v { bytes.push(v) } }
                        b'*' => { st.skip = true; st.dest = 9 }
                        b'~' => { flush!(); if st.dest == 0 && !st.skip { b.words("\u{A0}", &Value::Object(st.ch.clone())) } }
                        b'\\' | b'{' | b'}' => bytes.push(n),
                        b'_' => bytes.push(b'-'),
                        b'\n' | b'\r' => {}
                        _ => {}
                    }
                    continue;
                }
                let from = i;
                while s.get(i).is_some_and(|c| c.is_ascii_alphabetic()) { i += 1 }
                let w = std::str::from_utf8(&s[from..i]).unwrap_or("").to_string();
                let nf = i;
                if s.get(i) == Some(&b'-') { i += 1 }
                while s.get(i).is_some_and(|c| c.is_ascii_digit()) { i += 1 }
                let n: Option<i64> = std::str::from_utf8(&s[nf..i]).ok().and_then(|x| x.parse().ok());
                if s.get(i) == Some(&b' ') { i += 1 }
                let v = n.unwrap_or(1);
                let on = n != Some(0);
                if w != "u" { flush!() }
                let color = |v: i64| colors.get(v as usize).cloned().flatten();
                match w.as_str() {
                    "ansicpg" => code = v,
                    "fonttbl" => st.dest = 1, "colortbl" => { st.dest = 2; colors.clear() }
                    "stylesheet" | "info" | "headerf" | "footerf" | "generator" | "nonshppict" | "hangulfallback" | "object" | "listtable" | "listoverridetable" => { st.skip = true; st.dest = 9 }
                    "footnote" | "header" | "headerl" | "headerr" | "footer" | "footerl" | "footerr" if !st.skip => {
                        if w == "footnote" && !b.is_open() { b.open(0, &Value::Object(st.pa.clone())) }
                        order += 1;
                        let kind = match w.as_str() { "footnote" => 0, "header" => 1, "headerl" => 2, "headerr" => 3, "footer" => 4, "footerl" => 5, _ => 6 };
                        parts.push((order, in_cell, std::mem::take(&mut rows), std::mem::take(&mut row), kind));
                        (st.part, in_cell, end_note) = (order, false, false);
                        st.ch.clear();
                        st.pa.clear();
                        b.enter();
                    }
                    "ftnalt" => end_note = true,
                    "chpgn" if st.dest == 0 && !st.skip => b.ctrl(Ctrl::AutoNum { kind: 0, fmt: 0, sup: false, num: 0, before: 0, after: 0 }),
                    "hangulequation" => { st.dest = 6; st.skip = false; script.clear() }
                    "field" => inst.clear(),
                    "fldinst" => { st.dest = 5; st.skip = false }
                    "fldrslt" => {
                        let t = inst.trim().to_string();
                        if let Some(u) = t.strip_prefix("HYPERLINK") {
                            let mut q = u.split('"');
                            let local = q.next().unwrap_or("").contains("\\l");
                            let u = q.next().map(String::from).unwrap_or_else(|| u.trim().to_string());
                            if !u.is_empty() {
                                let mut id = 0;
                                if !b.is_open() { b.open(0, &Value::Object(st.pa.clone())) }
                                b.link(&if local { format!("#{u}") } else { u }, |_| {});
                                // `link` closes at once; the end moves behind the words.
                                let p = b.para();
                                if let Some(Ctrl::FieldEnd(i)) = p.ctrls.last() { id = *i; p.ctrls.pop(); p.text.pop(); }
                                st.link = id;
                            }
                        } else if t.starts_with("PAGE") || t.starts_with("NUMPAGES") {
                            b.ctrl(Ctrl::AutoNum { kind: if t.starts_with('N') { 6 } else { 0 }, fmt: 0, sup: false, num: 0, before: 0, after: 0 });
                            st.skip = true;
                            st.dest = 9;
                        }
                    }
                    "paperw" => page[0] = v, "paperh" => page[1] = v, "margl" => page[2] = v, "margr" => page[3] = v, "margt" => page[4] = v, "margb" => page[5] = v, "landscape" => page[6] = 1,
                    "sl" => { if v != 0 && n.is_some() { st.pa.insert("line_spacing".into(), json!((v.abs() as f64 * 130.0 / 240.0).round())); } }
                    "slmult" => { if v == 0 { if let Some(l) = st.pa.get("line_spacing").and_then(|l| l.as_f64()) { st.pa.insert("line_spacing".into(), json!(l * 240.0 / 130.0 / 20.0)); st.pa.insert("line_spacing_kind".into(), json!("atleast")); } } }
                    "pagebb" => { st.pa.insert("page_before".into(), json!(true)); }
                    "clvmgf" => edge.0 = 1, "clvmrg" => edge.0 = 2, "clcbpat" => edge.1 = color(v),
                    "shppict" => { st.skip = false; st.dest = 0 }
                    "pict" => { st.dest = 3; st.skip = false; (pw, ph) = (0, 0) }
                    "picwgoal" => pw = v, "pichgoal" => ph = v,
                    "f" if st.dest == 1 => { if !name.is_empty() { let x: String = name.drain(..).collect(); fonts.insert(cur_font, (x.trim_end_matches(';').trim().into(), st.charset)); } cur_font = v }
                    "fcharset" => st.charset = v as u32,
                    "red" => rgb3[0] = v, "green" => rgb3[1] = v, "blue" => rgb3[2] = v,
                    "f" => if let Some(f) = fonts.get(&v) { st.charset = f.1; st.ch.insert("font".into(), json!(f.0)); },
                    "fs" => { st.ch.insert("size".into(), json!(v as f64 / 2.0)); }
                    "b" => { st.ch.insert("bold".into(), json!(on)); } "i" => { st.ch.insert("italic".into(), json!(on)); }
                    "ul" | "uld" | "uldb" => { st.ch.insert("underline".into(), json!(if on { "bottom" } else { "none" })); } "ulnone" => { st.ch.remove("underline"); }
                    "strike" => { st.ch.insert("strike".into(), json!(on)); }
                    "super" => { st.ch.insert("super".into(), json!(true)); } "sub" => { st.ch.insert("sub".into(), json!(true)); } "nosupersub" => { st.ch.remove("super"); st.ch.remove("sub"); }
                    "cf" => { st.ch.insert("color".into(), json!(color(v).unwrap_or("#000000".into()))); }
                    "highlight" | "cb" | "chcbpat" => { if let Some(c) = color(v) { st.ch.insert("shade".into(), json!(c)); } else { st.ch.remove("shade"); } }
                    "plain" => { st.ch.clear(); st.charset = 0 }
                    "pard" => { st.pa.clear(); st.table = false }
                    "ql" => { st.pa.insert("align".into(), json!("left")); } "qr" => { st.pa.insert("align".into(), json!("right")); } "qc" => { st.pa.insert("align".into(), json!("center")); } "qj" => { st.pa.insert("align".into(), json!("justify")); }
                    "li" => { st.pa.insert("left".into(), json!(v as f64 / 20.0)); } "ri" => { st.pa.insert("right".into(), json!(v as f64 / 20.0)); } "fi" => { st.pa.insert("indent".into(), json!(v as f64 / 20.0)); }
                    "sb" => { st.pa.insert("before".into(), json!(v as f64 / 20.0)); } "sa" => { st.pa.insert("after".into(), json!(v as f64 / 20.0)); }
                    "uc" => st.uc = v.max(0) as usize,
                    "u" => { if !bytes.is_empty() { flush!() } let k = if v < 0 { v + 65536 } else { v } as u32; if st.dest == 1 { name.extend(char::from_u32(k)) } else if st.dest == 0 && !st.skip { if let Some(k) = char::from_u32(k) { if !b.is_open() { b.open(0, &Value::Object(st.pa.clone())) } b.words(&k.to_string(), &Value::Object(st.ch.clone())) } } skip = st.uc }
                    "par" if st.dest == 0 && !st.skip => { if !b.is_open() { b.open(0, &Value::Object(st.pa.clone())) } b.close() }
                    "line" if st.dest == 0 && !st.skip => b.words("\n", &Value::Object(st.ch.clone())),
                    "tab" if st.dest == 0 && !st.skip => b.words("\t", &Value::Object(st.ch.clone())),
                    "page" if st.dest == 0 && !st.skip => { if b.is_open() { b.close() } b.open(0, &Value::Object(st.pa.clone())); b.para().brk = 4 }
                    "bullet" => bytes.extend("•".bytes().take(0)), "emdash" => { if st.dest == 0 && !st.skip { b.words("—", &Value::Object(st.ch.clone())) } } "endash" => { if st.dest == 0 && !st.skip { b.words("–", &Value::Object(st.ch.clone())) } }
                    "lquote" | "rquote" | "ldblquote" | "rdblquote" if st.dest == 0 && !st.skip => b.words(match w.as_str() { "lquote" => "‘", "rquote" => "’", "ldblquote" => "“", _ => "”" }, &Value::Object(st.ch.clone())),
                    "trowd" => { if !in_cell { b.close(); b.enter(); in_cell = true } edges.clear(); edge = (0, None) }
                    "intbl" => { st.table = true; if !in_cell { b.close(); b.enter(); in_cell = true } }
                    "cellx" => { let e = std::mem::take(&mut edge); edges.push((v, e.0, e.1)) },
                    "cell" => if in_cell { row.push(b.leave()); b.enter() },
                    "row" => { if in_cell { b.leave(); in_cell = false } rows.push((edges.clone(), std::mem::take(&mut row))) }
                    _ => {}
                }
                skip = if w == "u" { skip } else { 0 };
            }
            b'\r' | b'\n' => {}
            b';' if st.dest == 2 => { colors.push((rgb3[0] >= 0).then(|| format!("#{:02x}{:02x}{:02x}", rgb3[0], rgb3[1], rgb3[2]))); rgb3 = [-1; 3] }
            c => if skip > 0 { skip -= 1 } else { bytes.push(c) },
        }
    }
    flush!();
    if in_cell { b.leave(); }
    finish(&mut b, &mut rows);
    let mut d = b.done();
    let s = &mut d.sections[0];
    if page[0] > 0 && page[1] > 0 {
        let g = &mut s.def.page;
        let (w, h) = ((page[0] * 5) as i32, (page[1] * 5) as i32);
        g.attr = g.attr & !1 | (w > h) as u32;
        (g.w, g.h) = (w.min(h), w.max(h));
        let m = |i: usize, d: i32| if page[i] > 0 { (page[i] * 5) as i32 } else { d };
        (g.left, g.right) = (m(2, 9000), m(3, 9000));
        let (t, o) = (m(4, 7200), m(5, 7200));
        (g.top, g.header, g.bottom, g.footer) = (t / 2, t - t / 2, o / 2, o - o / 2);
    }
    let p = Arc::make_mut(&mut s.paras[0]);
    // The page keeps its definitions first in the paragraph.
    for h in heads { let cs = p.cs_at(0); p.insert(0, &[Unit { c: OBJ, cs }], vec![h]) }
    crate::edit::pos::renew(p);
    Ok(d)
}

pub fn write(doc: &Document) -> Vec<u8> {
    let info = &doc.info;
    let mut fonts: Vec<String> = vec![];
    let mut colors: Vec<u32> = vec![0];
    let counted = crate::count::count(doc);
    fn words(s: &str) -> String {
        let mut o = String::new();
        for c in s.chars() {
            match c { '\\' | '{' | '}' => { o.push('\\'); o.push(c) } '\t' => o += "\\tab ", '\n' => o += "\\line ", HYPHEN => o.push('-'), NBSP | FWSP => o += "\\~", c if (c as u32) < 128 => o.push(c), c => { let mut b = [0u16; 2]; for u in c.encode_utf16(&mut b) { o += &format!("\\u{}?", *u as i16) } } }
        }
        o
    }
    struct X<'a> { doc: &'a Document, fonts: &'a mut Vec<String>, colors: &'a mut Vec<u32>, counted: &'a crate::text::Counted }
    impl X<'_> {
        fn para(&mut self, p: &Para, cell: bool) -> String {
            let info = &self.doc.info;
            let s = info.ps(p.ps);
            let mut o = format!("\\pard{}\\q{}\\li{}\\ri{}\\fi{}\\sb{}\\sa{}{} ", if cell { "\\intbl" } else { "" }, ["j", "l", "r", "c", "j", "j"][(s.align() as usize).min(5)], s.left / 10, s.right / 10, s.indent / 10, s.before / 10, s.after / 10, if p.brk & 4 != 0 { "\\pagebb" } else { "" });
            if s.spacing_kind() == 0 { o += &format!("\\sl{}\\slmult1 ", s.spacing * 240 / 130) }
            if let Some(h) = self.counted.heads.get(&p.rev) { o += &(words(&h.text) + "\\tab ") }
            let mut i = 0;
            let mut tables = String::new();
            let mut open = 0;
            while i < p.len() {
                let u = p.text[i];
                if u.c == OBJ {
                    let n = p.ctrl_index(i);
                    i += 1;
                    match &p.ctrls[n] {
                        Ctrl::Table(t) => tables += &self.table(&t.clone()),
                        Ctrl::Shape(x) => if let Geom::Picture(q) = &x.comp.geom {
                            if let Some(b) = self.doc.bin(q.bin) {
                                let (k, d) = match b.ext.as_str() { "png" => ("pngblip", b.data.to_vec()), "jpg" | "jpeg" => ("jpegblip", b.data.to_vec()), _ => ("pngblip", crate::picture::decode(&b.data).map(|p| crate::picture::png(&p)).unwrap_or_default()) };
                                o += &format!("{{\\pict\\{k}\\picwgoal{}\\pichgoal{} {}}}", x.common.w / 5, x.common.h / 5, d.iter().map(|b| format!("{b:02x}")).collect::<String>());
                            }
                        } else {
                            // Drawings go as pictures; the words of text boxes stay words.
                            let t = crate::edit::review::ctrl_text(&p.ctrls[n]);
                            if t.trim().is_empty() { if let Some(d) = crate::api::shape_png(self.doc, &x.comp, 2.0) { o += &format!("{{\\pict\\pngblip\\picwgoal{}\\pichgoal{} {}}}", x.common.w / 5, x.common.h / 5, d.iter().map(|b| format!("{b:02x}")).collect::<String>()) } } else { o += &words(&t) }
                        },
                        Ctrl::Note { end, paras, .. } => { let s: String = paras.iter().map(|q| self.para(q, false)).collect(); o += &format!("{{\\footnote{} {s}}}", if *end { "\\ftnalt" } else { "" }) }
                        Ctrl::Equation(q) => o += &format!("{{\\*\\hangulequation {}}}{{\\hangulfallback {}}}", words(&q.script), words(&q.script)),
                        Ctrl::Header { .. } | Ctrl::PageNum { .. } => {}
                        Ctrl::AutoNum { kind: 0, .. } => o += "\\chpgn ",
                        Ctrl::Field(f) if f.kind == "%hlk" => {
                            // Only links that end in the same paragraph.
                            let end = p.ctrls[n + 1..].iter().any(|c| matches!(c, Ctrl::FieldEnd(_)));
                            if end { let u = html::field_url(&f.command); o += &match u.strip_prefix('#') { Some(l) => format!("{{\\field{{\\*\\fldinst HYPERLINK \\\\l \"{}\"}}{{\\fldrslt ", words(l)), None => format!("{{\\field{{\\*\\fldinst HYPERLINK \"{}\"}}{{\\fldrslt ", words(&u)) }; open += 1 }
                        }
                        Ctrl::FieldEnd(_) if open > 0 => { o += "}}"; open -= 1 }
                        Ctrl::AutoNum { kind: 1 | 2, .. } => {},
                        Ctrl::AutoNum { .. } => o += &words(self.counted.autos.get(&(p.rev, n)).map_or("", |s| s)),
                        c => o += &words(&crate::edit::review::ctrl_text(c)),
                    }
                    continue;
                }
                let from = i;
                while i < p.len() && p.text[i].c != OBJ && p.text[i].cs == u.cs { i += 1 }
                let c = info.cs(u.cs);
                let f = intern(self.fonts, info.font_name(0, c.fonts[0]).to_string());
                let k = intern(self.colors, c.color) + 1;
                let mut a = format!("\\f{f}\\fs{}\\cf{k}", c.size / 50);
                if c.bold() == 1 { a += "\\b" } if c.italic() == 1 { a += "\\i" } if c.under() != 0 { a += "\\ul" } if c.strike() != 0 { a += "\\strike" } if c.sup() == 1 { a += "\\super" } if c.sub() == 1 { a += "\\sub" }
                if c.shade != NO_COLOR { a += &format!("\\chcbpat{}", intern(self.colors, c.shade) + 1) }
                o += &format!("{{{a} {}}}", words(&p.text[from..i].iter().map(|u| u.c).collect::<String>()));
            }
            for _ in 0..open { o += "}}" }
            if !tables.is_empty() { return tables + "\\pard\\par\n" }
            o + if cell { "" } else { "\\par\n" }
        }
        fn table(&mut self, t: &Table) -> String {
            let xs: Vec<i32> = t.col_widths().iter().scan(0, |s, w| { *s += w; Some(*s) }).collect();
            let mut o = String::new();
            for r in 0..t.rows {
                o += "\\trowd\\trgaph100";
                let mut body = String::new();
                let mut k = 0;
                while k < t.cols {
                    let Some(n) = t.at(r, k) else { k += 1; continue };
                    let c = &t.cells[n];
                    if c.rs > 1 { o += if c.row == r { "\\clvmgf" } else { "\\clvmrg" } }
                    if let Some(f) = self.doc.info.border(c.border).and_then(|b| b.fill.solid.as_ref()).map(|f| f.back).filter(|f| *f != NO_COLOR) { o += &format!("\\clcbpat{}", intern(self.colors, f) + 1) }
                    o += &format!("\\clbrdrt\\brdrs\\clbrdrl\\brdrs\\clbrdrb\\brdrs\\clbrdrr\\brdrs\\cellx{}", xs[(c.col + c.cs - 1) as usize] / 5);
                    if c.row == r { body += &c.paras.iter().map(|q| self.para(q, true)).collect::<Vec<_>>().join("\\par ") } else { body += "\\pard\\intbl " }
                    body += "\\cell\n";
                    k = c.col + c.cs;
                }
                o += &format!("\n{body}\\row\n");
            }
            o
        }
    }
    let mut x = X { doc, fonts: &mut fonts, colors: &mut colors, counted: &counted };
    let body: String = doc.sections.iter().enumerate().map(|(i, s)| (if i > 0 { "\\sect " } else { "" }).to_string() + &s.paras.iter().map(|p| x.para(p, false)).collect::<String>()).collect();
    let mut bands = String::new();
    for c in doc.sections[0].paras.iter().flat_map(|p| &p.ctrls) {
        match c {
            Ctrl::Header { foot, apply, paras } => { let s: String = paras.iter().map(|q| x.para(q, false)).collect(); bands += &format!("{{\\{}{} {s}}}\n", if *foot { "footer" } else { "header" }, ["", "l", "r"][(*apply as usize).min(2)]) }
            Ctrl::PageNum { pos, dash, .. } if *pos > 0 => { let d = if *dash > 0 { "- " } else { "" }; bands += &format!("{{\\{} \\pard\\q{} {d}\\chpgn {}\\par}}\n", if matches!(pos, 4..=6 | 8 | 10) { "footer" } else { "header" }, match pos { 1 | 4 => "l", 2 | 5 => "c", _ => "r" }, if d.is_empty() { "" } else { " -" }) }
            _ => {}
        }
    }
    let g = &doc.sections[0].def.page;
    let (w, h) = g.size();
    let _ = info;
    format!("{{\\rtf1\\ansi\\ansicpg949\\deff0{{\\fonttbl{}}}\n{{\\colortbl;{}}}\n\\paperw{}\\paperh{}\\margl{}\\margr{}\\margt{}\\margb{}\n{bands}{body}}}", fonts.iter().enumerate().map(|(i, f)| format!("{{\\f{i}\\fnil\\fcharset129 {};}}", words(f))).collect::<String>(), colors.iter().map(|c| format!("\\red{}\\green{}\\blue{};", c & 255, c >> 8 & 255, c >> 16 & 255)).collect::<String>(), w / 5, h / 5, g.left / 5, g.right / 5, (g.top + g.header) / 5, (g.bottom + g.footer) / 5).into_bytes()
}
