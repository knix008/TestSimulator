//! package limits: writing a slide's animations into a PowerPoint 97-2003 file as the PowerPoint
//! 2002+ time-node tree ([MS-PPT] `___PPT10` programmable tag: ExtTimeNodeContainer 0xF144,
//! TimeNodeAtom 0xF127, TimePropertyList 0xF13D, TimeConditionContainer 0xF125, behaviours).
//! The tree is the binary form of PresentationML's `p:timing`: the PPTX writer's timing XML
//! (`pptx::timing::timing_full`) is converted element by element. Behaviours covered: set,
//! animEffect (filters), anim (property animation with time / value / formula lists), animScale,
//! animRot; colour, motion-path and media behaviours are left out (the effect itself is kept).

use serde_json::Value;
use std::collections::HashMap;

const NS: &str = "xmlns:p=\"http://schemas.openxmlformats.org/presentationml/2006/main\"";

fn rec(ver: u16, inst: u16, ty: u16, body: &[u8]) -> Vec<u8> {
    let mut v = Vec::with_capacity(body.len() + 8);
    v.extend_from_slice(&((inst << 4) | ver).to_le_bytes());
    v.extend_from_slice(&ty.to_le_bytes());
    v.extend_from_slice(&(body.len() as u32).to_le_bytes());
    v.extend_from_slice(body);
    v
}
fn cont(ty: u16, inst: u16, parts: &[Vec<u8>]) -> Vec<u8> {
    rec(0xF, inst, ty, &parts.concat())
}
/// TimeVariant: int (type 1), float (type 2) or string (type 3, UTF-16 + NUL).
fn tv_int(inst: u16, v: i32) -> Vec<u8> {
    rec(0, inst, 0xF142, &[&[1u8][..], &v.to_le_bytes()].concat())
}
fn tv_flt(inst: u16, v: f32) -> Vec<u8> {
    rec(0, inst, 0xF142, &[&[2u8][..], &v.to_le_bytes()].concat())
}
fn tv_str(inst: u16, v: &str) -> Vec<u8> {
    let mut b = vec![3u8];
    for u in v.encode_utf16().chain(std::iter::once(0)) {
        b.extend_from_slice(&u.to_le_bytes());
    }
    rec(0, inst, 0xF142, &b)
}
fn visual_shape(spid: u32) -> Vec<u8> {
    cont(0xF13C, 0, &[rec(0, 0, 0x2AFB, &[0u32.to_le_bytes(), 1u32.to_le_bytes(), spid.to_le_bytes(), u32::MAX.to_le_bytes(), u32::MAX.to_le_bytes()].concat())])
}
fn event_code(e: &str) -> u32 {
    match e {
        "onBegin" => 1,
        "onEnd" => 2,
        "begin" => 3,
        "end" => 4,
        "onClick" => 5,
        "onDblClick" => 6,
        "onMouseOver" => 7,
        "onMouseOut" => 8,
        "onNext" => 9,
        "onPrev" => 10,
        "onStopAudio" => 11,
        _ => 0,
    }
}
fn cond(inst: u16, c: &crate::xml::Node) -> Vec<u8> {
    let delay: i32 = match c.attr("delay") {
        Some("indefinite") => -1,
        Some(v) => v.parse::<f64>().map(|v| v as i32).unwrap_or(0),
        None => 0,
    };
    let evt = c.attr("evt").map(event_code).unwrap_or(0);
    let sp = c.find("p:spTgt").and_then(|t| t.attr("spid")).and_then(|v| v.parse::<u32>().ok());
    let sld = c.find("p:sldTgt").is_some();
    let tn = c.child("p:tn").and_then(|t| t.attr("val")).and_then(|v| v.parse::<u32>().ok());
    // a runtime node reference (endSync): first 0, last 1, all 2
    let rtn = c.child("p:rtn").map(|r| match r.attr("val") {
        Some("last") => 1u32,
        Some("all") => 2,
        _ => 0,
    });
    let (obj, id) = if sp.is_some() || sld {
        (1u32, 0u32)
    } else if let Some(t) = tn {
        (2, t)
    } else if let Some(r) = rtn {
        (3, r)
    } else {
        (0, 0)
    };
    let mut parts = vec![rec(0, 0, 0xF128, &[obj.to_le_bytes(), evt.to_le_bytes(), id.to_le_bytes(), delay.to_le_bytes()].concat())];
    if let Some(s) = sp {
        parts.push(visual_shape(s));
    } else if sld {
        parts.push(cont(0xF13C, 0, &[rec(0, 0, 0x2B01, &1u32.to_le_bytes())]));
    }
    cont(0xF125, inst, &parts)
}
fn node_type_code(n: &str) -> Option<i32> {
    Some(match n {
        "clickEffect" => 1,
        "withEffect" => 2,
        "afterEffect" => 3,
        "mainSeq" => 4,
        "interactiveSeq" => 5,
        "clickPar" => 6,
        "withGroup" => 7,
        "afterGroup" => 8,
        "tmRoot" => 9,
        _ => return None,
    })
}
/// TimeBehaviorContainer of a p:cBhvr: attribute names and the target shape.
fn behaviour_common(cb: &crate::xml::Node) -> Vec<u8> {
    let names: Vec<String> = cb.child("p:attrNameLst").map(|l| l.children_named("p:attrName").map(|n| n.text()).collect()).unwrap_or_default();
    let mut flags = 0u32;
    if !names.is_empty() {
        flags |= 0x4;
    }
    if cb.attr("additive").is_some() {
        flags |= 0x1;
    }
    let mut parts = vec![rec(0, 0, 0xF133, &[flags.to_le_bytes(), [0u8; 4], [0u8; 4], [0u8; 4]].concat())];
    if !names.is_empty() {
        parts.push(cont(0xF13E, 1, &names.iter().map(|n| tv_str(0, n)).collect::<Vec<_>>()));
    }
    if let Some(sp) = cb.find("p:spTgt").and_then(|t| t.attr("spid")).and_then(|v| v.parse::<u32>().ok()) {
        parts.push(visual_shape(sp));
    }
    cont(0xF12A, 0, &parts)
}

/// One p:par / p:seq / behaviour element → ExtTimeNodeContainer (None: not representable).
fn tn_rec(el: &crate::xml::Node, grps: &HashMap<String, u32>) -> Option<Vec<u8>> {
    let tag = el.name.as_str();
    let (ctn, kind, cb) = match tag {
        "p:par" => (el.child("p:cTn")?, 0u32, None),
        "p:seq" => (el.child("p:cTn")?, 1, None),
        "p:set" | "p:animEffect" | "p:anim" | "p:animScale" | "p:animRot" | "p:animClr" => {
            let cb = el.child("p:cBhvr")?;
            (cb.child("p:cTn")?, 3, Some(cb))
        }
        _ => return None,
    };
    let fill = match ctn.attr("fill") {
        Some("remove") => Some(1u32),
        Some("freeze") => Some(2),
        Some("hold") => Some(3),
        Some("transition") => Some(4),
        _ => None,
    };
    let restart = match ctn.attr("restart") {
        Some("always") => Some(1u32),
        Some("whenNotActive") => Some(2),
        Some("never") => Some(3),
        _ => None,
    };
    let dur: Option<i32> = match ctn.attr("dur") {
        Some("indefinite") => Some(-1),
        Some(v) => v.parse::<f64>().ok().map(|v| v as i32),
        None => None,
    };
    let mut flags = 0u32;
    if fill.is_some() {
        flags |= 0x1;
    }
    if restart.is_some() {
        flags |= 0x2;
    }
    if kind != 0 {
        flags |= 0x8;
    }
    if dur.is_some() {
        flags |= 0x10;
    }
    let atom = rec(0, 0, 0xF127, &[0u32.to_le_bytes(), restart.unwrap_or(0).to_le_bytes(), kind.to_le_bytes(), fill.unwrap_or(0).to_le_bytes(), [0u8; 4], [0u8; 4], dur.unwrap_or(0).to_le_bytes(), flags.to_le_bytes()].concat());
    let mut props = Vec::new();
    if let Some(v) = ctn.attr("evtFilter") {
        props.push(tv_str(17, v));
    }
    if let Some(v) = ctn.attr("nodeType").and_then(node_type_code) {
        props.push(tv_int(20, v));
    }
    if let Some(v) = ctn.attr("presetID").and_then(|v| v.parse::<i32>().ok()) {
        props.push(tv_int(9, v));
    }
    if let Some(v) = ctn.attr("presetSubtype").and_then(|v| v.parse::<i32>().ok()) {
        props.push(tv_int(10, v));
    }
    if let Some(v) = ctn.attr("presetClass") {
        let c = match v {
            "entr" => 1,
            "exit" => 2,
            "emph" => 3,
            "path" => 4,
            "verb" => 5,
            "mediacall" => 6,
            _ => 0,
        };
        props.push(tv_int(11, c));
    }
    // build group: unique per effect of a shape (PowerPoint drops a second effect with the same one)
    if let Some(v) = ctn.attr("id").and_then(|i| grps.get(i)).map(|g| *g as i32).or_else(|| ctn.attr("grpId").and_then(|v| v.parse::<i32>().ok())) {
        props.push(tv_int(19, v));
    }
    let mut parts = vec![atom, cont(0xF13D, 0, &props)];
    if kind == 1 {
        parts.push(rec(0, 0, 0xF141, &[1u32.to_le_bytes(), 1u32.to_le_bytes(), 0u32.to_le_bytes(), 0u32.to_le_bytes(), 3u32.to_le_bytes()].concat()));
        for (l, inst) in [("p:nextCondLst", 3u16), ("p:prevCondLst", 4)] {
            for c in el.child(l).map(|x| x.children_named("p:cond").collect::<Vec<_>>()).unwrap_or_default() {
                parts.push(cond(inst, c));
            }
        }
        // an interactive sequence: PowerPoint repeats its trigger as the "next" condition
        if ctn.attr("nodeType") == Some("interactiveSeq") && el.child("p:nextCondLst").is_none() {
            if let Some(c) = ctn.child("p:stCondLst").and_then(|l| l.child("p:cond")) {
                parts.push(cond(3, c));
            }
        }
    }
    let mut conds = Vec::new();
    for (l, inst) in [("p:stCondLst", 1u16), ("p:endCondLst", 2)] {
        for c in ctn.child(l).map(|x| x.children_named("p:cond").collect::<Vec<_>>()).unwrap_or_default() {
            conds.push(cond(inst, c));
        }
    }
    if let Some(es) = ctn.child("p:endSync") {
        conds.push(cond(5, es));
    }
    // PowerPoint's order: conditions before the children of a group, after the behaviour of a behaviour node
    if cb.is_none() {
        parts.append(&mut conds);
    }
    if let Some(cb) = cb {
        let common = behaviour_common(cb);
        let b = match tag {
            "p:set" => {
                let v = el.find("p:strVal").and_then(|v| v.attr("val")).unwrap_or("visible").to_string();
                cont(0xF131, 0, &[rec(0, 0, 0xF13A, &[1u32.to_le_bytes(), 1u32.to_le_bytes()].concat()), tv_str(1, &v), common])
            }
            "p:animEffect" => {
                let out = el.attr("transition") == Some("out");
                cont(0xF12D, 0, &[rec(0, 0, 0xF136, &[3u32.to_le_bytes(), (out as u32).to_le_bytes()].concat()), tv_str(1, el.attr("filter").unwrap_or("fade")), common])
            }
            "p:anim" => {
                let calc = match el.attr("calcmode") {
                    Some("discrete") => 0u32,
                    Some("fmla") => 2,
                    _ => 1,
                };
                let vt = match el.attr("valueType") {
                    Some("str") => 0u32,
                    Some("clr") => 2,
                    _ => 1,
                };
                let mut tavs = Vec::new();
                for tav in el.child("p:tavLst").map(|l| l.children_named("p:tav").collect::<Vec<_>>()).unwrap_or_default() {
                    let tm = tav.attr("tm").and_then(|v| v.parse::<f64>().ok()).map(|v| (v / 100.0) as i32).unwrap_or(0);
                    tavs.push(rec(0, 0, 0xF143, &tm.to_le_bytes()));
                    let val = tav.child("p:val");
                    if let Some(f) = val.and_then(|v| v.find("p:fltVal")).and_then(|v| v.attr_f("val")) {
                        tavs.push(tv_flt(0, f as f32));
                    } else {
                        tavs.push(tv_str(0, val.and_then(|v| v.find("p:strVal")).and_then(|v| v.attr("val")).unwrap_or("")));
                    }
                    tavs.push(tv_str(1, tav.attr("fmla").unwrap_or("")));
                }
                cont(0xF12B, 0, &[rec(0, 0, 0xF134, &[calc.to_le_bytes(), 0x38u32.to_le_bytes(), vt.to_le_bytes()].concat()), cont(0xF13F, 0, &tavs), common])
            }
            "p:animScale" => {
                let by = el.child("p:by");
                let (bx, byy) = (by.and_then(|b| b.attr_f("x")).unwrap_or(100000.0) / 1000.0, by.and_then(|b| b.attr_f("y")).unwrap_or(100000.0) / 1000.0);
                let f = |v: f64| (v as f32).to_le_bytes();
                cont(0xF130, 0, &[rec(0, 0, 0xF139, &[1u32.to_le_bytes(), f(bx), f(byy), f(0.0), f(0.0), f(100.0), f(100.0), 1u32.to_le_bytes()].concat()), common])
            }
            "p:animClr" => {
                // TimeColorBehaviorAtom: "to" an RGB colour (colour model 0)
                let hex = el.child("p:to").and_then(|t| t.find("a:srgbClr")).and_then(|c| c.attr("val")).unwrap_or("000000");
                let ch = |i: usize| u32::from_str_radix(hex.get(i..i + 2).unwrap_or("00"), 16).unwrap_or(0);
                let mut atom = 4u32.to_le_bytes().to_vec();
                atom.extend_from_slice(&[0u8; 32]);
                for v in [0, ch(0), ch(2), ch(4)] {
                    atom.extend_from_slice(&v.to_le_bytes());
                }
                cont(0xF12C, 0, &[rec(0, 0, 0xF135, &atom), common])
            }
            _ => {
                // p:animRot: by in 60000ths of a degree → degrees
                let by = el.attr_f("by").unwrap_or(21600000.0) / 60000.0;
                cont(0xF12F, 0, &[rec(0, 0, 0xF138, &[1u32.to_le_bytes(), (by as f32).to_le_bytes(), 0f32.to_le_bytes(), 0f32.to_le_bytes(), 0u32.to_le_bytes()].concat()), common])
            }
        };
        parts.push(b);
        parts.append(&mut conds);
    }
    let kids = ctn.child("p:childTnLst").map(|l| l.elements().collect::<Vec<_>>()).unwrap_or_default();
    let had_kids = !kids.is_empty();
    let mut added = 0;
    for k in kids {
        // an empty main sequence (only triggered effects) is left out, as PowerPoint does
        if k.child("p:cTn").map(|c| c.attr("nodeType") == Some("mainSeq") && c.child("p:childTnLst").map(|l| l.elements().count() == 0).unwrap_or(true)).unwrap_or(false) {
            continue;
        }
        if let Some(r) = tn_rec(k, grps) {
            parts.push(r);
            added += 1;
        }
    }
    // an effect (or group) none of whose behaviours could be written is left out: PowerPoint drops
    // the rest of the sequence after an effect without behaviours
    if kind == 0 && had_kids && added == 0 {
        return None;
    }
    Some(cont(0xF144, 1, &parts))
}

/// A slide's animations → its SlideProgTagsContainer (0x1388) holding the `___PPT10` tag, or None
/// when it has none. `spid_of`: element id → shape id in the slide's drawing.
pub fn pp10_tags(anims: &[Value], spid_of: &HashMap<String, u32>, sw: f64, sh: f64) -> Option<Vec<u8>> {
    let anims: Vec<Value> = anims
        .iter()
        .filter(|a| a.get("kind").and_then(|k| k.as_str()) != Some("media"))
        .filter(|a| a.get("target").and_then(|t| t.as_str()).map(|t| spid_of.contains_key(t)).unwrap_or(false))
        .cloned()
        .collect();
    if anims.is_empty() {
        return None;
    }
    let xml = crate::pptx::timing::timing_full(
        &anims,
        &|t: &str| Some(crate::pptx::timing::TInfo { spid: *spid_of.get(t)?, is_sp: true, ty: "shape".into(), paras: vec![], bookmarks: vec![] }),
        &[],
        sw,
        sh,
    );
    if xml.is_empty() {
        return None;
    }
    let xml = xml.replacen("<p:timing>", &format!("<p:timing {NS} xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" xmlns:p14=\"http://schemas.microsoft.com/office/powerpoint/2010/main\">"), 1);
    let node = crate::xml::parse(xml.as_bytes()).ok()?;
    let root = node.child("p:tnLst")?.child("p:par")?;
    // build groups: numbered per shape in document order; BuildListContainer: one item per (shape, group)
    let mut ctns = Vec::new();
    root.find_all("p:cTn", &mut ctns);
    let mut builds: Vec<(u32, u32)> = Vec::new();
    let mut grps: HashMap<String, u32> = HashMap::new();
    let mut next: HashMap<u32, u32> = HashMap::new();
    for c in ctns.iter().filter(|c| c.attr("presetClass").is_some()) {
        if let Some(sp) = c.find("p:spTgt").and_then(|t| t.attr("spid")).and_then(|v| v.parse::<u32>().ok()) {
            let n = next.entry(sp).or_insert(0);
            let grp = *n;
            *n += 1;
            grps.insert(c.attr("id").unwrap_or("").to_string(), grp);
            builds.push((sp, grp));
        }
    }
    let tree = tn_rec(root, &grps)?;
    let items: Vec<Vec<u8>> = builds
        .iter()
        .map(|(sp, grp)| cont(0x2B08, 0, &[rec(0, 0, 0x2B03, &[1u32.to_le_bytes(), grp.to_le_bytes(), sp.to_le_bytes(), 1u32.to_le_bytes()].concat()), rec(1, 0, 0x2B09, &[3u32.to_le_bytes(), 1u32.to_le_bytes(), 1u32.to_le_bytes(), 0u32.to_le_bytes()].concat())]))
        .collect();
    let blob = [rec(0, 0, 0x2EEB, &[0x07, 0x82, 0xdd, 0x01, 0, 0, 0, 0]), rec(0, 0, 0x2B00, &0u32.to_le_bytes()), tree, cont(0x2B02, 0, &items)].concat();
    let name: Vec<u8> = "___PPT10".encode_utf16().flat_map(|u| u.to_le_bytes()).collect();
    Some(cont(0x1388, 0, &[cont(0x138A, 0, &[rec(0, 0, 0x0FBA, &name), rec(0, 0, 0x138B, &blob)])]))
}
