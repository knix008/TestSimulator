//! Solid modelling for the page. The kernel, the features and their history are the work of others
//! (see public/licences.txt); this file only asks and answers: `take`, `call`, `give` as in
//! crates/draftwasm, questions as `{ "do": …, … }`, answers `{ "ok": … }`, `{ "error": … }`, or a
//! zero byte and then bytes.
use serde_json::{Value, json};
use kernel_doc::construct::ConstructGeom;
use kernel_doc::{Mat, ModelBody, ModelState};
use kernel::io::vfs;
use kernel::{Sel, Session, view};
use kernel::geom::{Seg2Geom as _, Vec2Geom as _};
use std::cell::RefCell;

/// The commands a page can use: those that need programs, places or people elsewhere are left out.
const NOT_HERE: [&str; 9] = ["plugin.", "agent.", "file.gpg", "file.slicers", "file.send", "file.open_in", "file.apps", "file.trash", "file.locks"];

pub struct Model {
    s: Session,
}
impl Default for Model {
    fn default() -> Self {
        Model { s: kernel_app::session() }
    }
}
enum Out {
    Json(Value),
    Bytes(Vec<u8>),
}
type R<T> = Result<T, String>;
fn say(e: impl std::fmt::Display) -> String {
    e.to_string()
}
fn word<'a>(q: &'a Value, k: &str) -> R<&'a str> {
    q[k].as_str().ok_or_else(|| format!("{k} is missing"))
}

/// The kernel speaks of itself in some of its words; to the user this is one program. Its name is
/// that of its crate, without regard to case.
fn ours(text: String) -> String {
    let of = std::any::type_name::<Session>();
    let name = &of[..of.find(['_', ':']).unwrap_or(0)];
    let low = text.to_ascii_lowercase();
    if name.is_empty() || !low.contains(name) {
        return text;
    }
    let mut out = String::with_capacity(text.len());
    let mut from = 0;
    for (at, _) in low.match_indices(name) {
        // Written small it is an identifier, which has to stay.
        if text[at..].starts_with(char::is_uppercase) {
            out += &text[from..at];
            out += "MyDraftCAD";
            from = at + name.len();
        }
    }
    out + &text[from..]
}

impl Model {
    pub fn answer(&mut self, question: &[u8]) -> Vec<u8> {
        let r = serde_json::from_slice(question).map_err(say).and_then(|q: Value| self.ask(&q));
        match r {
            Ok(Out::Json(v)) => ours(json!({ "ok": v }).to_string()).into_bytes(),
            Ok(Out::Bytes(b)) => {
                let mut o = vec![0];
                o.extend(b);
                o
            }
            Err(e) => ours(json!({ "error": e }).to_string()).into_bytes(),
        }
    }
    fn ask(&mut self, q: &Value) -> R<Out> {
        Ok(match word(q, "do")? {
            "commands" => Out::Json(commands()),
            // Those that cannot run now, with the reason.
            "disabled" => Out::Json(
                kernel_app::command_specs().iter().filter_map(|c| (c.enabled)(&self.s).err().map(|e| (c.id.to_string(), Value::from(e)))).collect::<serde_json::Map<_, _>>().into(),
            ),
            "run" => {
                let r = self.s.execute(word(q, "id")?, &q["params"]).map_err(say)?;
                Out::Json(json!({ "result": r, "state": self.state() }))
            }
            // What a command would make, without making it.
            "preview" => {
                let p = self.s.preview(&[(word(q, "id")?.to_string(), q["params"].clone())]).map_err(say)?;
                let r = p.replies.first().cloned().unwrap_or(Value::Null);
                Out::Bytes(self.scene(&p.after, |b| self.s.body_visible(&b.name), json!({ "result": r })))
            }
            "state" => Out::Json(self.state()),
            "scene" => {
                let w = self.s.world_state().map_err(say)?;
                Out::Bytes(self.scene(&w, |b| self.s.body_visible(&b.name), json!({})))
            }
            // A motion study as poses: [bodies], and for each step how far each has come from where the
            // scene shows it, twelve numbers a body. The design stays as it is. With `view` an
            // exploded view instead: together, apart, apart, together.
            "frames" => Out::Bytes(self.frames(q)?),
            "select" => {
                self.s.selection = serde_json::from_value::<Vec<Sel>>(q["to"].clone()).map_err(say)?;
                self.s.selection_all_bodies = false;
                Out::Json(Value::Null)
            }
            // What the selection gives a command, or null where it does not fit it.
            "suggest" => Out::Json(kernel_app::find_command(word(q, "id")?).and_then(|c| c.for_selection(&self.s)).unwrap_or(Value::Null)),
            // The dimensions of the sketch at work, laid out for a screen with `px` millimetres to a pixel.
            "dims" => Out::Json(self.dims(q["px"].as_f64().unwrap_or(0.2))),
            // The design as it is now, without taking it for saved: to go on with after a crash.
            "keep" => Out::Bytes(kernel::recovery::capture_bytes(&self.s).map_err(say)?),
            // Files live in memory: what is given is opened from there, what is written is taken from there.
            "put" => {
                vfs::write(word(q, "path")?, &unbase64(word(q, "data")?).ok_or("bad base64")?).map_err(say)?;
                Out::Json(Value::Null)
            }
            "get" => Out::Bytes(vfs::read(word(q, "path")?, 1 << 30).map_err(say)?),
            "forget" => {
                let _ = vfs::remove(word(q, "path")?);
                Out::Json(Value::Null)
            }
            "new" => {
                self.s = kernel_app::session();
                Out::Json(self.state())
            }
            "saved" => {
                self.s.mark_saved();
                Out::Json(self.state())
            }
            other => return Err(format!("unknown question: {other}")),
        })
    }

    fn frames(&mut self, q: &Value) -> R<Vec<u8>> {
        let (study, view, count) = (&q["study"], &q["view"], if q["view"].is_null() { q["count"].as_u64().unwrap_or(60).clamp(1, 2000) } else { 3 });
        let shown = |m: &Model| -> R<Vec<(String, Mat)>> { Ok(m.s.world_state().map_err(say)?.bodies.iter().filter(|b| m.s.body_visible(&b.name)).map(|b| (b.name.clone(), *b.source_transform)).collect()) };
        let rest = shown(self)?;
        let steps = if !view.is_null() { 3.0 } else { self.s.execute("motion.list", &json!({})).map_err(say)?["studies"].as_array().and_then(|a| a.iter().find(|x| x["name"] == *study || x["id"] == *study || x["study"] == *study)).and_then(|x| x["steps"].as_f64()).ok_or("no such study")? };
        let mut out: Vec<f32> = vec![];
        let mut went = Ok(());
        for k in 0..=count {
            let at = steps * k as f64 / count as f64;
            let (id, how) = match view.is_null() {
                true => ("motion.play", json!({ "study": study, "step": at, "preview": true, "quiet": true })),
                false => ("explode.show", if k == 1 || k == 2 { json!({ "view": view }) } else { json!({}) }),
            };
            let now = self.s.execute(id, &how).map_err(say).and_then(|_| shown(self));
            match now {
                Ok(now) => for (name, r) in &rest {
                    let m = now.iter().find(|n| n.0 == *name).map_or(*r, |n| n.1);
                    for i in 0..3 {
                        // Turned back to where it was, then to where it is now. A matrix lists its columns.
                        let turn: [f64; 3] = std::array::from_fn(|j| (0..3).map(|c| m[c][i] * r[c][j]).sum());
                        out.extend(turn.map(|v| v as f32));
                        out.push((m[3][i] - (0..3).map(|j| turn[j] * r[3][j]).sum::<f64>()) as f32);
                    }
                },
                Err(e) => { went = Err(e); break; }
            }
        }
        (self.s.drag_preview, self.s.play_preview) = (None, None);
        went?;
        Ok(pack(json!({ "names": rest.iter().map(|r| &r.0).collect::<Vec<_>>(), "count": count + 1, "steps": steps }), &out))
    }
    fn dims(&self, px: f64) -> Value {
        use kernel::sketch::{dim_frame_at, dim_layout};
        let now = self.s.world_state().ok();
        let Some(k) = now.iter().flat_map(|w| &w.sketches).find(|k| Some(k.feature) == self.s.active_sketch) else { return json!([]) };
        k.sketch.constraints.iter().filter_map(|c| {
            let frame = dim_frame_at(&k.sketch, &c.kind, c.text)?;
            let mut half = k.sketch.points.first()?.pos;
            (half.x, half.y) = (20.0 * px, 9.0 * px);
            let l = dim_layout(&frame, c.text, px, half);
            let barbs = l.arrows.iter().map(|(tip, way)| [-0.3, 0.0, 0.3].map(|side| *tip - *way * (if side == 0.0 { 0.0 } else { 9.0 * px }) + way.perp() * (side * 9.0 * px)).to_vec());
            Some(json!({ "id": c.id, "at": l.text, "lines": l.lines.iter().cloned().chain(barbs).collect::<Vec<_>>() }))
        }).collect()
    }
    fn state(&self) -> Value {
        let s = &self.s;
        let results: std::collections::BTreeMap<u64, (&Option<String>, &Option<String>)> = s.model.results.iter().map(|r| (r.id, (&r.error, &r.warning))).collect();
        let now = s.world_state().ok();
        json!({
            "name": s.doc.name,
            "changed": s.is_dirty(),
            "undo": s.undo.last().map(|u| u.label.clone()),
            "redo": s.redo.last().map(|u| u.label.clone()),
            "marker": s.doc.marker,
            "sketch": s.active_sketch,
            "features": s.doc.features.iter().map(|f| {
                let r = results.get(&f.id);
                json!({ "id": f.id, "name": f.name, "kind": f.kind.type_name(), "off": f.suppressed, "component": f.component, "error": r.and_then(|r| r.0.clone()), "warning": r.and_then(|r| r.1.clone()) })
            }).collect::<Vec<_>>(),
            "bodies": now.iter().flat_map(|w| &w.bodies).map(|b| json!({ "name": b.name, "feature": b.feature, "shown": s.body_visible(&b.name) })).collect::<Vec<_>>(),
            "sketches": now.iter().flat_map(|w| &w.sketches).map(|k| json!({ "id": k.feature, "name": k.name, "shown": view::sketch_shown(s, k.feature), "free": k.report.dof, "profiles": k.profiles.len() })).collect::<Vec<_>>(),
            "welds": s.doc.welds.iter().map(|w| json!({ "id": w.id, "name": w.label.clone().unwrap_or_else(|| format!("W{}", w.number)), "problem": s.weld_problem(w.id) })).collect::<Vec<_>>(),
            "params": s.doc.params.iter().map(|p| json!({ "name": p.name, "expr": p.expr, "unit": p.unit, "model": p.model, "comment": p.comment })).collect::<Vec<_>>(),
            "drawings": s.doc.drawings.iter().map(|d| json!(d.name)).collect::<Vec<_>>(),
            "selection": s.selection,
        })
    }

    /// Everything to be seen: a head that tells about the numbers after it. `[from, count]` are
    /// places in one list of 32-bit floats; whole numbers fit in them up to 16 million.
    fn scene(&self, w: &ModelState, keep: impl Fn(&ModelBody) -> bool, mut head: Value) -> Vec<u8> {
        let s = &self.s;
        let mut n: Vec<f32> = vec![];
        let mut put = |v: &mut dyn Iterator<Item = f64>| {
            let from = n.len();
            n.extend(v.map(|v| v as f32));
            json!([from, n.len() - from])
        };
        let mut bodies = vec![];
        // Weld beads are to be seen, but no bodies of the model.
        let beads = if s.doc.welds.is_empty() { vec![] } else { s.weld_beads() };
        for (b, weld) in w.bodies.iter().filter(|b| keep(b)).map(|b| (b, None)).chain(beads.iter().map(|b| (b, s.weld_of_body(&b.name)))) {
            let m = b.mesh();
            let colour = s.doc.body_color(b).unwrap_or([0.69, 0.73, 0.78]);
            let looks: Vec<Value> = s.doc.face_colors(b).into_iter().map(|(f, l)| json!([f, l.color, l.pbr])).collect();
            bodies.push(json!({
                "name": b.name, "weld": weld, "color": colour, "opacity": s.doc.model_body_opacity(b), "looks": looks,
                "finish": s.doc.model_body_look(b).and_then(|l| l.pbr),
                "at": put(&mut m.positions.iter().flat_map(|p| [p.x, p.y, p.z])),
                "normal": put(&mut m.normals.iter().flat_map(|p| [p.x, p.y, p.z])),
                "corner": put(&mut m.triangles.iter().flatten().map(|i| f64::from(*i))),
                "face": put(&mut m.tri_face.iter().map(|i| f64::from(*i))),
                // An edge keeps its place in the list: that is its number for the engine.
                "edges": m.edges.iter().enumerate().map(|(i, e)| json!([put(&mut e.iter().flat_map(|p| [p.x, p.y, p.z])), m.seams.get(i).copied().unwrap_or(false) || m.smooth_edges.get(i).copied().unwrap_or(false)])).collect::<Vec<_>>(),
            }));
        }
        let mut sketches = vec![];
        for k in &w.sketches {
            let active = s.active_sketch == Some(k.feature);
            if !active && !view::sketch_shown(s, k.feature) {
                continue;
            }
            let p = &k.plane;
            let mut curves: Vec<Value> = k.sketch.curves.iter().enumerate().map(|(i, c)| {
                let line = k.sketch.polyline(i);
                json!({ "id": c.id, "helper": c.construction || c.centerline, "linked": c.link.is_some(), "at": put(&mut line.into_iter().map(|v| p.origin + p.x * v.x + p.y * v.y).flat_map(|p| [p.x, p.y, p.z])) })
            }).collect();
            // Curves in space: 3D sketches, helixes, the ways of points in motion.
            curves.extend(k.sketch.wires.iter().map(|w| {
                json!({ "id": w.id, "helper": false, "linked": w.link.is_some(), "wire": true, "at": put(&mut w.pts.iter().flat_map(|p| [p.x, p.y, p.z])) })
            }));
            let rings: Vec<Value> = k.profiles.iter().map(|r| {
                let loops: Vec<Value> = r.region.loops().map(|l| put(&mut l.segs.iter().flat_map(|g| g.polyline(0.05)).map(|v| p.origin + p.x * v.x + p.y * v.y).flat_map(|p| [p.x, p.y, p.z]))).collect();
                json!({ "loops": loops, "area": r.area })
            }).collect();
            sketches.push(json!({
                "id": k.feature, "name": k.name, "active": active, "free": k.report.dof, "curves": curves, "profiles": rings,
                "plane": [p.origin, p.x, p.y],
                "points": k.sketch.points.iter().map(|q| json!([q.id, q.pos])).collect::<Vec<_>>(),
            }));
        }
        let guides: Vec<Value> = w.construct.iter().filter(|c| s.construction_visible(&c.name)).map(|c| match &c.geom {
            ConstructGeom::Plane(p) => json!({ "name": c.name, "feature": c.feature, "plane": [p.origin, p.x, p.y] }),
            ConstructGeom::Axis { origin, dir } => json!({ "name": c.name, "feature": c.feature, "axis": [origin, dir] }),
            ConstructGeom::Point(p) => json!({ "name": c.name, "feature": c.feature, "point": p }),
        }).collect();
        head["bodies"] = bodies.into();
        head["sketches"] = sketches.into();
        head["guides"] = guides.into();
        pack(head, &n)
    }
}

/// Words and then numbers, as the page takes them apart (src/solid/engine.js).
fn pack(head: Value, n: &[f32]) -> Vec<u8> {
    let mut head = head.to_string().into_bytes();
    // The numbers start where a list of floats may.
    while !(head.len() + 4).is_multiple_of(4) {
        head.push(b' ');
    }
    let mut o = (head.len() as u32).to_le_bytes().to_vec();
    o.extend(head);
    o.extend(n.iter().flat_map(|v| v.to_le_bytes()));
    o
}

fn commands() -> Value {
    kernel_app::command_specs()
        .iter()
        .filter(|c| c.planned.is_none() && !NOT_HERE.iter().any(|n| c.id.starts_with(n)))
        .map(|c| json!({ "id": c.id, "label": c.label, "tab": c.tab, "panel": c.panel, "key": c.shortcut, "about": c.params, "undoable": c.undoable, "schema": c.contract.map(|k| k.input_schema()) }))
        .collect()
}

fn unbase64(t: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(t.len() / 4 * 3);
    let (mut v, mut n) = (0u32, 0);
    for c in t.bytes().filter(|c| *c != b'=') {
        let d = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        };
        v = v << 6 | u32::from(d);
        n += 6;
        if n >= 8 {
            n -= 8;
            out.push((v >> n) as u8);
        }
    }
    Some(out)
}

thread_local! {
    static MODEL: RefCell<Model> = RefCell::new(Model::default());
}

#[unsafe(no_mangle)]
pub extern "C" fn take(len: usize) -> *mut u8 {
    Box::into_raw(vec![0u8; len].into_boxed_slice()) as *mut u8
}

/// # Safety
/// `ptr` and `len` are what `take` gave.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn call(ptr: *mut u8, len: usize) -> *mut u8 {
    let question = unsafe { Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len)) };
    let answer = MODEL.with(|m| m.borrow_mut().answer(&question));
    let mut out = (answer.len() as u32).to_le_bytes().to_vec();
    out.extend(answer);
    Box::into_raw(out.into_boxed_slice()) as *mut u8
}

/// # Safety
/// `ptr` is what `call` gave.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn give(ptr: *mut u8) {
    unsafe {
        let len = u32::from_le_bytes([*ptr, *ptr.add(1), *ptr.add(2), *ptr.add(3)]) as usize + 4;
        drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len)));
    }
}
