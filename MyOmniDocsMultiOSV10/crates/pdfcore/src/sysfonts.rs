//! The fonts installed on this computer (not in the web build): an index of their faces read from the
//! font files' headers, and a search for a face that has given characters.

use crate::fonts::{FontFile, Query};
use crate::sfnt::{cmap_lookup, pick_cmap};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

struct Entry {
    path: PathBuf,
    index: u32,
    weight: u16,
    italic: bool,
    style: &'static str,
    family: String,
    cff: bool,
    cmap: (u64, u32),
    hmtx: (u64, u32),
    hhea: (u64, u32),
    head: (u64, u32),
}

fn dirs() -> Vec<PathBuf> {
    let mut v = Vec::new();
    let env = |k: &str| std::env::var_os(k).map(PathBuf::from);
    if cfg!(windows) {
        if let Some(w) = env("WINDIR").or_else(|| env("SystemRoot")) {
            v.push(w.join("Fonts"));
        }
        if let Some(l) = env("LOCALAPPDATA") {
            v.push(l.join("Microsoft").join("Windows").join("Fonts"));
        }
    } else if cfg!(target_os = "macos") {
        v.push("/System/Library/Fonts".into());
        v.push("/Library/Fonts".into());
        if let Some(h) = env("HOME") {
            v.push(h.join("Library/Fonts"));
        }
    } else {
        v.push("/usr/share/fonts".into());
        v.push("/usr/local/share/fonts".into());
        if let Some(h) = env("HOME") {
            v.push(h.join(".local/share/fonts"));
            v.push(h.join(".fonts"));
        }
    }
    v
}

fn files(dir: &Path, depth: u32, out: &mut Vec<PathBuf>) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        let p = e.path();
        if p.is_dir() {
            if depth < 4 {
                files(&p, depth + 1, out);
            }
            continue;
        }
        let ext = p.extension().and_then(|x| x.to_str()).unwrap_or("").to_ascii_lowercase();
        if matches!(ext.as_str(), "ttf" | "ttc" | "otf" | "otc") {
            out.push(p);
        }
    }
}

fn read_at(f: &mut File, off: u64, len: usize) -> Option<Vec<u8>> {
    if len > 64 << 20 {
        return None;
    }
    f.seek(SeekFrom::Start(off)).ok()?;
    let mut b = vec![0u8; len];
    f.read_exact(&mut b).ok()?;
    Some(b)
}

fn be16(b: &[u8], o: usize) -> u16 {
    b.get(o..o + 2).map(|s| u16::from_be_bytes([s[0], s[1]])).unwrap_or(0)
}
fn be32(b: &[u8], o: usize) -> u32 {
    b.get(o..o + 4).map(|s| u32::from_be_bytes([s[0], s[1], s[2], s[3]])).unwrap_or(0)
}

fn probe(path: &Path, out: &mut Vec<Entry>) {
    let Ok(mut f) = File::open(path) else { return };
    let Some(head) = read_at(&mut f, 0, 12) else { return };
    let offsets: Vec<u64> = if &head[0..4] == b"ttcf" {
        let n = be32(&head, 8).min(64) as usize;
        let Some(list) = read_at(&mut f, 12, 4 * n) else { return };
        (0..n).map(|i| be32(&list, 4 * i) as u64).collect()
    } else {
        vec![0]
    };
    for (index, &base) in offsets.iter().enumerate() {
        let Some(h) = read_at(&mut f, base, 12) else { continue };
        let nt = be16(&h, 4) as usize;
        let Some(dir) = read_at(&mut f, base + 12, 16 * nt) else { continue };
        let table = |tag: &[u8; 4]| (0..nt).map(|i| &dir[16 * i..16 * i + 16]).find(|r| &r[0..4] == tag).map(|r| (be32(r, 8) as u64, be32(r, 12)));
        let (Some(cmap), Some(hmtx), Some(hhea), Some(head)) = (table(b"cmap"), table(b"hmtx"), table(b"hhea"), table(b"head")) else { continue };
        let cff = table(b"CFF ").is_some() || table(b"CFF2").is_some();
        if !cff && table(b"glyf").is_none() {
            continue;
        }
        let (mut weight, mut italic, mut serif, mut mono) = (400u16, false, 0u8, false);
        if let Some(os2) = table(b"OS/2").and_then(|(o, l)| read_at(&mut f, o, (l as usize).min(100))) {
            weight = be16(&os2, 4);
            serif = os2.get(33).copied().unwrap_or(0);
            italic = be16(&os2, 62) & 1 != 0;
        }
        if let Some(post) = table(b"post").and_then(|(o, _)| read_at(&mut f, o, 16)) {
            mono = be32(&post, 12) != 0;
        }
        let family = table(b"name").and_then(|(o, l)| read_at(&mut f, o, l as usize)).and_then(|t| crate::sfnt::name_in(&t, 16).or_else(|| crate::sfnt::name_in(&t, 1))).unwrap_or_default();
        let style = if mono {
            "mono"
        } else if (11..=13).contains(&serif) {
            "sans"
        } else if (2..=10).contains(&serif) {
            "serif"
        } else {
            ""
        };
        out.push(Entry { path: path.to_path_buf(), index: index as u32, weight, italic, style, family, cmap, hmtx, hhea, head, cff });
    }
}

fn index() -> &'static Vec<Entry> {
    static INDEX: OnceLock<Vec<Entry>> = OnceLock::new();
    INDEX.get_or_init(|| {
        let mut list = Vec::new();
        for d in dirs() {
            files(&d, 0, &mut list);
        }
        list.sort();
        list.dedup();
        let mut out = Vec::new();
        for p in &list {
            probe(p, &mut out);
        }
        out
    })
}

fn covers(e: &Entry, chars: &str) -> bool {
    let Ok(mut f) = File::open(&e.path) else { return false };
    let Some(t) = read_at(&mut f, e.cmap.0, e.cmap.1 as usize) else { return false };
    let Some((off, fmt)) = pick_cmap(&t) else { return false };
    let Some(sub) = t.get(off..) else { return false };
    chars.chars().filter(|c| !c.is_whitespace() && !c.is_control()).all(|c| cmap_lookup(sub, fmt, c as u32) != 0)
}

/// The installed face that best fits the query and has all its characters.
pub fn find(q: &Query) -> Option<FontFile> {
    let want_style = if q.style.is_empty() { "sans" } else { q.style.as_str() };
    let want_family = crate::substitute::plain(&q.family);
    let mut ranked: Vec<(i32, &Entry)> = index()
        .iter()
        .map(|e| {
            let mut s = 0;
            s += if (e.weight >= 600) == q.bold { 8 } else { 0 };
            s += if (350..=450).contains(&e.weight) || q.bold { 1 } else { 0 };
            s += if e.italic == q.italic { 4 } else { 0 };
            s += if e.style == want_style { 2 } else { 0 };
            s += if e.cff { 0 } else { 1 };
            s += if !q.family.is_empty() && crate::substitute::plain(&e.family) == want_family { 16 } else { 0 };
            (s, e)
        })
        .collect();
    ranked.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.path.cmp(&b.1.path)).then(a.1.index.cmp(&b.1.index)));
    let e = if q.widths.is_empty() {
        ranked.into_iter().map(|(_, e)| e).find(|e| covers(e, &q.chars))?
    } else {
        // Standing in for a named font: of the best-ranked faces, the one whose widths match.
        let top = ranked.first()?.0;
        ranked
            .into_iter()
            .take_while(|(s, _)| *s + 4 >= top)
            .filter(|(_, e)| covers(e, &q.chars))
            .take(80)
            .filter_map(|(_, e)| width_error(e, &q.widths).map(|d| (d, e)))
            .min_by(|a, b| a.0.total_cmp(&b.0))?
            .1
    };
    Some((std::fs::read(&e.path).ok()?, e.index))
}

/// Mean relative difference between a face's advance widths and the wanted ones (1/1000 em).
fn width_error(e: &Entry, want: &[(char, f32)]) -> Option<f32> {
    let mut f = File::open(&e.path).ok()?;
    let head = read_at(&mut f, e.head.0, 54)?;
    let units = be16(&head, 18).max(16) as f32;
    let hhea = read_at(&mut f, e.hhea.0, 36)?;
    let nh = be16(&hhea, 34).max(1) as u32;
    let hmtx = read_at(&mut f, e.hmtx.0, (e.hmtx.1 as usize).min(4 * nh as usize))?;
    let t = read_at(&mut f, e.cmap.0, e.cmap.1 as usize)?;
    let (off, fmt) = pick_cmap(&t)?;
    let sub = t.get(off..)?;
    let mut sum = 0.0;
    for &(c, w) in want {
        let g = cmap_lookup(sub, fmt, c as u32).min(nh - 1) as usize;
        let adv = be16(&hmtx, 4 * g) as f32 * 1000.0 / units;
        sum += (adv - w).abs() / w.max(1.0);
    }
    Some(sum / want.len().max(1) as f32)
}
