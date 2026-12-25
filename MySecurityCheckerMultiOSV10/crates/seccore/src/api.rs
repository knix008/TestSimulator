//! Everything the page, the web server and the command line can ask for, by name.
use crate::engine::Engine;
use crate::error::{err, Error, Result};
use crate::model::{Finding, Target};
use crate::report::{self, Options};
use crate::{ai, catalog, import, live, project, record, relay, scan, standards, update, vulndb};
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
    // The way to a site belongs to the project it was opened in.
    if ["projectNew", "projectOpen", "projectRestore", "projectRevert", "projectBack", "sampleOpen", "deleteTarget"].contains(&method) { relay::stop(e) }
    Ok(match method {
        "version" => json!({ "version": env!("CARGO_PKG_VERSION"), "rules": catalog::all().rules.len(), "standards": standards::all().len(), "vault": e.vault.in_system, "os": std::env::consts::OS }),
        "news" => {
            let since = a["since"].as_u64().unwrap_or_else(|| e.bus.last());
            let (last, news) = e.bus.after(since, Duration::from_millis(a["wait"].as_u64().unwrap_or(0).min(30_000)));
            json!({ "last": last, "news": news })
        }
        "state" => {
            let (targets, scans, sets, open, recent) = { let s = e.store(); (s.targets()?, s.scans()?, vulndb::sets(&s)?, s.project(), project::recent(&s)?) };
            let running: Vec<Value> = e.jobs().values().map(|j| j.progress()).collect();
            json!({ "project": open, "aside": project::is_aside(e), "recent": recent, "targets": targets, "scans": scans, "running": running, "sets": sets, "samples": crate::samples::list(), "live": live::state(e), "updates": update::state(e), "ecosystems": vulndb::SETS, "ai": connections(e), "settings": e.settings(), "nvdKey": has(e, "nvd"), "last": e.bus.last() })
        }

        "projectPlace" => json!(project::propose(e, text(a, "name"))?),
        "projectNew" => project::create(e, a)?,
        "projectOpen" => project::open(e, text(a, "file"), a["discard"] == true)?,
        "projectSave" => project::save(e, a["file"].as_str())?,
        "projectEdit" => project::edit(e, a)?,
        "projectVersions" => project::versions(e)?,
        "projectRestore" => project::restore(e, number(a, "at")?)?,
        "projectRevert" => project::revert(e)?,
        "projectTrust" => project::trust(e)?,
        // The tutorial shows an example in place of the open project.
        "projectAside" => project::aside(e)?,
        "projectBack" => project::back(e)?,
        "projectForget" => { project::forget(e, text(a, "file"))?; json!(true) }

        "saveTarget" => {
            let mut t: Target = serde_json::from_value(a["target"].clone())?;
            t.name = t.name.trim().into();
            t.address = t.address.trim().into();
            if t.name.is_empty() { t.name = if t.address.is_empty() { std::env::var("COMPUTERNAME").or_else(|_| std::env::var("HOSTNAME")).unwrap_or_else(|_| "localhost".into()) } else { t.address.clone() } }
            if !t.options.is_object() { t.options = json!({}) }
            // Headers with a session in them and a database's password are secrets: the vault keeps them.
            let (option, own) = if t.kind == "database" { ("password", "ownPassword") } else { ("headers", "ownHeaders") };
            let secret = t.options.as_object_mut().and_then(|o| { let mine = o.remove(option); o.remove("headers"); o.remove("password"); mine });
            scan::valid(&t)?;
            if let Some(h) = &secret { t.options[own] = json!(h.as_str().is_some_and(|h| !h.trim().is_empty())) }
            let s = e.store();
            // Kept with the target when only its address changes.
            let kept = s.target(t.id).ok().and_then(|old| project::secret(e, &s, &old));
            t.id = s.save_target(&t)?;
            match secret { Some(h) => { let h = h.as_str().unwrap_or(""); project::set_secret(e, &s, &t, if option == "headers" { h.trim() } else { h })? } None => if let Some(h) = kept { project::set_secret(e, &s, &t, &h)? } }
            let t = s.target(t.id)?;
            drop(s);
            changed(e, "targets");
            json!(t)
        }
        // The shop to practise a web check on.
        "practice" => json!({ "address": crate::practice::start(false, e.settings()["language"] != "en")? }),
        "deleteTarget" => {
            let id = number(a, "id")?;
            let s = e.store();
            let old = s.target(id)?;
            s.delete_target(id)?;
            project::set_secret(e, &s, &old, "")?;
            scan::watch::forget(&s, id)?;
            drop(s);
            changed(e, "targets");
            json!(old)
        }
        "start" => {
            let t = if a["target"].is_object() { serde_json::from_value(a["target"].clone())? } else { e.store().target(number(a, "id")?)? };
            json!({ "scanId": scan::start(e, t)? })
        }
        // The files as the last check saw them become what later checks compare with.
        "watchAccept" => {
            let id = number(a, "id")?;
            if !scan::watch::accept(&e.store(), id)? { return err("no-state", id) }
            changed(e, "targets");
            json!(true)
        }
        // Browsing the user's own site through this program.
        "relayStart" => relay::start(e, number(a, "id")?)?,
        "relayState" => relay::state(e, a["since"].as_u64().unwrap_or(0))?,
        "relayGet" => relay::get(e, number(a, "n")? as u64)?,
        "relaySend" => { let n = relay::again(e, a)?; relay::get(e, n)? }
        "relayClear" => { relay::clear(e)?; json!(true) }
        "relayKeep" => { let r = relay::keep(e)?; changed(e, "targets"); r }
        "relayStop" => { relay::stop(e); json!(true) }
        // Recording this computer's own traffic; the system asks for the rights.
        "recordState" => record::state(e),
        "recordStart" => record::start(e, a)?,
        "recordEnd" => { record::end(e, a["discard"] == true)?; json!(true) }
        // What another tool or a person found, as a result of a target.
        "import" => json!({ "scanId": import::add(e, number(a, "id")?, a)? }),
        // Examples to try the checks on: a project with one target, whose files are ours.
        "sampleOpen" => crate::samples::open(e, text(a, "id"), english(e, a), a["discard"] == true)?,
        // What public services know about one hash, name or address. Only when the user asks.
        "intelServices" => json!(crate::intel::SERVICES.iter().map(|s| json!({ "id": s.id, "name": s.name, "kinds": s.kinds, "free": s.free, "takesKey": !s.key.is_empty(), "hasKey": crate::intel::key_name(s.id).is_some_and(|k| has(e, &k)) })).collect::<Vec<_>>()),
        "intelHash" => json!(crate::intel::hash(text(a, "file"))?),
        "intel" => {
            crate::intel::read(text(a, "value"))?;
            if e.settings()["lookup"] != "online" { return err("intel-off", "") }
            let wanted: Vec<String> = a["services"].as_array().into_iter().flatten().filter_map(|s| s.as_str().map(String::from)).collect();
            crate::intel::look_up(text(a, "value"), &wanted, |id| crate::intel::key_name(id).and_then(|k| e.vault.get(&e.store(), &k).ok().flatten()).unwrap_or_default())?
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
        // The file a finding is about, and that file written back after an edit.
        "codeRead" => crate::code::read(e, a, english(e, a))?,
        "codeSave" => crate::code::save(e, a)?,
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
            crate::resultdb::judged(e, &before.iter().filter_map(|b| b["id"].as_i64()).collect::<Vec<_>>());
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
                json!({ "id": r.id, "severity": r.severity, "cwe": r.cwe, "title": bare(&r.title[i]).trim_end_matches(['…', ' ', ':']), "detail": bare(&r.detail[i]), "fix": bare(&r.fix[i]), "standards": standards::of(&sample) })
            }).collect::<Vec<_>>())
        }
        "standards" => {
            let i = usize::from(english(e, a));
            json!(standards::all().iter().map(|s| json!({ "id": s.id, "group": s.group, "kinds": s.kinds, "name": s.name[i], "edition": s.edition[i], "url": s.url, "size": s.controls.len() })).collect::<Vec<_>>())
        }
        // One scan against every standard that fits it, or against one.
        "compliance" => {
            let en = english(e, a);
            let id = number(a, "scan")?;
            let (row, list, looked, chosen) = { let s = e.store(); (s.scan(id)?, s.findings(id)?, s.looked(id)?, s.standards()) };
            let one = text(a, "standard");
            json!(standards::all().iter().filter(|s| if one.is_empty() { s.kinds.iter().any(|k| row["kind"] == k.as_str()) && (chosen.is_empty() || chosen.contains(&s.id)) } else { s.id == one }).map(|s| standards::judge(s, &list, &looked, en)).collect::<Vec<_>>())
        }

        "saveSettings" => {
            // Connections and the results database have their own methods: a changed address must not take the old key along.
            let mut p = a["settings"].clone();
            if let Some(o) = p.as_object_mut() { o.remove("aiProviders"); o.remove("resultsDb"); }
            e.change_settings(&p)?
        }
        "setKey" => {
            let name = match text(a, "name") { "nvd" => "nvd".to_string(), other => crate::intel::key_name(other).ok_or_else(|| Error::new("data", other))? };
            e.vault.set(&e.store(), &name, text(a, "value").trim())?;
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
            crate::resultdb::keep(e, number(a, "scan")?);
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
        // New data about vulnerabilities, and the targets it is about.
        "updateNow" => {
            if e.settings()["lookup"] == "off" { return err("update-off", "") }
            if update::state(e)["busy"] == true { return err("updating", "") }
            let e = e.clone();
            std::thread::spawn(move || { let _ = update::run(&e, true); });
            json!(true)
        }
        "updateState" => update::state(e),
        "updateAgain" => json!({ "started": update::again(e, a["all"] == true)? }),
        "updateDismiss" => { update::dismiss(e, number(a, "target")?)?; json!(true) }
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
            // Files too, when a file is what is chosen: only those with the ending asked for.
            let ending = text(a, "ending");
            let mut files: Vec<String> = if ending.is_empty() { vec![] } else { std::fs::read_dir(p)?.flatten().map(|d| d.path()).filter(|f| f.is_file() && f.extension().is_some_and(|x| x.eq_ignore_ascii_case(ending))).map(|f| f.to_string_lossy().into_owned()).collect() };
            files.sort_by_key(|n| n.to_lowercase());
            json!({ "path": at, "up": p.parent().map(|u| u.to_string_lossy().into_owned()).unwrap_or_default(), "folders": l, "files": files })
        }
        m if m.starts_with("resultsDb") => crate::resultdb::call(e, m, a)?,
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
