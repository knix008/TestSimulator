//! `mbs`: the engine without the page, for batch work and scripts.
use bimcore::api::{Answer, App};
use bimcore::cloud::base64;
use bimcore::review::PARTS;
use serde_json::{json, Value};
use std::path::Path;

const HELP: &str = "\
MyBuildingSketch from the command line

  mbs info FILE                       levels, elements and quantities
  mbs convert IN OUT [--level NAME]   mbs, ifc  ->  mbs, ifc, glb, obj, stl, dxf (a plan)
  mbs drawing FILE OUT.svg [--plan LEVEL | --side south] [--size A3] [--scale 100]
  mbs schedule FILE KIND [OUT.csv]    door, window, room, wall ... materials
  mbs schedule FILE --in TABLE.csv OUT.mbs     takes changed values back in
  mbs check FILE [--only PARTS] [--strict]     every problem there is; --strict fails on errors
                                      PARTS: model,site,services,clash,exits,energy,structure
  mbs compare OLD NEW                 what is new, gone and changed
  mbs merge BASE MINE THEIRS OUT.mbs  brings two versions together
  mbs generate \"WISH\" OUT.mbs         a building from words (built-in rules)
  mbs generate --scheme FILE.json OUT.mbs
  mbs script FILE SCRIPT OUT.mbs      runs a visual script (its name in FILE, or a .json)
  mbs bcf FILE OUT.bcfzip | mbs bcf FILE IN.bcfzip OUT.mbs
  mbs call FILE '{\"do\": ...}' [OUT.mbs]   any call of the engine

  --json   answers as JSON
";

type R<T> = Result<T, String>;

struct Cli {
    app: App,
    /// Without the options.
    words: Vec<String>,
    options: Vec<(String, String)>,
    json: bool,
}

fn read(path: &str) -> R<Vec<u8>> {
    std::fs::read(path).map_err(|e| format!("{path}: {e}"))
}
fn read_text(path: &str) -> R<String> {
    String::from_utf8(read(path)?).map_err(|_| format!("{path}: not a text file"))
}
fn kind(path: &str) -> String {
    Path::new(path).extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default()
}
/// Written beside and then renamed, so that a failure leaves what was there.
fn write(path: &str, b: &[u8]) -> R<()> {
    let part = format!("{path}.part");
    std::fs::write(&part, b).and_then(|_| std::fs::rename(&part, path)).map_err(|e| format!("{path}: {e}"))
}

impl Cli {
    fn new(args: Vec<String>) -> R<Cli> {
        let (mut words, mut options, mut json) = (vec![], vec![], false);
        let mut it = args.into_iter();
        while let Some(a) = it.next() {
            match a.strip_prefix("--") {
                Some("json") => json = true,
                Some("strict") => options.push(("strict".into(), String::new())),
                Some(k) if ["level", "plan", "side", "size", "scale", "scheme", "in", "only"].contains(&k) => options.push((k.into(), it.next().ok_or(format!("--{k} needs a value"))?)),
                Some(k) => return Err(format!("unknown option --{k}")),
                None => words.push(a),
            }
        }
        Ok(Cli { app: App::default(), words, options, json })
    }
    fn word(&self, i: usize, what: &str) -> R<String> {
        self.words.get(i).cloned().ok_or(format!("{what} is missing"))
    }
    fn option(&self, k: &str) -> Option<&str> {
        self.options.iter().find(|o| o.0 == k).map(|o| o.1.as_str())
    }
    fn ask(&mut self, q: Value) -> R<Value> {
        match self.app.call(&q)? {
            Answer::Json(v) => Ok(v),
            Answer::Bytes(_) => Err("this call answers with a file".into()),
        }
    }
    fn file(&mut self, q: Value) -> R<Vec<u8>> {
        match self.app.call(&q)? {
            Answer::Bytes(b) => Ok(b),
            Answer::Json(v) => Ok(v.to_string().into_bytes()),
        }
    }
    fn open(&mut self, path: &str) -> R<Value> {
        let text = read_text(path)?;
        match kind(path).as_str() {
            "ifc" => self.ask(json!({ "do": "import", "format": "ifc", "text": text })),
            _ => self.ask(json!({ "do": "open", "text": text })),
        }
        .map_err(|e| format!("{path}: {e}"))
    }
    fn save(&mut self, path: &str) -> R<()> {
        let b = self.file(json!({ "do": "save" }))?;
        write(path, &b)
    }
    /// A level by its name or its number; none: the lowest one above the ground.
    fn level(&mut self, name: Option<&str>) -> R<u64> {
        let s = self.ask(json!({ "do": "state" }))?;
        let all = s["levels"].as_array().cloned().unwrap_or_default();
        let found = match name {
            Some(n) => all.iter().find(|l| l["name"] == n || l["id"].to_string() == n),
            None => all.iter().find(|l| l["z"].as_f64() >= Some(0.0)).or(all.first()),
        };
        found.and_then(|l| l["id"].as_u64()).ok_or_else(|| format!("no level {}; there are: {}", name.unwrap_or(""), all.iter().filter_map(|l| l["name"].as_str()).collect::<Vec<_>>().join(", ")))
    }

    fn run(&mut self) -> R<i32> {
        let act = self.words.first().cloned().unwrap_or_default();
        match act.as_str() {
            "" | "help" => print!("{HELP}"),
            "version" => println!("{}", env!("CARGO_PKG_VERSION")),
            "info" => self.info()?,
            "convert" => {
                let (from, to) = (self.word(1, "the file to read")?, self.word(2, "the file to write")?);
                self.open(&from)?;
                self.export(&to)?;
                println!("{to}");
            }
            "drawing" => self.drawing()?,
            "schedule" => self.schedule()?,
            "check" => return self.check(),
            "compare" => {
                let (old, new) = (read_text(&self.word(1, "the old file")?)?, self.word(2, "the new file")?);
                self.open(&new)?;
                let v = self.ask(json!({ "do": "compare", "text": old }))?;
                println!("{}", if self.json { v.to_string() } else { pretty(&v) });
            }
            "merge" => {
                let (base, mine, theirs, out) = (self.word(1, "the common file")?, self.word(2, "my file")?, self.word(3, "their file")?, self.word(4, "the file to write")?);
                self.open(&mine)?;
                let both = self.ask(json!({ "do": "merge", "base": read_text(&base)?, "theirs": read_text(&theirs)? }))?;
                self.save(&out)?;
                both.as_array().into_iter().flatten().for_each(|b| println!("changed on both sides, mine stays: {}", b.as_str().unwrap_or("")));
                println!("{out}");
            }
            "generate" => {
                let (scheme, out) = match self.option("scheme").map(String::from) {
                    Some(f) => (self.ask(json!({ "do": "aiRead", "answer": read_text(&f)? }))?, self.word(1, "the file to write")?),
                    None => {
                        let wish = self.word(1, "the wish")?;
                        (self.ask(json!({ "do": "aiOffline", "wish": wish }))?, self.word(2, "the file to write")?)
                    }
                };
                self.ask(json!({ "do": "generate", "scheme": scheme }))?;
                self.ask(json!({ "do": "strengthen", "settle": true }))?;
                self.export(&out)?;
                println!("{out}");
            }
            "script" => {
                let (file, name, out) = (self.word(1, "the building")?, self.word(2, "the script")?, self.word(3, "the file to write")?);
                let state = self.open(&file)?;
                let script = if kind(&name) == "json" {
                    serde_json::from_str(&read_text(&name)?).map_err(|e| format!("{name}: {e}"))?
                } else {
                    state["views"].as_array().into_iter().flatten().find(|v| v["kind"] == "script" && v["name"] == name.as_str()).cloned().ok_or(format!("no script {name} in {file}"))?
                };
                self.ask(json!({ "do": "script", "script": script }))?;
                self.save(&out)?;
                println!("{out}");
            }
            "bcf" => {
                let (file, a) = (self.word(1, "the building")?, self.word(2, "the BCF file")?);
                self.open(&file)?;
                if let Some(out) = self.words.get(3).cloned() {
                    let n = self.ask(json!({ "do": "bcfIn", "data": base64(&read(&a)?) }))?;
                    self.save(&out)?;
                    println!("{n} issues -> {out}");
                } else {
                    let b = self.file(json!({ "do": "bcfOut" }))?;
                    write(&a, &b)?;
                    println!("{a}");
                }
            }
            "call" => {
                let (file, q) = (self.word(1, "the building")?, self.word(2, "the call")?);
                let q: Value = serde_json::from_str(&q).map_err(|e| format!("the call is not JSON: {e}"))?;
                self.open(&file)?;
                let b = self.file(q)?;
                use std::io::Write;
                std::io::stdout().write_all(&b).map_err(|e| e.to_string())?;
                if let Some(out) = self.words.get(3).cloned() {
                    self.save(&out)?;
                }
            }
            other => return Err(format!("unknown command {other}; `mbs help` shows all of them")),
        }
        Ok(0)
    }

    fn export(&mut self, to: &str) -> R<()> {
        let k = kind(to);
        if k == "mbs" {
            return self.save(to);
        }
        let name = self.option("level").map(String::from);
        let level = if k == "dxf" { self.level(name.as_deref())? } else { 0 };
        let b = self.file(json!({ "do": "export", "format": k, "level": level }))?;
        write(to, &b)?;
        if k == "obj" {
            // The colours of an OBJ file stand in a file beside it.
            let b = self.file(json!({ "do": "export", "format": "mtl" }))?;
            write(&Path::new(to).with_extension("mtl").to_string_lossy(), &b)?;
        }
        Ok(())
    }

    fn info(&mut self) -> R<()> {
        let f = self.word(1, "the file")?;
        let s = self.open(&f)?;
        if self.json {
            println!("{}", json!({ "name": s["name"], "info": s["info"], "levels": s["levels"], "count": s["count"] }));
            return Ok(());
        }
        println!("{}", s["name"].as_str().unwrap_or(""));
        println!("\nLevels");
        for l in s["levels"].as_array().into_iter().flatten().rev() {
            println!("  {:>9.0} mm  {}", l["z"].as_f64().unwrap_or(0.0), l["name"].as_str().unwrap_or(""));
        }
        println!("\nElements");
        for (k, n) in s["count"].as_object().into_iter().flatten() {
            println!("  {:>9}  {k}", n.as_u64().unwrap_or(0));
        }
        Ok(())
    }

    fn drawing(&mut self) -> R<()> {
        let (f, out) = (self.word(1, "the building")?, self.word(2, "the SVG file")?);
        let state = self.open(&f)?;
        let view = match self.option("side").map(String::from) {
            Some(s) if ["south", "north", "east", "west"].contains(&s.as_str()) => json!({ "kind": "elevation", "side": s, "id": "e", "name": s }),
            Some(s) => return Err(format!("no side {s}: south, north, east or west")),
            None => {
                let l = self.option("plan").map(String::from);
                json!({ "kind": "plan", "level": self.level(l.as_deref())? })
            }
        };
        let size = self.option("size").unwrap_or("A3").to_string();
        let sizes = self.ask(json!({ "do": "library" }))?["sheets"].clone();
        let (w, h) = sizes.as_array().into_iter().flatten().find(|s| s[0] == size.as_str()).map(|s| (s[1].as_f64().unwrap_or(420.0), s[2].as_f64().unwrap_or(297.0))).ok_or(format!("no paper size {size}"))?;
        // The drawing stands beside the title block.
        let room = (w - 40.0 - (w * 0.17).clamp(48.0, 120.0), h - 50.0);
        let scale = match self.option("scale") {
            Some(s) => s.trim_start_matches("1:").parse::<f64>().ok().filter(|s| *s >= 1.0).ok_or("the scale is a number such as 100")?,
            None => {
                let shapes = self.ask(json!({ "do": "drawing", "view": view }))?;
                let pts: Vec<(f64, f64)> = shapes.as_array().into_iter().flatten().filter(|s| s["cat"] != "site" && s["cat"] != "terrain").flat_map(|s| s["pts"].as_array().cloned().unwrap_or_default()).filter_map(|p| Some((p[0].as_f64()?, p[1].as_f64()?))).collect();
                let span = |g: fn(&(f64, f64)) -> f64| pts.iter().map(g).fold(f64::MIN, f64::max) - pts.iter().map(g).fold(f64::MAX, f64::min);
                let (x, y) = if pts.is_empty() { (1.0, 1.0) } else { (span(|p| p.0), span(|p| p.1)) };
                [10., 20., 50., 100., 200., 300., 500., 1000., 2000.].into_iter().find(|s| x / s < room.0 && y / s < room.1).unwrap_or(5000.)
            }
        };
        let sheet = json!({ "number": "A-001", "name": state["name"], "size": size, "revisions": [], "places": [{ "view": view, "x": 15.0 + room.0 / 2.0, "y": h / 2.0 - 8.0, "scale": scale }] });
        let svg = self.ask(json!({ "do": "sheet", "sheet": sheet }))?;
        write(&out, svg.as_str().unwrap_or("").as_bytes())?;
        println!("{out}  1:{scale}");
        Ok(())
    }

    fn schedule(&mut self) -> R<()> {
        let f = self.word(1, "the building")?;
        self.open(&f)?;
        if let Some(t) = self.option("in").map(String::from) {
            let out = self.word(2, "the file to write")?;
            let n = self.ask(json!({ "do": "tableIn", "text": read_text(&t)? }))?;
            self.save(&out)?;
            println!("{n} -> {out}");
            return Ok(());
        }
        let cat = self.word(2, "what to list")?;
        let t = self.ask(json!({ "do": "schedule", "cat": cat }))?;
        if self.json {
            println!("{t}");
            return Ok(());
        }
        let row = |r: &Value| r.as_array().into_iter().flatten().map(|c| cell(c.as_str().unwrap_or(""))).collect::<Vec<_>>().join(",");
        let text: String = std::iter::once(row(&t["columns"])).chain(t["rows"].as_array().into_iter().flatten().map(row)).map(|r| r + "\r\n").collect();
        match self.words.get(3) {
            // The mark tells spreadsheet programs that this is UTF-8.
            Some(out) => { write(out, format!("\u{feff}{text}").as_bytes())?; println!("{out}"); }
            None => print!("{text}"),
        }
        Ok(())
    }

    fn check(&mut self) -> R<i32> {
        let f = self.word(1, "the building")?;
        self.open(&f)?;
        let parts = self.option("only").map_or_else(|| PARTS.join(","), String::from);
        let (mut all, mut undone) = (vec![], vec![]);
        for p in parts.split(',').map(str::trim) {
            if !PARTS.contains(&p) {
                return Err(format!("unknown part {p}; there are {}", PARTS.join(", ")));
            }
            let r = self.ask(json!({ "do": "review", "of": p }))?;
            all.extend(r["problems"].as_array().cloned().unwrap_or_default());
            undone.extend(r["report"]["error"].as_str().map(|e| format!("{p}: not worked out, {e}")));
        }
        let rank = |i: &Value| ["error", "warning", "hint"].iter().position(|l| i["level"] == *l);
        all.sort_by_key(rank);
        let of = |l: &str| all.iter().filter(|i| i["level"] == l).count();
        let errors = of("error");
        if self.json {
            println!("{}", json!(all));
        } else {
            for i in &all {
                let ids: Vec<_> = i["ids"].as_array().into_iter().flatten().map(|n| format!("#{n}")).collect();
                let more = if ids.len() > 8 { format!(" and {} more", ids.len() - 8) } else { String::new() };
                println!("{:<8} {:<10} {:<18} {:>9.2}  {}{more}", i["level"].as_str().unwrap_or(""), i["from"].as_str().unwrap_or(""), i["rule"].as_str().unwrap_or(""), i["value"].as_f64().unwrap_or(0.0), ids[..ids.len().min(8)].join(" "));
            }
            undone.iter().for_each(|u| println!("{u}"));
            println!("{errors} errors, {} warnings, {} hints", of("warning"), of("hint"));
        }
        Ok(i32::from(errors > 0 && self.option("strict").is_some()))
    }
}

/// A cell of a CSV file; what a spreadsheet would run as a formula stays text.
fn cell(v: &str) -> String {
    let v = if v.starts_with(['=', '+', '-', '@']) && v.parse::<f64>().is_err() { format!("'{v}") } else { v.into() };
    if v.contains([',', '"', '\n']) { format!("\"{}\"", v.replace('"', "\"\"")) } else { v }
}
fn pretty(v: &Value) -> String {
    serde_json::to_string_pretty(v).unwrap_or_default()
}

fn main() {
    let r = Cli::new(std::env::args().skip(1).collect()).and_then(|mut c| c.run());
    std::process::exit(r.unwrap_or_else(|e| { eprintln!("mbs: {e}"); 2 }));
}
