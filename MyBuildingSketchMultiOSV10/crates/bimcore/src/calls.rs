//! More calls of the page (see `api`): editing tools, rules, parts, tables, comparing, scans, issues.
use crate::api::Answer;
use crate::edit::Session;
use crate::geom::*;
use crate::model::*;
use crate::{analysis, bcf, cloud, compare, import, parts, rules, search, spaces, tables, tools, travel};
use serde_json::{json, Value};

fn to<T: serde::Serialize>(v: &T) -> Result<Value, String> {
    serde_json::to_value(v).map_err(|e| e.to_string())
}

pub fn call(s: &mut Session, name: &str, q: &Value) -> Result<Answer, String> {
    let text = |k: &str| q[k].as_str().unwrap_or("");
    let num = |k: &str, or: f64| q[k].as_f64().filter(|v| v.is_finite() && v.abs() < 1e8).unwrap_or(or);
    let id = |k: &str| q[k].as_u64().map(|i| i as Id).ok_or_else(|| "nothing chosen".to_string());
    let at = |k: &str| serde_json::from_value::<P2>(q[k].clone()).ok().filter(|p| p.x.is_finite() && p.y.is_finite()).ok_or_else(|| "a point is missing".to_string());
    let list: Vec<Id> = q["ids"].as_array().into_iter().flatten().filter_map(|i| i.as_u64().map(|i| i as Id)).collect();
    let level = q["level"].as_u64().unwrap_or(0) as Id;
    let yes = |k: &str| q[k] == true;
    let words = |k: &str| q[k].as_array().into_iter().flatten().filter_map(Value::as_str).collect::<Vec<_>>();
    // The live load of rooms whose use says nothing: asked for, or that of the project.
    let live = |d: &Doc| q["live"].as_f64().or_else(|| d.info.get("live").and_then(Value::as_f64)).filter(|v| v.is_finite()).unwrap_or(2.5).clamp(0.0, 100.0);
    let spec = || serde_json::from_value::<tables::Spec>(q["spec"].clone()).map_err(|e| e.to_string());
    let bytes = |k: &str| cloud::unbase64(q[k].as_str().unwrap_or("")).filter(|b| !b.is_empty()).ok_or_else(|| "the file is empty".to_string());
    Ok(Answer::Json(match name {
        // ── lines meet, move and split
        "align" => { let (o, p) = (id("to")?, at("at")?); json!(s.change(|d| tools::align(d, o, p, &list, yes("lock")))?) }
        "offset" => json!(s.change(|d| tools::offset_by(d, &list, num("by", 0.0), yes("copy")))?),
        // ── services: dampers where ducts pass fire walls, wires of a level drawn from board to outlet
        "dampers" => json!(s.change(|d| Ok(crate::runs::dampers(d)))?),
        "wires" => json!(s.change(|d| Ok(crate::runs::wires(d, level)))?),
        // ── walls up to the roof above them, or their own height again
        "attach" => {
            let on = !yes("off");
            json!(s.change(|d| {
                let mut n = 0;
                for i in &list {
                    let Some(e) = d.elems.get_mut(i).filter(|e| matches!(e.cat.as_str(), "wall" | "curtain")) else { continue };
                    if on {
                        // Its own height counts again where no roof is, and when it is let go.
                        let own = e.p.get("height").cloned().unwrap_or_else(|| fallback(&e.cat, "height").into());
                        e.p.entry("free").or_insert(own);
                        e.p.insert("attach".into(), q["to"].as_u64().map_or(true.into(), Value::from));
                    } else { e.p.remove("attach"); e.p.remove("tops"); if let Some(h) = e.p.remove("free") { e.p.insert("height".into(), h); } }
                    n += 1;
                }
                if n == 0 { Err("choose walls".into()) } else { Ok(n) }
            })?)
        }
        // ── drawing
        "details" => crate::drafting::details(),
        "eaves" => { let e = s.doc.elems.get(&(q["id"].as_u64().unwrap_or(0) as u32)).filter(|e| e.cat == "roof").ok_or("it needs a roof")?; json!(crate::roofs::eaves(&s.doc, e)) }
        "decals" => json!(crate::drafting::decals(&s.doc)),
        "splitPlan" => json!(s.change(|d| crate::drafting::split(d, level, num("cols", 2.0) as usize, num("rows", 1.0) as usize))?),
        "survey" => { let p = at("at")?; let (e, n) = crate::drafting::survey(&s.doc, p); json!([e, n, crate::drafting::datum(&s.doc)]) }
        // ── standards of another project
        "transfer" => {
            let from = Doc::parse(text("text"))?;
            let w = words("what");
            json!(s.change(|d| Ok(crate::standards::transfer(d, &from, &w, yes("over"))))?)
        }
        "corner" => { let (a, b, pa, pb) = (id("a")?, id("b")?, at("pa")?, at("pb")?); s.change(|d| tools::corner(d, a, pa, b, pb))?; Value::Null }
        "extend" => { let (o, e, p) = (id("to")?, id("id")?, at("at")?); s.change(|d| tools::extend(d, o, e, p))?; Value::Null }
        "split" => { let (e, p) = (id("id")?, at("at")?); json!(s.change(|d| tools::split(d, e, p, num("gap", 0.0)))?) }
        "round" => { let (a, b, pa, pb) = (id("a")?, id("b")?, at("pa")?, at("pb")?); json!(s.change(|d| tools::round(d, a, pa, b, pb, num("r", 1000.0)))?) }
        "join" => json!(s.change(|d| tools::join(d, &list))?),
        "match" => { let f = id("from")?; json!(s.change(|d| tools::match_type(d, f, &list, yes("all")))?) }
        "similar" => json!(tools::similar(&s.doc, id("id")?, yes("here"))),
        "faces" => json!(s.doc.elems.get(&id("id")?).map(|e| crate::forms::coverable(&s.doc, e)).ok_or("no such element")?),
        // ── one part of the review: {problems, report}
        "review" => { let (l, r) = crate::review::part(&s.doc, text("of"), live(&s.doc))?; json!({ "problems": l, "report": r }) }
        // ── the structure sized by its analysis; a copy of the building that was worked on elsewhere
        // `settle`: a building that was just generated, whose ducts and pipes then go under the beams it has.
        "strengthen" => to(&s.change(|d| {
            let r = crate::size::size(d, live(d), 14)?;
            if q["settle"].as_bool().unwrap_or(false) {
                crate::gen::settle(d);
            }
            Ok(r)
        })?)?,
        // What the structure is designed for, with what the place gives where nothing is set.
        "basis" => to(&crate::structure::Basis::of(&s.doc, live(&s.doc)))?,
        // Walls and roofs as warm as they have to be where the project stands: how many types changed.
        "insulate" => json!(s.change(|d| Ok(crate::energy::insulate(d)))?),
        "adopt" => { let new = Doc::parse(text("text"))?; s.change(|d| { *d = new; Ok(()) })?; Value::Null }
        // ── rules of the project
        "materials" => json!(rules::materials(&s.doc)),
        "globals" => to(&rules::globals(&s.doc)?)?,
        // {key: formula}; an empty formula lets the value go free again.
        "formula" => {
            s.change(|d| {
                for i in &list {
                    let e = d.elems.get_mut(i).ok_or("no such element")?;
                    let mut m = e.p.get("=").and_then(Value::as_object).cloned().unwrap_or_default();
                    if text("formula").trim().is_empty() { m.remove(text("key")); } else { m.insert(text("key").into(), text("formula").into()); }
                    if m.is_empty() { e.p.remove("="); } else { e.p.insert("=".into(), m.into()); }
                }
                Ok(())
            })?;
            Value::Null
        }
        "unused" => json!(if yes("drop") { s.change(|d| Ok(rules::unused(d, true)))? } else { rules::unused(&mut s.doc, false) }),
        // ── parts and assemblies
        "divide" => json!(s.change(|d| parts::divide(d, &list, num("width", 0.0), num("height", 0.0), q["layers"] != false))?),
        "undivide" => { s.change(|d| { list.iter().for_each(|i| { if let Some(e) = d.elems.get_mut(i) { e.p.remove("parts"); } }); Ok(()) })?; Value::Null }
        "pieces" => {
            let joins = crate::build::Joins::new(&s.doc);
            let e = s.doc.elems.get(list.first().unwrap_or(&0)).ok_or("nothing chosen")?;
            json!(parts::of(&s.doc, e, &joins).iter().map(|p| json!({"name": p.name, "material": p.material, "volume": p.mesh.volume().abs() / 1e9})).collect::<Vec<_>>())
        }
        // ── structure
        "combos" => to(&analysis::combos(&s.doc))?,
        // ── rooms
        "spaces" => to(&spaces::loads(&s.doc))?,
        "outlets" => json!(s.change(|d| Ok(spaces::outlets(d, level)))?),
        "connect" => json!(s.change(|d| spaces::connect(d, &list))?),
        "areas" => json!(s.change(|d| Ok(spaces::areas(d, level)))?),
        "ratios" => to(&spaces::ratios(&s.doc))?,
        "ways" => to(&travel::rooms(&s.doc, level)?)?,
        "way" => {
            let goals: Vec<P2> = q["to"].as_array().into_iter().flatten().filter_map(|p| serde_json::from_value(p.clone()).ok()).collect();
            let (length, path) = travel::Field::new(&s.doc, level, &goals)?.way(at("at")?).ok_or("there is no way from here")?;
            json!({ "length": length, "path": path })
        }
        // ── tables of one's own
        "table" => to(&tables::grid(&s.doc, &spec()?)?)?,
        "cell" => { s.change(|d| tables::write(d, &list, text("key"), text("text")))?; Value::Null }
        "tableOut" => return Ok(Answer::Bytes(tables::csv(&s.doc, &spec()?)?.into_bytes())),
        "tableIn" => json!(s.change(|d| tables::take(d, text("text")))?),
        // ── other versions, other buildings
        "compare" => {
            let other = Doc::parse(text("text"))?;
            to(&compare::compare(&other, &s.doc))?
        }
        "copyWatched" => { let l = id("link")?; let c = words("cats"); json!(s.change(|d| compare::copy_watched(d, l, &c))?) }
        "watched" => to(&if yes("follow") { s.change(|d| Ok(compare::watched(d, true)))? } else { compare::watched(&mut s.doc, false) })?,
        // A newer file of a linked building takes the place of the old one.
        "relink" => {
            let l = id("link")?;
            let doc = if text("format") == "ifc" { import::ifc(text("text"))? } else { Doc::parse(text("text"))? };
            s.change(|d| { d.links.iter_mut().find(|x| x.id == l).ok_or("no such link")?.doc = std::sync::Arc::new(Doc { links: vec![], ..doc }); Ok(()) })?;
            Value::Null
        }
        // ── scans
        "scan" => {
            let p = cloud::read(text("name"), &bytes("data")?, num("unit", 0.0), num("most", 300_000.0) as usize)?;
            let n = p.pos.len() / 3;
            let i = s.change(|d| { let id = d.fresh(); d.clouds.push(cloud::Cloud { id, name: text("name").into(), data: std::sync::Arc::new(p), at: P2::default(), z: 0.0, rot: 0.0 }); Ok(id) })?;
            json!({ "id": i, "points": n })
        }
        "moveScan" => {
            let i = id("id")?;
            s.change(|d| { let c = d.clouds.iter_mut().find(|c| c.id == i).ok_or("no such scan")?; (c.at, c.z, c.rot) = (p2(num("x", c.at.x), num("y", c.at.y)), num("z", c.z), num("rot", c.rot)); Ok(()) })?;
            Value::Null
        }
        "dropScan" => { let i = id("id")?; s.change(|d| { d.clouds.retain(|c| c.id != i); Ok(()) })?; Value::Null }
        // x y z (f32, mm) and r g b 0 of every point.
        "scanPoints" => {
            let i = id("id")?;
            let c = s.doc.clouds.iter().find(|c| c.id == i).ok_or("no such scan")?;
            let mut out = Vec::with_capacity(c.len() * 16);
            for k in 0..c.len() {
                c.place(k).iter().for_each(|v| out.extend((*v as f32).to_le_bytes()));
                out.extend(&c.data.rgb[k * 3..k * 3 + 3]);
                out.push(255);
            }
            return Ok(Answer::Bytes(out));
        }
        // ── together with others
        "share" => { s.share(yes("on")); Value::Null }
        "absorb" => { let (base, theirs) = (Doc::parse(text("base"))?, Doc::parse(text("theirs"))?); json!(s.absorb(&base, &theirs)?) }
        // ── issues
        "issues" => to(&bcf::issues(&s.doc))?,
        "setIssues" => {
            let l: Vec<bcf::Issue> = serde_json::from_value(q["issues"].clone()).map_err(|e| e.to_string())?;
            let l = to(&bcf::ready(l))?;
            s.change(|d| { d.info.insert("issues".into(), l); Ok(()) })?;
            to(&bcf::issues(&s.doc))?
        }
        "bcfOut" => return Ok(Answer::Bytes(bcf::write(&s.doc))),
        "bcfIn" => {
            let new = bcf::read(&s.doc, &bytes("data")?)?;
            let n = new.len();
            // An issue that is already here takes over what the file says.
            let mut l = bcf::issues(&s.doc);
            for i in new {
                match l.iter_mut().find(|o| o.guid == i.guid) { Some(o) => *o = i, None => l.push(i) }
            }
            let l = to(&l)?;
            s.change(|d| { d.info.insert("issues".into(), l); Ok(()) })?;
            json!(n)
        }
        // ── alternatives
        "search" => {
            let w: search::Wish = serde_json::from_value(q["wish"].clone()).map_err(|e| e.to_string())?;
            json!(search::run(&w)?.iter().map(|f| { let mut v = json!(f); v["outline"] = json!(search::outline(&f.scheme)); v }).collect::<Vec<_>>())
        }
        other => return Err(format!("unknown call {other}")),
    }))
}
