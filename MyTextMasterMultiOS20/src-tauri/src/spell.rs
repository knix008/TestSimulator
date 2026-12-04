//! Spell checking with Hunspell (English, Korean), in the app process instead of the page.
//!
//! The page used to load the dictionaries into a JavaScript worker (nspell): the Korean one made the
//! page ~200 MB bigger and nspell accepted every Korean word, right or wrong. Hunspell's own library
//! (vendor/hunspell, built by build.rs) handles the Korean dictionary's rules (syllables decomposed to
//! jamo, particles and endings) in ~55 MB, and English in ~5 MB.
//!
//! A dictionary is loaded the first time a word of its language is checked. Hunspell handles are not
//! thread-safe, so every call goes through one lock.

use std::collections::HashMap;
use std::ffi::{c_char, c_int, CStr, CString};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

#[repr(C)]
struct Hunhandle {
    _private: [u8; 0],
}

extern "C" {
    fn Hunspell_create(affpath: *const c_char, dpath: *const c_char) -> *mut Hunhandle;
    fn Hunspell_destroy(handle: *mut Hunhandle);
    fn Hunspell_spell(handle: *mut Hunhandle, word: *const c_char) -> c_int;
    fn Hunspell_suggest(handle: *mut Hunhandle, list: *mut *mut *mut c_char, word: *const c_char) -> c_int;
    fn Hunspell_free_list(handle: *mut Hunhandle, list: *mut *mut *mut c_char, count: c_int);
}

/// The languages there are dictionaries for (`<dir>/<language>.aff` and `.dic`).
pub const LANGUAGES: [&str; 2] = ["en", "ko"];

/// Words longer than this are not checked (Hunspell's own limit is about 100 bytes).
const MAX_WORD_BYTES: usize = 96;

/// One loaded Hunspell dictionary.
pub struct Dictionary {
    handle: *mut Hunhandle,
}

// The handle is only used behind the Speller's lock.
unsafe impl Send for Dictionary {}

impl Dictionary {
    pub fn open(aff: &Path, dic: &Path) -> Result<Self, String> {
        for file in [aff, dic] {
            if !file.is_file() {
                return Err(format!("dictionary file not found: {}", file.display()));
            }
        }
        let (aff, dic) = (c_path(aff)?, c_path(dic)?);
        let handle = unsafe { Hunspell_create(aff.as_ptr(), dic.as_ptr()) };
        if handle.is_null() {
            return Err("Hunspell could not load the dictionary".into());
        }
        Ok(Self { handle })
    }

    /// Whether the dictionary knows the word (in any of its forms). Words it cannot be asked about
    /// (too long, a NUL inside) count as correct.
    pub fn check(&self, word: &str) -> bool {
        match c_word(word) {
            Some(word) => unsafe { Hunspell_spell(self.handle, word.as_ptr()) != 0 },
            None => true,
        }
    }

    /// Hunspell's suggestions for a word, best first.
    pub fn suggest(&self, word: &str) -> Vec<String> {
        let Some(word) = c_word(word) else { return Vec::new() };
        let mut list: *mut *mut c_char = std::ptr::null_mut();
        unsafe {
            let count = Hunspell_suggest(self.handle, &mut list, word.as_ptr());
            if count <= 0 || list.is_null() {
                return Vec::new();
            }
            let out = (0..count as usize).map(|i| CStr::from_ptr(*list.add(i)).to_string_lossy().into_owned()).collect();
            Hunspell_free_list(self.handle, &mut list, count);
            out
        }
    }
}

impl Drop for Dictionary {
    fn drop(&mut self) {
        unsafe { Hunspell_destroy(self.handle) }
    }
}

fn c_word(word: &str) -> Option<CString> {
    if word.is_empty() || word.len() > MAX_WORD_BYTES {
        return None;
    }
    CString::new(word).ok()
}

/// A dictionary path for Hunspell. On Windows it opens a UTF-8 path only with the `\\?\` prefix (a
/// user name with Korean letters in the install folder), which canonicalize() gives.
fn c_path(path: &Path) -> Result<CString, String> {
    let full = std::fs::canonicalize(path).map_err(|error| format!("{}: {error}", path.display()))?;
    let text = full.to_str().ok_or("dictionary path is not valid Unicode")?;
    CString::new(text).map_err(|error| error.to_string())
}

/// The dictionaries of the app, loaded on first use.
pub struct Speller {
    dir: Option<PathBuf>,
    loaded: Mutex<HashMap<&'static str, Result<Dictionary, String>>>,
}

impl Speller {
    /// `dir` holds en.aff, en.dic, ko.aff, ko.dic (the app's resources).
    pub fn new(dir: Option<PathBuf>) -> Self {
        Self { dir, loaded: Mutex::new(HashMap::new()) }
    }

    fn files(&self, language: &str) -> (PathBuf, PathBuf) {
        let in_dir = self.dir.as_ref().map(|dir| (dir.join(format!("{language}.aff")), dir.join(format!("{language}.dic"))));
        match in_dir {
            Some((aff, dic)) if aff.is_file() => (aff, dic),
            // A build run straight from the source tree: the npm packages the installer copies from.
            _ => {
                let package = Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("node_modules").join(format!("dictionary-{language}"));
                (package.join("index.aff"), package.join("index.dic"))
            }
        }
    }

    fn with<R>(&self, language: &str, f: impl FnOnce(&Dictionary) -> R) -> Result<R, String> {
        let language: &'static str = LANGUAGES.iter().find(|l| **l == language).ok_or_else(|| format!("no dictionary for '{language}'"))?;
        let mut loaded = self.loaded.lock().map_err(|_| "spell checker lock poisoned")?;
        let entry = loaded.entry(language).or_insert_with(|| {
            let (aff, dic) = self.files(language);
            Dictionary::open(&aff, &dic)
        });
        entry.as_ref().map(f).map_err(Clone::clone)
    }

    /// The words of `words` the dictionary does not know.
    pub fn misspelled(&self, language: &str, words: &[String]) -> Result<Vec<String>, String> {
        self.with(language, |dict| words.iter().filter(|w| !dict.check(w)).cloned().collect())
    }

    /// Up to `limit` suggestions for a word.
    pub fn suggest(&self, language: &str, word: &str, limit: usize) -> Result<Vec<String>, String> {
        self.with(language, |dict| {
            let mut out = dict.suggest(word);
            out.truncate(limit);
            out
        })
    }

    /// Which languages are loaded now (the About window / tests).
    pub fn loaded(&self) -> Vec<&'static str> {
        let mut out: Vec<_> = self.loaded.lock().map(|l| l.iter().filter(|(_, d)| d.is_ok()).map(|(k, _)| *k).collect()).unwrap_or_default();
        out.sort();
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn speller() -> Speller {
        Speller::new(None)
    }

    fn words(list: &[&str]) -> Vec<String> {
        list.iter().map(|w| w.to_string()).collect()
    }

    #[test]
    fn english_words_and_suggestions() {
        let s = speller();
        assert_eq!(s.misspelled("en", &words(&["apple", "apples", "running", "recieve", "aple"])).unwrap(), words(&["recieve", "aple"]));
        assert!(s.suggest("en", "recieve", 8).unwrap().contains(&"receive".to_string()));
    }

    #[test]
    fn korean_inflected_forms_pass_and_misspellings_are_found() {
        let s = speller();
        let good = words(&["사과", "사과를", "먹었습니다", "학교에서", "오늘은", "했습니다", "불러옵니다", "검사기가", "프로그램", "한국어"]);
        assert!(s.misspelled("ko", &good).unwrap().is_empty(), "correct Korean words flagged");
        let bad = words(&["먹엇습니다", "학꾜에서", "됬습니다", "갉뷁쫣", "안됀다"]);
        assert_eq!(s.misspelled("ko", &bad).unwrap(), bad, "Korean misspellings not found");
    }

    #[test]
    fn korean_suggestions_fix_common_mistakes() {
        let s = speller();
        assert_eq!(s.suggest("ko", "먹엇습니다", 8).unwrap().first().map(String::as_str), Some("먹었습니다"));
        assert!(s.suggest("ko", "됬습니다", 8).unwrap().contains(&"됐습니다".to_string()));
        assert!(s.suggest("ko", "학꾜에서", 8).unwrap().contains(&"학교에서".to_string()));
    }

    #[test]
    fn loads_lazily_and_rejects_unknown_languages() {
        let s = speller();
        assert!(s.loaded().is_empty());
        s.misspelled("en", &words(&["word"])).unwrap();
        assert_eq!(s.loaded(), vec!["en"]);
        assert!(s.misspelled("xx", &words(&["word"])).is_err());
    }

    #[test]
    fn odd_words_count_as_correct() {
        let s = speller();
        let long = "a".repeat(200);
        assert!(s.misspelled("en", &[String::new(), long, "a\0b".into()]).unwrap().is_empty());
    }

    #[test]
    fn missing_dictionary_is_an_error_not_a_crash() {
        assert!(Dictionary::open(Path::new("no/such.aff"), Path::new("no/such.dic")).is_err());
    }
}
