//! The word processor's text, as several people edit it at once.
//!
//! The body is a list of blocks (paragraphs, headings, tables, lists…) and every paragraph is a list
//! of atoms (one character with its formatting, or an inline object). Both lists are RGAs (rga.rs),
//! so inserts and deletes merge letter by letter. A block's own look (its tag and attributes) and the
//! whole of a block that is not plain text (a table, a list) are a last-writer-wins register: the
//! change with the larger id wins everywhere.
//!
//! The page sends the blocks as it sees them after a change (`local`); the document works out the
//! smallest set of operations that turns what it holds into that, applies them and returns them to be
//! sent to the others, who `apply` them.

use crate::rga::{Id, Op, Rga};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet, HashMap};

/// What a block is apart from its text: `kind` "text" (its content is atoms) or "opaque" (all of it
/// is `html`), and for text blocks the opening and closing tags around the atoms.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Attrs {
    pub kind: String,
    pub open: String,
    pub close: String,
    pub html: String,
}

impl Attrs {
    fn is_text(&self) -> bool {
        self.kind == "text"
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Block {
    attrs: Attrs,
    /// The id of the change that set `attrs` (the largest wins).
    ts: Id,
    content: Rga<String>,
}

/// One change to the document, as sent between people.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "o")]
pub enum WOp {
    #[serde(rename = "bi")]
    BlockInsert { id: Id, after: Option<Id>, attrs: Attrs },
    #[serde(rename = "bd")]
    BlockDelete { id: Id },
    #[serde(rename = "ba")]
    BlockAttrs { id: Id, ts: Id, attrs: Attrs },
    #[serde(rename = "ci")]
    CharInsert { b: Id, id: Id, after: Option<Id>, v: String },
    #[serde(rename = "cd")]
    CharDelete { b: Id, id: Id },
}

impl WOp {
    fn block(&self) -> Id {
        match self {
            WOp::BlockInsert { id, .. } | WOp::BlockDelete { id } | WOp::BlockAttrs { id, .. } => *id,
            WOp::CharInsert { b, .. } | WOp::CharDelete { b, .. } => *b,
        }
    }

    fn counter(&self) -> u64 {
        match self {
            WOp::BlockInsert { id, .. } | WOp::BlockDelete { id } | WOp::CharInsert { id, .. } | WOp::CharDelete { id, .. } => id.c,
            WOp::BlockAttrs { ts, .. } => ts.c,
        }
    }
}

/// A block as the page sends it: its id (None or unknown: a new block), its attrs and its atoms.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct LocalBlock {
    pub bid: Option<String>,
    pub attrs: Attrs,
    pub atoms: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct WordDoc {
    site: u32,
    clock: u64,
    order: Rga<u8>,
    blocks: BTreeMap<String, Block>,
    /// Changes to blocks that have not arrived yet.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    waiting: Vec<WOp>,
}

impl WordDoc {
    /// A new document of `blocks`, made by `site`.
    pub fn from_blocks(site: u32, blocks: &[LocalBlock]) -> WordDoc {
        let mut doc = WordDoc { site, ..WordDoc::default() };
        doc.local(blocks);
        doc
    }

    /// A document from its saved state (the session's snapshot), for `site`.
    pub fn from_state(state: &Value, site: u32) -> Result<WordDoc, String> {
        let mut doc: WordDoc = serde_json::from_value(state.clone()).map_err(|e| format!("bad document state: {e}"))?;
        doc.order.reindex();
        for block in doc.blocks.values_mut() {
            block.content.reindex();
        }
        doc.site = site;
        doc.clock = doc.clock.max(doc.max_counter());
        Ok(doc)
    }

    pub fn state(&self) -> Value {
        serde_json::to_value(self).unwrap_or(Value::Null)
    }

    fn max_counter(&self) -> u64 {
        self.blocks.values().map(|b| b.content.max_counter().max(b.ts.c)).max().unwrap_or(0).max(self.order.max_counter())
    }

    fn next_id(&mut self) -> Id {
        self.clock += 1;
        Id::new(self.clock, self.site)
    }

    fn block(&self, id: &Id) -> Option<&Block> {
        self.blocks.get(&id.to_string())
    }

    /// The visible blocks, in order: (id, attrs, atoms, atom ids).
    pub fn visible(&self) -> Vec<(Id, &Attrs, Vec<String>, Vec<Id>)> {
        self.order
            .visible_ids()
            .into_iter()
            .filter_map(|id| {
                let block = self.block(&id)?;
                Some((id, &block.attrs, block.content.visible_values(), block.content.visible_ids()))
            })
            .collect()
    }

    /// Applies one change (from anyone); returns the block it touched when something changed.
    pub fn apply(&mut self, op: WOp) -> Option<Id> {
        self.clock = self.clock.max(op.counter());
        let touched = self.apply_one(op);
        if touched.is_some() {
            self.retry_waiting();
        }
        touched
    }

    fn apply_one(&mut self, op: WOp) -> Option<Id> {
        let key = op.block().to_string();
        match op {
            WOp::BlockInsert { id, after, attrs } => {
                if self.blocks.contains_key(&key) {
                    return None;
                }
                if after.is_some_and(|a| !self.order.contains(&a)) {
                    self.waiting.push(WOp::BlockInsert { id, after, attrs });
                    return None;
                }
                self.blocks.insert(key, Block { attrs, ts: id, content: Rga::new() });
                self.order.apply(Op::Insert { id, after, value: 0 });
                Some(id)
            }
            WOp::BlockDelete { id } => {
                if !self.blocks.contains_key(&key) {
                    self.waiting.push(WOp::BlockDelete { id });
                    return None;
                }
                self.order.apply(Op::Delete { id }).then_some(id)
            }
            WOp::BlockAttrs { id, ts, attrs } => {
                let Some(block) = self.blocks.get_mut(&key) else {
                    self.waiting.push(WOp::BlockAttrs { id, ts, attrs });
                    return None;
                };
                if ts > block.ts {
                    block.ts = ts;
                    let changed = block.attrs != attrs;
                    block.attrs = attrs;
                    return changed.then_some(id);
                }
                None
            }
            WOp::CharInsert { b, id, after, v } => {
                let Some(block) = self.blocks.get_mut(&key) else {
                    self.waiting.push(WOp::CharInsert { b, id, after, v });
                    return None;
                };
                block.content.apply(Op::Insert { id, after, value: v }).then_some(b)
            }
            WOp::CharDelete { b, id } => {
                let Some(block) = self.blocks.get_mut(&key) else {
                    self.waiting.push(WOp::CharDelete { b, id });
                    return None;
                };
                block.content.apply(Op::Delete { id }).then_some(b)
            }
        }
    }

    fn retry_waiting(&mut self) {
        loop {
            let ready: Vec<usize> = self.waiting.iter().enumerate().filter(|(_, op)| self.can_apply(op)).map(|(i, _)| i).collect();
            if ready.is_empty() {
                return;
            }
            let mut ops = Vec::new();
            for i in ready.into_iter().rev() {
                ops.push(self.waiting.remove(i));
            }
            for op in ops.into_iter().rev() {
                self.apply_one(op);
            }
        }
    }

    fn can_apply(&self, op: &WOp) -> bool {
        match op {
            WOp::BlockInsert { after, .. } => after.is_none_or(|a| self.order.contains(&a)),
            other => self.blocks.contains_key(&other.block().to_string()),
        }
    }

    /// The page's blocks after a local change: the operations that make this document the same
    /// (applied here already), and the id each of the page's blocks has now.
    pub fn local(&mut self, input: &[LocalBlock]) -> (Vec<WOp>, Vec<Id>) {
        let current = self.order.visible_ids();
        let live: BTreeSet<Id> = current.iter().copied().collect();
        // A block id the page sends twice (a split paragraph keeps its attributes): the first keeps it.
        let mut seen = BTreeSet::new();
        let known: Vec<Option<Id>> = input
            .iter()
            .map(|b| b.bid.as_deref().and_then(|s| s.parse::<Id>().ok()).filter(|id| live.contains(id) && seen.insert(*id)))
            .collect();
        // Blocks that stay where they are: the longest common subsequence of the two orders.
        let wanted: Vec<Id> = known.iter().flatten().copied().collect();
        let kept: BTreeSet<Id> = lcs(&current, &wanted).into_iter().collect();
        let mut ops = Vec::new();
        let mut ids = Vec::with_capacity(input.len());
        let mut prev: Option<Id> = None;
        for (block, known) in input.iter().zip(&known) {
            let id = match known.filter(|id| kept.contains(id)) {
                Some(id) => {
                    self.update_block(id, block, &mut ops);
                    id
                }
                None => {
                    let id = self.next_id();
                    let op = WOp::BlockInsert { id, after: prev, attrs: block.attrs.clone() };
                    self.apply_one(op.clone());
                    ops.push(op);
                    if block.attrs.is_text() {
                        self.insert_atoms(id, None, &block.atoms, &mut ops);
                    }
                    id
                }
            };
            ids.push(id);
            prev = Some(id);
        }
        for id in current.into_iter().filter(|id| !kept.contains(id)) {
            let op = WOp::BlockDelete { id };
            self.apply_one(op.clone());
            ops.push(op);
        }
        (ops, ids)
    }

    fn update_block(&mut self, id: Id, block: &LocalBlock, ops: &mut Vec<WOp>) {
        let Some(current) = self.block(&id) else { return };
        if current.attrs != block.attrs {
            let ts = self.next_id();
            let op = WOp::BlockAttrs { id, ts, attrs: block.attrs.clone() };
            self.apply_one(op.clone());
            ops.push(op);
        }
        if !block.attrs.is_text() {
            return;
        }
        let Some(current) = self.block(&id) else { return };
        let old_ids = current.content.visible_ids();
        let old: Vec<String> = current.content.visible_values();
        let new = &block.atoms;
        let mut start = 0;
        while start < old.len() && start < new.len() && old[start] == new[start] {
            start += 1;
        }
        let mut end = 0;
        while end < old.len() - start && end < new.len() - start && old[old.len() - 1 - end] == new[new.len() - 1 - end] {
            end += 1;
        }
        for aid in &old_ids[start..old.len() - end] {
            let op = WOp::CharDelete { b: id, id: *aid };
            self.apply_one(op.clone());
            ops.push(op);
        }
        let after = if start == 0 { None } else { Some(old_ids[start - 1]) };
        self.insert_atoms(id, after, &new[start..new.len() - end], ops);
    }

    fn insert_atoms(&mut self, block: Id, mut after: Option<Id>, atoms: &[String], ops: &mut Vec<WOp>) {
        for atom in atoms {
            let id = self.next_id();
            let op = WOp::CharInsert { b: block, id, after, v: atom.clone() };
            self.apply_one(op.clone());
            ops.push(op);
            after = Some(id);
        }
    }

    /// The visible blocks as the page draws them: [{ bid, attrs, atoms, aids }] (only `only`, when given).
    pub fn blocks_json(&self, only: Option<&BTreeSet<Id>>) -> Value {
        Value::Array(
            self.visible()
                .into_iter()
                .filter(|(id, ..)| only.is_none_or(|set| set.contains(id)))
                .map(|(id, attrs, atoms, aids)| json!({ "bid": id.to_string(), "attrs": attrs, "atoms": atoms, "aids": aids.iter().map(Id::to_string).collect::<Vec<_>>() }))
                .collect(),
        )
    }

    pub fn order_json(&self) -> Value {
        Value::Array(self.order.visible_ids().iter().map(|id| Value::String(id.to_string())).collect())
    }

    /// The visible text of every block (tests).
    pub fn texts(&self) -> Vec<String> {
        self.visible().into_iter().map(|(_, attrs, atoms, _)| if attrs.is_text() { atoms.concat() } else { attrs.html.clone() }).collect()
    }
}

/// The longest common subsequence of two id lists (the blocks that kept their order).
fn lcs(a: &[Id], b: &[Id]) -> Vec<Id> {
    // Equal lists, and the common start and end, need no table.
    let mut start = 0;
    while start < a.len() && start < b.len() && a[start] == b[start] {
        start += 1;
    }
    let mut end = 0;
    while end < a.len() - start && end < b.len() - start && a[a.len() - 1 - end] == b[b.len() - 1 - end] {
        end += 1;
    }
    let (ma, mb) = (&a[start..a.len() - end], &b[start..b.len() - end]);
    let mut middle = Vec::new();
    if !ma.is_empty() && !mb.is_empty() {
        let in_b: HashMap<Id, usize> = mb.iter().enumerate().map(|(i, id)| (*id, i)).collect();
        // Moved blocks are rare: the ids of `ma` as positions in `mb`, and their longest increasing run.
        let seq: Vec<usize> = ma.iter().filter_map(|id| in_b.get(id).copied()).collect();
        for i in longest_increasing(&seq) {
            middle.push(mb[i]);
        }
    }
    let mut out = a[..start].to_vec();
    out.extend(middle);
    out.extend_from_slice(&a[a.len() - end..]);
    out
}

/// The longest strictly increasing subsequence (patience sorting), as the values themselves.
fn longest_increasing(seq: &[usize]) -> Vec<usize> {
    let mut tails: Vec<usize> = Vec::new(); // index into seq of the smallest tail of each length
    let mut back: Vec<Option<usize>> = vec![None; seq.len()];
    for (i, &v) in seq.iter().enumerate() {
        let at = tails.partition_point(|&t| seq[t] < v);
        if at > 0 {
            back[i] = Some(tails[at - 1]);
        }
        if at == tails.len() {
            tails.push(i);
        } else {
            tails[at] = i;
        }
    }
    let mut out = Vec::new();
    let mut at = tails.last().copied();
    while let Some(i) = at {
        out.push(seq[i]);
        at = back[i];
    }
    out.reverse();
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    pub fn para(bid: Option<&str>, text: &str) -> LocalBlock {
        LocalBlock { bid: bid.map(String::from), attrs: Attrs { kind: "text".into(), open: "<p>".into(), close: "</p>".into(), html: String::new() }, atoms: text.chars().map(|c| c.to_string()).collect() }
    }

    #[test]
    fn typing_inside_a_paragraph_is_a_few_ops() {
        let mut doc = WordDoc::from_blocks(1, &[para(None, "Hello world")]);
        let bid = doc.order.visible_ids()[0].to_string();
        let (ops, ids) = doc.local(&[para(Some(&bid), "Hello, world")]);
        assert_eq!(ops.len(), 1, "{ops:?}");
        assert_eq!(ids[0].to_string(), bid);
        assert_eq!(doc.texts(), vec!["Hello, world"]);
    }

    #[test]
    fn a_split_paragraph_gets_a_new_id() {
        let mut doc = WordDoc::from_blocks(1, &[para(None, "One two")]);
        let bid = doc.order.visible_ids()[0].to_string();
        let (_, ids) = doc.local(&[para(Some(&bid), "One"), para(Some(&bid), " two")]);
        assert_eq!(ids.len(), 2);
        assert_ne!(ids[0], ids[1]);
        assert_eq!(doc.texts(), vec!["One", " two"]);
    }

    #[test]
    fn lcs_keeps_blocks_in_order() {
        let ids: Vec<Id> = (1..=5).map(|c| Id::new(c, 1)).collect();
        let moved = vec![ids[0], ids[3], ids[1], ids[2], ids[4]];
        let kept = lcs(&ids, &moved);
        assert_eq!(kept.len(), 4);
        assert_eq!(longest_increasing(&[3, 1, 2, 5, 4]), vec![1, 2, 4]);
    }
}
