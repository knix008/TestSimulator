//! The numbers macros give file formats, and the endings of the files.

const SHEET: &[(i64, &str)] = &[(51, "xlsx"), (52, "xlsm"), (50, "xlsb"), (56, "xls"), (-4143, "xls"), (43, "xls"), (39, "xls"), (53, "xltm"), (54, "xltx"), (6, "csv"), (62, "csv"), (22, "csv"), (23, "csv"), (24, "csv"), (60, "ods"), (44, "html"), (45, "html"), (57, "pdf"), (-4158, "txt"), (20, "txt"), (42, "txt")];
const WORD: &[(i64, &str)] = &[(16, "docx"), (12, "docx"), (13, "docm"), (14, "dotx"), (15, "dotm"), (0, "doc"), (1, "dot"), (2, "txt"), (3, "txt"), (4, "txt"), (5, "txt"), (7, "txt"), (6, "rtf"), (8, "html"), (9, "html"), (10, "html"), (17, "pdf"), (23, "odt")];
const SLIDE: &[(i64, &str)] = &[(24, "pptx"), (25, "pptm"), (26, "potx"), (27, "potm"), (28, "ppsx"), (29, "ppsm"), (1, "ppt"), (5, "pot"), (7, "pps"), (32, "pdf"), (35, "odp")];

/// What the document is: 's' a workbook, 'w' a text document, 'p' a presentation.
fn list(of: char) -> &'static [(i64, &'static str)] {
    match of {
        's' => SHEET,
        'w' => WORD,
        _ => SLIDE,
    }
}
/// The ending that goes with a number; None: the document stays what it is.
pub fn ending(of: char, n: Option<i64>) -> Option<&'static str> {
    let n = n?;
    list(of).iter().find(|x| x.0 == n).map(|x| x.1)
}
/// The number of a file by its name; a document with macros that was never saved has the first one that keeps them.
pub fn number(of: char, name: &str) -> i64 {
    let ext = name.rsplit_once('.').map_or(String::new(), |x| x.1.to_lowercase());
    let l = list(of);
    l.iter().find(|x| x.1 == ext).map_or(match of { 's' => 52, 'w' => 13, _ => 25 }, |x| x.0)
}
