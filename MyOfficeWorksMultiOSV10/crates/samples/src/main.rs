//! Writes MyDocs's example documents (its templates, filled in) as .mdoc files for samples/docs/.
//! Usage: officeworks-samples <out dir> <category>/<id> …  → <out>/<category>/<id>.<ko|en>.mdoc
//! scripts/make-samples.mjs runs it with the 20 chosen examples.
use std::path::PathBuf;

fn main() {
    let mut args = std::env::args().skip(1);
    let out = PathBuf::from(args.next().expect("usage: officeworks-samples <out dir> <category>/<id> …"));
    let mut written = 0;
    for item in args {
        let (category, id) = item.split_once('/').unwrap_or_else(|| panic!("{item}: expected <category>/<id>"));
        let dir = out.join(category);
        std::fs::create_dir_all(&dir).expect("cannot create the folder");
        for lang in ["ko", "en"] {
            let doc = docscore::templates::template(id, lang).unwrap_or_else(|| panic!("unknown MyDocs template: {id}"));
            let bytes = docscore::export(&doc, "mdoc").unwrap_or_else(|error| panic!("{id}: {error:?}"));
            std::fs::write(dir.join(format!("{id}.{lang}.mdoc")), bytes).expect("cannot write");
            written += 1;
        }
    }
    println!("{written} MyDocs documents written to {}", out.display());
}
