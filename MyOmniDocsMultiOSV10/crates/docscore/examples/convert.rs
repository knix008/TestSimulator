//! Converts one file into another format with the MyOmniDocs core:
//!   cargo run -p docscore --example convert -- input.docx output.odt
//! The output format comes from the output file's extension.

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.len() != 2 {
        eprintln!("usage: convert <input> <output>");
        std::process::exit(2);
    }
    let bytes = std::fs::read(&args[0]).unwrap_or_else(|e| {
        eprintln!("{}: {e}", args[0]);
        std::process::exit(1);
    });
    let doc = docscore::import(&args[0], &bytes).unwrap_or_else(|e| {
        eprintln!("read {}: {e}", args[0]);
        std::process::exit(1);
    });
    let format = docscore::extension(&args[1]);
    let out = docscore::export(&doc, &format).unwrap_or_else(|e| {
        eprintln!("write {format}: {e}");
        std::process::exit(1);
    });
    std::fs::write(&args[1], out).unwrap_or_else(|e| {
        eprintln!("{}: {e}", args[1]);
        std::process::exit(1);
    });
    println!("{} → {} ({} blocks)", args[0], args[1], doc.blocks.len());
}
