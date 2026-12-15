//! Meeting summaries and caption translation.
//!  - The built-in summary needs nothing outside the server: the most telling sentences of the
//!    transcript and the chat, the decisions and the tasks (by the words people use for them), the
//!    questions with their answers, the polls' results and who spoke most.
//!  - With an AI service set in the server's settings (an address that answers chat completions in
//!    the widely used JSON form, e.g. a local language model server), the summary is written by the
//!    model and captions are translated into the languages people asked for.

use crate::config::Config;
use crate::outnet;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::time::Duration;

/// What a summary is made from.
#[derive(Clone, Debug, Default)]
pub struct Material {
    pub title: String,
    pub started_at: u64,
    pub now: u64,
    pub people: Vec<String>,
    /// (time ms, name, text): final captions and public chat, in time order.
    pub lines: Vec<(u64, String, String)>,
    /// (question, answers).
    pub questions: Vec<(String, Vec<String>)>,
    /// (question, [(option, votes)]).
    pub polls: Vec<(String, Vec<(String, usize)>)>,
    pub notes: String,
    /// "ko" or "en": the language of the headings.
    pub lang: String,
}

struct Words {
    ko: bool,
}

impl Words {
    fn t<'a>(&self, ko: &'a str, en: &'a str) -> &'a str {
        if self.ko {
            ko
        } else {
            en
        }
    }
}

const STOP: &[&str] = &[
    "the", "and", "for", "that", "this", "with", "you", "are", "was", "have", "has", "but", "not", "can", "will", "our", "they", "them", "its", "it's", "from", "what", "when", "there",
    "then", "just", "about", "into", "also", "very", "would", "should", "could", "been", "were", "which", "your", "all", "any", "one", "now", "yes", "okay", "그리고", "그래서", "그런데", "하지만",
    "이것", "저것", "그것", "있습니다", "합니다", "입니다", "했습니다", "있어요", "해요", "네", "아니요", "우리", "저희", "그냥", "정말", "이제", "좀", "것", "수", "등",
];

const DECIDE: &[&str] = &["decided", "decide", "agreed", "agree", "approved", "we will go with", "결정", "합의", "확정", "승인", "하기로"];
const TODO: &[&str] = &["action item", "todo", "to-do", "follow up", "follow-up", "will send", "will prepare", "will check", "deadline", "by friday", "by monday", "할 일", "담당", "까지", "준비하", "확인하", "보내", "정리하"];

fn tokens(text: &str) -> Vec<String> {
    text.split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.chars().count() >= 2)
        .map(|w| {
            let w = w.to_lowercase();
            // Korean particles at the end of a word do not change what it is about.
            let n = w.chars().count();
            if n > 2 {
                for p in ["에서", "으로", "은", "는", "이", "가", "을", "를", "에", "의", "도", "로", "와", "과"] {
                    if let Some(stem) = w.strip_suffix(p) {
                        if stem.chars().count() >= 2 {
                            return stem.to_string();
                        }
                    }
                }
            }
            w
        })
        .filter(|w| !STOP.contains(&w.as_str()))
        .collect()
}

fn sentences(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    for c in text.chars() {
        cur.push(c);
        if matches!(c, '.' | '!' | '?' | '。' | '\n') {
            let s = cur.trim().to_string();
            if s.chars().count() > 3 {
                out.push(s);
            }
            cur.clear();
        }
    }
    let s = cur.trim().to_string();
    if s.chars().count() > 3 {
        out.push(s);
    }
    out
}

fn minutes(m: &Material) -> u64 {
    if m.started_at == 0 || m.now <= m.started_at {
        0
    } else {
        (m.now - m.started_at).div_ceil(60_000)
    }
}

/// The summary without any outside service, as Markdown.
pub fn builtin_summary(m: &Material) -> String {
    let w = Words { ko: m.lang == "ko" };
    let mut out = format!("## {} — {}\n\n", w.t("회의 요약", "Meeting summary"), m.title);
    out.push_str(&format!("- {}: {} {}\n", w.t("시간", "Length"), minutes(m), w.t("분", "min")));
    out.push_str(&format!("- {}: {} ({})\n\n", w.t("참가자", "People"), m.people.len(), m.people.join(", ")));
    // Every sentence with who said it; a word counts more the more often the meeting used it.
    let mut all: Vec<(usize, String, String)> = Vec::new();
    for (_, name, text) in &m.lines {
        for s in sentences(text) {
            all.push((all.len(), name.clone(), s));
        }
    }
    let mut freq: HashMap<String, usize> = HashMap::new();
    for (_, _, s) in &all {
        for t in tokens(s) {
            *freq.entry(t).or_default() += 1;
        }
    }
    let score = |s: &str| {
        let t = tokens(s);
        if t.is_empty() {
            return 0.0;
        }
        let sum: usize = t.iter().map(|x| freq.get(x).copied().unwrap_or(0)).sum();
        sum as f64 / (t.len() as f64).sqrt()
    };
    let lower = |s: &str| s.to_lowercase();
    let decisions: Vec<&(usize, String, String)> = all.iter().filter(|(_, _, s)| DECIDE.iter().any(|k| lower(s).contains(k))).collect();
    let todos: Vec<&(usize, String, String)> = all.iter().filter(|(_, _, s)| TODO.iter().any(|k| lower(s).contains(k)) && !DECIDE.iter().any(|k| lower(s).contains(k))).collect();
    let mut ranked: Vec<&(usize, String, String)> = all.iter().collect();
    ranked.sort_by(|a, b| score(&b.2).partial_cmp(&score(&a.2)).unwrap_or(std::cmp::Ordering::Equal));
    let pick = (all.len() / 4).clamp(1, 6);
    let mut key: Vec<&(usize, String, String)> = ranked.into_iter().take(pick).collect();
    key.sort_by_key(|x| x.0);
    out.push_str(&format!("### {}\n", w.t("주요 내용", "Key points")));
    if key.is_empty() {
        out.push_str(&format!("- {}\n", w.t("자막이나 채팅이 없어 요약할 대화가 없습니다.", "Nothing was said in captions or chat to summarise.")));
    }
    for (_, name, s) in &key {
        out.push_str(&format!("- {s} ({name})\n"));
    }
    if !decisions.is_empty() {
        out.push_str(&format!("\n### {}\n", w.t("결정 사항", "Decisions")));
        for (_, name, s) in &decisions {
            out.push_str(&format!("- {s} ({name})\n"));
        }
    }
    if !todos.is_empty() {
        out.push_str(&format!("\n### {}\n", w.t("할 일", "Action items")));
        for (_, name, s) in &todos {
            out.push_str(&format!("- [ ] {s} ({name})\n"));
        }
    }
    if !m.questions.is_empty() {
        out.push_str(&format!("\n### {}\n", w.t("질문과 답변", "Questions and answers")));
        for (q, answers) in &m.questions {
            out.push_str(&format!("- {q}\n"));
            for a in answers {
                out.push_str(&format!("  - {a}\n"));
            }
        }
    }
    if !m.polls.is_empty() {
        out.push_str(&format!("\n### {}\n", w.t("투표 결과", "Polls")));
        for (q, options) in &m.polls {
            let total: usize = options.iter().map(|(_, n)| n).sum();
            let list: Vec<String> = options.iter().map(|(o, n)| format!("{o} {n}")).collect();
            out.push_str(&format!("- {q}: {} ({} {total})\n", list.join(" · "), w.t("투표", "votes")));
        }
    }
    let mut talk: HashMap<&str, usize> = HashMap::new();
    for (_, name, text) in &m.lines {
        *talk.entry(name.as_str()).or_default() += text.chars().count();
    }
    if !talk.is_empty() {
        let mut list: Vec<(&str, usize)> = talk.into_iter().collect();
        list.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(b.0)));
        let total: usize = list.iter().map(|x| x.1).sum::<usize>().max(1);
        out.push_str(&format!("\n### {}\n", w.t("발언 비중", "Who spoke")));
        for (name, n) in list.iter().take(8) {
            out.push_str(&format!("- {name}: {}%\n", n * 100 / total));
        }
    }
    let notes = m.notes.trim();
    if !notes.is_empty() {
        // The notes as plain lines: their own headings and lists would break the summary's outline.
        let short: String = notes.chars().take(600).collect();
        let more = if notes.chars().count() > 600 { " …" } else { "" };
        let lines: Vec<String> = short.lines().map(|l| l.trim().trim_start_matches(['#', '>', '-', '*']).trim().to_string()).filter(|l| !l.is_empty()).map(|l| format!("- {l}")).collect();
        out.push_str(&format!("\n### {}\n{}{more}\n", w.t("공유 메모", "Shared notes"), lines.join("\n")));
    }
    out
}

/// The material as plain text for a language model (the newest part when it is long).
pub fn material_text(m: &Material) -> String {
    let mut t = format!("Title: {}\nLength: {} minutes\nPeople: {}\n\nTranscript and chat:\n", m.title, minutes(m), m.people.join(", "));
    let mut body = String::new();
    for (_, name, text) in &m.lines {
        body.push_str(&format!("{name}: {text}\n"));
    }
    let n = body.chars().count();
    if n > 24_000 {
        body = body.chars().skip(n - 24_000).collect();
    }
    t.push_str(&body);
    if !m.questions.is_empty() {
        t.push_str("\nQuestions:\n");
        for (q, a) in &m.questions {
            t.push_str(&format!("- {q} → {}\n", a.join(" / ")));
        }
    }
    if !m.polls.is_empty() {
        t.push_str("\nPolls:\n");
        for (q, o) in &m.polls {
            t.push_str(&format!("- {q}: {}\n", o.iter().map(|(x, n)| format!("{x} {n}")).collect::<Vec<_>>().join(", ")));
        }
    }
    if !m.notes.trim().is_empty() {
        t.push_str(&format!("\nShared notes:\n{}\n", m.notes.chars().take(4000).collect::<String>()));
    }
    t
}

pub fn configured(cfg: &Config) -> bool {
    !cfg.ai_url.trim().is_empty()
}

/// One answer of the AI service to a system and a user message.
pub fn complete(cfg: &Config, system: &str, user: &str, timeout: Duration) -> Result<String, String> {
    if !configured(cfg) {
        return Err("ai.off".into());
    }
    let base = cfg.ai_url.trim().trim_end_matches('/');
    let url = if base.ends_with("/chat/completions") { base.to_string() } else { format!("{base}/chat/completions") };
    let body = json!({
        "model": if cfg.ai_model.trim().is_empty() { "default" } else { cfg.ai_model.trim() },
        "messages": [{ "role": "system", "content": system }, { "role": "user", "content": user }],
        "temperature": 0.2, "stream": false,
    });
    let r = outnet::post_json(&url, &body.to_string(), &cfg.ai_key, timeout)?;
    let v: Value = serde_json::from_slice(&r.body).map_err(|_| format!("ai.badAnswer: HTTP {}", r.status))?;
    if r.status != 200 {
        let why = v.pointer("/error/message").and_then(|x| x.as_str()).unwrap_or("");
        return Err(format!("ai.http {}: {why}", r.status));
    }
    let text = v.pointer("/choices/0/message/content").and_then(|x| x.as_str()).ok_or("ai.badAnswer")?;
    // Some models think aloud first; the answer is what follows.
    let text = text.rsplit("</think>").next().unwrap_or(text).trim();
    Ok(text.to_string())
}

/// Speech to text by the AI service (its audio transcription endpoint, a multipart form):
/// a few seconds of one person's microphone, in the language given (two letters; empty: any).
pub fn transcribe(cfg: &Config, audio: &[u8], mime: &str, lang: &str, timeout: Duration) -> Result<String, String> {
    if !configured(cfg) {
        return Err("ai.off".into());
    }
    let base = cfg.ai_url.trim().trim_end_matches('/');
    let base = base.strip_suffix("/chat/completions").unwrap_or(base);
    let url = if base.ends_with("/audio/transcriptions") { base.to_string() } else { format!("{base}/audio/transcriptions") };
    let boundary = format!("----mymeet{}", crate::config::new_salt());
    let ext = if mime.contains("ogg") { "ogg" } else if mime.contains("wav") { "wav" } else if mime.contains("mp4") { "m4a" } else { "webm" };
    let model = if cfg.ai_stt_model.trim().is_empty() { "default" } else { cfg.ai_stt_model.trim() };
    let mut body = Vec::new();
    let mut field = |name: &str, value: &str| {
        body.extend_from_slice(format!("--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n").as_bytes());
    };
    field("model", model);
    field("response_format", "json");
    if !lang.is_empty() {
        field("language", lang);
    }
    body.extend_from_slice(format!("--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"speech.{ext}\"\r\nContent-Type: {mime}\r\n\r\n").as_bytes());
    body.extend_from_slice(audio);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    let r = outnet::request("POST", &url, &format!("multipart/form-data; boundary={boundary}"), &body, &cfg.ai_key, timeout)?;
    let v: Value = serde_json::from_slice(&r.body).map_err(|_| format!("ai.badAnswer: HTTP {}", r.status))?;
    if r.status != 200 {
        let why = v.pointer("/error/message").and_then(|x| x.as_str()).unwrap_or("");
        return Err(format!("ai.http {}: {why}", r.status));
    }
    Ok(v.get("text").and_then(|x| x.as_str()).unwrap_or("").trim().to_string())
}

/// The summary by the AI service (Markdown).
pub fn ai_summary(cfg: &Config, m: &Material) -> Result<String, String> {
    let lang = if m.lang == "ko" { "Korean" } else { "English" };
    let system = format!(
        "You summarise meetings. Write in {lang}, in Markdown: a title line, key points (bullets), decisions, action items as '- [ ] task (owner)', open questions. Use only what the material says; be brief."
    );
    complete(cfg, &system, &material_text(m), Duration::from_secs(120))
}

pub const LANGS: &[(&str, &str)] = &[("ko", "Korean"), ("en", "English"), ("ja", "Japanese"), ("zh", "Chinese (Simplified)"), ("es", "Spanish"), ("fr", "French"), ("de", "German")];

/// The two-letter language of a caption's language tag (ko-KR → ko).
pub fn lang_of(tag: &str) -> String {
    tag.split(['-', '_']).next().unwrap_or("").to_ascii_lowercase()
}

/// A caption line in another language, by the AI service.
pub fn translate(cfg: &Config, text: &str, to: &str) -> Result<String, String> {
    let name = LANGS.iter().find(|(c, _)| *c == to).map(|(_, n)| *n).ok_or("ai.badLanguage")?;
    let system = format!("Translate the user's text into {name}. Answer with the translation only, no quotes, no notes.");
    complete(cfg, &system, text, Duration::from_secs(30))
}

/// How alike two words are: the same, or the same beginning (Korean endings and particles differ).
fn same_word(a: &str, b: &str) -> bool {
    if a == b {
        return true;
    }
    let common = a.chars().zip(b.chars()).take_while(|(x, y)| x == y).count();
    let hangul = a.chars().next().is_some_and(|c| ('가'..='힣').contains(&c));
    common >= if hangul { 2 } else { 4 } && common * 2 >= a.chars().count().min(b.chars().count())
}

/// An answer without an AI service: what was said that has the question's words, with who and when;
/// a question about the whole meeting gets the built-in summary.
pub fn builtin_answer(m: &Material, question: &str) -> String {
    const WHOLE: &[&str] = &["summar", "so far", "what did i miss", "catch me up", "요약", "정리해", "지금까지", "놓친"];
    const ASKING: &[&str] = &["who", "what", "when", "where", "why", "how", "did", "does", "said", "say", "about", "tell", "some", "누가", "무엇", "뭐라고", "언제", "어디", "어떻게", "왜", "말했", "얘기", "이야기", "관련", "대해"];
    let w = Words { ko: m.lang == "ko" };
    let q = question.to_lowercase();
    let words: Vec<String> = tokens(question).into_iter().filter(|t| !ASKING.iter().any(|a| t.starts_with(a))).collect();
    if WHOLE.iter().any(|x| q.contains(x)) || words.is_empty() {
        return builtin_summary(m);
    }
    let mut found: Vec<(usize, usize)> = m
        .lines
        .iter()
        .enumerate()
        .filter_map(|(i, (_, name, text))| {
            let said = tokens(&format!("{name} {text}"));
            let hits = words.iter().filter(|x| said.iter().any(|y| same_word(x, y))).count();
            (hits > 0).then_some((hits, i))
        })
        .collect();
    found.sort_by_key(|(hits, i)| (std::cmp::Reverse(*hits), std::cmp::Reverse(*i)));
    found.truncate(8);
    found.sort_by_key(|(_, i)| *i);
    let mut out: Vec<String> = found
        .iter()
        .map(|(_, i)| {
            let (at, name, text) = &m.lines[*i];
            let min = at.saturating_sub(m.started_at) / 60_000;
            format!("- **{name}** ({min}{}): {text}", w.t("분", " min"))
        })
        .collect();
    for (asked, answers) in m.questions.iter().filter(|(t, _)| tokens(t).iter().any(|y| words.iter().any(|x| same_word(x, y)))) {
        out.push(format!("- {}: {asked} → {}", w.t("질문", "Question"), if answers.is_empty() { w.t("(답 없음)", "(no answer yet)").to_string() } else { answers.join(" / ") }));
    }
    if out.is_empty() {
        return w.t("지금까지 그 말이 나온 적이 없습니다.", "Nothing said so far has these words.").into();
    }
    format!("{}\n\n{}", w.t("회의에서 이렇게 말했습니다:", "This was said in the meeting:"), out.join("\n"))
}

/// An answer by the AI service, from what was said so far.
pub fn ai_answer(cfg: &Config, m: &Material, question: &str) -> Result<String, String> {
    let lang = if m.lang == "ko" { "Korean" } else { "English" };
    let system = format!("You answer questions about a meeting that is still going on. Answer in {lang}, briefly, in Markdown. Use only the material; name who said it. If it is not in the material, say so.");
    complete(cfg, &system, &format!("{}\n\nQuestion: {question}", material_text(m)), Duration::from_secs(60))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn material(lang: &str) -> Material {
        Material {
            title: "Plan".into(),
            started_at: 1_000,
            now: 1_000 + 30 * 60_000,
            people: vec!["Kim".into(), "Lee".into()],
            lines: vec![
                (1, "Kim".into(), "The release date is the main topic today. The release needs the installer.".into()),
                (2, "Lee".into(), "We decided to ship the release on Friday.".into()),
                (3, "Kim".into(), "Lee will prepare the installer by Thursday.".into()),
                (4, "Lee".into(), "Lunch was nice.".into()),
            ],
            questions: vec![("Is the installer signed?".into(), vec!["Yes".into()])],
            polls: vec![("Friday?".into(), vec![("Yes".into(), 2), ("No".into(), 0)])],
            notes: "Release checklist".into(),
            lang: lang.into(),
        }
    }

    #[test]
    fn builtin_summary_finds_decisions_tasks_and_key_points() {
        let s = builtin_summary(&material("en"));
        assert!(s.contains("## Meeting summary — Plan"), "{s}");
        assert!(s.contains("- Length: 30 min"), "{s}");
        assert!(s.contains("### Decisions\n- We decided to ship the release on Friday. (Lee)"), "{s}");
        assert!(s.contains("- [ ] Lee will prepare the installer by Thursday. (Kim)"), "{s}");
        assert!(s.contains("### Key points\n- The release"), "{s}");
        assert!(!s.split("### Decisions").next().unwrap().contains("Lunch"), "small talk is not a key point: {s}");
        assert!(s.contains("- Friday?: Yes 2 · No 0 (votes 2)"), "{s}");
        assert!(s.contains("Is the installer signed?\n  - Yes"));
        let k = builtin_summary(&Material { lang: "ko".into(), lines: vec![(1, "김".into(), "다음 주 금요일에 배포하기로 결정했습니다.".into()), (2, "이".into(), "설치 파일은 제가 목요일까지 준비하겠습니다.".into())], ..material("ko") });
        assert!(k.contains("### 결정 사항\n- 다음 주 금요일에 배포하기로 결정했습니다. (김)"), "{k}");
        assert!(k.contains("### 할 일\n- [ ] 설치 파일은 제가 목요일까지 준비하겠습니다. (이)"), "{k}");
    }

    #[test]
    fn questions_without_a_service() {
        let mut m = material("ko");
        m.lines = vec![(60_000, "Kim".into(), "예산은 오백만 원으로 합니다".into()), (180_000, "Lee".into(), "점심은 김밥입니다".into()), (240_000, "Kim".into(), "The budget report is due on Friday".into())];
        m.started_at = 0;
        let a = builtin_answer(&m, "예산을 얼마로 정했나요?");
        assert!(a.contains("**Kim** (1분): 예산은") && !a.contains("김밥"), "{a}");
        m.lang = "en".into();
        assert!(builtin_answer(&m, "Who said something about reports?").contains("Friday"));
        assert!(builtin_answer(&m, "unicorn").starts_with("Nothing"));
        assert_eq!(builtin_answer(&m, "What was said so far?"), builtin_summary(&m));
    }

    #[test]
    fn empty_meeting_says_so() {
        let s = builtin_summary(&Material { lang: "en".into(), title: "T".into(), ..Default::default() });
        assert!(s.contains("Nothing was said"));
    }

    #[test]
    fn languages() {
        assert_eq!(lang_of("ko-KR"), "ko");
        assert_eq!(lang_of("typed"), "typed");
        assert!(translate(&Config::default(), "x", "en").is_err(), "no AI service: no translation");
    }
}
