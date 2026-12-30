//! What people write in Markdown beyond the common rules, as the events of the parser: `==marked==`, `++underlined++`,
//! `:smile:`, `[TOC]` and `*[short]: what it means`. The preview and the documents made of Markdown both read these.
use pulldown_cmark::{CowStr, Event, LinkType, Options, Parser, Tag, TagEnd, TextMergeWithOffset};
use std::ops::Range;

pub type Events<'a> = Vec<(Event<'a>, Range<usize>)>;

pub fn options() -> Options {
    Options::ENABLE_TABLES | Options::ENABLE_FOOTNOTES | Options::ENABLE_STRIKETHROUGH | Options::ENABLE_TASKLISTS | Options::ENABLE_MATH | Options::ENABLE_GFM
        | Options::ENABLE_YAML_STYLE_METADATA_BLOCKS | Options::ENABLE_SUPERSCRIPT | Options::ENABLE_SUBSCRIPT | Options::ENABLE_DEFINITION_LIST
}
const EMOJI: &str = "smile😄 smiley😃 grin😁 laughing😆 joy😂 rofl🤣 blush😊 wink😉 heart_eyes😍 kissing_heart😘 yum😋 sunglasses😎 thinking🤔 neutral_face😐 expressionless😑 unamused😒 roll_eyes🙄 worried😟 confused😕 cry😢 sob😭 angry😠 rage😡 scream😱 sleeping😴 mask😷 innocent😇 hugs🤗 partying_face🥳 exploding_head🤯 robot🤖 ghost👻 skull💀 poop💩 \
+1👍 thumbsup👍 -1👎 thumbsdown👎 ok_hand👌 clap👏 wave👋 raised_hands🙌 pray🙏 muscle💪 point_right👉 point_left👈 point_up👆 point_down👇 handshake🤝 writing_hand✍️ eyes👀 brain🧠 \
heart❤️ orange_heart🧡 yellow_heart💛 green_heart💚 blue_heart💙 purple_heart💜 black_heart🖤 broken_heart💔 sparkling_heart💖 100💯 boom💥 fire🔥 sparkles✨ star⭐ star2🌟 zap⚡ sunny☀️ cloud☁️ umbrella☔ snowflake❄️ rainbow🌈 earth_asia🌏 moon🌙 seedling🌱 deciduous_tree🌳 four_leaf_clover🍀 rose🌹 cherry_blossom🌸 \
dog🐶 cat🐱 bear🐻 panda_face🐼 rabbit🐰 fox_face🦊 tiger🐯 bug🐛 bee🐝 turtle🐢 fish🐟 bird🐦 penguin🐧 whale🐳 \
coffee☕ tea🍵 beer🍺 cake🍰 birthday🎂 pizza🍕 apple🍎 rice🍚 ramen🍜 \
white_check_mark✅ heavy_check_mark✔️ ballot_box_with_check☑️ x❌ warning⚠️ no_entry⛔ question❓ exclamation❗ bangbang‼️ information_sourceℹ️ bulb💡 memo📝 pencil✏️ pencil2✏️ pushpin📌 round_pushpin📍 paperclip📎 link🔗 lock🔒 unlock🔓 key🔑 bell🔔 mag🔍 bookmark🔖 book📖 books📚 newspaper📰 clipboard📋 calendar📅 date📅 chart_with_upwards_trend📈 chart_with_downwards_trend📉 bar_chart📊 email📧 envelope✉️ phone☎️ iphone📱 computer💻 desktop_computer🖥️ printer🖨️ floppy_disk💾 file_folder📁 open_file_folder📂 package📦 wrench🔧 hammer🔨 gear⚙️ hammer_and_wrench🛠️ rocket🚀 airplane✈️ car🚗 bus🚌 train🚆 bike🚲 house🏠 office🏢 school🏫 hospital🏥 \
tada🎉 gift🎁 balloon🎈 trophy🏆 medal_sports🏅 dart🎯 art🎨 musical_note🎵 camera📷 movie_camera🎥 video_game🎮 soccer⚽ hourglass⌛ alarm_clock⏰ watch⌚ stopwatch⏱️ moneybag💰 credit_card💳 \
arrow_up⬆️ arrow_down⬇️ arrow_left⬅️ arrow_right➡️ arrows_counterclockwise🔄 recycle♻️ heavy_plus_sign➕ heavy_minus_sign➖ red_circle🔴 orange_circle🟠 yellow_circle🟡 green_circle🟢 large_blue_circle🔵 white_circle⚪ black_circle⚫ checkered_flag🏁 triangular_flag_on_post🚩 kr🇰🇷 us🇺🇸 jp🇯🇵 cn🇨🇳";
/// The picture letter with this name.
fn emoji(name: &str) -> Option<&'static str> {
    EMOJI.split(' ').find_map(|e| e.strip_prefix(name).filter(|r| !r.is_empty() && !r.starts_with(|c: char| c.is_ascii_alphanumeric() || c == '_')))
}
/// The name a heading is reached by.
pub fn anchor(t: &str) -> String {
    let mut o = String::new();
    for c in t.trim().to_lowercase().chars() {
        if c.is_alphanumeric() || c == '_' || c == '-' { o.push(c) } else if c.is_whitespace() { o.push('-') }
    }
    if o.is_empty() { "section".into() } else { o }
}
const SIGNS: [(&str, &str); 2] = [("==", "mark"), ("++", "u")];
/// Whether `sign` stands at `i` by itself (not within ===) and can close there.
fn closes(t: &str, i: usize, sign: &str) -> bool {
    let c = sign.as_bytes()[0] as char;
    t[i..].starts_with(sign) && !t[i + 2..].starts_with(c) && t[..i].chars().last().is_none_or(|p| p != c && !p.is_whitespace())
}
fn opens(t: &str, i: usize, sign: &str) -> bool {
    let c = sign.as_bytes()[0] as char;
    t[i..].starts_with(sign) && t[i + 2..].chars().next().is_none_or(|n| n != c && !n.is_whitespace()) && t[..i].chars().last().is_none_or(|p| p != c && !p.is_ascii_alphanumeric())
}
fn block_end(e: &Event) -> bool {
    matches!(e, Event::End(TagEnd::Paragraph | TagEnd::Heading(_) | TagEnd::TableCell | TagEnd::Item | TagEnd::DefinitionListTitle | TagEnd::DefinitionListDefinition) | Event::Start(Tag::List(_) | Tag::Paragraph))
}

pub fn events(text: &str) -> Events<'_> {
    let all: Events = TextMergeWithOffset::new(Parser::new_ext(text, options()).into_offset_iter()).collect();
    let mut shorts: Vec<(String, String)> = vec![];
    let mut heads: Vec<(u8, String, String)> = vec![];
    // First: what is told in one place and used in others.
    if text.contains("*[") {
        for l in text.lines() { if let Some((k, v)) = l.strip_prefix("*[").and_then(|r| r.split_once("]:")) { if !k.trim().is_empty() { shorts.push((k.trim().into(), v.trim().into())) } } }
        shorts.sort_by_key(|s| std::cmp::Reverse(s.0.len()));
    }
    let toc = |i: usize| matches!((all.get(i), all.get(i + 1), all.get(i + 2)), (Some((Event::Start(Tag::Paragraph), _)), Some((Event::Text(t), _)), Some((Event::End(TagEnd::Paragraph), _))) if matches!(t.trim().to_uppercase().as_str(), "[TOC]" | "[[TOC]]"));
    if text.to_uppercase().contains("[TOC]") {
        let mut now: Option<(u8, String)> = None;
        let mut names = std::collections::HashMap::<String, usize>::new();
        for (e, _) in &all {
            match e {
                Event::Start(Tag::Heading { level, .. }) => now = Some((*level as u8, String::new())),
                Event::Text(t) | Event::Code(t) | Event::InlineMath(t) => if let Some(n) = &mut now { n.1 += t },
                Event::End(TagEnd::Heading(_)) => if let Some((l, w)) = now.take() { let a = anchor(&w); let n = names.entry(a.clone()).or_insert(0); heads.push((l, w, if *n == 0 { a } else { format!("{a}-{n}") })); *n += 1 },
                _ => {}
            }
        }
    }
    let mut out: Events = Vec::with_capacity(all.len());
    let (mut still, mut open, mut i) = (0, Vec::<usize>::new(), 0);
    while i < all.len() {
        if toc(i) { contents(&heads, &all[i].1, &mut out); i += 3; continue }
        let (e, r) = &all[i];
        match e {
            Event::Start(Tag::CodeBlock(_) | Tag::MetadataBlock(_)) => still += 1,
            Event::End(TagEnd::CodeBlock | TagEnd::MetadataBlock(_)) => still -= 1,
            Event::Text(t) if still == 0 => {
                if !shorts.is_empty() && t.starts_with("*[") && t.contains("]:") {
                    // The line that tells what is meant is not shown, nor the empty paragraph it leaves.
                    i += 1;
                    if matches!(all.get(i), Some((Event::SoftBreak | Event::HardBreak, _))) { i += 1 }
                    if matches!(all.get(i), Some((Event::End(TagEnd::Paragraph), _))) {
                        while matches!(out.last(), Some((Event::SoftBreak, _))) { out.pop(); }
                        if matches!(out.last(), Some((Event::Start(Tag::Paragraph), _))) { out.pop(); i += 1 }
                    }
                    continue;
                }
                let later = |n: usize| all[i + 1..].iter().take_while(|(e, _)| !block_end(e)).any(|(e, _)| matches!(e, Event::Text(t) if t.match_indices(SIGNS[n].0).any(|(k, _)| closes(t, k, SIGNS[n].0))));
                split(t, r, &shorts, &later, &mut open, &mut out);
                i += 1;
                continue;
            }
            e if block_end(e) => for n in open.drain(..).rev() { out.push((Event::InlineHtml(format!("</{}>", SIGNS[n].1).into()), r.start..r.start)) },
            _ => {}
        }
        out.push(all[i].clone());
        i += 1;
    }
    out
}
fn split<'a>(t: &CowStr<'a>, r: &Range<usize>, shorts: &[(String, String)], later: &dyn Fn(usize) -> bool, open: &mut Vec<usize>, out: &mut Events<'a>) {
    if shorts.is_empty() && !t.contains("==") && !t.contains("++") && !t.contains([':', '~', '^']) { out.push((Event::Text(t.clone()), r.clone())); return }
    let mut words = String::new();
    let flush = |w: &mut String, out: &mut Events<'a>| if !w.is_empty() { out.push((Event::Text(std::mem::take(w).into()), r.clone())) };
    let tag = |s: String, out: &mut Events<'a>| out.push((Event::InlineHtml(s.into()), r.start..r.start));
    let mut i = 0;
    'next: while i < t.len() {
        for (n, (sign, name)) in SIGNS.iter().enumerate() {
            if !t[i..].starts_with(sign) { continue }
            if let Some(p) = open.iter().position(|o| *o == n).filter(|_| closes(t, i, sign)) {
                flush(&mut words, out);
                open.remove(p); tag(format!("</{name}>"), out);
                i += 2; continue 'next;
            }
            if !open.contains(&n) && opens(t, i, sign) && (t[i + 2..].match_indices(sign).any(|(k, _)| closes(t, i + 2 + k, sign)) || later(n)) {
                flush(&mut words, out);
                open.push(n); tag(format!("<{name}>"), out);
                i += 2; continue 'next;
            }
        }
        let before = t[..i].chars().last();
        // H~2~O and x^2^, close to a letter: the parser only knows them between spaces.
        if let Some((sign, name)) = [('~', "sub"), ('^', "sup")].iter().find(|s| t[i..].starts_with(s.0)) {
            if before.is_some_and(|c| c.is_alphanumeric() || c == ')') {
                if let Some(e) = t[i + 1..].find(*sign).filter(|e| (1..=24).contains(e) && t[i + 1..i + 1 + e].chars().all(|c| c.is_ascii_alphanumeric() || "+-=()".contains(c)) && !t[i + 2 + e..].starts_with(*sign)) {
                    flush(&mut words, out);
                    tag(format!("<{name}>"), out); out.push((Event::Text(t[i + 1..i + 1 + e].to_string().into()), r.clone())); tag(format!("</{name}>"), out);
                    i += e + 2; continue;
                }
            }
        }
        if t[i..].starts_with(':') && before.is_none_or(|c| !c.is_ascii_alphanumeric()) {
            if let Some((e, p)) = t[i + 1..].find(':').and_then(|e| Some((e, emoji(t[i + 1..i + 1 + e].trim()).filter(|_| e > 0 && !t[i + 1..i + 1 + e].contains(' '))?))) { words += p; i += e + 2; continue }
        }
        if before.is_none_or(|c| !c.is_ascii_alphanumeric()) {
            for (k, v) in shorts {
                if t[i..].starts_with(k.as_str()) && t[i + k.len()..].chars().next().is_none_or(|c| !c.is_ascii_alphanumeric()) {
                    flush(&mut words, out);
                    tag(format!("<abbr title=\"{}\">", super::mdview::esc(v)), out); out.push((Event::Text(k.clone().into()), r.clone())); tag("</abbr>".into(), out);
                    i += k.len(); continue 'next;
                }
            }
        }
        let c = t[i..].chars().next().unwrap();
        words.push(c);
        i += c.len_utf8();
    }
    flush(&mut words, out);
}
/// The headings as a list of links.
fn contents<'a>(heads: &[(u8, String, String)], r: &Range<usize>, out: &mut Events<'a>) {
    let mut put = |e: Event<'a>| out.push((e, r.clone()));
    let mut levels: Vec<u8> = vec![];
    for (l, words, id) in heads {
        while levels.len() > 1 && *levels.last().unwrap() > *l { put(Event::End(TagEnd::Item)); put(Event::End(TagEnd::List(false))); levels.pop(); }
        match levels.last() {
            Some(top) if top >= l => put(Event::End(TagEnd::Item)),
            _ => { put(Event::Start(Tag::List(None))); levels.push(*l) }
        }
        put(Event::Start(Tag::Item));
        put(Event::Start(Tag::Link { link_type: LinkType::Inline, dest_url: format!("#{id}").into(), title: "".into(), id: "".into() }));
        put(Event::Text(words.clone().into()));
        put(Event::End(TagEnd::Link));
    }
    for _ in levels { put(Event::End(TagEnd::Item)); put(Event::End(TagEnd::List(false))); }
}
