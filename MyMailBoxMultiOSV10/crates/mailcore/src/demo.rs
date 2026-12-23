//! A sample mailbox to look around in without an account: mail, meetings, people, tasks, notes.
//! It lives in an account that belongs to no server and can be deleted like any other.
use crate::engine::{Account, Engine};
use crate::error::Result;
use crate::mime::{build, OutAttachment, Outgoing, Person};
use crate::util::now;
use base64::Engine as _;
use rusqlite::params;
use serde_json::json;
use std::sync::Arc;

/// The address of the sample mailbox.
pub const EMAIL: &str = "me@example.com";

pub fn fill(e: &Arc<Engine>, ko: bool) -> Result<()> {
    if e.accounts()?.iter().any(|a| a.email == EMAIL) { return Ok(()); }
    let l = |k: &'static str, n: &'static str| if ko { k } else { n };
    let me = Person { name: l("나", "Me").into(), email: EMAIL.into() };
    // A POP3 account without a server: its folders are here, nothing is fetched or sent.
    let id = e.save_account(Account { kind: "pop3".into(), name: l("예제 메일함", "Sample mailbox").into(), email: me.email.clone(), display_name: me.name.clone(), color: "#8e4ec6".into(), ..Default::default() }, &json!({}))?;
    let people = [(l("김하나", "Hannah Kim"), "hana@example.com"), (l("이도윤", "Daniel Lee"), "doyun@example.com"), (l("박서연", "Sarah Park"), "seoyeon@example.com"), (l("주간 기술 소식", "Tech Weekly"), "newsletter@news.example.com"), (l("온라인 상점", "Web Shop"), "no-reply@shop.example.com")];
    let hour = 3_600_000i64;
    let t = now();
    #[rustfmt::skip]
    let mails: &[(usize, &str, &str, i64, i64, &str, bool)] = &[
        (0, l("1분기 계획 회의 자료", "Q1 planning material"), l("<p>안녕하세요,</p><p>내일 회의에서 볼 자료를 보내 드립니다. <b>3쪽의 일정표</b>를 먼저 확인해 주세요.</p><ul><li>목표와 지표</li><li>담당자</li><li>예산 초안</li></ul><p>고맙습니다.<br>김하나</p>", "<p>Hello,</p><p>Here is the material for tomorrow's meeting. Please look at the <b>schedule on page 3</b> first.</p><ul><li>Goals and measures</li><li>Owners</li><li>Draft budget</li></ul><p>Thanks,<br>Hannah</p>"), 1, 2, "plan", true),
        (1, l("RE: 디자인 시안 의견", "RE: Design drafts"), l("<p>두 번째 시안이 좋습니다. 색 대비만 조금 더 높여 주세요.</p>", "<p>The second draft works well. Please raise the contrast a little.</p>"), 4, 1, "", true),
        (2, l("점심 어떠세요?", "Lunch?"), l("<p>이번 주 금요일 12시에 시간 괜찮으세요?</p>", "<p>Are you free this Friday at noon?</p>"), 26, 1, "", false),
        (3, l("이번 주 기술 소식: Rust 2단계", "This week: Rust, part two"), l("<h2 style='color:#8e4ec6'>이번 주 소식</h2><p>소유권과 빌림을 그림으로 설명합니다.</p><img src='https://news.example.com/banner.png' width='400' alt='banner'>", "<h2 style='color:#8e4ec6'>This week</h2><p>Ownership and borrowing in pictures.</p><img src='https://news.example.com/banner.png' width='400' alt='banner'>"), 30, 1, "", true),
        (4, l("주문하신 상품이 발송되었습니다", "Your order has been shipped"), l("<p>주문번호 2026-1223 상품이 출발했습니다.</p>", "<p>Order 2026-1223 is on its way.</p>"), 50, 1, "", false),
        (0, l("출장 보고서 검토 부탁드립니다", "Please review the trip report"), l("<p>첨부한 보고서를 이번 주 안에 봐 주세요.</p>", "<p>Please read the attached report this week.</p>"), 75, 1, "report", false),
    ];
    let mut first = String::new();
    for (i, (who, subject, html, ago, importance, file, unread)) in mails.iter().enumerate() {
        let from = Person { name: people[*who].0.into(), email: people[*who].1.into() };
        let mut m = Outgoing { from, to: vec![me.clone()], subject: subject.to_string(), html: html.to_string(), importance: *importance, message_id: format!("demo{i}@example.com"), ..Default::default() };
        if !file.is_empty() { m.attachments.push(OutAttachment { name: format!("{file}.csv"), mime: "text/csv".into(), data: base64::engine::general_purpose::STANDARD.encode("item,owner,date\nA,Hannah,2027-01-04\nB,Daniel,2027-01-11\n"), cid: String::new() }); }
        let raw = build(&m, false, t - ago * hour)?;
        let s = e.store();
        let folder = s.role_folder(id, "inbox").unwrap_or(1);
        let n = s.add_raw(id, folder, &raw, t - ago * hour, if *unread { &[] } else { &["\\Seen"] })?;
        if i == 0 { first = m.message_id.clone(); s.db.execute("UPDATE messages SET flag=1, categories='[\"category-red\"]' WHERE id=?1", params![n])?; }
        if i == 5 { s.db.execute("UPDATE messages SET categories='[\"category-blue\"]' WHERE id=?1", params![n])?; }
        s.met(&m.from, 2)?;
    }
    let answer = Outgoing { from: me.clone(), to: vec![Person { name: people[0].0.into(), email: people[0].1.into() }], subject: format!("RE: {}", mails[0].1), html: l("<p>잘 받았습니다. 내일 뵙겠습니다.</p>", "<p>Got it. See you tomorrow.</p>").into(), importance: 1, message_id: "demo-a@example.com".into(), in_reply_to: first.clone(), references: vec![first], ..Default::default() };
    let raw = build(&answer, false, t - hour / 2)?;
    { let s = e.store(); let sent = s.role_folder(id, "sent").unwrap_or(1); s.add_raw(id, sent, &raw, t, &["\\Seen"])?; }

    let zone = crate::util::local_zone();
    let day = chrono::Utc::now().with_timezone(&crate::ical::zone(&zone)).date_naive();
    let at = |d: i64, h: &str| format!("{}T{h}", day + chrono::Duration::days(d));
    for (title, place, start, end, rule, color) in [
        (l("1분기 계획 회의", "Q1 planning"), l("3층 회의실", "Room 3"), at(1, "10:00"), at(1, "11:30"), "", "category-red"),
        (l("주간 모임", "Weekly meeting"), "", at(0, "15:00"), at(0, "15:30"), "FREQ=WEEKLY", "category-blue"),
        (l("운동", "Workout"), l("체육관", "Gym"), at(2, "19:00"), at(2, "20:00"), "FREQ=WEEKLY;INTERVAL=1", "category-green"),
        (l("점심 약속", "Lunch"), "", at(3, "12:00"), at(3, "13:00"), "", ""),
    ] {
        crate::pim::put_event(e, &crate::ical::Event { title: title.into(), location: place.into(), start, end, rrule: rule.into(), tz: zone.clone(), reminder: -1, show_as: "busy".into(), importance: 1, categories: if color.is_empty() { vec![] } else { vec![color.into()] }, ..Default::default() })?;
    }
    crate::pim::put_event(e, &crate::ical::Event { title: l("휴가", "Holiday").into(), start: (day + chrono::Duration::days(8)).to_string(), end: (day + chrono::Duration::days(11)).to_string(), all_day: true, reminder: -1, show_as: "oof".into(), importance: 1, ..Default::default() })?;
    let s = e.store();
    for (i, p) in people.iter().take(3).enumerate() {
        s.put_item("contact", &json!({ "id": format!("demo-contact-{i}"), "parent": "contacts", "uid": format!("demo-{i}"), "name": p.0, "company": l("예제 회사", "Example Inc."), "job": ([l("기획", "Planning"), l("디자인", "Design"), l("영업", "Sales")][i]), "emails": [{ "kind": "work", "value": p.1 }], "phones": [{ "kind": "mobile", "value": format!("010-0000-000{i}") }], "favorite": i == 0 }), false)?;
    }
    for (i, (title, due, important)) in [(l("회의 자료 읽기", "Read the meeting material"), day, true), (l("보고서 의견 보내기", "Comment on the report"), day + chrono::Duration::days(2), false), (l("여권 갱신", "Renew passport"), day + chrono::Duration::days(20), false)].iter().enumerate() {
        s.put_item("task", &json!({ "parent": "tasks", "title": title, "due": due.to_string(), "important": important, "done": false, "position": i, "steps": [] }), false)?;
    }
    s.put_item("note", &json!({ "text": l("장보기\n- 우유\n- 사과\n- 커피", "Shopping\n- milk\n- apples\n- coffee"), "color": "yellow" }), false)?;
    drop(s);
    for w in ["mail", "calendar", "contacts", "tasks", "notes", "folders"] { e.changed(w); }
    Ok(())
}
