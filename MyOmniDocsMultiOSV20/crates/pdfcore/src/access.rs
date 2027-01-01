//! Accessibility: the structure tree that screen readers follow (read, changed, made for pages that have
//! none), the document's language and title, words for pictures, and a check of it all.

use crate::cstream::{self, Inst};
use crate::forms;
use crate::geom::View;
use crate::layout::{self, Block, Para, Scene};
use crate::obj::{decode_text, name, text, Dict, Model, Obj};
use hayro::hayro_interpret::InterpreterCache;
use hayro::hayro_syntax::Pdf;
use serde_json::{json, Value};
use std::cell::RefCell;
use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, LazyLock, Mutex};

fn str_of(m: &Model, d: &Dict, k: &str) -> String {
    d.get(k).and_then(|o| m.resolve(o).as_str_bytes()).map(decode_text).unwrap_or_default()
}

fn struct_root(m: &Model) -> Option<u32> {
    m.catalog()?.get("StructTreeRoot")?.as_ref_id().filter(|&r| m.dict(r).is_some())
}

/// The standard role a structure type stands for.
fn role(m: &Model, root: u32, t: &[u8]) -> String {
    let map = m.dict(root).and_then(|d| d.get("RoleMap")).and_then(|o| m.rdict(o));
    let mut t = t.to_vec();
    for _ in 0..8 {
        match map.and_then(|r| r.0.iter().find(|x| x.0 == t)).map(|x| m.resolve(&x.1)) {
            Some(Obj::Name(n)) if *n != t => t = n.clone(),
            _ => break,
        }
    }
    String::from_utf8_lossy(&t).into_owned()
}

fn kids(m: &Model, d: &Dict) -> Vec<Obj> {
    match d.get("K").map(|o| (o, m.resolve(o))) {
        Some((_, Obj::Array(a))) => a.clone(),
        Some((o, _)) => vec![o.clone()],
        None => Vec::new(),
    }
}

/// Text of the marked pieces of a page, by number.
fn marked_text(m: &Model, page: u32, codecs: &mut cstream::Codecs) -> HashMap<i64, String> {
    let mut out = HashMap::new();
    let Ok(c) = cstream::page_content(m, page) else { return out };
    let insts = cstream::parse(&c);
    let (shows, _) = cstream::walk_with(m, page, &insts, codecs);
    let mut at = 0;
    let mut stack: Vec<Option<i64>> = Vec::new();
    for (i, inst) in insts.iter().enumerate() {
        match inst.op.as_str() {
            "BMC" => stack.push(None),
            "BDC" => stack.push(mcid(m, page, inst)),
            "EMC" => {
                stack.pop();
            }
            _ => {}
        }
        if at < shows.len() && shows[at].index == i {
            if let Some(n) = stack.iter().rev().flatten().next() {
                let t: &mut String = out.entry(*n).or_default();
                if !t.is_empty() && !t.ends_with(' ') && t.len() < 400 {
                    t.push(' ');
                }
                if t.len() < 400 {
                    *t += &shows[at].text;
                }
            }
            at += 1;
        }
    }
    out
}

fn mcid(m: &Model, page: u32, i: &Inst) -> Option<i64> {
    let d = match i.args.get(1)? {
        Obj::Dict(d) => d,
        Obj::Name(n) => m.dict(page)?.get("Resources").and_then(|o| m.rdict(o))?.get("Properties").and_then(|o| m.rdict(o))?.0.iter().find(|x| x.0 == *n).and_then(|x| m.rdict(&x.1))?,
        _ => return None,
    };
    d.get("MCID").and_then(|x| x.as_f64()).map(|x| x as i64)
}

/// `pdf.tags { id, limit? }`: the structure as `[{ id, type, page, text, alt, lang, children }]`, `null` when the
/// document has none. With `limit` only that many elements, in reading order (their pages alone are read).
pub fn read(m: &Model, limit: Option<u64>) -> Value {
    read_tree(m, true, limit.map_or(MOST, |n| n.min(MOST as u64) as i32))
}

/// Elements read of a structure at most (a file may claim any number of them).
const MOST: i32 = 2_000_000;

/// The structure, with or without the words of its elements (the pages are read for these).
fn read_tree(m: &Model, with_words: bool, limit: i32) -> Value {
    let Some(root) = struct_root(m) else { return Value::Null };
    let pages: HashMap<u32, usize> = m.pages.iter().enumerate().map(|(i, p)| (*p, i)).collect();
    let mut texts: HashMap<usize, HashMap<i64, String>> = HashMap::new();
    let mut budget = limit;
    struct Ctx<'a> {
        m: &'a Model,
        root: u32,
        pages: HashMap<u32, usize>,
        with_words: bool,
        codecs: RefCell<cstream::Codecs>,
    }
    fn elem(c: &Ctx, id: u32, page: Option<usize>, texts: &mut HashMap<usize, HashMap<i64, String>>, budget: &mut i32, depth: u32) -> Option<Value> {
        *budget -= 1;
        if *budget < 0 || depth > 60 {
            return None;
        }
        let d = c.m.dict(id)?;
        let page = d.get("Pg").and_then(|o| o.as_ref_id()).and_then(|p| c.pages.get(&p).copied()).or(page);
        let mut children = Vec::new();
        let mut words = String::new();
        for k in kids(c.m, d) {
            let mut piece = |n: i64, p: Option<usize>| {
                let Some(p) = p.filter(|_| c.with_words) else { return };
                let t = texts.entry(p).or_insert_with(|| marked_text(c.m, c.m.pages[p], &mut c.codecs.borrow_mut()));
                if let Some(t) = t.get(&n).filter(|_| words.len() < 400) {
                    if !words.is_empty() {
                        words.push(' ');
                    }
                    words += t.trim();
                }
            };
            match &k {
                Obj::Int(n) => piece(*n, page),
                Obj::Ref(r) if c.m.dict(*r).is_some_and(|d| d.contains("S")) => children.extend(elem(c, *r, page, texts, budget, depth + 1)),
                o => {
                    if let Some(d) = c.m.rdict(o).filter(|d| d.is_type("Type", "MCR")) {
                        let p = d.get("Pg").and_then(|o| o.as_ref_id()).and_then(|p| c.pages.get(&p).copied()).or(page);
                        if let Some(n) = c.m.rnum(d.get("MCID")) {
                            piece(n as i64, p);
                        }
                    }
                }
            }
        }
        let mut v = json!({ "id": id, "type": role(c.m, c.root, d.name("S").unwrap_or_default()), "page": page, "children": children });
        for (k, key) in [("alt", "Alt"), ("actual", "ActualText"), ("lang", "Lang"), ("title", "T")] {
            let s = str_of(c.m, d, key);
            if !s.is_empty() {
                v[k] = json!(s);
            }
        }
        if !words.is_empty() {
            v["text"] = json!(words.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(300).collect::<String>());
        }
        Some(v)
    }
    let c = Ctx { m, root, pages, with_words, codecs: Default::default() };
    let list: Vec<Value> = m.dict(root).map(|d| kids(m, d)).unwrap_or_default().iter().filter_map(|k| k.as_ref_id()).filter_map(|k| elem(&c, k, None, &mut texts, &mut budget, 0)).collect();
    json!(list)
}

/// `setTag { tag, type?, alt?, actual?, lang?, artifact? }`: a structure element's role and words.
pub fn set(m: &mut Model, v: &Value) -> Result<(), String> {
    let id = v.get("tag").and_then(|x| x.as_u64()).ok_or("setTag.tag missing")? as u32;
    if !m.dict(id).is_some_and(|d| d.contains("S")) {
        return Err("there is no such tag".into());
    }
    let d = m.dict_mut(id).expect("tag");
    if let Some(t) = v.get("type").and_then(|x| x.as_str()) {
        if t.is_empty() || !t.chars().all(|c| c.is_ascii_alphanumeric()) {
            return Err(format!("{t} is not a tag"));
        }
        d.set("S", name(t));
    }
    for (k, key) in [("alt", "Alt"), ("actual", "ActualText"), ("lang", "Lang")] {
        if let Some(s) = v.get(k).and_then(|x| x.as_str()) {
            if s.trim().is_empty() {
                d.remove(key);
            } else {
                d.set(key, text(s.trim()));
            }
        }
    }
    Ok(())
}

/// `setAccess { lang?, showTitle? }`: the document's language, and its title in the window instead of the
/// file's name.
pub fn set_document(m: &mut Model, v: &Value) {
    let mut prefs = m.catalog().and_then(|c| c.get("ViewerPreferences")).and_then(|o| m.rdict(o)).cloned().unwrap_or_default();
    let root = m.root;
    let Some(c) = m.dict_mut(root) else { return };
    if let Some(l) = v.get("lang").and_then(|x| x.as_str()) {
        if l.trim().is_empty() {
            c.remove("Lang");
        } else {
            c.set("Lang", Obj::Str(l.trim().as_bytes().to_vec()));
        }
    }
    if let Some(on) = v.get("showTitle").and_then(|x| x.as_bool()) {
        prefs.set("DisplayDocTitle", on);
        c.set("ViewerPreferences", prefs);
    }
}

pub fn language(m: &Model) -> String {
    m.catalog().map(|c| str_of(m, c, "Lang")).unwrap_or_default()
}

// ───────────────────────── tags for pages without them

struct Maker {
    /// Elements: object number, parent.
    parent_tree: Vec<(i64, Obj)>,
    next_key: i64,
}

fn add_elem(m: &mut Model, parent: u32, kind: &str) -> u32 {
    let id = m.add(Dict::new().with("Type", name("StructElem")).with("S", name(kind)).with("P", Obj::Ref(parent)).with("K", Obj::Array(vec![])));
    push_kid(m, parent, Obj::Ref(id));
    id
}

fn push_kid(m: &mut Model, id: u32, k: Obj) {
    if let Some(d) = m.dict_mut(id) {
        match d.get_mut("K") {
            Some(Obj::Array(a)) => a.push(k),
            _ => d.set("K", Obj::Array(vec![k])),
        }
    }
}

/// `autoTag { lang? }`: structure for the whole document made from how the pages look: headings, paragraphs,
/// lists, tables, pictures, links and form fields, in reading order; the rest is marked as decoration.
pub fn auto(m: &mut Model, v: &Value) -> Result<(), String> {
    let mut t = Tagger::new(m)?;
    while !t.step(m, usize::MAX)? {}
    set_language(m, v);
    Ok(())
}

fn set_language(m: &mut Model, v: &Value) {
    let lang = v.get("lang").and_then(|x| x.as_str()).unwrap_or("");
    if language(m).is_empty() && !lang.is_empty() {
        set_document(m, &json!({ "lang": lang }));
    }
}

/// A file with the fonts read from it so far, kept from one step to the next.
struct Reader {
    /// Holds on to what `pdf` owns, so it stands (and goes) before it.
    cache: InterpreterCache<'static>,
    pdf: Box<Pdf>,
}

// SAFETY: the counted pointers of the cache never leave this struct, and it is only used by one thread at a time
// (`&mut` inside a job, behind the lock of `JOBS`).
unsafe impl Send for Reader {}

impl Reader {
    fn new(pdf: Pdf) -> Reader {
        Reader { cache: InterpreterCache::new(), pdf: Box::new(pdf) }
    }

    fn scan(&mut self, page: usize) -> Option<Scene> {
        // SAFETY: the file lies in a box that is neither changed nor moved out as long as the cache lives.
        let pdf: &'static Pdf = unsafe { &*std::ptr::from_ref::<Pdf>(&self.pdf) };
        pdf.pages().get(page).map(|p| layout::scan_with(p, false, &self.cache))
    }
}

/// The work of [`auto`] a few pages at a time: first every page is read, then every page is tagged.
struct Tagger {
    pdf: Reader,
    codecs: cstream::Codecs,
    scenes: Vec<Scene>,
    /// Sizes of the letters tell headings from text.
    sizes: BTreeMap<i64, usize>,
    heads: Vec<i64>,
    root: u32,
    doc: u32,
    level: usize,
    mk: Maker,
    tagged: usize,
}

impl Tagger {
    fn new(m: &Model) -> Result<Tagger, String> {
        let pdf = Pdf::new(m.write()).map_err(|_| "invalid PDF")?;
        Ok(Tagger { pdf: Reader::new(pdf), codecs: Default::default(), scenes: Vec::new(), sizes: BTreeMap::new(), heads: Vec::new(), root: 0, doc: 0, level: 0, mk: Maker { parent_tree: Vec::new(), next_key: 0 }, tagged: 0 })
    }

    /// Works on `count` pages more; `true` when all is done.
    fn step(&mut self, m: &mut Model, count: usize) -> Result<bool, String> {
        let total = self.pdf.pdf.pages().len();
        for i in (self.scenes.len()..total).take(count) {
            let mut s = self.pdf.scan(i).ok_or("page out of range")?;
            layout::name_fonts_with(&mut s, m, m.pages[i], &mut self.codecs);
            for l in s.letters.iter().filter(|l| !l.text.trim().is_empty()) {
                *self.sizes.entry((l.size * 2.0).round() as i64).or_default() += 1;
            }
            self.scenes.push(s);
            if self.scenes.len() == total {
                return Ok(false);
            }
        }
        if self.scenes.len() < total {
            return Ok(false);
        }
        if self.root == 0 {
            let body = self.sizes.iter().max_by_key(|x| x.1).map_or(20, |x| *x.0);
            let total: usize = self.sizes.values().sum();
            self.heads = self.sizes.iter().filter(|(k, n)| **k as f64 > body as f64 * 1.14 + 0.8 && **n * 4 < total.max(8)).map(|x| *x.0).rev().collect();
            self.heads.truncate(6);
            self.root = m.add(Dict::new().with("Type", name("StructTreeRoot")).with("K", Obj::Array(vec![])));
            self.doc = add_elem(m, self.root, "Document");
        }
        for _ in 0..count {
            let Some(s) = self.scenes.get_mut(self.tagged) else { break };
            let mut s = std::mem::take(s);
            tag_page(m, self.tagged, &mut s, self.doc, &self.heads, &mut self.level, &mut self.mk, &mut self.codecs)?;
            self.tagged += 1;
        }
        if self.tagged < self.scenes.len() {
            return Ok(false);
        }
        hang(m, self.root, &mut self.mk);
        Ok(true)
    }
}

/// A document being tagged: its own copy of the model, until the edit that takes it over.
struct Job {
    id: u32,
    doc: u32,
    edits: u64,
    model: Model,
    tagger: Tagger,
    done: bool,
}

static JOBS: LazyLock<Mutex<(u32, Vec<Job>)>> = LazyLock::new(|| Mutex::new((0, Vec::new())));

/// `pdf.tagStart { id }`: `{ job, done, total }`. One job at a time is kept.
pub fn job_start(doc: u32, edits: u64, m: Arc<Model>) -> Result<Value, String> {
    let model = (*m).clone();
    let tagger = Tagger::new(&model)?;
    let total = tagger.pdf.pdf.pages().len() * 2;
    let mut jobs = JOBS.lock().map_err(|_| "jobs poisoned")?;
    jobs.0 += 1;
    let id = jobs.0;
    jobs.1.clear();
    jobs.1.push(Job { id, doc, edits, model, tagger, done: false });
    Ok(json!({ "job": id, "done": 0, "total": total }))
}

/// `pdf.tagStep { job, count }`: some pages more (every page is gone through twice), `{ done, total, ready }`.
pub fn job_step(args: &Value) -> Result<Value, String> {
    let id = args.get("job").and_then(|v| v.as_u64()).ok_or("job missing")? as u32;
    let count = args.get("count").and_then(|v| v.as_u64()).unwrap_or(8).clamp(1, 1000) as usize;
    let mut jobs = JOBS.lock().map_err(|_| "jobs poisoned")?;
    let j = jobs.1.iter_mut().find(|j| j.id == id).ok_or("no such job")?;
    if !j.done {
        j.done = j.tagger.step(&mut j.model, count)?;
    }
    Ok(json!({ "done": j.tagger.scenes.len() + j.tagger.tagged, "total": j.tagger.pdf.pdf.pages().len() * 2, "ready": j.done }))
}

/// `pdf.tagDrop { job }`: stopped, the document stays as it is.
pub fn job_drop(args: &Value) -> Result<Value, String> {
    let id = args.get("job").and_then(|v| v.as_u64()).ok_or("job missing")? as u32;
    JOBS.lock().map_err(|_| "jobs poisoned")?.1.retain(|j| j.id != id);
    Ok(Value::Null)
}

/// The tagged model of a finished job, for an edit of the document it was made from.
pub fn job_take(id: u64, doc: u32, edits: u64) -> Result<Model, String> {
    let mut jobs = JOBS.lock().map_err(|_| "jobs poisoned")?;
    let i = jobs.1.iter().position(|j| j.id as u64 == id && j.done).ok_or("no such job")?;
    let j = jobs.1.remove(i);
    if j.doc != doc || j.edits != edits {
        return Err("the document was changed meanwhile".into());
    }
    Ok(j.model)
}

/// The finished structure in the document.
fn hang(m: &mut Model, root: u32, mk: &mut Maker) {
    let nums: Vec<Obj> = std::mem::take(&mut mk.parent_tree).into_iter().flat_map(|(k, o)| [Obj::Int(k), o]).collect();
    let tree = m.add(Dict::new().with("Nums", nums));
    if let Some(d) = m.dict_mut(root) {
        d.set("ParentTree", Obj::Ref(tree));
        d.set("ParentTreeNextKey", mk.next_key);
    }
    let cat = m.root;
    if let Some(c) = m.dict_mut(cat) {
        c.set("StructTreeRoot", Obj::Ref(root));
        c.set("MarkInfo", Dict::new().with("Marked", true));
    }
}

#[allow(clippy::too_many_arguments)]
fn tag_page(m: &mut Model, pi: usize, s: &mut Scene, doc: u32, heads: &[i64], level: &mut usize, mk: &mut Maker, codecs: &mut cstream::Codecs) -> Result<(), String> {
    let page = m.pages[pi];
    let view = View::of(m, page);
    let mut insts = cstream::parse(&cstream::page_content(m, page)?);
    // Marks that are there already belong to a structure that goes.
    let mut open: Vec<bool> = Vec::new();
    let mut layer = Vec::new();
    insts.retain(|i| match i.op.as_str() {
        "BMC" | "BDC" => {
            // Layers and page furniture stay.
            let keep = matches!(i.args.first(), Some(Obj::Name(n)) if n == b"OC" || n == b"Artifact");
            open.push(keep);
            keep
        }
        "EMC" => open.pop().unwrap_or(false),
        _ => true,
    });
    layer.resize(insts.len(), false);
    let mut deep: Vec<bool> = Vec::new();
    for (k, i) in insts.iter().enumerate() {
        match i.op.as_str() {
            "BMC" | "BDC" => deep.push(matches!(i.args.first(), Some(Obj::Name(n)) if n == b"Artifact")),
            "EMC" => {
                deep.pop();
            }
            _ => {}
        }
        layer[k] = deep.iter().any(|x| *x);
    }
    let (shows, pics) = cstream::walk_with(m, page, &insts, codecs);
    let blocks = layout::blocks(s, &[], &|_, _| false);

    let before = m.dict(doc).map_or(0, |d| kids(m, d).len());
    // The structure in reading order; which element every letter belongs to.
    let mut owner: HashMap<usize, u32> = HashMap::new();
    let mut figures: Vec<([f64; 4], u32)> = Vec::new();
    let mut list: Option<u32> = None;
    let own = |owner: &mut HashMap<usize, u32>, p: &Para, e: u32| {
        for i in p.lines.iter().flat_map(|l| &l.l) {
            owner.insert(*i, e);
        }
    };
    let pg = |m: &mut Model, e: u32| {
        if let Some(d) = m.dict_mut(e) {
            d.set("Pg", Obj::Ref(page));
        }
    };
    for b in &blocks {
        match b {
            Block::Para(p) => {
                let size = (p.lines[0].size * 2.0).round() as i64;
                let head = heads.iter().position(|h| *h == size).filter(|_| p.lines.len() <= 3);
                let t = layout::line_text(s, &p.lines[0]);
                if let Some(h) = head {
                    list = None;
                    // A level is never skipped on the way down.
                    let h = (h + 1).min(*level + 1);
                    *level = h;
                    let e = add_elem(m, doc, &format!("H{h}"));
                    pg(m, e);
                    own(&mut owner, p, e);
                } else if layout::marker(&t).is_some() {
                    let l = *list.get_or_insert_with(|| add_elem(m, doc, "L"));
                    let li = add_elem(m, l, "LI");
                    let e = add_elem(m, li, "LBody");
                    pg(m, e);
                    own(&mut owner, p, e);
                } else {
                    list = None;
                    let e = add_elem(m, doc, "P");
                    pg(m, e);
                    own(&mut owner, p, e);
                }
            }
            Block::Table(t) => {
                list = None;
                tag_table(m, s, t, doc, page, &mut owner);
            }
            Block::Figure(r, _) => {
                list = None;
                let e = add_elem(m, doc, "Figure");
                pg(m, e);
                figures.push((*r, e));
            }
        }
    }

    // Every instruction that paints, with the element it belongs to (`None`: decoration).
    let mut rows: HashMap<i64, Vec<usize>> = HashMap::new();
    for (i, l) in s.letters.iter().enumerate() {
        rows.entry(l.y.floor() as i64).or_default().push(i);
    }
    let near = |x: f64, y: f64| -> Option<usize> {
        let at = y.floor() as i64;
        (at - 1..=at + 1).filter_map(|k| rows.get(&k)).flatten().map(|&i| (i, &s.letters[i])).filter(|(_, l)| (l.y - y).abs() < 1.0 && (l.x - x).abs() < l.size.max(2.0)).min_by(|a, b| (a.1.x - x).abs().total_cmp(&(b.1.x - x).abs())).map(|x| x.0)
    };
    let inside = |x: f64, y: f64| figures.iter().find(|f| x >= f.0[0] - 1.0 && x <= f.0[2] + 1.0 && y >= f.0[1] - 1.0 && y <= f.0[3] + 1.0).map(|f| f.1);
    let mut of: HashMap<usize, u32> = HashMap::new();
    for w in &shows {
        let (x, y) = view.to_view(w.matrix[4], w.matrix[5]);
        if let Some(e) = near(x, y).and_then(|i| owner.get(&i).copied()).or_else(|| inside(x, y)) {
            of.insert(w.index, e);
        }
    }
    let mut pic = pics.iter();
    let drawn: Vec<usize> = insts.iter().enumerate().filter(|(_, i)| i.op == "Do").map(|x| x.0).collect();
    let mut next_pic = pic.next();
    for k in drawn {
        let Some(Obj::Name(nm)) = insts[k].args.first() else { continue };
        if let Some(p) = next_pic.filter(|p| p.name == *nm) {
            let (x, y) = view.to_view(p.matrix[4] + (p.matrix[0] + p.matrix[2]) / 2.0, p.matrix[5] + (p.matrix[1] + p.matrix[3]) / 2.0);
            if let Some(e) = inside(x, y) {
                of.insert(k, e);
            }
            next_pic = pic.next();
        }
    }

    const PAINT: [&str; 12] = ["S", "s", "f", "F", "f*", "B", "B*", "b", "b*", "sh", "Do", "BI"];
    const PATH: [&str; 9] = ["m", "l", "c", "v", "y", "h", "re", "W", "W*"];
    const SHOW: [&str; 4] = ["Tj", "TJ", "'", "\""];
    /// What may stand between two pieces of one element without ending it.
    const TEXT_STATE: [&str; 17] = ["Tf", "Td", "TD", "Tm", "T*", "Tc", "Tw", "Tz", "TL", "Ts", "Tr", "rg", "g", "k", "RG", "G", "K"];
    let mut out: Vec<Inst> = Vec::with_capacity(insts.len() * 2);
    let mut of_mcid: Vec<u32> = Vec::new();
    // The open mark: an element or decoration.
    let mut cur: Option<Option<u32>> = None;
    let emc = || Inst { args: vec![], op: "EMC".into(), raw: None };
    let mut path_from: Option<usize> = None;
    for (k, i) in insts.into_iter().enumerate() {
        let op = i.op.as_str();
        let shows_text = SHOW.contains(&op);
        if PATH.contains(&op) {
            if path_from.is_none() {
                if cur.take().is_some() {
                    out.push(emc());
                }
                path_from = Some(out.len());
            }
            out.push(i);
            continue;
        }
        if shows_text || PAINT.contains(&op) {
            let who = of.get(&k).copied();
            let in_artifact = layer[k];
            let start = path_from.take();
            if in_artifact {
                if cur.take().is_some() {
                    out.push(emc());
                }
                out.push(i);
                continue;
            }
            if start.is_some() || cur != Some(who) {
                if cur.take().is_some() {
                    out.push(emc());
                }
                let mark = match who {
                    Some(e) => {
                        let n = of_mcid.len();
                        of_mcid.push(e);
                        push_kid(m, e, Obj::Int(n as i64));
                        let tag = m.dict(e).and_then(|d| d.name("S")).unwrap_or(b"P").to_vec();
                        Inst { args: vec![Obj::Name(tag), Obj::Dict(Dict::new().with("MCID", n))], op: "BDC".into(), raw: None }
                    }
                    None => Inst { args: vec![name("Artifact")], op: "BMC".into(), raw: None },
                };
                out.insert(start.unwrap_or(out.len()), mark);
                cur = Some(who);
            }
            out.push(i);
            if !shows_text {
                out.push(emc());
                cur = None;
            }
            continue;
        }
        if op == "n" {
            path_from = None;
        } else if !TEXT_STATE.contains(&op) && cur.take().is_some() {
            out.push(emc());
        }
        out.push(i);
    }
    if cur.is_some() {
        out.push(emc());
    }
    cstream::set_page_content(m, page, &cstream::serialize(&out));
    let key = mk.next_key;
    mk.next_key += 1;
    mk.parent_tree.push((key, Obj::Array(of_mcid.into_iter().map(Obj::Ref).collect())));
    if let Some(d) = m.dict_mut(page) {
        d.set("StructParents", key);
        d.set("Tabs", name("S"));
    }

    // Links, fields and notes.
    let annots: Vec<u32> = m.dict(page).and_then(|d| m.rarray(d.get("Annots"))).into_iter().flatten().filter_map(|o| o.as_ref_id()).collect();
    for a in annots {
        let Some(sub) = m.dict(a).and_then(|d| d.name("Subtype")).map(|x| x.to_vec()) else { continue };
        let kind = match sub.as_slice() {
            b"Popup" => continue,
            b"Link" => "Link",
            b"Widget" => "Form",
            _ => "Annot",
        };
        let e = add_elem(m, doc, kind);
        pg(m, e);
        push_kid(m, e, Obj::Dict(Dict::new().with("Type", name("OBJR")).with("Obj", Obj::Ref(a)).with("Pg", Obj::Ref(page))));
        let key = mk.next_key;
        mk.next_key += 1;
        mk.parent_tree.push((key, Obj::Ref(e)));
        // Screen readers say these words for a link.
        let uri = m.dict(a).and_then(|d| d.get("A")).and_then(|o| m.rdict(o)).map(|x| str_of(m, x, "URI")).unwrap_or_default();
        if let Some(d) = m.dict_mut(a) {
            d.set("StructParent", key);
            if kind == "Link" && !d.contains("Contents") && !uri.is_empty() {
                d.set("Contents", text(&uri));
            }
        }
    }
    // Elements nothing came to (words only in drawings inside drawings) go.
    prune_from(m, doc, before);
    Ok(())
}

/// The elements of a table; tables in its cells go into them.
fn tag_table(m: &mut Model, s: &Scene, t: &layout::Table, parent: u32, page: u32, owner: &mut HashMap<usize, u32>) {
    let table = add_elem(m, parent, "Table");
    let spans: Vec<[usize; 2]> = t.rows.first().map(|r| r.iter().map(|c| c.span).collect()).unwrap_or_default();
    // The first row is a head when it is shaded or bold.
    let head = t.rows.first().is_some_and(|r| !r.is_empty() && (r.iter().all(|c| c.fill.is_some()) || r.iter().all(|c| c.paras.iter().flat_map(|p| &p.lines).all(|l| l.l.iter().all(|&i| s.styles[s.letters[i].style].bold))) && !spans.is_empty()));
    for (ri, r) in t.rows.iter().enumerate() {
        if r.is_empty() {
            continue;
        }
        let tr = add_elem(m, table, "TR");
        for c in r {
            let th = ri == 0 && head;
            let e = add_elem(m, tr, if th { "TH" } else { "TD" });
            if let Some(d) = m.dict_mut(e) {
                d.set("Pg", Obj::Ref(page));
            }
            let mut a = Dict::new().with("O", name("Table"));
            if th {
                a.set("Scope", name("Column"));
            }
            if c.span[0] > 1 {
                a.set("RowSpan", c.span[0]);
            }
            if c.span[1] > 1 {
                a.set("ColSpan", c.span[1]);
            }
            if a.0.len() > 1 {
                if let Some(d) = m.dict_mut(e) {
                    d.set("A", a);
                }
            }
            for q in &c.inner {
                tag_table(m, s, q, e, page, owner);
            }
            for p in &c.paras {
                for i in p.lines.iter().flat_map(|l| &l.l) {
                    owner.insert(*i, e);
                }
            }
        }
    }
}

/// The same for what stands in `doc` from the place `from` on (what this page brought).
fn prune_from(m: &mut Model, doc: u32, from: usize) {
    let new: Vec<Obj> = m.dict(doc).map(|d| kids(m, d)).unwrap_or_default().into_iter().skip(from).collect();
    let left: Vec<Obj> = new.into_iter().filter(|k| !matches!(k, Obj::Ref(r) if !prune(m, *r, 1))).collect();
    if let Some(Obj::Array(a)) = m.dict_mut(doc).and_then(|d| d.get_mut("K")) {
        a.truncate(from);
        a.extend(left);
    }
}

fn prune(m: &mut Model, id: u32, depth: u32) -> bool {
    if depth > 8 {
        return true;
    }
    let Some(d) = m.dict(id) else { return false };
    let list = kids(m, d);
    let cell = matches!(d.name("S"), Some(b"TD" | b"TH"));
    if list.is_empty() {
        return cell;
    }
    let left: Vec<Obj> = list.iter().filter(|k| !matches!(k, Obj::Ref(r) if !prune(m, *r, depth + 1))).cloned().collect();
    let any = !left.is_empty();
    if left.len() != list.len() {
        if let Some(d) = m.dict_mut(id) {
            d.set("K", Obj::Array(left));
        }
    }
    any
}

// ───────────────────────── check

/// Whether a page may be a picture only: it has one (itself or in a form), and no words are easily found.
fn may_be_scan(m: &Model, i: usize) -> bool {
    fn pictures(m: &Model, d: &Dict, depth: u32) -> bool {
        let list = d.get("Resources").and_then(|o| m.rdict(o)).and_then(|r| r.get("XObject")).and_then(|o| m.rdict(o));
        depth < 4 && list.is_some_and(|x| x.0.iter().filter_map(|x| m.rdict(&x.1)).any(|x| if x.is_type("Subtype", "Form") { pictures(m, x, depth + 1) } else { true }))
    }
    let Some(&p) = m.pages.get(i) else { return false };
    let Ok(c) = cstream::page_content(m, p) else { return true };
    let inline = c.windows(2).any(|w| w == b"BI");
    // (Resources of a page may stand higher in the tree: then the page is read.)
    if !inline && m.dict(p).is_some_and(|d| d.contains("Resources") && !pictures(m, d, 0)) {
        return false;
    }
    !cstream::walk(m, p, &cstream::parse(&c)).0.iter().any(|w| w.text.chars().any(|c| !c.is_whitespace() && c != '\u{fffd}'))
}

/// `pdf.accessScan { id, pages }`: those of the pages that are only pictures (the slow part of the check).
pub fn scans(m: &Model, pdf: &Pdf, pages: &[usize]) -> Vec<usize> {
    let cache = InterpreterCache::new();
    pages
        .iter()
        .copied()
        .filter(|&i| may_be_scan(m, i))
        .filter(|&i| {
            pdf.pages().get(i).is_some_and(|p| {
                let s = layout::scan_with(p, false, &cache);
                s.letters.iter().all(|l| l.text.trim().is_empty()) && s.pictures.iter().any(|r| (r.0[2] - r.0[0]) * (r.0[3] - r.0[1]) > s.w * s.h * 0.4)
            })
        })
        .collect()
}

/// `pdf.accessCheck { id, scans? }`: the points looked at, `[{ code, ok, count, pages }]`. `scans` is what
/// `pdf.accessScan` found, when that was asked before.
pub fn check(m: &Model, scans: Vec<usize>) -> Value {
    let mut out = Vec::new();
    let mut put = |code: &str, count: usize, pages: Vec<usize>| out.push(json!({ "code": code, "ok": count == 0, "count": count, "pages": pages.into_iter().take(200).collect::<Vec<_>>() }));
    let cat = m.catalog().cloned().unwrap_or_default();
    let tags = read_tree(m, false, MOST);
    let marked = cat.get("MarkInfo").and_then(|o| m.rdict(o)).is_some_and(|d| matches!(d.get("Marked"), Some(Obj::Bool(true))));
    put("tagged", usize::from(tags.is_null() || !marked), vec![]);
    let title = crate::meta::read(m)["title"].as_str().unwrap_or("").trim().is_empty();
    put("title", usize::from(title), vec![]);
    let shown = cat.get("ViewerPreferences").and_then(|o| m.rdict(o)).is_some_and(|d| matches!(d.get("DisplayDocTitle"), Some(Obj::Bool(true))));
    put("showTitle", usize::from(!shown), vec![]);
    put("language", usize::from(language(m).is_empty()), vec![]);
    let long = m.pages.len() > 20 && crate::outline::read(m).is_empty();
    put("bookmarks", usize::from(long), vec![]);
    // Pages that are only pictures.
    put("scanned", scans.len(), scans);
    // Walk the structure.
    #[derive(Default)]
    struct Seen {
        figures: Vec<usize>,
        tables: Vec<usize>,
        heads: Vec<(usize, usize)>,
    }
    fn has_head(v: &Value) -> bool {
        v["children"].as_array().into_iter().flatten().any(|e| e["type"] == "TH" || has_head(e))
    }
    fn walk(v: &Value, s: &mut Seen) {
        for e in v.as_array().into_iter().flatten() {
            let t = e["type"].as_str().unwrap_or("");
            let p = e["page"].as_u64().unwrap_or(0) as usize;
            if matches!(t, "Figure" | "Formula") && e["alt"].is_null() && e["actual"].is_null() {
                s.figures.push(p);
            }
            if t == "Table" && !has_head(e) {
                let first = e["children"].as_array().and_then(|c| c.first()).and_then(|r| r["children"].as_array()).and_then(|c| c.first()).and_then(|c| c["page"].as_u64());
                s.tables.push(first.map_or(p, |x| x as usize));
            }
            if let Some(h) = t.strip_prefix('H').and_then(|h| h.parse::<usize>().ok()) {
                s.heads.push((h, p));
            }
            walk(&e["children"], s);
        }
    }
    let mut seen = Seen::default();
    walk(&tags, &mut seen);
    put("alt", seen.figures.len(), seen.figures);
    put("tableHeads", seen.tables.len(), seen.tables);
    let mut last = 0;
    let mut skips = Vec::new();
    for (h, p) in &seen.heads {
        if *h > last + 1 {
            skips.push(*p);
        }
        last = *h;
    }
    put("headings", skips.len(), skips);
    // Fields and links without words; pages whose Tab key does not follow the structure.
    let at = forms::widget_pages(m);
    let dumb: Vec<usize> = forms::fields(m)
        .iter()
        .filter(|f| forms::inherited(m, f.obj, "TU").and_then(|o| o.as_str_bytes()).is_none_or(|s| s.is_empty()) && !(f.kind == "push" && f.widgets.first().is_some_and(|w| !crate::formprops::caption(m, *w).is_empty())))
        .filter_map(|f| f.widgets.first().and_then(|w| at.get(w)).copied())
        .collect();
    put("fieldNames", dumb.len(), dumb);
    let (mut links, mut order) = (Vec::new(), Vec::new());
    for (pi, &p) in m.pages.iter().enumerate() {
        let Some(d) = m.dict(p) else { continue };
        let a = m.rarray(d.get("Annots")).cloned().unwrap_or_default();
        for x in a.iter().filter_map(|o| m.rdict(o)).filter(|x| x.is_type("Subtype", "Link")) {
            if str_of(m, x, "Contents").is_empty() {
                links.push(pi);
            }
        }
        if !a.is_empty() && d.name("Tabs") != Some(b"S") {
            order.push(pi);
        }
    }
    put("links", links.len(), links);
    put("tabOrder", order.len(), order);
    // Letters without characters cannot be read aloud.
    let mut blind = Vec::new();
    for (pi, &p) in m.pages.iter().enumerate() {
        let fonts = m.dict(p).and_then(|d| d.get("Resources")).and_then(|o| m.rdict(o)).and_then(|r| r.get("Font")).and_then(|o| m.rdict(o));
        let bad = fonts.is_some_and(|f| {
            f.0.iter().filter_map(|x| m.rdict(&x.1)).any(|f| {
                !f.contains("ToUnicode")
                    && match f.name("Subtype") {
                        Some(b"Type0") => matches!(f.get("Encoding").map(|o| m.resolve(o)), Some(Obj::Name(n)) if n.starts_with(b"Identity")),
                        Some(b"Type3") => true,
                        _ => false,
                    }
            })
        });
        if bad {
            blind.push(pi);
        }
    }
    put("characters", blind.len(), blind);
    json!(out)
}

/// `fixAccess { lang, title? }`: everything that needs no judgement.
pub fn fix(m: &mut Model, v: &Value) -> Result<(), String> {
    // (With `job` the model was tagged before: see `job_take`.)
    if v.get("job").is_none() && (read_tree(m, false, 1).is_null() || v.get("retag").and_then(|x| x.as_bool()).unwrap_or(false)) {
        auto(m, v)?;
    }
    set_language(m, v);
    if crate::meta::read(m)["title"].as_str().unwrap_or("").trim().is_empty() {
        if let Some(t) = v.get("title").and_then(|x| x.as_str()).filter(|t| !t.trim().is_empty()) {
            crate::meta::set(m, &json!({ "title": t }));
        }
    }
    set_document(m, &json!({ "showTitle": true }));
    for p in m.pages.clone() {
        if let Some(d) = m.dict_mut(p).filter(|d| d.contains("Annots")) {
            d.set("Tabs", name("S"));
        }
        let links: Vec<u32> = m.dict(p).and_then(|d| m.rarray(d.get("Annots"))).into_iter().flatten().filter_map(|o| o.as_ref_id()).collect();
        for a in links {
            let Some(d) = m.dict(a).filter(|d| d.is_type("Subtype", "Link") && str_of(m, d, "Contents").is_empty()) else { continue };
            let act = d.get("A").and_then(|o| m.rdict(o));
            let t = match act.map(|x| str_of(m, x, "URI")).filter(|u| !u.is_empty()) {
                Some(u) => u,
                None => match d.get("Dest").or_else(|| act.and_then(|x| x.get("D"))).and_then(|o| crate::annot::dest_page(m, o)) {
                    Some(p) => format!("{}", p + 1),
                    None => continue,
                },
            };
            if let Some(d) = m.dict_mut(a) {
                d.set("Contents", text(&t));
            }
        }
    }
    // A field without words for it is called by its name.
    for f in forms::fields(m) {
        if forms::inherited(m, f.obj, "TU").and_then(|o| o.as_str_bytes()).is_none_or(|s| s.is_empty()) {
            if let Some(d) = m.dict_mut(f.obj) {
                d.set("TU", text(&f.name));
            }
        }
    }
    Ok(())
}
