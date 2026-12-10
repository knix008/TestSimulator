//! What the server tells its windows: log lines, the client list, questions for the local user,
//! chat and file transfer progress. Subscribers get every event through a channel.

use serde::Serialize;
use std::collections::VecDeque;
use std::io::Write;
use std::path::PathBuf;
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

pub fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Level {
    Error = 0,
    Warn = 1,
    Info = 2,
    Debug = 3,
}

impl Level {
    pub fn parse(text: &str) -> Level {
        match text {
            "error" => Level::Error,
            "warn" => Level::Warn,
            "debug" => Level::Debug,
            _ => Level::Info,
        }
    }
    pub fn name(&self) -> &'static str {
        match self {
            Level::Error => "error",
            Level::Warn => "warn",
            Level::Info => "info",
            Level::Debug => "debug",
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogEntry {
    pub id: u64,
    pub at: u64,
    pub level: Level,
    /// A message key the windows translate (with `args`), or plain text.
    pub key: String,
    pub args: serde_json::Value,
    pub text: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Event {
    Log(LogEntry),
    Status { status: serde_json::Value },
    Clients { clients: serde_json::Value },
    #[serde(rename_all = "camelCase")]
    Query { id: u64, address: String, user: String, seconds: u32, view_only_button: bool },
    QueryDone { id: u64 },
    #[serde(rename_all = "camelCase")]
    Chat { client: u64, name: String, text: String, incoming: bool, at: u64 },
    #[serde(rename_all = "camelCase")]
    ChatState { client: u64, open: bool },
    #[serde(rename_all = "camelCase")]
    Transfer { client: u64, name: String, upload: bool, done: u64, total: u64, finished: bool, error: String },
    #[serde(rename_all = "camelCase")]
    Notify { key: String, args: serde_json::Value },
}

const KEEP: usize = 2000;

pub struct EventBus {
    subs: Mutex<Vec<Sender<Event>>>,
    log: Mutex<VecDeque<LogEntry>>,
    level: Mutex<Level>,
    file: Mutex<Option<PathBuf>>,
    next: Mutex<u64>,
}

impl Default for EventBus {
    fn default() -> Self {
        EventBus { subs: Mutex::new(Vec::new()), log: Mutex::new(VecDeque::new()), level: Mutex::new(Level::Info), file: Mutex::new(None), next: Mutex::new(1) }
    }
}

impl EventBus {
    pub fn subscribe(&self) -> Receiver<Event> {
        let (tx, rx) = channel();
        self.subs.lock().unwrap().push(tx);
        rx
    }

    pub fn emit(&self, event: Event) {
        self.subs.lock().unwrap().retain(|tx| tx.send(event.clone()).is_ok());
    }

    pub fn set_level(&self, level: Level) {
        *self.level.lock().unwrap() = level;
    }

    pub fn set_file(&self, path: Option<PathBuf>) {
        *self.file.lock().unwrap() = path;
    }

    /// A log line: `key` is a message key with `args` (the windows show it translated), `text` the English text.
    pub fn log(&self, level: Level, key: &str, args: serde_json::Value, text: impl Into<String>) {
        if level > *self.level.lock().unwrap() {
            return;
        }
        let text = text.into();
        let id = {
            let mut n = self.next.lock().unwrap();
            *n += 1;
            *n
        };
        let entry = LogEntry { id, at: now_ms(), level, key: key.to_string(), args, text: text.clone() };
        if std::env::var_os("MYVNC_LOG_STDERR").is_some() {
            eprintln!("[{}] {}", level.name(), text);
        }
        if let Some(path) = self.file.lock().unwrap().clone() {
            if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
                let _ = writeln!(f, "{} [{}] {}", entry.at, level.name(), text);
            }
        }
        {
            let mut log = self.log.lock().unwrap();
            log.push_back(entry.clone());
            while log.len() > KEEP {
                log.pop_front();
            }
        }
        self.emit(Event::Log(entry));
    }

    pub fn info(&self, key: &str, args: serde_json::Value, text: impl Into<String>) {
        self.log(Level::Info, key, args, text);
    }
    pub fn warn(&self, key: &str, args: serde_json::Value, text: impl Into<String>) {
        self.log(Level::Warn, key, args, text);
    }
    pub fn error(&self, key: &str, args: serde_json::Value, text: impl Into<String>) {
        self.log(Level::Error, key, args, text);
    }
    pub fn debug(&self, text: impl Into<String>) {
        self.log(Level::Debug, "", serde_json::Value::Null, text);
    }

    pub fn entries(&self, after: u64) -> Vec<LogEntry> {
        self.log.lock().unwrap().iter().filter(|e| e.id > after).cloned().collect()
    }

    pub fn clear(&self) {
        self.log.lock().unwrap().clear();
    }
}
