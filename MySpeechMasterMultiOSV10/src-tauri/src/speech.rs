//! Live subtitles: speech recognition for the slide show (show package).
//!
//! the Windows webview has no Web Speech recognition, so the desktop app recognises speech itself:
//! Shared by the show package (live subtitles) and the proof package (Dictation, Coach).
//! * Windows — WinRT `Windows.Media.SpeechRecognition`, a continuous dictation session in the
//!   chosen language: `speech_start { lang, interim? }` / `speech_stop`; events `speech-result`
//!   `{ text, final, lang }`, `speech-error` `{ message }`, `speech-end` when the session ends.
//! * every OS — `speech_transcribe`: an audio clip (raw body) sent to a Whisper-compatible
//!   endpoint (OpenAI-compatible `POST …/v1/audio/transcriptions`); macOS / Linux use it.
use serde_json::{json, Value};
use std::sync::mpsc;
use std::sync::Mutex;
use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, Emitter, State};

#[derive(Default)]
pub struct SpeechState(Mutex<Option<mpsc::Sender<()>>>);

#[cfg(windows)]
mod win {
    use super::*;
    use windows::core::HSTRING;
    use windows::Foundation::TypedEventHandler;
    use windows::Globalization::Language;
    use windows::Media::SpeechRecognition::*;

    pub fn init() {
        unsafe {
            let _ = windows::Win32::System::WinRT::RoInitialize(windows::Win32::System::WinRT::RO_INIT_MULTITHREADED);
        }
    }

    /// A message for an error code the user can do something about.
    pub fn explain(e: &windows::core::Error, lang: &str) -> String {
        match e.code().0 as u32 {
            0x8004_5509 => crate::tr!(
                "Windows 음성 인식이 꺼져 있습니다. 설정 › 개인 정보 › 음성에서 '온라인 음성 인식'을 켜십시오.",
                "Windows speech recognition is off. Turn on 'Online speech recognition' in Settings › Privacy › Speech."
            ),
            0x8007_0005 => crate::tr!("마이크 사용이 허용되지 않았습니다 (설정 › 개인 정보 › 마이크).", "Microphone access is not allowed (Settings › Privacy › Microphone)."),
            0x8004_5505 | 0x8004_5507 | 0x8004_5508 => missing_pack(lang),
            _ => format!("{} (0x{:08X})", e.message(), e.code().0 as u32),
        }
    }
    pub fn missing_pack(lang: &str) -> String {
        crate::tr!(
            "'{}' 음성 인식 언어 팩이 설치되어 있지 않습니다. 설정 › 시간 및 언어 › 언어에서 이 언어의 '음성 인식'을 설치하십시오.",
            "The speech language pack for '{}' is not installed. Install 'Speech recognition' for this language in Settings › Time & language › Language.",
            lang
        )
    }

    /// A recogniser with a compiled dictation constraint, or a message why not.
    pub fn recognizer(lang: &str) -> Result<SpeechRecognizer, String> {
        let language = Language::CreateLanguage(&HSTRING::from(lang)).map_err(|e| explain(&e, lang))?;
        let supported = SpeechRecognizer::SupportedTopicLanguages()
            .map(|v| v.into_iter().filter_map(|l| l.LanguageTag().ok()).map(|t| t.to_string().to_lowercase()).collect::<Vec<_>>())
            .unwrap_or_default();
        let want = lang.to_lowercase();
        if !supported.is_empty() && !supported.iter().any(|t| t == &want || t.split('-').next() == want.split('-').next()) {
            return Err(missing_pack(lang));
        }
        let rec = SpeechRecognizer::Create(&language).map_err(|e| explain(&e, lang))?;
        let c = SpeechRecognitionTopicConstraint::Create(SpeechRecognitionScenario::Dictation, &HSTRING::from("dictation")).map_err(|e| explain(&e, lang))?;
        let ci: ISpeechRecognitionConstraint = windows::core::Interface::cast(&c).map_err(|e| explain(&e, lang))?;
        rec.Constraints().and_then(|v| v.Append(&ci)).map_err(|e| explain(&e, lang))?;
        let res = rec.CompileConstraintsAsync().and_then(|op| op.join()).map_err(|e| explain(&e, lang))?;
        let status = res.Status().map_err(|e| explain(&e, lang))?;
        if status == SpeechRecognitionResultStatus::Success {
            Ok(rec)
        } else if status == SpeechRecognitionResultStatus::TopicLanguageNotSupported || status == SpeechRecognitionResultStatus::GrammarLanguageMismatch {
            Err(missing_pack(lang))
        } else {
            Err(crate::tr!("음성 인식을 준비할 수 없습니다 ({:?}).", "Speech recognition could not be prepared ({:?}).", status))
        }
    }

    pub fn run(app: AppHandle, lang: String, interim: bool, stop: mpsc::Receiver<()>, ready: mpsc::Sender<Result<(), String>>) {
        init();
        let rec = match recognizer(&lang) {
            Ok(r) => r,
            Err(m) => {
                let _ = ready.send(Err(m));
                return;
            }
        };
        let (a1, l1) = (app.clone(), lang.clone());
        if interim { let _ = rec.HypothesisGenerated(&TypedEventHandler::new(move |_, args: windows::core::Ref<SpeechRecognitionHypothesisGeneratedEventArgs>| {
            if let Ok(args) = args.ok() {
                let text = args.Hypothesis()?.Text()?.to_string();
                let _ = a1.emit("speech-result", json!({ "text": text, "final": false, "lang": l1 }));
            }
            Ok(())
        })); }
        let session = match rec.ContinuousRecognitionSession() {
            Ok(s) => s,
            Err(e) => {
                let _ = ready.send(Err(explain(&e, &lang)));
                return;
            }
        };
        let (a2, l2) = (app.clone(), lang.clone());
        let _ = session.ResultGenerated(&TypedEventHandler::new(move |_, args: windows::core::Ref<SpeechContinuousRecognitionResultGeneratedEventArgs>| {
            if let Ok(args) = args.ok() {
                let text = args.Result()?.Text()?.to_string();
                if !text.trim().is_empty() {
                    let _ = a2.emit("speech-result", json!({ "text": text, "final": true, "lang": l2 }));
                }
            }
            Ok(())
        }));
        let (a3, l3) = (app.clone(), lang.clone());
        let _ = session.Completed(&TypedEventHandler::new(move |_, args: windows::core::Ref<SpeechContinuousRecognitionCompletedEventArgs>| {
            if let Ok(args) = args.ok() {
                let st = args.Status()?;
                if st != SpeechRecognitionResultStatus::Success && st != SpeechRecognitionResultStatus::UserCanceled {
                    let msg = if st == SpeechRecognitionResultStatus::MicrophoneUnavailable {
                        crate::tr!("마이크를 사용할 수 없습니다.", "The microphone is not available.")
                    } else if st == SpeechRecognitionResultStatus::TopicLanguageNotSupported {
                        missing_pack(&l3)
                    } else {
                        format!("{:?}", st)
                    };
                    let _ = a3.emit("speech-error", json!({ "message": msg }));
                }
            }
            let _ = a3.emit("speech-end", json!({}));
            Ok(())
        }));
        if let Err(e) = session.StartAsync().and_then(|op| op.join()) {
            let _ = ready.send(Err(explain(&e, &lang)));
            return;
        }
        let _ = ready.send(Ok(()));
        let _ = stop.recv();
        let _ = session.StopAsync().and_then(|op| op.join());
    }
}

/// Start live recognition (Windows). Elsewhere: an error that tells the page to use the endpoint.
#[tauri::command]
/// `interim` (default true): also send hypotheses (`final: false`) while the person speaks.
pub fn speech_start(app: AppHandle, state: State<'_, SpeechState>, lang: String, interim: Option<bool>) -> Result<(), String> {
    speech_stop(state.clone())?;
    #[cfg(windows)]
    {
        let (tx, rx) = mpsc::channel();
        let (rtx, rrx) = mpsc::channel();
        let interim = interim.unwrap_or(true);
        std::thread::spawn(move || win::run(app, lang, interim, rx, rtx));
        match rrx.recv_timeout(std::time::Duration::from_secs(20)) {
            Ok(Ok(())) => {
                *state.0.lock().map_err(|e| e.to_string())? = Some(tx);
                Ok(())
            }
            Ok(Err(m)) => Err(m),
            Err(_) => Err(crate::tr!("음성 인식이 응답하지 않습니다.", "Speech recognition did not answer.")),
        }
    }
    #[cfg(not(windows))]
    {
        let _ = (app, lang, interim);
        Err("unsupported".into())
    }
}

#[tauri::command]
pub fn speech_stop(state: State<'_, SpeechState>) -> Result<(), String> {
    if let Some(tx) = state.0.lock().map_err(|e| e.to_string())?.take() {
        let _ = tx.send(());   // the session stops; its Completed handler sends `speech-end`
    }
    Ok(())
}

/// Can this computer recognise `lang`? `{ ok, engine, message, languages }` — no microphone is opened.
#[tauri::command]
pub fn speech_check(lang: String) -> Value {
    #[cfg(windows)]
    {
        win::init();
        use windows::Media::SpeechRecognition::SpeechRecognizer;
        let languages: Vec<String> = SpeechRecognizer::SupportedTopicLanguages()
            .map(|v| v.into_iter().filter_map(|l| l.LanguageTag().ok()).map(|t| t.to_string()).collect())
            .unwrap_or_default();
        match win::recognizer(&lang) {
            Ok(_) => json!({ "ok": true, "engine": "windows", "languages": languages }),
            Err(m) => json!({ "ok": false, "engine": "windows", "message": m, "languages": languages }),
        }
    }
    #[cfg(not(windows))]
    {
        let _ = lang;
        json!({ "ok": false, "engine": "endpoint", "message": crate::tr!("이 운영 체제에서는 Whisper 호환 음성 인식 주소(설정)를 사용합니다.", "On this system subtitles use a Whisper-compatible transcription endpoint (settings)."), "languages": [] })
    }
}

/// Multipart form body for an OpenAI-compatible transcription request.
pub fn multipart(boundary: &str, audio: &[u8], mime: &str, model: &str, language: &str) -> Vec<u8> {
    let ext = if mime.contains("ogg") { "ogg" } else if mime.contains("wav") { "wav" } else if mime.contains("mp4") || mime.contains("m4a") { "m4a" } else { "webm" };
    let mut b = Vec::new();
    let mut field = |name: &str, value: &str| {
        b.extend_from_slice(format!("--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n").as_bytes());
    };
    field("model", if model.is_empty() { "whisper-1" } else { model });
    if !language.is_empty() {
        field("language", language.split('-').next().unwrap_or(language));
    }
    field("response_format", "json");
    b.extend_from_slice(format!("--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"speech.{ext}\"\r\nContent-Type: {mime}\r\n\r\n").as_bytes());
    b.extend_from_slice(audio);
    b.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    b
}

/// Transcribe one audio clip (raw body; headers `url`, `key`, `model`, `language`, `mime`, URI-encoded).
#[tauri::command]
pub async fn speech_transcribe(request: Request<'_>) -> Result<String, String> {
    let audio = match request.body() {
        InvokeBody::Raw(b) => b.clone(),
        _ => return Err("raw body expected".into()),
    };
    let h = |k: &str| request.headers().get(k).and_then(|v| v.to_str().ok()).map(|v| urlencoding_decode(v)).unwrap_or_default();
    let (url, key, model, language, mime) = (h("url"), h("key"), h("model"), h("language"), h("mime"));
    if url.is_empty() {
        return Err(crate::tr!("음성 인식 주소가 설정되지 않았습니다.", "No transcription endpoint is set."));
    }
    tauri::async_runtime::spawn_blocking(move || {
        let boundary = format!("msm{}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0));
        let body = multipart(&boundary, &audio, if mime.is_empty() { "audio/webm" } else { &mime }, &model, &language);
        let mut req = ureq::post(&url).set("Content-Type", &format!("multipart/form-data; boundary={boundary}"));
        if !key.is_empty() {
            req = req.set("Authorization", &format!("Bearer {key}"));
        }
        let resp = req.send_bytes(&body).map_err(|e| e.to_string())?;
        let v: Value = serde_json::from_str(&resp.into_string().map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        Ok(v.get("text").and_then(|t| t.as_str()).unwrap_or("").to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

fn urlencoding_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() + 0 && i + 2 <= b.len() - 1 {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn multipart_has_the_fields_and_the_file() {
        let body = multipart("XX", b"abc", "audio/webm", "", "ko-KR");
        let s = String::from_utf8_lossy(&body);
        assert!(s.contains("name=\"model\"\r\n\r\nwhisper-1"));
        assert!(s.contains("name=\"language\"\r\n\r\nko"));
        assert!(s.contains("filename=\"speech.webm\""));
        assert!(s.ends_with("--XX--\r\n"));
    }
    #[test]
    fn decodes_headers() {
        assert_eq!(urlencoding_decode("http%3A%2F%2Fx%2Fv1"), "http://x/v1");
    }
    #[cfg(windows)]
    #[test]
    fn checks_a_language_without_opening_the_microphone() {
        let v = speech_check("en-US".into());
        assert!(v.get("engine").is_some());
        if !v["ok"].as_bool().unwrap_or(false) {
            assert!(v["message"].as_str().map(|m| !m.is_empty()).unwrap_or(false));
        }
    }
}
