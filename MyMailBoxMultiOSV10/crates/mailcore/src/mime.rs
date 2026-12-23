//! Messages: reading them (headers, text, HTML, attachments) and writing them.
use crate::error::{Error, Result};
use mail_builder::headers::{address::Address as OutAddress, date::Date, raw::Raw, HeaderType};
use mail_builder::mime::{BodyPart, MimePart};
use mail_parser::{Address, HeaderValue, MessageParser, MimeHeaders, PartType};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Person {
    pub name: String,
    pub email: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Headers {
    pub message_id: String,
    pub in_reply_to: String,
    pub references: Vec<String>,
    pub subject: String,
    pub from: Person,
    pub sender: Person,
    pub to: Vec<Person>,
    pub cc: Vec<Person>,
    pub bcc: Vec<Person>,
    pub reply_to: Vec<Person>,
    pub date: i64,
    /// 0 low, 1 normal, 2 high
    pub importance: i64,
    pub sensitivity: String,
    pub unsubscribe: String,
    pub bulk: bool,
    pub auto: bool,
    pub receipt_to: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Attachment {
    pub index: usize,
    pub name: String,
    pub mime: String,
    pub size: usize,
    pub cid: String,
    /// Shown inside the text (a picture the HTML refers to).
    pub inline: bool,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Parsed {
    pub headers: Headers,
    pub text: String,
    pub html: String,
    pub attachments: Vec<Attachment>,
    /// The text/calendar part of a meeting request.
    pub calendar: String,
}

fn people(a: Option<&Address<'_>>) -> Vec<Person> {
    a.map(|a| a.iter().map(|p| Person { name: tidy(p.name().unwrap_or("")), email: tidy(p.address().unwrap_or("")) }).filter(|p| !p.email.is_empty() || !p.name.is_empty()).collect()).unwrap_or_default()
}

/// Control characters out, one line.
fn tidy(s: &str) -> String {
    s.chars().map(|c| if c.is_control() { ' ' } else { c }).collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ")
}

fn ids(v: &HeaderValue<'_>) -> Vec<String> {
    match v {
        HeaderValue::Text(t) => vec![t.to_string()],
        HeaderValue::TextList(l) => l.iter().map(|t| t.to_string()).collect(),
        _ => Vec::new(),
    }
}

fn headers_of(m: &mail_parser::Message<'_>) -> Headers {
    let raw = |name: &str| m.header_raw(name.to_string()).map(tidy).unwrap_or_default();
    let first = |v: Vec<Person>| v.into_iter().next().unwrap_or_default();
    let precedence = raw("Precedence").to_lowercase();
    let list = !raw("List-Id").is_empty() || !raw("List-Unsubscribe").is_empty();
    let auto = raw("Auto-Submitted").to_lowercase();
    let urgency = format!("{} {} {}", raw("Importance"), raw("X-Priority"), raw("Priority")).to_lowercase();
    let references = ids(m.references());
    Headers {
        message_id: m.message_id().unwrap_or("").to_string(),
        in_reply_to: ids(m.in_reply_to()).into_iter().next().unwrap_or_default(),
        references,
        subject: tidy(m.subject().unwrap_or("")),
        from: first(people(m.from())),
        sender: first(people(m.sender())),
        to: people(m.to()),
        cc: people(m.cc()),
        bcc: people(m.bcc()),
        reply_to: people(m.reply_to()),
        date: m.date().filter(|d| d.is_valid()).map(|d| d.to_timestamp() * 1000).unwrap_or(0),
        importance: if urgency.contains("high") || urgency.split(' ').any(|w| w == "1" || w == "2" || w == "urgent") {
            2
        } else if urgency.contains("low") || urgency.split(' ').any(|w| w == "5" || w == "non-urgent") {
            0
        } else {
            1
        },
        sensitivity: raw("Sensitivity"),
        unsubscribe: raw("List-Unsubscribe"),
        bulk: list || precedence == "bulk" || precedence == "list" || precedence == "junk",
        auto: !auto.is_empty() && auto != "no",
        receipt_to: people_text(&raw("Disposition-Notification-To")),
    }
}

fn people_text(s: &str) -> String {
    parse_people(s).into_iter().next().map(|p| p.email).unwrap_or_default()
}

/// Header block only (the message list before the body has been downloaded).
pub fn parse_headers(raw: &[u8]) -> Headers {
    let mut block = raw.to_vec();
    if !raw.windows(4).any(|w| w == b"\r\n\r\n") {
        block.extend_from_slice(b"\r\n\r\n");
    }
    MessageParser::default().parse(&block).map(|m| headers_of(&m)).unwrap_or_default()
}

fn mime_of(part: &mail_parser::MessagePart<'_>) -> String {
    match part.content_type() {
        Some(c) => format!("{}/{}", c.ctype(), c.subtype().unwrap_or("octet-stream")).to_lowercase(),
        None if part.is_message() => "message/rfc822".into(),
        None => "application/octet-stream".into(),
    }
}

pub fn parse(raw: &[u8]) -> Parsed {
    let Some(m) = MessageParser::default().parse(raw) else { return Parsed { text: String::from_utf8_lossy(raw).into_owned(), ..Default::default() } };
    let mut out = Parsed { headers: headers_of(&m), ..Default::default() };
    let html: Vec<String> = (0..m.html_body_count()).filter_map(|i| m.html_part(i as u32)).filter_map(|p| match &p.body {
        PartType::Html(h) => Some(h.to_string()),
        PartType::Text(t) if m.html_body_count() > 1 => Some(text_to_html(t)),
        _ => None,
    }).collect();
    let real_html = m.parts.iter().any(|p| matches!(p.body, PartType::Html(_)));
    out.html = if real_html { html.join("\n") } else { String::new() };
    out.text = (0..m.text_body_count()).filter_map(|i| m.body_text(i)).map(|t| t.into_owned()).collect::<Vec<_>>().join("\n");
    for part in &m.parts {
        if part.content_type().is_some_and(|c| c.ctype().eq_ignore_ascii_case("text") && c.subtype().is_some_and(|s| s.eq_ignore_ascii_case("calendar"))) {
            if let Some(t) = part.text_contents() {
                out.calendar = t.to_string();
            }
        }
    }
    for (index, part) in m.attachments().enumerate() {
        let mime = mime_of(part);
        let cid = part.content_id().unwrap_or("").trim_matches(['<', '>']).to_string();
        let name = part.attachment_name().map(safe_name).filter(|n| !n.is_empty()).unwrap_or_else(|| match &part.body {
            PartType::Message(inner) => format!("{}.eml", safe_name(inner.subject().unwrap_or("message"))),
            _ => format!("{}.{}", if mime.starts_with("image/") { "image" } else { "attachment" }, extension_of(&mime)),
        });
        if mime == "text/calendar" && out.calendar.is_empty() {
            out.calendar = part.text_contents().unwrap_or("").to_string();
        }
        let inline = !cid.is_empty() && out.html.contains(&format!("cid:{cid}"));
        out.attachments.push(Attachment { index, name, mime, size: attachment_bytes(part).len(), cid, inline });
    }
    out
}

fn attachment_bytes<'a>(part: &'a mail_parser::MessagePart<'_>) -> &'a [u8] {
    match &part.body {
        PartType::Message(m) => m.raw_message(),
        _ => part.contents(),
    }
}

pub fn attachment(raw: &[u8], index: usize) -> Result<(Attachment, Vec<u8>)> {
    let parsed = parse(raw);
    let info = parsed.attachments.into_iter().nth(index).ok_or_else(|| Error::new("not-found", "attachment"))?;
    let m = MessageParser::default().parse(raw).ok_or_else(|| Error::new("data", "message"))?;
    let part = m.attachment(index as u32).ok_or_else(|| Error::new("not-found", "attachment"))?;
    // A forwarded message sits inside its parent: cut exactly its own bytes out.
    let bytes = match &part.body {
        PartType::Message(_) => raw.get(part.raw_body_offset() as usize..part.raw_end_offset() as usize).unwrap_or_default().to_vec(),
        _ => attachment_bytes(part).to_vec(),
    };
    Ok((info, bytes))
}

pub fn extension_of(mime: &str) -> &'static str {
    match mime {
        "image/png" => "png",
        "image/jpeg" => "jpg",
        "image/gif" => "gif",
        "image/webp" => "webp",
        "image/svg+xml" => "svg",
        "application/pdf" => "pdf",
        "application/zip" => "zip",
        "text/plain" => "txt",
        "text/html" => "html",
        "text/calendar" => "ics",
        "text/vcard" | "text/x-vcard" => "vcf",
        "message/rfc822" => "eml",
        _ => "bin",
    }
}

pub fn mime_of_name(name: &str) -> &'static str {
    match name.rsplit('.').next().unwrap_or("").to_lowercase().as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "pdf" => "application/pdf",
        "zip" => "application/zip",
        "txt" | "log" | "md" => "text/plain",
        "html" | "htm" => "text/html",
        "csv" => "text/csv",
        "ics" => "text/calendar",
        "vcf" => "text/vcard",
        "eml" => "message/rfc822",
        "mp3" => "audio/mpeg",
        "mp4" => "video/mp4",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "pptx" => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        _ => "application/octet-stream",
    }
}

/// A file name that is only a name: no folders, no control characters, nothing Windows refuses,
/// and no right-to-left override that would disguise "exe".
pub fn safe_name(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or("");
    let cleaned: String = base.chars().filter(|c| !matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}' | '\u{200e}' | '\u{200f}')).map(|c| if c.is_control() || "<>:\"|?*".contains(c) { '_' } else { c }).collect();
    let mut s = cleaned.trim().trim_end_matches('.').chars().take(150).collect::<String>();
    let stem = s.split('.').next().unwrap_or("").to_uppercase();
    if matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL") || (stem.len() == 4 && (stem.starts_with("COM") || stem.starts_with("LPT"))) {
        s.insert(0, '_');
    }
    s
}

pub fn escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

/// Plain text as HTML: lines kept, addresses made into links.
pub fn text_to_html(text: &str) -> String {
    let mut out = String::from("<div style=\"white-space:pre-wrap\">");
    for (i, line) in text.replace("\r\n", "\n").split('\n').enumerate() {
        if i > 0 {
            out.push('\n');
        }
        let mut rest = line;
        while let Some(at) = ["https://", "http://"].iter().filter_map(|p| rest.find(p)).min() {
            out.push_str(&escape(&rest[..at]));
            let end = rest[at..].find(|c: char| c.is_whitespace() || "<>\"".contains(c)).map(|n| at + n).unwrap_or(rest.len());
            let url = rest[at..end].trim_end_matches(['.', ',', ')', ']', ';', '\'']);
            out.push_str(&format!("<a href=\"{0}\">{0}</a>", escape(url)));
            rest = &rest[at + url.len()..];
        }
        out.push_str(&escape(rest));
    }
    out.push_str("</div>");
    out
}

/// HTML as plain text: for previews, search and the text half of a message.
pub fn html_to_text(html: &str) -> String {
    mail_parser::decoders::html::html_to_text(html)
}

pub fn preview(text: &str) -> String {
    let mut out = String::new();
    for word in text.split_whitespace().filter(|w| !w.starts_with("http") && w.chars().any(|c| !matches!(c, '-' | '=' | '_' | '*' | '\u{200b}' | '\u{200c}' | '\u{feff}' | '\u{34f}' | '\u{ad}'))) {
        if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(word);
        if out.chars().count() > 200 {
            break;
        }
    }
    out.chars().take(200).collect()
}

/// Cleans HTML from the outside. `keep_styles` leaves style sheets in: only for the reading pane,
/// where the message sits in a frame of its own that runs no scripts.
pub fn sanitize(html: &str, keep_styles: bool) -> String {
    let mut b = ammonia::Builder::default();
    b.add_tags(["font", "center", "u", "s", "strike", "big", "main", "section", "header", "footer"])
        .add_generic_attributes(["style", "align", "valign", "bgcolor", "color", "width", "height", "border", "dir", "face", "size", "class", "id", "background", "cellpadding", "cellspacing", "role"])
        .add_url_schemes(["cid", "data"])
        .link_rel(Some("noopener noreferrer"))
        .attribute_filter(|tag, name, value| {
            let v = value.trim().to_lowercase();
            // data: only for pictures — never something that opens as a page.
            if v.starts_with("data:") && !(tag == "img" && name == "src" && v.starts_with("data:image/") && !v.starts_with("data:image/svg")) {
                return None;
            }
            Some(value.into())
        });
    if keep_styles {
        b.rm_clean_content_tags(["style"]).add_tags(["style"]);
    } else {
        b.filter_style_properties(["color", "background-color", "font-family", "font-size", "font-weight", "font-style", "text-decoration", "text-align", "margin", "margin-left", "margin-right", "margin-top", "margin-bottom", "padding", "padding-left", "padding-right", "padding-top", "padding-bottom", "border", "border-left", "border-right", "border-top", "border-bottom", "border-collapse", "width", "height", "max-width", "line-height", "white-space", "vertical-align", "list-style-type", "display"].into_iter().collect());
    }
    b.clean(html).to_string()
}

/// "Kim <kim@a.b>, lee@c.d; \"Park, J\" <p@q.r>" → people.
pub fn parse_people(s: &str) -> Vec<Person> {
    let mut parts = vec![String::new()];
    let (mut quoted, mut angle) = (false, false);
    for c in s.chars() {
        match c {
            '"' => quoted = !quoted,
            '<' if !quoted => angle = true,
            '>' if !quoted => angle = false,
            ',' | ';' | '\n' if !quoted && !angle => {
                parts.push(String::new());
                continue;
            }
            _ => {}
        }
        parts.last_mut().unwrap().push(c);
    }
    parts.iter().filter_map(|p| {
        let p = p.trim();
        if p.is_empty() {
            return None;
        }
        Some(match (p.rfind('<'), p.rfind('>')) {
            (Some(a), Some(b)) if a < b => Person { name: tidy(p[..a].trim().trim_matches('"')), email: tidy(&p[a + 1..b]) },
            _ => Person { name: String::new(), email: tidy(p.trim_matches('"')) },
        })
    }).collect()
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct OutAttachment {
    pub name: String,
    pub mime: String,
    /// base64
    pub data: String,
    pub cid: String,
}

/// A message being written.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Outgoing {
    pub account_id: i64,
    pub from: Person,
    pub to: Vec<Person>,
    pub cc: Vec<Person>,
    pub bcc: Vec<Person>,
    pub reply_to: Vec<Person>,
    pub subject: String,
    pub html: String,
    /// Used instead of the HTML when `plain` is set.
    pub text: String,
    pub plain: bool,
    pub attachments: Vec<OutAttachment>,
    pub importance: i64,
    pub sensitivity: String,
    pub read_receipt: bool,
    pub delivery_receipt: bool,
    pub in_reply_to: String,
    pub references: Vec<String>,
    pub message_id: String,
    /// text/calendar with this method (REQUEST, REPLY, CANCEL).
    pub calendar: String,
    pub calendar_method: String,
    pub auto_reply: bool,
}

pub fn new_message_id(address: &str) -> String {
    let domain = address.rsplit('@').next().filter(|d| !d.is_empty() && d.is_ascii()).unwrap_or("mymailbox.local");
    format!("{}@{domain}", crate::util::random_id())
}

/// The finished message. `with_bcc`: only in the copy kept in Drafts, never in what is sent.
pub fn build(m: &Outgoing, with_bcc: bool, now_ms: i64) -> Result<Vec<u8>> {
    use base64::Engine;
    let list = |v: &[Person]| OutAddress::new_list(v.iter().map(|p| OutAddress::new_address(if p.name.is_empty() { None } else { Some(p.name.clone()) }, p.email.clone())).collect::<Vec<_>>());
    let mut b = mail_builder::MessageBuilder::new()
        .message_id(m.message_id.clone())
        .date(Date::new(now_ms / 1000))
        .from((m.from.name.clone(), m.from.email.clone()))
        .subject(m.subject.clone())
        .header("MIME-Version", Raw::new("1.0"))
        .header("X-Mailer", Raw::new("MyMailBox 1.0"));
    if !m.to.is_empty() {
        b = b.to(list(&m.to));
    }
    if !m.cc.is_empty() {
        b = b.cc(list(&m.cc));
    }
    if with_bcc && !m.bcc.is_empty() {
        b = b.bcc(list(&m.bcc));
    }
    if !m.reply_to.is_empty() {
        b = b.reply_to(list(&m.reply_to));
    }
    if !m.in_reply_to.is_empty() {
        b = b.in_reply_to(m.in_reply_to.clone());
    }
    if !m.references.is_empty() {
        b = b.references(m.references.clone());
    }
    if m.importance != 1 {
        let (name, number) = if m.importance > 1 { ("high", "1") } else { ("low", "5") };
        b = b.header("Importance", Raw::new(name)).header("X-Priority", Raw::new(number));
    }
    if matches!(m.sensitivity.as_str(), "Personal" | "Private" | "Company-Confidential") {
        b = b.header("Sensitivity", Raw::new(m.sensitivity.clone()));
    }
    if m.read_receipt {
        b = b.header("Disposition-Notification-To", HeaderType::Address(OutAddress::new_address(None::<String>, m.from.email.clone())));
    }
    if m.auto_reply {
        b = b.header("Auto-Submitted", Raw::new("auto-replied")).header("X-Auto-Response-Suppress", Raw::new("All"));
    }

    let text = if m.plain { m.text.clone() } else { html_to_text(&m.html) };
    let mut parts = vec![MimePart::new("text/plain", BodyPart::Text(text.into()))];
    if !m.plain {
        let page = format!("<!DOCTYPE html><html><head><meta charset=\"utf-8\"></head><body>{}</body></html>", m.html);
        parts.push(MimePart::new("text/html", BodyPart::Text(page.into())));
    }
    if !m.calendar.is_empty() {
        let kind = mail_builder::headers::content_type::ContentType::new("text/calendar").attribute("method", m.calendar_method.clone()).attribute("charset", "utf-8");
        parts.push(MimePart::new(kind, BodyPart::Text(m.calendar.clone().into())));
    }
    let mut body = if parts.len() == 1 { parts.remove(0) } else { MimePart::new("multipart/alternative", parts) };
    let (mut inline, mut files) = (Vec::new(), Vec::new());
    for a in &m.attachments {
        let bytes = base64::engine::general_purpose::STANDARD.decode(a.data.as_bytes()).map_err(|e| Error::new("data", format!("{}: {e}", a.name)))?;
        let mime = if a.mime.is_empty() { mime_of_name(&a.name).to_string() } else { a.mime.clone() };
        if !a.cid.is_empty() && m.html.contains(&format!("cid:{}", a.cid)) {
            inline.push(MimePart::new(mime, BodyPart::Binary(bytes.into())).inline().cid(a.cid.clone()));
        } else {
            files.push(MimePart::new(mime, BodyPart::Binary(bytes.into())).attachment(a.name.clone()));
        }
    }
    if !inline.is_empty() {
        inline.insert(0, body);
        body = MimePart::new("multipart/related", inline);
    }
    if !files.is_empty() {
        files.insert(0, body);
        body = MimePart::new("multipart/mixed", files);
    }
    b.body(body).write_to_vec().map_err(|e| Error::new("data", e))
}

/// Splits an mbox file into messages.
pub fn split_mbox(data: &[u8]) -> Vec<Vec<u8>> {
    let mut out: Vec<Vec<u8>> = Vec::new();
    let mut blank = true;
    for line in data.split_inclusive(|&b| b == b'\n') {
        if blank && line.starts_with(b"From ") {
            out.push(Vec::new());
        } else if let Some(m) = out.last_mut() {
            let quoted = line.iter().position(|&b| b != b'>').is_some_and(|i| i > 0 && line[i..].starts_with(b"From "));
            m.extend_from_slice(if quoted { &line[1..] } else { line });
        }
        blank = line == b"\n" || line == b"\r\n";
    }
    out.retain(|m| m.len() > 10);
    out
}

pub fn to_mbox(messages: &[(String, i64, Vec<u8>)]) -> Vec<u8> {
    let mut out = Vec::new();
    for (from, date, raw) in messages {
        let when = chrono::DateTime::from_timestamp_millis(*date).unwrap_or_default().format("%a %b %e %H:%M:%S %Y");
        out.extend(format!("From {} {when}\n", if from.is_empty() { "MAILER-DAEMON" } else { from }).bytes());
        for line in raw.split_inclusive(|&b| b == b'\n') {
            let at = line.iter().position(|&b| b != b'>').unwrap_or(0);
            if line[at..].starts_with(b"From ") {
                out.push(b'>');
            }
            out.extend_from_slice(line);
        }
        out.extend_from_slice(b"\n\n");
    }
    out
}

/// All headers as the server delivered them, for the "message source" window.
pub fn header_map(raw: &[u8]) -> HashMap<String, String> {
    MessageParser::default().parse(raw).map(|m| m.headers_raw().map(|(k, v)| (k.to_string(), v.trim().to_string())).collect()).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> Outgoing {
        use base64::Engine;
        let b64 = |s: &[u8]| base64::engine::general_purpose::STANDARD.encode(s);
        Outgoing {
            from: Person { name: "김하나".into(), email: "hana@example.com".into() },
            to: vec![Person { name: "이둘, 부장".into(), email: "dul@example.com".into() }],
            bcc: vec![Person { name: String::new(), email: "secret@example.com".into() }],
            subject: "회의 자료를 보냅니다 📎".into(),
            html: "<p>안녕하세요 <b>세계</b></p><img src=\"cid:pic1\">".into(),
            attachments: vec![
                OutAttachment { name: "보고서.txt".into(), mime: String::new(), data: b64("내용".as_bytes()), cid: String::new() },
                OutAttachment { name: "p.png".into(), mime: "image/png".into(), data: b64(b"\x89PNG"), cid: "pic1".into() },
            ],
            importance: 2,
            message_id: "x1@example.com".into(),
            in_reply_to: "x0@example.com".into(),
            references: vec!["r0@example.com".into(), "x0@example.com".into()],
            read_receipt: true,
            ..Default::default()
        }
    }

    #[test]
    fn mime_message_round_trip() {
        let raw = build(&sample(), false, 1_766_000_000_000).unwrap();
        assert!(!String::from_utf8_lossy(&raw).contains("secret@"), "Bcc must not be sent");
        let p = parse(&raw);
        assert_eq!(p.headers.subject, "회의 자료를 보냅니다 📎");
        assert_eq!(p.headers.from.name, "김하나");
        assert_eq!(p.headers.to[0].name, "이둘, 부장");
        assert_eq!(p.headers.message_id, "x1@example.com");
        assert_eq!(p.headers.references.len(), 2);
        assert_eq!(p.headers.importance, 2);
        assert_eq!(p.headers.receipt_to, "hana@example.com");
        assert_eq!(p.headers.date, 1_766_000_000_000);
        assert!(p.html.contains("<b>세계</b>") && p.text.contains("안녕하세요"));
        let file = p.attachments.iter().find(|a| a.name == "보고서.txt").unwrap();
        assert!(!file.inline);
        assert_eq!(attachment(&raw, file.index).unwrap().1, "내용".as_bytes());
        assert!(p.attachments.iter().any(|a| a.inline && a.cid == "pic1"));
        assert!(!parse(&build(&sample(), true, 0).unwrap()).headers.bcc.is_empty());
    }

    #[test]
    fn mime_korean_charsets_are_read() {
        let (bytes, _, _) = encoding_rs::EUC_KR.encode("안녕하세요 메일입니다");
        let mut raw = b"From: a@b.c\r\nSubject: =?euc-kr?B?vsiz58fPvLy/5A==?=\r\nContent-Type: text/plain; charset=euc-kr\r\nContent-Transfer-Encoding: 8bit\r\n\r\n".to_vec();
        raw.extend_from_slice(&bytes);
        let p = parse(&raw);
        assert_eq!(p.headers.subject, "안녕하세요");
        assert!(p.text.contains("안녕하세요 메일입니다"));
    }

    #[test]
    fn mime_html_from_outside_is_cleaned() {
        let dirty = "<style>p{color:red}</style><script>alert(1)</script><p onclick=\"x()\" style=\"color:red;position:fixed\">hi<a href=\"javascript:alert(1)\">x</a><img src=\"data:image/svg+xml,<svg onload=1>\" onerror=\"y()\"><iframe src=\"//e\"></iframe><form action=\"//e\"><input></form></p><base href=\"//e\"><meta http-equiv=refresh content=0>";
        for keep in [true, false] {
            let c = sanitize(dirty, keep);
            for bad in ["script", "onclick", "onerror", "javascript", "iframe", "<form", "<base", "<meta", "svg"] {
                assert!(!c.contains(bad), "{bad} in {c}");
            }
            assert_eq!(c.contains("<style>"), keep);
        }
        assert!(!sanitize(dirty, false).contains("position"));
    }

    #[test]
    fn mime_names_cannot_leave_their_folder() {
        assert_eq!(safe_name("../../etc/passwd"), "passwd");
        assert_eq!(safe_name("C:\\x\\a?.txt"), "a_.txt");
        assert_eq!(safe_name("CON.txt"), "_CON.txt");
        assert_eq!(safe_name("photo\u{202e}gpj.exe"), "photogpj.exe");
    }

    #[test]
    fn mime_people_and_mbox() {
        let p = parse_people("\"Park, J\" <p@q.r>; lee@c.d,\n 김 <k@x.y>");
        assert_eq!(p.len(), 3);
        assert_eq!((p[0].name.as_str(), p[2].email.as_str()), ("Park, J", "k@x.y"));
        let one = b"Subject: a\r\n\r\nFrom here on\r\n".to_vec();
        let box_ = to_mbox(&[("a@b".into(), 0, one.clone()), ("c@d".into(), 0, one.clone())]);
        let back = split_mbox(&box_);
        assert_eq!(back.len(), 2);
        assert!(back[0].starts_with(&one));
    }

    #[test]
    fn mime_broken_messages_do_not_panic() {
        for raw in [&b""[..], b"\0\0\0", b"Content-Type: multipart/mixed; boundary=x\r\n\r\n--x\r\n--x\r\n", b"Subject: =?utf-8?B?!!!?=\r\n\r\n", b"From: <<<>>>,,\r\nDate: nonsense\r\n\r\nx"] {
            let _ = parse(raw);
            let _ = parse_headers(raw);
        }
    }
}
