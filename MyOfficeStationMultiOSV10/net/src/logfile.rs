//! Logs as files beside the program's own store: one a day, a next one when it is full, the oldest
//! go. Plain CSV in UTF-8, so that every spreadsheet and log collector reads them.
use std::io::Write;
use std::path::{Path, PathBuf};

pub struct Files<'a> {
    pub folder: &'a Path,
    /// "events": the files are events-20261231-001.csv and so on.
    pub stem: &'a str,
    /// The first line of each file.
    pub head: &'a str,
    /// Bytes of one file; a line is never cut.
    pub largest: u64,
    /// How many files stay; 0: all.
    pub keep: usize,
}

/// A cell for a spreadsheet: what looks like a formula must not become one.
pub fn cell(v: &str) -> String {
    let v = if v.starts_with(['=', '+', '-', '@', '\t', '\r']) { format!("'{v}") } else { v.to_string() };
    if v.contains([',', '"', '\n', '\r']) { format!("\"{}\"", v.replace('"', "\"\"")) } else { v }
}
pub fn line(cells: &[&str]) -> String { cells.iter().map(|c| cell(c)).collect::<Vec<_>>().join(",") + "\r\n" }

impl Files<'_> {
    /// Only files that this made: nothing else in the folder is ever touched.
    fn number(&self, name: &str) -> Option<(u32, u32)> {
        let (day, n) = name.strip_prefix(self.stem)?.strip_prefix('-')?.strip_suffix(".csv")?.split_once('-')?;
        (day.len() == 8 && n.len() >= 3 && day.bytes().chain(n.bytes()).all(|b| b.is_ascii_digit())).then(|| Some((day.parse().ok()?, n.parse().ok()?)))?
    }
    /// The oldest first.
    pub fn list(&self) -> Vec<(PathBuf, u64)> {
        let mut all: Vec<_> = std::fs::read_dir(self.folder).into_iter().flatten().flatten().filter_map(|f| Some((self.number(f.file_name().to_str()?)?, f.path(), f.metadata().ok()?.len()))).collect();
        all.sort();
        all.into_iter().map(|(_, p, n)| (p, n)).collect()
    }
    /// `day`: "20261231".
    pub fn append(&self, day: &str, lines: &[String]) -> std::io::Result<()> {
        if lines.is_empty() { return Ok(()) }
        std::fs::create_dir_all(self.folder)?;
        let today = day.parse().unwrap_or(0);
        let last = self.list().iter().filter_map(|(p, size)| Some((self.number(p.file_name()?.to_str()?)?, *size))).filter(|((d, _), _)| *d == today).last();
        let (mut n, mut size) = last.map_or((1, 0), |((_, n), s)| (n, s));
        let mut it = lines.iter().peekable();
        while it.peek().is_some() {
            let mut text = if size == 0 { format!("\u{feff}{}\r\n", self.head) } else { String::new() };
            let mut some = size > 0;
            // At least one line a file, however small the files are to be.
            while let Some(l) = it.next_if(|l| !some || size + (text.len() + l.len()) as u64 <= self.largest) { text += l; some = true; if size > 0 && size + text.len() as u64 > self.largest { break } }
            if some && !text.is_empty() {
                let mut f = std::fs::OpenOptions::new().create(true).append(true).open(self.folder.join(format!("{}-{day}-{n:03}.csv", self.stem)))?;
                f.write_all(text.as_bytes())?;
                f.sync_data()?;
            }
            if it.peek().is_some() { n += 1; size = 0 }
        }
        if self.keep > 0 {
            let all = self.list();
            for (p, _) in all.iter().take(all.len().saturating_sub(self.keep)) { std::fs::remove_file(p)? }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn files_fill_and_the_oldest_go() {
        let d = tempfile::tempdir().unwrap();
        std::fs::write(d.path().join("events-notes.csv"), "mine").unwrap();
        let f = Files { folder: d.path(), stem: "events", head: "a,b", largest: 60, keep: 3 };
        let lines: Vec<String> = (0..10).map(|i| line(&[&format!("number {i}"), "=x,1"])).collect();
        f.append("20261230", &lines[..1]).unwrap();
        f.append("20261230", &lines[1..2]).unwrap();
        assert_eq!(f.list().len(), 1, "it goes on in the same file");
        f.append("20261231", &lines).unwrap();
        let all = f.list();
        assert_eq!(all.len(), 3);
        assert!(all.iter().all(|(p, n)| *n <= 60 && std::fs::read_to_string(p).unwrap().starts_with("\u{feff}a,b\r\n")));
        assert!(std::fs::read_to_string(&all[2].0).unwrap().contains("number 9,\"'=x,1\""));
        assert!(d.path().join("events-notes.csv").exists());
        // With room for everything nothing is lost.
        let f = Files { stem: "all", largest: 100, keep: 0, ..f };
        for l in lines.chunks(3) { f.append("20261231", l).unwrap() }
        let text: String = f.list().iter().map(|(p, _)| std::fs::read_to_string(p).unwrap()).collect();
        assert!((0..10).all(|i| text.matches(&format!("number {i},")).count() == 1));
    }
}
