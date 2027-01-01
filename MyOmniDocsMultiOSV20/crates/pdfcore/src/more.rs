//! The rest of the JSON methods: layers and what else is added around the core ones in `api.rs`.

use crate::api::{b64, pdf_of, switch_layers, with_doc, write_b64};
use base64::Engine as _;
use crate::layers;
use serde_json::{json, Value};
use std::collections::HashMap;

pub fn call(method: &str, args: &Value) -> Result<Value, String> {
    match method {
        "pdf.layers" => with_doc(args, |_, d| Ok(json!(layers::read(&d.model, &d.layers)))),
        // Layers shown or hidden while looking: `show` is `{ id: true | false }`, `null` goes back to how the file opens.
        "pdf.layersShow" => with_doc(args, |_, d| {
            let show: HashMap<u32, bool> = args.get("show").and_then(|v| v.as_object()).map(|o| o.iter().filter_map(|(k, v)| Some((k.parse().ok()?, v.as_bool()?))).collect()).unwrap_or_default();
            switch_layers(d, show);
            Ok(json!(layers::read(&d.model, &d.layers)))
        }),
        "pdf.outlineLabels" => with_doc(args, |_, d| Ok(json!({ "ranges": crate::outline::label_ranges(&d.model), "labels": crate::outline::labels(&d.model) }))),
        "pdf.annotDiagram" => with_doc(args, |_, d| Ok(json!(crate::annot::diagram(&d.model, args.get("annot").and_then(|v| v.as_str()).unwrap_or("")).map(|b| b64().encode(b))))),
        "pdf.attachments" => with_doc(args, |_, d| Ok(json!(crate::attach::read(&d.model)))),
        "pdf.attachment" => with_doc(args, |_, d| crate::attach::get(&d.model, args).map(|(n, b)| json!({ "name": n, "data": b64().encode(b) }))),
        "pdf.fieldCheck" => with_doc(args, |_, d| crate::formprops::check(&d.model, args)),
        // Form data or notes as a file, and what such a file would bring.
        "pdf.dataExport" => with_doc(args, |_, d| Ok(json!(b64().encode(crate::exchange::export(&d.model, args, &d.name)?)))),
        "pdf.dataRead" => with_doc(args, |_, d| {
            let bytes = crate::api::decode_b64(args.get("data").and_then(|v| v.as_str()).ok_or("data missing")?)?;
            Ok(crate::exchange::preview(&d.model, &crate::exchange::read(&bytes, args.get("row").and_then(|v| v.as_u64()).unwrap_or(0) as usize)?))
        }),
        "pdf.dataCollect" => crate::exchange::collect(args),
        "pdf.paragraphs" => {
            let pdf = pdf_of(args)?;
            let (p, model) = (crate::api::page_arg(args, &pdf)?, with_doc(args, |_, d| Ok(d.model.clone()))?);
            Ok(json!(crate::textbox::read(&pdf.pages()[p], &model, model.pages[p])))
        }
        "pdf.detectFields" => {
            let pdf = pdf_of(args)?;
            let model = with_doc(args, |_, d| Ok(d.model.clone()))?;
            let pages = crate::edit::pages_arg(&model, args, "pages")?;
            Ok(json!(crate::detect::find(&model, &|p| pdf.pages().get(p), &pages)))
        }
        // The pictures of pages, and one of them as a file.
        "pdf.pictures" => with_doc(args, |_, d| Ok(json!(crate::images::list(&d.model, &crate::edit::pages_arg(&d.model, args, "pages")?)))),
        "pdf.picture" => with_doc(args, |_, d| {
            let (data, kind) = crate::images::file(&d.model, args)?;
            Ok(json!({ "data": b64().encode(data.as_slice()), "kind": kind }))
        }),
        // The certificates of a file that a document can be protected for.
        "pdf.recipients" => {
            let bytes = crate::sign::b64_arg(args, "data")?;
            let certs = match args.get("password").and_then(|v| v.as_str()) {
                Some(p) => vec![crate::crypto::p12_read(&bytes, p)?.cert],
                None => crate::crypto::certs_from_file(&bytes)?,
            };
            let list = certs.iter().map(|c| Ok(json!({ "certificate": b64().encode(c), "info": crate::crypto::cert_info(c)?, "usable": crate::crypto::can_seal(c) }))).collect::<Result<Vec<_>, String>>()?;
            Ok(json!(list))
        }
        "pdf.pieces" => {
            let pdf = pdf_of(args)?;
            let model = with_doc(args, |_, d| Ok(d.model.clone()))?;
            let pages = crate::edit::pages_arg(&model, args, "pages")?;
            crate::layout::pieces(&pdf, &model, &pages, args.get("pictures").and_then(|v| v.as_bool()).unwrap_or(true), args.get("nested").and_then(|v| v.as_bool()).unwrap_or(false))
        }
        "pdf.shapes" => with_doc(args, |_, d| Ok(d.model.clone())).and_then(|m| Ok(json!(crate::shapes::read(&m, args)?))),
        "pdf.copyShapes" => with_doc(args, |_, d| Ok(d.model.clone())).and_then(|m| crate::shapes::copy(&m, args)),
        "pdf.tags" => with_doc(args, |_, d| Ok(json!({ "tags": crate::access::read(&d.model, args.get("limit").and_then(|v| v.as_u64())), "lang": crate::access::language(&d.model) }))),
        "pdf.accessScan" => {
            let model = with_doc(args, |_, d| Ok(d.model.clone()))?;
            Ok(json!(crate::access::scans(&model, &*pdf_of(args)?, &crate::edit::pages_arg(&model, args, "pages")?)))
        }
        "pdf.accessCheck" => {
            let model = with_doc(args, |_, d| Ok(d.model.clone()))?;
            let scans = match args.get("scans").and_then(|v| v.as_array()) {
                Some(l) => l.iter().filter_map(|x| x.as_u64()).map(|x| x as usize).collect(),
                None => crate::access::scans(&model, &*pdf_of(args)?, &(0..model.pages.len()).collect::<Vec<_>>()),
            };
            Ok(crate::access::check(&model, scans))
        }
        "pdf.tagStart" => {
            let (id, edits, model) = with_doc(args, |id, d| Ok((id, d.edits(), d.model.clone())))?;
            crate::access::job_start(id, edits, model)
        }
        "pdf.tagStep" => crate::access::job_step(args),
        "pdf.tagDrop" => crate::access::job_drop(args),
        // Sounds, films and 3D models on the pages, and one of them as a file.
        "pdf.media" => with_doc(args, |_, d| Ok(json!(crate::media::read(&d.model)))),
        "pdf.mediaFile" => with_doc(args, |_, d| {
            let (name, mime, data) = crate::media::file(&d.model, args)?;
            Ok(json!({ "name": name, "mime": mime, "data": b64().encode(data) }))
        }),
        "pdf.sizes" => with_doc(args, |_, d| Ok(crate::optimize::sizes(&d.model))),
        "pdf.artifacts" => with_doc(args, |_, d| Ok(crate::marks::read(&d.model))),
        "pdf.sanitizeScan" => with_doc(args, |_, d| Ok(crate::sanitize::scan(&d.model))),
        // Several pages on a sheet, booklets and posters: a new file.
        "pdf.ownPress" => Ok(json!(b64().encode(&*crate::pdfx::OWN_PROFILE))),
        "pdf.pressProfile" => {
            let p = crate::pdfx::Press::of(&b64().decode(args["data"].as_str().unwrap_or("")).map_err(|e| e.to_string())?)?;
            Ok(json!({ "name": p.name, "condition": p.condition, "version": p.major }))
        }
        "pdf.impose" => with_doc(args, |_, d| Ok(write_b64(&crate::pagetools::impose(&d.model, args)?))),
        "pdf.splitPlan" => with_doc(args, |_, d| Ok(json!(crate::pagetools::split_plan(&d.model, args)?))),
        // The document's text, tables and pictures as HTML with the formatting written out.
        "pdf.toHtml" => {
            let pdf = pdf_of(args)?;
            let model = with_doc(args, |_, d| Ok(d.model.clone()))?;
            let pages = crate::edit::pages_arg(&model, args, "pages")?;
            let on = |k: &str, def: bool| args.get(k).and_then(|v| v.as_bool()).unwrap_or(def);
            let o = crate::layout::Options { pictures: on("pictures", true), heads: on("heads", false), breaks: on("breaks", true) };
            Ok(json!(crate::layout::html(&pdf, &model, &pages, &o)?))
        }
        // Fonts a file asks for that are not at hand (the page is drawn with another one until `pdf.fontAdd`).
        "pdf.fontsWanted" => Ok(json!({ "text": crate::substitute::take_wanted() })),
        _ => crate::press::call(method, args).or_else(|| crate::scripts::call(method, args)).unwrap_or_else(|| crate::extra::call(method, args)),
    }
}
