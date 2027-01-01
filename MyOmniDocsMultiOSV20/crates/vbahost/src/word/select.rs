//! Selection: typing and moving with the keys; Find and Replace.

use super::find::{replacement, Found, Pattern};
use super::*;

impl WordHost {
    pub(super) fn select_call(&mut self, s: &S, name: &str, a: Args) -> Run<Outcome> {
        let (from, to) = s.at();
        let id = s.story.clone();
        match name {
            "typetext" => {
                let t = self.plain(a.need(0, "text")?)?.to_text()?;
                let replace = self.options.get("replaceselection").is_none_or(|v| v.to_bool().unwrap_or(true));
                if from < to && !replace {
                    s.set(from, from);
                }
                self.put_text(s, &t)?;
                s.set(s.b.get(), s.b.get());
                nothing()
            }
            "typeparagraph" => {
                self.put_text(s, "\r")?;
                let at = s.b.get();
                s.set(at, at);
                // After a heading or title the text goes on in the body style.
                let p = self.para_at(&id, at);
                if p.plain().is_empty() && matches!(p.style.as_str(), "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "title" | "subtitle" | "caption") {
                    self.format_paras(&id, at, at, &mut |p| p.style = "p".into())?;
                }
                nothing()
            }
            "typebackspace" => {
                let (x, y) = if from < to { (from, to) } else { (from.saturating_sub(1), from) };
                self.erase(&id, x, y)?;
                s.set(x, x);
                nothing()
            }
            "type" => {
                let kind = if from == to {
                    1
                } else if self.ix(&id).text[from..to] == [story::PICTURE] {
                    7
                } else {
                    2
                };
                long(kind)
            }
            "storystart" | "active" => boolean(true),
            "startisactive" => boolean(self.from_end),
            "extendmode" => boolean(false),
            "escapekey" | "shrink" | "extend" => nothing(),
            "moveleft" | "moveright" | "moveup" | "movedown" => {
                let unit = a.int(0, "unit")?.unwrap_or(if matches!(name, "moveleft" | "moveright") { 1 } else { 5 });
                let n = a.int(1, "count")?.unwrap_or(1);
                let extend = a.int(2, "extend")?.unwrap_or(0) == 1;
                let n = if matches!(name, "moveleft" | "moveup") { -n } else { n };
                self.keys(s, unit, n, extend, matches!(name, "moveup" | "movedown"))
            }
            "homekey" | "endkey" => {
                let unit = a.int(0, "unit")?.unwrap_or(5);
                let extend = a.int(1, "extend")?.unwrap_or(0) == 1;
                let edge = if self.from_end { from } else { to };
                let len = self.ix(&id).len();
                let probe = self.span(&id, edge, edge);
                self.range_call(&probe, false, "expand", Args::of(vec![Value::int(unit)]))?;
                let (x, y) = probe.at();
                let p = if name == "homekey" {
                    x
                } else if unit == 6 {
                    if extend { len } else { len - 1 }
                } else if y > x && matches!(self.ix(&id).text[y - 1], '\r' | '\u{b}' | story::CELL) {
                    y - 1
                } else {
                    y
                };
                self.reach(s, p, extend);
                long(p as i64 - edge as i64)
            }
            "selectrow" | "selectcolumn" | "selectcell" => {
                let unit = match name { "selectrow" => 10, "selectcell" => 12, _ => return Err(not_here("SelectColumn")) };
                let (x, y) = self.table_part(&id, from, unit).ok_or_else(|| RtError::new(5))?;
                s.set(x, y);
                nothing()
            }
            "insertrowsabove" | "insertrowsbelow" | "insertrows" => {
                let (x, y) = self.table_part(&id, from, 15).ok_or_else(|| RtError::new(5))?;
                let t = self.span(&id, x, y);
                let (r, _) = self.cell_of(&t, from).unwrap_or((0, 0));
                let n = a.int(0, "numrows")?.unwrap_or(1).max(1) as usize;
                self.add_rows(&t, if name == "insertrowsbelow" { r + 1 } else { r }, n)?;
                nothing()
            }
            "insertcolumnsright" | "insertcolumns" => {
                let (x, y) = self.table_part(&id, from, 15).ok_or_else(|| RtError::new(5))?;
                let t = self.span(&id, x, y);
                let (_, c) = self.cell_of(&t, from).unwrap_or((0, 0));
                self.add_column(&t, if name == "insertcolumns" { c } else { c + 1 })?;
                nothing()
            }
            "boldrun" | "italicrun" => self.look_put(&Node::Font(Look::Span(s.clone())), if name == "boldrun" { "bold" } else { "italic" }, Value::Long(UNDEFINED as i32 - 1)).and_then(|_| nothing()),
            "splittable" => {
                let (x, y) = self.table_part(&id, from, 15).ok_or_else(|| RtError::new(5))?;
                let t = self.span(&id, x, y);
                let (r, _) = self.cell_of(&t, from).unwrap_or((0, 0));
                self.table_call(&Node::Table(t), "split", Args::of(vec![Value::int(r as i64 + 1)]))?;
                nothing()
            }
            "createtextbox" | "insertformula" | "copyformat" | "pasteformat" => Err(not_here(&format!("Selection.{name}"))),
            _ => self.range_call(s, true, name, a),
        }
    }

    /// Puts the moving end of the selection at a place.
    fn reach(&mut self, s: &S, p: usize, extend: bool) {
        let (from, to) = s.at();
        if !extend {
            self.from_end = false;
            s.set(p, p);
            return;
        }
        let fixed = if self.from_end { to } else { from };
        self.from_end = p < fixed;
        s.set(p.min(fixed), p.max(fixed));
    }

    fn keys(&mut self, s: &S, unit: i64, n: i64, extend: bool, vertical: bool) -> Run<Outcome> {
        let (from, to) = s.at();
        let id = s.story.clone();
        let len = self.ix(&id).len();
        if !extend {
            let mut at = if n < 0 { from } else { to };
            let mut left = n;
            // With something selected, the first step goes to its edge.
            if from < to && !vertical && unit == 1 {
                left -= n.signum();
            } else if from < to && n > 0 {
                at = to - 1;
            }
            let (mut p, w) = self.travel(&id, at, unit, left, len - 1)?;
            if vertical && matches!(unit, 4 | 5) && from == to {
                // Up and down keep the distance from the line's start.
                let home = self.travel(&id, at + 1, 5, -1, len)?.0;
                let col = at - home.min(at);
                if col > 0 && w != 0 {
                    let line = if n < 0 && w == -1 { self.travel(&id, p, 5, -1, len)?.0 } else { p };
                    let ix = self.ix(&id);
                    let end = ix.text[line..].iter().position(|c| matches!(*c, '\r' | '\u{b}' | story::CELL)).map_or(len - 1, |i| line + i);
                    // Not past the end of a line that goes on in the next one.
                    let stop = self.unit_at(&id, line, 5)?.1.max(line + 1) - 1;
                    p = (line + col).min(end).min(stop);
                }
            }
            self.reach(s, p, false);
            return long(if w == 0 && left != n { n.signum() } else { w });
        }
        let at = if from == to || !self.from_end { to } else { from };
        let at = if from == to { from } else { at };
        let (p, w) = self.travel(&id, at, unit, n, len)?;
        self.reach(s, p, true);
        long(w)
    }

    // ───────────────────────── Find

    pub(super) fn find_call(&mut self, n: &Node, name: &str, a: Args) -> Run<Outcome> {
        match n {
            Node::Replacement(i) => match name {
                "" | "text" => text(&self.finds[*i].with),
                "font" => give(Node::Font(Look::Find(*i, true))),
                "paragraphformat" => give(Node::ParaFormat(Look::Find(*i, true))),
                "style" => text(self.finds[*i].give.style.as_deref().unwrap_or("")),
                "highlight" => long(self.finds[*i].give.highlight.map_or(UNDEFINED, |h| if h { -1 } else { 0 })),
                "clearformatting" => {
                    self.finds[*i].give = Wanted::default();
                    nothing()
                }
                _ => Err(RtError::no_member("Replacement", name)),
            },
            Node::Find(s, i) => {
                let f = &self.finds[*i];
                match name {
                    "" | "text" => text(&f.text),
                    "replacement" => give(Node::Replacement(*i)),
                    "font" => give(Node::Font(Look::Find(*i, false))),
                    "paragraphformat" => give(Node::ParaFormat(Look::Find(*i, false))),
                    "style" => text(f.look.style.as_deref().unwrap_or("")),
                    "highlight" => long(f.look.highlight.map_or(UNDEFINED, |h| if h { -1 } else { 0 })),
                    "forward" => boolean(f.forward),
                    "wrap" => long(f.wrap),
                    "format" => boolean(f.format),
                    "matchcase" => boolean(f.case),
                    "matchwholeword" => boolean(f.whole),
                    "matchwildcards" => boolean(f.wild),
                    "found" => boolean(f.found),
                    "matchsoundslike" | "matchallwordforms" | "matchbyte" | "matchprefix" | "matchsuffix" | "ignorespace" | "ignorepunct" | "matchfuzzy" => boolean(false),
                    "clearformatting" => {
                        self.finds[*i].look = Wanted::default();
                        nothing()
                    }
                    "clearallfuzzyoptions" | "setallfuzzyoptions" | "clearhithighlight" => nothing(),
                    "execute" | "execute2007" => {
                        let mut a = a;
                        for v in &mut a.pos {
                            if !matches!(v, Value::Missing) {
                                *v = self.plain(v.clone())?;
                            }
                        }
                        let f = &mut self.finds[*i];
                        if let Some(t) = a.text(0, "findtext")? {
                            f.text = t;
                        }
                        for (k, n, to) in [(1, "matchcase", &mut f.case), (2, "matchwholeword", &mut f.whole), (3, "matchwildcards", &mut f.wild), (6, "forward", &mut f.forward), (8, "format", &mut f.format)] {
                            if let Some(v) = a.flag(k, n)? {
                                *to = v;
                            }
                        }
                        if let Some(v) = a.get(7, "wrap") {
                            f.wrap = match v {
                                Value::Bool(b) => i64::from(b),
                                v => v.to_i32()? as i64,
                            };
                        }
                        if let Some(t) = a.text(9, "replacewith")? {
                            f.with = t;
                        }
                        let replace = a.int(10, "replace")?.unwrap_or(0);
                        self.execute(s, *i, replace)
                    }
                    _ => Err(RtError::no_member("Find", name)),
                }
            }
            _ => Err(RtError::new(438)),
        }
    }

    pub(super) fn find_put(&mut self, n: &Node, name: &str, v: Value) -> Run<()> {
        if let (Node::Find(_, i) | Node::Replacement(i), "font" | "paragraphformat") = (n, name) {
            let look = Look::Find(*i, matches!(n, Node::Replacement(_)));
            return self.copy_look(&if name == "font" { Node::Font(look) } else { Node::ParaFormat(look) }, v);
        }
        let style = if name == "style" { Some(self.style_arg(&v)?) } else { None };
        let v = if name == "style" { Value::Empty } else { self.plain(v)? };
        let (i, give) = match n {
            Node::Find(_, i) => (*i, false),
            Node::Replacement(i) => (*i, true),
            _ => return Err(RtError::new(438)),
        };
        let f = &mut self.finds[i];
        let w = if give { &mut f.give } else { &mut f.look };
        match name {
            "style" => w.style = style,
            "highlight" => w.highlight = Some(v.to_bool()?),
            "" | "text" => {
                let t = v.to_text()?.to_string();
                if give { f.with = t } else { f.text = t }
            }
            "forward" => f.forward = v.to_bool()?,
            "wrap" => f.wrap = v.to_i32()? as i64,
            "format" => f.format = v.to_bool()?,
            "matchcase" => f.case = v.to_bool()?,
            "matchwholeword" => f.whole = v.to_bool()?,
            "matchwildcards" => f.wild = v.to_bool()?,
            "matchsoundslike" | "matchallwordforms" => {
                if v.to_bool()? {
                    return Err(not_here(name));
                }
            }
            "matchbyte" | "matchprefix" | "matchsuffix" | "ignorespace" | "ignorepunct" | "matchfuzzy" | "correcthangulendings" | "matchkashida" | "matchdiacritics" | "matchalefhamza" | "matchcontrol" => {}
            _ => return Err(RtError::no_member(&n.type_name(), name)),
        }
        Ok(())
    }

    /// The next place between two that has the text and the look wanted.
    fn seek(&mut self, id: &StoryId, f: &Finder, p: &Pattern, from: usize, to: usize) -> Run<Option<Found>> {
        let ix = self.ix(id);
        let (mut a, mut b) = (from, to);
        loop {
            let hit = if p.is_empty() {
                // Only a look: the first letters that have it, up to where it ends.
                if f.look.is_empty() {
                    return Ok(None);
                }
                return self.seek_look(id, f, a, b);
            } else if f.forward {
                p.find(&ix.text, a, b)
            } else {
                p.find_back(&ix.text, a, b)
            };
            let Some(h) = hit else { return Ok(None) };
            if f.look.is_empty() || self.has_look(id, h.from, h.to, &f.look)? {
                return Ok(Some(h));
            }
            if f.forward {
                a = h.from + 1;
            } else {
                b = h.to - 1;
            }
        }
    }

    fn seek_look(&mut self, id: &StoryId, f: &Finder, from: usize, to: usize) -> Run<Option<Found>> {
        let ix = self.ix(id);
        // Stretches of one look: the runs between two places.
        let mut runs: Vec<(usize, usize)> = Vec::new();
        {
            let blocks = self.blocks(id);
            for i in ix.paras_in(from, to) {
                let l = ix.para(i);
                let Some(p) = story::para(blocks, &l.path) else { continue };
                let mut pos = l.start;
                for x in &p.inlines {
                    let n = story::inline_len(x);
                    runs.push((pos, pos + n));
                    pos += n;
                }
                runs.push((pos, pos + 1));
            }
        }
        runs.retain_mut(|r| {
            *r = (r.0.max(from), r.1.min(to));
            r.0 < r.1
        });
        let only_para = f.look.marks.is_empty() && f.look.highlight.is_none();
        let mut out: Option<(usize, usize)> = None;
        let mut list: Vec<(usize, usize)> = Vec::new();
        for (a, b) in runs {
            let end = b == a + 1 && matches!(ix.text[a], '\r' | story::CELL);
            let ok = if end && !only_para { out.is_some() } else { self.has_look(id, a, b, &f.look)? };
            match (&mut out, ok) {
                (Some(o), true) => o.1 = b,
                (None, true) => out = Some((a, b)),
                (Some(o), false) => {
                    list.push(*o);
                    out = None;
                }
                _ => {}
            }
            // A paragraph's look is found a paragraph at a time.
            if end && only_para {
                list.extend(out.take());
            }
            if f.forward && !list.is_empty() {
                break;
            }
        }
        list.extend(out);
        for r in &mut list {
            if !only_para && r.1 - r.0 > 1 && ix.text[r.1 - 1] == '\r' {
                r.1 -= 1;
            }
        }
        Ok(if f.forward { list.first() } else { list.last() }.map(|r| Found { from: r.0, to: r.1, groups: vec![(0, 0); 10] }))
    }

    fn execute(&mut self, s: &S, i: usize, replace: i64) -> Run<Outcome> {
        let f = self.finds[i].clone();
        let id = s.story.clone();
        let p = Pattern::new(&f.text, f.wild, f.case, f.whole)?;
        let (from, to) = s.at();
        let len = self.ix(&id).len();
        if p.is_empty() && f.look.is_empty() {
            self.finds[i].found = false;
            return boolean(false);
        }
        if replace == 2 {
            let scope = if from < to && i != 0 || from < to && f.wrap != 1 { (from, to) } else if f.wrap == 0 { if f.forward { (from, len) } else { (0, to) } } else { (0, len) };
            let n = self.replace_all(&id, &f, &p, scope)?;
            self.finds[i].found = n > 0;
            return boolean(n > 0);
        }
        // In a stretch first; what was found last is passed over.
        let here = self.matches_at(&id, &f, &p, from, to)?;
        if replace == 1 && here.is_some() {
            let h = here.unwrap_or(Found { from, to, groups: Vec::new() });
            let (x, y) = self.replace_one(&id, &f, &h)?;
            s.set(x, y);
            self.finds[i].found = true;
            return boolean(true);
        }
        let stretch = from < to && here.is_none();
        let first = match (stretch, f.forward) {
            (true, _) => (from, to),
            (_, true) => (if here.is_some() { to } else { from }, len),
            (_, false) => (0, from),
        };
        let mut hit = self.seek(&id, &f, &p, first.0, first.1)?;
        if hit.is_none() && stretch && (i == 0 || f.wrap != 0) && f.wrap != 0 {
            hit = if f.forward { self.seek(&id, &f, &p, to, len)? } else { self.seek(&id, &f, &p, 0, from)? };
        }
        if hit.is_none() && f.wrap == 1 {
            hit = self.seek(&id, &f, &p, 0, len)?;
        }
        self.finds[i].found = hit.is_some();
        match hit {
            Some(h) => {
                let (x, y) = if replace == 1 { self.replace_one(&id, &f, &h)? } else { (h.from, h.to) };
                s.set(x, y);
                boolean(true)
            }
            None => boolean(false),
        }
    }

    /// Whether the stretch is just what is looked for.
    fn matches_at(&mut self, id: &StoryId, f: &Finder, p: &Pattern, from: usize, to: usize) -> Run<Option<Found>> {
        if from >= to {
            return Ok(None);
        }
        let h = self.seek(id, &Finder { forward: true, ..f.clone() }, p, from, to)?;
        Ok(h.filter(|h| h.from == from && h.to == to))
    }

    fn replace_one(&mut self, id: &StoryId, f: &Finder, h: &Found) -> Run<(usize, usize)> {
        let ix = self.ix(id);
        // Nothing to put in but a look: the text stays.
        let keep = f.with.is_empty() && !f.give.is_empty();
        let new = if keep { String::new() } else { replacement(&f.with, &ix.text, h, f.wild, !f.case && !f.wild)? };
        let same = keep || new.chars().eq(ix.text[h.from..h.to].iter().copied());
        let objects = new.contains([story::PICTURE, story::NOTE, story::FIELD, story::DRAWING]);
        drop(ix);
        let s = self.span(id, h.from, h.to);
        if !same && objects {
            // `^&` with a picture or note in what was found: the text goes around it.
            let all = self.text_of(id, h.from, h.to);
            let Some((a, b)) = new.split_once(&all).map(|(a, b)| (a.to_string(), b.to_string())) else { return Err(not_here("^&")) };
            self.put_in(id, h.to, &b, None)?;
            self.put_in(id, h.from, &a, None)?;
            let n = a.chars().count() + (h.to - h.from) + b.chars().count();
            s.set(h.from, h.from + n);
        } else if !same {
            self.put_text(&s, &new)?;
        }
        if !f.give.is_empty() {
            self.give_look(&s, &f.give)?;
        }
        Ok(s.at())
    }

    fn replace_all(&mut self, id: &StoryId, f: &Finder, p: &Pattern, scope: (usize, usize)) -> Run<usize> {
        self.guard()?;
        let forward = Finder { forward: true, ..f.clone() };
        let mut hits = Vec::new();
        let mut at = scope.0;
        while at < scope.1 {
            let Some(h) = self.seek(id, &forward, p, at, scope.1)? else { break };
            at = h.to;
            hits.push(h);
        }
        for h in hits.iter().rev() {
            // What is deleted already while changes are tracked stays so.
            self.replace_one(id, f, h)?;
        }
        Ok(hits.len())
    }
}
