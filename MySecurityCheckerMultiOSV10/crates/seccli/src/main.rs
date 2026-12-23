//! `seccheck`: a scan from the command line.
//! Exit codes: 0 fine, 1 something at or above --fail-on was found, 2 wrong use, 3 the scan failed.
use seccore::engine::Engine;
use seccore::model::{Severity, Target};
use seccore::report::{self, Options};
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
       seccheck standards                      the standards a report can be judged by

options:
  --format text|html|md|csv|json|sarif   what to write (default: text)
  --output <file>                        where to write it (default: the terminal)
  --language en|ko                       language of the report (default: en)
  --standard <id>                        judge by this standard; may be repeated
  --fail-on critical|high|medium|low     exit with 1 when something this serious is found
  --lookup online|offline|off            where known vulnerabilities are looked up
  --set <name>=<value>                   an option of the scan, e.g. ports=1-1000, pages=200
  --i-am-authorized                      I own the target or have permission to test it
  --active                               also send harmless test input (needs --i-am-authorized)
  --data <folder>                        keep the database here instead of a temporary folder
  --quiet                                no progress";

fn main() {
    std::process::exit(match run(std::env::args().skip(1).collect()) {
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
            for s in standards::all() { println!("{:<16} {} ({})", s.id, s.name[1], s.edition) }
            return Ok(0);
        }
        "host" | "network" | "web" | "source" => {}
        other => return Err(wrong(format!("unknown command: {other}"))),
    }
    let (mut address, mut format, mut output, mut language) = (String::new(), "text".to_string(), None, "en".to_string());
    let (mut fail, mut lookup, mut data, mut quiet, mut authorized) = (None, None, None, false, false);
    let mut options = json!({});
    let mut wanted: Vec<String> = Vec::new();
    while let Some(a) = args.next() {
        let mut value = || args.next().ok_or_else(|| wrong(format!("{a} needs a value")));
        match a.as_str() {
            "--format" => format = value()?,
            "--output" | "-o" => output = Some(PathBuf::from(value()?)),
            "--language" => language = value()?,
            "--standard" => { let v = value()?; standards::find(&v).ok_or_else(|| wrong(format!("no such standard: {v}")))?; wanted.push(v) }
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
    if kind != "host" && address.is_empty() { return Err(wrong("what should be scanned?")) }
    if !["text", "html", "md", "csv", "json", "sarif"].contains(&format.as_str()) { return Err(wrong(format!("unknown format: {format}"))) }
    if options["active"] == true && !authorized { return Err(wrong("--active needs --i-am-authorized")) }

    let failed = |e: seccore::error::Error| (3, format!("{}: {}", e.code, e.detail));
    let temporary = data.is_none();
    let dir = data.unwrap_or_else(|| std::env::temp_dir().join(format!("seccheck-{}", seccore::util::random_id())));
    let engine = Engine::open(&dir, false, false).map_err(failed)?;
    if let Some(l) = lookup { engine.change_settings(&json!({ "lookup": l })).map_err(failed)?; }
    if !quiet && std::io::stderr().is_terminal() { watch(engine.clone()) }
    let name = if address.is_empty() { "this computer".into() } else { address.clone() };
    let work = || -> Result<i32, Failed> {
        let id = scan::run_now(&engine, Target { name, kind, address, authorized, options, ..Default::default() }).map_err(failed)?;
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
        Ok(i32::from(fail.is_some_and(|f| list.iter().any(|x| x.severity >= f))))
    };
    let result = work();
    engine.close();
    drop(engine);
    if temporary { let _ = std::fs::remove_dir_all(&dir); }
    result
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
    fn wrong_use_is_told() {
        for a in [&["x"][..], &["web"], &["source", ".", "--format", "exe"], &["web", "a.com", "--active"], &["host", "--fail-on", "x"], &["source", ".", "--standard", "x"]] { assert_eq!(go(a).unwrap_err().0, 2, "{a:?}") }
        assert_eq!(go(&["source", "/no/such/folder", "--quiet"]).unwrap_err().0, 3);
    }
}
