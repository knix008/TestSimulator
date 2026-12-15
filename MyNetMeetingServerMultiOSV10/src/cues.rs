//! A recording's captions and chapters as files other programs read: SubRip (.srt), WebVTT (.vtt) and
//! a chapter list (.chapters.vtt, .chapters.txt). What was said and when is kept beside the recording
//! as `<name>.cues.json`; the files are made from it when they are asked for.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Cues {
    /// When the recording began and ended (ms).
    pub start: u64,
    pub end: u64,
    /// (when it was said — the end of the sentence, ms; who; what)
    pub lines: Vec<(u64, String, String)>,
    /// (when, title)
    pub chapters: Vec<(u64, String)>,
}

/// One caption on the screen: from, to (ms from the beginning), who, what.
#[derive(Debug, PartialEq)]
pub struct Cue {
    pub from: u64,
    pub to: u64,
    pub name: String,
    pub text: String,
}

/// 01:02:03,456 (SubRip) or 01:02:03.456 (WebVTT).
fn stamp(ms: u64, dot: char) -> String {
    format!("{:02}:{:02}:{:02}{dot}{:03}", ms / 3_600_000, ms / 60_000 % 60, ms / 1000 % 60, ms % 1000)
}

pub fn path_of(dir: &Path, file: &str) -> PathBuf {
    let stem = file.rsplit_once('.').map(|(a, _)| a).unwrap_or(file);
    dir.join(format!("{stem}.cues.json"))
}

impl Cues {
    /// The captions within the recording. A final caption arrives as its sentence ends: it is shown
    /// from when speaking it must have begun, after the caption before it.
    pub fn cues(&self) -> Vec<Cue> {
        let mut out: Vec<Cue> = Vec::new();
        for (at, name, text) in &self.lines {
            if *at < self.start || (self.end > 0 && *at > self.end + 5000) {
                continue;
            }
            let end = at - self.start;
            let long = (text.chars().count() as u64 * 70).clamp(1200, 7000);
            let floor = out.last().map(|c| c.to).unwrap_or(0);
            let from = end.saturating_sub(long).max(floor.min(end.saturating_sub(400)));
            out.push(Cue { from, to: end.max(from + 400), name: name.clone(), text: text.replace('\n', " ") });
        }
        out
    }

    /// The chapters within the recording: the first begins at its start.
    pub fn marks(&self) -> Vec<(u64, u64, String)> {
        let last = self.end.saturating_sub(self.start);
        let mut at: Vec<(u64, String)> = Vec::new();
        for (t, title) in &self.chapters {
            if self.end > 0 && *t > self.end {
                continue;
            }
            let t = t.saturating_sub(self.start);
            match at.last_mut() {
                // What happened before the recording (or at the same moment): the latest of them stands.
                Some(l) if l.0 == t => l.1.clone_from(title),
                _ => at.push((t, title.clone())),
            }
        }
        if at.first().is_none_or(|f| f.0 > 0) {
            at.insert(0, (0, "Start · 시작".into()));
        }
        let ends: Vec<u64> = at.iter().skip(1).map(|x| x.0).chain([last]).collect();
        at.into_iter().zip(ends).map(|((t, title), e)| (t, e.max(t + 1), title)).collect()
    }

    pub fn srt(&self) -> String {
        self.cues().iter().enumerate().map(|(i, c)| format!("{}\r\n{} --> {}\r\n{}: {}\r\n\r\n", i + 1, stamp(c.from, ','), stamp(c.to, ','), c.name, c.text)).collect()
    }

    pub fn vtt(&self) -> String {
        let esc = |s: &str| s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
        let mut out = String::from("WEBVTT\n\n");
        for c in self.cues() {
            out.push_str(&format!("{} --> {}\n<v {}>{}\n\n", stamp(c.from, '.'), stamp(c.to, '.'), esc(&c.name), esc(&c.text)));
        }
        out
    }

    pub fn chapters_vtt(&self) -> String {
        let mut out = String::from("WEBVTT\n\n");
        for (i, (a, b, title)) in self.marks().into_iter().enumerate() {
            out.push_str(&format!("{}\n{} --> {}\n{}\n\n", i + 1, stamp(a, '.'), stamp(b, '.'), title.replace(['\n', '<'], " ")));
        }
        out
    }

    /// "0:00 title" lines, as video sites take them.
    pub fn chapters_txt(&self) -> String {
        self.marks().into_iter().map(|(a, _, title)| format!("{}:{:02}:{:02} {}\n", a / 3_600_000, a / 60_000 % 60, a / 1000 % 60, title.replace('\n', " "))).collect()
    }

    /// The file of an ending of the download link (srt, vtt, chapters.vtt, chapters.txt).
    pub fn file(&self, kind: &str) -> Option<String> {
        Some(match kind {
            "srt" => self.srt(),
            "vtt" => self.vtt(),
            "chapters.vtt" => self.chapters_vtt(),
            "chapters.txt" => self.chapters_txt(),
            _ => return None,
        })
    }

    pub fn load(path: &Path) -> Option<Cues> {
        std::fs::read_to_string(path).ok().and_then(|t| serde_json::from_str(&t).ok())
    }

    pub fn save(&self, path: &Path) {
        let _ = std::fs::write(path, serde_json::to_string(self).unwrap_or_default());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cues() -> Cues {
        Cues {
            start: 100_000,
            end: 4_000_000,
            lines: vec![(90_000, "Kim".into(), "before".into()), (105_000, "Kim".into(), "Hello everyone <all>".into()), (106_000, "Lee".into(), "Hi".into()), (3_800_500, "Kim".into(), "Bye".into()), (9_000_000, "Kim".into(), "after".into())],
            chapters: vec![(50_000, "Early".into()), (160_000, "Budget".into()), (5_000_000, "Late".into())],
        }
    }

    #[test]
    fn captions_follow_each_other() {
        let c = cues().cues();
        assert_eq!(c.len(), 3, "only what was said during the recording");
        assert_eq!((c[0].from, c[0].to), (3600, 5000));
        assert_eq!((c[1].from, c[1].to), (5000, 6000), "not before the one before has ended");
        let srt = cues().srt();
        assert!(srt.starts_with("1\r\n00:00:03,600 --> 00:00:05,000\r\nKim: Hello everyone <all>\r\n\r\n2\r\n"), "{srt}");
        assert!(srt.contains("01:01:39,300 --> 01:01:40,500"), "{srt}");
        assert!(cues().vtt().contains("<v Kim>Hello everyone &lt;all&gt;"));
    }

    #[test]
    fn chapters_cover_the_recording() {
        assert_eq!(cues().marks(), vec![(0, 60_000, "Early".into()), (60_000, 3_900_000, "Budget".into())]);
        assert_eq!(cues().chapters_txt(), "0:00:00 Early\n0:01:00 Budget\n");
        let none = Cues { start: 1, end: 5001, ..Cues::default() };
        assert_eq!(none.marks().len(), 1);
        assert!(none.file("srt").unwrap().is_empty() && none.file("exe").is_none());
    }
}
