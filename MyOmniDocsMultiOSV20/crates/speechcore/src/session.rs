//! A dictation as it happens: sound comes in piece by piece; phrases are cut at the pauses, read when
//! they are complete, and read beforehand while they still grow (the live text).

use crate::model::{Model, RATE};
use crate::text::{quiet_pieces, spoken_marks, transcribe, Heard};
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;

/// Samples judged at a time (20 ms).
const FRAME: usize = RATE / 50;
/// Sound kept from before a phrase begins.
const LEAD: usize = RATE * 3 / 10;
/// A phrase is never longer than this (the model takes half a minute).
const LONGEST: usize = RATE * 26;

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Options {
    /// "ko", "en" or "auto".
    pub language: String,
    /// Spoken punctuation is written as signs.
    pub marks: bool,
    /// Text while the phrase is still being said.
    pub live: bool,
    /// Pause that ends a phrase, in milliseconds.
    pub pause: u32,
}

impl Default for Options {
    fn default() -> Self {
        Options { language: "auto".into(), marks: true, live: true, pause: 700 }
    }
}

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Event {
    /// Loudness from 0 to 1, and whether it counts as speech.
    Level { level: f32, speaking: bool },
    /// What the phrase being said reads like so far.
    Partial { text: String, language: String },
    /// A finished phrase.
    Final { text: String, language: String },
}

/// Finds phrases in the stream by their loudness over the room's own noise.
struct Cutter {
    /// Not yet a whole frame.
    rest: Vec<f32>,
    /// Sound since the last phrase (only the lead is kept) or of the phrase being said.
    phrase: Vec<f32>,
    /// Loudness (dB) of each frame of `phrase`.
    loud: Vec<f32>,
    speaking: bool,
    /// Frames of speech in this phrase, and of silence at its end.
    voiced: usize,
    still: usize,
    floor: f32,
    level: f32,
    /// Frames that must be silent to end a phrase.
    pause: usize,
}

impl Cutter {
    fn new(pause_ms: u32) -> Self {
        Cutter { rest: Vec::new(), phrase: Vec::new(), loud: Vec::new(), speaking: false, voiced: 0, still: 0, floor: -55.0, level: -90.0, pause: (pause_ms.clamp(200, 3000) / 20) as usize }
    }

    fn push(&mut self, sound: &[f32], out: &mut Vec<Vec<f32>>) {
        self.rest.extend_from_slice(sound);
        let mut from = 0;
        while self.rest.len() - from >= FRAME {
            let frame: Vec<f32> = self.rest[from..from + FRAME].to_vec();
            from += FRAME;
            self.frame(&frame, out);
        }
        self.rest.drain(..from);
    }

    fn frame(&mut self, f: &[f32], out: &mut Vec<Vec<f32>>) {
        let mean = f.iter().sum::<f32>() / f.len() as f32;
        let power = f.iter().map(|x| (x - mean) * (x - mean)).sum::<f32>() / f.len() as f32;
        let db = 10.0 * power.max(1e-9).log10();
        self.level = db;
        // The floor follows quiet quickly and loud slowly, so speech does not lift it.
        self.floor += (db - self.floor) * if db < self.floor { 0.2 } else if self.speaking { 0.0005 } else { 0.01 };
        self.floor = self.floor.clamp(-80.0, -30.0);
        let voiced = db > (self.floor + if self.speaking { 7.0 } else { 10.0 }).max(-58.0);
        self.phrase.extend_from_slice(f);
        self.loud.push(db);
        if voiced {
            self.voiced += 1;
            self.still = 0;
        } else {
            self.still += 1;
        }
        if !self.speaking {
            if !voiced {
                self.voiced = 0;
            }
            // Three loud frames in a row begin a phrase; a click does not.
            if self.voiced >= 3 {
                self.speaking = true;
            } else if self.phrase.len() > LEAD + FRAME {
                let cut = self.phrase.len() - LEAD;
                self.phrase.drain(..cut);
                self.loud.drain(..cut / FRAME);
            }
            return;
        }
        if self.still >= self.pause {
            self.finish(out);
        } else if self.phrase.len() >= LONGEST {
            // No pause came: cut at the quietest place of the last seconds.
            let n = self.loud.len();
            let back = (RATE * 5 / FRAME).min(n / 2);
            let at = (n - back..n).min_by(|a, b| self.loud[*a].total_cmp(&self.loud[*b])).unwrap_or(n);
            let tail = self.phrase.split_off(at * FRAME);
            let loud = self.loud.split_off(at);
            out.push(std::mem::replace(&mut self.phrase, tail));
            self.loud = loud;
            self.voiced = 3;
        }
    }

    /// The phrase being said ends here.
    fn finish(&mut self, out: &mut Vec<Vec<f32>>) {
        let phrase = std::mem::take(&mut self.phrase);
        self.loud.clear();
        // A tenth of a second of sound is no word.
        if self.speaking && self.voiced >= 5 {
            out.push(phrase);
        }
        self.speaking = false;
        self.voiced = 0;
        self.still = 0;
    }
}

pub struct Session {
    options: Options,
    cutter: Cutter,
    quiet: Vec<bool>,
    waiting: VecDeque<Vec<f32>>,
    /// Length of the growing phrase when it was last read.
    read: usize,
    partial: String,
    levels: usize,
}

impl Session {
    pub fn new(model: &Model, options: Options) -> Session {
        Session { cutter: Cutter::new(options.pause), options, quiet: quiet_pieces(model), waiting: VecDeque::new(), read: 0, partial: String::new(), levels: 0 }
    }

    /// Takes in sound (16 kHz, one channel, -1 … 1).
    pub fn push(&mut self, sound: &[f32]) -> Option<Event> {
        let mut done = Vec::new();
        self.cutter.push(sound, &mut done);
        if !done.is_empty() {
            self.read = 0;
            self.partial.clear();
        }
        self.waiting.extend(done);
        self.levels += sound.len();
        // Ten times a second is enough for a meter.
        (self.levels >= RATE / 10).then(|| {
            self.levels = 0;
            Event::Level { level: ((self.cutter.level + 60.0) / 50.0).clamp(0.0, 1.0), speaking: self.cutter.speaking }
        })
    }

    /// No more sound: the phrase being said is complete.
    pub fn finish(&mut self) {
        let mut done = Vec::new();
        self.cutter.finish(&mut done);
        self.waiting.extend(done);
    }

    pub fn busy(&self) -> bool {
        !self.waiting.is_empty()
    }

    /// Does the next piece of work, the slow part: a finished phrase, else the live text.
    pub fn step(&mut self, model: &Model) -> Option<Event> {
        if let Some(sound) = self.waiting.pop_front() {
            let h = transcribe(model, &sound, &self.options.language, &self.quiet);
            self.partial.clear();
            return Some(Event::Final { text: self.written(&h), language: h.language.into() });
        }
        let now = self.cutter.phrase.len();
        if !self.options.live || !self.cutter.speaking || now < self.read + RATE * 4 / 5 {
            return None;
        }
        self.read = now;
        let h = transcribe(model, &self.cutter.phrase, &self.options.language, &self.quiet);
        let text = self.written(&h);
        if text.is_empty() || text == self.partial {
            return None;
        }
        self.partial.clone_from(&text);
        Some(Event::Partial { text, language: h.language.into() })
    }

    /// The text to write; nothing when the model itself doubts that anything was said.
    fn written(&self, h: &Heard) -> String {
        if h.silence > 0.6 && h.sure < -0.8 || h.sure < -2.2 {
            return String::new();
        }
        if self.options.marks { spoken_marks(&h.text) } else { h.text.clone() }
    }
}

/// Changes the sampling rate of a stream: an average over each output sample's span, so that what
/// the lower rate cannot hold does not turn into noise.
pub struct Resampler {
    step: f64,
    at: f64,
    held: Vec<f32>,
}

impl Resampler {
    pub fn new(rate: u32) -> Self {
        Resampler { step: rate.max(1) as f64 / RATE as f64, at: 0.0, held: Vec::new() }
    }

    pub fn run(&mut self, sound: &[f32]) -> Vec<f32> {
        if self.step == 1.0 {
            return sound.to_vec();
        }
        self.held.extend_from_slice(sound);
        // A windowed sinc, as wide as eight samples of the slower of the two rates.
        let slow = self.step.max(1.0);
        let reach = 4.0 * slow;
        let mut out = Vec::new();
        while self.at + reach + 1.0 < self.held.len() as f64 {
            let from = (self.at - reach).ceil().max(0.0) as usize;
            let to = (self.at + reach).floor() as usize;
            let (mut sum, mut weight) = (0f64, 0f64);
            for i in from..=to {
                let t = (i as f64 - self.at) / slow;
                let x = t * std::f64::consts::PI * 0.95;
                let sinc = if x.abs() < 1e-9 { 1.0 } else { x.sin() / x };
                let win = 0.5 + 0.5 * (std::f64::consts::PI * t / 4.0).cos();
                sum += self.held[i] as f64 * sinc * win;
                weight += sinc * win;
            }
            out.push((sum / weight) as f32);
            self.at += self.step;
        }
        let drop = ((self.at - reach).floor().max(0.0) as usize).min(self.held.len());
        self.held.drain(..drop);
        self.at -= drop as f64;
        out
    }
}

/// Reads a WAV file (8, 16, 24 or 32 bits, or floating point) → one channel and its rate.
pub fn read_wav(d: &[u8]) -> Result<(Vec<f32>, u32), String> {
    if d.len() < 12 || &d[..4] != b"RIFF" || &d[8..12] != b"WAVE" {
        return Err("not a WAV file".into());
    }
    let u16_at = |i: usize| u16::from_le_bytes([d[i], d[i + 1]]);
    let u32_at = |i: usize| u32::from_le_bytes([d[i], d[i + 1], d[i + 2], d[i + 3]]);
    let (mut at, mut form) = (12, None);
    while at + 8 <= d.len() {
        let (id, size) = (&d[at..at + 4], u32_at(at + 4) as usize);
        let body = at + 8;
        let end = body.saturating_add(size).min(d.len());
        if id == b"fmt " && end - body >= 16 {
            let mut kind = u16_at(body);
            if kind == 0xFFFE && end - body >= 26 {
                kind = u16_at(body + 24);
            }
            form = Some((kind, u16_at(body + 2).max(1) as usize, u32_at(body + 4), u16_at(body + 14) as usize));
        }
        if id == b"data" {
            let (kind, channels, rate, bits) = form.ok_or("the WAV file has no format")?;
            let one = |b: &[u8]| -> f32 {
                match (kind, bits) {
                    (1, 8) => (b[0] as f32 - 128.0) / 128.0,
                    (1, 16) => i16::from_le_bytes([b[0], b[1]]) as f32 / 32_768.0,
                    (1, 24) => i32::from_le_bytes([0, b[0], b[1], b[2]]) as f32 / 2_147_483_648.0,
                    (1, 32) => i32::from_le_bytes([b[0], b[1], b[2], b[3]]) as f32 / 2_147_483_648.0,
                    _ => f32::from_le_bytes([b[0], b[1], b[2], b[3]]),
                }
            };
            if !matches!((kind, bits), (1, 8 | 16 | 24 | 32) | (3, 32)) || rate == 0 {
                return Err("the WAV file is compressed in a way that is not supported".into());
            }
            let size = bits / 8;
            let sound = d[body..end].chunks_exact(size * channels).map(|f| f.chunks_exact(size).map(one).sum::<f32>() / channels as f32).collect();
            return Ok((sound, rate));
        }
        at = body + size + (size & 1);
    }
    Err("the WAV file has no sound".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(seconds: f32, loud: f32) -> Vec<f32> {
        (0..(seconds * RATE as f32) as usize).map(|i| loud * (i as f32 * 0.2).sin()).collect()
    }

    #[test]
    fn phrases_end_at_pauses() {
        let mut c = Cutter::new(700);
        let mut out = Vec::new();
        let noise = |s: f32| -> Vec<f32> { (0..(s * RATE as f32) as usize).map(|i| ((i * 7919) % 101) as f32 / 101.0 * 0.002).collect() };
        for part in [noise(1.0), tone(1.5, 0.3), noise(0.3), tone(0.8, 0.2), noise(1.0), tone(0.02, 0.5), noise(1.0), tone(2.0, 0.1), noise(1.0)] {
            for piece in part.chunks(777) {
                c.push(piece, &mut out);
            }
        }
        let len: Vec<f32> = out.iter().map(|p| p.len() as f32 / RATE as f32).collect();
        assert_eq!(out.len(), 2, "{len:?}");
        // Lead, speech with its short gap, and the pause that ended it.
        assert!((3.4..3.8).contains(&len[0]), "{len:?}");
        assert!((2.8..3.2).contains(&len[1]), "{len:?}");
    }

    #[test]
    fn endless_speech_is_cut() {
        let mut c = Cutter::new(700);
        let mut out = Vec::new();
        c.push(&vec![0.0; RATE], &mut out);
        c.push(&tone(60.0, 0.3), &mut out);
        c.finish(&mut out);
        assert!(out.len() >= 3, "{}", out.len());
        assert!(out.iter().all(|p| p.len() <= RATE * 30));
        let all: usize = out.iter().map(|p| p.len()).sum();
        assert!(all >= RATE * 60, "nothing is lost: {all}");
    }

    #[test]
    fn resampling_keeps_a_tone_and_drops_what_is_too_high() {
        for rate in [48_000u32, 44_100, 8_000] {
            let sound: Vec<f32> = (0..rate as usize * 2).map(|i| (i as f32 * 2.0 * std::f32::consts::PI * 440.0 / rate as f32).sin()).collect();
            let mut r = Resampler::new(rate);
            let out: Vec<f32> = sound.chunks(1001).flat_map(|c| r.run(c)).collect();
            assert!((out.len() as i32 - 2 * RATE as i32).abs() < 40, "{rate}: {}", out.len());
            let crossings = out.windows(2).filter(|w| w[0] <= 0.0 && w[1] > 0.0).count();
            assert!((crossings as i32 - 880).abs() <= 3, "{rate}: {crossings}");
            let power = out[1000..].iter().map(|v| v * v).sum::<f32>() / (out.len() - 1000) as f32;
            assert!((power - 0.5).abs() < 0.03, "{rate}: {power}");
        }
        let high: Vec<f32> = (0..96_000).map(|i| (i as f32 * 2.0 * std::f32::consts::PI * 15_000.0 / 48_000.0).sin()).collect();
        let out = Resampler::new(48_000).run(&high);
        let power = out[100..].iter().map(|v| v * v).sum::<f32>() / out.len() as f32;
        assert!(power < 0.005, "{power}");
    }

    #[test]
    fn wav_files() {
        let mut d = b"RIFF\0\0\0\0WAVEfmt ".to_vec();
        d.extend(16u32.to_le_bytes());
        d.extend([1, 0, 2, 0]);
        d.extend(22_050u32.to_le_bytes());
        d.extend(88_200u32.to_le_bytes());
        d.extend([4, 0, 16, 0]);
        d.extend(b"data");
        d.extend(8u32.to_le_bytes());
        for v in [16_384i16, 0, -16_384, -16_384] {
            d.extend(v.to_le_bytes());
        }
        assert_eq!(read_wav(&d).unwrap(), (vec![0.25, -0.5], 22_050));
        assert!(read_wav(b"MP3").is_err());
    }
}
