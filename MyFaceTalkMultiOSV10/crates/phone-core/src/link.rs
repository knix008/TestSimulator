//! A MIP/1.0 connection: one TCP stream that carries requests and responses both ways.
//!
//! The writer task owns the write half; anything that wants to send queues bytes. The reader task matches
//! responses to waiting requests by `CSeq` and hands every request to the connection's handler.

use crate::mip::{self, Message};
use std::collections::HashMap;
use std::io;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncWriteExt, BufReader};
use tokio::net::tcp::{OwnedReadHalf, OwnedWriteHalf};
use tokio::sync::{mpsc, oneshot};
use tokio::task::AbortHandle;

pub type Handler = Arc<dyn Fn(Link, Message) + Send + Sync>;
pub type OnClose = Box<dyn FnOnce() + Send>;

enum Out {
    Bytes(Vec<u8>),
    Close,
}

#[derive(Clone)]
pub struct Link {
    tx: mpsc::UnboundedSender<Out>,
    pending: Arc<Mutex<HashMap<u32, oneshot::Sender<Message>>>>,
    seq: Arc<AtomicU32>,
    reader: Arc<Mutex<Option<AbortHandle>>>,
    /// The call this connection belongs to (the `Session` header).
    pub session: String,
    /// Headers stamped on every request (who is calling, which port answers them).
    stamp: Arc<Vec<(String, String)>>,
}

pub fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn closed() -> io::Error {
    io::Error::new(io::ErrorKind::ConnectionAborted, "connection closed")
}

impl Link {
    /// Starts the reader and writer. `on_close` runs once, when the connection ends for any reason
    /// other than [`Link::close`].
    pub fn spawn(
        mut reader: BufReader<OwnedReadHalf>,
        mut writer: OwnedWriteHalf,
        session: String,
        stamp: Vec<(String, String)>,
        handler: Handler,
        on_close: OnClose,
    ) -> Link {
        let (tx, mut rx) = mpsc::unbounded_channel::<Out>();
        let link = Link {
            tx,
            pending: Arc::new(Mutex::new(HashMap::new())),
            seq: Arc::new(AtomicU32::new(0)),
            reader: Arc::new(Mutex::new(None)),
            session,
            stamp: Arc::new(stamp),
        };
        tokio::spawn(async move {
            while let Some(out) = rx.recv().await {
                match out {
                    Out::Bytes(bytes) => {
                        if writer.write_all(&bytes).await.is_err() {
                            break;
                        }
                    }
                    Out::Close => break,
                }
            }
            let _ = writer.shutdown().await;
        });
        let me = link.clone();
        let task = tokio::spawn(async move {
            loop {
                match mip::read_message(&mut reader).await {
                    Ok(Some(message)) => {
                        if message.code().is_some() {
                            let waiter = message.cseq().and_then(|c| lock(&me.pending).remove(&c));
                            if let Some(waiter) = waiter {
                                let _ = waiter.send(message);
                            }
                        } else {
                            handler(me.clone(), message);
                        }
                    }
                    _ => break,
                }
            }
            lock(&me.pending).clear();
            let _ = me.tx.send(Out::Close);
            on_close();
        });
        *lock(&link.reader) = Some(task.abort_handle());
        link
    }

    /// Sends a request and waits for its response.
    pub async fn request(&self, mut message: Message, wait: Duration) -> io::Result<Message> {
        let cseq = self.seq.fetch_add(1, Ordering::SeqCst) + 1;
        message.set("CSeq", cseq);
        message.set("Session", &self.session);
        for (name, value) in self.stamp.iter() {
            message.set(name, value);
        }
        let (tx, rx) = oneshot::channel();
        lock(&self.pending).insert(cseq, tx);
        if self.tx.send(Out::Bytes(message.encode())).is_err() {
            lock(&self.pending).remove(&cseq);
            return Err(closed());
        }
        match tokio::time::timeout(wait, rx).await {
            Ok(Ok(response)) => Ok(response),
            Ok(Err(_)) => Err(closed()),
            Err(_) => {
                lock(&self.pending).remove(&cseq);
                Err(io::Error::new(io::ErrorKind::TimedOut, "no response"))
            }
        }
    }

    /// Answers `request` (same CSeq and Session).
    pub fn reply(&self, request: &Message, mut response: Message) {
        if let Some(cseq) = request.get("CSeq") {
            response.set("CSeq", cseq);
        }
        response.set("Session", &self.session);
        let _ = self.tx.send(Out::Bytes(response.encode()));
    }

    /// Ends the connection without running `on_close`.
    pub fn close(&self) {
        if let Some(reader) = lock(&self.reader).take() {
            reader.abort();
        }
        lock(&self.pending).clear();
        let _ = self.tx.send(Out::Close);
    }
}
