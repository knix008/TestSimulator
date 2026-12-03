//! MyFaceTalk core: shared by the desktop app (Tauri) and the web server (`phone-web`).
//!
//! * Peer side — a TCP port (default 47554) on the internal network where other MyFaceTalk apps send
//!   MIP/1.0 requests ([`mip`]): calls, chat messages, presence and profile cards.
//! * UI side — a WebSocket on the loopback address. The page sends `{id, op, ...}` and gets
//!   `{re: rq, ok, data | error}` back, plus `{ev: ...}` events whenever something changes.
//!
//! No outside server is involved: calls are set up directly between the two apps, and the media
//! (RTP/SRTP from the page's WebRTC engine, with no STUN/TURN servers) flows directly between them.

pub mod call;
pub mod link;
pub mod mip;
pub mod net;
pub mod recording;
pub mod store;
mod ui;

use call::CallSlot;
use link::lock;
use serde_json::{json, Value};
use std::io;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use store::{Contact, Store};
use tokio::sync::broadcast;
use tokio::task::AbortHandle;

pub const VERSION: &str = env!("CARGO_PKG_VERSION");

/// When and how this program was built (see build.rs): shown in Settings → About.
pub fn build_info() -> Value {
    json!({
        "time": env!("MYFACETALK_BUILD_TIME").parse::<u64>().unwrap_or(0),
        "commit": env!("MYFACETALK_BUILD_COMMIT"),
        "profile": env!("MYFACETALK_BUILD_PROFILE"),
        "target": env!("MYFACETALK_BUILD_TARGET"),
    })
}

/// What the host program (desktop app or web server) wants to hear about.
pub trait Hooks: Send + Sync + 'static {
    /// Someone is calling. `call` is the call as the UI sees it (name, peer profile, address).
    fn incoming(&self, _call: &Value) {}
    /// The call changed state, or ended (`None`).
    fn call_changed(&self, _call: Option<&Value>) {}
    /// A chat message arrived from `name` (contact name, else the address).
    fn message(&self, _key: &str, _entry: &Value, _name: &str) {}
    /// Settings were saved from the UI.
    fn settings_changed(&self, _settings: &Value) {}
}

pub struct NoHooks;
impl Hooks for NoHooks {}

pub struct Config {
    pub data_dir: PathBuf,
    /// Where the UI WebSocket listens: `127.0.0.1:0` picks a free port.
    pub ui_bind: SocketAddr,
    /// Web mode: the built page (`dist/`) served on the UI port.
    pub static_dir: Option<PathBuf>,
    /// Page origins besides the UI port's own that may open the WebSocket (desktop webview, dev server).
    pub allowed_origins: Vec<String>,
    /// Overrides the saved peer port (and saves it).
    pub peer_port: Option<u16>,
    /// "desktop" or "web", told to the page.
    pub mode: String,
}

#[derive(Default)]
pub struct ListenState {
    pub port: u16,
    pub ok: bool,
    pub error: String,
    pub task: Option<AbortHandle>,
}

pub struct Shared {
    pub store: Mutex<Store>,
    events: broadcast::Sender<String>,
    pub hooks: Arc<dyn Hooks>,
    pub call: Mutex<Option<CallSlot>>,
    pub listen: Mutex<ListenState>,
    /// Call recordings being written (see recording.rs).
    pub recorder: Mutex<recording::Recorder>,
    pub mode: String,
    pub token: String,
    pub allowed_origins: Vec<String>,
    pub static_dir: Option<PathBuf>,
}

impl Shared {
    pub fn emit(&self, event: Value) {
        let _ = self.events.send(event.to_string());
    }

    pub fn subscribe(&self) -> broadcast::Receiver<String> {
        self.events.subscribe()
    }

    pub fn peer_port(&self) -> u16 {
        lock(&self.store).data.settings.peer_port
    }

    fn threads(&self) -> Value {
        let store = lock(&self.store);
        let mut out = serde_json::Map::new();
        for (key, thread) in &store.data.messages {
            if let Some(last) = thread.last() {
                out.insert(key.clone(), json!({ "last": last, "unread": store.data.unread.get(key).copied().unwrap_or(0) }));
            }
        }
        Value::Object(out)
    }

    fn snapshot(&self) -> Value {
        let (profile, contacts, settings, history, recordings) = {
            let store = lock(&self.store);
            (json!(store.data.profile), json!(store.data.contacts), json!(store.data.settings), json!(store.data.history), json!(store.data.recordings))
        };
        json!({
            "mode": self.mode,
            "version": VERSION,
            "build": build_info(),
            "profile": profile,
            "contacts": contacts,
            "settings": settings,
            "history": history,
            "historyMax": store::MAX_HISTORY,
            "recordings": recordings,
            "threads": self.threads(),
            "call": self.call_json(),
            "addresses": net::local_addresses(),
            "listen": self.listen_json(),
        })
    }

    fn save_store(&self) -> Result<(), String> {
        lock(&self.store).save().map_err(|e| e.to_string())
    }

    fn emit_contacts(&self) {
        let contacts = json!(lock(&self.store).data.contacts);
        self.emit(json!({ "ev": "contacts", "contacts": contacts }));
    }

    /// Merges `patch` into the settings. Returns whether the peer port changed.
    pub fn patch_settings(&self, patch: &Value) -> Result<(Value, bool), String> {
        let (settings, port_changed) = {
            let mut store = lock(&self.store);
            let mut current = json!(store.data.settings);
            if let (Some(target), Some(source)) = (current.as_object_mut(), patch.as_object()) {
                for (k, v) in source {
                    target.insert(k.clone(), v.clone());
                }
            }
            let next: store::Settings = serde_json::from_value(current).map_err(|e| e.to_string())?;
            let next = next.clean();
            let port_changed = next.peer_port != store.data.settings.peer_port;
            store.data.settings = next;
            store.save().map_err(|e| e.to_string())?;
            (json!(store.data.settings), port_changed)
        };
        self.emit(json!({ "ev": "settings", "settings": settings }));
        Ok((settings, port_changed))
    }

    /// One request from the page.
    async fn op(self: &Arc<Self>, op: &str, a: &Value) -> Result<Value, String> {
        let s = |k: &str| a[k].as_str().unwrap_or("").to_string();
        let port = |a: &Value| a["port"].as_u64().filter(|p| *p > 0 && *p < 65536).map(|p| p as u16).unwrap_or(store::DEFAULT_PEER_PORT);
        match op {
            "hello" => Ok(self.snapshot()),
            "addresses" => Ok(json!(net::local_addresses())),
            "profile.save" => {
                let card: store::Card = serde_json::from_value(a["profile"].clone()).map_err(|e| e.to_string())?;
                let card = card.clean();
                lock(&self.store).data.profile = card.clone();
                self.save_store()?;
                self.emit(json!({ "ev": "profile", "profile": card }));
                Ok(json!(card))
            }
            "contact.save" => {
                let contact: Contact = serde_json::from_value(a["contact"].clone()).map_err(|e| e.to_string())?;
                let saved = lock(&self.store).save_contact(contact);
                self.save_store()?;
                self.emit_contacts();
                Ok(json!(saved))
            }
            "contact.delete" => {
                let removed = lock(&self.store).delete_contact(&s("id"));
                self.save_store()?;
                self.emit_contacts();
                Ok(json!(removed))
            }
            "contacts.replace" => {
                let list: Vec<Contact> = serde_json::from_value(a["contacts"].clone()).map_err(|e| e.to_string())?;
                {
                    let mut store = lock(&self.store);
                    store.data.contacts.clear();
                    for c in list {
                        store.save_contact(c);
                    }
                }
                self.save_store()?;
                self.emit_contacts();
                Ok(Value::Null)
            }
            "settings.save" => {
                let (settings, port_changed) = self.patch_settings(&a["settings"])?;
                if port_changed {
                    self.restart_listener().await;
                }
                self.hooks.settings_changed(&settings);
                Ok(settings)
            }
            "settings.reset" => {
                // Back to the defaults, except the call port (others have it saved with my address) and what is not
                // a choice in Settings: the window's place, the side panel's width and the installer's stamp.
                let mut defaults = serde_json::to_value(store::Settings::default()).map_err(|e| e.to_string())?;
                if let Some(map) = defaults.as_object_mut() {
                    for keep in ["window", "sidebar", "installStamp", "peerPort"] {
                        map.remove(keep);
                    }
                }
                let (settings, port_changed) = self.patch_settings(&defaults)?;
                if port_changed {
                    self.restart_listener().await;
                }
                self.hooks.settings_changed(&settings);
                Ok(settings)
            }
            "messages.get" => Ok(json!(lock(&self.store).data.messages.get(&s("key")).cloned().unwrap_or_default())),
            "messages.read" => {
                let key = s("key");
                let changed = lock(&self.store).data.unread.remove(&key).is_some();
                if changed {
                    self.save_store()?;
                    self.emit(json!({ "ev": "read", "key": key }));
                }
                Ok(Value::Null)
            }
            "messages.clear" => {
                let key = s("key");
                {
                    let mut store = lock(&self.store);
                    store.data.messages.remove(&key);
                    store.data.unread.remove(&key);
                }
                self.save_store()?;
                self.emit(json!({ "ev": "cleared", "key": key }));
                Ok(Value::Null)
            }
            "message.send" => self.send_message(&s("host"), port(a), &s("text")).await,
            "history.clear" => {
                lock(&self.store).data.history.clear();
                self.save_store()?;
                self.emit(json!({ "ev": "historyAll", "history": [] }));
                self.prune_recordings();
                Ok(Value::Null)
            }
            "history.delete" => {
                let id = s("id");
                let history = {
                    let mut store = lock(&self.store);
                    store.data.history.retain(|h| h.id != id);
                    json!(store.data.history)
                };
                self.save_store()?;
                self.emit(json!({ "ev": "historyAll", "history": history }));
                self.prune_recordings();
                Ok(Value::Null)
            }
            "presence" => {
                let targets = a["targets"]
                    .as_array()
                    .map(|list| list.iter().filter_map(|t| t["host"].as_str().map(|h| (h.to_string(), port(t)))).take(200).collect())
                    .unwrap_or_default();
                Ok(self.presence(targets).await)
            }
            "describe" => self.describe(&s("host"), port(a)).await,
            "call.start" => self.start_call(&s("host"), port(a), a["video"].as_bool().unwrap_or(false)),
            "call.accept" => self.accept(&s("id"), a["video"].as_bool().unwrap_or(false)),
            "call.reject" => self.reject(&s("id")).await,
            "call.setup" => self.setup(&s("id"), &s("sdp")).await,
            "call.answer" => self.answer(&s("id"), &s("sdp")),
            "call.param" => self.send_param(&s("id"), &a["params"]).await,
            "call.hangup" => self.hangup(&s("id")),
            "call.get" => Ok(self.call_json()),
            // rec.start comes through the page's connection (ui.rs), which owns the recording.
            "rec.stop" => self.rec_stop(a),
            "rec.delete" => self.rec_delete(a),
            _ => Err(format!("unknown op {op}")),
        }
    }
}

/// A running core. Cloning shares it.
#[derive(Clone)]
pub struct Core {
    shared: Arc<Shared>,
    ui_addr: SocketAddr,
}

impl Core {
    /// Opens the store, the peer port and the UI port. A busy peer port is reported to the page
    /// (and can be changed in the settings); a busy UI port is an error.
    pub async fn start(config: Config, hooks: Arc<dyn Hooks>) -> io::Result<Core> {
        let mut store = Store::open(&config.data_dir)?;
        if let Some(port) = config.peer_port {
            store.data.settings.peer_port = port;
        }
        // Do not disturb lasts for one run: every start is ready to take calls.
        store.data.settings.dnd = false;
        store.save()?;
        let (events, _) = broadcast::channel(256);
        let shared = Arc::new(Shared {
            store: Mutex::new(store),
            events,
            hooks,
            call: Mutex::new(None),
            listen: Mutex::new(ListenState::default()),
            recorder: Mutex::new(recording::Recorder::default()),
            mode: config.mode.clone(),
            token: store::new_id(),
            allowed_origins: config.allowed_origins.clone(),
            static_dir: config.static_dir.clone(),
        });
        let ui_addr = ui::start(shared.clone(), config.ui_bind).await?;
        shared.restart_listener().await;
        Ok(Core { shared, ui_addr })
    }

    pub fn ui_addr(&self) -> SocketAddr {
        self.ui_addr
    }

    /// Lets a page from an allowed origin open the WebSocket (`/ws?t=<token>`).
    pub fn token(&self) -> String {
        self.shared.token.clone()
    }

    pub fn settings(&self) -> Value {
        json!(lock(&self.shared.store).data.settings)
    }

    /// Changes settings from the host (tray "do not disturb", window geometry); the page hears about it.
    pub fn patch_settings(&self, patch: Value) {
        let _ = self.shared.patch_settings(&patch);
    }

    pub fn call(&self) -> Value {
        self.shared.call_json()
    }

    pub fn listen(&self) -> Value {
        self.shared.listen_json()
    }

    /// Accepts or declines the ringing call from the host (the incoming-call window).
    pub async fn answer_incoming(&self, accept: bool, video: bool) {
        let id = self.shared.call_json()["id"].as_str().unwrap_or("").to_string();
        if accept {
            let _ = self.shared.accept(&id, video);
        } else {
            let _ = self.shared.reject(&id).await;
        }
    }

    /// Hangs up any call (quitting the app).
    pub async fn shutdown(&self) {
        let id = self.shared.call_json()["id"].as_str().unwrap_or("").to_string();
        if !id.is_empty() {
            let _ = self.shared.hangup(&id);
            tokio::time::sleep(std::time::Duration::from_millis(300)).await;
        }
        let _ = lock(&self.shared.store).save();
    }
}
