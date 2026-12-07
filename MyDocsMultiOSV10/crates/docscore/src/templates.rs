//! Document templates (the start page's template chooser, like Word's and Pages'): each is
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
    Def { id: "memo", category: "letters", name: ("업무 메모", "Memo"), description: ("수신, 발신, 날짜, 제목", "To, from, date and subject") },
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
];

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
            "<p class=\"title\">{}</p><p class=\"subtitle\"><span class=\"field\" data-field=\"date\"></span></p><h2>{}</h2><ul><li>{}</li><li>{}</li></ul><h2>{}</h2><p>{}</p>",
            t("메모", "Notes"),
            t("요점", "Key points"),
            t("첫 번째 요점", "First point"),
            t("두 번째 요점", "Second point"),
            t("자세히", "Details"),
            t("여기에 내용을 적으세요.", "Write here.")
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
            "<p class=\"title\">{}</p><table data-borders=\"horizontal\"><tr><td><b>{}</b></td><td>{}</td></tr><tr><td><b>{}</b></td><td>{}</td></tr><tr><td><b>{}</b></td><td><span class=\"field\" data-field=\"date\"></span></td></tr><tr><td><b>{}</b></td><td>{}</td></tr></table><p>{}</p><p>{}</p>",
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
                "<p class=\"title\" style=\"margin-top:120pt\">{}</p><p class=\"subtitle\">{}</p><p>{}</p><p><span class=\"field\" data-field=\"date\"></span></p><hr class=\"page-break\"><div class=\"toc\" data-toc=\"1\" data-levels=\"3\"></div><hr class=\"page-break\"><h1>{}</h1><p>{}<sup class=\"fn-ref\" data-note=\"1\">1</sup></p><h2>{}</h2><p>{}</p><h1>{}</h1><p>{}</p><table data-borders=\"grid\"><tr><th>{}</th><th>{}</th><th>{}</th></tr><tr><td>{}</td><td>120</td><td>+8%</td></tr><tr><td>{}</td><td>95</td><td>-3%</td></tr></table><p class=\"caption\">{}</p><h1>{}</h1><p>{}</p><div data-note-body=\"1\"><p>{}</p></div>",
                t("보고서 제목", "Report Title"),
                t("부제목 — 보고서의 범위", "Subtitle — the scope of the report"),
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
                "<h1 style=\"text-align:center\">{}</h1><p style=\"text-align:center\">{}</p><p style=\"text-indent:24pt;line-height:1.74\">{}</p><p style=\"text-indent:24pt;line-height:1.74\">{}</p><p style=\"text-indent:24pt;line-height:1.74\">{}</p><h2>{}</h2><p style=\"margin-left:24pt;text-indent:-24pt\">{}</p>",
                t("에세이 제목", "Essay Title"),
                t("이름 · 과목 · 날짜", "Name · Course · Date"),
                t("서론: 주제와 주장을 밝히는 문단입니다.", "Introduction: state the topic and your thesis."),
                t("본론: 주장을 뒷받침하는 근거를 적습니다.", "Body: give the evidence that supports your thesis."),
                t("결론: 주장을 다시 정리합니다.", "Conclusion: sum up your argument."),
                t("참고 문헌", "Works Cited"),
                t("저자. (연도). 책 제목. 출판사.", "Author. (Year). Title of the Book. Publisher.")
            ));
            d.footer = page_number_footer();
            d
        }
        "academic" => {
            let mut d = from(&format!(
                "<p class=\"title\" style=\"text-align:center;font-size:20pt\">{}</p><p style=\"text-align:center\">{}<br><i>{}</i></p><h2>{}</h2><p class=\"quote\" style=\"text-align:justify\">{}</p><p><b>{}</b> {}</p><h1>1. {}</h1><p style=\"text-align:justify\">{}<sup class=\"fn-ref\" data-note=\"1\">1</sup></p><h1>2. {}</h1><p style=\"text-align:justify\">{}</p><p style=\"text-align:center\"><span class=\"math\" data-tex=\"E = mc^2\">E = mc^2</span></p><h1>3. {}</h1><p>{}</p><h1>4. {}</h1><p>{}</p><h1>{}</h1><ol><li>{}</li><li>{}</li></ol><div data-note-body=\"1\"><p>{}</p></div>",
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
            "<p class=\"title\">{}</p><p class=\"subtitle\">{}</p><h1>{}</h1><p>{}</p><h1>{}</h1><ul><li>{}</li><li>{}</li><li>{}</li></ul><h1>{}</h1><table data-borders=\"grid\"><tr><th>{}</th><th>{}</th><th>{}</th></tr><tr><td>1</td><td>{}</td><td>{}</td></tr><tr><td>2</td><td>{}</td><td>{}</td></tr><tr><td>3</td><td>{}</td><td>{}</td></tr></table><h1>{}</h1><table data-borders=\"horizontal\"><tr><th>{}</th><th style=\"text-align:right\">{}</th></tr><tr><td>{}</td><td style=\"text-align:right\">5,000,000</td></tr><tr><td>{}</td><td style=\"text-align:right\">1,200,000</td></tr><tr><td><b>{}</b></td><td style=\"text-align:right\"><b>6,200,000</b></td></tr></table>",
            t("프로젝트 제안서", "Project Proposal"),
            t("제안 기관 · 날짜", "Prepared by · Date"),
            t("목표", "Objective"),
            t("이 프로젝트가 이루려는 것을 한두 문장으로 적습니다.", "State what the project will achieve in one or two sentences."),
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
                "<p class=\"title\" style=\"margin-top:100pt;text-align:center\">{}</p><p class=\"subtitle\" style=\"text-align:center\">{}</p><hr class=\"page-break\"><div class=\"toc\" data-toc=\"1\" data-levels=\"2\"></div><hr class=\"page-break\"><h1>{}</h1><p>{}</p><h1>{}</h1><h2>{}</h2><p>{}</p><h2>{}</h2><p>{}</p><h1>{}</h1><ol><li>{}</li><li>{}</li><li>{}</li></ol><h1>{}</h1><table data-borders=\"grid\"><tr><th></th><th>{}</th><th>{}</th><th>{}</th></tr><tr><td>{}</td><td>100</td><td>250</td><td>480</td></tr><tr><td>{}</td><td>120</td><td>200</td><td>310</td></tr><tr><td>{}</td><td>-20</td><td>50</td><td>170</td></tr></table>",
                t("회사 이름", "Company Name"),
                t("사업 계획서", "Business Plan"),
                t("요약", "Executive Summary"),
                t("사업의 핵심을 한 쪽 안에 요약합니다.", "Summarize the business on one page."),
                t("시장 분석", "Market Analysis"),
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
                t("이익", "Profit")
            ));
            d.footer = page_number_footer();
            d.different_first = true;
            d
        }
        "invoice" => from(&format!(
            "<table><tr><td style=\"width:60%\"><p class=\"title\" style=\"font-size:26pt\">{}</p></td><td><p style=\"text-align:right\"><b>{}</b> INV-0001<br><b>{}</b> <span class=\"field\" data-field=\"date\"></span></p></td></tr></table><table><tr><td><p><b>{}</b><br>{}<br>{}</p></td><td><p><b>{}</b><br>{}<br>{}</p></td></tr></table><table data-borders=\"grid\" data-style=\"accent\"><tr><th>{}</th><th style=\"text-align:right\">{}</th><th style=\"text-align:right\">{}</th><th style=\"text-align:right\">{}</th></tr><tr><td>{}</td><td style=\"text-align:right\">2</td><td style=\"text-align:right\">50,000</td><td style=\"text-align:right\">100,000</td></tr><tr><td>{}</td><td style=\"text-align:right\">1</td><td style=\"text-align:right\">80,000</td><td style=\"text-align:right\">80,000</td></tr><tr><td colspan=\"3\" style=\"text-align:right\">{}</td><td style=\"text-align:right\">180,000</td></tr><tr><td colspan=\"3\" style=\"text-align:right\">{}</td><td style=\"text-align:right\">18,000</td></tr><tr><td colspan=\"3\" style=\"text-align:right\"><b>{}</b></td><td style=\"text-align:right\"><b>198,000</b></td></tr></table><p>{}</p>",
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
            "<p class=\"title\">{}</p><table data-borders=\"horizontal\"><tr><td><b>{}</b></td><td><span class=\"field\" data-field=\"date\"></span></td></tr><tr><td><b>{}</b></td><td>{}</td></tr><tr><td><b>{}</b></td><td>{}</td></tr></table><h2>{}</h2><ol><li>{}</li><li>{}</li></ol><h2>{}</h2><ul><li>{}</li></ul><h2>{}</h2><ul class=\"task-list\"><li data-checked=\"false\">{}</li><li data-checked=\"false\">{}</li></ul>",
            t("회의록", "Meeting Minutes"),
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
            "<p><b>{}</b></p><h1>{}</h1><p class=\"subtitle\">{}</p><p><b>{}</b> — {}</p><p>{}</p><p class=\"quote\">{}</p><p>{}</p><p style=\"text-align:center\">###</p><h3>{}</h3><p>{}</p>",
            t("즉시 배포용", "FOR IMMEDIATE RELEASE"),
            t("보도 자료 헤드라인", "Press Release Headline"),
            t("핵심 내용을 담은 부제", "A subheading with the key point"),
            t("서울, 날짜", "City, Date"),
            t("누가, 무엇을, 언제, 어디서, 왜 했는지 첫 문단에 적습니다.", "The first paragraph says who, what, when, where and why."),
            t("자세한 내용과 배경을 적습니다.", "Give the details and the background."),
            t("“대표자의 말을 인용합니다.” — 이름, 직함", "“A quote from a spokesperson.” — Name, Title"),
            t("회사 소개 한 문단.", "One paragraph about the company."),
            t("문의", "Media Contact"),
            t("이름 · 이메일 · 전화", "Name · Email · Phone")
        )),
        "resume" => from(&format!(
            "<p class=\"title\" style=\"margin-bottom:0\">{}</p><p class=\"subtitle\">{}</p><p class=\"nospacing\">{}</p><hr><h2>{}</h2><p>{}</p><h2>{}</h2><h3>{}</h3><p class=\"caption\">{}</p><ul><li>{}</li><li>{}</li></ul><h3>{}</h3><p class=\"caption\">{}</p><ul><li>{}</li></ul><h2>{}</h2><p><b>{}</b> — {}</p><h2>{}</h2><table><tr><td><ul><li>{}</li><li>{}</li></ul></td><td><ul><li>{}</li><li>{}</li></ul></td></tr></table>",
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
            t("Rust", "Rust"),
            t("JavaScript", "JavaScript"),
            t("데이터베이스", "Databases"),
            t("팀 이끌기", "Team leadership")
        )),
        "recipe" => from(&format!(
            "<p class=\"title\">{}</p><p class=\"subtitle\">{}</p><table data-borders=\"horizontal\"><tr><td><b>{}</b> 15{}</td><td><b>{}</b> 30{}</td><td><b>{}</b> 4</td></tr></table><h2>{}</h2><ul><li>{}</li><li>{}</li><li>{}</li><li>{}</li></ul><h2>{}</h2><ol><li>{}</li><li>{}</li><li>{}</li></ol><p class=\"quote\">{}</p>",
            t("요리 이름", "Recipe Name"),
            t("이 요리에 얽힌 짧은 이야기", "A short story about the dish"),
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
            "<p class=\"title\">{}</p><h2><span class=\"field\" data-field=\"date\"></span></h2><p>{}</p><p><b>{}</b></p><ul class=\"task-list\"><li data-checked=\"false\">{}</li><li data-checked=\"false\">{}</li><li data-checked=\"false\">{}</li></ul><hr><h2>{}</h2><p>{}</p>",
            t("나의 일기", "My Journal"),
            t("오늘 있었던 일을 적어 보세요.", "Write about your day."),
            t("감사한 일 세 가지", "Three things I'm grateful for"),
            "",
            "",
            "",
            t("다음 날", "Next day"),
            ""
        )),
        "checklist" => from(&format!(
            "<p class=\"title\">{}</p><h2>{}</h2><ul class=\"task-list\"><li data-checked=\"true\">{}</li><li data-checked=\"false\">{}</li><li data-checked=\"false\">{}</li></ul><h2>{}</h2><ul class=\"task-list\"><li data-checked=\"false\">{}</li><li data-checked=\"false\">{}</li></ul>",
            t("체크리스트", "Checklist"),
            t("오늘", "Today"),
            t("끝낸 일", "Done item"),
            t("할 일 1", "Task one"),
            t("할 일 2", "Task two"),
            t("이번 주", "This week"),
            t("할 일 3", "Task three"),
            t("할 일 4", "Task four")
        )),
        "lesson-plan" => from(&format!(
            "<p class=\"title\">{}</p><table data-borders=\"grid\"><tr><td><b>{}</b></td><td>{}</td><td><b>{}</b></td><td>{}</td></tr><tr><td><b>{}</b></td><td>{}</td><td><b>{}</b></td><td>45{}</td></tr></table><h2>{}</h2><ul><li>{}</li><li>{}</li></ul><h2>{}</h2><ul><li>{}</li></ul><h2>{}</h2><table data-borders=\"grid\"><tr><th>{}</th><th>{}</th><th>{}</th></tr><tr><td>{}</td><td>{}</td><td>5{}</td></tr><tr><td>{}</td><td>{}</td><td>30{}</td></tr><tr><td>{}</td><td>{}</td><td>10{}</td></tr></table><h2>{}</h2><p>{}</p>",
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
                "<p class=\"title\" style=\"margin-top:200pt;text-align:center\">{}</p><p style=\"text-align:center\">{}</p><hr class=\"page-break\"><h1 style=\"text-align:center\">{}</h1><p style=\"text-indent:24pt;line-height:1.74\">{}</p><p style=\"text-indent:24pt;line-height:1.74\">{}</p><hr class=\"page-break\"><h1 style=\"text-align:center\">{}</h1><p style=\"text-indent:24pt;line-height:1.74\">{}</p>",
                t("소설 제목", "Novel Title"),
                t("지은이", "by Author Name"),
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
                "<p class=\"title\" style=\"text-align:center;color:#1f4e79\">{}</p><p class=\"subtitle\" style=\"text-align:center\">{} · <span class=\"field\" data-field=\"date\"></span></p><h2>{}</h2><p style=\"text-align:justify\">{}</p><p style=\"text-align:justify\">{}</p><h2>{}</h2><p style=\"text-align:justify\">{}</p><p class=\"intense\">{}</p><h2>{}</h2><ul><li>{}</li><li>{}</li></ul>",
                t("우리 동네 소식", "Community News"),
                t("제 1호", "Issue 1"),
                t("이달의 소식", "This Month"),
                t("소식지의 첫 기사입니다. 두 단으로 나뉘어 흐릅니다.", "The lead story. Text flows in two columns."),
                t("기사가 길어지면 다음 단으로 넘어갑니다.", "When a story is long it continues in the next column."),
                t("사람들", "People"),
                t("이웃을 소개하는 기사입니다.", "A story about a neighbor."),
                t("“눈에 띄는 인용구”", "“A pull quote that stands out”"),
                t("일정", "Calendar"),
                t("10일 — 동네 장터", "10th — Market day"),
                t("24일 — 음악회", "24th — Concert")
            ));
            d.page.columns = 2;
            d.page.column_gap = 8.0;
            d
        }
        "flyer" => from(&format!(
            "<p class=\"title\" style=\"text-align:center;font-size:48pt;color:#c00000;margin-top:60pt\">{}</p><p class=\"subtitle\" style=\"text-align:center;font-size:20pt\">{}</p><p style=\"text-align:center;font-size:16pt\"><b>{}</b></p><p style=\"text-align:center;font-size:16pt\">{}</p><hr><p style=\"text-align:center;font-size:14pt\">{}</p><p style=\"text-align:center;font-size:14pt\">{}</p>",
            t("여름 축제", "Summer Festival"),
            t("음악 · 음식 · 놀이", "Music · Food · Games"),
            t("7월 20일 토요일 오후 2시", "Saturday, July 20 · 2 PM"),
            t("중앙 공원 야외 무대", "Central Park Stage"),
            t("누구나 무료로 참여할 수 있습니다.", "Free and open to everyone."),
            t("문의 010-0000-0000", "Info (555) 555-0100")
        )),
        "poster" => {
            let mut d = from(&format!(
                "<p class=\"title\" style=\"text-align:center;font-size:60pt;margin-top:40pt\">{}</p><p class=\"subtitle\" style=\"text-align:center;font-size:24pt\">{}</p><table><tr><td><h2 style=\"text-align:center\">{}</h2><p style=\"text-align:center\">{}</p></td><td><h2 style=\"text-align:center\">{}</h2><p style=\"text-align:center\">{}</p></td><td><h2 style=\"text-align:center\">{}</h2><p style=\"text-align:center\">{}</p></td></tr></table>",
                t("포스터 제목", "Poster Title"),
                t("한 줄로 핵심을 알립니다", "One line that says it all"),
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
                "<p class=\"title\" style=\"text-align:center;font-size:40pt;margin-top:40pt\">{}</p><p style=\"text-align:center;font-size:14pt\">{}</p><p style=\"text-align:center;font-size:30pt\"><b>{}</b></p><p style=\"text-align:center;font-size:14pt\">{}</p><p style=\"text-align:center;margin-top:40pt\"><span class=\"field\" data-field=\"date\"></span></p><p style=\"text-align:center\">{}</p>",
                t("상 장", "Certificate of Achievement"),
                t("이 상장을 다음 분께 드립니다", "This certificate is presented to"),
                t("홍 길 동", "Recipient Name"),
                t("위 사람은 맡은 일을 훌륭히 해냈기에 이 상장을 드립니다.", "For outstanding work and dedication."),
                t("기관장 이름", "Presenter Name, Title")
            ));
            d.page.width = 297.0;
            d.page.height = 210.0;
            d.look.page_border = "4pt double #8a6d1f".into();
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
    fn layout_templates_keep_their_page() {
        assert_eq!(template("newsletter", "en").unwrap().page.columns, 2);
        assert!(template("certificate", "ko").unwrap().page.landscape());
        assert!(!template("report", "en").unwrap().footnotes.is_empty());
    }
}
