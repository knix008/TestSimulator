//! The JSON entry point (see API.md).

use crate::model::*;
use crate::{deck, diagram, effects, geom, layouts, patterns, tablestyles, templates, themes, util};
use serde_json::{json, Value};
use std::collections::BTreeMap;

fn s<'a>(args: &'a Value, key: &str) -> &'a str {
    args.get(key).and_then(Value::as_str).unwrap_or("")
}

fn lang(args: &Value) -> &str {
    match s(args, "lang") {
        "" => "ko",
        l => l,
    }
}

fn pres_arg(args: &Value) -> Result<Pres, String> {
    let v = args.get("pres").ok_or("pres is missing")?;
    serde_json::from_value(v.clone()).map_err(|e| format!("bad pres: {e}"))
}

/// A theme given by id or as an object.
fn theme_arg(args: &Value, key: &str, lang: &str) -> Result<Option<Theme>, String> {
    match args.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(id)) => themes::by_id(id, lang).map(Some).ok_or_else(|| format!("unknown theme: {id}")),
        Some(v) => serde_json::from_value(v.clone()).map(Some).map_err(|e| format!("bad theme: {e}")),
    }
}

fn to_json<T: serde::Serialize>(value: &T) -> Result<Value, String> {
    serde_json::to_value(value).map_err(|e| e.to_string())
}

fn adj_arg(args: &Value) -> BTreeMap<String, f64> {
    args.get("adj").and_then(Value::as_object).map(|m| m.iter().filter_map(|(k, v)| v.as_f64().map(|v| (k.clone(), v))).collect()).unwrap_or_default()
}

pub fn call(method: &str, args: &Value) -> Result<Value, String> {
    match method {
        "slide.new" => {
            let lang = lang(args);
            let theme = theme_arg(args, "theme", lang)?;
            let size = match s(args, "size") {
                "" => "16:9",
                v => v,
            };
            to_json(&layouts::new_pres(lang, theme, size))
        }
        "slide.import" => {
            let data = util::b64_decode(s(args, "data"))?;
            to_json(&crate::import(s(args, "name"), &data)?)
        }
        "slide.export" => {
            let pres = pres_arg(args)?;
            let format = match s(args, "format") {
                "" => "pptx",
                f => f,
            };
            let pictures: crate::ppt_write::Pictures = args.get("pictures").and_then(|p| serde_json::from_value(p.clone()).ok()).unwrap_or_default();
            Ok(Value::String(util::b64_encode(&crate::export_with(&pres, format, &pictures)?)))
        }
        // A picture's subject without its background: bytes as base64, one a pixel but for the colours.
        "slide.cutout" => {
            let size = |k: &str| args.get(k).and_then(Value::as_u64).filter(|n| *n <= 8192).unwrap_or(0) as usize;
            let part = |k: &str| util::b64_decode(s(args, k));
            let mask = crate::cutout::subject(size("w"), size("h"), &part("rgba")?, &part("guess")?, &part("marks")?).ok_or("the picture is not whole")?;
            Ok(Value::String(util::b64_encode(&mask)))
        }
        // Effects, motion paths and transitions, and the pattern fills.
        "slide.effects" => {
            let mut v = effects::json();
            v["patterns"] = patterns::all();
            Ok(v)
        }
        "slide.themes" => to_json(&themes::all(lang(args))),
        "slide.applyTheme" => {
            let mut pres = pres_arg(args)?;
            let theme = theme_arg(args, "theme", lang(args))?.ok_or("theme is missing")?;
            themes::apply(&mut pres, theme);
            to_json(&pres)
        }
        // A theme as a file (.thmx) and back; any presentation file gives its theme too.
        "slide.themeFile" => {
            let theme = theme_arg(args, "theme", lang(args))?.ok_or("theme is missing")?;
            Ok(Value::String(util::b64_encode(&crate::pptx::write_theme(&theme)?)))
        }
        "slide.readTheme" => to_json(&crate::pptx::read_theme_file(s(args, "name"), &util::b64_decode(s(args, "data"))?)?),
        "slide.layouts" => {
            let lang = lang(args);
            let theme = theme_arg(args, "theme", lang)?.unwrap_or_else(themes::default_theme);
            let w = args.get("width").and_then(Value::as_f64).unwrap_or(960.0);
            let h = args.get("height").and_then(Value::as_f64).unwrap_or(540.0);
            let mut out = serde_json::Map::new();
            for l in layouts::LAYOUTS {
                let mut els = layouts::placeholders(l, w, h, &theme, lang, true);
                for (i, e) in els.iter_mut().enumerate() {
                    e.id = format!("{l}-{}", i + 1);
                }
                out.insert(l.to_string(), to_json(&els)?);
            }
            Ok(Value::Object(out))
        }
        // The presentation's layouts as definitions, with the first master's placeholders (the master view).
        "slide.deck" => {
            let pres = pres_arg(args)?;
            let lang = lang(args);
            let mut master = pres.master.clone().unwrap_or_default();
            if !master.elements.iter().any(|e| e.placeholder.is_some()) {
                let mut els = deck::built_in_master(pres.width, pres.height, &pres.theme, lang);
                els.append(&mut master.elements);
                master.elements = els;
            }
            let mut out = Pres { master: Some(master), masters: pres.masters.clone(), layouts: deck::layouts_of(&pres, lang), theme: pres.theme.clone(), ..Default::default() };
            out.assign_ids();
            Ok(json!({ "master": out.master, "masters": out.masters, "layouts": out.layouts }))
        }
        "slide.addSlide" => {
            let mut pres = pres_arg(args)?;
            let at = args.get("at").and_then(Value::as_u64).map_or(pres.slides.len(), |v| v as usize);
            let layout = match s(args, "layout") {
                "" => "titleContent",
                l => l,
            };
            layouts::add_slide(&mut pres, at, layout, lang(args));
            to_json(&pres)
        }
        "slide.templates" => to_json(&templates::list(lang(args))),
        "slide.template" => {
            let pres = templates::build(s(args, "id"), lang(args)).ok_or_else(|| format!("unknown template: {}", s(args, "id")))?;
            to_json(&pres)
        }
        "slide.outline" => to_json(&layouts::outline(&pres_arg(args)?)),
        "slide.fromOutline" => {
            let lang = lang(args);
            let theme = theme_arg(args, "theme", lang)?;
            to_json(&layouts::from_outline(s(args, "text"), lang, theme))
        }
        "slide.shapes" => {
            let list: Vec<Value> = geom::names()
                .into_iter()
                .map(|n| {
                    let g = geom::preset_or_rect(n, 100.0, 100.0, &BTreeMap::new());
                    let adj: serde_json::Map<String, Value> = geom::adjust_defaults(n).into_iter().map(|(k, v)| (k, json!(v))).collect();
                    json!({ "id": n, "group": geom::group(n), "path": g.outline(), "fill": g.fill_path(), "paths": g.paths, "textRect": g.text_rect, "adj": adj })
                })
                .collect();
            Ok(Value::Array(list))
        }
        "slide.shapePath" => {
            let shape = match s(args, "shape") {
                "" => "rect",
                v => v,
            };
            let w = args.get("w").and_then(Value::as_f64).unwrap_or(100.0);
            let h = args.get("h").and_then(Value::as_f64).unwrap_or(100.0);
            let g = geom::preset_or_rect(shape, w, h, &adj_arg(args));
            Ok(json!({ "path": g.outline(), "fill": g.fill_path(), "paths": g.paths, "textRect": g.text_rect }))
        }
        "slide.diagramLayouts" => {
            let list: Vec<Value> = diagram::LAYOUTS.iter().map(|(id, cat)| json!({ "id": id, "category": cat })).collect();
            Ok(json!({ "layouts": list, "colors": diagram::COLORS, "styles": diagram::STYLES }))
        }
        "slide.diagramSample" => {
            let layout = match s(args, "layout") {
                "" => "basicBlockList",
                l => l,
            };
            to_json(&diagram::sample(layout, lang(args)))
        }
        "slide.layoutDiagram" => {
            let d: Diagram = serde_json::from_value(args.get("diagram").cloned().unwrap_or(Value::Null)).map_err(|e| format!("bad diagram: {e}"))?;
            let theme = theme_arg(args, "theme", lang(args))?.unwrap_or_else(themes::default_theme);
            let num = |k: &str, d: f64| args.get(k).and_then(Value::as_f64).unwrap_or(d);
            let mut els = diagram::layout(&d, num("x", 0.0), num("y", 0.0), num("w", 480.0), num("h", 300.0), &theme);
            let prefix = match s(args, "id") {
                "" => "dg",
                p => p,
            };
            for (i, e) in els.iter_mut().enumerate() {
                e.id = format!("{prefix}-{}", i + 1);
            }
            to_json(&els)
        }
        "slide.diagramText" => {
            let d: Diagram = serde_json::from_value(args.get("diagram").cloned().unwrap_or(Value::Null)).map_err(|e| format!("bad diagram: {e}"))?;
            Ok(Value::String(diagram::to_text(&d)))
        }
        "slide.diagramFromText" => to_json(&diagram::from_text(s(args, "text"))),
        "slide.tableStyles" => {
            // The built-in table styles: id, style id in files, English name.
            let list: Vec<Value> = tablestyles::STYLES.iter().map(|(id, g)| json!({ "id": id, "guid": g, "name": tablestyles::english_name(id) })).collect();
            Ok(Value::Array(list))
        }
        "slide.tableLook" => {
            // What a table's style paints on each cell (rows of { fill: [colour, alpha], text, bold, borders: [[colour, width] | null ×4] }).
            let t: Table = serde_json::from_value(args.get("table").cloned().unwrap_or(Value::Null)).map_err(|e| format!("bad table: {e}"))?;
            let theme = theme_arg(args, "theme", lang(args))?.unwrap_or_else(themes::default_theme);
            let rows = t.rows.len();
            let cols = t.rows.iter().map(Vec::len).max().unwrap_or(0);
            let out: Vec<Vec<Value>> = t
                .rows
                .iter()
                .enumerate()
                .map(|(ri, row)| {
                    row.iter()
                        .enumerate()
                        .map(|(ci, cell)| {
                            let l = tablestyles::cell_look(&t, &theme, ri, ci, ri + cell.row_span.max(1) as usize - 1, ci + cell.grid_span.max(1) as usize - 1, rows, cols);
                            json!({ "fill": l.fill, "text": l.text, "bold": l.bold, "borders": l.borders })
                        })
                        .collect()
                })
                .collect();
            to_json(&out)
        }
        "slide.pack" => {
            // Files (name + base64) into one ZIP (base64): pictures of the slides.
            let mut zip = util::ZipOut::new();
            for f in args.get("files").and_then(Value::as_array).into_iter().flatten() {
                let name = f.get("name").and_then(Value::as_str).unwrap_or("file");
                let data = util::b64_decode(f.get("data").and_then(Value::as_str).unwrap_or(""))?;
                zip.add(name, &data, true)?;
            }
            Ok(Value::String(util::b64_encode(&zip.finish()?)))
        }
        _ => Err(format!("unknown method: {method}")),
    }
}
