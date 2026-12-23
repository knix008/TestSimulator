//! Contacts as vCard files (3.0 written; 2.1, 3.0 and 4.0 read) and CSV.
use crate::ical::{esc, fold, lines, unescape};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Labeled {
    /// home, work, mobile, other
    pub kind: String,
    pub value: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Contact {
    pub id: String,
    pub uid: String,
    pub name: String,
    pub last_name: String,
    pub first_name: String,
    pub nickname: String,
    pub company: String,
    pub department: String,
    pub job: String,
    pub emails: Vec<Labeled>,
    pub phones: Vec<Labeled>,
    pub addresses: Vec<Labeled>,
    pub web: String,
    pub birthday: String,
    pub notes: String,
    pub categories: Vec<String>,
    pub favorite: bool,
    /// A data: address.
    pub photo: String,
    /// A contact list: its members' addresses.
    pub group: bool,
    pub members: Vec<crate::mime::Person>,
}

fn kind(l: &crate::ical::Line) -> String {
    let t: String = l.params.iter().filter(|p| p.0 == "TYPE").map(|p| p.1.to_lowercase()).collect::<Vec<_>>().join(",");
    ["cell", "mobile", "work", "home", "fax"].iter().find(|k| t.contains(*k)).map(|k| if *k == "cell" { "mobile" } else { k }).unwrap_or("other").to_string()
}

fn value(l: &crate::ical::Line) -> String {
    if !l.param("ENCODING").eq_ignore_ascii_case("QUOTED-PRINTABLE") && !l.params.iter().any(|p| p.1.eq_ignore_ascii_case("QUOTED-PRINTABLE")) {
        return l.value.clone();
    }
    let b = l.value.as_bytes();
    let (mut out, mut i) = (Vec::new(), 0);
    while i < b.len() {
        match (b[i] == b'=').then(|| b.get(i + 1..i + 3).and_then(|h| std::str::from_utf8(h).ok()).and_then(|h| u8::from_str_radix(h, 16).ok())).flatten() {
            Some(n) => { out.push(n); i += 3; }
            None => { out.push(b[i]); i += 1; }
        }
    }
    let charset = encoding_rs::Encoding::for_label(l.param("CHARSET").as_bytes()).unwrap_or(encoding_rs::UTF_8);
    charset.decode(&out).0.into_owned()
}

fn split(s: &str) -> Vec<String> {
    let mut out = vec![String::new()];
    let mut it = s.chars();
    while let Some(c) = it.next() {
        match c {
            '\\' => { let last = out.last_mut().unwrap(); last.push('\\'); last.extend(it.next()); }
            ';' => out.push(String::new()),
            c => out.last_mut().unwrap().push(c),
        }
    }
    out.iter().map(|p| unescape(p).trim().to_string()).collect()
}

pub fn parse(text: &str) -> Vec<Contact> {
    // vCard 2.1 breaks quoted-printable lines with "=" at the end.
    let text = text.replace("=\r\n", "").replace("=\n", "");
    let mut out = Vec::new();
    let mut card: Option<Contact> = None;
    for l in lines(&text) {
        if l.name == "BEGIN" && l.value.eq_ignore_ascii_case("VCARD") {
            card = Some(Contact::default());
            continue;
        }
        if l.name == "END" && l.value.eq_ignore_ascii_case("VCARD") {
            if let Some(mut c) = card.take() {
                if c.name.is_empty() { c.name = if hangul(&c.last_name) { format!("{}{}", c.last_name, c.first_name) } else { format!("{} {}", c.first_name, c.last_name).trim().to_string() }; }
                if c.name.is_empty() { c.name = c.emails.first().map(|e| e.value.clone()).unwrap_or_else(|| c.company.clone()); }
                if c.uid.is_empty() { c.uid = crate::util::random_id(); }
                out.push(c);
            }
            continue;
        }
        let Some(c) = &mut card else { continue };
        let v = value(&l);
        match l.name.as_str() {
            "FN" => c.name = unescape(&v),
            "N" => { let p = split(&v); c.last_name = p.first().cloned().unwrap_or_default(); c.first_name = p.get(1).cloned().unwrap_or_default(); }
            "NICKNAME" => c.nickname = unescape(&v),
            "ORG" => { let p = split(&v); c.company = p.first().cloned().unwrap_or_default(); c.department = p.get(1).cloned().unwrap_or_default(); }
            "TITLE" => c.job = unescape(&v),
            "EMAIL" => c.emails.push(Labeled { kind: kind(&l), value: v.trim().to_string() }),
            "TEL" => c.phones.push(Labeled { kind: kind(&l), value: v.trim_start_matches("tel:").to_string() }),
            "ADR" => c.addresses.push(Labeled { kind: kind(&l), value: split(&v).into_iter().filter(|p| !p.is_empty()).collect::<Vec<_>>().join(", ") }),
            "URL" => c.web = unescape(&v),
            "BDAY" => { let d: String = v.chars().filter(char::is_ascii_digit).take(8).collect(); if d.len() == 8 { c.birthday = format!("{}-{}-{}", &d[..4], &d[4..6], &d[6..]); } }
            "NOTE" => c.notes = unescape(&v),
            "UID" => c.uid = v,
            "CATEGORIES" => c.categories = v.split(',').map(|x| unescape(x.trim())).filter(|x| !x.is_empty()).collect(),
            "KIND" | "X-ADDRESSBOOKSERVER-KIND" => c.group = v.eq_ignore_ascii_case("group"),
            "MEMBER" if v.to_lowercase().starts_with("mailto:") => c.members.push(crate::mime::Person { name: l.param("CN").to_string(), email: v[7..].to_string() }),
            "PHOTO" => {
                if v.starts_with("data:image/") { c.photo = v } else if l.params.iter().any(|p| p.0 == "ENCODING") && v.len() < 3_000_000 {
                    let t = l.param("TYPE").to_lowercase();
                    c.photo = format!("data:image/{};base64,{}", if t.contains("png") { "png" } else { "jpeg" }, v.replace(char::is_whitespace, ""));
                }
            }
            _ => {}
        }
    }
    out
}

fn hangul(s: &str) -> bool {
    s.chars().next().is_some_and(|c| ('가'..='힣').contains(&c))
}

pub fn write(contacts: &[Contact]) -> String {
    let mut out = String::new();
    for c in contacts {
        let mut put = |s: String| out.push_str(&fold(&s));
        put("BEGIN:VCARD".into());
        put("VERSION:3.0".into());
        put(format!("UID:{}", c.uid));
        put(format!("FN:{}", esc(&c.name)));
        put(format!("N:{};{};;;", esc(&c.last_name), esc(&c.first_name)));
        for (k, v) in [("NICKNAME", &c.nickname), ("TITLE", &c.job), ("URL", &c.web), ("BDAY", &c.birthday), ("NOTE", &c.notes)] {
            if !v.is_empty() { put(format!("{k}:{}", esc(v))); }
        }
        if !c.company.is_empty() || !c.department.is_empty() { put(format!("ORG:{};{}", esc(&c.company), esc(&c.department))); }
        let tag = |k: &str| match k { "mobile" => "CELL".to_string(), "" => "OTHER".into(), k => k.to_uppercase() };
        for e in &c.emails { put(format!("EMAIL;TYPE={}:{}", tag(&e.kind), e.value)); }
        for p in &c.phones { put(format!("TEL;TYPE={}:{}", tag(&p.kind), p.value)); }
        for a in &c.addresses { put(format!("ADR;TYPE={}:;;{};;;;", tag(&a.kind), esc(&a.value))); }
        if !c.categories.is_empty() { put(format!("CATEGORIES:{}", c.categories.iter().map(|x| esc(x)).collect::<Vec<_>>().join(","))); }
        if c.group {
            put("X-ADDRESSBOOKSERVER-KIND:group".into());
            for m in &c.members { put(format!("MEMBER;CN=\"{}\":mailto:{}", m.name.replace('"', "'"), m.email)); }
        }
        if let Some((head, data)) = c.photo.split_once(";base64,") { put(format!("PHOTO;ENCODING=b;TYPE={}:{data}", head.trim_start_matches("data:image/").to_uppercase())); }
        put("END:VCARD".into());
    }
    out
}

/// Rows of a CSV file (quotes, commas and line breaks inside quotes).
pub fn csv_rows(text: &str) -> Vec<Vec<String>> {
    let mut rows = vec![vec![String::new()]];
    let mut quoted = false;
    let mut it = text.trim_start_matches('\u{feff}').chars().peekable();
    while let Some(c) = it.next() {
        let cell = rows.last_mut().unwrap().last_mut().unwrap();
        match c {
            '"' if quoted && it.peek() == Some(&'"') => { cell.push('"'); it.next(); }
            '"' => quoted = !quoted,
            ',' if !quoted => rows.last_mut().unwrap().push(String::new()),
            '\n' if !quoted => rows.push(vec![String::new()]),
            '\r' if !quoted => {}
            c => cell.push(c),
        }
    }
    rows.retain(|r| r.iter().any(|c| !c.is_empty()));
    rows
}

/// Contacts from the CSV files the well-known mail programs export (English or Korean headings).
pub fn from_csv(text: &str) -> Vec<Contact> {
    let rows = csv_rows(text);
    let Some(head) = rows.first() else { return Vec::new() };
    let head: Vec<String> = head.iter().map(|h| h.trim().to_lowercase()).collect();
    rows[1..].iter().filter_map(|r| {
        let mut c = Contact { uid: crate::util::random_id(), ..Default::default() };
        for (h, v) in head.iter().zip(r) {
            let v = v.trim();
            if v.is_empty() { continue; }
            let v = v.to_string();
            match h.as_str() {
                "name" | "이름" | "full name" | "display name" | "표시 이름" => c.name = v,
                "first name" | "given name" => c.first_name = v,
                "last name" | "family name" | "성" => c.last_name = v,
                "nickname" | "별명" | "애칭" => c.nickname = v,
                "company" | "organization 1 - name" | "organization name" | "회사" => c.company = v,
                "department" | "organization department" | "부서" => c.department = v,
                "job title" | "organization 1 - title" | "organization title" | "직함" | "직책" => c.job = v,
                "notes" | "메모" => c.notes = v,
                "birthday" | "생일" => c.birthday = v,
                h if (h.contains("e-mail") || h.contains("email") || h.contains("전자 메일") || h.contains("이메일")) && v.contains('@') => c.emails.push(Labeled { kind: "other".into(), value: v }),
                h if h.contains("phone") || h.contains("전화") || h.contains("휴대폰") => if v.chars().any(|c| c.is_ascii_digit()) { c.phones.push(Labeled { kind: if h.contains("mobile") || h.contains("휴대") { "mobile" } else if h.contains("business") { "work" } else { "other" }.into(), value: v }) },
                _ => {}
            }
        }
        if c.name.is_empty() { c.name = if hangul(&c.last_name) { format!("{}{}", c.last_name, c.first_name) } else { format!("{} {}", c.first_name, c.last_name).trim().to_string() }; }
        if c.name.is_empty() { c.name = c.emails.first()?.value.clone(); }
        Some(c)
    }).collect()
}

pub fn to_csv(contacts: &[Contact]) -> String {
    // A cell that starts like a formula would run in a spreadsheet: an apostrophe keeps it text.
    let q = |s: &str| format!("\"{}{}\"", if s.starts_with(['=', '@', '-']) || (s.starts_with('+') && !s[1..].starts_with(|c: char| c.is_ascii_digit())) { "'" } else { "" }, s.replace('"', "\"\""));
    let mut out = String::from("\u{feff}Name,First Name,Last Name,Company,Department,Job Title,E-mail Address,E-mail 2 Address,Mobile Phone,Business Phone,Birthday,Notes\r\n");
    for c in contacts.iter().filter(|c| !c.group) {
        let phone = |k: &str| c.phones.iter().find(|p| p.kind == k).map(|p| p.value.as_str()).unwrap_or("");
        let cells = [&c.name, &c.first_name, &c.last_name, &c.company, &c.department, &c.job, c.emails.first().map(|e| e.value.as_str()).unwrap_or(""), c.emails.get(1).map(|e| e.value.as_str()).unwrap_or(""), phone("mobile"), phone("work"), &c.birthday, &c.notes];
        out.push_str(&(cells.iter().map(|s| q(s)).collect::<Vec<_>>().join(",") + "\r\n"));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn contacts_round_trip_as_vcard() {
        let c = Contact { uid: "1".into(), name: "김하나".into(), last_name: "김".into(), first_name: "하나".into(), company: "회사; 주".into(), department: "개발".into(), job: "팀장".into(), emails: vec![Labeled { kind: "work".into(), value: "a@b.c".into() }], phones: vec![Labeled { kind: "mobile".into(), value: "010-1".into() }], addresses: vec![Labeled { kind: "home".into(), value: "서울시, 종로구".into() }], birthday: "1990-01-02".into(), notes: "a\nb".into(), categories: vec!["친구".into()], photo: "data:image/png;base64,AAAA".into(), ..Default::default() };
        assert_eq!(parse(&write(std::slice::from_ref(&c))), vec![c]);
        let old = parse("BEGIN:VCARD\r\nVERSION:2.1\r\nN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:=EA=B9=80;=ED=95=98=\r\n=EB=82=98\r\nTEL;CELL:010-2\r\nEND:VCARD");
        assert_eq!((old[0].name.as_str(), old[0].phones[0].kind.as_str()), ("김하나", "mobile"));
    }

    #[test]
    fn contacts_csv() {
        let c = from_csv("\u{feff}First Name,Last Name,E-mail Address,Mobile Phone,Notes\r\nAnn,Lee,ann@x.y,010-3,\"a, \"\"b\"\"\nc\"\r\n");
        assert_eq!((c[0].name.as_str(), c[0].emails[0].value.as_str(), c[0].notes.as_str()), ("Ann Lee", "ann@x.y", "a, \"b\"\nc"));
        assert_eq!(from_csv(&to_csv(&c))[0].notes, c[0].notes);
        assert!(to_csv(&[Contact { name: "=cmd".into(), ..Default::default() }]).contains("\"'=cmd\""));
    }
}
