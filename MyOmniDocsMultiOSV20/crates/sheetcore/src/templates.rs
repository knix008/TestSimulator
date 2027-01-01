//! Starting workbooks for the start page: `sheet.templates` lists them, `sheet.template` builds one.
//! Each template is a list of ordinary ops applied to a new workbook, in Korean or English.

use crate::addr::parse_cell;
use crate::workbook::Workbook;
use serde_json::{json, Value as Json};

mod more;

pub struct Info {
    pub id: &'static str,
    pub category: &'static str,
    pub name: (&'static str, &'static str),
    pub description: (&'static str, &'static str),
}

pub const CATEGORIES: &[(&str, &str, &str)] = &[
    ("personal", "개인", "Personal"),
    ("business", "업무", "Business"),
    ("education", "교육", "Education"),
    ("finance", "금융", "Finance"),
];

pub const TEMPLATES: &[Info] = &[
    Info { id: "budget", category: "personal", name: ("가계부", "Household budget"), description: ("수입과 지출을 기록하고 항목별 지출을 차트로 봅니다.", "Record income and spending and see spending by item in a chart.") },
    Info { id: "invoice", category: "business", name: ("청구서", "Invoice"), description: ("품목, 수량, 단가로 금액과 부가세, 합계를 계산합니다.", "Works out amounts, tax and the total from items, quantities and prices.") },
    Info { id: "weekly", category: "personal", name: ("주간 일정표", "Weekly schedule"), description: ("요일과 시간대별로 일정을 적는 한 주 계획표입니다.", "A week planner with a slot for each day and hour.") },
    Info { id: "project", category: "business", name: ("프로젝트 일정", "Project schedule"), description: ("작업, 담당자, 기간, 진행률과 막대 일정표를 한 장에 담았습니다.", "Tasks, owners, dates, progress and a bar timeline on one sheet.") },
    Info { id: "attendance", category: "education", name: ("출석부", "Attendance"), description: ("날짜별 출석을 기록하고 출석률을 자동으로 셉니다.", "Mark attendance by date; totals and rates are counted for you.") },
    Info { id: "sales", category: "business", name: ("매출 보고서", "Sales report"), description: ("제품별 월 매출, 합계, 증감률과 막대 차트입니다.", "Monthly sales by product with totals, growth and a column chart.") },
    Info { id: "grades", category: "education", name: ("성적표", "Grade book"), description: ("과목 점수의 합계, 평균, 석차, 등급을 계산합니다.", "Totals, averages, ranks and letter grades from subject scores.") },
    Info { id: "loan", category: "finance", name: ("대출 계산기", "Loan calculator"), description: ("원금, 이율, 기간으로 월 상환액과 상환 일정을 계산합니다.", "Monthly payment and a repayment schedule from amount, rate and term.") },
];

/// All of them: those of this file and of `more`.
fn all() -> impl Iterator<Item = &'static Info> {
    TEMPLATES.iter().chain(more::MORE)
}

pub fn list(lang: &str) -> Json {
    let ko = lang.starts_with("ko");
    let pick = |p: (&'static str, &'static str)| if ko { p.0 } else { p.1 };
    Json::Array(
        all()
            .map(|t| {
                let cat = CATEGORIES.iter().find(|c| c.0 == t.category).map(|c| if ko { c.1 } else { c.2 }).unwrap_or("");
                json!({ "id": t.id, "name": pick(t.name), "description": pick(t.description), "category": t.category, "categoryName": cat })
            })
            .collect(),
    )
}

/// Collects the ops of one template.
struct B {
    ko: bool,
    ops: Vec<Json>,
}

const HEAD: &str = "#305496";
const BAND: &str = "#dde5f2";

impl B {
    fn t<'a>(&self, ko: &'a str, en: &'a str) -> &'a str {
        if self.ko {
            ko
        } else {
            en
        }
    }
    fn op(&mut self, v: Json) {
        self.ops.push(v);
    }
    fn set(&mut self, at: &str, input: &str) {
        let (r, c) = parse_cell(at).expect("template address");
        self.op(json!({ "op": "set", "sheet": 0, "r": r, "c": c, "input": input }));
    }
    fn rows(&mut self, at: &str, rows: &[Vec<String>]) {
        let (r, c) = parse_cell(at).expect("template address");
        self.op(json!({ "op": "setMany", "sheet": 0, "r": r, "c": c, "rows": rows }));
    }
    fn style(&mut self, range: &str, patch: Json) {
        self.op(json!({ "op": "style", "sheet": 0, "ranges": [range], "patch": patch }));
    }
    fn title(&mut self, at: &str, text: &str) {
        self.set(at, text);
        self.style(at, json!({ "bold": true, "size": 16, "color": HEAD }));
        // A 16 pt title needs a taller row than the default, or its top is cut off.
        let row = at.trim_start_matches(|c: char| c.is_ascii_alphabetic()).parse::<u32>().unwrap_or(1).saturating_sub(1);
        self.op(json!({ "op": "rowHeight", "sheet": 0, "rows": [row], "height": 30 }));
    }
    fn header(&mut self, range: &str) {
        self.style(range, json!({ "bold": true, "fill": HEAD, "color": "#ffffff", "hAlign": "center", "vAlign": "middle" }));
        self.op(json!({ "op": "border", "sheet": 0, "ranges": [range], "preset": "all", "style": "thin", "color": "#8ea9db" }));
    }
    fn grid(&mut self, range: &str) {
        self.op(json!({ "op": "border", "sheet": 0, "ranges": [range], "preset": "all", "style": "thin", "color": "#b4c6e7" }));
    }
    fn fmt(&mut self, range: &str, code: &str) {
        self.style(range, json!({ "numFmt": code }));
    }
    fn widths(&mut self, w: &[(u32, u32)]) {
        for &(c, width) in w {
            self.op(json!({ "op": "colWidth", "sheet": 0, "cols": [c], "width": width }));
        }
    }
    fn freeze(&mut self, rows: u32, cols: u32) {
        self.op(json!({ "op": "freeze", "sheet": 0, "rows": rows, "cols": cols }));
    }
    fn rule(&mut self, rule: Json) {
        self.op(json!({ "op": "conditional", "sheet": 0, "index": null, "rule": rule }));
    }
    fn money(&self) -> &'static str {
        if self.ko {
            "#,##0\"원\""
        } else {
            "$#,##0.00"
        }
    }
}

fn s(v: &[&str]) -> Vec<String> {
    v.iter().map(|x| x.to_string()).collect()
}

fn budget(b: &mut B) {
    b.title("A1", b.t("가계부", "Household budget"));
    let h = [b.t("날짜", "Date"), b.t("구분", "Type"), b.t("항목", "Item"), b.t("금액", "Amount"), b.t("메모", "Note")];
    b.rows("A3", &[s(&h)]);
    b.header("A3:E3");
    let (inc, exp) = (b.t("수입", "Income"), b.t("지출", "Expense"));
    let items = [b.t("식비", "Food"), b.t("교통", "Transport"), b.t("주거", "Housing"), b.t("통신", "Phone"), b.t("여가", "Leisure")];
    let amounts: [f64; 12] = if b.ko {
        [3_200_000.0, 650_000.0, 45_000.0, 82_000.0, 120_000.0, 38_000.0, 65_000.0, 500_000.0, 54_000.0, 25_000.0, 91_000.0, 300_000.0]
    } else {
        [3200.0, 650.0, 45.0, 82.0, 120.0, 38.0, 65.0, 500.0, 54.0, 25.0, 91.0, 300.0]
    };
    let kinds = [inc, exp, exp, exp, exp, exp, exp, exp, exp, exp, exp, inc];
    let names = [b.t("급여", "Salary"), items[2], items[0], items[3], items[4], items[1], items[0], items[2], items[4], items[1], items[0], b.t("부수입", "Side income")];
    let mut rows = Vec::new();
    for i in 0..12 {
        rows.push(vec![format!("2026-01-{:02}", 2 + i * 2), kinds[i].to_string(), names[i].to_string(), amounts[i].to_string(), String::new()]);
    }
    b.rows("A4", &rows);
    b.fmt("A4:A40", "yyyy-mm-dd");
    b.fmt("D4:D40", b.money());
    b.grid("A4:E15");
    b.op(json!({ "op": "validation", "sheet": 0, "index": null, "rule": { "range": "B4:B40", "type": "list", "list": [inc, exp], "allowBlank": true } }));
    b.rule(json!({ "range": "D4:D40", "type": "expression", "values": [format!("=$B4=\"{exp}\"")], "style": { "color": "#c00000" } }));
    // Summary.
    b.rows("G3", &[s(&[b.t("요약", "Summary"), ""])]);
    b.header("G3:H3");
    b.rows("G4", &[s(&[b.t("총 수입", "Total income")]), s(&[b.t("총 지출", "Total spending")]), s(&[b.t("잔액", "Balance")])]);
    b.set("H4", &format!("=SUMIF(B4:B40,\"{inc}\",D4:D40)"));
    b.set("H5", &format!("=SUMIF(B4:B40,\"{exp}\",D4:D40)"));
    b.set("H6", "=H4-H5");
    b.style("G6:H6", json!({ "bold": true }));
    b.fmt("H4:H6", b.money());
    b.grid("G4:H6");
    b.rows("G8", &[s(&[b.t("항목", "Item"), b.t("지출", "Spending")])]);
    b.header("G8:H8");
    for (i, it) in items.iter().enumerate() {
        let r = 9 + i;
        b.set(&format!("G{r}"), it);
        b.set(&format!("H{r}"), &format!("=SUMIFS($D$4:$D$40,$C$4:$C$40,G{r},$B$4:$B$40,\"{exp}\")"));
    }
    b.fmt("H9:H13", b.money());
    b.grid("G9:H13");
    b.op(json!({ "op": "chart", "sheet": 0, "id": "c1", "chart": { "type": "pie", "title": b.t("항목별 지출", "Spending by item"), "data": "G8:H13", "headers": true, "seriesInRows": false, "x": 820, "y": 60, "w": 360, "h": 260, "legend": "right" } }));
    b.widths(&[(0, 96), (1, 64), (2, 110), (3, 110), (4, 160), (5, 24), (6, 110), (7, 120)]);
    b.freeze(3, 0);
}

fn invoice(b: &mut B) {
    b.title("A1", b.t("청구서", "INVOICE"));
    b.rows("A3", &[s(&[b.t("청구 번호", "Invoice no."), "2026-0012"]), s(&[b.t("발행일", "Date"), "2026-01-15"]), s(&[b.t("지급 기한", "Due"), "=B4+30"])]);
    b.fmt("B4:B5", "yyyy-mm-dd");
    b.style("A3:A5", json!({ "bold": true }));
    b.rows("D3", &[s(&[b.t("공급자", "From")]), s(&[b.t("새벽상사", "Dawn Trading Co.")]), s(&[b.t("서울시 중구 한빛로 12", "12 Harbor Road, Springfield")])]);
    b.rows("F3", &[s(&[b.t("받는 분", "Bill to")]), s(&[b.t("푸른나무 주식회사", "Bluetree Ltd.")]), s(&[b.t("부산시 해운대구 바다길 8", "8 Ocean Lane, Riverside")])]);
    b.style("D3:F3", json!({ "bold": true, "color": HEAD }));
    let h = [b.t("번호", "No."), b.t("품목", "Description"), b.t("수량", "Qty"), b.t("단가", "Unit price"), b.t("금액", "Amount")];
    b.rows("A8", &[s(&h)]);
    b.header("A8:E8");
    let items: [(&str, &str, f64, f64, f64); 5] = [
        ("웹사이트 디자인", "Website design", 1.0, 1_500_000.0, 1500.0),
        ("로고 제작", "Logo design", 1.0, 400_000.0, 400.0),
        ("페이지 개발", "Page development", 6.0, 250_000.0, 250.0),
        ("사진 보정", "Photo editing", 20.0, 15_000.0, 15.0),
        ("유지보수 (월)", "Maintenance (month)", 3.0, 100_000.0, 100.0),
    ];
    for (i, it) in items.iter().enumerate() {
        let r = 9 + i;
        let price = if b.ko { it.3 } else { it.4 };
        b.rows(&format!("A{r}"), &[vec![(i + 1).to_string(), b.t(it.0, it.1).to_string(), it.2.to_string(), price.to_string()]]);
        b.set(&format!("E{r}"), &format!("=IF(C{r}=\"\",\"\",C{r}*D{r})"));
    }
    b.grid("A9:E15");
    b.rows("D17", &[s(&[b.t("소계", "Subtotal")]), s(&[b.t("부가세 (10%)", "Tax (10%)")]), s(&[b.t("합계", "Total")])]);
    b.set("E17", "=SUM(E9:E15)");
    b.set("E18", "=ROUND(E17*10%,0)");
    b.set("E19", "=E17+E18");
    b.style("D19:E19", json!({ "bold": true, "fill": BAND }));
    b.op(json!({ "op": "border", "sheet": 0, "ranges": ["D19:E19"], "preset": "doubleBottom", "style": "double", "color": "#000000" }));
    b.fmt("D9:E19", b.money());
    b.set("A22", b.t("입금 계좌: 한빛은행 123-456-789012 (새벽상사)", "Pay to: account 123-456-789012, Dawn Trading Co."));
    b.style("A22", json!({ "italic": true, "color": "#595959" }));
    b.widths(&[(0, 90), (1, 200), (2, 60), (3, 120), (4, 130), (5, 190)]);
}

fn weekly(b: &mut B) {
    b.title("A1", b.t("주간 일정표", "Weekly schedule"));
    b.rows("A2", &[s(&[b.t("주 시작일", "Week of"), "2026-01-05"])]);
    b.fmt("B2", "yyyy-mm-dd");
    b.set("A3", b.t("시간", "Time"));
    for d in 0..7 {
        let col = crate::addr::col_name(1 + d);
        b.set(&format!("{col}3"), &format!("=TEXT($B$2+{d},\"{}\")", b.t("m/d (aaa)", "ddd m/d")));
    }
    b.header("A3:H3");
    b.set("A4", "8:00");
    for r in 5..=15 {
        b.set(&format!("A{r}"), &format!("=A{}+TIME(1,0,0)", r - 1));
    }
    b.fmt("A4:A15", "h:mm");
    b.style("A4:A15", json!({ "bold": true, "hAlign": "center", "fill": BAND }));
    let plan: [(&str, &str, &str); 8] = [
        ("B5", "주간 회의", "Team meeting"),
        ("C7", "고객 미팅", "Client call"),
        ("D4", "운동", "Gym"),
        ("D9", "보고서 작성", "Write report"),
        ("E6", "교육", "Training"),
        ("F12", "코드 검토", "Code review"),
        ("G8", "장보기", "Groceries"),
        ("H10", "가족 모임", "Family dinner"),
    ];
    for p in plan {
        b.set(p.0, b.t(p.1, p.2));
    }
    b.grid("A4:H15");
    b.style("B4:H15", json!({ "wrap": true, "vAlign": "top" }));
    b.rule(json!({ "range": "B4:H15", "type": "notBlank", "style": { "fill": "#fff2cc" } }));
    b.widths(&[(0, 70), (1, 110), (2, 110), (3, 110), (4, 110), (5, 110), (6, 110), (7, 110)]);
    b.op(json!({ "op": "rowHeight", "sheet": 0, "rows": (3..15).collect::<Vec<u32>>(), "height": 34 }));
    b.freeze(3, 1);
}

fn project(b: &mut B) {
    b.title("A1", b.t("프로젝트 일정", "Project schedule"));
    let h = [b.t("작업", "Task"), b.t("담당", "Owner"), b.t("시작", "Start"), b.t("종료", "End"), b.t("근무일", "Workdays"), b.t("진행률", "Progress"), b.t("상태", "Status")];
    b.rows("A3", &[s(&h)]);
    let tasks: [(&str, &str, &str, &str, &str, &str, f64); 8] = [
        ("요구사항 정리", "Requirements", "김민수", "Alex", "2026-01-05", "2026-01-09", 1.0),
        ("화면 설계", "Screen design", "이서연", "Jordan", "2026-01-12", "2026-01-23", 1.0),
        ("데이터 설계", "Data design", "박지훈", "Casey", "2026-01-19", "2026-01-30", 0.8),
        ("기능 개발", "Build features", "김민수", "Alex", "2026-02-02", "2026-03-06", 0.4),
        ("시험", "Testing", "최유진", "Riley", "2026-03-02", "2026-03-20", 0.1),
        ("문서 작성", "Documentation", "이서연", "Jordan", "2026-03-09", "2026-03-20", 0.0),
        ("교육", "Training", "박지훈", "Casey", "2026-03-23", "2026-03-27", 0.0),
        ("출시", "Launch", "최유진", "Riley", "2026-03-30", "2026-03-31", 0.0),
    ];
    let (done, late, doing, todo) = (b.t("완료", "Done"), b.t("지연", "Late"), b.t("진행 중", "In progress"), b.t("예정", "Planned"));
    for (i, t) in tasks.iter().enumerate() {
        let r = 4 + i;
        b.rows(&format!("A{r}"), &[vec![b.t(t.0, t.1).to_string(), b.t(t.2, t.3).to_string(), t.4.to_string(), t.5.to_string()]]);
        b.set(&format!("E{r}"), &format!("=NETWORKDAYS(C{r},D{r})"));
        b.set(&format!("F{r}"), &t.6.to_string());
        b.set(&format!("G{r}"), &format!("=IF(F{r}>=1,\"{done}\",IF(TODAY()>D{r},\"{late}\",IF(F{r}>0,\"{doing}\",\"{todo}\")))"));
    }
    b.fmt("C4:D11", "yyyy-mm-dd");
    b.fmt("F4:F11", "0%");
    // Week columns for the bar timeline.
    b.set("I3", "=C4-WEEKDAY(C4,3)");
    for k in 1..13 {
        let (col, prev) = (crate::addr::col_name(8 + k), crate::addr::col_name(7 + k));
        b.set(&format!("{col}3"), &format!("={prev}3+7"));
    }
    b.fmt("I3:U3", "m/d");
    b.header("A3:U3");
    b.grid("A4:U11");
    b.rule(json!({ "range": "I4:U11", "type": "expression", "values": ["=AND(I$3+6>=$C4,I$3<=$D4,$F4>=1)"], "style": { "fill": "#70ad47" } }));
    b.rule(json!({ "range": "I4:U11", "type": "expression", "values": ["=AND(I$3+6>=$C4,I$3<=$D4)"], "style": { "fill": "#5b9bd5" } }));
    b.rule(json!({ "range": "F4:F11", "type": "dataBar", "colors": ["#63be7b"] }));
    b.rule(json!({ "range": "G4:G11", "type": "cellIs", "op": "equal", "values": [format!("\"{late}\"")], "style": { "color": "#c00000", "bold": true } }));
    let mut w = vec![(0, 150), (1, 80), (2, 92), (3, 92), (4, 70), (5, 70), (6, 84), (7, 16)];
    w.extend((8..21).map(|c| (c, 40)));
    b.widths(&w);
    b.freeze(3, 1);
}

fn attendance(b: &mut B) {
    b.title("A1", b.t("출석부", "Attendance"));
    b.set("A2", b.t("O 출석 · X 결석 · L 지각", "O present · X absent · L late"));
    b.style("A2", json!({ "color": "#595959", "italic": true }));
    b.set("A3", b.t("이름", "Name"));
    let dates = ["2026-03-02", "2026-03-04", "2026-03-06", "2026-03-09", "2026-03-11", "2026-03-13", "2026-03-16", "2026-03-18", "2026-03-20", "2026-03-23"];
    for (i, d) in dates.iter().enumerate() {
        b.set(&format!("{}3", crate::addr::col_name(1 + i as u32)), d);
    }
    b.rows("L3", &[s(&[b.t("출석", "Present"), b.t("지각", "Late"), b.t("결석", "Absent"), b.t("출석률", "Rate")])]);
    b.fmt("B3:K3", "m/d");
    b.header("A3:O3");
    let names = if b.ko {
        ["김하늘", "이준호", "박서준", "최지아", "정민재", "강수빈", "조예린", "윤도현"]
    } else {
        ["Avery", "Blake", "Cameron", "Dana", "Emerson", "Finley", "Harper", "Jamie"]
    };
    let marks = ["OOOOOOOOOO", "OOLOOOXOOO", "OXOOOOOLOO", "OOOOOOOOOL", "XOOOLOOOOX", "OOOOOOOOOO", "OOLLOOOOOO", "OOOXOOOOOO"];
    for (i, n) in names.iter().enumerate() {
        let r = 4 + i;
        let mut row = vec![n.to_string()];
        row.extend(marks[i].chars().map(|c| c.to_string()));
        b.rows(&format!("A{r}"), &[row]);
        b.set(&format!("L{r}"), &format!("=COUNTIF(B{r}:K{r},\"O\")"));
        b.set(&format!("M{r}"), &format!("=COUNTIF(B{r}:K{r},\"L\")"));
        b.set(&format!("N{r}"), &format!("=COUNTIF(B{r}:K{r},\"X\")"));
        b.set(&format!("O{r}"), &format!("=IFERROR((L{r}+M{r})/COUNTA(B{r}:K{r}),\"\")"));
    }
    b.fmt("O4:O11", "0%");
    b.set("A12", b.t("일별 출석", "Present per day"));
    for i in 0..10 {
        let col = crate::addr::col_name(1 + i);
        b.set(&format!("{col}12"), &format!("=COUNTIF({col}4:{col}11,\"O\")"));
    }
    b.set("O12", "=AVERAGE(O4:O11)");
    b.fmt("O12", "0%");
    b.style("A12:O12", json!({ "bold": true, "fill": BAND }));
    b.style("B4:K11", json!({ "hAlign": "center" }));
    b.grid("A4:O12");
    b.op(json!({ "op": "validation", "sheet": 0, "index": null, "rule": { "range": "B4:K11", "type": "list", "list": ["O", "X", "L"], "allowBlank": true, "error": b.t("O, X, L 중 하나를 입력하세요.", "Enter O, X or L.") } }));
    b.rule(json!({ "range": "B4:K11", "type": "cellIs", "op": "equal", "values": ["\"X\""], "style": { "fill": "#f8cbad", "color": "#9c0006" } }));
    b.rule(json!({ "range": "B4:K11", "type": "cellIs", "op": "equal", "values": ["\"L\""], "style": { "fill": "#ffeb9c" } }));
    b.rule(json!({ "range": "O4:O11", "type": "colorScale", "colors": ["#f8696b", "#ffeb84", "#63be7b"] }));
    let mut w = vec![(0, 90)];
    w.extend((1..11).map(|c| (c, 44)));
    w.extend([(11, 56), (12, 56), (13, 56), (14, 64)]);
    b.widths(&w);
    b.freeze(3, 1);
}

fn sales(b: &mut B) {
    b.title("A1", b.t("매출 보고서", "Sales report"));
    b.set("A2", b.t("2026년 상반기 (단위: 천 원)", "First half of 2026 (in thousands)"));
    b.style("A2", json!({ "color": "#595959" }));
    let months: Vec<String> = if b.ko { (1..=6).map(|m| format!("{m}월")).collect() } else { ["Jan", "Feb", "Mar", "Apr", "May", "Jun"].iter().map(|x| x.to_string()).collect() };
    let mut head = vec![b.t("제품", "Product").to_string()];
    head.extend(months);
    head.push(b.t("합계", "Total").to_string());
    head.push(b.t("비중", "Share").to_string());
    b.rows("A4", &[head]);
    b.header("A4:I4");
    let data: [(&str, &str, [f64; 6]); 5] = [
        ("노트북", "Laptops", [420.0, 380.0, 450.0, 510.0, 495.0, 560.0]),
        ("모니터", "Monitors", [210.0, 230.0, 225.0, 260.0, 280.0, 300.0]),
        ("키보드", "Keyboards", [95.0, 88.0, 102.0, 110.0, 99.0, 120.0]),
        ("마우스", "Mice", [60.0, 64.0, 58.0, 70.0, 75.0, 72.0]),
        ("헤드셋", "Headsets", [130.0, 125.0, 140.0, 150.0, 170.0, 165.0]),
    ];
    for (i, d) in data.iter().enumerate() {
        let r = 5 + i;
        let mut row = vec![b.t(d.0, d.1).to_string()];
        row.extend(d.2.iter().map(|v| v.to_string()));
        b.rows(&format!("A{r}"), &[row]);
        b.set(&format!("H{r}"), &format!("=SUM(B{r}:G{r})"));
        b.set(&format!("I{r}"), &format!("=H{r}/$H$10"));
    }
    b.set("A10", b.t("합계", "Total"));
    for c in 1..=7 {
        let col = crate::addr::col_name(c);
        b.set(&format!("{col}10"), &format!("=SUM({col}5:{col}9)"));
    }
    b.set("I10", "=SUM(I5:I9)");
    b.style("A10:I10", json!({ "bold": true, "fill": BAND }));
    b.set("A11", b.t("전월 대비", "vs last month"));
    for c in 2..=6 {
        let (col, prev) = (crate::addr::col_name(c), crate::addr::col_name(c - 1));
        b.set(&format!("{col}11"), &format!("={col}10/{prev}10-1"));
    }
    b.fmt("B5:H10", "#,##0");
    b.fmt("I5:I10", "0.0%");
    b.fmt("C11:G11", "+0.0%;[Red]-0.0%");
    b.style("A11:I11", json!({ "italic": true }));
    b.grid("A5:I11");
    b.rule(json!({ "range": "B5:G9", "type": "top", "rank": 3, "style": { "fill": "#c6efce", "color": "#006100" } }));
    b.op(json!({ "op": "chart", "sheet": 0, "id": "c1", "chart": { "type": "column", "title": b.t("제품별 월 매출", "Monthly sales by product"), "data": "A4:G9", "headers": true, "seriesInRows": true, "x": 20, "y": 300, "w": 620, "h": 300, "legend": "right" } }));
    b.widths(&[(0, 100), (1, 70), (2, 70), (3, 70), (4, 70), (5, 70), (6, 70), (7, 84), (8, 70)]);
    b.freeze(4, 1);
}

fn grades(b: &mut B) {
    b.title("A1", b.t("성적표", "Grade book"));
    let h = [b.t("번호", "No."), b.t("이름", "Name"), b.t("국어", "Language"), b.t("수학", "Math"), b.t("영어", "English"), b.t("과학", "Science"), b.t("합계", "Total"), b.t("평균", "Average"), b.t("석차", "Rank"), b.t("등급", "Grade")];
    b.rows("A3", &[s(&h)]);
    b.header("A3:J3");
    let names = if b.ko {
        ["김하늘", "이준호", "박서준", "최지아", "정민재", "강수빈", "조예린", "윤도현", "임채원", "한유나"]
    } else {
        ["Avery", "Blake", "Cameron", "Dana", "Emerson", "Finley", "Harper", "Jamie", "Kendall", "Logan"]
    };
    let scores = [[92, 88, 95, 90], [78, 85, 80, 72], [65, 70, 58, 75], [88, 94, 90, 97], [55, 62, 70, 60], [99, 96, 98, 95], [84, 79, 88, 81], [70, 66, 74, 69], [91, 82, 77, 86], [60, 58, 65, 55]];
    for i in 0..10 {
        let r = 4 + i;
        let mut row = vec![(i + 1).to_string(), names[i].to_string()];
        row.extend(scores[i].iter().map(|x| x.to_string()));
        b.rows(&format!("A{r}"), &[row]);
        b.set(&format!("G{r}"), &format!("=SUM(C{r}:F{r})"));
        b.set(&format!("H{r}"), &format!("=AVERAGE(C{r}:F{r})"));
        b.set(&format!("I{r}"), &format!("=RANK.EQ(G{r},$G$4:$G$13)"));
        b.set(&format!("J{r}"), &format!("=IFS(H{r}>=90,\"A\",H{r}>=80,\"B\",H{r}>=70,\"C\",H{r}>=60,\"D\",TRUE,\"F\")"));
    }
    b.set("B14", b.t("과목 평균", "Class average"));
    b.set("B15", b.t("최고점", "Highest"));
    b.set("B16", b.t("최저점", "Lowest"));
    for c in 2..=7 {
        let col = crate::addr::col_name(c);
        b.set(&format!("{col}14"), &format!("=AVERAGE({col}4:{col}13)"));
        b.set(&format!("{col}15"), &format!("=MAX({col}4:{col}13)"));
        b.set(&format!("{col}16"), &format!("=MIN({col}4:{col}13)"));
    }
    b.fmt("H4:H13", "0.0");
    b.fmt("C14:H14", "0.0");
    b.style("A14:J16", json!({ "bold": true, "fill": BAND }));
    b.style("A4:A13", json!({ "hAlign": "center" }));
    b.style("I4:J13", json!({ "hAlign": "center" }));
    b.grid("A4:J16");
    b.op(json!({ "op": "validation", "sheet": 0, "index": null, "rule": { "range": "C4:F13", "type": "whole", "op": "between", "values": ["0", "100"], "error": b.t("0부터 100 사이의 점수를 입력하세요.", "Enter a score from 0 to 100.") } }));
    b.rule(json!({ "range": "H4:H13", "type": "colorScale", "colors": ["#f8696b", "#ffeb84", "#63be7b"] }));
    b.rule(json!({ "range": "C4:F13", "type": "cellIs", "op": "less", "values": ["60"], "style": { "color": "#c00000", "bold": true } }));
    b.widths(&[(0, 48), (1, 90), (2, 70), (3, 70), (4, 70), (5, 70), (6, 70), (7, 70), (8, 56), (9, 56)]);
    b.freeze(3, 2);
}

fn loan(b: &mut B) {
    b.title("A1", b.t("대출 계산기", "Loan calculator"));
    let (amount, rate) = if b.ko { ("30000000", "4.5%") } else { ("25000", "4.5%") };
    b.rows("A3", &[s(&[b.t("대출 원금", "Loan amount"), amount]), s(&[b.t("연 이율", "Annual rate"), rate]), s(&[b.t("기간 (년)", "Term (years)"), "3"])]);
    b.style("B3:B5", json!({ "fill": "#fff2cc", "bold": true }));
    b.fmt("B3", b.money());
    b.fmt("B4", "0.00%");
    b.op(json!({ "op": "validation", "sheet": 0, "index": null, "rule": { "range": "B5", "type": "whole", "op": "between", "values": ["1", "5"], "error": b.t("1년부터 5년까지 입력할 수 있습니다.", "The schedule covers 1 to 5 years.") } }));
    b.rows("D3", &[s(&[b.t("월 상환액", "Monthly payment")]), s(&[b.t("총 상환액", "Total paid")]), s(&[b.t("총 이자", "Total interest")])]);
    b.set("E3", "=PMT(B4/12,B5*12,-B3)");
    b.set("E4", "=E3*B5*12");
    b.set("E5", "=E4-B3");
    b.fmt("E3:E5", b.money());
    b.style("D3:E5", json!({ "bold": true }));
    b.grid("A3:B5");
    b.grid("D3:E5");
    let h = [b.t("회차", "No."), b.t("상환액", "Payment"), b.t("이자", "Interest"), b.t("원금", "Principal"), b.t("잔액", "Balance")];
    b.rows("A7", &[s(&h)]);
    b.header("A7:E7");
    let last = 8 + 60 - 1;
    for r in 8..=last {
        let n = if r == 8 { "=1".to_string() } else { format!("=IF(A{p}=\"\",\"\",IF(A{p}+1>$B$5*12,\"\",A{p}+1))", p = r - 1) };
        b.set(&format!("A{r}"), &n);
        let prev_bal = if r == 8 { "$B$3".to_string() } else { format!("E{}", r - 1) };
        b.set(&format!("B{r}"), &format!("=IF(A{r}=\"\",\"\",$E$3)"));
        b.set(&format!("C{r}"), &format!("=IF(A{r}=\"\",\"\",{prev_bal}*$B$4/12)"));
        b.set(&format!("D{r}"), &format!("=IF(A{r}=\"\",\"\",B{r}-C{r})"));
        b.set(&format!("E{r}"), &format!("=IF(A{r}=\"\",\"\",MAX(0,{prev_bal}-D{r}))"));
    }
    b.fmt(&format!("B8:E{last}"), b.money());
    b.style(&format!("A8:A{last}"), json!({ "hAlign": "center" }));
    b.rule(json!({ "range": format!("A8:E{last}"), "type": "expression", "values": ["=AND($A8<>\"\",MOD($A8,12)=0)"], "style": { "fill": BAND } }));
    b.op(json!({ "op": "chart", "sheet": 0, "id": "c1", "chart": { "type": "line", "title": b.t("남은 원금", "Remaining balance"), "data": "E7:E43", "headers": true, "seriesInRows": false, "x": 620, "y": 140, "w": 460, "h": 260, "legend": "none" } }));
    b.widths(&[(0, 110), (1, 120), (2, 110), (3, 120), (4, 130)]);
    b.freeze(7, 0);
}

/// Builds a template workbook (history cleared).
pub fn build(id: &str, lang: &str) -> Result<Workbook, String> {
    let ko = lang.starts_with("ko");
    let mut b = B { ko, ops: Vec::new() };
    match id {
        "budget" => budget(&mut b),
        "invoice" => invoice(&mut b),
        "weekly" => weekly(&mut b),
        "project" => project(&mut b),
        "attendance" => attendance(&mut b),
        "sales" => sales(&mut b),
        "grades" => grades(&mut b),
        "loan" => loan(&mut b),
        _ if more::build(&mut b, id) => {}
        _ => return Err(format!("unknown template {id}")),
    }
    let info = all().find(|t| t.id == id).ok_or("unknown template")?;
    let name = if ko { info.name.0 } else { info.name.1 };
    b.ops.insert(0, json!({ "op": "renameSheet", "sheet": 0, "name": name }));
    b.ops.push(json!({ "op": "props", "title": name }));
    let mut wb = Workbook::new(lang);
    crate::ops::apply(&mut wb, &b.ops).map_err(|e| format!("template {id}: {e}"))?;
    wb.undo.clear();
    wb.redo.clear();
    Ok(wb)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::value::Value;

    /// A chart stands beside or below the cells it is drawn over, never on a cell that shows something.
    #[test]
    fn no_template_chart_covers_a_filled_cell() {
        for lang in ["ko", "en"] {
            for t in all() {
                let wb = build(t.id, lang).unwrap();
                let sheet = &wb.doc.sheets[0];
                let left = |c: u32| (0..c).map(|i| sheet.col_width(i)).sum::<f64>();
                let top = |r: u32| (0..r).map(|i| sheet.row_height(i)).sum::<f64>();
                for chart in &sheet.charts {
                    for (&(r, c), cell) in &sheet.cells {
                        let shows = match &cell.value {
                            Value::Empty => false,
                            Value::Str(s) => !s.is_empty(),
                            _ => true,
                        };
                        if !shows {
                            continue;
                        }
                        let (x, y) = (left(c), top(r));
                        let (w, h) = (sheet.col_width(c), sheet.row_height(r));
                        let overlaps = x < chart.x + chart.w && chart.x < x + w && y < chart.y + chart.h && chart.y < y + h;
                        assert!(!overlaps, "{} {lang}: chart {} covers ({r}, {c}) {:?}", t.id, chart.id, cell.value);
                    }
                }
            }
        }
    }

    #[test]
    fn every_template_builds_without_errors_and_round_trips() {
        for lang in ["ko", "en"] {
            assert_eq!(list(lang).as_array().unwrap().len(), all().count());
            for t in all() {
                let wb = build(t.id, lang).unwrap();
                let sheet = &wb.doc.sheets[0];
                assert!(sheet.cells.len() > 20, "{} {lang}", t.id);
                let formulas = sheet.cells.values().filter(|c| c.formula.is_some()).count();
                assert!(formulas >= 3, "{} {lang} has {formulas} formulas", t.id);
                for (k, c) in &sheet.cells {
                    assert!(!matches!(c.value, Value::Err(_)), "{} {lang} {k:?} {} = {:?}", t.id, c.input, c.value);
                }
                assert!(sheet.freeze != (0, 0) || t.id == "invoice", "{}", t.id);
                assert!(!sheet.col_widths.is_empty());
                // Through xlsx and back: same values.
                let bytes = crate::io::xlsx::write(&wb).unwrap();
                let back = crate::io::xlsx::read(&bytes).unwrap();
                let mut wb2 = Workbook::new(lang);
                wb2.doc = back.doc;
                wb2.styles = back.styles;
                wb2.recalc_all();
                let s2 = &wb2.doc.sheets[0];
                assert_eq!(s2.name, sheet.name);
                for (k, c) in &sheet.cells {
                    let v2 = s2.value(k.0, k.1);
                    match (&c.value, v2) {
                        (Value::Num(a), Value::Num(b)) => assert!((a - b).abs() < 1e-6, "{} {k:?}", t.id),
                        (a, b) => assert_eq!(a, b, "{} {lang} {k:?} {}", t.id, c.input),
                    }
                }
                assert_eq!(s2.conditional.len(), sheet.conditional.len(), "{}", t.id);
                assert_eq!(s2.charts.len(), sheet.charts.len(), "{}", t.id);
            }
        }
    }

    #[test]
    fn loan_payment() {
        let wb = build("loan", "en").unwrap();
        let (r, c) = parse_cell("E3").unwrap();
        let Value::Num(p) = wb.doc.sheets[0].value(r, c) else { panic!() };
        assert!((p - 743.67).abs() < 0.01, "{p}");
        // The schedule ends at zero after 36 payments and is blank after.
        let (r, c) = parse_cell("E43").unwrap();
        let Value::Num(bal) = wb.doc.sheets[0].value(r, c) else { panic!() };
        assert!(bal.abs() < 0.01);
        let (r, c) = parse_cell("A44").unwrap();
        assert_eq!(wb.doc.sheets[0].value(r, c), &Value::Str(String::new()));
    }
}

#[cfg(test)]
mod display_tests {
    #[test]
    fn shows_headers() {
        let wb = super::build("weekly", "ko").unwrap();
        assert_eq!(wb.display(0, 2, 1), "1/5 (월)");
        assert_eq!(wb.display(0, 4, 0), "9:00");
        let wb = super::build("weekly", "en").unwrap();
        assert_eq!(wb.display(0, 2, 1), "Mon 1/5");
        let wb = super::build("project", "en").unwrap();
        assert_eq!(wb.display(0, 2, 8), "1/5");
        assert_eq!(wb.display(0, 3, 4), "5");
        let wb = super::build("budget", "ko").unwrap();
        assert_eq!(wb.display(0, 5, 7), "1,830,000원");
    }
}
