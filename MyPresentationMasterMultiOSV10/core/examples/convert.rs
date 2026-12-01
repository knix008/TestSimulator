//! Developer tool: `cargo run --example convert -- <in> <out>`
//! .json (document, no media) or .bundle → .pptx / .myspeech; .pptx → .json (imported document).
use myspeech_core::bundle::{self, Bundle};

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.len() < 3 {
        eprintln!("usage: convert <in.json|in.pptx> <out.pptx|out.myspeech|out.json>");
        std::process::exit(2);
    }
    let data = std::fs::read(&args[1]).expect("read input");
    let out = if args[1].ends_with(".pptx") {
        let b = bundle::decode(&myspeech_core::import_pptx(&data).unwrap_or_else(|e| panic!("{e}"))).unwrap();
        b.json.into_bytes()
    } else {
        let b = if args[1].ends_with(".bundle") { data } else { bundle::encode(&Bundle { json: String::from_utf8(data).expect("utf-8"), media: vec![] }) };
        if args[2].ends_with(".myspeech") {
            myspeech_core::pack_document(&b)
        } else {
            myspeech_core::export_pptx(&b)
        }
        .unwrap_or_else(|e| panic!("{e}"))
    };
    std::fs::write(&args[2], out).expect("write output");
}
