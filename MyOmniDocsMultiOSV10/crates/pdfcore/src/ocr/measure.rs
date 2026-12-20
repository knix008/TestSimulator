//! How well pages are read. It needs fonts that are not in the project:
//!
//! `OCR_TEST_FONTS=<font files, ; between, #n after a file for its nth face> cargo test -p pdfcore --release --lib measure_pages -- --ignored --nocapture`
//!
//! `OCR_SHOW=1` prints the lines read wrongly.

use super::*;
use crate::content::n;
use crate::fonts::Writer;
use crate::obj::{flate_stream, name, nums, Dict, Obj};
use crate::sfnt::Face;
use hayro::hayro_syntax::Pdf;
use std::sync::Arc;

fn face(path: &str, index: u32) -> Option<Arc<Face>> {
    Face::parse(Arc::new(std::fs::read(path).ok()?), index).map(Arc::new)
}

/// Korean text as official and scholarly documents print it, Hangul and Hanja together.
const MIXED: [&str; 12] = [
    "悠久한 歷史와 傳統에 빛나는 우리 大韓國民은 3·1運動으로 建立된",
    "大韓民國臨時政府의 法統과 不義에 抗拒한 4·19民主理念을 繼承하고,",
    "祖國의 民主改革과 平和的 統一의 使命에 立脚하여 正義·人道와",
    "同胞愛로써 民族의 團結을 공고히 하고, 모든 社會的 弊習과 不義를",
    "打破하며, 自律과 調和를 바탕으로 自由民主的 基本秩序를 더욱",
    "확고히 하여 政治·經濟·社會·文化의 모든 領域에 있어서 各人의",
    "機會를 균등히 하고, 能力을 最高度로 발휘하게 하며, 自由와 權利에",
    "따르는 責任과 義務를 완수하게 하여, 안으로는 國民生活의 균등한",
    "향상을 기하고 밖으로는 항구적인 世界平和와 人類共榮에 이바지함",
    "계약(契約) 제12조(損害賠償) 甲은 乙에게 2024年 5月 31日까지",
    "見利思義 見危授命 溫故知新 靑出於藍 過猶不及 事必歸正",
    "訓民正音(1446年)은 世宗大王이 創製하신 우리 글자이다.",
];
const PLAIN: [&str; 8] = [
    "회의는 매주 월요일 오전 10시에 3층 대회의실에서 열립니다.",
    "참석이 어려우면 하루 전까지 담당자에게 알려 주시기 바랍니다.",
    "지난달 매출은 전년보다 12.5% 늘어난 3,480만 원이었습니다.",
    "새 기능은 문서 편집과 표 계산, 발표 자료에 모두 쓸 수 있다.",
    "나는 왜 그렇게 생각했는지 스스로에게 물어보지 않을 수 없었다.",
    "깨끗한 물과 맑은 공기는 모든 생명이 살아가는 바탕이 된다.",
    "비밀번호는 여덟 자 이상이어야 하며 숫자를 포함해야 합니다.",
    "닭과 값, 흙과 넋, 앉다와 많다처럼 겹받침이 있는 낱말도 읽는다.",
];

const CHINESE: [&str; 8] = [
    "会议定于每周一上午十点在三楼大会议室举行。",
    "如果不能参加，请提前一天通知负责人。",
    "上个月的销售额比去年增长了百分之十二。",
    "新功能可以用于编辑文档、表格和演示文稿。",
    "干净的水和新鲜的空气是一切生命的基础。",
    "密码至少需要八个字符，并且必须包含数字。",
    "图书馆周末开放时间为上午九点到下午六点。",
    "请认真阅读说明书，然后按照顺序进行操作。",
];

/// Every seventh Hanja of the national character set.
const EVERY_SEVENTH: &str = "一下丙乂乖乭予五交亮今付仰伊伯佃佐佩使例依促俔修倂倖倣倬偏偶備傾僖僻儒儼兇兒兪其再冬凋凰刀刑刮刻剔副劈加勁動募勺匏匡十卍卜危厓厭反口叭吃后吠吻周命咨品哭唎啄啼喘喪嗚嘆嘶嚬囚圃圖址坑坵垢域埼堊堰塏塡境墨壁壘壯夕天夾奐奢女妊妬始姜姸娛娼媒嫉嬋孑孝孱守宖客宰宿寇寞寧寵專少尹居展屯岫岺峰崎崩嶇嶺州巫巽帖帳幅幣幻序座庾廖廬弄弗弱彎彧影待徒徨徽忘怏急恃恢恬悍患悶惚想愈愛愾態慟慮憂憙憮懈懷戈戒戰扁托技抗押拍拗拮持挻捕捻掖控描揮搖搾摺撤撻擎擥擾攫攻敏敦數斐斡新旋日旴昇昑春昴晄晞晩晷暎暠暹曖曲曼朋朞本朽杓杰板枕枳某柩柵栗格桎桿條梯棅棘棲椒楔楡楯榜槃槻樗樸橒檀檢櫚欒欽歟歪殄殮殿毒毫水汎江汶沅沓沫沽泊波泰洛洵流浪浿涎淀淏淨混渚渥渴湃湜湲溟溶滌滸漑漬潔潢潽澐澯濂濡濾瀑瀞瀾火炎炫点烟焙煇煙煩熏熱燉燥燾爬爻牌牡犀狂狩猛猶獒獸王玧珂珙珦現琓琨琳瑀瑙瑢瑾璜璨璿瓜甁生田畇畛畯疆疝疸症痛瘀瘤癖癸皇盂盛盧省眩睛睿瞰矜矯砬硬碎碻磐礎祀祗祥禎禱私秘稀稙稶穆穩穽窕窺站竭笑笭筏筬箔箱篇簒簾籬粘粳糠紅紐素細組給絶綠綵緇緞緯縝縯繆繩纂纜罕罷羔羸翎翩考耗聃聯聿肌肩胃胡脂脚脾腥腺膜膺臍自臾舒舫艅艱芎芦芳芿苞苽茉茵荊莉莩菊華萃萬葡葺蒸蓆蓮蔘蔭蕎蕭薦藁藝藻蘗處蚊蛋蛾蜜蝴螳蟹蠱衒衢衾袒裂裟製褥襟覆覩解訊訛許評詩詵誕誥誼諍諦諶謂謙謬識譴讓豈豫貞貪貶賀賊賢賻贊走趣跌路踰蹊躇車軸輓輟輸轉辜辱迦迹逆途速進遇道遠遲避邈那邵部鄙酌酬醍醱里釘鈍鈺鉞銅銶鋪錞錨鍍鎌鎭鏶鑄門間閭闕阪附陝陰隅隕隨雁雌雜雰霆霞靄面鞍韋頀頊領題顥飄飭餃餞饍馝馳駕騁騶驗驪髮魂魯鯖鰥鳧鴦鵬鷲鹹麟黍點鼠齡龕";

const ENGLISH: [&str; 5] = [
    "Optical character recognition turns scanned pages into searchable text.",
    "In 2024, the archive held 13,579 documents (about 86% of the total).",
    "Questions? Write to help@example.org or call +1-555-0199.",
    "ALL CAPITALS STAND HERE, AND 10 / 2 = 5.",
    "Jack quickly moved the zebra, the wolf and six foxes past the ivy.",
];

/// Lines of text drawn with a face on a page, as pixels.
fn page(face: &Arc<Face>, lines: &[String], size: f64, dpi: f64) -> Gray {
    let mut m = crate::edit::empty_model();
    let mut w = Writer::new(false);
    let (mut cs, mut font, mut widest) = (String::new(), 0, 0f64);
    let lead = size * 1.7;
    for (i, l) in lines.iter().enumerate() {
        let s = w.shape_with(&mut m, face, l);
        font = s.font;
        widest = widest.max(s.width(size));
        cs += &format!("BT /F1 {} Tf 40 {} Td {} ET\n", n(size), n(40.0 + lead * (lines.len() - i) as f64), s.paint(size));
    }
    let content = m.add(flate_stream(Dict::new(), cs.as_bytes()));
    let page = m.add(
        Dict::new()
            .with("Type", name("Page"))
            .with("MediaBox", nums(&[0.0, 0.0, widest + 80.0, lead * (lines.len() + 1) as f64 + 60.0]))
            .with("Resources", Dict::new().with("Font", Dict::new().with("F1", Obj::Ref(font))))
            .with("Contents", Obj::Ref(content)),
    );
    m.pages.push(page);
    m.sync_pages();
    let pdf = Pdf::new(m.write()).unwrap();
    render_gray(&pdf.pages()[0], dpi / 72.0)
}

/// A poor scan: blurred, grey paper, noise.
fn worn(g: &Gray) -> Gray {
    let mut seed = 7u32;
    let mut noise = || {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        (seed >> 24) as f32 / 255.0 - 0.5
    };
    let at = |x: usize, y: usize| g.px[y.min(g.h - 1) * g.w + x.min(g.w - 1)] as f32;
    let mut px = Vec::with_capacity(g.px.len());
    for y in 0..g.h {
        for x in 0..g.w {
            let mut s = 0.0;
            for (dy, wy) in [(0usize, 1.0), (1, 2.0), (2, 1.0)] {
                for (dx, wx) in [(0usize, 1.0), (1, 2.0), (2, 1.0)] {
                    s += wx * wy * at((x + dx).saturating_sub(1), (y + dy).saturating_sub(1));
                }
            }
            px.push((s / 16.0 * 0.72 + 40.0 + 50.0 * noise()).clamp(0.0, 255.0) as u8);
        }
    }
    Gray { w: g.w, h: g.h, px }
}

fn distance(a: &[char], b: &[char]) -> usize {
    let mut row: Vec<usize> = (0..=b.len()).collect();
    for (i, x) in a.iter().enumerate() {
        let mut diag = std::mem::replace(&mut row[0], i + 1);
        for (j, y) in b.iter().enumerate() {
            let v = (diag + usize::from(x != y)).min(row[j] + 1).min(row[j + 1] + 1);
            diag = std::mem::replace(&mut row[j + 1], v);
        }
    }
    row[b.len()]
}

/// (characters, errors, Hanja, Hanja errors) with spaces left out, and errors in spacing too.
fn score(want: &[String], img: &Gray, lang: Lang) -> (usize, usize, usize, usize, String) {
    let got: Vec<String> = recognize_lang(img, lang).iter().map(|l| l.words.iter().map(|w| w.text.as_str()).collect::<Vec<_>>().join(" ")).collect();
    let flat = |v: &[String]| v.concat().chars().filter(|c| !c.is_whitespace()).collect::<Vec<char>>();
    let only = |v: &[char]| v.iter().copied().filter(|&c| readcore::is_han(c)).collect::<Vec<char>>();
    let (w, g) = (flat(want), flat(&got));
    let spaced = distance(&want.join(" ").chars().collect::<Vec<_>>(), &got.join(" ").chars().collect::<Vec<_>>());
    let report = if std::env::var("OCR_SHOW").is_ok() { format!("\n{}", want.iter().zip(&got).filter(|(a, b)| a != b).map(|(a, b)| format!("   {a}\n > {b}")).collect::<Vec<_>>().join("\n")) } else { String::new() };
    let h = only(&w);
    (w.len(), distance(&w, &g), h.len(), distance(&h, &only(&g)), format!("with spaces {spaced} errors {report}"))
}

#[test]
#[ignore]
fn measure_pages() {
    let Ok(list) = std::env::var("OCR_TEST_FONTS") else { return println!("OCR_TEST_FONTS is not set") };
    let own = |l: &[&str]| l.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    // Hanja in lines with particles as they stand in text.
    let every: Vec<String> = EVERY_SEVENTH.chars().collect::<Vec<char>>().chunks(24).map(|c| c.chunks(4).zip(["은", "를", "에", "의", "과", "로"]).map(|(w, p)| w.iter().collect::<String>() + p).collect::<Vec<_>>().join(" ")).collect();
    for item in list.split(';') {
        let (path, index) = item.split_once('#').map_or((item, 0), |(p, i)| (p, i.parse().unwrap()));
        let f = face(path, index).unwrap_or_else(|| panic!("{path}: no font"));
        for (what, lines, lang) in [("mixed", own(&MIXED), Lang::Auto), ("every 7th Hanja", every.clone(), Lang::Auto), ("Hangul only, auto", own(&PLAIN), Lang::Auto), ("Hangul only, ko", own(&PLAIN), Lang::Korean), ("simplified Chinese", own(&CHINESE), Lang::Auto), ("English, auto", own(&ENGLISH), Lang::Auto), ("English, en", own(&ENGLISH), Lang::English)] {
            for (kind, size, dpi, poor) in [("10.5 pt 300 dpi", 10.5, 300.0, false), ("10.5 pt 200 dpi", 10.5, 200.0, false), ("worn scan 300 dpi", 10.5, 300.0, true), ("9 pt 150 dpi", 9.0, 150.0, false), ("9 pt 100 dpi", 9.0, 100.0, false)] {
                let mut img = page(&f, &lines, size, dpi);
                if poor {
                    img = worn(&img);
                }
                let t = std::time::Instant::now();
                let (n, e, hn, he, more) = score(&lines, &img, lang);
                let pc = |n: usize, e: usize| 100.0 * (1.0 - e as f64 / n.max(1) as f64);
                println!("{:<22} {what:<18} {kind:<18} characters {:6.2}% ({e}/{n})  Hanja {:6.2}% ({he}/{hn})  {:>5} ms  {more}", f.ps_name, pc(n, e), pc(hn, he), t.elapsed().as_millis());
            }
        }
    }
}
