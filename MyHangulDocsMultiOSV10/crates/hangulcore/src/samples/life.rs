use super::*;

pub fn resume(s: &mut S) {
    s.page(json!({ "left": 18, "right": 18, "top": 12, "bottom": 12 }));
    s.p("이  력  서", json!({ "align": "center", "after": 8 }), json!({ "font": SANS, "size": 24, "bold": true }));
    let side = |s: &mut S, a: [u16; 4]| { s.cells(a, json!({ "fill": { "color": GRAY[2] } }), json!({ "bold": true, "font": SANS }), json!({ "align": "center" })); };
    s.table(json!([["사진\n(3×4 cm)", "이름", "정다운", "한자", "鄭多云"], ["", "생년월일", "2001. 5. 17.", "전화", "010-0000-0000"], ["", "전자우편", "dawoon@example.com", "", ""], ["", "주소", "한빛시 은하로 25, 101동 1203호", "", ""]]), json!({ "widths": [32, 25, 52, 22, 43] })).merge([0, 0, 3, 0]).merge([2, 2, 2, 4]).merge([3, 2, 3, 4]).rows(10.0);
    side(s, [0, 1, 3, 1]);
    side(s, [0, 3, 1, 3]);
    s.cells([0, 0, 0, 0], json!({}), json!({ "size": 9, "color": "#8a94a3" }), json!({ "align": "center" }));
    let part = |s: &mut S, t: &str, d: Value, w: Value, r: u16, c: u16| {
        s.p(t, json!({ "before": 10, "after": 2 }), json!({ "font": SANS, "size": 12, "bold": true, "color": BLUE[0] }));
        s.table(d, json!({ "widths": w })).rows(8.0);
        s.cells([0, 0, 0, c - 1], json!({ "fill": { "color": BLUE[2] } }), json!({ "bold": true, "font": SANS }), json!({}));
        s.cells([0, 0, r - 1, c - 1], json!({}), json!({}), json!({ "align": "center" }));
    };
    part(s, "학력", json!([["기간", "학교", "전공", "비고"], ["2020. 3. ~ 2024. 2.", "한빛대학교", "컴퓨터공학", "졸업 (3.9/4.5)"], ["2017. 3. ~ 2020. 2.", "한빛고등학교", "이과", "졸업"]]), json!([45, 50, 45, 34]), 3, 4);
    part(s, "경력", json!([["기간", "회사", "맡은 일", "비고"], ["2024. 3. ~ 지금", "푸른소프트", "웹 서비스 개발", "정규직"], ["2023. 7. ~ 2023. 8.", "하늘연구소", "자료 분석 보조", "인턴"]]), json!([45, 50, 45, 34]), 3, 4);
    part(s, "자격·외국어", json!([["날짜", "이름", "점수·등급", "기관"], ["2024. 6.", "정보처리기사", "합격", "한국산업인력공단"], ["2025. 2.", "한국어능력시험", "2급", "국어진흥원"], ["2025. 9.", "영어 말하기", "상급", "한빛어학원"]]), json!([45, 50, 35, 44]), 4, 4);
    s.p("위 내용은 사실과 다름이 없습니다.", json!({ "align": "center", "before": 22, "after": 8 }), json!({ "size": 11.5 }));
    s.p("2026년  12월  30일", json!({ "align": "center" }), json!({ "size": 11.5 })).p("지원자   정 다 운   (인)", json!({ "align": "right", "before": 8 }), json!({ "size": 12, "bold": true }));
}
pub fn cover(s: &mut S) {
    s.title("자기소개서", PURPLE[0]);
    s.p("지원 분야: 서비스 기획  |  이름: 최푸름", json!({ "align": "center", "after": 8 }), json!({ "font": SANS, "color": GRAY[1] }));
    let q = |s: &mut S, n: usize, t: &str, v: &[&str]| {
        s.table(json!([[n.to_string(), t]]), json!({ "widths": [12, 138] })).rows(9.0).cells([0, 0, 0, 0], json!({ "fill": { "color": PURPLE[1] } }), json!({ "font": SANS, "size": 13, "bold": true, "color": "#ffffff" }), json!({ "align": "center" })).cells([0, 1, 0, 1], json!({ "fill": { "color": PURPLE[2] } }), json!({ "font": SANS, "size": 11, "bold": true, "color": PURPLE[0] }), json!({}));
        for t in v { s.p(t, json!({ "line_spacing": 180, "indent": 10, "after": 4 }), json!({ "size": 11 })); }
    };
    q(s, 1, "자신을 한 문장으로 소개해 주세요.", &["**“불편을 그냥 지나치지 않는 사람”**입니다. 대학 시절 도서관 좌석을 찾느라 헤매는 친구들을 보고, 빈자리를 알려 주는 작은 누리집을 만들었습니다. 석 달 만에 1,200명이 쓰게 되었고, 학교는 그 기능을 공식 앱에 넣었습니다."]);
    q(s, 2, "어려움을 이겨 낸 경험을 적어 주세요.", &["동아리 축제를 이틀 앞두고 무대 업체가 약속을 취소한 일이 있었습니다. 저는 먼저 해야 할 일을 ‘꼭 필요한 것’과 ‘없어도 되는 것’으로 나누었습니다. 조명을 줄이는 대신 관객석을 무대 가까이 옮기자고 제안했고, 덕분에 예산은 40% 줄고 관객 평가는 오히려 좋아졌습니다.", "문제를 만나면 급한 마음보다 순서를 먼저 세워야 한다는 것을 배웠습니다."]);
    q(s, 3, "입사 뒤 하고 싶은 일은 무엇입니까?", &["처음 1년은 고객 문의를 직접 읽으며 사람들이 막히는 곳을 찾겠습니다. 3년 뒤에는 어르신도 설명서 없이 쓸 수 있는 화면을 기획하고 싶습니다. 기술이 앞서가는 것보다, 사람이 뒤처지지 않는 서비스를 만드는 것이 제 목표입니다."]);
    s.p("읽어 주셔서 고맙습니다.", json!({ "align": "right", "before": 8 }), json!({ "size": 11, "italic": true }));
}
pub fn invitation(s: &mut S) {
    s.page(json!({ "paper": "A5", "left": 18, "right": 18, "top": 18, "bottom": 10, "header": 5, "footer": 5, "border": { "from": "paper", "gap": [7, 7, 7, 7], "look": { "all": { "kind": "thinthick", "width": 1, "color": GOLD[1] }, "fill": { "color": "#fffdf6" } } } }));
    s.shape("heart", [66.0, 24.0, 16.0, 15.0], json!({ "fill": { "color": "#e58a9b" } }), json!({}), json!({}));
    s.gap(52.0);
    s.p("저희 결혼합니다", json!({ "align": "center", "after": 14 }), json!({ "size": 20, "color": GOLD[0], "spacing": 5 }));
    s.ch = json!({ "size": 11, "color": "#4a4032" });
    s.pa = json!({ "align": "center", "line_spacing": 190 });
    for t in ["서로 다른 길을 걸어온 두 사람이", "이제 같은 길을 걸으려 합니다.", "한 걸음 한 걸음이 따뜻할 수 있도록", "오셔서 축복해 주시면", "더없는 기쁨으로 간직하겠습니다."] { s.t(t); }
    s.gap(10.0);
    s.p("강산 · 윤슬의 아들  **한결**", json!({}), json!({ "accent": GOLD[0], "size": 11.5 })).p("이든 · 민하의 딸  **가람**", json!({}), json!({ "accent": GOLD[0], "size": 11.5 }));
    s.p("", json!({ "border": { "bottom": { "kind": "solid", "width": 0.3, "color": GOLD[1] } }, "left": 120, "right": 120, "line_spacing": 60 }), json!({}));
    s.gap(8.0);
    s.p("2027년 4월 24일 토요일 낮 12시", json!({}), json!({ "font": SANS, "size": 13, "bold": true, "color": GOLD[0] })).t("한빛 정원 예식장 2층 해솔관").p("한빛시 정원로 7  ·  지하철 2호선 한빛역 3번 나가는 곳", json!({}), json!({ "size": 9 }));
}
pub fn award(s: &mut S) {
    s.page(json!({ "left": 32, "right": 32, "top": 28, "bottom": 20, "border": { "from": "paper", "gap": [10, 10, 10, 10], "look": { "all": { "kind": "triple", "width": 2, "color": GOLD[1] }, "fill": { "color": "#fffef8" } } } }));
    s.shape("star5", [96.0, 24.0, 18.0, 18.0], json!({ "fill": { "gradient": { "kind": "radial", "colors": ["#ffe9a8", "#c98a1b"] } }, "line": { "color": GOLD[1], "width": 0.2 } }), json!({}), json!({}));
    s.p("제 2026-15 호", json!({ "after": 24 }), json!({ "size": 12 }));
    s.p("상   장", json!({ "align": "center", "after": 30, "line_spacing": 130 }), json!({ "size": 46, "bold": true }));
    s.p("최우수상", json!({ "align": "right", "after": 4 }), json!({ "size": 18, "bold": true }));
    s.p("2학년 3반   한   결", json!({ "align": "right", "after": 30 }), json!({ "size": 17 }));
    s.p("위 학생은 제12회 한빛 과학 탐구 대회에서 뛰어난 탐구력과 창의력으로 우수한 성적을 거두었으므로 이 상장을 주어 칭찬합니다.", json!({ "line_spacing": 220, "indent": 18, "after": 44 }), json!({ "size": 18 }));
    s.p("2026년 12월 30일", json!({ "align": "center", "after": 34 }), json!({ "size": 17 }));
    s.p("한 빛 중 학 교 장    박 누 리", json!({ "align": "center" }), json!({ "size": 21, "bold": true }));
    s.shape("roundrect", [156.0, 229.0, 17.0, 17.0], json!({ "text": "한빛\n교장", "line": { "color": "#d1202f", "width": 0.7 }, "wrap": "front", "fill": null }), json!({ "color": "#d1202f", "bold": true, "size": 12 }), json!({ "align": "center", "line_spacing": 110 }));
}
pub fn letter(s: &mut S) {
    s.page(json!({ "left": 30, "right": 30, "top": 24, "grid_v": 0, "border": { "from": "paper", "gap": [0, 0, 0, 0], "look": { "fill": { "color": "#fbf8f0" } } } }));
    s.ch = json!({ "size": 13, "color": "#3b3a36" });
    s.pa = json!({ "line_spacing": 200, "border": { "bottom": { "kind": "dot", "width": 0.12, "color": "#c9bfa5" } }, "border_join": false });
    s.t("보고 싶은 할머니께");
    s.pa = json!({ "line_spacing": 210, "indent": 13 });
    s.p("", json!({ "line_spacing": 100 }), json!({}));
    s.t("할머니, 그동안 안녕하셨어요? 이곳에는 어제 첫눈이 소복이 내렸습니다. 창밖을 보다가 마당에서 같이 눈사람을 만들던 날이 떠올라 편지를 씁니다.");
    s.t("저는 잘 지내고 있어요. 새로 옮긴 반에서 친구도 많이 사귀었고, 지난주에는 피아노 발표회도 마쳤습니다. 손이 떨려 한 번 틀렸지만, 할머니께서 늘 하시던 말씀처럼 “틀린 데서 다시 시작하면 되지” 하고 끝까지 쳤어요.");
    s.t("보내 주신 곶감은 온 식구가 아껴 먹고 있습니다. 아버지는 할머니 솜씨가 세상에서 제일이라고 하세요.");
    s.t("설날에는 꼭 찾아뵐게요. 그때까지 감기 조심하시고, 저녁에는 불을 넉넉히 때고 주무세요.");
    s.p("2026년 12월 30일", json!({ "align": "right", "before": 16 }), json!({})).p("할머니를 사랑하는 손녀  다운 올림", json!({ "align": "right" }), json!({}));
}
pub fn travel(s: &mut S) {
    s.page(json!({ "left": 18, "right": 18 }));
    s.shape("rect", [0.0, 0.0, 210.0, 52.0], json!({ "fill": { "gradient": { "kind": "linear", "angle": 90, "colors": ["#4cb5e8", "#bfe7f7", "#fff3d6"] } } }), json!({}), json!({}));
    s.shape("ellipse", [165.0, 8.0, 20.0, 20.0], json!({ "fill": { "color": "#ffd34d" } }), json!({}), json!({}));
    s.shape("cloud", [118.0, 12.0, 34.0, 16.0], json!({ "fill": { "color": "#ffffff" } }), json!({}), json!({}));
    s.shape("cloud", [84.0, 22.0, 24.0, 11.0], json!({ "fill": { "color": "#ffffff" } }), json!({}), json!({}));
    s.page(json!({ "top": 12, "header": 4 }));
    s.p("제주 3박 4일 여행 계획", json!({ "line_spacing": 130 }), json!({ "font": SANS, "size": 24, "bold": true, "color": "#0f4c75" }));
    s.p("2027년 5월 13일(목) ~ 16일(일) · 네 식구", json!({ "after": 34 }), json!({ "font": SANS, "size": 11, "color": "#0f4c75" }));
    s.table(json!([["날", "오전", "오후", "저녁", "잠자는 곳"], ["첫째 날", "김포 → 제주\n09:40 비행기", "해안 도로 드라이브\n협재 바닷가", "흑돼지 구이", "애월 숙소"], ["둘째 날", "한라산 둘레길\n(2시간)", "녹차밭과 박물관", "갈치조림", "중문 숙소"], ["셋째 날", "성산 일출봉", "우도 자전거 타기", "해물탕", "성산 숙소"], ["넷째 날", "오일장 구경", "제주 → 김포\n15:20 비행기", "", ""]]), json!({ "widths": [22, 40, 45, 35, 32] })).look(BLUE, 5, 5, true).cells([1, 0, 4, 4], json!({ "height": 14 }), json!({}), json!({ "align": "center", "line_spacing": 140 }));
    s.bar("쓸 돈(네 식구)", BLUE[0]);
    s.table(json!([["항목", "계산", "금액(원)"], ["비행기", "89,000 × 8", "712000"], ["숙소", "130,000 × 3", "390000"], ["차 빌리기", "4일", "240000"], ["먹을거리", "하루 120,000", "480000"], ["입장료", "", "96000"], ["합계", "", ""]]), json!({ "widths": [50, 62, 62] })).rows(7.5).look(BLUE, 7, 3, true).cells([1, 2, 6, 2], json!({}), json!({}), json!({ "align": "right" })).formula(6, 2, "=SUM(C2:C6)").cells([6, 0, 6, 2], json!({ "fill": { "color": "#cfe0f8" } }), json!({ "bold": true }), json!({}));
    s.bar("챙길 것", BLUE[0]);
    s.pa = json!({ "line_spacing": 165, "tabs": [{ "at": 160, "kind": "left" }, { "at": 320, "kind": "left" }] });
    s.t("☑ 신분증\t☑ 비행기 표\t☐ 멀미약").t("☐ 우산과 겉옷\t☐ 운동화\t☐ 충전기").t("☐ 모자와 선크림\t☐ 수영복\t☐ 상비약");
    s.bar("알아 둘 것", BLUE[0]).bullets("▸", &["우도로 가는 배는 바람이 세면 뜨지 않으니 전날 확인하기", "한라산은 미리 예약하기 ", "비 오는 날: 유리 박물관이나 도자기 체험"]);
    s.end();
}
pub fn recipe(s: &mut S) {
    s.p("집에서 만드는", json!({ "align": "center", "line_spacing": 120 }), json!({ "font": SANS, "size": 13, "color": RED[1] }));
    s.p("매콤달콤 떡볶이", json!({ "align": "center", "line_spacing": 130 }), json!({ "font": SANS, "size": 28, "bold": true, "color": RED[0] }));
    s.table(json!([["2인분", "20분", "쉬움", "약 520 kcal"]]), json!({ "widths": [37, 37, 37, 39], "border": { "all": { "kind": "solid", "width": 0.5, "color": "#ffffff" } } })).rows(9.0).cells([0, 0, 0, 3], json!({ "fill": { "color": RED[1] } }), json!({ "font": SANS, "bold": true, "color": "#ffffff" }), json!({ "align": "center" }));
    s.gap(6.0);
    s.table(json!([["재료", "만드는 법"], ["", ""]]), json!({ "widths": [52, 98], "border": { "all": { "kind": "none" } } }));
    s.cells([0, 0, 0, 0], json!({ "fill": { "color": GOLD[2] } }), json!({ "font": SANS, "size": 13, "bold": true, "color": GOLD[0] }), json!({ "align": "center" })).cells([0, 1, 0, 1], json!({ "fill": { "color": RED[2] } }), json!({ "font": SANS, "size": 13, "bold": true, "color": RED[0] }), json!({ "align": "center" }));
    s.run("set_cell", json!({ "row": 1, "col": 0, "text": "떡볶이 떡 300 g\n어묵 2장\n대파 1대\n삶은 달걀 2개\n물 500 mL\n\n[양념]\n고추장 2큰술\n고춧가루 1큰술\n간장 1큰술\n설탕 2큰술\n다진 마늘 1작은술" }));
    s.run("set_cell", json!({ "row": 1, "col": 1, "text": "떡을 찬물에 10분 담가 둔다.\n어묵은 먹기 좋게, 파는 어슷하게 썬다.\n물에 양념을 모두 풀고 센 불로 끓인다.\n끓어오르면 떡을 넣고 5분 더 끓인다.\n어묵과 파, 달걀을 넣는다.\n국물이 걸쭉해질 때까지 약한 불에 졸인다." }));
    s.cells([1, 0, 1, 0], json!({ "fill": { "color": "#fffaf0" }, "valign": "top", "own_pad": true, "pad": [4, 3, 3, 3] }), json!({ "size": 11 }), json!({ "line_spacing": 170, "align": "left" }));
    s.cells([1, 1, 1, 1], json!({ "fill": { "color": "#fffafa" }, "valign": "top", "own_pad": true, "pad": [4, 3, 3, 3] }), json!({ "size": 11.5 }), json!({ "line_spacing": 190, "align": "left", "number_format": [["^1.", 0]], "left": 18, "indent": -14 }));
    s.h(2, "양념 비율", RED[0]);
    s.chart(json!({ "kind": "hbar", "title": "", "cats": ["고추장", "고춧가루", "간장", "설탕"], "series": [["큰술", [2, 1, 1, 2]]], "legend": "none", "labels": true, "colors": ["#d1495b"] }), 130.0, 42.0);
    s.p("**맛있게 만들려면**  불을 끄고 1분쯤 두면 양념이 떡에 더 잘 배어듭니다. 매운맛을 줄이려면 고춧가루를 빼고 설탕 대신 양파를 넣으세요.", json!({ "border": { "all": { "kind": "dash", "width": 0.4, "color": GOLD[1] }, "fill": { "color": GOLD[2] } }, "pad": [6, 6, 5, 5], "before": 8, "line_spacing": 170 }), json!({ "accent": GOLD[0], "size": 11 }));
}
pub fn calendar(s: &mut S) {
    s.page(json!({ "landscape": true, "left": 14, "right": 14, "top": 10, "bottom": 8, "header": 4, "footer": 4 }));
    for m in 1..=3i64 {
        if m > 1 { s.brk("page"); }
        let c = [BLUE, PURPLE, GREEN][m as usize - 1];
        s.p(&format!("**{m}**월  2027"), json!({ "line_spacing": 110, "after": 6 }), json!({ "font": SANS, "size": 34, "color": "#a9b4c4", "accent": c[1] }));
        let first = (crate::util::days(2027, m, 1) + 4).rem_euclid(7);
        let n = crate::util::days(2027, m + 1, 1) - crate::util::days(2027, m, 1);
        let day = |d: i64| match (m, d) { (1, 1) => "\n새해 첫날", (1, 4) => "\n방학 시작", (2, 6) => "\n설 연휴", (2, 7) => "\n설날", (2, 8) => "\n설 연휴", (2, 14) => "\n가족 모임", (3, 1) => "\n삼일절", (3, 2) => "\n개학", (3, 21) => "\n봄맞이 산행", _ => "" };
        let weeks = (first + n + 6) / 7;
        let mut v = vec![json!(["일", "월", "화", "수", "목", "금", "토"])];
        for w in 0..weeks { v.push(json!((0..7).map(|k| { let d = w * 7 + k - first + 1; if d < 1 || d > n { String::new() } else { format!("{d}{}", day(d)) } }).collect::<Vec<_>>())) }
        s.table(json!(v), json!({ "border": { "all": { "kind": "solid", "width": 0.12, "color": "#c5ccd6" } } })).cells([1, 0, weeks as u16, 6], json!({ "height": 146 / weeks, "valign": "top" }), json!({ "font": SANS, "size": 13 }), json!({ "line_spacing": 140 })).cells([0, 0, 0, 6], json!({ "fill": { "color": c[0] }, "height": 9 }), json!({ "font": SANS, "bold": true, "color": "#ffffff" }), json!({ "align": "center" }));
        s.cells([1, 0, weeks as u16, 0], json!({}), json!({ "color": RED[1] }), json!({})).cells([1, 6, weeks as u16, 6], json!({}), json!({ "color": BLUE[1] }), json!({}));
        for d in 1..=n { if !day(d).is_empty() { let k = first + d - 1; let (r, q) = ((k / 7 + 1) as u16, (k % 7) as u16); s.cells([r, q, r, q], json!({ "fill": { "color": c[2] } }), json!({ "bold": true }), json!({})); } }
    }
}
pub fn budget(s: &mut S) {
    s.title("1월 가계부", GREEN[0]);
    let rows = [("1/2", "장보기", "먹을거리", "68400"), ("1/3", "버스·지하철", "교통", "55000"), ("1/5", "관리비", "집", "214000"), ("1/8", "외식", "먹을거리", "43000"), ("1/10", "책 두 권", "문화", "31000"), ("1/12", "병원", "건강", "12500"), ("1/15", "장보기", "먹을거리", "72300"), ("1/18", "통신비", "집", "66000"), ("1/22", "영화", "문화", "28000"), ("1/27", "운동화", "옷", "89000")];
    let mut d = vec![json!(["날짜", "내용", "갈래", "금액(원)"])];
    d.extend(rows.iter().map(|r| json!([r.0, r.1, r.2, r.3])));
    d.push(json!(["", "합계", "", ""]));
    s.table(json!(d), json!({ "widths": [25, 60, 30, 35] })).rows(7.6).look(GREEN, 12, 4, false).cells([1, 0, 11, 0], json!({}), json!({}), json!({ "align": "center" })).cells([1, 2, 11, 2], json!({}), json!({}), json!({ "align": "center" })).cells([1, 3, 11, 3], json!({}), json!({}), json!({ "align": "right" }));
    for r in (2..11).step_by(2) { s.cells([r, 0, r, 3], json!({ "fill": { "color": "#f4faf7" } }), json!({}), json!({})); }
    s.formula(11, 3, "=SUM(D2:D11)").cells([11, 0, 11, 3], json!({ "fill": { "color": "#bfe6d3" } }), json!({ "bold": true, "size": 11 }), json!({}));
    s.gap(6.0);
    s.p("", json!({ "align": "center" }), json!({}));
    s.run("insert_chart", json!({ "chart": { "kind": "donut", "title": "갈래별 지출", "cats": ["먹을거리", "집", "교통", "문화", "건강", "옷"], "series": [["원", [183700, 280000, 55000, 59000, 12500, 89000]]], "legend": "right" }, "width": 76, "height": 60, "inline": true }));
    s.add("insert_chart", json!({ "chart": { "kind": "stacked", "title": "석 달 비교(만 원)", "cats": ["11월", "12월", "1월"], "series": [["먹을거리", [21, 26, 18]], ["집", [27, 28, 28]], ["그 밖에", [18, 31, 22]]], "legend": "bottom" }, "width": 74, "height": 60, "inline": true }));
    s.h(2, "이달의 다짐", GREEN[0]).bullets("✓", &["외식은 한 달에 두 번까지", "장보기 전에 냉장고 먼저 보기", "남은 돈의 절반은 여행 통장으로"]);
}
pub fn tags(s: &mut S) {
    s.page(json!({ "left": 14, "right": 14, "top": 12, "bottom": 12, "header": 0, "footer": 0 }));
    let v = [("김하늘", "기획팀"), ("이바다", "개발팀"), ("박누리", "디자인팀"), ("최푸름", "홍보팀"), ("정다운", "운영팀"), ("한결", "안전팀"), ("강가람", "무대팀"), ("윤슬", "안내팀")];
    let d: Vec<Value> = v.chunks(2).map(|c| json!(c.iter().map(|p| format!("한빛 봄 축제 2027\n{}\n{}", p.0, p.1)).collect::<Vec<_>>())).collect();
    s.table(json!(d), json!({ "widths": [91, 91], "border": { "all": { "kind": "dash", "width": 0.12, "color": "#9aa3b0" } } })).cells([0, 0, 3, 1], json!({ "height": 64 }), json!({ "font": SANS }), json!({ "align": "center", "line_spacing": 140 }));
    let c = [BLUE, GREEN, RED, GOLD, PURPLE, GRAY, BLUE, GREEN];
    let o = s.e.table_here().unwrap().0;
    for i in 0..8 {
        s.cells([i as u16 / 2, i as u16 % 2, i as u16 / 2, i as u16 % 2], json!({ "fill": { "color": c[i][2] } }), json!({}), json!({}));
        for (k, look) in [(0, json!({ "size": 12, "color": c[i][1], "bold": true })), (1, json!({ "size": 34, "bold": true, "color": c[i][0] })), (2, json!({ "size": 16, "color": GRAY[0] }))] {
            let p = s.e.cell_pos(&o, i);
            s.e.select(p.at(k, 0), p.at(k, usize::MAX));
            s.run("set_char", look);
        }
        let p = s.e.cell_pos(&o, i);
        s.e.caret_to(p);
    }
}
