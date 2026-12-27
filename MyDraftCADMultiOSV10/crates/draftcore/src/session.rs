//! One open drawing: undo, the selection, the tool at work, snapping, and the command line.
//! Mouse, keyboard and scripts all end up here.
use crate::calc::{self, Vars};
use crate::geom::*;
use crate::model::*;
use crate::table::{self, Kind, Tool, Want};
use crate::tools::{fits, Change, Fail, Pick, Work};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map as Json, Value};
use std::collections::BTreeMap;
use std::rc::Rc;

pub type Opts = Json<String, Value>;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(default)]
pub struct Snap {
    pub grid: bool,
    pub end: bool,
    pub middle: bool,
    /// How many points divide a line: 1 is its middle, 2 its thirds …
    pub parts: usize,
    pub center: bool,
    pub quadrant: bool,
    pub cross: bool,
    pub entity: bool,
    pub distance: bool,
    pub from_end: f64,
    pub perpendicular: bool,
    pub tangent: bool,
    /// none, h, v, both
    pub hold: String,
    /// Steps of the direction from the last point, in degrees; 0: none.
    pub angle: f64,
}
impl Default for Snap {
    fn default() -> Self {
        Snap { grid: false, end: true, middle: true, parts: 1, center: true, quadrant: false, cross: true, entity: false, distance: false, from_end: 5.0, perpendicular: false, tangent: false, hold: "none".into(), angle: 0.0 }
    }
}

struct Run {
    tool: &'static Tool,
    picks: Vec<Pick>,
    /// What it works on was settled: with Enter, or before it began.
    chosen: bool,
}
/// An entity ready to be searched.
struct Seen {
    id: u32,
    at: usize,
    bounds: Bounds,
    curves: Vec<Curve>,
}

pub struct Session {
    pub doc: Doc,
    pub name: String,
    pub changed: bool,
    undo: Vec<Doc>,
    redo: Vec<Doc>,
    pub selection: Vec<u32>,
    run: Option<Run>,
    /// A place found from two others: "mid" between two points, "cross" of two entities; and what was picked for it.
    aid: Option<(&'static str, Vec<Pick>)>,
    /// The options of every tool, kept for its next use.
    opts: BTreeMap<&'static str, Opts>,
    pub zero: P,
    pub zero_locked: bool,
    pub snap: Snap,
    pub vars: Vars,
    scripts: BTreeMap<String, String>,
    pub clip: Vec<Entity>,
    pub calculator: bool,
    seen: Vec<Seen>,
    stale: bool,
    pub told: Vec<(&'static str, &'static str, String)>,
    last: Option<&'static str>,
    /// Counts the changes of the drawing.
    pub stamp: u32,
    /// The first number an entity of the present line of a design can have.
    pub(crate) line_began: u32,
}
/// How everything was before a design.
pub(crate) struct Before {
    pub doc: Doc,
    undo: Vec<Doc>,
    redo: Vec<Doc>,
    opts: BTreeMap<&'static str, Opts>,
    selection: Vec<u32>,
    zero: P,
    zero_locked: bool,
    snap: Snap,
    vars: Vars,
    scripts: BTreeMap<String, String>,
    calculator: bool,
    changed: bool,
    last: Option<&'static str>,
}
impl Default for Session {
    fn default() -> Self {
        Session::new(Doc::default(), "")
    }
}

const MOST_UNDO: usize = 200;

/// Tools that take the whole drawing when nothing is selected.
fn whole(t: &Tool) -> bool {
    matches!(t.id, "clean_double" | "text_replace")
}

impl Session {
    pub fn new(mut doc: Doc, name: &str) -> Session {
        doc.tidy();
        Session { doc, name: name.into(), changed: false, undo: vec![], redo: vec![], selection: vec![], run: None, aid: None, opts: BTreeMap::new(), zero: P(0.0, 0.0), zero_locked: false, snap: Snap::default(), vars: Vars::new(), scripts: BTreeMap::new(), clip: vec![], calculator: false, seen: vec![], stale: true, told: vec![], last: None, stamp: 0, line_began: 0 }
    }
    /// Every change of the drawing goes through here.
    pub fn change<T>(&mut self, f: impl FnOnce(&mut Doc) -> T) -> T {
        let before = self.doc.clone();
        let r = f(&mut self.doc);
        if before != self.doc {
            self.undo.push(before);
            if self.undo.len() > MOST_UNDO { self.undo.remove(0); }
            self.redo.clear();
            self.touched();
        }
        r
    }
    fn touched(&mut self) {
        self.changed = true;
        self.stamp += 1;
        self.stale = true;
        let doc = &self.doc;
        self.selection.retain(|id| doc.get(*id).is_some_and(|e| doc.free(e)));
    }
    pub fn undo(&mut self) -> bool {
        if let Some((_, got)) = &mut self.aid { if got.pop().is_none() { self.aid = None } return true }
        // While a tool collects points, undo takes back the last one.
        if let Some(r) = &mut self.run {
            if r.picks.pop().is_some() {
                if let (Some(l), false) = (r.picks.last(), self.zero_locked) { self.zero = l.p }
                return true;
            }
        }
        let Some(d) = self.undo.pop() else { return false };
        self.redo.push(std::mem::replace(&mut self.doc, d));
        self.touched();
        true
    }
    pub fn redo(&mut self) -> bool {
        let Some(d) = self.redo.pop() else { return false };
        self.undo.push(std::mem::replace(&mut self.doc, d));
        self.touched();
        true
    }
    pub fn can(&self) -> (bool, bool) {
        (!self.undo.is_empty() || self.run.as_ref().is_some_and(|r| !r.picks.is_empty()), !self.redo.is_empty())
    }

    // ───────────── the tool at work

    pub fn start(&mut self, id: &str) -> Result<(), Fail> {
        let tool = table::tool(id).ok_or(("아직 없는 도구입니다", "This tool does not exist"))?;
        self.settle();
        self.aid = None;
        self.run = Some(Run { tool, picks: vec![], chosen: !self.selection.is_empty() || whole(tool) });
        self.last = Some(tool.id);
        self.told.clear();
        // Nothing to ask: done at once.
        if tool.steps.is_empty() && (!self.selection.is_empty() || whole(tool)) {
            let direct = tool.opts.is_empty();
            if direct { return self.finish() }
        }
        Ok(())
    }
    pub fn again(&mut self) -> Result<(), Fail> {
        match self.last { Some(id) => self.start(id), None => Ok(()) }
    }
    /// Lines that were clicked stay when the tool is left: nobody expects them to vanish.
    fn settle(&mut self) -> bool {
        let drawn = self.run.as_ref().is_some_and(|r| matches!(r.tool.id, "line" | "polyline") && r.tool.many.is_some_and(|n| r.picks.len() >= n));
        drawn && self.finish().is_ok()
    }
    pub fn cancel(&mut self) {
        if self.aid.take().is_some() || self.settle() { return }
        match &mut self.run { Some(r) if !r.picks.is_empty() => r.picks.clear(), Some(_) => self.run = None, None => self.selection.clear() }
    }
    pub fn stop(&mut self) {
        self.settle();
        self.aid = None;
        self.run = None;
    }
    pub fn tool(&self) -> Option<&'static Tool> {
        self.run.as_ref().map(|r| r.tool)
    }
    fn options(&self, t: &Tool) -> Opts {
        self.opts.get(t.id).cloned().unwrap_or_default()
    }
    pub fn set_option(&mut self, tool: &str, k: &str, v: Value) {
        if let Some(t) = table::tool(tool) { self.opts.entry(t.id).or_default().insert(k.into(), v); }
    }
    /// Waits for a selection before anything else.
    fn selecting(&self) -> bool {
        self.run.as_ref().is_some_and(|r| r.tool.sel && !r.chosen)
    }
    /// What the next pick should be; None: nothing more to pick.
    pub fn want(&self) -> Option<table::Step> {
        let r = self.run.as_ref()?;
        if self.selecting() { return None }
        r.tool.steps.get(r.picks.len()).copied().or(if r.tool.many.is_some() { r.tool.steps.last().copied() } else { None })
    }
    fn work<'a>(&'a self, r: &Run, picks: &'a [Pick], opts: &'a Opts) -> Work<'a> {
        Work { doc: &self.doc, tool: r.tool, picks, opts, selection: &self.selection, clip: &self.clip, vars: &self.vars }
    }
    fn takes(&self, p: P, id: Option<u32>) -> Pick {
        let o = self.run.as_ref().map(|r| self.options(r.tool)).unwrap_or_default();
        Pick { p, id, o: Rc::new(o) }
    }
    /// The next point is to be found from two others.
    pub fn aid(&mut self, kind: &str) -> Result<(), Fail> {
        let kind = match kind { "mid" => "mid", "cross" => "cross", _ => { self.aid = None; return Ok(()) } };
        if self.want().is_none_or(|w| w.0 != Want::Point) { return Err(("먼저 점을 찍는 도구를 시작하세요", "Start a tool that asks for a point first")) }
        self.aid = Some((kind, vec![]));
        Ok(())
    }
    /// The place that comes of pointing at p as well; None: one more is needed.
    fn aided(&mut self, kind: &str, got: &mut Vec<Pick>, p: P, reach: f64) -> Result<Option<P>, Fail> {
        let id = if kind == "mid" { None } else { Some(self.at(p, reach, |s, e| s.doc.visible(e) && !e.shape.strokes(&s.doc).is_empty()).ok_or(("선 고르기", "Pick a line or curve"))?) };
        let new = self.takes(p, id);
        let Some(one) = got.last() else { got.push(new); return Ok(None) };
        if kind == "mid" { return Ok(Some(one.p.mid(p))) }
        let curve = |k: &Pick| k.id.and_then(|i| self.doc.get(i)).and_then(|e| e.shape.strokes(&self.doc).into_iter().min_by(|a, b| a.distance(k.p).total_cmp(&b.distance(k.p))));
        let near = one.p.mid(p);
        let (Some(a), Some(b)) = (curve(one), curve(&new)) else { return Ok(None) };
        // Two lines exactly; curves as far as they would go on.
        if let (Curve::Line(a, b), Curve::Line(c, d)) = (&a, &b) { return cross(*a, *b, *c, *d).map(Some).ok_or(("이 둘은 만나지 않습니다", "These two do not meet")) }
        meet(&a.whole(), &b.whole()).into_iter().map(|h| h.0).min_by(|a, b| a.dist(near).total_cmp(&b.dist(near))).map(Some).ok_or(("이 둘은 만나지 않습니다", "These two do not meet"))
    }
    /// The user pointed at p. `reach`: how near an entity has to be.
    pub fn pick(&mut self, p: P, reach: f64) -> Result<(), Fail> {
        if !p.finite() { return Ok(()) }
        if let Some((kind, mut got)) = self.aid.take() {
            let found = self.aided(kind, &mut got, p, reach);
            return match found { Ok(Some(q)) => self.pick(q, reach), Ok(None) => { self.aid = Some((kind, got)); Ok(()) } Err(e) => { self.aid = Some((kind, got)); Err(e) } };
        }
        if self.run.is_none() || self.selecting() {
            if let Some(id) = self.at(p, reach, |s, e| s.doc.free(e)) { self.toggle(id) }
            return Ok(());
        }
        let Some(step) = self.want() else { return self.finish() };
        let id = if step.0 == Want::Point { None } else {
            Some(self.at(p, reach, |s, e| s.doc.visible(e) && fits(step.0, e, p)).ok_or((step.1, step.2))?)
        };
        let pick = self.takes(p, id);
        if !self.zero_locked && step.0 == Want::Point { self.zero = p }
        let Some(r) = &mut self.run else { return Ok(()) };
        // The same point twice makes nothing.
        if step.0 == Want::Point && r.tool.many.is_some() && r.picks.last().is_some_and(|l| l.p.dist(p) < EPS) { return Ok(()) }
        r.picks.push(pick);
        if r.tool.many.is_none() && r.picks.len() == r.tool.steps.len() { return self.finish() }
        Ok(())
    }
    /// Makes what was picked real; the tool stays for the next one.
    pub fn finish(&mut self) -> Result<(), Fail> {
        self.aid = None;
        let Some(r) = self.run.take() else { return Ok(()) };
        let selecting = r.tool.sel && !r.chosen;
        if selecting && !self.selection.is_empty() {
            // Enter settles what to work on; tools that ask nothing more are done with it.
            let go = r.tool.steps.is_empty() && r.tool.opts.is_empty();
            self.run = Some(Run { chosen: true, ..r });
            return if go { self.finish() } else { Ok(()) };
        }
        let enough = !selecting && r.picks.len() >= r.tool.many.unwrap_or(r.tool.steps.len());
        if !enough {
            // Enter without anything picked ends the tool.
            if !r.picks.is_empty() { self.run = Some(Run { tool: r.tool, picks: vec![], chosen: r.chosen }) }
            return Ok(());
        }
        let opts = self.options(r.tool);
        let made = self.work(&r, &r.picks, &opts).run();
        match made {
            Ok(c) => {
                self.apply(c);
                // What works on a selection is done after one use.
                if !r.tool.sel { self.run = Some(Run { tool: r.tool, picks: vec![], chosen: false }) }
                Ok(())
            }
            Err(e) => {
                // The last pick can be done again.
                let mut picks = r.picks;
                if r.tool.many.is_none() { picks.pop(); }
                if !r.tool.sel || !r.tool.steps.is_empty() { self.run = Some(Run { tool: r.tool, picks, chosen: r.chosen }) }
                Err(e)
            }
        }
    }
    pub fn apply(&mut self, c: Change) {
        self.told = c.told;
        if let Some(v) = c.clip { self.clip = v }
        if let Some((pen, layer)) = c.pen {
            self.doc.pen = pen;
            if let Some(l) = layer.filter(|l| self.doc.layer(l).is_some()) { self.doc.current = l }
        }
        self.change(|d| {
            if let Some((n, f)) = c.frame { d.frame.clone_from(&n); d.frames.insert(n, f); }
            for (n, b) in c.blocks { d.blocks.insert(n, Rc::new(b)); }
            let set: BTreeMap<u32, Entity> = c.set.into_iter().map(|e| (e.id, e)).collect();
            if !set.is_empty() { for e in &mut d.entities { if let Some(n) = set.get(&e.id) { if **e != *n { *e = Rc::new(n.clone()) } } } }
            if !c.remove.is_empty() { let gone: std::collections::BTreeSet<u32> = c.remove.into_iter().collect(); d.entities.retain(|e| !gone.contains(&e.id)) }
            for e in c.add { d.add(e); }
            if let Some((ids, below, by)) = c.order {
                let (mine, mut rest): (Vec<_>, Vec<_>) = d.entities.drain(..).partition(|e| ids.contains(&e.id));
                let at = match by.and_then(|b| rest.iter().position(|e| e.id == b)) { Some(i) => if below { i } else { i + 1 }, None => if below { 0 } else { rest.len() } };
                rest.splice(at..at, mine);
                d.entities = rest;
            }
        });
    }
    /// What the tool would make if the user pointed at p now.
    pub fn preview(&mut self, p: P, reach: f64) -> Vec<Entity> {
        if let Some((kind, got)) = self.aid.take() {
            let found = self.aided(kind, &mut got.clone(), p, reach);
            let v = if let Ok(Some(q)) = found { self.preview(q, reach) } else { vec![] };
            self.aid = Some((kind, got));
            return v;
        }
        let Some(step) = self.want() else {
            // Nothing left to point at, but its options can still change: show the outcome.
            let Some(r) = &self.run else { return vec![] };
            if self.selecting() { return vec![] }
            let o = self.options(r.tool);
            return self.work(r, &r.picks, &o).run().map(|c| c.set.into_iter().chain(c.add).take(2000).collect()).unwrap_or_default();
        };
        let id = if step.0 == Want::Point { None } else { self.at(p, reach, |s, e| s.doc.visible(e) && fits(step.0, e, p)) };
        let cursor = self.takes(p, id);
        let Some(r) = &self.run else { return vec![] };
        let mut picks = r.picks.clone();
        picks.push(cursor);
        let need = r.tool.many.unwrap_or(r.tool.steps.len());
        if picks.len() >= need && (step.0 == Want::Point || id.is_some()) {
            let o = self.options(r.tool);
            if let Ok(c) = self.work(r, &picks, &o).run() { return c.set.into_iter().chain(c.add).take(2000).collect() }
        }
        // Not enough yet: a line through what there is.
        let pts: Vec<P> = picks.iter().zip(0..).filter(|(k, _)| k.id.is_none()).map(|(k, _)| k.p).collect();
        if pts.len() > 1 { vec![Entity { id: 0, layer: String::new(), pen: Pen { color: None, width: None, line: Some("dash-small".into()) }, shape: poly(pts, false) }] } else { vec![] }
    }

    // ───────────── finding and selecting

    fn look(&mut self) {
        if !self.stale { return }
        self.stale = false;
        self.seen = self.doc.entities.iter().enumerate().filter(|(_, e)| self.doc.visible(e)).map(|(at, e)| { let curves = e.shape.strokes(&self.doc); let mut bounds = Bounds::default(); curves.iter().for_each(|c| bounds.join(&c.bounds())); if let Shape::Point { p } | Shape::Insert { p, .. } = &e.shape { bounds.add(*p) } Seen { id: e.id, at, bounds, curves } }).collect();
    }
    pub fn at(&mut self, p: P, reach: f64, ok: impl Fn(&Session, &Entity) -> bool) -> Option<u32> {
        self.look();
        let mut best: Option<(f64, u32)> = None;
        // The latest is on top.
        for s in self.seen.iter().rev() {
            if !s.bounds.grown(reach).holds(p) { continue }
            let e = &self.doc.entities[s.at];
            let filled = matches!(e.shape, Shape::Hatch { .. } | Shape::Solid { .. } | Shape::Text(_) | Shape::Image { .. });
            // Areas count only when no line is near.
            let d = if filled { e.shape.distance(&self.doc, p) + reach * 0.9 } else if let Shape::Point { p: q } = e.shape { q.dist(p) } else { s.curves.iter().map(|c| c.distance(p)).fold(f64::INFINITY, f64::min) };
            if d <= reach && best.is_none_or(|b| d < b.0 - 1e-12) && ok(self, e) { best = Some((d, s.id)) }
        }
        best.map(|b| b.1)
    }
    pub fn toggle(&mut self, id: u32) {
        match self.selection.iter().position(|s| *s == id) { Some(i) => { self.selection.remove(i); } None => self.selection.push(id) }
    }
    fn choose(&mut self, ids: Vec<u32>, off: bool) {
        if off { self.selection.retain(|s| !ids.contains(s)) } else { for i in ids { if !self.selection.contains(&i) { self.selection.push(i) } } }
    }
    fn matching(&mut self, f: impl Fn(&Doc, &Entity, &[Curve], &Bounds) -> bool) -> Vec<u32> {
        self.look();
        self.seen.iter().filter(|s| { let e = &self.doc.entities[s.at]; self.doc.free(e) && f(&self.doc, e, &s.curves, &s.bounds) }).map(|s| s.id).collect()
    }
    /// Left to right: what lies inside. Right to left: also what the window touches.
    pub fn window(&mut self, a: P, b: P, off: bool) {
        let w = Bounds::of([a, b]);
        let crossing = b.0 < a.0;
        let c = [w.min, P(w.max.0, w.min.1), w.max, P(w.min.0, w.max.1)];
        let sides: Vec<Curve> = (0..4).map(|i| Curve::Line(c[i], c[(i + 1) % 4])).collect();
        let v = self.matching(|_, _, k, bb| bb.within(&w) || crossing && bb.touches(&w) && k.iter().any(|k| w.holds(k.start()) || sides.iter().any(|s| !meet(s, k).is_empty())));
        self.choose(v, off);
    }
    pub fn crossed(&mut self, a: P, b: P, off: bool) {
        let l = Curve::Line(a, b);
        let v = self.matching(|_, _, k, _| k.iter().any(|k| !meet(&l, k).is_empty()));
        self.choose(v, off);
    }
    /// all, none, invert, layer, contour, kind, color, same — the last ones after the entity `by`.
    pub fn select(&mut self, what: &str, by: Option<u32>) {
        let model = by.and_then(|b| self.doc.get(b)).cloned();
        match (what, model) {
            ("all", _) => self.selection = self.matching(|_, _, _, _| true),
            ("none", _) => self.selection.clear(),
            ("points", _) => self.selection = self.matching(|_, e, _, _| matches!(e.shape, Shape::Point { .. })),
            // Of what is there twice, all but the first.
            ("double", _) => {
                let ids = self.matching(|_, _, _, _| true);
                let mut all: Vec<(f64, usize, &Entity)> = self.seen.iter().filter(|s| ids.binary_search(&s.id).is_ok() || ids.contains(&s.id)).map(|s| (s.bounds.min.0, s.at, &*self.doc.entities[s.at])).collect();
                all.sort_by(|a, b| a.0.total_cmp(&b.0).then(a.1.cmp(&b.1)));
                let mut twice = std::collections::BTreeSet::new();
                for (i, a) in all.iter().enumerate() {
                    for b in all[i + 1..].iter().take_while(|b| b.0 - a.0 < 1e-6) { if crate::more::same(&a.2.shape, &b.2.shape) { twice.insert(a.1.max(b.1)); } }
                }
                self.selection = twice.into_iter().map(|i| self.doc.entities[i].id).collect();
            }
            ("invert", _) => { let old = std::mem::take(&mut self.selection); self.selection = self.matching(|_, e, _, _| !old.contains(&e.id)) }
            ("layer", Some(m)) => { let v = self.matching(|_, e, _, _| e.layer == m.layer); self.flip(m.id, v) }
            ("kind", Some(m)) => { let v = self.matching(|_, e, _, _| e.shape.name() == m.shape.name()); self.choose(v, false) }
            ("color", Some(m)) => { let c = |d: &Doc, e: &Entity| e.pen.color.clone().or_else(|| d.layer(&e.layer).map(|l| l.color.clone())); let want = c(&self.doc, &m); let v = self.matching(|d, e, _, _| c(d, e) == want); self.choose(v, false) }
            ("contour", Some(m)) => {
                let ends = |e: &Shape| { let c = e.curves(); match (c.first(), c.last()) { (Some(a), Some(b)) if !a.closed() => vec![a.start(), b.end()], _ => vec![] } };
                let all: Vec<(u32, Vec<P>)> = self.matching(|_, _, _, _| true).iter().filter_map(|i| self.doc.get(*i)).map(|e| (e.id, ends(&e.shape))).collect();
                let mut found = vec![m.id];
                let mut open = ends(&m.shape);
                while let Some(p) = open.pop() {
                    for (id, e) in &all { if !found.contains(id) && e.iter().any(|q| q.dist(p) < 1e-4) { found.push(*id); open.extend(e) } }
                }
                self.flip(m.id, found);
            }
            _ => {}
        }
    }
    /// Selects these, or takes them back when the one pointed at was selected.
    fn flip(&mut self, id: u32, v: Vec<u32>) {
        let off = self.selection.contains(&id);
        self.choose(v, off);
    }

    // ───────────── snapping

    /// The place the user means by p, and why.
    pub fn snapped(&mut self, p: P, reach: f64) -> (P, &'static str) {
        if self.aid.as_ref().is_some_and(|a| a.0 == "cross") { return (p, "") }
        let from = self.run.as_ref().and_then(|r| r.picks.iter().rev().find(|k| k.id.is_none())).map(|k| k.p);
        let q = self.held(p, from.unwrap_or(self.zero));
        let hold = q != p;
        if self.want().is_none_or(|w| w.0 != Want::Point) && self.run.is_some() { return (p, "") }
        self.look();
        let s = self.snap.clone();
        let near: Vec<&Seen> = self.seen.iter().filter(|k| k.bounds.grown(reach).holds(p)).collect();
        let mut best: (f64, P, &'static str) = (reach, p, "");
        let mut offer = |c: P, why: &'static str, rank: f64| { let d = c.dist(p) + rank * reach * 0.12; if c.dist(p) <= reach && d < best.0 { best = (d, c, why) } };
        let pieces: Vec<&Curve> = near.iter().flat_map(|k| k.curves.iter().filter(|c| c.distance(p) <= reach)).take(400).collect();
        for k in &near {
            let e = &self.doc.entities[k.at].shape;
            if s.end { match e { Shape::Point { p } | Shape::Insert { p, .. } => offer(*p, "end", 0.0), Shape::Text(t) => offer(t.p, "end", 0.0), Shape::Spline { points, .. } | Shape::Fit { points, .. } => points.iter().for_each(|p| offer(*p, "end", 0.5)), _ => {} } }
            if s.center { for c in &k.curves { match c { Curve::Arc(c, ..) => offer(*c, "center", 0.5), Curve::Ell(c, m, k, ..) => { offer(*c, "center", 0.5); let f = *m * (1.0 - k * k).max(0.0).sqrt(); offer(*c + f, "center", 0.8); offer(*c - f, "center", 0.8) } _ => {} } } }
        }
        for (i, c) in pieces.iter().enumerate() {
            if s.end && !c.closed() { offer(c.start(), "end", 0.0); offer(c.end(), "end", 0.0) }
            if s.middle { let n = s.parts.clamp(1, 50) + 1; let ts = if n == 2 && matches!(c, Curve::Line(..) | Curve::Arc(..)) { vec![0.5] } else { crate::modify::even(c, n)[1..n].to_vec() }; if !c.closed() { ts.into_iter().for_each(|t| offer(c.at(t), "middle", 0.6)) } }
            if s.quadrant || s.end && c.closed() { if let Curve::Arc(o, r, ..) = c { for d in [P(1.0, 0.0), P(0.0, 1.0), P(-1.0, 0.0), P(0.0, -1.0)] { let q = *o + d * *r; if c.distance(q) < 1e-6 { offer(q, "quadrant", 0.7) } } } }
            if s.distance { let l = c.length(); if s.from_end < l { let k = crate::modify::even(c, 1000); let at = |d: f64| { let x = d / l * 1000.0; let i = (x as usize).min(999); k[i] + (k[i + 1] - k[i]) * (x - i as f64) }; offer(c.at(at(s.from_end)), "distance", 0.6); offer(c.at(at(l - s.from_end)), "distance", 0.6) } }
            if s.cross { for d in pieces.iter().skip(i + 1).take(60) { meet(c, d).into_iter().for_each(|h| offer(h.0, "cross", 0.2)) } }
            if let Some(f) = from {
                if s.perpendicular { crate::construct::plumbs(&c.whole(), f).into_iter().for_each(|q| offer(q, "perpendicular", 0.9)) }
                if s.tangent && !matches!(c, Curve::Line(..)) { crate::construct::feet(c, f).into_iter().for_each(|q| offer(q, "tangent", 0.9)) }
            }
        }
        if !best.2.is_empty() {
            // Held to a direction, the snapped point gives only how far.
            return if hold { (self.held(best.1, from.unwrap_or(self.zero)), best.2) } else { (best.1, best.2) };
        }
        if s.entity { if let Some(c) = pieces.iter().map(|c| c.at(c.nearest(p))).min_by(|a, b| a.dist(p).total_cmp(&b.dist(p))) { return (c, "entity") } }
        if s.grid && !hold {
            let g = &self.doc.grid;
            let p = self.doc.local(p);
            let q = if g.isometric { let (h, w) = (g.y / 2.0, g.y * 3f64.sqrt() / 2.0); let i = (p.0 / w).round(); let odd = i.rem_euclid(2.0) * h; P(i * w, ((p.1 - odd) / g.y).round() * g.y + odd) } else { P((p.0 / g.x).round() * g.x, (p.1 / g.y).round() * g.y) };
            return (self.doc.frame_map().map_or(q, |m| m.at(q)), "grid");
        }
        (q, if hold { "hold" } else { "" })
    }
    fn held(&self, p: P, o: P) -> P {
        let t = self.doc.turn();
        if t != 0.0 && (self.snap.hold != "none" || self.snap.angle > 0.0) {
            let q = Map::turn(o, -t).at(p);
            let r = self.along(q, o);
            return if r == q { p } else { Map::turn(o, t).at(r) };
        }
        self.along(p, o)
    }
    fn along(&self, p: P, o: P) -> P {
        let d = p - o;
        match self.snap.hold.as_str() { "h" => P(p.0, o.1), "v" => P(o.0, p.1), "both" => if d.0.abs() >= d.1.abs() { P(p.0, o.1) } else { P(o.0, p.1) }, _ if self.snap.angle > 0.0 && d.len() > EPS => { let s = self.snap.angle.to_radians(); let u = P::polar(1.0, (d.angle() / s).round() * s); o + u * d.dot(u) } _ => p }
    }

    // ───────────── the command line

    /// Words, points, numbers, options, several of them between semicolons. Answers what to say.
    pub fn type_in(&mut self, text: &str) -> Result<Option<String>, Fail> {
        self.typed(text, 0)
    }
    fn typed(&mut self, text: &str, depth: usize) -> Result<Option<String>, Fail> {
        let text = text.split('#').next().unwrap_or("").trim();
        if depth > 20 { return Err(("변수가 자기 자신을 부릅니다", "A variable calls itself")) }
        // name=words keeps words for later; \name says them.
        if let Some((n, rest)) = text.split_once('=') {
            let n = n.trim();
            let opt = self.run.as_ref().and_then(|r| r.tool.opts.iter().find(|o| o.k == n));
            if !n.is_empty() && n.chars().all(|c| c.is_alphanumeric() || c == '_') && !rest.starts_with('=') && opt.is_none() {
                self.scripts.insert(n.to_lowercase(), rest.trim().into());
                if let Some(v) = calc::value(rest, &self.vars) { self.vars.insert(n.to_lowercase(), v); }
                return Ok(None);
            }
        }
        let mut said = None;
        if text.is_empty() { self.enter()?; return Ok(None) }
        for w in text.split(';') {
            let w = w.trim();
            if let Some(n) = w.strip_prefix('\\') {
                let s = self.scripts.get(&n.to_lowercase()).cloned().ok_or(("없는 변수입니다", "There is no such variable"))?;
                said = self.typed(&s, depth + 1)?.or(said);
            } else {
                said = self.word(w)?.or(said);
            }
        }
        Ok(said)
    }
    fn enter(&mut self) -> Result<(), Fail> {
        if self.run.is_some() { self.finish() } else { self.again() }
    }
    fn word(&mut self, w: &str) -> Result<Option<String>, Fail> {
        let low = w.to_lowercase();
        if self.calculator && low != "cal" {
            return calc::value(w, &self.vars).map(|v| Some(format!("{w} = {}", (v * 1e10).round() / 1e10))).ok_or(("식을 읽을 수 없습니다", "The formula cannot be read"));
        }
        if let Some(t) = table::own(&low) { return self.start(t.id).map(|()| None) }
        match low.as_str() {
            "" => { self.enter()?; return Ok(None) }
            "cal" => { self.calculator = !self.calculator; return Ok(None) }
            "k" | "kill" => { self.run = None; return Ok(None) }
            "m2p" => { self.aid("mid")?; return Ok(None) }
            "xx" => { self.aid("cross")?; return Ok(None) }
            "wcs" => { self.use_frame("")?; return Ok(None) }
            "u" | "undo" | "oo" => { self.undo(); return Ok(None) }
            "r" | "redo" | "uu" if self.run.is_none() => { self.redo(); return Ok(None) }
            "sa" => { self.select("all", None); return Ok(None) }
            "tn" => { self.select("none", None); return Ok(None) }
            "rh" | "rv" | "rr" | "rn" => { self.snap.hold = match low.as_str() { "rh" => "h", "rv" => "v", "rr" => "both", _ => "none" }.into(); return Ok(None) }
            "os" | "sf" => { self.snap = Snap { grid: false, end: false, middle: false, center: false, quadrant: false, cross: false, entity: false, distance: false, perpendicular: false, tangent: false, ..self.snap.clone() }; return Ok(None) }
            "sg" => { self.snap.grid ^= true; return Ok(None) }
            "se" => { self.snap.end ^= true; return Ok(None) }
            "np" | "sn" => { self.snap.entity ^= true; return Ok(None) }
            "sc" => { self.snap.center ^= true; return Ok(None) }
            "sm" => { self.snap.middle ^= true; return Ok(None) }
            "sd" => { self.snap.distance ^= true; return Ok(None) }
            "si" => { self.snap.cross ^= true; return Ok(None) }
            _ => {}
        }
        if let Some(r) = &self.run {
            let t = r.tool;
            let closes = t.opts.iter().any(|o| o.k == "closed");
            if closes && (low == "c" || low == "close") {
                self.set_option(t.id, "closed", json!(true));
                let done = self.finish();
                self.set_option(t.id, "closed", json!(false));
                return done.map(|()| None);
            }
            // An option by name, or a bare number for the first one that takes numbers.
            if let Some((k, v)) = w.split_once(['=', ' ']) {
                if let Some(o) = t.opts.iter().find(|o| o.k == k.trim().to_lowercase()) { return self.option(t, o, v.trim()).map(|()| None) }
            }
            if let Some(o) = t.opts.iter().find(|o| matches!(o.kind, Kind::Check(_)) && o.k == low) { let now = self.options(t).get(o.k).and_then(Value::as_bool).unwrap_or(matches!(o.kind, Kind::Check(true))); self.set_option(t.id, o.k, json!(!now)); return Ok(None) }
            if let Some(p) = calc::point(w, self.doc.local(self.zero), &self.vars).map(|p| self.doc.frame_map().map_or(p, |m| m.at(p))) { return self.pick(p, f64::INFINITY).map(|()| None) }
            if let Some(v) = calc::value(w, &self.vars) {
                let first = t.opts.iter().find(|o| matches!(o.kind, Kind::Length(_) | Kind::Angle(_) | Kind::Factor(_) | Kind::Count(_)));
                if let Some(o) = first { self.set_option(t.id, o.k, json!(v)); if self.want().is_none() { self.finish()? } return Ok(None) }
                if t.id == "circle" && r.picks.len() == 1 { let c = r.picks[0].p; return self.pick(c + P(v, 0.0), 0.0).map(|()| None) }
            }
        }
        if let Some(t) = table::named(&low) { return self.start(t.id).map(|()| None) }
        if let Some(v) = calc::value(w, &self.vars) { return Ok(Some(format!("{w} = {}", (v * 1e10).round() / 1e10))) }
        Err(("모르는 명령입니다", "Unknown command"))
    }
    /// Another system of coordinates by its name; none: that of the drawing.
    pub fn use_frame(&mut self, name: &str) -> Result<(), Fail> {
        if !name.is_empty() && !self.doc.frames.contains_key(name) { return Err(("없는 좌표계입니다", "There is no such system of coordinates")) }
        if self.doc.frame != name { self.doc.frame = name.into(); self.stamp += 1 }
        Ok(())
    }
    fn option(&mut self, t: &'static Tool, o: &'static table::Opt, v: &str) -> Result<(), Fail> {
        let bad = Err(("이 설정에 맞지 않는 값입니다", "This value does not fit the option"));
        let v = match o.kind {
            Kind::Check(_) => json!(matches!(v, "1" | "on" | "yes" | "true")),
            Kind::Choice(c) => match c.iter().find(|c| c.0 == v) { Some(c) => json!(c.0), None => return bad },
            Kind::Words(_) | Kind::Block | Kind::Pattern => json!(v),
            _ => match calc::value(v, &self.vars) { Some(n) => json!(n), None => return bad },
        };
        self.set_option(t.id, o.k, v);
        Ok(())
    }
    /// The lines of a command file. Stops at the first that fails and tells its number.
    pub fn script(&mut self, text: &str) -> Result<Vec<String>, (usize, Fail)> {
        let mut out = vec![];
        for (i, l) in text.lines().enumerate() {
            if l.trim().starts_with('#') { continue }
            out.extend(self.type_in(l).map_err(|e| (i + 1, e))?);
        }
        Ok(out)
    }

    /// Everything as it is now; undo begins afresh.
    pub(crate) fn keep(&mut self) -> Before {
        Before {
            doc: self.doc.clone(), undo: std::mem::take(&mut self.undo), redo: std::mem::take(&mut self.redo), opts: std::mem::take(&mut self.opts), selection: std::mem::take(&mut self.selection),
            zero: std::mem::replace(&mut self.zero, P(0.0, 0.0)), zero_locked: std::mem::take(&mut self.zero_locked), snap: self.snap.clone(), vars: self.vars.clone(), scripts: self.scripts.clone(), calculator: std::mem::take(&mut self.calculator), changed: self.changed, last: self.last,
        }
    }
    /// What the user had set comes back; with `done` the drawing stays as it became, as one step.
    pub(crate) fn bring_back(&mut self, b: Before, done: bool) {
        self.run = None;
        (self.undo, self.redo, self.opts, self.zero, self.zero_locked, self.snap, self.calculator, self.last) = (b.undo, b.redo, b.opts, b.zero, b.zero_locked, b.snap, b.calculator, b.last);
        if done {
            self.doc.pen = b.doc.pen.clone();
            self.doc.frame.clone_from(&b.doc.frame);
            if self.doc.layer(&b.doc.current).is_some() { self.doc.current.clone_from(&b.doc.current) }
            self.changed = b.changed;
            let now = std::mem::replace(&mut self.doc, b.doc);
            self.change(|d| *d = now);
            self.selection.clear();
        } else {
            self.doc = b.doc;
            (self.selection, self.vars, self.scripts) = (b.selection, b.vars, b.scripts);
            self.touched();
            self.changed = b.changed;
        }
    }
    pub(crate) fn forget_options(&mut self) { self.opts.clear() }
    pub(crate) fn drop_tool(&mut self) { self.run = None }
    /// Enter would do something: enough was picked, or there is nothing to pick.
    pub(crate) fn ready(&self) -> bool {
        self.run.as_ref().is_some_and(|r| !self.selecting() && r.picks.len() >= r.tool.many.unwrap_or(r.tool.steps.len()))
    }

    /// Everything the page shows around the drawing.
    pub fn state(&self) -> Value {
        let (undo, redo) = self.can();
        let run = self.run.as_ref().map(|r| {
            let step = self.want();
            let (ko, en) = if self.selecting() { ("바꿀 객체를 고르고 Enter", "Select what to change, then Enter") } else { step.map_or(("값을 정하고 Enter", "Set the values, then Enter"), |s| (s.1, s.2)) };
            let (ko, en) = match &self.aid { Some(("mid", g)) => if g.is_empty() { ("두 점의 가운데: 첫 점", "Middle of two points: first point") } else { ("두 점의 가운데: 둘째 점", "Middle of two points: second point") }, Some((_, g)) => if g.is_empty() { ("두 선의 교점: 첫 선 고르기", "Where two lines meet: pick the first") } else { ("두 선의 교점: 둘째 선 고르기", "Where two lines meet: pick the second") }, None => (ko, en) };
            json!({ "tool": r.tool.id, "aid": self.aid.as_ref().map(|a| a.0), "opts": self.options(r.tool), "picks": r.picks.len(), "ko": ko, "en": en, "want": step.map(|s| s.0), "selecting": self.selecting(), "many": r.tool.many.is_some(), "ready": !self.selecting() && r.picks.len() >= r.tool.many.unwrap_or(r.tool.steps.len()) })
        });
        json!({ "name": self.name, "changed": self.changed, "undo": undo, "redo": redo, "run": run, "selection": self.selection, "zero": self.zero, "locked": self.zero_locked, "snap": self.snap, "calculator": self.calculator, "stamp": self.stamp, "clip": self.clip.len(), "count": self.doc.entities.len(), "told": self.told })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn clicked_lines_stay_when_the_tool_is_left() {
        for way in 0..3 {
            let mut s = Session::new(Doc::default(), "");
            s.script("line; 0,0; 10,0; 10,10").unwrap();
            match way { 0 => s.stop(), 1 => s.cancel(), _ => s.start("circle").unwrap() }
            assert_eq!(s.doc.entities.len(), 2, "way {way}");
            s.undo();
            assert_eq!(s.doc.entities.len(), 0);
        }
        // One point alone makes nothing, and `k` throws away.
        let mut s = Session::new(Doc::default(), "");
        s.script("line; 0,0").unwrap();
        s.cancel();
        assert!(s.doc.entities.is_empty() && s.tool().is_some());
        s.script("0,0; 5,5; k").unwrap();
        assert!(s.doc.entities.is_empty());
    }
}
