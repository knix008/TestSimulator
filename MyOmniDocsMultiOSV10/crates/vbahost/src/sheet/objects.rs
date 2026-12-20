//! Several drawn objects at once, groups, pictures from files, and copying objects and pictures.

use super::charts::{Thing, PT};
use super::*;
use sheetcore::shapes::{image_el, Shape};
use slidecore::model::{El, MediaInfo};

/// Between the ids of several shapes.
pub(super) const JOIN: &str = "\u{1}";

/// What was copied, beside cells.
pub(super) enum Held {
    /// The operations that make the objects again, with their places (pixels).
    Objects(Vec<(Json, f64, f64)>),
    /// A picture and its size in pixels.
    Picture(String, f64, f64),
}

impl SheetHost {
    pub(super) fn drawn_id(&self, list: &[(String, String)], v: &Value) -> Run<String> {
        match which(v)? {
            Which::At(i) => list.get(i),
            Which::Name(n) => list.iter().find(|x| x.1.to_lowercase() == n),
        }
        .map(|x| x.0.clone())
        .ok_or_else(|| RtError::say(-2147024809, "There is no shape with this name.", "이 이름의 도형이 없습니다."))
    }

    /// A member of several shapes.
    pub(super) fn many_call(&mut self, uid: u32, ids: &str, part: &Part, name: &str, a: Args) -> Run<Outcome> {
        let list: Vec<String> = ids.split(JOIN).map(String::from).collect();
        if *part == Part::Shape {
            match name {
                "count" => return long(list.len() as i64),
                "item" | "" if !a.is_empty() => {
                    let si = self.si(uid)?;
                    let named: Vec<(String, String)> = self.drawn(si).into_iter().filter(|x| list.contains(&x.0)).collect();
                    let v = self.plain(a.need(0, "index")?)?;
                    let id = match which(&v)? {
                        Which::At(i) => list.get(i).cloned().ok_or_else(|| RtError::new(9))?,
                        Which::Name(_) => self.drawn_id(&named, &v)?,
                    };
                    return give(Node::Shape(uid, id, Part::Shape));
                }
                "group" | "regroup" => return self.group(uid, &list),
                "copy" => {
                    self.copy_objects(uid, &list)?;
                    return nothing();
                }
                "align" | "distribute" => return self.line_up(uid, &list, name, &a),
                _ => {}
            }
        }
        let mut last = nothing()?;
        for id in &list {
            last = self.shape_call(uid, id, part, name, a.clone())?;
        }
        // A part of one is the part of all of them.
        match last {
            Outcome::Done(Value::Object(Some(Obj::Host(h)))) => match node::<Node>(&h)? {
                Node::Shape(u, id, p) if Some(&id) == list.last() => give(Node::Shape(u, ids.to_string(), p)),
                n => give(n),
            },
            o => Ok(o),
        }
    }

    fn line_up(&mut self, uid: u32, list: &[String], name: &str, a: &Args) -> Run<Outcome> {
        let si = self.si(uid)?;
        let cmd = a.need(0, if name == "align" { "aligncmd" } else { "distributecmd" })?.to_i32()?;
        let mut all: Vec<(String, El)> = list.iter().map(|id| Ok((id.clone(), self.thing(si, id)?.el()))).collect::<Run<_>>()?;
        let edge = |f: &dyn Fn(&El) -> f64, max: bool| all.iter().map(|x| f(&x.1)).fold(if max { f64::MIN } else { f64::MAX }, if max { f64::max } else { f64::min });
        let (l, t, r, b) = (edge(&|e| e.x, false), edge(&|e| e.y, false), edge(&|e| e.x + e.w, true), edge(&|e| e.y + e.h, true));
        if name == "align" {
            for (_, e) in &mut all {
                match cmd {
                    0 => e.x = l,
                    1 => e.x = (l + r - e.w) / 2.0,
                    2 => e.x = r - e.w,
                    3 => e.y = t,
                    4 => e.y = (t + b - e.h) / 2.0,
                    _ => e.y = b - e.h,
                }
            }
        } else if all.len() > 2 {
            let across = cmd == 0;
            all.sort_by(|a, b| if across { a.1.x.total_cmp(&b.1.x) } else { a.1.y.total_cmp(&b.1.y) });
            let used: f64 = all.iter().map(|x| if across { x.1.w } else { x.1.h }).sum();
            let gap = ((if across { r - l } else { b - t }) - used) / (all.len() - 1) as f64;
            let mut at = if across { l } else { t };
            for (_, e) in &mut all {
                if across {
                    e.x = at;
                    at += e.w + gap;
                } else {
                    e.y = at;
                    at += e.h + gap;
                }
            }
        }
        for (id, e) in all {
            let t = self.thing(si, &id)?;
            self.keep(si, t, e)?;
        }
        nothing()
    }

    // ───────────────────────── groups

    fn group(&mut self, uid: u32, list: &[String]) -> Run<Outcome> {
        let si = self.si(uid)?;
        let (mut parts, mut ops, mut gone) = (Vec::new(), Vec::new(), Vec::new());
        // In the order they are drawn.
        let order: Vec<String> = sheetcore::shapes::stack(&self.wb.doc.sheets[si]).into_iter().map(|s| s.el.id).filter(|id| list.contains(id)).collect();
        if order.len() != list.len() || order.len() < 2 {
            return Err(RtError::say(1004, "Only shapes and pictures can be grouped.", "도형과 그림만 그룹으로 묶을 수 있습니다."));
        }
        let mut z = 0.0f64;
        for id in &order {
            match self.thing(si, id)? {
                Thing::Shape(s) => {
                    z = z.max(s.z);
                    gone.push(id.clone());
                    parts.push(s.el);
                }
                Thing::Image(i) => {
                    ops.push(json!({ "op": "image", "sheet": si, "id": id, "image": null }));
                    parts.push(image_el(&i));
                }
                _ => return Err(RtError::new(1004)),
            }
        }
        let edge = |f: &dyn Fn(&El) -> f64, max: bool| parts.iter().map(f).fold(if max { f64::MIN } else { f64::MAX }, if max { f64::max } else { f64::min });
        let (x, y) = (edge(&|e| e.x, false), edge(&|e| e.y, false));
        let (w, h) = (edge(&|e| e.x + e.w, true) - x, edge(&|e| e.y + e.h, true) - y);
        let id = self.free_id(si, 's');
        let n = self.drawn(si).len() + 1;
        let el = El { id: id.clone(), kind: "group".into(), name: format!("Group {n}"), x, y, w, h, children: parts, ..Default::default() };
        ops.push(json!({ "op": "shapes", "sheet": si, "remove": gone, "set": [Shape { el, z, ..Default::default() }] }));
        self.op_list(ops)?;
        give(Node::Shape(uid, id, Part::Shape))
    }

    pub(super) fn ungroup(&mut self, uid: u32, id: &str) -> Run<Outcome> {
        let si = self.si(uid)?;
        let Thing::Shape(s) = self.thing(si, id)? else { return Err(RtError::new(1004)) };
        if s.el.kind != "group" {
            return Err(RtError::say(1004, "The shape is not a group.", "그룹이 아닌 도형입니다."));
        }
        let known: HashSet<String> = self.drawn(si).into_iter().map(|x| x.0).collect();
        let mut ids = Vec::new();
        let mut set = Vec::new();
        for (i, e) in s.el.children.iter().enumerate() {
            let mut e = e.clone();
            if e.id.is_empty() || known.contains(&e.id) {
                e.id = format!("{id}-{i}");
            }
            ids.push(e.id.clone());
            set.push(Shape { el: e, z: s.z + i as f64 * 1e-3, anchor: s.anchor.clone(), ..Default::default() });
        }
        self.op(json!({ "op": "shapes", "sheet": si, "remove": [id], "set": set }))?;
        give(Node::Shape(uid, ids.join(JOIN), Part::Shape))
    }

    pub(super) fn group_items(&mut self, uid: u32, id: &str, a: Args) -> Run<Outcome> {
        let si = self.si(uid)?;
        let e = self.thing(si, id)?.el();
        if e.children.is_empty() {
            return Err(RtError::say(1004, "The shape is not a group.", "그룹이 아닌 도형입니다."));
        }
        let mut list = Vec::new();
        for c in &e.children {
            // (Groups inside groups count with their parts.)
            c.walk(&mut |x| {
                if x.children.is_empty() {
                    list.push((x.id.clone(), x.name.clone()));
                }
            });
        }
        match a.get(0, "index") {
            Some(v) => {
                let v = self.plain(v)?;
                let id = self.drawn_id(&list, &v)?;
                give(Node::Shape(uid, id, Part::Shape))
            }
            None => give(Node::Shape(uid, list.into_iter().map(|x| x.0).collect::<Vec<_>>().join(JOIN), Part::Shape)),
        }
    }

    // ───────────────────────── pictures from files

    /// The page reads the file, after the user allowed it.
    pub(super) fn ask_picture(&mut self, uid: u32, path: &str, place: [Option<f64>; 4]) -> Run<Outcome> {
        self.ask(json!({ "kind": "picture", "path": path, "name": path }), Pending::Picture(uid, place))
    }
    pub(super) fn picture_chosen(&mut self, uid: u32, place: [Option<f64>; 4], answer: &Json) -> Run<Outcome> {
        let Some(src) = answer["src"].as_str() else { return Err(RtError::say(1004, "The picture was not found.", "그림을 찾을 수 없습니다.")) };
        let (w, h) = (answer["width"].as_f64().unwrap_or(0.0).max(1.0), answer["height"].as_f64().unwrap_or(0.0).max(1.0));
        let set = |v: Option<f64>| v.filter(|x| *x >= 0.0).map(Self::px);
        let (w, h) = match (set(place[2]), set(place[3])) {
            (Some(x), Some(y)) => (x, y),
            (Some(x), None) => (x, x * h / w),
            (None, Some(y)) => (y * w / h, y),
            _ => (w, h),
        };
        let at = self.corner(uid, None)?;
        self.put_picture(uid, src, (place[0].map_or(at.0, Self::px), place[1].map_or(at.1, Self::px)), (w, h))
    }

    /// A file becomes an object; a new object of a class would need its program.
    pub(super) fn ask_file(&mut self, uid: u32, a: &Args) -> Run<Outcome> {
        let Some(path) = a.text(1, "filename")?.filter(|p| !p.is_empty()) else {
            return Err(RtError::say(445, "Give a file name: new objects of other programs cannot be made.", "파일 이름을 지정하세요. 다른 프로그램의 새 개체는 만들 수 없습니다."));
        };
        if a.flag(2, "link")? == Some(true) {
            return Err(not_here("AddOLEObject Link"));
        }
        let place = [a.num(7, "left")?, a.num(8, "top")?, a.num(9, "width")?, a.num(10, "height")?];
        self.ask(json!({ "kind": "bytes", "path": path }), Pending::File(uid, place, path))
    }
    pub(super) fn file_chosen(&mut self, uid: u32, place: [Option<f64>; 4], path: &str, answer: &Json) -> Run<Outcome> {
        let Some(data) = answer["data"].as_str() else { return Err(RtError::say(53, &format!("The file was not read: {path}"), &format!("파일을 읽지 못했습니다: {path}"))) };
        let name = answer["name"].as_str().unwrap_or(path).rsplit(['/', '\\']).next().unwrap_or("").to_string();
        let at = self.corner(uid, None)?;
        let size = |v: Option<f64>, usual: f64| v.filter(|x| *x > 0.0).unwrap_or(usual);
        let mut e = El::new("object", place[0].unwrap_or(at.0 * PT), place[1].unwrap_or(at.1 * PT), size(place[2], 96.0), size(place[3], 72.0));
        (e.src, e.file) = (Some(format!("data:application/octet-stream;base64,{data}")), name);
        e.media = Some(MediaInfo { kind: "object".into(), ..Default::default() });
        self.add_shape(uid, e, "Object")
    }

    fn put_picture(&mut self, uid: u32, src: &str, at: (f64, f64), size: (f64, f64)) -> Run<Outcome> {
        let si = self.si(uid)?;
        let id = self.free_id(si, 'i');
        let n = self.drawn(si).len() + 1;
        let z = sheetcore::shapes::stack(&self.wb.doc.sheets[si]).iter().map(|s| s.z).fold(0.0, f64::max);
        self.op(json!({ "op": "image", "sheet": si, "id": id, "image": { "id": id, "x": at.0, "y": at.1, "w": size.0, "h": size.1, "src": src, "name": format!("Picture {n}"), "z": z } }))?;
        self.picked_shape = Some((uid, id.clone()));
        give(Node::Shape(uid, id, Part::Shape))
    }

    /// The corner (pixels) of a range, or of the active cell.
    fn corner(&self, uid: u32, at: Option<&Rng>) -> Run<(f64, f64)> {
        let (r, c) = match at {
            Some(r) => (r.first().r1, r.first().c1),
            None if self.selection.sheet == uid => self.active_cell,
            None => (0, 0),
        };
        let g = sheetcore::shapes::Grid::of(&self.wb.doc.sheets[self.si(uid)?]);
        Ok((g.cols().start(c), g.rows().start(r)))
    }

    // ───────────────────────── copying

    pub(super) fn copy_objects(&mut self, uid: u32, ids: &[String]) -> Run<()> {
        let si = self.si(uid)?;
        let mut out = Vec::new();
        for id in ids {
            let t = self.thing(si, id)?;
            let el = t.el();
            out.push(match t {
                Thing::Shape(s) => (json!({ "op": "shapes", "set": [*s] }), s.el.x / PT, s.el.y / PT),
                Thing::Inside(..) => (json!({ "op": "shapes", "set": [Shape { el: el.clone(), ..Default::default() }] }), el.x / PT, el.y / PT),
                Thing::Image(i) => (json!({ "op": "image", "image": *i }), i.x, i.y),
                Thing::Chart(mut c) => {
                    // On another sheet it goes on showing these cells.
                    if !c.data.is_empty() && !c.data.contains('!') {
                        c.data = format!("{}{}", self.sheet_prefix(uid)?, c.data);
                    }
                    (json!({ "op": "chart", "chart": *c }), c.x, c.y)
                }
                Thing::Control(c) => (json!({ "op": "control", "control": *c }), c.x, c.y),
            });
        }
        self.copied = None;
        self.objects = Some(Held::Objects(out));
        Ok(())
    }

    /// CopyPicture of an object, or of cells: the page draws it.
    pub(super) fn copy_picture(&mut self, uid: u32, id: &str, cells: Option<&Rng>) -> Run<Outcome> {
        self.settle();
        let si = self.si(uid)?;
        let q = match cells {
            Some(r) => {
                let f = ops::clip_to_used(&self.wb.doc.sheets[si], r.first());
                json!({ "kind": "copyPicture", "sheet": si, "range": { "r1": f.r1, "c1": f.c1, "r2": f.r2, "c2": f.c2 } })
            }
            None => json!({ "kind": "copyPicture", "sheet": si, "id": id }),
        };
        self.ask(q, Pending::Copied)
    }

    pub(super) fn paste_objects(&mut self, uid: u32, at: Option<Rc<Rng>>) -> Run<()> {
        let to = self.corner(uid, at.as_deref())?;
        let list = match &self.objects {
            Some(Held::Picture(src, w, h)) => {
                let (src, size) = (src.clone(), (*w, *h));
                return self.put_picture(uid, &src, to, size).map(|_| ());
            }
            Some(Held::Objects(l)) => l.clone(),
            None => return Err(RtError::say(1004, "There is nothing to paste.", "붙여 넣을 내용이 없습니다.")),
        };
        let si = self.si(uid)?;
        let from = list.iter().fold((f64::MAX, f64::MAX), |m, o| (m.0.min(o.1), m.1.min(o.2)));
        let (dx, dy) = (to.0 - from.0, to.1 - from.1);
        let mut made = Vec::new();
        // In front of what is there.
        let top = sheetcore::shapes::stack(&self.wb.doc.sheets[si]).iter().map(|s| s.z).fold(0.0, f64::max);
        for (i, (mut op, x, y)) in list.into_iter().enumerate() {
            let z = top + 1.0 + i as f64;
            let new = self.free_id(si, 'p');
            let kind = op["op"].as_str().unwrap_or("").to_string();
            op["sheet"] = json!(si);
            if kind == "shapes" {
                let mut s: Shape = serde_json::from_value(op["set"][0].clone()).unwrap_or_default();
                let mut n = 0;
                s.el.walk_mut(&mut |e| {
                    e.id = if n == 0 { new.clone() } else { format!("{new}-{n}") };
                    n += 1;
                    (e.x, e.y) = (e.x + dx * PT, e.y + dy * PT);
                });
                s.z = z;
                op["set"] = json!([s]);
            } else {
                op["id"] = json!(new);
                op[&kind]["id"] = json!(new);
                op[&kind]["x"] = json!(x + dx);
                op[&kind]["y"] = json!(y + dy);
                if kind == "image" {
                    op[&kind]["z"] = json!(z);
                } else {
                    if let Some(m) = op[&kind].as_object_mut() {
                        m.remove("name");
                    }
                }
            }
            self.op(op)?;
            made.push(new);
        }
        self.picked_shape = made.last().map(|id| (uid, id.clone()));
        Ok(())
    }
}
