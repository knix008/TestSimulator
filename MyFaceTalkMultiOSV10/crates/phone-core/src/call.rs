//! Calls, chat messages and the peer listener: everything that talks MIP/1.0 to other devices.

use crate::link::{lock, Handler, Link};
use crate::mip::{self, Message};
use crate::net;
use crate::store::{self, Card, ChatEntry, HistoryEntry};
use crate::Shared;
use serde::Serialize;
use serde_json::{json, Value};
use std::io;
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio::task::AbortHandle;

const CONNECT_WAIT: Duration = Duration::from_secs(5);
const REPLY_WAIT: Duration = Duration::from_secs(10);
/// How long either side may take to produce its media description.
const SETUP_WAIT: Duration = Duration::from_secs(30);
/// An idle one-off connection (OPTIONS, DESCRIBE, MESSAGE) is closed after this.
const IDLE_WAIT: Duration = Duration::from_secs(20);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CallInfo {
    pub id: String,
    /// "in" or "out".
    pub dir: String,
    /// calling → (ringing) → connecting → active → ended; incoming → connecting → active → ended
    pub state: String,
    pub ringing: bool,
    pub host: String,
    pub port: u16,
    pub key: String,
    /// Whether this side starts with its camera on.
    pub video: bool,
    /// Whether the other side asked for video.
    pub peer_video: bool,
    /// The other side's own profile, as it sent it.
    pub peer: Card,
    pub contact_id: Option<String>,
    /// Display name: the contact's, else the caller's own; empty means "show the address".
    pub name: String,
    pub created: u64,
    pub answered: u64,
    pub reason: String,
}

pub struct CallSlot {
    pub info: CallInfo,
    pub link: Option<Link>,
    /// Callee: the SETUP waiting for this side's media answer.
    pub setup: Option<Message>,
    pub timer: Option<AbortHandle>,
}

impl CallSlot {
    fn set_timer(&mut self, handle: AbortHandle) {
        if let Some(old) = self.timer.replace(handle) {
            old.abort();
        }
    }
}

fn err(text: &str) -> String {
    text.to_string()
}

impl Shared {
    pub fn call_json(&self) -> Value {
        lock(&self.call).as_ref().map(|s| json!(s.info)).unwrap_or(Value::Null)
    }

    fn publish_call(&self, info: &CallInfo) {
        let value = json!(info);
        self.emit(json!({ "ev": "call", "call": value }));
        self.hooks.call_changed(Some(&value));
    }

    /// Headers on every request this side sends.
    pub fn stamp(&self) -> Vec<(String, String)> {
        vec![("Peer-Port".into(), self.peer_port().to_string()), ("User-Agent".into(), format!("MyFaceTalk/{}", env!("CARGO_PKG_VERSION")))]
    }

    fn display_name(&self, host: &str, port: u16, peer: &Card) -> (Option<String>, String) {
        let store = lock(&self.store);
        match store.find_contact(host, port) {
            Some(c) => (Some(c.id.clone()), if c.card.name.is_empty() { peer.name.clone() } else { c.card.name.clone() }),
            None => (None, peer.name.clone()),
        }
    }

    fn with_call<R>(&self, id: &str, f: impl FnOnce(&mut CallSlot) -> R) -> Option<R> {
        let mut guard = lock(&self.call);
        match guard.as_mut() {
            Some(slot) if slot.info.id == id => Some(f(slot)),
            _ => None,
        }
    }

    /// Ends call `id` (if it is still the current one), files it in the history and the chat thread.
    pub fn end_call(self: &Arc<Self>, id: &str, reason: &str, tell_peer: bool) {
        let slot = {
            let mut guard = lock(&self.call);
            match guard.as_ref() {
                Some(slot) if slot.info.id == id => guard.take(),
                _ => None,
            }
        };
        let Some(mut slot) = slot else { return };
        if let Some(timer) = slot.timer.take() {
            timer.abort();
        }
        if let Some(link) = slot.link.take() {
            if tell_peer {
                tokio::spawn(async move {
                    let _ = link.request(Message::request("TEARDOWN", "*"), Duration::from_secs(2)).await;
                    link.close();
                });
            } else {
                link.close();
            }
        }
        let info = &mut slot.info;
        info.state = "ended".into();
        // A reason chosen before the connection closed (declined) wins over the close itself.
        if info.reason.is_empty() {
            info.reason = reason.into();
        }
        let reason = info.reason.clone();
        let reason = reason.as_str();
        let now = store::now_ms();
        let result = if info.answered > 0 {
            "answered".to_string()
        } else if info.dir == "in" && matches!(reason, "noanswer" | "cancelled" | "missed" | "remote-hangup" | "lost") {
            "missed".to_string()
        } else {
            reason.to_string()
        };
        let entry = HistoryEntry {
            id: store::new_id(),
            dir: info.dir.clone(),
            host: info.host.clone(),
            port: info.port,
            name: info.name.clone(),
            video: info.video || info.peer_video,
            at: info.created,
            duration: if info.answered > 0 { now.saturating_sub(info.answered) / 1000 } else { 0 },
            result,
            call: info.id.clone(),
        };
        let chat = ChatEntry { id: store::new_id(), from: "system".into(), kind: "call".into(), text: String::new(), at: now, ok: true, call: Some(entry.clone()) };
        let unread = {
            let mut store = lock(&self.store);
            store.push_history(entry.clone());
            store.push_message(&info.key, chat.clone());
            let unread = if entry.result == "missed" {
                let count = store.data.unread.entry(info.key.clone()).or_insert(0);
                *count += 1;
                *count
            } else {
                store.data.unread.get(&info.key).copied().unwrap_or(0)
            };
            let _ = store.save();
            unread
        };
        self.emit(json!({ "ev": "call", "call": json!(info) }));
        self.emit(json!({ "ev": "history", "entry": entry }));
        // A call pushed out of the newest MAX_HISTORY takes its recording with it.
        self.prune_recordings();
        self.emit(json!({ "ev": "message", "key": info.key, "entry": chat, "unread": unread }));
        self.hooks.call_changed(None);
    }

    // ---- outgoing ---------------------------------------------------------------------------------

    pub fn start_call(self: &Arc<Self>, host: &str, port: u16, video: bool) -> Result<Value, String> {
        let host = net::normalize_host(host);
        if host.is_empty() {
            return Err(err("no-address"));
        }
        let port = if port == 0 { store::DEFAULT_PEER_PORT } else { port };
        let (contact_id, name) = self.display_name(&host, port, &Card::default());
        let info = CallInfo {
            id: store::new_id(),
            dir: "out".into(),
            state: "calling".into(),
            ringing: false,
            key: net::peer_key(&host, port),
            host: host.clone(),
            port,
            video,
            peer_video: false,
            peer: Card::default(),
            contact_id,
            name,
            created: store::now_ms(),
            answered: 0,
            reason: String::new(),
        };
        {
            let mut guard = lock(&self.call);
            if guard.is_some() {
                return Err(err("busy"));
            }
            *guard = Some(CallSlot { info: info.clone(), link: None, setup: None, timer: None });
        }
        self.publish_call(&info);
        let me = self.clone();
        let id = info.id.clone();
        tokio::spawn(async move { me.dial(id, host, port, video).await });
        Ok(json!(info))
    }

    async fn dial(self: Arc<Self>, id: String, host: String, port: u16, video: bool) {
        let lan_only = lock(&self.store).data.settings.lan_only;
        let stream = match net::resolve(&host, port, lan_only).await {
            Ok(addr) => tokio::time::timeout(CONNECT_WAIT, TcpStream::connect(addr)).await.ok().and_then(Result::ok),
            Err(e) if e.kind() == io::ErrorKind::PermissionDenied => return self.end_call(&id, "blocked", false),
            Err(_) => None,
        };
        let Some(stream) = stream else { return self.end_call(&id, "unreachable", false) };
        let _ = stream.set_nodelay(true);
        let link = self.call_link(stream, id.clone());
        if self.with_call(&id, |slot| slot.link = Some(link.clone())).is_none() {
            return link.close(); // hung up while connecting
        }
        let profile = lock(&self.store).data.profile.clone();
        let ring = Message::request("RING", &format!("mip://{}/call", net::peer_key(&host, port))).json(&json!({ "profile": profile, "video": video }));
        match link.request(ring, REPLY_WAIT).await.map(|r| r.code()) {
            Ok(Some(200)) => {
                let ring_seconds = lock(&self.store).data.settings.ring_seconds as u64;
                let me = self.clone();
                let timer_id = id.clone();
                let timer = tokio::spawn(async move {
                    tokio::time::sleep(Duration::from_secs(ring_seconds + 15)).await;
                    me.end_call(&timer_id, "noanswer", true);
                });
                let info = self.with_call(&id, |slot| {
                    slot.info.ringing = true;
                    slot.set_timer(timer.abort_handle());
                    slot.info.clone()
                });
                match info {
                    Some(info) => self.publish_call(&info),
                    None => timer.abort(),
                }
            }
            Ok(Some(486)) => self.end_call(&id, "busy", false),
            Ok(Some(403)) => self.end_call(&id, "blocked", false),
            Ok(_) => self.end_call(&id, "failed", false),
            Err(_) => self.end_call(&id, "unreachable", false),
        }
    }

    /// Caller: sends the SDP offer, returns the callee's answer.
    pub async fn setup(self: &Arc<Self>, id: &str, sdp: &str) -> Result<Value, String> {
        let link = self
            .with_call(id, |slot| if slot.info.dir == "out" && slot.info.state == "connecting" { slot.link.clone() } else { None })
            .flatten()
            .ok_or_else(|| err("no-call"))?;
        let response = link.request(Message::request("SETUP", "*").body("application/sdp", sdp), SETUP_WAIT).await;
        match response {
            Ok(r) if r.code() == Some(200) && !r.body.is_empty() => {
                let info = self.with_call(id, |slot| {
                    if let Some(t) = slot.timer.take() {
                        t.abort();
                    }
                    slot.info.state = "active".into();
                    slot.info.answered = store::now_ms();
                    slot.info.clone()
                });
                if let Some(info) = info {
                    self.publish_call(&info);
                }
                Ok(json!({ "sdp": r.body_text() }))
            }
            _ => {
                self.end_call(id, "failed", true);
                Err(err("setup-failed"))
            }
        }
    }

    // ---- incoming ---------------------------------------------------------------------------------

    pub fn accept(self: &Arc<Self>, id: &str, video: bool) -> Result<Value, String> {
        let (link, info) = self
            .with_call(id, |slot| {
                if slot.info.dir != "in" || slot.info.state != "incoming" {
                    return None;
                }
                slot.info.state = "connecting".into();
                slot.info.video = video;
                Some((slot.link.clone()?, slot.info.clone()))
            })
            .flatten()
            .ok_or_else(|| err("no-call"))?;
        // The caller now has SETUP_WAIT to send its media description.
        let me = self.clone();
        let timer_id = id.to_string();
        let timer = tokio::spawn(async move {
            tokio::time::sleep(SETUP_WAIT).await;
            me.end_call(&timer_id, "failed", true);
        });
        self.with_call(id, |slot| slot.set_timer(timer.abort_handle()));
        self.publish_call(&info);
        let me = self.clone();
        let id = id.to_string();
        tokio::spawn(async move {
            let accept = Message::request("ACCEPT", "*").json(&json!({ "video": video }));
            if !matches!(link.request(accept, REPLY_WAIT).await.map(|r| r.code()), Ok(Some(200))) {
                me.end_call(&id, "failed", true);
            }
        });
        Ok(json!(info))
    }

    pub async fn reject(self: &Arc<Self>, id: &str) -> Result<Value, String> {
        let link = self
            .with_call(id, |slot| {
                if slot.info.dir != "in" || slot.info.state != "incoming" {
                    return None;
                }
                slot.info.reason = "declined".into();
                slot.link.clone()
            })
            .flatten()
            .ok_or_else(|| err("no-call"))?;
        let _ = link.request(Message::request("REJECT", "*"), Duration::from_secs(2)).await;
        self.end_call(id, "declined", false);
        Ok(Value::Null)
    }

    /// Callee: answers the caller's SETUP with this side's SDP.
    pub fn answer(self: &Arc<Self>, id: &str, sdp: &str) -> Result<Value, String> {
        let (link, setup, info) = self
            .with_call(id, |slot| {
                let setup = slot.setup.take()?;
                if let Some(t) = slot.timer.take() {
                    t.abort();
                }
                slot.info.state = "active".into();
                slot.info.answered = store::now_ms();
                Some((slot.link.clone()?, setup, slot.info.clone()))
            })
            .flatten()
            .ok_or_else(|| err("no-call"))?;
        link.reply(&setup, Message::response(200).body("application/sdp", sdp));
        self.publish_call(&info);
        Ok(Value::Null)
    }

    pub async fn send_param(self: &Arc<Self>, id: &str, params: &Value) -> Result<Value, String> {
        let link = self.with_call(id, |slot| slot.link.clone()).flatten().ok_or_else(|| err("no-call"))?;
        link.request(Message::request("SET_PARAMETER", "*").json(params), REPLY_WAIT).await.map_err(|_| err("send-failed"))?;
        Ok(Value::Null)
    }

    pub fn hangup(self: &Arc<Self>, id: &str) -> Result<Value, String> {
        let reason = self
            .with_call(id, |slot| match (slot.info.answered > 0, slot.info.dir.as_str()) {
                (true, _) => "hangup",
                (false, "out") => "cancelled",
                (false, _) => "declined",
            })
            .ok_or_else(|| err("no-call"))?;
        self.end_call(id, reason, true);
        Ok(Value::Null)
    }

    /// Wraps a call's TCP stream; requests on it are handled by [`Shared::on_call_request`].
    fn call_link(self: &Arc<Self>, stream: TcpStream, id: String) -> Link {
        let (read, write) = stream.into_split();
        self.call_link_from(BufReader::new(read), write, id)
    }

    fn call_link_from(self: &Arc<Self>, reader: BufReader<tokio::net::tcp::OwnedReadHalf>, writer: tokio::net::tcp::OwnedWriteHalf, id: String) -> Link {
        let me = self.clone();
        let handler: Handler = Arc::new(move |link, message| me.on_call_request(link, message));
        let me = self.clone();
        let close_id = id.clone();
        Link::spawn(reader, writer, id, self.stamp(), handler, Box::new(move || me.link_closed(&close_id)))
    }

    /// The other side closed the connection. Before RING is answered the dialer reports the outcome itself
    /// (busy, refused, unreachable), so the close is left to it.
    fn link_closed(self: &Arc<Self>, id: &str) {
        let dialing = self.with_call(id, |slot| slot.info.dir == "out" && slot.info.state == "calling" && !slot.info.ringing);
        if dialing == Some(false) {
            self.end_call(id, "lost", false);
        }
    }

    fn on_call_request(self: &Arc<Self>, link: Link, request: Message) {
        let id = link.session.clone();
        let method = request.method().unwrap_or("").to_string();
        let state = self.with_call(&id, |slot| (slot.info.dir.clone(), slot.info.state.clone()));
        let Some((dir, state)) = state else {
            return link.reply(&request, Message::response(454));
        };
        match (method.as_str(), dir.as_str(), state.as_str()) {
            ("ACCEPT", "out", "calling") => {
                link.reply(&request, Message::response(200));
                let peer_video = request.body_json().and_then(|b| b["video"].as_bool()).unwrap_or(false);
                let info = self.with_call(&id, |slot| {
                    if let Some(t) = slot.timer.take() {
                        t.abort();
                    }
                    slot.info.state = "connecting".into();
                    slot.info.peer_video = peer_video;
                    slot.info.clone()
                });
                if let Some(info) = info {
                    self.publish_call(&info);
                }
            }
            ("REJECT", "out", "calling") => {
                link.reply(&request, Message::response(200));
                self.end_call(&id, "rejected", false);
            }
            ("SETUP", "in", "connecting") => {
                let sdp = request.body_text();
                self.with_call(&id, |slot| slot.setup = Some(request));
                self.emit(json!({ "ev": "setup", "id": id, "sdp": sdp }));
            }
            ("SET_PARAMETER", _, _) => {
                link.reply(&request, Message::response(200));
                self.emit(json!({ "ev": "param", "id": id, "params": request.body_json().unwrap_or(Value::Null) }));
            }
            ("OPTIONS", _, _) => link.reply(&request, Message::response(200).header("Public", PUBLIC)),
            ("TEARDOWN", _, _) => {
                link.reply(&request, Message::response(200));
                let reason = if state == "active" { "remote-hangup" } else if dir == "out" { "noanswer" } else { "missed" };
                self.end_call(&id, reason, false);
            }
            ("ACCEPT" | "REJECT" | "SETUP", _, _) => link.reply(&request, Message::response(455)),
            _ => link.reply(&request, Message::response(405).header("Public", PUBLIC)),
        }
    }

    fn on_ring(self: &Arc<Self>, ring: Message, from: SocketAddr, reader: BufReader<tokio::net::tcp::OwnedReadHalf>, mut writer: tokio::net::tcp::OwnedWriteHalf) {
        let host = net::canonical(from.ip()).to_string();
        let port = ring.get("Peer-Port").and_then(|p| p.parse().ok()).unwrap_or(store::DEFAULT_PEER_PORT);
        let body = ring.body_json().unwrap_or(Value::Null);
        let peer: Card = serde_json::from_value::<Card>(body["profile"].clone()).unwrap_or_default().clean();
        let peer_video = body["video"].as_bool().unwrap_or(false);
        let id = ring.get("Session").filter(|s| !s.is_empty() && s.len() <= 64).map(str::to_string).unwrap_or_else(store::new_id);
        let (contact_id, name) = self.display_name(&host, port, &peer);
        let (dnd, ring_seconds) = {
            let store = lock(&self.store);
            (store.data.settings.dnd, store.data.settings.ring_seconds as u64)
        };
        let busy = dnd || lock(&self.call).is_some();
        if busy {
            let mut reply = Message::response(486).header("Session", &id);
            if let Some(cseq) = ring.get("CSeq") {
                reply.set("CSeq", cseq);
            }
            tokio::spawn(async move {
                let _ = writer.write_all(&reply.encode()).await;
                let _ = writer.shutdown().await;
            });
            // Note it like a missed call, so the user sees who tried.
            let entry = HistoryEntry { id: store::new_id(), dir: "in".into(), host, port, name, video: peer_video, at: store::now_ms(), duration: 0, result: if dnd { "dnd".into() } else { "busy".into() }, call: String::new() };
            {
                let mut store = lock(&self.store);
                store.push_history(entry.clone());
                let _ = store.save();
            }
            self.emit(json!({ "ev": "history", "entry": entry }));
            return;
        }
        let info = CallInfo {
            id: id.clone(),
            dir: "in".into(),
            state: "incoming".into(),
            ringing: true,
            key: net::peer_key(&host, port),
            host,
            port,
            video: false,
            peer_video,
            peer,
            contact_id,
            name,
            created: store::now_ms(),
            answered: 0,
            reason: String::new(),
        };
        let link = self.call_link_from(reader, writer, id.clone());
        let me = self.clone();
        let timer_id = id.clone();
        let timer = tokio::spawn(async move {
            tokio::time::sleep(Duration::from_secs(ring_seconds)).await;
            me.end_call(&timer_id, "missed", true);
        });
        {
            let mut guard = lock(&self.call);
            if guard.is_some() {
                // Another call won the race a moment ago.
                timer.abort();
                drop(guard);
                link.reply(&ring, Message::response(486));
                link.close();
                return;
            }
            *guard = Some(CallSlot { info: info.clone(), link: Some(link.clone()), setup: None, timer: Some(timer.abort_handle()) });
        }
        link.reply(&ring, Message::response(200));
        let value = json!(info);
        self.emit(json!({ "ev": "call", "call": value }));
        self.hooks.incoming(&value);
        self.hooks.call_changed(Some(&value));
    }

    // ---- one-off requests -------------------------------------------------------------------------

    /// Connects, sends one request, returns its response.
    pub async fn one_off(self: &Arc<Self>, host: &str, port: u16, mut request: Message, wait: Duration) -> io::Result<Message> {
        let lan_only = lock(&self.store).data.settings.lan_only;
        let addr = net::resolve(host, port, lan_only).await?;
        let stream = tokio::time::timeout(wait, TcpStream::connect(addr)).await.map_err(|_| io::Error::from(io::ErrorKind::TimedOut))??;
        let _ = stream.set_nodelay(true);
        let (read, mut write) = stream.into_split();
        request.set("CSeq", 1);
        for (name, value) in self.stamp() {
            request.set(&name, value);
        }
        write.write_all(&request.encode()).await?;
        let mut reader = BufReader::new(read);
        let response = tokio::time::timeout(wait, mip::read_message(&mut reader))
            .await
            .map_err(|_| io::Error::from(io::ErrorKind::TimedOut))??
            .ok_or_else(|| io::Error::from(io::ErrorKind::UnexpectedEof))?;
        let _ = write.shutdown().await;
        Ok(response)
    }

    pub async fn send_message(self: &Arc<Self>, host: &str, port: u16, text: &str) -> Result<Value, String> {
        let text = store::clean_text(text);
        if text.trim().is_empty() {
            return Err(err("empty"));
        }
        let port = if port == 0 { store::DEFAULT_PEER_PORT } else { port };
        let key = net::peer_key(host, port);
        let id = store::new_id();
        let request = Message::request("MESSAGE", "*").json(&json!({ "id": id, "text": text }));
        let ok = matches!(self.one_off(host, port, request, CONNECT_WAIT).await.map(|r| r.code()), Ok(Some(200)));
        let entry = ChatEntry { id, from: "me".into(), kind: "text".into(), text, at: store::now_ms(), ok, call: None };
        {
            let mut store = lock(&self.store);
            store.push_message(&key, entry.clone());
            let _ = store.save();
        }
        let unread = lock(&self.store).data.unread.get(&key).copied().unwrap_or(0);
        self.emit(json!({ "ev": "message", "key": key, "entry": entry, "unread": unread }));
        Ok(json!(entry))
    }

    pub async fn presence(self: &Arc<Self>, targets: Vec<(String, u16)>) -> Value {
        let mut tasks = Vec::new();
        for (host, port) in targets {
            let me = self.clone();
            tasks.push(tokio::spawn(async move {
                let ok = matches!(
                    me.one_off(&host, port, Message::request("OPTIONS", "*"), Duration::from_millis(1500)).await.map(|r| r.code()),
                    Ok(Some(200))
                );
                (net::peer_key(&host, port), ok)
            }));
        }
        let mut out = serde_json::Map::new();
        for task in tasks {
            if let Ok((key, ok)) = task.await {
                out.insert(key, Value::Bool(ok));
            }
        }
        Value::Object(out)
    }

    pub async fn describe(self: &Arc<Self>, host: &str, port: u16) -> Result<Value, String> {
        let response = self.one_off(host, port, Message::request("DESCRIBE", "*"), CONNECT_WAIT).await.map_err(|_| err("unreachable"))?;
        if response.code() != Some(200) {
            return Err(err("failed"));
        }
        let card: Card = response.body_json().and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default();
        Ok(json!(card.clean()))
    }

    // ---- listener ---------------------------------------------------------------------------------

    /// (Re)opens the peer port from the settings.
    pub async fn restart_listener(self: &Arc<Self>) {
        let port = self.peer_port();
        if let Some(old) = lock(&self.listen).task.take() {
            old.abort();
        }
        let result = TcpListener::bind(("0.0.0.0", port)).await;
        let (ok, error) = match result {
            Ok(listener) => {
                let me = self.clone();
                let task = tokio::spawn(async move { me.accept_loop(listener).await });
                lock(&self.listen).task = Some(task.abort_handle());
                (true, String::new())
            }
            Err(e) => (false, e.to_string()),
        };
        {
            let mut listen = lock(&self.listen);
            listen.port = port;
            listen.ok = ok;
            listen.error = error.clone();
        }
        self.emit(json!({ "ev": "listen", "listen": self.listen_json() }));
    }

    pub fn listen_json(&self) -> Value {
        let listen = lock(&self.listen);
        json!({ "port": listen.port, "ok": listen.ok, "error": listen.error })
    }

    async fn accept_loop(self: Arc<Self>, listener: TcpListener) {
        loop {
            let Ok((stream, from)) = listener.accept().await else {
                tokio::time::sleep(Duration::from_millis(200)).await;
                continue;
            };
            let lan_only = lock(&self.store).data.settings.lan_only;
            if lan_only && !net::is_internal(from.ip()) {
                drop(stream);
                continue;
            }
            let _ = stream.set_nodelay(true);
            let me = self.clone();
            tokio::spawn(async move { me.serve_peer(stream, from).await });
        }
    }

    /// One connection from another device: one-off requests until it sends RING (then it is a call).
    async fn serve_peer(self: Arc<Self>, stream: TcpStream, from: SocketAddr) {
        let (read, mut write) = stream.into_split();
        let mut reader = BufReader::new(read);
        loop {
            let request = match tokio::time::timeout(IDLE_WAIT, mip::read_message(&mut reader)).await {
                Ok(Ok(Some(request))) => request,
                Ok(Err(_)) => {
                    let _ = write.write_all(&Message::response(400).encode()).await;
                    return;
                }
                _ => return,
            };
            if request.method() == Some("RING") {
                return self.on_ring(request, from, reader, write);
            }
            let response = self.one_off_response(&request, from);
            let mut response = response.header("Session", request.get("Session").unwrap_or(""));
            if let Some(cseq) = request.get("CSeq") {
                response.set("CSeq", cseq);
            }
            if write.write_all(&response.encode()).await.is_err() {
                return;
            }
        }
    }

    fn one_off_response(self: &Arc<Self>, request: &Message, from: SocketAddr) -> Message {
        match request.method().unwrap_or("") {
            "OPTIONS" => Message::response(200).header("Public", PUBLIC).header("Peer-Port", self.peer_port()),
            "DESCRIBE" => {
                let profile = lock(&self.store).data.profile.clone();
                Message::response(200).header("Peer-Port", self.peer_port()).json(&json!(profile))
            }
            "MESSAGE" => {
                let body = request.body_json().unwrap_or(Value::Null);
                let text = store::clean_text(body["text"].as_str().unwrap_or(""));
                if text.trim().is_empty() {
                    return Message::response(400);
                }
                let host = net::canonical(from.ip()).to_string();
                let port = request.get("Peer-Port").and_then(|p| p.parse().ok()).unwrap_or(store::DEFAULT_PEER_PORT);
                let key = net::peer_key(&host, port);
                let entry = ChatEntry { id: store::new_id(), from: "peer".into(), kind: "text".into(), text, at: store::now_ms(), ok: true, call: None };
                let (unread, name) = {
                    let mut store = lock(&self.store);
                    store.push_message(&key, entry.clone());
                    let count = store.data.unread.entry(key.clone()).or_insert(0);
                    *count += 1;
                    let unread = *count;
                    let name = store.find_contact(&host, port).map(|c| c.card.name.clone()).unwrap_or_default();
                    let _ = store.save();
                    (unread, name)
                };
                let value = json!(entry);
                self.emit(json!({ "ev": "message", "key": key, "entry": value, "unread": unread, "host": host, "port": port }));
                self.hooks.message(&key, &value, if name.is_empty() { &host } else { &name });
                Message::response(200)
            }
            "TEARDOWN" | "SETUP" | "ACCEPT" | "REJECT" | "SET_PARAMETER" => Message::response(454),
            _ => Message::response(405).header("Public", PUBLIC),
        }
    }
}

const PUBLIC: &str = "OPTIONS, DESCRIBE, MESSAGE, RING, ACCEPT, REJECT, SETUP, SET_PARAMETER, TEARDOWN";
