//! More starting workbooks: stock, expenses, working hours, cash flow, savings, a month's calendar,
//! habits and the results of a survey.

use super::{s, Info, B, BAND, HEAD};
use crate::addr::col_name;
use serde_json::json;

pub const MORE: &[Info] = &[
    Info { id: "inventory", category: "business", name: ("재고 관리", "Stock list"), description: ("입고와 출고로 현재 재고와 재고 금액을 세고, 모자란 품목을 알려 줍니다.", "Counts stock and its value from goods in and out, and marks what runs low.") },
    Info { id: "expenses", category: "business", name: ("경비 보고서", "Expense report"), description: ("날짜별 경비를 적으면 항목별 합계와 정산할 금액이 나옵니다.", "List expenses by date; totals by kind and the amount to pay back follow.") },
    Info { id: "timesheet", category: "business", name: ("근무 시간표", "Timesheet"), description: ("출근, 퇴근, 휴게 시간으로 근무 시간과 초과 근무, 급여를 계산합니다.", "Works out hours, overtime and pay from start, end and break times.") },
    Info { id: "cashflow", category: "finance", name: ("현금 흐름표", "Cash flow"), description: ("달마다 들어오고 나가는 돈과 월말 잔액을 봅니다.", "Money in and out for each month, with the balance at its end.") },
    Info { id: "savings", category: "finance", name: ("저축 계획", "Savings plan"), description: ("목표 금액과 매달 저축액, 이율로 달마다 모이는 돈을 계산합니다.", "Works out month by month how a goal is reached from deposits and interest.") },
    Info { id: "calendar", category: "personal", name: ("월간 달력", "Month calendar"), description: ("해와 달을 바꾸면 날짜가 다시 채워지는 달력입니다.", "A calendar that fills itself in when the year and month change.") },
    Info { id: "habits", category: "personal", name: ("습관 기록", "Habit tracker"), description: ("한 달 동안 한 일을 표시하면 달성률과 막대가 나타납니다.", "Tick what you did each day of a month; rates and bars follow.") },
    Info { id: "survey", category: "education", name: ("설문 결과", "Survey results"), description: ("문항별 응답 수에서 비율과 평균 점수를 구하고 차트로 봅니다.", "Shares and average scores from the answers to each question, with a chart.") },
];

/// Builds one of these; false when the id is none of them.
pub fn build(b: &mut B, id: &str) -> bool {
    match id {
        "inventory" => inventory(b),
        "expenses" => expenses(b),
        "timesheet" => timesheet(b),
        "cashflow" => cashflow(b),
        "savings" => savings(b),
        "calendar" => calendar(b),
        "habits" => habits(b),
        "survey" => survey(b),
        _ => return false,
    }
    true
}

fn inventory(b: &mut B) {
    b.title("A1", b.t("재고 관리", "Stock list"));
    let h = [b.t("품번", "Code"), b.t("품목", "Item"), b.t("기초", "Opening"), b.t("입고", "In"), b.t("출고", "Out"), b.t("현재고", "In stock"), b.t("최소", "Minimum"), b.t("단가", "Unit cost"), b.t("재고 금액", "Value"), b.t("상태", "Status")];
    b.rows("A3", &[s(&h)]);
    b.header("A3:J3");
    let items: [(&str, &str, [u32; 4], f64, f64); 8] = [
        ("복사 용지", "Copy paper", [40, 60, 72, 20], 5200.0, 5.2),
        ("볼펜", "Ballpoint pens", [120, 100, 85, 50], 700.0, 0.7),
        ("토너", "Toner", [6, 4, 8, 3], 78_000.0, 78.0),
        ("파일철", "Folders", [80, 0, 66, 30], 1500.0, 1.5),
        ("건전지", "Batteries", [30, 48, 25, 20], 900.0, 0.9),
        ("테이프", "Tape", [24, 0, 24, 10], 1100.0, 1.1),
        ("메모지", "Sticky notes", [50, 40, 31, 25], 1300.0, 1.3),
        ("봉투", "Envelopes", [200, 100, 180, 100], 60.0, 0.1),
    ];
    let (out, low, ok) = (b.t("품절", "Sold out"), b.t("주문 필요", "Order"), b.t("충분", "Enough"));
    for (i, it) in items.iter().enumerate() {
        let r = 4 + i;
        let cost = if b.ko { it.3 } else { it.4 };
        b.rows(&format!("A{r}"), &[vec![format!("P-{:03}", i + 1), b.t(it.0, it.1).to_string(), it.2[0].to_string(), it.2[1].to_string(), it.2[2].to_string()]]);
        b.set(&format!("F{r}"), &format!("=C{r}+D{r}-E{r}"));
        b.set(&format!("G{r}"), &it.2[3].to_string());
        b.set(&format!("H{r}"), &cost.to_string());
        b.set(&format!("I{r}"), &format!("=F{r}*H{r}"));
        b.set(&format!("J{r}"), &format!("=IF(F{r}<=0,\"{out}\",IF(F{r}<G{r},\"{low}\",\"{ok}\"))"));
    }
    b.set("A12", b.t("합계", "Total"));
    for c in ["C", "D", "E", "F", "I"] {
        b.set(&format!("{c}12"), &format!("=SUM({c}4:{c}11)"));
    }
    b.set("J12", &format!("=COUNTIF(J4:J11,\"<>{ok}\")&\"{}\"", b.t("개 확인", " to check")));
    b.style("A12:J12", json!({ "bold": true, "fill": BAND }));
    b.fmt("C4:G12", "#,##0");
    b.fmt("H4:I12", b.money());
    b.style("J4:J12", json!({ "hAlign": "center" }));
    b.grid("A4:J12");
    b.rule(json!({ "range": "J4:J11", "type": "cellIs", "op": "equal", "values": [format!("\"{out}\"")], "style": { "fill": "#f8cbad", "color": "#9c0006", "bold": true } }));
    b.rule(json!({ "range": "J4:J11", "type": "cellIs", "op": "equal", "values": [format!("\"{low}\"")], "style": { "fill": "#ffeb9c", "color": "#7f6000" } }));
    b.rule(json!({ "range": "F4:F11", "type": "dataBar", "colors": ["#8ea9db"] }));
    b.widths(&[(0, 70), (1, 130), (2, 70), (3, 70), (4, 70), (5, 80), (6, 74), (7, 100), (8, 120), (9, 90)]);
    b.freeze(3, 2);
}

fn expenses(b: &mut B) {
    b.title("A1", b.t("경비 보고서", "Expense report"));
    b.rows("A2", &[s(&[b.t("이름", "Name"), b.t("김하늘", "Avery Park"), b.t("부서", "Team"), b.t("영업팀", "Sales")])]);
    let kinds = [b.t("교통", "Travel"), b.t("숙박", "Lodging"), b.t("식비", "Meals"), b.t("회의", "Meetings"), b.t("기타", "Other")];
    let (card, own) = (b.t("회사 카드", "Company card"), b.t("개인 지출", "Paid myself"));
    let h = [b.t("날짜", "Date"), b.t("항목", "Kind"), b.t("내용", "Details"), b.t("결제", "Paid with"), b.t("금액", "Amount")];
    b.rows("A4", &[s(&h)]);
    b.header("A4:E4");
    let list: [(usize, &str, &str, bool, f64, f64); 9] = [
        (0, "부산 왕복 기차", "Return train fare", true, 119_600.0, 119.6),
        (1, "호텔 1박", "Hotel, one night", true, 98_000.0, 98.0),
        (2, "점심", "Lunch", false, 13_000.0, 13.0),
        (0, "택시", "Taxi", false, 18_400.0, 18.4),
        (3, "회의실 대여", "Meeting room", true, 60_000.0, 60.0),
        (2, "고객과 저녁", "Dinner with a client", false, 84_000.0, 84.0),
        (4, "자료 인쇄", "Printing", false, 22_500.0, 22.5),
        (0, "지하철", "Underground", false, 3_100.0, 3.1),
        (2, "커피", "Coffee", false, 12_500.0, 12.5),
    ];
    let mut rows = Vec::new();
    for (i, e) in list.iter().enumerate() {
        rows.push(vec![format!("2026-03-{:02}", 3 + i), kinds[e.0].to_string(), b.t(e.1, e.2).to_string(), (if e.3 { card } else { own }).to_string(), (if b.ko { e.4 } else { e.5 }).to_string()]);
    }
    b.rows("A5", &rows);
    b.fmt("A5:A30", "yyyy-mm-dd");
    b.fmt("E5:E30", b.money());
    b.grid("A5:E30");
    for (range, list) in [("B5:B30", kinds.to_vec()), ("D5:D30", vec![card, own])] {
        b.op(json!({ "op": "validation", "sheet": 0, "index": null, "rule": { "range": range, "type": "list", "list": list, "allowBlank": true } }));
    }
    b.rows("G4", &[s(&[b.t("항목", "Kind"), b.t("합계", "Total")])]);
    b.header("G4:H4");
    for (i, k) in kinds.iter().enumerate() {
        let r = 5 + i;
        b.set(&format!("G{r}"), k);
        b.set(&format!("H{r}"), &format!("=SUMIF($B$5:$B$30,G{r},$E$5:$E$30)"));
    }
    b.rows("G11", &[s(&[b.t("모두", "All")]), s(&[card]), s(&[b.t("정산할 금액", "To pay back")])]);
    b.set("H11", "=SUM(E5:E30)");
    b.set("H12", &format!("=SUMIF(D5:D30,\"{card}\",E5:E30)"));
    b.set("H13", "=H11-H12");
    b.style("G13:H13", json!({ "bold": true, "fill": BAND }));
    b.fmt("H5:H13", b.money());
    b.grid("G5:H9");
    b.grid("G11:H13");
    b.op(json!({ "op": "chart", "sheet": 0, "id": "c1", "chart": { "type": "doughnut", "title": b.t("항목별 경비", "Expenses by kind"), "data": "G4:H9", "headers": true, "seriesInRows": false, "x": 640, "y": 330, "w": 320, "h": 240, "legend": "right" } }));
    b.widths(&[(0, 96), (1, 80), (2, 190), (3, 110), (4, 110), (5, 24), (6, 110), (7, 120)]);
    b.freeze(4, 0);
}

fn timesheet(b: &mut B) {
    b.title("A1", b.t("근무 시간표", "Timesheet"));
    b.rows("A2", &[s(&[b.t("시급", "Hourly rate"), if b.ko { "12000" } else { "18" }, b.t("하루 기준 시간", "Normal day (hours)"), "8", b.t("초과 배율", "Overtime rate"), "1.5"])]);
    b.style("B2", json!({ "fill": "#fff2cc", "bold": true }));
    b.style("D2", json!({ "fill": "#fff2cc", "bold": true }));
    b.style("F2", json!({ "fill": "#fff2cc", "bold": true }));
    b.fmt("B2", b.money());
    let h = [b.t("날짜", "Date"), b.t("출근", "Start"), b.t("퇴근", "End"), b.t("휴게 (분)", "Break (min)"), b.t("근무 시간", "Hours"), b.t("초과", "Overtime"), b.t("급여", "Pay")];
    b.rows("A4", &[s(&h)]);
    b.header("A4:G4");
    let times = [("9:00", "18:00", 60), ("9:00", "18:30", 60), ("8:30", "19:00", 60), ("9:30", "18:00", 60), ("9:00", "17:00", 45), ("9:00", "18:00", 60), ("9:00", "20:00", 75), ("9:00", "18:00", 60), ("10:00", "19:00", 60), ("9:00", "16:30", 45)];
    for (i, t) in times.iter().enumerate() {
        let r = 5 + i;
        b.set(&format!("A{r}"), &if i == 0 { "2026-03-02".to_string() } else { format!("=WORKDAY(A{},1)", r - 1) });
        b.rows(&format!("B{r}"), &[vec![t.0.to_string(), t.1.to_string(), t.2.to_string()]]);
        b.set(&format!("E{r}"), &format!("=IF(OR(B{r}=\"\",C{r}=\"\"),0,ROUND(MOD(C{r}-B{r},1)*24-D{r}/60,2))"));
        b.set(&format!("F{r}"), &format!("=MAX(0,E{r}-$D$2)"));
        b.set(&format!("G{r}"), &format!("=((E{r}-F{r})+F{r}*$F$2)*$B$2"));
    }
    b.set("A15", b.t("합계", "Total"));
    for c in ["E", "F", "G"] {
        b.set(&format!("{c}15"), &format!("=SUM({c}5:{c}14)"));
    }
    b.style("A15:G15", json!({ "bold": true, "fill": BAND }));
    b.fmt("A5:A14", b.t("m/d (aaa)", "ddd m/d"));
    b.fmt("B5:C14", "h:mm");
    b.fmt("E5:F15", "0.00");
    b.fmt("G5:G15", b.money());
    b.style("A5:D14", json!({ "hAlign": "center" }));
    b.grid("A5:G15");
    b.rule(json!({ "range": "F5:F14", "type": "cellIs", "op": "greater", "values": ["0"], "style": { "color": "#c00000", "bold": true } }));
    b.widths(&[(0, 96), (1, 84), (2, 120), (3, 90), (4, 96), (5, 84), (6, 120)]);
    b.freeze(4, 1);
}

fn cashflow(b: &mut B) {
    b.title("A1", b.t("현금 흐름표", "Cash flow"));
    b.set("A2", b.t("단위: 천 원", "In thousands"));
    b.style("A2", json!({ "color": "#595959", "italic": true }));
    b.set("A4", b.t("항목", "Item"));
    for m in 0..6u32 {
        let name = if b.ko { format!("{}월", m + 1) } else { ["Jan", "Feb", "Mar", "Apr", "May", "Jun"][m as usize].to_string() };
        b.set(&format!("{}4", col_name(1 + m)), &name);
    }
    b.set("H4", b.t("합계", "Total"));
    b.header("A4:H4");
    let lines: [(usize, &str, &str, [i32; 6]); 8] = [
        (6, "제품 매출", "Product sales", [820, 760, 905, 980, 1010, 1120]),
        (7, "서비스 매출", "Service sales", [240, 260, 255, 300, 310, 330]),
        (8, "기타 수입", "Other income", [20, 0, 35, 0, 15, 0]),
        (11, "재료비", "Materials", [310, 295, 340, 365, 380, 410]),
        (12, "급여", "Salaries", [420, 420, 420, 450, 450, 450]),
        (13, "임차료", "Rent", [90, 90, 90, 90, 90, 90]),
        (14, "광고", "Marketing", [60, 45, 80, 70, 95, 60]),
        (15, "세금", "Taxes", [0, 0, 130, 0, 0, 145]),
    ];
    b.set("A5", b.t("들어온 돈", "Money in"));
    b.set("A10", b.t("나간 돈", "Money out"));
    for (r, ko, en, values) in lines {
        let mut row = vec![b.t(ko, en).to_string()];
        row.extend(values.iter().map(|v| v.to_string()));
        b.rows(&format!("A{r}"), &[row]);
        b.set(&format!("H{r}"), &format!("=SUM(B{r}:G{r})"));
    }
    b.rows("A9", &[s(&[b.t("수입 합계", "Total in")])]);
    b.rows("A16", &[s(&[b.t("지출 합계", "Total out")]), s(&[b.t("순현금", "Net cash")]), s(&[b.t("월초 잔액", "Opening balance")]), s(&[b.t("월말 잔액", "Closing balance")])]);
    for c in 1..=7 {
        let col = col_name(c);
        b.set(&format!("{col}9"), &format!("=SUM({col}6:{col}8)"));
        b.set(&format!("{col}16"), &format!("=SUM({col}11:{col}15)"));
        b.set(&format!("{col}17"), &format!("={col}9-{col}16"));
        b.set(&format!("{col}18"), &match c {
            1 => "500".to_string(),
            7 => "=B18".to_string(),
            _ => format!("={}19", col_name(c - 1)),
        });
        b.set(&format!("{col}19"), &format!("={col}18+{col}17"));
    }
    for r in ["A5:H5", "A10:H10"] {
        b.style(r, json!({ "bold": true, "color": HEAD, "fill": "#f2f6fc" }));
    }
    for r in ["A9:H9", "A16:H16", "A19:H19"] {
        b.style(r, json!({ "bold": true, "fill": BAND }));
    }
    b.style("B18", json!({ "fill": "#fff2cc" }));
    b.fmt("B5:H19", "#,##0;[Red]-#,##0");
    b.grid("A5:H19");
    b.op(json!({ "op": "chart", "sheet": 0, "id": "c1", "chart": { "type": "line", "title": b.t("월말 잔액", "Closing balance"), "data": "A19:G19", "headers": false, "seriesInRows": true, "x": 700, "y": 60, "w": 420, "h": 280, "legend": "none" } }));
    let mut w = vec![(0, 130)];
    w.extend((1..8).map(|c| (c, 74)));
    b.widths(&w);
    b.freeze(4, 1);
}

fn savings(b: &mut B) {
    b.title("A1", b.t("저축 계획", "Savings plan"));
    let (goal, start, month) = if b.ko { ("10000000", "1000000", "350000") } else { ("10000", "1000", "350") };
    b.rows("A3", &[s(&[b.t("목표 금액", "Goal"), goal]), s(&[b.t("지금 있는 돈", "Already saved"), start]), s(&[b.t("매달 저축", "Each month"), month]), s(&[b.t("연 이율", "Yearly interest"), "3.2%"])]);
    b.style("B3:B6", json!({ "fill": "#fff2cc", "bold": true }));
    b.fmt("B3:B5", b.money());
    b.fmt("B6", "0.0%");
    b.rows("D3", &[s(&[b.t("걸리는 달", "Months needed")]), s(&[b.t("받는 이자", "Interest earned")]), s(&[b.t("지금 달성률", "Reached now")])]);
    b.set("E3", "=IF(B4>=B3,0,ROUNDUP(NPER(B6/12,-B5,-B4,B3),0))");
    b.set("E4", "=SUM(C9:C44)");
    b.set("E5", "=MIN(1,B4/B3)");
    b.fmt("E3", "0");
    b.fmt("E4", b.money());
    b.fmt("E5", "0%");
    b.style("D3:E5", json!({ "bold": true }));
    b.grid("A3:B6");
    b.grid("D3:E5");
    b.rows("A8", &[s(&[b.t("달", "Month"), b.t("저축", "Deposit"), b.t("이자", "Interest"), b.t("모은 돈", "Saved"), b.t("달성률", "Reached")])]);
    b.header("A8:E8");
    for r in 9..=44 {
        let before = if r == 9 { "$B$4".to_string() } else { format!("D{}", r - 1) };
        b.set(&format!("A{r}"), &(r - 8).to_string());
        b.set(&format!("B{r}"), &format!("=IF({before}>=$B$3,0,$B$5)"));
        b.set(&format!("C{r}"), &format!("={before}*$B$6/12"));
        b.set(&format!("D{r}"), &format!("={before}+B{r}+C{r}"));
        b.set(&format!("E{r}"), &format!("=MIN(1,D{r}/$B$3)"));
    }
    b.fmt("B9:D44", b.money());
    b.fmt("E9:E44", "0%");
    b.style("A9:A44", json!({ "hAlign": "center" }));
    b.grid("A9:E44");
    b.rule(json!({ "range": "E9:E44", "type": "dataBar", "colors": ["#63be7b"] }));
    b.rule(json!({ "range": "A9:D44", "type": "expression", "values": ["=$E9>=1"], "style": { "fill": "#e2efda" } }));
    b.op(json!({ "op": "chart", "sheet": 0, "id": "c1", "chart": { "type": "area", "title": b.t("모은 돈", "Saved"), "data": "D8:D44", "headers": true, "seriesInRows": false, "x": 640, "y": 60, "w": 460, "h": 280, "legend": "none" } }));
    b.widths(&[(0, 110), (1, 120), (2, 110), (3, 130), (4, 110)]);
    b.freeze(8, 0);
}

fn calendar(b: &mut B) {
    b.set("A1", "=DATE(B2,D2,1)");
    b.style("A1", json!({ "bold": true, "size": 16, "color": HEAD, "hAlign": "left", "numFmt": b.t("yyyy\"년\" m\"월\"", "mmmm yyyy") }));
    b.op(json!({ "op": "merge", "sheet": 0, "range": "A1:G1" }));
    b.op(json!({ "op": "rowHeight", "sheet": 0, "rows": [0], "height": 32 }));
    b.rows("A2", &[s(&[b.t("해", "Year"), "2026", b.t("달", "Month"), "3"])]);
    b.style("B2", json!({ "fill": "#fff2cc", "bold": true, "hAlign": "center" }));
    b.style("D2", json!({ "fill": "#fff2cc", "bold": true, "hAlign": "center" }));
    b.op(json!({ "op": "validation", "sheet": 0, "index": null, "rule": { "range": "D2", "type": "whole", "op": "between", "values": ["1", "12"], "error": b.t("1부터 12까지 입력하세요.", "Enter 1 to 12.") } }));
    let days = if b.ko { ["일", "월", "화", "수", "목", "금", "토"] } else { ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] };
    b.rows("A4", &[s(&days)]);
    b.header("A4:G4");
    let mut numbers = Vec::new();
    let mut notes = Vec::new();
    for week in 0..6u32 {
        let r = 5 + week * 2;
        for d in 0..7u32 {
            // The Sunday on or before the first, and the days after it.
            b.set(&format!("{}{r}", col_name(d)), &format!("=$A$1-WEEKDAY($A$1)+{}", week * 7 + d + 1));
        }
        numbers.push(r - 1);
        notes.push(r);
        b.op(json!({ "op": "border", "sheet": 0, "ranges": [format!("A{r}:G{}", r + 1)], "preset": "outside", "style": "thin", "color": "#b4c6e7" }));
    }
    for d in 0..7u32 {
        let col = col_name(d);
        b.op(json!({ "op": "border", "sheet": 0, "ranges": [format!("{col}5:{col}16")], "preset": "outside", "style": "thin", "color": "#b4c6e7" }));
    }
    for r in (5..=15).step_by(2) {
        b.style(&format!("A{r}:G{r}"), json!({ "numFmt": "d", "bold": true, "hAlign": "left" }));
        b.style(&format!("A{}:G{}", r + 1, r + 1), json!({ "wrap": true, "vAlign": "top", "size": 9 }));
        b.style(&format!("A{r}"), json!({ "color": "#c00000" }));
        b.style(&format!("G{r}"), json!({ "color": "#2f5496" }));
        b.rule(json!({ "range": format!("A{r}:G{r}"), "type": "expression", "values": [format!("=MONTH(A{r})<>$D$2")], "style": { "color": "#bfbfbf" } }));
        b.rule(json!({ "range": format!("A{r}:G{r}"), "type": "expression", "values": [format!("=A{r}=TODAY()")], "style": { "fill": "#ffe699" } }));
    }
    b.set("C8", b.t("회의 10시", "Meeting 10:00"));
    b.set("F10", b.t("마감", "Deadline"));
    b.op(json!({ "op": "rowHeight", "sheet": 0, "rows": numbers, "height": 22 }));
    b.op(json!({ "op": "rowHeight", "sheet": 0, "rows": notes, "height": 48 }));
    b.widths(&(0..7).map(|c| (c, 104)).collect::<Vec<_>>());
    b.freeze(4, 0);
}

fn habits(b: &mut B) {
    b.title("A1", b.t("습관 기록", "Habit tracker"));
    b.set("A2", b.t("한 날에 1을 적으세요.", "Enter 1 on the days you did it."));
    b.style("A2", json!({ "color": "#595959", "italic": true }));
    b.set("A3", b.t("습관", "Habit"));
    for d in 1..=31u32 {
        b.set(&format!("{}3", col_name(d)), &d.to_string());
    }
    b.rows("AG3", &[s(&[b.t("한 날", "Days"), b.t("달성률", "Rate")])]);
    b.header("A3:AH3");
    let list: [(&str, &str, u32); 6] = [("물 2리터", "Drink 2 l of water", 1), ("운동 30분", "Exercise 30 min", 2), ("책 읽기", "Read", 3), ("일찍 자기", "Sleep early", 5), ("외국어 공부", "Learn a language", 2), ("명상", "Meditate", 4)];
    for (i, (ko, en, step)) in list.iter().enumerate() {
        let r = 4 + i;
        let mut row = vec![b.t(ko, en).to_string()];
        // Examples for the first twelve days.
        row.extend((1..=12u32).map(|d| if d % step == 0 || d % 7 == 0 { "1".to_string() } else { String::new() }));
        b.rows(&format!("A{r}"), &[row]);
        b.set(&format!("AG{r}"), &format!("=SUM(B{r}:AF{r})"));
        b.set(&format!("AH{r}"), &format!("=AG{r}/COLUMNS(B{r}:AF{r})"));
    }
    b.set("A10", b.t("하루 합계", "Each day"));
    for d in 1..=31u32 {
        let col = col_name(d);
        b.set(&format!("{col}10"), &format!("=SUM({col}4:{col}9)"));
    }
    b.set("AG10", "=SUM(AG4:AG9)");
    b.set("AH10", "=AVERAGE(AH4:AH9)");
    b.style("A10:AH10", json!({ "bold": true, "fill": BAND }));
    b.style("B4:AG10", json!({ "hAlign": "center" }));
    b.fmt("AH4:AH10", "0%");
    b.grid("A4:AH10");
    b.op(json!({ "op": "validation", "sheet": 0, "index": null, "rule": { "range": "B4:AF9", "type": "whole", "op": "between", "values": ["0", "1"], "allowBlank": true } }));
    b.rule(json!({ "range": "B4:AF9", "type": "cellIs", "op": "equal", "values": ["1"], "style": { "fill": "#70ad47", "color": "#ffffff", "bold": true } }));
    b.rule(json!({ "range": "AH4:AH9", "type": "dataBar", "colors": ["#63be7b"] }));
    let mut w = vec![(0, 140)];
    w.extend((1..32).map(|c| (c, 26)));
    w.extend([(32, 56), (33, 74)]);
    b.widths(&w);
    b.freeze(3, 1);
}

fn survey(b: &mut B) {
    b.title("A1", b.t("설문 결과", "Survey results"));
    b.set("A2", b.t("응답 수를 적으면 비율과 평균(5점 만점)이 나옵니다.", "Enter the number of answers; shares and averages (out of 5) follow."));
    b.style("A2", json!({ "color": "#595959", "italic": true }));
    let h = [b.t("문항", "Question"), b.t("매우 그렇다", "Strongly agree"), b.t("그렇다", "Agree"), b.t("보통", "Neutral"), b.t("아니다", "Disagree"), b.t("전혀 아니다", "Strongly disagree"), b.t("응답", "Answers"), b.t("긍정 비율", "Agree %"), b.t("평균", "Average")];
    b.rows("A4", &[s(&h)]);
    b.header("A4:I4");
    b.style("A4:I4", json!({ "wrap": true }));
    b.op(json!({ "op": "rowHeight", "sheet": 0, "rows": [3], "height": 36 }));
    let questions: [(&str, &str, [u32; 5]); 6] = [
        ("수업 내용이 알기 쉬웠다", "The lessons were easy to follow", [18, 24, 9, 3, 1]),
        ("자료가 도움이 되었다", "The material was helpful", [22, 20, 8, 4, 1]),
        ("질문에 잘 답해 주었다", "Questions were answered well", [27, 19, 6, 2, 1]),
        ("과제 양이 알맞았다", "The homework was the right amount", [9, 17, 15, 10, 4]),
        ("배운 것을 쓸 수 있다", "I can use what I learned", [16, 25, 10, 3, 1]),
        ("다른 사람에게 권하겠다", "I would recommend it", [21, 22, 7, 3, 2]),
    ];
    for (i, (ko, en, n)) in questions.iter().enumerate() {
        let r = 5 + i;
        let mut row = vec![b.t(ko, en).to_string()];
        row.extend(n.iter().map(|x| x.to_string()));
        b.rows(&format!("A{r}"), &[row]);
        b.set(&format!("G{r}"), &format!("=SUM(B{r}:F{r})"));
        b.set(&format!("H{r}"), &format!("=IF(G{r}=0,0,(B{r}+C{r})/G{r})"));
        b.set(&format!("I{r}"), &format!("=IF(G{r}=0,0,(5*B{r}+4*C{r}+3*D{r}+2*E{r}+F{r})/G{r})"));
    }
    b.set("A11", b.t("전체", "All"));
    for c in ["B", "C", "D", "E", "F", "G"] {
        b.set(&format!("{c}11"), &format!("=SUM({c}5:{c}10)"));
    }
    b.set("H11", "=AVERAGE(H5:H10)");
    b.set("I11", "=AVERAGE(I5:I10)");
    b.style("A11:I11", json!({ "bold": true, "fill": BAND }));
    b.style("B5:I11", json!({ "hAlign": "center" }));
    b.fmt("H5:H11", "0%");
    b.fmt("I5:I11", "0.0");
    b.grid("A5:I11");
    b.rule(json!({ "range": "H5:H10", "type": "dataBar", "colors": ["#8ea9db"] }));
    b.rule(json!({ "range": "I5:I10", "type": "colorScale", "colors": ["#f8696b", "#ffeb84", "#63be7b"] }));
    b.op(json!({ "op": "chart", "sheet": 0, "id": "c1", "chart": { "type": "barStacked", "title": b.t("문항별 응답", "Answers by question"), "data": "A4:F10", "headers": true, "seriesInRows": false, "x": 20, "y": 330, "w": 760, "h": 300, "legend": "bottom" } }));
    b.widths(&[(0, 230), (1, 84), (2, 74), (3, 74), (4, 74), (5, 84), (6, 64), (7, 80), (8, 64)]);
    b.freeze(4, 1);
}
