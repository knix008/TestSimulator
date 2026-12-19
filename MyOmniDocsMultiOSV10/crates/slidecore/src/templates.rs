//! Starter decks with sample content in Korean and English.
//!
//! Texts are written "한국어|English"; a text without '|' is the same in both languages.

use crate::layouts::{self, body_para, plain_para};
use crate::model::*;
use crate::themes;

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Info {
    pub id: String,
    pub name: String,
    pub category: String,
    pub category_name: String,
    pub theme: String,
    pub slides: usize,
    pub description: String,
}

struct Def {
    id: &'static str,
    name: &'static str,
    category: &'static str,
    theme: &'static str,
    description: &'static str,
    build: fn(&mut B),
}

const DEFS: [Def; 16] = [
    Def { id: "businessPlan", name: "사업 계획서|Business Plan", category: "business", theme: "default", description: "시장·전략·재무 계획|Market, strategy and financial plan", build: business_plan },
    Def { id: "quarterlyReport", name: "분기 실적 보고|Quarterly Report", category: "report", theme: "ocean", description: "실적 수치·차트·표|Results, charts and tables", build: quarterly_report },
    Def { id: "lecture", name: "강의 자료|Lecture", category: "education", theme: "paper", description: "학습 목표·개념·정리|Goals, concepts and summary", build: lecture },
    Def { id: "portfolio", name: "포트폴리오|Portfolio", category: "personal", theme: "charcoal", description: "작업 소개·역량·연락처|Work, skills and contact", build: portfolio },
    Def { id: "pitchDeck", name: "투자 유치 피치|Pitch Deck", category: "business", theme: "midnight", description: "문제·해결·시장·투자 제안|Problem, solution, market and ask", build: pitch_deck },
    Def { id: "projectTimeline", name: "프로젝트 일정|Project Timeline", category: "business", theme: "forest", description: "단계·일정·위험 관리|Phases, schedule and risks", build: project_timeline },
    Def { id: "companyIntro", name: "회사 소개|Company Introduction", category: "business", theme: "royal", description: "비전·연혁·사업 분야|Vision, history and business areas", build: company_intro },
    Def { id: "marketingPlan", name: "마케팅 계획|Marketing Plan", category: "business", theme: "coral", description: "목표 고객·SWOT·채널 예산|Audience, SWOT and channel budget", build: marketing_plan },
    Def { id: "eventInvitation", name: "웨딩·행사 안내|Wedding & Event", category: "event", theme: "sakura", description: "초대·일정·오시는 길|Invitation, program and directions", build: event_invitation },
    Def { id: "photoAlbum", name: "사진 앨범|Photo Album", category: "personal", theme: "nordic", description: "사진 격자와 설명|Photo grids with captions", build: photo_album },
    Def { id: "research", name: "연구 발표|Research Presentation", category: "education", theme: "mint", description: "배경·방법·결과·결론|Background, method, results and conclusions", build: research },
    Def { id: "training", name: "사내 교육|Training Session", category: "education", theme: "sunset", description: "교육 목표·절차·퀴즈|Objectives, procedure and quiz", build: training },
    Def { id: "productLaunch", name: "제품 출시|Product Launch", category: "business", theme: "tech", description: "제품 특징·가격·출시 일정|Features, pricing and launch plan", build: product_launch },
    Def { id: "weeklyMeeting", name: "주간 회의|Weekly Meeting", category: "report", theme: "lavender", description: "지난주 성과·이번 주 계획·이슈|Last week, this week and issues", build: weekly_meeting },
    Def { id: "thesisDefense", name: "학위 논문 심사|Thesis Defense", category: "education", theme: "berry", description: "연구 문제·방법·결과·기여|Questions, method, results and contributions", build: thesis_defense },
    Def { id: "yearInReview", name: "한 해 돌아보기|Year in Review", category: "report", theme: "aurora", description: "주요 성과·숫자·내년 목표|Highlights, numbers and next year", build: year_in_review },
];

fn category_name(id: &str, ko: bool) -> &'static str {
    match (id, ko) {
        ("business", true) => "비즈니스",
        ("business", false) => "Business",
        ("report", true) => "보고",
        ("report", false) => "Reports",
        ("education", true) => "교육",
        ("education", false) => "Education",
        ("personal", true) => "개인",
        ("personal", false) => "Personal",
        (_, true) => "행사",
        (_, false) => "Events",
    }
}

fn pick(s: &str, ko: bool) -> String {
    let rest = s.trim_start_matches('\t');
    let tabs = &s[..s.len() - rest.len()];
    let text = match rest.split_once('|') {
        Some((k, e)) => {
            if ko {
                k
            } else {
                e
            }
        }
        None => rest,
    };
    format!("{tabs}{text}")
}

pub fn list(lang: &str) -> Vec<Info> {
    let ko = lang.starts_with("ko");
    DEFS.iter()
        .map(|d| Info {
            id: d.id.into(),
            name: pick(d.name, ko),
            category: d.category.into(),
            category_name: category_name(d.category, ko).into(),
            theme: d.theme.into(),
            slides: build(d.id, lang).map(|p| p.slides.len()).unwrap_or(0),
            description: pick(d.description, ko),
        })
        .collect()
}

pub fn build(id: &str, lang: &str) -> Option<Pres> {
    let def = DEFS.iter().find(|d| d.id.eq_ignore_ascii_case(id))?;
    let lang = if lang.starts_with("ko") { "ko" } else { "en" };
    let theme = themes::by_id(def.theme, lang).unwrap_or_else(themes::default_theme);
    let (width, height) = layouts::size_of("16:9");
    let mut b = B { p: Pres { width, height, theme, ..Default::default() }, ko: lang == "ko", lang, animate: false, order: 0 };
    (def.build)(&mut b);
    b.p.meta.title = pick(def.name, b.ko);
    b.p.meta.subject = pick(def.description, b.ko);
    b.p.assign_ids();
    Some(b.p)
}

// ───────────────────────── builder

const X0: f64 = 66.0;
const WIDE: f64 = 828.0;

struct B {
    p: Pres,
    ko: bool,
    lang: &'static str,
    /// Adds entrance animations to the items of card / step / number slides.
    animate: bool,
    order: u32,
}

/// Rough width of a text in ems.
fn ems(text: &str) -> f64 {
    text.chars()
        .map(|c| match c {
            ' ' => 0.3,
            c if (c as u32) >= 0x1100 => 1.0,
            c if c.is_ascii_uppercase() || c == '%' || c == '₩' => 0.68,
            _ => 0.56,
        })
        .sum()
}

/// The largest size up to `size` (and at least `min`) at which a text fits on one line of `width`.
fn fit(text: &str, width: f64, size: f64, min: f64) -> f64 {
    let longest = text.split('\n').map(ems).fold(0.0, f64::max);
    if longest <= 0.0 {
        return size;
    }
    (width / longest).floor().clamp(min, size)
}

fn accent(i: usize) -> String {
    format!("accent{}", i % 6 + 1)
}

impl B {
    fn t(&self, s: &str) -> String {
        pick(s, self.ko)
    }
    fn lines(&self, lines: &[&str]) -> String {
        lines.iter().map(|l| self.t(l)).collect::<Vec<_>>().join("\n")
    }
    fn col(&self, scheme: &str) -> String {
        themes::resolve(&self.p.theme, scheme).map(|c| c.0).unwrap_or_else(|| "#000000".into())
    }
    fn fill(&self, scheme: &str) -> Fill {
        Fill::scheme(&self.col(scheme), scheme)
    }
    fn muted(&self) -> &'static str {
        if self.p.theme.dark {
            "tx1 lumMod 75000"
        } else {
            "tx1 lumMod 65000 lumOff 35000"
        }
    }
    fn faint(&self) -> &'static str {
        if self.p.theme.dark {
            "bg1 lumMod 75000 lumOff 25000"
        } else {
            "bg1 lumMod 85000"
        }
    }
    fn w(&self) -> f64 {
        self.p.width
    }
    fn h(&self) -> f64 {
        self.p.height
    }

    // ── slides and placeholders

    fn slide(&mut self, layout: &str) {
        let s = layouts::slide_from_layout(layout, self.p.width, self.p.height, &self.p.theme, self.lang);
        self.p.slides.push(s);
    }
    fn last(&mut self) -> &mut Slide {
        self.p.slides.last_mut().expect("a slide")
    }
    fn ph(&mut self, kind: &str, nth: usize, text: &str) {
        let theme = self.p.theme.clone();
        layouts::set_placeholder(self.last(), &theme, kind, nth, text);
    }
    fn add(&mut self, el: El) {
        self.last().elements.push(el);
    }
    fn notes(&mut self, text: &str) {
        let t = self.t(text);
        self.last().notes = t;
    }
    /// A slide with a title and the accent bar beside it.
    fn titled(&mut self, layout: &str, title: &str) {
        self.slide(layout);
        let t = self.t(title);
        self.ph("title", 0, &t);
        let mut bar = self.shape("rect", 44.0, 53.0, 6.0, 56.0, "accent1");
        bar.name = "Accent Bar".into();
        self.add(bar);
    }
    fn next_anim(&mut self, el: &mut El) {
        if self.animate {
            el.anim.push(Anim { effect: "fade".into(), trigger: if self.order == 0 { "click" } else { "after" }.into(), order: self.order, duration: 0.4, ..Default::default() });
            self.order += 1;
        }
    }
    fn start_anims(&mut self) {
        self.order = 0;
    }

    // ── elements

    fn shape(&self, prst: &str, x: f64, y: f64, w: f64, h: f64, fill: &str) -> El {
        let mut e = El::new("shape", x, y, w, h);
        e.shape = Some(prst.into());
        e.fill = Some(if fill.is_empty() { Fill::None } else { self.fill(fill) });
        e
    }
    fn para(&self, text: &str, size: f64, scheme: &str, align: &str, bold: bool, major: bool) -> Para {
        let mut p = plain_para(&self.p.theme, &self.t(text), size, major, align);
        let r = &mut p.runs[0];
        r.bold = bold;
        r.color = self.col(scheme);
        r.color_scheme = Some(scheme.into());
        p
    }
    fn bullet(&self, text: &str, size: f64, scheme: &str) -> Para {
        let mut p = self.para(text, size, scheme, "left", false, false);
        p.bullet = Some(Bullet::char("•"));
        p.indent = -size * 0.8;
        p.margin_left = size * 0.8;
        p.space_before = 4.0;
        p
    }
    fn body(&self, paras: Vec<Para>, v_align: &str, insets: [f64; 4]) -> TextBody {
        TextBody { paragraphs: paras, v_align: v_align.into(), insets, ..Default::default() }
    }
    fn text(&self, x: f64, y: f64, w: f64, h: f64, paras: Vec<Para>, v_align: &str) -> El {
        let mut e = El::new("text", x, y, w, h);
        e.shape = Some("rect".into());
        e.text = Some(self.body(paras, v_align, [7.2, 3.6, 7.2, 3.6]));
        e
    }
    fn line(&self, x: f64, y: f64, w: f64, h: f64, scheme: &str, width: f64) -> El {
        let mut e = El::new("line", x, y, w, h);
        e.shape = Some("line".into());
        e.line = Some(Line { color: self.col(scheme), width, scheme: Some(scheme.into()), ..Default::default() });
        e
    }

    // ── slide recipes

    fn title(&mut self, title: &str, sub: &str) {
        self.slide("title");
        let (t, s) = (self.t(title), self.t(sub));
        self.ph("title", 0, &t);
        self.ph("subtitle", 0, &s);
        self.fit_title();
        let (w, h) = (self.w(), self.h());
        let band = self.shape("rect", 0.0, h - 12.0, w, 12.0, "accent1");
        self.add(band);
        let band2 = self.shape("rect", 0.0, h - 12.0, w * 0.3, 12.0, "accent2");
        self.add(band2);
    }

    fn section(&mut self, title: &str, sub: &str) {
        self.slide("section");
        let (t, s) = (self.t(title), self.t(sub));
        self.ph("title", 0, &t);
        self.ph("body", 0, &s);
        let h = self.h();
        let strip = self.shape("rect", 0.0, 0.0, 16.0, h, "accent1");
        self.add(strip);
        let start = self.p.slides.len() - 1;
        self.p.sections.push(Section { name: t, start });
    }

    fn bullets(&mut self, title: &str, lines: &[&str]) {
        self.titled("titleContent", title);
        let body = self.lines(lines);
        self.ph("body", 0, &body);
    }

    fn two(&mut self, title: &str, left: &[&str], right: &[&str]) {
        self.titled("twoContent", title);
        let (l, r) = (self.lines(left), self.lines(right));
        self.ph("body", 0, &l);
        self.ph("body", 1, &r);
    }

    fn compare(&mut self, title: &str, h1: &str, l1: &[&str], h2: &str, l2: &[&str]) {
        self.titled("comparison", title);
        let parts = [self.t(h1), self.lines(l1), self.t(h2), self.lines(l2)];
        for (i, p) in parts.iter().enumerate() {
            self.ph("body", i, p);
        }
    }

    fn closing(&mut self, title: &str, sub: &str) {
        self.slide("title");
        let (t, s) = (self.t(title), self.t(sub));
        self.ph("title", 0, &t);
        self.ph("subtitle", 0, &s);
        let fill = self.fill("accent1");
        let on = self.col("bg1");
        let slide = self.last();
        slide.background = Some(fill);
        for e in &mut slide.elements {
            for p in e.text.iter_mut().flat_map(|t| t.paragraphs.iter_mut()) {
                for r in &mut p.runs {
                    r.color = on.clone();
                    r.color_scheme = Some("bg1".into());
                }
            }
        }
        self.fit_title();
    }

    /// Shrinks a long title so it stays on one line (down to 36 pt, then it wraps).
    fn fit_title(&mut self) {
        for e in &mut self.last().elements {
            if e.placeholder.as_deref() != Some("title") {
                continue;
            }
            let width = e.w - 14.4;
            for p in e.text.iter_mut().flat_map(|t| t.paragraphs.iter_mut()) {
                let text = p.plain();
                for r in &mut p.runs {
                    r.size = fit(&text, width, r.size, 36.0);
                }
            }
        }
    }

    fn quote(&mut self, text: &str, who: &str) {
        self.slide("blank");
        let mark = self.text(90.0, 40.0, 140.0, 150.0, vec![self.para("“", 140.0, "accent1", "left", true, true)], "top");
        self.add(mark);
        let mut q = self.para(text, 32.0, "tx1", "left", false, true);
        q.line_spacing = 1.15;
        q.runs[0].italic = true;
        let body = self.text(140.0, 160.0, 700.0, 200.0, vec![q], "middle");
        self.add(body);
        let line = self.line(140.0, 382.0, 80.0, 0.0, "accent2", 3.0);
        self.add(line);
        let by = self.text(140.0, 392.0, 700.0, 40.0, vec![self.para(who, 18.0, self.muted(), "left", false, false)], "top");
        self.add(by);
    }

    fn agenda(&mut self, title: &str, items: &[&str]) {
        self.titled("titleOnly", title);
        let cols = if items.len() > 4 { 2 } else { 1 };
        let rows = items.len().div_ceil(cols);
        let step = (330.0 / rows as f64).min(76.0);
        for (i, item) in items.iter().enumerate() {
            let (c, r) = (i / rows, i % rows);
            let x = X0 + c as f64 * 424.0;
            let y = 160.0 + r as f64 * step;
            let mut dot = self.shape("ellipse", x, y, 48.0, 48.0, &accent(i));
            dot.text = Some(self.body(vec![self.para(&format!("{:02}", i + 1), 18.0, "bg1", "center", true, true)], "middle", [0.0; 4]));
            self.add(dot);
            let label = self.text(x + 62.0, y, if cols == 2 { 340.0 } else { 700.0 }, 48.0, vec![self.para(item, 22.0, "tx1", "left", false, false)], "middle");
            self.add(label);
        }
    }

    fn cards(&mut self, title: &str, items: &[(&str, &str)]) {
        self.titled("titleOnly", title);
        self.start_anims();
        let n = items.len() as f64;
        let gap = 24.0;
        let cw = (WIDE - gap * (n - 1.0)) / n;
        let (y, ch) = (170.0, 240.0);
        for (i, (head, text)) in items.iter().enumerate() {
            let x = X0 + i as f64 * (cw + gap);
            let mut card = self.shape("roundRect", x, y, cw, ch, "bg2");
            card.adj = Some([("adj".to_string(), 6000.0)].into_iter().collect());
            let mut body = self.para(text, if n > 3.0 { 15.0 } else { 17.0 }, self.muted(), "left", false, false);
            body.space_before = 8.0;
            body.line_spacing = 1.1;
            let head_size = fit(&self.t(head), cw - 36.0, 22.0, 16.0);
            card.text = Some(self.body(vec![self.para(head, head_size, "tx1", "left", true, true), body], "top", [18.0, 78.0, 18.0, 16.0]));
            self.next_anim(&mut card);
            self.add(card);
            let mut dot = self.shape("ellipse", x + 18.0, y + 20.0, 44.0, 44.0, &accent(i));
            dot.text = Some(self.body(vec![self.para(&(i + 1).to_string(), 18.0, "bg1", "center", true, true)], "middle", [0.0; 4]));
            if self.animate {
                dot.anim.push(Anim { effect: "zoom".into(), trigger: "with".into(), order: self.order - 1, duration: 0.4, ..Default::default() });
            }
            self.add(dot);
        }
    }

    fn process(&mut self, title: &str, steps: &[(&str, &str)]) {
        self.titled("titleOnly", title);
        self.start_anims();
        let n = steps.len() as f64;
        let cw = WIDE / n;
        for (i, (head, text)) in steps.iter().enumerate() {
            let x = X0 + i as f64 * cw;
            let mut arrow = self.shape(if i == 0 { "homePlate" } else { "chevron" }, x, 180.0, cw - 6.0, 84.0, &accent(i));
            arrow.text = Some(self.body(vec![self.para(head, 18.0, "bg1", "center", true, true)], "middle", [7.2, 3.6, 7.2, 3.6]));
            self.next_anim(&mut arrow);
            self.add(arrow);
            let mut desc = self.text(x + 4.0, 284.0, cw - 18.0, 190.0, vec![self.para(text, 15.0, self.muted(), "left", false, false)], "top");
            desc.text.as_mut().unwrap().paragraphs[0].line_spacing = 1.1;
            if self.animate {
                desc.anim.push(Anim { effect: "fade".into(), trigger: "with".into(), order: self.order - 1, duration: 0.4, ..Default::default() });
            }
            self.add(desc);
        }
    }

    fn timeline(&mut self, title: &str, items: &[(&str, &str)]) {
        self.titled("titleOnly", title);
        let muted = self.muted();
        let mut axis = self.line(X0, 300.0, WIDE, 0.0, muted, 2.5);
        axis.arrow = Some(Arrow { head: "triangle".into(), tail: "none".into() });
        self.add(axis);
        let n = items.len() as f64;
        let cw = WIDE / n;
        for (i, (when, what)) in items.iter().enumerate() {
            let cx = X0 + cw * (i as f64 + 0.5);
            let mut dot = self.shape("ellipse", cx - 13.0, 287.0, 26.0, 26.0, &accent(i));
            dot.line = Some(Line { color: self.col("bg1"), width: 3.0, scheme: Some("bg1".into()), ..Default::default() });
            self.add(dot);
            let date = self.text(cx - cw / 2.0 + 4.0, 220.0, cw - 8.0, 58.0, vec![self.para(when, 24.0, &accent(i), "center", true, true)], "bottom");
            self.add(date);
            let desc = self.text(cx - cw / 2.0 + 4.0, 326.0, cw - 8.0, 150.0, vec![self.para(what, if n > 4.0 { 15.0 } else { 17.0 }, "tx1", "center", false, false)], "top");
            self.add(desc);
        }
    }

    fn stats(&mut self, title: &str, items: &[(&str, &str)], note: &str) {
        self.titled("titleOnly", title);
        self.start_anims();
        let n = items.len() as f64;
        let cw = WIDE / n;
        for (i, (num, label)) in items.iter().enumerate() {
            let x = X0 + i as f64 * cw;
            if i > 0 {
                let faint = self.faint();
                let div = self.line(x, 205.0, 0.0, 160.0, faint, 1.5);
                self.add(div);
            }
            let size = fit(&self.t(num), cw - 20.0, 54.0, 28.0);
            let mut big = self.text(x, 185.0, cw, 110.0, vec![self.para(num, size, &accent(i), "center", true, true)], "bottom");
            self.next_anim(&mut big);
            self.add(big);
            let lab = self.text(x + 8.0, 300.0, cw - 16.0, 80.0, vec![self.para(label, 16.0, self.muted(), "center", false, false)], "top");
            self.add(lab);
        }
        if !note.is_empty() {
            let foot = self.text(X0, 420.0, WIDE, 60.0, vec![self.para(note, 16.0, "tx1", "center", false, false)], "middle");
            self.add(foot);
        }
    }

    fn table(&mut self, title: &str, rows: &[&[&str]], style: &str) {
        self.titled("titleOnly", title);
        let cols = rows[0].len();
        let weights: Vec<f64> = (0..cols).map(|c| if c == 0 { 1.6 } else { 1.0 }).collect();
        let sum: f64 = weights.iter().sum();
        let col_widths: Vec<f64> = weights.iter().map(|w| (w / sum * WIDE * 100.0).round() / 100.0).collect();
        let rh = (330.0 / rows.len() as f64).min(50.0);
        let size = if rows.len() > 6 { 15.0 } else { 18.0 };
        let cells = rows
            .iter()
            .enumerate()
            .map(|(ri, r)| {
                let head = ri == 0;
                r.iter()
                    .enumerate()
                    .map(|(c, s)| {
                        // Table styles draw light cells whatever the theme: dark text, light on the header.
                        let p = self.para(s, size, if head { "lt1" } else { "dk1" }, if c == 0 { "left" } else { "center" }, head, false);
                        Cell { text: TextBody { paragraphs: vec![p], v_align: "middle".into(), ..Default::default() }, ..Default::default() }
                    })
                    .collect()
            })
            .collect();
        let mut t = El::new("table", X0, 160.0, WIDE, rh * rows.len() as f64);
        t.table = Some(Table { rows: cells, col_widths, row_heights: vec![rh; rows.len()], style: style.into(), ..Default::default() });
        self.add(t);
    }

    #[allow(clippy::too_many_arguments)]
    fn chart(&mut self, title: &str, kind: &str, cats: &[&str], series: &[(&str, &[f64])], side: &[&str], stacked: bool) {
        self.titled("titleOnly", title);
        let chart = Chart {
            kind: kind.into(),
            title: String::new(),
            categories: cats.iter().map(|c| self.t(c)).collect(),
            series: series.iter().map(|(n, v)| Series { name: self.t(n), values: v.to_vec(), ..Default::default() }).collect(),
            legend: if series.len() > 1 || matches!(kind, "pie" | "doughnut") { "bottom" } else { "none" }.into(),
            stacked,
            data_labels: matches!(kind, "pie" | "doughnut"),
            ..Default::default()
        };
        let w = if side.is_empty() { WIDE } else { 520.0 };
        let mut c = El::new("chart", X0, 150.0, w, 360.0);
        c.chart = Some(chart);
        self.add(c);
        if !side.is_empty() {
            let theme = self.p.theme.clone();
            let paras = side
                .iter()
                .map(|s| {
                    let mut p = body_para(&theme, &self.t(s), 0);
                    p.runs[0].size = 18.0;
                    p.space_before = 12.0;
                    p
                })
                .collect();
            let mut box_ = self.shape("rect", 610.0, 165.0, 284.0, 330.0, "bg2");
            box_.kind = "text".into();
            box_.text = Some(self.body(paras, "top", [14.0, 10.0, 14.0, 10.0]));
            self.add(box_);
        }
    }

    fn swot(&mut self, title: &str, quads: [(&str, &[&str]); 4]) {
        self.titled("titleOnly", title);
        let (gap, cw, ch) = (12.0, (WIDE - 12.0) / 2.0, 166.0);
        for (i, (head, lines)) in quads.iter().enumerate() {
            let x = X0 + (i % 2) as f64 * (cw + gap);
            let y = 150.0 + (i / 2) as f64 * (ch + gap);
            let mut q = self.shape("rect", x, y, cw, ch, &accent(i));
            let mut paras = vec![self.para(head, 22.0, "bg1", "left", true, true)];
            paras.extend(lines.iter().map(|l| self.bullet(l, 17.0, "bg1")));
            q.text = Some(self.body(paras, "top", [16.0, 12.0, 16.0, 10.0]));
            self.add(q);
        }
    }

    fn photos(&mut self, title: &str, captions: &[&str]) {
        self.titled("titleOnly", title);
        let n = captions.len();
        let cols = if n == 4 { 2 } else { n.min(3) };
        let rows = n.div_ceil(cols);
        let gap = 18.0;
        let cell_w = (WIDE - gap * (cols as f64 - 1.0)) / cols as f64;
        let cell_h = (350.0 - gap * (rows as f64 - 1.0)) / rows as f64;
        for (i, cap) in captions.iter().enumerate() {
            let x = X0 + (i % cols) as f64 * (cell_w + gap);
            let y = 150.0 + (i / cols) as f64 * (cell_h + gap);
            let a = accent(i);
            let dark = format!("{a} lumMod 60000");
            let mut frame = self.shape("rect", x, y, cell_w, cell_h - 30.0, "");
            frame.fill = Some(Fill::Gradient {
                stops: vec![
                    Stop { pos: 0.0, color: self.col(&a), scheme: Some(a.clone()), ..Default::default() },
                    Stop { pos: 1.0, color: self.col(&dark), scheme: Some(dark.clone()), ..Default::default() },
                ],
                angle: 45.0,
                radial: false,
            });
            frame.alt = self.t(cap);
            frame.name = format!("Photo {}", i + 1);
            frame.text = Some(self.body(vec![self.para("사진을 넣으세요|Insert a photo", 14.0, "bg1", "center", false, false)], "middle", [7.2, 3.6, 7.2, 3.6]));
            self.add(frame);
            let c = self.text(x, y + cell_h - 28.0, cell_w, 28.0, vec![self.para(cap, 13.0, self.muted(), "center", false, false)], "middle");
            self.add(c);
        }
    }

    fn picture(&mut self, title: &str, caption: &str) {
        self.slide("pictureCaption");
        let (t, c) = (self.t(title), self.t(caption));
        self.ph("title", 0, &t);
        self.ph("body", 0, &c);
    }

    fn transitions(&mut self, kind: &str, dir: &str) {
        for s in self.p.slides.iter_mut() {
            s.transition = Some(Transition { kind: kind.into(), dir: dir.into(), duration: 0.7, advance_on_click: true, advance_after: None, ..Default::default() });
        }
    }
}

// ───────────────────────── the decks

fn business_plan(b: &mut B) {
    b.title("2027 사업 계획서|2027 Business Plan", "스마트 물류 플랫폼 '로지넷'|LogiNet, a smart logistics platform");
    b.notes("발표 시간은 약 15분입니다.|The talk takes about 15 minutes.");
    b.agenda("목차|Agenda", &["사업 개요|Business overview", "시장 분석|Market analysis", "경쟁 전략|Competitive strategy", "운영 계획|Operations plan", "재무 계획|Financial plan", "향후 일정|Next steps"]);
    b.bullets(
        "사업 개요|Business Overview",
        &[
            "중소 화주와 운송사를 실시간으로 연결하는 물류 중개 플랫폼|A platform matching small shippers and carriers in real time",
            "\t배차 자동화로 평균 대기 시간 40% 단축|Automated dispatch cuts average waiting time by 40%",
            "\t운임 비교와 전자 계약을 한 화면에서|Rate comparison and e-contracts on one screen",
            "구독형 수익 모델과 거래 수수료 병행|Subscription revenue plus transaction fees",
            "2027년 수도권 출시 후 전국 확대|Launch in the capital region in 2027, then nationwide",
        ],
    );
    b.chart(
        "시장 규모 전망 (조 원)|Market Size Outlook (trillion KRW)",
        "column",
        &["2024", "2025", "2026", "2027", "2028"],
        &[("디지털 물류 시장|Digital logistics market", &[3.2, 4.1, 5.3, 6.8, 8.6])],
        &["연평균 28% 성장|28% annual growth", "중소 화주 비중 62%|62% small shippers", "디지털 전환율 아직 19%|Digital adoption still at 19%"],
        false,
    );
    b.swot(
        "경쟁 전략 (SWOT)|Competitive Strategy (SWOT)",
        [
            ("강점|Strengths", &["자체 배차 알고리즘|In-house dispatch algorithm", "운송사 1,200곳 확보|1,200 carriers signed"]),
            ("약점|Weaknesses", &["낮은 브랜드 인지도|Low brand awareness", "초기 운영 자금 부족|Limited early funding"]),
            ("기회|Opportunities", &["정부의 물류 디지털화 지원|Public support for digital logistics", "전자상거래 물량 증가|Growing e-commerce volume"]),
            ("위협|Threats", &["대형 플랫폼의 진입|Entry of large platforms", "유가 변동|Fuel price swings"]),
        ],
    );
    b.table(
        "재무 계획 (억 원)|Financial Plan (100M KRW)",
        &[
            &["항목|Item", "2027", "2028", "2029"],
            &["매출|Revenue", "18", "46", "95"],
            &["매출 원가|Cost of sales", "9", "21", "40"],
            &["판매·관리비|SG&A", "14", "19", "27"],
            &["영업 이익|Operating profit", "-5", "6", "28"],
        ],
        "medium2-accent1",
    );
    b.notes("2028년 흑자 전환이 목표입니다.|We aim to turn profitable in 2028.");
    b.closing("감사합니다|Thank you", "문의: plan@loginet.example|Contact: plan@loginet.example");
}

fn quarterly_report(b: &mut B) {
    b.title("2026년 3분기 실적 보고|Q3 2026 Results", "경영지원본부 · 2026년 10월|Corporate Planning · October 2026");
    b.stats(
        "3분기 핵심 지표|Q3 at a Glance",
        &[("412억|₩41.2B", "매출 (전년 대비 +14%)|Revenue (+14% YoY)"), ("18.6%", "영업 이익률|Operating margin"), ("9.2만|92K", "신규 고객|New customers"), ("4.7", "고객 만족도 (5점 만점)|Satisfaction (out of 5)")],
        "모든 지표가 분기 목표를 넘었습니다.|Every indicator beat its quarterly target.",
    );
    b.chart(
        "분기별 매출 추이 (억 원)|Revenue by Quarter (100M KRW)",
        "line",
        &["4Q25", "1Q26", "2Q26", "3Q26"],
        &[("매출|Revenue", &[352.0, 368.0, 389.0, 412.0]), ("목표|Target", &[340.0, 360.0, 380.0, 400.0])],
        &[],
        false,
    );
    b.chart(
        "사업 부문별 매출 비중|Revenue by Segment",
        "doughnut",
        &["클라우드|Cloud", "솔루션|Solutions", "유지 보수|Maintenance", "교육|Training"],
        &[("비중|Share", &[46.0, 28.0, 18.0, 8.0])],
        &["클라우드 비중 46%로 최대|Cloud is the largest at 46%", "교육 부문 신규 진출|Training is a new segment"],
        false,
    );
    b.table(
        "부문별 실적 (억 원)|Results by Segment (100M KRW)",
        &[
            &["부문|Segment", "3Q25", "3Q26", "증감|Change"],
            &["클라우드|Cloud", "151", "190", "+26%"],
            &["솔루션|Solutions", "112", "115", "+3%"],
            &["유지 보수|Maintenance", "70", "74", "+6%"],
            &["교육|Training", "-", "33", "-"],
            &["합계|Total", "333", "412", "+24%"],
        ],
        "medium2-accent1",
    );
    b.compare(
        "4분기 전망과 과제|Q4 Outlook and Priorities",
        "전망|Outlook",
        &["매출 430억 원 예상|Revenue expected at ₩43B", "연말 계약 갱신 집중|Year-end renewals concentrated", "환율 영향 제한적|Limited currency impact"],
        "과제|Priorities",
        &["클라우드 이전 고객 확대|Grow cloud migrations", "솔루션 수익성 개선|Improve solutions margins", "교육 과정 2종 추가|Add two training courses"],
    );
    b.closing("질의응답|Questions", "ir@company.example");
}

fn lecture(b: &mut B) {
    b.title("데이터 시각화 입문|Introduction to Data Visualization", "3주차 · 차트를 고르는 법|Week 3 · Choosing the right chart");
    b.bullets(
        "학습 목표|Learning Goals",
        &[
            "데이터 유형에 맞는 차트를 고를 수 있다|Match chart types to kinds of data",
            "색과 크기로 강조점을 만들 수 있다|Use colour and size to create emphasis",
            "오해를 부르는 차트를 알아볼 수 있다|Spot charts that mislead",
        ],
    );
    b.section("1부. 차트의 종류|Part 1. Kinds of Charts", "비교 · 추세 · 구성 · 관계|Comparison · trend · composition · relationship");
    b.cards(
        "목적에 따른 차트 선택|Charts by Purpose",
        &[
            ("비교|Comparison", "항목 사이의 크기 비교에는 막대 차트가 가장 읽기 쉽습니다.|Bar charts are the easiest way to compare sizes across items."),
            ("추세|Trend", "시간에 따른 변화는 꺾은선 차트로 보여 줍니다.|Show change over time with a line chart."),
            ("구성|Composition", "전체에서 차지하는 비율은 원형이나 누적 막대로 나타냅니다.|Show parts of a whole with a pie or stacked bars."),
            ("관계|Relationship", "두 변수의 관계는 분산형 차트로 살펴봅니다.|Explore how two variables relate with a scatter plot."),
        ],
    );
    b.chart(
        "예시: 학습 시간과 점수|Example: Study Time and Scores",
        "scatter",
        &[],
        &[],
        &["점 하나가 학생 한 명|Each dot is one student", "시간이 늘수록 점수도 오름|Scores rise with time", "이상값도 함께 확인|Check the outliers too"],
        false,
    );
    let students: String = b.t("학생|Students");
    if let Some(c) = b.last().elements.iter_mut().find_map(|e| e.chart.as_mut()) {
        c.series = vec![Series { name: students, x_values: vec![1.0, 2.0, 2.5, 3.0, 4.0, 4.5, 5.0, 6.0, 7.0], values: vec![52.0, 58.0, 61.0, 66.0, 70.0, 64.0, 78.0, 83.0, 88.0], ..Default::default() }];
    }
    b.compare(
        "좋은 차트와 나쁜 차트|Good and Bad Charts",
        "좋은 차트|Good",
        &["축이 0에서 시작|Axis starts at zero", "색은 의미가 있을 때만|Colour only when it means something", "제목이 결론을 말함|Title states the takeaway"],
        "나쁜 차트|Bad",
        &["잘린 축으로 차이 과장|Cut axes exaggerate gaps", "불필요한 3D 효과|Needless 3D effects", "범례가 너무 많음|Too many legend entries"],
    );
    b.bullets("과제와 다음 시간|Assignment and Next Week", &["공공 데이터 하나로 차트 두 개 만들기|Make two charts from one public data set", "\t제출: 다음 주 화요일까지|Due next Tuesday", "다음 시간: 대시보드 설계|Next week: designing dashboards"]);
}

fn portfolio(b: &mut B) {
    b.title("김하늘 포트폴리오|Haneul Kim · Portfolio", "UX 디자이너 · 2026|UX Designer · 2026");
    b.two(
        "소개|About Me",
        &[
            "사용자 조사부터 화면 설계까지 8년 경력|Eight years from research to interface design",
            "핀테크·헬스케어 서비스 12건 출시|Shipped 12 fintech and health products",
            "디자인 시스템 구축과 운영 전문|Design systems specialist",
        ],
        &["경력|Experience", "\t2022– 핀테크 스타트업 리드 디자이너|2022– Lead designer, fintech start-up", "\t2018–2022 디지털 헬스 기업|2018–2022 Digital health company", "\t2016–2018 디자인 에이전시|2016–2018 Design agency"],
    );
    b.photos("대표 작업|Selected Work", &["모바일 뱅킹 앱 개편|Mobile banking redesign", "병원 예약 서비스|Clinic booking service", "디자인 시스템 '노을'|The Noeul design system"]);
    b.picture("모바일 뱅킹 앱 개편|Mobile Banking Redesign", "송금 단계를 5단계에서 2단계로 줄여 완료율을 31% 높였습니다.|Cut transfers from five steps to two and raised completion by 31%.");
    b.chart(
        "역량|Skills",
        "radar",
        &["사용자 조사|Research", "정보 구조|Information architecture", "시각 디자인|Visual design", "프로토타이핑|Prototyping", "협업|Collaboration"],
        &[("수준|Level", &[9.0, 8.0, 7.0, 9.0, 8.0])],
        &[],
        false,
    );
    b.closing("함께 일해요|Let's work together", "haneul@design.example · 010-0000-0000|haneul@design.example · +82 10-0000-0000");
}

fn pitch_deck(b: &mut B) {
    b.animate = true;
    b.title("그린셀|GreenCell", "가정용 배터리를 나누는 전력 공유 네트워크|A power-sharing network for home batteries");
    b.cards(
        "문제|The Problem",
        &[
            ("남는 전력|Wasted power", "태양광 가정의 낮 시간 잉여 전력 35%가 버려집니다.|35% of daytime solar surplus at home is wasted."),
            ("비싼 저녁 요금|Costly evenings", "저녁 피크 시간 전기 요금은 낮보다 2.4배 비쌉니다.|Evening peak power costs 2.4× the daytime rate."),
            ("불안정한 전력망|Strained grid", "재생 에너지가 늘수록 전력망 균형 비용이 커집니다.|More renewables raise grid balancing costs."),
        ],
    );
    b.process(
        "해결책|Our Solution",
        &[
            ("저장|Store", "낮 시간 잉여 전력을 가정용 배터리에 저장합니다.|Store daytime surplus in home batteries."),
            ("예측|Predict", "AI가 이웃의 수요를 15분 단위로 예측합니다.|AI forecasts neighbours' demand every 15 minutes."),
            ("공유|Share", "필요한 이웃에게 자동으로 전력을 보냅니다.|Power flows automatically to neighbours in need."),
            ("정산|Settle", "공유한 만큼 매달 요금이 할인됩니다.|Bills are credited monthly for what you share."),
        ],
    );
    b.stats(
        "시장 기회|Market Opportunity",
        &[("12조|$9B", "전체 시장 (TAM)|Total market (TAM)"), ("2.1조|$1.6B", "유효 시장 (SAM)|Serviceable market (SAM)"), ("1,800억|$140M", "5년 목표 (SOM)|5-year target (SOM)")],
        "국내 태양광 설치 가구 연 22% 증가|Homes with solar grow 22% a year",
    );
    b.chart(
        "성장 지표|Traction",
        "column",
        &["1Q", "2Q", "3Q", "4Q"],
        &[("참여 가구|Households", &[120.0, 340.0, 780.0, 1450.0])],
        &["시범 단지 3곳 운영|Three pilot districts", "가구당 월 1.8만 원 절감|Saves ₩18K per home a month", "재계약률 96%|96% renewal rate"],
        false,
    );
    b.table(
        "투자 제안|The Ask",
        &[&["항목|Item", "금액|Amount", "비중|Share"], &["연구 개발|R&D", "18억|$1.4M", "45%"], &["설치 확대|Deployment", "12억|$0.9M", "30%"], &["영업·마케팅|Sales & marketing", "6억|$0.45M", "15%"], &["운영 자금|Operations", "4억|$0.3M", "10%"]],
        "medium2-accent2",
    );
    b.closing("시리즈 A 40억 원|Series A · $3M", "ceo@greencell.example");
    b.transitions("fade", "");
}

fn project_timeline(b: &mut B) {
    b.title("차세대 고객 포털 구축|Next-Generation Customer Portal", "프로젝트 계획 · 2027년 1월–9월|Project plan · January–September 2027");
    b.bullets(
        "프로젝트 목표|Project Goals",
        &[
            "흩어진 고객 서비스 5개를 하나의 포털로 통합|Merge five customer services into one portal",
            "모바일 이용 비중 70%에 맞춘 반응형 화면|Responsive design for 70% mobile use",
            "상담 문의 30% 감소|Cut support requests by 30%",
        ],
    );
    b.timeline(
        "주요 일정|Milestones",
        &[
            ("1월|Jan", "착수와 요구 사항 정리|Kick-off and requirements"),
            ("3월|Mar", "화면 설계 확정|Design sign-off"),
            ("5월|May", "1차 개발 완료|First build complete"),
            ("7월|Jul", "통합 시험|Integration testing"),
            ("9월|Sep", "정식 오픈|Go-live"),
        ],
    );
    b.table(
        "단계별 일정과 담당|Phases and Owners",
        &[
            &["단계|Phase", "기간|Dates", "담당|Owner", "상태|Status"],
            &["분석|Analysis", "1월–2월|Jan–Feb", "기획팀|Planning", "완료|Done"],
            &["설계|Design", "2월–3월|Feb–Mar", "디자인팀|Design", "진행 중|In progress"],
            &["개발|Build", "4월–6월|Apr–Jun", "개발팀|Engineering", "예정|Planned"],
            &["시험|Testing", "7월–8월|Jul–Aug", "품질팀|QA", "예정|Planned"],
            &["오픈|Launch", "9월|Sep", "전체|All", "예정|Planned"],
        ],
        "medium2-accent1",
    );
    b.compare(
        "위험과 대응|Risks and Responses",
        "위험|Risks",
        &["기존 시스템 데이터 품질|Legacy data quality", "외부 결제 연동 지연|Payment integration delays", "핵심 인력 이탈|Losing key staff"],
        "대응|Responses",
        &["2월에 데이터 정제 착수|Start data cleanup in February", "모의 연동 환경 미리 구축|Build a mock integration early", "업무 문서화와 교차 교육|Document and cross-train"],
    );
    b.bullets("다음 단계|Next Steps", &["이번 주: 디자인 검토 회의 (목)|This week: design review (Thu)", "다음 주: 개발 환경 준비|Next week: set up the build environment", "월간 보고: 매월 첫째 월요일|Monthly report: first Monday of each month"]);
}

fn company_intro(b: &mut B) {
    b.title("한빛테크놀로지|Hanbit Technology", "기술로 일상을 밝힙니다|Lighting up everyday life with technology");
    b.quote("우리는 누구나 쉽게 쓰는 기술을 만듭니다.|We build technology anyone can use with ease.", "대표이사 이서준|Seojun Lee, CEO");
    b.timeline(
        "연혁|Our History",
        &[("2012", "창업, 첫 스마트 조명 출시|Founded; first smart light"), ("2016", "해외 법인 설립|First overseas office"), ("2020", "누적 판매 100만 대|One million units sold"), ("2024", "스마트홈 플랫폼 공개|Smart home platform"), ("2026", "코스닥 상장|Public listing")],
    );
    b.cards(
        "사업 분야|What We Do",
        &[
            ("스마트 조명|Smart lighting", "가정과 사무실을 위한 연결형 조명과 센서|Connected lights and sensors for homes and offices"),
            ("에너지 관리|Energy management", "건물 전력 사용을 분석해 비용을 줄입니다.|Analytics that cut building energy costs"),
            ("스마트홈 플랫폼|Smart home platform", "여러 회사의 기기를 한 앱으로 제어합니다.|One app for devices from many makers"),
        ],
    );
    b.stats("숫자로 보는 한빛|Hanbit in Numbers", &[("420명|420", "임직원|Employees"), ("23개국|23", "진출 국가|Countries"), ("1,150억|$88M", "2025 매출|2025 revenue"), ("187건|187", "보유 특허|Patents")], "");
    b.closing("함께 성장할 파트너를 찾습니다|Looking for partners to grow with", "www.hanbit.example");
}

fn marketing_plan(b: &mut B) {
    b.title("2027 상반기 마케팅 계획|H1 2027 Marketing Plan", "건강 간식 브랜드 '오늘한입'|The Daily Bite healthy snack brand");
    b.bullets(
        "목표|Goals",
        &["브랜드 인지도 25% → 40%|Brand awareness from 25% to 40%", "온라인 매출 비중 50% 달성|Half of sales online", "재구매율 35% 유지|Keep repeat purchases at 35%"],
    );
    b.cards(
        "목표 고객|Target Audience",
        &[
            ("바쁜 직장인|Busy professionals", "25–39세, 간편하고 건강한 간식을 찾는 사무직|Ages 25–39, office workers wanting quick, healthy snacks"),
            ("운동하는 사람|Fitness fans", "단백질과 당류를 꼼꼼히 확인하는 소비자|Shoppers who check protein and sugar closely"),
            ("자녀를 둔 부모|Parents", "아이 간식의 원재료를 중요하게 여기는 가족|Families who care what goes into kids' snacks"),
        ],
    );
    b.swot(
        "SWOT 분석|SWOT Analysis",
        [
            ("강점|Strengths", &["무첨가 원재료|No additives", "높은 재구매율|High repeat rate"]),
            ("약점|Weaknesses", &["오프라인 유통 부족|Few retail outlets", "작은 광고 예산|Small ad budget"]),
            ("기회|Opportunities", &["건강 간식 시장 성장|Growing healthy snack market", "구독 판매 확산|Rise of subscriptions"]),
            ("위협|Threats", &["대기업 신제품|Big-brand launches", "원재료 가격 상승|Rising ingredient costs"]),
        ],
    );
    b.chart(
        "채널별 예산 배분|Budget by Channel",
        "pie",
        &["소셜 미디어|Social media", "검색 광고|Search ads", "인플루언서|Influencers", "오프라인 행사|Events", "기타|Other"],
        &[("예산|Budget", &[35.0, 25.0, 20.0, 12.0, 8.0])],
        &["총 예산 4.2억 원|Total budget ₩420M", "소셜 미디어 집중|Social media first", "월별 성과로 재배분|Rebalance monthly"],
        false,
    );
    b.table(
        "실행 일정|Campaign Calendar",
        &[
            &["캠페인|Campaign", "1월|Jan", "2월|Feb", "3월|Mar", "4월|Apr", "5월|May", "6월|Jun"],
            &["신제품 출시|Product launch", "●", "●", "", "", "", ""],
            &["새해 건강 챌린지|New-year challenge", "●", "", "", "", "", ""],
            &["봄 나들이 기획전|Spring picnic sale", "", "", "●", "●", "", ""],
            &["가정의 달 선물 세트|Family gift sets", "", "", "", "●", "●", ""],
            &["여름 구독 이벤트|Summer subscription", "", "", "", "", "", "●"],
        ],
        "medium2-accent1",
    );
    b.closing("함께 만들어 가요|Let's make it happen", "마케팅팀|Marketing Team");
}

fn event_invitation(b: &mut B) {
    b.title("민준 ♥ 서연|Minjun ♥ Seoyeon", "2027년 5월 22일 토요일 오후 1시|Saturday, May 22, 2027 · 1 PM");
    b.quote("서로의 봄이 되어 주기로 약속했습니다. 귀한 걸음으로 축복해 주세요.|We promised to be each other's spring. Please come and bless our new beginning.", "민준과 서연 드림|With love, Minjun and Seoyeon");
    b.photos("우리의 이야기|Our Story", &["2019 · 처음 만난 날|2019 · The day we met", "2022 · 첫 여행|2022 · Our first trip", "2026 · 프러포즈|2026 · The proposal"]);
    b.timeline("예식 순서|Program", &[("12:30", "하객 맞이|Guests arrive"), ("13:00", "예식|Ceremony"), ("13:40", "사진 촬영|Photos"), ("14:00", "피로연|Reception")]);
    b.compare(
        "오시는 길|Directions",
        "장소|Venue",
        &["라온 가든 웨딩홀 2층|Raon Garden Hall, 2nd floor", "서울시 중구 꽃길로 12|12 Flower Road, Jung-gu, Seoul"],
        "교통|Getting there",
        &["지하철 2호선 시청역 3번 출구|Subway line 2, City Hall exit 3", "주차 2시간 무료|Two hours of free parking"],
    );
    b.closing("함께해 주셔서 감사합니다|Thank you for celebrating with us", "참석 여부를 5월 10일까지 알려 주세요|Please reply by May 10");
    b.transitions("fade", "");
}

fn photo_album(b: &mut B) {
    b.title("제주 가족 여행|Family Trip to Jeju", "2026년 여름 · 4박 5일|Summer 2026 · Five days");
    b.photos("첫째 날 · 바다|Day 1 · The Sea", &["협재 해변|Hyeopjae Beach", "에메랄드빛 바다|Emerald water", "해 질 녘|Sunset", "모래성 쌓기|Building sandcastles"]);
    b.picture("한라산 등반|Climbing Hallasan", "새벽 5시에 출발해 정상에서 구름 바다를 보았습니다.|We set off at 5 AM and saw a sea of clouds from the top.");
    b.photos("맛있는 기억|Tasty Memories", &["흑돼지 구이|Black pork barbecue", "감귤 따기|Tangerine picking", "해산물 칼국수|Seafood noodles", "오메기떡|Omegi rice cakes", "시장 구경|Local market", "카페 디저트|Café desserts"]);
    b.quote("다음 여름에도 다 함께 오자.|Let's all come back next summer.", "막내 지우의 여행 일기에서|From Jiwoo's travel diary");
    b.transitions("fade", "");
}

fn research(b: &mut B) {
    b.title("도시 열섬 완화를 위한 옥상 녹화의 효과|Green Roofs and Urban Heat Island Mitigation", "환경공학과 연구팀 · 2026 추계 학술대회|Environmental Engineering Lab · Fall 2026 Conference");
    b.bullets(
        "연구 배경|Background",
        &[
            "도심 여름 기온이 교외보다 최대 4.5℃ 높음|City summers run up to 4.5 °C hotter than suburbs",
            "옥상 면적은 도시 표면의 약 20%|Roofs cover about 20% of urban surface",
            "연구 질문: 옥상 녹화가 주변 기온을 얼마나 낮추는가?|Question: how much do green roofs cool their surroundings?",
        ],
    );
    b.process(
        "연구 방법|Method",
        &[
            ("대상 선정|Sites", "녹화 건물 12곳과 일반 건물 12곳|12 green-roof and 12 standard buildings"),
            ("측정|Sensors", "옥상과 주변 기온을 10분 간격으로 3개월 측정|Roof and street temperatures every 10 minutes for 3 months"),
            ("분석|Analysis", "건물 높이·일사량을 통제한 혼합 효과 모형|Mixed-effects model controlling height and sunlight"),
        ],
    );
    b.chart(
        "결과: 시간대별 표면 온도 (℃)|Results: Surface Temperature by Hour (°C)",
        "line",
        &["9시|9 AM", "11시|11 AM", "13시|1 PM", "15시|3 PM", "17시|5 PM", "19시|7 PM"],
        &[("일반 옥상|Standard roof", &[31.0, 42.0, 54.0, 52.0, 44.0, 35.0]), ("녹화 옥상|Green roof", &[27.0, 31.0, 34.0, 34.0, 32.0, 29.0])],
        &[],
        false,
    );
    b.table(
        "통계 분석 결과|Statistical Results",
        &[&["지표|Measure", "일반|Standard", "녹화|Green", "p 값|p-value"], &["최고 표면 온도|Peak surface", "54.1℃|54.1 °C", "34.2℃|34.2 °C", "<0.001"], &["주변 기온|Street air", "33.8℃|33.8 °C", "32.6℃|32.6 °C", "0.004"], &["냉방 전력|Cooling power", "100%", "84%", "0.012"]],
        "medium2-accent1",
    );
    b.bullets("결론과 향후 연구|Conclusions and Future Work", &["옥상 녹화는 한낮 표면 온도를 약 20℃ 낮춤|Green roofs cut midday surface temperature by about 20 °C", "건물 냉방 전력 16% 절감|Building cooling power fell by 16%", "향후: 겨울철 단열 효과와 유지 비용 분석|Next: winter insulation and upkeep costs"]);
    b.notes("질문은 발표 후에 받겠습니다.|Questions are welcome after the talk.");
}

fn training(b: &mut B) {
    b.title("신입 사원 정보 보안 교육|Information Security Basics for New Staff", "인사팀 · 소요 시간 40분|People Team · 40 minutes");
    b.cards(
        "오늘 배울 내용|What You Will Learn",
        &[
            ("비밀번호|Passwords", "안전한 비밀번호를 만들고 관리하는 법|Create and manage strong passwords"),
            ("피싱 메일|Phishing", "의심스러운 메일과 링크를 알아보는 법|Recognise suspicious mail and links"),
            ("자료 보호|Data care", "회사 자료를 밖으로 가져갈 때의 규칙|Rules for taking company data outside"),
            ("사고 신고|Reporting", "문제가 생겼을 때 바로 알리는 절차|How to report an incident right away"),
        ],
    );
    b.compare(
        "좋은 습관과 나쁜 습관|Good and Bad Habits",
        "이렇게 하세요|Do",
        &["12자 이상 문장형 비밀번호|Passphrases of 12+ characters", "2단계 인증 켜기|Turn on two-step sign-in", "자리 비울 때 화면 잠금|Lock your screen when away"],
        "이러면 안 돼요|Don't",
        &["여러 곳에 같은 비밀번호|Reuse passwords", "모르는 첨부 파일 열기|Open unknown attachments", "개인 메일로 업무 파일 전송|Send work files to personal mail"],
    );
    b.process(
        "보안 사고 신고 절차|Incident Reporting Steps",
        &[("멈추기|Stop", "더 이상 클릭하거나 입력하지 않습니다.|Stop clicking or typing."), ("분리|Disconnect", "네트워크 연결을 끊습니다.|Disconnect from the network."), ("신고|Report", "보안팀(내선 1234)에 바로 알립니다.|Call security at ext. 1234."), ("기록|Record", "일어난 일을 시간 순서로 적어 둡니다.|Write down what happened, in order.")],
    );
    b.bullets("확인 퀴즈|Quick Quiz", &["1. 비밀번호를 메모지에 적어 모니터에 붙여도 될까요?|1. May you stick your password on your monitor?", "2. 대표 이름으로 온 송금 요청 메일, 어떻게 할까요?|2. A payment request mail signed by the CEO — what do you do?", "3. 노트북을 잃어버렸다면 가장 먼저 할 일은?|3. You lost your laptop. What comes first?"]);
    b.notes("정답: 1) 안 됩니다 2) 전화로 확인 3) 보안팀 신고|Answers: 1) No 2) Verify by phone 3) Report to security");
    b.closing("수고하셨습니다|Well done", "질문: security@company.example|Questions: security@company.example");
}

fn product_launch(b: &mut B) {
    b.animate = true;
    b.title("에어노트 X|AirNote X", "생각을 바로 글로 · 2027년 3월 출시|From thought to text · launching March 2027");
    b.quote("회의가 끝나면 회의록도 끝나 있어야 합니다.|When the meeting ends, the minutes should be done.", "제품 총괄 박지민|Jimin Park, Head of Product");
    b.cards(
        "핵심 기능|Key Features",
        &[
            ("실시간 받아쓰기|Live transcription", "한국어·영어 혼합 대화를 98% 정확도로 받아씁니다.|Transcribes mixed Korean and English with 98% accuracy."),
            ("자동 요약|Auto summary", "회의가 끝나면 결정 사항과 할 일을 정리합니다.|Lists decisions and action items when the meeting ends."),
            ("72시간 배터리|72-hour battery", "한 번 충전으로 사흘 동안 녹음합니다.|Records for three days on one charge."),
        ],
    );
    b.table(
        "모델과 가격|Models and Pricing",
        &[&["구분|", "라이트|Lite", "프로|Pro", "팀|Team"], &["가격|Price", "19만 원|$149", "29만 원|$229", "월 9,900원/인|$8/user/mo"], &["저장 공간|Storage", "32GB", "128GB", "무제한|Unlimited"], &["자동 요약|Auto summary", "월 10회|10 a month", "무제한|Unlimited", "무제한|Unlimited"], &["공유 작업 공간|Shared workspace", "-", "-", "●"]],
        "medium2-accent1",
    );
    b.timeline("출시 일정|Launch Plan", &[("1월|Jan", "사전 체험단 모집|Beta sign-ups"), ("2월|Feb", "미디어 공개 행사|Press event"), ("3월|Mar", "온라인 정식 판매|Online sales open"), ("4월|Apr", "매장 판매 시작|Retail rollout")]);
    b.closing("지금 사전 예약하세요|Pre-order today", "airnote.example");
    b.transitions("push", "l");
}

fn weekly_meeting(b: &mut B) {
    b.title("주간 회의|Weekly Team Meeting", "모바일 개발팀 · 12월 셋째 주|Mobile Team · Third week of December");
    b.agenda("안건|Agenda", &["지난주 성과|Last week's results", "이번 주 계획|This week's plan", "이슈와 도움 요청|Issues and asks", "공지 사항|Announcements"]);
    b.compare(
        "지난주 성과|Last Week",
        "완료|Done",
        &["로그인 화면 개편 배포|Shipped the new sign-in screen", "충돌률 0.8% → 0.3%|Crash rate 0.8% → 0.3%", "앱 크기 12% 감소|App size down 12%"],
        "진행 중|In progress",
        &["알림 설정 화면 (70%)|Notification settings (70%)", "결제 모듈 교체 (40%)|Payment module swap (40%)"],
    );
    b.table(
        "이번 주 계획|This Week",
        &[&["작업|Task", "담당|Owner", "마감|Due", "우선순위|Priority"], &["알림 설정 완료|Finish notification settings", "정우|Jungwoo", "수|Wed", "높음|High"], &["결제 모듈 시험|Test payment module", "수아|Sua", "금|Fri", "높음|High"], &["접근성 점검|Accessibility audit", "도윤|Doyun", "목|Thu", "보통|Medium"], &["릴리스 노트 작성|Write release notes", "하린|Harin", "금|Fri", "낮음|Low"]],
        "medium2-accent1",
    );
    b.chart(
        "스프린트 진척도|Sprint Burndown",
        "area",
        &["월|Mon", "화|Tue", "수|Wed", "목|Thu", "금|Fri"],
        &[("남은 작업|Remaining", &[42.0, 35.0, 27.0, 18.0, 8.0])],
        &["목표보다 하루 빠름|One day ahead of plan", "남은 작업 8점|8 points left"],
        false,
    );
    b.bullets("이슈와 공지|Issues and Notices", &["디자인 검토 일정 조정 필요 (화 → 목)|Move the design review from Tue to Thu", "테스트 기기 2대 추가 요청|Request two more test devices", "12월 24일 오후 반차 권장|Afternoon off encouraged on Dec 24"]);
}

fn thesis_defense(b: &mut B) {
    b.title("소규모 언어 모델의 한국어 요약 성능 향상 연구|Improving Korean Summarisation in Small Language Models", "석사 학위 논문 심사 · 컴퓨터공학과 정유진|Master's thesis defense · Yujin Jung, Computer Science");
    b.agenda("발표 순서|Outline", &["연구 동기|Motivation", "관련 연구|Related work", "제안 방법|Proposed method", "실험 결과|Results", "결론|Conclusion"]);
    b.bullets(
        "연구 동기와 질문|Motivation and Questions",
        &[
            "작은 모델은 비용이 낮지만 한국어 요약 품질이 떨어짐|Small models are cheap but summarise Korean poorly",
            "연구 질문|Research questions",
            "\tRQ1. 데이터 증강이 품질을 얼마나 높이는가?|RQ1. How much does data augmentation help?",
            "\tRQ2. 지식 증류가 큰 모델과의 격차를 줄이는가?|RQ2. Does distillation close the gap to large models?",
        ],
    );
    b.process(
        "제안 방법|Proposed Method",
        &[("데이터 수집|Collect", "뉴스·회의록 요약 쌍 12만 건|120K news and minutes summary pairs"), ("증강|Augment", "역번역과 문장 재배열로 3배 확장|Back-translation and reordering, 3× data"), ("증류|Distil", "큰 모델의 출력을 정답으로 학습|Train on a large model's outputs"), ("평가|Evaluate", "자동 지표와 사람 평가 병행|Automatic metrics plus human review")],
    );
    b.chart(
        "실험 결과 (ROUGE-L)|Results (ROUGE-L)",
        "bar",
        &["기준 모델|Baseline", "+증강|+Augmentation", "+증류|+Distillation", "+둘 다|+Both", "큰 모델|Large model"],
        &[("점수|Score", &[31.2, 34.8, 36.1, 38.9, 40.3])],
        &["큰 모델 대비 96.5% 성능|96.5% of the large model", "추론 비용은 1/12|At 1/12 of the cost"],
        false,
    );
    b.bullets("기여와 한계|Contributions and Limitations", &["기여|Contributions", "\t한국어 요약 증강 기법 공개|Released Korean augmentation methods", "\t작은 모델로 실용 수준 달성|Practical quality with a small model", "한계|Limitations", "\t긴 문서(1만 자 이상)에서 성능 저하|Weaker on very long documents"]);
    b.closing("감사합니다|Thank you", "질의응답|Questions and discussion");
}

fn year_in_review(b: &mut B) {
    b.animate = true;
    b.title("2026 한 해 돌아보기|2026 Year in Review", "함께 만든 한 해, 고맙습니다|Thank you for a year we built together");
    b.stats("올해의 숫자|The Year in Numbers", &[("3개|3", "새 서비스 출시|New services"), ("2.4배|2.4×", "사용자 증가|User growth"), ("98.9%", "서비스 가용률|Uptime"), ("36명|36", "새 동료|New colleagues")], "");
    b.chart(
        "월별 활성 사용자 (만 명)|Monthly Active Users (10K)",
        "column",
        &["1월|Jan", "3월|Mar", "5월|May", "7월|Jul", "9월|Sep", "11월|Nov"],
        &[("2025", &[18.0, 20.0, 22.0, 23.0, 25.0, 27.0]), ("2026", &[30.0, 36.0, 44.0, 51.0, 58.0, 65.0])],
        &[],
        false,
    );
    b.timeline("주요 순간|Highlights", &[("2월|Feb", "모바일 앱 2.0|Mobile app 2.0"), ("5월|May", "첫 해외 진출|First overseas launch"), ("8월|Aug", "올해의 서비스 수상|Service of the Year award"), ("11월|Nov", "100만 사용자 돌파|One million users")]);
    b.cards(
        "2027 목표|Goals for 2027",
        &[
            ("더 넓게|Reach", "아시아 3개국 추가 진출|Launch in three more Asian markets"),
            ("더 깊게|Depth", "기업 고객 전용 요금제 출시|Plans built for business customers"),
            ("더 단단하게|Strength", "서비스 가용률 99.95% 달성|Reach 99.95% uptime"),
        ],
    );
    b.closing("새해에도 잘 부탁드립니다|Here's to the year ahead", "2027");
    b.transitions("fade", "");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_template_builds_in_both_languages() {
        assert!(DEFS.len() >= 16);
        for lang in ["ko", "en"] {
            let infos = list(lang);
            assert_eq!(infos.len(), DEFS.len());
            for info in infos {
                let p = build(&info.id, lang).unwrap();
                assert!((4..=8).contains(&p.slides.len()), "{} has {} slides", info.id, p.slides.len());
                let text: String = p.slides.iter().flat_map(|s| s.elements.iter()).map(|e| e.plain_text()).collect();
                assert!(!text.contains('|'), "{}: unsplit text", info.id);
                assert_eq!(crate::util::has_hangul(&text), lang == "ko", "{} {lang}", info.id);
            }
        }
    }
}
