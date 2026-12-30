//! Finding, replacing and going to places.
use super::*;

pub struct Query {
    plain: Vec<char>,
    re: Option<regex_lite::Regex>,
    case: bool,
    word: bool,
}
impl Query {
    /// {text, case, word, regex}
    pub fn new(v: &Value) -> Result<Query, String> {
        let text = v.s("text");
        if text.is_empty() { return fail("nothing to look for") }
        let case = v.b("case") == Some(true);
        let re = if v.b("regex") == Some(true) { Some(regex_lite::RegexBuilder::new(text).case_insensitive(!case).build().map_err(|_| "the pattern has a mistake")?) } else { None };
        let fold = |s: &str| if case { s.chars().collect() } else { s.chars().map(low).collect::<Vec<_>>() };
        Ok(Query { plain: fold(text), re, case, word: v.b("word") == Some(true) })
    }
    /// All places in a paragraph: from, to, and what a pattern caught.
    pub fn all(&self, p: &Para) -> Vec<(usize, usize, Vec<String>)> {
        let mut v = vec![];
        if let Some(re) = &self.re {
            let mut at = vec![];
            let mut s = String::new();
            for (i, u) in p.text.iter().enumerate() {
                at.push((s.len(), i));
                s.push(u.c);
            }
            at.push((s.len(), p.len()));
            let place = |b: usize| at.binary_search_by_key(&b, |x| x.0).map_or(0, |i| at[i].1);
            for c in re.captures_iter(&s) {
                let m = c.get(0).unwrap();
                if m.end() > m.start() { v.push((place(m.start()), place(m.end()), c.iter().map(|g| g.map_or(String::new(), |g| g.as_str().into())).collect())) }
            }
            return v;
        }
        // Marks without room do not part a word.
        let t: Vec<(usize, char)> = p.text.iter().enumerate().filter(|(i, u)| u.c != OBJ || !p.ctrl_at(*i).is_some_and(silent)).map(|(i, u)| (i, if self.case { u.c } else { low(u.c) })).collect();
        let n = self.plain.len();
        let mut i = 0;
        while i + n <= t.len() {
            if t[i..i + n].iter().zip(&self.plain).all(|(a, b)| a.1 == *b || (a.1 == NBSP || a.1 == FWSP) && *b == ' ') {
                let edge = |k: Option<&(usize, char)>| k.is_none_or(|c| !c.1.is_alphanumeric());
                if !self.word || edge(i.checked_sub(1).and_then(|k| t.get(k))) && edge(t.get(i + n)) {
                    v.push((t[i].0, t[i + n - 1].0 + 1, vec![]));
                    i += n;
                    continue;
                }
            }
            i += 1;
        }
        v
    }
}
fn low(c: char) -> char {
    c.to_lowercase().next().unwrap_or(c)
}

impl Editor {
    /// Every place of the whole document, notes and headers included, in order.
    pub fn find_all(&self, q: &Query, look: Option<&Value>) -> Vec<(Pos, usize)> {
        let mut out = vec![];
        let info = &self.doc.info;
        fn walk(l: &[Arc<Para>], at: &Pos, q: &Query, out: &mut Vec<(Pos, usize)>, ok: &dyn Fn(&Para, usize, usize) -> bool) {
            for (i, p) in l.iter().enumerate() {
                let hits = q.all(p);
                let mut h = hits.iter().peekable();
                for (n, c) in p.ctrls.iter().enumerate() {
                    if c.lists().is_empty() { continue }
                    let k = p.ctrl_pos(n);
                    while let Some(x) = h.next_if(|x| x.0 < k) { if ok(p, x.0, x.1) { out.push((at.at(i, x.0), x.1)) } }
                    for m in c.lists() { walk(c.list(m).unwrap(), &at.inner(i, n, m), q, out, ok) }
                }
                for x in h { if ok(p, x.0, x.1) { out.push((at.at(i, x.0), x.1)) } }
            }
        }
        // `look`: only words that look like this.
        let ok = |p: &Para, a: usize, b: usize| look.is_none_or(|w| w.as_object().is_none_or(|w| {
            p.text[a..b].iter().all(|u| { let c = format::char_json(info, info.cs(u.cs)); w.iter().all(|(k, x)| &c[k.as_str()] == x || c[k.as_str()].as_f64().is_some() && c[k.as_str()].as_f64() == x.as_f64()) })
        }));
        for (i, s) in self.doc.sections.iter().enumerate() { walk(&s.paras, &Pos::new(i, &[], 0, 0), q, &mut out, &ok) }
        out
    }
    pub fn find(&mut self, v: &Value) -> Res {
        let q = Query::new(v)?;
        let all = self.find_all(&q, v.get("look"));
        if all.is_empty() { return Ok(json!({ "count": 0, "index": -1 })) }
        let back = v.b("back") == Some(true);
        let r = self.span();
        let key = |p: &Pos| {
            let mut k = vec![p.sec as u64];
            for s in &p.steps { k.extend([s.0 as u64, self.doc.list(p.sec, &p.steps[..0]).map_or(0, |_| s.1 as u64), s.2 as u64]) }
            k.extend([p.para as u64, p.off as u64]);
            k
        };
        let here = key(&Pos::new(r.sec, &r.steps, if back { r.a.0 } else { r.b.0 }, if back { r.a.1 } else { r.b.1 }));
        let i = if back { all.iter().rposition(|p| key(&p.0) < here).unwrap_or(all.len() - 1) } else { all.iter().position(|p| key(&p.0) >= here).unwrap_or(0) };
        let (p, e) = all[i].clone();
        self.select(p.clone(), p.at(p.para, e));
        Ok(json!({ "count": all.len(), "index": i, "pos": p.json() }))
    }
    /// Replaces the selected place and goes to the next, or all of them.
    pub fn replace(&mut self, v: &Value) -> Res {
        let q = Query::new(v)?;
        let with = v.s("with").to_string();
        let put = |c: &[String]| {
            if c.is_empty() { return with.clone() }
            let mut s = String::new();
            let mut it = with.chars().peekable();
            while let Some(x) = it.next() {
                match (x, it.peek().and_then(|d| d.to_digit(10))) {
                    ('$' | '\\', Some(d)) => { it.next(); s += c.get(d as usize).map_or("", |s| s) }
                    ('\\', _) if it.peek() == Some(&'n') => { it.next(); s.push('\n') }
                    _ => s.push(x),
                }
            }
            s
        };
        let look = v.get("with_look");
        if v.b("all") == Some(true) {
            let all = if v.b("selection") == Some(true) && self.has_range() {
                let r = self.ranges();
                self.find_all(&q, v.get("look")).into_iter().filter(|(p, _)| r.iter().any(|r| r.sec == p.sec && p.steps.starts_with(&r.steps) && { let at = p.steps.get(r.steps.len()).map_or(p.place(), |s| (s.0 as usize, usize::MAX - 1)); at >= r.a && (at.0, at.1.min(1 << 30)) <= (r.b.0, r.b.1.max(if at.1 > 1 << 30 { 1 << 30 } else { 0 })) })).collect()
            } else { self.find_all(&q, v.get("look")) };
            let n = all.len();
            let keep = self.sel.head.clone();
            for (p, e) in all.into_iter().rev() {
                let c = q.all(self.doc.para(&p).unwrap()).into_iter().find(|x| x.0 == p.off).map(|x| x.2).unwrap_or_default();
                let cs = self.doc.para(&p).unwrap().cs_at(p.off);
                self.cut_range(&Range { sec: p.sec, steps: p.steps.clone(), a: p.place(), b: (p.para, e) })?;
                let s = put(&c);
                let at = if self.track { p.at(p.para, e) } else { p.clone() };
                self.caret_to(at.clone());
                if !s.is_empty() { self.put_text(&s, cs)?; }
                if let Some(l) = look { let e = self.sel.head.clone(); self.select(at, e); self.set_char(l)?; }
            }
            self.caret_to(keep);
            return Ok(json!({ "count": n }));
        }
        let r = self.span();
        let p = Pos::new(r.sec, &r.steps, r.a.0, r.a.1);
        let hit = self.doc.para(&p).and_then(|x| q.all(x).into_iter().find(|x| x.0 == r.a.1 && r.b == (r.a.0, x.1)));
        if let Some(h) = hit {
            let cs = self.doc.para(&p).unwrap().cs_at(p.off);
            self.cut_range(&r)?;
            let at = if self.track { p.at(p.para, h.1) } else { p.clone() };
            self.caret_to(at.clone());
            self.put_text(&put(&h.2), cs)?;
            if let Some(l) = look { let e = self.sel.head.clone(); self.select(at, e.clone()); self.set_char(l)?; self.caret_to(e); }
        }
        self.find(v)
    }
    /// {page} · {bookmark} · {pos} · {heading} · {note} · {object}
    pub fn goto(&mut self, v: &Value) -> Res {
        if let Some(p) = v.get("pos").and_then(Pos::from) {
            self.caret_to(p);
            return ok();
        }
        if let Some(n) = v.i("page") {
            let l = self.layout();
            let i = l.pages.iter().position(|p| p.num as i64 == n).unwrap_or((n.max(1) as usize - 1).min(l.pages.len() - 1));
            let (a, sec, first) = (l.pages[i].area, l.pages[i].sec, l.pages[i].paras.0);
            self.view_page = i;
            self.caret_to(Pos::new(sec, &[], first, 0));
            let p = self.hit(i, a[0] as f64, a[1] as f64).map(|h| h.pos).unwrap_or(Pos::new(sec, &[], first, 0));
            self.caret_to(p);
            return ok();
        }
        if !v.s("bookmark").is_empty() {
            let b = self.bookmarks().into_iter().find(|b| b.0 == v.s("bookmark")).ok_or("no such bookmark")?;
            self.caret_to(b.1);
            return ok();
        }
        fail("where to go is missing")
    }
}
