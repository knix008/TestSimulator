//! Mistakes a dictionary alone cannot tell: usual wrong spellings with their right form, 되/돼, 안/않,
//! words to be written apart, words written twice, and mixed-up English words.

use crate::jamo::{final_of, is_hangul, with_final};

/// What a rule found: which rule (the page explains it in the reader's language), the part of the text
/// in characters counted from the word's start (negative = in the word before) and what to write.
#[derive(Debug, PartialEq)]
pub struct Hit { pub rule: &'static str, pub from: isize, pub to: usize, pub write: Vec<String> }

/// Wrong → right, wherever in a word ("^" = only at its start, "$" = only at its end).
const USUAL: &[(&str, &str)] = &[
    ("^몇일", "며칠"), ("^웬지", "왠지"), ("^왠만", "웬만"), ("^왠일", "웬일"), ("^왠걸", "웬걸"), ("^왠$", "웬"), ("^금새$", "금세"), ("^오랫만", "오랜만"), ("^오랜동안", "오랫동안"),
    ("^어떻해", "어떡해"), ("^어떻하", "어떡하"), ("^어떻게해", "어떻게 해"), ("설겆이", "설거지"), ("역활", "역할"), ("희안", "희한"), ("^어의없", "어이없"), 
    ("^구지$", "굳이"), ("통채로", "통째로"), ("무릎쓰", "무릅쓰"), ("무릎쓴", "무릅쓴"), ("^일찌기", "일찍이"), ("^곰곰히", "곰곰이"), ("^깨끗히", "깨끗이"), ("^틈틈히", "틈틈이"), ("^일일히", "일일이"), ("^낱낱히", "낱낱이"),
    ("^번번히", "번번이"), ("^겹겹히", "겹겹이"), ("^빽빽히", "빽빽이"), ("^솔직이", "솔직히"), ("^꼼꼼이$", "꼼꼼히"), ("^가만이$", "가만히"), ("^열심이$", "열심히"), ("^조용이$", "조용히"), ("^급급이", "급급히"), ("^특별이$", "특별히"), ("^완벽이$", "완벽히"), ("^정확이$", "정확히"), ("^충분이$", "충분히"), ("^완전이$", "완전히"), ("^당연이$", "당연히"), ("^안녕이$", "안녕히"), ("^무사이$", "무사히"), ("^그러케", "그렇게"), ("^이러케", "이렇게"), ("^저러케", "저렇게"), ("^어떠케", "어떻게"), ("^열씨미", "열심히"), ("^시러요$", "싫어요"),
    ("김치찌게", "김치찌개"), ("된장찌게", "된장찌개"), ("부대찌게", "부대찌개"), ("^찌게", "찌개"), ("육계장", "육개장"), ("떡볶기", "떡볶이"), ("^베게", "베개"), ("폐쇠", "폐쇄"), ("^들어났", "드러났"), ("^들어난", "드러난"), ("^들어내", "드러내"),
    ("가르켜", "가리켜"), ("가르키", "가리키"), ("가르킨", "가리킨"), ("바꼈", "바뀌었"), ("사겼", "사귀었"), ("잠궜", "잠갔"), ("잠궈", "잠가"), ("담궜", "담갔"), ("담궈", "담가"), ("치뤘", "치렀"), ("치뤄", "치러"), ("치루", "치르"), ("건들이", "건드리"),
    ("십시요$", "십시오"), ("삼가하", "삼가"), ("삼가해", "삼가"), ("새벽녁", "새벽녘"), ("^부억", "부엌"), ("눈꼽", "눈곱"), ("쌍커풀", "쌍꺼풀"), ("안밖", "안팎"), ("짜집기", "짜깁기"), ("넓직", "널찍"), ("짧막", "짤막"),
    ("승락", "승낙"), ("일사분란", "일사불란"), ("댓가", "대가"), ("촛점", "초점"), ("^갯수", "개수"), ("뒷풀이", "뒤풀이"), ("윗층", "위층"), ("윗쪽", "위쪽"), ("뒷쪽", "뒤쪽"), ("^뵈요$", "봬요"), ("^뵜", "뵀"), ("^내꺼", "내 거"), ("^니꺼", "네 거"), ("^예기하", "얘기하"), ("^예기해", "얘기해"),
    ("^얼만큼", "얼마큼"), ("^그럴러면", "그러려면"), ("^할려", "하려"), ("^갈려고", "가려고"), ("^볼려고", "보려고"), ("^줄려고", "주려고"), ("^될려", "되려"), ("^쓸려고", "쓰려고"), ("^살려면", "사려면"), ("^알맞는$", "알맞은"), ("^걸맞는$", "걸맞은"),
    ("^제작년", "재작년"), ("^몇번", "몇 번"), ("^몇개", "몇 개"), ("^그리고나서", "그러고 나서"), ("쓸때없", "쓸데없"), ("^덥썩", "덥석"), ("^흐리멍텅", "흐리멍덩"), ("^어짜피", "어차피"), ("^요컨데", "요컨대"), ("^예컨데", "예컨대"),
    ("^횡경막", "횡격막"), ("^착찹", "착잡"), ("^파토", "파투"), ("^널부러", "널브러"), ("^내노라", "내로라"), ("^재털이", "재떨이"), ("^옛부터", "예부터"), ("^멋적", "멋쩍"), ("^송두리채", "송두리째"), ("^으시대", "으스대"), ("^으시시", "으스스"),
    ("^비로서$", "비로소"), ("^뇌졸증", "뇌졸중"), ("^닥달", "닦달"), ("^복걸복", "복불복"), ("^절대절명", "절체절명"), ("^풍지박산", "풍비박산"), ("^성대묘사", "성대모사"), ("^야밤도주", "야반도주"), ("^홀홀단신", "혈혈단신"), ("^환골탈퇴", "환골탈태"), ("^삼오제", "삼우제"), ("^휴계실", "휴게실"),
    ("^인권비", "인건비"), ("^원할하", "원활하"), ("^원할히", "원활히"), ("^원할한", "원활한"), ("^유도심문", "유도신문"), ("^초생달", "초승달"), ("^우뢰", "우레"), ("^쭈꾸미", "주꾸미"), ("^돌맹이", "돌멩이"), ("^암닭", "암탉"), ("^숫닭", "수탉"), ("^돌뿌리", "돌부리"), ("^산수갑산", "삼수갑산"),
    ("^쉽상", "십상"), ("^서슴치", "서슴지"), ("^설레임", "설렘"), ("^바램$", "바람"), ("^바램은$", "바람은"), ("^바램이$", "바람이"), ("^바램을$", "바람을"), ("^머릿글", "머리글"), ("^머릿말", "머리말"), ("^인삿말", "인사말"), ("^해꼬지", "해코지"), ("^뭐길레", "뭐길래"),
    ("^있슴", "있음"), ("^없슴", "없음"), ("했슴$", "했음"), ("^갈께", "갈게"), ("^문안하게$", "무난하게"), ("^단언컨데", "단언컨대"), ("^구렛나루", "구레나룻"), ("^어줍잖", "어쭙잖"), ("^궁시렁", "구시렁"), ("^아뭏든", "아무튼"), ("^하옇튼", "하여튼"), ("^어쨋든", "어쨌든"), ("^암튼간", "아무튼"), ("^뭐라구", "뭐라고"),
    ("^빈털털이", "빈털터리"), ("^깡총깡총", "깡충깡충"), ("^오손도손", "오순도순"), ("^오똑", "오뚝"), ("^미류나무", "미루나무"), ("^켸켸묵", "케케묵"), ("^계시판", "게시판"), ("^계제하", "게재하"), ("^계재", "게재"), ("^결제서류", "결재 서류"), ("^메세지", "메시지"), ("^악세사리", "액세서리"), ("^컨텐츠", "콘텐츠"), ("^어플리케이션", "애플리케이션"), ("^리더쉽", "리더십"), ("^스케쥴", "스케줄"), ("^쥬스", "주스"), ("^화일", "파일"), ("^타겟", "타깃"), ("^디지탈", "디지털"), ("^라이센스", "라이선스"), ("^캐릭타", "캐릭터"), ("^써비스", "서비스"), ("^비지니스", "비즈니스"), ("^커텐", "커튼"), ("^로보트", "로봇"), ("^케잌", "케이크"), ("^수퍼마켓", "슈퍼마켓"), ("^싸이트", "사이트"), ("^웹싸이트", "웹사이트"), ("^팜플렛", "팸플릿"), ("^도너츠", "도넛"), ("^초콜렛", "초콜릿"), ("^부페", "뷔페"), ("^앙케이트", "앙케트"), ("^엔돌핀", "엔도르핀"), ("^바베큐", "바비큐"), ("^매니아", "마니아"), ("^벤취", "벤치"), ("^스텝들", "스태프들"), ("^알콜", "알코올"), ("^쥬라기", "쥐라기"), ("^컨셉", "콘셉트"), ("^타올", "타월"), ("^플랭카드", "플래카드"), ("^플랜카드", "플래카드"),
];

/// What may follow 않 (as a stem) at the start of a word that goes on.
const AFTER_ANH: &str = "다고는은을아았습지게도더네던기자으나거겠니소냐군구든더음나며면서도록";

fn replaced(word: &str, at: usize, len: usize, with: &str) -> String {
    let c: Vec<char> = word.chars().collect();
    c[..at].iter().collect::<String>() + with + &c[at + len..].iter().collect::<String>()
}

/// Looks at one Korean word in its place. `known` tells whether a word is in the dictionary.
pub fn korean(word: &str, before: Option<&str>, after: Option<&str>, known: &dyn Fn(&str) -> bool) -> Option<Hit> {
    let c: Vec<char> = word.chars().collect();
    let n = c.len();
    let whole = |rule, write: String| Some(Hit { rule, from: 0, to: n, write: vec![write] });
    let next = after.and_then(|a| a.chars().next());
    for (wrong, right) in USUAL {
        let start = wrong.starts_with('^');
        let end = wrong.ends_with('$');
        let w: Vec<char> = wrong.trim_matches(['^', '$']).chars().collect();
        if w.contains(&' ') || w.len() > n { continue; }
        let mut at = (0..=n - w.len()).filter(|&at| c[at..at + w.len()] == w[..] && (!start || at == 0) && (!end || at + w.len() == n));
        if let Some(at) = at.next() {
            let right_word = replaced(word, at, w.len(), right);
            if right_word != word { return whole("usual", right_word); }
        }
    }
    // Two words: 몇 일, 어의 없다, 겉잡을 수.
    if let Some(a) = after {
        for (x, y, right) in [("몇", "일", "며칠"), ("어의", "없", "어이없"), ("어의가", "없", "어이가 없"), ("겉잡을", "수", "걷잡을 수"), ("병이", "낳", "병이 낫"), ("감기가", "낳", "감기가 낫")] {
            if word == x && a.starts_with(y) && !(y == "일" && a.chars().nth(1).is_some_and(|c| !"이을은간에".contains(c))) {
                let gap = n + 1 + y.chars().count();
                return Some(Hit { rule: "usual", from: 0, to: gap, write: vec![right.into()] });
            }
        }
        if let (Some(x), Some(y)) = (word.strip_suffix("던지"), a.strip_suffix("던지")) {
            if !x.is_empty() && !y.is_empty() { return Some(Hit { rule: "deun", from: 0, to: n + 1 + a.chars().count(), write: vec![format!("{x}든지 {y}든지")] }); }
        }
    }
    // …니다 is written with ㅂ: 함니다, 임니다, 슴니다, 합니다.
    if n >= 3 && c[n - 2..] == ['니', '다'] || n >= 3 && c[n - 2..] == ['니', '까'] {
        let k = c[n - 3];
        if final_of(k) == 16 { return whole("nida", replaced(word, n - 3, 1, &with_final(k, 17).to_string())); }
    }
    // 했읍니다, 있읍니다: always 습 after ㅆ and ㅄ.
    if n >= 4 && c[n - 3] == '읍' && c[n - 2] == '니' && matches!(final_of(c[n - 4]), 18 | 20) { return whole("nida", replaced(word, n - 3, 1, "습")); }
    // -ㄹ게, -ㄹ걸: 할께, 갈께요.
    for (i, &k) in c.iter().enumerate().skip(1) {
        let rest: String = c[i + 1..].iter().collect();
        if k == '께' && final_of(c[i - 1]) == 8 && ["", "요", "용", "여"].contains(&&rest[..]) { return whole("lge", replaced(word, i, 1, "게")); }
        if k == '껄' && final_of(c[i - 1]) == 8 && ["", "요"].contains(&&rest[..]) { return whole("lge", replaced(word, i, 1, "걸")); }
    }
    // -면 안 되다 (may not): 안 is a word of its own there (안되다, to be a pity, is another word).
    if n > 2 && before.is_some_and(|b| b.ends_with('면')) && c[0] == '안' && matches!(c[1], '되' | '돼' | '된' | '됩' | '될' | '됐') {
        let wrong = c[1] == '되' && (n == 3 && c[2] == '요' || matches!(c[2], '서' | '야'));
        return whole("apart", format!("안 {}{}", if wrong { '돼' } else { c[1] }, c[2..].iter().collect::<String>()));
    }
    // 되 and 돼 (= 되어).
    for (i, &k) in c.iter().enumerate() {
        let f = c.get(i + 1).copied();
        if k == '됬' { return whole("doe", replaced(word, i, 1, "됐")); }
        if k == '됀' || k == '됄' || k == '됌' || k == '됍' { return whole("doe", replaced(word, i, 1, &with_final('되', final_of(k)).to_string())); }
        if k == '되' && (f == Some('요') && i + 2 == n || f == Some('서') || f == Some('야') || f == Some('ㅆ')) {
            return whole("doe", replaced(word, i, 1, "돼"));
        }
        if k == '되' && i + 1 == n && (word == "안되" || n > 2 && c[n - 2] != '도') && !known(word) { return whole("doe", if word == "안되" { "안 돼".into() } else { replaced(word, i, 1, "돼") }); }
        if k == '돼' && word != "돼지" && !word.starts_with("돼지") && f.is_some_and(|f| "고는면니기었어던겠네며거게자".contains(f) || f == '지') {
            let (len, with) = match f { Some('어') => (2, "되어"), Some('었') => (2, "되었"), _ => (1, "되") };
            return whole("doe", replaced(word, i, len, with));
        }
    }
    // 안 (not) before a word, 않- after -지.
    if word == "않" { return whole("an", "안".into()); }
    if c[0] == '않' && n > 1 && !AFTER_ANH.contains(c[1]) && !(is_hangul(c[1]) && c[1] == '겠') {
        return whole("an", format!("안 {}", c[1..].iter().collect::<String>()));
    }
    if before.is_some_and(|b| b.ends_with('지') || b.ends_with("지는") || b.ends_with("지도") || b.ends_with("지를") || b.ends_with('질')) && c[0] == '안' && n > 1 && "는다고아았습은을게기지던으".contains(c[1]) && before.is_some_and(|b| !known_noun_ji(b)) {
        return whole("an", replaced(word, 0, 1, "않"));
    }
    // -지않다 → -지 않다.
    if let Some(i) = (1..n).find(|&i| c[i] == '않' && c[i - 1] == '지') {
        return Some(Hit { rule: "apart", from: 0, to: n, write: vec![format!("{} {}", c[..i].iter().collect::<String>(), c[i..].iter().collect::<String>())] });
    }
    // Leaning nouns: 할수 있다, 할수있다, 한것, 갈때. Only when the word as it stands is none.
    if n >= 2 && !known(word) {
        for lean in crate::ko::LEANING {
            let l: Vec<char> = lean.chars().collect();
            for i in 1..n {
                if i + l.len() > n || c[i..i + l.len()] != l[..] { continue; }
                let f = final_of(c[i - 1]);
                if !(f == 8 || f == 4 || c[i - 1] == '는' || c[i - 1] == '던') || (lean == "수" && f != 8) { continue; }
                let (x, y): (String, String) = (c[..i].iter().collect(), c[i..].iter().collect());
                if !known(&x) { continue; }
                // 수있다 → 수 있다.
                let y = match y.strip_prefix(lean).map(|r| (r.chars().next(), r)) {
                    Some((Some('있' | '없' | '같'), r)) => format!("{lean} {r}"),
                    Some((Some('도' | '가' | '는' | '밖'), r)) if r.chars().count() > 2 && r.chars().nth(1).is_some_and(|c| c == '있' || c == '없') => { let mut it = r.chars(); let p = it.next().unwrap(); format!("{lean}{p} {}", it.as_str()) }
                    _ => y,
                };
                if y.split(' ').all(known) { return Some(Hit { rule: "apart", from: 0, to: n, write: vec![format!("{x} {y}")] }); }
            }
        }
    }
    // 을/를 and 와/과, 이/가, 은/는 after the wrong ending of an unknown word are left alone; the same word twice is not.
    if after == Some(word) && n > 1 && "을를은는이가에의로와과서".contains(c[n - 1]) && next.is_some() && known(word) {
        return Some(Hit { rule: "twice", from: 0, to: 2 * n + 1, write: vec![word.into()] });
    }
    None
}

/// Nouns that end in 지, after which 안다 (to hold) stands by itself.
fn known_noun_ji(b: &str) -> bool {
    let noun = b.trim_end_matches(['를', '는', '도']);
    ["강아지", "아버지", "할아버지", "돼지", "송아지", "망아지", "바지", "편지", "꽁지", "단지", "거지", "엄지", "휴지", "반지", "잡지", "토지"].iter().any(|w| noun.ends_with(w))
}

/// English words that are right by themselves and wrong together.
pub fn english(word: &str, after: Option<&str>) -> Option<Hit> {
    let w = word.to_lowercase();
    let a = after.map(str::to_lowercase)?;
    let n = word.chars().count();
    let both = n + 1 + a.chars().count();
    if w == a && !["that", "had", "bye", "ha", "no", "very", "so", "is", "do", "can", "will", "her", "you", "blah", "knock", "tut", "really", "on", "in"].contains(&&w[..]) {
        return Some(Hit { rule: "twice", from: 0, to: both, write: vec![word.into()] });
    }
    if a == "of" && ["could", "would", "should", "might", "must"].contains(&&w[..]) {
        return Some(Hit { rule: "have", from: 0, to: both, write: vec![format!("{word} have")] });
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn table_is_sane() {
        for (wrong, right) in USUAL { assert!(!right.is_empty() && !right.contains(['^', '$']), "{wrong}"); }
        assert_eq!(korean("하던지", None, Some("말던지"), &|_| true).unwrap().write, ["하든지 말든지"]);
        assert_eq!(korean("않", None, Some("한다"), &|_| true).unwrap().write, ["안"]);
        assert!(korean("안고", Some("아이를"), None, &|_| true).is_none());
        assert_eq!(korean("안고", Some("하지"), None, &|_| true).unwrap().write, ["않고"]);
        assert_eq!(english("Should", Some("of")).unwrap().write, ["Should have"]);
    }
}
