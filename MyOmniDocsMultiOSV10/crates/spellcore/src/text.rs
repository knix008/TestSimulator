//! Finds the words of a text and what is wrong with them.

use crate::jamo::is_hangul;
use crate::ko::Korean;
use crate::rules;
use serde::Serialize;
use std::collections::HashSet;

#[derive(Serialize, Debug, Clone)]
pub struct Issue {
    /// Place in the text, counted in UTF-16 units (as the page counts).
    pub at: usize,
    pub len: usize,
    pub word: String,
    /// "word": not in the dictionary; otherwise the rule that was broken.
    pub kind: String,
    /// What to write, for a broken rule. For unknown words `spell.suggest` finds it.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub write: Vec<String>,
}

#[derive(Default)]
pub struct Options {
    /// Words of the user (as typed, and in small letters).
    pub user: HashSet<String>,
    /// Words in capitals are not checked.
    pub skip_upper: bool,
    /// The groups of grammar and style rules that run (grammar.rs GROUPS); none: spelling only.
    pub grammar: Vec<String>,
}
impl Options {
    pub fn knows(&self, w: &str) -> bool { self.user.contains(w) || self.user.contains(&w.to_lowercase()) }
}

pub struct Checker<'a> { pub ko: Option<&'a Korean>, pub en: Option<&'a spellbook::Dictionary>, pub more: &'a HashSet<String> }

struct Word { from: usize, to: usize, hangul: bool }

fn is_letter(c: char) -> bool { c.is_alphabetic() || ('\u{300}'..='\u{36f}').contains(&c) }

impl Checker<'_> {
    pub fn check(&self, text: &str, options: &Options) -> Vec<Issue> {
        let c: Vec<char> = text.chars().collect();
        let mut words: Vec<Word> = vec![];
        let mut i = 0;
        while i < c.len() {
            if c[i].is_whitespace() { i += 1; continue; }
            let mut end = i;
            while end < c.len() && !c[end].is_whitespace() { end += 1; }
            if !is_address(&c[i..end]) { split(&c, i, end, &mut words); }
            i = end;
        }
        let str_of = |w: &Word| c[w.from..w.to].iter().collect::<String>();
        let known = |w: &str| options.knows(w) || self.ko.is_none_or(|ko| ko.check(w, &|w| options.knows(w)));
        // Neighbours count only when a single space stands between.
        let touching = |a: &Word, b: &Word| b.from == a.to + 1 && c[a.to] == ' ';
        let mut hits: Vec<(usize, usize, String, Vec<String>)> = vec![];
        let mut done = 0;
        for (n, w) in words.iter().enumerate() {
            if w.from < done { continue; }
            let s = str_of(w);
            let before = n.checked_sub(1).map(|p| &words[p]).filter(|p| touching(p, w) && p.hangul == w.hangul).map(str_of);
            let after = words.get(n + 1).filter(|a| touching(w, a) && a.hangul == w.hangul).map(str_of);
            let hit = if w.hangul {
                let Some(ko) = self.ko else { continue };
                if options.knows(&s) { continue; }
                // After a Latin word, a number or a bracket: the particle alone (PDF로, 3개를, “표”의).
                let glued = w.from > 0 && !c[w.from - 1].is_whitespace();
                if glued && !is_hangul(c[w.from - 1]) && self.after_other(ko, c[w.from - 1], &s, &known) { continue; }
                match rules::korean(&s, before.as_deref(), after.as_deref(), &known) {
                    Some(h) => Some((h.rule, h.from, h.to, h.write)),
                    None if known(&s) => None,
                    None => Some(("word", 0, w.to - w.from, vec![])),
                }
            } else {
                let Some(en) = self.en else { continue };
                if let Some(h) = rules::english(&s, after.as_deref()) { Some((h.rule, h.from, h.to, h.write)) }
                else if self.english_ok(en, &s, options) { None }
                else { Some(("word", 0, w.to - w.from, vec![])) }
            };
            if let Some((rule, from, to, write)) = hit {
                let from = (w.from as isize + from) as usize;
                let to = w.from + to;
                done = to;
                hits.push((from, to, rule.into(), write));
            }
        }
        // Grammar and style over the whole text: where spelling found nothing, or a better reason for an unknown word.
        if !options.grammar.is_empty() {
            let knows_ko = |w: &str| options.knows(w) || self.ko.is_none_or(|ko| ko.check(w, &|w| options.knows(w)));
            for g in crate::grammar::check(text, &options.grammar, &knows_ko) {
                let over: Vec<usize> = hits.iter().enumerate().filter(|(_, h)| h.0 < g.to && g.from < h.1).map(|(i, _)| i).collect();
                if over.is_empty() {
                    hits.push((g.from, g.to, g.rule.into(), g.write));
                } else if g.rule == "g.particle" && over.len() == 1 && hits[over[0]].2 == "word" && (hits[over[0]].0, hits[over[0]].1) == (g.from, g.to) {
                    hits[over[0]] = (g.from, g.to, g.rule.into(), g.write);
                }
            }
            hits.sort_by_key(|h| h.0);
        }
        // Characters → UTF-16 units.
        let mut units = Vec::with_capacity(c.len() + 1);
        let mut u = 0;
        for ch in &c { units.push(u); u += ch.len_utf16(); }
        units.push(u);
        hits.into_iter().map(|(from, to, kind, write)| Issue { at: units[from], len: units[to.min(c.len())] - units[from], word: c[from..to.min(c.len())].iter().collect(), kind, write }).collect()
    }

    fn after_other(&self, ko: &Korean, last: char, s: &str, known: &dyn Fn(&str) -> bool) -> bool {
        let Some(tail) = crate::jamo::encode(s) else { return true };
        let noun = if last.is_ascii_alphanumeric() { vec![last.to_ascii_lowercase() as u8] } else { b"x".to_vec() };
        // 3개를, 10월에는 or a whole word after a bracket: the word itself.
        ko.follows_noun(&noun, &tail, true) || known(s)
    }

    fn english_ok(&self, en: &spellbook::Dictionary, w: &str, options: &Options) -> bool {
        let n = w.chars().count();
        if n < 2 || options.knows(w) { return true; }
        let w = w.replace('’', "'");
        let upper = w.chars().all(|c| !c.is_lowercase());
        if upper && options.skip_upper { return true; }
        // camelCase and the like: names of programs.
        if !upper && w.chars().skip(1).any(char::is_uppercase) { return true; }
        let plain = w.strip_suffix("'s").unwrap_or(&w);
        // Other alphabets are not English.
        if !w.chars().all(|c| c == '\'' || (c as u32) < 0x250) { return true; }
        options.knows(plain) || self.more.contains(&plain.to_lowercase()) || en.check(&w) || en.check(plain) || american(plain).is_some_and(|a| en.check(&a) || a.strip_suffix('s').is_some_and(|a| en.check(a)))
    }
}

/// The American spelling of a British one (colour → color, centre → center, organised → organized).
fn american(w: &str) -> Option<String> {
    for stem in ["col", "fav", "neighb", "behavi", "hon", "lab", "hum", "rum", "harb", "arm", "flav", "vap", "sav", "endeav", "parl", "cand", "clam", "od", "rig", "splend", "val", "vig", "tum"] {
        let l = w.to_lowercase();
        if let Some(at) = l.find(&format!("{stem}our")).filter(|at| !["ous", "ati", "ist"].iter().any(|t| l[at + stem.len() + 3..].starts_with(t))) { return Some(format!("{}{}", &w[..at + stem.len() + 1], &w[at + stem.len() + 2..])); }
    }
    for (b, a) in [("centre", "center"), ("theatre", "theater"), ("metre", "meter"), ("litre", "liter"), ("fibre", "fiber"), ("calibre", "caliber"), ("lustre", "luster"), ("licence", "license"), ("defence", "defense"), ("offence", "offense"), ("programme", "program"), ("catalogue", "catalog"), ("dialogue", "dialog"), ("analyse", "analyze"), ("analysing", "analyzing"), ("travell", "travel"), ("cancell", "cancel"), ("modell", "model"), ("labell", "label"), ("fulfil", "fulfill"), ("enrol", "enroll"), ("judgement", "judgment"), ("ageing", "aging"), ("cheque", "check"), ("grey", "gray"), ("tyre", "tire"), ("plough", "plow"), ("sceptic", "skeptic"), ("isation", "ization"), ("ising", "izing"), ("ised", "ized"), ("ises", "izes"), ("ise", "ize"), ("iser", "izer")] {
        let l = w.to_lowercase();
        if let Some(at) = l.rfind(b) { if b.starts_with("is") && at + b.len() != l.len() { continue; } let v = format!("{}{a}{}", &w[..at], &w[at + b.len()..]); return Some(v); }
    }
    None
}

/// Two letters doubled wrongly (dissapear, accomodate): words a dictionary's own search misses.
pub fn doubled(en: &spellbook::Dictionary, w: &str) -> Vec<String> {
    let c: Vec<char> = w.chars().collect();
    let mut once: Vec<Vec<char>> = vec![];
    let step = |c: &[char]| -> Vec<Vec<char>> {
        (0..c.len()).map(|i| { let mut v = c.to_vec(); if i + 1 < c.len() && c[i] == c[i + 1] { v.remove(i); } else { v.insert(i, c[i]); } v }).collect()
    };
    once.extend(step(&c));
    let mut out: Vec<String> = vec![];
    let twice: Vec<Vec<char>> = once.iter().flat_map(|v| step(v)).collect();
    for v in once.into_iter().chain(twice) { let s: String = v.into_iter().collect(); if s != w && !out.contains(&s) && en.check(&s) { out.push(s); } }
    out
}

/// Addresses, file names, paths, code: not prose.
fn is_address(s: &[char]) -> bool {
    let t: String = s.iter().collect();
    if t.contains("://") || t.contains('\\') || t.contains('_') || t.starts_with("www.") { return true; }
    if t.contains('@') && !t.ends_with('@') { return true; }
    // a/b/c and ~/x, but not and/or.
    if t.matches('/').count() > 1 && t.is_ascii() { return true; }
    // name.ext and 1.2.x — letters on both sides of a dot.
    let c: Vec<char> = t.chars().collect();
    c.windows(3).any(|w| w[1] == '.' && w[0].is_ascii_alphanumeric() && w[2].is_ascii_lowercase())
}

fn split(c: &[char], from: usize, to: usize, out: &mut Vec<Word>) {
    let mut i = from;
    while i < to {
        if !is_letter(c[i]) { i += 1; continue; }
        let hangul = is_hangul(c[i]);
        let start = i;
        while i < to && (is_letter(c[i]) && is_hangul(c[i]) == hangul || !hangul && matches!(c[i], '\'' | '’') && i + 1 < to && is_letter(c[i + 1]) && !is_hangul(c[i + 1])) { i += 1; }
        // Digits next to Latin letters make a name (x86, H2O), not a word. Lone jamo (ㅋㅋ) and other scripts neither.
        let digit = |k: Option<&char>| k.is_some_and(char::is_ascii_digit);
        let odd = !hangul && (digit(c.get(i)) || start > 0 && digit(c.get(start - 1)));
        let script = hangul || c[start..i].iter().all(|&k| (k as u32) < 0x250 || k == '’' || ('\u{300}'..='\u{36f}').contains(&k));
        if !odd && script { out.push(Word { from: start, to: i, hangul }); }
    }
}
