//! Text to speech with the operating system's own engine, into a WAV file:
//!   Windows  the System.Speech synthesizer through PowerShell (no console window; the text and
//!            the options travel in environment variables and a temporary file, never in the script)
//!   macOS    `say -o file.wav --data-format=LEI16@22050`
//!   Linux    `espeak-ng -w file.wav` (or the older `espeak`)
//! The rate is -10 (slowest) … 10 (fastest), 0 being the voice's normal speed.
use crate::tr;
use serde::Serialize;
use std::path::Path;
use std::process::{Command, Output};

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Voice {
    /// What `speak` takes as its voice.
    pub id: String,
    pub name: String,
    /// BCP 47 language tag (ko-KR, en-US …), when the engine says.
    pub lang: String,
}

fn no_engine() -> String {
    tr!(
        "이 컴퓨터에서 음성 합성 엔진을 찾을 수 없습니다 (tts.noEngine). 운영 체제의 음성 합성 기능을 설치하십시오.",
        "No text-to-speech engine was found on this computer (tts.noEngine). Install the operating system's speech synthesis."
    )
}

fn failed(output: &Output) -> String {
    let detail = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let detail = if detail.is_empty() { String::from_utf8_lossy(&output.stdout).trim().to_string() } else { detail };
    tr!("음성 합성 실패: {detail}", "Text to speech failed: {detail}")
}

/// Words per minute for `say` and `espeak` (both speak about 175 by default).
#[cfg_attr(windows, allow(dead_code))]
fn words_per_minute(rate: i32) -> i32 {
    175 + rate.clamp(-10, 10) * 15
}

/// The text in a temporary UTF-8 file (removed when dropped).
struct TextFile(std::path::PathBuf);

impl TextFile {
    fn new(text: &str) -> Result<Self, String> {
        let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
        let path = std::env::temp_dir().join(format!("myvideoeditor-speech-{}-{stamp}.txt", std::process::id()));
        std::fs::write(&path, text.as_bytes()).map_err(|error| tr!("임시 파일을 만들 수 없습니다: {error}", "Could not create a temporary file: {error}"))?;
        Ok(Self(path))
    }
}

impl Drop for TextFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

// ───────────────────────── Windows

#[cfg(windows)]
fn powershell(script: &str, envs: &[(&str, &std::ffi::OsStr)]) -> Result<Output, String> {
    run_powershell(script, envs).map_err(|_| no_engine())
}

/// Windows PowerShell without a console window (also the disc burner's, disc.rs).
#[cfg(windows)]
pub fn run_powershell(script: &str, envs: &[(&str, &std::ffi::OsStr)]) -> std::io::Result<Output> {
    use base64::Engine;
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    // -EncodedCommand: UTF-16LE in base64, so nothing in the script needs quoting.
    let utf16: Vec<u8> = script.encode_utf16().flat_map(u16::to_le_bytes).collect();
    let encoded = base64::engine::general_purpose::STANDARD.encode(utf16);
    let system = std::env::var_os("SystemRoot").map(std::path::PathBuf::from).unwrap_or_else(|| "C:\\Windows".into());
    let exe = system.join("System32").join("WindowsPowerShell").join("v1.0").join("powershell.exe");
    let exe = if exe.is_file() { exe } else { "powershell.exe".into() };
    let mut command = Command::new(exe);
    command
        .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", &encoded])
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(std::process::Stdio::null());
    for (key, value) in envs {
        command.env(key, value);
    }
    command.output()
}

#[cfg(windows)]
const PS_PREFIX: &str = "$ErrorActionPreference = 'Stop'\n[Console]::OutputEncoding = [Text.Encoding]::UTF8\nAdd-Type -AssemblyName System.Speech\n$s = New-Object System.Speech.Synthesis.SpeechSynthesizer\n";

#[cfg(windows)]
pub fn voices() -> Result<Vec<Voice>, String> {
    let script = format!(
        "{PS_PREFIX}$list = @($s.GetInstalledVoices() | Where-Object {{ $_.Enabled }} | ForEach-Object {{ [pscustomobject]@{{ id = $_.VoiceInfo.Name; name = $_.VoiceInfo.Name; lang = $_.VoiceInfo.Culture.Name }} }})\n$s.Dispose()\nConvertTo-Json -InputObject $list -Compress\n"
    );
    let output = powershell(&script, &[])?;
    if !output.status.success() {
        return Err(failed(&output));
    }
    let text = String::from_utf8_lossy(&output.stdout);
    let list: Vec<serde_json::Value> = serde_json::from_str(text.trim()).map_err(|_| no_engine())?;
    let field = |v: &serde_json::Value, key: &str| v.get(key).and_then(serde_json::Value::as_str).unwrap_or("").to_string();
    Ok(list.iter().map(|v| Voice { id: field(v, "id"), name: field(v, "name"), lang: field(v, "lang") }).filter(|v| !v.id.is_empty()).collect())
}

#[cfg(windows)]
pub fn speak(text: &str, voice: &str, rate: i32, out: &Path) -> Result<(), String> {
    let file = TextFile::new(text)?;
    let script = format!(
        "{PS_PREFIX}if ($env:MVC_TTS_VOICE) {{ $s.SelectVoice($env:MVC_TTS_VOICE) }}\n$s.Rate = [int]$env:MVC_TTS_RATE\n$s.SetOutputToWaveFile($env:MVC_TTS_OUT)\n$s.Speak([IO.File]::ReadAllText($env:MVC_TTS_TEXT, [Text.Encoding]::UTF8))\n$s.SetOutputToNull()\n$s.Dispose()\n"
    );
    let rate = rate.clamp(-10, 10).to_string();
    let output = powershell(
        &script,
        &[
            ("MVC_TTS_VOICE", std::ffi::OsStr::new(voice)),
            ("MVC_TTS_RATE", std::ffi::OsStr::new(&rate)),
            ("MVC_TTS_OUT", out.as_os_str()),
            ("MVC_TTS_TEXT", file.0.as_os_str()),
        ],
    )?;
    if !output.status.success() {
        return Err(failed(&output));
    }
    Ok(())
}

// ───────────────────────── macOS

#[cfg(target_os = "macos")]
pub fn voices() -> Result<Vec<Voice>, String> {
    let output = Command::new("say").args(["-v", "?"]).output().map_err(|_| no_engine())?;
    if !output.status.success() {
        return Err(failed(&output));
    }
    Ok(parse_say_voices(&String::from_utf8_lossy(&output.stdout)))
}

/// `say -v ?` lines: "Name With Spaces    ko_KR    # sample sentence".
#[cfg_attr(not(any(target_os = "macos", test)), allow(dead_code))]
fn parse_say_voices(text: &str) -> Vec<Voice> {
    text.lines()
        .filter_map(|line| {
            let head = line.split('#').next()?.trim_end();
            let (name, lang) = head.rsplit_once(char::is_whitespace)?;
            let name = name.trim();
            (!name.is_empty()).then(|| Voice { id: name.to_string(), name: name.to_string(), lang: lang.replace('_', "-") })
        })
        .collect()
}

#[cfg(target_os = "macos")]
pub fn speak(text: &str, voice: &str, rate: i32, out: &Path) -> Result<(), String> {
    let file = TextFile::new(text)?;
    let mut command = Command::new("say");
    command.arg("-o").arg(out).arg("--data-format=LEI16@22050").arg("-r").arg(words_per_minute(rate).to_string());
    if !voice.is_empty() {
        command.arg("-v").arg(voice);
    }
    let output = command.arg("-f").arg(&file.0).output().map_err(|_| no_engine())?;
    if !output.status.success() {
        return Err(failed(&output));
    }
    Ok(())
}

// ───────────────────────── Linux and other Unix systems

#[cfg(all(unix, not(target_os = "macos")))]
fn espeak() -> Option<&'static str> {
    ["espeak-ng", "espeak"].into_iter().find(|program| Command::new(program).arg("--version").output().is_ok())
}

#[cfg(all(unix, not(target_os = "macos")))]
pub fn voices() -> Result<Vec<Voice>, String> {
    let program = espeak().ok_or_else(no_engine)?;
    let output = Command::new(program).arg("--voices").output().map_err(|_| no_engine())?;
    if !output.status.success() {
        return Err(failed(&output));
    }
    Ok(parse_espeak_voices(&String::from_utf8_lossy(&output.stdout)))
}

/// `espeak-ng --voices`: "Pty Language Age/Gender VoiceName File Other Languages" columns.
#[cfg_attr(not(any(all(unix, not(target_os = "macos")), test)), allow(dead_code))]
fn parse_espeak_voices(text: &str) -> Vec<Voice> {
    text.lines()
        .skip(1)
        .filter_map(|line| {
            let columns: Vec<&str> = line.split_whitespace().collect();
            let (lang, name) = (columns.get(1)?, columns.get(3)?);
            Some(Voice { id: (*lang).to_string(), name: name.replace('_', " "), lang: (*lang).to_string() })
        })
        .collect()
}

#[cfg(all(unix, not(target_os = "macos")))]
pub fn speak(text: &str, voice: &str, rate: i32, out: &Path) -> Result<(), String> {
    let program = espeak().ok_or_else(no_engine)?;
    let file = TextFile::new(text)?;
    let mut command = Command::new(program);
    command.arg("-w").arg(out).arg("-s").arg(words_per_minute(rate).to_string());
    if !voice.is_empty() {
        command.arg("-v").arg(voice);
    }
    let output = command.arg("-f").arg(&file.0).output().map_err(|_| no_engine())?;
    if !output.status.success() {
        return Err(failed(&output));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rate_maps_to_words_per_minute() {
        assert_eq!(words_per_minute(0), 175);
        assert_eq!(words_per_minute(-10), 25);
        assert_eq!(words_per_minute(10), 325);
        assert_eq!(words_per_minute(99), 325);
    }

    #[test]
    fn parses_mac_voice_list() {
        let voices = parse_say_voices("Alex                en_US    # Most people recognize me by my voice.\nBad News            en_US    # The light you see at the end of the tunnel.\nYuna                ko_KR    # 안녕하세요.\n");
        assert_eq!(voices.len(), 3);
        assert_eq!(voices[1], Voice { id: "Bad News".into(), name: "Bad News".into(), lang: "en-US".into() });
        assert_eq!(voices[2].lang, "ko-KR");
    }

    #[test]
    fn parses_espeak_voice_list() {
        let voices = parse_espeak_voices("Pty Language       Age/Gender VoiceName          File                 Other Languages\n 5  en-us           --/M      English_(America)  gmw/en-US            (en 10)\n 5  ko              --/M      Korean             ko\n");
        assert_eq!(voices, vec![
            Voice { id: "en-us".into(), name: "English (America)".into(), lang: "en-us".into() },
            Voice { id: "ko".into(), name: "Korean".into(), lang: "ko".into() },
        ]);
    }

    #[test]
    fn text_file_is_removed() {
        let file = TextFile::new("안녕 \"quotes\" $(and) `ticks`").unwrap();
        let path = file.0.clone();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "안녕 \"quotes\" $(and) `ticks`");
        drop(file);
        assert!(!path.exists());
    }
}
