//! Keeps an `Index` of each fixed disk true to that disk.
//!
//! One keeper thread per disk does all the changing. At start it loads the saved index, which
//! can be searched at once, and then reads again only the folders whose own date moved while
//! the program was not running. From then on the system reports each new, deleted or renamed
//! name, and the folder it happened in is read again. Reports can get lost when very much
//! happens at once; the system says so, and then all folders are checked by date.

use super::index::{Difference, Found, Index};
use super::journal::{self, Moment};
use super::listing::{read_entry, Entry};
use super::names::{fold, natural_cmp, Matcher};
use super::{folder, places};
use serde::Serialize;
use std::collections::{HashSet, VecDeque};
use std::fs;
use std::io::BufWriter;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU8, AtomicUsize, Ordering::Relaxed};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Condvar, Mutex, RwLock, Weak};
use std::time::{Duration, Instant};

pub const MAX_HITS: usize = 5000;
/// Sent ahead of the rest, so that a screenful is there at once.
const FIRST_HITS: usize = 100;
/// A change is in the disk's journal a moment before it is reported here.
const MARGIN: Duration = Duration::from_secs(10);
/// Changes are gathered this long before their folders are read.
const GATHER: Duration = Duration::from_millis(250);
const SAVE_EVERY: Duration = Duration::from_secs(2 * 60 * 60);
const RETRY: Duration = Duration::from_secs(15);
/// Changes are held in memory; with more than this many they are saved, which frees them.
const MOST_LOOSE: usize = 150_000;

/// Where the system keeps its own files.
const SYSTEM: &str = if cfg!(windows) { "C:\\Windows" } else { "/usr" };

pub const LOADING: u8 = 0;
/// The first reading of a whole disk. Searchable, but not complete yet.
pub const BUILDING: u8 = 1;
/// A saved index is in use while its folders are checked.
pub const CHECKING: u8 = 2;
pub const READY: u8 = 3;
/// The disk does not answer.
pub const AWAY: u8 = 4;

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Status {
  pub root: String,
  pub state: &'static str,
  pub count: usize,
}

enum Event {
  /// Something in this folder was added, removed or renamed.
  Dirty(PathBuf),
  /// Changes were lost, or cannot be reported here: check everything.
  Sweep,
  /// The disk was taken away.
  #[cfg(windows)]
  Lost,
}

pub struct Volume {
  root: PathBuf,
  id: u64,
  dir: PathBuf,
  /// Saved files are never changed, because they are mapped: each saving makes the next one,
  /// `name.1.idx`, `name.2.idx`, and deletes the one before.
  serial: AtomicUsize,
  index: RwLock<Index>,
  state: AtomicU8,
  stop: AtomicBool,
  unsaved: AtomicBool,
  /// The index holds all that the disk's journal had by then.
  moment: Mutex<Moment>,
  events: Mutex<Sender<Event>>,
  live: Arc<Live>,
}

/// The searches on screen. A changed name that fits one of them makes it look again.
#[derive(Default)]
struct Live(Mutex<Vec<Weak<Session>>>);

struct Session {
  matcher: Matcher,
  stale: AtomicBool,
}

impl Live {
  fn changed(&self, names: &[String]) {
    let Ok(mut list) = self.0.lock() else { return };
    list.retain(|session| session.strong_count() > 0);
    for session in list.iter().filter_map(Weak::upgrade).filter(|s| !s.stale.load(Relaxed)) {
      if names.iter().any(|name| session.matcher.matches(name)) {
        session.stale.store(true, Relaxed);
      }
    }
  }
}

fn threads() -> usize {
  std::thread::available_parallelism().map_or(4, usize::from)
}

// ---------------------------------------------------------------------------------------
// The service

#[derive(Default)]
pub struct Volumes {
  list: RwLock<Vec<Arc<Volume>>>,
  live: Arc<Live>,
}

impl Volumes {
  /// Starts a keeper for each root that has none yet, and stops those whose disk is not listed.
  pub fn start(&self, roots: &[PathBuf], dir: &Path) {
    let Ok(mut list) = self.list.write() else { return };
    list.retain(|volume| {
      let keep = roots.contains(&volume.root);
      if !keep {
        volume.end();
      }
      keep
    });
    for root in roots {
      if list.iter().any(|volume| volume.root == *root) {
        continue;
      }
      let (sender, events) = channel();
      let volume = Arc::new(Volume {
        id: places::volume_id(root),
        dir: dir.to_path_buf(),
        serial: AtomicUsize::new(0),
        index: RwLock::new(Index::new(root)),
        state: AtomicU8::new(LOADING),
        stop: AtomicBool::new(false),
        unsaved: AtomicBool::new(false),
        moment: Mutex::default(),
        events: Mutex::new(sender),
        live: self.live.clone(),
        root: root.clone(),
      });
      list.push(volume.clone());
      std::thread::spawn(move || volume.keep(events));
    }
  }

  pub fn stop(&self) {
    if let Ok(mut list) = self.list.write() {
      list.drain(..).for_each(|volume| volume.end());
    }
  }

  /// At the end of the program: what changed since the last save.
  pub fn save(&self) {
    let list = self.list.read().map(|list| list.clone()).unwrap_or_default();
    std::thread::scope(|scope| {
      for volume in list.iter().filter(|v| v.unsaved.load(Relaxed) && v.state.load(Relaxed) == READY) {
        // The file in use cannot be deleted while it is mapped; the next start does that.
        scope.spawn(|| volume.write());
      }
    });
  }

  pub fn status(&self) -> Vec<Status> {
    let list = self.list.read().map(|list| list.clone()).unwrap_or_default();
    list
      .iter()
      .map(|volume| Status {
        root: volume.root.to_string_lossy().into_owned(),
        state: ["loading", "building", "checking", "ready", "away"][volume.state.load(Relaxed) as usize],
        count: volume.index.read().map_or(0, |index| index.live()),
      })
      .collect()
  }

  /// Our own file operations need not wait for the system to report them.
  pub fn touch<'a>(&self, paths: impl IntoIterator<Item = &'a Path>) {
    let list = self.list.read().map(|list| list.clone()).unwrap_or_default();
    for path in paths {
      if let (Some(parent), Some(volume)) = (path.parent(), holder(&list, path)) {
        volume.send(Event::Dirty(parent.to_path_buf()));
      }
    }
  }

  /// The indexed volume a folder is on, when its index can already answer for that folder.
  fn for_folder(&self, folder: &Path) -> Option<Arc<Volume>> {
    let volume = holder(&self.list.read().ok()?, folder)?;
    let usable = matches!(volume.state.load(Relaxed), READY | CHECKING) && volume.index.read().ok()?.find(folder, false).is_some();
    usable.then_some(volume)
  }

  fn searchable(&self) -> Vec<Arc<Volume>> {
    self.list.read().map(|list| list.iter().filter(|v| v.state.load(Relaxed) != AWAY).cloned().collect()).unwrap_or_default()
  }
}

/// The volume with the longest root that holds the path: "/home" before "/".
fn holder(list: &[Arc<Volume>], path: &Path) -> Option<Arc<Volume>> {
  list.iter().filter(|v| path.starts_with(&v.root)).max_by_key(|v| v.root.as_os_str().len()).cloned()
}

fn file_name(root: &Path) -> String {
  let name: String = root.to_string_lossy().chars().filter(|c| c.is_ascii_alphanumeric()).take(40).collect();
  // Two roots can shorten to one name; the hash keeps them apart.
  let hash = root.to_string_lossy().bytes().fold(5381u32, |h, b| h.wrapping_mul(33) ^ b as u32);
  format!("{name}-{hash:08x}")
}

// ---------------------------------------------------------------------------------------
// Searching

/// Hits for the page. `restart` means: these replace everything shown so far.
pub struct Hits {
  pub entries: Vec<Entry>,
  pub restart: bool,
  /// All matches, of which only the best `MAX_HITS` are sent.
  pub total: usize,
  pub done: bool,
}

/// Answers from the index and stays until cancelled, sending the list again whenever something
/// changes it. `folder` None means every indexed disk. False when the index cannot answer.
pub fn search(volumes: &Volumes, folder: Option<&Path>, query: &str, hidden: bool, cancel: &AtomicBool, mut send: impl FnMut(Hits)) -> bool {
  let scope = match folder {
    Some(folder) => match volumes.for_folder(folder) {
      Some(volume) => vec![volume],
      None => return false,
    },
    None => volumes.searchable(),
  };
  if scope.is_empty() {
    return false;
  }
  let session = Arc::new(Session { matcher: Matcher::new(query), stale: AtomicBool::new(false) });
  if let Ok(mut live) = volumes.live.0.lock() {
    live.push(Arc::downgrade(&session));
  }
  let settled = |scope: &[Arc<Volume>]| scope.iter().all(|v| matches!(v.state.load(Relaxed), READY | AWAY));
  let mut shown: Option<Vec<PathBuf>> = None;
  loop {
    let complete = settled(&scope);
    session.stale.store(false, Relaxed);
    let began = Instant::now();
    let (paths, total) = collect(&scope, folder, &session.matcher, hidden, cancel);
    if cancel.load(Relaxed) {
      return true;
    }
    let fresh = shown.as_ref() != Some(&paths);
    if fresh && shown.is_none() && paths.len() > FIRST_HITS {
      send(Hits { entries: read_all(&paths[..FIRST_HITS]), restart: true, total, done: false });
    }
    if fresh || complete {
      let entries = if fresh { read_all(&paths) } else { Vec::new() };
      send(Hits { entries, restart: fresh, total, done: complete });
      shown = Some(paths);
    }
    // Looking again costs at most a tenth of the time, however busy the disk is.
    let resume = Instant::now() + (began.elapsed() * 10).max(Duration::from_millis(200));
    while Instant::now() < resume || (complete && !session.stale.load(Relaxed)) {
      if cancel.load(Relaxed) {
        return true;
      }
      std::thread::sleep(Duration::from_millis(40));
    }
  }
}

/// The best matches of every volume, as paths, and how many there were.
fn collect(scope: &[Arc<Volume>], folder: Option<&Path>, matcher: &Matcher, hidden: bool, cancel: &AtomicBool) -> (Vec<PathBuf>, usize) {
  const PART: usize = 1 << 16;
  let anchor = matcher.anchor();
  let mut all: Vec<(u8, String, PathBuf)> = Vec::new();
  let mut total = 0;
  for volume in scope {
    let Ok(index) = volume.index.read() else { continue };
    let Some(within) = folder.map_or(Some(0), |folder| index.find(folder, false)) else { continue };
    let next = AtomicUsize::new(0);
    let work = || {
      // A hit is one number, rank first, so that the best are simply the smallest.
      let mut best = Vec::new();
      let mut count = 0;
      while !cancel.load(Relaxed) {
        let from = next.fetch_add(PART, Relaxed);
        if from >= index.len() {
          break;
        }
        index.search(matcher, anchor.as_ref(), from, (from + PART).min(index.len()), within, hidden, |id| {
          count += 1;
          best.push((matcher.rank(index.name(id)) as u64) << 32 | id as u64);
        });
        if best.len() > MAX_HITS * 4 {
          keep_best(&mut best);
        }
      }
      keep_best(&mut best);
      (best, count)
    };
    let mut best = std::thread::scope(|scope| {
      let running: Vec<_> = (1..index.len().div_ceil(PART).min(threads())).map(|_| scope.spawn(&work)).collect();
      let (mut best, mut count) = work();
      for (more, found) in running.into_iter().filter_map(|thread| thread.join().ok()) {
        best.extend(more);
        count += found;
      }
      total += count;
      best
    });
    keep_best(&mut best);
    all.extend(best.into_iter().map(|hit| (hit as u32, (hit >> 32) as u8)).map(|(id, rank)| (rank, fold(index.name(id)), index.path(id))));
  }
  all.sort_unstable_by(|a, b| a.0.cmp(&b.0).then_with(|| natural_cmp(&a.1, &b.1)).then_with(|| a.2.cmp(&b.2)));
  all.truncate(MAX_HITS);
  (all.into_iter().map(|(_, _, path)| path).collect(), total)
}

fn keep_best(hits: &mut Vec<u64>) {
  if hits.len() > MAX_HITS {
    hits.select_nth_unstable(MAX_HITS);
    hits.truncate(MAX_HITS);
  }
}

/// Sizes and dates come from the disk itself, so they are true, and what is gone drops out.
fn read_all(paths: &[PathBuf]) -> Vec<Entry> {
  let read = |part: &[PathBuf]| part.iter().filter_map(|path| read_entry(path, Some(path.symlink_metadata().ok()?))).collect::<Vec<_>>();
  if paths.len() < 64 {
    return read(paths);
  }
  std::thread::scope(|scope| {
    let running: Vec<_> = paths.chunks(paths.len().div_ceil(threads().min(16))).map(|part| scope.spawn(move || read(part))).collect();
    running.into_iter().flat_map(|thread| thread.join().unwrap_or_default()).collect()
  })
}

// ---------------------------------------------------------------------------------------
// Keeping

enum Task {
  Read(u32, PathBuf),
  Check(u32),
}

struct Answer {
  id: u32,
  /// None: nothing to change, or the folder could not be read and is left as it was.
  content: Option<(u64, Vec<Found>)>,
}

impl Volume {
  fn send(&self, event: Event) {
    if let Ok(sender) = self.events.lock() {
      let _ = sender.send(event);
    }
  }

  fn end(&self) {
    self.stop.store(true, Relaxed);
    self.send(Event::Sweep); // wakes the keeper so that it notices
  }

  fn stopped(&self) -> bool {
    self.stop.load(Relaxed)
  }

  fn set(&self, state: u8) {
    self.state.store(state, Relaxed);
  }

  fn keep(self: Arc<Self>, events: Receiver<Event>) {
    be_modest();
    // Watching starts first: what changes during the reading is then looked at once more.
    let mut watch = Watch::new(&self);
    let loaded = self.load();
    let mut recent = (Instant::now(), journal::now(&self.root).unwrap_or_default());
    let mut caught_up = false;
    if let Some((loaded, moment)) = loaded {
      if let Ok(mut index) = self.index.write() {
        *index = loaded;
      }
      self.set(CHECKING);
      if let Some(folders) = journal::changed_since(&self.root, moment) {
        self.refresh(folders);
        caught_up = true;
      }
    } else {
      self.set(BUILDING);
    }
    if caught_up {
      self.ready();
    } else {
      self.settle();
    }
    self.know(recent.1);
    self.save();
    let mut saved = Instant::now();
    let mut pause = GATHER;
    while !self.stopped() {
      let wait = if self.state.load(Relaxed) == AWAY { RETRY } else { watch.sweep_after().unwrap_or(SAVE_EVERY) };
      let first = match events.recv_timeout(wait) {
        Ok(event) => event,
        Err(RecvTimeoutError::Timeout) => Event::Sweep,
        Err(RecvTimeoutError::Disconnected) => return,
      };
      if self.stopped() {
        return;
      }
      std::thread::sleep(pause);
      let mut folders = HashSet::new();
      let mut sweep = false;
      let mut caught = None;
      for event in std::iter::once(first).chain(events.try_iter()) {
        match event {
          Event::Dirty(folder) => drop(folders.insert(folder)),
          Event::Sweep => sweep = true,
          #[cfg(windows)]
          Event::Lost => {
            sweep = true;
            self.set(AWAY);
          }
        }
      }
      if recent.0.elapsed() > MARGIN {
        // All up to the last look has been reported by now, and is in the index or in this batch.
        let now = (Instant::now(), journal::now(&self.root).unwrap_or_default());
        caught = Some(std::mem::replace(&mut recent, now).1);
      }
      let began = Instant::now();
      if self.state.load(Relaxed) == AWAY {
        // Back again, perhaps as another disk under the same letter.
        if fs::read_dir(&self.root).is_err() {
          continue;
        }
        watch = Watch::new(&self);
      }
      if sweep {
        self.settle();
      } else {
        self.refresh(folders);
      }
      if let Some(moment) = caught {
        self.know(moment);
      }
      watch.follow(&self);
      // A disk that never rests gets a sixth of the time at most.
      pause = (began.elapsed() * 5).clamp(GATHER, Duration::from_secs(20));
      let loose = self.index.read().map_or(0, |index| index.loose());
      if self.unsaved.load(Relaxed) && saved.elapsed() > SAVE_EVERY || loose > MOST_LOOSE {
        self.save();
        saved = Instant::now();
      }
    }
  }

  /// Checks every folder; on an empty index that reads the whole disk.
  fn settle(&self) {
    if fs::read_dir(&self.root).is_err() {
      return self.set(AWAY);
    }
    let tasks = self.index.read().map(|index| index.folders()).unwrap_or_default();
    // Even one folder to check can turn out to be a whole disk.
    self.crawl(tasks.into_iter().map(Task::Check).collect(), threads().clamp(2, 12));
    if self.stopped() {
      return;
    }
    self.ready();
  }

  fn ready(&self) {
    if !self.stopped() {
      self.set(READY);
    }
  }

  fn know(&self, moment: Moment) {
    if let Ok(mut own) = self.moment.lock() {
      *own = moment;
    }
  }

  fn refresh(&self, folders: HashSet<PathBuf>) {
    let mut tasks = Vec::new();
    if let Ok(index) = self.index.read() {
      let ids: HashSet<u32> = folders.iter().filter_map(|folder| index.find(folder, true)).collect();
      tasks.extend(ids.into_iter().map(|id| Task::Read(id, index.path(id))));
    }
    self.crawl(tasks, 3);
  }

  /// Workers read folders; this thread alone puts what they found into the index, and hands
  /// out the folders that turned up.
  fn crawl(&self, tasks: Vec<Task>, workers: usize) {
    let mut open = tasks.len();
    let queue = Mutex::new(VecDeque::from(tasks));
    let (more, over) = (Condvar::new(), AtomicBool::new(open == 0));
    let (sender, answers) = channel::<Answer>();
    std::thread::scope(|scope| {
      for _ in 0..workers {
        let sender = sender.clone();
        let (queue, more, over) = (&queue, &more, &over);
        scope.spawn(move || {
          be_modest();
          loop {
            let task = {
              let Ok(mut waiting) = queue.lock() else { return };
              loop {
                if over.load(Relaxed) {
                  return;
                }
                match waiting.pop_front() {
                  Some(task) => break task,
                  None => match more.wait(waiting) {
                    Ok(guard) => waiting = guard,
                    Err(_) => return,
                  },
                }
              }
            };
            if sender.send(self.look(task)).is_err() {
              return;
            }
          }
        });
      }
      while open > 0 && !self.stopped() {
        let Ok(answer) = answers.recv() else { break };
        let batch: Vec<Answer> = std::iter::once(answer).chain(answers.try_iter().take(1000)).collect();
        open -= batch.len();
        let new = self.apply(batch);
        open += new.len();
        if !new.is_empty() {
          if let Ok(mut waiting) = queue.lock() {
            for (task, later) in new {
              if later {
                waiting.push_back(task);
              } else {
                waiting.push_front(task);
              }
            }
          }
          more.notify_all();
        }
      }
      // Set under the lock, or a worker about to wait would miss it.
      let guard = queue.lock();
      over.store(true, Relaxed);
      drop(guard);
      more.notify_all();
    });
  }

  /// Puts answers into the index and returns the folders that turned up, each with whether it
  /// can wait: hidden and system folders hold most of a disk's names and few anyone looks for.
  fn apply(&self, batch: Vec<Answer>) -> Vec<(Task, bool)> {
    let mut tasks = Vec::new();
    let mut names = Vec::new();
    if batch.iter().any(|answer| answer.content.is_some()) {
      if let Ok(mut index) = self.index.write() {
        for Answer { id, content } in batch {
          let Some((stamp, found)) = content else { continue };
          let Difference { new_folders, names: changed } = index.reconcile(id, stamp, found);
          tasks.extend(new_folders.into_iter().map(|id| {
            let path = index.path(id);
            let later = index.is_buried(id) || path.starts_with(SYSTEM);
            (Task::Read(id, path), later)
          }));
          names.extend(changed);
        }
      }
    }
    if !names.is_empty() {
      self.unsaved.store(true, Relaxed);
      self.live.changed(&names);
    }
    tasks
  }

  fn look(&self, task: Task) -> Answer {
    let (id, path, known) = match task {
      Task::Read(id, path) => (id, path, None),
      Task::Check(id) => match self.index.read() {
        Ok(index) if index.is_live(id) => (id, index.path(id), Some(index.stamp(id))),
        _ => return Answer { id, content: None },
      },
    };
    let content = folder::read(&path, known, &self.root, self.id).and_then(|(stamp, found)| Some((stamp, found?)));
    Answer { id, content }
  }

  /// The numbered files of this volume, the newest first.
  fn files(&self) -> Vec<(usize, PathBuf)> {
    let name = file_name(&self.root);
    let number = |path: &Path| path.file_name()?.to_str()?.strip_prefix(&name)?.strip_prefix('.')?.strip_suffix(".idx")?.parse().ok();
    let mut files: Vec<_> = fs::read_dir(&self.dir).into_iter().flatten().flatten().filter_map(|item| Some((number(&item.path())?, item.path()))).collect();
    files.sort_by(|a, b| b.cmp(a));
    files
  }

  /// The newest file that is whole. All others go, and so does one of an earlier version.
  fn load(&self) -> Option<(Index, Moment)> {
    let _ = fs::remove_file(self.dir.join(format!("{}.idx", file_name(&self.root))));
    let mut loaded = None;
    for (serial, file) in self.files() {
      self.serial.fetch_max(serial, Relaxed);
      if loaded.is_none() {
        loaded = Index::open(&file, &self.root, self.id);
        if loaded.is_some() {
          continue;
        }
      }
      let _ = fs::remove_file(file);
    }
    loaded
  }

  /// Writes the index and goes on with the file instead of what was in memory. Only the keeper
  /// changes the index, so nothing can come in between.
  fn save(&self) {
    if self.write().is_some() {
      if let (Some((_, file)), Ok(mut index)) = (self.files().first(), self.index.write()) {
        if let Some((mapped, _)) = Index::open(file, &self.root, self.id) {
          *index = mapped;
        }
      }
      for (_, old) in self.files().iter().skip(1) {
        let _ = fs::remove_file(old);
      }
    }
  }

  fn write(&self) -> Option<()> {
    if self.stopped() || self.state.load(Relaxed) != READY {
      return None;
    }
    let serial = self.serial.fetch_add(1, Relaxed) + 1;
    let file = self.dir.join(format!("{}.{serial}.idx", file_name(&self.root)));
    let part = file.with_extension("part");
    self.unsaved.store(false, Relaxed);
    // Read before the index is: what comes in between is then only looked at twice.
    let moment = self.moment.lock().map(|moment| *moment).unwrap_or_default();
    let written = fs::create_dir_all(&self.dir).and_then(|()| {
      let mut out = BufWriter::with_capacity(1 << 20, fs::File::create(&part)?);
      let index = self.index.read().map_err(|_| std::io::Error::other("index"))?;
      index.write(&mut out, self.id, moment)?;
      drop(out);
      fs::rename(&part, &file)
    });
    if let Err(error) = &written {
      self.unsaved.store(true, Relaxed);
      eprintln!("MyFileExplorer: {}: {error}", file.display());
    }
    written.ok()
  }
}

/// Indexing yields to whatever the reader is doing.
fn be_modest() {
  #[cfg(windows)]
  // SAFETY: the pseudo handle of the calling thread is always valid.
  unsafe {
    use windows_sys::Win32::System::Threading::{GetCurrentThread, SetThreadPriority, THREAD_PRIORITY_BELOW_NORMAL};
    SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_BELOW_NORMAL);
  }
}

// ---------------------------------------------------------------------------------------
// Hearing of changes

/// Windows reports a whole disk through one handle. Only names are asked for: files being
/// written, which happens all the time, say nothing.
#[cfg(windows)]
struct Watch(Arc<OwnedHandle>);

#[cfg(windows)]
use std::os::windows::io::{AsRawHandle, OwnedHandle};

#[cfg(windows)]
impl Watch {
  fn new(volume: &Arc<Volume>) -> Watch {
    use std::os::windows::fs::OpenOptionsExt;
    // FILE_LIST_DIRECTORY, shared with everyone, FILE_FLAG_BACKUP_SEMANTICS to open a folder.
    let opened = fs::OpenOptions::new().access_mode(1).share_mode(7).custom_flags(0x0200_0000).open(&volume.root);
    let opened = opened.or_else(|_| {
      volume.send(Event::Lost);
      fs::File::open("NUL")
    });
    let handle = Arc::new(OwnedHandle::from(opened.expect("the null device")));
    let (volume, own) = (Arc::downgrade(volume), handle.clone());
    std::thread::spawn(move || listen(&volume, &own));
    Watch(handle)
  }

  fn sweep_after(&self) -> Option<Duration> {
    None
  }

  fn follow(&mut self, _volume: &Volume) {}
}

#[cfg(windows)]
impl Drop for Watch {
  fn drop(&mut self) {
    // SAFETY: the handle is open as long as either side holds it; this ends the pending read.
    unsafe { windows_sys::Win32::System::IO::CancelIoEx(self.0.as_raw_handle(), std::ptr::null()) };
  }
}

#[cfg(windows)]
fn listen(volume: &Weak<Volume>, handle: &OwnedHandle) {
  use windows_sys::Win32::Foundation::{ERROR_NOTIFY_ENUM_DIR, ERROR_OPERATION_ABORTED};
  use windows_sys::Win32::Storage::FileSystem::{ReadDirectoryChangesW, FILE_NOTIFY_CHANGE_DIR_NAME, FILE_NOTIFY_CHANGE_FILE_NAME};
  // As u32 so that the records in it are aligned.
  let mut buffer = vec![0u32; 256 * 1024];
  loop {
    let mut size = 0u32;
    // SAFETY: the buffer and `size` outlive this blocking call, and its length is passed in bytes.
    let ok = unsafe {
      ReadDirectoryChangesW(
        handle.as_raw_handle(),
        buffer.as_mut_ptr().cast(),
        (buffer.len() * 4) as u32,
        1,
        FILE_NOTIFY_CHANGE_FILE_NAME | FILE_NOTIFY_CHANGE_DIR_NAME,
        &mut size,
        std::ptr::null_mut(),
        None,
      )
    };
    let error = std::io::Error::last_os_error().raw_os_error().unwrap_or(0) as u32;
    let Some(volume) = volume.upgrade().filter(|volume| !volume.stopped()) else { return };
    if ok == 0 && error == ERROR_OPERATION_ABORTED {
      return;
    }
    if ok == 0 && error != ERROR_NOTIFY_ENUM_DIR {
      return volume.send(Event::Lost);
    }
    if ok == 0 || size == 0 {
      // More happened than fits; which folders is not known.
      volume.send(Event::Sweep);
      continue;
    }
    let mut last = PathBuf::new();
    for name in records(&buffer, size as usize) {
      let folder = volume.root.join(name).parent().map(Path::to_path_buf).unwrap_or_default();
      if folder != last {
        volume.send(Event::Dirty(folder.clone()));
        last = folder;
      }
    }
  }
}

/// The names in a buffer of FILE_NOTIFY_INFORMATION: next offset, action, length, UTF-16 name.
#[cfg(windows)]
fn records(buffer: &[u32], size: usize) -> Vec<PathBuf> {
  use std::os::windows::ffi::OsStringExt;
  let mut names = Vec::new();
  let mut at = 0;
  while at * 4 + 12 <= size {
    let units = buffer[at + 2] as usize / 2;
    let Some(words) = buffer.get(at + 3..at + 3 + units.div_ceil(2)) else { break };
    let name: Vec<u16> = words.iter().flat_map(|word| [*word as u16, (*word >> 16) as u16]).take(units).collect();
    names.push(std::ffi::OsString::from_wide(&name).into());
    match buffer[at] as usize / 4 {
      0 => break,
      step => at += step,
    }
  }
  names
}

/// macOS reports whole trees too.
#[cfg(target_os = "macos")]
struct Watch(Option<notify::RecommendedWatcher>);

#[cfg(target_os = "macos")]
impl Watch {
  fn new(volume: &Arc<Volume>) -> Watch {
    use notify::Watcher;
    let own = Arc::downgrade(volume);
    let mut watcher = notify::recommended_watcher(move |event| report(&own, event)).ok();
    if let Some(watching) = &mut watcher {
      if watching.watch(&volume.root, notify::RecursiveMode::Recursive).is_err() {
        watcher = None;
      }
    }
    Watch(watcher)
  }

  fn sweep_after(&self) -> Option<Duration> {
    self.0.is_none().then_some(Duration::from_secs(60))
  }

  fn follow(&mut self, _volume: &Volume) {}
}

/// Linux reports single folders, each costing kernel memory. The reader's own folders are
/// watched; the rest of the disk is checked by date about once a minute.
#[cfg(target_os = "linux")]
struct Watch {
  watcher: Option<notify::RecommendedWatcher>,
  known: HashSet<PathBuf>,
}

#[cfg(target_os = "linux")]
impl Watch {
  const MOST: usize = 20_000;

  fn new(volume: &Arc<Volume>) -> Watch {
    let own = Arc::downgrade(volume);
    Watch { watcher: notify::recommended_watcher(move |event| report(&own, event)).ok(), known: HashSet::new() }
  }

  fn sweep_after(&self) -> Option<Duration> {
    Some(Duration::from_secs(60))
  }

  fn follow(&mut self, volume: &Volume) {
    use notify::Watcher;
    let Some(watcher) = &mut self.watcher else { return };
    let home = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_default();
    let within = if volume.root.starts_with(&home) { volume.root.clone() } else { home };
    let folders = volume.index.read().map(|index| index.visible_folders(&within, Self::MOST)).unwrap_or_default();
    self.known.retain(|path| path.is_dir());
    for path in folders {
      if self.known.len() >= Self::MOST {
        return;
      }
      if !self.known.contains(&path) {
        if watcher.watch(&path, notify::RecursiveMode::NonRecursive).is_err() {
          return; // the system's limit; the check by date covers the rest
        }
        // Something may have come in before the watch did.
        volume.send(Event::Dirty(path.clone()));
        self.known.insert(path);
      }
    }
  }
}

#[cfg(not(windows))]
fn report(volume: &Weak<Volume>, event: notify::Result<notify::Event>) {
  use notify::event::{EventKind, ModifyKind};
  let Some(volume) = volume.upgrade() else { return };
  let Ok(event) = event else { return volume.send(Event::Sweep) };
  if event.need_rescan() {
    return volume.send(Event::Sweep);
  }
  if matches!(event.kind, EventKind::Create(_) | EventKind::Remove(_) | EventKind::Modify(ModifyKind::Name(_)) | EventKind::Any) {
    for path in event.paths {
      volume.send(Event::Dirty(path.parent().unwrap_or(&path).to_path_buf()));
    }
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  struct Lab {
    disk: tempfile::TempDir,
    store: tempfile::TempDir,
    volumes: Arc<Volumes>,
  }

  impl Lab {
    fn new() -> Lab {
      let lab = Lab { disk: tempfile::tempdir().unwrap(), store: tempfile::tempdir().unwrap(), volumes: Arc::default() };
      fs::create_dir_all(lab.at("a/b/c")).unwrap();
      fs::write(lab.at("a/b/c/needle one.txt"), "1").unwrap();
      fs::write(lab.at("a/other.txt"), "2").unwrap();
      lab
    }
    fn at(&self, path: &str) -> PathBuf {
      self.disk.path().join(path)
    }
    fn start(&self) {
      self.volumes.start(&[self.disk.path().to_path_buf()], self.store.path());
      wait("ready", || self.volumes.status()[0].state == "ready");
    }
    fn names(&self, query: &str) -> Vec<String> {
      let list = self.volumes.searchable();
      let (paths, _) = collect(&list, None, &Matcher::new(query), false, &AtomicBool::new(false));
      paths.iter().map(|p| p.file_name().unwrap().to_string_lossy().into_owned()).collect()
    }
  }

  impl Drop for Lab {
    fn drop(&mut self) {
      self.volumes.stop();
    }
  }

  fn wait(what: &str, check: impl Fn() -> bool) {
    let until = Instant::now() + Duration::from_secs(if cfg!(target_os = "linux") { 90 } else { 15 });
    while !check() {
      assert!(Instant::now() < until, "timed out waiting for: {what}");
      std::thread::sleep(Duration::from_millis(20));
    }
  }

  #[test]
  fn a_disk_is_read_and_then_followed() {
    let lab = Lab::new();
    lab.start();
    assert_eq!(lab.names("needle"), ["needle one.txt"]);
    fs::write(lab.at("a/needle two.txt"), "").unwrap();
    wait("a new file", || lab.names("needle").len() == 2);
    fs::rename(lab.at("a/needle two.txt"), lab.at("a/thread.txt")).unwrap();
    wait("a renamed file", || lab.names("needle").len() == 1 && lab.names("thread").len() == 1);
    // A folder moved in arrives in one report, with everything that is in it.
    let outside = tempfile::tempdir_in(lab.store.path()).unwrap();
    fs::create_dir_all(outside.path().join("deep/er")).unwrap();
    fs::write(outside.path().join("deep/er/needle three.txt"), "").unwrap();
    fs::rename(outside.path().join("deep"), lab.at("deep")).unwrap();
    wait("a folder moved in", || lab.names("needle three").len() == 1);
    fs::remove_dir_all(lab.at("a")).unwrap();
    wait("a deleted folder", || lab.names("needle") == ["needle three.txt"] && lab.names("thread").is_empty());
  }

  #[test]
  fn changes_made_while_it_was_off_are_found() {
    let lab = Lab::new();
    lab.start();
    wait("the saved file", || fs::read_dir(lab.store.path()).unwrap().flatten().any(|i| i.path().extension().is_some_and(|e| e == "idx")));
    lab.volumes.stop();
    std::thread::sleep(Duration::from_millis(50));
    fs::write(lab.at("a/b/needle later.txt"), "").unwrap();
    fs::remove_file(lab.at("a/b/c/needle one.txt")).unwrap();
    lab.start();
    assert_eq!(lab.names("needle"), ["needle later.txt"]);
    assert_eq!(lab.names("other"), ["other.txt"]);
  }

  #[test]
  fn an_open_search_follows_the_disk() {
    let lab = Lab::new();
    lab.start();
    let (cancel, seen) = (Arc::new(AtomicBool::new(false)), Arc::new(Mutex::new(Vec::<Vec<String>>::new())));
    let running = {
      let (volumes, cancel, seen, folder) = (lab.volumes.clone(), cancel.clone(), seen.clone(), lab.at("a"));
      std::thread::spawn(move || {
        search(&volumes, Some(&folder), "needle", false, &cancel, |hits| {
          if hits.restart {
            seen.lock().unwrap().push(hits.entries.into_iter().map(|e| e.name).collect());
          }
        })
      })
    };
    let last = |names: &[&str]| seen.lock().unwrap().last().is_some_and(|l| l == names);
    wait("the first answer", || last(&["needle one.txt"]));
    fs::write(lab.at("needle outside.txt"), "").unwrap();
    fs::write(lab.at("a/needle 9.txt"), "").unwrap();
    wait("a new file", || last(&["needle 9.txt", "needle one.txt"]));
    fs::remove_file(lab.at("a/b/c/needle one.txt")).unwrap();
    wait("a deleted file", || last(&["needle 9.txt"]));
    cancel.store(true, Relaxed);
    assert!(running.join().unwrap());
    // A folder nobody indexed is left to the ordinary search.
    assert!(!search(&lab.volumes, Some(lab.store.path()), "x", false, &AtomicBool::new(false), |_| {}));
  }

  /// `cargo test --release --lib whole_disk -- --ignored --nocapture`: reads the real system
  /// disk, changes nothing on it, and prints how long everything took.
  #[test]
  #[ignore]
  fn whole_disk() {
    let store = tempfile::tempdir().unwrap();
    let roots: Vec<PathBuf> = std::env::var("MFE_ROOTS").unwrap_or_else(|_| if cfg!(windows) { "C:\\" } else { "/" }.into()).split(';').map(PathBuf::from).collect();
    let volumes = Volumes::default();
    let ready = |volumes: &Volumes| volumes.status().iter().all(|s| s.state == "ready");
    let mut began = Instant::now();
    for round in ["first reading", "after a restart"] {
      volumes.start(&roots, store.path());
      let mut told = Instant::now();
      while !ready(&volumes) {
        std::thread::sleep(Duration::from_millis(20));
        if told.elapsed() > Duration::from_secs(5) {
          told = Instant::now();
          let visible = collect(&volumes.searchable(), None, &Matcher::new("*"), false, &AtomicBool::new(false)).1;
          println!("  {:.0?}: {:?}, {visible} not hidden", began.elapsed(), volumes.status().iter().map(|s| (s.state, s.count)).collect::<Vec<_>>());
        }
      }
      println!("{round}: {:.1?}  {:?}", began.elapsed(), volumes.status());
      for query in ["report", "report", "*.dll", "보고서", "a", "final 2026", "zzqx nothing"] {
        let began = Instant::now();
        let (paths, total) = collect(&volumes.searchable(), None, &Matcher::new(query), true, &AtomicBool::new(false));
        let found = began.elapsed();
        read_all(&paths[..paths.len().min(FIRST_HITS)]);
        let first = began.elapsed();
        read_all(&paths);
        println!("  {query:14} {total:>8} matches in {found:>8.1?}, first {FIRST_HITS} listed in {first:>8.1?}, all in {:>8.1?}", began.elapsed() - (first - found));
      }
      std::thread::sleep(Duration::from_secs(4)); // let it be saved
      volumes.stop();
      began = Instant::now();
    }
    let size: u64 = fs::read_dir(store.path()).unwrap().flatten().map(|i| i.metadata().unwrap().len()).sum();
    println!("saved: {} MB", size >> 20);
  }
}
