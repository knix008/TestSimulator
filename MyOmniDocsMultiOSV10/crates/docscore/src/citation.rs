//! Citations and the bibliography (the DOCX layout's References → Citations & Bibliography).
//!
//! A document keeps its sources (`Document::sources`) and a citation style (`citation_style`:
//! apa, mla, chicago or ieee). A citation in the text is a field `cite:Tag` (or `cite:Tag:pages`,
//! "12–14" for the pages cited); the bibliography is a table-of-contents block labelled
//! `:bibliography`. The text a citation shows and the bibliography's entries are made here, for
//! every writer and for the editor (api `citations`).

use crate::model::{Document, Inline, Source};

/// The label of a table of contents block that is a bibliography.
pub const BIBLIOGRAPHY: &str = ":bibliography";

pub const STYLES: [&str; 4] = ["apa", "mla", "chicago", "ieee"];

/// A citation field: `cite:Tag` or `cite:Tag:12-14` → (tag, pages).
pub fn cite_field(field: &str) -> Option<(&str, &str)> {
    let rest = field.strip_prefix("cite:")?;
    let mut parts = rest.splitn(2, ':');
    let tag = parts.next().unwrap_or("").trim();
    (!tag.is_empty()).then(|| (tag, parts.next().unwrap_or("").trim()))
}

/// One author: (last name, first names).
fn person(name: &str) -> (String, String) {
    let name = name.trim();
    if let Some((last, first)) = name.split_once(',') {
        return (last.trim().to_string(), first.trim().to_string());
    }
    // A Korean, Chinese or Japanese name written as one word stays whole.
    match name.rsplit_once(' ') {
        Some((first, last)) => (last.trim().to_string(), first.trim().to_string()),
        None => (name.to_string(), String::new()),
    }
}

/// The authors of a source ("Smith, John; Jane Doe" → [(Smith, John), (Doe, Jane)]).
pub fn authors(source: &Source) -> Vec<(String, String)> {
    source.author.split(';').map(str::trim).filter(|a| !a.is_empty()).map(person).collect()
}

fn initials(first: &str) -> String {
    first.split([' ', '-']).filter(|w| !w.is_empty()).map(|w| format!("{}.", w.chars().next().unwrap_or(' '))).collect::<Vec<_>>().join(" ")
}

/// The names in a citation: Smith; Smith & Doe (APA) / Smith and Doe; Smith et al.
fn cite_names(source: &Source, style: &str) -> String {
    let list = authors(source);
    let and = if style == "apa" { "&" } else { "and" };
    match list.as_slice() {
        [] => if source.title.is_empty() { source.tag.clone() } else { source.title.clone() },
        [(a, _)] => a.clone(),
        [(a, _), (b, _)] => format!("{a} {and} {b}"),
        [(a, _), ..] => format!("{a} et al."),
    }
}

/// The sources the document cites, in the order of their first citation.
pub fn cited_tags(doc: &Document) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for p in doc.paragraphs() {
        for inline in &p.inlines {
            if let Inline::Field { field } = inline {
                if let Some((tag, _)) = cite_field(field) {
                    if !out.iter().any(|t| t == tag) {
                        out.push(tag.to_string());
                    }
                }
            }
        }
    }
    out
}

/// The text of one citation in a style; `order` is the cited tags in order (for IEEE's numbers).
pub fn citation_text(sources: &[Source], style: &str, order: &[String], tag: &str, pages: &str) -> String {
    let Some(source) = sources.iter().find(|s| s.tag == tag) else { return format!("({tag}?)") };
    let year = if source.year.is_empty() { "n.d.".to_string() } else { source.year.clone() };
    let names = cite_names(source, style);
    match style {
        "ieee" => {
            let n = order.iter().position(|t| t == tag).map_or(0, |i| i + 1);
            if pages.is_empty() { format!("[{n}]") } else { format!("[{n}, p. {pages}]") }
        }
        "mla" => if pages.is_empty() { format!("({names})") } else { format!("({names} {pages})") },
        "chicago" => if pages.is_empty() { format!("({names} {year})") } else { format!("({names} {year}, {pages})") },
        _ => {
            if pages.is_empty() {
                format!("({names}, {year})")
            } else {
                let p = if pages.contains(['-', '–', ',']) { "pp." } else { "p." };
                format!("({names}, {year}, {p} {pages})")
            }
        }
    }
}

/// The citation a field shows in its document.
pub fn field_citation(doc: &Document, field: &str) -> String {
    let Some((tag, pages)) = cite_field(field) else { return String::new() };
    citation_text(&doc.sources, style_of(doc), &cited_tags(doc), tag, pages)
}

pub fn style_of(doc: &Document) -> &str {
    if STYLES.contains(&doc.citation_style.as_str()) { doc.citation_style.as_str() } else { "apa" }
}

fn join_names(list: &[String], and: &str) -> String {
    match list {
        [] => String::new(),
        [a] => a.clone(),
        [a, b] => format!("{a}{and}{b}"),
        _ => format!("{}{and}{}", list[..list.len() - 1].join(", "), list[list.len() - 1]),
    }
}

/// One bibliography entry (plain text) in a style.
pub fn entry(source: &Source, style: &str, number: usize) -> String {
    let people = authors(source);
    let year = if source.year.is_empty() { "n.d.".to_string() } else { source.year.clone() };
    let end = |s: String| if s.ends_with(['.', '?', '!']) { s } else { format!("{s}.") };
    let periodical = !source.journal.is_empty() && matches!(source.kind.as_str(), "article" | "website");
    let pub_place = match (source.city.is_empty(), source.publisher.is_empty()) {
        (false, false) => format!("{}: {}", source.city, source.publisher),
        (true, false) => source.publisher.clone(),
        (false, true) => source.city.clone(),
        _ => String::new(),
    };
    let vol = |prefix_vol: &str, prefix_no: &str| {
        let mut v = String::new();
        if !source.volume.is_empty() {
            v.push_str(&format!("{prefix_vol}{}", source.volume));
        }
        if !source.issue.is_empty() {
            v.push_str(&format!("{prefix_no}{}", source.issue));
        }
        v
    };
    let mut parts: Vec<String> = Vec::new();
    match style {
        "ieee" => {
            let names: Vec<String> = people.iter().map(|(l, f)| if f.is_empty() { l.clone() } else { format!("{} {l}", initials(f)) }).collect();
            let names = join_names(&names, if people.len() > 2 { ", and " } else { " and " });
            let mut s = format!("[{number}] ");
            if !names.is_empty() {
                s.push_str(&format!("{names}, "));
            }
            if periodical {
                s.push_str(&format!("\u{201c}{},\u{201d} {}", source.title, source.journal));
                let v = vol(", vol. ", ", no. ");
                s.push_str(&v);
                if !source.pages.is_empty() {
                    s.push_str(&format!(", pp. {}", source.pages));
                }
                s.push_str(&format!(", {year}"));
            } else {
                s.push_str(&source.title);
                if !pub_place.is_empty() {
                    s.push_str(&format!(". {pub_place}"));
                }
                s.push_str(&format!(", {year}"));
            }
            if !source.url.is_empty() {
                s.push_str(&format!(". [Online]. Available: {}", source.url));
            }
            return end(s);
        }
        "mla" => {
            let names: Vec<String> = people.iter().enumerate().map(|(i, (l, f))| if f.is_empty() { l.clone() } else if i == 0 { format!("{l}, {f}") } else { format!("{f} {l}") }).collect();
            let names = if people.len() > 2 { format!("{}, et al", names[0]) } else { join_names(&names, ", and ") };
            if !names.is_empty() {
                parts.push(end(names));
            }
            if periodical {
                parts.push(format!("\u{201c}{}.\u{201d}", source.title.trim_end_matches('.')));
                let mut s = source.journal.clone();
                let v = vol(", vol. ", ", no. ");
                s.push_str(&v);
                s.push_str(&format!(", {year}"));
                if !source.pages.is_empty() {
                    s.push_str(&format!(", pp. {}", source.pages));
                }
                parts.push(end(s));
            } else {
                parts.push(end(source.title.clone()));
                let mut s = source.publisher.clone();
                if !s.is_empty() {
                    s.push_str(", ");
                }
                s.push_str(&year);
                parts.push(end(s));
            }
        }
        "chicago" => {
            let names: Vec<String> = people.iter().enumerate().map(|(i, (l, f))| if f.is_empty() { l.clone() } else if i == 0 { format!("{l}, {f}") } else { format!("{f} {l}") }).collect();
            let names = join_names(&names, if people.len() > 2 { ", and " } else { " and " });
            if !names.is_empty() {
                parts.push(end(names));
            }
            parts.push(end(year.clone()));
            if periodical {
                parts.push(format!("\u{201c}{}.\u{201d}", source.title.trim_end_matches('.')));
                let mut s = source.journal.clone();
                if !source.volume.is_empty() {
                    s.push_str(&format!(" {}", source.volume));
                }
                if !source.issue.is_empty() {
                    s.push_str(&format!(" ({})", source.issue));
                }
                if !source.pages.is_empty() {
                    s.push_str(&format!(": {}", source.pages));
                }
                parts.push(end(s));
            } else {
                parts.push(end(source.title.clone()));
                if !pub_place.is_empty() {
                    parts.push(end(pub_place));
                }
            }
        }
        _ => {
            let names: Vec<String> = people.iter().map(|(l, f)| if f.is_empty() { l.clone() } else { format!("{l}, {}", initials(f)) }).collect();
            let names = join_names(&names, if people.len() > 1 { ", & " } else { "" });
            if !names.is_empty() {
                parts.push(names.trim_end_matches('.').to_string() + ".");
            }
            parts.push(format!("({year})."));
            if periodical {
                parts.push(end(source.title.clone()));
                let mut s = source.journal.clone();
                if !source.volume.is_empty() {
                    s.push_str(&format!(", {}", source.volume));
                }
                if !source.issue.is_empty() {
                    s.push_str(&format!("({})", source.issue));
                }
                if !source.pages.is_empty() {
                    s.push_str(&format!(", {}", source.pages));
                }
                parts.push(end(s));
            } else {
                parts.push(end(source.title.clone()));
                if !source.publisher.is_empty() {
                    parts.push(end(source.publisher.clone()));
                }
            }
        }
    }
    let mut out = parts.into_iter().filter(|p| p != ".").collect::<Vec<_>>().join(" ");
    if !source.url.is_empty() {
        out.push_str(&format!(" {}", source.url));
    }
    out
}

/// The bibliography: the cited sources (all of them when none is cited yet), alphabetical, or in
/// citation order for IEEE.
pub fn bibliography(sources: &[Source], style: &str, order: &[String]) -> Vec<String> {
    let mut list: Vec<&Source> = if order.is_empty() { sources.iter().collect() } else { order.iter().filter_map(|t| sources.iter().find(|s| &s.tag == t)).collect() };
    if style != "ieee" {
        let key = |s: &Source| authors(s).first().map(|(l, f)| format!("{l} {f}")).unwrap_or_else(|| s.title.clone()).to_lowercase();
        list.sort_by_key(|s| key(s));
    }
    list.iter().enumerate().map(|(i, s)| entry(s, style, i + 1)).collect()
}

/// The bibliography of a document.
pub fn document_bibliography(doc: &Document) -> Vec<String> {
    bibliography(&doc.sources, style_of(doc), &cited_tags(doc))
}

/// A tag for a new source: the first author's last name (or the title) and the year, made unique.
pub fn new_tag(sources: &[Source], source: &Source) -> String {
    let base: String = authors(source).first().map(|(l, _)| l.clone()).unwrap_or_else(|| source.title.clone()).chars().filter(|c| c.is_alphanumeric()).take(3).collect();
    let year: String = source.year.chars().filter(char::is_ascii_digit).collect();
    let base = format!("{}{}", if base.is_empty() { "Src".into() } else { base }, year.get(year.len().saturating_sub(2)..).unwrap_or(""));
    let mut tag = base.clone();
    let mut n = 1;
    while sources.iter().any(|s| s.tag == tag) {
        n += 1;
        tag = format!("{base}{n}");
    }
    tag
}

#[cfg(test)]
mod tests {
    use super::*;

    fn book() -> Source {
        Source { tag: "Smi20".into(), kind: "book".into(), author: "Smith, John; Jane Doe".into(), title: "Writing Well".into(), year: "2020".into(), publisher: "Acme".into(), city: "Boston".into(), ..Default::default() }
    }

    fn article() -> Source {
        Source { tag: "Lee19".into(), kind: "article".into(), author: "Lee, Min".into(), title: "On Words".into(), year: "2019".into(), journal: "Language".into(), volume: "12".into(), issue: "3".into(), pages: "45-67".into(), ..Default::default() }
    }

    #[test]
    fn citations_in_each_style() {
        let sources = vec![book(), article()];
        let order = vec!["Lee19".to_string(), "Smi20".to_string()];
        assert_eq!(citation_text(&sources, "apa", &order, "Smi20", ""), "(Smith & Doe, 2020)");
        assert_eq!(citation_text(&sources, "apa", &order, "Lee19", "45-50"), "(Lee, 2019, pp. 45-50)");
        assert_eq!(citation_text(&sources, "mla", &order, "Smi20", "12"), "(Smith and Doe 12)");
        assert_eq!(citation_text(&sources, "chicago", &order, "Lee19", ""), "(Lee 2019)");
        assert_eq!(citation_text(&sources, "ieee", &order, "Smi20", ""), "[2]");
        assert_eq!(citation_text(&sources, "apa", &order, "Nope", ""), "(Nope?)");
    }

    #[test]
    fn bibliography_entries() {
        let sources = vec![book(), article()];
        let order = vec!["Smi20".to_string(), "Lee19".to_string()];
        assert_eq!(bibliography(&sources, "apa", &order), vec!["Lee, M. (2019). On Words. Language, 12(3), 45-67.", "Smith, J., & Doe, J. (2020). Writing Well. Acme."]);
        assert_eq!(bibliography(&sources, "ieee", &order)[0], "[1] J. Smith and J. Doe, Writing Well. Boston: Acme, 2020.");
        assert_eq!(bibliography(&sources, "mla", &order)[1], "Smith, John, and Jane Doe. Writing Well. Acme, 2020.");
        assert_eq!(bibliography(&sources, "chicago", &order)[0], "Lee, Min. 2019. \u{201c}On Words.\u{201d} Language 12 (3): 45-67.");
        assert_eq!(new_tag(&sources, &book()), "Smi202");
    }
}
