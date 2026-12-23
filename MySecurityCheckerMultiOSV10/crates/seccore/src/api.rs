//! Everything the page, the web server and the command line can ask for, by name.
use crate::engine::Engine;
use crate::error::{err, Error, Result};
use crate::model::{Finding, Target};
use crate::report::{self, Options};
use crate::{ai, catalog, scan, standards, vulndb};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::sync::Arc;
use std::time::Duration;

pub const VERSION: &str = env!("CARGO_PKG_VERSION");

fn number(a: &Value, k: &str) -> Result<i64> {
    a[k].as_i64().ok_or_else(|| Error::new("data", k))
}
fn text<'a>(a: &'a Value, k: &str) -> &'a str {
    a[k].as_str().unwrap_or("")
}
fn numbers(a: &Value, k: &str) -> Vec<i64> {
    a[k].as_array().into_iter().flatten().filter_map(Value::as_i64).collect()
}
fn english(e: &Engine, a: &Value) -> bool {
    match a["language"].as_str() { Some(l) => l == "en", None => e.settings()["language"] == "en" }
}

pub fn call(e: &Arc<Engine>, method: &str, a: &Value) -> Result<Value> {
    Ok(match method {
        "version" => json!({ "version": env!("CARGO_PKG_VERSION"), "rules": catalog::all().rules.len(), "standards": standards::all().len(), "vault": e.vault.in_system, "os": std::env::consts::OS }),
        "news" => {
            let since = a["since"].as_u64().unwrap_or_else(|| e.bus.last());
            let (last, news) = e.bus.after(since, Duration::from_millis(a["wait"].as_u64().unwrap_or(0).min(30_000)));
            json!({ "last": last, "news": news })
        }
        "state" => {
            let (targets, scans, sets) = { let s = e.store(); (s.targets()?, s.scans()?, vulndb::sets(&s)?) };
            let running: Vec<Value> = e.jobs().values().map(|j| j.progress()).collect();
            json!({ "targets": targets, "scans": scans, "running": running, "sets": sets, "ecosystems": vulndb::SETS, "ai": connections(e), "settings": e.settings(), "nvdKey": has(e, "nvd"), "last": e.bus.last() })
        }

        "saveTarget" => {
            let mut t: Target = serde_json::from_value(a["target"].clone())?;
            t.name = t.name.trim().into();
            t.address = t.address.trim().into();
            if t.name.is_empty() { t.name = if t.address.is_empty() { std::env::var("COMPUTERNAME").or_else(|_| std::env::var("HOSTNAME")).unwrap_or_else(|_| "localhost".into()) } else { t.address.clone() } }
            if !t.options.is_object() { t.options = json!({}) }
            // Headers with a session in them are a secret: the vault keeps them.
            let headers = t.options.as_object_mut().and_then(|o| o.remove("headers"));
            scan::valid(&t)?;
            if let Some(h) = &headers { t.options["ownHeaders"] = json!(h.as_str().is_some_and(|h| !h.trim().is_empty())) }
            let s = e.store();
            t.id = s.save_target(&t)?;
            if let Some(h) = headers { e.vault.set(&s, &format!("target-{}", t.id), h.as_str().unwrap_or("").trim())? }
            let t = s.target(t.id)?;
            drop(s);
            changed(e, "targets");
            json!(t)
        }
        "deleteTarget" => {
            let id = number(a, "id")?;
            let s = e.store();
            let old = s.target(id)?;
            s.delete_target(id)?;
            e.vault.set(&s, &format!("target-{id}"), "")?;
            drop(s);
            changed(e, "targets");
            json!(old)
        }
        "start" => {
            let t = if a["target"].is_object() { serde_json::from_value(a["target"].clone())? } else { e.store().target(number(a, "id")?)? };
            json!({ "scanId": scan::start(e, t)? })
        }
        "cancel" => {
            let id = a["scanId"].as_i64();
            e.jobs().iter().filter(|(k, _)| id.is_none_or(|i| i == **k)).for_each(|(_, j)| j.cancel());
            json!(true)
        }

        "scan" => {
            let id = number(a, "id")?;
            let en = english(e, a);
            let s = e.store();
            let (row, list, assets, looked) = (s.scan(id)?, s.findings(id)?, s.assets(id)?, s.looked(id)?);
            drop(s);
            let bad: HashSet<&str> = list.iter().map(|f| f.rule.as_str()).collect();
            let passed: Vec<Value> = looked.iter().filter(|r| !bad.contains(r.as_str())).filter_map(|r| catalog::rule(r)).map(|r| json!({ "rule": r.id, "title": bare(&r.title[usize::from(en)]), "cwe": r.cwe })).collect();
            json!({ "scan": row, "findings": list.iter().map(|f| report::full(f, en)).collect::<Vec<_>>(), "assets": assets, "passed": passed })
        }
        "deleteScans" => {
            for id in numbers(a, "ids") {
                if e.jobs().contains_key(&id) { return err("already-running", id) }
                e.store().delete_scan(id)?;
            }
            changed(e, "scans");
            json!(true)
        }
        // Returns what the findings were before, for Undo.
        "judge" => {
            let mut before = Vec::new();
            let list: Vec<(i64, String, String)> = match a["list"].as_array() {
                Some(l) => l.iter().filter_map(|x| Some((x["id"].as_i64()?, text(x, "status").into(), text(x, "note").into()))).collect(),
                None => numbers(a, "ids").into_iter().map(|id| (id, text(a, "status").into(), text(a, "note").into())).collect(),
            };
            let s = e.store();
            for (id, status, note) in list {
                let f = s.finding(id)?;
                before.push(json!({ "id": id, "status": f.status, "note": f.note }));
                s.judge(id, &status, if a["keepNote"] == true { &f.note } else { &note })?;
            }
            drop(s);
            changed(e, "scans");
            json!({ "before": before })
        }
        "compare" => {
            let en = english(e, a);
            let (old, new) = { let s = e.store(); (s.findings(number(a, "old")?)?, s.findings(number(a, "new")?)?) };
            let keys = |l: &[Finding]| l.iter().map(|f| f.fingerprint.clone()).collect::<HashSet<_>>();
            let (was, is) = (keys(&old), keys(&new));
            let pick = |l: &[Finding], f: &dyn Fn(&Finding) -> bool| l.iter().filter(|x| f(x)).map(|x| report::full(x, en)).collect::<Vec<_>>();
            json!({ "new": pick(&new, &|f| !was.contains(&f.fingerprint)), "gone": pick(&old, &|f| !is.contains(&f.fingerprint)), "same": pick(&new, &|f| was.contains(&f.fingerprint)) })
        }

        "rules" => {
            let i = usize::from(english(e, a));
            let c = catalog::all();
            json!(c.order.iter().filter_map(|id| c.rules.get(id)).map(|r| {
                let sample = Finding::of(&r.id, "");
                json!({ "id": r.id, "severity": r.severity, "cwe": r.cwe, "title": bare(&r.title[i]), "detail": bare(&r.detail[i]), "fix": bare(&r.fix[i]), "standards": standards::of(&sample) })
            }).collect::<Vec<_>>())
        }
        "standards" => {
            let i = usize::from(english(e, a));
            json!(standards::all().iter().map(|s| json!({ "id": s.id, "group": s.group, "kinds": s.kinds, "name": s.name[i], "edition": s.edition, "url": s.url, "size": s.controls.len() })).collect::<Vec<_>>())
        }
        // One scan against every standard that fits it, or against one.
        "compliance" => {
            let en = english(e, a);
            let id = number(a, "scan")?;
            let (row, list, looked, said) = { let s = e.store(); let row = s.scan(id)?; let said = s.answers(row["kind"].as_str().unwrap_or(""), row["address"].as_str().unwrap_or(""))?; (row, s.findings(id)?, s.looked(id)?, said) };
            let one = text(a, "standard");
            json!(standards::all().iter().filter(|s| if one.is_empty() { s.kinds.iter().any(|k| row["kind"] == k.as_str()) } else { s.id == one }).map(|s| standards::judge(s, &list, &looked, &said, en)).collect::<Vec<_>>())
        }

        // A person's answer to a requirement; returns the earlier one, for Undo.
        "answer" => {
            let id = text(a, "standard");
            let known = standards::find(id).is_some_and(|s| s.controls.iter().any(|c| c.code == text(a, "code")));
            if !known { return err("data", id) }
            let s = e.store();
            let row = s.scan(number(a, "scan")?)?;
            let was = s.answer(row["kind"].as_str().unwrap_or(""), row["address"].as_str().unwrap_or(""), id, text(a, "code"), text(a, "state"), text(a, "note"))?;
            drop(s);
            changed(e, "answers");
            json!({ "before": was })
        }

        "saveSettings" => {
            // Connections have their own method: a changed address must not take the old key along.
            let mut p = a["settings"].clone();
            if let Some(o) = p.as_object_mut() { o.remove("aiProviders"); }
            e.change_settings(&p)?
        }
        "setKey" => {
            if text(a, "name") != "nvd" { return err("data", text(a, "name")) }
            e.vault.set(&e.store(), "nvd", text(a, "value").trim())?;
            json!(true)
        }

        "aiPresets" => ai::presets(),
        "aiSave" => {
            let mut p: ai::Provider = serde_json::from_value(a["provider"].clone())?;
            p.url = p.url.trim().trim_end_matches('/').into();
            if !matches!(p.kind.as_str(), "anthropic" | "openai" | "gemini" | "ollama" | "compatible") { return err("data", &p.kind) }
            if !(p.url.starts_with("https://") || p.url.starts_with("http://")) || scan::web::Url::parse(&p.url).is_none() { return err("address", &p.url) }
            if p.name.trim().is_empty() { p.name = p.model.clone() }
            let mut l = ai::list(e);
            let old = l.iter().position(|x| x.id == p.id && !p.id.is_empty());
            if p.id.is_empty() { p.id = crate::util::random_id()[..12].into() }
            let moved = old.is_some_and(|i| origin(&l[i].url) != origin(&p.url));
            if let Some(k) = a["key"].as_str() { e.vault.set(&e.store(), &ai::key_name(&p.id), k.trim())? } else if moved { e.vault.set(&e.store(), &ai::key_name(&p.id), "")? }
            match old { Some(i) => l[i] = p.clone(), None => l.push(p.clone()) }
            e.change_settings(&json!({ "aiProviders": l }))?;
            json!({ "id": p.id, "ai": connections(e) })
        }
        "aiDelete" => {
            let id = text(a, "id");
            let l: Vec<_> = ai::list(e).into_iter().filter(|p| p.id != id).collect();
            e.vault.set(&e.store(), &ai::key_name(id), "")?;
            let mut p = json!({ "aiProviders": l });
            if e.settings()["aiProvider"] == id { p["aiProvider"] = json!("") }
            e.change_settings(&p)?;
            json!(connections(e))
        }
        "aiUse" => {
            let id = text(a, "id");
            if !id.is_empty() && !ai::list(e).iter().any(|p| p.id == id) { return err("data", id) }
            e.change_settings(&json!({ "aiProvider": id }))?;
            json!(connections(e))
        }
        "aiModels" => json!(ai::models(e, &provider(e, a)?)?),
        "aiTest" => json!(ai::test(e, &provider(e, a)?)?),
        "aiExplain" => ai::explain(e, number(a, "id")?)?,
        "aiWeigh" => ai::weigh(e, number(a, "id")?)?,
        "aiSummary" => {
            let t = ai::summary(e, number(a, "scan")?)?;
            changed(e, "scans");
            json!(t)
        }
        "aiChat" => {
            let talk: Vec<(String, String)> = a["talk"].as_array().into_iter().flatten().map(|m| (text(m, "role").into(), text(m, "text").into())).collect();
            json!(ai::chat(e, a["finding"].as_i64(), a["scan"].as_i64(), &talk)?)
        }
        "aiNotes" => {
            let s = e.store();
            let f = s.finding(number(a, "id")?)?;
            s.ai_notes(&f.fingerprint, if e_lang(a) { "en" } else { "ko" })?
        }

        "getSet" => {
            let eco = vulndb::SETS.iter().find(|s| **s == text(a, "ecosystem")).ok_or_else(|| Error::new("data", text(a, "ecosystem")))?;
            let e = e.clone();
            std::thread::spawn(move || {
                let r = vulndb::download(&e, eco);
                e.bus.send(match r { Ok(n) => json!({ "type": "set", "ecosystem": eco, "entries": n }), Err(x) => json!({ "type": "set", "ecosystem": eco, "error": x.to_string() }) });
            });
            json!(true)
        }
        "removeSet" => {
            vulndb::remove_set(&e.store(), text(a, "ecosystem"))?;
            changed(e, "sets");
            json!(true)
        }

        "export" => {
            let (t, ending) = report::make(e, number(a, "scan")?, text(a, "format"), &Options::read(a))?;
            json!({ "text": t, "ending": ending })
        }
        // Folders for the web page, which has no folder window of its own.
        "folders" => {
            let at = text(a, "path");
            if at.is_empty() { return Ok(json!({ "path": "", "up": null, "folders": roots() })) }
            let p = std::path::Path::new(at);
            let mut l: Vec<String> = std::fs::read_dir(p)?.flatten().filter(|d| d.file_type().is_ok_and(|t| t.is_dir())).map(|d| d.path().to_string_lossy().into_owned()).collect();
            l.sort_by_key(|n| n.to_lowercase());
            json!({ "path": at, "up": p.parent().map(|u| u.to_string_lossy().into_owned()).unwrap_or_default(), "folders": l })
        }
        other => return err("method", other),
    })
}
fn e_lang(a: &Value) -> bool {
    a["language"] == "en"
}
fn origin(url: &str) -> String {
    scan::web::Url::parse(url).map(|u| u.origin()).unwrap_or_default()
}
/// A rule's words without a finding to fill them in.
fn bare(t: &str) -> String {
    let mut out = String::new();
    let mut inside = false;
    for c in t.chars() {
        match c { '{' => { inside = true; out.push('…') } '}' if inside => inside = false, c if !inside => out.push(c), _ => {} }
    }
    out
}
fn changed(e: &Engine, what: &str) {
    e.bus.send(json!({ "type": "changed", "what": what }));
}
fn has(e: &Engine, name: &str) -> bool {
    e.vault.get(&e.store(), name).ok().flatten().is_some()
}
fn connections(e: &Engine) -> Value {
    let list: Vec<Value> = ai::list(e).into_iter().map(|p| { let k = has(e, &ai::key_name(&p.id)); let mut v = json!(p); v["hasKey"] = json!(k); v }).collect();
    json!({ "chosen": ai::chosen(e).map(|p| p.id).unwrap_or_default(), "list": list })
}
fn provider(e: &Engine, a: &Value) -> Result<ai::Provider> {
    let id = text(a, "id");
    ai::list(e).into_iter().find(|p| p.id == id).ok_or_else(|| Error::new("ai-off", id))
}
fn roots() -> Vec<String> {
    if cfg!(windows) { ('A'..='Z').map(|c| format!("{c}:\\")).filter(|p| std::path::Path::new(p).is_dir()).collect() } else { vec!["/".into()] }
}
