//! A replicated growable array (RGA): a list that several people change at once and that ends the
//! same everywhere, whatever order the changes arrive in.
//!
//! Every item has an id made of a Lamport counter and the site (person) that made it. An item is
//! inserted after another item (or at the start); items inserted after the same item are ordered by
//! their ids, largest first. Deleted items stay as tombstones, so later inserts can still find their
//! place. An insert whose reference has not arrived yet waits until it has.

use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::collections::HashMap;

/// (counter, site): unique, and ordered by counter first.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Id {
    pub c: u64,
    pub s: u32,
}

impl Id {
    pub const fn new(c: u64, s: u32) -> Self {
        Id { c, s }
    }
}

impl Ord for Id {
    fn cmp(&self, other: &Self) -> Ordering {
        self.c.cmp(&other.c).then(self.s.cmp(&other.s))
    }
}

impl PartialOrd for Id {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl std::fmt::Display for Id {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}.{}", self.c, self.s)
    }
}

impl std::str::FromStr for Id {
    type Err = String;
    fn from_str(text: &str) -> Result<Self, Self::Err> {
        let (c, s) = text.split_once('.').ok_or_else(|| format!("bad id {text}"))?;
        Ok(Id { c: c.parse().map_err(|_| format!("bad id {text}"))?, s: s.parse().map_err(|_| format!("bad id {text}"))? })
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Item<T> {
    pub id: Id,
    pub value: T,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub dead: bool,
}

/// One change to a list.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "o")]
pub enum Op<T> {
    /// Insert `value` as item `id` right after `after` (None: at the start).
    #[serde(rename = "i")]
    Insert { id: Id, after: Option<Id>, value: T },
    /// Delete item `id` (it stays as a tombstone).
    #[serde(rename = "d")]
    Delete { id: Id },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Rga<T> {
    items: Vec<Item<T>>,
    /// Inserts and deletes whose item has not arrived yet.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    waiting: Vec<Op<T>>,
    #[serde(skip)]
    index: HashMap<Id, usize>,
}

impl<T> Default for Rga<T> {
    fn default() -> Self {
        Rga { items: Vec::new(), waiting: Vec::new(), index: HashMap::new() }
    }
}

impl<T: Clone> Rga<T> {
    pub fn new() -> Self {
        Self::default()
    }

    /// After deserializing: the position of every id.
    pub fn reindex(&mut self) {
        self.index = self.items.iter().enumerate().map(|(i, item)| (item.id, i)).collect();
    }

    fn position(&self, id: &Id) -> Option<usize> {
        self.index.get(id).copied()
    }

    pub fn contains(&self, id: &Id) -> bool {
        self.index.contains_key(id)
    }

    /// The largest counter in the list (a site's clock starts above it).
    pub fn max_counter(&self) -> u64 {
        self.items.iter().map(|item| item.id.c).max().unwrap_or(0)
    }

    /// The visible items, in order.
    pub fn visible(&self) -> impl Iterator<Item = &Item<T>> {
        self.items.iter().filter(|item| !item.dead)
    }

    pub fn visible_ids(&self) -> Vec<Id> {
        self.visible().map(|item| item.id).collect()
    }

    pub fn visible_values(&self) -> Vec<T> {
        self.visible().map(|item| item.value.clone()).collect()
    }

    pub fn get(&self, id: &Id) -> Option<&Item<T>> {
        self.position(id).map(|i| &self.items[i])
    }

    pub fn get_mut(&mut self, id: &Id) -> Option<&mut Item<T>> {
        let i = self.position(id)?;
        Some(&mut self.items[i])
    }

    pub fn is_live(&self, id: &Id) -> bool {
        self.get(id).is_some_and(|item| !item.dead)
    }

    /// Applies one change; returns true when the list changed (or the change waits for its reference).
    pub fn apply(&mut self, op: Op<T>) -> bool {
        let changed = self.apply_one(op);
        if changed {
            self.retry_waiting();
        }
        changed
    }

    fn apply_one(&mut self, op: Op<T>) -> bool {
        match op {
            Op::Insert { id, after, value } => {
                if self.contains(&id) {
                    return false;
                }
                let start = match after {
                    None => 0,
                    Some(reference) => match self.position(&reference) {
                        Some(i) => i + 1,
                        None => {
                            self.waiting.push(Op::Insert { id, after, value });
                            return false;
                        }
                    },
                };
                // Items after the same reference with a larger id (and everything inserted after them) come first.
                let mut at = start;
                while at < self.items.len() && self.items[at].id > id {
                    at += 1;
                }
                self.items.insert(at, Item { id, value, dead: false });
                if at + 1 == self.items.len() {
                    self.index.insert(id, at);
                } else {
                    self.reindex();
                }
                true
            }
            Op::Delete { id } => match self.position(&id) {
                Some(i) => {
                    let changed = !self.items[i].dead;
                    self.items[i].dead = true;
                    changed
                }
                None => {
                    self.waiting.push(Op::Delete { id });
                    false
                }
            },
        }
    }

    fn retry_waiting(&mut self) {
        loop {
            let ready: Vec<usize> = self
                .waiting
                .iter()
                .enumerate()
                .filter(|(_, op)| match op {
                    Op::Insert { after, .. } => after.is_none_or(|a| self.contains(&a)),
                    Op::Delete { id } => self.contains(id),
                })
                .map(|(i, _)| i)
                .collect();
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

    /// The id of the visible item before visible position `index` (None: the start).
    pub fn visible_before(&self, index: usize) -> Option<Id> {
        if index == 0 {
            return None;
        }
        self.visible().nth(index - 1).map(|item| item.id)
    }

    /// Every item, tombstones too (for tests and the session snapshot).
    pub fn all(&self) -> &[Item<T>] {
        &self.items
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text(list: &Rga<char>) -> String {
        list.visible_values().into_iter().collect()
    }

    #[test]
    fn concurrent_inserts_at_one_place_converge() {
        let a = Op::Insert { id: Id::new(1, 1), after: None, value: 'a' };
        let b = Op::Insert { id: Id::new(1, 2), after: None, value: 'b' };
        let mut x = Rga::new();
        x.apply(a.clone());
        x.apply(b.clone());
        let mut y = Rga::new();
        y.apply(b);
        y.apply(a);
        assert_eq!(text(&x), text(&y));
    }

    #[test]
    fn an_insert_waits_for_its_reference() {
        let mut list = Rga::new();
        assert!(!list.apply(Op::Insert { id: Id::new(2, 1), after: Some(Id::new(1, 1)), value: 'y' }));
        assert!(list.apply(Op::Insert { id: Id::new(1, 1), after: None, value: 'x' }));
        assert_eq!(text(&list), "xy");
        list.apply(Op::Delete { id: Id::new(1, 1) });
        assert_eq!(text(&list), "y");
    }

    #[test]
    fn ids_read_and_print() {
        let id: Id = "12.3".parse().unwrap();
        assert_eq!(id, Id::new(12, 3));
        assert_eq!(id.to_string(), "12.3");
        assert!("x".parse::<Id>().is_err());
    }
}
