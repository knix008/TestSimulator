//! Every call of the page, by name: `{"do": name, …}` in, `{"ok": …}` or `{"error": …}` out.
//! Pictures and files go out as bytes: a zero, then the content.
use crate::edit::{self, Session};
use crate::geom::*;
use crate::mesh::Mesh;
use crate::model::*;
use crate::seen::{self, Look};
use crate::{ai, analysis, assets, build, check, component, energy, export, gen, import, mep, merge, notes, rooms, samples, schedule, script, sheet, terrain, views};
use serde_json::{json, Value};
use std::collections::BTreeMap;

#[derive(Default)]
pub struct App {
    pub s: Session,
}

pub enum Answer {
    Json(Value),
    Bytes(Vec<u8>),
}

fn point(v: &Value) -> Result<P2, String> {
    serde_json::from_value::<P2>(v.clone()).ok().filter(|p| p.x.is_finite() && p.y.is_finite()).ok_or_else(|| "a point is missing".into())
}
fn ids(v: &Value) -> Vec<Id> {
    v["ids"].as_array().map(|a| a.iter().filter_map(|i| i.as_u64().map(|i| i as Id)).collect()).unwrap_or_default()
}
fn look(q: &Value) -> Look {
    serde_json::from_value(q["look"].clone()).unwrap_or_default()
}
fn to<T: serde::Serialize>(v: &T) -> Result<Value, String> {
    serde_json::to_value(v).map_err(|e| e.to_string())
}

impl App {
    pub fn answer(&mut self, question: &[u8]) -> Vec<u8> {
        let r = serde_json::from_slice::<Value>(question).map_err(|e| e.to_string()).and_then(|q| self.call(&q));
        match r {
            Ok(Answer::Json(v)) => json!({ "ok": v }).to_string().into_bytes(),
            Ok(Answer::Bytes(b)) => [vec![0], b].concat(),
            Err(e) => json!({ "error": e }).to_string().into_bytes(),
        }
    }

    pub fn call(&mut self, q: &Value) -> Result<Answer, String> {
        let text = |k: &str| q[k].as_str().unwrap_or("");
        let list = ids(q);
        let level = q["level"].as_u64().unwrap_or(0) as Id;
        let v = match text("do") {
            // ── what the page has to know once
            "library" => json!({
                "categories": CATEGORIES.iter().map(|c| json!({"id": c.0, "ko": c.1, "en": c.2, "kind": c.3})).collect::<Vec<_>>(),
                "materials": export::MATERIALS.iter().map(|m| json!({"id": m.0, "ko": m.1, "en": m.2, "color": m.3, "rough": m.4, "metal": m.5, "opacity": m.6})).collect::<Vec<_>>(),
                "groups": assets::GROUPS.iter().map(|g| json!({"id": g.0, "ko": g.1, "en": g.2})).collect::<Vec<_>>(),
                "assets": assets::all().map(|a| json!({"id": a.id, "group": a.group, "ko": a.ko, "en": a.en, "size": a.size, "lift": a.lift, "tags": a.tags})).collect::<Vec<_>>(),
                "samples": samples::list().iter().map(|s| json!({"id": s.id, "file": s.file, "group": s.group, "ko": s.ko, "en": s.en, "wings": s.scheme.wings.len(), "storey": s.scheme.storey, "scheme": s.scheme.wings, "floors": s.scheme.wings.iter().map(|w| w.from + w.floors as i32).max()})).collect::<Vec<_>>(),
                "rules": crate::review::RULES,
                "places": energy::places(),
                "sheets": sheet::SIZES,
                "nodes": script::KINDS.iter().map(|k| json!({"id": k.0, "ko": k.1, "en": k.2, "inputs": k.3})).collect::<Vec<_>>(),
                "uses": gen::USES.iter().map(|u| json!({"id": u.0, "ko": u.1})).collect::<Vec<_>>(),
            }),
            // ── the document
            "new" => {
                let mut d = Doc { name: text("name").into(), ..Default::default() };
                if let Some(n) = q["storeys"].as_u64() {
                    // So many storeys and the level of the roof above them.
                    let h = q["storey"].as_f64().filter(|h| (1000.0..50_000.0).contains(h)).unwrap_or(3300.0);
                    d.levels = (0..=n.clamp(1, 200)).map(|i| Level { id: i as Id + 1, name: format!("{}F", i + 1), z: h * i as f64 }).collect();
                    d.next = d.levels.len() as Id + 10;
                }
                if let Some(i) = q["info"].as_object() {
                    d.info.extend(i.clone());
                }
                self.s = Session::open(d);
                self.state()
            }
            "open" => {
                let mut d = Doc::parse(text("text"))?;
                if text("names") == "en" {
                    gen::in_english(&mut d);
                }
                self.s = Session::open(d);
                self.state()
            }
            "sample" => {
                let mut d = samples::open(text("id"))?;
                if text("names") == "en" {
                    gen::in_english(&mut d);
                }
                self.s = Session::open(d);
                self.state()
            }
            "save" => return Ok(Answer::Bytes(self.s.doc.to_json().into_bytes())),
            "state" => self.state(),
            "undo" => json!(self.s.undo()),
            "redo" => json!(self.s.redo()),
            "info" => {
                let (name, info) = (q["name"].as_str().map(String::from), q["info"].as_object().cloned());
                self.s.change(|d| {
                    if let Some(n) = name {
                        d.name = n;
                    }
                    if let Some(i) = info {
                        d.info.extend(i);
                    }
                    Ok(())
                })?;
                self.state()
            }
            // ── elements
            "get" => {
                let d = &self.s.doc;
                to(&list.iter().filter_map(|i| d.elems.get(i)).map(|e| self.describe(e)).collect::<Vec<_>>())?
            }
            "of" => to(&self.s.doc.elems.values().filter(|e| e.cat == text("cat")).collect::<Vec<_>>())?,
            "add" => {
                let mut e: Elem = serde_json::from_value(q["elem"].clone()).map_err(|e| e.to_string())?;
                // What sits on a roof, a duct or a pipe finds it by its place.
                if let (None, Some(p)) = (e.host, e.path.first().copied()) {
                    let d = &self.s.doc;
                    match category(&e.cat).map_or("", |c| c.3) {
                        "roof" => {
                            let r = crate::roofs::under(d, p).ok_or("it needs a roof")?;
                            (e.host, e.level) = (Some(r), d.elems[&r].level);
                        }
                        "run" => {
                            let on = d.text(&e, "on").to_string();
                            let near = d.elems.values().filter(|r| r.cat == on && r.level == e.level && r.path.len() > 1).map(|r| (r, crate::runs::along(d, r, p))).min_by(|a, b| a.1 .1.total_cmp(&b.1 .1)).filter(|r| r.1 .1 < d.num(r.0, "width") / 2.0 + 400.0);
                            let (r, (s, _)) = near.ok_or("it needs a duct or a pipe")?;
                            e.host = Some(r.id);
                            e.p.insert("at".into(), s.round().into());
                            e.path.clear();
                        }
                        _ => {}
                    }
                }
                self.fits(&e)?;
                notes::anchor(&self.s.doc, &mut e);
                if let Some(w) = e.host.filter(|_| e.cat != "note").and_then(|h| self.s.doc.elems.get(&h)).filter(|w| w.path.len() > 1 && matches!(w.cat.as_str(), "wall" | "curtain")) {
                    e.level = w.level;
                    // A place on the wall can be given as a point.
                    if let Some(p) = e.path.first().copied() {
                        let track = self.s.doc.track(w);
                        let (len, half) = (track.len(), self.s.doc.num(&e, "width") / 2.0);
                        if len < half * 2.0 {
                            return Err("the wall is too short".into());
                        }
                        e.p.insert("at".into(), track.nearest(p).1.clamp(half, len - half).round().into());
                        e.path.clear();
                    }
                }
                json!(self.s.change(|d| Ok(d.add(e)))?)
            }
            // Several at once are one step back.
            "many" => {
                let list: Vec<Elem> = serde_json::from_value(q["elems"].clone()).map_err(|e| e.to_string())?;
                list.iter().try_for_each(|e| self.fits(e))?;
                json!(self.s.change(|d| Ok(list.into_iter().map(|e| d.add(e)).collect::<Vec<_>>()))?)
            }
            "ids" => json!(self.s.doc.elems.values().filter(|e| e.level == level && e.cat != "site").map(|e| e.id).collect::<Vec<_>>()),
            "walls" => json!(self.s.doc.elems.values().filter(|e| e.cat == "wall" && e.level == level).map(|e| json!({ "id": e.id, "path": self.s.doc.track(e).points() })).collect::<Vec<_>>()),
            "ends" => json!(self.s.doc.elems.values().filter(|e| matches!(e.cat.as_str(), "wall" | "curtain" | "column" | "beam") && e.level == level).flat_map(|e| e.path.clone()).collect::<Vec<_>>()),
            "remove" => json!(self.s.change(|d| Ok(d.remove(&list)))?),
            "set" => {
                self.s.change(|d| edit::set(d, &list, text("key"), &q["value"]))?;
                Value::Null
            }
            "path" => {
                let path: Vec<P2> = q["path"].as_array().ok_or("a path is missing")?.iter().map(point).collect::<Result<_, _>>()?;
                self.s.change(|d| {
                    let e = d.elems.get_mut(list.first().ok_or("nothing chosen")?).ok_or("no such element")?;
                    e.path = path;
                    Ok(())
                })?;
                Value::Null
            }
            "move" => {
                let by = point(&q["by"])?;
                self.s.change(|d| Ok(edit::shift(d, &list, by)))?;
                Value::Null
            }
            "copy" => {
                let by = point(&q["by"]).unwrap_or_default();
                let n = q["times"].as_u64().unwrap_or(1).clamp(1, 500);
                let to = q["level"].as_u64().map(|l| l as Id);
                json!(self.s.change(|d| Ok((1..=n).flat_map(|k| edit::copy(d, &list, to, 0.0, |p| p + by * k as f64)).collect::<Vec<_>>()))?)
            }
            // Around a point: `times` more, `angle` apart.
            "polar" => {
                let (c, a) = (point(&q["center"])?, q["angle"].as_f64().ok_or("an angle is missing")?);
                let n = q["times"].as_u64().unwrap_or(1).clamp(1, 500);
                json!(self.s.change(|d| Ok((1..=n).flat_map(|k| edit::copy(d, &list, None, a * k as f64, |p| c + (p - c).rotated((a * k as f64).to_radians()))).collect::<Vec<_>>()))?)
            }
            "mates" => json!(edit::mates(&self.s.doc, &list)),
            "group" => json!(self.s.change(|d| edit::group(d, &list))?),
            "ungroup" => {
                self.s.change(|d| Ok(edit::ungroup(d, &list)))?;
                Value::Null
            }
            "sync" => json!(self.s.change(|d| {
                let g = list.iter().find_map(|i| d.elems.get(i)?.p.get("group")?.as_u64()).ok_or("this is not a group")?;
                edit::sync(d, g as Id)
            })?),
            "fromMass" => json!(self.s.change(|d| edit::from_mass(d, *list.first().ok_or("choose a mass")?, q["storey"].as_f64().unwrap_or(3600.0), text("skin")))?),
            // ── services
            "route" => {
                let mut e: Elem = serde_json::from_value(q["elem"].clone()).map_err(|e| e.to_string())?;
                let (a, b) = (*e.path.first().ok_or("a point is missing")?, *e.path.last().ok_or("a point is missing")?);
                e.path = mep::route(&self.s.doc, e.level, a, b, self.s.doc.num(&e, "width"))?;
                self.fits(&e)?;
                json!(self.s.change(|d| Ok(d.add(e)))?)
            }
            "size" => json!(self.s.change(|d| mep::size(d, *list.first().ok_or("choose a duct or a pipe")?))?),
            "circuits" => json!(self.s.change(|d| Ok(mep::circuits(d, level)))?),
            // ── annotations and sheets
            "dimension" => json!(self.s.change(|d| Ok(notes::dimension(d, level)))?),
            "tagAll" => json!(self.s.change(|d| Ok(notes::tag_all(d, level, text("cat"))))?),
            "drawing" => to(&sheet::drawing(&self.s.doc, &q["view"], &look(q)))?,
            "sheet" => json!(sheet::svg(&self.s.doc, &q["sheet"], &look(q))?),
            "accept" => json!(self.s.change(|d| seen::accept(d, text("set")))?),
            // ── components
            "component" => {
                let c: component::Component = serde_json::from_value(q["component"].clone()).map_err(|e| e.to_string())?;
                if c.id.is_empty() || assets::find(&c.id).is_some() {
                    return Err("the component needs a name".into());
                }
                component::mesh(&c, &Default::default())?;
                self.s.change(|d| {
                    match d.components.iter_mut().find(|o| o.id == c.id) {
                        Some(o) => *o = c,
                        None => d.components.push(c),
                    }
                    Ok(())
                })?;
                Value::Null
            }
            "dropComponent" => {
                self.s.change(|d| {
                    if d.elems.values().any(|e| e.cat == "asset" && e.ty == text("id")) {
                        return Err("it is in use".into());
                    }
                    d.components.retain(|c| c.id != text("id"));
                    Ok(())
                })?;
                Value::Null
            }
            "previewComponent" => {
                let c: component::Component = serde_json::from_value(q["component"].clone()).map_err(|e| e.to_string())?;
                return Ok(Answer::Bytes(pack(vec![(0, component::mesh(&c, &Default::default())?)], vec![], &self.s.doc)));
            }
            // ── other buildings
            "link" => {
                let doc = if text("format") == "ifc" { import::ifc(text("text"))? } else { Doc::parse(text("text"))? };
                if doc.elems.is_empty() {
                    return Err("the building is empty".into());
                }
                let name = if text("name").is_empty() { doc.name.clone() } else { text("name").into() };
                json!(self.s.change(|d| {
                    let id = d.fresh();
                    d.links.push(Link { id, name, doc: std::sync::Arc::new(Doc { links: vec![], ..doc }), at: P2::default(), z: 0.0, rot: 0.0 });
                    Ok(id)
                })?)
            }
            "moveLink" => {
                self.s.change(|d| {
                    let l = d.links.iter_mut().find(|l| q["id"] == l.id).ok_or("no such link")?;
                    let n = |k: &str, was: f64| q[k].as_f64().filter(|v| v.abs() < 1e8).unwrap_or(was);
                    (l.at, l.z, l.rot) = (p2(n("x", l.at.x), n("y", l.at.y)), n("z", l.z), n("rot", l.rot));
                    Ok(())
                })?;
                Value::Null
            }
            "unlink" => {
                self.s.change(|d| Ok(d.links.retain(|l| q["id"] != l.id)))?;
                Value::Null
            }
            "merge" => {
                let (base, theirs) = (Doc::parse(text("base"))?, Doc::parse(text("theirs"))?);
                json!(self.s.change(|d| {
                    let (m, both) = merge::merge(&base, d, &theirs)?;
                    *d = m;
                    Ok(both)
                })?)
            }
            "import" => match text("format") {
                "ifc" => {
                    self.s = Session::open(import::ifc(text("text"))?);
                    self.state()
                }
                "dxf" => json!(self.s.change(|d| import::dxf(d, text("text"), level, q["unit"].as_f64().unwrap_or(0.0), text("walls")))?.len()),
                f => return Err(format!("unknown format {f}")),
            },
            // ── working things out
            "analysis" => to(&analysis::run(&self.s.doc, q["live"].as_f64().or_else(|| self.s.doc.info.get("live").and_then(Value::as_f64)).unwrap_or(2.5).clamp(0.0, 100.0))?)?,
            "energy" => to(&energy::year(&self.s.doc)?)?,
            "weather" => crate::weather::about(&self.s.doc),
            "weatherIn" => {
                let f = match text("text") { "" => None, t => Some(std::sync::Arc::new(crate::weather::epw(t)?)) };
                self.s.change(|d| { d.weather = f; Ok(()) })?;
                Value::Null
            }
            "sun" => {
                let (up, az, way) = energy::towards(&self.s.doc, q["day"].as_f64().unwrap_or(172.0), q["hour"].as_f64().unwrap_or(12.0));
                json!({ "up": up, "az": az, "way": way })
            }
            "sunlight" => json!(energy::sunlight(&self.s.doc, q["day"].as_f64().unwrap_or(355.0))),
            "earthwork" => {
                let d = &self.s.doc;
                let e = list.first().and_then(|i| d.elems.get(i)).filter(|e| e.cat == "terrain").ok_or("choose a terrain")?;
                json!(terrain::earthwork(d, e))
            }
            "script" => {
                let s: script::Script = serde_json::from_value(q["script"].clone()).map_err(|e| e.to_string())?;
                Value::Object(self.s.change(|d| script::run(d, &s))?)
            }
            "aiEditQuestion" => json!(ai::edit_question(&self.s.doc, &list, level, text("language") != "en")),
            "aiEdit" => {
                let (say, n) = self.s.change(|d| ai::edit_run(d, text("answer")))?;
                json!({ "say": say, "steps": n })
            }
            "rotate" => {
                let (c, a) = (point(&q["center"])?, q["angle"].as_f64().ok_or("an angle is missing")?);
                self.s.change(|d| Ok(edit::rotate(d, &list, c, a)))?;
                Value::Null
            }
            "mirror" => {
                let (a, b) = (point(&q["a"])?, point(&q["b"])?);
                json!(self.s.change(|d| {
                    let made = edit::copy(d, &list, None, 0.0, |p| {
                        let (f, _) = line_hit(p, (b - a).left(), a, b - a).map_or((p, 0.0), |(t, s)| (p + (b - a).left() * t, s));
                        f * 2.0 - p
                    });
                    // Layers and swings change sides in a mirror.
                    for id in &made {
                        let Some(e) = d.elems.get(id) else { continue };
                        let key = if e.cat == "wall" || e.host.is_some() { "flip" } else { continue };
                        let v = !d.flag(e, key);
                        d.elems.get_mut(id).unwrap().p.insert(key.into(), v.into());
                    }
                    Ok(made)
                })?)
            }
            "rooms" => {
                let english = text("names") == "en";
                json!(self.s.change(|d| {
                    let new = rooms::fill(d, level);
                    if english {
                        gen::in_english(d);
                    }
                    Ok(new)
                })?)
            },
            // ── levels, grids, types, kept views
            "level" => {
                let (z, name) = (q["z"].as_f64(), q["name"].as_str().map(String::from));
                json!(self.s.change(|d| {
                    let id = if level == 0 {
                        let id = d.fresh();
                        let top = d.levels.last().map_or(0.0, |l| l.z + 3300.0);
                        let n = d.levels.iter().filter(|l| l.z >= 0.0).count() + 1;
                        d.levels.push(Level { id, name: format!("{n}F"), z: top });
                        id
                    } else {
                        level
                    };
                    let l = d.levels.iter_mut().find(|l| l.id == id).ok_or("no such level")?;
                    l.z = z.filter(|z| z.is_finite()).unwrap_or(l.z);
                    if let Some(n) = name {
                        l.name = n;
                    }
                    d.sort_levels();
                    Ok(id)
                })?)
            }
            "dropLevel" => {
                self.s.change(|d| {
                    if d.levels.len() < 2 {
                        return Err("the last level stays".into());
                    }
                    let gone: Vec<Id> = d.elems.values().filter(|e| e.level == level).map(|e| e.id).collect();
                    d.remove(&gone);
                    d.levels.retain(|l| l.id != level);
                    Ok(())
                })?;
                Value::Null
            }
            "grid" => {
                let (a, b) = (point(&q["a"])?, point(&q["b"])?);
                json!(self.s.change(|d| {
                    let id = d.fresh();
                    let name = if text("name").is_empty() { (d.grids.len() + 1).to_string() } else { text("name").into() };
                    d.grids.push(Grid { id, name, a, b });
                    Ok(id)
                })?)
            }
            "type" => {
                let t: EType = serde_json::from_value(q["type"].clone()).map_err(|e| e.to_string())?;
                if category(&t.cat).is_none() || t.id.is_empty() || t.layers.iter().any(|l| !(0.0..5000.0).contains(&l.t)) {
                    return Err("the type is not valid".into());
                }
                self.s.change(|d| {
                    match d.types.iter_mut().find(|o| o.id == t.id) {
                        Some(o) => *o = t,
                        None => d.types.push(t),
                    }
                    Ok(())
                })?;
                Value::Null
            }
            "dropType" => {
                self.s.change(|d| {
                    if d.elems.values().any(|e| e.ty == text("id")) {
                        return Err("it is in use".into());
                    }
                    d.types.retain(|t| t.id != text("id"));
                    Ok(())
                })?;
                Value::Null
            }
            "dropGrid" => {
                self.s.change(|d| Ok(d.grids.retain(|g| q["id"] != g.id)))?;
                Value::Null
            }
            "views" => {
                let v = q["views"].as_array().cloned().unwrap_or_default();
                self.s.change(|d| {
                    d.views = v;
                    Ok(())
                })?;
                Value::Null
            }
            // ── drawings, tables, checks
            "plan" => to(&views::plan(&self.s.doc, level))?,
            "section" => to(&views::section(&self.s.doc, point(&q["a"])?, point(&q["b"])?, q["depth"].as_f64().unwrap_or(20_000.0)))?,
            "elevation" => to(&views::elevation(&self.s.doc, text("side")))?,
            "schedule" => to(&schedule::of(&self.s.doc, text("cat")))?,
            "check" => to(&check::model(&self.s.doc))?,
            "clash" => {
                let set = |k: &str| q[k].as_array().map(|a| a.iter().filter_map(Value::as_str).collect::<Vec<_>>()).unwrap_or_default();
                to(&check::clashes(&self.s.doc, &set("a"), &set("b")))?
            }
            "scene" => return Ok(Answer::Bytes(self.scene(q))),
            "asset" => {
                let a = assets::find(text("id")).ok_or("no such piece")?;
                return Ok(Answer::Bytes(pack(vec![(0, assets::mesh(a, a.size))], vec![], &self.s.doc)));
            }
            // ── files
            "export" => {
                let d = &self.s.doc;
                return Ok(Answer::Bytes(match text("format") {
                    "ifc" => export::ifc(d).into_bytes(),
                    "glb" => export::glb(d),
                    "stl" => export::stl(d),
                    "obj" => export::obj(d).0.into_bytes(),
                    "mtl" => export::obj(d).1.into_bytes(),
                    // The view on the screen, or a plan.
                    "dxf" => export::dxf(&sheet::drawing(d, &if q["view"].is_object() { q["view"].clone() } else { json!({"kind": "plan", "level": level}) }, &look(q))).into_bytes(),
                    "gbxml" => crate::gbxml::write(d)?.into_bytes(),
                    f => return Err(format!("unknown format {f}")),
                }));
            }
            // ── making buildings
            "aiQuestion" => json!({ "system": ai::instructions(text("language") != "en"), "schema": ai::schema() }),
            "aiOffline" => to(&ai::offline(text("wish")))?,
            "aiRead" => to(&ai::read(text("answer"))?)?,
            "generate" => {
                let s: gen::Scheme = serde_json::from_value(q["scheme"].clone()).map_err(|e| e.to_string())?;
                let mut made = gen::build(&s)?;
                if text("names") == "en" {
                    gen::in_english(&mut made);
                }
                // One step back brings the building from before.
                self.s.change(|d| {
                    *d = made;
                    Ok(())
                })?;
                self.state()
            }
            other => return crate::calls::call(&mut self.s, other, q),
        };
        Ok(Answer::Json(v))
    }

    fn fits(&self, e: &Elem) -> Result<(), String> {
        let d = &self.s.doc;
        let kind = category(&e.cat).ok_or("unknown category")?.3;
        if e.path.iter().any(|p| !p.x.is_finite() || !p.y.is_finite() || p.x.abs() > 1e8 || p.y.abs() > 1e8) {
            return Err("a point is missing".into());
        }
        let known = d.components.iter().any(|c| c.id == e.ty && e.cat == "asset") || d.ty(&e.ty).is_some_and(|t| t.cat == e.cat) || e.cat == "asset" && assets::find(&e.ty).is_some() || matches!(e.cat.as_str(), "room" | "rebar" | "note" | "solid" | "shaft" | "divider" | "area" | "lot" | "load" | "image");
        if !known {
            return Err(format!("unknown type {}", e.ty));
        }
        match kind {
            "roof" if !e.host.and_then(|h| d.elems.get(&h)).is_some_and(|r| r.cat == "roof") || e.path.is_empty() => Err("it needs a roof".into()),
            "run" if !e.host.and_then(|h| d.elems.get(&h)).is_some_and(|r| crate::runs::is_run(&r.cat)) => Err("it needs a duct or a pipe".into()),
            "hosted" | "host" if !e.host.is_some_and(|h| d.elems.contains_key(&h)) => Err("it needs a wall".into()),
            "area" if e.cat == "form" && d.text(e, "form") == "sweep" && e.path.len() > 1 => Ok(()),
            "line" if e.path.len() < 2 || e.path[0].dist(e.path[1]) < 10.0 => Err("the line is too short".into()),
            "area" if e.path.len() < 3 || area(&e.path) < 100.0 => Err("the outline is too small".into()),
            "point" if e.path.is_empty() => Err("a point is missing".into()),
            "line" | "area" | "point" if d.level(e.level).is_none() => Err("no such level".into()),
            _ => Ok(()),
        }
    }

    /// An element with everything the properties panel shows.
    fn describe(&self, e: &Elem) -> Value {
        let d = &self.s.doc;
        const KEYS: &[&str] = &["width", "depth", "height", "sill", "at", "offset", "slope", "overhang", "peak", "tread", "riser", "rot", "panel", "row", "fin", "fall", "rise", "thick", "gap", "sashes", "leaves", "bulge", "dir", "fascia", "gutter", "bar", "tie", "cover", "count", "bolt", "rows", "end", "step", "base", "batter", "load", "flow", "phase", "gone", "off", "height2", "offset2", "scale", "turn", "dx", "dy", "top", "steps", "arc", "mullion", "flat", "edgeWidth", "fx", "fy", "fz", "ratio", "maxCoverage", "maxRatio", "lean", "cut", "curb", "cols", "lap", "sheetWidth", "sheetLength", "insul", "lining", "length", "angle", "accessible", "first", "storeys", "loss", "module", "railHeight", "size"];
        let mut p: BTreeMap<&str, f64> = KEYS.iter().filter(|k| d.val(e, k).is_some() || fallback(&e.cat, k) != 0.0).map(|k| (*k, d.num(e, k))).collect();
        if let (true, Some(a)) = (e.cat == "asset", assets::find(&e.ty)) {
            let s = build::asset_size(d, e, a);
            p.extend([("width", s[0]), ("depth", s[1]), ("height", s[2]), ("rot", d.num(e, "rot"))]);
        }
        let own = d.components.iter().find(|c| e.cat == "asset" && c.id == e.ty).and_then(|c| component::values(c, &e.p).ok());
        if own.is_some() {
            p.insert("rot", d.num(e, "rot"));
        }
        let len: f64 = if matches!(e.cat.as_str(), "wall" | "curtain") { d.track(e).len() } else { e.path.windows(2).map(|s| s[0].dist(s[1])).sum() };
        let m = build::element(d, e, &build::Joins::new(d));
        json!({ "elem": e, "values": p, "component": own, "panels": if e.cat == "curtain" { Some(build::panels(d, e)) } else { None }, "own": e.p.keys().collect::<Vec<_>>(), "length": len, "area": if e.cat == "room" { rooms::net_area(d, e.level, &e.path) } else { area(&e.path) }, "volume": m.volume().abs(), "bounds": m.bounds().map(|b| [b.0, b.1]) })
    }

    fn state(&self) -> Value {
        let d = &self.s.doc;
        let mut count: BTreeMap<&str, usize> = BTreeMap::new();
        for e in d.elems.values() {
            *count.entry(e.cat.as_str()).or_default() += 1;
        }
        let (undo, redo) = self.s.steps();
        json!({ "name": d.name, "info": d.info, "levels": d.levels, "grids": d.grids, "types": d.types, "views": d.views, "components": d.components, "groups": d.groups, "links": d.links.iter().map(|l| json!({"id": l.id, "name": l.name, "x": l.at.x, "y": l.at.y, "z": l.z, "rot": l.rot})).collect::<Vec<_>>(), "count": count, "clouds": d.clouds.iter().map(|c| json!({"id": c.id, "name": c.name, "x": c.at.x, "y": c.at.y, "z": c.z, "rot": c.rot, "points": c.len()})).collect::<Vec<_>>(), "materials": crate::rules::materials(d), "undo": undo, "redo": redo })
    }

    /// The model for the 3D view. `hide`: categories, `only`: a level, `skip`: elements left out,
    /// `look`: phases, options and filters, `tint`: {element: "#rrggbb"}. A colour stands where a material would.
    fn scene(&self, q: &Value) -> Vec<u8> {
        let look = look(q);
        let see = seen::seen(&self.s.doc, &look);
        let d: &Doc = &see;
        let hide: Vec<&str> = q["hide"].as_array().map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
        let only = q["only"].as_u64().map(|l| l as Id);
        let skip = ids(&json!({ "ids": q["skip"] }));
        let joins = build::Joins::new(d);
        // `box`: only what lies between two corners. `explode`: every level so much higher than the one below.
        let limits = serde_json::from_value::<Option<([f64; 3], [f64; 3])>>(q["box"].clone()).ok().flatten();
        let lift = q["explode"].as_f64().filter(|v| *v > 0.0 && *v < 1e6).unwrap_or(0.0);
        let gap = q["apart"].as_f64().unwrap_or(0.0).clamp(0.0, 5000.0);
        let raise = |level: Id| lift * d.levels.iter().position(|l| l.id == level).unwrap_or(0) as f64;
        let solid = |e: &Elem| if look.parts && e.p.contains_key("parts") { crate::parts::apart(d, e, &joins, gap) } else if build::is_void(d, e) { crate::forms::body(d, e) } else { build::element(d, e, &joins) };
        let (mut solids, mut pieces): (Vec<(Id, Mesh)>, BTreeMap<String, (Mesh, Vec<[f32; 5]>)>) = (vec![], BTreeMap::new());
        for e in d.elems.values() {
            let level = e.host.and_then(|h| d.elems.get(&h)).map_or(e.level, |h| h.level);
            if hide.contains(&e.cat.as_str()) || only.is_some_and(|l| l != level) || skip.contains(&e.id) {
                continue;
            }
            let tint = q["tint"][e.id.to_string()].as_str().map(String::from).or_else(|| seen::color(d, e, &look));
            if let Some(c) = tint {
                let mut m = solid(e);
                m.map(|p| [p[0], p[1], p[2] + raise(level)]);
                solids.push((e.id, Mesh { tris: BTreeMap::from([(c, m.tris.into_values().flatten().collect())]), edges: m.edges }));
                continue;
            }
            // Furniture repeats: its shape goes out once, with all its places.
            if let (true, Some(a), Some(c)) = (e.cat == "asset" && limits.is_none(), assets::find(&e.ty), e.path.first()) {
                let s = build::asset_size(d, e, a);
                let z = raise(level) + d.base(e) + if e.p.contains_key("offset") { 0.0 } else { a.lift };
                let place = [c.x as f32, c.y as f32, z as f32, d.num(e, "rot").to_radians() as f32, f32::from_bits(e.id)];
                pieces.entry(format!("{} {s:?}", e.ty)).or_insert_with(|| (assets::mesh(a, s), vec![])).1.push(place);
            } else {
                let mut m = solid(e);
                if lift > 0.0 {
                    m.map(|p| [p[0], p[1], p[2] + raise(level)]);
                }
                solids.push((e.id, m));
            }
        }
        if only.is_none() {
            solids.extend(build::linked(d));
        }
        if let Some((lo, hi)) = limits {
            solids = solids.into_iter().map(|(i, m)| (i, crate::csg::in_box(&m, lo, hi, None))).filter(|s| s.1.count() > 0).collect();
        }
        pack(solids, pieces.into_values().collect(), d)
    }
}

/// Header length (u32), header (JSON, padded), then numbers. Triangles are grouped by material:
/// x y z of three points each (f32, mm), and the element of each triangle (u32).
fn pack(solids: Vec<(Id, Mesh)>, pieces: Vec<(Mesh, Vec<[f32; 5]>)>, d: &Doc) -> Vec<u8> {
    let mut data: Vec<u8> = vec![];
    let mut group = |solids: &[(Id, &Mesh)]| {
        let mut by: BTreeMap<&str, (Vec<u8>, Vec<u8>)> = BTreeMap::new();
        let mut edges = vec![];
        for (id, m) in solids {
            for (mat, tris) in &m.tris {
                let g = by.entry(mat).or_default();
                for t in tris {
                    t.iter().flatten().for_each(|v| g.0.extend((*v as f32).to_le_bytes()));
                    g.1.extend(id.to_le_bytes());
                }
            }
            m.edges.iter().flatten().flatten().for_each(|v| edges.extend((*v as f32).to_le_bytes()));
        }
        let mut parts = vec![];
        for (mat, (pos, own)) in by {
            let (at, n) = (data.len(), own.len() / 4);
            data.extend(pos);
            data.extend(own);
            parts.push(json!({ "mat": mat, "at": at, "n": n }));
        }
        let at = data.len();
        let n = edges.len() / 24;
        data.extend(edges);
        json!({ "parts": parts, "edges": { "at": at, "n": n } })
    };
    let main = group(&solids.iter().map(|(i, m)| (*i, m)).collect::<Vec<_>>());
    let mut inst = vec![];
    for (m, _) in &pieces {
        inst.push(group(&[(0, m)]));
    }
    for (i, (_, places)) in pieces.iter().enumerate() {
        inst[i]["places"] = json!({ "at": data.len(), "n": places.len() });
        places.iter().flatten().for_each(|v| data.extend(v.to_le_bytes()));
    }
    let mut head = json!({ "main": main, "pieces": inst, "levels": d.levels }).to_string().into_bytes();
    // With the length and the leading zero the numbers start at a multiple of four.
    while (head.len() + 5) % 4 != 0 {
        head.push(b' ');
    }
    let mut out = (head.len() as u32).to_le_bytes().to_vec();
    out.extend(head);
    out.extend(data);
    out
}
