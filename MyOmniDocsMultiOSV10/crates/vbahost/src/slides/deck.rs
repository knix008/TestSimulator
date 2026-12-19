//! Masters, designs, layouts and themes, the masters of notes pages and handouts, and how a change
//! on a master or a layout reaches the slides (as in the page's master view, src/slide/deck.js).

use super::*;
use crate::textrange::{text_len, text_of};
use slidecore::deck;
use slidecore::model::{LayoutDef, Master, PageMaster, Para, TextBody, Theme};
use std::borrow::Cow;
use std::collections::BTreeMap;

type Deck = (Option<Master>, Vec<LayoutDef>);

/// The masters and layouts as they were, and as they were put in for the macros to look at.
pub(super) struct Opened {
    was: Deck,
    made: Deck,
}

impl SlideHost {
    /// The built-in layouts and the master's places go into the presentation while macros work on them.
    pub(super) fn open_deck(&mut self) {
        if self.opened.is_some() {
            return;
        }
        let was = (self.pres.master.clone(), self.pres.layouts.clone());
        let p = &self.pres;
        let mut master = p.master.clone().unwrap_or_default();
        if !master.elements.iter().any(|e| e.placeholder.is_some()) {
            let mut els = deck::built_in_master(p.width, p.height, &p.theme, &self.lang);
            els.append(&mut master.elements);
            master.elements = els;
        }
        let mut layouts = deck::layouts_of(p, &self.lang);
        for list in layouts.iter_mut().map(|l| &mut l.elements).chain([&mut master.elements]) {
            for e in list {
                if e.id.is_empty() {
                    self.fresh(e);
                }
            }
        }
        let made = (Some(master), layouts);
        (self.pres.master, self.pres.layouts) = made.clone();
        self.opened = Some(Opened { was, made });
    }
    /// The presentation for the page: without what was only put in to be looked at.
    pub fn page_pres(&self) -> Cow<'_, Pres> {
        let Some(o) = &self.opened else { return Cow::Borrowed(&self.pres) };
        let (m, l) = (self.pres.master == o.made.0, self.pres.layouts == o.made.1);
        if !m && !l {
            return Cow::Borrowed(&self.pres);
        }
        let mut p = self.pres.clone();
        if m {
            p.master = o.was.0.clone();
        }
        if l {
            p.layouts = o.was.1.clone();
        }
        Cow::Owned(p)
    }
    /// Takes out again what was only looked at.
    pub(super) fn close_deck(&mut self) {
        let p = self.page_pres().into_owned();
        self.pres = p;
        self.opened = None;
    }

    /// Runs something that may change a master or a layout; what changed reaches the slides.
    pub(super) fn on_deck<R>(&mut self, f: impl FnOnce(&mut Self) -> Run<R>) -> Run<R> {
        self.open_deck();
        let was = (self.pres.master.clone(), self.pres.masters.clone(), self.pres.layouts.clone());
        let r = f(self)?;
        let p = &self.pres;
        if self.opened.is_some() && (p.master != was.0 || p.masters != was.1 || p.layouts != was.2) {
            let before = Pres { master: was.0, masters: was.1, layouts: was.2, ..Default::default() };
            let at: Vec<String> = p.slides.iter().map(|s| s.layout.clone()).collect();
            propagate(&before, &at, &mut self.pres);
        }
        Ok(r)
    }

    // ───────────────────────── ids and names

    /// The layout of the presentation that stands for a built-in one.
    pub(super) fn layout_id(&self, base: &str) -> String {
        if self.pres.layouts.is_empty() || deck::find(&self.pres, base).is_some() {
            return base.into();
        }
        self.pres.layouts.iter().find(|l| l.base == base).map_or_else(|| base.into(), |l| l.id.clone())
    }
    fn layout(&self, id: &str) -> Run<&LayoutDef> {
        deck::find(&self.pres, id).ok_or_else(|| RtError::say(-2147188160, "The layout has been deleted.", "레이아웃이 삭제되었습니다."))
    }
    fn layout_mut(&mut self, id: &str) -> Run<&mut LayoutDef> {
        self.pres.layouts.iter_mut().find(|l| l.id == id).ok_or_else(|| RtError::say(-2147188160, "The layout has been deleted.", "레이아웃이 삭제되었습니다."))
    }
    fn layout_title(&self, id: &str) -> String {
        match deck::find(&self.pres, id) {
            Some(l) if !l.name.is_empty() => l.name.clone(),
            _ => layout_name(id),
        }
    }
    fn layouts_under(&self, master: &str) -> Vec<String> {
        self.pres.layouts.iter().filter(|l| l.master == master).map(|l| l.id.clone()).collect()
    }
    pub(super) fn master_els(&self, id: &str) -> &[El] {
        if id.is_empty() { self.pres.master.as_ref() } else { deck::master(&self.pres, id) }.map_or(&[], |m| &m.elements)
    }
    pub(super) fn master_els_mut(&mut self, id: &str) -> Run<&mut Vec<El>> {
        if id.is_empty() {
            return Ok(&mut self.pres.master.get_or_insert_with(Default::default).elements);
        }
        self.pres.masters.iter_mut().find(|m| m.id == id).map(|m| &mut m.elements).ok_or_else(no_item)
    }
    pub(super) fn layout_els(&self, id: &str) -> Run<&[El]> {
        Ok(&self.layout(id)?.elements)
    }
    pub(super) fn layout_els_mut(&mut self, id: &str) -> Run<&mut Vec<El>> {
        Ok(&mut self.layout_mut(id)?.elements)
    }
    fn page(&self, handout: bool) -> PageMaster {
        if handout { &self.pres.handout_master } else { &self.pres.notes_master }.clone().unwrap_or_default()
    }
    pub(super) fn page_mut(&mut self, handout: bool) -> &mut PageMaster {
        if handout { &mut self.pres.handout_master } else { &mut self.pres.notes_master }.get_or_insert_with(Default::default)
    }
    pub(super) fn page_els(&self, handout: bool) -> &[El] {
        if handout { self.pres.handout_master.as_ref() } else { self.pres.notes_master.as_ref() }.map_or(&[], |p| &p.elements)
    }
    fn master_theme(&self, id: &str) -> &Theme {
        deck::master(&self.pres, id).and_then(|m| m.theme.as_ref()).unwrap_or(&self.pres.theme)
    }
    fn master_name(&self, id: &str) -> String {
        match if id.is_empty() { self.pres.master.as_ref() } else { deck::master(&self.pres, id) } {
            Some(m) if !m.name.is_empty() => m.name.clone(),
            _ => self.master_theme(id).name.clone(),
        }
    }
    fn masters(&self) -> Vec<String> {
        std::iter::once(String::new()).chain(self.pres.masters.iter().map(|m| m.id.clone())).collect()
    }
    /// The master of a slide's layout.
    pub(super) fn master_of(&self, layout: &str) -> String {
        deck::find(&self.pres, layout).map_or(String::new(), |l| l.master.clone())
    }
    /// A name no layout or master has yet.
    fn new_key(&self, word: &str) -> String {
        (1..).map(|n| format!("{word}{n}")).find(|k| deck::find(&self.pres, k).is_none() && deck::master(&self.pres, k).is_none()).unwrap_or_default()
    }

    pub(super) fn background(&self, o: &Owner) -> Run<Fill> {
        Ok(match o {
            Owner::Slide(id) => {
                let s = self.slide(id)?;
                match &s.background {
                    Some(f) => f.clone(),
                    None => self.background(&Owner::Layout(Rc::from(s.layout.as_str())))?,
                }
            }
            Owner::Layout(id) => match deck::find(&self.pres, id) {
                Some(l) => l.background.clone().unwrap_or_else(|| self.master_theme(&l.master).background.clone()),
                None => self.pres.theme.background.clone(),
            },
            Owner::Page(h) => self.page(*h).background.unwrap_or_else(|| Fill::solid("#ffffff")),
            Owner::Master(id) => self.master_theme(id).background.clone(),
            Owner::Notes(_) => Fill::solid("#ffffff"),
        })
    }
    pub(super) fn set_background(&mut self, o: &Owner, f: Option<Fill>) -> Run<()> {
        match o {
            Owner::Slide(id) => self.slide_mut(id)?.background = f,
            Owner::Layout(id) => self.layout_mut(id)?.background = f,
            Owner::Page(h) => self.page_mut(*h).background = f,
            Owner::Master(id) if id.is_empty() => self.pres.theme.background = f.unwrap_or_default(),
            Owner::Master(id) => {
                let first = self.pres.theme.clone();
                let m = self.pres.masters.iter_mut().find(|m| *m.id == **id).ok_or_else(no_item)?;
                m.theme.get_or_insert(first).background = f.unwrap_or_default();
            }
            Owner::Notes(_) => return Err(not_here("NotesPage.Background")),
        }
        Ok(())
    }

    /// Another theme for a master: everything in its colours and fonts follows.
    pub(super) fn apply_theme(&mut self, master: &str, theme: Theme) -> Run<()> {
        self.close_deck();
        let only = self.pres.masters.is_empty();
        let mine = |p: &Pres, layout: &str| only || deck::find(p, layout).map_or("", |l| l.master.as_str()) == master;
        // The slides, and the masters and layouts as if they were slides.
        let mut list: Vec<Slide> = self.pres.slides.iter().filter(|s| mine(&self.pres, &s.layout)).cloned().collect();
        let count = list.len();
        let as_slide = |els: &[El], back: &Option<Fill>| Slide { elements: els.to_vec(), background: back.clone(), ..Default::default() };
        list.push(as_slide(self.master_els(master), &None));
        list.extend(self.pres.layouts.iter().filter(|l| l.master == master).map(|l| as_slide(&l.elements, &l.background)));
        let part = Pres { theme: self.master_theme(master).clone(), slides: list, width: self.pres.width, height: self.pres.height, ..Default::default() };
        let r = slidecore::api::call("slide.applyTheme", &json!({ "pres": part, "theme": theme })).map_err(|e| RtError::with(5, e))?;
        let part: Pres = serde_json::from_value(r).map_err(|e| RtError::with(5, e.to_string()))?;
        let mut done = part.slides.into_iter();
        let mut slides: HashMap<String, Slide> = done.by_ref().take(count).map(|s| (s.id.clone(), s)).collect();
        for s in &mut self.pres.slides {
            if let Some(n) = slides.remove(&s.id) {
                *s = n;
            }
        }
        if let Some(m) = done.next().filter(|m| !m.elements.is_empty()) {
            *self.master_els_mut(master)? = m.elements;
        }
        for l in self.pres.layouts.iter_mut().filter(|l| l.master == master) {
            if let Some(n) = done.next() {
                (l.elements, l.background) = (n.elements, n.background);
            }
        }
        if master.is_empty() {
            self.pres.theme = part.theme;
        } else if let Some(m) = self.pres.masters.iter_mut().find(|m| m.id == master) {
            m.theme = Some(part.theme);
        }
        Ok(())
    }

    /// The design of another file: its theme, and its own master and layouts when it has them.
    pub(super) fn apply_design(&mut self, name: &str, bytes: &[u8], template: bool) -> Run<()> {
        let bad = |e: String| RtError::with(-2147467259, e);
        if name.to_ascii_lowercase().ends_with(".thmx") || !template {
            let t = slidecore::pptx::read_theme_file(name, bytes).map_err(|e| bad(e.to_string()))?;
            return self.apply_theme("", t);
        }
        let mut other = slidecore::import(name, bytes).map_err(|e| bad(e.to_string()))?;
        let (w, h) = (self.pres.width, self.pres.height);
        resize(&mut other, w, h);
        self.apply_theme("", other.theme.clone())?;
        self.open_deck();
        let before = Pres { master: self.pres.master.clone(), layouts: self.pres.layouts.clone(), masters: self.pres.masters.clone(), ..Default::default() };
        let at: Vec<String> = self.pres.slides.iter().map(|s| s.layout.clone()).collect();
        let bases: Vec<String> = self.pres.slides.iter().map(|s| deck::base_of(&self.pres, &s.layout).to_string()).collect();
        // What only stood there to be looked at is no one's own: the new design takes its place.
        let mut their = SlideHost { lang: self.lang.clone(), ..SlideHost::new() };
        their.pres = Pres { slides: Vec::new(), ..other.clone() };
        their.open_deck();
        self.pres.master = their.pres.master.clone();
        (self.pres.masters, self.pres.layouts) = (Vec::new(), their.pres.layouts.iter().filter(|l| l.master.is_empty()).cloned().collect());
        for (s, b) in self.pres.slides.iter_mut().zip(&bases) {
            s.layout = self.pres.layouts.iter().find(|l| l.id == *b).or_else(|| self.pres.layouts.iter().find(|l| l.base == *b)).map_or_else(|| b.clone(), |l| l.id.clone());
        }
        propagate(&before, &at, &mut self.pres);
        // Put in, and not the file's own: gone again when nothing more changes on them.
        self.opened = Some(Opened { was: (other.master, other.layouts), made: (their.pres.master, self.pres.layouts.clone()) });
        Ok(())
    }

    // ───────────────────────── members

    pub(super) fn deck_call(&mut self, n: &Node, name: &str, a: Args) -> Run<Outcome> {
        match n {
            Node::Designs => {
                let all = self.masters();
                match name {
                    "count" => long(all.len() as i64),
                    "item" | "" => match which(&self.plain(a.need(0, "index")?)?)? {
                        Which::At(i) => give(Node::Master(all.get(i).cloned().ok_or_else(no_item)?)),
                        Which::Name(n) => give(Node::Master(all.into_iter().find(|m| self.master_name(m).to_lowercase() == n).ok_or_else(no_item)?)),
                    },
                    "add" => {
                        let name = a.need(0, "designname")?.to_text()?.to_string();
                        self.new_design(&name, None, a.int(1, "index")?)
                    }
                    "clone" => {
                        let Some(Value::Object(Some(Obj::Host(h)))) = a.get(0, "poriginal") else { return Err(RtError::new(13)) };
                        let Node::Master(from) = node::<Node>(&h)? else { return Err(RtError::new(13)) };
                        let name = self.master_name(&from);
                        self.new_design(&name, Some(&from), a.int(1, "index")?)
                    }
                    "load" => {
                        let path = self.plain(a.need(0, "templatename")?)?.to_text()?.to_string();
                        self.ask(json!({ "kind": "bytes", "path": path }), Pending::Design(path))
                    }
                    _ => Err(RtError::no_member("Designs", name)),
                }
            }
            Node::Master(id) => match name {
                "shapes" => self.maybe_item(Node::Shapes(Owner::Master(Rc::from(id.as_str()))), a),
                "customlayouts" => self.maybe_item(Node::Layouts(id.clone()), a),
                "theme" => give(Node::Themes(id.clone())),
                "slidemaster" | "design" => give(Node::Master(id.clone())),
                "background" => give(Node::At(Where::Back(Owner::Master(Rc::from(id.as_str()))), Part::Shape)),
                "name" | "" => text(&self.master_name(id)),
                "index" => long(self.masters().iter().position(|m| m == id).map_or(0, |i| i as i64 + 1)),
                "width" => double(self.pres.width),
                "height" => double(self.pres.height),
                "parent" => give(Node::File),
                "preserved" => tri(true),
                "hastitlemaster" => tri(false),
                "themecolorscheme" => self.maybe_item(Node::ThemeColors(id.clone()), a),
                "textstyles" => self.maybe_item(Node::TextStyles(id.clone()), a),
                "hyperlinks" => Err(not_here("Master.Hyperlinks")),
                "headersfooters" => Err(RtError::say(-2147188160, "Footers are set on the slides (Slide.HeadersFooters), or as shapes of the master.", "바닥글은 슬라이드(Slide.HeadersFooters)에서, 또는 마스터의 도형으로 정합니다.")),
                "delete" => {
                    let used = self.pres.slides.iter().any(|s| self.master_of(&s.layout) == *id);
                    if id.is_empty() || used {
                        return Err(RtError::say(-2147188160, "A design that slides use cannot be deleted.", "슬라이드가 쓰고 있는 디자인은 삭제할 수 없습니다."));
                    }
                    self.pres.layouts.retain(|l| l.master != *id);
                    self.pres.masters.retain(|m| m.id != *id);
                    nothing()
                }
                _ => Err(RtError::no_member("Master", name)),
            },
            Node::TextStyles(id) => match name {
                "item" | "" => give(Node::TextStyle(id.clone(), a.need(0, "type")?.to_i32()?, None)),
                "count" => long(3),
                _ => Err(RtError::no_member("TextStyles", name)),
            },
            // The levels of the title (3) or of the body text (2) on the master.
            Node::TextStyle(id, kind, level) => {
                let list = self.master_els(id);
                let want = if *kind == 3 { "title" } else { "body" };
                let e = list.iter().find(|e| e.placeholder.as_deref() == Some(want)).ok_or_else(no_item)?;
                let w = Where::El(Owner::Master(Rc::from(id.as_str())), Rc::from(e.id.as_str()));
                let Some(body) = &e.text else { return Err(no_item()) };
                match (name, level) {
                    ("levels", None) if a.is_empty() => give(Node::TextStyle(id.clone(), *kind, Some(0))),
                    ("levels" | "item" | "", _) if !a.is_empty() => {
                        let i = item_at(&a.need(0, "index")?, body.paragraphs.len())?;
                        give(Node::TextStyle(id.clone(), *kind, Some(i + 1)))
                    }
                    ("count", _) => long(body.paragraphs.len() as i64),
                    ("textframe", None) => give(Node::At(w, Part::Frame)),
                    ("font" | "paragraphformat", Some(n)) if *n > 0 => {
                        let from: usize = body.paragraphs.iter().take(n - 1).map(|p| p.plain().chars().count() + 1).sum();
                        let to = from + body.paragraphs.get(n - 1).ok_or_else(no_item)?.plain().chars().count();
                        give(Node::At(w, if name == "font" { Part::Font(from, to) } else { Part::Para(from, to) }))
                    }
                    _ => Err(RtError::no_member("TextStyle", name)),
                }
            }
            Node::Layouts(master) => {
                let all = self.layouts_under(master);
                match name {
                    "count" => long(all.len() as i64),
                    "item" | "" => match which(&self.plain(a.need(0, "index")?)?)? {
                        Which::At(i) => give(Node::Layout(all.get(i).cloned().ok_or_else(no_item)?)),
                        Which::Name(n) => {
                            let built = |id: &str| LAYOUT_LIST.iter().any(|l| l.0 == id && (l.1.to_lowercase() == n || l.2 == n));
                            give(Node::Layout(all.iter().find(|l| self.layout_title(l).to_lowercase() == n).or_else(|| all.iter().find(|l| built(l))).cloned().ok_or_else(no_item)?))
                        }
                    },
                    "add" => {
                        let at = item_at(&a.need(0, "index")?, all.len() + 1)?;
                        let (p, lang) = (&self.pres, self.lang.clone());
                        let mut def = deck::built_in(p.width, p.height, self.master_theme(master), &lang).into_iter().find(|l| l.base == "titleOnly").ok_or_else(no_item)?;
                        def.name = if vba::run::korean() { "사용자 지정 레이아웃" } else { "Custom Layout" }.into();
                        def.master = master.clone();
                        self.put_layout(def, &all, at)
                    }
                    _ => Err(RtError::no_member("CustomLayouts", name)),
                }
            }
            Node::Layout(id) => {
                let master = self.layout(id)?.master.clone();
                let all = self.layouts_under(&master);
                let here = all.iter().position(|l| l == id).ok_or_else(no_item)?;
                let owner = || Owner::Layout(Rc::from(id.as_str()));
                match name {
                    "name" | "" | "matchingname" => text(&self.layout_title(id)),
                    "index" => long(here as i64 + 1),
                    "parent" | "design" => give(Node::Master(master)),
                    "shapes" => self.maybe_item(Node::Shapes(owner()), a),
                    "background" => give(Node::At(Where::Back(owner()), Part::Shape)),
                    "followmasterbackground" => tri(self.layout(id)?.background.is_none()),
                    "displaymastershapes" => tri(!self.layout(id)?.hide_master),
                    "width" => double(self.pres.width),
                    "height" => double(self.pres.height),
                    "preserved" => tri(true),
                    "themecolorscheme" => self.maybe_item(Node::ThemeColors(master), a),
                    "delete" => {
                        if self.pres.slides.iter().any(|s| s.layout == *id) {
                            return Err(RtError::say(-2147188160, "A layout that slides use cannot be deleted.", "슬라이드가 쓰고 있는 레이아웃은 삭제할 수 없습니다."));
                        }
                        self.pres.layouts.retain(|l| l.id != *id);
                        nothing()
                    }
                    "duplicate" => {
                        let mut def = self.layout(id)?.clone();
                        def.name = format!("1_{}", self.layout_title(id));
                        self.put_layout(def, &all, here + 1)
                    }
                    "moveto" => {
                        let to = item_at(&a.need(0, "topos")?, all.len())?;
                        let at = self.pres.layouts.iter().position(|l| l.id == *id).ok_or_else(no_item)?;
                        let def = self.pres.layouts.remove(at);
                        let rest: Vec<&String> = all.iter().filter(|l| *l != id).collect();
                        let at = rest.get(to).and_then(|n| self.pres.layouts.iter().position(|l| l.id == **n)).unwrap_or(self.pres.layouts.len());
                        self.pres.layouts.insert(at, def);
                        nothing()
                    }
                    _ => Err(RtError::no_member("CustomLayout", name)),
                }
            }
            Node::Themes(id) => match name {
                "themecolorscheme" => self.maybe_item(Node::ThemeColors(id.clone()), a),
                "themefontscheme" => give(Node::ThemeFonts(id.clone(), 0)),
                _ => Err(RtError::no_member("OfficeTheme", name)),
            },
            Node::ThemeColors(id) => match name {
                "colors" | "item" | "" => give(Node::ThemeColor(id.clone(), a.need(0, "index")?.to_i32()? as i64)),
                "count" => long(12),
                "load" => {
                    let path = self.plain(a.need(0, "filename")?)?.to_text()?.to_string();
                    self.ask(json!({ "kind": "bytes", "path": path }), Pending::Colors(id.clone(), path))
                }
                _ => Err(RtError::no_member("ThemeColorScheme", name)),
            },
            Node::ThemeColor(id, i) => match name {
                "rgb" | "" => long(crate::obj::rgb_number(self.master_theme(id).colors.slot(slot_of(*i)?).unwrap_or("#000000"))),
                "themecolorschemeindex" => long(*i),
                _ => Err(RtError::no_member("ThemeColor", name)),
            },
            // 0: the scheme; 1, 2: headings, body (all scripts); then +10 for the script: 1 Latin, 2 complex, 3 East Asian.
            Node::ThemeFonts(id, at) => {
                let f = self.master_theme(id).fonts.clone();
                match (name, at) {
                    ("majorfont", 0) | ("minorfont", 0) => {
                        let k = if name == "majorfont" { 1 } else { 2 };
                        if a.is_empty() { give(Node::ThemeFonts(id.clone(), k)) } else { self.deck_call(&Node::ThemeFonts(id.clone(), k), "item", a) }
                    }
                    ("item" | "", 1 | 2) if !a.is_empty() => give(Node::ThemeFonts(id.clone(), at + 10 * a.need(0, "index")?.to_i32()?)),
                    ("count", 1 | 2) => long(3),
                    ("name" | "", k) if *k > 10 => text(match (k % 10, k / 10) { (1, 3) => &f.major, (1, _) => &f.major_latin, (_, 3) => &f.minor, _ => &f.minor_latin }),
                    _ => Err(RtError::no_member("ThemeFontScheme", name)),
                }
            }
            Node::PageMaster(h) => {
                let p = self.page(*h);
                let size = { let (w, l) = (540.0, 720.0); if p.landscape { (l, w) } else { (w, l) } };
                match name {
                    "shapes" => self.maybe_item(Node::Shapes(Owner::Page(*h)), a),
                    "headersfooters" => give(Node::PageFooter(*h, "")),
                    "background" => give(Node::At(Where::Back(Owner::Page(*h)), Part::Shape)),
                    "width" => double(size.0),
                    "height" => double(size.1),
                    "name" | "" => text(match (*h, vba::run::korean()) { (true, true) => "유인물 마스터", (true, false) => "Handout Master", (_, true) => "슬라이드 노트 마스터", _ => "Notes Master" }),
                    "parent" => give(Node::File),
                    "theme" => give(Node::Themes(String::new())),
                    _ => Err(RtError::no_member("Master", name)),
                }
            }
            Node::PageFooter(h, what) => {
                let p = self.page(*h);
                let pick = |k: &'static str| give(Node::PageFooter(*h, k));
                match (*what, name) {
                    ("", "header") => pick("header"),
                    ("", "footer") => pick("footer"),
                    ("", "dateandtime") => pick("date"),
                    ("", "slidenumber") => pick("number"),
                    ("", _) => Err(RtError::no_member("HeadersFooters", name)),
                    ("header", "visible") => tri(!p.header.is_empty()),
                    ("footer", "visible") => tri(!p.footer.is_empty()),
                    ("date", "visible") => tri(p.date),
                    (_, "visible") => tri(p.number),
                    ("header", "text" | "") => text(&p.header),
                    ("footer", "text" | "") => text(&p.footer),
                    ("date", "text" | "") => text(&p.date_text),
                    ("date", "useformat") => tri(p.date_text.is_empty()),
                    ("date", "format") => long(1),
                    _ => Err(RtError::no_member("HeaderFooter", name)),
                }
            }
            _ => Err(RtError::new(438)),
        }
    }

    fn put_layout(&mut self, mut def: LayoutDef, all: &[String], at: usize) -> Run<Outcome> {
        def.id = self.new_key("layout");
        let id = def.id.clone();
        let at = all.get(at).and_then(|n| self.pres.layouts.iter().position(|l| l.id == *n)).unwrap_or(self.pres.layouts.len());
        self.pres.layouts.insert(at, def);
        give(Node::Layout(id))
    }
    /// Another master with its layouts: a copy of one, or a plain one.
    fn new_design(&mut self, name: &str, from: Option<&str>, at: Option<i64>) -> Run<Outcome> {
        let id = self.new_key("master");
        let p = &self.pres;
        let theme = Theme { name: name.into(), ..from.map_or_else(|| slidecore::themes::default_theme(), |m| self.master_theme(m).clone()) };
        let (elements, mut defs) = match from {
            Some(m) => (self.master_els(m).to_vec(), p.layouts.iter().filter(|l| l.master == m).cloned().collect()),
            None => (deck::built_in_master(p.width, p.height, &theme, &self.lang), deck::built_in(p.width, p.height, &theme, &self.lang)),
        };
        for d in &mut defs {
            (d.id, d.master) = (format!("{id}-{}", d.id), id.clone());
        }
        self.pres.layouts.append(&mut defs);
        let at = at.map_or(self.pres.masters.len(), |i| (i.max(2) as usize - 2).min(self.pres.masters.len()));
        self.pres.masters.insert(at, Master { elements, id: id.clone(), name: name.into(), theme: Some(theme) });
        give(Node::Master(id))
    }

    pub(super) fn deck_put(&mut self, n: &Node, name: &str, v: Value) -> Run<()> {
        match n {
            Node::Master(id) => match name {
                "name" => {
                    let t = v.to_text()?.to_string();
                    if id.is_empty() {
                        self.pres.theme.name = t.clone();
                    }
                    let m = if id.is_empty() { self.pres.master.as_mut() } else { self.pres.masters.iter_mut().find(|m| m.id == *id) };
                    if let Some(m) = m.filter(|m| !id.is_empty() || !m.name.is_empty()) {
                        m.name = t;
                    }
                }
                "preserved" => {}
                _ => return Err(RtError::no_member("Master", name)),
            },
            Node::Layout(id) => {
                let back = self.background(&Owner::Layout(Rc::from(id.as_str())))?;
                let l = self.layout_mut(id)?;
                match name {
                    "name" => l.name = v.to_text()?.to_string(),
                    "followmasterbackground" => l.background = if v.to_bool()? { None } else { l.background.take().or(Some(back)) },
                    "displaymastershapes" => l.hide_master = !v.to_bool()?,
                    "preserved" | "matchingname" => {}
                    _ => return Err(RtError::no_member("CustomLayout", name)),
                }
            }
            Node::ThemeColor(id, i) if matches!(name, "rgb" | "") => {
                let mut t = self.master_theme(id).clone();
                t.colors.set(slot_of(*i)?, crate::obj::hex_color(v.to_whole(i64::MIN, i64::MAX)?));
                t.id = "custom".into();
                self.apply_theme(id, t)?;
            }
            Node::ThemeFonts(id, k) if *k > 10 && matches!(name, "name" | "") => {
                let mut t = self.master_theme(id).clone();
                let f = v.to_text()?.to_string();
                *match (k % 10, k / 10) { (1, 3) => &mut t.fonts.major, (1, _) => &mut t.fonts.major_latin, (_, 3) => &mut t.fonts.minor, _ => &mut t.fonts.minor_latin } = f;
                t.id = "custom".into();
                self.apply_theme(id, t)?;
            }
            Node::PageFooter(h, what) => {
                let p = self.page_mut(*h);
                match (*what, name) {
                    ("header", "text" | "") => p.header = v.to_text()?.to_string(),
                    ("footer", "text" | "") => p.footer = v.to_text()?.to_string(),
                    ("date", "text" | "") => p.date_text = v.to_text()?.to_string(),
                    ("date", "useformat") if v.to_bool()? => p.date_text.clear(),
                    ("date", "useformat" | "format") => {}
                    ("header", "visible") if !v.to_bool()? => p.header.clear(),
                    ("footer", "visible") if !v.to_bool()? => p.footer.clear(),
                    ("header" | "footer", "visible") => {}
                    ("date", "visible") => p.date = v.to_bool()?,
                    ("number", "visible") => p.number = v.to_bool()?,
                    _ => return Err(RtError::no_member("HeaderFooter", name)),
                }
            }
            _ => return Err(RtError::no_member(&n.type_name(), name)),
        }
        Ok(())
    }

    pub(super) fn colors_read(&mut self, master: &str, path: &str, bytes: &[u8]) -> Run<()> {
        let theirs = slidecore::pptx::read_theme_file(path, bytes).map_err(|e| RtError::with(-2147467259, e.to_string()))?;
        let t = Theme { colors: theirs.colors, id: "custom".into(), ..self.master_theme(master).clone() };
        self.apply_theme(master, t)
    }
    pub(super) fn design_read(&mut self, path: &str, bytes: &[u8]) -> Run<Outcome> {
        let mut other = slidecore::import(path, bytes).map_err(|e| RtError::with(-2147467259, e.to_string()))?;
        resize(&mut other, self.pres.width, self.pres.height);
        self.open_deck();
        let id = self.new_key("master");
        let mut their = SlideHost { lang: self.lang.clone(), ..SlideHost::new() };
        their.pres = Pres { slides: Vec::new(), ..other };
        their.open_deck();
        for mut d in their.pres.layouts.into_iter().filter(|l| l.master.is_empty()) {
            (d.id, d.master) = (format!("{id}-{}", d.id), id.clone());
            self.pres.layouts.push(d);
        }
        let theme = their.pres.theme;
        self.pres.masters.push(Master { elements: their.pres.master.map(|m| m.elements).unwrap_or_default(), id: id.clone(), name: theme.name.clone(), theme: Some(theme) });
        give(Node::Master(id))
    }
}

/// Another slide size: what is on the slides, masters and layouts keeps its place and shape.
pub(super) fn resize(pres: &mut Pres, w: f64, h: f64) {
    if (pres.width, pres.height) == (w, h) {
        return;
    }
    let (kx, ky) = (w / pres.width, h / pres.height);
    let k = kx.min(ky);
    let (dx, dy) = ((w - pres.width * k) / 2.0, (h - pres.height * k) / 2.0);
    let each = |e: &mut El| {
        e.walk_mut(&mut |e| {
            (e.x, e.y, e.w, e.h) = (e.x * k + dx, e.y * k + dy, e.w * k, e.h * k);
            if let Some(t) = &mut e.table {
                t.col_widths.iter_mut().for_each(|x| *x *= k);
                t.row_heights.iter_mut().for_each(|x| *x *= k);
            }
            let cells = e.table.iter_mut().flat_map(|t| t.rows.iter_mut().flatten()).map(|c| &mut c.text);
            for b in e.text.iter_mut().chain(cells) {
                b.paragraphs.iter_mut().flat_map(|p| &mut p.runs).for_each(|r| r.size = (r.size * k * 10.0).round() / 10.0);
            }
        });
    };
    pres.slides.iter_mut().flat_map(|s| &mut s.elements).for_each(each);
    pres.master.iter_mut().chain(&mut pres.masters).flat_map(|m| &mut m.elements).for_each(each);
    pres.layouts.iter_mut().flat_map(|l| &mut l.elements).for_each(each);
    (pres.width, pres.height) = (w, h);
}

/// Theme colours as ThemeColorScheme numbers them.
fn slot_of(i: i64) -> Run<&'static str> {
    ["dk1", "lt1", "dk2", "lt2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6", "hlink", "folHlink"].get((i - 1) as usize).copied().ok_or_else(no_item)
}

// ───────────────────────── changes that reach the slides

const RUN: &[&str] = &["size", "bold", "italic", "underline", "underlineKind", "strike", "color", "colorScheme", "font", "caps", "smallCaps", "spacing", "effect"];
const PARA: &[&str] = &["align", "lineSpacing", "lineExact", "spaceBefore", "spaceAfter", "marginLeft", "indent", "bullet"];
const BODY: &[&str] = &["vAlign", "insets", "columns", "columnGap", "vertical", "turn", "autofit"];
const LOOK: &[&str] = &["fill", "line", "shadow", "shape"];

type Levels = BTreeMap<u32, (Json, Json)>;

fn levels_of(e: Option<&El>, under: Option<&El>) -> Levels {
    let mut out = under.map_or_else(Levels::new, |u| levels_of(Some(u), None));
    for p in e.and_then(|e| e.text.as_ref()).iter().flat_map(|t| t.paragraphs.iter().rev()) {
        let r = p.runs.iter().find(|r| !r.text.is_empty()).or(p.runs.first());
        out.insert(p.level, (json!(p), json!(r)));
    }
    out
}

/// What was the same as `was` becomes as `now` is.
fn follow<T: serde::Serialize + serde::de::DeserializeOwned>(target: &mut T, keys: &[&str], was: &Json, now: &Json) {
    if was == now {
        return;
    }
    let mut v = json!(&*target);
    let mut changed = false;
    for k in keys {
        if was[*k] == now[*k] || v[*k] != was[*k] {
            continue;
        }
        if now[*k].is_null() {
            v.as_object_mut().map(|o| o.remove(*k));
        } else {
            v[*k] = now[*k].clone();
        }
        changed = true;
    }
    if changed {
        if let Ok(t) = serde_json::from_value(v) {
            *target = t;
        }
    }
}

fn follow_place(target: &mut El, was: &El, now: &El, a: &Levels, b: &Levels) {
    let of = |e: &El| [e.x, e.y, e.w, e.h];
    let near = |x: [f64; 4], y: [f64; 4], d: f64| x.iter().zip(y).all(|(p, q)| (p - q).abs() < d);
    if !near(of(was), of(now), 0.01) && near(of(target), of(was), 0.6) {
        (target.x, target.y, target.w, target.h) = (now.x, now.y, now.w, now.h);
    }
    let text = target.text.take();
    let bare = |e: &El| El { text: None, children: Vec::new(), src: None, ..e.clone() };
    follow(target, LOOK, &json!(bare(was)), &json!(bare(now)));
    let Some(mut text) = text else { return };
    let empty = |t: &Option<TextBody>| json!(t.as_ref().map(|t| TextBody { paragraphs: Vec::new(), ..t.clone() }));
    let paras = std::mem::take(&mut text.paragraphs);
    follow(&mut text, BODY, &empty(&was.text), &empty(&now.text));
    text.paragraphs = paras;
    for p in &mut text.paragraphs {
        let (Some(x), Some(y)) = (a.get(&p.level), b.get(&p.level)) else { continue };
        let runs = std::mem::take(&mut p.runs);
        follow::<Para>(p, PARA, &x.0, &y.0);
        p.runs = runs;
        for r in &mut p.runs {
            follow(r, RUN, &x.1, &y.1);
        }
    }
    target.text = Some(text);
}

/// Placeholders by kind and number among their kind.
fn places(list: &[El]) -> Vec<((String, usize), usize)> {
    let mut n: HashMap<&str, usize> = HashMap::new();
    list.iter().enumerate().filter_map(|(i, e)| {
        let k = e.placeholder.as_deref()?;
        let c = n.entry(k).or_default();
        *c += 1;
        Some(((k.to_string(), *c), i))
    }).collect()
}
fn kind_on_master(k: &str) -> &str {
    if matches!(k, "subtitle" | "picture") { "body" } else { k }
}

/// `before` has the masters and layouts as they were, `at` the layouts the slides had then.
pub(super) fn propagate(before: &Pres, at: &[String], pres: &mut Pres) {
    fn master<'a>(p: &'a Pres, id: &str) -> Option<&'a Master> {
        if id.is_empty() { p.master.as_ref() } else { deck::master(p, id) }
    }
    let on = |m: Option<&Master>, k: &str| m.and_then(|m| m.elements.iter().find(|e| e.placeholder.as_deref() == Some(k))).cloned();
    let mut layouts = std::mem::take(&mut pres.layouts);
    for def in &mut layouts {
        let (a, b) = (master(before, &def.master), master(pres, &def.master));
        if a.is_none() || b.is_none() || a.map(|m| &m.elements) == b.map(|m| &m.elements) {
            continue;
        }
        for e in &mut def.elements {
            let Some(k) = e.placeholder.clone() else { continue };
            let k = kind_on_master(&k);
            if let (Some(from), Some(to)) = (on(a, k), on(b, k)) {
                if from != to {
                    follow_place(e, &from, &to, &levels_of(Some(&from), None), &levels_of(Some(&to), None));
                }
            }
        }
    }
    pres.layouts = layouts;
    let mut slides = std::mem::take(&mut pres.slides);
    for (s, was) in slides.iter_mut().zip(at) {
        let (Some(l0), Some(l1)) = (deck::find(before, was), deck::find(pres, &s.layout)) else { continue };
        let (m0, m1) = (master(before, &l0.master).or(before.master.as_ref()), master(pres, &l1.master).or(pres.master.as_ref()));
        let (p0, p1) = (places(&l0.elements), places(&l1.elements));
        for (key, i) in places(&s.elements) {
            let get = |p: &[((String, usize), usize)]| p.iter().find(|x| x.0 == key).map(|x| x.1);
            let (Some(a), Some(b)) = (get(&p0), get(&p1)) else { continue };
            let (a, b) = (&l0.elements[a], &l1.elements[b]);
            let k = kind_on_master(&key.0);
            let (u0, u1) = (on(m0, k), on(m1, k));
            if a == b && u0 == u1 {
                continue;
            }
            follow_place(&mut s.elements[i], a, b, &levels_of(Some(a), u0.as_ref()), &levels_of(Some(b), u1.as_ref()));
        }
    }
    pres.slides = slides;
}

/// A slide's notes as a text with formats.
pub(super) fn notes_text(b: &TextBody) -> String {
    text_of(b, 0, text_len(b)).replace('\r', "\n")
}
