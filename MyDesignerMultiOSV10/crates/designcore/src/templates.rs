//! The start page's and the Templates panel's templates: whole designs, in Korean or English.
//! Each is built here from the element builders (el.rs), so they are always valid designs.

use crate::el::{chart, ellipse, emoji, frame, gradient, heading, icon, line, qr, radial, rect, shape, table, text, with};
use crate::model;
use serde::Serialize;
use serde_json::{json, Value};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Template {
    pub id: &'static str,
    pub name: String,
    pub category: &'static str,
    pub preset: &'static str,
    pub width: f64,
    pub height: f64,
    pub design: Value,
}

/// Korean or English.
#[derive(Clone, Copy)]
struct L(bool);

impl L {
    fn t<'a>(self, ko: &'a str, en: &'a str) -> &'a str {
        if self.0 {
            ko
        } else {
            en
        }
    }
}

const SERIF: &str = "Georgia, 'Times New Roman', serif";
const BLACK: &str = "'Arial Black', 'Segoe UI Black', Impact, sans-serif";
const SCRIPT: &str = "'Segoe Script', 'Brush Script MT', 'Apple Chancery', cursive";
const MONO: &str = "Consolas, 'Courier New', monospace";

fn font(v: Value, f: &str) -> Value {
    with(v, json!({ "font": f }))
}

fn bg(color: &str) -> Value {
    json!({ "color": color })
}

fn bg_grad(angle: f64, a: &str, b: &str) -> Value {
    json!({ "color": a, "gradient": gradient(angle, a, b) })
}

fn page(background: Value, elements: Vec<Value>) -> Value {
    let mut p = model::page(String::new(), "#ffffff");
    p["background"] = background;
    p["elements"] = Value::Array(elements);
    p
}

fn design(preset: &str, title: &str, pages: Vec<Value>) -> Value {
    let p = model::preset(preset).expect("a known preset");
    let mut d = model::new_design(p.width, p.height, p.unit, preset, title);
    d["pages"] = Value::Array(pages);
    model::normalize(d)
}

fn anim(v: Value, kind: &str, delay: f64) -> Value {
    with(v, json!({ "anim": { "kind": kind, "duration": 0.6, "delay": delay } }))
}

fn shadow(v: Value) -> Value {
    with(v, json!({ "shadow": { "x": 0, "y": 8, "blur": 24, "color": "rgba(0,0,0,0.25)" } }))
}

// ───────────────────────── social media

fn sale_post(l: L) -> Value {
    let (w, h) = (1080.0, 1080.0);
    design("instagramPost", l.t("여름 세일", "Summer sale"), vec![page(bg_grad(135.0, "#ff7a59", "#ffb347"), vec![
        ellipse(-160.0, -160.0, 520.0, 520.0, "rgba(255,255,255,0.18)"),
        ellipse(760.0, 700.0, 480.0, 480.0, "rgba(255,255,255,0.14)"),
        font(heading(80.0, 250.0, w - 160.0, 160.0, l.t("여름 세일", "SUMMER SALE"), 130.0, "#ffffff"), BLACK),
        with(shape("roundrect", 290.0, 470.0, 500.0, 170.0, "#ffffff"), json!({ "radius": 40, "text": l.t("최대 50%", "UP TO 50%"), "size": 76, "color": "#ff6a3d", "bold": true })),
        heading(80.0, 700.0, w - 160.0, 60.0, l.t("7월 1일 – 7월 31일 · 전 품목", "July 1 – 31 · Every item"), 40.0, "#fff4e8"),
        emoji(110.0, 820.0, 130.0, "☀️"),
        emoji(840.0, 110.0, 130.0, "🌴"),
        with(text(80.0, h - 110.0, w - 160.0, 50.0, "www.example.com", 30.0, "#ffffff"), json!({ "align": "center" })),
    ])])
}

fn quote_post(l: L) -> Value {
    let (w, h) = (1080.0, 1080.0);
    design("instagramPost", l.t("명언 카드", "Quote card"), vec![page(bg("#f4efe6"), vec![
        rect(60.0, 60.0, w - 120.0, h - 120.0, "#ffffff"),
        with(rect(60.0, 60.0, w - 120.0, h - 120.0, ""), json!({ "stroke": "#c8b89a", "strokeWidth": 3 })),
        font(with(text(120.0, 160.0, 200.0, 220.0, "“", 260.0, "#c8a165"), json!({ "lineHeight": 1.0 })), SERIF),
        font(with(text(140.0, 360.0, w - 280.0, 360.0, l.t("작은 기회로부터 종종\n위대한 업적이 시작된다.", "Small opportunities are often\nthe beginning of great enterprises."), 58.0, "#2d2a26"), json!({ "align": "center", "italic": true, "lineHeight": 1.4 })), SERIF),
        line(440.0, 790.0, 640.0, 790.0, "#c8a165", 3.0),
        with(text(140.0, 820.0, w - 280.0, 50.0, l.t("데모스테네스", "Demosthenes"), 34.0, "#8a7a62"), json!({ "align": "center", "letterSpacing": 4, "case": "upper" })),
    ])])
}

fn product_post(l: L) -> Value {
    let (w, h) = (1080.0, 1080.0);
    design("instagramPost", l.t("신제품 소개", "New product"), vec![page(bg("#0f172a"), vec![
        with(ellipse(240.0, 180.0, 600.0, 600.0, ""), json!({ "fill": radial("#38bdf8", "#0f172a") })),
        with(frame(330.0, 270.0, 420.0, 420.0, "ellipse"), json!({ "stroke": "#7dd3fc", "strokeWidth": 6 })),
        font(heading(60.0, 760.0, w - 120.0, 100.0, l.t("새로운 시작", "MEET THE NEW"), 80.0, "#ffffff"), BLACK),
        heading(60.0, 870.0, w - 120.0, 60.0, l.t("지금 바로 만나보세요", "Available now in every store"), 36.0, "#7dd3fc"),
        with(text(60.0, 60.0, 400.0, 50.0, l.t("브랜드", "BRAND"), 32.0, "#7dd3fc"), json!({ "bold": true, "letterSpacing": 8 })),
        with(shape("star", w - 170.0, 60.0, 110.0, 110.0, "#facc15"), json!({ "text": "NEW", "size": 26, "bold": true, "color": "#0f172a" })),
        rect(0.0, h - 16.0, w, 16.0, "#38bdf8"),
    ])])
}

fn announcement_post(l: L) -> Value {
    let (w, _h) = (1080.0, 1080.0);
    design("instagramPost", l.t("공지사항", "Announcement"), vec![page(bg_grad(90.0, "#6d28d9", "#db2777"), vec![
        with(shape("speech", 120.0, 170.0, 840.0, 520.0, "#ffffff"), json!({ "text": l.t("중요한 소식이\n있어요!", "We have\nbig news!"), "size": 96, "bold": true, "color": "#6d28d9" })),
        heading(80.0, 780.0, w - 160.0, 70.0, l.t("자세한 내용은 프로필 링크에서", "Find out more – link in bio"), 42.0, "#ffffff"),
        emoji(860.0, 110.0, 120.0, "📣"),
        icon(110.0, 880.0, 80.0, "heart", "#ffffff"),
        icon(220.0, 880.0, 80.0, "chat", "#ffffff"),
        icon(330.0, 880.0, 80.0, "send", "#ffffff"),
    ])])
}

fn recipe_post(l: L) -> Value {
    let (w, _h) = (1080.0, 1350.0);
    design("instagramPortrait", l.t("레시피 카드", "Recipe card"), vec![page(bg("#fff7ed"), vec![
        with(frame(0.0, 0.0, w, 560.0, "rect"), json!({ "name": l.t("요리 사진", "Dish photo") })),
        with(shape("roundrect", 80.0, 500.0, w - 160.0, 120.0, "#ea580c"), json!({ "radius": 60, "text": l.t("토마토 파스타", "Tomato pasta"), "size": 60, "bold": true, "color": "#ffffff" })),
        with(text(90.0, 680.0, 420.0, 50.0, l.t("재료", "INGREDIENTS"), 36.0, "#9a3412"), json!({ "bold": true, "letterSpacing": 3 })),
        with(text(90.0, 740.0, 420.0, 400.0, l.t("파스타 200g\n토마토 4개\n마늘 2쪽\n올리브유\n바질", "200 g pasta\n4 tomatoes\n2 cloves garlic\nOlive oil\nBasil"), 32.0, "#431407"), json!({ "list": "bullet", "lineHeight": 1.6 })),
        with(text(560.0, 680.0, 430.0, 50.0, l.t("만드는 법", "METHOD"), 36.0, "#9a3412"), json!({ "bold": true, "letterSpacing": 3 })),
        with(text(560.0, 740.0, 430.0, 460.0, l.t("면을 삶는다\n소스를 졸인다\n면과 소스를 섞는다\n바질로 장식한다", "Boil the pasta\nSimmer the sauce\nToss together\nTop with basil"), 32.0, "#431407"), json!({ "list": "number", "lineHeight": 1.6 })),
        emoji(900.0, 1180.0, 110.0, "🍝"),
    ])])
}

fn story_event(l: L) -> Value {
    let (w, h) = (1080.0, 1920.0);
    design("story", l.t("이벤트 스토리", "Event story"), vec![page(bg_grad(160.0, "#111827", "#4338ca"), vec![
        with(shape("blob", -200.0, -120.0, 900.0, 900.0, "#6366f1"), json!({ "opacity": 0.5 })),
        with(shape("blob", 500.0, 1300.0, 800.0, 800.0, "#ec4899"), json!({ "opacity": 0.45, "rot": 40 })),
        anim(font(heading(80.0, 620.0, w - 160.0, 340.0, l.t("뮤직\n페스티벌", "MUSIC\nFESTIVAL"), 150.0, "#ffffff"), BLACK), "rise", 0.0),
        anim(heading(80.0, 1010.0, w - 160.0, 70.0, l.t("2026년 8월 15일 · 시청 광장", "August 15, 2026 · City Square"), 44.0, "#c7d2fe"), "fade", 0.4),
        anim(with(shape("roundrect", 290.0, 1180.0, 500.0, 130.0, "#ec4899"), json!({ "radius": 65, "text": l.t("예매하기", "GET TICKETS"), "size": 48, "bold": true, "color": "#ffffff" })), "pop", 0.8),
        emoji(470.0, 380.0, 140.0, "🎸"),
        with(text(80.0, h - 160.0, w - 160.0, 50.0, "@yourfestival", 36.0, "#c7d2fe"), json!({ "align": "center" })),
    ])])
}

fn story_tips(l: L) -> Value {
    let (w, _h) = (1080.0, 1920.0);
    let tips = [l.t("물을 충분히 마셔요", "Drink enough water"), l.t("매일 30분 걸어요", "Walk 30 minutes a day"), l.t("일찍 잠자리에 들어요", "Go to bed early")];
    let mut els = vec![
        rect(0.0, 0.0, w, 560.0, "#16a34a"),
        heading(80.0, 230.0, w - 160.0, 220.0, l.t("건강한 습관\n3가지", "3 healthy\nhabits"), 110.0, "#ffffff"),
    ];
    for (i, tip) in tips.iter().enumerate() {
        let y = 700.0 + i as f64 * 360.0;
        els.push(with(shape("ellipse", 90.0, y, 200.0, 200.0, "#dcfce7"), json!({ "text": format!("{}", i + 1), "size": 90, "bold": true, "color": "#16a34a" })));
        els.push(with(text(330.0, y + 55.0, 680.0, 100.0, tip, 58.0, "#14532d"), json!({ "bold": true })));
    }
    design("story", l.t("팁 스토리", "Tips story"), vec![page(bg("#f0fdf4"), els)])
}

fn facebook_cover(l: L) -> Value {
    let (w, h) = (1640.0, 624.0);
    design("facebookCover", l.t("페이스북 커버", "Facebook cover"), vec![page(bg_grad(0.0, "#0ea5e9", "#22d3ee"), vec![
        with(shape("wave", 0.0, h - 220.0, w, 220.0, "#ffffff"), json!({ "opacity": 0.25 })),
        with(shape("wave", 0.0, h - 150.0, w, 150.0, "#ffffff"), json!({ "opacity": 0.35, "flipX": true })),
        font(with(text(560.0, 170.0, 1000.0, 130.0, l.t("푸른 바다 카페", "Blue Ocean Café"), 100.0, "#ffffff"), json!({ "bold": true })), SERIF),
        with(text(560.0, 310.0, 1000.0, 60.0, l.t("매일 오전 8시 – 오후 10시 · 바닷가 1번길", "Open daily 8 am – 10 pm · 1 Seaside Road"), 38.0, "#e0f2fe"), json!({})),
        emoji(250.0, 150.0, 220.0, "☕"),
    ])])
}

fn youtube_thumbnail(l: L) -> Value {
    let (_w, h) = (1280.0, 720.0);
    design("youtubeThumbnail", l.t("유튜브 썸네일", "Video thumbnail"), vec![page(bg("#facc15"), vec![
        with(frame(640.0, 0.0, 640.0, h, "rect"), json!({ "name": l.t("사진", "Photo") })),
        with(shape("parallelogram", 560.0, 0.0, 200.0, h, "#facc15"), json!({})),
        font(with(text(60.0, 120.0, 640.0, 360.0, l.t("10분 만에\n배우는\n디자인", "LEARN\nDESIGN IN\n10 MINUTES"), 92.0, "#111111"), json!({ "lineHeight": 1.05, "effect": { "kind": "lift" } })), BLACK),
        with(shape("roundrect", 60.0, 540.0, 360.0, 100.0, "#ef4444"), json!({ "radius": 20, "text": l.t("초보자용", "BEGINNERS"), "size": 44, "bold": true, "color": "#ffffff" })),
        shadow(with(shape("arrowRight", 470.0, 545.0, 160.0, 90.0, "#111111"), json!({}))),
    ])])
}

fn gaming_thumbnail(l: L) -> Value {
    let (w, h) = (1280.0, 720.0);
    design("youtubeThumbnail", l.t("게임 썸네일", "Gaming thumbnail"), vec![page(bg_grad(135.0, "#0f0c29", "#302b63"), vec![
        with(shape("lightning", 950.0, 60.0, 260.0, 520.0, "#22d3ee"), json!({ "opacity": 0.9 })),
        font(with(text(60.0, 160.0, 900.0, 300.0, l.t("최종 보스\n공략!", "FINAL BOSS\nDEFEATED!"), 120.0, "#ffffff"), json!({ "lineHeight": 1.0, "effect": { "kind": "neon", "color": "#a855f7" } })), BLACK),
        with(text(60.0, 520.0, 800.0, 80.0, l.t("에피소드 12", "EPISODE 12"), 56.0, "#22d3ee"), json!({ "bold": true, "letterSpacing": 10 })),
        emoji(1000.0, 500.0, 170.0, "🎮"),
        rect(0.0, h - 20.0, w, 20.0, "#a855f7"),
    ])])
}

// ───────────────────────── presentations

fn pitch_deck(l: L) -> Value {
    let (w, _h) = (1920.0, 1080.0);
    let accent = "#4f46e5";
    let title = |t: &str| with(text(120.0, 90.0, w - 240.0, 110.0, t, 72.0, "#111827"), json!({ "bold": true }));
    let bar = || rect(120.0, 215.0, 140.0, 10.0, accent);
    let mut pages = vec![page(bg_grad(135.0, "#312e81", "#4f46e5"), vec![
        with(ellipse(1250.0, -250.0, 900.0, 900.0, "rgba(255,255,255,0.08)"), json!({})),
        anim(font(with(text(160.0, 360.0, 1300.0, 200.0, l.t("미래를 그리는 회사", "Building the Future"), 120.0, "#ffffff"), json!({ "bold": true })), BLACK), "rise", 0.0),
        anim(with(text(160.0, 580.0, 1300.0, 80.0, l.t("투자 제안서 · 2026", "Investor presentation · 2026"), 48.0, "#c7d2fe"), json!({})), "fade", 0.3),
        line(160.0, 700.0, 520.0, 700.0, "#a5b4fc", 6.0),
    ])];
    pages.push(page(bg("#ffffff"), vec![
        title(l.t("문제", "The problem")),
        bar(),
        anim(with(text(120.0, 290.0, 1000.0, 500.0, l.t("사람들은 매일 2시간을 반복 작업에 씁니다.\n도구는 흩어져 있고 서로 연결되지 않습니다.\n작은 팀일수록 손해가 큽니다.", "People spend 2 hours a day on repetitive work.\nTools are scattered and do not talk to each other.\nSmall teams lose the most."), 44.0, "#374151"), json!({ "list": "bullet", "lineHeight": 1.7 })), "fade", 0.2),
        with(frame(1240.0, 260.0, 560.0, 640.0, "roundrect"), json!({ "radius": 40 })),
    ]));
    pages.push(page(bg("#ffffff"), vec![
        title(l.t("시장 규모", "Market size")),
        bar(),
        anim(chart(120.0, 290.0, 1000.0, 650.0, "column", &["2023", "2024", "2025", "2026"], json!([{ "name": l.t("매출(억)", "Revenue ($M)"), "values": [12, 28, 51, 96] }]), &[accent]), "rise", 0.2),
        with(shape("roundrect", 1240.0, 320.0, 560.0, 260.0, "#eef2ff"), json!({ "radius": 30, "text": l.t("연 성장률\n180%", "Yearly growth\n180%"), "size": 56, "bold": true, "color": accent })),
        with(shape("roundrect", 1240.0, 620.0, 560.0, 260.0, "#fef3c7"), json!({ "radius": 30, "text": l.t("고객 수\n12,000+", "Customers\n12,000+"), "size": 56, "bold": true, "color": "#b45309" })),
    ]));
    pages.push(page(bg("#ffffff"), vec![
        title(l.t("팀", "Our team")),
        bar(),
        with(frame(200.0, 330.0, 360.0, 360.0, "ellipse"), json!({})),
        with(frame(780.0, 330.0, 360.0, 360.0, "ellipse"), json!({})),
        with(frame(1360.0, 330.0, 360.0, 360.0, "ellipse"), json!({})),
        heading(180.0, 720.0, 400.0, 60.0, l.t("김하늘 · CEO", "Alex Kim · CEO"), 40.0, "#111827"),
        heading(760.0, 720.0, 400.0, 60.0, l.t("이바다 · CTO", "Sam Lee · CTO"), 40.0, "#111827"),
        heading(1340.0, 720.0, 400.0, 60.0, l.t("박별 · 디자인", "Jo Park · Design"), 40.0, "#111827"),
    ]));
    pages.push(page(bg("#111827"), vec![
        anim(font(heading(120.0, 380.0, w - 240.0, 180.0, l.t("감사합니다", "Thank you"), 140.0, "#ffffff"), BLACK), "pop", 0.0),
        heading(120.0, 600.0, w - 240.0, 70.0, "hello@example.com", 44.0, "#a5b4fc"),
        qr(w / 2.0 - 90.0, 730.0, 180.0, "https://example.com"),
    ]));
    for p in pages.iter_mut().skip(1) {
        p["transition"] = json!("slide");
    }
    pages[0]["notes"] = json!(l.t("인사하고 회사 이름을 소개합니다.", "Say hello and introduce the company."));
    design("presentation", l.t("투자 제안서", "Pitch deck"), pages)
}

fn lesson_deck(l: L) -> Value {
    let (_w, h) = (1920.0, 1080.0);
    let cream = "#fdf6e3";
    let green = "#2f855a";
    let pages = vec![
        page(bg(cream), vec![
            rect(0.0, 0.0, 70.0, h, green),
            font(with(text(200.0, 330.0, 1400.0, 180.0, l.t("광합성의 원리", "How Photosynthesis Works"), 104.0, "#22543d"), json!({ "bold": true })), SERIF),
            with(text(200.0, 540.0, 1400.0, 70.0, l.t("과학 · 5학년 · 3단원", "Science · Grade 5 · Unit 3"), 44.0, "#68a07c"), json!({})),
            emoji(1500.0, 620.0, 280.0, "🌿"),
        ]),
        page(bg(cream), vec![
            rect(0.0, 0.0, 70.0, h, green),
            font(with(text(200.0, 100.0, 1400.0, 110.0, l.t("필요한 것", "What a plant needs"), 72.0, "#22543d"), json!({ "bold": true })), SERIF),
            with(shape("ellipse", 260.0, 330.0, 360.0, 360.0, "#fefcbf"), json!({ "text": l.t("햇빛", "Sunlight"), "size": 52, "bold": true, "color": "#975a16" })),
            with(shape("ellipse", 780.0, 330.0, 360.0, 360.0, "#bee3f8"), json!({ "text": l.t("물", "Water"), "size": 52, "bold": true, "color": "#2c5282" })),
            with(shape("ellipse", 1300.0, 330.0, 360.0, 360.0, "#e9d8fd"), json!({ "text": l.t("이산화탄소", "CO₂"), "size": 52, "bold": true, "color": "#553c9a" })),
            with(shape("cross", 650.0, 470.0, 100.0, 100.0, green), json!({})),
            with(shape("cross", 1170.0, 470.0, 100.0, 100.0, green), json!({})),
        ]),
        page(bg(cream), vec![
            rect(0.0, 0.0, 70.0, h, green),
            font(with(text(200.0, 100.0, 1400.0, 110.0, l.t("정리", "Summary"), 72.0, "#22543d"), json!({ "bold": true })), SERIF),
            table(200.0, 280.0, 1500.0, &[&[l.t("단계", "Step"), l.t("일어나는 일", "What happens")], &["1", l.t("잎이 햇빛을 받는다", "Leaves catch sunlight")], &["2", l.t("뿌리가 물을 흡수한다", "Roots take up water")], &["3", l.t("포도당과 산소가 만들어진다", "Sugar and oxygen are made")]], 40.0, green),
        ]),
    ];
    design("presentation", l.t("수업 자료", "Lesson"), pages)
}

fn report_deck(l: L) -> Value {
    let (w, _h) = (1920.0, 1080.0);
    let navy = "#0b2545";
    let pages = vec![
        page(bg(navy), vec![
            with(text(140.0, 380.0, 1300.0, 160.0, l.t("2분기 실적 보고", "Q2 Results"), 110.0, "#ffffff"), json!({ "bold": true })),
            with(text(140.0, 560.0, 1300.0, 70.0, l.t("영업팀 · 2026년 7월", "Sales team · July 2026"), 44.0, "#8da9c4"), json!({})),
            rect(140.0, 340.0, 200.0, 12.0, "#13c4a3"),
        ]),
        page(bg("#ffffff"), vec![
            with(text(120.0, 80.0, w - 240.0, 100.0, l.t("지역별 매출", "Revenue by region"), 64.0, navy), json!({ "bold": true })),
            chart(120.0, 220.0, 820.0, 720.0, "donut", &[l.t("서울", "North"), l.t("부산", "South"), l.t("대구", "East"), l.t("광주", "West")], json!([{ "name": "", "values": [42, 23, 19, 16] }]), &["#0b2545", "#13c4a3", "#8da9c4", "#eef4ed"]),
            chart(1000.0, 220.0, 820.0, 720.0, "line", &["4", "5", "6"], json!([{ "name": "2025", "values": [30, 34, 33] }, { "name": "2026", "values": [36, 41, 47] }]), &["#8da9c4", "#13c4a3"]),
        ]),
    ];
    design("presentation", l.t("실적 보고서", "Quarterly report"), pages)
}

// ───────────────────────── print

fn event_poster(l: L) -> Value {
    let (w, h) = (1728.0, 2304.0);
    design("poster", l.t("행사 포스터", "Event poster"), vec![page(bg("#fde047"), vec![
        with(shape("star8", -300.0, -300.0, 1100.0, 1100.0, "#facc15"), json!({})),
        with(shape("ring", 1050.0, 1500.0, 1000.0, 1000.0, "#111111"), json!({ "opacity": 0.08 })),
        font(with(text(140.0, 520.0, w - 280.0, 700.0, l.t("디자인\n위크\n2026", "DESIGN\nWEEK\n2026"), 230.0, "#111111"), json!({ "lineHeight": 0.95 })), BLACK),
        rect(140.0, 1340.0, 600.0, 16.0, "#111111"),
        with(text(140.0, 1420.0, 1200.0, 300.0, l.t("9월 12–14일\n시립 미술관\n무료 입장", "September 12–14\nCity Art Museum\nFree entry"), 84.0, "#111111"), json!({ "bold": true, "lineHeight": 1.35 })),
        qr(w - 440.0, h - 440.0, 300.0, "https://example.com/design-week"),
        with(text(140.0, h - 260.0, 1000.0, 80.0, "example.com/design-week", 54.0, "#111111"), json!({})),
    ])])
}

fn concert_poster(l: L) -> Value {
    let (w, _h) = (1728.0, 2304.0);
    design("poster", l.t("공연 포스터", "Concert poster"), vec![page(bg_grad(180.0, "#1e1b4b", "#831843"), vec![
        with(ellipse(364.0, 300.0, 1000.0, 1000.0, ""), json!({ "fill": radial("#f472b6", "rgba(131,24,67,0)") })),
        emoji(664.0, 560.0, 400.0, "🎷"),
        font(heading(100.0, 1360.0, w - 200.0, 260.0, l.t("재즈의 밤", "JAZZ NIGHT"), 220.0, "#ffffff"), SERIF),
        heading(100.0, 1660.0, w - 200.0, 100.0, l.t("10월 3일 토요일 저녁 8시", "Saturday, October 3 · 8 PM"), 72.0, "#fbcfe8"),
        heading(100.0, 1800.0, w - 200.0, 80.0, l.t("블루노트 홀", "The Blue Note Hall"), 60.0, "#f9a8d4"),
        line(564.0, 1960.0, 1164.0, 1960.0, "#fbcfe8", 4.0),
    ])])
}

fn flyer(l: L) -> Value {
    let (w, h) = (816.0, 1056.0);
    design("flyer", l.t("전단지", "Flyer"), vec![page(bg("#ffffff"), vec![
        with(frame(0.0, 0.0, w, 420.0, "rect"), json!({})),
        with(shape("wave", 0.0, 340.0, w, 120.0, "#ffffff"), json!({})),
        font(heading(60.0, 470.0, w - 120.0, 90.0, l.t("요가 클래스", "Yoga Classes"), 72.0, "#7c3aed"), SERIF),
        heading(60.0, 570.0, w - 120.0, 40.0, l.t("모든 수준 환영 · 첫 수업 무료", "All levels welcome · First class free"), 26.0, "#6b7280"),
        with(text(110.0, 660.0, 300.0, 200.0, l.t("월·수·금\n오전 7시\n오후 7시", "Mon · Wed · Fri\n7:00 AM\n7:00 PM"), 26.0, "#374151"), json!({ "lineHeight": 1.6 })),
        icon(80.0, 900.0, 36.0, "phone", "#7c3aed"),
        with(text(130.0, 902.0, 300.0, 40.0, "010-1234-5678", 24.0, "#374151"), json!({})),
        icon(450.0, 900.0, 36.0, "location", "#7c3aed"),
        with(text(500.0, 902.0, 280.0, 40.0, l.t("행복로 12", "12 Peace St."), 24.0, "#374151"), json!({})),
        with(shape("ellipse", 470.0, 640.0, 250.0, 250.0, "#ede9fe"), json!({ "text": l.t("월 49,000원", "$39\n/month"), "size": 34, "bold": true, "color": "#7c3aed" })),
        rect(0.0, h - 30.0, w, 30.0, "#7c3aed"),
    ])])
}

fn business_card(l: L) -> Value {
    let (w, h) = (336.0, 192.0);
    let front = page(bg("#111827"), vec![
        rect(0.0, h - 8.0, w, 8.0, "#f59e0b"),
        font(with(text(24.0, 40.0, 290.0, 40.0, l.t("김디자인", "Jordan Lee"), 26.0, "#ffffff"), json!({ "bold": true })), SERIF),
        with(text(24.0, 80.0, 290.0, 24.0, l.t("그래픽 디자이너", "Graphic designer"), 13.0, "#f59e0b"), json!({ "letterSpacing": 2, "case": "upper" })),
        with(text(24.0, 120.0, 290.0, 60.0, "010-1234-5678\nhello@example.com", 11.0, "#d1d5db"), json!({ "lineHeight": 1.5 })),
    ]);
    let back = page(bg("#f59e0b"), vec![
        font(heading(20.0, 70.0, w - 40.0, 50.0, l.t("디자인 스튜디오", "STUDIO"), 32.0, "#111827"), BLACK),
        with(text(20.0, 125.0, w - 40.0, 20.0, "www.example.com", 11.0, "#111827"), json!({ "align": "center" })),
    ]);
    design("businessCard", l.t("명함", "Business card"), vec![front, back])
}

fn invitation(l: L) -> Value {
    let (w, h) = (480.0, 672.0);
    design("invitation", l.t("초대장", "Invitation"), vec![page(bg("#fffaf5"), vec![
        with(rect(24.0, 24.0, w - 48.0, h - 48.0, ""), json!({ "stroke": "#d4a373", "strokeWidth": 2 })),
        with(rect(34.0, 34.0, w - 68.0, h - 68.0, ""), json!({ "stroke": "#d4a373", "strokeWidth": 1 })),
        emoji(200.0, 70.0, 80.0, "💐"),
        with(text(40.0, 170.0, w - 80.0, 30.0, l.t("여러분을 초대합니다", "You are invited to"), 18.0, "#8d6e63"), json!({ "align": "center", "letterSpacing": 3 })),
        font(heading(40.0, 210.0, w - 80.0, 140.0, l.t("민준 & 서연\n결혼식", "Emma & Noah's\nWedding"), 46.0, "#5d4037"), SCRIPT),
        heading(40.0, 390.0, w - 80.0, 30.0, l.t("2026년 10월 10일 토요일 오후 1시", "Saturday, October 10, 2026 · 1 PM"), 17.0, "#5d4037"),
        with(text(40.0, 430.0, w - 80.0, 60.0, l.t("그랜드 가든 홀\n서울시 행복구 꽃길 7", "The Grand Garden Hall\n7 Flower Lane"), 15.0, "#8d6e63"), json!({ "align": "center", "lineHeight": 1.5 })),
        line(180.0, 530.0, 300.0, 530.0, "#d4a373", 1.5),
        with(text(40.0, 550.0, w - 80.0, 30.0, l.t("참석 여부를 알려주세요", "Kindly reply by September 1"), 14.0, "#8d6e63"), json!({ "align": "center", "italic": true })),
    ])])
}

fn certificate(l: L) -> Value {
    let (w, h) = (1056.0, 816.0);
    design("certificate", l.t("수료증", "Certificate"), vec![page(bg("#ffffff"), vec![
        with(rect(30.0, 30.0, w - 60.0, h - 60.0, ""), json!({ "stroke": "#1e3a8a", "strokeWidth": 10 })),
        with(rect(50.0, 50.0, w - 100.0, h - 100.0, ""), json!({ "stroke": "#b8860b", "strokeWidth": 2 })),
        font(heading(80.0, 110.0, w - 160.0, 80.0, l.t("수 료 증", "CERTIFICATE"), 64.0, "#1e3a8a"), SERIF),
        heading(80.0, 200.0, w - 160.0, 30.0, l.t("이 증서를 다음 분께 드립니다", "This certificate is presented to"), 22.0, "#6b7280"),
        font(heading(80.0, 260.0, w - 160.0, 90.0, l.t("홍길동", "Taylor Morgan"), 64.0, "#b8860b"), SCRIPT),
        line(250.0, 360.0, w - 250.0, 360.0, "#b8860b", 2.0),
        with(text(150.0, 390.0, w - 300.0, 90.0, l.t("위 사람은 디자인 기초 과정(40시간)을\n성실히 마쳤으므로 이 증서를 드립니다.", "for successfully completing the 40-hour\nFoundations of Design course."), 22.0, "#374151"), json!({ "align": "center", "lineHeight": 1.6 })),
        with(shape("badge", w / 2.0 - 70.0, 520.0, 140.0, 140.0, "#b8860b"), json!({ "text": "2026", "size": 26, "bold": true, "color": "#ffffff" })),
        line(140.0, 650.0, 380.0, 650.0, "#374151", 1.0),
        line(w - 380.0, 650.0, w - 140.0, 650.0, "#374151", 1.0),
        heading(140.0, 660.0, 240.0, 30.0, l.t("원장", "Director"), 18.0, "#374151"),
        heading(w - 380.0, 660.0, 240.0, 30.0, l.t("날짜", "Date"), 18.0, "#374151"),
    ])])
}

fn resume(l: L) -> Value {
    let p = model::preset("resume").expect("resume");
    let (w, h) = (p.width, p.height);
    let side = 270.0;
    design("resume", l.t("이력서", "Resume"), vec![page(bg("#ffffff"), vec![
        rect(0.0, 0.0, side, h, "#1f2937"),
        with(frame(55.0, 50.0, 160.0, 160.0, "ellipse"), json!({ "stroke": "#ffffff", "strokeWidth": 4 })),
        with(text(30.0, 250.0, side - 60.0, 30.0, l.t("연락처", "CONTACT"), 16.0, "#9ca3af"), json!({ "bold": true, "letterSpacing": 3 })),
        with(text(30.0, 285.0, side - 60.0, 110.0, "010-1234-5678\nme@example.com\nexample.com", 13.0, "#ffffff"), json!({ "lineHeight": 1.8 })),
        with(text(30.0, 420.0, side - 60.0, 30.0, l.t("기술", "SKILLS"), 16.0, "#9ca3af"), json!({ "bold": true, "letterSpacing": 3 })),
        with(text(30.0, 455.0, side - 60.0, 160.0, l.t("브랜딩\n편집 디자인\n일러스트\n사진", "Branding\nEditorial design\nIllustration\nPhotography"), 13.0, "#ffffff"), json!({ "list": "bullet", "lineHeight": 1.8 })),
        font(with(text(side + 40.0, 60.0, w - side - 80.0, 60.0, l.t("이지은", "Riley Chen"), 46.0, "#111827"), json!({ "bold": true })), SERIF),
        with(text(side + 40.0, 125.0, w - side - 80.0, 30.0, l.t("시니어 디자이너", "Senior designer"), 18.0, "#2563eb"), json!({ "letterSpacing": 2 })),
        line(side + 40.0, 175.0, w - 40.0, 175.0, "#e5e7eb", 2.0),
        with(text(side + 40.0, 200.0, 400.0, 30.0, l.t("경력", "EXPERIENCE"), 18.0, "#111827"), json!({ "bold": true, "letterSpacing": 2 })),
        with(text(side + 40.0, 240.0, w - side - 80.0, 300.0, l.t("2022–현재 · 스튜디오 하나 · 리드 디자이너\n브랜드 20여 개의 아이덴티티를 만들었습니다.\n\n2018–2022 · 크리에이티브 랩 · 디자이너\n잡지와 웹사이트를 디자인했습니다.", "2022–now · Studio One · Lead designer\nCreated identities for twenty brands.\n\n2018–2022 · Creative Lab · Designer\nDesigned magazines and websites."), 14.0, "#374151"), json!({ "lineHeight": 1.6 })),
        with(text(side + 40.0, 580.0, 400.0, 30.0, l.t("학력", "EDUCATION"), 18.0, "#111827"), json!({ "bold": true, "letterSpacing": 2 })),
        with(text(side + 40.0, 620.0, w - side - 80.0, 80.0, l.t("2014–2018 · 한국대학교 · 시각디자인 학사", "2014–2018 · State University · BA Visual Design"), 14.0, "#374151"), json!({ "lineHeight": 1.6 })),
    ])])
}

fn menu(l: L) -> Value {
    let p = model::preset("a4").expect("a4");
    let (w, h) = (p.width, p.height);
    let items: [(&str, &str, &str); 5] = [
        (l.t("아메리카노", "Americano"), l.t("진한 에스프레소와 물", "Rich espresso and hot water"), "4.5"),
        (l.t("카페라테", "Café latte"), l.t("부드러운 우유 거품", "Silky steamed milk"), "5.0"),
        (l.t("바닐라 라테", "Vanilla latte"), l.t("마다가스카르 바닐라", "Madagascar vanilla"), "5.5"),
        (l.t("말차 라테", "Matcha latte"), l.t("제주 유기농 말차", "Organic matcha"), "5.5"),
        (l.t("크루아상", "Croissant"), l.t("매일 아침 구운 빵", "Baked every morning"), "3.5"),
    ];
    let mut els = vec![
        rect(0.0, 0.0, w, 230.0, "#3e2723"),
        font(heading(40.0, 60.0, w - 80.0, 80.0, l.t("커피 하우스", "Coffee House"), 64.0, "#ffe0b2"), SCRIPT),
        heading(40.0, 150.0, w - 80.0, 30.0, l.t("메뉴", "MENU"), 22.0, "#d7ccc8"),
    ];
    for (i, (name, desc, price)) in items.iter().enumerate() {
        let y = 300.0 + i as f64 * 150.0;
        els.push(with(text(80.0, y, 450.0, 40.0, name, 30.0, "#3e2723"), json!({ "bold": true })));
        els.push(with(text(80.0, y + 45.0, 450.0, 30.0, desc, 18.0, "#8d6e63"), json!({ "italic": true })));
        els.push(with(text(w - 230.0, y, 150.0, 40.0, price, 30.0, "#3e2723"), json!({ "bold": true, "align": "right" })));
        els.push(with(line(80.0, y + 100.0, w - 80.0, y + 100.0, "#d7ccc8", 1.0), json!({ "dash": "dot" })));
    }
    els.push(emoji(w / 2.0 - 50.0, h - 160.0, 100.0, "☕"));
    design("a4", l.t("카페 메뉴판", "Café menu"), vec![page(bg("#fff8f0"), els)])
}

fn newsletter(l: L) -> Value {
    let p = model::preset("letter").expect("letter");
    let (w, _h) = (p.width, p.height);
    design("letter", l.t("소식지", "Newsletter"), vec![page(bg("#ffffff"), vec![
        rect(0.0, 0.0, w, 150.0, "#0f766e"),
        font(with(text(50.0, 40.0, 500.0, 70.0, l.t("우리 동네 소식", "Neighborhood News"), 46.0, "#ffffff"), json!({ "bold": true })), SERIF),
        with(text(w - 260.0, 60.0, 210.0, 30.0, l.t("2026년 가을호", "Fall 2026"), 18.0, "#ccfbf1"), json!({ "align": "right" })),
        with(frame(50.0, 190.0, 440.0, 300.0, "rect"), json!({})),
        with(text(520.0, 190.0, w - 570.0, 60.0, l.t("공원이 새로 문을 엽니다", "The park reopens"), 28.0, "#134e4a"), json!({ "bold": true })),
        with(text(520.0, 260.0, w - 570.0, 230.0, l.t("두 달간의 공사를 마치고 중앙 공원이 새 놀이터와 산책로와 함께 다시 문을 엽니다. 개장식은 토요일 오전 10시입니다.", "After two months of work the central park opens again with a new playground and walking paths. The opening is on Saturday at 10 am."), 16.0, "#374151"), json!({ "lineHeight": 1.6, "align": "justify" })),
        line(50.0, 530.0, w - 50.0, 530.0, "#99f6e4", 2.0),
        with(text(50.0, 560.0, w - 100.0, 40.0, l.t("이달의 일정", "Coming up"), 26.0, "#134e4a"), json!({ "bold": true })),
        table(50.0, 620.0, w - 100.0, &[&[l.t("날짜", "Date"), l.t("행사", "Event"), l.t("장소", "Place")], &["10/4", l.t("벼룩시장", "Flea market"), l.t("광장", "Square")], &["10/12", l.t("독서 모임", "Book club"), l.t("도서관", "Library")], &["10/25", l.t("가을 음악회", "Autumn concert"), l.t("공원", "Park")]], 16.0, "#0f766e"),
    ])])
}

// ───────────────────────── other

fn logo(l: L) -> Value {
    design("logo", l.t("로고", "Logo"), vec![page(bg("#ffffff"), vec![
        with(shape("hexagon", 150.0, 70.0, 200.0, 200.0, ""), json!({ "fill": gradient(135.0, "#06b6d4", "#3b82f6") })),
        icon(200.0, 120.0, 100.0, "leaf", "#ffffff"),
        font(heading(40.0, 300.0, 420.0, 70.0, l.t("그린랩", "GREENLAB"), 56.0, "#0f172a"), BLACK),
        with(text(40.0, 375.0, 420.0, 30.0, l.t("자연을 담은 기술", "Technology for nature"), 20.0, "#64748b"), json!({ "align": "center", "letterSpacing": 3 })),
    ])])
}

fn logo_badge(l: L) -> Value {
    design("logo", l.t("배지 로고", "Badge logo"), vec![page(bg("#fef3c7"), vec![
        with(shape("badge", 70.0, 70.0, 360.0, 360.0, "#7c2d12"), json!({})),
        with(ellipse(110.0, 110.0, 280.0, 280.0, ""), json!({ "stroke": "#fde68a", "strokeWidth": 3, "dash": "dash" })),
        font(with(text(100.0, 180.0, 300.0, 70.0, l.t("빵집", "BAKERY"), 48.0, "#fde68a"), json!({ "align": "center", "bold": true })), SERIF),
        with(text(100.0, 250.0, 300.0, 30.0, l.t("since 1998", "EST. 1998"), 20.0, "#fde68a"), json!({ "align": "center", "letterSpacing": 4 })),
        emoji(215.0, 120.0, 70.0, "🥐"),
    ])])
}

fn infographic(l: L) -> Value {
    let (w, _h) = (800.0, 2000.0);
    let colors = ["#2563eb", "#16a34a", "#f59e0b", "#dc2626"];
    let steps = [
        (l.t("계획", "Plan"), l.t("목표와 독자를 정합니다", "Choose the goal and the audience"), "target"),
        (l.t("자료 수집", "Collect"), l.t("숫자와 사실을 모읍니다", "Gather numbers and facts"), "search"),
        (l.t("디자인", "Design"), l.t("그림으로 이야기를 만듭니다", "Tell the story with pictures"), "brush"),
        (l.t("공유", "Share"), l.t("사람들에게 널리 알립니다", "Put it in front of people"), "send"),
    ];
    let mut els = vec![
        rect(0.0, 0.0, w, 360.0, "#0f172a"),
        font(heading(40.0, 110.0, w - 80.0, 160.0, l.t("인포그래픽\n만드는 4단계", "4 steps to a\ngreat infographic"), 64.0, "#ffffff"), BLACK),
    ];
    for (i, (title, body, ic)) in steps.iter().enumerate() {
        let y = 440.0 + i as f64 * 330.0;
        els.push(with(shape("ellipse", 60.0, y, 200.0, 200.0, colors[i]), json!({})));
        els.push(icon(110.0, y + 50.0, 100.0, ic, "#ffffff"));
        els.push(with(text(300.0, y + 40.0, 460.0, 60.0, &format!("{}. {}", i + 1, title), 44.0, colors[i]), json!({ "bold": true })));
        els.push(with(text(300.0, y + 110.0, 460.0, 80.0, body, 28.0, "#334155"), json!({ "lineHeight": 1.4 })));
        if i < 3 {
            els.push(with(line(160.0, y + 210.0, 160.0, y + 320.0, "#cbd5e1", 6.0), json!({ "dash": "dot" })));
        }
    }
    els.push(chart(60.0, 1780.0, 680.0, 180.0, "bar", &[l.t("시각 자료", "Visuals"), l.t("글만", "Text only")], json!([{ "name": l.t("기억률 %", "Recall %"), "values": [65, 10] }]), &["#2563eb"]));
    design("infographic", l.t("인포그래픽", "Infographic"), vec![page(bg("#f8fafc"), els)])
}

fn brainstorm(l: L) -> Value {
    let (w, h) = (3000.0, 2000.0);
    let note = |x: f64, y: f64, fill: &str, t: &str| shadow(with(shape("rect", x, y, 360.0, 360.0, fill), json!({ "text": t, "size": 40, "color": "#1f2937", "rot": 0 })));
    design("whiteboard", l.t("브레인스토밍", "Brainstorm"), vec![page(bg("#f8fafc"), vec![
        with(shape("ellipse", w / 2.0 - 300.0, h / 2.0 - 180.0, 600.0, 360.0, "#4f46e5"), json!({ "text": l.t("새 앱 아이디어", "New app ideas"), "size": 64, "bold": true, "color": "#ffffff" })),
        with(note(300.0, 250.0, "#fef08a", l.t("오프라인 모드", "Offline mode")), json!({ "rot": -4 })),
        with(note(1100.0, 180.0, "#bbf7d0", l.t("다크 테마", "Dark theme")), json!({ "rot": 3 })),
        with(note(2300.0, 280.0, "#fbcfe8", l.t("공유 기능", "Sharing")), json!({ "rot": -2 })),
        with(note(350.0, 1350.0, "#bfdbfe", l.t("음성 입력", "Voice input")), json!({ "rot": 2 })),
        with(note(2250.0, 1380.0, "#fed7aa", l.t("위젯", "Widgets")), json!({ "rot": -3 })),
        with(line(660.0, 520.0, 1220.0, 860.0, "#94a3b8", 6.0), json!({ "endCap": "arrow" })),
        with(line(1280.0, 540.0, 1400.0, 820.0, "#94a3b8", 6.0), json!({ "endCap": "arrow" })),
        with(line(2300.0, 600.0, 1800.0, 860.0, "#94a3b8", 6.0), json!({ "endCap": "arrow" })),
        with(line(710.0, 1400.0, 1220.0, 1150.0, "#94a3b8", 6.0), json!({ "endCap": "arrow" })),
        with(line(2250.0, 1500.0, 1800.0, 1150.0, "#94a3b8", 6.0), json!({ "endCap": "arrow" })),
        with(text(100.0, 60.0, 1200.0, 90.0, l.t("팀 회의 · 아이디어 모음", "Team meeting · ideas"), 64.0, "#334155"), json!({ "bold": true })),
    ])])
}

fn wallpaper(l: L) -> Value {
    let (w, h) = (1920.0, 1080.0);
    design("desktopWallpaper", l.t("바탕화면", "Desktop wallpaper"), vec![page(bg_grad(160.0, "#0f2027", "#2c5364"), vec![
        with(shape("moon", 1450.0, 120.0, 260.0, 260.0, "#fef9c3"), json!({ "shadow": { "x": 0, "y": 0, "blur": 60, "color": "rgba(254,249,195,0.6)" } })),
        with(shape("triangle", -200.0, 520.0, 1100.0, 560.0, "#1b3a4b"), json!({})),
        with(shape("triangle", 500.0, 420.0, 1300.0, 660.0, "#16313f"), json!({})),
        with(shape("triangle", 1200.0, 600.0, 1000.0, 480.0, "#122835"), json!({})),
        with(text(120.0, h - 200.0, 900.0, 80.0, l.t("오늘도 좋은 하루", "Have a good day"), 56.0, "#e0f2fe"), json!({ "letterSpacing": 6 })),
        emoji(300.0, 160.0, 40.0, "✨"),
        emoji(700.0, 90.0, 30.0, "✨"),
        emoji(1100.0, 230.0, 36.0, "✨"),
        with(rect(0.0, 0.0, w, 2.0, ""), json!({ "opacity": 0 })),
    ])])
}

fn web_banner(l: L) -> Value {
    design("webBanner", l.t("웹 배너", "Web banner"), vec![page(bg_grad(0.0, "#1d4ed8", "#9333ea"), vec![
        font(with(text(20.0, 18.0, 420.0, 54.0, l.t("겨울 할인 40%", "WINTER SALE 40%"), 38.0, "#ffffff"), json!({ "bold": true })), BLACK),
        with(shape("roundrect", 560.0, 22.0, 150.0, 46.0, "#facc15"), json!({ "radius": 23, "text": l.t("구매하기", "Shop now"), "size": 20, "bold": true, "color": "#1e1b4b" })),
        emoji(470.0, 15.0, 60.0, "❄️"),
    ])])
}

fn email_header(l: L) -> Value {
    design("emailHeader", l.t("메일 머리글", "Email header"), vec![page(bg("#ecfeff"), vec![
        with(ellipse(-60.0, -80.0, 260.0, 260.0, "#a5f3fc"), json!({})),
        with(ellipse(470.0, 90.0, 200.0, 200.0, "#67e8f9"), json!({})),
        font(with(text(160.0, 50.0, 400.0, 60.0, l.t("주간 소식", "Weekly update"), 44.0, "#0e7490"), json!({ "bold": true })), SERIF),
        with(text(160.0, 115.0, 400.0, 30.0, l.t("12월 둘째 주", "Week 50 · December"), 18.0, "#155e75"), json!({})),
    ])])
}

fn calendar_page(l: L) -> Value {
    let p = model::preset("a4Landscape").expect("a4Landscape");
    let (w, _h) = (p.width, p.height);
    let days = if l.0 { ["일", "월", "화", "수", "목", "금", "토"] } else { ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] };
    let mut rows: Vec<Vec<String>> = vec![days.iter().map(|d| d.to_string()).collect()];
    // December 2026 begins on a Tuesday.
    let mut day = 1;
    for week in 0..5 {
        let mut row = Vec::new();
        for d in 0..7 {
            if (week == 0 && d < 2) || day > 31 {
                row.push(String::new());
            } else {
                row.push(day.to_string());
                day += 1;
            }
        }
        rows.push(row);
    }
    let refs: Vec<Vec<&str>> = rows.iter().map(|r| r.iter().map(String::as_str).collect()).collect();
    let slices: Vec<&[&str]> = refs.iter().map(Vec::as_slice).collect();
    let mut t = table(60.0, 200.0, w - 120.0, &slices, 26.0, "#be123c");
    t = with(t, json!({ "align": "center", "h": 560 }));
    design("a4Landscape", l.t("달력", "Calendar"), vec![page(bg("#fff1f2"), vec![
        font(with(text(60.0, 60.0, 700.0, 100.0, l.t("2026년 12월", "December 2026"), 72.0, "#be123c"), json!({ "bold": true })), SERIF),
        emoji(w - 180.0, 50.0, 110.0, "🎄"),
        t,
    ])])
}

fn code_slide(l: L) -> Value {
    let (w, _h) = (1920.0, 1080.0);
    design("presentation", l.t("코드 슬라이드", "Code slide"), vec![page(bg("#0d1117"), vec![
        with(text(120.0, 90.0, w - 240.0, 100.0, l.t("한 줄로 정렬하기", "Sorting in one line"), 64.0, "#e6edf3"), json!({ "bold": true })),
        with(shape("roundrect", 120.0, 240.0, w - 240.0, 520.0, "#161b22"), json!({ "radius": 24, "stroke": "#30363d", "strokeWidth": 2 })),
        ellipse(160.0, 270.0, 24.0, 24.0, "#ff5f56"),
        ellipse(200.0, 270.0, 24.0, 24.0, "#ffbd2e"),
        ellipse(240.0, 270.0, 24.0, 24.0, "#27c93f"),
        font(with(text(170.0, 340.0, w - 340.0, 380.0, "const sorted = items\n  .filter((x) => x.active)\n  .sort((a, b) => a.name.localeCompare(b.name));", 44.0, "#7ee787"), json!({ "lineHeight": 1.6 })), MONO),
        with(text(120.0, 820.0, w - 240.0, 80.0, l.t("filter → sort: 새 배열을 돌려줍니다", "filter → sort: each returns a new array"), 40.0, "#8b949e"), json!({})),
    ])])
}

fn travel_pin(l: L) -> Value {
    let (w, h) = (1000.0, 1500.0);
    design("pinterestPin", l.t("여행 가이드", "Travel guide"), vec![page(bg("#ecfeff"), vec![
        with(frame(0.0, 0.0, w, 820.0, "rect"), json!({ "name": l.t("여행 사진", "Travel photo") })),
        with(shape("roundrect", 70.0, 740.0, w - 140.0, 170.0, "#0e7490"), json!({ "radius": 30, "text": l.t("제주 3일 여행", "3 days in Lisbon"), "size": 64, "bold": true, "color": "#ffffff" })),
        with(text(90.0, 960.0, w - 180.0, 360.0, l.t("첫날: 해안 도로와 오름\n둘째 날: 시장과 박물관\n셋째 날: 숲길 산책", "Day 1: the old town and the river\nDay 2: markets and museums\nDay 3: a walk by the sea"), 38.0, "#164e63"), json!({ "list": "number", "lineHeight": 1.7 })),
        icon(90.0, h - 150.0, 70.0, "pin", "#0e7490"),
        with(text(180.0, h - 140.0, 600.0, 50.0, l.t("저장해 두고 떠나세요", "Save it for your trip"), 34.0, "#0e7490"), json!({ "bold": true })),
        emoji(w - 190.0, h - 170.0, 110.0, "✈️"),
    ])])
}

fn channel_banner(l: L) -> Value {
    let (w, h) = (2560.0, 1440.0);
    design("youtubeBanner", l.t("채널 배너", "Channel banner"), vec![page(bg_grad(120.0, "#111827", "#7c3aed"), vec![
        ellipse(-300.0, -300.0, 1000.0, 1000.0, "rgba(255,255,255,0.06)"),
        ellipse(w - 700.0, h - 600.0, 900.0, 900.0, "rgba(255,255,255,0.06)"),
        font(heading(507.0, 560.0, 1546.0, 180.0, l.t("오늘의 요리 채널", "COOKING EVERY DAY"), 130.0, "#ffffff"), BLACK),
        heading(507.0, 760.0, 1546.0, 80.0, l.t("매주 화·금 새 영상", "New videos every Tuesday and Friday"), 56.0, "#ddd6fe"),
        emoji(560.0, 600.0, 110.0, "🍳"),
        icon(1880.0, 610.0, 100.0, "play", "#f472b6"),
    ])])
}

fn postcard(l: L) -> Value {
    let p = model::preset("postcard").expect("postcard");
    let (w, h) = (p.width, p.height);
    design("postcard", l.t("엽서", "Postcard"), vec![page(bg("#fef3c7"), vec![
        with(frame(w * 0.04, h * 0.06, w * 0.46, h * 0.88, "roundrect"), json!({ "name": l.t("사진", "Photo") })),
        font(with(text(w * 0.55, h * 0.1, w * 0.4, h * 0.2, l.t("안녕, 바다에서", "Greetings from the sea"), h * 0.08, "#b45309"), json!({ "bold": true })), SCRIPT),
        line(w * 0.55, h * 0.45, w * 0.95, h * 0.45, "#d97706", 1.0),
        line(w * 0.55, h * 0.6, w * 0.95, h * 0.6, "#d97706", 1.0),
        line(w * 0.55, h * 0.75, w * 0.95, h * 0.75, "#d97706", 1.0),
        with(rect(w * 0.83, h * 0.1, w * 0.12, h * 0.2, ""), json!({ "stroke": "#d97706", "strokeWidth": 1 })),
        emoji(w * 0.855, h * 0.13, h * 0.12, "🐚"),
    ])])
}

fn timeline_slide(l: L) -> Value {
    let (w, _h) = (1920.0, 1080.0);
    let steps = [
        (l.t("기획", "Plan"), l.t("1월", "Jan"), "#2563eb"),
        (l.t("설계", "Design"), l.t("3월", "Mar"), "#7c3aed"),
        (l.t("개발", "Build"), l.t("6월", "Jun"), "#db2777"),
        (l.t("출시", "Launch"), l.t("9월", "Sep"), "#ea580c"),
    ];
    let mut els = vec![
        with(text(120.0, 100.0, w - 240.0, 110.0, l.t("프로젝트 일정", "Project timeline"), 72.0, "#111827"), json!({ "bold": true })),
        line(220.0, 560.0, w - 220.0, 560.0, "#cbd5e1", 8.0),
    ];
    for (i, (name, when, color)) in steps.iter().enumerate() {
        let x = 220.0 + i as f64 * ((w - 440.0) / 3.0);
        els.push(with(ellipse(x - 60.0, 500.0, 120.0, 120.0, color), json!({ "text": (i + 1).to_string(), "size": 48, "bold": true, "color": "#ffffff" })));
        els.push(with(heading(x - 150.0, 660.0, 300.0, 70.0, name, 48.0, "#111827"), json!({})));
        els.push(with(heading(x - 150.0, 400.0, 300.0, 60.0, when, 40.0, color), json!({})));
    }
    design("presentation", l.t("프로젝트 일정", "Project timeline"), vec![page(bg("#f8fafc"), els)])
}

fn phone_wallpaper(l: L) -> Value {
    let (w, h) = (1080.0, 1920.0);
    design("phoneWallpaper", l.t("휴대폰 배경", "Phone wallpaper"), vec![page(bg_grad(200.0, "#fb7185", "#6366f1"), vec![
        ellipse(-200.0, 200.0, 700.0, 700.0, "rgba(255,255,255,0.12)"),
        ellipse(600.0, 1200.0, 700.0, 700.0, "rgba(255,255,255,0.10)"),
        with(shape("star", 440.0, 760.0, 200.0, 200.0, "#fef08a"), json!({})),
        font(heading(90.0, 1020.0, w - 180.0, 120.0, l.t("천천히, 꾸준히", "Slow and steady"), 84.0, "#ffffff"), SERIF),
        with(text(90.0, h - 220.0, w - 180.0, 60.0, "2026", 40.0, "#ffe4e6"), json!({ "align": "center", "letterSpacing": 12 })),
    ])])
}

// ───────────────────────── Korean portals: Naver and Daum

const NAVER: &str = "#03c75a";
const DAUM: &str = "#2f6bff";

fn center(v: Value) -> Value {
    with(v, json!({ "align": "center" }))
}

fn button(x: f64, y: f64, w: f64, h: f64, fill: &str, label: &str, size: f64, color: &str) -> Value {
    with(shape("pill", x, y, w, h, fill), json!({ "text": label, "size": size, "bold": true, "color": color }))
}

fn naver_blog_header(l: L) -> Value {
    design("naverBlogHeader", l.t("네이버 블로그 타이틀", "Naver blog header"), vec![page(bg_grad(20.0, "#e8fff1", "#b9f3d0"), vec![
        ellipse(700.0, -90.0, 360.0, 360.0, "rgba(3,199,90,0.18)"),
        ellipse(600.0, 170.0, 200.0, 200.0, "rgba(3,199,90,0.14)"),
        rect(60.0, 84.0, 8.0, 132.0, NAVER),
        with(text(92.0, 78.0, 600.0, 70.0, l.t("오늘도 기록하는 하루", "A day worth writing"), 50.0, "#14432a"), json!({ "bold": true })),
        text(94.0, 158.0, 560.0, 40.0, l.t("일상 · 여행 · 맛집 이야기", "Life · Travel · Good food"), 26.0, "#2f7d53"),
        emoji(770.0, 82.0, 120.0, "🌿"),
    ])])
}

fn naver_blog_thumbnail(l: L) -> Value {
    design("naverBlogThumbnail", l.t("네이버 블로그 썸네일", "Naver blog thumbnail"), vec![page(bg(NAVER), vec![
        frame(60.0, 60.0, 960.0, 560.0, "rect"),
        with(shape("roundrect", 60.0, 560.0, 960.0, 460.0, "#ffffff"), json!({ "radius": 36 })),
        button(110.0, 610.0, 220.0, 64.0, NAVER, l.t("맛집 리뷰", "Review"), 32.0, "#ffffff"),
        with(text(110.0, 700.0, 860.0, 200.0, l.t("줄 서서 먹는\n동네 맛집 BEST 5", "Five places worth\nstanding in line for"), 74.0, "#111827"), json!({ "bold": true, "lineHeight": 1.25 })),
        text(110.0, 920.0, 860.0, 50.0, l.t("직접 다녀온 솔직 후기", "An honest visit, no ads"), 34.0, "#6b7280"),
    ])])
}

fn naver_cafe_header(l: L) -> Value {
    design("naverCafeHeader", l.t("네이버 카페 대문", "Naver cafe header"), vec![page(bg_grad(0.0, "#065f46", "#03c75a"), vec![
        ellipse(-80.0, 120.0, 300.0, 300.0, "rgba(255,255,255,0.10)"),
        ellipse(900.0, -110.0, 320.0, 320.0, "rgba(255,255,255,0.12)"),
        center(heading(140.0, 66.0, 800.0, 80.0, l.t("함께 키우는 식물 모임", "Plants we grow together"), 58.0, "#ffffff")),
        center(text(140.0, 152.0, 800.0, 40.0, l.t("초보 집사도 환영해요", "Beginners are welcome"), 28.0, "#d1fae5")),
        button(430.0, 212.0, 220.0, 56.0, "#ffffff", l.t("가입 인사하기", "Say hello"), 26.0, "#047857"),
        emoji(60.0, 100.0, 90.0, "🪴"),
        emoji(930.0, 100.0, 90.0, "🌱"),
    ])])
}

fn naver_store_detail(l: L) -> Value {
    let w = 860.0;
    let mut els = vec![
        frame(0.0, 0.0, w, 760.0, "rect"),
        center(text(60.0, 810.0, w - 120.0, 44.0, "NEW ARRIVAL", 28.0, NAVER)),
        center(heading(60.0, 860.0, w - 120.0, 90.0, l.t("매일 쓰는 텀블러", "The everyday tumbler"), 64.0, "#111827")),
        center(text(60.0, 960.0, w - 120.0, 50.0, l.t("하루 종일 시원하게, 가볍게", "Cold all day, light in hand"), 30.0, "#6b7280")),
        rect(0.0, 1060.0, w, 560.0, "#f3faf6"),
    ];
    let points = [("snowflake", l.t("24시간 보냉", "Cold for 24 hours")), ("feather", l.t("280 g 초경량", "Only 280 g")), ("recycle", l.t("재활용 소재", "Recycled steel"))];
    for (i, (name, label)) in points.iter().enumerate() {
        let y = 1110.0 + i as f64 * 160.0;
        els.push(with(shape("roundrect", 70.0, y, 720.0, 132.0, "#ffffff"), json!({ "radius": 22 })));
        els.push(ellipse(100.0, y + 21.0, 90.0, 90.0, NAVER));
        els.push(icon(122.0, y + 43.0, 46.0, name, "#ffffff"));
        els.push(with(text(220.0, y + 40.0, 540.0, 56.0, label, 38.0, "#111827"), json!({ "bold": true })));
    }
    els.push(button(180.0, 1720.0, 500.0, 110.0, NAVER, l.t("지금 구매하기", "Buy now"), 42.0, "#ffffff"));
    els.push(center(text(60.0, 1870.0, w - 120.0, 40.0, l.t("오후 2시 전 주문 시 당일 발송", "Ships today when ordered by 2 pm"), 26.0, "#6b7280")));
    design("naverStoreDetail", l.t("스마트스토어 상세 페이지", "Smart store detail page"), vec![page(bg("#ffffff"), els)])
}

fn naver_store_thumbnail(l: L) -> Value {
    design("naverStoreThumbnail", l.t("스마트스토어 대표 이미지", "Smart store main picture"), vec![page(bg("#f4f6f5"), vec![
        with(frame(130.0, 110.0, 740.0, 640.0, "roundrect"), json!({ "radius": 40 })),
        with(shape("burst", 690.0, 40.0, 260.0, 260.0, "#ff4d4f"), json!({ "text": "30%", "size": 66, "bold": true, "color": "#ffffff" })),
        center(heading(60.0, 785.0, 880.0, 80.0, l.t("오늘만 특가", "Today only"), 64.0, "#111827")),
        button(290.0, 880.0, 420.0, 76.0, NAVER, l.t("무료 배송", "Free shipping"), 38.0, "#ffffff"),
    ])])
}

fn naver_place(l: L) -> Value {
    design("naverPlace", l.t("네이버 플레이스 소개", "Naver place card"), vec![page(bg("#ffffff"), vec![
        frame(0.0, 0.0, 640.0, 960.0, "rect"),
        rect(640.0, 0.0, 16.0, 960.0, NAVER),
        with(text(710.0, 110.0, 520.0, 80.0, l.t("카페 온기", "Cafe Warmth"), 64.0, "#111827"), json!({ "bold": true })),
        text(710.0, 205.0, 520.0, 90.0, l.t("골목 안쪽, 조용한\n로스터리 카페", "A quiet roastery\ndown the lane"), 32.0, "#4b5563"),
        icon(710.0, 390.0, 52.0, "clock", NAVER),
        text(785.0, 392.0, 450.0, 50.0, "10:00 – 21:00", 34.0, "#111827"),
        icon(710.0, 490.0, 52.0, "location", NAVER),
        text(785.0, 492.0, 450.0, 50.0, l.t("역에서 걸어서 3분", "3 minutes from the station"), 34.0, "#111827"),
        icon(710.0, 590.0, 52.0, "phone", NAVER),
        text(785.0, 592.0, 450.0, 50.0, "02-000-0000", 34.0, "#111827"),
        button(710.0, 750.0, 480.0, 100.0, NAVER, l.t("예약하기", "Book a table"), 40.0, "#ffffff"),
    ])])
}

fn daum_cafe_header(l: L) -> Value {
    design("daumCafeHeader", l.t("다음 카페 대문", "Daum cafe header"), vec![page(bg_grad(0.0, "#1e40af", "#38bdf8"), vec![
        with(shape("wave", 0.0, 190.0, 1100.0, 110.0, "rgba(255,255,255,0.25)"), json!({})),
        with(text(70.0, 62.0, 760.0, 84.0, l.t("주말 등산 클럽", "Weekend hiking club"), 62.0, "#ffffff"), json!({ "bold": true })),
        text(74.0, 156.0, 700.0, 44.0, l.t("이번 주도 정상에서 만나요", "See you at the top this week"), 30.0, "#e0f2fe"),
        shape("triangle", 800.0, 90.0, 260.0, 210.0, "#1e3a8a"),
        shape("triangle", 720.0, 150.0, 190.0, 150.0, "#1d4ed8"),
        ellipse(880.0, 30.0, 64.0, 64.0, "#fde047"),
    ])])
}

fn daum_cafe_notice(l: L) -> Value {
    let rules = [l.t("서로 존댓말을 써요", "Be polite to each other"), l.t("광고 글은 삭제돼요", "No advertisements"), l.t("궁금한 건 질문 게시판에", "Ask on the questions board"), l.t("사진 출처를 남겨요", "Credit your pictures")];
    let mut els = vec![
        rect(0.0, 0.0, 860.0, 260.0, DAUM),
        with(text(60.0, 70.0, 740.0, 50.0, l.t("카페 공지", "CAFE NOTICE"), 34.0, "#dbeafe"), json!({ "bold": true })),
        with(text(60.0, 122.0, 740.0, 90.0, l.t("꼭 읽어 주세요!", "Please read this"), 66.0, "#ffffff"), json!({ "bold": true })),
    ];
    for (i, rule) in rules.iter().enumerate() {
        let y = 310.0 + i as f64 * 180.0;
        els.push(with(shape("roundrect", 60.0, y, 740.0, 146.0, "#eff6ff"), json!({ "radius": 24 })));
        els.push(with(ellipse(92.0, y + 32.0, 82.0, 82.0, DAUM), json!({ "text": format!("{}", i + 1), "size": 40, "bold": true, "color": "#ffffff" })));
        els.push(with(text(206.0, y + 48.0, 570.0, 54.0, rule, 36.0, "#111827"), json!({ "bold": true })));
    }
    els.push(center(text(60.0, 1090.0, 740.0, 44.0, l.t("함께 만드는 즐거운 카페", "A cafe we make together"), 28.0, "#64748b")));
    design("daumCafePost", l.t("다음 카페 공지", "Daum cafe notice"), vec![page(bg("#ffffff"), els)])
}

fn tistory_thumbnail(l: L) -> Value {
    design("tistoryThumbnail", l.t("티스토리 썸네일", "Tistory thumbnail"), vec![page(bg("#18181b"), vec![
        rect(0.0, 0.0, 24.0, 630.0, "#ff5544"),
        with(text(90.0, 90.0, 900.0, 50.0, l.t("개발 노트 #12", "DEV NOTE #12"), 34.0, "#ff8a7d"), json!({ "bold": true, "letterSpacing": 4 })),
        with(text(90.0, 170.0, 1000.0, 230.0, l.t("처음 만나는\n반응형 레이아웃", "Your first\nresponsive layout"), 88.0, "#ffffff"), json!({ "bold": true, "lineHeight": 1.25 })),
        with(shape("roundrect", 90.0, 470.0, 420.0, 80.0, "#27272a"), json!({ "radius": 16 })),
        font(text(120.0, 488.0, 380.0, 46.0, "display: grid;", 32.0, "#a7f3d0"), MONO),
        icon(960.0, 390.0, 160.0, "code", "#ff5544"),
    ])])
}

fn tistory_header(l: L) -> Value {
    design("tistoryHeader", l.t("티스토리 머리 이미지", "Tistory header"), vec![page(bg("#fff4ec"), vec![
        with(frame(1000.0, 60.0, 520.0, 380.0, "blob"), json!({})),
        with(text(120.0, 130.0, 840.0, 110.0, l.t("느린 산책", "Slow walks"), 88.0, "#3b1d12"), json!({ "bold": true })),
        text(124.0, 260.0, 820.0, 54.0, l.t("걷고, 보고, 적은 것들", "Things walked past and written down"), 36.0, "#9a5b3c"),
        rect(124.0, 340.0, 120.0, 10.0, "#ff5544"),
    ])])
}

fn brunch_cover(l: L) -> Value {
    design("brunchCover", l.t("브런치스토리 표지", "Brunch story cover"), vec![page(bg("#f2efe9"), vec![
        with(frame(840.0, 0.0, 660.0, 1000.0, "rect"), json!({})),
        font(with(text(110.0, 250.0, 660.0, 260.0, l.t("퇴사하고\n바다로 갔습니다", "I quit, and went\nto the sea"), 80.0, "#22252a"), json!({ "lineHeight": 1.35 })), SERIF),
        line(114.0, 560.0, 254.0, 560.0, "#22252a", 4.0),
        text(110.0, 600.0, 640.0, 100.0, l.t("서른다섯, 처음으로\n쉬어 가는 이야기", "On resting for the first\ntime at thirty-five"), 34.0, "#6b665d"),
        text(110.0, 840.0, 640.0, 44.0, l.t("글 · 바다보리", "by Barley"), 28.0, "#8d877c"),
    ])])
}

fn daum_banner(l: L) -> Value {
    design("daumBanner", l.t("다음 광고 배너", "Daum ad banner"), vec![page(bg_grad(0.0, "#fef3c7", "#fde68a"), vec![
        with(text(32.0, 36.0, 400.0, 60.0, l.t("봄맞이 이사 준비", "Moving this spring?"), 42.0, "#111827"), json!({ "bold": true })),
        text(34.0, 96.0, 400.0, 36.0, l.t("무료 견적 3분이면 끝", "A free quote in 3 minutes"), 24.0, "#92400e"),
        button(34.0, 140.0, 150.0, 42.0, DAUM, l.t("견적 받기", "Get a quote"), 19.0, "#ffffff"),
        emoji(478.0, 40.0, 120.0, "🚚"),
    ])])
}

/// Every template, in the language `lang` ("ko" or anything else for English).
pub fn list(lang: &str) -> Vec<Template> {
    let l = L(lang == "ko");
    let all: Vec<(&'static str, &'static str, Value)> = vec![
        ("sale", "social", sale_post(l)),
        ("quote", "social", quote_post(l)),
        ("product", "social", product_post(l)),
        ("announcement", "social", announcement_post(l)),
        ("recipe", "social", recipe_post(l)),
        ("storyEvent", "social", story_event(l)),
        ("storyTips", "social", story_tips(l)),
        ("facebookCover", "social", facebook_cover(l)),
        ("travelPin", "social", travel_pin(l)),
        ("pitchDeck", "presentation", pitch_deck(l)),
        ("timeline", "presentation", timeline_slide(l)),
        ("lessonDeck", "presentation", lesson_deck(l)),
        ("reportDeck", "presentation", report_deck(l)),
        ("codeSlide", "presentation", code_slide(l)),
        ("youtubeThumbnail", "video", youtube_thumbnail(l)),
        ("gamingThumbnail", "video", gaming_thumbnail(l)),
        ("wallpaper", "video", wallpaper(l)),
        ("channelBanner", "video", channel_banner(l)),
        ("phoneWallpaper", "video", phone_wallpaper(l)),
        ("eventPoster", "print", event_poster(l)),
        ("concertPoster", "print", concert_poster(l)),
        ("flyer", "print", flyer(l)),
        ("businessCard", "print", business_card(l)),
        ("invitation", "print", invitation(l)),
        ("postcard", "print", postcard(l)),
        ("certificate", "print", certificate(l)),
        ("resume", "print", resume(l)),
        ("menu", "print", menu(l)),
        ("newsletter", "print", newsletter(l)),
        ("calendar", "print", calendar_page(l)),
        ("logo", "other", logo(l)),
        ("logoBadge", "other", logo_badge(l)),
        ("infographic", "other", infographic(l)),
        ("brainstorm", "other", brainstorm(l)),
        ("webBanner", "other", web_banner(l)),
        ("emailHeader", "other", email_header(l)),
        ("naverBlogHeader", "naver", naver_blog_header(l)),
        ("naverBlogThumbnail", "naver", naver_blog_thumbnail(l)),
        ("naverCafeHeader", "naver", naver_cafe_header(l)),
        ("naverStoreDetail", "naver", naver_store_detail(l)),
        ("naverStoreThumbnail", "naver", naver_store_thumbnail(l)),
        ("naverPlace", "naver", naver_place(l)),
        ("daumCafeHeader", "daum", daum_cafe_header(l)),
        ("daumCafeNotice", "daum", daum_cafe_notice(l)),
        ("tistoryThumbnail", "daum", tistory_thumbnail(l)),
        ("tistoryHeader", "daum", tistory_header(l)),
        ("brunchCover", "daum", brunch_cover(l)),
        ("daumBanner", "daum", daum_banner(l)),
    ];
    all.into_iter()
        .map(|(id, category, design)| Template {
            id,
            name: design["meta"]["title"].as_str().unwrap_or(id).to_string(),
            category,
            preset: model::presets().into_iter().find(|p| Some(p.id) == design["preset"].as_str()).map_or("custom", |p| p.id),
            width: design["width"].as_f64().unwrap_or(1080.0),
            height: design["height"].as_f64().unwrap_or(1080.0),
            design,
        })
        .collect()
}

pub fn template(id: &str, lang: &str) -> Option<Value> {
    list(lang).into_iter().find(|t| t.id == id).map(|t| t.design)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_template_is_a_valid_design_in_both_languages() {
        for lang in ["ko", "en"] {
            let all = list(lang);
            // 48 fills whole rows of 2, 3, 4, 6, 8, 12 or 16 on the start page and in the panel.
            assert_eq!(all.len(), 48, "{}", all.len());
            for portal in ["naver", "daum"] {
                assert_eq!(all.iter().filter(|t| t.category == portal).count(), 6, "{portal}");
            }
            let mut ids: Vec<_> = all.iter().map(|t| t.id).collect();
            ids.sort();
            ids.dedup();
            assert_eq!(ids.len(), all.len(), "duplicate template ids");
            for t in &all {
                assert!(!t.name.is_empty(), "{} has no name", t.id);
                assert_ne!(t.preset, "custom", "{} has no preset", t.id);
                let pages = t.design["pages"].as_array().unwrap();
                assert!(!pages.is_empty());
                for page in pages {
                    let els = page["elements"].as_array().unwrap();
                    assert!(!els.is_empty(), "{}: an empty page", t.id);
                    for e in els {
                        assert!(e["id"].as_str().is_some_and(|s| !s.is_empty()));
                        assert!(e["w"].as_f64().unwrap() >= 0.0);
                    }
                }
            }
        }
        assert_ne!(template("sale", "ko").unwrap()["meta"]["title"], template("sale", "en").unwrap()["meta"]["title"]);
        assert!(template("nope", "ko").is_none());
    }

    #[test]
    fn qr_in_a_template_has_its_modules() {
        let d = template("eventPoster", "en").unwrap();
        let q = d["pages"][0]["elements"].as_array().unwrap().iter().find(|e| e["type"] == "qr").unwrap().clone();
        let n = q["qr"]["size"].as_u64().unwrap() as usize;
        assert!(n >= 21);
        assert_eq!(q["qr"]["modules"].as_str().unwrap().len(), n * n);
    }
}
