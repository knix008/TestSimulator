//! Korean words: a stem of the dictionary plus the particles and endings it can take, words joined the
//! way the rules allow (numbers, helping verbs, compound nouns), and suggestions by letter edits.
//! The dictionary files keep their published form; they are read into compact sorted tables.

use crate::jamo::{self, decode, encode, is_l, is_t, is_v, L, T, V};
use std::collections::{HashMap, HashSet};

const ONLY_IN_COMPOUND: u16 = 1;
const NOUN: u16 = 2;
const FORBIDDEN: u16 = 15;

struct Suffix {
    at: u32,
    len: u8,
    flag: u16,
    strip: u16,
    cond: u16,
    /// Flags (an alias) of the endings that may still follow; 0 = none.
    next: u16,
}

#[derive(Clone)]
enum Class { Any, Of(HashSet<u8>), Not(HashSet<u8>) }

/// One element of a compound rule: a flag and how often it may occur.
type Rule = Vec<(u16, u8)>;

pub struct Korean {
    letters: Vec<u8>,
    suffixes: Vec<Suffix>,
    longest: usize,
    strips: Vec<Vec<u8>>,
    conds: Vec<Vec<Class>>,
    aliases: Vec<Vec<u16>>,
    text: Vec<u8>,
    /// (offset, length, alias) sorted by the word.
    words: Vec<(u32, u8, u16)>,
    rules: Vec<Rule>,
    replace: Vec<(Vec<u8>, Vec<u8>)>,
    /// Words of ours that the dictionary lacks: nouns.
    extra: HashSet<Vec<u8>>,
}

fn letters(s: &str) -> Vec<u8> {
    let mut v = Vec::with_capacity(s.len());
    for c in s.chars() { jamo::push(&mut v, c); }
    v
}

fn condition(s: &str) -> Vec<Class> {
    let mut out = vec![];
    if s == "." { return out; }
    let mut it = s.chars();
    while let Some(c) = it.next() {
        match c {
            '.' => out.push(Class::Any),
            '[' => {
                let mut set = String::new();
                for c in it.by_ref() { if c == ']' { break; } set.push(c); }
                match set.strip_prefix('^') {
                    Some(rest) => out.push(Class::Not(letters(rest).into_iter().collect())),
                    None => out.push(Class::Of(letters(&set).into_iter().collect())),
                }
            }
            c => for b in letters(&c.to_string()) { out.push(Class::Of([b].into())); },
        }
    }
    out
}

impl Korean {
    /// From the two dictionary files' text and a list of further nouns (one a line, # = remark).
    pub fn new(aff: &str, dic: &str, more: &str) -> Result<Korean, String> {
        let mut k = Korean { letters: vec![], suffixes: vec![], longest: 0, strips: vec![], conds: vec![], aliases: vec![vec![]], text: vec![], words: vec![], rules: vec![], replace: vec![], extra: HashSet::new() };
        let mut strips: HashMap<String, u16> = HashMap::new();
        let mut conds: HashMap<String, u16> = HashMap::new();
        let (mut first_af, mut first_rep, mut first_rule) = (true, true, true);
        for line in aff.lines() {
            let mut f = line.split_ascii_whitespace();
            match f.next() {
                Some("AF") => {
                    if std::mem::take(&mut first_af) { continue; }
                    let mut v: Vec<u16> = f.next().unwrap_or("").split(',').filter_map(|x| x.parse().ok()).collect();
                    v.sort_unstable();
                    k.aliases.push(v);
                }
                Some("REP") => {
                    if std::mem::take(&mut first_rep) { continue; }
                    if let (Some(a), Some(b)) = (f.next(), f.next()) {
                        // Our letters: '_' stands for a space.
                        k.replace.push((letters(a), letters(b)));
                    }
                }
                Some("COMPOUNDRULE") => {
                    if std::mem::take(&mut first_rule) { continue; }
                    let mut rule = vec![];
                    for part in f.next().unwrap_or("").split('(').skip(1) {
                        let (flag, after) = part.split_once(')').ok_or("compound rule")?;
                        rule.push((flag.parse().map_err(|_| "compound flag")?, after.bytes().next().unwrap_or(b'1')));
                    }
                    k.rules.push(rule);
                }
                Some("SFX") => {
                    let p: Vec<&str> = f.collect();
                    if p.len() < 4 { continue; }
                    let flag = p[0].parse().map_err(|_| "flag")?;
                    let (add, next) = p[2].split_once('/').map_or((p[2], 0), |(a, n)| (a, n.parse().unwrap_or(0)));
                    let add = if add == "0" { vec![] } else { letters(add) };
                    let strip = match strips.get(p[1]) {
                        Some(&i) => i,
                        None => { k.strips.push(if p[1] == "0" { vec![] } else { letters(p[1]) }); strips.insert(p[1].into(), k.strips.len() as u16 - 1); k.strips.len() as u16 - 1 }
                    };
                    let cond = match conds.get(p[3]) {
                        Some(&i) => i,
                        None => { k.conds.push(condition(p[3])); conds.insert(p[3].into(), k.conds.len() as u16 - 1); k.conds.len() as u16 - 1 }
                    };
                    k.longest = k.longest.max(add.len());
                    k.suffixes.push(Suffix { at: k.letters.len() as u32, len: add.len() as u8, flag, strip, cond, next });
                    k.letters.extend(add);
                }
                _ => {}
            }
        }
        let ls = std::mem::take(&mut k.letters);
        k.suffixes.sort_by(|a, b| ls[a.at as usize..][..a.len as usize].cmp(&ls[b.at as usize..][..b.len as usize]));
        k.letters = ls;
        for line in dic.lines().skip(1) {
            let line = line.trim_end();
            let (w, alias) = line.split_once('/').map_or((line, 0), |(w, a)| (w, a.parse::<u16>().unwrap_or(0)));
            if w.is_empty() || alias as usize >= k.aliases.len() { continue; }
            let b = letters(w);
            k.words.push((k.text.len() as u32, b.len() as u8, alias));
            k.text.extend(b);
        }
        let text = std::mem::take(&mut k.text);
        k.words.sort_by(|a, b| text[a.0 as usize..][..a.1 as usize].cmp(&text[b.0 as usize..][..b.1 as usize]));
        k.text = text;
        if k.words.is_empty() || k.suffixes.is_empty() { return Err("not a dictionary".into()); }
        k.extra = more.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with('#')).flat_map(|l| l.split_whitespace()).filter_map(encode).collect();
        Ok(k)
    }

    fn word_at(&self, i: usize) -> &[u8] { let w = self.words[i]; &self.text[w.0 as usize..][..w.1 as usize] }

    /// The flag lists of a dictionary word (it may be there more than once).
    fn entries(&self, w: &[u8]) -> impl Iterator<Item = &Vec<u16>> {
        let from = self.words.partition_point(|e| &self.text[e.0 as usize..][..e.1 as usize] < w);
        let w = w.to_vec();
        (from..self.words.len()).take_while(move |&i| self.word_at(i) == w).map(|i| &self.aliases[self.words[i].2 as usize])
    }

    fn endings(&self, add: &[u8]) -> &[Suffix] {
        let key = |s: &Suffix| &self.letters[s.at as usize..][..s.len as usize];
        let from = self.suffixes.partition_point(|s| key(s) < add);
        let n = self.suffixes[from..].partition_point(|s| key(s) == add);
        &self.suffixes[from..from + n]
    }

    fn fits(&self, stem: &[u8], cond: u16) -> bool {
        let c = &self.conds[cond as usize];
        stem.len() >= c.len() && c.iter().zip(&stem[stem.len() - c.len()..]).all(|(c, b)| match c { Class::Any => true, Class::Of(s) => s.contains(b), Class::Not(s) => !s.contains(b) })
    }

    /// Is `word` a dictionary word with or without endings, whose stem has the flag `needs` (0 = any)?
    /// `then` is a flag that must be allowed to follow (the ending of an ending).
    fn word(&self, word: &[u8], needs: u16, in_compound: bool) -> bool {
        for e in self.entries(word) {
            if e.contains(&FORBIDDEN) { return false; }
            if (in_compound || !e.contains(&ONLY_IN_COMPOUND)) && (needs == 0 || e.contains(&needs)) { return true; }
        }
        self.inflected(word, &|e| (in_compound || !e.contains(&ONLY_IN_COMPOUND)) && (needs == 0 || e.contains(&needs)))
    }

    fn inflected(&self, word: &[u8], ok: &dyn Fn(&Vec<u16>) -> bool) -> bool {
        let mut stem = Vec::with_capacity(word.len() + 4);
        for cut in word.len().saturating_sub(self.longest)..=word.len() {
            if cut == 0 { continue; }
            for s in self.endings(&word[cut..]) {
                stem.clear();
                stem.extend_from_slice(&word[..cut]);
                stem.extend_from_slice(&self.strips[s.strip as usize]);
                if !self.fits(&stem, s.cond) { continue; }
                if self.entries(&stem).any(|e| !e.contains(&FORBIDDEN) && e.binary_search(&s.flag).is_ok() && ok(e)) { return true; }
                // An ending on an ending.
                let whole = stem.clone();
                for cut in whole.len().saturating_sub(self.longest)..whole.len() {
                    if cut == 0 { continue; }
                    for first in self.endings(&whole[cut..]) {
                        if first.next == 0 || !self.aliases[first.next as usize].contains(&s.flag) { continue; }
                        let mut base = whole[..cut].to_vec();
                        base.extend_from_slice(&self.strips[first.strip as usize]);
                        if self.fits(&base, first.cond) && self.entries(&base).any(|e| !e.contains(&FORBIDDEN) && e.binary_search(&first.flag).is_ok() && ok(e)) { return true; }
                    }
                }
            }
        }
        false
    }

    /// Does the word keep to one of the dictionary's rules for joined words?
    fn joined(&self, word: &[u8]) -> bool {
        self.rules.iter().any(|r| self.rule_from(word, r, 0, 0))
    }
    fn rule_from(&self, rest: &[u8], rule: &[(u16, u8)], at: usize, parts: usize) -> bool {
        if rest.is_empty() { return parts > 1 && rule[at..].iter().all(|r| r.1 != b'1'); }
        let Some(&(flag, many)) = rule.get(at) else { return false };
        for end in syllable_ends(rest) {
            let part = &rest[..end];
            let hit = self.entries(part).any(|e| e.contains(&flag)) || (end == rest.len() && parts > 0 && self.word(part, flag, true));
            if hit {
                let next = if many == b'*' { at } else { at + 1 };
                if self.rule_from(&rest[end..], rule, next, parts + 1) || (many == b'*' && self.rule_from(&rest[end..], rule, at + 1, parts + 1)) { return true; }
            }
        }
        many != b'1' && self.rule_from(rest, rule, at + 1, parts)
    }

    fn is_noun(&self, w: &[u8]) -> bool { self.extra.contains(w) || self.entries(w).any(|e| e.contains(&NOUN) && !e.contains(&ONLY_IN_COMPOUND)) }

    /// A noun of the extra words (or the user's) with particles, or made into a verb (…하다, …되다).
    fn extra_word(&self, word: &[u8], user: &dyn Fn(&[u8]) -> bool) -> bool {
        syllable_ends(word).any(|end| (self.extra.contains(&word[..end]) || user(&word[..end])) && (end == word.len() || self.follows_noun(&word[..end], &word[end..], true)))
    }

    /// May `tail` follow a noun that ends like `noun`? Particles and 이다; with `verb` also 하다, 되다 and the like.
    pub fn follows_noun(&self, noun: &[u8], tail: &[u8], verb: bool) -> bool {
        // Two ordinary nouns stand for every noun: one that ends in a vowel, one in a consonant (ㄹ apart).
        let model = match noun.last() {
            Some(&b) if is_t(b) && b == T + 7 => "교실",
            Some(&b) if is_t(b) => "학생",
            Some(b'0' | b'1' | b'3' | b'6' | b'7' | b'8' | b'l' | b'm' | b'n' | b'r') => "학생",
            _ => "학교",
        };
        let test = |model: &str| { let mut w = letters(model); w.extend_from_slice(tail); self.inflected(&w, &|e| e.contains(&NOUN)) };
        test(model) || (noun.last().is_some_and(|b| b.is_ascii()) && (test("학교") || test("학생") || test("교실")))
            || TAILS.iter().any(|t| self.plain(tail, t)) || (verb && ["하다", "되다", "시키다", "당하다"].iter().any(|v| self.plain_stem(tail, v)))
    }
    fn plain(&self, tail: &[u8], lead: &str) -> bool {
        let l = letters(lead);
        tail.strip_prefix(&l[..]).is_some_and(|t| {
            t.is_empty() || { let mut w = letters(match l.last() { Some(&b) if b == T + 7 => "교실", Some(&b) if is_t(b) => "학생", _ => "학교" }); w.extend_from_slice(t); self.inflected(&w, &|e| e.contains(&NOUN)) }
        })
    }
    /// Is `tail` a form of the verb `stem`? (Forms of a verb that also stands alone in the dictionary.)
    fn plain_stem(&self, tail: &[u8], stem: &str) -> bool {
        let want = letters(stem);
        if tail == want { return true; }
        // The same first consonant (하다: 해, 했, 한 …; 되다: 돼, 된 …).
        if tail.first() != want.first() || stem.chars().count() == 3 && !tail.starts_with(&want[..2]) { return false; }
        let mut w = letters("선택"); // 선택하다, 선택되다 … are in the dictionary, with every ending.
        w.extend_from_slice(tail);
        // The stem of the analysis has to be that very word: forms are stored apart from it (선택해, 선택한).
        self.entries(&w).any(|e| !e.contains(&NOUN)) || self.inflected(&w, &|e| !e.contains(&NOUN))
    }

    /// Is this word (Hangul, with or without digits and Latin letters) spelled right?
    pub fn check(&self, word: &str, user: &dyn Fn(&str) -> bool) -> bool {
        let Some(b) = encode(word) else { return true };
        self.check_letters(&b, &|w| decode(w).is_some_and(|w| user(&w)))
    }

    pub fn check_letters(&self, b: &[u8], user: &dyn Fn(&[u8]) -> bool) -> bool {
        if self.entries(b).any(|e| e.contains(&FORBIDDEN)) { return user(b); }
        self.word(b, 0, false) || self.joined(b) || self.extra_word(b, user) || self.compound(b, user) || self.drawn_out(b)
    }

    /// A noun with one of TAILS (항목별로, 하나씩, 입력값을), and endings that take one more particle
    /// (한다고들, 위해서라면).
    fn drawn_out(&self, b: &[u8]) -> bool {
        let ends: Vec<usize> = syllable_ends(b).collect();
        for (n, &end) in ends.iter().enumerate().take(ends.len() - 1) {
            let (noun, tail) = b.split_at(end);
            let counter = self.entries(noun).any(|e| e.contains(&13) || e.contains(&28) || e.contains(&29));
            if n == 0 && self.is_noun(noun) && self.plain(tail, "씩") { return true; }
            if (n >= 1 && self.is_noun(noun) || counter) && TAILS.iter().any(|t| (n >= 1 || *t == "씩" || *t == "째" || *t == "당" || *t == "짜리") && self.plain(tail, t)) { return true; }
        }
        // 붙여넣다, 끼워넣다: written together as a term.
        if ["붙여", "끼워", "집어", "밀어"].iter().any(|h| b.strip_prefix(&letters(h)[..]).is_some_and(|r| r.starts_with(&letters("넣")) && self.word(r, 0, false))) { return true; }
        // 켜지다, like 꺼지다.
        if b.strip_prefix(&letters("켜")[..]).is_some_and(|r| r.first() == Some(&(L + 12)) && self.word(&[&letters("꺼")[..], r].concat(), 0, false)) { return true; }
        // Particles one after the other: 위에서부터, 앞에서부터.
        if let Some(head) = b.windows(6).position(|w| w == &letters("서부터")[..6]).map(|i| &b[..i + 2]) { if self.word(head, NOUN, false) { return true; } }
        // Two particles: 안에서의, 사람마다의, 곳으로나.
        if ["의", "나"].iter().any(|t| b.strip_suffix(&letters(t)[..]).is_some_and(|head| ["서", "마다", "로", "부터", "까지"].iter().any(|e| head.ends_with(&letters(e))) && self.word(head, 0, false))) { return true; }
        ["들", "라면"].iter().any(|t| b.strip_suffix(&letters(t)[..]).is_some_and(|head| ["고", "서"].iter().any(|e| head.ends_with(&letters(e))) && head.len() > 4 && self.word(head, 0, false)))
    }

    /// Nouns written together (문서편집기, 화면설정을): allowed by the rules of spacing. Every part is a
    /// known noun of two syllables or more; the last may carry particles or 하다.
    fn compound(&self, b: &[u8], user: &dyn Fn(&[u8]) -> bool) -> bool {
        let ends: Vec<usize> = syllable_ends(b).collect();
        if ends.len() < 4 || !b.iter().all(|&c| c >= L) { return false; }
        ends.iter().enumerate().skip(1).take(ends.len() - 3).any(|(n, &end)| {
            let (head, rest) = b.split_at(end);
            let _ = n;
            let left = ends.iter().filter(|&&e| e > end).count();
            left >= 2 && (self.is_noun(head) || user(head)) && {
                let mut inner = syllable_ends(rest);
                inner.next(); // one syllable is no part of its own
                inner.any(|e| { let (noun, tail) = rest.split_at(e); (self.is_noun(noun) || user(noun)) && (tail.is_empty() || self.follows_noun(noun, tail, true)) })
                    || self.compound(rest, user)
            }
        })
    }

    /// Corrections, the likeliest first.
    pub fn suggest(&self, word: &str, user: &dyn Fn(&str) -> bool, most: usize) -> Vec<String> {
        let Some(b) = encode(word) else { return vec![] };
        let by_letters = |w: &[u8]| decode(w).is_some_and(|w| user(&w));
        let good = |w: &[u8]| self.check_letters(w, &by_letters);
        let mut found: Vec<(u32, String)> = vec![];
        let mut seen: HashSet<Vec<u8>> = HashSet::new();
        let mut offer = |w: Vec<u8>, cost: u32, found: &mut Vec<(u32, String)>| {
            if w == b || seen.contains(&w) { return; }
            let Some(text) = decode(&w) else { return };
            if good(&w) { found.push((cost, text)); }
            seen.insert(w);
        };
        // The dictionary's own table of usual mistakes.
        for (from, to) in &self.replace {
            for at in 0..b.len().saturating_sub(from.len() - 1) {
                if &b[at..at + from.len()] != &from[..] || to.contains(&b'_') { continue; }
                offer([&b[..at], to, &b[at + from.len()..]].concat(), 2, &mut found);
            }
        }
        // The particle's other form: 책를 → 책을, 나무과 → 나무와.
        for (x, y) in [("은", "는"), ("을", "를"), ("이", "가"), ("과", "와"), ("으로", "로"), ("이나", "나"), ("이란", "란"), ("이라", "라"), ("이랑", "랑"), ("아", "야")] {
            let (x, y) = (letters(x), letters(y));
            for (from, to) in [(&x, &y), (&y, &x)] { if let Some(head) = b.strip_suffix(&from[..]) { if head.len() > 1 && self.word(head, NOUN, false) { offer([head, to].concat(), 1, &mut found); } } }
        }
        // One letter that sounds or is typed alike; then two of them.
        let mut alike: Vec<(usize, usize, u8, u32)> = vec![]; // at, letters replaced, the new one, cost
        for (at, &c) in b.iter().enumerate() {
            for &(n, cost) in similar(c) { alike.push((at, 1, n, cost)); }
            if is_v(c) && !b.get(at + 1).is_some_and(|&n| is_t(n)) { for t in [3u8, 7, 18, 19, 16, 26, 0] { alike.push((at + 1, 0, T + t, 5)); } }
            if is_t(c) { alike.push((at, 1, 0, 5)); }
        }
        let apply = |w: &[u8], e: &(usize, usize, u8, u32)| -> Vec<u8> {
            let mut v = w[..e.0].to_vec();
            if e.2 > 0 { v.push(e.2); }
            v.extend_from_slice(&w[e.0 + e.1..]);
            v
        };
        for e in &alike { offer(apply(&b, e), e.3, &mut found); }
        if b.len() <= 30 {
            for (i, x) in alike.iter().enumerate() {
                for y in &alike[..i] {
                    if y.0 + y.1 > x.0 || x.3 + y.3 > 9 { continue; }
                    offer(apply(&apply(&b, x), y), x.3 + y.3 + 1, &mut found);
                }
            }
        }
        // Any one letter: put in another, left out, put in, two in the wrong order, a whole syllable left out.
        for at in 0..b.len() {
            let range = if is_l(b[at]) { L..V } else if is_v(b[at]) { V..T } else if is_t(b[at]) { T..T + 27 } else { continue };
            for n in range.clone() { if n != b[at] { offer(apply(&b, &(at, 1, n, 0)), 9, &mut found); } }
            if is_v(b[at]) && !b.get(at + 1).is_some_and(|&n| is_t(n)) { for t in T..T + 27 { offer(apply(&b, &(at + 1, 0, t, 0)), 9, &mut found); } }
            if let Some(&n) = b.get(at + 1) { if is_l(b[at]) && is_l(n) || is_t(b[at]) && is_l(n) { let mut w = b.clone(); w.swap(at, at + 1); offer(w, 9, &mut found); } }
        }
        let ends: Vec<usize> = std::iter::once(0).chain(syllable_ends(&b)).collect();
        if ends.len() > 3 {
            for p in ends.windows(2) { offer([&b[..p[0]], &b[p[1]..]].concat(), 10, &mut found); }
            for p in ends.windows(3) { offer([&b[..p[0]], &b[p[1]..p[2]], &b[p[0]..p[1]], &b[p[2]..]].concat(), 9, &mut found); }
        }
        // A space left out.
        for &end in &ends[1..ends.len() - 1] {
            let (x, y) = b.split_at(end);
            if self.word(x, 0, false) && good(y) {
                let single = (end == ends[1]) as u32 + (y.len() - syllable_ends(y).last().unwrap_or(0) == 0 && syllable_ends(y).count() == 1) as u32;
                // 할 수, 한 것, 갈 때: a modifier and the noun that leans on it.
                let leaning = LEANING.iter().any(|l| y.starts_with(&letters(l))) && x.last().is_some_and(|&t| t == T + 3 || t == T + 7);
                if let (Some(x), Some(y)) = (decode(x), decode(y)) { found.push((if leaning { 3 } else { 7 + single * 3 }, format!("{x} {y}"))); }
            }
        }
        // Corrections that keep the first syllable first, then the cheapest.
        let first = b.first().copied();
        found.sort_by_key(|(cost, text)| (cost * 2 + (encode(text).and_then(|t| t.first().copied()) != first) as u32 * 3, text.chars().count().abs_diff(word.chars().count())));
        let cut = found.first().map_or(0, |f| f.0 + 7);
        let mut out: Vec<String> = vec![];
        for (cost, text) in found { if cost <= cut && !out.contains(&text) { out.push(text); if out.len() == most { break; } } }
        out
    }

    pub fn bytes(&self) -> usize {
        self.letters.len() + self.text.len() + self.suffixes.len() * std::mem::size_of::<Suffix>() + self.words.len() * 8
    }
}

/// Nouns that cannot stand alone: the word before them is written apart.
pub const LEANING: [&str; 12] = ["수", "것", "거", "때", "뿐", "만큼", "대로", "적", "줄", "듯", "터", "채"];

/// What turns a noun into another one and is written with it.
const TAILS: [&str; 46] = [
    "들", "씩", "별", "용", "형", "식", "끼리", "째", "쯤", "당", "간", "내", "상", "측", "값", "법", "량", "선", "창", "줄", "칸", "판", "표", "란", "점", "율", "률", "수", "자",
    "기", "적", "성", "화", "력", "권", "비", "실", "급", "중", "후", "전", "시", "외", "님", "씨", "짜리",
];

/// Where each syllable (or other letter) of the word ends.
pub fn syllable_ends(b: &[u8]) -> impl Iterator<Item = usize> + '_ {
    (1..=b.len()).filter(move |&i| i == b.len() || !(is_v(b[i]) || is_t(b[i])))
}

/// Letters that are mixed up, with a cost: 3 = sound the same, 4 = near in sound or on the keyboard.
fn similar(c: u8) -> &'static [(u8, u32)] {
    const fn v(i: u8) -> u8 { V + i }
    const fn l(i: u8) -> u8 { L + i }
    const fn t(i: u8) -> u8 { T + i }
    macro_rules! s { ($($x:expr, $c:expr);*) => { &[$(($x, $c)),*] }; }
    // Medials: ㅏ0 ㅐ1 ㅑ2 ㅒ3 ㅓ4 ㅔ5 ㅕ6 ㅖ7 ㅗ8 ㅘ9 ㅙ10 ㅚ11 ㅛ12 ㅜ13 ㅝ14 ㅞ15 ㅟ16 ㅠ17 ㅡ18 ㅢ19 ㅣ20
    const VOWELS: [&[(u8, u32)]; 21] = [
        s![v(2), 4; v(4), 4; v(1), 5; v(9), 5], s![v(5), 3; v(3), 4; v(7), 5; v(0), 5], s![v(0), 4; v(6), 5], s![v(7), 3; v(1), 4; v(5), 4],
        s![v(6), 4; v(0), 4; v(8), 4; v(5), 5; v(18), 5], s![v(1), 3; v(7), 3; v(20), 5; v(4), 5], s![v(4), 4; v(7), 5; v(2), 5], s![v(5), 3; v(3), 3; v(1), 4],
        s![v(13), 4; v(12), 4; v(4), 4; v(9), 5], s![v(8), 5; v(0), 4; v(14), 5], s![v(15), 3; v(11), 3; v(1), 5; v(5), 5], s![v(10), 3; v(15), 3; v(16), 4; v(5), 4; v(1), 4; v(8), 5],
        s![v(8), 4; v(17), 5], s![v(8), 4; v(18), 4; v(17), 4; v(14), 5], s![v(4), 4; v(9), 5; v(13), 5], s![v(10), 3; v(11), 3; v(5), 4],
        s![v(11), 4; v(20), 4; v(19), 4; v(13), 5], s![v(13), 4; v(12), 5], s![v(13), 4; v(19), 4; v(20), 4; v(4), 5], s![v(20), 3; v(18), 3; v(5), 4], s![v(19), 3; v(18), 4; v(16), 4; v(5), 5],
    ];
    // Initials: ㄱ0 ㄲ1 ㄴ2 ㄷ3 ㄸ4 ㄹ5 ㅁ6 ㅂ7 ㅃ8 ㅅ9 ㅆ10 ㅇ11 ㅈ12 ㅉ13 ㅊ14 ㅋ15 ㅌ16 ㅍ17 ㅎ18
    const INITIALS: [&[(u8, u32)]; 19] = [
        s![l(1), 3; l(15), 4], s![l(0), 3; l(15), 4], s![l(5), 4], s![l(4), 3; l(16), 4; l(12), 4], s![l(3), 3; l(16), 4], s![l(2), 4],
        s![l(7), 5], s![l(8), 3; l(17), 4], s![l(7), 3; l(17), 4], s![l(10), 3], s![l(9), 3], s![l(18), 4],
        s![l(13), 3; l(14), 4; l(3), 4], s![l(12), 3; l(14), 4], s![l(12), 4; l(13), 4; l(16), 5], s![l(0), 4; l(1), 4], s![l(3), 4; l(4), 4; l(14), 5], s![l(7), 4; l(8), 4], s![l(11), 4],
    ];
    // Finals: ㄱ0 ㄲ1 ㄳ2 ㄴ3 ㄵ4 ㄶ5 ㄷ6 ㄹ7 ㄺ8 ㄻ9 ㄼ10 ㄽ11 ㄾ12 ㄿ13 ㅀ14 ㅁ15 ㅂ16 ㅄ17 ㅅ18 ㅆ19 ㅇ20 ㅈ21 ㅊ22 ㅋ23 ㅌ24 ㅍ25 ㅎ26
    const FINALS: [&[(u8, u32)]; 27] = [
        s![t(1), 3; t(23), 3; t(8), 3; t(2), 3; t(20), 5], s![t(0), 3; t(23), 4], s![t(0), 3], s![t(5), 3; t(4), 3; t(20), 5; t(15), 5], s![t(3), 3; t(5), 4], s![t(3), 3; t(26), 4; t(14), 4],
        s![t(18), 3; t(24), 3; t(21), 4; t(22), 4; t(19), 4], s![t(14), 3; t(10), 3; t(8), 4; t(3), 5; t(12), 4], s![t(0), 3; t(7), 4], s![t(15), 3; t(7), 4], s![t(7), 3; t(16), 4; t(13), 4], s![t(7), 3], s![t(7), 3; t(14), 4], s![t(10), 3; t(25), 4],
        s![t(7), 3; t(5), 4], s![t(9), 3; t(16), 4; t(3), 5], s![t(25), 3; t(17), 3; t(10), 4; t(15), 4], s![t(16), 3], s![t(19), 3; t(6), 3; t(21), 3; t(22), 3; t(24), 3; t(26), 4], s![t(18), 3; t(6), 4; t(26), 4], s![t(3), 5; t(0), 5],
        s![t(18), 3; t(22), 3; t(24), 3; t(6), 4], s![t(18), 3; t(21), 3; t(24), 3; t(6), 4], s![t(0), 3; t(1), 4], s![t(18), 3; t(6), 3; t(22), 3; t(21), 4], s![t(16), 3; t(17), 4], s![t(18), 4; t(5), 4; t(19), 4],
    ];
    if is_v(c) { VOWELS[(c - V) as usize] } else if is_l(c) { INITIALS[(c - L) as usize] } else if is_t(c) { FINALS[(c - T) as usize] } else { &[] }
}
