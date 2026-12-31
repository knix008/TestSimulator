//! Typesets the user's guide and the tutorial with their pictures → doc/*.pdf, which the program prints.
//!   cargo run -p texbuild --example guides -- [--home folder]
use serde_json::json;
use std::path::{Path, PathBuf};
use texbuild::desk::Desk;

fn main() {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..").canonicalize().expect("the project"); let doc = root.join("doc");
    let own = std::env::temp_dir().join(format!("mylatex-guides-{}", std::process::id()));
    let home = a.iter().position(|x| x == "--home").and_then(|i| a.get(i + 1)).map_or_else(|| own.join("home"), PathBuf::from);
    let mut desk = Desk::new(&home, false); desk.with.push(root.join("assets/fonts")); let mut bad = 0;
    for name in ["UsersGuide", "UsersGuide.en", "Tutorial", "Tutorial.en"] {
        let text = std::fs::read_to_string(doc.join(format!("{name}.md"))).expect(name).replace("\r\n", "\n");
        let (title, rest) = text.split_once('\n').expect("a title"); let ko = !name.ends_with(".en"); let p = own.join(name);
        // The title is the first line; a picture stands where it is named, without a number.
        let mut body = latexcore::convert::from_markdown(rest, false).replace("\\begin{figure}[htbp]\n  \\centering\n", "\\begin{center}\n").replace("\\end{figure}", "\\end{center}").replace("[width=.8\\linewidth]", "[width=.8\\linewidth,height=.42\\textheight,keepaspectratio]");
        while let Some(i) = body.find("  \\caption{") { let z = body[i..].find('\n').map_or(body.len(), |z| i + z + 1); body.replace_range(i..z, "") }
        // "1.2 Heading" has its number already; tables wider than the page are set smaller.
        body = body.replace("  \\begin{tabular}", "  \\begin{adjustbox}{max width=\\linewidth}\\begin{tabular}").replace("\\end{tabular}", "\\end{tabular}\\end{adjustbox}");
        let whole = latexcore::convert::document(&body, title.trim_start_matches('#').trim(), ko).replace("\\date{\\today}", "\\date{}").replace("\\usepackage{hyperref}", "\\usepackage[margin=22mm]{geometry}\n\\usepackage{adjustbox,parskip}\n\\setcounter{secnumdepth}{-1}\n\\usepackage[hidelinks]{hyperref}");
        std::fs::create_dir_all(&p).expect("a folder"); std::fs::write(p.join("main.tex"), whole).expect("the text");
        for f in text.split("](images/").skip(1) { let f = f.split(')').next().unwrap(); let to = p.join("images").join(f); std::fs::create_dir_all(to.parent().unwrap()).expect("a folder"); std::fs::copy(doc.join("images").join(f), to).expect(f); }
        let r = desk.call("build", &json!({ "root": p, "main": "main.tex", "seconds": 600 }), &[], &|_, _| {}).map(|r| r.0);
        let pdf = desk.call("result", &json!({ "root": p, "main": "main.tex", "what": "pdf" }), &[], &|_, _| {}).map(|r| r.1).unwrap_or_default();
        let notes: Vec<String> = match &r { Ok(r) => r["notes"].as_array().into_iter().flatten().filter(|n| n["level"] == "error" || n["level"] == "warning").map(|n| n["text"].to_string()).collect(), Err(e) => vec![e.clone()] };
        if pdf.is_empty() || !notes.is_empty() { bad += 1; println!("BAD  {name} {}", notes.join(" · ")) }
        if !pdf.is_empty() { println!("ok   {name}.pdf  {} pages  {} KB", latexcore::pdf::Pdf::open(pdf.clone()).expect("a PDF").sizes().len(), pdf.len() >> 10); std::fs::write(doc.join(format!("{name}.pdf")), pdf).expect("writing") }
    }
    let _ = std::fs::remove_dir_all(own); std::process::exit((bad > 0) as i32)
}
