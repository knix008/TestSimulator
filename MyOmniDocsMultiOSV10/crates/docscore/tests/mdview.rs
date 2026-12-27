//! Markdown for the preview: what it shows, what it leaves out, and the way back into the text.
use docscore::mdview;
use serde_json::Value;

fn render(t: &str, plain: bool) -> Value { mdview::render(t, plain, true) }

#[test]
fn hints_are_named_in_one_language() {
    let of = |ko| mdview::render("> [!WARNING]\n> x\n", true, ko)["html"].as_str().unwrap().to_string();
    assert!(of(true).contains(">주의<") && !of(true).contains("Warning"), "{}", of(true));
    assert!(of(false).contains(">Warning<") && !of(false).contains("주의"), "{}", of(false));
}

#[test]
fn formulas_are_drawn() {
    let h = html("원의 넓이는 $\\pi r^2$ 이고\n\n$$\\frac{a}{b}$$\n");
    assert!(h.contains("<math") && h.contains("<msup>") && h.contains("display=\"block\"") && h.contains("<mfrac>"), "{h}");
    let bad = html("$</math><script>x</script>$");
    assert!(!bad.contains("<script"), "{bad}");
}
fn html(t: &str) -> String { render(t, true)["html"].as_str().unwrap().into() }

#[test]
fn markdown_becomes_a_page() {
    let r = render("# 제목 하나\n\n본문 **굵게** *기울임* ~~지움~~ `코드`\n\n## 제목 하나\n\n1. 가\n2. 나\n   - 다\n\n> [!TIP]\n> 도움\n\n---\n\n```rust\nlet a = 1; // 말\n```\n각주[^1]\n\n[^1]: 설명\n", true);
    let h = r["html"].as_str().unwrap();
    for w in ["<h1 id=\"제목-하나\">", "<strong>굵게</strong>", "<em>기울임</em>", "<del>지움</del>", "<code>코드</code>", "<ol>", "<blockquote class=\"tip\">", "<hr>", "<i class=\"key\">let</i>", "<i class=\"rem\">// 말</i>", "href=\"#foot-1\"", "id=\"foot-1\""] { assert!(h.contains(w), "{w}: {h}") }
    assert_eq!(r["heads"].as_array().unwrap().len(), 2);
    assert_eq!(r["heads"][1][2], "제목-하나-1");
    assert_eq!(r["heads"][1][3], 4);
}

#[test]
fn tables_and_tasks_are_counted() {
    let t = "| 이름 | 수 |\n|:--|--:|\n| 볼트 | 4 |\n| 너트 | 8 |\n\n- [x] 했음\n- [ ] 안 함\n";
    let r = render(t, false);
    let h = r["html"].as_str().unwrap();
    assert!(h.contains("<th style=\"text-align:right\">수</th>") && h.contains("<tr data-row=\"3\">"), "{h}");
    assert_eq!((&r["count"]["tasks"], &r["count"]["done"], &r["count"]["tables"]), (&2.into(), &1.into(), &1.into()));
    // The place of a mark is counted as the page counts: in UTF-16.
    let at: usize = h.split("data-task=\"").nth(2).unwrap().split('"').next().unwrap().parse().unwrap();
    assert_eq!(String::from_utf16(&t.encode_utf16().skip(at).take(3).collect::<Vec<_>>()).unwrap(), "[ ]");
}

#[test]
fn nothing_in_markdown_can_run() {
    for t in ["<script>alert(1)</script>", "<img src=x onerror=alert(1)>", "[a](javascript:alert(1))", "[a](java\tscript:alert(1))", "<a href=\"javascript:x\">a</a>", "![a](javascript:x)", "<p align=\"center\" onclick=\"x()\">a</p>", "<iframe src=\"//a\"></iframe>", "[a](data:text/html,x)", "<svg onload=x>", "```\"><script>\nx\n```", "<img src=\"data:text/html,x\">", "# a\"><script>", "<details ontoggle=x open>"] {
        let h = html(t);
        // Every mark is a known one, and so is everything it is given.
        for m in h.split('<').skip(1) {
            let m = m.split('>').next().unwrap().trim_start_matches('/');
            let outside: String = m.split('"').step_by(2).collect::<Vec<_>>().join(" ");
            let mut w = outside.split([' ', '=']).filter(|w| !w.is_empty());
            let name = w.next().unwrap();
            assert!(["p", "a", "img", "pre", "code", "h1", "details", "i", "br"].contains(&name), "{t}: {h}");
            for k in w { assert!(["href", "id", "style", "data-src", "alt", "open", "data-language", "class"].contains(&k), "{t}: {k} in {h}") }
        }
        for bad in ["href=\"java", "href=\"data", "src=\"java", "src=\"data:text"] { assert!(!h.contains(bad), "{t}: {h}") }
    }
    assert!(!html("<!-- a\n\nb -->c").contains('b'));
    assert!(html("a<br>b <kbd>Ctrl</kbd>").contains("a<br>b <kbd>Ctrl</kbd>"));
}

#[test]
fn pictures_know_their_place_size_and_side() {
    let t = "가🙂 ![그림](images/a.png \"말\")\n\n<p align=\"center\"><img src=\"b.png\" alt=\"나\" width=\"320\"></p>\n\n글 <img src=\"c.png\" width=\"40%\" align=\"right\"> 글\n";
    let h = render(t, false)["html"].as_str().unwrap().to_string();
    let units: Vec<u16> = t.encode_utf16().collect();
    let at: Vec<String> = h.split("data-at=\"").skip(1).map(|x| { let (a, b) = x.split('"').next().unwrap().split_once(',').unwrap(); String::from_utf16(&units[a.parse().unwrap()..b.parse().unwrap()]).unwrap() }).collect();
    assert_eq!(at, ["![그림](images/a.png \"말\")", "<img src=\"b.png\" alt=\"나\" width=\"320\">", "<img src=\"c.png\" width=\"40%\" align=\"right\">"]);
    assert!(h.contains("<p style=\"text-align:center\"><img data-src=\"b.png\" alt=\"나\" style=\"width:320px\""), "{h}");
    assert!(h.contains("style=\"width:40%\" class=\"pic-right\""), "{h}");
}

#[test]
fn addresses_are_links_and_marks_are_closed() {
    assert!(html("보기 https://example.com/a_(b). 끝").contains("<a href=\"https://example.com/a_(b)\">https://example.com/a_(b)</a>. 끝"));
    assert!(html("`https://a.example`").contains("<code>https://a.example</code>"));
    let h = render("<details>\n<summary>더</summary>\n\n안쪽 **글**\n\n</details>\n\n뒤", false)["html"].as_str().unwrap().to_string();
    assert!(h.find("안쪽").unwrap() < h.find("</details>").unwrap() && h.find("</details>").unwrap() < h.find("뒤").unwrap(), "{h}");
    assert_eq!(h.matches("<div").count(), h.matches("</div>").count());
    assert!(html("<b>열림").contains("</b>"));
    for t in ["", "\n", "|", "```", "[", "<", "<img", "![", "- [", "|a|\n|-|"] { render(t, false); }
}
