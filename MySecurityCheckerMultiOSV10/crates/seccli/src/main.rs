//! `seccheck`: a scan from the command line.
//! Exit codes: 0 fine, 1 something at or above --fail-on was found, 2 wrong use, 3 the scan failed.
use seccore::engine::Engine;
use seccore::model::{Severity, Target};
use seccore::report::{self, Options};
use seccore::resultdb::Place;
use seccore::{scan, standards};
use serde_json::{json, Value};
use std::io::{IsTerminal, Write};
use std::path::PathBuf;
use std::time::Duration;

const USAGE: &str = "MySecurityChecker command line

usage: seccheck host    [options]              this computer
       seccheck network <addresses> [options]  192.168.0.0/24, 10.0.0.5-20, server.local
       seccheck web     <address> [options]    a web site
       seccheck source  <folder> [options]     source code and libraries
       seccheck database <address> [options]   an account inside a database, read only:
                                               postgres://user@host/db, mysql://, mssql://, oracle://, redis://
                                               (the password comes from the variable SECCHECK_PASSWORD)
       seccheck cloud   <account> [options]    aws[:profile], azure[:subscription], gcp:project
                                               (through its own command line, already signed in)
       seccheck image   <file or name>         a container image: a saved .tar, or a name docker knows
       seccheck project <file.msec> [options]  every target of a project, by the rules it chose;
                                               --only <name> for one target, --save to keep the results
       seccheck import  <file> [options]       findings of another tool or of people (SARIF or CSV),
                                               as a report by the standards you choose
       seccheck data    <set>... --data <folder>  download vulnerability data for checks without a network
                                               (npm, PyPI, Go, Debian:12, NVD …; without a name: what there is)
       seccheck update  --data <folder> [file.msec]  bring that data up to date (only what changed);
                                               with a project: which targets the news is about since their
                                               last check (exit code 1: some; --again checks those now)
       seccheck sample  [<example>] [options]  an example to try it on; without a name: what there is
       seccheck lookup  <hash, name, address or file>...
                                               what public services know about it; only the hash of a file
                                               is sent (keys: SECCHECK_KEY_OTX, SECCHECK_KEY_VIRUSTOTAL)
       seccheck standards                      the standards a report can be judged by

options:
  --format text|html|md|csv|json|sarif|cdx  what to write (default: text;
                                         cdx: a list of parts, CycloneDX)
  --output <file>                        where to write it (default: the terminal)
  --language en|ko                       language of the report (default: en)
  --standard <id>                        judge by this standard; may be repeated
  --fail-on critical|high|medium|low     exit with 1 when something this serious is found
  --without <rule>                       leave a rule out; may be repeated, net.* leaves out a group
  --lookup online|offline|off            where known vulnerabilities are looked up
  --set <name>=<value>                   an option of the scan, e.g. ports=1-1000, pages=200
  --i-am-authorized                      I own the target or have permission to test it
  --active                               also send harmless test input (needs --i-am-authorized)
  --data <folder>                        keep the database here instead of a temporary folder
  --save-db <database>                   also keep the results in a database, to follow them over time:
                                         sqlite:<file>, mysql://user@host/db, mariadb://, postgres://,
                                         mssql:// (password: the variable SECCHECK_DB_PASSWORD)
  --db-project <name>                    the project they belong to there (default: the target)
  --db-ca <file>, --db-any-certificate   how that server's certificate is judged
  --quiet                                no progress";

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if let Some(code) = seccore::record::helper(&args) { std::process::exit(code) }
    std::process::exit(match run(args) {
        Ok(code) => code,
        Err((code, text)) => {
            eprintln!("{text}");
            code
        }
    });
}

type Failed = (i32, String);
fn wrong(t: impl Into<String>) -> Failed {
    (2, format!("{}\n\n{USAGE}", t.into()))
}

fn run(args: Vec<String>) -> Result<i32, Failed> {
    let mut args = args.into_iter();
    let kind = args.next().unwrap_or_default();
    match kind.as_str() {
        "" | "help" | "-h" | "--help" => { println!("{USAGE}"); return Ok(0) }
        "--version" | "-V" => { println!("seccheck {}", env!("CARGO_PKG_VERSION")); return Ok(0) }
        "standards" => {
            for s in standards::all() { println!("{:<16} {} ({})", s.id, s.name[1], s.edition[1]) }
            return Ok(0);
        }
        "data" => return sets(args.collect()),
        "update" => return update(args.collect()),
        "lookup" => return lookup(args.collect()),
        "project" | "sample" => {}
        "host" | "network" | "web" | "source" | "database" | "cloud" | "image" | "import" => {}
        other => return Err(wrong(format!("unknown command: {other}"))),
    }
    let (mut address, mut format, mut output, mut language) = (String::new(), "text".to_string(), None, "en".to_string());
    let (mut fail, mut lookup, mut data, mut quiet, mut authorized) = (None, None, None, false, false);
    let mut options = json!({});
    let mut wanted: Vec<String> = Vec::new();
    let (mut without, mut only, mut save): (Vec<String>, Vec<String>, bool) = (vec![], vec![], false);
    let (mut place, mut called, mut ca, mut any): (Option<Place>, Option<String>, String, bool) = (None, None, String::new(), false);
    while let Some(a) = args.next() {
        let mut value = || args.next().ok_or_else(|| wrong(format!("{a} needs a value")));
        match a.as_str() {
            "--save-db" => { let v = value()?; place = Some(Place::read(&v).map_err(|_| wrong(format!("no such database: {v}")))?) }
            "--db-project" if kind != "project" => called = Some(value()?),
            "--db-ca" => ca = value()?,
            "--db-any-certificate" => any = true,
            "--format" => format = value()?,
            "--output" | "-o" => output = Some(PathBuf::from(value()?)),
            "--language" => language = value()?,
            "--standard" => { let v = value()?; standards::find(&v).ok_or_else(|| wrong(format!("no such standard: {v}")))?; wanted.push(v) }
            "--without" => { let v = value()?; let l = rules(&v); if l.is_empty() { return Err(wrong(format!("no such rule: {v}"))) } without.extend(l) }
            "--only" if kind == "project" => only.push(value()?),
            "--save" if kind == "project" => save = true,
            "--fail-on" => { let v = value()?; fail = Some(Severity::parse(&v).ok_or_else(|| wrong(format!("no such severity: {v}")))?) }
            "--lookup" => lookup = Some(value()?).filter(|v| ["online", "offline", "off"].contains(&v.as_str())),
            "--data" => data = Some(PathBuf::from(value()?)),
            "--set" => {
                let v = value()?;
                let (k, v) = v.split_once('=').ok_or_else(|| wrong(format!("--set {v}: name=value")))?;
                options[k] = serde_json::from_str::<Value>(v).ok().filter(|x| x.is_u64() || x.is_boolean()).unwrap_or_else(|| json!(v));
            }
            "--i-am-authorized" => authorized = true,
            "--active" => options["active"] = json!(true),
            "--quiet" | "-q" => quiet = true,
            x if x.starts_with('-') => return Err(wrong(format!("unknown option: {x}"))),
            x if address.is_empty() && kind != "host" => address = x.into(),
            x => return Err(wrong(format!("one target at a time: {x}"))),
        }
    }
    if kind == "sample" && address.is_empty() {
        for s in seccore::samples::all() { println!("{:<20} {}", s.id, s.name(language != "ko")) }
        return Ok(0);
    }
    if kind != "host" && address.is_empty() { return Err(wrong("what should be scanned?")) }
    if !["text", "html", "md", "csv", "json", "sarif", "cdx"].contains(&format.as_str()) { return Err(wrong(format!("unknown format: {format}"))) }
    if options["active"] == true && !authorized && kind != "sample" { return Err(wrong("--active needs --i-am-authorized")) }

    if let Some(p) = &mut place { (p.ca_file, p.any_certificate) = (ca, any) }

    let failed = |e: seccore::error::Error| (3, format!("{}: {}", e.code, e.detail));
    let temporary = data.is_none();
    let dir = data.unwrap_or_else(|| std::env::temp_dir().join(format!("seccheck-{}", seccore::util::random_id())));
    let engine = Engine::open(&dir, false, false).map_err(failed)?;
    if let Some(l) = &lookup { engine.change_settings(&json!({ "lookup": l })).map_err(failed)?; }
    if !quiet && std::io::stderr().is_terminal() { watch(engine.clone()) }
    if kind == "project" {
        let result = project(&engine, &Given { file: address, format, output, language, wanted, without, only, save, fail, quiet, place });
        engine.close();
        drop(engine);
        if temporary { let _ = std::fs::remove_dir_all(&dir); }
        return result;
    }
    if !without.is_empty() { seccore::api::call(&engine, "projectEdit", &json!({ "rulesOff": without })).map_err(failed)?; }
    let name = if address.is_empty() { "this computer".into() } else { address.clone() };
    if place.is_some() {
        // The same name is the same project each time, so that its course can be followed.
        let called = called.clone().unwrap_or_else(|| format!("{kind} {name}"));
        let s = engine.store();
        s.set_meta("id", &seccore::resultdb::project_id(&called)).and_then(|_| s.set_meta("name", &called)).map_err(failed)?;
    }
    let work = || -> Result<i32, Failed> {
        let target = if kind == "sample" {
            let mut t = seccore::samples::find(&address).and_then(|s| s.target(&dir.join("samples"), language == "en")).map_err(failed)?;
            for (k, v) in options.as_object().into_iter().flatten() { t.options[k] = v.clone() }
            t
        } else { Target { name, kind, address, authorized, options, ..Default::default() } };
        let id = if target.kind == "import" {
            let file = target.address.clone();
            let id = engine.store().save_target(&Target { kind: "source".into(), ..target }).map_err(failed)?;
            seccore::api::call(&engine, "import", &json!({ "id": id, "file": file })).map_err(failed)?["scanId"].as_i64().unwrap_or(0)
        } else { scan::run_now(&engine, target).map_err(failed)? };
        if !quiet && std::io::stderr().is_terminal() { eprint!("\r\x1b[K") }
        let row = engine.store().scan(id).map_err(failed)?;
        let list = engine.store().findings(id).map_err(failed)?;
        let text = if format == "text" { plain(&row, &list, &language) } else { report::make(&engine, id, &format, &Options::read(&json!({ "language": language, "standards": wanted }))).map_err(failed)?.0 };
        match &output {
            Some(f) => std::fs::write(f, text).map_err(|e| (3, format!("{}: {e}", f.display())))?,
            // A closed pipe (| head) is no failure.
            None => { let _ = std::io::stdout().write_all(text.as_bytes()); }
        }
        if row["state"] != "done" { return Err((3, format!("the scan did not finish: {}", row["error"].as_str().unwrap_or("")))) }
        if let Some(p) = &place { store(&engine, p, &[id])? }
        Ok(i32::from(fail.is_some_and(|f| list.iter().any(|x| x.severity >= f))))
    };
    let result = work();
    engine.close();
    drop(engine);
    if temporary { let _ = std::fs::remove_dir_all(&dir); }
    result
}

/// Keeps results in the database of --save-db.
fn store(engine: &Engine, p: &Place, scans: &[i64]) -> Result<(), Failed> {
    let password = std::env::var("SECCHECK_DB_PASSWORD").unwrap_or_default();
    seccore::resultdb::store_in(engine, p, &password, scans).map(|_| ()).map_err(|e| (3, format!("the results were not kept in the database: {}: {}", e.code, e.detail)))
}
/// The rules a name or a beginning (net.*) stands for.
fn rules(name: &str) -> Vec<String> {
    seccore::catalog::all().rules.keys().filter(|r| match name.strip_suffix('*') { Some(p) => !p.is_empty() && r.starts_with(p), None => *r == name }).cloned().collect()
}
struct Given { file: String, format: String, output: Option<PathBuf>, language: String, wanted: Vec<String>, without: Vec<String>, only: Vec<String>, save: bool, fail: Option<Severity>, quiet: bool, place: Option<Place> }
/// Every target of a project file. Reports go into a folder (--output), one for each target.
fn project(engine: &std::sync::Arc<Engine>, g: &Given) -> Result<i32, Failed> {
    let failed = |e: seccore::error::Error| (3, format!("{}: {}", e.code, e.detail));
    let file = std::path::absolute(&g.file).map_err(|e| (3, e.to_string()))?;
    let p = seccore::project::open(engine, &file.to_string_lossy(), true).map_err(failed)?;
    // Only for this run: the project keeps its own choice.
    let own = p["rulesOff"].clone();
    if !g.without.is_empty() {
        let all: Vec<Value> = own.as_array().into_iter().flatten().cloned().chain(g.without.iter().map(|r| json!(r))).collect();
        seccore::api::call(engine, "projectEdit", &json!({ "rulesOff": all })).map_err(failed)?;
    }
    engine.change_settings(&json!({ "autoSave": false })).map_err(failed)?;
    let list: Vec<Target> = engine.store().targets().map_err(failed)?.into_iter().filter(|t| g.only.is_empty() || g.only.contains(&t.name)).collect();
    if list.is_empty() { return Err(wrong("the project has no such target")) }
    if g.format != "text" && g.output.is_none() { return Err(wrong("--format needs --output <folder> here")) }
    if let Some(d) = &g.output { std::fs::create_dir_all(d).map_err(|e| (3, format!("{}: {e}", d.display())))? }
    let standards = if g.wanted.is_empty() { p["standards"].clone() } else { json!(g.wanted) };
    let mut code = 0;
    let mut done = vec![];
    for (n, t) in list.into_iter().enumerate() {
        let name = t.name.clone();
        // One target that cannot be reached does not hold up the others.
        let id = match scan::run_now(engine, t) { Ok(id) => id, Err(e) => { eprintln!("{name}: {}: {}", e.code, e.detail); code = 3; continue } };
        if !g.quiet && std::io::stderr().is_terminal() { eprint!("\r\x1b[K") }
        let row = engine.store().scan(id).map_err(failed)?;
        let found = engine.store().findings(id).map_err(failed)?;
        let (text, ending) = if g.format == "text" { (plain(&row, &found, &g.language), "txt") } else { report::make(engine, id, &g.format, &Options::read(&json!({ "language": g.language, "standards": standards }))).map_err(failed)? };
        match &g.output {
            Some(d) => { let f = d.join(format!("{}-{}.{ending}", n + 1, name.chars().map(|c| if c.is_alphanumeric() || "-_".contains(c) { c } else { '_' }).take(60).collect::<String>())); std::fs::write(&f, text).map_err(|e| (3, format!("{}: {e}", f.display())))? }
            None => { let _ = std::io::stdout().write_all(format!("== {name} ==\n{text}\n").as_bytes()); }
        }
        done.push(id);
        if row["state"] != "done" { eprintln!("{name}: the scan did not finish: {}", row["error"].as_str().unwrap_or("")); code = 3 }
        if code == 0 && g.fail.is_some_and(|f| found.iter().any(|x| x.severity >= f)) { code = 1 }
    }
    if let Some(p) = &g.place { store(engine, p, &done)? }
    if g.save {
        seccore::api::call(engine, "projectEdit", &json!({ "rulesOff": own })).map_err(failed)?;
        seccore::project::save(engine, None).map_err(failed)?;
    }
    Ok(code)
}

/// Downloads vulnerability data into a folder that later runs use with --lookup offline.
fn sets(args: Vec<String>) -> Result<i32, Failed> {
    use seccore::vulndb;
    let (mut names, mut data, mut args) = (Vec::new(), None, args.into_iter());
    while let Some(a) = args.next() {
        if a == "--data" { data = Some(PathBuf::from(args.next().ok_or_else(|| wrong("--data needs a value"))?)) } else if vulndb::SETS.contains(&a.as_str()) { names.push(a) } else { return Err(wrong(format!("no such set: {a}"))) }
    }
    if names.is_empty() { println!("{}", vulndb::SETS.join("\n")); return Ok(0) }
    let failed = |e: seccore::error::Error| (3, format!("{}: {}", e.code, e.detail));
    let engine = Engine::open(&data.ok_or_else(|| wrong("--data says where to keep it"))?, false, false).map_err(failed)?;
    for n in names {
        let count = vulndb::download(&engine, &n).map_err(failed)?;
        println!("{n:<20} {count}");
    }
    engine.close();
    Ok(0)
}

/// Brings downloaded data up to date, and says which targets of a project the news is about.
fn update(args: Vec<String>) -> Result<i32, Failed> {
    let (mut data, mut file, mut again, mut args) = (None, None, false, args.into_iter());
    while let Some(a) = args.next() {
        match a.as_str() {
            "--data" => data = Some(PathBuf::from(args.next().ok_or_else(|| wrong("--data needs a value"))?)),
            "--again" => again = true,
            a if a.starts_with('-') || file.is_some() => return Err(wrong(format!("unknown option: {a}"))),
            a => file = Some(PathBuf::from(a)),
        }
    }
    let failed = |e: seccore::error::Error| (3, format!("{}: {}", e.code, e.detail));
    let engine = Engine::open(&data.ok_or_else(|| wrong("--data says where it is kept"))?, false, false).map_err(failed)?;
    if let Some(f) = &file { seccore::project::open(&engine, &std::path::absolute(f).map_err(|e| (3, e.to_string()))?.to_string_lossy(), true).map_err(failed)?; }
    let r = seccore::update::run(&engine, true).map_err(failed)?;
    for s in r["sets"].as_array().into_iter().flatten() { println!("{:<20} {}", s[0].as_str().unwrap_or(""), s[1]) }
    if r["kev"].as_i64() > Some(0) { println!("{:<20} {}", "known exploited", r["kev"]) }
    let mut code = 0;
    if file.is_some() {
        let open = seccore::update::state(&engine)["open"].clone();
        for o in open.as_array().into_iter().flatten() {
            code = 1;
            println!("\n{}", o["name"].as_str().unwrap_or(""));
            for i in o["items"].as_array().into_iter().flatten() { let t = |k: &str| i[k].as_str().unwrap_or(""); println!("  {:<9} {:<20} {} {} · {}", t("severity"), t("id"), t("name"), t("version"), if t("kind") == "kev" { "now being exploited" } else { t("title") }) }
        }
        if again && code == 1 {
            engine.change_settings(&json!({ "autoSave": false })).map_err(failed)?;
            code = 0;
            for o in open.as_array().into_iter().flatten() {
                let t = engine.store().target(o["target"].as_i64().unwrap_or(0)).map_err(failed)?;
                let (name, id) = (t.name.clone(), scan::run_now(&engine, t).map_err(failed)?);
                let row = engine.store().scan(id).map_err(failed)?;
                if row["state"] != "done" { code = 3 }
                println!("\n{name}: {} · {}", row["state"].as_str().unwrap_or(""), row["counts"]);
            }
            seccore::project::save(&engine, None).map_err(failed)?;
        }
    }
    let error = r["error"].as_str().unwrap_or("");
    if !error.is_empty() { eprintln!("{error}"); code = 3 } else if code == 0 && r["sets"].as_array().is_some_and(Vec::is_empty) { println!("up to date") }
    engine.close();
    Ok(code)
}

/// What public services know about hashes, names and addresses. Exit code 1: one of them is known to be bad.
fn lookup(args: Vec<String>) -> Result<i32, Failed> {
    if args.is_empty() || args.iter().any(|a| a.starts_with('-')) { return Err(wrong("lookup needs a hash, a name, an address or a file")) }
    let mut code = 0;
    for a in args {
        let failed = |e: seccore::error::Error| (3, format!("{a}: {}: {}", e.code, e.detail));
        let what = if std::path::Path::new(&a).is_file() { seccore::intel::hash(&a).map_err(failed)? } else { a.clone() };
        let v = seccore::intel::look_up(&what, &[], |id| std::env::var(format!("SECCHECK_KEY_{}", id.to_uppercase())).unwrap_or_default()).map_err(failed)?;
        println!("{} {}", v["kind"].as_str().unwrap_or(""), v["value"].as_str().unwrap_or(""));
        for r in v["rows"].as_array().into_iter().flatten() {
            if r["state"] == "bad" { code = 1 }
            let count = match (r["count"].as_u64(), r["total"].as_u64()) { (Some(n), Some(t)) => format!(" {n}/{t}"), (Some(n), None) => format!(" {n}"), _ => String::new() };
            println!("  {:<18} {}{count} {}", r["name"].as_str().unwrap_or(""), r["state"].as_str().unwrap_or(""), r["error"].as_str().unwrap_or(""));
            for f in r["facts"].as_array().into_iter().flatten() { println!("      {}", f.as_str().unwrap_or("")) }
        }
    }
    Ok(code)
}

fn watch(engine: std::sync::Arc<Engine>) {
    std::thread::spawn(move || {
        let mut since = 0;
        while !engine.closing() {
            let (last, news) = engine.bus.after(since, Duration::from_millis(500));
            since = last;
            if let Some(n) = news.iter().rfind(|n| n["type"] == "progress") {
                let (d, t) = (n["done"].as_u64().unwrap_or(0), n["total"].as_u64().unwrap_or(0));
                let part = if t > 0 { format!(" {d}/{t}") } else { String::new() };
                eprint!("\r\x1b[K{}{part}  found {}", n["step"].as_str().unwrap_or(""), n["found"]);
            }
        }
    });
}

fn plain(row: &Value, list: &[seccore::model::Finding], language: &str) -> String {
    let colour = std::io::stdout().is_terminal();
    let mut o = String::new();
    for f in list {
        let w = seccore::catalog::words(f, language == "en");
        let label = format!("{:<8}", f.severity.name().to_uppercase());
        let label = if colour { format!("\x1b[{}m{label}\x1b[0m", ["90", "36", "33", "31", "1;31"][f.severity as usize]) } else { label };
        o.push_str(&format!("{label} {}\n         {}\n", w.title, f.location));
    }
    let n = |k: &str| row["counts"][k].as_i64().unwrap_or(0);
    o.push_str(&format!("\nscore {}/100   critical {}   high {}   medium {}   low {}   info {}\n", row["score"], n("critical"), n("high"), n("medium"), n("low"), n("info")));
    o
}

#[cfg(test)]
mod tests {
    use super::*;
    fn go(a: &[&str]) -> Result<i32, Failed> {
        run(a.iter().map(|s| s.to_string()).collect())
    }

    #[test]
    fn a_folder_is_scanned_and_the_exit_code_tells() {
        let d = tempfile::tempdir().unwrap();
        std::fs::write(d.path().join("a.py"), "import os\nos.system('rm ' + name)\n").unwrap();
        let out = d.path().join("r.sarif");
        let (src, file) = (d.path().to_str().unwrap(), out.to_str().unwrap());
        let base = ["source", src, "--lookup", "off", "--quiet", "--format", "sarif", "--output", file];
        assert_eq!(go(&base).unwrap(), 0);
        assert!(std::fs::read_to_string(&out).unwrap().contains("code.py-shell"));
        assert_eq!(go(&[&base[..], &["--fail-on", "low"]].concat()).unwrap(), 1);
    }
    #[test]
    fn results_are_kept_in_a_database_under_the_same_project() {
        let d = tempfile::tempdir().unwrap();
        std::fs::write(d.path().join("a.py"), "import os\nos.system('rm ' + name)\n").unwrap();
        let db = format!("sqlite:{}", d.path().join("r.db").display());
        let base = ["source", d.path().to_str().unwrap(), "--lookup", "off", "--quiet", "--format", "json", "--output", "-", "--save-db", &db, "--db-project", "Shop"];
        let out = d.path().join("o.json");
        let base: Vec<&str> = base.iter().map(|a| if *a == "-" { out.to_str().unwrap() } else { a }).collect();
        for _ in 0..2 { assert_eq!(go(&base).unwrap(), 0) }
        let e = Engine::open(&d.path().join("data"), false, false).unwrap();
        let ask = |m: &str, a: Value| seccore::api::call(&e, m, &a).unwrap();
        ask("resultsDbSave", json!({ "config": { "on": true, "kind": "sqlite", "file": d.path().join("r.db") } }));
        let p = ask("resultsDbProjects", json!({}))["projects"].clone();
        assert!(p.as_array().unwrap().len() == 1 && p[0]["name"] == "Shop" && p[0]["results"] == 2, "{p}");
        assert_eq!(go(&["source", ".", "--save-db", "ftp://x"]).unwrap_err().0, 2);
        e.close();
    }
    #[test]
    fn an_example_is_checked_and_its_parts_listed() {
        let d = tempfile::tempdir().unwrap();
        let out = d.path().join("parts.cdx.json");
        assert_eq!(go(&["sample", "licences", "--lookup", "off", "--quiet", "--format", "cdx", "--output", out.to_str().unwrap(), "--fail-on", "high"]).unwrap(), 1);
        assert!(std::fs::read_to_string(&out).unwrap().contains("pkg:npm/chart-kit@2.1.0"));
        assert_eq!(go(&["sample"]).unwrap(), 0);
        assert_eq!(go(&["sample", "nothing", "--quiet"]).unwrap_err().0, 3);
        assert_eq!(go(&["lookup"]).unwrap_err().0, 2);
        assert_eq!(go(&["lookup", "192.168.0.1"]).unwrap_err().0, 3);
    }
    #[test]
    fn a_project_is_checked_as_a_whole() {
        let d = tempfile::tempdir().unwrap();
        let src = d.path().join("src");
        std::fs::create_dir(&src).unwrap();
        std::fs::write(src.join("a.py"), "import os\nos.system('rm ' + name)\n").unwrap();
        let (file, out) = (d.path().join("p.msec"), d.path().join("reports"));
        let (f, o) = (file.to_str().unwrap(), out.to_str().unwrap());
        let e = Engine::open(&d.path().join("data"), false, false).unwrap();
        let ask = |m: &str, a: Value| seccore::api::call(&e, m, &a).unwrap();
        ask("projectNew", json!({ "name": "P", "file": f }));
        for n in ["one", "two"] { ask("saveTarget", json!({ "target": { "name": n, "kind": "source", "address": src, "authorized": true, "options": { "history": false } } })); }
        ask("projectSave", json!({}));
        let base = ["project", f, "--lookup", "off", "--quiet", "--format", "json", "--output", o];
        assert_eq!(go(&[&base[..], &["--fail-on", "low", "--save"]].concat()).unwrap(), 1);
        assert!(std::fs::read_to_string(out.join("2-two.json")).unwrap().contains("code.py-shell"));
        ask("projectOpen", json!({ "file": f, "discard": true }));
        assert_eq!(e.store().scans().unwrap().len(), 2);
        assert_eq!(go(&[&base[..], &["--fail-on", "low", "--only", "one", "--without", "code.*"]].concat()).unwrap(), 0);
        assert_eq!(go(&[&base[..], &["--only", "none"]].concat()).unwrap_err().0, 2);
        assert_eq!(go(&["project", o, "--quiet"]).unwrap_err().0, 3);
        e.close();
    }
    #[test]
    fn findings_of_others_become_a_report() {
        let d = tempfile::tempdir().unwrap();
        let (file, out) = (d.path().join("test.csv"), d.path().join("r.json"));
        // As a Korean spreadsheet program saves it: not in UTF-8.
        std::fs::write(&file, [&b"\xc3\xeb\xbe\xe0\xc1\xa1\xb8\xed,\xc0\xa7\xc7\xe8\xb5\xb5,\xc0\xa7\xc4\xa1\n"[..], b"SQL injection,\xbb\xf3,https://a.example/login\n"].concat()).unwrap();
        let (f, o) = (file.to_str().unwrap(), out.to_str().unwrap());
        assert_eq!(go(&["import", f, "--quiet", "--format", "json", "--output", o, "--fail-on", "high"]).unwrap(), 1);
        let text = std::fs::read_to_string(&out).unwrap();
        assert!(text.contains("SQL injection") && text.contains("https://a.example/login"), "{text}");
        std::fs::write(&file, "nothing").unwrap();
        assert_eq!(go(&["import", f, "--quiet"]).unwrap_err().0, 3);
    }
    #[test]
    fn wrong_use_is_told() {
        for a in [&["x"][..], &["web"], &["source", ".", "--format", "exe"], &["web", "a.com", "--active"], &["data", "x"], &["data", "npm"], &["host", "--fail-on", "x"], &["source", ".", "--standard", "x"]] { assert_eq!(go(a).unwrap_err().0, 2, "{a:?}") }
        assert_eq!(go(&["source", "/no/such/folder", "--quiet"]).unwrap_err().0, 3);
    }
}
