//! Binary workbooks (.xlsb): the package of .xlsx with records instead of XML in the parts for sheets, looks,
//! texts, tables and names. Reading and writing go by way of the .xlsx reader and writer, so a book has the same
//! features in both, and only the form of the parts is made here.

mod formula;
mod names;
mod pivot;
#[cfg(test)]
mod pivot_tests;
mod read;
mod records;
mod write;
#[cfg(test)]
mod tests;

pub use read::{read, to_package};

/// Whether a part belongs to the book itself (macros are put in later).
fn counts(part: &str) -> bool {
    part.starts_with("xl/") && !part.ends_with(".rels") && !part.ends_with('/') && !part.starts_with("xl/vba")
}

/// The binary workbook of a finished .xlsx package.
pub fn from_xlsx(bytes: &[u8]) -> Result<Vec<u8>, String> {
    write::from_package(bytes)
}

pub fn write(wb: &crate::Workbook) -> Result<Vec<u8>, String> {
    from_xlsx(&crate::io::xlsx::write(wb)?)
}
