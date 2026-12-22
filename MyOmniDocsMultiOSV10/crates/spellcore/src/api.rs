//! `spell.*` requests.

use crate::ko::Korean;
use crate::text::{Checker, Options};
use base64::Engine;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::io::{Read, Write};
use std::sync::{OnceLock, RwLock};

/// Nouns and loan words of office work that the dictionaries lack.
const MORE_KO: &str = include_str!("../data/ko-extra.txt");
const MORE_EN: &str = include_str!("../data/en-extra.txt");

static KO: RwLock<Option<Korean>> = RwLock::new(None);
static EN: RwLock<Option<spellbook::Dictionary>> = RwLock::new(None);

pub fn more_en() -> &'static HashSet<String> {
    static M: OnceLock<HashSet<String>> = OnceLock::new();
    M.get_or_init(|| MORE_EN.lines().filter(|l| !l.starts_with('#')).flat_map(str::split_whitespace).map(str::to_lowercase).collect())
}
pub fn korean(aff: &str, dic: &str) -> Result<Korean, String> { Korean::new(aff, dic, MORE_KO) }
pub fn english(aff: &str, dic: &str) -> Result<spellbook::Dictionary, String> { spellbook::Dictionary::new(aff, dic).map_err(|e| e.to_string()) }

fn unpack(v: &Value) -> Result<String, String> {
    let bytes = base64::engine::general_purpose::STANDARD.decode(v.as_str().unwrap_or("")).map_err(|e| e.to_string())?;
    let mut out = vec![];
    if bytes.starts_with(&[0x1f, 0x8b]) { flate2::read::GzDecoder::new(&bytes[..]).read_to_end(&mut out).map_err(|e| e.to_string())?; } else { out = bytes; }
    String::from_utf8(out).map_err(|e| e.to_string())
}

fn pack(text: &str) -> Result<String, String> {
    let mut z = flate2::write::GzEncoder::new(vec![], flate2::Compression::default());
    z.write_all(text.as_bytes()).map_err(|e| e.to_string())?;
    Ok(base64::engine::general_purpose::STANDARD.encode(z.finish().map_err(|e| e.to_string())?))
}

/// The Korean dictionary in a ZIP file as its makers publish it, tried out before it is taken:
/// { aff, dic (gzip, base64), version }. Every error begins with "dictionary:".
fn unpack_korean(zip: &str) -> Result<Value, String> {
    const MOST: u64 = 64 << 20;
    let bad = |e: &dyn std::fmt::Display| format!("dictionary: {e}");
    let bytes = base64::engine::general_purpose::STANDARD.decode(zip).map_err(|e| bad(&e))?;
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(bytes)).map_err(|e| bad(&e))?;
    let mut read = |end: &str| -> Result<String, String> {
        let name = archive.file_names().find(|n| n.to_lowercase().ends_with(end)).map(str::to_string).ok_or_else(|| bad(&format!("no {end} file")))?;
        let mut out = vec![];
        archive.by_name(&name).map_err(|e| bad(&e))?.take(MOST + 1).read_to_end(&mut out).map_err(|e| bad(&e))?;
        if out.len() as u64 > MOST { return Err(bad(&"too large")); }
        String::from_utf8(out).map_err(|e| bad(&e))
    };
    let (aff, dic) = (read(".aff")?, read(".dic")?);
    if !aff.lines().any(|l| l.trim() == "LANG ko") { return Err(bad(&"not Korean")); }
    let version = aff.lines().find_map(|l| l.strip_prefix("VERSION")).and_then(|l| l.split_whitespace().find(|w| w.contains('.') && w.chars().all(|c| c.is_ascii_digit() || c == '.'))).ok_or_else(|| bad(&"no version"))?.to_string();
    let words = Korean::new(&aff, &dic, "").map_err(|e| bad(&e))?;
    let knows = |w: &str| words.check(w, &|_| false);
    if !["학교에서", "사람이", "먹었습니다"].iter().all(|w| knows(w)) || ["뷁쉚", "학굥에서"].iter().any(|w| knows(w)) { return Err(bad(&"the words are not right")); }
    Ok(json!({ "aff": pack(&aff)?, "dic": pack(&dic)?, "version": version }))
}

fn options(args: &Value) -> Options {
    let mut o = Options { skip_upper: args["skipUpper"].as_bool().unwrap_or(true), ..Default::default() };
    o.grammar = args["grammar"].as_array().into_iter().flatten().filter_map(Value::as_str).filter(|g| crate::grammar::GROUPS.contains(g)).map(str::to_string).collect();
    for key in ["user", "ignore"] {
        for w in args[key].as_array().into_iter().flatten().filter_map(Value::as_str) { o.user.insert(w.into()); o.user.insert(w.to_lowercase()); }
    }
    o
}
fn wants(args: &Value, lang: &str) -> bool { args["langs"].as_array().is_none_or(|l| l.iter().any(|x| x == lang)) }

pub fn call(method: &str, args: &Value) -> Result<Value, String> {
    const POISON: &str = "the spelling dictionary is in use";
    match method {
        // {lang, aff, dic}: base64 of the files, gzip-packed or plain.
        "spell.load" => {
            let (aff, dic) = (unpack(&args["aff"])?, unpack(&args["dic"])?);
            match args["lang"].as_str() {
                Some("ko") => *KO.write().map_err(|_| POISON)? = Some(korean(&aff, &dic)?),
                Some("en") => *EN.write().map_err(|_| POISON)? = Some(english(&aff, &dic)?),
                _ => return Err("unknown language".into()),
            }
            call("spell.loaded", args)
        }
        // {zip: base64} → a Korean dictionary to load and keep.
        "spell.unpack" => unpack_korean(args["zip"].as_str().unwrap_or("")),
        "spell.loaded" => Ok(json!({ "ko": KO.read().map_err(|_| POISON)?.is_some(), "en": EN.read().map_err(|_| POISON)?.is_some() })),
        "spell.unload" => {
            *KO.write().map_err(|_| POISON)? = None;
            *EN.write().map_err(|_| POISON)? = None;
            Ok(Value::Null)
        }
        // {texts, user, ignore, langs} → a list of issues for every text.
        "spell.check" => {
            let (ko, en) = (KO.read().map_err(|_| POISON)?, EN.read().map_err(|_| POISON)?);
            let c = Checker { ko: ko.as_ref().filter(|_| wants(args, "ko")), en: en.as_ref().filter(|_| wants(args, "en")), more: more_en() };
            let o = options(args);
            let out: Vec<_> = args["texts"].as_array().into_iter().flatten().map(|t| c.check(t.as_str().unwrap_or(""), &o)).collect();
            serde_json::to_value(out).map_err(|e| e.to_string())
        }
        // {texts, groups} → grammar and style alone, without the dictionaries: [[{at, len, word, kind, write}]].
        "spell.grammar" => {
            let groups: Vec<String> = args["groups"].as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_string).collect();
            let groups = if groups.is_empty() { crate::grammar::GROUPS.iter().map(|g| g.to_string()).collect() } else { groups };
            let out: Vec<Vec<Value>> = args["texts"].as_array().into_iter().flatten().map(|t| {
                let text = t.as_str().unwrap_or("");
                let c: Vec<char> = text.chars().collect();
                let unit = |i: usize| c[..i.min(c.len())].iter().map(|ch| ch.len_utf16()).sum::<usize>();
                crate::grammar::check(text, &groups, &|_| true).into_iter().map(|h| json!({ "at": unit(h.from), "len": unit(h.to) - unit(h.from), "word": c[h.from..h.to.min(c.len())].iter().collect::<String>(), "kind": h.rule, "write": h.write })).collect()
            }).collect();
            Ok(json!(out))
        }
        // {word, user} → corrections.
        "spell.suggest" => {
            let word = args["word"].as_str().unwrap_or("");
            let o = options(args);
            if word.chars().any(crate::jamo::is_hangul) {
                Ok(json!(KO.read().map_err(|_| POISON)?.as_ref().map(|k| k.suggest(word, &|w| o.knows(w), 6)).unwrap_or_default()))
            } else {
                let mut out = vec![];
                if let Some(en) = EN.read().map_err(|_| POISON)?.as_ref() {
                    let word = word.replace('’', "'");
                    en.suggest(&word, &mut out);
                    for (n, w) in crate::text::doubled(en, &word).into_iter().enumerate() { if !out.contains(&w) { out.insert(n.min(out.len()), w); } }
                }
                out.truncate(6);
                Ok(json!(out))
            }
        }
        _ => Err(format!("unknown method: {method}")),
    }
}
