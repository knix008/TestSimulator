//! Updating from sources, filters and path modes, root-folder dropping, finding, comparing,
//! estimating and entry checksums.

mod common;
use common::*;

use std::path::Path;

use sha2::Digest;
use zipmaster_core::extra::{self, CompareOptions, EstimateOptions, FindOptions, HashEntriesOptions, UpdateOptions};
use zipmaster_core::ops::{self, ExtractOptions, SourceSpec};

fn set_time(p: &Path, unix: i64) {
    filetime::set_file_mtime(p, filetime::FileTime::from_unix_time(unix, 0)).unwrap();
}

fn names(path: &Path) -> Vec<String> {
    let mut v: Vec<String> = listing(path, None).entries.iter().filter(|e| !e.is_dir).map(|e| e.path.clone()).collect();
    v.sort();
    v
}

fn update(archive: &Path, src: &Path, mode: &str) -> extra::UpdateReport {
    extra::update(&ctx(), &UpdateOptions { path: s(archive), sources: vec![SourceSpec { path: s(src), name: None }], mode: mode.into(), ..Default::default() }).unwrap()
}

/// A folder `src/w` with a.txt (old), b.txt (old).
fn work(dir: &Path) -> std::path::PathBuf {
    let w = dir.join("src").join("w");
    std::fs::create_dir_all(&w).unwrap();
    std::fs::write(w.join("a.txt"), b"first a").unwrap();
    std::fs::write(w.join("b.txt"), b"first b").unwrap();
    set_time(&w.join("a.txt"), 1_600_000_000);
    set_time(&w.join("b.txt"), 1_600_000_000);
    w
}

#[test]
fn update_modes_behave_like_7zip_and_winrar() {
    for format in ["zip", "7z"] {
        let dir = scratch(&format!("upd-{format}"));
        let w = work(&dir);
        let archive = dir.join(format!("u.{format}"));

        // Making it from nothing.
        let r = update(&archive, &w, "add");
        assert!(r.created);
        assert_eq!(names(&archive), ["w/a.txt", "w/b.txt"]);

        // a.txt changes, c.txt is new, b.txt goes away from the disk.
        std::fs::write(w.join("a.txt"), b"second a").unwrap();
        set_time(&w.join("a.txt"), 1_700_000_000);
        std::fs::write(w.join("c.txt"), b"new c").unwrap();
        std::fs::remove_file(w.join("b.txt")).unwrap();

        // Freshen: only what is there and older; nothing new.
        let r = update(&archive, &w, "freshen");
        assert_eq!(r.replaced, ["w/a.txt"]);
        assert!(r.added.is_empty());
        assert_eq!(names(&archive), ["w/a.txt", "w/b.txt"]);

        // Update: new files too, unchanged ones stay.
        let r = update(&archive, &w, "update");
        assert_eq!(r.added, ["w/c.txt"]);
        assert!(r.replaced.is_empty(), "a.txt was already fresh: {:?}", r.replaced);
        assert_eq!(names(&archive), ["w/a.txt", "w/b.txt", "w/c.txt"]);

        // Nothing changed: the archive is left alone.
        let before = std::fs::metadata(&archive).unwrap().modified().unwrap();
        let r = update(&archive, &w, "update");
        assert!(r.added.is_empty() && r.replaced.is_empty());
        assert_eq!(std::fs::metadata(&archive).unwrap().modified().unwrap(), before);

        // Synchronize: b.txt leaves the archive too.
        let r = update(&archive, &w, "sync");
        assert_eq!(r.deleted, ["w/b.txt"]);
        assert_eq!(names(&archive), ["w/a.txt", "w/c.txt"]);

        // 7-Zip reads the result as the folder is now.
        let theirs = seven_zip_extracts(&archive, &dir.join("theirs"), None);
        assert_eq!(theirs["w/a.txt"], b"second a");
        assert_eq!(theirs["w/c.txt"], b"new c");
        assert!(!theirs.contains_key("w/b.txt"));

        // Add replaces whatever the times say.
        set_time(&w.join("c.txt"), 1_500_000_000);
        let r = update(&archive, &w, "add");
        assert_eq!(r.replaced.len(), 2);
    }
}

#[test]
fn include_masks_dates_and_path_modes() {
    let dir = scratch("filters");
    let w = dir.join("proj");
    std::fs::create_dir_all(w.join("docs/old")).unwrap();
    std::fs::create_dir_all(w.join("src")).unwrap();
    for (p, t) in [("docs/a.txt", 1_700_000_000), ("docs/old/b.txt", 1_500_000_000), ("src/main.rs", 1_700_000_000), ("src/notes.txt", 1_700_000_000)] {
        std::fs::write(w.join(p), p.as_bytes()).unwrap();
        set_time(&w.join(p), t);
    }

    let only_txt = dir.join("txt.zip");
    pack(&only_txt, "zip", &[&w], |o| o.include = vec!["*.txt".into()]);
    assert_eq!(names(&only_txt), ["proj/docs/a.txt", "proj/docs/old/b.txt", "proj/src/notes.txt"]);

    let recent = dir.join("recent.zip");
    pack(&recent, "zip", &[&w], |o| o.newer_than = Some(1_600_000_000));
    assert_eq!(names(&recent), ["proj/docs/a.txt", "proj/src/main.rs", "proj/src/notes.txt"]);
    // The folder that lost all its files is left out.
    assert!(!listing(&recent, None).entries.iter().any(|e| e.path.starts_with("proj/docs/old")));

    let flat = dir.join("flat.zip");
    pack(&flat, "zip", &[&w], |o| {
        o.path_mode = Some("none".into());
        o.include = vec!["*.rs".into(), "a.txt".into()];
    });
    assert_eq!(names(&flat), ["a.txt", "main.rs"]);
    assert!(listing(&flat, None).entries.iter().all(|e| !e.is_dir));

    let full = dir.join("full.zip");
    pack(&full, "zip", &[&w.join("src")], |o| o.path_mode = Some("absolute".into()));
    let want = absolute(&w.join("src").join("main.rs"));
    assert!(names(&full).contains(&want), "{want} not in {:?}", names(&full));
    seven_zip_tests(&full, None);

    // Two files called the same once paths are gone: refused, not silently lost.
    std::fs::write(w.join("src/a.txt"), b"another").unwrap();
    let e = try_pack(&dir.join("clash.zip"), "zip", &[&w], |o| o.path_mode = Some("none".into())).unwrap_err();
    assert_eq!(e.code(), "invalid");
}

fn absolute(p: &Path) -> String {
    let t = s(p).replace('\\', "/");
    let t = if t.as_bytes().get(1) == Some(&b':') { t[2..].to_string() } else { t };
    t.trim_start_matches('/').to_string()
}

#[test]
fn root_folder_is_not_doubled_and_existing_files_step_aside() {
    let dir = scratch("droproot");
    let src = dir.join("photos");
    std::fs::create_dir_all(src.join("2024")).unwrap();
    std::fs::write(src.join("2024/a.jpg"), b"jpeg").unwrap();
    std::fs::write(src.join("index.txt"), b"list").unwrap();
    let archive = dir.join("photos.zip");
    pack(&archive, "zip", &[&src], |_| {});

    let into = dir.join("out").join("photos");
    let r = ops::extract(&ctx(), &ExtractOptions { path: s(&archive), dest: s(&into), drop_root: true, ..Default::default() }).unwrap();
    assert_eq!(r.files, 2);
    assert!(into.join("index.txt").is_file(), "photos/photos/... was made");
    assert!(into.join("2024/a.jpg").is_file());

    // Into a folder of another name, the root folder stays.
    let other = dir.join("elsewhere");
    ops::extract(&ctx(), &ExtractOptions { path: s(&archive), dest: s(&other), drop_root: true, ..Default::default() }).unwrap();
    assert!(other.join("photos/index.txt").is_file());

    // The file already there is renamed, the new one takes its place.
    std::fs::write(into.join("index.txt"), b"mine").unwrap();
    let r = ops::extract(&ctx(), &ExtractOptions { path: s(&archive), dest: s(&into), drop_root: true, overwrite: Some("renameExisting".into()), ..Default::default() }).unwrap();
    assert_eq!(std::fs::read(into.join("index.txt")).unwrap(), b"list");
    assert_eq!(std::fs::read(into.join("index (1).txt")).unwrap(), b"mine");
    assert!(r.renamed.contains(&"index (1).txt".to_string()));
}

#[test]
fn find_by_name_and_by_text_across_archives_and_folders() {
    let dir = scratch("find");
    let src = dir.join("src");
    std::fs::create_dir_all(src.join("deep")).unwrap();
    std::fs::write(src.join("letter.txt"), b"Dear friend, the treasure is under the OLD OAK tree.").unwrap();
    std::fs::write(src.join("deep/list.csv"), text(100_000)).unwrap();
    std::fs::write(src.join("deep/notes.md"), b"nothing here").unwrap();
    let lib = dir.join("library");
    std::fs::create_dir_all(lib.join("inner")).unwrap();
    pack(&lib.join("one.zip"), "zip", &[&src], |_| {});
    pack(&lib.join("inner/two.7z"), "7z", &[&src.join("deep")], |_| {});
    pack(&lib.join("three.tar.gz"), "tar.gz", &[&src.join("letter.txt")], |_| {});
    std::fs::write(lib.join("not-an-archive.txt"), b"old oak").unwrap();

    let by_name = extra::find(&ctx(), &FindOptions { paths: vec![s(&lib)], name: "*.csv".into(), ..Default::default() }).unwrap();
    assert_eq!(by_name.archives, 3);
    let mut hits: Vec<String> = by_name.hits.iter().map(|h| format!("{}|{}", Path::new(&h.archive).file_name().unwrap().to_string_lossy(), h.entry)).collect();
    hits.sort();
    assert_eq!(hits, ["one.zip|src/deep/list.csv", "two.7z|deep/list.csv"]);

    let by_text = extra::find(&ctx(), &FindOptions { paths: vec![s(&lib)], text: Some("old oak".into()), ..Default::default() }).unwrap();
    let mut hits: Vec<String> = by_text.hits.iter().map(|h| h.entry.clone()).collect();
    hits.sort();
    assert_eq!(hits, ["letter.txt", "src/letter.txt"]);
    assert!(by_text.hits[0].context.as_deref().unwrap().contains("OLD OAK"));

    // Case counts when asked to.
    let exact = extra::find(&ctx(), &FindOptions { paths: vec![s(&lib)], text: Some("old oak".into()), case_sensitive: true, ..Default::default() }).unwrap();
    assert!(exact.hits.is_empty());

    // Text across the joins between decoder writes: the CSV's last line.
    let tail = extra::find(&ctx(), &FindOptions { paths: vec![s(&lib.join("one.zip"))], text: Some("lazy dog. 0123".into()), name: "*.csv".into(), ..Default::default() }).unwrap();
    assert_eq!(tail.hits.len(), 1);
}

#[test]
fn compare_archives_and_folders() {
    let dir = scratch("compare");
    let src = dir.join("src");
    std::fs::create_dir_all(&src).unwrap();
    std::fs::write(src.join("same.txt"), b"same").unwrap();
    std::fs::write(src.join("changed.txt"), b"before").unwrap();
    std::fs::write(src.join("gone.txt"), b"gone").unwrap();
    let before = dir.join("before.zip");
    pack(&before, "zip", &[&src], |_| {});
    let tar = dir.join("before.tar");
    pack(&tar, "tar", &[&src], |_| {});

    std::fs::write(src.join("changed.txt"), b"after!").unwrap();
    std::fs::remove_file(src.join("gone.txt")).unwrap();
    std::fs::write(src.join("new.txt"), b"new").unwrap();
    let after = dir.join("after.7z");
    pack(&after, "7z", &[&src], |_| {});

    let check = |r: &extra::CompareReport| {
        let status = |p: &str| r.items.iter().find(|i| i.path == p).map(|i| i.status.clone()).unwrap_or_default();
        assert_eq!(status("src/same.txt"), "same");
        assert_eq!(status("src/changed.txt"), "changed");
        assert_eq!(status("src/gone.txt"), "left");
        assert_eq!(status("src/new.txt"), "right");
        assert_eq!((r.same, r.changed, r.only_left, r.only_right), (1, 1, 1, 1));
    };
    check(&extra::compare(&ctx(), &CompareOptions { left: s(&before), right: s(&after), ..Default::default() }).unwrap());
    // tar keeps no checksums: they are computed.
    check(&extra::compare(&ctx(), &CompareOptions { left: s(&tar), right: s(&after), ..Default::default() }).unwrap());
    // An archive against the folder it came from.
    let r = extra::compare(&ctx(), &CompareOptions { left: s(&after), right: s(&dir), ..Default::default() }).unwrap();
    assert!(r.items.iter().filter(|i| i.path.starts_with("src/")).all(|i| i.status == "same"), "{:?}", r.items);
}

#[test]
fn estimate_is_close_to_the_real_result() {
    let dir = scratch("estimate");
    let src = dir.join("src");
    std::fs::create_dir_all(&src).unwrap();
    std::fs::write(src.join("text.txt"), text(400_000)).unwrap();
    std::fs::write(src.join("noise.bin"), noise(300_000, 4)).unwrap();
    std::fs::write(src.join("photo.jpg"), noise(100_000, 8)).unwrap();
    for (format, method) in [("zip", "deflate"), ("7z", "lzma2"), ("tar.bz2", ""), ("zip", "ppmd")] {
        let est = extra::estimate(&ctx(), &EstimateOptions { sources: vec![SourceSpec { path: s(&src), name: None }], format: format.into(), method: method.into(), level: Some(6), ..Default::default() }).unwrap();
        assert_eq!(est.files, 3);
        assert_eq!(est.total_size, 800_000);
        let out = dir.join(format!("real-{method}.{format}"));
        let real = pack(&out, format, &[&src], |o| {
            o.method = method.into();
            o.level = Some(6);
        });
        let (e, r) = (est.estimated_size as f64, real.packed_size as f64);
        assert!(e > r * 0.75 && e < r * 1.3, "{format}/{method}: estimated {e}, real {r}");
        assert!(est.seconds.is_some());
    }
}

#[test]
fn entry_checksums_match_the_files() {
    let dir = scratch("hash-entries");
    let src = dir.join("src");
    let tree = sample_tree(&src);
    for format in ["zip", "7z", "tar.gz", "rar"] {
        let archive = dir.join(format!("h.{format}"));
        pack(&archive, format, &[&src.join("data")], |_| {});
        let r = extra::hash_entries(&ctx(), &HashEntriesOptions { path: s(&archive), algorithms: vec!["sha256".into(), "crc32".into()], ..Default::default() }).unwrap();
        assert!(r.failed.is_empty());
        assert_eq!(r.files.len(), tree.len(), "{format}");
        for f in &r.files {
            let data = &tree[&f.path];
            assert_eq!(f.hashes["sha256"], hex(&sha2::Sha256::digest(data)), "{format} {}", f.path);
            assert_eq!(f.hashes["crc32"], format!("{:08x}", crc32fast::hash(data)));
        }
        // Only what was chosen.
        let some = extra::hash_entries(&ctx(), &HashEntriesOptions { path: s(&archive), selection: vec!["data/한글 폴더".into()], ..Default::default() }).unwrap();
        assert!(!some.files.is_empty() && some.files.iter().all(|f| f.path.starts_with("data/한글 폴더/")));
    }
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}
