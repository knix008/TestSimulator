//! Document templates (the start page's template chooser, like other word processors'): each is
//! written as editor markup and read through the HTML importer, in Korean or English.

use crate::import::html;
use crate::model::*;
use serde::Serialize;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TemplateInfo {
    pub id: &'static str,
    /// basic, letters, reports, business, education, personal, print
    pub category: &'static str,
    pub name: String,
    pub description: String,
    /// Paper orientation and columns, so the chooser can draw the thumbnail.
    pub landscape: bool,
    pub columns: u8,
    /// It has pictures / tables (letters and cards have neither).
    pub pictures: bool,
    pub tables: bool,
}

struct Def {
    id: &'static str,
    category: &'static str,
    name: (&'static str, &'static str),
    description: (&'static str, &'static str),
}

const DEFS: &[Def] = &[
    Def { id: "blank", category: "basic", name: ("빈 문서", "Blank"), description: ("아무것도 없는 A4 문서", "An empty A4 document") },
    Def { id: "blank-landscape", category: "basic", name: ("빈 문서 (가로)", "Blank Landscape"), description: ("가로 방향 A4 문서", "An empty landscape A4 document") },
    Def { id: "note", category: "basic", name: ("메모장", "Note Taking"), description: ("제목과 날짜가 있는 메모", "Notes with a title and the date") },
    Def { id: "letter", category: "letters", name: ("편지", "Letter"), description: ("보내는 사람, 받는 사람, 본문, 서명", "Sender, recipient, body and signature") },
    Def { id: "cover-letter", category: "letters", name: ("자기소개 편지", "Cover Letter"), description: ("입사 지원용 편지", "A letter for a job application") },
    Def { id: "memo", category: "business", name: ("업무 메모", "Memo"), description: ("수신, 발신, 날짜, 제목", "To, from, date and subject") },
    Def { id: "report", category: "reports", name: ("보고서", "Report"), description: ("표지, 목차, 장과 절, 각주", "Cover, contents, sections and footnotes") },
    Def { id: "essay", category: "reports", name: ("에세이", "Essay"), description: ("제목, 저자, 본문, 참고 문헌", "Title, author, body and references") },
    Def { id: "academic", category: "reports", name: ("학술 논문", "Research Paper"), description: ("초록, 서론, 방법, 결과, 참고 문헌", "Abstract, introduction, method, results, references") },
    Def { id: "proposal", category: "business", name: ("제안서", "Proposal"), description: ("목표, 범위, 일정, 예산", "Goals, scope, schedule and budget") },
    Def { id: "business-plan", category: "business", name: ("사업 계획서", "Business Plan"), description: ("요약, 시장, 전략, 재무", "Summary, market, strategy and finance") },
    Def { id: "invoice", category: "business", name: ("청구서", "Invoice"), description: ("품목 표와 합계", "Item table and totals") },
    Def { id: "minutes", category: "business", name: ("회의록", "Meeting Minutes"), description: ("참석자, 안건, 결정, 할 일", "Attendees, agenda, decisions and action items") },
    Def { id: "press-release", category: "business", name: ("보도 자료", "Press Release"), description: ("헤드라인, 리드, 본문, 연락처", "Headline, lead, body and contact") },
    Def { id: "resume", category: "personal", name: ("이력서", "Résumé"), description: ("경력, 학력, 기술", "Experience, education and skills") },
    Def { id: "recipe", category: "personal", name: ("요리법", "Recipe"), description: ("재료 목록과 조리 순서", "Ingredients and steps") },
    Def { id: "journal", category: "personal", name: ("일기", "Journal"), description: ("날짜별 기록", "Dated entries") },
    Def { id: "checklist", category: "personal", name: ("체크리스트", "Checklist"), description: ("확인 상자가 있는 할 일 목록", "A to-do list with check boxes") },
    Def { id: "lesson-plan", category: "education", name: ("수업 계획서", "Lesson Plan"), description: ("목표, 준비물, 활동, 평가", "Objectives, materials, activities, assessment") },
    Def { id: "novel", category: "education", name: ("소설 원고", "Novel Manuscript"), description: ("표지와 장 나눔이 있는 원고", "A manuscript with a title page and chapters") },
    Def { id: "newsletter", category: "print", name: ("소식지", "Newsletter"), description: ("두 단 소식지", "A two-column newsletter") },
    Def { id: "flyer", category: "print", name: ("전단지", "Flyer"), description: ("큰 제목과 행사 정보", "A big headline and event details") },
    Def { id: "poster", category: "print", name: ("포스터", "Poster"), description: ("가로 방향 포스터", "A landscape poster") },
    Def { id: "certificate", category: "print", name: ("상장", "Certificate"), description: ("테두리가 있는 가로 상장", "A landscape certificate with a border") },
    Def { id: "thank-you-letter", category: "letters", name: ("감사 편지", "Thank-You Letter"), description: ("도움에 고마움을 전하는 편지", "Thanks for someone's help") },
    Def { id: "personal-letter", category: "letters", name: ("안부 편지", "Personal Letter"), description: ("가까운 사람에게 쓰는 편지", "A letter to someone close") },
    Def { id: "recommendation", category: "letters", name: ("추천서", "Recommendation Letter"), description: ("사람을 추천하는 공식 편지", "A formal letter recommending someone") },
    Def { id: "resignation", category: "letters", name: ("사직서", "Resignation Letter"), description: ("퇴사 날짜와 인사", "The last day and a farewell") },
    Def { id: "birthday-card", category: "cards", name: ("생일 카드", "Birthday Card"), description: ("엽서 크기의 생일 축하 카드", "A postcard-size birthday card") },
    Def { id: "thank-you-card", category: "cards", name: ("감사 카드", "Thank-You Card"), description: ("엽서 크기의 감사 카드", "A postcard-size thank-you card") },
    Def { id: "invitation", category: "cards", name: ("초대장", "Invitation"), description: ("날짜, 시간, 장소, 회신", "Date, time, place and RSVP") },
    Def { id: "holiday-card", category: "cards", name: ("연하장", "Season's Greetings"), description: ("새해 인사 카드", "A New Year greeting card") },
];

/// A template picture (crates/docscore/assets/templates, drawn from src/*.svg by
/// scripts/make-template-pictures.ps1) as an `<img>` the HTML importer reads, `width` pt wide at the
/// picture's own proportions. `attrs` places it (data-wrap …) and gives it a caption.
fn pic(name: &str, width: f32, attrs: &str, alt: &str) -> String {
    use base64::Engine;
    let (bytes, ratio): (&[u8], f32) = match name {
        "avatar" => (include_bytes!("../assets/templates/avatar.png"), 1.0),
        "book" => (include_bytes!("../assets/templates/book.png"), 0.625),
        "chart" => (include_bytes!("../assets/templates/chart.png"), 0.625),
        "festival" => (include_bytes!("../assets/templates/festival.png"), 0.625),
        "food" => (include_bytes!("../assets/templates/food.png"), 0.625),
        "growth" => (include_bytes!("../assets/templates/growth.png"), 0.625),
        "logo" => (include_bytes!("../assets/templates/logo.png"), 1.0),
        "medal" => (include_bytes!("../assets/templates/medal.png"), 1.0),
        "meeting" => (include_bytes!("../assets/templates/meeting.png"), 0.625),
        "scenery" => (include_bytes!("../assets/templates/scenery.png"), 0.625),
        "watercycle" => (include_bytes!("../assets/templates/watercycle.png"), 0.625),
        _ => return String::new(),
    };
    format!(
        "<img src=\"data:image/png;base64,{}\" style=\"width:{width}pt;height:{}pt\" alt=\"{alt}\" {attrs}>",
        base64::engine::general_purpose::STANDARD.encode(bytes),
        width * ratio
    )
}

/// A picture on a line of its own, centred, with a caption.
fn figure(name: &str, width: f32, alt: &str, caption: &str) -> String {
    format!("<p style=\"text-align:center\">{}</p>", pic(name, width, &format!("data-caption=\"{caption}\""), alt))
}

/// A picture the text wraps around, on the right of the column.
fn side(name: &str, width: f32, alt: &str) -> String {
    pic(name, width, "data-wrap=\"square\" data-align=\"right\" data-dist=\"9\"", alt)
}

/// A postcard (A6 landscape) with a coloured page and a border.
fn card_page(doc: &mut Document, color: &str, border: &str) {
    doc.page.width = 148.0;
    doc.page.height = 105.0;
    doc.page.margin_top = 12.0;
    doc.page.margin_bottom = 10.0;
    doc.page.margin_left = 14.0;
    doc.page.margin_right = 14.0;
    doc.look.page_color = color.into();
    doc.look.page_border = border.into();
}

/// An inline shape (heart, star …) of the given size and fill, as the editor writes it.
fn shape(kind: &str, size: f32, fill: &str) -> String {
    format!("<span class=\"shape\" data-shape=\"{kind}\" data-w=\"{size}\" data-h=\"{size}\" data-fill=\"{fill}\" data-stroke=\"\" data-sw=\"0\" data-text=\"\"></span>")
}

pub fn list(lang: &str) -> Vec<TemplateInfo> {
    let ko = lang.starts_with("ko");
    DEFS.iter()
        .map(|d| {
            let doc = build(d.id, ko);
            TemplateInfo {
                id: d.id,
                category: d.category,
                name: (if ko { d.name.0 } else { d.name.1 }).to_string(),
                description: (if ko { d.description.0 } else { d.description.1 }).to_string(),
                landscape: doc.page.landscape(),
                columns: doc.page.columns,
                pictures: stats(&doc).images > 0,
                tables: stats(&doc).tables > 0,
            }
        })
        .collect()
}

/// A new document from a template (None for an unknown id).
pub fn template(id: &str, lang: &str) -> Option<Document> {
    let def = DEFS.iter().find(|d| d.id == id)?;
    let ko = lang.starts_with("ko");
    let mut doc = build(def.id, ko);
    if id != "blank" && id != "blank-landscape" {
        doc.meta.title = (if ko { def.name.0 } else { def.name.1 }).to_string();
    } else {
        doc.meta.title.clear();
    }
    doc.meta.language = if ko { "ko".into() } else { "en".into() };
    Some(doc)
}

fn from(markup: &str) -> Document {
    let mut doc = html::read(markup);
    doc.meta = Meta::default();
    if doc.look.font_size <= 0.0 {
        doc.look.font_size = 11.0;
    }
    doc
}

fn para(style: &str, text: &str) -> Vec<Block> {
    vec![Block::para(style, text)]
}

fn page_number_footer() -> Vec<Block> {
    let mut p = Paragraph::styled("p", Vec::new());
    p.align = "center".into();
    p.inlines.push(Inline::Field { field: "page".into() });
    vec![Block::Paragraph(p)]
}

fn build(id: &str, ko: bool) -> Document {
    let t = |k: &'static str, e: &'static str| if ko { k } else { e };
    let mut doc = match id {
        "blank" | "blank-landscape" => {
            let mut d = Document::new();
            d.blocks.push(Block::para("p", ""));
            d
        }
        "note" => from(&format!(
            "<p class=\"title\">{}</p><p class=\"subtitle\"><span class=\"field\" data-field=\"date\"></span></p><h2>{}</h2><p>{}</p><ul><li>{}</li><li>{}</li></ul><h2>{}</h2><p>{}</p><table data-borders=\"grid\"><tr><th>{}</th><th>{}</th><th>{}</th></tr><tr><td>{}</td><td>{}</td><td>{}</td></tr><tr><td>{}</td><td>{}</td><td>{}</td></tr></table>",
            t("메모", "Notes"),
            t("요점", "Key points"),
            side("meeting", 150.0, t("회의 그림", "A meeting")),
            t("첫 번째 요점", "First point"),
            t("두 번째 요점", "Second point"),
            t("자세히", "Details"),
            t("여기에 내용을 적으세요.", "Write here."),
            t("할 일", "Task"),
            t("담당", "Owner"),
            t("기한", "Due"),
            t("자료 정리", "Gather the notes"),
            t("홍길동", "Alex"),
            t("금요일", "Friday"),
            t("결과 공유", "Share the results"),
            t("김철수", "Sam"),
            t("다음 주", "Next week")
        )),
        "letter" => from(&format!(
            "<p style=\"text-align:right\">{}<br>{}<br>{}</p><p style=\"text-align:right\"><span class=\"field\" data-field=\"date\"></span></p><p>{}<br>{}<br>{}</p><p>{}</p><p>{}</p><p>{}</p><p>{}</p><p>{}</p>",
            t("홍길동", "Your Name"),
            t("서울특별시 중구 세종대로 1", "123 Main Street"),
            t("010-0000-0000", "(555) 555-0100"),
            t("받는 분 이름", "Recipient Name"),
            t("회사 이름", "Company"),
            t("주소", "Address"),
            t("안녕하십니까,", "Dear Recipient,"),
            t("편지의 첫 문단입니다. 편지를 쓰는 까닭을 밝힙니다.", "This is the first paragraph of your letter. Say why you are writing."),
            t("둘째 문단에서 자세한 내용을 적습니다.", "Give the details in the second paragraph."),
            t("감사합니다.", "Sincerely,"),
            t("홍길동 드림", "Your Name")
        )),
        "cover-letter" => from(&format!(
            "<h1>{}</h1><p class=\"nospacing\">{}</p><p class=\"nospacing\">{}</p><hr><p><span class=\"field\" data-field=\"date\"></span></p><p>{}</p><p>{}</p><p>{}</p><p>{}</p><p>{}</p><p><b>{}</b></p>",
            t("홍길동", "Your Name"),
            t("이메일 · 전화 · 포트폴리오 주소", "Email · Phone · Portfolio"),
            t("지원 직무: 소프트웨어 엔지니어", "Position: Software Engineer"),
            t("채용 담당자님께,", "Dear Hiring Manager,"),
            t("귀사의 소프트웨어 엔지니어 자리에 지원합니다. 이 자리에 관심을 갖게 된 까닭을 적으세요.", "I am writing to apply for the Software Engineer position. Say what draws you to the role."),
            t("지금까지의 경험과 성과 가운데 이 자리와 맞는 것을 두세 가지 적으세요.", "Describe two or three achievements that fit the role."),
            t("면접 기회를 주시면 더 자세히 말씀드리겠습니다.", "I would welcome the chance to discuss this further."),
            t("감사합니다.", "Sincerely,"),
            t("홍길동", "Your Name")
        )),
        "memo" => from(&format!(
            "<p class=\"title\">{}{}</p><table data-borders=\"horizontal\"><tr><td><b>{}</b></td><td>{}</td></tr><tr><td><b>{}</b></td><td>{}</td></tr><tr><td><b>{}</b></td><td><span class=\"field\" data-field=\"date\"></span></td></tr><tr><td><b>{}</b></td><td>{}</td></tr></table><p>{}</p><p>{}</p>",
            side("logo", 48.0, t("회사 로고", "Company logo")),
            t("업무 메모", "Memo"),
            t("수신", "To"),
            t("전 직원", "All staff"),
            t("발신", "From"),
            t("총무팀", "Office Manager"),
            t("날짜", "Date"),
            t("제목", "Subject"),
            t("사무실 이전 안내", "Office move"),
            t("메모의 요점을 첫 문단에 적으세요.", "State the point of the memo in the first paragraph."),
            t("필요한 경우 자세한 내용과 할 일을 덧붙이세요.", "Add the details and what readers should do.")
        )),
        "report" => {
            let mut d = from(&format!(
                "<p class=\"title\" style=\"margin-top:96pt\">{}</p><p class=\"subtitle\">{}</p>{}<p>{}</p><p><span class=\"field\" data-field=\"date\"></span></p><hr class=\"page-break\"><div class=\"toc\" data-toc=\"1\" data-levels=\"3\"></div><hr class=\"page-break\"><h1>{}</h1><p>{}<sup class=\"fn-ref\" data-note=\"1\">1</sup></p><h2>{}</h2><p>{}</p><h1>{}</h1><p>{}</p><table data-borders=\"grid\"><tr><th>{}</th><th>{}</th><th>{}</th></tr><tr><td>{}</td><td>120</td><td>+8%</td></tr><tr><td>{}</td><td>95</td><td>-3%</td></tr></table><p class=\"caption\">{}</p>{}<h1>{}</h1><p>{}</p><div data-note-body=\"1\"><p>{}</p></div>",
                t("보고서 제목", "Report Title"),
                t("부제목 — 보고서의 범위", "Subtitle — the scope of the report"),
                figure("growth", 300.0, t("표지 그래프", "Cover chart"), ""),
                t("작성자 이름", "Author Name"),
                t("1. 개요", "1. Overview"),
                t("보고서의 목적과 배경을 적으세요.", "Describe the purpose and background of the report."),
                t("1.1 범위", "1.1 Scope"),
                t("다루는 내용과 다루지 않는 내용을 밝히세요.", "Say what the report covers and what it leaves out."),
                t("2. 분석", "2. Analysis"),
                t("자료와 분석 결과를 적으세요.", "Present the data and the analysis."),
                t("항목", "Item"),
                t("값", "Value"),
                t("변화", "Change"),
                t("항목 A", "Item A"),
                t("항목 B", "Item B"),
                t("표 1. 주요 지표", "Table 1. Key figures"),
                figure("chart", 300.0, t("분기별 막대그래프", "Bar chart by quarter"), t("그림 1. 분기별 추이", "Figure 1. Trend by quarter")),
                t("3. 결론", "3. Conclusion"),
                t("결론과 권고 사항을 적으세요.", "State the conclusions and recommendations."),
                t("각주 내용을 여기에 적습니다.", "Footnote text goes here.")
            ));
            d.footer = page_number_footer();
            d.different_first = true;
            d
        }
        "essay" => {
            let mut d = from(&format!(
                "<h1 style=\"text-align:center\">{}</h1><p style=\"text-align:center\">{}</p><p style=\"text-indent:24pt;line-height:1.74\">{}</p>{}<p style=\"text-indent:24pt;line-height:1.74\">{}</p><table data-borders=\"horizontal\"><tr><th>{}</th><th>{}</th></tr><tr><td>{}</td><td>{}</td></tr><tr><td>{}</td><td>{}</td></tr></table><p class=\"caption\">{}</p><p style=\"text-indent:24pt;line-height:1.74\">{}</p><h2>{}</h2><p style=\"margin-left:24pt;text-indent:-24pt\">{}</p>",
                t("에세이 제목", "Essay Title"),
                t("이름 · 과목 · 날짜", "Name · Course · Date"),
                t("서론: 주제와 주장을 밝히는 문단입니다.", "Introduction: state the topic and your thesis."),
                figure("scenery", 260.0, t("산과 호수 풍경", "Mountains and a lake"), t("그림 1. 주제를 보여 주는 그림", "Figure 1. A picture of the topic")),
                t("본론: 주장을 뒷받침하는 근거를 적습니다.", "Body: give the evidence that supports your thesis."),
                t("주장", "Claim"),
                t("근거", "Evidence"),
                t("첫째 주장", "First claim"),
                t("자료나 예", "Data or an example"),
                t("둘째 주장", "Second claim"),
                t("인용이나 연구", "A quote or a study"),
                t("표 1. 주장과 근거", "Table 1. Claims and evidence"),
                t("결론: 주장을 다시 정리합니다.", "Conclusion: sum up your argument."),
                t("참고 문헌", "Works Cited"),
                t("저자. (연도). 책 제목. 출판사.", "Author. (Year). Title of the Book. Publisher.")
            ));
            d.footer = page_number_footer();
            d
        }
        "academic" => {
            let mut d = from(&format!(
                "<p class=\"title\" style=\"text-align:center;font-size:20pt\">{}</p><p style=\"text-align:center\">{}<br><i>{}</i></p><h2>{}</h2><p class=\"quote\" style=\"text-align:justify\">{}</p><p><b>{}</b> {}</p><h1>1. {}</h1><p style=\"text-align:justify\">{}<sup class=\"fn-ref\" data-note=\"1\">1</sup></p><h1>2. {}</h1><p style=\"text-align:justify\">{}</p><p style=\"text-align:center\"><span class=\"math\" data-tex=\"E = mc^2\">E = mc^2</span></p><h1>3. {}</h1><p>{}</p><table data-borders=\"horizontal\"><tr><th>{}</th><th style=\"text-align:right\">{}</th><th style=\"text-align:right\">{}</th></tr><tr><td>{}</td><td style=\"text-align:right\">42.1</td><td style=\"text-align:right\">3.2</td></tr><tr><td>{}</td><td style=\"text-align:right\">57.8</td><td style=\"text-align:right\">2.9</td></tr></table><p class=\"caption\">{}</p>{}<h1>4. {}</h1><p>{}</p><h1>{}</h1><ol><li>{}</li><li>{}</li></ol><div data-note-body=\"1\"><p>{}</p></div>",
                t("논문 제목", "Title of the Paper"),
                t("저자 1, 저자 2", "Author One, Author Two"),
                t("소속 기관", "Affiliation"),
                t("초록", "Abstract"),
                t("연구의 목적, 방법, 결과, 결론을 200자 안팎으로 요약합니다.", "Summarize the purpose, method, results and conclusion in about 200 words."),
                t("주제어:", "Keywords:"),
                t("키워드 1, 키워드 2, 키워드 3", "keyword one, keyword two, keyword three"),
                t("서론", "Introduction"),
                t("연구 배경과 문제를 적습니다.", "Describe the background and the research question."),
                t("방법", "Method"),
                t("실험 또는 분석 방법을 적습니다.", "Describe the experiment or the analysis."),
                t("결과", "Results"),
                t("결과를 적습니다.", "Report the results."),
                t("집단", "Group"),
                t("평균", "Mean"),
                t("표준편차", "SD"),
                t("대조군", "Control"),
                t("실험군", "Treatment"),
                t("표 1. 집단별 결과", "Table 1. Results by group"),
                figure("growth", 280.0, t("두 집단의 변화 그래프", "Change in the two groups"), t("그림 1. 시간에 따른 변화", "Figure 1. Change over time")),
                t("논의", "Discussion"),
                t("결과의 의미를 논의합니다.", "Discuss what the results mean."),
                t("참고 문헌", "References"),
                t("저자 (연도). 논문 제목. 학술지, 권(호), 쪽.", "Author (Year). Title. Journal, Vol(No), pages."),
                t("저자 (연도). 책 제목. 출판사.", "Author (Year). Book Title. Publisher."),
                t("각주 내용.", "Footnote text.")
            ));
            d.footer = page_number_footer();
            d
        }
        "proposal" => from(&format!(
            "<p class=\"title\">{}</p><p class=\"subtitle\">{}</p><h1>{}</h1><p>{}</p>{}<h1>{}</h1><ul><li>{}</li><li>{}</li><li>{}</li></ul><h1>{}</h1><table data-borders=\"grid\"><tr><th>{}</th><th>{}</th><th>{}</th></tr><tr><td>1</td><td>{}</td><td>{}</td></tr><tr><td>2</td><td>{}</td><td>{}</td></tr><tr><td>3</td><td>{}</td><td>{}</td></tr></table><h1>{}</h1><table data-borders=\"horizontal\"><tr><th>{}</th><th style=\"text-align:right\">{}</th></tr><tr><td>{}</td><td style=\"text-align:right\">5,000,000</td></tr><tr><td>{}</td><td style=\"text-align:right\">1,200,000</td></tr><tr><td><b>{}</b></td><td style=\"text-align:right\"><b>6,200,000</b></td></tr></table>",
            t("프로젝트 제안서", "Project Proposal"),
            t("제안 기관 · 날짜", "Prepared by · Date"),
            t("목표", "Objective"),
            t("이 프로젝트가 이루려는 것을 한두 문장으로 적습니다.", "State what the project will achieve in one or two sentences."),
            figure("chart", 280.0, t("기대 효과 그래프", "Expected results"), t("그림 1. 기대 효과", "Figure 1. Expected results")),
            t("범위", "Scope"),
            t("포함되는 작업 1", "Work item one"),
            t("포함되는 작업 2", "Work item two"),
            t("제외되는 작업", "Out of scope"),
            t("일정", "Schedule"),
            t("단계", "Phase"),
            t("내용", "Work"),
            t("기간", "Duration"),
            t("분석", "Analysis"),
            t("2주", "2 weeks"),
            t("개발", "Build"),
            t("6주", "6 weeks"),
            t("시험과 인도", "Test and deliver"),
            t("2주", "2 weeks"),
            t("예산", "Budget"),
            t("항목", "Item"),
            t("금액(원)", "Amount"),
            t("인건비", "Labor"),
            t("장비", "Equipment"),
            t("합계", "Total")
        )),
        "business-plan" => {
            let mut d = from(&format!(
                "<p style=\"margin-top:110pt;text-align:center\">{}</p><p class=\"title\" style=\"text-align:center\">{}</p><p class=\"subtitle\" style=\"text-align:center\">{}</p><hr class=\"page-break\"><div class=\"toc\" data-toc=\"1\" data-levels=\"2\"></div><hr class=\"page-break\"><h1>{}</h1><p>{}</p><h1>{}</h1>{}<h2>{}</h2><p>{}</p><h2>{}</h2><p>{}</p><h1>{}</h1><ol><li>{}</li><li>{}</li><li>{}</li></ol><h1>{}</h1><table data-borders=\"grid\"><tr><th></th><th>{}</th><th>{}</th><th>{}</th></tr><tr><td>{}</td><td>100</td><td>250</td><td>480</td></tr><tr><td>{}</td><td>120</td><td>200</td><td>310</td></tr><tr><td>{}</td><td>-20</td><td>50</td><td>170</td></tr></table>{}",
                pic("logo", 110.0, "", t("회사 로고", "Company logo")),
                t("회사 이름", "Company Name"),
                t("사업 계획서", "Business Plan"),
                t("요약", "Executive Summary"),
                t("사업의 핵심을 한 쪽 안에 요약합니다.", "Summarize the business on one page."),
                t("시장 분석", "Market Analysis"),
                figure("growth", 280.0, t("시장 성장 그래프", "Market growth"), t("그림 1. 시장 규모의 성장", "Figure 1. Growth of the market")),
                t("목표 고객", "Target customers"),
                t("누가 왜 이 제품을 살지 적습니다.", "Who will buy, and why."),
                t("경쟁", "Competition"),
                t("경쟁자와 차별점을 적습니다.", "Competitors and how you differ."),
                t("전략", "Strategy"),
                t("제품", "Product"),
                t("가격", "Pricing"),
                t("판매 경로", "Channels"),
                t("재무 계획 (백만 원)", "Financial Plan (thousands)"),
                t("1년차", "Year 1"),
                t("2년차", "Year 2"),
                t("3년차", "Year 3"),
                t("매출", "Revenue"),
                t("비용", "Costs"),
                t("이익", "Profit"),
                figure("chart", 280.0, t("연도별 매출과 이익", "Revenue and profit by year"), t("그림 2. 연도별 매출과 이익", "Figure 2. Revenue and profit by year"))
            ));
            d.footer = page_number_footer();
            d.different_first = true;
            d
        }
        "invoice" => from(&format!(
            "<table><tr><td style=\"width:60%\"><p>{}</p><p class=\"title\" style=\"font-size:26pt\">{}</p></td><td><p style=\"text-align:right\"><b>{}</b> INV-0001<br><b>{}</b> <span class=\"field\" data-field=\"date\"></span></p></td></tr></table><table><tr><td><p><b>{}</b><br>{}<br>{}</p></td><td><p><b>{}</b><br>{}<br>{}</p></td></tr></table><table data-borders=\"grid\" data-style=\"accent\"><tr><th>{}</th><th style=\"text-align:right\">{}</th><th style=\"text-align:right\">{}</th><th style=\"text-align:right\">{}</th></tr><tr><td>{}</td><td style=\"text-align:right\">2</td><td style=\"text-align:right\">50,000</td><td style=\"text-align:right\">100,000</td></tr><tr><td>{}</td><td style=\"text-align:right\">1</td><td style=\"text-align:right\">80,000</td><td style=\"text-align:right\">80,000</td></tr><tr><td colspan=\"3\" style=\"text-align:right\">{}</td><td style=\"text-align:right\">180,000</td></tr><tr><td colspan=\"3\" style=\"text-align:right\">{}</td><td style=\"text-align:right\">18,000</td></tr><tr><td colspan=\"3\" style=\"text-align:right\"><b>{}</b></td><td style=\"text-align:right\"><b>198,000</b></td></tr></table><p>{}</p>",
            pic("logo", 40.0, "", t("회사 로고", "Company logo")),
            t("청구서", "INVOICE"),
            t("번호", "No."),
            t("날짜", "Date"),
            t("공급자", "From"),
            t("회사 이름", "Your Company"),
            t("주소 · 사업자 번호", "Address · Tax ID"),
            t("받는 분", "Bill To"),
            t("고객 이름", "Client Name"),
            t("주소", "Address"),
            t("품목", "Description"),
            t("수량", "Qty"),
            t("단가", "Unit Price"),
            t("금액", "Amount"),
            t("디자인 작업", "Design work"),
            t("인쇄", "Printing"),
            t("소계", "Subtotal"),
            t("부가세 (10%)", "Tax (10%)"),
            t("합계", "Total"),
            t("입금 계좌: 은행 000-000-000000 · 지급 기한 30일", "Payment due within 30 days.")
        )),
        "minutes" => from(&format!(
            "<p class=\"title\">{}</p><p>{}</p><table data-borders=\"horizontal\"><tr><td><b>{}</b></td><td><span class=\"field\" data-field=\"date\"></span></td></tr><tr><td><b>{}</b></td><td>{}</td></tr><tr><td><b>{}</b></td><td>{}</td></tr></table><h2>{}</h2><ol><li>{}</li><li>{}</li></ol><h2>{}</h2><ul><li>{}</li></ul><h2>{}</h2><ul class=\"task-list\"><li data-checked=\"false\">{}</li><li data-checked=\"false\">{}</li></ul>",
            t("회의록", "Meeting Minutes"),
            figure("meeting", 220.0, t("회의 장면", "The meeting"), ""),
            t("일시", "Date"),
            t("장소", "Place"),
            t("회의실 A", "Room A"),
            t("참석자", "Attendees"),
            t("홍길동, 김철수, 이영희", "Alex, Sam, Jordan"),
            t("안건", "Agenda"),
            t("지난 회의 결과 확인", "Review of last meeting"),
            t("새 일정 논의", "New schedule"),
            t("결정 사항", "Decisions"),
            t("결정된 내용을 적습니다.", "Record what was decided."),
            t("할 일", "Action Items"),
            t("담당자 — 할 일 — 기한", "Owner — task — due date"),
            t("담당자 — 할 일 — 기한", "Owner — task — due date")
        )),
        "press-release" => from(&format!(
            "<p><b>{}</b>{}</p><h1>{}</h1><p class=\"subtitle\">{}</p><p><b>{}</b> — {}</p><p>{}</p><table data-borders=\"grid\" data-style=\"accent\"><tr><th>{}</th><th>{}</th></tr><tr><td>{}</td><td>{}</td></tr><tr><td>{}</td><td>{}</td></tr><tr><td>{}</td><td>{}</td></tr></table><p class=\"quote\">{}</p><p>{}</p><p style=\"text-align:center\">###</p><h3>{}</h3><p>{}</p>",
            t("즉시 배포용", "FOR IMMEDIATE RELEASE"),
            side("logo", 56.0, t("회사 로고", "Company logo")),
            t("보도 자료 헤드라인", "Press Release Headline"),
            t("핵심 내용을 담은 부제", "A subheading with the key point"),
            t("서울, 날짜", "City, Date"),
            t("누가, 무엇을, 언제, 어디서, 왜 했는지 첫 문단에 적습니다.", "The first paragraph says who, what, when, where and why."),
            t("자세한 내용과 배경을 적습니다.", "Give the details and the background."),
            t("핵심 정보", "Fact"),
            t("내용", "Detail"),
            t("출시일", "Launch date"),
            t("2027년 3월 2일", "March 2, 2027"),
            t("가격", "Price"),
            t("29,000원", "$29"),
            t("판매처", "Where to buy"),
            t("공식 온라인 매장", "The official online store"),
            t("“대표자의 말을 인용합니다.” — 이름, 직함", "“A quote from a spokesperson.” — Name, Title"),
            t("회사 소개 한 문단.", "One paragraph about the company."),
            t("문의", "Media Contact"),
            t("이름 · 이메일 · 전화", "Name · Email · Phone")
        )),
        "resume" => from(&format!(
            "<p class=\"title\" style=\"margin-bottom:0\">{}{}</p><p class=\"subtitle\">{}</p><p class=\"nospacing\">{}</p><hr><h2>{}</h2><p>{}</p><h2>{}</h2><h3>{}</h3><p class=\"caption\">{}</p><ul><li>{}</li><li>{}</li></ul><h3>{}</h3><p class=\"caption\">{}</p><ul><li>{}</li></ul><h2>{}</h2><p><b>{}</b> — {}</p><h2>{}</h2><table data-borders=\"horizontal\"><tr><th>{}</th><th>{}</th></tr><tr><td>{}</td><td>{}</td></tr><tr><td>{}</td><td>{}</td></tr></table>",
            side("avatar", 72.0, t("증명사진", "Photo")),
            t("홍길동", "Your Name"),
            t("소프트웨어 엔지니어", "Software Engineer"),
            t("서울 · 010-0000-0000 · name@example.com", "City · (555) 555-0100 · name@example.com"),
            t("소개", "Profile"),
            t("경력과 강점을 두세 문장으로 요약합니다.", "Sum up your experience and strengths in two or three sentences."),
            t("경력", "Experience"),
            t("선임 개발자 — 회사 이름", "Senior Developer — Company"),
            t("2021 – 현재", "2021 – Present"),
            t("주요 성과 1", "Key achievement one"),
            t("주요 성과 2", "Key achievement two"),
            t("개발자 — 회사 이름", "Developer — Company"),
            t("2017 – 2021", "2017 – 2021"),
            t("주요 성과", "Key achievement"),
            t("학력", "Education"),
            t("컴퓨터공학 학사", "B.S. Computer Science"),
            t("대학교 이름, 2017", "University, 2017"),
            t("기술", "Skills"),
            t("분야", "Area"),
            t("수준", "Level"),
            t("프로그래밍 언어", "Programming languages"),
            t("상급", "Advanced"),
            t("팀 이끌기", "Team leadership"),
            t("중급", "Intermediate")
        )),
        "recipe" => from(&format!(
            "<p class=\"title\">{}</p><p class=\"subtitle\">{}</p>{}<table data-borders=\"horizontal\"><tr><td><b>{}</b> 15{}</td><td><b>{}</b> 30{}</td><td><b>{}</b> 4</td></tr></table><h2>{}</h2><ul><li>{}</li><li>{}</li><li>{}</li><li>{}</li></ul><h2>{}</h2><ol><li>{}</li><li>{}</li><li>{}</li></ol><p class=\"quote\">{}</p>",
            t("요리 이름", "Recipe Name"),
            t("이 요리에 얽힌 짧은 이야기", "A short story about the dish"),
            figure("food", 260.0, t("완성된 요리", "The finished dish"), ""),
            t("준비", "Prep"),
            t("분", " min"),
            t("조리", "Cook"),
            t("분", " min"),
            t("인분", "Serves"),
            t("재료", "Ingredients"),
            t("재료 1 — 200 g", "Ingredient one — 200 g"),
            t("재료 2 — 2 큰술", "Ingredient two — 2 tbsp"),
            t("소금 약간", "A pinch of salt"),
            t("물 500 ml", "500 ml water"),
            t("만드는 법", "Method"),
            t("재료를 손질합니다.", "Prepare the ingredients."),
            t("냄비에 넣고 끓입니다.", "Bring to a boil in a pot."),
            t("간을 맞춰 냅니다.", "Season and serve."),
            t("팁: 하루 전에 만들어 두면 맛이 더 깊어집니다.", "Tip: it tastes even better the next day.")
        )),
        "journal" => from(&format!(
            "<p class=\"title\">{}</p><h2><span class=\"field\" data-field=\"date\"></span></h2><table data-borders=\"grid\"><tr><th>{}</th><th>{}</th><th>{}</th></tr><tr><td>{}</td><td>{}</td><td>{}</td></tr></table><p>{}{}</p><p><b>{}</b></p><ul class=\"task-list\"><li data-checked=\"false\">{}</li><li data-checked=\"false\">{}</li><li data-checked=\"false\">{}</li></ul><hr><h2>{}</h2><p>{}</p>",
            t("나의 일기", "My Journal"),
            t("날씨", "Weather"),
            t("기분", "Mood"),
            t("잠", "Sleep"),
            t("맑음", "Sunny"),
            t("좋음", "Good"),
            t("7시간", "7 hours"),
            side("scenery", 150.0, t("오늘의 풍경", "Today's view")),
            t("오늘 있었던 일을 적어 보세요.", "Write about your day."),
            t("감사한 일 세 가지", "Three things I'm grateful for"),
            "",
            "",
            "",
            t("다음 날", "Next day"),
            ""
        )),
        "checklist" => from(&format!(
            "<p class=\"title\">{}</p>{}<h2>{}</h2><ul class=\"task-list\"><li data-checked=\"true\">{}</li><li data-checked=\"false\">{}</li><li data-checked=\"false\">{}</li></ul><h2>{}</h2><ul class=\"task-list\"><li data-checked=\"false\">{}</li><li data-checked=\"false\">{}</li></ul><h2>{}</h2><table data-borders=\"grid\"><tr><th>{}</th><th>{}</th><th>{}</th></tr><tr><td>{}</td><td>{}</td><td>{}</td></tr><tr><td>{}</td><td>{}</td><td>{}</td></tr></table>",
            t("체크리스트", "Checklist"),
            figure("meeting", 220.0, t("함께 확인하는 그림", "Checking together"), ""),
            t("오늘", "Today"),
            t("끝낸 일", "Done item"),
            t("할 일 1", "Task one"),
            t("할 일 2", "Task two"),
            t("이번 주", "This week"),
            t("할 일 3", "Task three"),
            t("할 일 4", "Task four"),
            t("진행 상황", "Progress"),
            t("할 일", "Task"),
            t("기한", "Due"),
            t("상태", "Status"),
            t("할 일 1", "Task one"),
            t("월요일", "Monday"),
            t("진행 중", "In progress"),
            t("할 일 2", "Task two"),
            t("수요일", "Wednesday"),
            t("시작 전", "Not started")
        )),
        "lesson-plan" => from(&format!(
            "<p class=\"title\">{}</p><table data-borders=\"grid\"><tr><td><b>{}</b></td><td>{}</td><td><b>{}</b></td><td>{}</td></tr><tr><td><b>{}</b></td><td>{}</td><td><b>{}</b></td><td>45{}</td></tr></table><h2>{}</h2><ul><li>{}</li><li>{}</li></ul>{}<h2>{}</h2><ul><li>{}</li></ul><h2>{}</h2><table data-borders=\"grid\"><tr><th>{}</th><th>{}</th><th>{}</th></tr><tr><td>{}</td><td>{}</td><td>5{}</td></tr><tr><td>{}</td><td>{}</td><td>30{}</td></tr><tr><td>{}</td><td>{}</td><td>10{}</td></tr></table><h2>{}</h2><p>{}</p>",
            t("수업 계획서", "Lesson Plan"),
            t("과목", "Subject"),
            t("과학", "Science"),
            t("학년", "Grade"),
            t("5학년", "5"),
            t("단원", "Unit"),
            t("물의 순환", "The water cycle"),
            t("시간", "Time"),
            t("분", " min"),
            t("학습 목표", "Objectives"),
            t("물의 순환 단계를 설명할 수 있다.", "Explain the stages of the water cycle."),
            t("증발과 응결을 구별할 수 있다.", "Tell evaporation from condensation."),
            figure("watercycle", 280.0, t("물의 순환 그림", "The water cycle"), t("그림 1. 물의 순환", "Figure 1. The water cycle")),
            t("준비물", "Materials"),
            t("그림 자료, 투명 컵, 얼음", "Pictures, clear cups, ice"),
            t("활동", "Activities"),
            t("단계", "Stage"),
            t("활동", "Activity"),
            t("시간", "Time"),
            t("도입", "Opening"),
            t("질문으로 관심 끌기", "A question to start"),
            t("분", " min"),
            t("전개", "Main"),
            t("실험과 모둠 활동", "Experiment and group work"),
            t("분", " min"),
            t("정리", "Closing"),
            t("배운 내용 발표", "Share what was learned"),
            t("분", " min"),
            t("평가", "Assessment"),
            t("활동지와 발표로 평가합니다.", "Worksheet and presentation.")
        )),
        "novel" => {
            let mut d = from(&format!(
                "<p class=\"title\" style=\"margin-top:120pt;text-align:center\">{}</p><p style=\"text-align:center\">{}</p>{}<hr class=\"page-break\"><h2>{}</h2><table data-borders=\"horizontal\"><tr><th>{}</th><th>{}</th></tr><tr><td>{}</td><td>{}</td></tr><tr><td>{}</td><td>{}</td></tr><tr><td>{}</td><td>{}</td></tr></table><hr class=\"page-break\"><h1 style=\"text-align:center\">{}</h1><p style=\"text-indent:24pt;line-height:1.74\">{}</p><p style=\"text-indent:24pt;line-height:1.74\">{}</p><hr class=\"page-break\"><h1 style=\"text-align:center\">{}</h1><p style=\"text-indent:24pt;line-height:1.74\">{}</p>",
                t("소설 제목", "Novel Title"),
                t("지은이", "by Author Name"),
                figure("book", 220.0, t("펼친 책과 깃펜", "An open book and a quill"), ""),
                t("등장인물", "Characters"),
                t("이름", "Name"),
                t("소개", "Who they are"),
                t("주인공", "The hero"),
                t("이야기를 이끄는 사람", "The one the story follows"),
                t("친구", "The friend"),
                t("주인공을 돕는 사람", "Helps the hero"),
                t("상대", "The rival"),
                t("주인공과 맞서는 사람", "Stands in the hero's way"),
                t("1장", "Chapter One"),
                t("첫 장의 첫 문단입니다.", "The first paragraph of the first chapter."),
                t("이야기가 이어집니다.", "The story goes on."),
                t("2장", "Chapter Two"),
                t("둘째 장이 시작됩니다.", "The second chapter begins.")
            ));
            d.header = para("p", "");
            if let Some(Block::Paragraph(p)) = d.header.first_mut() {
                p.align = "right".into();
                p.inlines = vec![Inline::text(t("지은이 / 소설 제목 / ", "Author / Novel Title / ")), Inline::Field { field: "page".into() }];
            }
            d.different_first = true;
            d.look.font = t("바탕", "Times New Roman").into();
            d.look.font_size = 12.0;
            d
        }
        "newsletter" => {
            let mut d = from(&format!(
                "<p class=\"title\" style=\"text-align:center;color:#1f4e79\">{}</p><p class=\"subtitle\" style=\"text-align:center\">{} · <span class=\"field\" data-field=\"date\"></span></p><h2>{}</h2>{}<p style=\"text-align:justify\">{}</p><p style=\"text-align:justify\">{}</p><h2>{}</h2><p style=\"text-align:justify\">{}</p><p class=\"intense\">{}</p><h2>{}</h2><table data-borders=\"horizontal\"><tr><th>{}</th><th>{}</th></tr><tr><td>{}</td><td>{}</td></tr><tr><td>{}</td><td>{}</td></tr></table>",
                t("우리 동네 소식", "Community News"),
                t("제 1호", "Issue 1"),
                t("이달의 소식", "This Month"),
                figure("scenery", 200.0, t("동네 풍경", "Our neighborhood"), t("동네 뒷산에서 본 풍경", "The view from the hill")),
                t("소식지의 첫 기사입니다. 두 단으로 나뉘어 흐릅니다.", "The lead story. Text flows in two columns."),
                t("기사가 길어지면 다음 단으로 넘어갑니다.", "When a story is long it continues in the next column."),
                t("사람들", "People"),
                t("이웃을 소개하는 기사입니다.", "A story about a neighbor."),
                t("“눈에 띄는 인용구”", "“A pull quote that stands out”"),
                t("일정", "Calendar"),
                t("날짜", "Date"),
                t("행사", "Event"),
                t("10일", "10th"),
                t("동네 장터", "Market day"),
                t("24일", "24th"),
                t("음악회", "Concert")
            ));
            d.page.columns = 2;
            d.page.column_gap = 8.0;
            d
        }
        "flyer" => from(&format!(
            "<p class=\"title\" style=\"text-align:center;font-size:48pt;color:#c00000;margin-top:12pt\">{}</p><p class=\"subtitle\" style=\"text-align:center;font-size:20pt\">{}</p>{}<p style=\"text-align:center;font-size:16pt\"><b>{}</b></p><p style=\"text-align:center;font-size:16pt\">{}</p><table data-borders=\"horizontal\" data-style=\"accent\" align=\"center\"><col style=\"width:80pt\"><col style=\"width:200pt\"><tr><th>{}</th><th>{}</th></tr><tr><td>14:00</td><td>{}</td></tr><tr><td>16:00</td><td>{}</td></tr><tr><td>19:00</td><td>{}</td></tr></table><p style=\"text-align:center;font-size:14pt\">{}</p><p style=\"text-align:center;font-size:14pt\">{}</p>",
            t("여름 축제", "Summer Festival"),
            t("음악 · 음식 · 놀이", "Music · Food · Games"),
            figure("festival", 300.0, t("풍선과 음표", "Balloons and music"), ""),
            t("7월 20일 토요일 오후 2시", "Saturday, July 20 · 2 PM"),
            t("중앙 공원 야외 무대", "Central Park Stage"),
            t("시간", "Time"),
            t("프로그램", "Programme"),
            t("어린이 놀이 마당", "Games for children"),
            t("먹거리 장터", "Food market"),
            t("야외 음악회", "Open-air concert"),
            t("누구나 무료로 참여할 수 있습니다.", "Free and open to everyone."),
            t("문의 010-0000-0000", "Info (555) 555-0100")
        )),
        "poster" => {
            let mut d = from(&format!(
                "<p class=\"title\" style=\"text-align:center;font-size:48pt;margin-top:0\">{}</p><p class=\"subtitle\" style=\"text-align:center;font-size:24pt\">{}</p>{}<table data-borders=\"grid\" align=\"center\"><col style=\"width:200pt\"><col style=\"width:200pt\"><col style=\"width:200pt\"><tr><td><h2 style=\"text-align:center\">{}</h2><p style=\"text-align:center\">{}</p></td><td><h2 style=\"text-align:center\">{}</h2><p style=\"text-align:center\">{}</p></td><td><h2 style=\"text-align:center\">{}</h2><p style=\"text-align:center\">{}</p></td></tr></table>",
                t("포스터 제목", "Poster Title"),
                t("한 줄로 핵심을 알립니다", "One line that says it all"),
                figure("festival", 240.0, t("행사 그림", "The event"), ""),
                t("언제", "When"),
                t("날짜와 시간", "Date and time"),
                t("어디서", "Where"),
                t("장소", "Place"),
                t("누가", "Who"),
                t("대상", "Audience")
            ));
            d.page.width = 297.0;
            d.page.height = 210.0;
            d
        }
        "certificate" => {
            let mut d = from(&format!(
                "<p style=\"text-align:center\">{}</p><p class=\"title\" style=\"text-align:center;font-size:36pt;margin-top:0\">{}</p><p style=\"text-align:center;font-size:14pt\">{}</p><p style=\"text-align:center;font-size:30pt\"><b>{}</b></p><p style=\"text-align:center;font-size:14pt\">{}</p><table data-borders=\"horizontal\" align=\"center\" style=\"margin-top:18pt\"><col style=\"width:170pt\"><col style=\"width:170pt\"><tr><th style=\"text-align:center\">{}</th><th style=\"text-align:center\">{}</th></tr><tr><td style=\"text-align:center\"><span class=\"field\" data-field=\"date\"></span></td><td style=\"text-align:center\">{}</td></tr></table>",
                pic("medal", 64.0, "", t("메달", "Medal")),
                t("상 장", "Certificate of Achievement"),
                t("이 상장을 다음 분께 드립니다", "This certificate is presented to"),
                t("홍 길 동", "Recipient Name"),
                t("위 사람은 맡은 일을 훌륭히 해냈기에 이 상장을 드립니다.", "For outstanding work and dedication."),
                t("수여일", "Date"),
                t("수여자", "Presented by"),
                t("기관장 이름", "Presenter Name, Title")
            ));
            d.page.width = 297.0;
            d.page.height = 210.0;
            d.look.page_border = "4pt double #8a6d1f".into();
            d
        }
        "thank-you-letter" => from(&format!(
            "<p style=\"text-align:right\">{}<br><span class=\"field\" data-field=\"date\"></span></p><p>{}</p><p>{}</p><p>{}</p><p>{}</p><p>{}</p><p><b>{}</b></p>",
            t("홍길동", "Your Name"),
            t("김민수 선생님께,", "Dear Ms. Taylor,"),
            t("지난번에 베풀어 주신 도움에 진심으로 감사드립니다.", "Thank you so much for your help last week."),
            t("덕분에 일을 무사히 마칠 수 있었습니다. 어떤 점이 특히 고마웠는지 적어 보세요.", "Thanks to you, the work went well. Say what meant the most to you."),
            t("다음에 제가 도울 일이 있으면 언제든 말씀해 주세요.", "Please let me know whenever I can return the favor."),
            t("고마운 마음을 담아,", "With gratitude,"),
            t("홍길동 드림", "Your Name")
        )),
        "personal-letter" => from(&format!(
            "<p style=\"text-align:right\"><span class=\"field\" data-field=\"date\"></span></p><p>{}</p><p style=\"text-indent:12pt\">{}</p><p style=\"text-indent:12pt\">{}</p><p style=\"text-indent:12pt\">{}</p><p style=\"text-align:right\">{}<br><b>{}</b></p><p class=\"caption\">{}</p>",
            t("보고 싶은 지영에게,", "Dear Jamie,"),
            t("잘 지내고 있니? 여기는 벌써 바람이 선선해졌어.", "How have you been? It's already getting cooler here."),
            t("요즘 지내는 이야기와 함께 나누고 싶은 소식을 적어 보세요.", "Write about your days and the news you want to share."),
            t("다음에 만나면 맛있는 것 먹으면서 이야기 나누자.", "Let's catch up over a good meal next time."),
            t("늘 건강하길 바라며,", "Take care,"),
            t("민수가", "Sam"),
            t("추신: 보내 준 사진 잘 받았어.", "P.S. Thanks for the photos.")
        )),
        "recommendation" => from(&format!(
            "<p class=\"title\" style=\"text-align:center\">{}</p><p><span class=\"field\" data-field=\"date\"></span></p><p>{}</p><p>{}</p><p>{}</p><p>{}</p><p>{}</p><p>{}<br><b>{}</b><br>{}<br>{}</p>",
            t("추 천 서", "Letter of Recommendation"),
            t("채용 담당자님께,", "To Whom It May Concern,"),
            t("저는 홍길동 님을 귀 기관에 기꺼이 추천합니다. 저는 3년 동안 홍길동 님과 함께 일했습니다.", "I am pleased to recommend Alex Kim, with whom I worked for three years."),
            t("홍길동 님의 강점과 그것을 보여 주는 일을 두세 가지 적으세요.", "Describe two or three strengths and the work that shows them."),
            t("홍길동 님은 맡은 일에 책임을 다하고 동료를 잘 돕는 사람입니다.", "Alex is reliable and always ready to help colleagues."),
            t("궁금한 점이 있으면 언제든 연락해 주십시오.", "Please feel free to contact me with any questions."),
            t("추천인", "Sincerely,"),
            t("김철수", "Sam Lee"),
            t("팀장, 회사 이름", "Team Lead, Company"),
            t("010-0000-0000 · name@example.com", "(555) 555-0100 · name@example.com")
        )),
        "resignation" => from(&format!(
            "<p class=\"title\" style=\"text-align:center\">{}</p><p>{}</p><p>{}</p><p>{}</p><p>{}</p><p>{}</p><p style=\"text-align:right\"><span class=\"field\" data-field=\"date\"></span></p><p style=\"text-align:right\">{}<br>{}</p>",
            t("사 직 서", "Letter of Resignation"),
            t("소속: 개발팀 · 직위: 선임 · 성명: 홍길동", "Dear Ms. Taylor,"),
            t("저는 개인 사정으로 2027년 3월 31일 자로 회사를 그만두고자 합니다.", "Please accept this letter as notice of my resignation, effective March 31, 2027."),
            t("그동안 함께 일할 수 있어 감사했습니다. 많은 것을 배운 시간이었습니다.", "Thank you for the opportunities I have had here. I have learned a great deal."),
            t("남은 기간 동안 업무 인수인계를 성실히 마치겠습니다.", "I will do all I can to hand over my work before I leave."),
            t("위와 같이 사직서를 제출합니다.", "Thank you again for your support."),
            t("제출인 홍길동", "Sincerely,"),
            t("(서명)", "Your Name")
        )),
        "birthday-card" => {
            let mut d = from(&format!(
                "<p style=\"text-align:center;margin-top:10pt\">{s}{l}{s}</p><p class=\"title\" style=\"text-align:center;font-size:26pt;color:#d9480f;margin-bottom:4pt\">{}</p><p style=\"text-align:center\">{}</p><p style=\"text-align:center\">{}</p><p style=\"text-align:right;margin-top:6pt\"><i>{}</i></p>",
                t("생일 축하해요!", "Happy Birthday!"),
                t("행복한 일만 가득한 한 해가 되기를 바랍니다.", "Wishing you a year full of happy days."),
                t("오늘은 마음껏 즐기세요.", "Enjoy every moment of today."),
                t("— 보내는 사람", "— From me"),
                s = shape("star", 18.0, "#ffd43b"),
                l = shape("star", 26.0, "#f08a24")
            ));
            card_page(&mut d, "#fff4e6", "3pt solid #f08a24");
            d
        }
        "thank-you-card" => {
            let mut d = from(&format!(
                "<p style=\"text-align:center;margin-top:10pt\">{}</p><p class=\"title\" style=\"text-align:center;font-size:26pt;color:#c2255c;margin-bottom:4pt\">{}</p><p style=\"text-align:center\">{}</p><p style=\"text-align:center\">{}</p><p style=\"text-align:right;margin-top:6pt\"><i>{}</i></p>",
                shape("heart", 30.0, "#f06595"),
                t("고맙습니다", "Thank You"),
                t("따뜻한 마음에 깊이 감사드립니다.", "Your kindness meant so much to me."),
                t("덕분에 힘이 났어요.", "It made my day."),
                t("— 보내는 사람", "— From me")
            ));
            card_page(&mut d, "#fff0f6", "2pt solid #f06595");
            d
        }
        "invitation" => {
            let mut d = from(&format!(
                "<p class=\"title\" style=\"text-align:center;font-size:24pt;color:#5f3dc4;margin-top:14pt;margin-bottom:2pt\">{}</p><p style=\"text-align:center\">{}</p><p style=\"text-align:center;font-size:13pt\"><b>{}</b></p><p style=\"text-align:center\">{}<br>{}</p><p style=\"text-align:center\" class=\"caption\">{}</p>",
                t("초대합니다", "You're Invited"),
                t("소중한 분들을 모시고 작은 자리를 마련했습니다.", "Please join us for a small celebration."),
                t("집들이 모임", "House Warming Party"),
                t("2027년 4월 10일 토요일 오후 6시", "Saturday, April 10, 2027 · 6 PM"),
                t("서울시 중구 세종대로 1", "123 Main Street"),
                t("회신: 4월 3일까지 010-0000-0000", "RSVP by April 3 · (555) 555-0100")
            ));
            card_page(&mut d, "#f3f0ff", "3pt double #7048e8");
            d
        }
        "holiday-card" => {
            let mut d = from(&format!(
                "<p style=\"text-align:center;margin-top:10pt\">{}</p><p class=\"title\" style=\"text-align:center;font-size:24pt;color:#2b8a3e;margin-bottom:4pt\">{}</p><p style=\"text-align:center\">{}</p><p style=\"text-align:center\">{}</p><p style=\"text-align:right;margin-top:6pt\"><i>{}</i></p>",
                shape("star", 28.0, "#fab005"),
                t("새해 복 많이 받으세요", "Season's Greetings"),
                t("지난 한 해 보내 주신 마음에 감사드립니다.", "Thank you for all your kindness this year."),
                t("새해에도 건강과 행복이 함께하기를 바랍니다.", "Wishing you health and happiness in the new year."),
                t("— 보내는 사람", "— From me")
            ));
            card_page(&mut d, "#ebfbee", "3pt solid #2f9e44");
            d
        }
        _ => Document::new(),
    };
    if id == "blank-landscape" {
        doc.page.width = 297.0;
        doc.page.height = 210.0;
    }
    if doc.blocks.is_empty() {
        doc.blocks.push(Block::para("p", ""));
    }
    doc
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_template_builds_in_both_languages() {
        for lang in ["ko", "en"] {
            let infos = list(lang);
            assert_eq!(infos.len(), DEFS.len());
            for info in infos {
                let doc = template(info.id, lang).expect("template");
                assert!(!doc.blocks.is_empty(), "{} has no blocks", info.id);
                if info.id != "blank" && info.id != "blank-landscape" {
                    assert!(doc.plain_text().trim().len() > 5, "{} ({lang}) is empty", info.id);
                }
            }
        }
        assert!(template("nope", "en").is_none());
    }

    #[test]
    fn every_template_but_letters_and_cards_has_pictures_and_tables() {
        for lang in ["ko", "en"] {
            let infos = list(lang);
            // Four full rows of eight on the start page.
            assert_eq!(infos.len() % 8, 0, "{} templates", infos.len());
            for info in infos {
                let plain = matches!(info.category, "letters" | "cards") || info.id.starts_with("blank");
                if plain {
                    assert!(!info.pictures && !info.tables, "{} ({lang}) should stay plain", info.id);
                } else {
                    assert!(info.pictures, "{} ({lang}) has no picture", info.id);
                    assert!(info.tables, "{} ({lang}) has no table", info.id);
                }
            }
        }
        for id in ["birthday-card", "thank-you-card", "invitation", "holiday-card"] {
            let doc = template(id, "ko").unwrap();
            assert!(doc.page.landscape() && doc.page.width < 150.0, "{id} is a postcard");
            assert!(!doc.look.page_color.is_empty() && !doc.look.page_border.is_empty(), "{id} has a colour and a border");
        }
    }

    #[test]
    fn every_template_has_its_start_page_picture() {
        // public/templates/<language>/<id>.png, made by `cargo xtask thumbs`.
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../public/templates");
        for lang in ["ko", "en"] {
            for info in list(lang) {
                let file = dir.join(lang).join(format!("{}.png", info.id));
                assert!(file.is_file(), "no picture {} — run cargo xtask thumbs", file.display());
            }
        }
    }

    #[test]
    fn layout_templates_keep_their_page() {
        assert_eq!(template("newsletter", "en").unwrap().page.columns, 2);
        assert!(template("certificate", "ko").unwrap().page.landscape());
        assert!(!template("report", "en").unwrap().footnotes.is_empty());
    }
}
