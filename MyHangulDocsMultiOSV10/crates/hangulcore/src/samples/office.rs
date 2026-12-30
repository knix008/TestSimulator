use super::*;

pub fn letter(s: &mut S) {
    s.page(json!({ "left": 20, "right": 20, "top": 15, "bottom": 10, "header": 10, "footer": 10 }));
    s.p("한빛시청", json!({ "align": "center", "after": 14 }), json!({ "font": SANS, "size": 24, "bold": true, "spacing": 10 }));
    s.ch = json!({ "size": 12 });
    s.pa = json!({ "line_spacing": 170, "tabs": [{ "at": 50, "kind": "left" }] });
    s.t("수신\t수신자 참조").t("(경유)").t("제목\t**2027년 지역 문화 행사 지원 사업 안내**");
    s.p("", json!({ "border": { "bottom": { "kind": "solid", "width": 0.4, "color": "#000000" } }, "line_spacing": 60, "after": 8 }), json!({}));
    s.p("1. 귀 기관의 무궁한 발전을 기원합니다.", json!({ "left": 12, "indent": -12 }), json!({}));
    s.p("2. 우리 시에서는 시민의 문화 활동을 넓히기 위하여 「2027년 지역 문화 행사 지원 사업」을 다음과 같이 추진하오니, 관심 있는 기관과 단체에서 많이 신청할 수 있도록 널리 알려 주시기 바랍니다.", json!({ "left": 12, "indent": -12 }), json!({}));
    for t in ["가. 사 업 명: 2027년 지역 문화 행사 지원 사업", "나. 신청 기간: 2027. 1. 11.(월) ~ 1. 29.(금) 18:00까지", "다. 지원 규모: 총 20개 단체, 단체별 최대 500만 원", "라. 신청 방법: 전자우편 또는 방문 접수", "마. 문 의 처: 문화예술과(☎ 02-000-0000)"] { s.p(t, json!({ "left": 36, "indent": -14 }), json!({})); }
    s.gap(6.0);
    s.table(json!([["구분", "지원 내용", "지원 금액", "선정 수"], ["공연", "음악·연극·무용 공연", "500만 원 이내", "8개"], ["전시", "미술·사진·공예 전시", "300만 원 이내", "6개"], ["체험", "시민 참여 체험 행사", "200만 원 이내", "6개"]]), json!({ "widths": [25, 65, 45, 35] })).rows(8.0).look(GRAY, 4, 4, true);
    s.cells([1, 1, 3, 3], json!({}), json!({ "size": 11 }), json!({ "align": "center" }));
    s.gap(6.0);
    s.t("붙임  1. 지원 사업 공고문 1부.").p("2. 신청서 서식 1부.  끝.", json!({ "left": 37 }), json!({}));
    s.gap(20.0);
    s.p("한 빛 시 장", json!({ "align": "center" }), json!({ "font": SANS, "size": 20, "bold": true, "spacing": 5 }));
    s.gap(16.0);
    s.pa = json!({ "line_spacing": 150 });
    s.ch = json!({ "size": 10 });
    s.p("수신자  각 구청장, 문화 재단 이사장, 예술 단체 대표", json!({ "border": { "bottom": { "kind": "solid", "width": 0.4, "color": "#000000" } }, "pad": [0, 0, 0, 3] }), json!({}));
    s.t("담당 김하늘        문화예술팀장 이바다        문화예술과장 전결 12/30 박누리");
    s.t("시행  문화예술과-1234 (2026. 12. 30.)        접수");
    s.t("우 00000  한빛시 중앙로 1        / https://example.com");
    s.t("전화 02-000-0000   전송 02-000-0001   / culture@example.com   / 공개");
}
pub fn release(s: &mut S) {
    s.page(json!({ "left": 22, "right": 22, "top": 15, "bottom": 15 }));
    s.table(json!([["보 도 자 료", ""], ["배포 일시", "2026. 12. 30.(수) 09:00"], ["보도 일시", "배포 즉시 보도하여 주시기 바랍니다."], ["담당 부서", "홍보팀 최푸름 팀장 (02-000-0000)"]]), json!({ "widths": [40, 126] })).merge([0, 0, 0, 1]).rows(8.5);
    s.cells([0, 0, 0, 0], json!({ "fill": { "gradient": { "kind": "linear", "angle": 90, "colors": ["#1f3864", "#2f6fd0"] } }, "height": 18 }), json!({ "font": SANS, "size": 24, "bold": true, "color": "#ffffff" }), json!({ "align": "center" }));
    s.cells([1, 0, 3, 0], json!({ "fill": { "color": BLUE[2] } }), json!({ "font": SANS, "bold": true }), json!({ "align": "center" }));
    s.gap(8.0);
    s.p("동네 도서관, 밤 10시까지 문 엽니다", json!({ "align": "center", "line_spacing": 130 }), json!({ "font": SANS, "size": 20, "bold": true, "color": BLUE[0] }));
    s.p("― 새해부터 12개 도서관에서 야간 개방, 주말 어린이 교실도 두 배로 ―", json!({ "align": "center", "after": 10 }), json!({ "font": SANS, "size": 12, "color": BLUE[1] }));
    s.ch = json!({ "size": 11.5 });
    s.pa = json!({ "line_spacing": 180, "indent": 10, "after": 5 });
    s.t("한빛시는 2027년 1월 4일부터 시립 도서관 12곳의 문 닫는 시간을 오후 6시에서 **오후 10시**로 늦춘다고 밝혔다. 퇴근 뒤나 방과 후에도 도서관을 편하게 이용하고 싶다는 시민 의견을 받아들인 것이다.");
    s.t("지난 석 달 동안 세 곳에서 시범 운영한 결과, 저녁 시간 이용자는 하루 평균 214명으로 예상보다 1.7배 많았다. 만족도 조사에서도 응답자의 92%가 “계속 이용하겠다”고 답했다.");
    s.chart(json!({ "kind": "bar", "title": "시범 운영 저녁 이용자 수(하루 평균)", "cats": ["9월", "10월", "11월"], "series": [["중앙 도서관", [120, 168, 214]], ["강변 도서관", [86, 131, 175]]], "legend": "bottom", "labels": true }), 130.0, 62.0);
    s.t("주말에 여는 어린이 독서 교실도 24개에서 48개로 늘어난다. 신청은 도서관 누리집에서 매달 1일부터 받는다.");
    s.t("이솔 도서관정책과장은 “책을 빌리는 곳을 넘어 이웃이 만나는 거실 같은 도서관을 만들겠다”고 말했다.");
    s.p("# # #", json!({ "align": "center", "indent": 0 }), json!({}));
}
pub fn plan(s: &mut S) {
    s.page(json!({ "left": 25, "right": 25 }));
    s.shape("rect", [0.0, 0.0, 210.0, 118.0], json!({ "fill": { "gradient": { "kind": "linear", "angle": 135, "colors": ["#1f3864", "#2f6fd0", "#58b0f0"] } } }), json!({}), json!({}));
    s.shape("ellipse", [140.0, -30.0, 110.0, 110.0], json!({ "fill": { "color": "#ffffff", "alpha": 85 } }), json!({}), json!({}));
    s.shape("ellipse", [165.0, 60.0, 60.0, 60.0], json!({ "fill": { "color": "#ffffff", "alpha": 88 } }), json!({}), json!({}));
    s.gap(40.0);
    s.p("2027", json!({ "line_spacing": 110 }), json!({ "font": SANS, "size": 40, "bold": true, "color": "#ffffff" }));
    s.p("동네 빵집 온라인 주문 서비스", json!({ "line_spacing": 130 }), json!({ "font": SANS, "size": 22, "bold": true, "color": "#ffffff" }));
    s.p("사업 계획서", json!({}), json!({ "font": SANS, "size": 16, "color": "#dbe9ff" }));
    s.gap(150.0);
    s.p("**작성**  새벽빵 협동조합", json!({ "align": "right" }), json!({ "size": 12 }));
    s.p("**날짜**  2026년 12월 30일", json!({ "align": "right" }), json!({ "size": 12 }));
    s.brk("page");
    s.p("차 례", json!({ "align": "center", "after": 10 }), json!({ "font": SANS, "size": 18, "bold": true, "color": BLUE[0] }));
    let toc = s.e.doc.sections[0].paras.len();
    s.t("").brk("page");
    s.pa = json!({ "line_spacing": 170, "after": 3 });
    s.ch = json!({ "size": 11 });
    s.bar("1. 사업 개요", BLUE[0]).t("동네 빵집 30곳이 함께 쓰는 주문 앱을 만들어, 손님은 줄 서지 않고 갓 구운 빵을 받고 빵집은 버리는 빵을 줄이는 것이 목표입니다.");
    s.table(json!([["항목", "내용"], ["사업 이름", "새벽빵 주문 서비스"], ["기간", "2027년 1월 ~ 12월 (12개월)"], ["예산", "1억 8천만 원"], ["대상", "한빛시 동네 빵집 30곳과 손님 2만 명"]]), json!({ "widths": [40, 120] })).rows(8.0).look(BLUE, 5, 2, true);
    s.bar("2. 시장 분석", BLUE[0]).t("한빛시의 빵 시장은 해마다 6%씩 자라고 있으며, 온라인 주문이 차지하는 비율은 아직 12%에 그칩니다.");
    s.chart(json!({ "kind": "line", "title": "온라인 주문 비율 전망(%)", "cats": ["2023", "2024", "2025", "2026", "2027", "2028"], "series": [["전체 음식", [22, 27, 31, 36, 40, 44]], ["빵", [4, 6, 9, 12, 18, 25]]], "legend": "bottom" }), 140.0, 48.0);
    s.h(2, "2.1 강점과 기회", BLUE[1]).bullets("•", &["매일 새벽에 굽는 빵이라는 **분명한 차이**", "이미 단골이 있는 빵집 30곳이 함께 시작", "버려지는 빵을 저녁에 싸게 파는 ‘마감 할인’"]);
    s.bar("3. 추진 일정", BLUE[0]);
    s.table(json!([["단계", "1분기", "2분기", "3분기", "4분기"], ["앱 개발", "", "", "", ""], ["시범 운영", "", "", "", ""], ["정식 운영", "", "", "", ""], ["평가", "", "", "", ""]]), json!({ "widths": [36, 31, 31, 31, 31] })).rows(8.0).look(BLUE, 5, 5, true);
    for (r, a, b) in [(1, 1, 2), (2, 2, 2), (3, 3, 4), (4, 4, 4)] { s.cells([r, a, r, b], json!({ "fill": { "color": "#8db8f0" } }), json!({}), json!({})); }
    s.bar("4. 예산", BLUE[0]);
    s.table(json!([["항목", "금액(만 원)", "비율(%)"], ["개발비", "9000", ""], ["홍보비", "4500", ""], ["운영비", "3600", ""], ["예비비", "900", ""], ["합계", "", ""]]), json!({ "widths": [60, 50, 50] })).rows(7.5).look(BLUE, 6, 3, true);
    s.cells([1, 1, 5, 2], json!({}), json!({}), json!({ "align": "right" }));
    s.formula(5, 1, "=SUM(B2:B5)");
    for r in 1..6 { s.formula(r, 2, &format!("=B{}/18000*100", r + 1)); }
    s.cells([5, 0, 5, 2], json!({ "fill": { "color": "#cfe0f8" } }), json!({ "bold": true }), json!({}));
    s.bar("5. 기대 효과", BLUE[0]).numbers("^1)", &["참여 빵집의 매출이 1년에 평균 20% 늘어납니다.", "버리는 빵이 하루 40kg에서 15kg으로 줄어듭니다.", "배달과 앱 운영으로 일자리 12개가 생깁니다."]);
    s.e.caret_to(Pos::new(0, &[], toc, 0));
    s.run("insert_toc", json!({ "depth": 3 }));
    s.head(false, "동네 빵집 온라인 주문 서비스 사업 계획서", "right", json!({})).number("bottom_center");
    s.page(json!({ "hide_first": { "header": true, "number": true } }));
}
pub fn minutes(s: &mut S) {
    s.title("회 의 록", GREEN[0]);
    s.table(json!([["회의 이름", "봄 축제 준비 2차 회의", "회의 번호", "2026-14"], ["날짜", "2026. 12. 28.(월) 14:00~15:30", "장소", "3층 대회의실"], ["참석", "김하늘, 이바다, 박누리, 최푸름, 정다운 (5명)", "", ""], ["불참", "한결 (출장)", "", ""]]), json!({ "widths": [25, 70, 25, 30] })).merge([2, 1, 2, 3]).merge([3, 1, 3, 3]).rows(8.0);
    for a in [[0, 0, 3, 0], [0, 2, 1, 2]] { s.cells(a, json!({ "fill": { "color": GREEN[2] } }), json!({ "bold": true, "font": SANS }), json!({ "align": "center" })); }
    s.pa = json!({ "line_spacing": 165 });
    s.bar("안건", GREEN[0]).numbers("^1.", &["축제 날짜와 장소 확정", "무대 공연 팀 섭외 현황", "안전 계획과 자원봉사자 모집"]);
    s.bar("논의 내용", GREEN[0]);
    s.h(2, "안건 1. 날짜와 장소", GREEN[1]).bullets("◦", &["4월 17일(토)~18일(일) 이틀로 정하고, 비가 오면 시민회관에서 연다.", "강변 공원은 전기 용량이 부족해 발전기 두 대를 빌리기로 했다."]);
    s.h(2, "안건 2. 공연 팀", GREEN[1]).bullets("◦", &["12팀 가운데 9팀이 확정되었고, 3팀은 1월 8일까지 답을 받는다.", "어린이 합창단은 낮 공연으로 옮긴다."]);
    s.h(2, "안건 3. 안전", GREEN[1]).bullets("◦", &["들어오는 사람 수를 세어 3천 명이 넘으면 입장을 잠시 멈춘다.", "자원봉사자 60명을 1월 말까지 모은다."]);
    s.bar("결정 사항과 할 일", GREEN[0]);
    s.table(json!([["할 일", "맡은 사람", "기한", "상태"], ["강변 공원 사용 신청", "이바다", "1월 5일", "진행"], ["공연 팀 3곳 답 받기", "박누리", "1월 8일", "진행"], ["발전기 대여 견적", "최푸름", "1월 12일", "예정"], ["자원봉사 모집 글", "정다운", "1월 15일", "완료"]]), json!({ "widths": [70, 30, 30, 20] })).rows(7.5).look(GREEN, 5, 4, false);
    s.cells([1, 1, 4, 3], json!({}), json!({}), json!({ "align": "center" }));
    s.cells([4, 3, 4, 3], json!({ "fill": { "color": "#bfe6d3" } }), json!({ "bold": true }), json!({}));
    s.p("다음 회의: **2027년 1월 11일(월) 14:00**, 3층 대회의실", json!({ "before": 8 }), json!({}));
}
pub fn weekly(s: &mut S) {
    s.page(json!({ "landscape": true, "left": 15, "right": 15, "top": 12, "bottom": 12 }));
    s.p("주간 업무 보고", json!({ "align": "left", "line_spacing": 120 }), json!({ "font": SANS, "size": 22, "bold": true, "color": BLUE[0] }));
    s.p("개발 1팀 · 2026년 12월 5주 (12. 28. ~ 12. 31.)", json!({ "after": 6 }), json!({ "font": SANS, "size": 11, "color": GRAY[1] }));
    s.table(json!([["구분", "지난주 한 일", "이번 주 할 일", "진행률", "비고"], ["문서 편집기", "· 표 나누기와 합치기 완성\n· 인쇄 미리 보기 오류 12건 수정", "· 수식 편집기 연결\n· 사용 설명서 첫 원고", "85", "검토 중"], ["모바일 앱", "· 로그인 화면 새로 만들기", "· 알림 기능 시험\n· 앱 등록 준비", "60", ""], ["서버", "· 저장 속도 30% 개선", "· 백업 자동화", "70", "장비 1대 추가 필요"], ["고객 지원", "· 문의 48건 처리", "· 자주 묻는 질문 정리", "90", ""]]), json!({ "widths": [32, 85, 85, 25, 40] })).look(BLUE, 5, 5, true);
    s.cells([1, 0, 4, 4], json!({ "height": 13, "valign": "center" }), json!({}), json!({ "line_spacing": 145 }));
    s.cells([1, 3, 4, 4], json!({}), json!({}), json!({ "align": "center" }));
    s.p("", json!({ "line_spacing": 100 }), json!({ "size": 6 }));
    s.p("", json!({}), json!({}));
    s.run("insert_chart", json!({ "chart": { "kind": "hbar", "title": "진행률(%)", "cats": ["문서 편집기", "모바일 앱", "서버", "고객 지원"], "series": [["진행률", [85, 60, 70, 90]]], "legend": "none", "labels": true }, "width": 128, "height": 48, "inline": true }));
    s.add("insert_chart", json!({ "chart": { "kind": "donut", "title": "이번 주 시간 배분", "cats": ["개발", "시험", "회의", "지원"], "series": [["시간", [22, 9, 5, 4]]], "legend": "right", "labels": true }, "width": 128, "height": 48, "inline": true }));
    s.p("**요청 사항**  서버 저장 장치 한 대를 1월 둘째 주까지 갖추어 주시기 바랍니다.", json!({ "before": 8, "border": { "all": { "kind": "solid", "width": 0.3, "color": BLUE[1] }, "fill": { "color": BLUE[2] } }, "pad": [6, 6, 4, 4] }), json!({}));
}
pub fn trip(s: &mut S) {
    s.title("출장 보고서", GOLD[0]);
    s.table(json!([["출장자", "이바다 책임", "소속", "기획팀"], ["기간", "2026. 12. 14. ~ 12. 16. (2박 3일)", "출장지", "부산"], ["목적", "해양 도시 축제 운영 사례 조사", "", ""]]), json!({ "widths": [24, 66, 24, 36] })).merge([2, 1, 2, 3]).rows(8.0);
    for a in [[0, 0, 2, 0], [0, 2, 1, 2]] { s.cells(a, json!({ "fill": { "color": GOLD[2] } }), json!({ "bold": true, "font": SANS }), json!({ "align": "center" })); }
    s.pa = json!({ "line_spacing": 165 });
    s.bar("날짜별 활동", GOLD[0]);
    s.table(json!([["날짜", "시간", "한 일", "만난 사람"], ["12/14\n(월)", "10:00\n14:00", "축제 조직 위원회 방문\n행사장 둘러보기", "운영팀장"], ["12/15\n(화)", "09:30\n15:00", "교통 통제 방법 면담\n자원봉사 교육 참관", "교통 담당\n교육 담당"], ["12/16\n(수)", "10:00", "상인회 간담회", "상인회장"]]), json!({ "widths": [22, 22, 72, 34] })).look(GOLD, 4, 4, true);
    s.cells([1, 1, 3, 1], json!({}), json!({}), json!({ "align": "center" }));
    s.cells([1, 0, 3, 3], json!({ "height": 13 }), json!({}), json!({ "line_spacing": 140 }));
    s.bar("알게 된 점", GOLD[0]).numbers("^1.", &["행사장 입구를 넷으로 나누니 기다리는 시간이 **절반**으로 줄었다.", "지역 상인이 직접 먹거리 구역을 맡아 불만이 거의 없었다.", "쓰레기 분리 봉사자 20명이 있으면 정리가 두 시간 안에 끝난다."]);
    s.bar("쓴 돈", GOLD[0]);
    s.table(json!([["항목", "금액(원)", "비고"], ["교통비", "119600", "고속열차 왕복"], ["숙박비", "180000", "2박"], ["식비", "75000", "3일"], ["합계", "", ""]]), json!({ "widths": [50, 50, 50] })).rows(7.5).look(GOLD, 5, 3, true);
    s.cells([1, 1, 4, 1], json!({}), json!({}), json!({ "align": "right" }));
    s.formula(4, 1, "=SUM(B2:B4)").cells([4, 0, 4, 2], json!({ "fill": { "color": "#f3dfb0" } }), json!({ "bold": true }), json!({}));
    s.bar("제안", GOLD[0]).t("우리 시의 봄 축제에서도 입구를 셋 이상 만들고, 상인회와 함께 먹거리 구역을 운영하기를 제안합니다.");
}
pub fn quote(s: &mut S) {
    s.p("견 적 서", json!({ "align": "center", "after": 8 }), json!({ "font": SANS, "size": 26, "bold": true, "underline": "bottom", "underline_kind": "double" }));
    s.table(json!([["견적 번호", "Q-2026-1230", "등록 번호", "000-00-00000"], ["날짜", "2026년 12월 30일", "상호", "푸른사무 주식회사"], ["받는 곳", "한빛중학교 귀중", "대표", "최푸름  (인)"], ["유효 기간", "견적일부터 30일", "주소", "한빛시 중앙로 12"]]), json!({ "widths": [22, 53, 22, 53] })).rows(8.5);
    for a in [[0, 0, 3, 0], [0, 2, 3, 2]] { s.cells(a, json!({ "fill": { "color": GRAY[2] } }), json!({ "bold": true, "font": SANS }), json!({ "align": "center" })); }
    s.p("아래와 같이 견적합니다.", json!({ "before": 8, "after": 4 }), json!({ "size": 11 }));
    s.table(json!([["번호", "품목", "규격", "수량", "단가", "금액"], ["1", "학생용 책상", "600×450", "30", "68000", ""], ["2", "학생용 의자", "표준형", "30", "42000", ""], ["3", "전자 칠판", "75인치", "1", "2350000", ""], ["4", "사물함", "5단", "6", "185000", ""], ["5", "설치비", "", "1", "300000", ""], ["", "공급가", "", "", "", ""], ["", "부가세(10%)", "", "", "", ""], ["", "합계", "", "", "", ""]]), json!({ "widths": [13, 45, 25, 17, 24, 26] })).rows(8.0).look(GRAY, 9, 6, false);
    s.cells([1, 0, 5, 0], json!({}), json!({}), json!({ "align": "center" })).cells([1, 2, 5, 3], json!({}), json!({}), json!({ "align": "center" })).cells([1, 4, 8, 5], json!({}), json!({}), json!({ "align": "right" }));
    for r in 1..6 { s.formula(r, 5, &format!("=D{0}*E{0}", r + 1)); }
    s.formula(6, 5, "=SUM(F2:F6)").formula(7, 5, "=F7*0.1").formula(8, 5, "=F7+F8");
    s.cells([8, 0, 8, 5], json!({ "fill": { "color": "#dfe3e9" } }), json!({ "bold": true, "size": 11 }), json!({}));
    s.h(2, "거래 조건", GRAY[0]).numbers("^1.", &["납기: 주문을 확인한 날부터 14일 안", "돈 내는 방법: 납품 뒤 30일 안에 계좌 이체", "보증: 설치한 날부터 2년 동안 무상 수리"]);
}
pub fn delivery(s: &mut S) {
    s.page(json!({ "left": 12, "right": 12, "top": 10, "bottom": 10, "header": 5, "footer": 5 }));
    for (who, c) in [("공급자 보관용", RED), ("공급받는 자 보관용", BLUE)] {
        s.p(&format!("거 래 명 세 서  **({who})**"), json!({ "align": "center", "after": 3 }), json!({ "font": SANS, "size": 16, "color": c[1] }));
        let line = json!({ "all": { "kind": "solid", "width": 0.2, "color": c[1] } });
        s.table(json!([["공급자", "등록 번호", "000-00-00000", "공급받는 자", "등록 번호", "111-11-11111"], ["", "상호", "푸른사무", "", "상호", "한빛중학교"], ["", "주소", "한빛시 중앙로 12", "", "주소", "한빛시 학교길 3"]]), json!({ "widths": [10, 23, 60, 10, 23, 60], "border": line })).merge([0, 0, 2, 0]).merge([0, 3, 2, 3]).rows(7.0);
        for a in [[0, 0, 2, 0], [0, 3, 2, 3], [0, 1, 2, 1], [0, 4, 2, 4]] { s.cells(a, json!({ "fill": { "color": c[2] } }), json!({ "size": 9, "color": c[1], "font": SANS }), json!({ "align": "center" })); }
        s.table(json!([["월일", "품목", "규격", "수량", "단가", "공급가", "세액"], ["12/30", "학생용 책상", "600×450", "30", "68000", "", ""], ["12/30", "학생용 의자", "표준형", "30", "42000", "", ""], ["12/30", "사물함", "5단", "6", "185000", "", ""], ["", "", "", "", "", "", ""], ["", "", "", "", "", "", ""], ["", "합계", "", "", "", "", ""]]), json!({ "widths": [16, 50, 26, 16, 26, 28, 24], "border": { "all": { "kind": "solid", "width": 0.2, "color": c[1] } } })).rows(7.0);
        s.cells([0, 0, 0, 6], json!({ "fill": { "color": c[2] } }), json!({ "size": 9, "color": c[1], "font": SANS }), json!({ "align": "center" }));
        s.cells([1, 3, 6, 6], json!({}), json!({}), json!({ "align": "right" })).cells([1, 0, 6, 2], json!({}), json!({}), json!({ "align": "center" }));
        for r in 1..4 { s.formula(r, 5, &format!("=D{0}*E{0}", r + 1)).formula(r, 6, &format!("=F{0}*0.1", r + 1)); }
        s.formula(6, 5, "=SUM(F2:F4)").formula(6, 6, "=SUM(G2:G4)");
        s.cells([6, 0, 6, 6], json!({ "fill": { "color": c[2] } }), json!({ "bold": true }), json!({}));
        s.p("인수자:                      (인)", json!({ "align": "right", "before": 2 }), json!({ "color": c[1] }));
        if who.starts_with("공급자") { s.p("- - - - - - - - - - - - - - - - - - - - - - - -  자르는 선  - - - - - - - - - - - - - - - - - - - - - - - -", json!({ "align": "center", "before": 6, "after": 6 }), json!({ "size": 9, "color": "#8a94a3" })); }
    }
}
pub fn contract(s: &mut S) {
    s.page(json!({ "left": 25, "right": 25, "top": 15, "bottom": 12 }));
    s.title("표준 근로 계약서", "#000000");
    s.ch = json!({ "size": 11 });
    s.pa = json!({ "line_spacing": 150, "after": 1 });
    s.t("______________(이하 “사업주”)과 ______________(이하 “근로자”)은 다음과 같이 근로 계약을 맺고 이를 성실히 지킬 것을 약속한다.");
    for (t, v) in [
        ("제1조 (계약 기간)", &["2027년 1월 4일부터 2027년 12월 31일까지로 한다."][..]),
        ("제2조 (일하는 곳과 하는 일)", &["일하는 곳: 한빛시 중앙로 12, 푸른사무 본사", "하는 일: 사무 가구 디자인과 상담"]),
        ("제3조 (일하는 시간)", &["09시 00분부터 18시 00분까지 (쉬는 시간 12시 00분 ~ 13시 00분)", "일하는 날은 월요일부터 금요일까지로 하고, 주휴일은 일요일로 한다."]),
        ("제4조 (임금)", &["월급: 금 삼백만 원정 (₩3,000,000)", "임금은 매월 25일에 근로자의 통장으로 넣는다. 그날이 쉬는 날이면 전날에 준다.", "연장·야간·휴일 근로에는 통상 임금의 100분의 50을 더하여 준다."]),
        ("제5조 (연차 유급 휴가)", &["연차 유급 휴가는 근로기준법에서 정하는 바에 따라 준다."]),
        ("제6조 (사회 보험)", &["고용 보험, 산재 보험, 국민연금, 건강 보험에 모두 가입한다."]),
        ("제7조 (계약서 주고받기)", &["사업주는 계약을 맺는 즉시 이 계약서를 복사하여 근로자에게 준다."]),
    ] {
        s.styled(2, t, json!({ "head": "none", "left": 0, "indent": 0, "before": 5, "keep_next": true }), json!({ "font": SANS, "size": 11.5, "bold": true }));
        if v.len() == 1 { s.p(v[0], json!({ "left": 12 }), json!({})); } else { for (i, x) in v.iter().enumerate() { s.p(&format!("{} {x}", ["①", "②", "③"][i]), json!({ "left": 26, "indent": -14 }), json!({})); } }
    }
    s.p("2026년 12월 30일", json!({ "align": "center", "before": 8, "after": 5 }), json!({ "size": 12 }));
    s.table(json!([["사업주", "근로자"], ["사업체 이름:\n주소:\n대표자:                    (서명)", "이름:\n주소:\n연락처:                    (서명)"]]), json!({ "widths": [80, 80] })).look(GRAY, 2, 2, false);
    s.cells([1, 0, 1, 1], json!({ "height": 22 }), json!({}), json!({ "line_spacing": 160, "align": "left" }));
    s.number("bottom_center");
}
pub fn brochure(s: &mut S) {
    s.page(json!({ "landscape": true, "left": 18, "right": 18, "top": 12, "bottom": 10, "header": 5, "footer": 5, "columns": { "count": 2, "gap": 14 } }));
    s.shape("rect", [0.0, 0.0, 148.5, 210.0], json!({ "fill": { "gradient": { "kind": "linear", "angle": 60, "colors": ["#0f3d3e", "#2a9d6f"] } } }), json!({}), json!({}));
    s.shape("ellipse", [20.0, 105.0, 90.0, 90.0], json!({ "fill": { "color": "#ffffff", "alpha": 88 } }), json!({}), json!({}));
    s.shape("ellipse", [38.0, 123.0, 54.0, 54.0], json!({ "fill": { "gradient": { "kind": "radial", "cx": 35, "cy": 35, "colors": ["#fff3c4", "#f4a825"] } } }), json!({}), json!({}));
    s.gap(16.0);
    s.p("하루의 빛을 담는 조명", json!({ "line_spacing": 130 }), json!({ "font": SANS, "size": 13, "color": "#cfeee0" }));
    s.p("햇살등", json!({ "line_spacing": 120 }), json!({ "font": SANS, "size": 44, "bold": true, "color": "#ffffff" }));
    s.p("아침에는 맑게, 저녁에는 따뜻하게.\n시간을 따라 스스로 색을 바꾸는 스탠드입니다.", json!({ "line_spacing": 170, "before": 8 }), json!({ "font": SANS, "size": 12, "color": "#ffffff" }));
    s.brk("column");
    s.h(1, "눈이 편한 까닭", GREEN[0]).t("깜박임이 없는 빛과 넓은 갓으로 책 전체를 고르게 비춥니다. 밝기는 책상 위 밝기에 맞추어 저절로 달라집니다.");
    s.bullets("✓", &["색온도 2,700~6,500K", "밝기 100단계, 자동 조절", "한 해 전기료 약 1,900원"]);
    s.table(json!([["모델", "소형", "대형"], ["높이", "38 cm", "52 cm"], ["밝기", "600 lm", "1,100 lm"], ["소비 전력", "8 W", "14 W"], ["값", "49,000원", "79,000원"]]), json!({ "widths": [35, 40, 40] })).rows(8.0).look(GREEN, 5, 3, true).cells([1, 1, 4, 2], json!({}), json!({}), json!({ "align": "center" }));
    s.chart(json!({ "kind": "area", "title": "하루 동안의 색온도(K)", "cats": ["6시", "9시", "12시", "15시", "18시", "21시"], "series": [["색온도", [3200, 5200, 6500, 5600, 3600, 2700]]], "legend": "none", "colors": ["#f4a825"] }), 115.0, 50.0);
    s.p("**푸른빛 주식회사**  ·  02-000-0000  ·  https://example.com", json!({ "align": "center", "before": 4 }), json!({ "font": SANS, "size": 9.5, "color": GREEN[0] }));
}
