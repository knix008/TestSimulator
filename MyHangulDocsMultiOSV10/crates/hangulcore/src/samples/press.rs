use super::*;

pub fn newspaper(s: &mut S) {
    s.page(json!({ "paper": "B4", "left": 14, "right": 14, "top": 12, "bottom": 12, "header": 4, "footer": 4 }));
    s.table(json!([["2026년 12월 30일 수요일", "한빛일보", "제1204호 · 값 1,000원"]]), json!({ "widths": [62, 105, 62], "border": { "all": { "kind": "none" } } })).cells([0, 0, 0, 2], json!({ "height": 24, "border": { "bottom": { "kind": "thinthick", "width": 1.5, "color": "#000000" } } }), json!({ "font": SANS, "size": 10 }), json!({ "align": "center" })).cells([0, 1, 0, 1], json!({}), json!({ "font": "함초롬바탕", "size": 40, "bold": true, "spacing": 10 }), json!({}));
    s.p("새해 첫날, 강변 열차가 달린다", json!({ "align": "center", "line_spacing": 120, "before": 6 }), json!({ "font": SANS, "size": 30, "bold": true }));
    s.p("38년 멈춘 옛 철길 12km 다시 잇고 하루 16번 운행 … 역마다 책방과 찻집", json!({ "align": "center", "after": 8 }), json!({ "font": SANS, "size": 15, "color": GRAY[0] }));
    s.brk("columns");
    s.run("page_setup", json!({ "columns": { "count": 4, "kind": 1, "gap": 6, "line": { "kind": "solid", "width": 0.12, "color": "#9aa3b0" } } }));
    s.ch = json!({ "size": 10.5 });
    s.pa = json!({ "line_spacing": 175, "indent": 10 });
    let h = |s: &mut S, t: &str, size: f64| { s.p(t, json!({ "indent": 0, "before": 12, "after": 4, "line_spacing": 125, "align": "left", "keep_next": true }), json!({ "font": SANS, "size": size, "bold": true })); };
    s.put("insert_shape", json!({ "kind": "rect", "width": 52, "height": 46, "inline": true, "line": null, "fill": { "gradient": { "kind": "linear", "angle": 0, "colors": ["#4a7fb5", "#f6c28b", "#3a5a40"] } }, "caption": { "text": "해 질 녘 강변 철길(그림)" } }), json!({}));
    s.t("서른여덟 해 동안 멈추어 있던 강변 철길이 새해 첫날 다시 열린다. 한빛시는 30일 “옛 강변선 12km 구간의 공사를 모두 마쳤으며, 1월 1일 오전 7시 30분 첫차가 출발한다”고 밝혔다.");
    s.t("열차는 두 량으로 모두 120명이 탈 수 있고, 하루 16번 오간다. 시속 40km로 천천히 달려 창밖의 강을 넉넉히 볼 수 있다. 끝에서 끝까지 걸리는 시간은 35분이다.");
    s.t("다섯 개의 역에는 저마다 다른 이야기를 담았다. 물레방아역에는 작은 책방이, 갈대역에는 마을 할머니들이 꾸리는 찻집이 문을 연다. 옛 역무원이 쓰던 깃발과 차표도 볼 수 있다.");
    s.t("첫날에는 모두 공짜로 탈 수 있다. 시 관계자는 “빠른 길은 이미 많다. 느리게 가는 길 하나쯤은 도시의 숨구멍이 될 것”이라고 말했다.");
    s.t("다만 주차할 곳이 넉넉하지 않아 버스를 타는 것이 좋다. 시는 주말마다 역과 도심을 잇는 버스를 20분마다 보내기로 했다.");
    h(s, "겨울 배추값, 한 달 새 18% 내려", 17.0);
    s.t("날씨가 좋아 거두어들인 양이 늘면서 배추값이 크게 내렸다. 29일 한빛 도매시장에서 배추 한 포기는 평균 2,870원에 팔려 한 달 전보다 18% 쌌다.");
    s.chart(json!({ "kind": "line", "title": "배추 한 포기 값(원)", "cats": ["8월", "9월", "10월", "11월", "12월"], "series": [["값", [5200, 6100, 4300, 3500, 2870]]], "legend": "none", "labels": true, "colors": ["#2a9d6f"] }), 52.0, 48.0);
    s.t("농민들은 걱정이 크다. 김장철이 끝나 찾는 사람이 줄어드는 데다 1월에도 나올 물량이 많기 때문이다. 농협은 학교 급식과 김치 공장에 더 많이 보내는 방안을 찾고 있다.");
    h(s, "“점자책 만들며 세상을 다시 읽습니다”", 17.0);
    s.t("한빛 점자 도서관의 봉사자 이든 씨(67)는 17년 동안 책 412권을 점자로 옮겼다. 한 권을 옮기는 데에 짧게는 2주, 길게는 석 달이 걸린다.");
    s.t("“처음에는 도와준다고 생각했어요. 그런데 한 글자씩 옮기다 보니 제가 책을 제대로 읽게 되더군요.”");
    s.t("요즘에는 컴퓨터가 많은 일을 대신하지만, 그림과 표를 말로 풀어 쓰는 일은 여전히 사람의 몫이다. 도서관은 새해에 봉사자 30명을 더 모은다.");
    h(s, "날씨", 15.0);
    s.table(json!([["", "오늘", "내일", "모레"], ["하늘", "맑음", "구름", "눈"], ["아침", "-6°", "-4°", "-2°"], ["낮", "3°", "4°", "1°"]]), json!({ "widths": [11, 13, 13, 13] })).rows(6.5).look(GRAY, 4, 4, true).cells([0, 0, 3, 3], json!({}), json!({ "size": 9 }), json!({ "align": "center", "indent": 0 }));
    h(s, "[사설] 느린 길의 값어치", 15.0);
    s.t("효율만 따지면 강변 열차는 이상한 물건이다. 버스보다 느리고, 큰돈을 벌지도 못한다. 그러나 도시는 빨리 지나가는 사람보다 천천히 머무는 사람 덕분에 살아난다.");
    s.t("중요한 것은 개통 다음 날부터다. 역마다 들어선 가게가 석 달 뒤에도 불을 켜고 있을지, 평일에도 탈 사람이 있을지 꼼꼼히 살펴야 한다. 느린 길일수록 오래 돌보아야 한다.");
    h(s, "알림", 13.0);
    s.bullets("•", &["새해맞이 타종: 31일 밤 11시 시민 광장", "1월 1일 쓰레기 거두지 않음", "시립 미술관 ‘겨울 빛’ 전시 1월 5일부터"]);
}
pub fn book(s: &mut S) {
    s.page(json!({ "paper": "B5", "left": 25, "right": 22, "top": 18, "bottom": 15, "header": 10, "footer": 10, "binding": 1 }));
    s.gap(90.0);
    s.p("바람이 지나간 자리", json!({ "align": "center", "line_spacing": 130 }), json!({ "size": 26, "bold": true }));
    s.p("이바다 산문", json!({ "align": "center", "before": 14 }), json!({ "size": 13 }));
    s.gap(230.0);
    s.p("한빛출판", json!({ "align": "center" }), json!({ "font": SANS, "size": 12, "spacing": 10 }));
    s.add("insert_misc", json!({ "what": "page_hide", "header": true, "footer": true, "master": true, "number": true }));
    s.brk("page");
    s.p("차례", json!({ "after": 16 }), json!({ "font": SANS, "size": 18, "bold": true }));
    let toc = s.e.doc.sections[0].paras.len();
    s.t("");
    let text = [
        ("첫째 마당  봄, 문을 열다", vec![("골목의 시계", vec!["우리 동네에는 시계가 하나 있다. 정확히 말하면 시계 구실을 하는 할아버지가 계신다. 아침 여섯 시 반이면 골목 끝에서 비질 소리가 난다. 그 소리에 맞추어 빵집이 불을 켜고, 고양이가 담을 넘고, 나는 물을 끓인다.", "어느 봄날 비질 소리가 들리지 않았다. 빵집 불은 그대로 켜졌지만 골목은 한 시간쯤 늦게 깨어난 듯했다. 알고 보니 할아버지가 손주를 보러 가신 것이었다. 사흘 뒤 다시 들린 비질 소리가 어찌나 반갑던지, 나는 창문을 열고 인사를 드렸다.", "“시계가 멈추면 사람들이 알아채지. 그런데 시계가 가는 동안에는 아무도 안 봐.” 할아버지는 그렇게 말하며 웃으셨다."]), ("씨앗 봉투", vec!["서랍을 정리하다가 이름 없는 씨앗 봉투를 찾았다. 언제 받은 것인지, 무슨 씨앗인지 적혀 있지 않았다. 버리려다가 화분에 심었다.", "두 주가 지나도 아무 일이 없었다. 잊을 즈음 떡잎 두 장이 올라왔고, 한 달 뒤에는 그것이 봉숭아라는 것을 알았다. 이름을 모른 채 기다린 시간이 꽃보다 오래 기억에 남는다."])]),
        ("둘째 마당  여름, 소리를 듣다", vec![("비 오는 날의 버스", vec!["비 오는 날 버스를 타면 모두가 조금씩 다정해진다. 젖은 우산을 접어 옆 사람에게 닿지 않게 하고, 자리에 앉은 이는 서 있는 이의 가방을 받아 준다.", "그날 내 옆에 선 아이는 유리창에 김을 불어 작은 집을 그렸다. 창문을 네 개 그리고, 굴뚝에서 연기가 나게 했다. 다음 정류장에서 아이가 내린 뒤에도 집은 한참 남아 있었다. 나는 그 집에 내려야 할 곳을 지나칠 때까지 살았다."]), ("매미의 계산", vec!["매미는 땅속에서 일곱 해를 지내고 두 주를 운다고 한다. 밑지는 장사라고 말하는 사람도 있다. 그러나 매미에게 땅속의 일곱 해가 기다림이었는지 삶이었는지, 우리는 물어본 적이 없다."])]),
        ("셋째 마당  가을, 편지를 쓰다", vec![("부치지 않은 편지", vec!["책갈피에서 부치지 않은 편지가 나왔다. 받는 이의 이름만 있고 주소가 없었다. 그 무렵 나는 하고 싶은 말이 있으면 우선 적어 놓고 나중에 생각했다. 나중은 대개 오지 않았다.", "이제는 짧게라도 바로 보낸다. ‘잘 지내지?’ 네 글자를 보내는 데에는 삼 초면 된다. 삼 초를 아끼느라 몇 해를 잃은 적이 있다."])]),
    ];
    for (part, v) in text {
        s.brk("page");
        s.styled(2, part, json!({ "head": "none", "left": 0, "indent": 0, "before": 60, "after": 30, "line_spacing": 130, "align": "left" }), json!({ "font": SANS, "size": 18, "bold": true, "color": GREEN[0] }));
        for (t, l) in v {
            s.styled(3, t, json!({ "head": "none", "left": 0, "indent": 0, "before": 18, "after": 8, "keep_next": true }), json!({ "font": SANS, "size": 13, "bold": true }));
            for x in l { s.p(x, json!({ "line_spacing": 190, "indent": 11 }), json!({ "size": 11 })); }
        }
    }
    s.e.caret_to(Pos::new(0, &[], toc, 0));
    s.run("insert_toc", json!({ "depth": 3 }));
    s.head_on(false, 1, "바람이 지나간 자리", "left", json!({})).head_on(false, 2, "이바다 산문", "right", json!({})).number("bottom_outside");
    s.run("insert_master", json!({ "apply": "both" }));
    s.run("insert_shape", json!({ "kind": "rect", "width": 2, "height": 40, "x": 0, "y": 40, "wrap": "behind", "hrel": "paper", "vrel": "paper", "line": null, "fill": { "color": "#2a9d6f" } }));
    s.e.sel.objs.clear();
    s.end();
}
pub fn poems(s: &mut S) {
    s.page(json!({ "paper": "A5", "left": 24, "right": 20, "top": 22, "bottom": 14, "header": 6, "footer": 8 }));
    s.gap(60.0);
    s.p("눈 온 뒤에", json!({ "align": "center" }), json!({ "size": 24, "bold": true, "color": BLUE[0] })).p("짧은 시 여섯 편", json!({ "align": "center", "before": 8 }), json!({ "size": 11, "color": GRAY[1] }));
    s.put("insert_shape", json!({ "kind": "star8", "width": 12, "height": 12, "inline": true, "line": null, "fill": { "color": "#a9c7ee" } }), json!({ "before": 24 }));
    s.add("insert_misc", json!({ "what": "page_hide", "number": true }));
    for (t, v) in [
        ("첫눈", vec!["밤새 하늘이", "말을 아꼈다", "", "아침에 보니", "온 마당에", "하지 못한 말이", "하얗게 쌓여 있다"]),
        ("귤", vec!["껍질을 벗기니", "작은 달 열 개가", "서로 기대어 있다", "", "하나를 떼어", "너에게 준다", "", "너도 나처럼", "조금 덜 외로워지라고"]),
        ("우체통", vec!["입이 큰데도", "소문을 낸 적이 없다", "", "비가 와도", "남의 사연부터", "품에 안는다"]),
        ("그림자", vec!["해가 낮을수록", "길어지는 사람", "", "작아졌다고", "슬퍼하지 마라", "", "한낮이라는 뜻이다"]),
        ("겨울나무", vec!["다 내려놓고도", "넘어지지 않는 법을", "", "나무는", "뿌리로 가르친다"]),
        ("봄이 오는 소리", vec!["얼음 밑에서", "물이 먼저", "발뒤꿈치를 든다", "", "아직 자는 이들이", "깰까 봐"]),
    ] {
        s.brk("page");
        s.styled(2, t, json!({ "head": "none", "left": 0, "indent": 0, "after": 20, "before": 10, "align": "left" }), json!({ "font": SANS, "size": 16, "bold": true, "color": BLUE[0] }));
        for l in v { s.p(l, json!({ "line_spacing": 200, "left": 8 }), json!({ "size": 12 })); }
    }
    s.number("bottom_center");
}
pub fn poster(s: &mut S) {
    s.page(json!({ "left": 15, "right": 15, "top": 10, "bottom": 5, "header": 0, "footer": 0 }));
    s.shape("rect", [0.0, 0.0, 210.0, 297.0], json!({ "fill": { "gradient": { "kind": "linear", "angle": 0, "colors": ["#1b1464", "#7a3fa0", "#f2709c", "#ffb88c"] } } }), json!({}), json!({}));
    for (x, y, d) in [(20.0, 30.0, 2.0), (60.0, 18.0, 1.5), (150.0, 26.0, 2.2), (182.0, 50.0, 1.6), (36.0, 70.0, 1.4), (120.0, 14.0, 1.2), (96.0, 40.0, 1.6), (170.0, 90.0, 1.3)] { s.shape("star4", [x, y, d * 2.0, d * 2.0], json!({ "fill": { "color": "#fff6d5" } }), json!({}), json!({})); }
    s.shape("ellipse", [24.0, 92.0, 30.0, 30.0], json!({ "fill": { "color": "#fff3c4" } }), json!({}), json!({}));
    for (x, y, w, h, c) in [(-20.0, 205.0, 120.0, 130.0, "#4a2c6d"), (70.0, 220.0, 110.0, 120.0, "#3a2358"), (130.0, 200.0, 110.0, 140.0, "#2c1a47")] { s.shape("ellipse", [x, y, w, h], json!({ "fill": { "color": c } }), json!({}), json!({})); }
    s.gap(46.0);
    s.put("insert_textart", json!({ "text": "별빛 음악회", "width": 160, "height": 46, "font": SANS, "shape": "ARCH_UP", "color": "#ffffff" }), json!({}));
    s.pa = json!({ "align": "center" });
    s.p("언덕 위에서 듣는 여름밤의 노래", json!({ "before": 6, "after": 20 }), json!({ "font": SANS, "size": 18, "color": "#fff3c4" }));
    s.p("8. 14.", json!({ "line_spacing": 110 }), json!({ "font": SANS, "size": 64, "bold": true, "color": "#ffffff" }));
    s.p("토요일 저녁 7시 30분", json!({}), json!({ "font": SANS, "size": 22, "color": "#ffffff" }));
    s.p("별마루 언덕 야외 무대", json!({ "after": 20 }), json!({ "font": SANS, "size": 20, "color": "#ffffff" }));
    s.table(json!([["1부", "2부", "3부"], ["현악 사중주", "마을 합창단", "별 보기"]]), json!({ "width": 178, "border": { "all": { "kind": "solid", "width": 0.3, "color": "#ffffff" } } })).cells([0, 0, 1, 2], json!({ "height": 11 }), json!({ "font": SANS, "size": 14, "color": "#ffffff" }), json!({ "align": "center" })).cells([0, 0, 0, 2], json!({}), json!({ "bold": true, "color": "#fff3c4" }), json!({}));
    s.gap(110.0);
    s.p("누구나 무료 · 돗자리와 겉옷을 챙겨 오세요", json!({}), json!({ "font": SANS, "size": 15, "bold": true, "color": "#ffffff" })).p("비가 오면 시민회관에서 열립니다  |  문의 02-000-0000  |  한빛시 문화재단", json!({ "before": 6 }), json!({ "font": SANS, "size": 11, "color": "#ffe9d6" }));
}
pub fn leaflet(s: &mut S) {
    s.page(json!({ "landscape": true, "left": 10, "right": 10, "top": 10, "bottom": 8, "header": 0, "footer": 0, "columns": { "count": 3, "gap": 16 } }));
    s.shape("rect", [0.0, 0.0, 99.0, 210.0], json!({ "fill": { "color": GREEN[2] } }), json!({}), json!({}));
    s.shape("rect", [198.0, 0.0, 99.0, 210.0], json!({ "fill": { "gradient": { "kind": "linear", "angle": 0, "colors": ["#2a9d6f", "#1c4a38"] } } }), json!({}), json!({}));
    s.pa = json!({ "line_spacing": 170 });
    s.h(1, "찾아오시는 길", GREEN[0]);
    s.put("insert_shape", json!({ "kind": "roundrect", "width": 78, "height": 52, "inline": true, "line": { "color": GREEN[1], "width": 0.3 }, "fill": { "color": "#ffffff" }, "text": "한빛역 3번 나가는 곳\n↓ 200 m\n숲 도서관\n↓ 5분\n해솔 수목원" }), json!({}));
    s.bullets("•", &["버스 12, 34번 ‘수목원 앞’", "차는 정문 주차장(200대)", "자전거 거치대 있음"]);
    s.h(2, "여는 시간", GREEN[1]);
    s.table(json!([["3~10월", "09:00~18:00"], ["11~2월", "10:00~17:00"], ["쉬는 날", "매주 월요일"]]), json!({ "widths": [28, 50], "border": { "all": { "kind": "solid", "width": 0.3, "color": "#ffffff" } } })).rows(8.0).cells([0, 0, 2, 0], json!({ "fill": { "color": GREEN[1] } }), json!({ "color": "#ffffff", "bold": true, "font": SANS }), json!({ "align": "center" })).cells([0, 1, 2, 1], json!({ "fill": { "color": "#ffffff" } }), json!({}), json!({ "align": "center" }));
    s.brk("column");
    s.h(1, "철마다 다른 숲", GREEN[0]);
    s.table(json!([["봄", "벚꽃 길, 튤립 언덕"], ["여름", "물가 쉼터, 반딧불이"], ["가을", "단풍 고개, 억새밭"], ["겨울", "온실 정원, 눈꽃 길"]]), json!({ "widths": [18, 63], "border": { "all": { "kind": "solid", "width": 0.5, "color": "#ffffff" } } })).cells([0, 0, 3, 1], json!({ "height": 15 }), json!({ "font": SANS }), json!({}));
    for (i, c) in ["#f7a8c0", "#58b0f0", "#ee8b4d", "#9aa8c4"].iter().enumerate() { let r = i as u16; s.cells([r, 0, r, 0], json!({ "fill": { "color": c } }), json!({ "bold": true, "size": 14, "color": "#ffffff" }), json!({ "align": "center" })).cells([r, 1, r, 1], json!({ "fill": { "color": GRAY[2] } }), json!({ "size": 11 }), json!({})); }
    s.h(2, "함께 지켜요", GREEN[1]).bullets("✓", &["꽃과 열매는 눈으로만", "쓰레기는 되가져가기", "반려동물은 줄을 매고"]);
    s.h(2, "입장료", GREEN[1]).t("어른 3,000원 · 청소년 2,000원 · 어린이 1,000원").p("(한빛시민은 절반)", json!({}), json!({ "size": 9, "color": GRAY[1] }));
    s.brk("column");
    s.gap(90.0);
    s.pa = json!({ "align": "center" });
    s.p("해솔", json!({ "line_spacing": 120 }), json!({ "font": SANS, "size": 46, "bold": true, "color": "#ffffff" })).p("수목원", json!({ "line_spacing": 120 }), json!({ "font": SANS, "size": 32, "color": "#ffffff" }));
    s.p("천천히 걷는 하루", json!({ "before": 14 }), json!({ "size": 14, "color": "#d6f2e4" }));
    s.gap(130.0);
    s.p("한빛시 숲길 100 · 02-000-0000", json!({}), json!({ "font": SANS, "size": 10, "color": "#d6f2e4" }));
}
pub fn equations(s: &mut S) {
    s.page(json!({ "top": 10, "bottom": 8, "header": 8, "footer": 8 }));
    s.title("수식 모음", PURPLE[0]);
    s.p("수식은 글자로 된 식을 넣어 만듭니다. 오른쪽 칸이 그 식입니다. 수식을 두 번 누르면 편집 창이 열립니다.", json!({ "align": "center", "after": 6 }), json!({ "color": GRAY[1] }));
    let groups: [(&str, &[(&str, &str)]); 4] = [
        ("기본", &[("근의 공식", "x= {-b +- sqrt {b^2 -4ac}} over {2a}"), ("피타고라스", "a^2 +b^2 =c^2"), ("거듭제곱근", "root {n} of {a^m} =a^{m over n}"), ("조합", "{}_n C_r = {n!} over {r!(n-r)!}")]),
        ("미적분", &[("미분의 뜻", "f'(x)= lim _{h -> 0} {f(x+h)-f(x)} over h"), ("정적분", "int _{a} ^{b} f(x)dx=F(b)-F(a)"), ("가우스 적분", "int _{- INF} ^{INF} e^{-x^2} dx= sqrt {pi}"), ("편미분", "{partial ^2 u} over {partial t^2} =c^2 {partial ^2 u} over {partial x^2}")]),
        ("합과 행렬", &[("등비급수", "sum _{k=0} ^{INF} r^k = 1 over {1-r}"), ("행렬", "A= pmatrix {a & b # c & d}"), ("행렬식", "dmatrix {a & b # c & d} =ad-bc"), ("나누어 정하기", "|x|= cases {x & (x>=0) # -x & (x<0)}")]),
        ("물리·화학", &[("오일러 공식", "e^{i pi} +1=0"), ("맥스웰", "vec {nabla} TIMES vec {E} =- {partial vec {B}} over {partial t}"), ("질량과 에너지", "E=mc^2"), ("평균과 표준 편차", "sigma = sqrt {{sum (x_i - bar {x} )^2} over N}")]),
    ];
    for (g, v) in groups {
        s.h(2, g, PURPLE[1]);
        let d: Vec<Value> = v.iter().map(|q| json!([q.0, "", q.1])).collect();
        s.table(json!(d), json!({ "widths": [32, 58, 60], "border": { "all": { "kind": "solid", "width": 0.12, "color": "#c9bfe8" } } })).cells([0, 0, 3, 2], json!({ "height": 10 }), json!({}), json!({})).cells([0, 0, 3, 0], json!({ "fill": { "color": PURPLE[2] } }), json!({ "font": SANS, "bold": true, "size": 9.5 }), json!({ "align": "center" })).cells([0, 1, 3, 1], json!({}), json!({}), json!({ "align": "center" })).cells([0, 2, 3, 2], json!({}), json!({ "size": 8.5, "color": GRAY[1] }), json!({ "align": "left" }));
        let o = s.e.table_here().unwrap().0;
        for (i, q) in v.iter().enumerate() {
            let p = s.e.cell_pos(&o, i * 3 + 1);
            s.e.caret_to(p);
            s.run("insert_equation", json!({ "script": q.1, "size": 11 }));
        }
    }
}
pub fn charts(s: &mut S) {
    s.page(json!({ "top": 10, "bottom": 8, "header": 8, "footer": 8 }));
    s.title("차트 모음", BLUE[0]);
    s.p("한 가지 자료도 차트에 따라 다르게 보입니다. 차트를 고르면 오른쪽 속성 패널에서 값과 모양을 바꿀 수 있습니다.", json!({ "align": "center", "after": 6 }), json!({ "color": GRAY[1] }));
    let cats = json!(["1분기", "2분기", "3분기", "4분기"]);
    let ser = json!([["서울", [42, 55, 61, 78]], ["부산", [28, 34, 45, 52]], ["제주", [15, 26, 38, 24]]]);
    for v in [[("bar", "세로 막대"), ("stacked", "쌓은 막대")], [("hbar", "가로 막대"), ("line", "꺾은선")], [("area", "영역"), ("radar", "방사형")], [("pie", "원"), ("donut", "도넛")], [("scatter", "흩어뜨림"), ("line", "이동 평균")]] {
        s.p("", json!({ "align": "center", "after": 3, "line_spacing": 100 }), json!({}));
        for (k, t) in v {
            let c = match (k, t) {
                ("pie" | "donut", _) => json!({ "kind": k, "title": t, "cats": cats, "series": [["서울", [42, 55, 61, 78]]], "legend": "right", "labels": true }),
                ("scatter", _) => json!({ "kind": k, "title": t, "cats": ["1", "2", "3", "4", "5", "6"], "series": [["가", [2, 3.5, 3.1, 5.2, 6.4, 6.1]], ["나", [5.5, 4.2, 4.6, 3.0, 2.4, 1.8]]], "legend": "bottom" }),
                (_, "이동 평균") => json!({ "kind": k, "title": t, "cats": ["1", "2", "3", "4", "5", "6", "7", "8"], "series": [["날마다", [12, 18, 9, 22, 17, 25, 21, 30]], ["사흘 평균", [12, 15, 13, 16.3, 16, 21.3, 21, 25.3]]], "legend": "bottom", "colors": ["#b8c4d6", "#d1495b"] }),
                _ => json!({ "kind": k, "title": t, "cats": cats, "series": ser, "legend": "bottom" }),
            };
            s.end();
            s.run("insert_chart", json!({ "chart": c, "width": 74, "height": 43, "inline": true }));
        }
        s.end();
    }
}
pub fn shapes(s: &mut S) {
    s.page(json!({ "left": 18, "right": 18, "top": 12, "bottom": 10 }));
    s.put("insert_textart", json!({ "text": "도형과 글맵시", "width": 130, "height": 24, "font": SANS, "shape": "WAVE1", "color": "#7a5bd0" }), json!({ "after": 4 }));
    s.h(2, "글맵시", PURPLE[0]);
    let art = [("둥글게", "ARCH_UP", "#d1495b"), ("부풀려", "INFLATE", "#2f6fd0"), ("물결", "WAVE2", "#2a9d6f"), ("기울여", "PARALLELOGRAM", "#c98a1b"), ("점점 작게", "REDUCE_RIGHT", "#7a5bd0"), ("리본", "BOW_TIE", "#e0457b")];
    for r in art.chunks(3) {
        s.p("", json!({ "align": "center", "line_spacing": 120 }), json!({}));
        for a in r { s.end(); s.run("insert_textart", json!({ "text": a.0, "width": 50, "height": 17, "font": SANS, "shape": a.1, "color": a.2 })); s.add("insert_text", json!({ "text": "  " })); }
    }
    s.h(2, "도형", PURPLE[0]);
    let all = ["rect", "roundrect", "ellipse", "triangle", "diamond", "pentagon", "hexagon", "octagon", "star4", "star5", "star8", "burst", "heart", "cloud", "cross", "arrow_right", "arrow_both", "chevron", "homeplate", "callout", "parallelogram", "trapezoid", "pie", "capsule"];
    for (i, r) in all.chunks(8).enumerate() {
        s.p("", json!({ "align": "center", "line_spacing": 130 }), json!({}));
        for (k, a) in r.iter().enumerate() {
            let c = ["#3b6cf0", "#ee6c4d", "#2a9d8f", "#f4a825", "#8a5cf6", "#e0457b", "#4cb5e8", "#7bb342"][(k + i * 3) % 8];
            s.end();
            s.run("insert_shape", json!({ "kind": a, "width": 17, "height": 15, "inline": true, "fill": { "color": c }, "line": { "color": "#ffffff", "width": 0.2 }, "shadow": { "color": "#b9c1cc", "x": 0.7, "y": 0.7 } }));
            s.add("insert_text", json!({ "text": " " }));
        }
    }
    s.h(2, "흐름도", PURPLE[0]);
    let y = 172.0;
    let b = |s: &mut S, k: &str, x: f64, dy: f64, t: &str, c: &str| { s.shape(k, [x, y + dy, 36.0, 15.0], json!({ "text": t, "fill": { "color": c }, "line": { "color": "#5b6472", "width": 0.3 }, "wrap": "front" }), json!({ "font": SANS, "size": 10.5 }), json!({ "align": "center" })); };
    b(s, "capsule", 20.0, 0.0, "시작", "#dff5e8");
    b(s, "parallelogram", 68.0, 0.0, "자료 넣기", "#e8f0fb");
    b(s, "rect", 116.0, 0.0, "계산하기", "#fff1cf");
    s.shape("diamond", [112.0, y + 26.0, 44.0, 24.0], json!({ "text": "맞는가?", "fill": { "color": "#fbeaec" }, "line": { "color": "#5b6472", "width": 0.3 }, "wrap": "front" }), json!({ "font": SANS, "size": 10.5 }), json!({ "align": "center" }));
    b(s, "rect", 60.0, 30.5, "보고서 쓰기", "#f0ebfb");
    b(s, "capsule", 14.0, 30.5, "끝", "#ffe3e3");
    for (x0, y0, x1, y1) in [(56.0, 7.5, 68.0, 7.5), (104.0, 7.5, 116.0, 7.5), (134.0, 15.0, 134.0, 26.0), (112.0, 38.0, 96.0, 38.0), (60.0, 38.0, 50.0, 38.0)] {
        let (x, w, l, h) = (f64::min(x0, x1), f64::abs(x1 - x0), f64::min(y0, y1), f64::abs(y1 - y0));
        s.run("insert_shape", json!({ "kind": "arrow", "page": 0, "x": x, "y": y + l, "points": [[x0 - x, y0 - l], [x1 - x, y1 - l]], "width": w.max(0.1), "height": h.max(0.1), "wrap": "front", "line": { "color": "#5b6472", "width": 0.4, "end": 1 } }));
        s.e.sel.objs.clear();
        s.end();
    }
    s.gap(150.0);
    s.h(2, "채우기", PURPLE[0]);
    s.p("", json!({ "align": "center" }), json!({}));
    for f in [json!({ "gradient": { "kind": "linear", "angle": 0, "colors": ["#ff9a9e", "#fecfef"] } }), json!({ "gradient": { "kind": "radial", "colors": ["#fff3c4", "#f4a825"] } }), json!({ "gradient": { "kind": "conical", "colors": ["#3b6cf0", "#bfe7f7"] } }), json!({ "gradient": { "kind": "square", "colors": ["#dff5e8", "#2a9d6f"] } }), json!({ "color": "#ffffff", "pattern": 4, "pattern_color": "#7a5bd0" }), json!({ "color": "#fff1cf", "pattern": 3, "pattern_color": "#c98a1b" })] {
        s.end();
        s.run("insert_shape", json!({ "kind": "roundrect", "width": 26, "height": 18, "inline": true, "fill": f, "line": { "color": "#9aa3b0", "width": 0.2 } }));
        s.add("insert_text", json!({ "text": " " }));
    }
}
pub fn form(s: &mut S) {
    s.title("한빛 문화 강좌 신청서", RED[0]);
    s.p("빨간 글씨를 누르고 내용을 쓰세요. 도구 ▸ 양식 모드를 켜면 채우는 곳만 고칠 수 있습니다.", json!({ "align": "center", "after": 8 }), json!({ "size": 9.5, "color": GRAY[1] }));
    let mut fields: Vec<(u16, u16, &str, &str)> = vec![];
    s.table(json!([["이름", "", "생년월일", ""], ["전화", "", "전자우편", ""], ["주소", "", "", ""], ["강좌", "", "요일", ""], ["알게 된 곳", "", "", ""], ["신청하는 까닭", "", "", ""]]), json!({ "widths": [28, 50, 26, 46] })).merge([2, 1, 2, 3]).merge([4, 1, 4, 3]).merge([5, 1, 5, 3]).rows(11.0);
    for a in [[0, 0, 5, 0], [0, 2, 1, 2], [3, 2, 3, 2]] { s.cells(a, json!({ "fill": { "color": RED[2] } }), json!({ "bold": true, "font": SANS }), json!({ "align": "center" })); }
    s.cells([5, 0, 5, 1], json!({ "height": 40 }), json!({}), json!({}));
    fields.extend([(0, 1, "이름을 쓰세요", "이름"), (0, 3, "예: 2001. 5. 17.", "생년월일"), (1, 1, "010-0000-0000", "전화"), (1, 3, "name@example.com", "전자우편"), (2, 1, "주소를 쓰세요", "주소"), (5, 1, "신청하는 까닭을 짧게 쓰세요", "까닭")]);
    let o = s.e.table_here().unwrap().0;
    let at = |s: &mut S, r: u16, c: u16| { let n = s.e.table(&o).unwrap().at(r, c).unwrap(); let p = s.e.cell_pos(&o, n); s.e.caret_to(p.at(0, usize::MAX)); };
    for (r, c, g, n) in fields { at(s, r, c); s.run("insert_field", json!({ "kind": "press_here", "guide": g, "name": n })); }
    at(s, 3, 1);
    s.run("insert_form", json!({ "kind": "combo", "name": "강좌", "text": "수채화", "items": ["수채화", "우쿨렐레", "생활 도예", "사진 첫걸음"], "width": 44, "height": 7 }));
    at(s, 3, 3);
    for (n, t) in [("화요일", "화"), ("목요일", "목"), ("토요일", "토")] { s.run("insert_form", json!({ "kind": "check", "name": n, "text": t, "width": 13, "height": 6, "value": t == "토" })); }
    at(s, 4, 1);
    for t in ["누리집", "이웃", "게시판", "그 밖에"] { s.run("insert_form", json!({ "kind": "radio", "name": t, "text": t, "group": "곳", "width": 26, "height": 6, "value": t == "누리집" })); }
    s.p("개인 정보 모으기에 대한 동의", json!({ "before": 12 }), json!({ "font": SANS, "size": 12, "bold": true, "color": RED[0] }));
    s.p("신청서에 적은 이름과 연락처는 강좌 안내에만 쓰고, 강좌가 끝나면 석 달 안에 지웁니다. 동의하지 않아도 되지만, 그러면 신청할 수 없습니다.", json!({ "line_spacing": 170 }), json!({}));
    s.p("", json!({ "align": "right" }), json!({})).add("insert_form", json!({ "kind": "check", "name": "동의", "text": "동의합니다", "width": 32, "height": 7 }));
    s.p("신청 날짜: ", json!({ "align": "center", "before": 16 }), json!({ "size": 12 })).add("insert_field", json!({ "kind": "date" }));
    s.p("신청인: ", json!({ "align": "center", "before": 6 }), json!({ "size": 12 })).add("insert_field", json!({ "kind": "press_here", "guide": "이름", "name": "신청인" })).add("insert_text", json!({ "text": "  (서명)" }));
    s.p("한빛 문화원장 귀하", json!({ "align": "center", "before": 24 }), json!({ "font": SANS, "size": 16, "bold": true }));
}
pub fn reviewed(s: &mut S) {
    s.title("동네 텃밭 이용 규칙(안)", GREEN[0]);
    s.p("여러 사람이 고친 자취와 의견이 남아 있는 문서입니다. 검토 메뉴에서 하나씩 받아들이거나 물리칠 수 있습니다.", json!({ "align": "center", "after": 8 }), json!({ "size": 9.5, "color": GRAY[1] }));
    s.ch = json!({ "size": 11.5 });
    s.pa = json!({ "line_spacing": 180, "after": 3 });
    let v = ["1. 텃밭은 한 집에 한 구역씩 나누어 쓰며, 이용 기간은 3월부터 11월까지로 한다.", "2. 물은 아침 9시 이전과 저녁 6시 이후에 준다.", "3. 농약과 화학 비료는 쓰지 않는다.", "4. 두 주 이상 돌보지 않은 구역은 다른 사람에게 넘긴다.", "5. 거둔 채소의 일부를 나눔 상자에 넣어 이웃과 나눈다.", "6. 연장은 쓰고 난 뒤 흙을 털어 창고에 넣는다."];
    for t in v { s.p(t, json!({ "left": 16, "indent": -16 }), json!({})); }
    s.table(json!([["구역", "넓이", "맡은 집"], ["가", "10 ㎡", "하늘이네"], ["나", "10 ㎡", "누리네"], ["다", "12 ㎡", "함께 가꾸는 곳"]]), json!({ "widths": [40, 50, 60] })).rows(8.0).look(GREEN, 4, 3, true).cells([1, 1, 3, 2], json!({}), json!({}), json!({ "align": "center" }));
    let word = |s: &mut S, p: usize, w: &str| { let l = &s.e.doc.sections[0].paras[p + 2]; let t = l.plain(); let a = t[..t.find(w).unwrap()].chars().count(); let q = Pos::new(0, &[], p + 2, a); s.e.select(q.clone(), q.at(p + 2, a + w.chars().count())); };
    for (p, w, a, t) in [(0, "3월부터 11월까지", "이바다", "겨울에도 시금치를 키우고 싶다는 집이 있습니다. 12월까지 늘리면 어떨까요?"), (3, "두 주", "김하늘", "여름휴가를 생각하면 두 주는 짧아 보입니다."), (4, "나눔 상자", "박누리", "상자를 어디에 둘지도 정해야 합니다.")] { word(s, p, w); s.e.author = a.into(); s.run("insert_memo", json!({ "text": t })); }
    s.e.track = true;
    s.e.author = "이바다".into();
    word(s, 1, "9시");
    s.run("insert_text", json!({ "text": "10시" }));
    s.e.author = "김하늘".into();
    word(s, 3, "두 주");
    s.run("insert_text", json!({ "text": "세 주" }));
    word(s, 5, "창고에 넣는다.");
    s.run("insert_text", json!({ "text": "창고의 제자리에 걸어 둔다." }));
    s.e.track = false;
    s.end();
}
