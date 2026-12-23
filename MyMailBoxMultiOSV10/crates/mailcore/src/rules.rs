//! Mail that has just come in: junk, the user's rules, focused or other, automatic replies,
//! meeting answers — and the notice on the screen.
use crate::actions;
use crate::engine::{Account, Engine};
use crate::error::Result;
use crate::mime::{Outgoing, Parsed};
use crate::store::Message;
use crate::util::now;
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::sync::Arc;

pub fn arrived(e: &Arc<Engine>, a: &Account, ids: &[i64]) -> Result<()> {
    let rules = e.store().items("rule", "")?;
    let senders = e.store().items("sender", "")?;
    let settings = e.settings();
    let mut news = Vec::new();
    for &id in ids {
        let Ok(m) = e.store().message(id) else { continue };
        let Some(raw) = e.store().raw(id)? else { continue };
        let p = crate::mime::parse(&raw);
        crate::pim::meeting_mail(e, &p)?;
        let of = |what: &str| senders.iter().find(|s| s[what].is_string() && matches_sender(s["email"].as_str().unwrap_or(""), &m.from_email)).and_then(|s| s[what].as_str().map(String::from)).unwrap_or_default();
        let junk = of("junk");
        let known = e.my_addresses().contains(&m.from_email) || e.store().db.query_row("SELECT used FROM people WHERE email=?1", [&m.from_email], |r| r.get::<_, i64>(0)).optional()?.unwrap_or(0) >= 5;
        let level = settings["junkLevel"].as_str().unwrap_or("low").to_string();
        let score = if junk == "safe" || known || level == "off" { 0.0 } else if junk == "block" { 1.0 } else { junk_score(e, &m, &p)? };
        if score >= if level == "high" { 0.8 } else { 0.97 } {
            actions::by_role(e, &[id], "junk")?;
            continue;
        }
        let focus = of("focus");
        if !focus.is_empty() { actions::update(e, &[id], &json!({ "other": focus == "other" }))?; }
        let quiet = apply(e, a, &m, &p, &rules)?;
        let Ok(after) = e.store().message(id) else { continue };
        auto_reply(e, a, &after, &p)?;
        if !after.seen && !quiet && !is_ignored(e, &after)? { news.push(json!({ "id": id, "from": if m.from_name.is_empty() { &m.from_email } else { &m.from_name }, "subject": m.subject, "preview": after.preview, "other": after.other })); }
        for p in [&m.headers.from] { e.store().met(p, 0)?; }
    }
    if !news.is_empty() { e.bus.send(json!({ "type": "newMail", "accountId": a.id, "messages": news })); }
    Ok(())
}

/// A conversation the user no longer wants to see: new parts of it go straight to the deleted items.
fn is_ignored(e: &Engine, m: &Message) -> Result<bool> {
    let ignored = e.store().items("ignored", "")?.iter().any(|i| i["thread"].as_str() == Some(&m.thread));
    if ignored { actions::by_role(e, &[m.id], "trash")?; }
    Ok(ignored)
}

/// "a@b.c" or a whole domain "b.c" / "@b.c" (and what is below it).
pub fn matches_sender(pattern: &str, email: &str) -> bool {
    let p = pattern.trim().trim_start_matches('@').to_lowercase();
    if p.is_empty() { return false; }
    if pattern.trim_start_matches('@').contains('@') { return p == email; }
    let domain = email.rsplit('@').next().unwrap_or("");
    domain == p || domain.ends_with(&format!(".{p}"))
}

fn condition(c: &Value, a: &Account, m: &Message, p: &Parsed, mine: &[String]) -> bool {
    let value = c["value"].as_str().map(String::from).unwrap_or_else(|| c["value"].as_i64().map(|n| n.to_string()).unwrap_or_default());
    let words: Vec<String> = value.split([';', '\n']).map(|w| w.trim().to_lowercase()).filter(|w| !w.is_empty()).collect();
    let people = |l: &[crate::mime::Person]| l.iter().map(|p| format!("{} {}", p.name, p.email)).collect::<Vec<_>>().join(" ");
    let text = |t: String| {
        let t = t.to_lowercase();
        match c["op"].as_str().unwrap_or("contains") {
            "is" => words.iter().any(|w| t.trim() == w || t.split_whitespace().any(|x| x == w)),
            "starts" => words.iter().any(|w| t.trim().starts_with(w)),
            "ends" => words.iter().any(|w| t.trim().ends_with(w)),
            "not" => !words.iter().any(|w| t.contains(w)),
            _ => words.iter().any(|w| t.contains(w)),
        }
    };
    let me = |l: &[crate::mime::Person]| l.iter().any(|p| mine.contains(&p.email.to_lowercase()));
    match c["field"].as_str().unwrap_or("") {
        "from" => text(format!("{} {}", m.from_name, m.from_email)),
        "to" => text(people(&m.headers.to)),
        "cc" => text(people(&m.headers.cc)),
        "recipients" => text(format!("{} {}", people(&m.headers.to), people(&m.headers.cc))),
        "subject" => text(m.subject.clone()),
        "body" => text(if p.text.is_empty() { crate::mime::html_to_text(&p.html) } else { p.text.clone() }),
        "file" => text(p.attachments.iter().map(|a| a.name.as_str()).collect::<Vec<_>>().join(" ")),
        "hasAttachment" => m.attachments > 0,
        "important" => m.importance == 2,
        "meeting" => m.meeting,
        "list" => m.headers.bulk,
        "toMe" => me(&m.headers.to),
        "ccMe" => me(&m.headers.cc),
        "onlyMe" => m.headers.to.len() == 1 && m.headers.cc.is_empty() && me(&m.headers.to),
        "larger" => m.size > value.parse::<i64>().unwrap_or(i64::MAX >> 10) * 1024,
        "account" => a.id.to_string() == value,
        "all" => true,
        _ => false,
    }
}

pub fn matches(rule: &Value, a: &Account, m: &Message, p: &Parsed, mine: &[String]) -> bool {
    let empty = Vec::new();
    let conditions = rule["conditions"].as_array().unwrap_or(&empty);
    let mut hits = conditions.iter().map(|c| condition(c, a, m, p, mine));
    let yes = !conditions.is_empty() && if rule["match"] == "any" { hits.any(|x| x) } else { hits.all(|x| x) };
    yes && !rule["exceptions"].as_array().unwrap_or(&empty).iter().any(|c| condition(c, a, m, p, mine))
}

/// Runs the rules on a message; true: no notice on the screen for it.
pub fn apply(e: &Arc<Engine>, a: &Account, m: &Message, p: &Parsed, rules: &[Value]) -> Result<bool> {
    let mine = e.my_addresses();
    let mut quiet = false;
    for r in rules.iter().filter(|r| r["enabled"] != false && (r["accountId"].as_i64().unwrap_or(0) == 0 || r["accountId"].as_i64() == Some(a.id))) {
        if !matches(r, a, m, p, &mine) { continue; }
        let empty = Vec::new();
        for x in r["actions"].as_array().unwrap_or(&empty) {
            let ids = [m.id];
            let value = &x["value"];
            let done = match x["kind"].as_str().unwrap_or("") {
                "move" => actions::mv(e, &ids, value.as_i64().unwrap_or(0)).map(|_| ()),
                "copy" => actions::copy(e, &ids, value.as_i64().unwrap_or(0)),
                "delete" => { quiet = true; actions::delete(e, &ids, false).map(|_| ()) }
                "junk" => { quiet = true; actions::by_role(e, &ids, "junk").map(|_| ()) }
                "archive" => actions::by_role(e, &ids, "archive").map(|_| ()),
                "read" => actions::update(e, &ids, &json!({ "seen": true })),
                "flag" => actions::update(e, &ids, &json!({ "flag": 1 })),
                "pin" => actions::update(e, &ids, &json!({ "pinned": true })),
                "category" => actions::update(e, &ids, &json!({ "addCategory": value })),
                "importance" => actions::update(e, &ids, &json!({ "importance": value })),
                "forward" => forward(e, a, m, p, value.as_str().unwrap_or("")),
                "quiet" => { quiet = true; Ok(()) }
                _ => Ok(()),
            };
            if let Err(x) = done { e.bus.send(json!({ "type": "warning", "accountId": a.id, "text": format!("{}: {}", r["name"].as_str().unwrap_or(""), x.detail) })); }
        }
        if r["stop"] == true { break; }
    }
    Ok(quiet)
}

fn forward(e: &Engine, a: &Account, m: &Message, p: &Parsed, to: &str) -> Result<()> {
    // Never answer a machine with a machine: that is how mail loops start.
    if m.headers.auto { return Ok(()); }
    use base64::Engine as _;
    let raw = e.store().raw(m.id)?.unwrap_or_default();
    let body = if p.html.is_empty() { crate::mime::text_to_html(&p.text) } else { crate::mime::sanitize(&p.html, false) };
    e.send_own(a.id, Outgoing {
        to: crate::mime::parse_people(to), subject: format!("FW: {}", m.subject), html: body, importance: 1, auto_reply: true,
        attachments: p.attachments.iter().filter_map(|x| crate::mime::attachment(&raw, x.index).ok()).map(|(i, b)| crate::mime::OutAttachment { name: i.name, mime: i.mime, data: base64::engine::general_purpose::STANDARD.encode(b), cid: i.cid }).collect(), ..Default::default()
    }).map(|_| ())
}

/// "I am away": once to each sender, never to lists or machines.
fn auto_reply(e: &Engine, a: &Account, m: &Message, p: &Parsed) -> Result<()> {
    let o = e.store().kv("away");
    let t = now();
    let on = o["enabled"] == true && o["from"].as_i64().unwrap_or(0) <= t && o["to"].as_i64().filter(|x| *x > 0).is_none_or(|x| t <= x);
    let mine = e.my_addresses();
    let to_me = m.headers.to.iter().chain(&m.headers.cc).any(|x| mine.contains(&x.email.to_lowercase()));
    if !on || !to_me || m.headers.bulk || m.headers.auto || mine.contains(&m.from_email) || crate::store::no_reply(&m.from_email) || !m.from_email.contains('@') { return Ok(()); }
    let contact = e.store().items("contact", "")?.iter().any(|c| c["emails"].as_array().is_some_and(|l| l.iter().any(|x| x["value"].as_str().is_some_and(|v| v.eq_ignore_ascii_case(&m.from_email)))));
    if o["onlyContacts"] == true && !contact { return Ok(()); }
    let since = o["from"].as_i64().unwrap_or(0).max(t - 7 * 86_400_000);
    let before: Option<i64> = e.store().db.query_row("SELECT at FROM replied WHERE account_id=?1 AND email=?2", params![a.id, m.from_email], |r| r.get(0)).optional()?;
    if before.is_some_and(|b| b >= since) { return Ok(()); }
    e.store().db.execute("INSERT OR REPLACE INTO replied(account_id, email, at) VALUES(?1,?2,?3)", params![a.id, m.from_email, t])?;
    let subject = o["subject"].as_str().filter(|s| !s.is_empty()).map(String::from).unwrap_or_else(|| format!("RE: {}", m.subject));
    e.send_own(a.id, Outgoing { to: vec![p.headers.from.clone()], subject, html: crate::mime::sanitize(o["html"].as_str().unwrap_or(""), false), importance: 1, auto_reply: true, in_reply_to: m.message_id.clone(), references: vec![m.message_id.clone()], ..Default::default() }).map(|_| ())
}

// ───────────────────────── junk: learns from what the user calls junk (naive Bayes)

fn words(m: &Message, p: &Parsed) -> HashSet<String> {
    let body = if p.text.is_empty() { crate::mime::html_to_text(&p.html) } else { p.text.clone() };
    let mut out: HashSet<String> = format!("{} {}", m.subject, body.chars().take(20_000).collect::<String>()).to_lowercase().split(|c: char| !c.is_alphanumeric()).filter(|w| (2..=24).contains(&w.chars().count())).take(3000).map(String::from).collect();
    out.insert(format!("@{}", m.from_email.rsplit('@').next().unwrap_or("")));
    if m.headers.bulk { out.insert("#list".into()); }
    if p.html.matches("<img").count() > 5 { out.insert("#pictures".into()); }
    out
}

pub fn learn(e: &Engine, id: i64, junk: bool) -> Result<()> {
    let m = e.store().message(id)?;
    let Some(raw) = e.store().raw(id)? else { return Ok(()) };
    let p = crate::mime::parse(&raw);
    let s = e.store();
    let tx = s.db.unchecked_transaction()?;
    for w in words(&m, &p).into_iter().chain(["\u{1}all".to_string()]) {
        tx.execute("INSERT INTO words(word, junk, good) VALUES(?1,?2,?3) ON CONFLICT(word) DO UPDATE SET junk=junk+?2, good=good+?3", params![w, junk as i64, !junk as i64])?;
    }
    tx.commit()?;
    Ok(())
}

/// 0 (good) … 1 (junk). Needs some of both before it dares to judge.
pub fn junk_score(e: &Engine, m: &Message, p: &Parsed) -> Result<f64> {
    if e.store().raw(m.id)?.is_some_and(|r| crate::mime::header_map(&r).iter().any(|(k, v)| k.eq_ignore_ascii_case("X-Spam-Flag") && v.eq_ignore_ascii_case("yes"))) { return Ok(1.0); }
    let s = e.store();
    let (j, g): (f64, f64) = s.db.query_row("SELECT junk, good FROM words WHERE word='\u{1}all'", [], |r| Ok((r.get(0)?, r.get(1)?))).optional()?.unwrap_or((0.0, 0.0));
    if j < 5.0 || g < 5.0 { return Ok(0.0); }
    let mut q = s.db.prepare_cached("SELECT junk, good FROM words WHERE word=?1")?;
    let mut odds: Vec<f64> = Vec::new();
    for w in words(m, p) {
        if let Some((a, b)) = q.query_row([w], |r| Ok((r.get::<_, f64>(0)?, r.get::<_, f64>(1)?))).optional()? {
            if a + b >= 2.0 { odds.push(((a + 0.5) / (j + 1.0)).ln() - ((b + 0.5) / (g + 1.0)).ln()); }
        }
    }
    // The words that say the most decide.
    odds.sort_by(|a, b| b.abs().total_cmp(&a.abs()));
    let sum: f64 = odds.iter().take(20).sum();
    Ok(1.0 / (1.0 + (-sum).exp()))
}
