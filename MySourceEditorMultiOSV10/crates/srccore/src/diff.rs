//! Compare (UltraEdit "UltraCompare lite"): line differences of two texts, optionally ignoring case, white space or
//! blank lines, as hunks with their line ranges, plus a unified diff and the counts.
use serde_json::{json, Value};
use similar::{ChangeTag, DiffTag, TextDiff};

fn normalise(line: &str, ignore_case: bool, ignore_space: bool) -> String {
    let s = if ignore_space { line.split_whitespace().collect::<Vec<_>>().join(" ") } else { line.trim_end_matches(['\r', '\n']).to_string() };
    if ignore_case { s.to_lowercase() } else { s }
}

pub fn diff(a: &str, b: &str, ignore_case: bool, ignore_space: bool, context: usize) -> Value {
    let la: Vec<&str> = a.split_inclusive('\n').collect();
    let lb: Vec<&str> = b.split_inclusive('\n').collect();
    let na: Vec<String> = la.iter().map(|l| normalise(l, ignore_case, ignore_space)).collect();
    let nb: Vec<String> = lb.iter().map(|l| normalise(l, ignore_case, ignore_space)).collect();
    let ra: Vec<&str> = na.iter().map(String::as_str).collect();
    let rb: Vec<&str> = nb.iter().map(String::as_str).collect();
    let d = similar::capture_diff_slices(similar::Algorithm::Myers, &ra, &rb);
    let mut hunks = Vec::new();
    let (mut added, mut removed, mut changed) = (0, 0, 0);
    for op in &d {
        let (tag, ar, br) = op.as_tag_tuple();
        if tag == DiffTag::Equal {
            continue;
        }
        match tag {
            DiffTag::Insert => added += br.len(),
            DiffTag::Delete => removed += ar.len(),
            _ => changed += ar.len().max(br.len()),
        }
        hunks.push(json!({
            "kind": match tag { DiffTag::Insert => "insert", DiffTag::Delete => "delete", _ => "change" },
            "aFrom": ar.start + 1, "aTo": ar.end, "bFrom": br.start + 1, "bTo": br.end,
        }));
    }
    let unified = {
        let td = TextDiff::configure().algorithm(similar::Algorithm::Myers).diff_lines(a, b);
        let mut s = String::new();
        for group in td.grouped_ops(context) {
            let first = &group[0];
            let last = &group[group.len() - 1];
            let (a0, b0) = (first.old_range().start, first.new_range().start);
            let (a1, b1) = (last.old_range().end, last.new_range().end);
            s.push_str(&format!("@@ -{},{} +{},{} @@\n", a0 + 1, a1 - a0, b0 + 1, b1 - b0));
            for op in &group {
                for change in td.iter_changes(op) {
                    let sign = match change.tag() { ChangeTag::Delete => '-', ChangeTag::Insert => '+', ChangeTag::Equal => ' ' };
                    s.push(sign);
                    s.push_str(change.value().trim_end_matches(['\r', '\n']));
                    s.push('\n');
                }
            }
        }
        s
    };
    json!({ "equal": hunks.is_empty(), "hunks": hunks, "added": added, "removed": removed, "changed": changed, "linesA": la.len(), "linesB": lb.len(), "unified": unified })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hunks_and_options() {
        let r = diff("a\nb\nc\n", "a\nB\nc\nd\n", false, false, 3);
        assert_eq!(r["hunks"].as_array().unwrap().len(), 2);
        assert_eq!(r["added"], 1);
        assert!(r["unified"].as_str().unwrap().contains("+B"));
        let r = diff("a  b\nX\n", "a b\nx\n", true, true, 3);
        assert_eq!(r["equal"], true);
    }
}
