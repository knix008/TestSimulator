//! package samplesdir: the sample presentations are files in /samples at the project root.
//! build.rs links that folder as frontend-extra/samples, so the desktop build embeds it at
//! ./samples (the page fetches ./samples/index.json and the .spch files from there).

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    fn manifest() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
    }

    #[test]
    fn samples_folder_is_linked_for_embedding() {
        let link = manifest().join("frontend-extra").join("samples");
        let meta = std::fs::symlink_metadata(&link).expect("frontend-extra/samples exists (build.rs)");
        assert!(meta.file_type().is_symlink(), "frontend-extra/samples is a link, not a copy");
        let real = std::fs::canonicalize(&link).expect("the link resolves");
        let root = std::fs::canonicalize(manifest().parent().unwrap().join("samples")).expect("/samples exists");
        assert_eq!(real, root, "the link points at the root samples folder");
        let index = std::fs::read_to_string(link.join("index.json")).expect("index.json through the link");
        assert!(index.contains("\"myspeech-samples\""), "the sample catalogue");
        // every listed file is reachable through the link (what the embedder walks)
        let mut files = 0;
        for part in index.split('"').filter(|s| s.ends_with(".spch") || s.ends_with(".png")) {
            assert!(link.join(part).is_file(), "{part} is reachable through the link");
            files += 1;
        }
        assert!(files >= 160, "{files} sample files listed");
    }

    #[test]
    fn frontend_dist_includes_the_extra_folder() {
        let conf = std::fs::read_to_string(manifest().join("tauri.conf.json")).unwrap();
        assert!(conf.contains("\"frontend-extra\""), "tauri.conf.json embeds frontend-extra (assets + samples)");
    }
}
