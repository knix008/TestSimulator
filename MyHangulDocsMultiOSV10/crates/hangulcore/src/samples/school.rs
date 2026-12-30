use super::*;

pub fn exam(s: &mut S) {
    s.page(json!({ "paper": "B4", "left": 15, "right": 15, "top": 12, "bottom": 12, "header": 8, "footer": 8, "columns": { "count": 2, "gap": 10, "line": { "kind": "solid", "width": 0.12, "color": "#000000" } } }));
    s.run("page_setup", json!({ "columns": { "count": 1 } }));
    s.p("2026학년도 2학기 기말시험", json!({ "align": "center", "line_spacing": 120 }), json!({ "font": SANS, "size": 13 }));
    s.p("국 어 영 역", json!({ "align": "center", "line_spacing": 130 }), json!({ "font": SANS, "size": 26, "bold": true }));
    s.table(json!([["2학년", "( )반 ( )번", "이름", "", "점수", ""]]), json!({ "widths": [25, 50, 20, 60, 20, 50] })).rows(9.0).cells([0, 0, 0, 5], json!({}), json!({ "size": 11 }), json!({ "align": "center" }));
    s.brk("columns");
    s.run("page_setup", json!({ "columns": { "count": 2, "gap": 10, "line": { "kind": "solid", "width": 0.12, "color": "#000000" } } }));
    s.ch = json!({ "size": 10.5 });
    s.pa = json!({ "line_spacing": 165 });
    let q = |s: &mut S, n: usize, t: &str, v: [&str; 5]| {
        s.p(&format!("**{n}.** {t}"), json!({ "left": 14, "indent": -14, "before": 9, "keep_next": true }), json!({}));
        for (i, x) in v.iter().enumerate() { s.p(&format!("{} {x}", ['①', '②', '③', '④', '⑤'][i]), json!({ "left": 28, "indent": -14, "keep_lines": true }), json!({})); }
    };
    let text = |s: &mut S, lines: &[&str]| {
        s.table(json!([[lines.join("\n")]]), json!({ "border": { "all": { "kind": "solid", "width": 0.12, "color": "#000000" } } })).cells([0, 0, 0, 0], json!({ "own_pad": true, "pad": [3, 3, 2, 2] }), json!({}), json!({ "line_spacing": 165, "indent": 10, "align": "justify" }));
    };
    s.p("[1~3] 다음 글을 읽고 물음에 답하시오.", json!({ "before": 4 }), json!({ "font": SANS, "bold": true }));
    text(s, &["마을 끝 언덕에는 오래된 우물이 하나 있었다. 사람들은 이제 그 물을 마시지 않았지만, 할머니는 아침마다 두레박을 내려 맑은 물을 길어 올렸다.", "“물은 길어야 맑아진단다. 아무도 찾지 않으면 금세 흐려지지.”", "나는 그 말을 이해하지 못했다. 스무 해가 지나 그 언덕에 다시 섰을 때에야, 우물이 아니라 사람의 마음을 두고 한 말이었음을 ㉠비로소 알았다."]);
    q(s, 1, "이 글의 내용과 일치하는 것은?", ["마을 사람들은 지금도 우물물을 마신다.", "할머니는 아침마다 우물물을 길었다.", "‘나’는 할머니의 말을 바로 이해했다.", "우물은 마을 한가운데에 있다.", "‘나’는 언덕에 한 번도 돌아가지 않았다."]);
    q(s, 2, "‘우물’이 뜻하는 바로 가장 알맞은 것은?", ["마을의 풍요로움", "꾸준히 돌보아야 하는 마음", "돌아갈 수 없는 어린 시절", "세상과 떨어진 외로움", "자연을 이기려는 의지"]);
    q(s, 3, "㉠과 바꾸어 쓸 수 있는 말은?", ["이윽고", "마침내", "도리어", "무릇", "하물며"]);
    s.p("[4~5] 다음 대화를 읽고 물음에 답하시오.", json!({ "before": 14 }), json!({ "font": SANS, "bold": true }));
    text(s, &["**지우**: 이번 발표 자료, 네가 다 만들었다며? 정말 고마워.".replace("**", "").as_str(), "서연: 아니야, 네가 조사를 꼼꼼히 해 준 덕분이지.", "지우: 다음에는 역할을 더 고르게 나누면 어떨까?", "서연: 좋아. 그럼 내가 내일까지 할 일 목록을 만들어 볼게."]);
    q(s, 4, "서연의 말하기 방식으로 알맞은 것은?", ["상대의 잘못을 지적한다.", "공을 상대에게 돌린다.", "화제를 갑자기 바꾼다.", "근거를 들어 반박한다.", "질문으로 대답을 피한다."]);
    q(s, 5, "대화 다음에 이어질 행동으로 알맞은 것은?", ["지우가 발표를 포기한다.", "서연이 할 일 목록을 만든다.", "두 사람이 자료를 버린다.", "지우가 혼자 조사를 다시 한다.", "서연이 다른 모둠으로 옮긴다."]);
    s.p("[6] 다음 시를 읽고 물음에 답하시오.", json!({ "before": 14 }), json!({ "font": SANS, "bold": true }));
    text(s, &["눈 내린 마당에", "새 발자국 하나", "편지처럼 남았다", "읽을 줄 아는 이는", "바람뿐"]);
    q(s, 6, "이 시에 쓰인 표현 방법은?", ["직유법", "반어법", "점층법", "도치법", "대구법"]);
    s.p("**7.** ‘눈’이 소리는 같고 뜻이 다른 낱말로 쓰이도록 짧은 글을 두 개 지으시오. **[서술형, 10점]**", json!({ "left": 14, "indent": -14, "before": 14 }), json!({}));
    for _ in 0..4 { s.p("\t", json!({ "tabs": [{ "at": 300, "kind": "right", "leader": "solid" }], "left": 14, "line_spacing": 200 }), json!({})); }
    s.p("※ 답을 모두 적었는지 확인하시오. 끝.", json!({ "align": "center", "before": 10 }), json!({ "font": SANS, "size": 10 }));
    s.number("bottom_center");
}
pub fn maths(s: &mut S) {
    s.page(json!({ "left": 18, "right": 18, "top": 12, "bottom": 12, "columns": { "count": 2, "gap": 10, "line": { "kind": "solid", "width": 0.12, "color": "#9aa3b0" } } }));
    s.run("page_setup", json!({ "columns": { "count": 1 } }));
    s.p("수학 II  단원 평가 — 미분과 적분", json!({ "align": "center", "border": { "bottom": { "kind": "double", "width": 0.7, "color": PURPLE[0] } }, "pad": [0, 0, 0, 4], "after": 6 }), json!({ "font": SANS, "size": 17, "bold": true, "color": PURPLE[0] }));
    s.p("학년    반    번    이름 ______________", json!({ "align": "right" }), json!({}));
    s.brk("columns");
    s.run("page_setup", json!({ "columns": { "count": 2, "gap": 10, "line": { "kind": "solid", "width": 0.12, "color": "#9aa3b0" } } }));
    s.pa = json!({ "line_spacing": 180 });
    let q = |s: &mut S, n: usize, t: &str, eq: &str| {
        s.p(&format!("**{n}.** {t}"), json!({ "left": 14, "indent": -14, "before": 12, "keep_next": true }), json!({ "accent": PURPLE[1] }));
        if !eq.is_empty() { s.eq(eq, 12.0, json!({ "after": 2 })); }
    };
    let pick = |s: &mut S, v: [&str; 5]| {
        s.p("", json!({ "left": 14 }), json!({}));
        for (i, x) in v.iter().enumerate() { s.add("insert_text", json!({ "text": format!("{} ", ['①', '②', '③', '④', '⑤'][i]) })).add("insert_equation", json!({ "script": x, "size": 10.5 })).add("insert_text", json!({ "text": "   " })); }
    };
    q(s, 1, "다음 극한값을 구하시오.", "lim _{x -> 2} {x^2 -4} over {x-2}");
    pick(s, ["1", "2", "3", "4", "5"]);
    q(s, 2, "함수 f(x)가 다음과 같을 때, f ′(1)의 값은?", "f(x)=x^3 -3x^2 +5x-1");
    pick(s, ["0", "1", "2", "3", "4"]);
    q(s, 3, "다음 정적분의 값을 구하시오.", "int _{0} ^{3} (x^2 -2x+3) dx");
    pick(s, ["6", "9", "12", "15", "18"]);
    q(s, 4, "이차방정식의 두 근을 구하는 식을 완성하시오.", "x= {-b +- sqrt {b^2 -4ac}} over {2a}");
    s.gap(50.0);
    q(s, 5, "행렬 A의 역행렬을 구하시오.", "A= pmatrix {2 & 1 # 5 & 3} , ~~ A^{-1} =");
    s.gap(50.0);
    q(s, 6, "다음 수열의 합을 구하시오.", "sum _{k=1} ^{10} (2k-1) = 1+3+5+ CDOTS +19");
    pick(s, ["90", "95", "100", "105", "110"]);
    q(s, 7, "함수 f(x)가 모든 실수에서 연속일 때, a의 값은?", "f(x)= cases {{x^2 +a} & (x<1) # {3x+2} & (x>=1)}");
    pick(s, ["1", "2", "3", "4", "5"]);
    q(s, 8, "곡선과 직선으로 둘러싸인 넓이를 구하시오.", "S= int _{0} ^{1} LEFT | x- x^2 RIGHT | dx");
    s.gap(60.0);
    s.p("정답  1 ④  2 ③  3 ②  4 풀이 참조  5 풀이 참조  6 ③  7 ④  8 1/6", json!({ "border": { "all": { "kind": "dot", "width": 0.3, "color": PURPLE[1] }, "fill": { "color": PURPLE[2] } }, "pad": [5, 5, 3, 3] }), json!({ "size": 9 }));
}
pub fn lab(s: &mut S) {
    s.page(json!({ "top": 12, "bottom": 10 }));
    s.title("소금물의 농도에 따른 끓는점 변화", GREEN[0]);
    s.p("2학년 3반 12번 정다운  |  2026년 12월 22일  |  과학실 2", json!({ "align": "center", "after": 8 }), json!({ "font": SANS, "color": GRAY[1] }));
    s.pa = json!({ "line_spacing": 150 });
    s.bar("1. 알아보고 싶은 것", GREEN[0]).t("물에 녹인 소금의 양이 많아지면 끓는점이 얼마나 올라가는지 재고, 이론값과 비교한다.");
    s.bar("2. 원리", GREEN[0]).t("묽은 용액의 끓는점 오름은 용액의 몰랄 농도에 비례한다.");
    s.eq("DELTA T_b =i`K_b `m, ~~~ K_b =0.512` rm {℃ CDOT kg/mol}", 12.0, json!({ "after": 4 }));
    s.t("여기서 i는 녹은 뒤 생기는 입자 수이며, 소금은 2이다.").add("insert_note", json!({ "text": "소금(NaCl)은 물에서 나트륨 이온과 염화 이온으로 나뉜다." }));
    s.bar("3. 준비물과 방법", GREEN[0]).numbers("^1.", &["물 200 g을 비커에 넣고 소금을 0, 10, 20, 30 g씩 녹인다.", "가열하면서 온도를 10초마다 잰다.", "온도가 더 오르지 않는 때의 값을 끓는점으로 적는다."]);
    s.p("", json!({ "align": "center", "before": 4 }), json!({}));
    for (k, t, c) in [("roundrect", "소금 녹이기", "#e6f5ee"), ("arrow_right", "", "#2a9d6f"), ("roundrect", "가열하기", "#fbf3e0"), ("arrow_right", "", "#2a9d6f"), ("roundrect", "온도 재기", "#e8f0fb")] {
        let w = if t.is_empty() { 12 } else { 34 };
        let mut v = json!({ "kind": k, "width": w, "height": if t.is_empty() { 8 } else { 13 }, "inline": true, "fill": { "color": c }, "line": { "color": "#2a9d6f", "width": 0.2 } });
        if !t.is_empty() { v["text"] = json!(t) }
        s.end();
        s.run("insert_shape", v);
        if !t.is_empty() { s.run("set_para", json!({ "align": "center" })); }
    }
    s.end();
    s.bar("4. 결과", GREEN[0]);
    s.table(json!([["소금(g)", "농도(mol/kg)", "이론값(℃)", "잰 값(℃)", "차이"], ["0", "0.00", "100.00", "99.8", ""], ["10", "0.86", "100.88", "100.6", ""], ["20", "1.71", "101.75", "101.6", ""], ["30", "2.57", "102.63", "102.3", ""]]), json!({ "widths": [28, 32, 30, 30, 30] })).rows(7.5).look(GREEN, 5, 5, true).cells([1, 1, 4, 4], json!({}), json!({}), json!({ "align": "center" }));
    for r in 1..5 { s.run("select_cells", json!({ "from": [r, 4] })); s.run("table", json!({ "op": "formula", "formula": format!("=D{0}-C{0}", r + 1), "digits": 2 })); }
    s.chart(json!({ "kind": "scatter", "title": "농도와 끓는점", "cats": ["0", "0.86", "1.71", "2.57"], "series": [["이론값", [100.0, 100.88, 101.75, 102.63]], ["잰 값", [99.8, 100.6, 101.6, 102.3]]], "legend": "right" }), 130.0, 38.0);
    s.bar("5. 정리", GREEN[0]).t("소금이 많을수록 끓는점이 올라갔고, 그래프는 거의 곧은 선이 되었다. 잰 값이 이론값보다 조금 낮은 까닭은 그날의 기압이 1기압보다 낮았기 때문으로 보인다.");
}
pub fn syllabus(s: &mut S) {
    s.page(json!({ "top": 12, "bottom": 10 }));
    s.title("강의 계획서", BLUE[0]);
    s.table(json!([["과목", "자료 구조", "학점/시간", "3 / 3"], ["담당", "박누리 교수", "연구실", "공학관 512호"], ["시간", "화 13:00~15:00, 목 13:00~14:00", "강의실", "공학관 201호"], ["교재", "『알기 쉬운 자료 구조』, 한빛출판, 2026", "", ""]]), json!({ "widths": [22, 72, 24, 32] })).merge([3, 1, 3, 3]).rows(8.0);
    for a in [[0, 0, 3, 0], [0, 2, 2, 2]] { s.cells(a, json!({ "fill": { "color": BLUE[2] } }), json!({ "bold": true, "font": SANS }), json!({ "align": "center" })); }
    s.pa = json!({ "line_spacing": 165 });
    s.bar("강의 목표", BLUE[0]).bullets("■", &["배열, 연결 목록, 트리, 그래프의 구조를 설명할 수 있다.", "문제에 맞는 자료 구조를 고르고 그 까닭을 말할 수 있다.", "프로그램의 빠르기를 식으로 나타낼 수 있다."]);
    s.bar("주별 내용", BLUE[0]);
    let w = [("1", "과목 소개, 알고리즘의 빠르기", ""), ("2", "배열과 문자열", "과제 1"), ("3", "연결 목록", ""), ("4", "스택과 큐", "과제 2"), ("5", "되부름(재귀)", ""), ("6", "트리와 이진 탐색 트리", "과제 3"), ("7", "균형 트리", ""), ("8", "중간시험", "시험"), ("9", "힙과 우선순위 큐", ""), ("10", "해시 표", "과제 4"), ("11", "그래프 탐색", ""), ("12", "가장 짧은 길", "과제 5"), ("13", "정렬", ""), ("14", "모둠 발표", "발표"), ("15", "기말시험", "시험")];
    let mut d = vec![json!(["주", "내용", "비고"])];
    d.extend(w.iter().map(|w| json!([w.0, w.1, w.2])));
    s.table(json!(d), json!({ "widths": [15, 105, 30] })).rows(5.6).look(BLUE, 16, 3, true).cells([1, 2, 15, 2], json!({}), json!({}), json!({ "align": "center" }));
    for r in [8, 15] { s.cells([r, 1, r, 2], json!({ "fill": { "color": "#fbeaec" } }), json!({ "bold": true, "color": RED[1] }), json!({})); }
    s.bar("평가", BLUE[0]).chart(json!({ "kind": "pie", "title": "", "cats": ["중간시험 30", "기말시험 35", "과제 25", "출석 10"], "series": [["비율", [30, 35, 25, 10]]], "legend": "right", "labels": true }), 110.0, 32.0);
}
pub fn paper(s: &mut S) {
    s.page(json!({ "left": 18, "right": 18, "top": 14, "bottom": 12 }));
    s.p("동네 숲이 여름 기온에 미치는 영향", json!({ "align": "center", "line_spacing": 130 }), json!({ "font": SANS, "size": 18, "bold": true }));
    s.p("How Small Urban Woods Change Summer Temperature", json!({ "align": "center", "after": 6 }), json!({ "size": 12, "italic": true }));
    s.p("김하늘", json!({ "align": "center" }), json!({ "size": 11 })).add("insert_note", json!({ "text": "한빛대학교 환경학과, sky@example.com" })).add("insert_text", json!({ "text": " · 이바다" })).add("insert_note", json!({ "text": "한빛시 기후연구소" }));
    s.p("**요약** 이 연구는 넓이 1헥타르 이하의 작은 숲 24곳에서 여름철 기온을 재어, 숲의 넓이와 나무가 덮은 비율이 둘레 기온을 얼마나 낮추는지 살펴보았다. 숲 안의 낮 기온은 둘레보다 평균 2.1℃ 낮았고, 나무가 덮은 비율이 10% 늘 때마다 0.34℃씩 더 낮아졌다.", json!({ "left": 24, "right": 24, "line_spacing": 150, "before": 6 }), json!({ "size": 9.5 }));
    s.p("**주제어** 도시 숲, 기온, 나무 덮개, 열섬", json!({ "left": 24, "right": 24, "after": 8 }), json!({ "size": 9.5 }));
    s.brk("columns");
    s.run("page_setup", json!({ "columns": { "count": 2, "kind": 1, "gap": 8 } }));
    s.ch = json!({ "size": 10 });
    s.pa = json!({ "line_spacing": 150, "indent": 10 });
    s.h(1, "1. 머리말", "#000000").t("도시의 여름은 해마다 더워지고 있다. 건물과 도로가 낮 동안 품은 열을 밤에 내놓기 때문이다. 큰 공원이 둘레를 식힌다는 사실은 잘 알려져 있으나, 집 가까이에 있는 작은 숲의 효과는 덜 알려져 있다.").add("insert_note", json!({ "text": "이 글에서 ‘작은 숲’은 넓이 1헥타르 이하이며 나무가 30% 넘게 덮은 땅을 말한다." }));
    s.t("우리는 두 가지를 묻는다. 첫째, 작은 숲도 기온을 낮추는가? 둘째, 넓이와 나무 덮개 가운데 무엇이 더 중요한가?");
    s.h(1, "2. 자료와 방법", "#000000").t("한빛시의 작은 숲 24곳을 골라 2026년 7~8월에 숲 안과 50 m 밖의 기온을 10분마다 쟀다. 기온 차이는 다음 식으로 나타낸다.");
    s.eq("DELTA T= beta _0 + beta _1 A+ beta _2 C+ varepsilon", 10.5, json!({ "indent": 0 }));
    s.p("여기서 A는 넓이, C는 나무가 덮은 비율이다.", json!({ "indent": 0 }), json!({}));
    s.h(1, "3. 결과", "#000000");
    s.table(json!([["나무 덮개", "숲 수", "낮(℃)", "밤(℃)"], ["30~50%", "9", "-1.3", "-0.6"], ["50~70%", "8", "-2.2", "-0.9"], ["70% 이상", "7", "-3.0", "-1.4"]]), json!({})).rows(6.0).cells([0, 0, 3, 3], json!({}), json!({ "size": 9 }), json!({ "align": "center", "indent": 0 }));
    s.run("table", json!({ "op": "style", "open_sides": true, "line": "#000000" }));
    s.run("set_object", json!({ "caption": { "text": "나무 덮개와 기온 차이" } }));
    s.t("표에서 보듯 나무가 많이 덮을수록 기온이 더 낮았다. 넓이의 효과는 뚜렷하지 않았다(p = 0.21).");
    s.p("", json!({ "indent": 0, "align": "center", "before": 4 }), json!({}));
    s.run("insert_chart", json!({ "chart": { "kind": "bar", "title": "", "cats": ["30~50%", "50~70%", "70% 이상"], "series": [["낮", [1.3, 2.2, 3.0]], ["밤", [0.6, 0.9, 1.4]]], "legend": "bottom", "labels": true, "colors": ["#444444", "#a8a8a8"] }, "width": 78, "height": 44, "inline": true }));
    s.run("set_object", json!({ "caption": { "text": "낮과 밤의 기온 낮춤 효과(℃)" } }));
    s.end();
    s.h(1, "4. 논의", "#000000").t("작은 숲도 여름 기온을 낮춘다. 같은 넓이라면 잔디를 넓히기보다 나무를 촘촘히 심는 편이 더 시원하다. 밤에도 효과가 남아 있어 잠 못 이루는 밤을 줄이는 데에 도움이 될 것이다.");
    s.t("다만 이 연구는 한 도시의 두 달 자료만 썼다. 바람과 둘레 건물의 높이를 함께 살피는 연구가 더 필요하다.");
    s.h(1, "5. 맺음말", "#000000").t("집 가까운 작은 숲은 넓지 않아도 도시를 식힌다. 나무 덮개를 50% 넘게 하는 것을 설계 기준으로 제안한다.");
    s.h(1, "참고 문헌", "#000000");
    for t in ["김하늘 (2024). 도시 나무의 그늘 효과. 『환경연구』, 12(3), 45-60.", "이바다·박누리 (2025). 열섬과 건강. 『기후와 사회』, 7(1), 11-29.", "한빛시 (2026). 『공원 녹지 통계』."] { s.p(t, json!({ "left": 14, "indent": -14 }), json!({ "size": 9 })); }
    s.head(false, "환경과 도시  제8권 제2호 (2026. 12.)", "right", json!({})).number("bottom_center");
}
pub fn parents(s: &mut S) {
    s.shape("roundrect", [12.0, 10.0, 186.0, 30.0], json!({ "fill": { "gradient": { "kind": "linear", "angle": 0, "colors": ["#fff0c2", "#ffd8a8"] } } }), json!({}), json!({}));
    s.shape("ellipse", [170.0, 14.0, 22.0, 22.0], json!({ "fill": { "color": "#ff9f45" } }), json!({}), json!({}));
    s.page(json!({ "top": 15, "header": 4 }));
    s.p("한빛초등학교 가정 통신문", json!({ "line_spacing": 120 }), json!({ "font": SANS, "size": 20, "bold": true, "color": "#7a3e00" }));
    s.p("2026-48호  ·  교무실 02-000-0000  ·  2026. 12. 30.", json!({ "after": 34 }), json!({ "font": SANS, "size": 9.5, "color": "#a0683a" }));
    s.p("겨울 방학 안내", json!({ "align": "center", "after": 8 }), json!({ "font": SANS, "size": 18, "bold": true }));
    s.ch = json!({ "size": 11.5 });
    s.pa = json!({ "line_spacing": 180 });
    s.p("학부모님, 안녕하십니까? 한 해 동안 학교를 믿고 도와주셔서 고맙습니다. 우리 아이들이 건강하고 보람찬 겨울을 보낼 수 있도록 다음과 같이 안내해 드립니다.", json!({ "indent": 10 }), json!({}));
    s.table(json!([["방학 기간", "2027. 1. 4.(월) ~ 2. 28.(일)"], ["개학", "2027. 3. 2.(화) 09:00"], ["돌봄 교실", "방학 중 평일 08:30 ~ 17:00 운영"], ["도서관", "매주 화·목 10:00 ~ 15:00 개방"]]), json!({ "widths": [40, 110] })).rows(9.0).cells([0, 0, 3, 0], json!({ "fill": { "color": "#fff0c2" } }), json!({ "bold": true, "font": SANS }), json!({ "align": "center" }));
    s.h(2, "이렇게 지내요", "#a0522d").bullets("★", &["아침 8시에 일어나 스스로 이불을 갭니다.", "하루 30분 책을 읽고 한 줄로 느낌을 적습니다.", "밖에서 놀 때에는 어디에 가는지 꼭 말씀드립니다.", "얼음 위나 공사장에서는 놀지 않습니다."]);
    s.p("즐겁고 안전한 방학 보내세요!", json!({ "align": "center", "before": 10 }), json!({ "font": SANS, "size": 13, "bold": true, "color": "#d1495b" }));
    s.p("✂ - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -", json!({ "align": "center", "before": 8 }), json!({ "color": GRAY[1], "size": 10 }));
    s.p("돌봄 교실 신청서", json!({ "align": "center" }), json!({ "font": SANS, "size": 13, "bold": true }));
    s.table(json!([["학년 반", "", "이름", ""], ["원하는 날", "□월 □화 □수 □목 □금", "보호자", "      (서명)"]]), json!({ "widths": [25, 65, 22, 38] })).rows(10.0);
    for a in [[0, 0, 1, 0], [0, 2, 1, 2]] { s.cells(a, json!({ "fill": { "color": GRAY[2] } }), json!({ "bold": true, "font": SANS, "size": 10 }), json!({ "align": "center" })); }
    s.p("한 빛 초 등 학 교 장", json!({ "align": "center", "before": 10 }), json!({ "font": SANS, "size": 16, "bold": true }));
}
pub fn grades(s: &mut S) {
    s.page(json!({ "landscape": true, "left": 15, "right": 15, "top": 12, "bottom": 10 }));
    s.p("2학년 3반 성적표", json!({ "align": "center", "after": 4, "line_spacing": 110 }), json!({ "font": SANS, "size": 18, "bold": true, "color": BLUE[0] }));
    let names = [("강가람", [92, 88, 95, 90]), ("김하늘", [85, 91, 78, 88]), ("박누리", [78, 84, 90, 95]), ("이바다", [96, 93, 89, 92]), ("정다운", [70, 82, 75, 80]), ("최푸름", [88, 79, 92, 85]), ("한결", [91, 95, 97, 94])];
    let mut d = vec![json!(["번호", "이름", "국어", "영어", "수학", "과학", "합계", "평균"])];
    for (i, (n, v)) in names.iter().enumerate() { d.push(json!([(i + 1).to_string(), n, v[0].to_string(), v[1].to_string(), v[2].to_string(), v[3].to_string(), "", ""])) }
    d.push(json!(["", "과목 평균", "", "", "", "", "", ""]));
    s.table(json!(d), json!({ "widths": [20, 40, 32, 32, 32, 32, 38, 38] })).rows(7.0).look(BLUE, 9, 8, true).cells([1, 1, 8, 7], json!({}), json!({}), json!({ "align": "center" }));
    for r in 1..8 { s.formula(r, 6, &format!("=SUM(C{0}:F{0})", r + 1)); s.run("select_cells", json!({ "from": [r, 7] })); s.run("table", json!({ "op": "formula", "formula": format!("=AVERAGE(C{0}:F{0})", r + 1), "digits": 1 })); }
    for (c, l) in ["C", "D", "E", "F", "G", "H"].iter().enumerate() { s.run("select_cells", json!({ "from": [8, c + 2] })); s.run("table", json!({ "op": "formula", "formula": format!("=AVERAGE({l}2:{l}8)"), "digits": 1 })); }
    s.cells([8, 0, 8, 7], json!({ "fill": { "color": "#cfe0f8" } }), json!({ "bold": true }), json!({})).cells([1, 6, 7, 7], json!({ "fill": { "color": BLUE[2] } }), json!({ "bold": true }), json!({}));
    s.p("합계와 평균은 표의 계산식으로 구했습니다. 점수를 고친 뒤 표 ▸ 다시 계산을 누르면 새로 계산합니다.", json!({ "before": 2, "after": 4 }), json!({ "size": 9, "color": GRAY[1] }));
    s.p("", json!({ "align": "center" }), json!({}));
    s.run("insert_chart", json!({ "chart": { "kind": "bar", "title": "과목별 점수", "cats": names.map(|n| n.0), "series": (0..4).map(|k| json!([(["국어", "영어", "수학", "과학"][k]), names.map(|n| n.1[k])])).collect::<Vec<_>>(), "legend": "bottom" }, "width": 160, "height": 55, "inline": true }));
    s.add("insert_chart", json!({ "chart": { "kind": "radar", "title": "과목 평균", "cats": ["국어", "영어", "수학", "과학"], "series": [["우리 반", [85.7, 87.4, 88, 89.1]], ["학년", [82, 84, 80, 85]]], "legend": "bottom" }, "width": 100, "height": 55, "inline": true }));
}
pub fn timetable(s: &mut S) {
    s.page(json!({ "landscape": true, "left": 15, "right": 15, "top": 8, "bottom": 6, "header": 4, "footer": 4 }));
    s.put("insert_textart", json!({ "text": "우리 반 시간표", "width": 120, "height": 20, "font": SANS, "shape": "INFLATE", "color": "#2f6fd0" }), json!({ "after": 6 }));
    let c = [("국어", "#ffe3e3"), ("수학", "#dfeaff"), ("영어", "#fff1cf"), ("과학", "#dff5e8"), ("사회", "#f0e6ff"), ("체육", "#ffe9d6"), ("음악", "#fde2f1"), ("미술", "#e0f7fa"), ("창체", "#eceff3")];
    let t = [["국어", "수학", "영어", "과학", "사회"], ["수학", "국어", "체육", "영어", "과학"], ["영어", "과학", "국어", "수학", "체육"], ["사회", "영어", "수학", "국어", "음악"], ["체육", "미술", "사회", "음악", "국어"], ["과학", "미술", "창체", "사회", "창체"]];
    let time = ["09:00~09:45", "09:55~10:40", "10:50~11:35", "11:45~12:30", "13:30~14:15", "14:25~15:10"];
    let mut d = vec![json!(["교시", "월", "화", "수", "목", "금"])];
    for (i, r) in t.iter().enumerate() { d.push(json!([format!("{}교시\n{}", i + 1, time[i]), r[0], r[1], r[2], r[3], r[4]])) }
    s.table(json!(d), json!({ "widths": [42, 45, 45, 45, 45, 45], "border": { "all": { "kind": "solid", "width": 0.4, "color": "#ffffff" } } })).cells([0, 0, 6, 5], json!({ "height": 19 }), json!({ "font": SANS, "size": 15, "bold": true }), json!({ "align": "center", "line_spacing": 130 })).look(BLUE, 7, 6, false);
    for r in 0..6 { for k in 0..5 { let f = c.iter().find(|x| x.0 == t[r][k]).unwrap().1; s.cells([r as u16 + 1, k as u16 + 1, r as u16 + 1, k as u16 + 1], json!({ "fill": { "color": f } }), json!({}), json!({})); } }
    s.cells([1, 0, 6, 0], json!({ "fill": { "color": BLUE[2] } }), json!({ "size": 10.5, "bold": false }), json!({}));
    s.p("준비물 — 월: 체육복, 화: 물감과 붓, 목: 리코더", json!({ "align": "center", "before": 2 }), json!({ "font": SANS, "size": 12, "color": BLUE[0] }));
}
pub fn review(s: &mut S) {
    s.page(json!({ "border": { "from": "paper", "gap": [10, 10, 10, 10], "look": { "all": { "kind": "doublewave", "width": 0.5, "color": "#2a9d6f" } } } }));
    s.p("독서 감상문", json!({ "align": "center" }), json!({ "font": SANS, "size": 12, "color": GREEN[1], "spacing": 20 }));
    s.p("길을 잃어야 보이는 것", json!({ "align": "center", "after": 4, "line_spacing": 130 }), json!({ "font": SANS, "size": 22, "bold": true, "color": GREEN[0] }));
    s.p("— 『숲으로 간 지도』를 읽고 —", json!({ "align": "center" }), json!({ "size": 12 }));
    s.p("1학년 5반  강가람", json!({ "align": "right", "after": 10 }), json!({ "size": 11 }));
    s.ch = json!({ "size": 12 });
    s.pa = json!({ "line_spacing": 200, "indent": 12 });
    s.t("지도를 만드는 사람이 길을 잃는다면 어떻게 될까. 이 책은 평생 정확한 지도를 그려 온 주인공 ‘솔’이 지도에 없는 숲에 들어가면서 시작한다. 처음에 솔은 화를 낸다. 그러나 해가 지고 나서야 그는 종이 대신 나무의 이끼와 바람의 냄새를 읽기 시작한다.");
    s.run("caret", json!({ "pos": [0, 4, 0] }));
    s.run("drop_cap", json!({ "lines": 3, "font": SANS }));
    s.t("가장 기억에 남는 장면은 솔이 자신이 그린 지도를 접어 물을 떠 마시는 대목이다. 그토록 아끼던 지도가 그릇이 되는 순간, 나는 책을 잠시 덮고 생각했다. 내가 붙들고 있는 계획표와 점수도 언젠가 다른 쓸모를 찾게 될지 모른다고.");
    s.p("“지도는 길을 알려 주지만, 길은 나를 알려 준다.”", json!({ "align": "center", "indent": 0, "before": 8, "after": 8, "border": { "left": { "kind": "solid", "width": 1.5, "color": GREEN[1] }, "fill": { "color": GREEN[2] } }, "pad": [8, 8, 6, 6] }), json!({ "font": SANS, "size": 13, "color": GREEN[0] }));
    s.t("책을 다 읽고 나서 학교에서 집까지 일부러 모르는 골목으로 걸어 보았다. 늘 다니던 길에서 겨우 두 골목 떨어진 곳에 작은 책방이 있었다. 길을 조금 잃은 덕분이었다.");
    s.t("정답이 있는 길만 찾던 친구들에게 이 책을 권하고 싶다. 길을 잃는 일이 꼭 뒤처지는 일은 아니라고, 이 책은 조용히 말해 준다.");
}
pub fn classpaper(s: &mut S) {
    s.page(json!({ "left": 14, "right": 14, "top": 10, "bottom": 10, "header": 5, "footer": 5, "columns": { "count": 1 } }));
    s.table(json!([["해솔 소식", "2학년 3반 학급 신문\n제7호 · 2026. 12. 30.\n펴낸이: 해솔반 모두"]]), json!({ "widths": [122, 60] }));
    s.cells([0, 0, 0, 0], json!({ "fill": { "gradient": { "kind": "linear", "angle": 0, "colors": ["#7a5bd0", "#e0457b"] } }, "height": 22 }), json!({ "font": SANS, "size": 30, "bold": true, "color": "#ffffff" }), json!({ "align": "center" }));
    s.cells([0, 1, 0, 1], json!({ "fill": { "color": PURPLE[2] } }), json!({ "font": SANS, "size": 10 }), json!({ "align": "center", "line_spacing": 150 }));
    s.brk("columns");
    s.run("page_setup", json!({ "columns": { "count": 3, "kind": 1, "gap": 6, "line": { "kind": "dot", "width": 0.12, "color": "#7a5bd0" } } }));
    s.ch = json!({ "size": 10 });
    s.pa = json!({ "line_spacing": 160, "indent": 8 });
    let h = |s: &mut S, t: &str, c: &str| { s.p(t, json!({ "indent": 0, "before": 8, "after": 3, "line_spacing": 125, "align": "left", "keep_next": true }), json!({ "font": SANS, "size": 14, "bold": true, "color": c })); };
    h(s, "합창 대회 은상!", RED[1]);
    s.t("12월 18일 열린 교내 합창 대회에서 우리 반이 은상을 받았다. 한 달 동안 점심시간마다 모여 연습한 결과다. 지휘를 맡은 한결은 “틀려도 서로 웃어 준 덕분”이라고 말했다.");
    s.t("심사를 맡은 선생님은 “소리보다 눈빛이 먼저 하나가 된 반”이라고 칭찬했다.");
    h(s, "이달의 책", PURPLE[1]);
    s.table(json!([["순위", "책"], ["1", "숲으로 간 지도"], ["2", "우주 정거장의 고양이"], ["3", "한 숟갈의 과학"]]), json!({ "widths": [14, 41] })).rows(6.5).look(PURPLE, 4, 2, true).cells([1, 1, 3, 1], json!({}), json!({ "size": 9.5 }), json!({ "indent": 0 }));
    h(s, "설문: 쉬는 시간에 무엇을 할까?", GREEN[1]);
    s.chart(json!({ "kind": "pie", "title": "", "cats": ["이야기", "운동", "책", "잠"], "series": [["명", [12, 8, 4, 5]]], "legend": "bottom", "labels": true }), 54.0, 50.0);
    s.t("응답한 29명 가운데 12명이 ‘친구와 이야기’를 골랐다. ‘잠’도 5명이나 되었다.");
    h(s, "급식실 뒷이야기", GOLD[1]);
    s.t("우리가 가장 좋아하는 떡볶이는 아침 7시부터 준비한다. 조리사 선생님은 “남기지 않고 먹는 모습이 제일 큰 힘”이라고 하셨다. 하루에 만드는 밥은 쌀 60kg, 국은 큰 솥 네 개다.");
    s.t("가장 많이 남는 반찬은 시금치라고 한다. 다음 달부터 우리 반은 ‘한 젓가락 더’ 운동을 하기로 했다.");
    h(s, "친구 인터뷰", BLUE[1]);
    s.p("**기자** 요즘 빠져 있는 것은?", json!({ "indent": 0 }), json!({ "accent": BLUE[1] })).p("**다운** 별 사진 찍기요. 겨울 하늘이 제일 맑아요.", json!({ "indent": 0 }), json!({ "accent": RED[1] }));
    s.p("**기자** 새해 소망은?", json!({ "indent": 0 }), json!({ "accent": BLUE[1] })).p("**다운** 은하수를 직접 보고 싶어요!", json!({ "indent": 0 }), json!({ "accent": RED[1] }));
    h(s, "낱말 놀이", GREEN[1]);
    s.table(json!([["해", "", "솔", ""], ["", "반", "", "지"], ["바", "", "람", ""], ["", "다", "", "도"]]), json!({ "widths": [13, 13, 13, 13] })).rows(11.0).cells([0, 0, 3, 3], json!({}), json!({ "font": SANS, "size": 13 }), json!({ "align": "center", "indent": 0 }));
    for (r, c) in [(0, 1), (0, 3), (1, 0), (1, 2), (2, 1), (2, 3), (3, 0), (3, 2)] { s.cells([r, c, r, c], json!({ "fill": { "color": GREEN[2] } }), json!({}), json!({})); }
    s.t("빈칸을 채워 낱말을 만들어 보세요. 정답은 다음 호에!");
    h(s, "새해 달력", RED[1]);
    s.bullets("•", &["1/4 방학 시작", "1/15 도서관 독서 모임", "3/2 개학, 새 학년"]);
}
