//! Replace in files (the right panel's Find in files) and running outside programs (Tools › Run).
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

/// The byte ranges of `needle` in `text`: the same rules as the search (case, whole word); never across lines.
pub fn find_matches(text: &str, needle: &str, case_sensitive: bool, whole_word: bool) -> Vec<(usize, usize)> {
    let mut out = Vec::new();
    if needle.is_empty() {
        return out;
    }
    let needle_chars: Vec<char> = needle.chars().collect();
    let same = |a: char, b: char| if case_sensitive { a == b } else { a == b || a.to_lowercase().eq(b.to_lowercase()) };
    let is_word = |c: char| c.is_alphanumeric() || c == '_';
    let indices: Vec<(usize, char)> = text.char_indices().collect();
    let mut i = 0;
    while i < indices.len() {
        let mut k = 0;
        while k < needle_chars.len() && i + k < indices.len() && same(indices[i + k].1, needle_chars[k]) {
            k += 1;
        }
        if k == needle_chars.len() {
            let start = indices[i].0;
            let end = indices.get(i + k).map_or(text.len(), |(at, _)| *at);
            let word_ok = !whole_word || {
                let before = if i > 0 { Some(indices[i - 1].1) } else { None };
                let after = indices.get(i + k).map(|(_, c)| *c);
                !before.is_some_and(is_word) && !after.is_some_and(is_word)
            };
            if word_ok {
                out.push((start, end));
                i += k;
                continue;
            }
        }
        i += 1;
    }
    out
}

/// `text` with every match replaced; the number replaced.
pub fn replace_all(text: &str, needle: &str, replacement: &str, case_sensitive: bool, whole_word: bool) -> (String, usize) {
    let matches = find_matches(text, needle, case_sensitive, whole_word);
    if matches.is_empty() {
        return (text.to_string(), 0);
    }
    let mut out = String::with_capacity(text.len());
    let mut last = 0;
    for (start, end) in &matches {
        out.push_str(&text[last..*start]);
        out.push_str(replacement);
        last = *end;
    }
    out.push_str(&text[last..]);
    (out, matches.len())
}

#[derive(Serialize, Default, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ReplaceResult {
    pub files: usize,
    pub replacements: usize,
    pub errors: Vec<String>,
}

/// Replaces in each file, keeping its encoding (UTF-8, BOM, UTF-16, EUC-KR) and line endings.
pub fn replace_in_files(paths: &[PathBuf], needle: &str, replacement: &str, case_sensitive: bool, whole_word: bool) -> ReplaceResult {
    let mut result = ReplaceResult::default();
    for path in paths {
        if std::fs::metadata(path).is_ok_and(|m| m.len() > crate::large::WHOLE_FILE) {
            match crate::large::replace_in_file(path, needle, replacement, case_sensitive, whole_word) {
                Ok(0) => {}
                Ok(count) => {
                    result.files += 1;
                    result.replacements += count;
                }
                Err(error) => result.errors.push(format!("{}: {error}", path.display())),
            }
            continue;
        }
        let bytes = match std::fs::read(path) {
            Ok(bytes) => bytes,
            Err(error) => {
                result.errors.push(format!("{}: {error}", path.display()));
                continue;
            }
        };
        let (text, encoding) = crate::files::decode(&bytes);
        let (replaced, count) = replace_all(&text, needle, replacement, case_sensitive, whole_word);
        if count == 0 {
            continue;
        }
        match crate::files::write_text(path, &replaced, encoding) {
            Ok(_) => {
                result.files += 1;
                result.replacements += count;
            }
            Err(error) => result.errors.push(format!("{}: {error}", path.display())),
        }
    }
    result
}

#[derive(Serialize, Default, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RunResult {
    /// None: started and left running (not captured).
    pub code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
}

fn shell(command: &str) -> Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let mut c = Command::new("cmd");
        // raw_arg: the command line goes to cmd exactly as typed (quotes included).
        c.arg("/C").raw_arg(command);
        c
    }
    #[cfg(not(windows))]
    {
        let mut c = Command::new("sh");
        c.arg("-c").arg(command);
        c
    }
}

/// Runs a command line through the system shell in `cwd`. capture: wait (at most `timeout_secs`) and
/// return its output; otherwise start it and return at once (a program with its own window).
pub fn run_command(command: &str, cwd: Option<&Path>, capture: bool, timeout_secs: u64) -> Result<RunResult, String> {
    if command.trim().is_empty() {
        return Err("empty command".into());
    }
    let mut c = shell(command);
    if let Some(dir) = cwd.filter(|d| d.is_dir()) {
        c.current_dir(dir);
    }
    if !capture {
        c.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
        c.spawn().map_err(|e| e.to_string())?;
        return Ok(RunResult::default());
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW: no console flashes up
    }
    let mut child = c.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e| e.to_string())?;
    let mut out = child.stdout.take();
    let mut err = child.stderr.take();
    let reader_out = std::thread::spawn(move || read_all(out.as_mut()));
    let reader_err = std::thread::spawn(move || read_all(err.as_mut()));
    let started = std::time::Instant::now();
    let code = loop {
        match child.try_wait().map_err(|e| e.to_string())? {
            Some(status) => break status.code(),
            None if started.elapsed().as_secs() >= timeout_secs => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("timeout ({timeout_secs} s)"));
            }
            None => std::thread::sleep(std::time::Duration::from_millis(30)),
        }
    };
    Ok(RunResult { code, stdout: reader_out.join().unwrap_or_default(), stderr: reader_err.join().unwrap_or_default() })
}

fn read_all<R: std::io::Read>(reader: Option<&mut R>) -> String {
    let mut bytes = Vec::new();
    if let Some(r) = reader {
        let _ = r.read_to_end(&mut bytes);
    }
    let (text, _) = crate::files::decode(&bytes);
    // At most 1 MB of output in the log.
    text.chars().take(1_000_000).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_follow_case_and_whole_word() {
        assert_eq!(find_matches("Foo foo food", "foo", false, false).len(), 3);
        assert_eq!(find_matches("Foo foo food", "foo", true, false), vec![(4, 7), (8, 11)]);
        assert_eq!(find_matches("Foo foo food", "foo", false, true), vec![(0, 3), (4, 7)]);
        assert_eq!(find_matches("한글 한글자", "한글", false, true), vec![(0, 6)]);
        assert!(find_matches("abc", "", false, false).is_empty());
    }

    #[test]
    fn replace_keeps_the_rest() {
        assert_eq!(replace_all("a-b-a\r\na", "a", "xy", true, false), ("xy-b-xy\r\nxy".to_string(), 3));
        assert_eq!(replace_all("ÄBC äbc", "äbc", "z", false, false), ("z z".to_string(), 2));
        assert_eq!(replace_all("none", "x", "y", false, false).1, 0);
    }

    #[test]
    fn replace_in_files_keeps_encoding() {
        let dir = tempfile::tempdir().unwrap();
        let bom = dir.path().join("bom.txt");
        std::fs::write(&bom, [&[0xEF, 0xBB, 0xBF][..], "cat\r\ncat dog".as_bytes()].concat()).unwrap();
        let euc = dir.path().join("euc.txt");
        let (bytes, _, _) = encoding_rs::EUC_KR.encode("고양이 cat");
        std::fs::write(&euc, &bytes).unwrap();
        let untouched = dir.path().join("none.txt");
        std::fs::write(&untouched, "dog").unwrap();
        let result = replace_in_files(&[bom.clone(), euc.clone(), untouched], "cat", "tiger", false, true);
        assert_eq!((result.files, result.replacements), (2, 3));
        assert_eq!(std::fs::read(&bom).unwrap(), [&[0xEF, 0xBB, 0xBF][..], "tiger\r\ntiger dog".as_bytes()].concat());
        let (text, encoding) = crate::files::decode(&std::fs::read(&euc).unwrap());
        assert_eq!((text.as_str(), encoding), ("고양이 tiger", "euc-kr"));
    }

    #[test]
    fn run_captures_output_and_exit_code() {
        let ok = run_command("echo hello", None, true, 20).unwrap();
        assert_eq!(ok.code, Some(0));
        assert!(ok.stdout.contains("hello"));
        let bad = run_command("exit 3", None, true, 20).unwrap();
        assert_eq!(bad.code, Some(3));
        assert!(run_command("  ", None, true, 5).is_err());
    }
}
