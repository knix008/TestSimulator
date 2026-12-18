//! Making AppImages. 7-Zip unpacks the image behind the program as the independent witness.

mod common;
use common::*;

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use zipmaster_core::formats::appimage::{arches, runtime};
use zipmaster_core::ops::{self, CreateOptions, SourceSpec};
use zipmaster_core::Error;

const X86_64: u16 = 62;
const AARCH64: u16 = 183;

/// Enough of an ELF file to be taken for a program (or a library, by its name).
fn elf(machine: u16, len: usize) -> Vec<u8> {
    let mut b = noise(len, machine as u64);
    b[..8].copy_from_slice(&[0x7F, b'E', b'L', b'F', 2, 1, 1, 0]);
    b[16..18].copy_from_slice(&3u16.to_le_bytes());
    b[18..20].copy_from_slice(&machine.to_le_bytes());
    b
}

fn put(root: &Path, files: &[(&str, Vec<u8>)]) {
    for (name, data) in files {
        let p = root.join(name);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, data).unwrap();
    }
}

fn runtime_len(arch: &str) -> usize {
    runtime(arch).unwrap().len()
}

/// The image without the program in front, where 7-Zip can read it.
fn image_of(app: &Path, arch: &str) -> PathBuf {
    let whole = std::fs::read(app).unwrap();
    let front = runtime(arch).unwrap();
    assert!(whole.starts_with(&front), "the {arch} runtime is in front, unchanged");
    let path = app.with_extension("sqsh");
    std::fs::write(&path, &whole[front.len()..]).unwrap();
    path
}

/// 7-Zip's copy of the image's files. It cannot make links on Windows, so those are left out.
fn theirs(app: &Path, arch: &str, links: &[&str]) -> BTreeMap<String, Vec<u8>> {
    let image = image_of(app, arch);
    let out = app.parent().unwrap().join("theirs");
    let mut args = vec!["x".to_string(), "-y".into(), format!("-o{}", s(&out)), s(&image)];
    args.extend(links.iter().map(|l| format!("-x!{l}")));
    let refs: Vec<&str> = args.iter().map(String::as_str).collect();
    let (ok, log) = run_7z(&refs);
    assert!(ok, "7z rejects the image:\n{log}");
    read_tree(&out)
}

fn check(sources: &[&Path], output: &Path) -> zipmaster_core::formats::appimage::AppImageCheck {
    let o = CreateOptions {
        output: s(output),
        sources: sources.iter().map(|p| SourceSpec { path: s(p), name: None }).collect(),
        ..CreateOptions::default()
    };
    ops::app_image_check(&ctx(), &o).unwrap()
}

#[test]
fn the_runtimes_are_the_published_ones() {
    use sha2::{Digest, Sha256};
    let notes = include_str!("../runtime/appimage/README.md");
    for arch in arches() {
        let data = runtime(arch).expect("unpacks");
        let sum: String = Sha256::digest(&data).iter().map(|b| format!("{b:02x}")).collect();
        assert!(notes.contains(&format!("| runtime-{arch} | {sum} |")), "{arch}: {sum}");
        assert_eq!(zipmaster_core::formats::squashfs::appimage_type(&data), Some(2));
        assert_eq!(zipmaster_core::formats::squashfs::appimage_offset(&data[..64]), Some(data.len() as u64));
    }
}

#[test]
fn a_finished_folder_goes_in_as_it_is() {
    let dir = scratch("appimage-dir");
    let app = dir.join("Tool.AppDir");
    let files = [
        ("AppRun", b"#!/bin/sh\necho hi\n".to_vec()),
        ("tool.desktop", b"[Desktop Entry]\nType=Application\nName=Tool\nExec=tool\nIcon=tool\n".to_vec()),
        ("tool.png", noise(4000, 5)),
        (".DirIcon", noise(4000, 5)),
        ("usr/bin/tool", elf(X86_64, 300_000)),
        ("usr/lib/libx.so.1", elf(X86_64, 131_072)),
        ("usr/share/doc/한글.txt", text(400_000)),
        ("usr/share/empty", Vec::new()),
    ];
    put(&app, &files);
    let want: BTreeMap<String, Vec<u8>> = files.iter().map(|(n, d)| (n.to_string(), d.clone())).collect();
    for method in ["zstd", "deflate"] {
        for level in [0, 1, 6, 9] {
            let out = dir.join(format!("{method}{level}/Tool.AppImage"));
            let r = pack(&out, "appimage", &[&app], |o| {
                o.method = method.into();
                o.level = Some(level);
            });
            assert_eq!(r.volumes.len(), 1);
            assert_same(&theirs(&out, "x86_64", &[]), &want, "7-Zip's copy");
            let info = listing(&out, None);
            assert_eq!(info.format, "appimage");
            test_ok(&out, None);
            assert_same(&unpack(&out, &out.with_extension("ours"), None), &want, "our copy");
            let mode = |n: &str| info.entries.iter().find(|e| e.path == n).unwrap().mode.unwrap();
            if cfg!(windows) {
                assert_eq!(mode("AppRun"), 0o755);
                assert_eq!(mode("usr/bin/tool"), 0o755);
                assert_eq!(mode("tool.png"), 0o644);
            }
        }
    }
}

#[test]
fn what_is_missing_is_made() {
    let dir = scratch("appimage-plain");
    let app = dir.join("stuff");
    put(&app, &[("hello", elf(AARCH64, 5000)), ("data/a.txt", text(100)), ("usr/lib/libz.so.1", elf(AARCH64, 100))]);
    let out = dir.join("Hello World.AppImage");
    let c = check(&[&app], &out);
    assert!(!c.app_run && !c.desktop && !c.icon);
    assert_eq!((c.program.as_deref(), c.arch.as_deref()), (Some("hello"), Some("aarch64")));
    pack(&out, "appimage", &[&app], |_| {});
    let got = theirs(&out, "aarch64", &[".DirIcon"]);
    let run = String::from_utf8(got["AppRun"].clone()).unwrap();
    assert!(run.starts_with("#!/bin/sh\n") && run.ends_with("exec \"$HERE\"/'hello' \"$@\"\n"), "{run}");
    assert!(run.contains("LD_LIBRARY_PATH=\"$HERE/usr/lib$"), "{run}");
    let desktop = String::from_utf8(got["Hello-World.desktop"].clone()).unwrap();
    assert!(desktop.contains("\nName=Hello World\nExec=hello\nIcon=Hello-World\n"), "{desktop}");
    assert!(got.contains_key("Hello-World.svg"));
    assert!(listing(&out, None).entries.iter().any(|e| e.path == ".DirIcon" && e.is_link));
}

#[test]
fn several_programs_need_a_choice() {
    let dir = scratch("appimage-many");
    let app = dir.join("app");
    put(&app, &[("usr/bin/one", elf(X86_64, 100)), ("usr/bin/two", b"#!/bin/sh\n".to_vec()), ("usr/lib/helper", elf(X86_64, 100))]);
    let out = dir.join("x.AppImage");
    assert_eq!(check(&[&app], &out).programs, ["usr/bin/one", "usr/bin/two"]);
    match try_pack(&out, "appimage", &[&app], |_| {}) {
        Err(Error::Invalid(m)) => assert_eq!(m, "appimage_many_programs: usr/bin/one, usr/bin/two"),
        other => panic!("{other:?}"),
    }
    assert!(!out.exists() && !dir.join("x.AppImage.zmtmp").exists(), "nothing is left behind");
    assert!(try_pack(&out, "appimage", &[&app], |o| o.app_image.program = Some("usr/bin/three".into())).is_err());
    pack(&out, "appimage", &[&app], |o| o.app_image.program = Some("usr/bin/two".into()));
    // The name settles it too.
    let named = dir.join("Two-x86_64.AppImage");
    pack(&named, "appimage", &[&app], |_| {});
    let run = theirs(&named, "x86_64", &[".DirIcon"]).remove("AppRun").unwrap();
    assert!(String::from_utf8(run).unwrap().contains("'usr/bin/two'"));
}

#[test]
fn no_program_or_an_unknown_machine_is_an_error() {
    let dir = scratch("appimage-none");
    let docs = dir.join("docs");
    put(&docs, &[("a.txt", text(10))]);
    assert_eq!(try_pack(&dir.join("a.AppImage"), "appimage", &[&docs], |_| {}).unwrap_err(), Error::Invalid("appimage_no_program".into()));
    let odd = dir.join("odd");
    put(&odd, &[("prog", elf(243, 100))]);
    assert!(matches!(try_pack(&dir.join("b.AppImage"), "appimage", &[&odd], |_| {}), Err(Error::Unsupported(m)) if m.starts_with("appimage_arch")));
    // Chosen by hand it is made all the same.
    let out = dir.join("c.AppImage");
    pack(&out, "appimage", &[&odd], |o| o.app_image.arch = Some("armhf".into()));
    assert!(std::fs::metadata(&out).unwrap().len() as usize > runtime_len("armhf"));
}

#[test]
fn installed_desktop_file_and_chosen_icon_are_used() {
    let dir = scratch("appimage-icon");
    let app = dir.join("app");
    put(
        &app,
        &[
            ("usr/bin/a", elf(X86_64, 100)),
            ("usr/bin/b", elf(X86_64, 100)),
            ("usr/share/applications/org.b.desktop", b"[Desktop Entry]\nName=B\nExec=b %U\nIcon=org.b\n".to_vec()),
            ("usr/share/icons/hicolor/256x256/apps/org.b.png", noise(900, 1)),
        ],
    );
    let out = dir.join("z.AppImage");
    let c = check(&[&app], &out);
    assert!(c.desktop && c.icon);
    assert_eq!(c.program.as_deref(), Some("usr/bin/b"), "Exec names it");
    pack(&out, "appimage", &[&app], |_| {});
    let links: Vec<_> = listing(&out, None).entries.into_iter().filter(|e| e.is_link).map(|e| e.path).collect();
    assert_eq!(links, [".DirIcon", "org.b.desktop", "org.b.png"]);
    let icon = dir.join("mine.SVG");
    std::fs::write(&icon, b"<svg/>").unwrap();
    let out = dir.join("y.AppImage");
    pack(&out, "appimage", &[&app], |o| o.app_image.icon = Some(s(&icon)));
    assert_eq!(theirs(&out, "x86_64", &[".DirIcon", "org.b.desktop"])["org.b.svg"], b"<svg/>");
}

#[test]
fn many_files_and_threads() {
    let dir = scratch("appimage-many-files");
    let app = dir.join("app");
    let mut files: Vec<(String, Vec<u8>)> = (0..1500).map(|k| (format!("usr/share/many/a-rather-long-file-name-{k:05}.txt"), format!("{k}\n").repeat(k % 50).into_bytes())).collect();
    files.push(("AppRun".into(), b"#!/bin/sh\n".to_vec()));
    files.push(("usr/big.bin".into(), [noise(3_000_000, 4), text(5_000_000)].concat()));
    for (n, d) in &files {
        put(&app, &[(n.as_str(), d.clone())]);
    }
    let out = dir.join("m.AppImage");
    let mut c = ctx();
    c.threads = 8;
    let o = CreateOptions { output: s(&out), format: "appimage".into(), sources: vec![SourceSpec { path: s(&app), name: None }], level: Some(1), ..CreateOptions::default() };
    ops::create(&c, &o).unwrap();
    let got = theirs(&out, "x86_64", &[".DirIcon"]);
    for (n, d) in &files {
        assert!(got[n] == *d, "{n}");
    }
    assert_eq!(listing(&out, None).entries.iter().filter(|e| e.path.starts_with("usr/share/many/")).count(), 1500);
    test_ok(&out, None);
    // In parts it opens as one.
    let parts = pack(&dir.join("p.AppImage"), "appimage", &[&app], |o| o.volume_size = Some(1 << 20));
    assert!(parts.volumes.len() > 2);
    assert_eq!(listing(Path::new(&parts.volumes[1].path), None).format, "appimage");
}

#[test]
fn converting_keeps_the_layout_and_refuses_lost_links() {
    let dir = scratch("appimage-convert");
    let app = dir.join("Conv.AppDir");
    put(&app, &[("AppRun", b"#!/bin/sh\necho hi\n".to_vec()), ("a.desktop", b"[Desktop Entry]\nIcon=a\n".to_vec())]);
    let tar = dir.join("c.tar.gz");
    pack(&tar, "tar.gz", &[&app], |_| {});
    let out = dir.join("c.AppImage");
    let to = |path: &Path, output: &Path| ops::ConvertOptions {
        path: s(path),
        create: CreateOptions { output: s(output), format: "appimage".into(), ..CreateOptions::default() },
        ..Default::default()
    };
    ops::convert(&ctx(), &to(&tar, &out)).unwrap();
    assert!(listing(&out, None).entries.iter().any(|e| e.path == "AppRun"));
    let again = ops::convert(&ctx(), &to(&out, &dir.join("d.AppImage")));
    assert_eq!(again.unwrap_err(), Error::Unsupported("appimage_links".into()));
}

/// The disk, but `name -> target` files are symbolic links: Windows lets only administrators make
/// real ones.
struct Linked(zipmaster_core::OsFs, Vec<(&'static str, &'static str)>);

impl Linked {
    fn target(&self, path: &str) -> Option<String> {
        let path = path.replace('\\', "/");
        self.1.iter().find(|(n, _)| path.ends_with(&format!("/{n}"))).map(|(_, t)| t.to_string())
    }
}

impl zipmaster_core::Vfs for Linked {
    fn open(&self, p: &str) -> zipmaster_core::Result<Box<dyn zipmaster_core::vfs::ReadSeek>> {
        assert!(self.target(p).is_none(), "{p}: a link is not opened");
        self.0.open(p)
    }
    fn create(&self, p: &str) -> zipmaster_core::Result<Box<dyn zipmaster_core::vfs::WriteSeek>> {
        self.0.create(p)
    }
    fn open_rw(&self, p: &str) -> zipmaster_core::Result<Box<dyn zipmaster_core::vfs::WriteSeek>> {
        self.0.open_rw(p)
    }
    fn meta(&self, p: &str) -> zipmaster_core::Result<Option<zipmaster_core::vfs::Meta>> {
        let mut m = self.0.meta(p)?;
        if let (Some(m), Some(_)) = (&mut m, self.target(p)) {
            m.is_symlink = true;
        }
        Ok(m)
    }
    fn read_dir(&self, p: &str) -> zipmaster_core::Result<Vec<zipmaster_core::vfs::DirEntry>> {
        self.0.read_dir(p)
    }
    fn mkdirs(&self, p: &str) -> zipmaster_core::Result<()> {
        self.0.mkdirs(p)
    }
    fn remove_file(&self, p: &str) -> zipmaster_core::Result<()> {
        self.0.remove_file(p)
    }
    fn remove_dir_all(&self, p: &str) -> zipmaster_core::Result<()> {
        self.0.remove_dir_all(p)
    }
    fn rename(&self, a: &str, b: &str) -> zipmaster_core::Result<()> {
        self.0.rename(a, b)
    }
    fn set_mtime(&self, p: &str, t: i64) -> zipmaster_core::Result<()> {
        self.0.set_mtime(p, t)
    }
    fn set_mode(&self, p: &str, m: u32) -> zipmaster_core::Result<()> {
        self.0.set_mode(p, m)
    }
    fn read_link(&self, p: &str) -> zipmaster_core::Result<Option<String>> {
        Ok(self.target(p))
    }
    fn join(&self, a: &str, b: &str) -> String {
        self.0.join(a, b)
    }
    fn parent(&self, p: &str) -> Option<String> {
        self.0.parent(p)
    }
    fn file_name(&self, p: &str) -> String {
        self.0.file_name(p)
    }
}

#[test]
fn links_in_the_folder_stay_links() {
    let dir = scratch("appimage-links");
    let app = dir.join("L.AppDir");
    put(&app, &[("AppRun", Vec::new()), ("usr/bin/l", elf(X86_64, 100)), ("usr/lib/libq.so.1.2", elf(X86_64, 100)), ("usr/lib/libq.so", Vec::new())]);
    let mut c = ctx();
    c.fs = std::sync::Arc::new(Linked(zipmaster_core::OsFs, vec![("AppRun", "usr/bin/l"), ("libq.so", "libq.so.1.2")]));
    let make = |name: &str, format: &str| {
        let out = dir.join(name);
        let o = CreateOptions { output: s(&out), format: format.into(), sources: vec![SourceSpec { path: s(&app), name: None }], ..CreateOptions::default() };
        ops::create(&c, &o).unwrap();
        out
    };
    let out = make("l.AppImage", "appimage");
    let info = listing(&out, None);
    let links: Vec<_> = info.entries.iter().filter(|e| e.is_link).map(|e| e.path.as_str()).collect();
    assert_eq!(links, [".DirIcon", "AppRun", "usr/lib/libq.so"]);
    // 7-Zip sees a link as long as its target, "libq.so.1.2".
    let (ok, log) = run_7z(&["l", "-slt", &s(&image_of(&out, "x86_64"))]);
    let log = log.replace("\r\n", "\n");
    let entry = log.split("\n\n").find(|e| e.lines().next().is_some_and(|l| l.starts_with("Path = ") && l.ends_with("libq.so"))).unwrap_or("");
    assert!(ok && entry.contains("\nSize = 11\n") && entry.contains("Mode = lrwxrwxrwx"), "{log}");
    // Other formats leave links out, as before.
    assert!(listing(&make("l.zip", "zip"), None).entries.iter().all(|e| !e.path.ends_with("AppRun")));
}
