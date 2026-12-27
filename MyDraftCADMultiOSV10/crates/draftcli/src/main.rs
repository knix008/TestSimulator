//! MyDraftCAD without a window: converts drawings, runs command files, tells what is in a drawing.
use draftcore::api::{open, save};
use draftcore::model::Doc;
use draftcore::session::Session;
use draftcore::table::TOOLS;
use std::collections::BTreeMap;
use std::path::Path;

const HELP: &str = "\
MyDraftCAD on the command line

  mdc convert IN OUT            between .mdc, .dxf and .dwg; from .jww and .pic; to .svg, .nc
  mdc run COMMANDS [IN] OUT     draws what a command file says, on IN or an empty drawing
  mdc info IN                   layers, blocks, entities and the size of a drawing
  mdc tools                     every tool with its words and options
  mdc tools ko|en               the same as the tables of the guide
";

fn end(p: &str) -> String {
    Path::new(p).extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default()
}
fn read(p: &str) -> Result<Doc, String> {
    let b = std::fs::read(p).map_err(|e| format!("{p}: {e}"))?;
    let (d, lost) = open(&b).map_err(|e| format!("{p}: {}", e.1))?;
    for (k, n) in lost.as_object().into_iter().flatten() { eprintln!("{p}: left out {n} × {k}") }
    Ok(d)
}
fn write(d: &Doc, p: &str) -> Result<(), String> {
    let kind = match end(p).as_str() { "dwg" => "dwg-2018".into(), "nc" => return std::fs::write(p, draftcore::machine::gcode(d, &[], &Default::default())).map_err(|e| format!("{p}: {e}")), k => k.to_string() };
    let b = save(d, &kind).map_err(|e| format!("{p}: {}", e.1))?;
    std::fs::write(p, b).map_err(|e| format!("{p}: {e}"))
}

pub fn run(a: &[&str]) -> Result<String, String> {
    match a {
        ["convert", from, to] => { write(&read(from)?, to)?; Ok(String::new()) }
        ["run", script, rest @ ..] if matches!(rest.len(), 1 | 2) => {
            let doc = if rest.len() == 2 { read(rest[0])? } else { Doc::default() };
            let text = std::fs::read_to_string(script).map_err(|e| format!("{script}: {e}"))?;
            let mut s = Session::new(doc, "");
            let mut out = s.script(&text).map_err(|(n, e)| format!("{script}:{n}: {}", e.1))?;
            out.extend(s.told.iter().map(|t| format!("{}: {}", t.1, t.2)));
            write(&s.doc, rest[rest.len() - 1])?;
            Ok(out.join("\n"))
        }
        ["info", from] => {
            let d = read(from)?;
            let mut kinds: BTreeMap<&str, usize> = BTreeMap::new();
            d.entities.iter().for_each(|e| *kinds.entry(e.shape.name()).or_insert(0) += 1);
            let b = d.bounds().size();
            let mut o = format!("unit      {}\nsize      {} × {}\nlayers    {}\nblocks    {}\nentities  {}", d.unit, b.0, b.1, d.layers.iter().map(|l| l.name.as_str()).collect::<Vec<_>>().join(", "), d.blocks.len(), d.entities.len());
            kinds.iter().for_each(|(k, n)| o += &format!("\n  {k:<8}{n}"));
            Ok(o)
        }
        ["tools"] => Ok(TOOLS.iter().map(|t| format!("{:<9}{:<16}{:<34}{:<28}{}", t.group, t.id, t.en, t.keys.join(", "), t.opts.iter().map(|o| o.k).collect::<Vec<_>>().join(", "))).collect::<Vec<_>>().join("\n")),
        ["tools", l @ ("ko" | "en")] => Ok(draftcore::table::guide(*l == "ko")),
        [] | ["help" | "--help" | "-h"] => Ok(HELP.into()),
        _ => Err(HELP.into()),
    }
}
fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match run(&args.iter().map(String::as_str).collect::<Vec<_>>()) {
        Ok(t) => if !t.is_empty() { println!("{t}") },
        Err(e) => { eprintln!("{e}"); std::process::exit(1) }
    }
}

#[cfg(test)]
mod tests {
    use super::run;

    #[test]
    fn a_command_file_becomes_a_drawing() {
        let dir = std::env::temp_dir().join(format!("mdc-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = |n: &str| dir.join(n).to_string_lossy().into_owned();
        std::fs::write(p("a.txt"), "li\n0,0\n@10,0\n@0,10\nc\nk\n").unwrap();
        run(&["run", &p("a.txt"), &p("a.dxf")]).unwrap();
        run(&["convert", &p("a.dxf"), &p("a.mdc")]).unwrap();
        run(&["convert", &p("a.mdc"), &p("a.dwg")]).unwrap();
        run(&["convert", &p("a.dwg"), &p("a.nc")]).unwrap();
        assert!(std::fs::read_to_string(p("a.nc")).unwrap().contains("G1 "));
        run(&["convert", &p("a.mdc"), &p("a.svg")]).unwrap();
        assert!(run(&["info", &p("a.mdc")]).unwrap().contains("line    3"));
        std::fs::write(p("b.txt"), "li\n0,0\nwrong").unwrap();
        assert!(run(&["run", &p("b.txt"), &p("b.dxf")]).unwrap_err().contains(":3:"));
        assert!(run(&["convert", &p("none.dxf"), &p("c.mdc")]).is_err() && run(&["fly"]).is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
