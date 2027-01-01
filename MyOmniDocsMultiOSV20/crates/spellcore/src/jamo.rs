//! Korean text as one byte a letter: the 19 initial, 21 medial and 27 final letters of the syllable
//! block, the 51 compatibility letters (ㄱ, ㅏ …) and ASCII. Edits and comparisons work on letters.

pub const L: u8 = 0x80; // ᄀ … ᄒ (19)
pub const V: u8 = L + 19; // ᅡ … ᅵ (21)
pub const T: u8 = V + 21; // ᆨ … ᇂ (27)
const C: u8 = T + 27; // ㄱ … ㅣ (51)

pub fn is_l(b: u8) -> bool { (L..V).contains(&b) }
pub fn is_v(b: u8) -> bool { (V..T).contains(&b) }
pub fn is_t(b: u8) -> bool { (T..C).contains(&b) }

/// One letter of the dictionary files (already decomposed there) or of a word.
pub fn push(out: &mut Vec<u8>, c: char) -> bool {
    let u = c as u32;
    match u {
        0xAC00..=0xD7A3 => {
            let s = u - 0xAC00;
            out.push(L + (s / 588) as u8);
            out.push(V + (s % 588 / 28) as u8);
            if s % 28 > 0 { out.push(T + (s % 28 - 1) as u8); }
        }
        0x1100..=0x1112 => out.push(L + (u - 0x1100) as u8),
        0x1161..=0x1175 => out.push(V + (u - 0x1161) as u8),
        0x11A8..=0x11C2 => out.push(T + (u - 0x11A8) as u8),
        0x3131..=0x3163 => out.push(C + (u - 0x3131) as u8),
        0x21..=0x7E => out.push((u as u8).to_ascii_lowercase()),
        _ => return false,
    }
    true
}

pub fn encode(word: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(word.len());
    word.chars().all(|c| push(&mut out, c)).then_some(out)
}

/// The text of letters; None when they do not form whole syllables.
pub fn decode(b: &[u8]) -> Option<String> {
    let mut out = String::with_capacity(b.len() * 2);
    let mut i = 0;
    while i < b.len() {
        let c = b[i];
        if is_l(c) {
            let v = *b.get(i + 1).filter(|&&v| is_v(v))?;
            let t = b.get(i + 2).copied().filter(|&t| is_t(t));
            let s = (c - L) as u32 * 588 + (v - V) as u32 * 28 + t.map_or(0, |t| (t - T) as u32 + 1);
            out.push(char::from_u32(0xAC00 + s)?);
            i += 2 + t.is_some() as usize;
        } else if c < 0x80 {
            out.push(c as char);
            i += 1;
        } else if c >= C {
            out.push(char::from_u32(0x3131 + (c - C) as u32)?);
            i += 1;
        } else {
            return None;
        }
    }
    Some(out)
}

pub fn is_hangul(c: char) -> bool { ('가'..='힣').contains(&c) }
/// The final consonant of a syllable: 0 none, 4 ㄴ, 8 ㄹ, 17 ㅂ, 20 ㅆ …
pub fn final_of(c: char) -> u32 { if is_hangul(c) { (c as u32 - 0xAC00) % 28 } else { 0 } }
/// The same syllable with another final consonant.
pub fn with_final(c: char, t: u32) -> char { char::from_u32(c as u32 - final_of(c) + t).unwrap_or(c) }

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn there_and_back() {
        for w in ["한국어", "값", "ㄱㄴa1", "뷁"] { assert_eq!(decode(&encode(w).unwrap()).unwrap(), w); }
        assert_eq!(with_final('할', 4), '한');
        assert!(decode(&[V]).is_none());
    }
}
