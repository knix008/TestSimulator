//! Linked text boxes: the text of the first one flows on in the next. The model has all of the text in
//! the first box of a chain (Shape::name, Shape::next), and nothing in the others: the editor lays it
//! out over them (src/editor/boxflow.js).
use crate::model::*;
use std::collections::{HashMap, HashSet};

/// The name of the box with this number.
pub fn named(id: u32) -> String {
    if id == 0 { String::new() } else { format!("TextBox{id}") }
}
/// The number in a box's name, or one made of it.
pub fn number(name: &str) -> u32 {
    if name.is_empty() {
        return 0;
    }
    match name.strip_prefix("TextBox").and_then(|n| n.parse().ok()) {
        Some(n) if n > 0 => n,
        _ => name.bytes().fold(5381u32, |h, b| h.wrapping_mul(33) ^ u32::from(b)) | 0x4000_0000,
    }
}

fn flow_of(i: &Inline) -> Option<(String, String)> {
    let Inline::Shape(s) = i else { return None };
    (!s.name.is_empty()).then(|| (s.name.clone(), s.next.clone()))
}

/// After reading: the text of each chain in its first box, as a reader finds a piece of it in every one.
pub fn gather(doc: &mut Document) {
    let mut next: HashMap<String, String> = HashMap::new();
    let mut texts: HashMap<String, Vec<Block>> = HashMap::new();
    doc.for_each_inline_mut(&mut |i| {
        let Some((id, to)) = flow_of(i) else { return };
        let Inline::Shape(s) = i else { return };
        if next.insert(id.clone(), to).is_none() {
            texts.insert(id, s.blocks.clone());
        }
    });
    if next.values().all(String::is_empty) {
        doc.keep_chain_names();
        return;
    }
    let told: HashSet<String> = next.values().filter(|n| !n.is_empty()).cloned().collect();
    let mut whole: HashMap<String, Vec<Block>> = HashMap::new();
    for head in next.iter().filter(|(id, to)| !to.is_empty() && !told.contains(*id)).map(|(id, _)| id) {
        let mut all = texts.get(head).cloned().unwrap_or_default();
        let mut seen = HashSet::from([head.clone()]);
        let mut at = next[head].clone();
        while !at.is_empty() && seen.insert(at.clone()) {
            if let Some(more) = texts.get(&at).filter(|b| !crate::pagex::blank(b)) {
                if crate::pagex::blank(&all) {
                    all.clear();
                }
                all.extend(more.iter().cloned());
            }
            at = next.get(&at).cloned().unwrap_or_default();
        }
        whole.insert(head.clone(), all);
    }
    doc.for_each_inline_mut(&mut |i| {
        let Some((id, _)) = flow_of(i) else { return };
        let Inline::Shape(s) = i else { return };
        if let Some(all) = whole.remove(&id) {
            s.blocks = all;
        } else if told.contains(&id) {
            s.blocks = vec![Block::para("p", "")];
        } else {
            return;
        }
        s.text = crate::drawx::plain(&s.blocks);
    });
    doc.keep_chain_names();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_first_box_gets_all_of_the_text() {
        let one = |id: u32, next: u32, t: &str| {
            Inline::Shape(Shape { kind: "textbox".into(), name: named(id), next: named(next), blocks: vec![Block::para("p", t)], ..Default::default() })
        };
        let mut doc = Document::new();
        doc.blocks = vec![Block::Paragraph(Paragraph { inlines: vec![one(2, 3, "b"), one(1, 2, "a"), one(3, 0, "")], ..Paragraph::text("p", "") })];
        gather(&mut doc);
        let mut got = Vec::new();
        doc.for_each_inline_mut(&mut |i| if let Inline::Shape(s) = i { got.push(s.text.clone()) });
        assert_eq!(got, ["", "a\nb", ""]);
        assert_eq!((number("TextBox7"), number("")), (7, 0));
        assert!(number("Story") > 0);
    }
}
