//! The tag tree by hand: tags added, taken away and moved (the reading order is the order of the tree), content
//! of a page tagged by drawing a box around it, where each tag's content lies on a page, and the cells of a
//! table (header or data, what a header heads, how many rows and columns a cell spans).

use crate::cstream::{self, mul, Inst, Mat};
use crate::geom::View;
use crate::obj::{name, Dict, Model, Obj};
use crate::text::r2;
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, HashSet};

fn struct_root(m: &Model) -> Option<u32> {
    m.catalog()?.get("StructTreeRoot")?.as_ref_id().filter(|&r| m.dict(r).is_some())
}

fn is_elem(m: &Model, id: u32) -> bool {
    m.dict(id).is_some_and(|d| d.contains("S"))
}

fn kids_of(m: &Model, id: u32) -> Vec<Obj> {
    match m.dict(id).and_then(|d| d.get("K")).map(|o| (o, m.resolve(o))) {
        Some((_, Obj::Array(a))) => a.clone(),
        Some((o, _)) => vec![o.clone()],
        None => Vec::new(),
    }
}

fn set_kids(m: &mut Model, id: u32, kids: Vec<Obj>) {
    if let Some(d) = m.dict_mut(id) {
        d.set("K", Obj::Array(kids));
    }
}

fn parent_of(m: &Model, id: u32) -> Option<u32> {
    m.dict(id)?.get("P")?.as_ref_id()
}

/// The tree's root, made when the document has none (with a Document element under it).
fn ensure_root(m: &mut Model) -> u32 {
    if let Some(r) = struct_root(m) {
        return r;
    }
    let root = m.add(Dict::new().with("Type", name("StructTreeRoot")).with("K", Obj::Array(vec![])));
    let tree = m.add(Dict::new().with("Nums", Obj::Array(vec![])));
    if let Some(d) = m.dict_mut(root) {
        d.set("ParentTree", Obj::Ref(tree));
        d.set("ParentTreeNextKey", 0);
    }
    let doc = m.add(Dict::new().with("Type", name("StructElem")).with("S", name("Document")).with("P", Obj::Ref(root)).with("K", Obj::Array(vec![])));
    set_kids(m, root, vec![Obj::Ref(doc)]);
    let cat = m.root;
    if let Some(c) = m.dict_mut(cat) {
        c.set("StructTreeRoot", Obj::Ref(root));
        c.set("MarkInfo", Dict::new().with("Marked", true));
    }
    root
}

/// The element new tags go under when none is named: the first element under the root.
fn default_parent(m: &mut Model) -> u32 {
    let root = ensure_root(m);
    kids_of(m, root).iter().filter_map(|k| k.as_ref_id()).find(|k| is_elem(m, *k)).unwrap_or(root)
}

fn type_arg(v: &Value, def: &str) -> Result<String, String> {
    let t = v.get("type").and_then(|x| x.as_str()).unwrap_or(def);
    if t.is_empty() || !t.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err(format!("{t} is not a tag"));
    }
    Ok(t.to_string())
}

fn id_arg(v: &Value, k: &str) -> Option<u32> {
    v.get(k).and_then(|x| x.as_u64()).map(|x| x as u32)
}

/// Puts `kid` among the kids of `parent` at `index` (at the end when missing).
fn insert_kid(m: &mut Model, parent: u32, kid: Obj, index: Option<usize>) {
    let mut kids = kids_of(m, parent);
    // Only elements count when telling a place; content pieces stay where they are.
    let at = match index {
        Some(i) => {
            let mut seen = 0;
            let mut pos = kids.len();
            for (k, o) in kids.iter().enumerate() {
                if o.as_ref_id().is_some_and(|r| is_elem(m, r)) {
                    if seen == i {
                        pos = k;
                        break;
                    }
                    seen += 1;
                }
            }
            pos
        }
        None => kids.len(),
    };
    kids.insert(at.min(kids.len()), kid);
    set_kids(m, parent, kids);
}

/// `addTag { parent?, type, index?, title? }`: a new, empty tag. The notes give its number (`tag`).
pub fn add_tag(m: &mut Model, v: &Value) -> Result<(), String> {
    let t = type_arg(v, "P")?;
    let parent = match id_arg(v, "parent") {
        Some(p) if is_elem(m, p) || Some(p) == struct_root(m) => p,
        Some(_) => return Err("there is no such tag".into()),
        None => default_parent(m),
    };
    let mut d = Dict::new().with("Type", name("StructElem")).with("S", name(&t)).with("P", Obj::Ref(parent)).with("K", Obj::Array(vec![]));
    if let Some(s) = v.get("title").and_then(|x| x.as_str()).filter(|s| !s.is_empty()) {
        d.set("T", crate::obj::text(s));
    }
    let id = m.add(d);
    insert_kid(m, parent, Obj::Ref(id), v.get("index").and_then(|x| x.as_u64()).map(|x| x as usize));
    m.notes.push(json!({ "op": "addTag", "tag": id }));
    Ok(())
}

/// `removeTag { tag, keepContent?: true }`: the tag goes; what it held goes up to its parent in its place (or,
/// with `keepContent: false`, the content stays on the page but is no longer tagged).
pub fn remove_tag(m: &mut Model, v: &Value) -> Result<(), String> {
    let id = id_arg(v, "tag").filter(|id| is_elem(m, *id)).ok_or("there is no such tag")?;
    let parent = parent_of(m, id).ok_or("the tag has no parent")?;
    let keep = v.get("keepContent").and_then(|x| x.as_bool()).unwrap_or(true);
    let inner = kids_of(m, id);
    let mut kids = kids_of(m, parent);
    let at = kids.iter().position(|k| k.as_ref_id() == Some(id)).ok_or("the tag is not under its parent")?;
    kids.remove(at);
    if keep {
        // Pieces of content of a page keep their page when they move up.
        let page = m.dict(id).and_then(|d| d.get("Pg")).cloned();
        let parent_page = m.dict(parent).and_then(|d| d.get("Pg")).cloned();
        for (k, o) in inner.into_iter().enumerate() {
            let o = match (&o, &page) {
                (Obj::Int(n), Some(pg)) if parent_page.as_ref() != Some(pg) => Obj::Dict(Dict::new().with("Type", name("MCR")).with("Pg", pg.clone()).with("MCID", *n)),
                _ => o,
            };
            if let Some(r) = o.as_ref_id().filter(|r| is_elem(m, *r)) {
                if let Some(d) = m.dict_mut(r) {
                    d.set("P", Obj::Ref(parent));
                }
            }
            kids.insert(at + k, o);
        }
        // Who owns the pieces now.
        reown(m, id, parent);
    } else {
        reown(m, id, 0);
    }
    set_kids(m, parent, kids);
    m.objs.remove(&id);
    Ok(())
}

/// `moveTag { tag, parent?, index }`: the tag goes elsewhere in the tree (under `parent` (0: the root), or its own parent, at
/// `index` among the tags there). This is how the reading order changes.
pub fn move_tag(m: &mut Model, v: &Value) -> Result<(), String> {
    let id = id_arg(v, "tag").filter(|id| is_elem(m, *id)).ok_or("there is no such tag")?;
    let old = parent_of(m, id).ok_or("the tag has no parent")?;
    let root = struct_root(m);
    // Parent 0: the root of the tree.
    let new = match id_arg(v, "parent") {
        Some(0) => root.ok_or("the document has no tags")?,
        Some(p) => p,
        None => old,
    };
    if !(is_elem(m, new) || Some(new) == root) {
        return Err("there is no such parent".into());
    }
    // Never under itself.
    let mut at = Some(new);
    let mut steps = 0;
    while let Some(a) = at {
        if a == id {
            return Err("a tag cannot go under itself".into());
        }
        steps += 1;
        if steps > 200 {
            break;
        }
        at = parent_of(m, a);
    }
    let mut kids = kids_of(m, old);
    kids.retain(|k| k.as_ref_id() != Some(id));
    set_kids(m, old, kids);
    insert_kid(m, new, Obj::Ref(id), v.get("index").and_then(|x| x.as_u64()).map(|x| x as usize));
    if let Some(d) = m.dict_mut(id) {
        d.set("P", Obj::Ref(new));
    }
    Ok(())
}

// ───────────────────────── where content lies

/// The parent tree as one list of numbers and values.
fn parent_tree(m: &Model) -> BTreeMap<i64, Obj> {
    let mut out = BTreeMap::new();
    let Some(root) = struct_root(m) else { return out };
    fn walk(m: &Model, o: &Obj, out: &mut BTreeMap<i64, Obj>, depth: u32) {
        let Some(d) = m.rdict(o) else { return };
        if depth > 20 {
            return;
        }
        if let Some(a) = m.rarray(d.get("Nums")) {
            for pair in a.chunks(2) {
                if let (Some(k), Some(v)) = (pair[0].as_f64(), pair.get(1)) {
                    out.insert(k as i64, v.clone());
                }
            }
        }
        for k in m.rarray(d.get("Kids")).into_iter().flatten() {
            walk(m, k, out, depth + 1);
        }
    }
    if let Some(t) = m.dict(root).and_then(|d| d.get("ParentTree")) {
        walk(m, t, &mut out, 0);
    }
    out
}

fn set_parent_tree(m: &mut Model, tree: BTreeMap<i64, Obj>) {
    let Some(root) = struct_root(m) else { return };
    let next = tree.keys().next_back().map_or(0, |k| k + 1);
    let nums: Vec<Obj> = tree.into_iter().flat_map(|(k, v)| [Obj::Int(k), v]).collect();
    let id = m.add(Dict::new().with("Nums", Obj::Array(nums)));
    if let Some(d) = m.dict_mut(root) {
        let was = d.get("ParentTreeNextKey").and_then(|x| x.as_f64()).unwrap_or(0.0) as i64;
        d.set("ParentTree", Obj::Ref(id));
        d.set("ParentTreeNextKey", next.max(was));
    }
}

/// The elements that hold each piece of content of a page (by MCID).
fn page_owners(m: &Model, tree: &BTreeMap<i64, Obj>, page: u32) -> (Option<i64>, Vec<Obj>) {
    let key = m.dict(page).and_then(|d| d.get("StructParents")).and_then(|x| m.resolve(x).as_f64()).map(|x| x as i64);
    let list = key.and_then(|k| tree.get(&k)).and_then(|o| m.resolve(o).as_array()).cloned().unwrap_or_default();
    (key, list)
}

/// Content pieces that belonged to `from` now belong to `to` (0: to no one) in every page's list.
fn reown(m: &mut Model, from: u32, to: u32) {
    let mut tree = parent_tree(m);
    let mut changed = false;
    for v in tree.values_mut() {
        let Some(a) = m.resolve(v).as_array().cloned() else { continue };
        let b: Vec<Obj> = a.iter().map(|o| if o.as_ref_id() == Some(from) { if to == 0 { Obj::Null } else { Obj::Ref(to) } } else { o.clone() }).collect();
        if b != a {
            *v = Obj::Array(b);
            changed = true;
        }
    }
    if changed {
        set_parent_tree(m, tree);
    }
}

/// Something the page draws, where it lies (user space), and the marked piece it is in.
struct Piece {
    /// Instructions it takes, from–to.
    from: usize,
    to: usize,
    rect: [f64; 4],
    mcid: Option<i64>,
}

fn bounds(points: &[(f64, f64)]) -> [f64; 4] {
    let mut r = [f64::MAX, f64::MAX, f64::MIN, f64::MIN];
    for (x, y) in points {
        r = [r[0].min(*x), r[1].min(*y), r[2].max(*x), r[3].max(*y)];
    }
    r
}

fn apply(t: Mat, x: f64, y: f64) -> (f64, f64) {
    (t[0] * x + t[2] * y + t[4], t[1] * x + t[3] * y + t[5])
}

fn mcid_of(m: &Model, page: u32, i: &Inst) -> Option<i64> {
    let d = match i.args.get(1)? {
        Obj::Dict(d) => d.clone(),
        Obj::Name(n) => m.dict(page)?.get("Resources").and_then(|o| m.rdict(o))?.get("Properties").and_then(|o| m.rdict(o))?.0.iter().find(|x| x.0 == *n).and_then(|x| m.rdict(&x.1))?.clone(),
        _ => return None,
    };
    d.get("MCID").and_then(|x| x.as_f64()).map(|x| x as i64)
}

/// What the page draws: text, pictures and paths, each with its box and the marked piece it is in.
fn pieces(m: &Model, page: u32, insts: &[Inst]) -> Vec<Piece> {
    let (shows, _) = cstream::walk_with(m, page, insts, &mut Default::default());
    let shows: HashMap<usize, &cstream::Show> = shows.iter().map(|s| (s.index, s)).collect();
    let mut out = Vec::new();
    let mut ctm: Vec<Mat> = vec![[1.0, 0.0, 0.0, 1.0, 0.0, 0.0]];
    let mut marks: Vec<Option<i64>> = Vec::new();
    let mut path: Vec<(f64, f64)> = Vec::new();
    let mut path_from = None;
    let mut in_text = false;
    for (k, i) in insts.iter().enumerate() {
        let top = *ctm.last().expect("ctm");
        let here = marks.iter().rev().flatten().next().copied();
        let nums: Vec<f64> = i.args.iter().filter_map(|a| a.as_f64()).collect();
        match i.op.as_str() {
            "q" => ctm.push(top),
            "Q" => {
                if ctm.len() > 1 {
                    ctm.pop();
                }
            }
            "cm" if nums.len() == 6 => {
                let t = [nums[0], nums[1], nums[2], nums[3], nums[4], nums[5]];
                *ctm.last_mut().expect("ctm") = mul(t, top);
            }
            "BT" => in_text = true,
            "ET" => in_text = false,
            "BMC" => marks.push(None),
            "BDC" => marks.push(mcid_of(m, page, i)),
            "EMC" => {
                marks.pop();
            }
            "Do" | "BI" | "sh" => {
                let unit = [(0.0, 0.0), (1.0, 0.0), (0.0, 1.0), (1.0, 1.0)].map(|(x, y)| apply(top, x, y));
                out.push(Piece { from: k, to: k, rect: bounds(&unit), mcid: here });
            }
            "m" | "l" | "c" | "v" | "y" | "re" if !in_text => {
                path_from.get_or_insert(k);
                let pts: Vec<(f64, f64)> = if i.op == "re" && nums.len() == 4 {
                    vec![(nums[0], nums[1]), (nums[0] + nums[2], nums[1] + nums[3])]
                } else {
                    nums.chunks(2).filter(|c| c.len() == 2).map(|c| (c[0], c[1])).collect()
                };
                path.extend(pts.into_iter().map(|(x, y)| apply(top, x, y)));
            }
            "S" | "s" | "f" | "F" | "f*" | "B" | "B*" | "b" | "b*" | "n" => {
                if let Some(from) = path_from.take() {
                    if i.op != "n" && !path.is_empty() {
                        out.push(Piece { from, to: k, rect: bounds(&path), mcid: here });
                    }
                }
                path.clear();
            }
            _ => {}
        }
        if let Some(s) = shows.get(&k) {
            let w = s.text.chars().count() as f64 * 0.5 * s.size;
            let t = s.matrix;
            // Text space: the size is not in the matrix.
            let pts = [(0.0, -0.2 * s.size), (w, -0.2 * s.size), (0.0, 0.8 * s.size), (w, 0.8 * s.size)].map(|(x, y)| apply(t, x, y));
            out.push(Piece { from: k, to: k, rect: bounds(&pts), mcid: here });
        }
    }
    out
}

fn overlaps(a: [f64; 4], b: [f64; 4]) -> bool {
    // Mostly inside: the centre of `a` lies in `b`.
    let (cx, cy) = ((a[0] + a[2]) / 2.0, (a[1] + a[3]) / 2.0);
    cx >= b[0] && cx <= b[2] && cy >= b[1] && cy <= b[3]
}

/// `tagContent { page, rect, type?: "P", parent?, index? }`: what the page draws inside the box (view space)
/// becomes the content of a new tag; content that was tagged before leaves its old tag. The notes give the
/// new tag's number (`tag`) and how many pieces it holds.
pub fn tag_content(m: &mut Model, v: &Value) -> Result<(), String> {
    let pi = v.get("page").and_then(|x| x.as_u64()).ok_or("tagContent.page missing")? as usize;
    let page = *m.pages.get(pi).ok_or("page out of range")?;
    let r: Vec<f64> = v.get("rect").and_then(|x| x.as_array()).map(|a| a.iter().filter_map(|x| x.as_f64()).collect()).unwrap_or_default();
    if r.len() != 4 {
        return Err("tagContent.rect must be [x, y, w, h]".into());
    }
    let user = View::of(m, page).rect_to_user([r[0], r[1], r[2], r[3]]);
    let t = type_arg(v, "P")?;
    let artifact = t == "Artifact";
    let data = cstream::page_content(m, page)?;
    let insts = cstream::parse(&data);
    let found: Vec<Piece> = pieces(m, page, &insts).into_iter().filter(|p| overlaps(p.rect, user)).collect();
    if found.is_empty() {
        return Err("there is nothing inside the box".into());
    }
    let parent = if artifact {
        0
    } else {
        match id_arg(v, "parent") {
            Some(p) if is_elem(m, p) || Some(p) == struct_root(m) => p,
            Some(_) => return Err("there is no such tag".into()),
            None => default_parent(m),
        }
    };
    let mut tree = if artifact { BTreeMap::new() } else { parent_tree(m) };
    let (key, mut owners) = page_owners(m, &tree, page);
    // Marked pieces already there: taken over whole. The rest is wrapped in new marked pieces.
    let taken: Vec<i64> = {
        let mut seen = HashSet::new();
        found.iter().filter_map(|p| p.mcid).filter(|n| seen.insert(*n)).collect()
    };
    let loose: Vec<&Piece> = found.iter().filter(|p| p.mcid.is_none()).collect();
    let mut next = owners.len().max(
        insts.iter().filter(|i| i.op == "BDC").filter_map(|i| mcid_of(m, page, i)).max().map_or(0, |n| n as usize + 1),
    ) as i64;
    let mut open: HashMap<usize, String> = HashMap::new();
    let mut close: HashSet<usize> = HashSet::new();
    let mut fresh = Vec::new();
    for p in &loose {
        let tag = if artifact { "/Artifact BMC".to_string() } else {
            let s = format!("/{t} <</MCID {next}>> BDC");
            fresh.push(next);
            next += 1;
            s
        };
        open.insert(p.from, tag);
        close.insert(p.to);
    }
    let mut out = Vec::with_capacity(insts.len() + 2 * loose.len());
    for (k, i) in insts.into_iter().enumerate() {
        if let Some(s) = open.get(&k) {
            out.extend(cstream::parse(s.as_bytes()));
        }
        out.push(i);
        if close.contains(&k) {
            out.push(Inst { args: vec![], op: "EMC".into(), raw: None });
        }
    }
    cstream::set_page_content(m, page, &cstream::serialize(&out));
    if artifact {
        // Tagged pieces stay as they are; only loose drawing becomes decoration.
        m.notes.push(json!({ "op": "tagContent", "pieces": loose.len() }));
        return Ok(());
    }
    let id = m.add(
        Dict::new()
            .with("Type", name("StructElem"))
            .with("S", name(&t))
            .with("P", Obj::Ref(parent))
            .with("Pg", Obj::Ref(page))
            .with("K", Obj::Array(taken.iter().chain(fresh.iter()).map(|n| Obj::Int(*n)).collect())),
    );
    insert_kid(m, parent, Obj::Ref(id), v.get("index").and_then(|x| x.as_u64()).map(|x| x as usize));
    // Old owners give the taken pieces up.
    for n in &taken {
        if let Some(old) = owners.get(*n as usize).and_then(|o| o.as_ref_id()) {
            let pg = m.dict(old).and_then(|d| d.get("Pg")).and_then(|o| o.as_ref_id());
            let kids: Vec<Obj> = kids_of(m, old)
                .into_iter()
                .filter(|k| match k {
                    Obj::Int(x) => !(*x == *n && pg.is_none_or(|p| p == page)),
                    o => !m.rdict(o).is_some_and(|d| d.is_type("Type", "MCR") && d.get("MCID").and_then(|x| x.as_f64()) == Some(*n as f64) && d.get("Pg").and_then(|x| x.as_ref_id()).or(pg) == Some(page)),
                })
                .collect();
            set_kids(m, old, kids);
        }
    }
    for n in taken.iter().chain(fresh.iter()) {
        let n = *n as usize;
        if owners.len() <= n {
            owners.resize(n + 1, Obj::Null);
        }
        owners[n] = Obj::Ref(id);
    }
    let key = match key {
        Some(k) => k,
        None => {
            let k = tree.keys().next_back().map_or(0, |k| k + 1).max(m.dict(struct_root(m).unwrap_or(0)).and_then(|d| d.get("ParentTreeNextKey")).and_then(|x| x.as_f64()).unwrap_or(0.0) as i64);
            if let Some(d) = m.dict_mut(page) {
                d.set("StructParents", k);
                d.set("Tabs", name("S"));
            }
            k
        }
    };
    tree.insert(key, Obj::Array(owners));
    set_parent_tree(m, tree);
    m.notes.push(json!({ "op": "tagContent", "tag": id, "pieces": taken.len() + fresh.len() }));
    Ok(())
}

/// `pdf.tagBoxes { id, page }`: where each tag's content lies on the page, in reading order:
/// `[{ tag, type, order, rect }]` (view space; `order` counts from 1). Content not tagged is listed with `tag: null`.
pub fn tag_boxes(m: &Model, pi: usize) -> Result<Value, String> {
    let page = *m.pages.get(pi).ok_or("page out of range")?;
    let view = View::of(m, page);
    let data = cstream::page_content(m, page)?;
    let insts = cstream::parse(&data);
    let ps = pieces(m, page, &insts);
    let tree = parent_tree(m);
    let (_, owners) = page_owners(m, &tree, page);
    // Reading order: the order of the tree.
    let mut order: HashMap<u32, usize> = HashMap::new();
    if let Some(root) = struct_root(m) {
        let mut stack: Vec<u32> = kids_of(m, root).iter().rev().filter_map(|k| k.as_ref_id()).collect();
        let mut seen = HashSet::new();
        while let Some(id) = stack.pop() {
            if !seen.insert(id) || seen.len() > 200_000 {
                continue;
            }
            order.insert(id, order.len());
            stack.extend(kids_of(m, id).iter().rev().filter_map(|k| k.as_ref_id()).filter(|k| is_elem(m, *k)));
        }
    }
    let mut boxes: HashMap<Option<u32>, [f64; 4]> = HashMap::new();
    for p in &ps {
        let owner = p.mcid.and_then(|n| owners.get(n as usize)).and_then(|o| o.as_ref_id());
        let b = boxes.entry(owner).or_insert([f64::MAX, f64::MAX, f64::MIN, f64::MIN]);
        *b = [b[0].min(p.rect[0]), b[1].min(p.rect[1]), b[2].max(p.rect[2]), b[3].max(p.rect[3])];
    }
    let mut list: Vec<(Option<u32>, [f64; 4])> = boxes.into_iter().collect();
    list.sort_by_key(|(t, _)| t.and_then(|t| order.get(&t).copied()).unwrap_or(usize::MAX));
    let out: Vec<Value> = list
        .into_iter()
        .enumerate()
        .map(|(k, (t, r))| {
            let ty = t.and_then(|t| m.dict(t)).and_then(|d| d.name("S")).map(|s| String::from_utf8_lossy(s).into_owned());
            json!({ "tag": t, "type": ty, "order": if t.is_some() { json!(k + 1) } else { Value::Null }, "rect": view.rect_to_view(r).map(r2) })
        })
        .collect();
    Ok(json!(out))
}

// ───────────────────────── tables

fn attr_of(m: &Model, id: u32, key: &str) -> Option<Obj> {
    let d = m.dict(id)?;
    let list: Vec<Obj> = match d.get("A").map(|o| m.resolve(o)) {
        Some(Obj::Array(a)) => a.clone(),
        Some(o) => vec![o.clone()],
        None => vec![],
    };
    list.iter().filter_map(|a| m.rdict(a)).find(|a| a.name("O") == Some(b"Table") && a.contains(key)).and_then(|a| a.get(key)).map(|o| m.resolve(o).clone())
}

/// `pdf.tagTable { id, tag }`: a table's rows and cells: `{ rows: [{ tag, cells: [{ tag, type, scope, rowSpan,
/// colSpan, text }] }] }` (rows inside THead, TBody and TFoot are read too).
pub fn tag_table(m: &Model, id: u32) -> Result<Value, String> {
    if !m.dict(id).is_some_and(|d| d.name("S") == Some(b"Table")) {
        return Err("the tag is not a table".into());
    }
    let words = text_of_tags(m);
    let mut rows = Vec::new();
    let mut queue: Vec<u32> = kids_of(m, id).iter().filter_map(|k| k.as_ref_id()).collect();
    queue.reverse();
    while let Some(r) = queue.pop() {
        let Some(d) = m.dict(r) else { continue };
        match d.name("S") {
            Some(b"THead" | b"TBody" | b"TFoot") => {
                let mut inner: Vec<u32> = kids_of(m, r).iter().filter_map(|k| k.as_ref_id()).collect();
                inner.reverse();
                queue.extend(inner);
            }
            Some(b"TR") => {
                let cells: Vec<Value> = kids_of(m, r)
                    .iter()
                    .filter_map(|k| k.as_ref_id())
                    .filter(|c| matches!(m.dict(*c).and_then(|d| d.name("S")), Some(b"TH" | b"TD")))
                    .map(|c| {
                        let ty = m.dict(c).and_then(|d| d.name("S")).map(|s| String::from_utf8_lossy(s).into_owned());
                        let scope = attr_of(m, c, "Scope").and_then(|o| match o { Obj::Name(n) => Some(String::from_utf8_lossy(&n).into_owned()), _ => None });
                        json!({
                            "tag": c, "type": ty, "scope": scope,
                            "rowSpan": attr_of(m, c, "RowSpan").and_then(|o| o.as_f64()).unwrap_or(1.0),
                            "colSpan": attr_of(m, c, "ColSpan").and_then(|o| o.as_f64()).unwrap_or(1.0),
                            "text": words.get(&c).cloned().unwrap_or_default(),
                        })
                    })
                    .collect();
                rows.push(json!({ "tag": r, "cells": cells }));
            }
            _ => {}
        }
    }
    Ok(json!({ "rows": rows }))
}

/// The words of every tag, as `pdf.tags` reads them.
fn text_of_tags(m: &Model) -> HashMap<u32, String> {
    let mut out = HashMap::new();
    fn walk(v: &Value, out: &mut HashMap<u32, String>) {
        for e in v.as_array().into_iter().flatten() {
            if let (Some(id), Some(t)) = (e["id"].as_u64(), e["text"].as_str()) {
                out.insert(id as u32, t.to_string());
            }
            walk(&e["children"], out);
        }
    }
    walk(&crate::access::read(m, Some(20_000)), &mut out);
    out
}

/// `setCell { tag, type?: "TH" | "TD", scope?: "Row" | "Column" | "Both" | "", rowSpan?, colSpan? }`: a table
/// cell as a header or data cell, what a header cell heads, and how many rows and columns it spans.
pub fn set_cell(m: &mut Model, v: &Value) -> Result<(), String> {
    let id = id_arg(v, "tag").filter(|id| matches!(m.dict(*id).and_then(|d| d.name("S")), Some(b"TH" | b"TD"))).ok_or("the tag is not a table cell")?;
    let mut attrs = match m.dict(id).and_then(|d| d.get("A")).map(|o| m.resolve(o).clone()) {
        Some(Obj::Array(a)) => a,
        Some(o) => vec![o],
        None => vec![],
    };
    let at = attrs.iter().position(|a| m.rdict(a).is_some_and(|d| d.name("O") == Some(b"Table")));
    let mut table = at.and_then(|k| m.rdict(&attrs[k]).cloned()).unwrap_or_else(|| Dict::new().with("O", name("Table")));
    if let Some(s) = v.get("scope").and_then(|x| x.as_str()) {
        match s {
            "" => {
                table.remove("Scope");
            }
            "Row" | "Column" | "Both" => table.set("Scope", name(s)),
            _ => return Err(format!("{s} is not a scope")),
        }
    }
    for (k, key) in [("rowSpan", "RowSpan"), ("colSpan", "ColSpan")] {
        if let Some(n) = v.get(k).and_then(|x| x.as_u64()) {
            if n <= 1 {
                table.remove(key);
            } else {
                table.set(key, n.min(1000) as i64);
            }
        }
    }
    match at {
        Some(k) => attrs[k] = Obj::Dict(table),
        None => attrs.push(Obj::Dict(table)),
    }
    let d = m.dict_mut(id).expect("cell");
    if let Some(t) = v.get("type").and_then(|x| x.as_str()) {
        if !matches!(t, "TH" | "TD") {
            return Err(format!("{t} is not a cell"));
        }
        d.set("S", name(t));
    }
    d.set("A", Obj::Array(attrs));
    Ok(())
}

pub fn call(method: &str, args: &Value) -> Option<Result<Value, String>> {
    use crate::api::with_doc;
    Some(match method {
        "pdf.tagBoxes" => with_doc(args, |_, d| tag_boxes(&d.model, args.get("page").and_then(|x| x.as_u64()).ok_or("page missing")? as usize)),
        "pdf.tagTable" => with_doc(args, |_, d| tag_table(&d.model, args.get("tag").and_then(|x| x.as_u64()).ok_or("tag missing")? as u32)),
        _ => return None,
    })
}

pub fn op(m: &mut Model, kind: &str, v: &Value) -> Option<Result<(), String>> {
    Some(match kind {
        "addTag" => add_tag(m, v),
        "removeTag" => remove_tag(m, v),
        "moveTag" => move_tag(m, v),
        "tagContent" => tag_content(m, v),
        "setCell" => set_cell(m, v),
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::obj::nums;

    fn page_with(content: &[u8]) -> Model {
        let mut m = crate::edit::empty_model();
        let font = m.add(Dict::new().with("Type", name("Font")).with("Subtype", name("Type1")).with("BaseFont", name("Helvetica")));
        let c = m.add(crate::obj::flate_stream(Dict::new(), content));
        let res = Dict::new().with("Font", Dict::new().with("F1", Obj::Ref(font)));
        let p = m.add(Dict::new().with("Type", name("Page")).with("MediaBox", nums(&[0.0, 0.0, 300.0, 300.0])).with("Contents", Obj::Ref(c)).with("Resources", res));
        m.pages.push(p);
        m.sync_pages();
        m
    }

    fn tree(m: &Model) -> Value {
        crate::access::read(m, None)
    }

    #[test]
    fn content_in_a_box_becomes_a_tag_and_moves() {
        let mut m = page_with(b"BT /F1 12 Tf 20 260 Td (Title) Tj ET BT /F1 10 Tf 20 100 Td (Body text) Tj ET");
        tag_content(&mut m, &json!({ "page": 0, "rect": [10, 30, 200, 30], "type": "H1" })).unwrap();
        let h1 = m.notes.last().unwrap()["tag"].as_u64().unwrap();
        tag_content(&mut m, &json!({ "page": 0, "rect": [10, 180, 200, 40], "type": "P" })).unwrap();
        let p = m.notes.last().unwrap()["tag"].as_u64().unwrap();
        let t = tree(&m);
        let doc = &t[0];
        assert_eq!(doc["children"][0]["type"], json!("H1"));
        assert_eq!(doc["children"][0]["text"], json!("Title"));
        assert_eq!(doc["children"][1]["text"], json!("Body text"));
        // Reading order: the paragraph first.
        move_tag(&mut m, &json!({ "tag": p, "index": 0 })).unwrap();
        let t = tree(&m);
        assert_eq!(t[0]["children"][0]["id"], json!(p));
        let boxes = tag_boxes(&m, 0).unwrap();
        assert_eq!(boxes[0]["tag"], json!(p));
        assert_eq!(boxes[0]["order"], json!(1));
        assert!(boxes[1]["rect"][1].as_f64().unwrap() < 60.0);
        // Tagging the title again takes it over from the heading.
        tag_content(&mut m, &json!({ "page": 0, "rect": [10, 30, 200, 30], "type": "P" })).unwrap();
        let t = tree(&m);
        let h = t[0]["children"].as_array().unwrap().iter().find(|e| e["id"] == json!(h1)).unwrap().clone();
        assert!(h.get("text").is_none(), "{h}");
        remove_tag(&mut m, &json!({ "tag": h1 })).unwrap();
        assert_eq!(tree(&m)[0]["children"].as_array().unwrap().len(), 2);
    }

    #[test]
    fn tags_are_added_and_cells_set() {
        let mut m = page_with(b"");
        add_tag(&mut m, &json!({ "type": "Table" })).unwrap();
        let table = m.notes.last().unwrap()["tag"].as_u64().unwrap();
        add_tag(&mut m, &json!({ "type": "TR", "parent": table })).unwrap();
        let tr = m.notes.last().unwrap()["tag"].as_u64().unwrap();
        add_tag(&mut m, &json!({ "type": "TD", "parent": tr })).unwrap();
        let td = m.notes.last().unwrap()["tag"].as_u64().unwrap();
        set_cell(&mut m, &json!({ "tag": td, "type": "TH", "scope": "Column", "colSpan": 2 })).unwrap();
        let t = tag_table(&m, table as u32).unwrap();
        let cell = &t["rows"][0]["cells"][0];
        assert_eq!(cell["type"], json!("TH"));
        assert_eq!(cell["scope"], json!("Column"));
        assert_eq!(cell["colSpan"], json!(2.0));
        assert!(move_tag(&mut m, &json!({ "tag": table, "parent": td })).is_err());
        assert!(set_cell(&mut m, &json!({ "tag": table })).is_err());
    }
}
