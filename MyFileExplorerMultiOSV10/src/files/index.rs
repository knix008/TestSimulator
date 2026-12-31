//! Every name on one disk. What was saved is not loaded but mapped: the system reads the file's
//! pages when a search touches them and drops them again when memory is short. Only what changed
//! since the last save is held in memory, until the next save folds it in.
//!
//! An item is a number. Its parent always has a smaller number, so paths are found by climbing
//! and a file read back from disk can never contain a loop. In the file the children of one
//! folder follow each other, so the parents' numbers only rise, and a folder's children are
//! found by halving. Names lie one after another in one text, each behind two bytes of length
//! and flags; folders also keep the time they last changed, which tells after a restart which
//! of them have to be read again.

use super::journal::Moment;
use super::names::{is_composed, Anchor, Matcher};
use memmap2::Mmap;
use std::collections::HashMap;
use std::fs::File;
use std::io::{self, Write};
use std::path::{Path, PathBuf};

pub const DIR: u16 = 1 << 14;
pub const HIDDEN: u16 = 1 << 13;
const DEAD: u16 = 1 << 15;
const LENGTH: u16 = 0x0fff;
const NONE: u32 = u32::MAX;
const MAGIC: &[u8; 8] = b"MFEIDX03";
/// Magic, volume, journal, position in it, number of items, size of the text.
const HEADER: usize = 48;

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

/// The saved part: header, where each name begins, parents, names, checksum.
struct Saved {
  map: Mmap,
  count: usize,
}

impl Saved {
  fn number(&self, at: usize) -> u32 {
    u32::from_le_bytes([self.map[at], self.map[at + 1], self.map[at + 2], self.map[at + 3]])
  }

  fn at(&self, id: usize) -> usize {
    self.number(HEADER + id * 4) as usize
  }

  fn parent(&self, id: usize) -> u32 {
    self.number(HEADER + (self.count + id) * 4)
  }

  fn text(&self) -> &[u8] {
    &self.map[HEADER + self.count * 8..self.map.len() - 8]
  }

  fn children(&self, folder: u32) -> std::ops::Range<u32> {
    let edge = |after: u32| {
      let (mut low, mut high) = (1, self.count);
      while low < high {
        let middle = (low + high) / 2;
        if self.parent(middle) < after { low = middle + 1 } else { high = middle }
      }
      low as u32
    };
    edge(folder)..edge(folder + 1)
  }
}

#[derive(Default)]
pub struct Index {
  saved: Option<Saved>,
  /// What happened to saved items: gone, hidden or shown, a new date, new children.
  gone: Vec<u64>,
  hidden: HashMap<u32, bool>,
  stamps: HashMap<u32, u64>,
  grown: HashMap<u32, u32>,
  /// New items. Their numbers go on where the saved ones end.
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
    let mut index = Index::default();
    index.push(NONE, &root.to_string_lossy(), DIR);
    index
  }

  fn old(&self) -> usize {
    self.saved.as_ref().map_or(0, |saved| saved.count)
  }

  /// The place of a new item in the lists, or None for a saved one.
  fn new_at(&self, id: u32) -> Option<usize> {
    (id as usize).checked_sub(self.old())
  }

  /// Items ever added, the dead included. The upper end for `search`.
  pub fn len(&self) -> usize {
    self.old() + self.at.len()
  }

  pub fn live(&self) -> usize {
    self.len() - self.dead - 1
  }

  /// How much is held in memory only, in items.
  pub fn loose(&self) -> usize {
    self.at.len() + self.stamps.len() + self.hidden.len()
  }

  fn push(&mut self, parent: u32, name: &str, flags: u16) -> Option<u32> {
    let id = self.len() as u32;
    // Far beyond any real disk, but the numbers must not wrap.
    let size = self.text.len() + self.saved.as_ref().map_or(0, |saved| saved.text().len());
    if name.len() > LENGTH as usize || size > (u32::MAX - 8192) as usize || id == NONE {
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

  /// The item's length and flags, name and date, as they were written.
  fn raw(&self, id: u32) -> &[u8] {
    match (self.new_at(id), &self.saved) {
      (Some(new), _) => &self.text[self.at[new] as usize..],
      (None, Some(saved)) => &saved.text()[saved.at(id as usize)..],
      (None, None) => &[0, 0],
    }
  }

  fn head(&self, id: u32) -> u16 {
    let raw = self.raw(id);
    let mut head = u16::from_le_bytes([raw[0], raw[1]]);
    if self.new_at(id).is_none() {
      if self.gone[id as usize / 64] >> (id % 64) & 1 != 0 {
        head |= DEAD;
      }
      if !self.hidden.is_empty() {
        if let Some(hidden) = self.hidden.get(&id) {
          head = head & !HIDDEN | if *hidden { HIDDEN } else { 0 };
        }
      }
    }
    head
  }

  fn set_head(&mut self, id: u32, head: u16) {
    if let Some(new) = self.new_at(id) {
      let at = self.at[new] as usize;
      self.text[at..at + 2].copy_from_slice(&head.to_le_bytes());
      return;
    }
    if head & DEAD != 0 {
      self.gone[id as usize / 64] |= 1 << (id % 64);
    }
    if (self.head(id) ^ head) & HIDDEN != 0 {
      self.hidden.insert(id, head & HIDDEN != 0);
    }
  }

  pub fn name(&self, id: u32) -> &str {
    let raw = self.raw(id);
    let length = (u16::from_le_bytes([raw[0], raw[1]]) & LENGTH) as usize;
    std::str::from_utf8(&raw[2..2 + length]).unwrap_or_default()
  }

  fn parent(&self, id: u32) -> u32 {
    match (self.new_at(id), &self.saved) {
      (Some(new), _) => self.parent[new],
      (None, Some(saved)) => saved.parent(id as usize),
      (None, None) => NONE,
    }
  }

  pub fn is_live(&self, id: u32) -> bool {
    self.head(id) & DEAD == 0
  }

  pub fn stamp(&self, folder: u32) -> u64 {
    if let Some(stamp) = self.stamps.get(&folder) {
      return *stamp;
    }
    let at = 2 + self.name(folder).len();
    u64::from_le_bytes(self.raw(folder)[at..at + 8].try_into().unwrap_or_default())
  }

  fn set_stamp(&mut self, folder: u32, stamp: u64) {
    match self.new_at(folder) {
      Some(new) => {
        let at = self.at[new] as usize + 2 + self.name(folder).len();
        self.text[at..at + 8].copy_from_slice(&stamp.to_le_bytes());
      }
      None if self.stamp(folder) != stamp => drop(self.stamps.insert(folder, stamp)),
      None => {}
    }
  }

  fn children(&self, folder: u32) -> impl Iterator<Item = u32> + '_ {
    let saved = self.saved.as_ref().filter(|_| self.new_at(folder).is_none()).map_or(0..0, |saved| saved.children(folder));
    let mut id = self.new_at(folder).map_or_else(|| self.grown.get(&folder).copied().unwrap_or(NONE), |new| self.first[new]);
    let new = std::iter::from_fn(move || {
      let this = id;
      (this != NONE).then(|| {
        id = self.next[this as usize - self.old()];
        this
      })
    });
    saved.filter(|id| self.is_live(*id)).chain(new)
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
      id = self.parent(id);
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
    let mut known: HashMap<String, u32> = self.children(folder).map(|id| (self.name(id).to_string(), id)).collect();
    // The new children are linked afresh, which also drops the dead from the list.
    let mut linked = Vec::new();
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
      linked.extend(self.new_at(id).map(|_| id));
    }
    for id in known.into_values() {
      self.kill(id, &mut change.names);
    }
    for (i, id) in linked.iter().enumerate() {
      let at = *id as usize - self.old();
      self.next[at] = linked.get(i + 1).copied().unwrap_or(NONE);
    }
    let first = linked.first().copied().unwrap_or(NONE);
    match self.new_at(folder) {
      Some(new) => self.first[new] = first,
      None if first == NONE => drop(self.grown.remove(&folder)),
      None => drop(self.grown.insert(folder, first)),
    }
    self.set_stamp(folder, stamp);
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
    let old = self.old();
    if let Some(saved) = self.saved.as_ref().filter(|_| from < old) {
      scan(saved.text(), |id| saved.at(id), old, anchor, from..to.min(old), |id| if fits(id as u32) { found(id as u32) });
    }
    if to > old {
      scan(&self.text, |id| self.at[id] as usize, self.at.len(), anchor, from.saturating_sub(old)..to - old, |id| if fits((id + old) as u32) { found((id + old) as u32) });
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
      id = self.parent(id);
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

  /// Writes everything that is alive, in the order the file needs: each folder's children
  /// together. `volume` tells one disk from another that got the same letter. Everything the
  /// disk's journal had recorded by `moment` is in here.
  pub fn write(&self, out: &mut impl Write, volume: u64, moment: Moment) -> io::Result<()> {
    let mut order = Vec::with_capacity(self.live() + 1);
    let mut parents: Vec<u32> = Vec::with_capacity(self.live() + 1);
    order.push(0u32);
    parents.push(NONE);
    let mut size = 0u64;
    let mut done = 0;
    while done < order.len() {
      let id = order[done];
      let folder = self.head(id) & DIR != 0;
      size += 2 + self.name(id).len() as u64 + if folder { 8 } else { 0 };
      if folder {
        order.extend(self.children(id));
        parents.resize(order.len(), done as u32);
      }
      done += 1;
    }
    out.write_all(MAGIC)?;
    for number in [volume, moment.journal, moment.at, order.len() as u64, size] {
      out.write_all(&number.to_le_bytes())?;
    }
    let mut at = 0u32;
    for id in &order {
      out.write_all(&at.to_le_bytes())?;
      at += 2 + self.name(*id).len() as u32 + if self.head(*id) & DIR != 0 { 8 } else { 0 };
    }
    for parent in &parents {
      out.write_all(&parent.to_le_bytes())?;
    }
    drop(parents);
    let mut sum = Checksum::default();
    let mut item = Vec::new();
    for id in order {
      let (head, name) = (self.head(id), self.name(id));
      item.clear();
      item.extend((name.len() as u16 | head & (DIR | HIDDEN)).to_le_bytes());
      item.extend(name.as_bytes());
      if head & DIR != 0 {
        item.extend(self.stamp(id).to_le_bytes());
      }
      sum.add(&item);
      out.write_all(&item)?;
    }
    out.write_all(&sum.end().to_le_bytes())?;
    out.flush()
  }

  /// Opens a saved index. None when the file is not ours, is damaged, or belongs to another disk.
  pub fn open(file: &Path, root: &Path, volume: u64) -> Option<(Index, Moment)> {
    // SAFETY: this program alone writes these files, and only under a new name before it maps
    // them; it never changes one afterwards.
    let map = unsafe { Mmap::map(&File::open(file).ok()?).ok()? };
    let number = |at: usize| Some(u64::from_le_bytes(map.get(at..at + 8)?.try_into().ok()?));
    let (own, moment) = (number(8)?, Moment { journal: number(16)?, at: number(24)? });
    let (count, size) = (number(32)?, number(40)?);
    if map.get(..8)? != MAGIC || own != volume || count == 0 || count >= NONE as u64 || size > u32::MAX as u64 || map.len() as u64 != HEADER as u64 + count * 8 + size + 8 {
      return None;
    }
    let count = count as usize;
    let saved = Saved { map, count };
    let mut index = Index { gone: vec![0; count.div_ceil(64)], ..Index::default() };
    index.odd = saved.check()?;
    index.saved = Some(saved);
    index.rest();
    (Path::new(index.name(0)) == root).then_some((index, moment))
  }

  /// Gives back the memory that reading through the whole file has taken. The pages stay with
  /// the system for as long as it has room, so the next search is not slower for it.
  fn rest(&self) {
    let Some(saved) = &self.saved else { return };
    #[cfg(windows)]
    // SAFETY: the range is this mapping's own. Unlocking pages that are not locked takes them
    // out of the working set and does nothing else.
    unsafe {
      windows_sys::Win32::System::Memory::VirtualUnlock(saved.map.as_ptr().cast(), saved.map.len());
    }
    #[cfg(unix)]
    // SAFETY: the mapping is shared and read only; dropped pages are read from the file again.
    unsafe {
      let _ = saved.map.unchecked_advise(memmap2::UncheckedAdvice::DontNeed);
    }
  }
}

/// Finds the items in one text that hold the anchor, in order, each once.
fn scan(text: &[u8], at: impl Fn(usize) -> usize, count: usize, anchor: &Anchor, range: std::ops::Range<usize>, mut found: impl FnMut(usize)) {
  if range.start >= range.end {
    return;
  }
  let to = range.end;
  let text = if to < count { &text[..at(to)] } else { text };
  let mut id = range.start;
  let mut place = at(id);
  while let Some(hit) = anchor.find(text, place) {
    // Hits come in order, so the item is close ahead: widen the step until it is passed.
    let mut step = 1;
    while id + step < to && at(id + step) <= hit {
      step *= 2;
    }
    let mut end = (id + step).min(to);
    while end - id > 1 {
      let middle = (id + end) / 2;
      if at(middle) <= hit { id = middle } else { end = middle }
    }
    let begin = at(id) + 2;
    let inside = hit >= begin && hit < begin + (u16::from_le_bytes([text[begin - 2], text[begin - 1]]) & LENGTH) as usize;
    if inside {
      found(id);
      id += 1;
      if id >= to {
        return;
      }
      place = at(id);
    } else {
      place = hit + 1; // the length or the date happened to look like letters
    }
  }
}

impl Saved {
  /// Every number points where it should, so nothing later can read past an end. Returns the
  /// names that are written in an unusual way.
  fn check(&self) -> Option<Vec<u32>> {
    let text = self.text();
    let mut odd = Vec::new();
    let (mut expected, mut above) = (0usize, 0u32);
    let head = |at: usize| Some(u16::from_le_bytes([*text.get(at)?, *text.get(at + 1)?]));
    for id in 0..self.count {
      if self.at(id) != expected {
        return None;
      }
      let own = head(expected)?;
      let end = expected + 2 + (own & LENGTH) as usize;
      let name = std::str::from_utf8(text.get(expected + 2..end)?).ok()?;
      if !is_composed(name) {
        odd.push(id as u32);
      }
      expected = end + if own & DIR != 0 { 8 } else { 0 };
      if own & DEAD != 0 || id == 0 && own & DIR == 0 {
        return None;
      }
      if id > 0 {
        let parent = self.parent(id);
        if parent < above || parent as usize >= id || parent != above && head(self.at(parent as usize))? & DIR == 0 {
          return None;
        }
        above = parent;
      }
    }
    let mut sum = Checksum::default();
    sum.add(text);
    let stored = u64::from_le_bytes(self.map[self.map.len() - 8..].try_into().ok()?);
    (expected == text.len() && sum.end() == stored).then_some(odd)
  }
}

/// Eight bytes at a time, whatever the pieces it is given.
struct Checksum {
  sum: u64,
  word: [u8; 8],
  held: usize,
}

impl Default for Checksum {
  fn default() -> Self {
    Checksum { sum: 0xcbf29ce484222325, word: [0; 8], held: 0 }
  }
}

impl Checksum {
  fn add(&mut self, mut bytes: &[u8]) {
    while !bytes.is_empty() {
      let part = bytes.len().min(8 - self.held);
      self.word[self.held..self.held + part].copy_from_slice(&bytes[..part]);
      self.held += part;
      bytes = &bytes[part..];
      if self.held == 8 {
        self.mix();
      }
    }
  }

  fn mix(&mut self) {
    self.sum = (self.sum.rotate_left(5) ^ u64::from_le_bytes(self.word)).wrapping_mul(0x517cc1b727220a95);
    (self.word, self.held) = ([0; 8], 0);
  }

  fn end(mut self) -> u64 {
    if self.held > 0 {
      self.mix();
    }
    self.sum
  }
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

  fn reopened(index: &Index) -> Index {
    // Kept: a mapped file cannot be deleted on Windows.
    let dir = tempfile::tempdir().unwrap().keep();
    let file = dir.join("one.idx");
    index.write(&mut File::create(&file).unwrap(), 1, Moment::default()).unwrap();
    Index::open(&file, root(), 1).unwrap().0
  }

  #[test]
  fn saving_loses_only_the_dead() {
    let mut index = sample();
    index.reconcile(0, 13, items(&[("docs", DIR), ("Note.txt", 0)]));
    let small = reopened(&index);
    assert_eq!((small.live(), small.len(), small.loose(), small.stamp(0)), (index.live(), index.live() + 1, 0, 13));
    assert_eq!(names(&small, "note", 0, true), ["Note.txt", "note 2.txt"]);
    let docs = small.find(&root().join("docs"), false).unwrap();
    assert_eq!((small.stamp(docs), small.path(docs)), (22, root().join("docs")));
  }

  /// Changes on top of a saved index must give what the same changes give without saving.
  #[test]
  fn a_saved_index_changes_like_one_in_memory() {
    let list = |index: &Index| {
      let mut list: Vec<_> = (1..index.len() as u32).filter(|id| index.is_live(*id)).map(|id| (index.path(id), index.head(id) & !LENGTH, index.is_buried(id))).collect();
      list.sort();
      list
    };
    let (mut plain, mut saved) = (sample(), reopened(&sample()));
    assert_eq!(list(&plain), list(&saved));
    for round in 0..4 {
      for index in [&mut plain, &mut saved] {
        let docs = index.find(&root().join("docs"), false).unwrap();
        index.reconcile(docs, 40 + round, items(&[("보고서.docx", if round % 2 == 0 { HIDDEN } else { 0 }), ("old", DIR), ("note 3.txt", 0), ("deep", DIR)]));
        let deep = index.find(&root().join("docs/deep"), false).unwrap();
        index.reconcile(deep, 50, items(&[("note deep.txt", 0), (["a", "b", "c", "d"][round as usize], 0)]));
        index.reconcile(0, 60 + round, items(&[("secret", if round > 1 { DIR } else { DIR | HIDDEN }), ("docs", DIR), ("late.txt", 0)]));
      }
      assert_eq!(list(&plain), list(&saved), "round {round}");
      assert_eq!(plain.live(), saved.live());
      let docs = |index: &Index| index.stamp(index.find(&root().join("docs"), false).unwrap());
      assert_eq!((docs(&plain), saved.stamp(0)), (docs(&saved), 60 + round));
      for query in ["note", "보고", "*.txt", "d"] {
        let sorted = |index: &Index, hidden| { let mut list = names(index, query, 0, hidden); list.sort(); list };
        assert_eq!((sorted(&plain, false), sorted(&plain, true)), (sorted(&saved, false), sorted(&saved, true)), "{query}");
      }
      if round == 1 {
        saved = reopened(&saved);
      }
    }
  }

  #[test]
  fn it_survives_the_disk_and_damage_is_noticed() {
    let dir = tempfile::tempdir().unwrap();
    let mut index = sample();
    index.reconcile(0, 13, items(&[("docs", DIR), ("Note.txt", 0)]));
    let mut bytes = Vec::new();
    index.write(&mut bytes, 77, Moment { journal: 5, at: 9 }).unwrap();
    let open = |name: String, bytes: &[u8], root: &Path, volume| {
      let file = dir.path().join(name);
      std::fs::write(&file, bytes).unwrap();
      Index::open(&file, root, volume)
    };
    let (back, moment) = open("good".into(), &bytes, root(), 77).unwrap();
    assert_eq!(moment, Moment { journal: 5, at: 9 });
    assert_eq!((back.live(), names(&back, "note", 0, true)), (index.live(), names(&index, "note", 0, true)));
    assert!(back.find(&root().join("docs/old"), false).is_some());
    assert!(open("disk".into(), &bytes, root(), 78).is_none(), "another disk");
    assert!(open("root".into(), &bytes, Path::new("elsewhere"), 77).is_none());
    // No single damaged byte and no cut may be accepted or cause a panic.
    for i in 0..bytes.len() {
      let mut bad = bytes.clone();
      bad[i] ^= 0x41;
      if let Some((read, _)) = open(format!("bad{i}"), &bad, root(), 77) {
        names(&read, "note", 0, true);
        (0..read.len() as u32).for_each(|id| drop(read.path(id)));
      }
      assert!(open(format!("cut{i}"), &bytes[..i], root(), 77).is_none());
    }
  }
}
