//! Grammar and style, by rules over whole sentences: what a dictionary of words cannot see. The rules
//! come in groups the user turns on and off (Settings → Typing):
//!
//! - `grammar`: a/an, subject and verb (he go, they is), the same word twice, missing apostrophes
//!   (dont, isnt), "i" for "I";
//! - `confused`: words often mixed up (its/it's, their/there, your/you're, then/than, loose/lose …);
//! - `punct`: spaces before punctuation, none after it, two spaces, doubled marks, sentences that begin
//!   in small letters;
//! - `style`: the passive voice, wordy phrases, very long sentences (only pointed at, no fix);
//! - `korean`: particles written apart from their word (학교 에서), particles that do not fit the last
//!   syllable (학교을, 책를; with the dictionary), and the same spacing rules.
//!
//! Every hit has a kind `g.<rule>` (the page explains it: `spelling.why.g.<rule>`), a place in characters
//! and what to write (empty: the user decides).

use crate::jamo::{final_of, is_hangul};

pub const GROUPS: [&str; 5] = ["grammar", "confused", "punct", "style", "korean"];

#[derive(Debug, Clone, PartialEq)]
pub struct Hit {
    pub rule: &'static str,
    /// Characters, end not included.
    pub from: usize,
    pub to: usize,
    pub write: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum K {
    Word,
    Num,
    Space,
    Punct,
}

#[derive(Debug, Clone)]
struct Tok {
    from: usize,
    to: usize,
    kind: K,
    text: String,
    lower: String,
    hangul: bool,
}

fn tokens(c: &[char]) -> Vec<Tok> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < c.len() {
        let start = i;
        let ch = c[i];
        let kind = if ch.is_whitespace() {
            while i < c.len() && c[i].is_whitespace() {
                i += 1;
            }
            K::Space
        } else if ch.is_alphabetic() {
            let hangul = is_hangul(ch);
            // (Apostrophes inside English words belong to them: don't, it's.)
            while i < c.len() && (c[i].is_alphabetic() && is_hangul(c[i]) == hangul || !hangul && matches!(c[i], '\'' | '’') && c.get(i + 1).is_some_and(|n| n.is_alphabetic() && !is_hangul(*n))) {
                i += 1;
            }
            K::Word
        } else if ch.is_ascii_digit() {
            while i < c.len() && (c[i].is_ascii_digit() || matches!(c[i], '.' | ',') && c.get(i + 1).is_some_and(char::is_ascii_digit)) {
                i += 1;
            }
            K::Num
        } else {
            i += 1;
            K::Punct
        };
        let text: String = c[start..i].iter().collect();
        out.push(Tok { from: start, to: i, kind, lower: text.to_lowercase().replace('’', "'"), hangul: is_hangul(ch), text });
    }
    out
}

/// The same capitals as `like` (the first letter, or all of them).
fn cased(like: &str, word: &str) -> String {
    let mut l = like.chars();
    let first = l.next().is_some_and(char::is_uppercase);
    let all = first && like.chars().count() > 1 && like.chars().all(|c| !c.is_lowercase());
    if all {
        return word.to_uppercase();
    }
    if first {
        let mut w = word.chars();
        return w.next().map(|f| f.to_uppercase().collect::<String>() + w.as_str()).unwrap_or_default();
    }
    word.to_string()
}

/// Does a word begin with the sound of a vowel? None: cannot tell (numbers, symbols).
fn vowel_sound(word: &str) -> Option<bool> {
    let first = word.chars().next()?;
    if !first.is_ascii_alphabetic() {
        return None;
    }
    let letters = word.chars().filter(char::is_ascii_alphabetic).count();
    // Letters said one by one: an FBI agent, a UN report.
    if letters >= 2 && letters <= 5 && word.chars().all(|c| c.is_ascii_uppercase()) {
        return Some("AEFHILMNORSX".contains(first));
    }
    let w = word.to_lowercase();
    const YOU: [&str; 17] = ["uni", "use", "usu", "ure", "uro", "uti", "ufo", "eu", "ewe", "one", "once", "ubiq", "ukr", "uga", "uku", "ural", "uter"];
    if YOU.iter().any(|p| w.starts_with(p)) && !w.starts_with("unin") && !w.starts_with("unid") && !w.starts_with("unim") {
        return Some(false);
    }
    const SILENT_H: [&str; 6] = ["hour", "honest", "honor", "honour", "heir", "herb"];
    if SILENT_H.iter().any(|p| w.starts_with(p)) {
        return Some(true);
    }
    Some("aeiou".contains(first.to_ascii_lowercase()))
}

const THIRD: [&str; 9] = ["he", "she", "it", "everyone", "everybody", "nobody", "someone", "somebody", "anyone"];
const PLURAL: [&str; 3] = ["we", "they", "you"];
/// Before a subject these make a question or another form (does he go, let it be, if it were).
const NOT_AFTER: [&str; 37] = ["before", "after", "about", "with", "for", "to", "from", "of", "than", "like", "into", "on", "at", "by", "upon", "do", "does", "did", "can", "could", "will", "would", "shall", "should", "may", "might", "must", "let", "make", "makes", "made", "help", "if", "as", "wish", "though", "whether"];
/// Base form → third person singular.
const VERBS: [(&str, &str); 52] = [
    ("go", "goes"), ("want", "wants"), ("need", "needs"), ("like", "likes"), ("know", "knows"), ("think", "thinks"), ("say", "says"), ("see", "sees"), ("come", "comes"), ("take", "takes"),
    ("get", "gets"), ("give", "gives"), ("work", "works"), ("live", "lives"), ("seem", "seems"), ("feel", "feels"), ("try", "tries"), ("make", "makes"), ("look", "looks"), ("use", "uses"),
    ("find", "finds"), ("tell", "tells"), ("ask", "asks"), ("play", "plays"), ("run", "runs"), ("write", "writes"), ("mean", "means"), ("keep", "keeps"), ("begin", "begins"), ("show", "shows"),
    ("hear", "hears"), ("believe", "believes"), ("bring", "brings"), ("happen", "happens"), ("love", "loves"), ("hope", "hopes"), ("stay", "stays"), ("watch", "watches"), ("wish", "wishes"), ("carry", "carries"),
    ("study", "studies"), ("teach", "teaches"), ("fix", "fixes"), ("miss", "misses"), ("reach", "reaches"), ("catch", "catches"), ("speak", "speaks"), ("eat", "eats"), ("drink", "drinks"), ("sleep", "sleeps"),
    ("walk", "walks"), ("talk", "talks"),
];

/// Wordy phrases and what says the same in fewer words (style).
const WORDY: [(&str, &str); 30] = [
    ("in order to", "to"), ("due to the fact that", "because"), ("at this point in time", "now"), ("in the event that", "if"), ("a large number of", "many"), ("for the purpose of", "for"),
    ("in spite of the fact that", "although"), ("despite the fact that", "although"), ("has the ability to", "can"), ("is able to", "can"), ("are able to", "can"), ("each and every", "each"),
    ("absolutely essential", "essential"), ("past history", "history"), ("free gift", "gift"), ("end result", "result"), ("close proximity", "proximity"), ("basic fundamentals", "fundamentals"),
    ("very unique", "unique"), ("with regard to", "about"), ("in the near future", "soon"), ("at the present time", "now"), ("prior to", "before"), ("subsequent to", "after"),
    ("in close proximity to", "near"), ("on a daily basis", "daily"), ("in the process of", "in"), ("it is important to note that", ""), ("the fact that", "that"), ("a majority of", "most"),
];

const PARTICIPLES: [&str; 40] = [
    "written", "taken", "given", "made", "done", "seen", "known", "shown", "found", "held", "told", "built", "sent", "paid", "kept", "left", "brought", "thought", "bought", "caught",
    "taught", "chosen", "broken", "spoken", "stolen", "driven", "eaten", "forgotten", "hidden", "begun", "drawn", "grown", "thrown", "worn", "sold", "put", "set", "cut", "hit", "understood",
];
/// Words in -ed that tell how someone is rather than what was done to them.
const STATES: [&str; 16] = ["interested", "tired", "excited", "bored", "worried", "married", "pleased", "surprised", "scared", "confused", "satisfied", "supposed", "used", "concerned", "involved", "based"];

const ABBREVIATIONS: [&str; 18] = ["e.g", "i.e", "etc", "vs", "mr", "mrs", "ms", "dr", "st", "cf", "fig", "no", "vol", "p", "pp", "approx", "inc", "ltd"];

/// Korean particles that never stand as words of their own.
const PARTICLES: [&str; 21] = ["은", "는", "을", "를", "에", "에서", "에게", "으로", "와", "의", "부터", "까지", "처럼", "보다", "한테", "께서", "조차", "마저", "이라고", "에게서", "으로서"];

/// The particle that fits a noun's last syllable (with or without a final consonant), as pairs.
const PAIRS: [(&str, &str); 5] = [("을", "를"), ("은", "는"), ("이", "가"), ("과", "와"), ("으로", "로")];

/// The rules of the groups that are on. `known` says whether a Korean word is in the dictionary (always
/// true without one); only the `korean` group asks it.
pub fn check(text: &str, groups: &[String], known: &dyn Fn(&str) -> bool) -> Vec<Hit> {
    let on = |g: &str| groups.iter().any(|x| x == g);
    let c: Vec<char> = text.chars().collect();
    let t = tokens(&c);
    let mut hits = Vec::new();
    let words: Vec<usize> = (0..t.len()).filter(|&i| t[i].kind == K::Word).collect();
    // The word after token i when only one plain space stands between.
    let next_word = |i: usize| -> Option<usize> {
        let s = t.get(i + 1)?;
        if s.kind != K::Space || s.text != " " {
            return None;
        }
        t.get(i + 2).filter(|w| w.kind == K::Word).map(|_| i + 2)
    };
    let prev_word = |i: usize| -> Option<usize> {
        let s = t.get(i.checked_sub(1)?)?;
        if s.kind != K::Space || s.text != " " {
            return None;
        }
        let p = i.checked_sub(2)?;
        (t[p].kind == K::Word).then_some(p)
    };
    let english = |i: usize| t[i].kind == K::Word && !t[i].hangul && t[i].text.is_ascii();
    let push = |hits: &mut Vec<Hit>, rule: &'static str, from: usize, to: usize, write: Vec<String>| hits.push(Hit { rule, from, to, write });

    for &i in &words {
        let w = &t[i];
        if on("grammar") && english(i) {
            // a / an.
            // (A capital A after a word is the letter: column A, plan A.)
            if (w.lower == "a" || w.lower == "an") && !(w.text == "A" && prev_word(i).is_some()) {
                if let Some(n) = next_word(i).filter(|&n| english(n)) {
                    // (A letter named by itself, "a b c", is no word to judge.)
                    if t[n].text.chars().count() > 1 || t[n].text.chars().all(|c| c.is_ascii_uppercase()) {
                        if let Some(vowel) = vowel_sound(&t[n].text) {
                            let right = if vowel { "an" } else { "a" };
                            let letter_code = t[n].text.chars().count() <= 2 && t.get(n + 1).is_some_and(|x| x.text == "-");
                            if w.lower != right && !letter_code {
                                push(&mut hits, "g.article", w.from, w.to, vec![cased(&w.text, right)]);
                            }
                        }
                    }
                }
            }
            // Subject and verb.
            if let Some(n) = next_word(i).filter(|&n| english(n)) {
                let before = prev_word(i).map(|p| t[p].lower.as_str()).unwrap_or("");
                let free = !NOT_AFTER.contains(&before) && !(i >= 2 && t[i - 1].kind == K::Space && t[i - 2].text == "?");
                let v = t[n].lower.as_str();
                let s = w.lower.as_str();
                let right: Option<&str> = if !free {
                    None
                } else if THIRD.contains(&s) {
                    match v {
                        "are" => Some("is"),
                        "were" if before != "if" => Some("was"),
                        "have" => Some("has"),
                        "do" => Some("does"),
                        "don't" => Some("doesn't"),
                        _ => VERBS.iter().find(|(base, _)| *base == v).map(|(_, s)| *s),
                    }
                } else if s == "i" && w.text == "I" {
                    match v {
                        "is" | "are" => Some("am"),
                        "has" => Some("have"),
                        "does" => Some("do"),
                        "doesn't" => Some("don't"),
                        _ => None,
                    }
                } else if PLURAL.contains(&s) {
                    match v {
                        "is" | "am" => Some("are"),
                        "was" => Some("were"),
                        "has" => Some("have"),
                        "does" => Some("do"),
                        "doesn't" => Some("don't"),
                        _ => None,
                    }
                } else {
                    None
                };
                // (Not "it is it", not a noun after "it": "it does" is fine and "he does" too.)
                if let Some(right) = right {
                    push(&mut hits, "g.agreement", t[n].from, t[n].to, vec![cased(&t[n].text, right)]);
                }
            }
            // Missing apostrophes.
            const SHORT: [(&str, &str); 16] = [
                ("dont", "don't"), ("doesnt", "doesn't"), ("didnt", "didn't"), ("cant", "can't"), ("wont", "won't"), ("isnt", "isn't"), ("arent", "aren't"), ("wasnt", "wasn't"),
                ("werent", "weren't"), ("shouldnt", "shouldn't"), ("wouldnt", "wouldn't"), ("couldnt", "couldn't"), ("im", "I'm"), ("ive", "I've"), ("youre", "you're"), ("theyre", "they're"),
            ];
            if let Some((_, right)) = SHORT.iter().find(|(x, _)| *x == w.lower) {
                // (Cant and wont are words of their own, rarely meant.)
                let right = if right.starts_with('I') { right.to_string() } else { cased(&w.text, right) };
                push(&mut hits, "g.apostrophe", w.from, w.to, vec![right]);
            }
            // The pronoun I.
            if w.text == "i" && (prev_word(i).is_some_and(english) || next_word(i).is_some_and(english)) && !t.get(i + 1).is_some_and(|x| x.text == "." || x.text == "'" || x.text == "-") && !(i > 0 && t[i - 1].text == ".") {
                push(&mut hits, "g.pronounI", w.from, w.to, vec!["I".into()]);
            }
        }
        // The same word twice.
        if on("grammar") {
            if let Some(n) = next_word(i) {
                const OK: [&str; 11] = ["that", "had", "bye", "ha", "no", "very", "so", "blah", "knock", "on", "in"];
                if t[n].lower == w.lower && !OK.contains(&w.lower.as_str()) && (english(i) || w.hangul && w.text.chars().count() > 1) {
                    push(&mut hits, "g.repeat", w.from, t[n].to, vec![w.text.clone()]);
                }
            }
        }
        if on("confused") && english(i) {
            let n = next_word(i).filter(|&n| english(n));
            let nl = n.map(|n| t[n].lower.as_str()).unwrap_or("");
            let p = prev_word(i).filter(|&p| english(p));
            let pl = p.map(|p| t[p].lower.as_str()).unwrap_or("");
            let one = |hits: &mut Vec<Hit>, to: &str| hits.push(Hit { rule: "g.confused", from: w.from, to: w.to, write: vec![cased(&w.text, to)] });
            let two = |hits: &mut Vec<Hit>, n: usize, to: &str| hits.push(Hit { rule: "g.confused", from: w.from, to: t[n].to, write: vec![cased(&w.text, to)] });
            match w.lower.as_str() {
                "its" if ["a", "an", "the", "been", "not", "going", "very", "so", "too", "my", "your", "our", "their", "his", "true", "important", "clear", "possible", "hard", "easy", "raining", "getting", "late"].contains(&nl) => one(&mut hits, "it's"),
                "it's" if nl == "own" => one(&mut hits, "its"),
                "their" if ["is", "are", "was", "were", "will", "has", "have"].contains(&nl) => one(&mut hits, "there"),
                "there" | "they're" if nl == "own" => one(&mut hits, "their"),
                "your" if ["welcome", "going", "doing", "being", "not", "sure", "a", "an", "the", "very", "so", "coming", "able", "right?"].contains(&nl) => one(&mut hits, "you're"),
                "you're" if ["own", "name", "car", "house", "family", "friend", "work"].contains(&nl) => one(&mut hits, "your"),
                "then" if ["more", "less", "better", "worse", "rather", "other", "greater", "fewer", "larger", "smaller", "higher", "lower", "faster", "slower", "bigger", "older", "younger", "easier", "harder", "longer", "shorter"].contains(&pl) => one(&mut hits, "than"),
                "loose" if pl == "to" || pl == "not" || pl == "will" => one(&mut hits, "lose"),
                "affect" if ["an", "the", "no", "positive", "negative", "side"].contains(&pl) => one(&mut hits, "effect"),
                "whose" if ["is", "are", "was", "going", "coming", "there"].contains(&nl) => one(&mut hits, "who's"),
                "who's" if ["car", "book", "house", "turn", "idea", "fault"].contains(&nl) => one(&mut hits, "whose"),
                "lets" if ["go", "see", "get", "make", "start", "do", "try", "talk", "have", "be", "take", "eat", "find"].contains(&nl) && (i == 0 || !matches!(t.get(i.wrapping_sub(2)).map(|x| x.kind), Some(K::Word))) => one(&mut hits, "let's"),
                "alot" => one(&mut hits, "a lot"),
                "irregardless" => one(&mut hits, "regardless"),
                "could" | "would" | "should" | "might" | "must" if nl == "of" => two(&mut hits, n.unwrap_or(i), &format!("{} have", w.text)),
                "suppose" if nl == "to" && ["was", "were", "is", "are", "am", "be", "not"].contains(&pl) => one(&mut hits, "supposed"),
                "use" if nl == "to" && ["i", "we", "they", "you", "he", "she", "it"].contains(&pl) => one(&mut hits, "used"),
                "i" if pl == "and" && p.and_then(|p| prev_word(p)).is_some_and(|q| t[q].lower == "you") && p.and_then(|p| prev_word(p)).and_then(|q| prev_word(q)).is_some_and(|r| ["between", "with", "for", "to", "like"].contains(&t[r].lower.as_str())) => hits.push(Hit { rule: "g.confused", from: w.from, to: w.to, write: vec!["me".into()] }),
                _ => {}
            }
            // Fixed phrases said wrong.
            for (wrong, right) in [("in regards to", "with regard to"), ("for all intensive purposes", "for all intents and purposes"), ("could care less", "couldn't care less"), ("one in the same", "one and the same"), ("case and point", "case in point")] {
                if let Some(end) = phrase_at(&t, i, wrong) {
                    hits.push(Hit { rule: "g.confused", from: w.from, to: t[end].to, write: vec![cased(&w.text, right)] });
                }
            }
        }
        if on("style") && english(i) {
            // The passive voice.
            if ["am", "is", "are", "was", "were", "be", "been", "being"].contains(&w.lower.as_str()) {
                let mut n = next_word(i);
                if n.is_some_and(|n| t[n].lower.ends_with("ly") && t[n].lower.len() > 3) {
                    n = n.and_then(next_word);
                }
                if let Some(n) = n.filter(|&n| english(n)) {
                    let v = t[n].lower.as_str();
                    let participle = (v.ends_with("ed") && v.len() > 4 || PARTICIPLES.contains(&v)) && !STATES.contains(&v);
                    if participle {
                        push(&mut hits, "g.passive", w.from, t[n].to, vec![]);
                    }
                }
            }
            for (wordy, short) in WORDY {
                if let Some(end) = phrase_at(&t, i, wordy) {
                    let write = if short.is_empty() { vec![] } else { vec![cased(&w.text, short)] };
                    push(&mut hits, "g.wordy", w.from, t[end].to, write);
                }
            }
        }
        if on("korean") && w.hangul {
            // A particle written apart: 학교 에서 → 학교에서.
            if let Some(n) = next_word(i).filter(|&n| t[n].hangul && PARTICLES.contains(&t[n].text.as_str())) {
                let ends = t.get(n + 1).is_none_or(|x| x.kind == K::Space || x.kind == K::Punct);
                if ends && !PARTICLES.contains(&w.text.as_str()) {
                    push(&mut hits, "g.particleApart", w.from, t[n].to, vec![format!("{}{}", w.text, t[n].text)]);
                }
            }
            // A particle that does not fit the syllable before it: 학교을 → 학교를, 책를 → 책을.
            if let Some(h) = josa(&w.text, known) {
                push(&mut hits, "g.particle", w.from, w.to, vec![h]);
            }
        }
    }

    if on("punct") || on("korean") {
        for (k, x) in t.iter().enumerate() {
            let prev = k.checked_sub(1).map(|p| &t[p]);
            let next = t.get(k + 1);
            if x.kind == K::Space {
                let between = prev.is_some_and(|p| p.kind != K::Space) && next.is_some_and(|n| n.kind != K::Space);
                // Two or more spaces between words (not at a line's start, not tabs).
                if between && x.text.chars().count() > 1 && x.text.chars().all(|c| c == ' ') && prev.is_some_and(|p| p.kind == K::Word || p.kind == K::Num || p.text == "," || p.text == ".") && next.is_some_and(|n| n.kind == K::Word || n.kind == K::Num) {
                    // (Two spaces after a full stop are an old habit, not a mistake.)
                    if !prev.is_some_and(|p| matches!(p.text.as_str(), "." | "?" | "!")) {
                        push(&mut hits, "g.spaces", x.from, x.to, vec![" ".into()]);
                    }
                }
                // A space before , . ; : ! ? )
                if let (Some(p), Some(n)) = (prev, next) {
                    let mark = n.kind == K::Punct && matches!(n.text.as_str(), "," | "." | ";" | ":" | "!" | "?" | ")");
                    let more = t.get(k + 2).map(|m| m.text.as_str()).unwrap_or("");
                    if mark && matches!(p.kind, K::Word | K::Num) && !x.text.contains('\n') && !(n.text == "." && more == ".") && !(n.text == ":" && more == ")") && !(n.text == ")" && t.get(k.wrapping_sub(2)).is_some_and(|q| q.text == "(")) {
                        push(&mut hits, "g.spaceBefore", x.from, n.to, vec![n.text.clone()]);
                    }
                }
            }
            if x.kind == K::Punct {
                // No space after a comma or a semicolon (1,000 is a number and stays).
                if matches!(x.text.as_str(), "," | ";") && prev.is_some_and(|p| p.kind == K::Word) && next.is_some_and(|n| n.kind == K::Word) && !in_address(&c, x.from) {
                    push(&mut hits, "g.spaceAfter", x.from, x.to, vec![format!("{} ", x.text)]);
                }
                // A sentence run into the next: end.Next (not e.g. or file.txt).
                if matches!(x.text.as_str(), "." | "!" | "?") && prev.is_some_and(|p| p.kind == K::Word && p.text.chars().count() > 1 && p.text.chars().all(|c| c.is_lowercase() || is_hangul(c))) && next.is_some_and(|n| n.kind == K::Word && n.text.chars().next().is_some_and(|c| c.is_uppercase()) && n.text.chars().count() > 1) && !in_address(&c, x.from) {
                    push(&mut hits, "g.spaceAfter", x.from, x.to, vec![format!("{} ", x.text)]);
                }
                // Marks written twice: ,, ;; and two full stops (three are an ellipsis).
                if matches!(x.text.as_str(), "," | ";" | "." | ":") && next.is_some_and(|n| n.text == x.text) && prev.is_none_or(|p| p.text != x.text) && t.get(k + 2).is_none_or(|m| m.text != x.text) {
                    push(&mut hits, "g.doubled", x.from, x.to + 1, vec![x.text.clone()]);
                }
                // A space inside brackets: ( word ) → (word).
                if x.text == "(" && next.is_some_and(|n| n.kind == K::Space && !n.text.contains('\n')) && t.get(k + 2).is_some_and(|m| m.kind == K::Word) {
                    push(&mut hits, "g.spaceBefore", x.from, next.map_or(x.to, |n| n.to), vec!["(".into()]);
                }
            }
        }
    }

    if on("punct") {
        // Sentences beginning with small letters.
        let mut start = true;
        for (k, x) in t.iter().enumerate() {
            match x.kind {
                K::Space => {
                    if x.text.contains('\n') {
                        start = true;
                    }
                }
                K::Punct => {
                    if matches!(x.text.as_str(), "." | "!" | "?") {
                        // After an abbreviation, a number or one letter (1. item, U.S.) no sentence ends.
                        let p = k.checked_sub(1).map(|p| &t[p]);
                        let abbreviation = p.is_some_and(|p| p.kind == K::Num || p.kind == K::Word && (p.text.chars().count() == 1 || ABBREVIATIONS.contains(&p.lower.as_str()) || k >= 3 && t[k - 2].text == "." ));
                        let followed = t.get(k + 1).is_some_and(|n| n.kind == K::Space);
                        start = followed && !abbreviation;
                    } else if !matches!(x.text.as_str(), "\"" | "'" | "“" | "‘" | "(" | "[" | "-" | "–" | "—" | "•" | "*") {
                        start = false;
                    }
                }
                K::Num => start = false,
                K::Word => {
                    if start && !x.hangul && x.text.is_ascii() && x.text.chars().next().is_some_and(char::is_lowercase) && x.text.chars().all(|c| c.is_lowercase() || c == '\'') && x.text != "i" && (x.text.chars().count() > 1 || x.text == "a") && !t.get(k + 1).is_some_and(|n| n.text == "." || n.text == "@" || n.text == "/" || n.text == "_") {
                        let mut ch = x.text.chars();
                        let up = ch.next().map(|f| f.to_uppercase().collect::<String>() + ch.as_str()).unwrap_or_default();
                        push(&mut hits, "g.capital", x.from, x.to, vec![up]);
                    }
                    start = false;
                }
            }
        }
    }

    if on("style") {
        // Very long sentences (40 words or more): pointed at, from the first word to the last.
        let mut first: Option<usize> = None;
        let mut count = 0;
        let mut last = 0;
        for x in &t {
            match x.kind {
                K::Word | K::Num => {
                    first.get_or_insert(x.from);
                    count += 1;
                    last = x.to;
                }
                K::Punct if matches!(x.text.as_str(), "." | "!" | "?") => {
                    if count >= 40 {
                        hits.push(Hit { rule: "g.long", from: first.unwrap_or(0), to: x.to, write: vec![] });
                    }
                    (first, count) = (None, 0);
                }
                K::Space if x.text.contains('\n') => {
                    if count >= 40 {
                        hits.push(Hit { rule: "g.long", from: first.unwrap_or(0), to: last, write: vec![] });
                    }
                    (first, count) = (None, 0);
                }
                _ => {}
            }
        }
        if count >= 40 {
            hits.push(Hit { rule: "g.long", from: first.unwrap_or(0), to: last, write: vec![] });
        }
    }

    // In the order of the text, the first of two that overlap kept.
    hits.sort_by_key(|h| (h.from, std::cmp::Reverse(h.to)));
    let mut out: Vec<Hit> = Vec::new();
    for h in hits {
        if out.last().is_none_or(|l| h.from >= l.to) {
            out.push(h);
        }
    }
    out
}

/// The last token of a phrase (small letters, words by single spaces) that starts at token `i`.
fn phrase_at(t: &[Tok], i: usize, phrase: &str) -> Option<usize> {
    let mut k = i;
    for (n, word) in phrase.split(' ').enumerate() {
        if n > 0 {
            if t.get(k + 1).is_none_or(|s| s.kind != K::Space || s.text != " ") {
                return None;
            }
            k += 2;
        }
        if t.get(k).is_none_or(|w| w.kind != K::Word || w.lower != word) {
            return None;
        }
    }
    Some(k)
}

/// Is the character at `at` part of an address, a file name or code (no prose)?
fn in_address(c: &[char], at: usize) -> bool {
    let mut a = at;
    while a > 0 && !c[a - 1].is_whitespace() {
        a -= 1;
    }
    let mut b = at;
    while b < c.len() && !c[b].is_whitespace() {
        b += 1;
    }
    let chunk: String = c[a..b].iter().collect();
    chunk.contains("://") || chunk.contains('@') || chunk.contains('/') || chunk.contains('\\') || chunk.contains('_') || chunk.starts_with("www.")
}

/// A word that ends in the wrong one of two particles: the right word (with the dictionary's say).
pub fn josa(word: &str, known: &dyn Fn(&str) -> bool) -> Option<String> {
    if known(word) {
        return None;
    }
    for (closed, open) in PAIRS {
        for (have, other, wants_final) in [(closed, open, false), (open, closed, true)] {
            let Some(stem) = word.strip_suffix(have) else { continue };
            let last = stem.chars().last()?;
            if !is_hangul(last) || stem.chars().count() < 1 {
                continue;
            }
            let f = final_of(last);
            // 으로 / 로: a final ㄹ takes 로.
            let has_final = if have == "으로" || have == "로" { f != 0 && f != 8 } else { f != 0 };
            // `have` is wrong when the syllable's final asks for the other one.
            let wrong = if wants_final { has_final } else { !has_final };
            if wrong && known(stem) {
                let right = format!("{stem}{other}");
                if known(&right) {
                    return Some(right);
                }
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn all() -> Vec<String> {
        GROUPS.iter().map(|g| g.to_string()).collect()
    }
    /// The hits as (rule, the text they cover, the first thing to write).
    fn found(text: &str) -> Vec<(&'static str, String, String)> {
        let c: Vec<char> = text.chars().collect();
        check(text, &all(), &|_| true).into_iter().map(|h| (h.rule, c[h.from..h.to].iter().collect(), h.write.first().cloned().unwrap_or_default())).collect()
    }
    fn first(text: &str) -> (&'static str, String, String) {
        found(text).into_iter().next().unwrap_or_else(|| panic!("nothing found in {text:?}"))
    }

    #[test]
    fn articles() {
        assert_eq!(first("This is a apple."), ("g.article", "a".into(), "an".into()));
        assert_eq!(first("It took an day."), ("g.article", "an".into(), "a".into()));
        assert_eq!(first("We met an university student."), ("g.article", "an".into(), "a".into()));
        assert_eq!(first("A hour went by."), ("g.article", "A".into(), "An".into()));
        assert!(found("He is an FBI agent and a European. It was an honest one-off.").is_empty(), "{:?}", found("He is an FBI agent and a European."));
    }

    #[test]
    fn subjects_and_verbs() {
        assert_eq!(first("She go to school."), ("g.agreement", "go".into(), "goes".into()));
        assert_eq!(first("They is late."), ("g.agreement", "is".into(), "are".into()));
        assert_eq!(first("He have a car."), ("g.agreement", "have".into(), "has".into()));
        assert_eq!(first("It don't work."), ("g.agreement", "don't".into(), "doesn't".into()));
        assert_eq!(first("I is here."), ("g.agreement", "is".into(), "am".into()));
        assert!(found("Does she go there? Let it go. If it were so, we were there.").is_empty(), "{:?}", found("Does she go there? Let it go. If it were so, we were there."));
    }

    #[test]
    fn confused_words() {
        assert_eq!(first("Its a nice day."), ("g.confused", "Its".into(), "It's".into()));
        assert_eq!(first("The dog wagged it's own tail."), ("g.confused", "it's".into(), "its".into()));
        assert_eq!(first("Their is a cat."), ("g.confused", "Their".into(), "There".into()));
        assert_eq!(first("This is better then that."), ("g.confused", "then".into(), "than".into()));
        assert_eq!(first("Thanks, your welcome."), ("g.confused", "your".into(), "you're".into()));
        assert_eq!(first("You will loose it."), ("g.confused", "loose".into(), "lose".into()));
        assert_eq!(first("We should of known."), ("g.confused", "should of".into(), "should have".into()));
        assert_eq!(first("It is between you and I."), ("g.confused", "I".into(), "me".into()));
        assert!(found("Its colour is fine. Their house is there.").is_empty());
    }

    #[test]
    fn punctuation_and_capitals() {
        assert_eq!(first("Hello , world."), ("g.spaceBefore", " ,".into(), ",".into()));
        assert_eq!(first("One,two."), ("g.spaceAfter", ",".into(), ", ".into()));
        assert_eq!(first("Two  spaces."), ("g.spaces", "  ".into(), " ".into()));
        assert_eq!(first("Wait,, what."), ("g.doubled", ",,".into(), ",".into()));
        assert_eq!(first("It ended. then it began."), ("g.capital", "then".into(), "Then".into()));
        assert_eq!(first("It ended.Then it began."), ("g.spaceAfter", ".".into(), ". ".into()));
        assert_eq!(first("Yes, i know."), ("g.pronounI", "i".into(), "I".into()));
        assert_eq!(first("He dont care."), ("g.apostrophe", "dont".into(), "don't".into()));
        assert_eq!(first("The the end."), ("g.repeat", "The the".into(), "The".into()));
        assert!(found("It costs 1,000 won, e.g. this one. See www.example.com and a.b@c.org now... OK.").is_empty(), "{:?}", found("It costs 1,000 won, e.g. this one. See www.example.com and a.b@c.org now... OK."));
        assert!(found("1. first item\n2. second item").is_empty());
    }

    #[test]
    fn style() {
        assert_eq!(first("The letter was written by Ann."), ("g.passive", "was written".into(), String::new()));
        assert_eq!(first("We met in order to talk."), ("g.wordy", "in order to".into(), "to".into()));
        let long = format!("{}.", vec!["word"; 45].join(" "));
        assert_eq!(first(&format!("Word {long}")).0, "g.long");
        assert!(found("I am interested in it.").is_empty());
    }

    #[test]
    fn korean() {
        assert_eq!(first("학교 에서 공부했다."), ("g.particleApart", "학교 에서".into(), "학교에서".into()));
        assert_eq!(first("책 을 읽었다."), ("g.particleApart", "책 을".into(), "책을".into()));
        assert!(found("이 사람은 집에 가 있다.").is_empty(), "{:?}", found("이 사람은 집에 가 있다."));
        let known = |w: &str| ["학교", "학교를", "책", "책을", "서울", "서울로", "집", "집으로"].contains(&w);
        assert_eq!(josa("학교을", &known).as_deref(), Some("학교를"));
        assert_eq!(josa("책를", &known).as_deref(), Some("책을"));
        assert_eq!(josa("집로", &known).as_deref(), Some("집으로"));
        assert_eq!(josa("서울으로", &known).as_deref(), Some("서울로"));
        assert_eq!(josa("서울로", &known), None);
        assert_eq!(first("문장 끝 .").0, "g.spaceBefore");
    }

    #[test]
    fn groups_switch_rules_off() {
        assert!(check("She go , to school", &["style".into()], &|_| true).is_empty());
        assert_eq!(check("She go to school", &["grammar".into()], &|_| true).len(), 1);
    }
}
