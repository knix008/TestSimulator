//! Numbers in East Asian writing: the `[DBNum1]`–`[DBNum4]` number formats and NUMBERSTRING.

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Lang {
    Ko,
    Ja,
    /// Simplified and traditional Chinese.
    Zh,
    Tw,
}

/// The language of a locale code such as `$-412`.
pub fn lang_of(lcid: u32) -> Option<Lang> {
    match lcid & 0xFFFF {
        0x412 => Some(Lang::Ko),
        0x411 => Some(Lang::Ja),
        0x804 | 0x1004 => Some(Lang::Zh),
        0x404 | 0xC04 | 0x1404 => Some(Lang::Tw),
        _ => None,
    }
}

struct Set {
    digits: &'static str,
    /// Ten, hundred, thousand.
    tens: &'static str,
    /// 10^4, 10^8, 10^12, 10^16.
    bigs: &'static str,
    /// A one before ten, hundred and thousand is written.
    one: bool,
    /// A zero is written for a gap between digits.
    gap: bool,
}

fn set(kind: u8, lang: Lang) -> Set {
    use Lang::*;
    let s = |digits, tens, bigs, one, gap| Set { digits, tens, bigs, one, gap };
    match (lang, kind) {
        (Ko, 1) => s("零一二三四五六七八九", "十百千", "萬億兆京", true, false),
        (Ko, 2) => s("零壹貳參四伍六七八九", "拾百阡", "萬億兆京", true, false),
        (Ko, 3) => s("０１２３４５６７８９", "十百千", "萬億兆京", false, false),
        (Ko, _) => s("영일이삼사오육칠팔구", "십백천", "만억조경", true, false),
        (Ja, 1) => s("〇一二三四五六七八九", "十百千", "万億兆京", false, false),
        (Ja, 2) => s("〇壱弐参四伍六七八九", "拾百阡", "萬億兆京", true, false),
        (Ja, 3) => s("０１２３４５６７８９", "十百千", "万億兆京", false, false),
        (Ja, _) => s("０１２３４５６７８９", "", "", false, false),
        (Zh, 1) => s("〇一二三四五六七八九", "十百千", "万亿兆京", true, true),
        (Zh, 2) => s("零壹贰叁肆伍陆柒捌玖", "拾佰仟", "万亿兆京", true, true),
        (Zh, _) => s("０１２３４５６７８９", "十百千", "万亿兆京", true, true),
        (Tw, 1) => s("〇一二三四五六七八九", "十百千", "萬億兆京", true, true),
        (Tw, 2) => s("零壹貳參肆伍陸柒捌玖", "拾佰仟", "萬億兆京", true, true),
        (Tw, _) => s("０１２３４５６７８９", "十百千", "萬億兆京", true, true),
    }
}

/// Digit by digit: 120 → 一二〇 (what `NUMBERSTRING(…,3)` and formats with digit places show).
pub fn digits(text: &str, kind: u8, lang: Lang) -> String {
    let d: Vec<char> = set(kind, lang).digits.chars().collect();
    text.chars().map(|c| c.to_digit(10).map_or(c, |n| d[n as usize])).collect()
}

/// Spelled out: 1234 → 일천이백삼십사.
pub fn spell(n: u64, kind: u8, lang: Lang) -> String {
    let t = set(kind, lang);
    let d: Vec<char> = t.digits.chars().collect();
    let (tens, bigs): (Vec<char>, Vec<char>) = (t.tens.chars().collect(), t.bigs.chars().collect());
    if n == 0 {
        return d[0].to_string();
    }
    if tens.is_empty() {
        return digits(&n.to_string(), kind, lang);
    }
    let mut out = String::new();
    let mut gap = false;
    for big in (0..=bigs.len()).rev() {
        let part = (n / 10u64.pow(4 * big as u32)) % 10_000;
        if part == 0 {
            gap = !out.is_empty();
            continue;
        }
        for place in (0..4u32).rev() {
            let v = (part / 10u64.pow(place)) % 10;
            if v == 0 {
                gap = !out.is_empty();
                continue;
            }
            if gap && t.gap {
                out.push(d[0]);
            }
            gap = false;
            if v != 1 || place == 0 || t.one {
                out.push(d[v as usize]);
            }
            if place > 0 {
                out.push(tens[place as usize - 1]);
            }
        }
        if big > 0 {
            out.push(bigs[big - 1]);
        }
    }
    // Ten to nineteen start with ten in everyday Chinese.
    if matches!(lang, Lang::Zh | Lang::Tw) && kind == 1 && (10..20).contains(&n) {
        out.remove(0);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_are_spelled() {
        assert_eq!(spell(1234, 4, Lang::Ko), "일천이백삼십사");
        assert_eq!(spell(1_234_567, 4, Lang::Ko), "일백이십삼만사천오백육십칠");
        assert_eq!(spell(100_010_000, 4, Lang::Ko), "일억일만");
        assert_eq!(spell(1234, 2, Lang::Ko), "壹阡貳百參拾四");
        assert_eq!(spell(1234, 1, Lang::Ko), "一千二百三十四");
        assert_eq!(spell(1234, 1, Lang::Ja), "千二百三十四");
        assert_eq!(spell(1005, 1, Lang::Zh), "一千〇五");
        assert_eq!(spell(100_005, 2, Lang::Zh), "壹拾万零伍");
        assert_eq!(spell(10, 1, Lang::Zh), "十");
        assert_eq!(spell(0, 4, Lang::Ko), "영");
        assert_eq!(digits("2026", 4, Lang::Ko), "이영이육");
    }
}
