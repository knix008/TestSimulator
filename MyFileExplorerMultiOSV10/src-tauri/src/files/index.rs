//! Every name on one disk, packed in memory: about 18 bytes per item plus the name itself.
//!
//! An item is a number. Its parent always has a smaller number, so paths are found by climbing
//! and a file read back from disk can never contain a loop. Names lie one after another in
//! `text`, each behind two bytes of length and flags; folders also keep the time they last
//! changed, which tells after a restart which of them have to be read again.

use super::journal::Moment;
use super::names::{is_composed, Anchor, Matcher};
use std::collections::HashMap;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};

pub const DIR: u16 = 1 << 14;
pub const HIDDEN: u16 = 1 << 13;
const DEAD: u16 = 1 << 15;
const LENGTH: u16 = 0x0fff;
const NONE: u32 = u32::MAX;
const MAGIC: &[u8; 8] = b"MFEIDX02";

#[derive(Debug, PartialEq)]
pub struct Found {
  pub name: String,
  pub flags: u16,
}

/// What reading a folder again brought to light.
#[derive(Debug, Default)]
pub struct Difference {
  pub new_folders: Vec<u32>,
  pub names: Vec<String>,
}

pub struct Index {
  at: Vec<u32>,
  parent: Vec<u32>,
  first: Vec<u32>,
  next: Vec<u32>,
  text: Vec<u8>,
  /// Names whose letters are stored in pieces, which a plain look at the bytes would miss.
  odd: Vec<u32>,
  dead: usize,
}

impl Index {
  pub fn new(root: &Path) -> Self {
    let mut index = Index { at: vec![], parent: vec![], first: vec![], next: vec![], text: vec![], odd: vec![], dead: 0 };
    index.push(NONE, &root.to_string_lossy(), DIR);
    index
  }

  /// Items ever added, the dead included. The upper end for `search`.
  pub fn len(&self) -> usize {
    self.at.len()
  }

  pub fn live(&self) -> usize {
    self.at.len() - self.dead - 1
  }

  fn push(&mut self, parent: u32, name: &str, flags: u16) -> Option<u32> {
    let id = self.at.len() as u32;
    // Far beyond any real disk, but the numbers must not wrap.
    if name.len() > LENGTH as usize || self.text.len() > (u32::MAX - 8192) as usize || id == NONE {
      return None;
    }
    self.at.push(self.text.len() as u32);
    self.parent.push(parent);
    self.first.push(NONE);
    self.next.push(NONE);
    self.text.extend((name.len() as u16 | flags).to_le_bytes());
    self.text.extend(name.as_bytes());
    if !is_composed(name) {
      self.odd.push(id);
    }
    if flags & DIR != 0 {
      self.text.extend(0u64.to_le_bytes());
    }
    Some(id)
  }

  fn head(&self, id: u32) -> u16 {
    let at = self.at[id as usize] as usize;
    u16::from_le_bytes([self.text[at], self.text[at + 1]])
  }

  fn set_head(&mut self, id: u32, head: u16) {
    let at = self.at[id as usize] as usize;
    self.text[at..at + 2].copy_from_slice(&head.to_le_bytes());
  }

  pub fn name(&self, id: u32) -> &str {
    let at = self.at[id as usize] as usize + 2;
    std::str::from_utf8(&self.text[at..at + (self.head(id) & LENGTH) as usize]).unwrap_or_default()
  }

  pub fn is_live(&self, id: u32) -> bool {
    self.head(id) & DEAD == 0
  }

  pub fn stamp(&self, folder: u32) -> u64 {
    let at = self.stamp_at(folder);
    u64::from_le_bytes(self.text[at..at + 8].try_into().unwrap_or_default())
  }

  fn stamp_at(&self, folder: u32) -> usize {
    self.at[folder as usize] as usize + 2 + (self.head(folder) & LENGTH) as usize
  }

  fn children(&self, folder: u32) -> impl Iterator<Item = u32> + '_ {
    let mut id = self.first[folder as usize];
    std::iter::from_fn(move || {
      let this = id;
      (this != NONE).then(|| {
        id = self.next[this as usize];
        this
      })
    })
  }

  pub fn folders(&self) -> Vec<u32> {
    (0..self.len() as u32).filter(|id| self.head(*id) & (DIR | DEAD) == DIR).collect()
  }

  /// Folders below `top` that are not hidden, nearest first.
  #[cfg(target_os = "linux")]
  pub fn visible_folders(&self, top: &Path, most: usize) -> Vec<PathBuf> {
    let Some(top) = self.find(top, false) else { return Vec::new() };
    let mut list = vec![top];
    let mut at = 0;
    while at < list.len() && list.len() < most {
      let below: Vec<u32> = self.children(list[at]).filter(|id| self.head(*id) & (DIR | HIDDEN) == DIR).collect();
      list.extend(below);
      at += 1;
    }
    list.into_iter().take(most).map(|id| self.path(id)).collect()
  }

  pub fn path(&self, mut id: u32) -> PathBuf {
    let mut parts = Vec::new();
    while id != 0 {
      parts.push(id);
      id = self.parent[id as usize];
    }
    let mut path = PathBuf::from(self.name(0));
    path.extend(parts.into_iter().rev().map(|id| self.name(id)));
    path
  }

  /// The folder at `path`, or with `near` the closest known one above it.
  pub fn find(&self, path: &Path, near: bool) -> Option<u32> {
    let root = Path::new(self.name(0));
    let rest = path.strip_prefix(root).ok()?;
    let mut id = 0;
    for part in rest.components() {
      let part = part.as_os_str().to_string_lossy();
      let folder = |child: &u32| self.head(*child) & DIR != 0;
      let exact = self.children(id).filter(folder).find(|child| self.name(*child) == part);
      let step = exact.or_else(|| if cfg!(windows) { self.children(id).filter(folder).find(|child| self.name(*child).eq_ignore_ascii_case(&part)) } else { None });
      match step {
        Some(child) => id = child,
        None => return near.then_some(id),
      }
    }
    Some(id)
  }

  /// Makes a folder's children what was just read from the disk.
  pub fn reconcile(&mut self, folder: u32, stamp: u64, found: Vec<Found>) -> Difference {
    let mut change = Difference::default();
    if !self.is_live(folder) {
      return change;
    }
    let old: Vec<u32> = self.children(folder).collect();
    let mut known: HashMap<String, u32> = old.iter().map(|id| (self.name(*id).to_string(), *id)).collect();
    let mut last = NONE;
    for item in found {
      let same = known.remove(&item.name).filter(|id| {
        // A file where a folder was is a new thing.
        let same = (self.head(*id) ^ item.flags) & DIR == 0;
        if !same {
          self.kill(*id, &mut change.names);
        }
        same
      });
      let id = match same {
        Some(id) => {
          self.set_head(id, self.head(id) & !HIDDEN | item.flags & HIDDEN);
          id
        }
        None => {
          let Some(id) = self.push(folder, &item.name, item.flags) else { continue };
          if item.flags & DIR != 0 {
            change.new_folders.push(id);
          }
          change.names.push(item.name);
          id
        }
      };
      // The list is linked anew, which also drops the dead from it.
      match last {
        NONE => self.first[folder as usize] = id,
        last => self.next[last as usize] = id,
      }
      self.next[id as usize] = NONE;
      last = id;
    }
    if last == NONE {
      self.first[folder as usize] = NONE;
    }
    for id in known.into_values() {
      self.kill(id, &mut change.names);
    }
    let at = self.stamp_at(folder);
    self.text[at..at + 8].copy_from_slice(&stamp.to_le_bytes());
    change
  }

  /// Marks an item and everything below it as gone.
  fn kill(&mut self, id: u32, names: &mut Vec<String>) {
    let mut stack = vec![id];
    while let Some(id) = stack.pop() {
      if !self.is_live(id) {
        continue;
      }
      stack.extend(self.children(id));
      names.push(self.name(id).to_string());
      self.set_head(id, self.head(id) | DEAD);
      self.dead += 1;
    }
  }

  /// The matches among items `from..to`. `within` limits them to one folder's insides.
  /// `anchor` comes from the matcher: the names lie in one long text, and looking for a few
  /// bytes in that is many times faster than comparing name by name.
  pub fn search(&self, matcher: &Matcher, anchor: Option<&Anchor>, from: usize, to: usize, within: u32, hidden: bool, mut found: impl FnMut(u32)) {
    let from = from.max(1);
    let fits = |id: u32| {
      let head = self.head(id);
      head & DEAD == 0 && (hidden || head & HIDDEN == 0) && matcher.matches(self.name(id)) && self.reaches(id, within, hidden)
    };
    let Some(anchor) = anchor else {
      (from as u32..to as u32).filter(|id| fits(*id)).for_each(found);
      return;
    };
    if from >= to {
      return;
    }
    let text = &self.text[..self.at.get(to).map_or(self.text.len(), |at| *at as usize)];
    let mut id = from;
    let mut place = self.at[from] as usize;
    while let Some(hit) = anchor.find(text, place) {
      // Hits come in order, so the item is close ahead: widen the step until it is passed.
      let mut step = 1;
      while id + step < to && self.at[id + step] as usize <= hit {
        step *= 2;
      }
      let end = (id + step).min(to);
      id += self.at[id..end].partition_point(|at| *at as usize <= hit) - 1;
      let begin = self.at[id] as usize + 2;
      let inside = hit >= begin && hit < begin + (self.head(id as u32) & LENGTH) as usize;
      if inside && fits(id as u32) {
        found(id as u32);
      }
      if inside {
        id += 1;
        if id >= to {
          break;
        }
        place = self.at[id] as usize;
      } else {
        place = hit + 1; // the length or the date happened to look like letters
      }
    }
    let odd = &self.odd[self.odd.partition_point(|id| (*id as usize) < from)..self.odd.partition_point(|id| (*id as usize) < to)];
    odd.iter().filter(|id| anchor.find(self.name(**id).as_bytes(), 0).is_none() && fits(**id)).for_each(|id| found(*id));
  }

  /// Climbs to `within`, giving up at the root, or at a hidden folder when those are not wanted.
  fn reaches(&self, mut id: u32, within: u32, hidden: bool) -> bool {
    loop {
      if id <= within {
        return false; // parents have smaller numbers, so it cannot be further up
      }
      id = self.parent[id as usize];
      if id == within {
        return true;
      }
      if !hidden && self.head(id) & HIDDEN != 0 {
        return false;
      }
    }
  }

  /// Hidden, or somewhere inside a hidden folder.
  pub fn is_buried(&self, id: u32) -> bool {
    !self.reaches(id, 0, false) || self.head(id) & HIDDEN != 0
  }

  pub fn is_wasteful(&self) -> bool {
    self.dead > 20_000 && self.dead * 4 > self.len()
  }

  /// A copy without the dead. Numbers change, so nobody may hold any across this.
  pub fn compact(&self) -> Index {
    let mut out = Index { at: vec![], parent: vec![], first: vec![], next: vec![], text: Vec::with_capacity(self.text.len()), odd: vec![], dead: 0 };
    let mut moved = vec![NONE; self.len()];
    for id in 0..self.len() as u32 {
      if !self.is_live(id) {
        continue;
      }
      let parent = if id == 0 { NONE } else { moved[self.parent[id as usize] as usize] };
      let head = self.head(id);
      let Some(new) = out.push(parent, self.name(id), head & !LENGTH) else { break };
      moved[id as usize] = new;
      if head & DIR != 0 {
        let at = out.stamp_at(new);
        out.text[at..at + 8].copy_from_slice(&self.stamp(id).to_le_bytes());
      }
    }
    out.link();
    out
  }

  /// Rebuilds the child lists from the parents.
  fn link(&mut self) {
    for id in (1..self.len() as u32).rev().filter(|id| self.is_live(*id)).collect::<Vec<_>>() {
      let parent = self.parent[id as usize] as usize;
      self.next[id as usize] = self.first[parent];
      self.first[parent] = id;
    }
  }

  pub fn trim(&mut self) {
    [&mut self.at, &mut self.parent, &mut self.first, &mut self.next].into_iter().for_each(Vec::shrink_to_fit);
    self.text.shrink_to_fit();
  }

  /// `volume` tells one disk from another that got the same letter. Everything the disk's
  /// journal had recorded by `moment` is in here.
  pub fn write(&self, out: &mut impl Write, volume: u64, moment: Moment) -> io::Result<()> {
    out.write_all(MAGIC)?;
    for number in [volume, moment.journal, moment.at] {
      out.write_all(&number.to_le_bytes())?;
    }
    out.write_all(&(self.len() as u64).to_le_bytes())?;
    out.write_all(&(self.text.len() as u64).to_le_bytes())?;
    for list in [&self.at, &self.parent] {
      for part in list.chunks(1 << 16) {
        out.write_all(&part.iter().flat_map(|number| number.to_le_bytes()).collect::<Vec<_>>())?;
      }
    }
    out.write_all(&self.text)?;
    out.write_all(&checksum(&self.text).to_le_bytes())?;
    out.flush()
  }

  /// None when the file is not ours, is damaged, or belongs to another disk.
  pub fn read(input: &mut impl Read, root: &Path, volume: u64) -> Option<(Index, Moment)> {
    let mut magic = [0; 8];
    input.read_exact(&mut magic).ok()?;
    let mut number = || -> Option<u64> {
      let mut bytes = [0; 8];
      input.read_exact(&mut bytes).ok()?;
      Some(u64::from_le_bytes(bytes))
    };
    let (own, moment) = (number()?, Moment { journal: number()?, at: number()? });
    let (count, size) = (number()?, number()?);
    if &magic != MAGIC || own != volume || count == 0 || count >= NONE as u64 || size > u32::MAX as u64 {
      return None;
    }
    let mut list = || -> Option<Vec<u32>> {
      // Grown by what is really there, not by what the header claims.
      let mut bytes = Vec::new();
      input.by_ref().take(count * 4).read_to_end(&mut bytes).ok()?;
      (bytes.len() as u64 == count * 4).then(|| bytes.chunks_exact(4).map(|c| u32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect())
    };
    let (at, parent) = (list()?, list()?);
    let mut text = Vec::new();
    input.by_ref().take(size).read_to_end(&mut text).ok()?;
    let mut sum = [0; 8];
    input.read_exact(&mut sum).ok()?;
    if text.len() as u64 != size || checksum(&text) != u64::from_le_bytes(sum) {
      return None;
    }
    let none = vec![NONE; at.len()];
    let mut index = Index { at, parent, first: none.clone(), next: none, text, odd: vec![], dead: 0 };
    index.check()?;
    if Path::new(index.name(0)) != root {
      return None;
    }
    index.odd = (0..index.len() as u32).filter(|id| !is_composed(index.name(*id))).collect();
    index.dead = (0..index.len() as u32).filter(|id| !index.is_live(*id)).count();
    index.link();
    Some((index, moment))
  }

  /// Every number points where it should, so nothing later can read past an end.
  fn check(&self) -> Option<()> {
    let mut expected = 0usize;
    for id in 0..self.len() {
      if self.at[id] as usize != expected || expected + 2 > self.text.len() {
        return None;
      }
      let head = self.head(id as u32);
      let end = expected + 2 + (head & LENGTH) as usize;
      std::str::from_utf8(self.text.get(expected + 2..end)?).ok()?;
      expected = end + if head & DIR != 0 { 8 } else { 0 };
      if id > 0 {
        let parent = self.parent[id] as usize;
        if parent >= id || self.head(parent as u32) & DIR == 0 {
          return None;
        }
      }
    }
    (expected == self.text.len() && self.head(0) & (DIR | DEAD) == DIR).then_some(())
  }
}

fn checksum(bytes: &[u8]) -> u64 {
  let mut sum = 0xcbf29ce484222325u64;
  for chunk in bytes.chunks(8) {
    let mut word = [0; 8];
    word[..chunk.len()].copy_from_slice(chunk);
    sum = (sum.rotate_left(5) ^ u64::from_le_bytes(word)).wrapping_mul(0x517cc1b727220a95);
  }
  sum
}

#[cfg(test)]
mod tests {
  use super::*;

  fn root() -> &'static Path {
    Path::new(if cfg!(windows) { "C:\\" } else { "/" })
  }

  fn items(list: &[(&str, u16)]) -> Vec<Found> {
    list.iter().map(|(name, flags)| Found { name: name.to_string(), flags: *flags }).collect()
  }

  fn sample() -> Index {
    let mut index = Index::new(root());
    let top = index.reconcile(0, 11, items(&[("docs", DIR), ("secret", DIR | HIDDEN), ("Note.txt", 0)]));
    index.reconcile(top.new_folders[0], 22, items(&[("보고서.docx", 0), ("old", DIR), ("note 2.txt", 0)]));
    index.reconcile(top.new_folders[1], 33, items(&[("note hidden.txt", 0)]));
    index
  }

  fn names(index: &Index, query: &str, within: u32, hidden: bool) -> Vec<String> {
    let matcher = Matcher::new(query);
    let run = |anchor: Option<&Anchor>| {
      let mut list = Vec::new();
      index.search(&matcher, anchor, 0, index.len(), within, hidden, |id| list.push(index.name(id).to_string()));
      list
    };
    // The quick way must find exactly what comparing every name does.
    let (quick, slow) = (run(matcher.anchor().as_ref()), run(None));
    assert_eq!({ let mut q = quick.clone(); q.sort(); q }, { let mut s = slow.clone(); s.sort(); s }, "{query}");
    slow
  }

  #[test]
  fn finds_names_and_builds_their_paths() {
    let index = sample();
    assert_eq!(index.live(), 7);
    assert_eq!(names(&index, "note", 0, false), ["Note.txt", "note 2.txt"]);
    assert_eq!(names(&index, "note", 0, true).len(), 3);
    let docs = index.find(&root().join("docs"), false).unwrap();
    assert_eq!(names(&index, "note", docs, false), ["note 2.txt"]);
    assert_eq!(names(&index, "보고서", 0, false), ["보고서.docx"]);
    let id = (0..index.len() as u32).find(|id| index.name(*id) == "보고서.docx").unwrap();
    assert_eq!(index.path(id), root().join("docs").join("보고서.docx"));
    assert_eq!(index.find(&root().join("docs/none/deep"), false), None);
    assert_eq!(index.find(&root().join("docs/none/deep"), true), Some(docs));
    // Searching inside a hidden folder one is standing in does show its contents.
    let secret = index.find(&root().join("secret"), false).unwrap();
    assert_eq!(names(&index, "note", secret, false), ["note hidden.txt"]);
  }

  #[test]
  fn reading_a_folder_again_brings_only_the_difference() {
    let mut index = sample();
    let same = index.reconcile(0, 12, items(&[("docs", DIR), ("secret", DIR | HIDDEN), ("Note.txt", 0)]));
    assert!(same.names.is_empty() && same.new_folders.is_empty());
    assert_eq!(index.stamp(0), 12);
    let change = index.reconcile(0, 13, items(&[("Note.txt", DIR), ("secret", DIR), ("new.txt", 0)]));
    assert_eq!(change.new_folders.len(), 1);
    let mut changed = change.names;
    changed.sort();
    assert_eq!(changed, ["Note.txt", "Note.txt", "docs", "new.txt", "note 2.txt", "old", "보고서.docx"]);
    assert_eq!(names(&index, "note", 0, false), ["note hidden.txt", "Note.txt"]);
    assert_eq!(index.find(&root().join("docs"), false), None);
    index.reconcile(0, 14, vec![]);
    assert_eq!((index.live(), names(&index, "*", 0, true).len()), (0, 0));
  }

  #[test]
  fn the_quick_way_finds_what_comparing_does() {
    let mut index = Index::new(root());
    let list = ["a.TXT", "Report FINAL.pdf", "\u{1112}\u{1161}\u{11ab}글.txt", "한글 A보고.HWP", "ÉCOLE.txt", "q", "qq", "aab", "x[1].log", "a b c", "ﬁle"];
    index.reconcile(0, u64::from_le_bytes(*b"qq.TXTaa"), items(&list.map(|name| (name, 0))));
    index.reconcile(0, u64::from_le_bytes(*b"qq.TXTaa"), items(&[&list.map(|name| (name, 0))[..], &[("txt", DIR), ("late.txt", 0)]].concat()));
    let count = |query| names(&index, query, 0, false).len();
    assert_eq!([count("txt"), count("*.txt"), count("한"), count("한글 hwp"), count("a보고"), count("école"), count("q"), count("ab"), count("*"), count("r?p*l.pdf"), count("[1]"), count("보*")], [5, 4, 2, 1, 1, 1, 2, 1, 13, 1, 1, 0]);
  }

  #[test]
  fn compacting_loses_only_the_dead() {
    let mut index = sample();
    index.reconcile(0, 13, items(&[("docs", DIR), ("Note.txt", 0)]));
    let small = index.compact();
    assert_eq!((small.live(), small.len(), small.stamp(0)), (index.live(), index.live() + 1, 13));
    assert_eq!(names(&small, "note", 0, true), ["Note.txt", "note 2.txt"]);
    let docs = small.find(&root().join("docs"), false).unwrap();
    assert_eq!((small.stamp(docs), small.path(docs)), (22, root().join("docs")));
  }

  #[test]
  fn it_survives_the_disk_and_damage_is_noticed() {
    let mut index = sample();
    index.reconcile(0, 13, items(&[("docs", DIR), ("Note.txt", 0)]));
    let mut file = Vec::new();
    index.write(&mut file, 77, Moment { journal: 5, at: 9 }).unwrap();
    let (back, moment) = Index::read(&mut file.as_slice(), root(), 77).unwrap();
    assert_eq!(moment, Moment { journal: 5, at: 9 });
    assert_eq!((back.live(), names(&back, "note", 0, true)), (index.live(), names(&index, "note", 0, true)));
    assert!(back.find(&root().join("docs/old"), false).is_some());
    assert!(Index::read(&mut file.as_slice(), root(), 78).is_none(), "another disk");
    assert!(Index::read(&mut file.as_slice(), Path::new("elsewhere"), 77).is_none());
    // No single damaged byte and no cut may be accepted or cause a panic.
    for i in 0..file.len() {
      let mut bad = file.clone();
      bad[i] ^= 0x41;
      if let Some((read, _)) = Index::read(&mut bad.as_slice(), root(), 77) {
        names(&read, "note", 0, true);
        (0..read.len() as u32).for_each(|id| drop(read.path(id)));
      }
      assert!(Index::read(&mut &file[..i], root(), 77).is_none());
    }
  }
}
