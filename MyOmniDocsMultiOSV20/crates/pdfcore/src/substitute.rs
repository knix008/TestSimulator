//! Fonts a file names but does not hold: the renderer asks here for a stand-in. Chinese, Japanese and
//! Korean fonts and fonts with the name of an installed one come from the fonts at hand
//! ([`crate::fonts`]); everything else gets the closest of the standard fonts.

use crate::fonts::{find, Query};
use hayro::hayro_interpret::hayro_cmap::{CharacterCollection, CidFamily};
use hayro::hayro_interpret::font::FontQuery;
use hayro::hayro_interpret::{FontResolverFn, InterpreterSettings, RenderContent};
use std::collections::BTreeSet;
use std::sync::{Arc, LazyLock, Mutex};

/// The interpreter's settings for this program: what to draw, and where missing fonts come from.
pub fn settings(content: RenderContent) -> InterpreterSettings {
    InterpreterSettings { render_content: content, font_resolver: RESOLVER.clone(), ..Default::default() }
}

/// Characters no font at hand could show while drawing (the page asks the user for a font).
static WANTED: Mutex<BTreeSet<char>> = Mutex::new(BTreeSet::new());

/// What was missing since the last call.
pub fn take_wanted() -> String {
    WANTED.lock().map(|mut w| std::mem::take(&mut *w).into_iter().collect()).unwrap_or_default()
}

/// Characters that tell the scripts apart.
fn sample(c: &CharacterCollection) -> Option<&'static str> {
    Some(match c.family {
        CidFamily::AdobeKorea1 => "가한",
        CidFamily::AdobeJapan1 => "あ字",
        CidFamily::AdobeGB1 => "的国",
        CidFamily::AdobeCNS1 => "的國",
        _ => return None,
    })
}

/// A family name without spaces, style words and case, to compare names of files and of fonts.
pub fn plain(name: &str) -> String {
    let mut s: String = name.chars().filter(|c| c.is_alphanumeric()).flat_map(|c| c.to_lowercase()).collect();
    loop {
        let before = s.len();
        for end in ["psmt", "mt", "ps", "bold", "italic", "oblique", "regular", "roman", "medium", "light", "std", "pro"] {
            if s.len() > end.len() + 2 && s.ends_with(end) {
                s.truncate(s.len() - end.len());
            }
        }
        if s.len() == before {
            return s;
        }
    }
}

static RESOLVER: LazyLock<FontResolverFn> = LazyLock::new(|| {
    let standard = InterpreterSettings::default().font_resolver;
    Arc::new(move |q: &FontQuery| {
        let FontQuery::Fallback(f) = q else { return standard(q) };
        let name = f.post_script_name.as_deref().or(f.font_name.as_deref()).unwrap_or("");
        let low = name.to_lowercase();
        let has = |words: &[&str]| words.iter().any(|w| low.contains(w));
        let style = if f.is_fixed_pitch {
            "mono"
        } else if has(&["gothic", "gulim", "dotum", "hei", "sans", "고딕", "굴림", "돋움", "kaku"]) {
            "sans"
        } else if f.is_serif || has(&["myeongjo", "myungjo", "batang", "mincho", "ming", "song", "serif", "명조", "바탕"]) {
            "serif"
        } else {
            "sans"
        };
        let base = Query { bold: f.is_bold || f.font_weight >= 600, italic: f.is_italic, style: style.into(), ..Default::default() };
        let cjk = f.character_collection.as_ref().and_then(sample);
        let family = f.font_family.clone().unwrap_or_else(|| name.split([',', '-']).next().unwrap_or("").to_string());
        let chars = cjk.unwrap_or(if name.is_ascii() { "Aa" } else { "가" });
        if let Some(face) = find(&Query { chars: chars.into(), family: family.clone(), ..base.clone() }) {
            // A western font is only worth replacing with itself: the standard fonts stand in better than a stranger.
            if cjk.is_some() || !name.is_ascii() || (!family.is_empty() && plain(&face.family) == plain(&family)) {
                return Some((face.file(), face.index));
            }
        } else if cjk.is_some() || !name.is_ascii() {
            if let Ok(mut w) = WANTED.lock() {
                w.extend(chars.chars());
            }
        }
        standard(q)
    })
});

#[cfg(test)]
mod tests {
    #[test]
    fn names() {
        for (a, b) in [("Malgun Gothic", "MalgunGothic-Bold"), ("Calibri", "Calibri,BoldItalic"), ("Times New Roman", "TimesNewRomanPS-BoldMT")] {
            assert_eq!(super::plain(a), super::plain(b), "{a} / {b}");
        }
        assert_ne!(super::plain("Batang"), super::plain("BatangChe"));
    }
}
