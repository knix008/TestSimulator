//! Files put on a slide: office files as they are, any other file in a package object.

/// The content type and the kind of relationship of a file that goes in as it is.
pub fn office_part(name: &str) -> Option<(&'static str, &'static str)> {
    Some(match name.rsplit('.').next().unwrap_or("").to_ascii_lowercase().as_str() {
        "xlsx" => ("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Excel.Sheet.12"),
        "docx" => ("application/vnd.openxmlformats-officedocument.wordprocessingml.document", "Word.Document.12"),
        "pptx" => ("application/vnd.openxmlformats-officedocument.presentationml.presentation", "PowerPoint.Show.12"),
        _ => return None,
    })
}

pub use docscore::embedded::{unwrap, wrap};
