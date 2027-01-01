//! From sound to a sentence: the decoding loop around the network, and spoken punctuation.

use crate::math::softmax;
use crate::model::{Encoded, Model, Past, RATE};

/// Codes of the languages in the order of the model's language tokens (the first ones).
const CODES: [&str; 12] = ["en", "zh", "de", "es", "ru", "ko", "fr", "ja", "pt", "tr", "pl", "ca"];
/// End of text; the word pieces are below it.
const END: u32 = 50_257;
/// Signs the model writes for sounds that are not speech.
const NOT_SPEECH: &str = "\"#()*+<=>@[\\]^_`{|}~「」『』♩♪♫♬♭♮♯";

/// Numbers of the model's control tokens.
struct Marks {
    start: u32,
    language: u32,
    transcribe: u32,
    no_speech: u32,
    no_times: u32,
}

impl Marks {
    fn of(m: &Model) -> Marks {
        let languages = (m.sizes.vocab - 51_766) as u32;
        let after = END + 2 + languages;
        Marks { start: END + 1, language: END + 2, transcribe: after + 1, no_speech: after + 4, no_times: after + 5 }
    }
}

/// What was understood.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Heard {
    pub text: String,
    pub language: &'static str,
    /// Mean log probability of the pieces (0 is certain).
    pub sure: f32,
    /// Probability that there was no speech at all.
    pub silence: f32,
}

/// Turns `sound` (16 kHz, up to half a minute) into text. `language` is a code, or anything else to
/// let the model choose between Korean and English.
pub fn transcribe(m: &Model, sound: &[f32], language: &str, quiet: &[bool]) -> Heard {
    if sound.len() < RATE / 10 {
        return Heard::default();
    }
    let marks = Marks::of(m);
    let enc = m.encode(sound);
    let mut first = Past::default();
    let scores = m.decode(&enc, &mut first, &[marks.start]);
    let silence = {
        let mut p = scores.clone();
        softmax(&mut p);
        p[marks.no_speech as usize]
    };
    let code = match CODES.iter().position(|c| *c == language) {
        Some(i) => i,
        None => [0usize, 5].into_iter().max_by(|a, b| scores[marks.language as usize + a].total_cmp(&scores[marks.language as usize + b])).unwrap_or(0),
    };
    let prompt = [marks.language + code as u32, marks.transcribe, marks.no_times];
    let seconds = sound.len() as f32 / RATE as f32;
    let limit = ((seconds * 12.0) as usize + 16).min(m.sizes.text_ctx / 2);
    let (tokens, sure) = beam(m, &enc, first, &prompt, limit, quiet);
    let mut bytes = Vec::new();
    for t in &tokens {
        bytes.extend_from_slice(&m.pieces[*t as usize]);
    }
    Heard { text: String::from_utf8_lossy(&bytes).replace('\u{fffd}', "").trim().to_string(), language: CODES[code], sure, silence }
}

/// Which word pieces are never written (see `NOT_SPEECH`).
pub fn quiet_pieces(m: &Model) -> Vec<bool> {
    let mut out: Vec<bool> = m
        .pieces
        .iter()
        .map(|p| {
            let Ok(s) = std::str::from_utf8(p) else { return false };
            let s = s.trim_start();
            !s.is_empty() && s.chars().all(|c| NOT_SPEECH.contains(c))
        })
        .collect();
    // Everything after the end mark steers the model and is no text.
    out.resize(m.sizes.vocab, true);
    out[END as usize..].fill(true);
    out[END as usize] = false;
    out
}

#[derive(Clone)]
struct Path {
    past: Past,
    tokens: Vec<u32>,
    score: f32,
    next: Vec<f32>,
}

/// Several readings followed side by side; the one most likely as a whole wins.
fn beam(m: &Model, enc: &Encoded, first: Past, prompt: &[u32], limit: usize, quiet: &[bool]) -> (Vec<u32>, f32) {
    const WIDTH: usize = 3;
    let prepare = |scores: Vec<f32>, start: bool| -> Vec<f32> {
        let mut s = scores;
        for (v, q) in s.iter_mut().zip(quiet) {
            if *q {
                *v = f32::MIN;
            }
        }
        if start {
            // A reading does not begin with nothing.
            s[END as usize] = f32::MIN;
            s[220] = f32::MIN;
        }
        softmax(&mut s);
        s.iter_mut().for_each(|v| *v = v.max(1e-30).ln());
        s
    };
    let mut past = first;
    let scores = m.decode(enc, &mut past, prompt);
    let mut paths = vec![Path { past, tokens: Vec::new(), score: 0.0, next: prepare(scores, true) }];
    let mut done: Vec<(Vec<u32>, f32)> = Vec::new();
    // Longer readings have more factors: compare by the mean.
    let mean = |score: f32, n: usize| score / (n as f32 + 1.0);
    for _ in 0..limit {
        let mut next: Vec<(usize, u32, f32)> = Vec::new();
        for (i, p) in paths.iter().enumerate() {
            let mut best: Vec<(u32, f32)> = Vec::with_capacity(WIDTH + 2);
            for (t, &s) in p.next.iter().enumerate() {
                if best.len() <= WIDTH || s > best[best.len() - 1].1 {
                    let at = best.iter().position(|b| s > b.1).unwrap_or(best.len());
                    best.insert(at, (t as u32, s));
                    best.truncate(WIDTH + 1);
                }
            }
            next.extend(best.into_iter().map(|(t, s)| (i, t, p.score + s)));
        }
        next.sort_by(|a, b| b.2.total_cmp(&a.2));
        let mut kept: Vec<(usize, u32, f32)> = Vec::new();
        for (i, t, s) in next {
            if t == END {
                if kept.len() < WIDTH {
                    done.push((paths[i].tokens.clone(), mean(s, paths[i].tokens.len())));
                }
                continue;
            }
            if kept.len() < WIDTH {
                kept.push((i, t, s));
            }
        }
        let top = done.iter().map(|d| d.1).fold(f32::MIN, f32::max);
        // Stop once nothing still open can overtake a finished reading.
        kept.retain(|k| mean(k.2, paths[k.0].tokens.len() + 1) > top - 0.05);
        if kept.is_empty() || done.len() >= WIDTH {
            break;
        }
        let mut grown = Vec::with_capacity(kept.len());
        for (i, t, s) in kept {
            let mut p = Path { past: paths[i].past.clone(), tokens: paths[i].tokens.clone(), score: s, next: Vec::new() };
            p.tokens.push(t);
            if let Some(cut) = repeats(&p.tokens) {
                p.tokens.truncate(cut);
                done.push((p.tokens.clone(), mean(s, p.tokens.len()) - 1.0));
                continue;
            }
            p.next = prepare(m.decode(enc, &mut p.past, &[t]), false);
            grown.push(p);
        }
        paths = grown;
        if paths.is_empty() {
            break;
        }
    }
    if done.is_empty() {
        done.extend(paths.into_iter().map(|p| (p.tokens.clone(), mean(p.score, p.tokens.len()))));
    }
    done.into_iter().max_by(|a, b| a.1.total_cmp(&b.1)).unwrap_or_default()
}

/// A model that lost its way says the same again and again: where the first round ends.
fn repeats(t: &[u32]) -> Option<usize> {
    for len in 1..=12 {
        let rounds = if len == 1 { 8 } else { 4 };
        if t.len() < len * rounds {
            break;
        }
        let tail = &t[t.len() - len * rounds..];
        if (len..tail.len()).all(|i| tail[i] == tail[i - len]) {
            return Some(t.len() - len * (rounds - 1));
        }
    }
    None
}

// ---------------------------------------------------------------- spoken punctuation

/// What may be said, and what is written instead. `Open` marks join the word after them, the others
/// the word before.
#[derive(Clone, Copy, PartialEq)]
enum Said {
    Mark(&'static str),
    Open(&'static str),
    Break(&'static str),
}

const COMMANDS: &[(&str, Said)] = &[
    ("마침표", Said::Mark(".")),
    ("온점", Said::Mark(".")),
    ("쉼표", Said::Mark(",")),
    ("콤마", Said::Mark(",")),
    ("물음표", Said::Mark("?")),
    ("느낌표", Said::Mark("!")),
    ("쌍점", Said::Mark(":")),
    ("콜론", Said::Mark(":")),
    ("세미콜론", Said::Mark(";")),
    ("말줄임표", Said::Mark("…")),
    ("가운뎃점", Said::Mark("·")),
    ("따옴표 열고", Said::Open("“")),
    ("따옴표 닫고", Said::Mark("”")),
    ("괄호 열고", Said::Open("(")),
    ("괄호 닫고", Said::Mark(")")),
    ("줄 바꿈", Said::Break("\n")),
    ("줄바꿈", Said::Break("\n")),
    ("새 줄", Said::Break("\n")),
    ("다음 줄", Said::Break("\n")),
    ("새 문단", Said::Break("\n\n")),
    ("문단 바꿈", Said::Break("\n\n")),
    ("다음 문단", Said::Break("\n\n")),
    ("period", Said::Mark(".")),
    ("full stop", Said::Mark(".")),
    ("comma", Said::Mark(",")),
    ("question mark", Said::Mark("?")),
    ("exclamation mark", Said::Mark("!")),
    ("exclamation point", Said::Mark("!")),
    ("colon", Said::Mark(":")),
    ("semicolon", Said::Mark(";")),
    ("ellipsis", Said::Mark("…")),
    ("open quote", Said::Open("“")),
    ("close quote", Said::Mark("”")),
    ("open parenthesis", Said::Open("(")),
    ("close parenthesis", Said::Mark(")")),
    ("new line", Said::Break("\n")),
    ("newline", Said::Break("\n")),
    ("new paragraph", Said::Break("\n\n")),
];

/// What the model writes for a command that sounds the same ("three paragraphs" for "new paragraph" in
/// Korean): only taken as one where a command is likely, after the end of a sentence.
const SOUNDS_LIKE: &[(&str, Said)] = &[("세 문단", Said::Break("\n\n")), ("세 줄", Said::Break("\n"))];

const PUNCTUATION: &str = ".,?!:;…·";

fn bare(w: &str) -> String {
    w.trim_matches(|c: char| PUNCTUATION.contains(c) || "\"'“”‘’".contains(c)).to_lowercase()
}

/// Replaces spoken punctuation ("comma", "마침표", "new line") by what it names. The words only count
/// as commands when they stand as words of their own.
pub fn spoken_marks(text: &str) -> String {
    let words: Vec<&str> = text.split_whitespace().collect();
    let mut out = String::new();
    let mut glue = true;
    // The last sign came from a command, not from the model.
    let mut spoken = false;
    let mut i = 0;
    while i < words.len() {
        let likely = out.ends_with(['.', '?', '!', '\n']) || (out.is_empty() && words.len() == 2);
        let found = COMMANDS.iter().chain(SOUNDS_LIKE.iter().filter(|_| likely)).filter_map(|(say, what)| {
            let parts: Vec<&str> = say.split(' ').collect();
            let here = words.get(i..i + parts.len())?;
            here.iter().zip(&parts).all(|(w, p)| bare(w) == *p).then_some((parts.len(), *what))
        });
        // "new line" before "line", the longest command wins.
        match found.max_by_key(|f| f.0) {
            Some((n, what)) => {
                // The model may have put punctuation of its own before the spoken one.
                if !matches!(what, Said::Open(_)) {
                    let keep = out.trim_end_matches(|c: char| PUNCTUATION.contains(c) || c == ' ').len();
                    if !matches!(what, Said::Break(_)) || (out.ends_with(',') && !spoken) {
                        out.truncate(keep);
                    }
                }
                match what {
                    Said::Mark(s) => {
                        out.push_str(s);
                        glue = false;
                    }
                    Said::Open(s) => {
                        if !glue && !out.is_empty() {
                            out.push(' ');
                        }
                        out.push_str(s);
                        glue = true;
                    }
                    Said::Break(s) => {
                        out.truncate(out.trim_end_matches(' ').len());
                        out.push_str(s);
                        glue = true;
                    }
                }
                spoken = true;
                i += n;
            }
            None => {
                if !glue && !out.is_empty() {
                    out.push(' ');
                }
                out.push_str(words[i]);
                glue = false;
                spoken = false;
                i += 1;
            }
        }
    }
    capitals(&out)
}

/// English sentences after a spoken full stop begin with a capital.
fn capitals(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    // A sentence ended; and there was a space after it ("a.b" is one word).
    let (mut ended, mut apart) = (false, false);
    for c in s.chars() {
        match c {
            '.' | '?' | '!' => (ended, apart) = (true, false),
            '\n' => (ended, apart) = (true, true),
            ' ' => apart = true,
            '“' | '”' | '(' | ')' => {}
            _ => {
                if ended && apart && c.is_ascii_lowercase() {
                    out.push(c.to_ascii_uppercase());
                    ended = false;
                    continue;
                }
                ended = false;
            }
        }
        out.push(c);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn marks_in_korean_and_english() {
        for (said, want) in [
            ("안녕하세요 마침표 반갑습니다 느낌표", "안녕하세요. 반갑습니다!"),
            ("사과, 쉼표, 배, 쉼표, 감", "사과, 배, 감"),
            ("첫째 줄 줄 바꿈 둘째 줄", "첫째 줄\n둘째 줄"),
            ("끝. 새 문단. 다음", "끝.\n\n다음"),
            ("따옴표 열고 네 따옴표 닫고 하고 말했다 마침표", "“네” 하고 말했다."),
            ("hello comma how are you question mark", "hello, how are you?"),
            ("Dear John, comma, new line, thank you. Period. new paragraph yours", "Dear John,\nThank you.\n\nYours"),
            ("That is all period we go on", "That is all. We go on"),
            ("Open quote yes close quote", "“yes”"),
            ("쉼표는 문장 부호입니다", "쉼표는 문장 부호입니다"),
            ("the comma is a mark", "the, is a mark"),
            ("see example.com or 3.5 period fine", "see example.com or 3.5. Fine"),
            ("첫째 문단입니다 마침표 세 문단 둘째 문단", "첫째 문단입니다.\n\n둘째 문단"),
            ("이 글은 세 문단 정도입니다", "이 글은 세 문단 정도입니다"),
            ("세 문단.", "\n\n"),
        ] {
            assert_eq!(spoken_marks(said), want, "{said}");
        }
    }

    #[test]
    fn endless_repeats_are_seen() {
        assert_eq!(repeats(&[1, 2, 3, 1, 2, 3, 1, 2, 3, 1, 2, 3]), Some(3));
        assert_eq!(repeats(&[7, 5, 5, 5, 5, 5, 5, 5, 5]), Some(2));
        assert_eq!(repeats(&[1, 2, 3, 4, 5, 6, 7, 8]), None);
    }
}
