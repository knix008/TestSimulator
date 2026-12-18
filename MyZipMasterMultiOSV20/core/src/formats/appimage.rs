//! Makes AppImages: the runtime program, then a SquashFS image of the application's folder.
//!
//! A folder that is laid out already (`AppRun`, a `.desktop` file, an icon) goes in as it is.
//! Whatever of those is missing is made, so that a plain program and its files are enough.

use std::collections::BTreeSet;
use std::io::{Read, Write};

use serde::{Deserialize, Serialize};

use super::squashfs_write::{write_image, Body, Method, Node, Opener, Source};
use crate::codecs::{copy_all, read_fill};
use crate::error::{Error, Result};
use crate::model::{Ctx, InputItem};
use crate::vfs::Fs;
use crate::volumes::SplitWriter;

/// (name, ELF machine, the runtime packed with xz)
const RUNTIMES: [(&str, u16, &[u8]); 4] = [
    ("x86_64", 62, include_bytes!("../../runtime/appimage/runtime-x86_64.xz")),
    ("aarch64", 183, include_bytes!("../../runtime/appimage/runtime-aarch64.xz")),
    ("armhf", 40, include_bytes!("../../runtime/appimage/runtime-armhf.xz")),
    ("i686", 3, include_bytes!("../../runtime/appimage/runtime-i686.xz")),
];

const DEFAULT_ICON: &str = r##"<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256"><rect x="24" y="24" width="208" height="208" rx="44" fill="#2f80ed"/><path d="M128 66 184 98v60l-56 32-56-32V98z" fill="none" stroke="#fff" stroke-width="14" stroke-linejoin="round"/><path d="M72 98l56 32 56-32M128 130v60" fill="none" stroke="#fff" stroke-width="14" stroke-linejoin="round"/></svg>
"##;

const ICON_TYPES: [&str; 3] = ["png", "svg", "xpm"];

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct AppImageOptions {
    /// Path in the image of the program to start. Only asked for when there is no `AppRun`.
    pub program: Option<String>,
    /// The application's name; defaults to the output's.
    pub name: Option<String>,
    /// A PNG, SVG or XPM file on the disk.
    pub icon: Option<String>,
    /// "x86_64", "aarch64", "armhf" or "i686"; defaults to what the program was built for.
    pub arch: Option<String>,
}

/// What would go into the image, for the interface to show and ask about.
#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AppImageCheck {
    pub app_run: bool,
    pub desktop: bool,
    pub icon: bool,
    /// The programs to choose from, when there is no `AppRun`.
    pub programs: Vec<String>,
    /// The one that would be started without choosing.
    pub program: Option<String>,
    pub arch: Option<String>,
}

// ── Looking at the files ──────────────────────────────────────────────────────────────────────

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    /// An ELF program or library, with its machine.
    Elf { machine: u16, runs: bool },
    Script,
    Other,
}

fn kind_of(head: &[u8]) -> Kind {
    if head.len() >= 20 && head.starts_with(b"\x7fELF") && head[5] == 1 {
        let kind = u16::from_le_bytes([head[16], head[17]]);
        return Kind::Elf { machine: u16::from_le_bytes([head[18], head[19]]), runs: kind == 2 || kind == 3 };
    }
    if head.starts_with(b"#!") { Kind::Script } else { Kind::Other }
}

fn base(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or(path)
}

fn folder(path: &str) -> &str {
    path.rsplit_once('/').map_or("", |(d, _)| d)
}

/// `icon.png` and `/usr/share/pixmaps/icon.png` both mean `icon`.
fn icon_stem(name: &str) -> &str {
    let name = base(name);
    match name.rsplit_once('.') {
        Some((stem, ext)) if ICON_TYPES.contains(&ext.to_lowercase().as_str()) => stem,
        _ => name,
    }
}

fn is_icon(path: &str) -> bool {
    path.rsplit_once('.').is_some_and(|(_, ext)| ICON_TYPES.contains(&ext.to_lowercase().as_str()))
}

/// A value from the main section of a `.desktop` file.
fn desktop_value(text: &str, key: &str) -> Option<String> {
    text.lines()
        .map(str::trim)
        .skip_while(|l| *l != "[Desktop Entry]")
        .skip(1)
        .take_while(|l| !l.starts_with('['))
        .filter_map(|l| l.split_once('='))
        .find(|(k, _)| k.trim() == key)
        .map(|(_, v)| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

struct Layout {
    items: Vec<(InputItem, Kind)>,
    /// Index of the `.desktop` file, at the root or where programs install it.
    desktop: Option<usize>,
    desktop_text: String,
    programs: Vec<String>,
}

impl Layout {
    fn read(fs: &Fs, items: Vec<InputItem>, keep_root: bool) -> Result<Layout> {
        let items = if keep_root { items } else { without_outer_folder(items) };
        let mut seen = Vec::with_capacity(items.len());
        for i in items {
            let kind = if i.is_dir || i.link.is_some() {
                Kind::Other
            } else {
                let mut head = [0u8; 20];
                let n = read_fill(&mut fs.open(&i.source)?, &mut head)?;
                kind_of(&head[..n])
            };
            seen.push((i, kind));
        }
        let find_desktop = |dir: &str| seen.iter().position(|(i, _)| !i.is_dir && folder(&i.name) == dir && i.name.ends_with(".desktop"));
        let desktop = find_desktop("").or_else(|| find_desktop("usr/share/applications"));
        let mut desktop_text = String::new();
        if let Some((item, _)) = desktop.map(|d| &seen[d]).filter(|(i, _)| i.link.is_none()) {
            let mut raw = Vec::new();
            fs.open(&item.source)?.take(256 << 10).read_to_end(&mut raw)?;
            desktop_text = String::from_utf8_lossy(&raw).into_owned();
        }
        let mut layout = Layout { items: seen, desktop, desktop_text, programs: Vec::new() };
        layout.programs = layout.find_programs();
        Ok(layout)
    }

    fn has(&self, path: &str) -> bool {
        self.items.iter().any(|(i, _)| i.name == path)
    }

    fn is_file(&self, path: &str) -> bool {
        self.items.iter().any(|(i, _)| i.name == path && !i.is_dir)
    }

    fn find_programs(&self) -> Vec<String> {
        let all: Vec<&str> = self
            .items
            .iter()
            .filter(|(i, k)| match k {
                Kind::Elf { runs, .. } => *runs && !base(&i.name).contains(".so"),
                Kind::Script => true,
                Kind::Other => false,
            })
            .map(|(i, _)| i.name.as_str())
            .collect();
        // Programs sit at the top or in a bin folder; anywhere else only when there are none there.
        let usual: Vec<&str> = all.iter().copied().filter(|p| ["", "bin", "usr/bin"].contains(&folder(p))).collect();
        (if usual.is_empty() { all } else { usual }).into_iter().map(String::from).collect()
    }

    /// The program to start without asking: the only one, or the one that bears the right name.
    fn default_program(&self, app: &str) -> Option<String> {
        if let [only] = self.programs.as_slice() {
            return Some(only.clone());
        }
        let exec = desktop_value(&self.desktop_text, "Exec")
            .and_then(|e| e.split_whitespace().next().map(|w| base(w.trim_matches('"')).to_string()));
        let by_name = |want: &str| {
            let mut hits = self.programs.iter().filter(|p| {
                let name = base(p);
                name.eq_ignore_ascii_case(want) || name.strip_suffix(".sh").is_some_and(|n| n.eq_ignore_ascii_case(want))
            });
            hits.next().filter(|_| hits.next().is_none()).cloned()
        };
        exec.as_deref().and_then(by_name).or_else(|| by_name(app))
    }

    fn machine_of(&self, path: &str) -> Option<u16> {
        self.items.iter().find(|(i, _)| i.name == path).and_then(|(_, k)| match k {
            Kind::Elf { machine, .. } => Some(*machine),
            _ => None,
        })
    }

    /// The machine the program was built for; for a script, what most of the files are.
    fn machine(&self, program: Option<&str>) -> Option<u16> {
        program.and_then(|p| self.machine_of(p)).or_else(|| self.machine_of("AppRun")).or_else(|| {
            let mut counts = std::collections::BTreeMap::<u16, usize>::new();
            for (_, k) in &self.items {
                if let Kind::Elf { machine, .. } = k {
                    *counts.entry(*machine).or_default() += 1;
                }
            }
            counts.into_iter().max_by_key(|(_, n)| *n).map(|(m, _)| m)
        })
    }

    fn root_icon(&self, stem: &str) -> Option<String> {
        self.items
            .iter()
            .filter(|(i, _)| !i.is_dir && !i.name.contains('/') && is_icon(&i.name) && icon_stem(&i.name) == stem)
            .map(|(i, _)| i.name.clone())
            .next()
    }

    /// The biggest icon of that name among those the application installs.
    fn installed_icon(&self, stem: &str) -> Option<String> {
        self.items
            .iter()
            .filter(|(i, _)| !i.is_dir && (i.name.starts_with("usr/share/icons/") || i.name.starts_with("usr/share/pixmaps/")))
            .filter(|(i, _)| is_icon(&i.name) && icon_stem(&i.name) == stem)
            .max_by_key(|(i, _)| i.size)
            .map(|(i, _)| i.name.clone())
    }
}

/// A single folder holding everything is the application's folder itself: its contents are the root.
fn without_outer_folder(items: Vec<InputItem>) -> Vec<InputItem> {
    let Some(outer) = items.first().map(|i| i.name.split('/').next().unwrap_or("").to_string()) else { return items };
    let prefix = format!("{outer}/");
    let wraps = items.iter().all(|i| i.name.starts_with(&prefix) || (i.name == outer && i.is_dir));
    if !wraps || ["usr", "bin", "opt", "lib"].contains(&outer.as_str()) {
        return items;
    }
    items
        .into_iter()
        .filter_map(|mut i| {
            i.name = i.name.strip_prefix(&prefix)?.to_string();
            Some(i)
        })
        .collect()
}

fn arch_name(machine: u16) -> Result<&'static str> {
    RUNTIMES.iter().find(|r| r.1 == machine).map(|r| r.0).ok_or_else(|| Error::Unsupported(format!("appimage_arch: ELF machine {machine}")))
}

/// `/x/Tool-x86_64.AppImage` is the application `Tool`.
fn app_name(output: &str) -> String {
    let name = output.rsplit(['/', '\\']).next().unwrap_or(output);
    let name = match name.len().checked_sub(9) {
        Some(cut) if name.is_char_boundary(cut) && name[cut..].eq_ignore_ascii_case(".appimage") => &name[..cut],
        _ => name,
    };
    let name = RUNTIMES.iter().find_map(|r| name.strip_suffix(&format!("-{}", r.0))).unwrap_or(name);
    if name.is_empty() { "app".into() } else { name.to_string() }
}

pub fn check(ctx: &Ctx, items: Vec<InputItem>, output: &str, keep_root: bool) -> Result<AppImageCheck> {
    let l = Layout::read(&ctx.fs, items, keep_root)?;
    let app_run = l.is_file("AppRun");
    let program = if app_run { None } else { l.default_program(&app_name(output)) };
    let icon = desktop_value(&l.desktop_text, "Icon").is_some_and(|i| l.root_icon(icon_stem(&i)).or_else(|| l.installed_icon(icon_stem(&i))).is_some());
    Ok(AppImageCheck {
        app_run,
        desktop: l.desktop.is_some(),
        icon,
        arch: l.machine(program.as_deref()).and_then(|m| arch_name(m).ok()).map(String::from),
        programs: if app_run { Vec::new() } else { l.programs },
        program,
    })
}

// ── What is made when it is missing ───────────────────────────────────────────────────────────

fn shell_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', r"'\''"))
}

fn app_run(l: &Layout, program: &str) -> String {
    // Only the folders that are there: an empty entry would mean the current folder.
    let present = |candidates: &[&str]| -> Vec<String> { candidates.iter().filter(|d| l.has(d) || l.items.iter().any(|(i, _)| i.name.starts_with(&format!("{d}/")))).map(|d| format!("$HERE/{d}")).collect() };
    let bins = present(&["usr/bin", "bin"]);
    let mut lib_dirs = vec!["usr/lib", "usr/lib64", "lib", "lib64"];
    lib_dirs.extend(["usr/lib/x86_64-linux-gnu", "usr/lib/aarch64-linux-gnu", "usr/lib/arm-linux-gnueabihf", "usr/lib/i386-linux-gnu"]);
    let libs = present(&lib_dirs);
    let mut s = String::from("#!/bin/sh\nHERE=\"${APPDIR:-$(dirname \"$(readlink -f \"$0\")\")}\"\n");
    if !bins.is_empty() {
        s += &format!("export PATH=\"{}:$PATH\"\n", bins.join(":"));
    }
    if !libs.is_empty() {
        s += &format!("export LD_LIBRARY_PATH=\"{}${{LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}}\"\n", libs.join(":"));
    }
    if !present(&["usr/share"]).is_empty() {
        s += "export XDG_DATA_DIRS=\"$HERE/usr/share:${XDG_DATA_DIRS:-/usr/local/share:/usr/share}\"\n";
    }
    s += &format!("exec \"$HERE\"/{} \"$@\"\n", shell_quote(program));
    s
}

fn one_line(s: &str) -> String {
    s.chars().map(|c| if c.is_control() { ' ' } else { c }).collect::<String>().trim().to_string()
}

fn desktop_file(name: &str, exec: &str, icon: &str) -> String {
    let exec = if exec.chars().all(|c| c.is_ascii_alphanumeric() || "._+-".contains(c)) {
        exec.to_string()
    } else {
        format!("\"{}\"", exec.replace('\\', r"\\\\").replace('"', r#"\\""#).replace('`', r"\\`").replace('$', r"\\$").replace('%', "%%"))
    };
    format!("[Desktop Entry]\nType=Application\nName={}\nExec={exec}\nIcon={icon}\nCategories=Utility;\nTerminal=false\n", name.replace('\\', r"\\"))
}

/// A name that is safe as a file name and an icon name.
fn file_stem(name: &str) -> String {
    let s: String = name.chars().map(|c| if c.is_alphanumeric() || "._-".contains(c) { c } else { '-' }).collect();
    let s = s.trim_matches(['-', '.']);
    let mut s = if s.is_empty() { "app" } else { s }.to_string();
    while s.len() > 200 {
        s.pop();
    }
    s
}

// ── The image's tree ──────────────────────────────────────────────────────────────────────────

struct Built {
    root: Node,
    machine: Option<u16>,
}

fn build(ctx: &Ctx, items: Vec<InputItem>, opts: &AppImageOptions, output: &str, keep_root: bool) -> Result<Built> {
    let fs = &ctx.fs;
    let l = Layout::read(fs, items, keep_root)?;
    let given = |v: &Option<String>| v.as_deref().map(one_line).filter(|v| !v.is_empty());
    let name = given(&opts.name).unwrap_or_else(|| app_name(output));

    let program = if l.is_file("AppRun") {
        None
    } else if let Some(p) = given(&opts.program) {
        let p = p.replace('\\', "/").trim_start_matches("./").trim_matches('/').to_string();
        if !l.is_file(&p) {
            return Err(Error::Invalid(format!("appimage_program_missing: {p}")));
        }
        Some(p)
    } else if let Some(p) = l.default_program(&app_name(output)) {
        Some(p)
    } else if l.programs.is_empty() {
        return Err(Error::Invalid("appimage_no_program".into()));
    } else {
        return Err(Error::Invalid(format!("appimage_many_programs: {}", l.programs.join(", "))));
    };

    let time = |t: Option<i64>| t.unwrap_or(0).clamp(0, u32::MAX as i64) as u32;
    let newest = l.items.iter().map(|(i, _)| time(i.mtime)).max().unwrap_or(0);
    let mut root = Node::dir(newest);
    for (item, kind) in &l.items {
        let starts = item.name == "AppRun" || program.as_deref() == Some(item.name.as_str());
        let mode = match item.mode {
            _ if item.link.is_some() => 0o777,
            Some(m) if item.is_dir => (m & 0o777) as u16 | 0o555,
            None if item.is_dir => 0o755,
            // Everyone must be able to read it: the image belongs to root.
            Some(m) => (m & 0o777) as u16 | if starts { 0o555 } else { 0o444 },
            // Windows and the browser have no such bits, so what the file is decides.
            None if starts || *kind != Kind::Other => 0o755,
            None => 0o644,
        };
        let body = match &item.link {
            Some(target) => Body::Link(target.clone()),
            None if item.is_dir => Body::Dir(Default::default()),
            None => Body::File(Source::Item(item.clone())),
        };
        root.insert(&item.name, Node { body, mode, mtime: item.mtime.map_or(newest, |t| time(Some(t))) })?;
    }
    let mut add = |path: &str, body: Body, mode: u16| root.insert(path, Node { body, mode, mtime: newest });
    let text = |s: String| Body::File(Source::Bytes(s.into_bytes()));

    if let Some(p) = &program {
        add("AppRun", text(app_run(&l, p)), 0o755)?;
    }
    let stem = file_stem(&name);
    let icon = match l.desktop {
        Some(d) => {
            let path = &l.items[d].0.name;
            if path.contains('/') {
                add(base(path), Body::Link(path.clone()), 0o777)?;
            }
            desktop_value(&l.desktop_text, "Icon").map_or(stem, |i| icon_stem(&i).to_string())
        }
        None => {
            let exec = program.as_deref().map_or("AppRun", base);
            add(&format!("{stem}.desktop"), text(desktop_file(&name, exec, &stem)), 0o644)?;
            stem
        }
    };
    let icon_file = if let Some(path) = given(&opts.icon) {
        let file = fs.file_name(&path);
        let meta = fs.meta(&path)?.filter(|m| !m.is_dir).ok_or_else(|| Error::Io(format!("{path}: not found")))?;
        if !is_icon(&file) {
            return Err(Error::Invalid("appimage_icon".into()));
        }
        let mut data = Vec::with_capacity(meta.size as usize);
        fs.open(&path)?.read_to_end(&mut data)?;
        let ext = file.rsplit_once('.').map_or("png", |(_, e)| e).to_lowercase();
        // The chosen one is the only one of its name, whatever type the old one was.
        if let Body::Dir(children) = &mut root.body {
            children.retain(|n, _| !(is_icon(n) && icon_stem(n) == icon) && n != ".DirIcon");
        }
        let name = format!("{icon}.{ext}");
        root.insert(&name, Node { body: Body::File(Source::Bytes(data)), mode: 0o644, mtime: newest })?;
        Some(name)
    } else if let Some(file) = l.root_icon(&icon) {
        Some(file)
    } else if let Some(path) = l.installed_icon(&icon) {
        let name = base(&path).to_string();
        add(&name, Body::Link(path), 0o777)?;
        Some(name)
    } else {
        let name = format!("{icon}.svg");
        add(&name, text(DEFAULT_ICON.into()), 0o644)?;
        Some(name)
    };
    if let (Some(file), Body::Dir(children)) = (icon_file, &mut root.body) {
        children.entry(".DirIcon".into()).or_insert(Node { body: Body::Link(file), mode: 0o777, mtime: newest });
    }
    Ok(Built { root, machine: l.machine(program.as_deref()) })
}

pub struct CreateParams<'a> {
    pub options: &'a AppImageOptions,
    pub output: &'a str,
    /// Set when the caller put everything in a folder on purpose.
    pub keep_root: bool,
    pub method: &'a str,
    pub level: u32,
}

pub fn create(ctx: &Ctx, mut out: SplitWriter, p: &CreateParams, items: Vec<InputItem>, open: Opener) -> Result<Vec<String>> {
    let method = match p.method.to_lowercase().as_str() {
        "" | "zstd" => Method::Zstd,
        "deflate" | "gzip" => Method::Gzip,
        other => return Err(Error::Invalid(format!("an AppImage cannot use {other}"))),
    };
    let made = build(ctx, items, p.options, p.output, p.keep_root).and_then(|built| {
        let arch = match p.options.arch.as_deref().filter(|a| !a.is_empty()) {
            Some(a) => a.to_string(),
            None => built.machine.map_or(Ok("x86_64"), arch_name)?.to_string(),
        };
        let packed = RUNTIMES.iter().find(|r| r.0 == arch).ok_or_else(|| Error::Unsupported(format!("appimage_arch: {arch}")))?.2;
        copy_all(&mut lzma_rust2::XzReader::new(packed, true), &mut out)?;
        write_image(ctx, &mut out, &built.root, method, p.level, open)?;
        out.flush()?;
        Ok(())
    });
    match made {
        Ok(()) => out.finish(),
        Err(e) => {
            out.abort();
            Err(e)
        }
    }
}

/// The names of the machines this can make AppImages for.
pub fn arches() -> BTreeSet<&'static str> {
    RUNTIMES.iter().map(|r| r.0).collect()
}

/// A runtime, unpacked.
pub fn runtime(arch: &str) -> Option<Vec<u8>> {
    let packed = RUNTIMES.iter().find(|r| r.0 == arch)?.2;
    let mut out = Vec::new();
    lzma_rust2::XzReader::new(packed, true).read_to_end(&mut out).ok()?;
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_from_outputs() {
        assert_eq!(app_name("/x/Tool-x86_64.AppImage"), "Tool");
        assert_eq!(app_name(r"C:\out\한글 앱.appimage"), "한글 앱");
        assert_eq!(app_name("plain"), "plain");
    }

    #[test]
    fn desktop_values_come_from_the_main_section() {
        let t = "# x\n[Desktop Entry]\nName=Tool\nExec=tool %F\n[Desktop Action New]\nIcon=other\n";
        assert_eq!(desktop_value(t, "Exec").as_deref(), Some("tool %F"));
        assert_eq!(desktop_value(t, "Icon"), None);
    }

    #[test]
    fn quoting_survives_a_shell() {
        assert_eq!(shell_quote("it's"), r"'it'\''s'");
    }
}
