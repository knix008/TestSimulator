//! The fonts of this computer: their families for the page to choose from, the files behind them, and what the
//! built-in engine has to be told to find them by name (\setmainfont{Malgun Gothic}).
use crate::{say, R};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

/// One face. `names`: its families and full names in every language.
pub struct Face {
    pub family: String,
    pub families: Vec<String>,
    pub full_name: String,
    pub postscript_name: String,
    pub style: String,
    pub names: Vec<String>,
    pub path: PathBuf,
    pub mono: bool,
    pub korean: bool,
    pub math: bool,
}
/// A family as a document names it.
#[derive(Clone, Debug, Default, Serialize)]
pub struct Family {
    pub name: String,
    /// Its names in other languages ("맑은 고딕").
    pub also: Vec<String>,
    pub korean: bool,
    pub mono: bool,
    pub math: bool,
    pub styles: usize,
}

/// Every face that is installed. Read once; `anew` looks again.
pub fn faces(anew: bool) -> Arc<Vec<Face>> {
    static FACES: Mutex<Option<Arc<Vec<Face>>>> = Mutex::new(None);
    let mut held = FACES.lock().unwrap_or_else(|e| e.into_inner());
    if anew { *held = None }
    held.get_or_insert_with(|| { let mut d = fontdb::Database::new(); d.load_system_fonts(); Arc::new(read(&d)) }).clone()
}
fn read(d: &fontdb::Database) -> Vec<Face> { let ids: Vec<_> = d.faces().map(|f| f.id).collect(); ids.into_iter().filter_map(|id| face(d, id)).collect() }
fn face(d: &fontdb::Database, id: fontdb::ID) -> Option<Face> {
    use ttf_parser::name_id::{FAMILY, FULL_NAME, SUBFAMILY, TYPOGRAPHIC_FAMILY, TYPOGRAPHIC_SUBFAMILY};
    let info = d.face(id)?;
    let path = match &info.source { fontdb::Source::File(p) | fontdb::Source::SharedFile(p, _) => p.clone(), fontdb::Source::Binary(_) => return None };
    let (mut names, mut families) = (BTreeSet::new(), BTreeSet::new());
    let (mut family, mut full_name, mut style) = (String::new(), String::new(), String::new());
    let (mut korean, mut math) = (false, false);
    d.with_face_data(id, |data, index| {
        let Ok(font) = ttf_parser::Face::parse(data, index) else { return };
        korean = ['가', '힣', '를'].iter().all(|c| font.glyph_index(*c).is_some_and(|g| g.0 != 0));
        math = font.tables().math.is_some();
        for name in font.names() {
            let Some(text) = name.to_string().map(|t| t.trim().to_string()).filter(|t| !t.is_empty()) else { continue };
            let english = name.language() == ttf_parser::Language::English_UnitedStates;
            match name.name_id {
                FAMILY | TYPOGRAPHIC_FAMILY => { if family.is_empty() || (english && name.name_id == TYPOGRAPHIC_FAMILY) { family.clone_from(&text) } families.insert(text.clone()); names.insert(text); }
                FULL_NAME => { if full_name.is_empty() || english { full_name.clone_from(&text) } names.insert(text); }
                SUBFAMILY | TYPOGRAPHIC_SUBFAMILY if english && (style.is_empty() || name.name_id == TYPOGRAPHIC_SUBFAMILY) => style = text,
                _ => {}
            }
        }
        // The English name also where another one stood first.
        if family.chars().any(|c| !c.is_ascii()) { if let Some(e) = families.iter().find(|f| f.is_ascii()) { family.clone_from(e) } }
    })?;
    if family.is_empty() || family.starts_with(['.', '@']) { return None }
    Some(Face { family, families: families.into_iter().collect(), full_name, postscript_name: info.post_script_name.clone(), style, names: names.into_iter().collect(), path, mono: info.monospaced, korean, math })
}
fn together(faces: &[Face]) -> Vec<Family> {
    let mut all: BTreeMap<String, Family> = BTreeMap::new();
    for f in faces {
        let e = all.entry(f.family.to_lowercase()).or_insert_with(|| Family { name: f.family.clone(), ..Family::default() });
        e.korean |= f.korean; e.mono |= f.mono; e.math |= f.math; e.styles += 1;
        // Names of one weight ("Segoe UI Light") are no other names of the family.
        for n in &f.families { if !n.is_ascii() && !e.also.contains(n) { e.also.push(n.clone()) } }
    }
    all.into_values().collect()
}
/// The families of the computer, of the folders that come with the program, and of a project.
pub fn families(more: &[PathBuf], anew: bool) -> Vec<Family> {
    let own = faces(anew); let mut d = fontdb::Database::new(); for m in more { d.load_fonts_dir(m) }
    let mut all = together(&own);
    for f in together(&read(&d)) { if !all.iter().any(|a| a.name.eq_ignore_ascii_case(&f.name)) { all.push(f) } }
    all.sort_by_key(|f| f.name.to_lowercase()); all
}
/// Every name a family goes by, sorted.
pub fn system_families() -> Vec<String> {
    let mut l: Vec<String> = faces(false).iter().flat_map(|f| f.families.iter().cloned()).filter(|n| !n.starts_with('.')).collect::<BTreeSet<_>>().into_iter().collect();
    l.sort_by_key(|n| n.to_lowercase()); l
}
/// The font file that holds the face with this name: its full or internal name, or the regular face of a family.
pub fn file_of(name: &str) -> R<Vec<u8>> {
    let plain = |f: &&Face| ["regular", "normal", "book", "roman", ""].contains(&f.style.to_lowercase().as_str());
    let all = faces(false); let named = |f: &&Face| f.names.iter().any(|n| n == name);
    let f = all.iter().find(|f| f.postscript_name == name || f.full_name == name).or_else(|| all.iter().filter(named).find(plain)).or_else(|| all.iter().find(named)).ok_or("no such font")?;
    std::fs::read(&f.path).map_err(say)
}

/// Where this system keeps its fonts.
pub fn folders() -> Vec<PathBuf> {
    let env = |k: &str| std::env::var_os(k).map(PathBuf::from);
    let l: Vec<Option<PathBuf>> = if cfg!(windows) { vec![Some(env("SystemRoot").unwrap_or_else(|| "C:\\Windows".into()).join("Fonts")), env("LOCALAPPDATA").map(|d| d.join("Microsoft\\Windows\\Fonts"))] }
        else if cfg!(target_os = "macos") { vec![Some("/System/Library/Fonts".into()), Some("/System/Library/AssetsV2".into()), Some("/Library/Fonts".into()), env("HOME").map(|d| d.join("Library/Fonts"))] }
        else { vec![Some("/usr/share/fonts".into()), Some("/usr/local/share/fonts".into()), env("HOME").map(|d| d.join(".fonts")), env("HOME").map(|d| d.join(".local/share/fonts"))] };
    l.into_iter().flatten().filter(|d| d.is_dir()).collect()
}
/// The file that tells the engine where fonts are. Without one it knows only a part of them on Windows, and falls
/// over a name that nobody has.
pub fn settings(more: &[PathBuf], store: &Path) -> String {
    let x = |p: &Path| p.to_string_lossy().replace('\\', "/").replace('&', "&amp;").replace('<', "&lt;");
    let mut s = String::from("<?xml version=\"1.0\"?>\n<!DOCTYPE fontconfig SYSTEM \"fonts.dtd\">\n<fontconfig>\n");
    if !cfg!(windows) { s += "<include ignore_missing=\"yes\">/etc/fonts/fonts.conf</include>\n" }
    for d in folders().iter().chain(more) { s += &format!("<dir>{}</dir>\n", x(d)) }
    s + &format!("<cachedir>{}</cachedir>\n</fontconfig>\n", x(store))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn with() -> Vec<PathBuf> { vec![Path::new(env!("CARGO_MANIFEST_DIR")).join("../../assets/fonts")] }
    #[test]
    fn families_say_what_they_are() {
        let l = families(&with(), false); let find = |n: &str| l.iter().find(|f| f.name == n || f.also.iter().any(|a| a == n));
        let n = find("NanumGothic").expect("the fonts that come with the program"); assert!(n.korean && !n.math && n.styles >= 2, "{n:?}");
        let mut names: Vec<_> = l.iter().map(|f| f.name.to_lowercase()).collect(); let all = names.len(); names.dedup(); assert_eq!(all, names.len(), "no family twice");
        if cfg!(windows) { assert!(find("맑은 고딕").is_some_and(|f| f.name == "Malgun Gothic" && f.korean)); assert!(find("Cambria Math").is_some_and(|f| f.math)); assert!(find("Consolas").is_some_and(|f| f.mono && !f.korean)) }
    }
    #[test]
    fn the_file_of_a_name() {
        let all = faces(false); if let Some(f) = all.first() { assert!(file_of(&f.full_name).is_ok_and(|d| d.len() > 100)) }
        assert!(file_of("No Such Font Anywhere").is_err());
        assert!(!system_families().is_empty() || all.is_empty());
    }
    #[test]
    fn folders_are_written_as_xml() { let s = settings(&[PathBuf::from("/a & b")], Path::new("/c")); assert!(s.contains("<dir>/a &amp; b</dir>") && s.contains("<cachedir>/c</cachedir>")) }
}
