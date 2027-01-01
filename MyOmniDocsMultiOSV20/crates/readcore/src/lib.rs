//! Reads a line of text from its picture: printed or handwritten Korean, English, digits and Chinese
//! characters (Hanja, simplified and traditional forms).
//!
//! A small network ([`net`]) gives a score for every character at each step along the line; the best ones,
//! repeats dropped, are the text. Its weights are in `model.bin` (see NOTICE.txt for where they come from).
//! [`ink`] turns pen strokes into such pictures. Plain Rust: no file system, clock or randomness, so it
//! runs in the WebAssembly build too.

pub mod ink;
mod net;

use net::{Net, Reader, HEIGHT, STEP};
use std::sync::OnceLock;

/// A picture: 0 = black … 255 = white, row by row.
#[derive(Clone, Debug)]
pub struct Picture {
    pub w: usize,
    pub h: usize,
    pub px: Vec<u8>,
}

/// Which characters may be read besides Latin letters, digits and marks.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Only {
    pub hangul: bool,
    pub han: bool,
    /// Japanese syllables (hiragana and katakana).
    pub kana: bool,
}

impl Only {
    pub const ALL: Only = Only { hangul: true, han: true, kana: true };
    pub const LATIN: Only = Only { hangul: false, han: false, kana: false };
    pub const KOREAN: Only = Only { hangul: true, han: false, kana: false };
    pub const CHINESE: Only = Only { hangul: false, han: true, kana: false };
    pub const JAPANESE: Only = Only { hangul: false, han: true, kana: true };

    /// Whether a character of this script may be read.
    pub fn allows(self, c: char) -> bool {
        (self.hangul || !is_hangul(c)) && (self.han || !is_han(c) || is_kana(c)) && (self.kana || !is_kana(c))
    }
}

/// A character read: where it stands (pixels from the picture's left) and how sure it is (0 to 1).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Char {
    pub c: char,
    pub x: f32,
    pub sure: f32,
}

/// The widest piece of a line read at once (columns of the network's picture).
const WIDEST: usize = 720;
/// Paper left round the ink: above and below, and at the sides (line heights).
const ROOM: f32 = 0.1;
const SIDE: f32 = 0.3;

struct Model {
    chars: Vec<char>,
    net: Net,
}

fn model() -> Option<&'static Model> {
    static MODEL: OnceLock<Option<Model>> = OnceLock::new();
    MODEL.get_or_init(|| Model::read(include_bytes!("model.bin"))).as_ref()
}

impl Model {
    /// "LNR1", the number of characters and the bytes they take (u32), the characters (UTF-8; the first
    /// stands for none), then the weights.
    fn read(data: &[u8]) -> Option<Model> {
        let mut r = Reader(data);
        if r.bytes(4)? != b"LNR1" {
            return None;
        }
        let (n, long) = (r.number()? as usize, r.number()? as usize);
        let chars: Vec<char> = std::str::from_utf8(r.bytes(long)?).ok()?.chars().collect();
        let net = Net::read(&mut r, n)?;
        (chars.len() == n && net.classes() == n).then_some(Model { chars, net })
    }
}

pub fn is_hangul(c: char) -> bool {
    ('\u{ac00}'..='\u{d7a3}').contains(&c) || ('\u{3131}'..='\u{3163}').contains(&c)
}

/// Hiragana and katakana.
pub fn is_kana(c: char) -> bool {
    ('\u{3041}'..='\u{30ff}').contains(&c)
}

/// Chinese characters and kana.
pub fn is_han(c: char) -> bool {
    ('\u{4e00}'..='\u{9fff}').contains(&c) || ('\u{3041}'..='\u{30ff}').contains(&c) || c == '々'
}

/// Marks of full width as their plain forms, for lines that are not Chinese.
fn plain(c: char) -> char {
    match c {
        '，' | '、' => ',',
        '。' | '．' => '.',
        '“' | '”' | '″' => '"',
        '‘' | '’' | '′' => '\'',
        '\u{ff01}'..='\u{ff5e}' => char::from_u32(c as u32 - 0xfee0).unwrap_or(c),
        c => c,
    }
}

/// `pic` made `w` × `h`: each new pixel is the mean of the ones round it, weighed by how near they are.
fn resized(pic: &Picture, w: usize, h: usize) -> Vec<f32> {
    let weights = |from: usize, to: usize| -> Vec<(usize, Vec<f32>)> {
        let k = from as f32 / to as f32;
        let reach = k.max(1.0);
        (0..to)
            .map(|i| {
                let at = (i as f32 + 0.5) * k - 0.5;
                let first = (at - reach).ceil().max(0.0) as usize;
                let last = ((at + reach).floor() as usize).min(from - 1);
                let mut v: Vec<f32> = (first..=last.max(first)).map(|p| (1.0 - (p as f32 - at).abs() / reach).max(0.0)).collect();
                let sum: f32 = v.iter().sum();
                if sum <= 0.0 {
                    return (first.min(from - 1), vec![1.0]);
                }
                v.iter_mut().for_each(|x| *x /= sum);
                (first, v)
            })
            .collect()
    };
    let across = weights(pic.w, w);
    let mut narrow = vec![0f32; w * pic.h];
    for (row, to) in pic.px.chunks_exact(pic.w).zip(narrow.chunks_exact_mut(w)) {
        for (o, (first, k)) in to.iter_mut().zip(&across) {
            *o = row[*first..].iter().zip(k).map(|(&p, k)| p as f32 * k).sum();
        }
    }
    let mut out = vec![0f32; w * h];
    for (to, (first, k)) in out.chunks_exact_mut(w).zip(weights(pic.h, h)) {
        for (i, k) in k.iter().enumerate() {
            to.iter_mut().zip(&narrow[(first + i) * w..]).for_each(|(o, v)| *o += v * k);
        }
    }
    out
}

/// Where to cut a long line: the widest gaps between its ink. → (from, to) in pixels, and the gap before each piece.
fn pieces(pic: &Picture, longest: f32) -> Vec<(usize, usize, usize)> {
    let ink: Vec<bool> = (0..pic.w).map(|x| (0..pic.h).any(|y| pic.px[y * pic.w + x] < 176)).collect();
    let mut out = Vec::new();
    let (mut from, mut gap) = (0, 0);
    while (pic.w - from) as f32 > longest {
        let end = from + longest as usize;
        let mut best = (0, end);
        let mut start = None;
        for x in from + longest as usize / 2..end {
            match (ink[x], start) {
                (false, None) => start = Some(x),
                (true, Some(s)) => {
                    // Between gaps of much the same width, the later one.
                    if 10 * (x - s) >= 9 * best.0 {
                        best = (x - s, (s + x) / 2);
                    }
                    start = None;
                }
                _ => {}
            }
        }
        out.push((from, best.1, gap));
        (from, gap) = (best.1, best.0);
    }
    out.push((from, pic.w, gap));
    out
}

/// `f` of every item, on all processor cores where there are threads.
fn each<T: Sync, R: Send>(items: &[T], f: impl Fn(&T) -> R + Sync + Send) -> Vec<R> {
    #[cfg(not(target_arch = "wasm32"))]
    {
        use rayon::prelude::*;
        items.par_iter().map(f).collect()
    }
    #[cfg(target_arch = "wasm32")]
    {
        items.iter().map(f).collect()
    }
}

/// [`read_line`] for many lines.
pub fn read_lines(lines: &[Picture], only: Only) -> Vec<Vec<Char>> {
    each(lines, |l| read_line(l, only))
}

/// The text of a line; `pic` is cut to the line's ink. Spaces are characters like any other.
pub fn read_line(pic: &Picture, only: Only) -> Vec<Char> {
    let Some(m) = model() else { return Vec::new() };
    if pic.w == 0 || pic.h == 0 || pic.px.len() < pic.w * pic.h {
        return Vec::new();
    }
    let high = pic.h as f32;
    let room = (ROOM * high).ceil() as usize;
    let side = (SIDE * high).ceil() as usize;
    let scale = HEIGHT as f32 / (pic.h + 2 * room) as f32;
    let cuts = pieces(pic, (WIDEST as f32 / scale - 2.0 * side as f32).max(high));
    let read = |&(from, to, _): &(usize, usize, usize)| -> Vec<Char> {
        let w = to - from + 2 * side;
        let mut part = Picture { w, h: pic.h + 2 * room, px: vec![255; w * (pic.h + 2 * room)] };
        for y in 0..pic.h {
            part.px[(y + room) * w + side..][..to - from].copy_from_slice(&pic.px[y * pic.w + from..y * pic.w + to]);
        }
        let wide = ((w as f32 * scale).round() as usize).max(2 * STEP);
        let seen = resized(&part, wide, HEIGHT);
        let full = wide.next_multiple_of(STEP);
        let mut x = vec![1f32; full * HEIGHT];
        for (to, row) in x.chunks_exact_mut(full).zip(seen.chunks_exact(wide)) {
            to.iter_mut().zip(row).for_each(|(o, v)| *o = v / 127.5 - 1.0);
        }
        m.best(&x, full, only).into_iter().map(|(c, step, sure)| Char { c, x: (from as f32 + (step + 0.5) * STEP as f32 / scale - side as f32).clamp(0.0, pic.w as f32), sure }).collect()
    };
    let parts = each(&cuts, read);
    let mut out: Vec<Char> = Vec::new();
    for (part, &(from, _, gap)) in parts.into_iter().zip(&cuts) {
        if let (Some(a), Some(b)) = (out.last().copied(), part.first()) {
            let close = if is_han(a.c) && is_han(b.c) { 0.9 } else if is_hangul(a.c) || is_hangul(b.c) { 0.24 } else { 0.17 };
            if a.c != ' ' && b.c != ' ' && gap as f32 > close * high {
                out.push(Char { c: ' ', x: from as f32, sure: 1.0 });
            }
        }
        out.extend(part);
    }
    while out.last().is_some_and(|c| c.c == ' ') {
        out.pop();
    }
    out.drain(..out.iter().take_while(|c| c.c == ' ').count());
    let mut out = spaced(pic, out);
    if out.iter().any(|c| is_hangul(c.c)) || !out.iter().any(|c| is_han(c.c)) {
        out.iter_mut().for_each(|c| c.c = plain(c.c));
    }
    out
}

/// Marks of full width that bring their own room: after it, or before it.
fn roomy(c: char, after: bool) -> bool {
    if after { "、。，．；：？！）》〉」』】".contains(c) } else { "（《〈「『【".contains(c) }
}

/// The line with the spaces the network missed, told by gaps as wide as those of the spaces it read, and
/// without the ones that are only the room of a Chinese mark.
fn spaced(pic: &Picture, read: Vec<Char>) -> Vec<Char> {
    let letters: Vec<Char> = read.iter().copied().filter(|c| c.c != ' ').collect();
    let mut space = Vec::new(); // is there a space before the letter?
    for (i, c) in read.iter().enumerate().filter(|(_, c)| c.c != ' ') {
        let before = i > 0 && read[i - 1].c == ' ';
        space.push(before && space.last().is_some() && !roomy(letters[space.len() - 1].c, true) && !roomy(c.c, false));
    }
    // The gaps between the ink: (width, middle).
    let mut gaps: Vec<(f32, f32)> = Vec::new();
    let mut start = None;
    for x in 0..pic.w {
        let ink = (0..pic.h).any(|y| pic.px[y * pic.w + x] < 176);
        match start {
            Some(s) if ink => {
                gaps.push(((x - s) as f32, 0.5 * (s + x) as f32));
                start = None;
            }
            None if !ink => start = Some(x),
            _ => {}
        }
    }
    let spaces = space.iter().filter(|&&s| s).count();
    let mut wide: Vec<f32> = gaps.iter().map(|g| g.0).collect();
    wide.sort_by(|a, b| b.total_cmp(a));
    let middle = |v: &[f32]| v.get(v.len() / 2).copied();
    let (of_spaces, of_letters) = wide.split_at(spaces.min(wide.len()));
    let least = middle(of_spaces).map_or(0.4 * pic.h as f32, |g| 0.8 * g).max(2.0 * middle(of_letters).unwrap_or(0.0)).max(2.0);
    // Every wide gap belongs to a space near it; one without gets a space at the nearest boundary.
    let mut free = space.clone();
    let other = |c: char| is_han(c) || roomy(c, true) || roomy(c, false);
    let mut missing = Vec::new();
    for &(_, at) in gaps.iter().filter(|g| g.0 >= least) {
        let off = |i: usize| (0.5 * (letters[i - 1].x + letters[i].x) - at).abs();
        let near = |i: &usize| off(*i) < 0.6 * pic.h as f32;
        if let Some(i) = (1..letters.len()).filter(|&i| free[i]).filter(near).min_by(|&a, &b| off(a).total_cmp(&off(b))) {
            free[i] = false;
        } else if let Some(i) = (1..letters.len()).filter(near).min_by(|&a, &b| off(a).total_cmp(&off(b))) {
            missing.push(i);
        }
    }
    for i in missing {
        space[i] |= !other(letters[i - 1].c) && !other(letters[i].c);
    }
    let mut out: Vec<Char> = Vec::with_capacity(read.len() + 4);
    for (i, c) in letters.iter().enumerate() {
        if space[i] {
            out.push(Char { c: ' ', x: 0.5 * (letters[i - 1].x + c.x), sure: 1.0 });
        }
        out.push(*c);
    }
    out
}

impl Model {
    /// The best character of every step, repeats and empty steps dropped: (character, its middle step, how sure).
    fn best(&self, picture: &[f32], w: usize, only: Only) -> Vec<(char, f32, f32)> {
        let steps = self.net.look(picture, w);
        let may: Vec<bool> = self.chars.iter().map(|&c| only.allows(c)).collect();
        let mut out: Vec<(char, f32, f32)> = Vec::new();
        let (mut last, mut began) = (0, 0);
        for (block, some) in steps.chunks(16 * net::WIDTH).enumerate() {
            for (i, row) in self.net.scores(some).chunks_exact(self.chars.len()).enumerate() {
                let t = block * 16 + i;
                let (best, top) = row.iter().zip(&may).enumerate().filter(|(_, (_, &m))| m).map(|(k, (&v, _))| (k, v)).fold((0, f32::MIN), |a, b| if b.1 > a.1 { b } else { a });
                if best != 0 {
                    let sure = 1.0 / row.iter().map(|v| (v - top).exp()).sum::<f32>();
                    if best == last {
                        let o = out.last_mut().expect("a character was read before");
                        (o.1, o.2) = (0.5 * (began + t) as f32, o.2.max(sure));
                    } else {
                        out.push((self.chars[best], t as f32, sure));
                        began = t;
                    }
                }
                last = best;
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_model_knows_kana_for_japanese() {
        let m = model().expect("model");
        let kana = m.chars.iter().filter(|&&c| is_kana(c)).count();
        assert!(kana >= 80, "only {kana} kana in the model");
    }

    #[test]
    fn chinese_leaves_kana_out_and_japanese_keeps_it() {
        let allowed = |only: Only, c: char| only.allows(c);
        assert!(allowed(Only::JAPANESE, 'の') && allowed(Only::JAPANESE, '漢'));
        assert!(!allowed(Only::CHINESE, 'の') && allowed(Only::CHINESE, '漢'));
        assert!(!allowed(Only::JAPANESE, '한') && !allowed(Only::LATIN, 'の'));
    }
}
