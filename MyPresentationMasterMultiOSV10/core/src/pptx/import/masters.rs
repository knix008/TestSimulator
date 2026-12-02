//! package master: every slide master with its layouts (placeholders with type / idx, names, types,
//! hidden master shapes, backgrounds), the master text styles (`p:txStyles`), the notes master and
//! the handout master → `doc.masters`, `doc.notesMaster`, `doc.handoutMaster` (Architecture.md
//! § Extension: master). Slides point at their master / layout by id.

use super::*;

/// Where a slide layout part went: ids in the document and what its slides inherit.
pub(super) struct LayoutRef {
    pub master: String,
    pub layout: String,
    pub inh: Inherit,
    pub defaults: Lvls,
    pub theme: ThemeInfo,
}

pub(super) struct Masters {
    pub list: Vec<Value>,
    pub layouts: HashMap<String, LayoutRef>,
}

/// A text style level (flat, as `masters[].textStyles`): font, size pt, colour, bold, italic,
/// alignment, bullet, line height, space before / after pt, left indent px.
pub(super) fn lvl_json(l: &Lvl) -> Value {
    let mut o = Map::new();
    if let Some(v) = &l.font {
        o.insert("font".into(), json!(v));
    }
    if let Some(v) = l.size {
        o.insert("size".into(), json!(v));
    }
    if let Some(v) = &l.color {
        o.insert("color".into(), json!(v));
    }
    o.insert("b".into(), json!(l.b.unwrap_or(false)));
    o.insert("i".into(), json!(l.i.unwrap_or(false)));
    if let Some(a) = &l.algn {
        o.insert("align".into(), json!(match a.as_str() { "ctr" => "center", "r" => "right", "just" | "dist" => "justify", _ => "left" }));
    }
    if let Some(b) = &l.bullet {
        o.insert("bullet".into(), b.clone());
    }
    if let Some(v) = l.lh {
        o.insert("lineHeight".into(), json!(v));
    }
    if let Some(v) = l.sb {
        o.insert("spaceBefore".into(), json!(v));
    }
    if let Some(v) = l.sa {
        o.insert("spaceAfter".into(), json!(v));
    }
    if let Some(v) = l.indent_px {
        o.insert("marL".into(), json!((v * 100.0).round() / 100.0));
    }
    Value::Object(o)
}

/// Placeholder keys must be unique in a master / layout: a second "body" becomes "ph<idx>".
pub(super) fn dedupe_keys(els: &mut [Value]) {
    let mut used: Vec<String> = Vec::new();
    for e in els.iter_mut() {
        let Some(k) = e.get("placeholder").and_then(|k| k.as_str()).map(|k| k.to_string()) else { continue };
        let mut key = k.clone();
        if used.contains(&key) {
            let idx = e.get("phIdx").and_then(|v| v.as_i64()).unwrap_or(used.len() as i64 + 20);
            key = format!("ph{idx}");
            let mut n = 2;
            while used.contains(&key) {
                key = format!("ph{idx}_{n}");
                n += 1;
            }
            e["placeholder"] = json!(key);
        }
        used.push(key);
    }
}

/// A master / layout placeholder keeps its formatting but not PowerPoint's sample text
/// ("Click to edit Master title style") — unless the layout sets a custom prompt.
pub(super) fn tpl_fix(el: &mut Value, node: &Node) {
    if el.get("phType").is_none() {
        return;
    }
    let custom = node.find("p:ph").and_then(|p| p.attr_bool("hasCustomPrompt")).unwrap_or(false);
    if custom {
        return;
    }
    if let Some(ps) = el.pointer_mut("/text/paragraphs").and_then(|p| p.as_array_mut()) {
        for p in ps.iter_mut() {
            if let Some(rs) = p.get_mut("runs").and_then(|r| r.as_array_mut()) {
                rs.truncate(1);
                for r in rs.iter_mut() {
                    r["text"] = json!("");
                }
            }
        }
    }
}

/// Footer placeholders with a PowerPoint field: `field: 'slidenum'` (the number follows the slide) or
/// `'datetime'` (today's date).
pub(super) fn field_fix(el: &mut Value, node: &Node) {
    if el.get("phType").is_none() {
        return;
    }
    let Some(f) = node.find("a:fld").and_then(|f| f.attr("type")) else { return };
    if f == "slidenum" {
        el["field"] = json!("slidenum");
    } else if f.starts_with("datetime") {
        el["field"] = json!("datetime");
    }
}

pub(super) fn theme_json(th: &ThemeInfo, bg: Value) -> Value {
    let c = |k: &str| format!("#{}", th.hex(k).to_ascii_lowercase());
    json!({
        "id": "imported", "name": th.name,
        "colors": {
            "bg": c("bg1"), "text": c("tx1"), "title": c("tx2"),
            "accent1": c("accent1"), "accent2": c("accent2"), "accent3": c("accent3"),
            "accent4": c("accent4"), "accent5": c("accent5"), "accent6": c("accent6"),
            "link": c("hlink")
        },
        "fonts": { "heading": th.major, "body": th.minor },
        "background": bg
    })
}

impl Importer {
    /// Every master of `p:sldMasterIdLst` (theme, text styles, elements, layouts).
    pub(super) fn read_masters(&mut self, pres: &Node, pres_ctx: &Ctx) -> Masters {
        let mut out = Masters { list: Vec::new(), layouts: HashMap::new() };
        let first_theme = self.theme.clone();
        let first_defaults = self.default_lvls.clone();
        let mut paths: Vec<String> = pres
            .child("p:sldMasterIdLst")
            .map(|l| l.children_named("p:sldMasterId").filter_map(|m| m.attr("r:id")).filter_map(|r| pres_ctx.rels.get(r)).map(|r| r.target.clone()).collect())
            .unwrap_or_default();
        if paths.is_empty() {
            paths = pres_ctx.rels.values().filter(|r| r.ty == "slideMaster").map(|r| r.target.clone()).collect();
            paths.sort();
        }
        let pres_defaults = self.lvls_of(pres.child("p:defaultTextStyle"));
        for (mi, mpath) in paths.iter().enumerate() {
            let Some(mx) = self.xml(mpath) else { continue };
            let mctx = self.ctx(mpath);
            if mi > 0 {
                self.load_theme(&mctx, &mx);
            }
            let theme_info = self.theme.clone();
            // text levels: presentation defaults ← master otherStyle; title / body on top
            let (mut title_l, mut body_l, mut other_l) = (empty_lvls(), empty_lvls(), empty_lvls());
            if let Some(ts) = mx.child("p:txStyles") {
                title_l = self.lvls_of(ts.child("p:titleStyle"));
                body_l = self.lvls_of(ts.child("p:bodyStyle"));
                other_l = self.lvls_of(ts.child("p:otherStyle"));
            }
            let mut defaults = pres_defaults.clone();
            merge(&mut defaults, &other_l);
            for l in defaults.iter_mut() {
                if l.size.is_none() {
                    l.size = Some(18.0);
                }
            }
            let mut t2 = defaults.clone();
            merge(&mut t2, &title_l);
            let mut b2 = defaults.clone();
            merge(&mut b2, &body_l);
            let tree = mx.path("p:cSld/p:spTree").cloned();
            let master_ph = self.ph_defs(tree.as_ref());
            let base = Inherit { layout: vec![], master: master_ph, title: t2.clone(), body: b2.clone(), other: defaults.clone() };
            self.default_lvls = defaults.clone();
            let bg = self.bg_of(mx.child("p:cSld"), &mctx);
            let mut els = Vec::new();
            let mut spmap = HashMap::new();
            self.tpl = true;
            if let Some(t) = &tree {
                self.elements(t, &mctx, &Xf::identity(), &base, &mut els, &mut spmap, false);
            }
            dedupe_keys(&mut els);
            let mut els_v = Value::Array(els);
            Self::fix_connectors(&mut els_v, &spmap);
            let mid = self.new_id("m");
            // layouts in the master's order
            let mut layouts = Vec::new();
            let lpaths: Vec<String> = mx
                .child("p:sldLayoutIdLst")
                .map(|l| l.children_named("p:sldLayoutId").filter_map(|x| x.attr("r:id")).filter_map(|r| mctx.rels.get(r)).map(|r| r.target.clone()).collect())
                .unwrap_or_default();
            for lpath in lpaths {
                let Some(lx) = self.xml(&lpath) else { continue };
                let lctx = self.ctx(&lpath);
                let ltree = lx.path("p:cSld/p:spTree").cloned();
                let mut inh = base.clone();
                inh.layout = self.ph_defs(ltree.as_ref());
                let mut lels = Vec::new();
                let mut lmap = HashMap::new();
                if let Some(t) = &ltree {
                    self.elements(t, &lctx, &Xf::identity(), &inh, &mut lels, &mut lmap, false);
                }
                dedupe_keys(&mut lels);
                let has = |ty: &[&str]| lels.iter().any(|e| e.get("phType").and_then(|t| t.as_str()).map(|t| ty.contains(&t)).unwrap_or(false));
                let show_title = has(&["title", "ctrTitle"]);
                let show_footers = has(&["dt", "ftr", "sldNum"]);
                let mut lv = Value::Array(lels);
                Self::fix_connectors(&mut lv, &lmap);
                let lid = self.new_id("l");
                let lbg = self.bg_of(lx.child("p:cSld"), &lctx);
                layouts.push(json!({
                    "id": lid, "name": lx.child("p:cSld").and_then(|c| c.attr("name")).filter(|n| !n.is_empty()),
                    "type": lx.attr("type").unwrap_or("cust"), "background": lbg.unwrap_or(Value::Null), "elements": lv,
                    "hideMasterShapes": lx.attr("showMasterSp") == Some("0"), "showTitle": show_title, "showFooters": show_footers,
                    "preserve": lx.attr_bool("preserve").unwrap_or(false)
                }));
                out.layouts.insert(lpath.clone(), LayoutRef { master: mid.clone(), layout: lid, inh, defaults: defaults.clone(), theme: theme_info.clone() });
            }
            self.tpl = false;
            let mut title_style = lvl_json(&t2[0]);
            if title_style.get("bullet").is_none() {
                title_style["bullet"] = Value::Null;
            }
            out.list.push(json!({
                "id": mid, "name": mx.child("p:cSld").and_then(|c| c.attr("name")).filter(|n| !n.is_empty()),
                "preserve": mx.attr_bool("preserve").unwrap_or(false),
                "theme": if mi == 0 { Value::Null } else { theme_json(&theme_info, bg.clone().unwrap_or_else(|| json!({ "type": "solid", "color": "theme:bg" }))) },
                "background": bg.unwrap_or(Value::Null),
                "elements": els_v,
                "textStyles": { "title": title_style, "body": b2.iter().map(lvl_json).collect::<Vec<_>>(), "other": lvl_json(&defaults[0]) },
                "layouts": layouts
            }));
        }
        self.theme = first_theme;
        self.default_lvls = first_defaults;
        out
    }

    /// Notes master (`kind` = "notes") or handout master ("handout") → page size, placeholders, shapes.
    pub(super) fn read_page_master(&mut self, pres: &Node, pres_ctx: &Ctx, kind: &str) -> Option<Value> {
        let (lst, item, rel_ty) = if kind == "notes" { ("p:notesMasterIdLst", "p:notesMasterId", "notesMaster") } else { ("p:handoutMasterIdLst", "p:handoutMasterId", "handoutMaster") };
        let path = pres
            .child(lst)
            .and_then(|l| l.child(item))
            .and_then(|m| m.attr("r:id"))
            .and_then(|r| pres_ctx.rels.get(r))
            .map(|r| r.target.clone())
            .or_else(|| pres_ctx.rels.values().find(|r| r.ty == rel_ty).map(|r| r.target.clone()))?;
        let x = self.xml(&path)?;
        let ctx = self.ctx(&path);
        let size = pres.child("p:notesSz").map(|n| (n.attr_f("cx").unwrap_or(6858000.0) / EMU, n.attr_f("cy").unwrap_or(9144000.0) / EMU)).unwrap_or((720.0, 960.0));
        let tree = x.path("p:cSld/p:spTree").cloned();
        let base = Inherit { layout: vec![], master: self.ph_defs(tree.as_ref()), title: self.default_lvls.clone(), body: self.default_lvls.clone(), other: self.default_lvls.clone() };
        let mut els = Vec::new();
        let mut spmap = HashMap::new();
        self.tpl = true;
        if let Some(t) = &tree {
            self.elements(t, &ctx, &Xf::identity(), &base, &mut els, &mut spmap, false);
        }
        self.tpl = false;
        for e in els.iter_mut() {
            let Some(ty) = e.get("phType").and_then(|t| t.as_str()).map(|t| t.to_string()) else { continue };
            let key = match ty.as_str() {
                "hdr" => "header",
                "dt" => "date",
                "sldImg" => "slideImage",
                "body" => "body",
                "ftr" => "footer",
                "sldNum" => "number",
                _ => continue,
            };
            e["placeholder"] = json!(key);
            if ty == "sldImg" {
                e["type"] = json!("text");
                e["text"] = Value::Null;
                e["line"] = json!({ "color": "#000000", "width": 1, "dash": "solid", "head": "none", "tail": "none" });
                e["fill"] = json!({ "type": "none" });
            }
        }
        let bg = self.bg_of(x.child("p:cSld"), &ctx);
        let (w, h) = (size.0.round(), size.1.round());
        let mut o = json!({ "size": { "w": w, "h": h }, "background": bg.unwrap_or(Value::Null), "elements": els });
        if kind == "notes" {
            let l = x.child("p:notesStyle").map(|s| self.lvls_of(Some(s))).unwrap_or_else(empty_lvls);
            let l0 = &l[0];
            o["textStyle"] = json!({ "font": l0.font.clone().unwrap_or_else(|| "theme:body".into()), "size": l0.size.unwrap_or(12.0), "color": l0.color.clone().unwrap_or_else(|| "#000000".into()) });
        } else {
            o["perPage"] = json!(6);
            o["orientation"] = json!(if w > h { "landscape" } else { "portrait" });
        }
        Some(o)
    }
}
