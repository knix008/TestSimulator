//! Markdown, both ways.
use super::*;
use pulldown_cmark::{html::push_html, Options, Parser};

pub fn options() -> Options {
    Options::ENABLE_TABLES | Options::ENABLE_FOOTNOTES | Options::ENABLE_STRIKETHROUGH | Options::ENABLE_TASKLISTS | Options::ENABLE_MATH | Options::ENABLE_GFM | Options::ENABLE_YAML_STYLE_METADATA_BLOCKS | Options::ENABLE_SUPERSCRIPT | Options::ENABLE_SUBSCRIPT
}
pub fn to_html(s: &str) -> String {
    let mut o = String::new();
    push_html(&mut o, Parser::new_ext(s, options()));
    o
}
pub fn read(s: &str, image: &dyn Fn(&str) -> Option<Vec<u8>>) -> Document {
    let mut d = html::read(&to_html(s), image);
    // Air between paragraphs, as Markdown shows them.
    let mut memo: HashMap<u16, u16> = HashMap::new();
    let mut paras = std::mem::take(&mut d.sections[0].paras);
    for p in &mut paras {
        let ps = d.info.ps(p.ps).clone();
        if p.style != 0 || ps.head() != 0 || ps.after != 0 || ps.join_border() == 1 { continue }
        let id = *memo.entry(p.ps).or_insert_with(|| { let mut q = ps; q.after = 1200; d.ps_id(q) });
        Arc::make_mut(p).ps = id;
    }
    d.sections[0].paras = paras;
    for line in s.lines().skip(1).take_while(|l| *l != "---") {
        if !s.starts_with("---") { break }
        if let Some((k, v)) = line.split_once(':') {
            let v = v.trim().trim_matches('"').to_string();
            match k.trim() { "title" => d.meta.title = v, "author" => d.meta.author = v, "subject" => d.meta.subject = v, "keywords" | "tags" => d.meta.keywords = v, _ => {} }
        }
    }
    d
}
fn clean(s: &str) -> String {
    let mut o = String::new();
    for c in s.chars() {
        if matches!(c, '\\' | '`' | '*' | '_' | '[' | ']' | '<' | '>' | '~' | '$' | '|') { o.push('\\') }
        o.push(c);
    }
    o
}
struct Out<'a> {
    doc: &'a Document,
    counted: crate::text::Counted,
    notes: Vec<String>,
    pictures: bool,
}
impl Out<'_> {
    fn runs(&mut self, p: &Para, cell: bool) -> String {
        let info = self.doc.info.clone();
        let base = info.cs(info.styles.get(p.style as usize).map_or(0, |s| s.cs as u32)).clone();
        let mut o = String::new();
        let mut links: Vec<Option<String>> = vec![];
        let mut i = 0;
        while i < p.len() {
            let u = p.text[i];
            if u.c == OBJ {
                let n = p.ctrl_index(i);
                i += 1;
                match &p.ctrls[n] {
                    Ctrl::Field(f) if f.kind == "%hlk" => { o.push('['); links.push(Some(html::field_url(&f.command))) }
                    Ctrl::Field(_) => links.push(None),
                    Ctrl::FieldEnd(_) => if let Some(Some(u)) = links.pop() { o += &format!("]({})", u.replace(' ', "%20").replace(')', "%29")) },
                    Ctrl::Note { paras, .. } => {
                        let s = paras.iter().map(|q| self.runs(q, true)).collect::<Vec<_>>().join(" ");
                        self.notes.push(s.trim().into());
                        o += &format!("[^{}]", self.notes.len());
                    }
                    Ctrl::AutoNum { kind: 1 | 2, .. } => {}
                    Ctrl::AutoNum { .. } => o += self.counted.autos.get(&(p.rev, n)).map_or("", |s| s),
                    Ctrl::Equation(e) => { let t = latex::from_script(&e.script); o += &if p.text.iter().filter(|u| u.c != OBJ && !u.c.is_whitespace()).count() == 0 && !cell { format!("$${t}$$") } else { format!("${t}$") } }
                    Ctrl::Ruby { base, note, .. } => o += &format!("{}({})", clean(base), clean(note)),
                    Ctrl::Overlap { text, .. } => o += &clean(text),
                    Ctrl::Shape(s) => { let s = s.clone(); o += &self.comp(&s.comp, &s.common.desc); if let Some(c) = &s.caption { o += "  \n"; o += &c.paras.iter().map(|q| self.runs(q, true)).collect::<Vec<_>>().join(" ") } }
                    Ctrl::Table(t) => { let t = t.clone(); o += &if cell { self.flat(&t) } else { format!("\n\n{}\n\n", self.table(&t)) } }
                    _ => {}
                }
                continue;
            }
            let from = i;
            let look = |c: &CharShape| (c.bold(), c.italic(), c.strike() != 0, c.sup(), c.sub());
            let k = look(info.cs(u.cs));
            while i < p.len() && p.text[i].c != OBJ && look(info.cs(p.text[i].cs)) == k { i += 1 }
            let raw: String = p.text[from..i].iter().map(|u| match u.c { HYPHEN => '-', NBSP | FWSP => ' ', c => c }).collect();
            let c = info.cs(u.cs);
            let words = raw.trim();
            if words.is_empty() { o += &raw.replace('\t', " ").replace('\n', if cell { "<br>" } else { "  \n" }); continue }
            let (a, b) = (raw.len() - raw.trim_start().len(), raw.len() - raw.trim_end().len());
            let mut s = clean(words).replace('\t', " ").replace('\n', if cell { "<br>" } else { "  \n" });
            if c.sup() == 1 { s = format!("<sup>{s}</sup>") }
            if c.sub() == 1 { s = format!("<sub>{s}</sub>") }
            if c.strike() != 0 { s = format!("~~{s}~~") }
            if c.italic() == 1 { s = format!("*{s}*") }
            if c.bold() == 1 && base.bold() == 0 { s = format!("**{s}**") }
            o += &raw[..a];
            o += &s;
            o += &raw[raw.len() - b..];
        }
        o
    }
    fn comp(&mut self, c: &Comp, desc: &str) -> String {
        match &c.geom {
            Geom::Picture(p) => match self.doc.bin(p.bin) {
                Some(b) if self.pictures => {
                    let (kind, data) = if matches!(b.ext.as_str(), "png" | "jpg" | "jpeg" | "gif" | "webp") { (b.ext.replace("jpg", "jpeg"), b.data.to_vec()) } else { let x = crate::picture::for_screen(&b.data, 0, 0, 0).unwrap_or(("png".into(), b.data.to_vec())); (x.0.rsplit('/').next().unwrap_or("png").into(), x.1) };
                    format!("![{}](data:image/{kind};base64,{})", clean(&desc.replace('\n', " ")), object::to_base64(&data))
                }
                _ => format!("![{}](picture-{}.png)", clean(&desc.replace('\n', " ")), p.bin),
            },
            Geom::TextArt(t) => format!("**{}**", clean(&t.text)),
            Geom::Group(g) => g.iter().map(|q| self.comp(q, "")).collect::<Vec<_>>().join(" "),
            Geom::Ole { chart: Some(ch), .. } => {
                let mut s = format!("\n\n| {} | {} |\n|---|{}\n", clean(&ch.title), ch.series.iter().map(|s| clean(&s.0)).collect::<Vec<_>>().join(" | "), "---:|".repeat(ch.series.len()));
                for (i, c) in ch.cats.iter().enumerate() { s += &format!("| {} | {} |\n", clean(c), ch.series.iter().map(|s| s.1.get(i).copied().unwrap_or(0.0).to_string()).collect::<Vec<_>>().join(" | ")) }
                s + "\n"
            }
            _ => c.text.as_ref().map_or(String::new(), |t| t.paras.iter().map(|q| self.runs(q, true)).collect::<Vec<_>>().join("  \n")),
        }
    }
    fn flat(&mut self, t: &Table) -> String {
        t.cells.iter().map(|c| c.paras.iter().map(|q| self.runs(q, true)).collect::<Vec<_>>().join(" ")).filter(|s| !s.trim().is_empty()).collect::<Vec<_>>().join(" / ")
    }
    fn table(&mut self, t: &Table) -> String {
        // One cell is a box around text: a quotation.
        if t.cells.len() == 1 { let s = self.blocks(&t.cells[0].paras); return s.trim().lines().map(|l| format!("> {l}")).collect::<Vec<_>>().join("\n") }
        let mut o = String::new();
        if let Some(c) = &t.caption { o += &format!("{}\n\n", c.paras.iter().map(|q| self.runs(q, true)).collect::<Vec<_>>().join(" ")) }
        for r in 0..t.rows {
            o.push('|');
            for k in 0..t.cols {
                // A merged cell shows its words once.
                let s = match t.at(r, k) { Some(n) if t.cells[n].row == r && t.cells[n].col == k => { let c = t.cells[n].clone(); c.paras.iter().map(|q| self.runs(q, true)).collect::<Vec<_>>().join("<br>") } _ => String::new() };
                let mut s = s.trim();
                // The row of titles is bold as it is.
                if r == 0 { if let Some(q) = s.strip_prefix("**").and_then(|q| q.strip_suffix("**")).filter(|q| !q.contains("**")) { s = q } }
                o += &format!(" {} |", s.replace('\n', "<br>"));
            }
            o.push('\n');
            if r == 0 {
                o.push('|');
                for k in 0..t.cols {
                    // Columns stand as their cells below the title do.
                    let a = t.at(1.min(t.rows - 1), k).and_then(|n| t.cells[n].paras.first()).map_or(0, |p| self.doc.info.ps(p.ps).align());
                    o += match a { 2 => "---:|", 3 => ":---:|", _ => "---|" };
                }
                o.push('\n');
            }
        }
        o.trim_end().into()
    }
    fn blocks(&mut self, l: &[Arc<Para>]) -> String {
        let info = self.doc.info.clone();
        let mut o = String::new();
        let mut was_list = false;
        for p in l {
            let ps = info.ps(p.ps);
            let s = self.runs(p, false);
            let s = s.trim_matches('\n');
            if s.trim().is_empty() { continue }
            let head = heading_of(&info, p);
            let list = head.is_none() && ps.head() >= 2;
            if was_list && !list { o.push('\n') }
            if let Some(n) = head {
                let num = self.counted.heads.get(&p.rev).map_or(String::new(), |h| clean(&h.text) + " ");
                o += &format!("{} {num}{}\n\n", "#".repeat(n), s.trim().replace("  \n", " "));
            } else if list {
                let num = if ps.head() == 3 { "-".to_string() } else { self.counted.heads.get(&p.rev).map(|h| h.text.chars().filter(|c| c.is_ascii_digit()).collect::<String>()).filter(|s| !s.is_empty()).map_or("1.".into(), |n| format!("{n}.")) };
                o += &format!("{}{num} {}\n", "   ".repeat(ps.level() as usize), s.trim());
            } else {
                let t = s.trim_start();
                // Words that would begin a list or a heading.
                let lead = t.split(' ').next().unwrap_or("");
                let guard = matches!(lead, "-" | "+" | "#" | "##" | "###") || lead.ends_with('.') && lead.len() > 1 && lead[..lead.len() - 1].bytes().all(|b| b.is_ascii_digit());
                if guard && lead.ends_with('.') { o += &format!("{}\\.{}\n\n", &lead[..lead.len() - 1], &t[lead.len()..]) } else { o += &format!("{}{t}\n\n", if guard { "\\" } else { "" }) }
            }
            was_list = list;
        }
        o
    }
}
/// `pictures`: they stand in the text as data; without, only their names do.
pub fn write(doc: &Document, pictures: bool) -> String {
    let mut o = Out { doc, counted: crate::count::count(doc), notes: vec![], pictures };
    let mut s = String::new();
    for (i, sec) in doc.sections.iter().enumerate() {
        if i > 0 { s += "---\n\n" }
        s += &o.blocks(&sec.paras);
    }
    while s.contains("\n\n\n") { s = s.replace("\n\n\n", "\n\n") }
    let mut s = s.trim().to_string() + "\n";
    if !o.notes.is_empty() {
        s.push('\n');
        for (i, n) in o.notes.iter().enumerate() { s += &format!("[^{}]: {n}\n", i + 1) }
    }
    s
}
