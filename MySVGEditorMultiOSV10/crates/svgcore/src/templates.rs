//! What a new document from a template starts with: a starter layout in the template's own units
//! (mm, in or px) and the user's language — a phone screen mock-up, a title slide, a business card,
//! a poster … — so no template but "Blank canvas" opens empty. The page puts it into the first layer.
use crate::geom::js_number;

fn n(v: f64) -> String {
    js_number((v * 100.0).round() / 100.0)
}

/// Korean or English text, escaped for XML.
fn tr(lang: &str, ko: &str, en: &str) -> String {
    let s = if lang == "ko" { ko } else { en };
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

const FONT: &str = "Arial, 'Malgun Gothic', sans-serif";

fn text(x: f64, y: f64, size: f64, fill: &str, extra: &str, body: &str) -> String {
    format!(r#"<text x="{}" y="{}" font-family="{FONT}" font-size="{}" fill="{fill}"{extra}>{body}</text>"#, n(x), n(y), n(size))
}

fn rect(x: f64, y: f64, w: f64, h: f64, rx: f64, fill: &str, extra: &str) -> String {
    format!(r#"<rect x="{}" y="{}" width="{}" height="{}" rx="{}" fill="{fill}"{extra}/>"#, n(x), n(y), n(w), n(h), n(rx))
}

/// Grey bars standing for lines of text.
fn lines(x: f64, y: f64, w: f64, gap: f64, count: usize, thick: f64) -> String {
    (0..count).map(|i| rect(x, y + i as f64 * gap, if i + 1 == count { w * 0.6 } else { w }, thick, thick / 2.0, "#d5dbe5", "")).collect()
}

/// A picture placeholder: a box with a sun and two hills.
fn picture(x: f64, y: f64, w: f64, h: f64, rx: f64) -> String {
    let s = w.min(h);
    format!(
        "{}<circle cx=\"{}\" cy=\"{}\" r=\"{}\" fill=\"#ffd166\"/><path d=\"M{} {}L{} {}L{} {}L{} {}L{} {}Z\" fill=\"#7aa2f7\"/>",
        rect(x, y, w, h, rx, "#e8eef9", ""),
        n(x + w * 0.72), n(y + h * 0.3), n(s * 0.1),
        n(x + w * 0.08), n(y + h * 0.88), n(x + w * 0.38), n(y + h * 0.45), n(x + w * 0.58), n(y + h * 0.7), n(x + w * 0.72), n(y + h * 0.55), n(x + w * 0.92), n(y + h * 0.88)
    )
}

fn gradient(id: &str, a: &str, b: &str) -> String {
    format!(r#"<defs><linearGradient id="{id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="{a}"/><stop offset="1" stop-color="{b}"/></linearGradient></defs>"#)
}

/// A printed page (A4 / A3 / Letter portrait): header band, title, text, footer.
fn page(w: f64, h: f64, lang: &str) -> String {
    let m = w * 0.1;
    let u = w / 210.0;
    [
        rect(0.0, 0.0, w, h * 0.06, 0.0, "#3a6cf0", ""),
        text(m, h * 0.13, 12.0 * u, "#1d2433", " font-weight=\"bold\"", &tr(lang, "문서 제목", "Document title")),
        text(m, h * 0.16, 6.0 * u, "#667085", "", &tr(lang, "부제목 · 날짜 · 작성자", "Subtitle · date · author")),
        rect(m, h * 0.18, w - 2.0 * m, 0.6 * u, 0.0, "#3a6cf0", ""),
        lines(m, h * 0.22, w - 2.0 * m, 7.0 * u, 6, 2.6 * u),
        picture(m, h * 0.37, w - 2.0 * m, h * 0.22, 3.0 * u),
        lines(m, h * 0.63, w - 2.0 * m, 7.0 * u, 8, 2.6 * u),
        rect(m, h - m * 0.9, w - 2.0 * m, 0.4 * u, 0.0, "#d5dbe5", ""),
        text(w - m, h - m * 0.5, 5.0 * u, "#667085", " text-anchor=\"end\"", "1"),
    ]
    .concat()
}

/// A landscape page (A4 landscape): title and three columns.
fn landscape(w: f64, h: f64, lang: &str) -> String {
    let m = w * 0.07;
    let u = w / 297.0;
    let col = (w - 2.0 * m - 2.0 * 8.0 * u) / 3.0;
    let mut out = vec![
        text(m, h * 0.14, 12.0 * u, "#1d2433", " font-weight=\"bold\"", &tr(lang, "보고서 제목", "Report title")),
        text(m, h * 0.2, 6.0 * u, "#667085", "", &tr(lang, "요약 한 줄", "A one-line summary")),
    ];
    for i in 0..3 {
        let x = m + i as f64 * (col + 8.0 * u);
        let colours = ["#3a6cf0", "#30a46c", "#f5a524"];
        out.push(rect(x, h * 0.27, col, h * 0.62, 4.0 * u, "#f4f6fb", &format!(" stroke=\"{}\" stroke-width=\"{}\"", colours[i], n(0.6 * u))));
        out.push(rect(x, h * 0.27, col, 3.0 * u, 1.5 * u, colours[i], ""));
        out.push(text(x + 6.0 * u, h * 0.36, 7.0 * u, "#1d2433", " font-weight=\"bold\"", &format!("{} {}", tr(lang, "항목", "Item"), i + 1)));
        out.push(lines(x + 6.0 * u, h * 0.42, col - 12.0 * u, 6.0 * u, 6, 2.4 * u));
    }
    out.concat()
}

/// A poster (A3, 2:3): picture, big title, when and where.
fn poster(w: f64, h: f64, lang: &str) -> String {
    let u = w / 300.0;
    [
        rect(0.0, 0.0, w, h, 0.0, "url(#posterBg)", ""),
        gradient("posterBg", "#1e1b4b", "#7c3aed"),
        picture(w * 0.1, h * 0.08, w * 0.8, h * 0.42, 6.0 * u),
        text(w / 2.0, h * 0.62, 26.0 * u, "#ffffff", " font-weight=\"bold\" text-anchor=\"middle\"", &tr(lang, "행사 제목", "Event title")),
        text(w / 2.0, h * 0.68, 10.0 * u, "#e0e7ff", " text-anchor=\"middle\"", &tr(lang, "한 줄 소개를 적어 주세요", "A line about the event")),
        rect(w * 0.25, h * 0.74, w * 0.5, 0.8 * u, 0.0, "#c4b5fd", ""),
        text(w / 2.0, h * 0.8, 9.0 * u, "#ffffff", " text-anchor=\"middle\"", &tr(lang, "2026. 12. 24 (목) 19:00", "Thu 24 Dec 2026 · 19:00")),
        text(w / 2.0, h * 0.85, 9.0 * u, "#ffffff", " text-anchor=\"middle\"", &tr(lang, "장소 · 주소", "Place · address")),
    ]
    .concat()
}

/// A letterhead (US Letter, inches).
fn letter(w: f64, h: f64, lang: &str) -> String {
    let m = 0.9;
    [
        format!(r##"<circle cx="{}" cy="1.05" r="0.35" fill="#3a6cf0"/>"##, n(m + 0.35)),
        text(m + 0.9, 1.0, 0.3, "#1d2433", " font-weight=\"bold\"", &tr(lang, "회사 이름", "Company name")),
        text(m + 0.9, 1.25, 0.14, "#667085", "", &tr(lang, "주소 · 전화 · 이메일", "Address · phone · e-mail")),
        rect(m, 1.6, w - 2.0 * m, 0.02, 0.0, "#3a6cf0", ""),
        text(m, 2.2, 0.16, "#1d2433", "", &tr(lang, "받는 분께,", "Dear reader,")),
        lines(m, 2.5, w - 2.0 * m, 0.3, 12, 0.11),
        text(m, h - 2.2, 0.16, "#1d2433", "", &tr(lang, "보내는 사람", "Sincerely,")),
        rect(m, h - 1.0, w - 2.0 * m, 0.01, 0.0, "#d5dbe5", ""),
    ]
    .concat()
}

/// A wide screen (Full HD, 4K): wallpaper or title slide background.
fn screen(w: f64, h: f64, lang: &str) -> String {
    let u = w / 1920.0;
    [
        gradient("screenBg", "#0f172a", "#3a6cf0"),
        rect(0.0, 0.0, w, h, 0.0, "url(#screenBg)", ""),
        format!(r##"<circle cx="{}" cy="{}" r="{}" fill="#ffffff" opacity="0.08"/><circle cx="{}" cy="{}" r="{}" fill="#ffffff" opacity="0.06"/>"##, n(w * 0.82), n(h * 0.25), n(380.0 * u), n(w * 0.68), n(h * 0.85), n(260.0 * u)),
        text(w * 0.08, h * 0.48, 120.0 * u, "#ffffff", " font-weight=\"bold\"", &tr(lang, "큰 제목", "Big title")),
        text(w * 0.08, h * 0.58, 48.0 * u, "#c7d2fe", "", &tr(lang, "작은 설명을 여기에", "A short line goes here")),
    ]
    .concat()
}

/// A 16:9 slide: title, subtitle, footer.
fn slide(w: f64, h: f64, lang: &str) -> String {
    let u = w / 1280.0;
    [
        rect(0.0, 0.0, w, h, 0.0, "#ffffff", ""),
        rect(0.0, 0.0, 24.0 * u, h, 0.0, "#3a6cf0", ""),
        text(90.0 * u, h * 0.45, 64.0 * u, "#1d2433", " font-weight=\"bold\"", &tr(lang, "발표 제목", "Presentation title")),
        text(90.0 * u, h * 0.55, 30.0 * u, "#667085", "", &tr(lang, "발표자 · 날짜", "Speaker · date")),
        rect(90.0 * u, h * 0.6, 160.0 * u, 6.0 * u, 3.0 * u, "#3a6cf0", ""),
        text(w - 40.0 * u, h - 30.0 * u, 18.0 * u, "#98a2b3", " text-anchor=\"end\"", "1 / 10"),
    ]
    .concat()
}

/// A small icon (16, 24, 48 px): a keyline grid and a starter glyph.
fn icon(s: f64) -> String {
    let k = s / 24.0;
    let sw = (2.0 * k).max(1.0);
    [
        format!(r##"<g id="keylines" opacity="0.35" fill="none" stroke="#f472b6" stroke-width="{}"><circle cx="{}" cy="{}" r="{}"/><rect x="{}" y="{}" width="{}" height="{}"/></g>"##, n(0.25 * k.max(0.5)), n(s / 2.0), n(s / 2.0), n(10.0 * k), n(2.0 * k), n(2.0 * k), n(20.0 * k), n(20.0 * k)),
        format!(r##"<path d="M{} {}L{} {}L{} {}V{}H{}V{}H{}V{}H{}Z" fill="none" stroke="#1d2433" stroke-width="{}" stroke-linejoin="round" stroke-linecap="round"/>"##, n(3.0 * k), n(11.0 * k), n(12.0 * k), n(3.5 * k), n(21.0 * k), n(11.0 * k), n(20.5 * k), n(14.5 * k), n(14.5 * k), n(9.5 * k), n(20.5 * k), n(3.0 * k), n(sw)),
    ]
    .concat()
}

/// An app icon (512 px).
fn app_icon(s: f64) -> String {
    [
        gradient("appBg", "#60a5fa", "#4338ca"),
        rect(s * 0.06, s * 0.06, s * 0.88, s * 0.88, s * 0.2, "url(#appBg)", ""),
        format!(r##"<path d="M{} {}C{} {} {} {} {} {}" fill="none" stroke="#ffffff" stroke-width="{}" stroke-linecap="round"/>"##, n(s * 0.28), n(s * 0.7), n(s * 0.36), n(s * 0.4), n(s * 0.52), n(s * 0.3), n(s * 0.72), n(s * 0.3), n(s * 0.045)),
        format!(r##"<circle cx="{}" cy="{}" r="{}" fill="#ffffff"/><circle cx="{}" cy="{}" r="{}" fill="#ffffff"/>"##, n(s * 0.28), n(s * 0.7), n(s * 0.06), n(s * 0.72), n(s * 0.3), n(s * 0.06)),
    ]
    .concat()
}

/// A square social post: a quote on a gradient.
fn social_square(s: f64, lang: &str) -> String {
    let u = s / 1080.0;
    [
        gradient("postBg", "#f472b6", "#8b5cf6"),
        rect(0.0, 0.0, s, s, 0.0, "url(#postBg)", ""),
        text(s / 2.0, s * 0.3, 220.0 * u, "#ffffff", " text-anchor=\"middle\" opacity=\"0.5\"", "“"),
        text(s / 2.0, s * 0.48, 72.0 * u, "#ffffff", " font-weight=\"bold\" text-anchor=\"middle\"", &tr(lang, "오늘의 한마디", "Words for today")),
        text(s / 2.0, s * 0.56, 40.0 * u, "#fdf2f8", " text-anchor=\"middle\"", &tr(lang, "여기에 글을 적어 보세요", "Write your line here")),
        text(s / 2.0, s * 0.88, 34.0 * u, "#ffffff", " text-anchor=\"middle\" opacity=\"0.85\"", "@your.name"),
    ]
    .concat()
}

/// A tall social story (9:16) or portrait post (4:5): picture, title, a price or a link.
fn social_tall(w: f64, h: f64, lang: &str, story: bool) -> String {
    let u = w / 1080.0;
    let mut out = vec![
        rect(0.0, 0.0, w, h, 0.0, "#fff7ed", ""),
        picture(60.0 * u, 60.0 * u, w - 120.0 * u, h * 0.55, 40.0 * u),
        text(80.0 * u, h * 0.55 + 190.0 * u, 80.0 * u, "#1d2433", " font-weight=\"bold\"", &tr(lang, "새 소식", "What's new")),
        text(80.0 * u, h * 0.55 + 260.0 * u, 40.0 * u, "#667085", "", &tr(lang, "짧은 설명을 적어 주세요", "A short description")),
    ];
    if story {
        out.push(rect(w * 0.2, h - 220.0 * u, w * 0.6, 110.0 * u, 55.0 * u, "#f97316", ""));
        out.push(text(w / 2.0, h - 150.0 * u, 42.0 * u, "#ffffff", " font-weight=\"bold\" text-anchor=\"middle\"", &tr(lang, "자세히 보기 ↑", "See more ↑")));
    } else {
        out.push(rect(w - 380.0 * u, h - 200.0 * u, 300.0 * u, 120.0 * u, 60.0 * u, "#f97316", ""));
        out.push(text(w - 230.0 * u, h - 122.0 * u, 52.0 * u, "#ffffff", " font-weight=\"bold\" text-anchor=\"middle\"", &tr(lang, "₩19,000", "$19")));
    }
    out.concat()
}

/// A 3:1 banner: title and subtitle with circles.
fn banner(w: f64, h: f64, lang: &str) -> String {
    let u = w / 1500.0;
    [
        gradient("bannerBg", "#0ea5e9", "#6366f1"),
        rect(0.0, 0.0, w, h, 0.0, "url(#bannerBg)", ""),
        format!(r##"<circle cx="{}" cy="{}" r="{}" fill="#ffffff" opacity="0.12"/><circle cx="{}" cy="{}" r="{}" fill="#ffffff" opacity="0.1"/>"##, n(w * 0.85), n(h * 0.2), n(220.0 * u), n(w * 0.95), n(h * 0.95), n(160.0 * u)),
        text(90.0 * u, h * 0.5, 84.0 * u, "#ffffff", " font-weight=\"bold\"", &tr(lang, "채널 이름", "Channel name")),
        text(90.0 * u, h * 0.68, 36.0 * u, "#e0f2fe", "", &tr(lang, "무엇을 하는 곳인지 한 줄로", "What it is about, in a line")),
    ]
    .concat()
}

/// A business card (90 × 50 mm).
fn card(w: f64, h: f64, lang: &str) -> String {
    [
        rect(0.0, 0.0, w, h, 0.0, "#ffffff", ""),
        rect(0.0, 0.0, 5.0, h, 0.0, "#3a6cf0", ""),
        text(12.0, 18.0, 6.0, "#1d2433", " font-weight=\"bold\"", &tr(lang, "홍길동", "Your Name")),
        text(12.0, 24.0, 3.2, "#3a6cf0", "", &tr(lang, "직함 · 회사", "Title · Company")),
        text(12.0, 36.0, 2.8, "#475569", "", "010-0000-0000"),
        text(12.0, 40.5, 2.8, "#475569", "", "name@example.com"),
        format!(r##"<circle cx="{}" cy="16" r="7" fill="#e8eef9" stroke="#3a6cf0" stroke-width="0.6"/>"##, n(w - 14.0)),
    ]
    .concat()
}

/// A postcard (148 × 100 mm): picture on the left, lines and a stamp on the right.
fn postcard(w: f64, h: f64, lang: &str) -> String {
    [
        picture(6.0, 6.0, w * 0.48, h - 12.0, 3.0),
        rect(w * 0.53, 8.0, 0.4, h - 16.0, 0.0, "#d5dbe5", ""),
        rect(w - 26.0, 8.0, 18.0, 22.0, 1.0, "none", " stroke=\"#98a2b3\" stroke-width=\"0.6\" stroke-dasharray=\"2 1\""),
        text(w - 17.0, 21.0, 3.0, "#98a2b3", " text-anchor=\"middle\"", &tr(lang, "우표", "Stamp")),
        text(w * 0.57, 16.0, 5.0, "#1d2433", " font-weight=\"bold\"", &tr(lang, "안녕하세요!", "Hello!")),
        (0..5).map(|i| rect(w * 0.57, 44.0 + i as f64 * 9.0, w * 0.38, 0.35, 0.0, "#98a2b3", "")).collect(),
    ]
    .concat()
}

/// A phone screen (app mock-up): status bar, app bar, search, cards, a button and the tab bar.
fn phone(w: f64, h: f64, lang: &str) -> String {
    let m = 16.0;
    let mut out = vec![
        rect(0.0, 0.0, w, h, 0.0, "#f4f6fb", ""),
        // status bar
        text(m + 8.0, 30.0, 15.0, "#1d2433", " font-weight=\"bold\"", "9:41"),
        rect(w - m - 34.0, 19.0, 26.0, 12.0, 3.0, "none", " stroke=\"#1d2433\" stroke-width=\"1.5\""),
        rect(w - m - 32.0, 21.0, 18.0, 8.0, 1.5, "#1d2433", ""),
        // app bar
        text(m, 92.0, 30.0, "#1d2433", " font-weight=\"bold\"", &tr(lang, "홈", "Home")),
        format!(r##"<circle cx="{}" cy="82" r="18" fill="#c7d2fe"/>"##, n(w - m - 18.0)),
        // search
        rect(m, 116.0, w - 2.0 * m, 44.0, 22.0, "#ffffff", " stroke=\"#d9dfea\""),
        format!(r##"<circle cx="{}" cy="137" r="7" fill="none" stroke="#98a2b3" stroke-width="2"/><path d="M{} 142L{} 148" stroke="#98a2b3" stroke-width="2" stroke-linecap="round"/>"##, n(m + 24.0), n(m + 29.0), n(m + 35.0)),
        text(m + 44.0, 143.0, 15.0, "#98a2b3", "", &tr(lang, "검색", "Search")),
    ];
    // cards
    for i in 0..3 {
        let y = 180.0 + i as f64 * 160.0;
        out.push(rect(m, y, w - 2.0 * m, 144.0, 16.0, "#ffffff", " stroke=\"#e4e8f0\""));
        out.push(picture(m + 12.0, y + 12.0, 120.0, 120.0, 12.0));
        out.push(text(m + 148.0, y + 40.0, 17.0, "#1d2433", " font-weight=\"bold\"", &format!("{} {}", tr(lang, "카드 제목", "Card title"), i + 1)));
        out.push(lines(m + 148.0, y + 58.0, w - 2.0 * m - 164.0, 18.0, 3, 8.0));
    }
    // floating button
    out.push(format!(r##"<circle cx="{}" cy="{}" r="28" fill="#3a6cf0"/><path d="M{} {}H{}M{} {}V{}" stroke="#ffffff" stroke-width="3" stroke-linecap="round"/>"##, n(w - m - 28.0), n(h - 130.0), n(w - m - 38.0), n(h - 130.0), n(w - m - 18.0), n(w - m - 28.0), n(h - 140.0), n(h - 120.0)));
    // tab bar
    out.push(rect(0.0, h - 84.0, w, 84.0, 0.0, "#ffffff", " stroke=\"#e4e8f0\""));
    let names = [tr(lang, "홈", "Home"), tr(lang, "찾기", "Explore"), tr(lang, "알림", "Alerts"), tr(lang, "나", "Me")];
    for (i, name) in names.iter().enumerate() {
        let cx = w / 8.0 * (2 * i + 1) as f64;
        let colour = if i == 0 { "#3a6cf0" } else { "#98a2b3" };
        out.push(rect(cx - 11.0, h - 68.0, 22.0, 22.0, 6.0, colour, ""));
        out.push(text(cx, h - 30.0, 12.0, colour, " text-anchor=\"middle\"", name));
    }
    out.push(rect(w / 2.0 - 67.0, h - 10.0, 134.0, 5.0, 2.5, "#1d2433", ""));
    out.concat()
}

/// A template's starter content: `defs` (gradients, for the document's <defs>) and `body` (the
/// first layer's content).
#[derive(serde::Serialize, Debug)]
pub struct Content {
    pub defs: String,
    pub body: String,
}

/// The starter content of template `id` (width × height in its own unit, `lang` "ko" or "en"),
/// or None for the blank canvas and unknown ids.
pub fn content(id: &str, width: f64, height: f64, lang: &str) -> Option<Content> {
    let mut body = markup(id, width, height, lang)?;
    let mut defs = String::new();
    while let (Some(a), Some(b)) = (body.find("<defs>"), body.find("</defs>")) {
        defs.push_str(&body[a + 6..b]);
        body.replace_range(a..b + 7, "");
    }
    Some(Content { defs, body })
}

fn markup(id: &str, width: f64, height: f64, lang: &str) -> Option<String> {
    let (w, h) = (width, height);
    Some(match id {
        "a3" => poster(w, h, lang),
        "a4" => page(w, h, lang),
        "a4l" => landscape(w, h, lang),
        "letter" => letter(w, h, lang),
        "hd" | "uhd" => screen(w, h, lang),
        "slide" => slide(w, h, lang),
        "icon16" | "icon24" | "icon48" => icon(w),
        "icon512" => app_icon(w),
        "instagram" => social_square(w, lang),
        "story" => social_tall(w, h, lang, true),
        "portrait45" => social_tall(w, h, lang, false),
        "banner" => banner(w, h, lang),
        "card" => card(w, h, lang),
        "poster" => poster(w, h, lang),
        "postcard" => postcard(w, h, lang),
        "mobile" => phone(w, h, lang),
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const ALL: [(&str, f64, f64); 19] = [("a4", 210.0, 297.0), ("a4l", 297.0, 210.0), ("a3", 297.0, 420.0), ("letter", 8.5, 11.0), ("hd", 1920.0, 1080.0), ("slide", 1280.0, 720.0), ("icon16", 16.0, 16.0), ("icon24", 24.0, 24.0), ("icon48", 48.0, 48.0), ("icon512", 512.0, 512.0), ("instagram", 1080.0, 1080.0), ("story", 1080.0, 1920.0), ("banner", 1500.0, 500.0), ("card", 90.0, 50.0), ("poster", 600.0, 900.0), ("postcard", 148.0, 100.0), ("portrait45", 1080.0, 1350.0), ("uhd", 3840.0, 2160.0), ("mobile", 390.0, 844.0)];

    #[test]
    fn every_template_but_blank_has_well_formed_content_in_both_languages() {
        for (id, w, h) in ALL {
            for lang in ["ko", "en"] {
                let c = content(id, w, h, lang).unwrap_or_else(|| panic!("{id} has no content"));
                let body = &c.body;
                assert!(!body.contains("<defs") && (c.defs.is_empty() || c.defs.starts_with("<linearGradient")), "{id}: defs not moved out");
                let doc = format!("<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 {w} {h}\"><defs>{}</defs>{body}</svg>", c.defs);
                assert!(crate::svgtext::check(&doc).is_ok(), "{id} ({lang}) does not parse");
                assert!(body.matches('<').count() >= 3, "{id} is nearly empty");
            }
        }
        assert!(content("blank", 800.0, 600.0, "en").is_none());
        assert!(content("mobile", 390.0, 844.0, "ko").unwrap().body.contains("검색"));
        assert!(content("mobile", 390.0, 844.0, "en").unwrap().body.contains("Search"));
    }
}
