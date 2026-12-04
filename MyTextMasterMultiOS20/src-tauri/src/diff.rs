//! The line diff of Tools › Compare, in the app process. The page's own Myers diff (src/domain/diff.js,
//! still used by the web build) keeps a copy of its whole frontier for every edit step: two long files
//! with many differences took hundreds of MB. `similar`'s Myers works in linear space, and a deadline
//! keeps a pathological pair from running for ever (it then settles for a correct, not minimal, diff).

use similar::{capture_diff_slices_deadline, Algorithm, DiffTag};
use std::time::{Duration, Instant};

/// Op codes of the flat result: [op, leftIndex, rightIndex, op, …].
pub const SAME: u32 = 0;
pub const DELETED: u32 = 1;
pub const ADDED: u32 = 2;

/// The lines of a text as the page splits them: \r\n and \r count as \n, no empty last line.
pub fn split_lines(text: &str) -> Vec<&str> {
    let mut lines: Vec<&str> = text.split('\n').map(|line| line.strip_suffix('\r').unwrap_or(line)).collect();
    if lines.len() > 1 && lines.last() == Some(&"") {
        lines.pop();
    }
    lines
}

fn key(line: &str, ignore_case: bool, ignore_space: bool) -> String {
    let line: String = if ignore_space { line.chars().filter(|c| !c.is_whitespace()).collect() } else { line.to_string() };
    if ignore_case { line.to_lowercase() } else { line }
}

/// The edit script between the lines of two texts, flat: [op, i, j]* in order (op SAME, DELETED, ADDED).
pub fn diff_lines(left: &str, right: &str, ignore_case: bool, ignore_space: bool) -> Vec<u32> {
    // A lone \r line ending (old Mac) is a line break too.
    let (left, right) = (left.replace("\r\n", "\n").replace('\r', "\n"), right.replace("\r\n", "\n").replace('\r', "\n"));
    let a: Vec<String> = split_lines(&left).into_iter().map(|l| key(l, ignore_case, ignore_space)).collect();
    let b: Vec<String> = split_lines(&right).into_iter().map(|l| key(l, ignore_case, ignore_space)).collect();
    let deadline = Some(Instant::now() + Duration::from_secs(5));
    let mut out = Vec::with_capacity((a.len().max(b.len())) * 3);
    for op in capture_diff_slices_deadline(Algorithm::Myers, &a, &b, deadline) {
        let (tag, old, new) = op.as_tag_tuple();
        match tag {
            DiffTag::Equal => {
                for (i, j) in old.zip(new) {
                    out.extend([SAME, i as u32, j as u32]);
                }
            }
            DiffTag::Delete | DiffTag::Insert | DiffTag::Replace => {
                for i in old.clone() {
                    out.extend([DELETED, i as u32, new.start as u32]);
                }
                for j in new {
                    out.extend([ADDED, old.end as u32, j as u32]);
                }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ops(flat: &[u32]) -> Vec<(u32, u32, u32)> {
        flat.chunks(3).map(|c| (c[0], c[1], c[2])).collect()
    }

    #[test]
    fn finds_changed_deleted_and_added_lines() {
        let d = ops(&diff_lines("one\ntwo\nthree\nfour\n", "one\nTWO!\nthree\nfive\nsix\n", false, false));
        assert_eq!(d.iter().filter(|o| o.0 == SAME).count(), 2);
        assert_eq!(d.iter().filter(|o| o.0 == DELETED).map(|o| o.1).collect::<Vec<_>>(), vec![1, 3]);
        assert_eq!(d.iter().filter(|o| o.0 == ADDED).map(|o| o.2).collect::<Vec<_>>(), vec![1, 3, 4]);
    }

    #[test]
    fn options_and_line_endings() {
        assert!(ops(&diff_lines("A b", "a  B", true, true)).iter().all(|o| o.0 == SAME));
        assert!(ops(&diff_lines("x\r\ny", "x\ny", false, false)).iter().all(|o| o.0 == SAME));
        assert!(ops(&diff_lines("x\ry\n", "x\ny", false, false)).iter().all(|o| o.0 == SAME));
    }

    #[test]
    fn every_line_of_both_sides_appears_once_in_order() {
        let left: String = (0..3000).map(|i| format!("line {}\n", if i % 7 == 0 { i * 3 } else { i })).collect();
        let right: String = (0..3200).map(|i| format!("line {}\n", if i % 11 == 0 { i * 5 } else { i })).collect();
        let d = ops(&diff_lines(&left, &right, false, false));
        let lefts: Vec<u32> = d.iter().filter(|o| o.0 != ADDED).map(|o| o.1).collect();
        let rights: Vec<u32> = d.iter().filter(|o| o.0 != DELETED).map(|o| o.2).collect();
        assert_eq!(lefts, (0..3000).collect::<Vec<_>>());
        assert_eq!(rights, (0..3200).collect::<Vec<_>>());
    }

    #[test]
    fn empty_sides() {
        assert_eq!(ops(&diff_lines("", "a\nb", false, false)).iter().filter(|o| o.0 == ADDED).count(), 2);
        assert_eq!(ops(&diff_lines("a\nb", "", false, false)).iter().filter(|o| o.0 == DELETED).count(), 2);
    }
}
