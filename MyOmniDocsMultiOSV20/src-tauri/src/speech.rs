//! Dictation on the desktop: the microphone (or sound the page sends), the recogniser of
//! crates/speechcore on a thread of its own, and its events to the page. The sound is kept nowhere
//! and goes nowhere.

use crate::packs;
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use serde::Serialize;
use serde_json::{json, Value};
use speechcore::{Event, Model, Options, Resampler, Session};
use std::path::Path;
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::ipc::{Channel, InvokeBody, Request};
use tauri::AppHandle;

enum Msg {
    Sound(Vec<f32>, u32),
    Finish,
    Stop,
    Failed(String),
}

/// The dictation under way, and the model read last (reading it takes a second or more).
static NOW: Mutex<Option<Sender<Msg>>> = Mutex::new(None);
static MODEL: Mutex<Option<(String, Arc<Model>)>> = Mutex::new(None);

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

fn tell(msg: Msg) {
    if let Some(to) = &*lock(&NOW) {
        let _ = to.send(msg);
    }
}

fn model(id: &str, path: &Path) -> Result<Arc<Model>, String> {
    let mut kept = lock(&MODEL);
    if let Some((name, m)) = &*kept {
        if name == id {
            return Ok(m.clone());
        }
    }
    *kept = None;
    let m = Arc::new(Model::read(&std::fs::read(path).map_err(|e| e.to_string())?)?);
    *kept = Some((id.to_string(), m.clone()));
    Ok(m)
}

/// Ends the dictation and gives the model's memory back.
pub fn release() {
    tell(Msg::Stop);
    *lock(&NOW) = None;
    *lock(&MODEL) = None;
}

#[derive(Serialize)]
pub struct Microphone {
    id: String,
    name: String,
    default: bool,
}

#[tauri::command]
pub async fn speech_devices() -> Result<Vec<Microphone>, String> {
    crate::blocking(|| {
        let host = cpal::default_host();
        let first = host.default_input_device().and_then(|d| d.id().ok()).map(|id| id.to_string());
        let devices = host.input_devices().map_err(|e| format!("microphone: {e}"))?;
        Ok(devices
            .filter_map(|d| {
                let id = d.id().ok()?.to_string();
                let name = d.description().map(|x| x.name().to_string()).unwrap_or_else(|_| id.clone());
                Some(Microphone { default: first.as_ref() == Some(&id), id, name })
            })
            .collect())
    })
    .await
}

/// Opens the microphone (an empty id: the system's own choice); its sound goes to `to` as one channel.
fn listen(id: &str, to: Sender<Msg>) -> Result<cpal::Stream, String> {
    let host = cpal::default_host();
    let wanted = id.parse().ok().and_then(|id| host.device_by_id(&id));
    let device = wanted.or_else(|| host.default_input_device()).ok_or("microphone: none was found")?;
    let config = device.default_input_config().map_err(|e| format!("microphone: {e}"))?;
    let (channels, rate) = (config.channels().max(1) as usize, config.sample_rate());
    let failed = to.clone();
    let wrong = move |e: cpal::Error| {
        // Short gaps are no reason to stop; a microphone that went away is.
        if !matches!(e.kind(), cpal::ErrorKind::Xrun | cpal::ErrorKind::RealtimeDenied | cpal::ErrorKind::DeviceChanged) {
            let _ = failed.send(Msg::Failed(format!("microphone: {e}")));
        }
    };
    macro_rules! open {
        ($kind:ty) => {
            device.build_input_stream(
                config.config(),
                move |data: &[$kind], _: &_| {
                    let one = data.chunks(channels).map(|f| f.iter().map(|s| cpal::Sample::to_sample::<f32>(*s)).sum::<f32>() / f.len() as f32).collect();
                    let _ = to.send(Msg::Sound(one, rate));
                },
                wrong,
                None,
            )
        };
    }
    let stream = match config.sample_format() {
        cpal::SampleFormat::F32 => open!(f32),
        cpal::SampleFormat::I16 => open!(i16),
        cpal::SampleFormat::U16 => open!(u16),
        cpal::SampleFormat::I32 => open!(i32),
        cpal::SampleFormat::U8 => open!(u8),
        other => return Err(format!("microphone: its sound format {other} is not supported")),
    }
    .map_err(|e| format!("microphone: {e}"))?;
    stream.play().map_err(|e| format!("microphone: {e}"))?;
    Ok(stream)
}

/// The dictation's thread: takes sound in as it comes and works on it in between.
fn follow(model: &Model, options: Options, from: &Receiver<Msg>, mut say: impl FnMut(Event)) -> Result<(), String> {
    let mut session = Session::new(model, options);
    let mut resampler: Option<(u32, Resampler)> = None;
    let mut finishing = false;
    let mut idle = false;
    loop {
        // Whatever has arrived goes in first; with nothing to do, wait for more.
        loop {
            let msg = if idle { from.recv_timeout(Duration::from_secs(1)) } else { from.try_recv().map_err(|_| RecvTimeoutError::Timeout) };
            idle = false;
            match msg {
                Ok(Msg::Sound(sound, rate)) => {
                    if resampler.as_ref().is_none_or(|(r, _)| *r != rate) {
                        resampler = Some((rate, Resampler::new(rate)));
                    }
                    let Some((_, r)) = &mut resampler else { continue };
                    if let Some(event) = session.push(&r.run(&sound)) {
                        say(event);
                    }
                }
                Ok(Msg::Finish) => {
                    session.finish();
                    finishing = true;
                }
                Ok(Msg::Failed(e)) => return Err(e),
                Ok(Msg::Stop) | Err(RecvTimeoutError::Disconnected) => return Ok(()),
                Err(RecvTimeoutError::Timeout) => break,
            }
        }
        let event = session.step(model);
        idle = event.is_none() && !session.busy();
        if let Some(event) = event {
            say(event);
        }
        if finishing && idle {
            return Ok(());
        }
    }
}

/// Starts a dictation with the model in pack `pack`. `source` is "microphone" or "page" (sound comes
/// through speech_push). Events: started, level, partial, final, done, error.
#[tauri::command]
pub fn speech_start(app: AppHandle, pack: String, options: Options, source: String, device: Option<String>, events: Channel<Value>) -> Result<(), String> {
    let path = packs::file(&app, &pack)?;
    let (to, from) = channel();
    if let Some(old) = lock(&NOW).replace(to.clone()) {
        let _ = old.send(Msg::Stop);
    }
    std::thread::spawn(move || {
        let result = (|| {
            let model = model(&pack, &path)?;
            let microphone = if source == "microphone" { Some(listen(device.as_deref().unwrap_or(""), to)?) } else { None };
            let _ = events.send(json!({ "type": "started" }));
            let out = follow(&model, options, &from, |event| {
                let _ = events.send(serde_json::to_value(event).unwrap_or_default());
            });
            drop(microphone);
            out
        })();
        let _ = events.send(match result {
            Ok(()) => json!({ "type": "done" }),
            Err(message) => json!({ "type": "error", "message": message }),
        });
    });
    Ok(())
}

/// Sound from the page: 32-bit floating-point samples of one channel as the body, their rate in the header.
#[tauri::command]
pub fn speech_push(request: Request<'_>) -> Result<(), String> {
    let rate = request.headers().get("rate").and_then(|v| v.to_str().ok()).and_then(|v| v.parse().ok()).ok_or("invalid: rate")?;
    let InvokeBody::Raw(bytes) = request.body() else { return Err("invalid: sound".into()) };
    tell(Msg::Sound(bytes.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect(), rate));
    Ok(())
}

/// No more sound: what was said is still read to its end, then comes "done".
#[tauri::command]
pub fn speech_finish() {
    tell(Msg::Finish);
}

#[tauri::command]
pub fn speech_stop() {
    tell(Msg::Stop);
}

/// The dictation bar was closed.
#[tauri::command]
pub fn speech_release() {
    release();
}
