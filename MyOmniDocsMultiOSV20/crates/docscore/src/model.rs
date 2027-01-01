//! The document model every importer produces and every exporter reads.
//!
//! It is also the JSON the editor exchanges with the core (camelCase fields).
//! Lengths are points (1/72 inch) unless the name says otherwise; the page is in millimetres.
//! A document is a list of blocks; a block is a paragraph, a table, a page break,
//! a horizontal rule or a table of contents. Paragraph text is a list of inlines
//! (text runs with marks, pictures, breaks, tabs, footnote references, fields).

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Document {
    pub meta: Meta,
    pub page: PageSetup,
    pub blocks: Vec<Block>,
    /// Header and footer of every page (the first page may have its own).
    pub header: Vec<Block>,
    pub footer: Vec<Block>,
    pub first_header: Vec<Block>,
    pub first_footer: Vec<Block>,
    pub different_first: bool,
    /// Even pages have a header and footer of their own (header / footer are then the odd pages').
    pub even_header: Vec<Block>,
    pub even_footer: Vec<Block>,
    pub different_odd_even: bool,
    pub footnotes: Vec<Note>,
    pub endnotes: Vec<Note>,
    pub comments: Vec<Comment>,
    pub look: Look,
    /// Changes to the paragraph styles (Modify style): what differs from the built-in look.
    pub styles: Vec<StyleSpec>,
    /// The sources citations point at (citation.rs).
    pub sources: Vec<Source>,
    /// apa, mla, chicago or ieee (empty = apa).
    pub citation_style: String,
    /// A mail merge: its data and settings (None: not a merge document).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mail_merge: Option<MailMerge>,
    /// Restrict editing: what may be changed, and the password hash that lifts it.
    #[serde(skip_serializing_if = "Protection::is_off")]
    pub protection: Protection,
    /// The password the next save encrypts the file with (docx). Read from the page, never written.
    #[serde(skip_serializing)]
    pub password: String,
}

/// A mail merge's data source and settings (merge.rs).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct MailMerge {
    /// letters, envelopes, labels, directory.
    pub kind: String,
    /// Where the data came from (a file name; empty = typed in the app).
    pub source: String,
    /// The column names (the merge fields).
    pub fields: Vec<String>,
    /// The records: one value per field.
    pub records: Vec<Vec<String>>,
    /// Records left out by hand (0-based).
    pub excluded: Vec<usize>,
    /// Records kept only when every rule holds.
    pub filters: Vec<MergeFilter>,
    /// The record shown when previewing (0-based).
    pub current: usize,
    /// Labels: the sheet's id (merge::LABEL_SHEETS). Envelopes: the envelope's id (merge::ENVELOPES).
    pub layout: String,
    /// The order of the records: by these fields in turn.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub sort: Vec<MergeSort>,
    /// Which column stands for each of the address fields (merge::ADDRESS_FIELDS): [field, column].
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub matched: Vec<[String; 2]>,
}

/// One key of a mail merge's sort.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct MergeSort {
    pub field: String,
    #[serde(skip_serializing_if = "is_false")]
    pub descending: bool,
}

/// One rule of a mail merge's filter: field, operator (=, <>, <, >, <=, >=, contains, empty, notEmpty), value.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct MergeFilter {
    pub field: String,
    pub op: String,
    pub value: String,
    /// Joined to the rule before by Or (else And; And binds first).
    #[serde(skip_serializing_if = "is_false")]
    pub or: bool,
}

/// Restrict editing (a word processor's document protection).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Protection {
    /// "" (off), readOnly, comments, trackedChanges, forms.
    pub mode: String,
    /// The password's hash and salt (base64; SHA-512 with `spin` rounds, as docx keeps it). Empty: no password.
    pub hash: String,
    pub salt: String,
    pub spin: u32,
    /// Formatting limited to the styles of `styles` (their ids: p, h1 … or u-… of the document's own).
    #[serde(skip_serializing_if = "is_false")]
    pub formatting: bool,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub styles: Vec<String>,
}

impl Protection {
    pub fn is_off(&self) -> bool {
        self.mode.is_empty() && !self.formatting
    }
}

/// The parts anyone (or the people named) may still change in a protected document: an empty field
/// where each begins (`perm:<id>:<who>`, who: everyone or a name) and where it ends (`perme:<id>`).
pub fn editable_range(field: &str) -> Option<(&str, &str)> {
    let rest = field.strip_prefix("perm:")?;
    Some(rest.split_once(':').unwrap_or((rest, "everyone")))
}

/// A source for citations and the bibliography (a book, an article, a web page…).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Source {
    /// The name citations use ("Smi20"), unique in the document.
    pub tag: String,
    /// book, article, website, report, other.
    pub kind: String,
    /// Authors separated by ";", each "Last, First" or "First Last".
    pub author: String,
    pub title: String,
    pub year: String,
    pub publisher: String,
    pub city: String,
    /// The journal, magazine or web site the article or page is in.
    pub journal: String,
    pub volume: String,
    pub issue: String,
    pub pages: String,
    pub url: String,
}

/// A paragraph style as changed by the user. Empty / None fields keep the built-in look.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct StyleSpec {
    /// p (Normal), h1…h6, title, subtitle, quote, intense, code, caption, nospacing.
    pub id: String,
    pub font: String,
    /// Points (0 = the style's own).
    pub size: f32,
    /// #rrggbb.
    pub color: String,
    pub bold: Option<bool>,
    pub italic: Option<bool>,
    pub underline: Option<bool>,
    /// left, center, right, justify.
    pub align: String,
    pub space_before: Option<f32>,
    pub space_after: Option<f32>,
    pub line_height: Option<f32>,
    /// "em": line_height times the letter size ("": times the font's own line; linefit.rs).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub line_rule: String,
    /// A style of the user's own: its name (empty: a built-in one, changed), the style it builds on
    /// (an id, "p"), "para" or "char", and the style of the paragraph after it (empty: its own).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub name: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub base: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub kind: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub next: String,
    /// Indents (pt), and the background and border of its paragraphs.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub indent_left: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub indent_first: Option<f32>,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub shading: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub border: String,
}

impl StyleSpec {
    /// The styles that can be changed, with their DOCX style ids.
    pub const WORD_IDS: [(&'static str, &'static str); 14] = [
        ("p", "Normal"),
        ("h1", "Heading1"),
        ("h2", "Heading2"),
        ("h3", "Heading3"),
        ("h4", "Heading4"),
        ("h5", "Heading5"),
        ("h6", "Heading6"),
        ("title", "Title"),
        ("subtitle", "Subtitle"),
        ("quote", "Quote"),
        ("intense", "IntenseQuote"),
        ("code", "Code"),
        ("caption", "Caption"),
        ("nospacing", "NoSpacing"),
    ];

    /// A style of the user's own (its id: "u-…").
    pub fn is_own(&self) -> bool {
        self.id.starts_with("u-") && !self.name.is_empty()
    }

    /// The id a user's style of this name gets.
    pub fn own_id(name: &str) -> String {
        let id: String = name.trim().chars().map(|c| if c.is_alphanumeric() { c.to_lowercase().next().unwrap_or(c) } else { '-' }).collect();
        format!("u-{id}")
    }

    pub fn word_id(id: &str) -> Option<&'static str> {
        Self::WORD_IDS.iter().find(|(own, _)| *own == id).map(|(_, word)| *word)
    }

    pub fn is_empty(&self) -> bool {
        self.font.is_empty()
            && self.size <= 0.0
            && self.color.is_empty()
            && self.bold.is_none()
            && self.italic.is_none()
            && self.underline.is_none()
            && self.align.is_empty()
            && self.space_before.is_none()
            && self.space_after.is_none()
            && self.line_height.is_none()
            && self.name.is_empty()
            && self.indent_left.is_none()
            && self.indent_first.is_none()
            && self.shading.is_empty()
            && self.border.is_empty()
    }

    /// A style of the user's own with what the styles it builds on say (as far as the document keeps them).
    pub fn with_base(&self, styles: &[StyleSpec]) -> StyleSpec {
        let mut out = self.clone();
        let mut at = self.base.clone();
        for _ in 0..8 {
            if !self.is_own() || at.is_empty() || at == self.id {
                break;
            }
            let Some(b) = styles.iter().find(|s| s.id == at) else { break };
            for (own, base) in [(&mut out.font, &b.font), (&mut out.color, &b.color), (&mut out.align, &b.align), (&mut out.shading, &b.shading), (&mut out.border, &b.border)] {
                if own.is_empty() {
                    own.clone_from(base);
                }
            }
            if out.size <= 0.0 {
                out.size = b.size;
            }
            for (own, base) in [(&mut out.bold, b.bold), (&mut out.italic, b.italic), (&mut out.underline, b.underline)] {
                *own = own.or(base);
            }
            if out.line_height.is_none() {
                out.line_rule.clone_from(&b.line_rule);
            }
            for (own, base) in [(&mut out.space_before, b.space_before), (&mut out.space_after, b.space_after), (&mut out.line_height, b.line_height), (&mut out.indent_left, b.indent_left), (&mut out.indent_first, b.indent_first)] {
                *own = own.or(base);
            }
            at = b.base.clone();
        }
        out
    }

    /// The CSS selector of the style's paragraphs in a page (the editor's markup).
    pub fn selector(id: &str) -> String {
        match id {
            "p" => "p:not([class]), li".into(),
            "h1" | "h2" | "h3" | "h4" | "h5" | "h6" => id.into(),
            other if other.starts_with("u-") => format!(":is(p.{other}, [data-cs='{other}'])"),
            other => format!("p.{other}"),
        }
    }

    /// The CSS declarations of the changes.
    pub fn css(&self) -> String {
        let mut out = String::new();
        if !self.font.is_empty() {
            out.push_str(&format!("font-family: '{}', sans-serif; ", self.font.replace(['\'', '"', ';', '{', '}'], "")));
            // Its lines as the DOCX layout sets them in its font (util::word_line).
            out.push_str(&format!("--font-line: {}; ", crate::util::word_line(&self.font)));
        }
        if self.size > 0.0 {
            out.push_str(&format!("font-size: {}pt; ", self.size));
        }
        if !self.color.is_empty() && self.color.starts_with('#') && self.color[1..].chars().all(|c| c.is_ascii_hexdigit()) {
            out.push_str(&format!("color: {}; ", self.color));
        }
        if let Some(on) = self.bold {
            out.push_str(if on { "font-weight: bold; " } else { "font-weight: normal; " });
        }
        if let Some(on) = self.italic {
            out.push_str(if on { "font-style: italic; " } else { "font-style: normal; " });
        }
        if let Some(on) = self.underline {
            out.push_str(if on { "text-decoration: underline; " } else { "text-decoration: none; " });
        }
        if matches!(self.align.as_str(), "left" | "center" | "right" | "justify") {
            out.push_str(&format!("text-align: {}; ", self.align));
        }
        if let Some(v) = self.space_before {
            out.push_str(&format!("margin-top: {v}pt; "));
        }
        if let Some(v) = self.space_after {
            out.push_str(&format!("margin-bottom: {v}pt; "));
        }
        if let Some(v) = crate::linefit::css(&self.line_rule, self.line_height, 0.0) {
            out.push_str(&format!("--em: {v}; "));
        } else if let Some(v) = self.line_height {
            // Each block's line height is --lines × --line (export/html.rs).
            out.push_str(&format!("--lines: {v}; "));
        }
        if let Some(v) = self.indent_left {
            out.push_str(&format!("margin-left: {v}pt; "));
        }
        if let Some(v) = self.indent_first {
            out.push_str(&format!("text-indent: {v}pt; "));
        }
        if !crate::util::normalize_color(&self.shading).is_empty() {
            out.push_str(&format!("background-color: {}; ", crate::util::normalize_color(&self.shading)));
        }
        if let Some((w, style, color)) = crate::cellborders::parts(&self.border) {
            out.push_str(&format!("border: {w}pt {style} {color}; {}", if self.kind == "char" { "" } else { "padding: 2pt 4pt; " }));
        }
        out.trim_end().to_string()
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Meta {
    pub title: String,
    pub subject: String,
    pub author: String,
    pub keywords: String,
    pub description: String,
    pub created: String,
    pub modified: String,
    pub language: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub company: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub manager: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub category: String,
    /// Properties of the user's own: [name, value] each.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub custom: Vec<[String; 2]>,
    /// Document variables, which macros and `var:` fields read: [name, value] each.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub variables: Vec<[String; 2]>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PageSetup {
    /// Paper size in millimetres, as laid out (landscape = width > height).
    pub width: f32,
    pub height: f32,
    pub margin_top: f32,
    pub margin_bottom: f32,
    pub margin_left: f32,
    pub margin_right: f32,
    /// Distance of the header / footer from the paper edge (mm).
    pub header_distance: f32,
    pub footer_distance: f32,
    pub columns: u8,
    /// Gap between columns (mm).
    pub column_gap: f32,
    /// A line between the columns.
    #[serde(skip_serializing_if = "is_false")]
    pub column_line: bool,
    /// First page number.
    pub start_number: u32,
    /// The section starts on the same page, below the section before it (a continuous section
    /// break; the columns above it end even).
    #[serde(skip_serializing_if = "is_false")]
    pub continuous: bool,
    /// Vertical writing: lines from top to bottom, from the right to the left (the whole document).
    #[serde(skip_serializing_if = "is_false")]
    pub vertical: bool,
    /// Manuscript paper: one letter a box (None: plain paper). See pagestyle.rs.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub manuscript: Option<Manuscript>,
    /// Gutter, page numbers, borders, line numbers, columns of their own widths … (pagex.rs).
    #[serde(skip_serializing_if = "crate::pagex::PageX::is_empty")]
    pub x: crate::pagex::PageX,
}

/// Manuscript paper: the text area divided into `cols` boxes a line and `rows` lines.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Manuscript {
    pub cols: u32,
    pub rows: u32,
    /// The colour of the boxes (#rrggbb).
    pub color: String,
}

/// A content control (a form field to fill in): the runs that carry the same one are its contents.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Control {
    /// Unique in the document.
    pub id: String,
    /// text, rich, checkbox, dropdown, combo, date.
    pub kind: String,
    /// Its name for people and for data.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub title: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub tag: String,
    /// What it shows while nothing is filled in.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub prompt: String,
    /// Nothing is filled in yet: its text is the prompt.
    #[serde(skip_serializing_if = "is_false")]
    pub empty: bool,
    /// The choices of a drop-down or combo box.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub items: Vec<String>,
    #[serde(skip_serializing_if = "is_false")]
    pub checked: bool,
    /// A date's format (yyyy-MM-dd …).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub format: String,
    /// It cannot be deleted / its contents cannot be changed.
    #[serde(skip_serializing_if = "is_false")]
    pub lock_delete: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub lock_edit: bool,
    /// An older form field (a field with form data, not a content control) in the files that have them.
    #[serde(skip_serializing_if = "is_false")]
    pub legacy: bool,
    /// Such a text field: what may be typed ("": any text; number, date, currentDate, currentTime,
    /// calculated), how many letters at most (0: any), and its text at first.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub text_type: String,
    #[serde(skip_serializing_if = "is_zero_u32")]
    pub max_len: u32,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub default_text: String,
    /// Such a check box: how large (pt; 0: as its letters), and whether it is ticked at first.
    #[serde(skip_serializing_if = "is_zero_f32")]
    pub size: f32,
    #[serde(skip_serializing_if = "is_false")]
    pub default_checked: bool,
}

fn is_zero_u32(v: &u32) -> bool {
    *v == 0
}
fn is_zero_f32(v: &f32) -> bool {
    *v == 0.0
}

impl Default for PageSetup {
    fn default() -> Self {
        PageSetup::a4()
    }
}

impl PageSetup {
    /// How wide a column of its text is (pt).
    pub fn column_width(&self) -> f64 {
        let text = f64::from(self.width - self.margin_left - self.margin_right - self.x.gutter);
        let n = f64::from(self.columns.max(1));
        ((text - f64::from(self.column_gap) * (n - 1.0)) / n * 72.0 / 25.4).max(0.0)
    }

    pub fn a4() -> Self {
        PageSetup {
            width: 210.0,
            height: 297.0,
            margin_top: 25.4,
            margin_bottom: 25.4,
            margin_left: 25.4,
            margin_right: 25.4,
            header_distance: 12.7,
            footer_distance: 12.7,
            columns: 1,
            column_gap: 12.7,
            column_line: false,
            start_number: 1,
            continuous: false,
            vertical: false,
            manuscript: None,
            x: Default::default(),
        }
    }

    pub fn landscape(&self) -> bool {
        self.width > self.height
    }
}

/// Page-wide look.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Look {
    /// Background colour of the pages (#rrggbb, empty = white).
    pub page_color: String,
    /// Diagonal watermark text (empty = none).
    pub watermark: String,
    /// Border around every page (CSS-like "1pt solid #000", empty = none).
    pub page_border: String,
    /// Body font and size of the Normal style.
    pub font: String,
    pub font_size: f32,
    /// Theme name used by the editor (colours of headings etc.).
    pub theme: String,
    pub line_numbers: bool,
    /// Words broken at line ends with a hyphen (automatic hyphenation).
    pub hyphenate: bool,
    /// Heading numbers, the watermark's look, the master page … (pagex.rs).
    #[serde(skip_serializing_if = "crate::pagex::LookX::is_empty")]
    pub x: crate::pagex::LookX,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Block {
    Paragraph(Paragraph),
    Table(Table),
    PageBreak,
    /// A section break that starts a new page with other page settings is kept as a page break plus the setup.
    SectionBreak { page: PageSetup },
    /// The text after it starts in the next column (in a page of several columns).
    ColumnBreak,
    /// A linked document of a master document: its text (as read last) goes up to its SubDocEnd (master.rs).
    SubDoc(SubDoc),
    SubDocEnd,
    Rule,
    /// Table of contents built from the headings (levels 1..=levels); with a label, a table of
    /// figures: the captions numbered with that label (Figure, Table…); with the label ":index",
    /// the index (the entries marked with `xe:` fields).
    Toc {
        levels: u8,
        #[serde(default, skip_serializing_if = "String::is_empty")]
        label: String,
        /// Page numbers, leader, links, levels from, TC fields, styles (tocx.rs).
        #[serde(default, skip_serializing_if = "crate::tocx::TocX::is_default")]
        x: crate::tocx::TocX,
    },
}

/// The link to a sub-document.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct SubDoc {
    /// The file: a path with forward slashes, from the master document's folder ("chapters/one.docx")
    /// or absolute ("C:/books/one.docx").
    pub href: String,
    /// Its text is folded away in the editor (it prints all the same).
    #[serde(skip_serializing_if = "is_false")]
    pub collapsed: bool,
    /// What reading the file gave last: "" (read, or not tried yet), missing, cycle, unreadable.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub state: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Paragraph {
    /// p, h1…h6, title, subtitle, quote, code, caption, intense (intense quote), nospacing.
    pub style: String,
    /// left, center, right, justify (empty = start).
    pub align: String,
    pub indent_left: f32,
    pub indent_right: f32,
    /// First-line indent; negative = hanging.
    pub indent_first: f32,
    /// Spacing before / after (pt); None = the style's.
    pub space_before: Option<f32>,
    pub space_after: Option<f32>,
    /// Line spacing as a multiple of single (1.0, 1.15, 1.5, 2.0 …).
    pub line_height: Option<f32>,
    pub list: Option<ListInfo>,
    /// Background colour (#rrggbb).
    pub shading: String,
    /// Border (CSS-like shorthand "1pt solid #000").
    pub border: String,
    pub page_break_before: bool,
    /// On the same page as the paragraph after it (headings are, always).
    pub keep_with_next: bool,
    /// All its lines on one page.
    pub keep_lines: bool,
    /// A drop cap: the first letter as tall as this many lines (0 = none).
    pub drop_cap: u8,
    pub rtl: bool,
    /// Bookmark name placed at the start of the paragraph.
    pub bookmark: String,
    /// Tab stops of its own (none: every 36 pt).
    pub tabs: Vec<TabStop>,
    /// Exact line spacing, borders side by side, the outline level … (fmtx.rs).
    #[serde(skip_serializing_if = "crate::fmtx::ParaX::is_empty")]
    pub x: crate::fmtx::ParaX,
    pub inlines: Vec<Inline>,
}

/// A tab stop: where the text after a tab lines up.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct TabStop {
    /// From the left edge of the text area (pt).
    pub pos: f32,
    /// left, center, right, decimal.
    pub kind: String,
    /// The fill up to the stop: "" (none), dot, hyphen, underscore.
    pub leader: String,
}

impl TabStop {
    /// The editor's form of a paragraph's tab stops: "72:left,216.5:right:dot".
    pub fn list_to_attr(tabs: &[TabStop]) -> String {
        tabs.iter()
            .map(|t| {
                let pos = (t.pos * 10.0).round() / 10.0;
                let kind = if t.kind.is_empty() { "left" } else { t.kind.as_str() };
                if t.leader.is_empty() { format!("{pos}:{kind}") } else { format!("{pos}:{kind}:{}", t.leader) }
            })
            .collect::<Vec<_>>()
            .join(",")
    }

    /// Reads list_to_attr's form back (bad entries are left out), sorted by position.
    pub fn list_from_attr(value: &str) -> Vec<TabStop> {
        let mut out: Vec<TabStop> = value
            .split(',')
            .filter_map(|item| {
                let mut parts = item.trim().split(':');
                let pos: f32 = parts.next()?.trim().parse().ok()?;
                let kind = match parts.next().unwrap_or("left").trim() {
                    k @ ("left" | "center" | "right" | "decimal") => k.to_string(),
                    _ => "left".to_string(),
                };
                let leader = match parts.next().unwrap_or("").trim() {
                    l @ ("dot" | "hyphen" | "underscore") => l.to_string(),
                    _ => String::new(),
                };
                (pos.is_finite() && pos >= 0.0).then_some(TabStop { pos, kind, leader })
            })
            .collect();
        out.sort_by(|a, b| a.pos.total_cmp(&b.pos));
        out
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ListInfo {
    pub ordered: bool,
    /// 0-based nesting level.
    pub level: u8,
    /// decimal, lower-alpha, upper-alpha, lower-roman, upper-roman, decimal-leading-zero,
    /// hangul, korean-hanja… for ordered; disc, circle, square, check, dash, arrow for bullets.
    pub format: String,
    pub start: u32,
    /// Task list item: Some(checked).
    pub checked: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Inline {
    Text(TextRun),
    Image(Image),
    /// Line break inside the paragraph (Shift+Enter).
    Break,
    Tab,
    /// Reference to doc.footnotes (or doc.endnotes when `endnote`).
    Note { id: String, endnote: bool },
    /// page, pages, date, time, title, author, filename.
    Field { field: String },
    /// An equation as TeX-like text (shown with MathML in the editor).
    Equation {
        tex: String,
        /// How the text goes around it (in line by default).
        #[serde(default, skip_serializing_if = "Place::is_plain")]
        place: Place,
    },
    /// A shape or text box drawn as SVG.
    Shape(Shape),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct TextRun {
    pub text: String,
    #[serde(flatten)]
    pub marks: Marks,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Marks {
    #[serde(skip_serializing_if = "is_false")]
    pub bold: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub italic: bool,
    /// Underline style: single, double, dotted, dashed, wavy (empty = none).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub underline: String,
    #[serde(skip_serializing_if = "is_false")]
    pub strike: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub sup: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub sub: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub small_caps: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub caps: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub code: bool,
    /// #rrggbb
    #[serde(skip_serializing_if = "String::is_empty")]
    pub color: String,
    /// #rrggbb
    #[serde(skip_serializing_if = "String::is_empty")]
    pub highlight: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub font: String,
    /// pt (0 = the paragraph style's)
    #[serde(skip_serializing_if = "is_zero")]
    pub size: f32,
    /// Letter spacing (pt).
    #[serde(skip_serializing_if = "is_zero")]
    pub spacing: f32,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub link: String,
    /// Comment id this text is attached to.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub comment: String,
    /// Tracked change: inserted / deleted by (author|date).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ins: Option<Change>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub del: Option<Change>,
    /// Ruby: small text above the word (below it with `ruby_under`).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub ruby: String,
    #[serde(skip_serializing_if = "is_false")]
    pub ruby_under: bool,
    /// The letters together in a shape of one letter's size: circle, square, triangle, diamond, or
    /// those filled (circleFill …); `stack`: the letters over one another (with or without a shape).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub enclose: String,
    #[serde(skip_serializing_if = "is_false")]
    pub stack: bool,
    /// Text effects: "outline:#c00000:0.75;shadow:#808080:1:1:2;glow:#ffc000:4" (lengths in pt; effects.rs).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub effect: String,
    /// The content control (form field) the text is in.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub control: Option<Box<Control>>,
    /// The width of the letters, emphasis marks, a frame round them … (fmtx.rs).
    #[serde(skip_serializing_if = "crate::fmtx::CharX::is_empty")]
    pub x: crate::fmtx::CharX,
}

fn is_false(value: &bool) -> bool {
    !*value
}

fn is_zero(value: &f32) -> bool {
    *value == 0.0
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Change {
    pub author: String,
    pub date: String,
    /// A move: the name that pairs the text moved away (a deletion) with where it went (an insertion).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub moved: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Image {
    /// data: URL (image/png, image/jpeg, image/gif, image/svg+xml, image/webp, image/bmp).
    pub src: String,
    /// Shown size (pt); 0 = natural.
    pub width: f32,
    pub height: f32,
    pub alt: String,
    /// "" (in line with text), left, right (text wraps around). Kept for older files: `wrap` and
    /// `align` say more (see `placement`).
    pub float: String,
    /// Caption shown under the picture (empty = none).
    pub caption: String,
    /// How text goes around the picture: "" (in line, or as `float` says), square, topBottom,
    /// behind (behind the text), front (in front of the text).
    pub wrap: String,
    /// left, center, right: where a square or top-and-bottom picture sits in the text column.
    pub align: String,
    /// Behind / in front of the text: the offset (pt) from the left of the text column and the top of
    /// the paragraph the picture is anchored in.
    pub x: f32,
    pub y: f32,
    /// The space between the picture and the text around it (pt).
    pub dist: f32,
    /// A chart, diagram or drawing this picture shows, kept so it can be edited again (the
    /// picture is how it looks; formats that can hold the object get the object).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub graphic: Option<Graphic>,
    /// Cropped, turned, brighter, with an outline … (objx.rs).
    #[serde(skip_serializing_if = "crate::objx::ImageX::is_empty")]
    pub fx: crate::objx::ImageX,
}

/// An object kept as data (see `crate::graphics`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Graphic {
    /// chart, diagram or drawing.
    pub kind: String,
    /// chart: { kind, title, categories, series: [{ name, values, color? }], legend, stacked, percent, dataLabels };
    /// diagram: { layout, colors, style, nodes: [{ text, level }] };
    /// drawing: { box: [x0, y0, x1, y1], strokes: [{ tool (pen, line, arrow, rect, ellipse), color, width,
    /// points: [{ x, y }] }] } in the drawing's own units (scaled to the picture's size).
    pub data: serde_json::Value,
}

impl Image {
    /// The picture's placement: (wrap, align) with wrap one of inline, square, topBottom, behind,
    /// front, and align left / center / right ("" for inline).
    pub fn placement(&self) -> (&str, &str) {
        let align = |fallback: &'static str| -> &str {
            match self.align.as_str() {
                "left" | "center" | "right" => self.align.as_str(),
                _ => match self.float.as_str() {
                    "left" | "right" => self.float.as_str(),
                    _ => fallback,
                },
            }
        };
        match self.wrap.as_str() {
            "square" => ("square", if self.align == "right" || (self.align.is_empty() && self.float == "right") { "right" } else { "left" }),
            "topBottom" => ("topBottom", align("left")),
            "behind" => ("behind", ""),
            "front" => ("front", ""),
            _ => match self.float.as_str() {
                "left" | "right" => ("square", self.float.as_str()),
                _ => ("inline", ""),
            },
        }
    }

    /// Sets the placement (and the older `float` to match it).
    pub fn set_placement(&mut self, wrap: &str, align: &str) {
        self.wrap = match wrap {
            "square" | "topBottom" | "behind" | "front" => wrap.to_string(),
            _ => String::new(),
        };
        self.align = match align {
            "left" | "center" | "right" if !self.wrap.is_empty() => align.to_string(),
            _ => String::new(),
        };
        self.float = if self.wrap == "square" { if self.align == "right" { "right".into() } else { "left".into() } } else { String::new() };
    }
}

/// Where a shape or an equation sits in the text: the same choices as a picture's (`Image::wrap` …).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Place {
    /// "" (in line), square, topBottom, behind, front.
    pub wrap: String,
    /// left, center, right (square: left / right; top and bottom: all three).
    pub align: String,
    /// Behind / in front of the text: the offset (pt) from its paragraph.
    pub x: f32,
    pub y: f32,
    /// The space between it and the text around it (pt).
    pub dist: f32,
    /// An equation's script, letter size, colour and exact place (objx.rs; shapes have their own).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fx: Option<Box<crate::objx::ImageX>>,
}

impl Place {
    /// Nothing to say: in line, as it is.
    pub fn is_plain(&self) -> bool {
        self.is_inline() && self.fx.is_none()
    }

    pub fn is_inline(&self) -> bool {
        !matches!(self.wrap.as_str(), "square" | "topBottom" | "behind" | "front")
    }

    /// A placement with only the values that mean something for its wrap.
    pub fn new(wrap: &str, align: &str, x: f32, y: f32, dist: f32) -> Place {
        let wrap = match wrap {
            "square" | "topBottom" | "behind" | "front" => wrap,
            _ => return Place::default(),
        };
        let align = match (wrap, align) {
            ("square", "right") => "right",
            ("square", _) => "left",
            ("topBottom", "left" | "center" | "right") => align,
            ("topBottom", _) => "left",
            _ => "",
        };
        Place { wrap: wrap.into(), align: align.into(), x, y, dist, fx: None }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Shape {
    /// rect, roundrect, ellipse, triangle, diamond, arrow, star, callout, line, textbox …
    pub kind: String,
    pub width: f32,
    pub height: f32,
    pub fill: String,
    pub stroke: String,
    pub stroke_width: f32,
    pub text: String,
    pub float: String,
    /// How the text goes around it (in line by default).
    #[serde(skip_serializing_if = "Place::is_plain")]
    pub place: Place,
    /// Linked text boxes: this box's name, and the name of the box its text goes on in.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub name: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub next: String,
    /// Turned, with a shadow, see-through (objx.rs).
    #[serde(skip_serializing_if = "crate::objx::ImageX::is_empty")]
    pub fx: crate::objx::ImageX,
    /// What is written in it, with its looks (`text` says the same, plainly). Empty: only `text`.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub blocks: Vec<Block>,
    /// A group's (kind "group") pictures and shapes, each placed in front, from the group's corner.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub parts: Vec<Inline>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Table {
    pub rows: Vec<Row>,
    /// Column widths (pt); empty = equal.
    pub widths: Vec<f32>,
    /// grid (all borders), none, horizontal (rows only), outer.
    pub borders: String,
    /// left, center, right.
    pub align: String,
    /// "" (alone on its lines) or square (the text goes around it, on the side away from `align`).
    pub wrap: String,
    /// The space between a square table and the text around it (pt).
    pub dist: f32,
    /// Named look: plain, grid, striped, header, dark, colorful …
    pub style: String,
    /// The first row repeats on each page (and is a header row).
    pub header_rows: u32,
    pub caption: String,
    /// The caption with its looks and several paragraphs (`caption` says the same, plainly). Empty: only `caption`.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub caption_blocks: Vec<Block>,
    /// Cell margins and spacing, unbroken rows … (objx.rs).
    #[serde(skip_serializing_if = "crate::objx::TableX::is_empty")]
    pub x: crate::objx::TableX,
}

impl Table {
    /// The cells laid out on the grid: each row has one slot per column, the cell in the
    /// slot where it starts and None where a merged cell covers it.
    pub fn grid(&self) -> Vec<Vec<Option<&Cell>>> {
        let mut covered: Vec<usize> = Vec::new();
        let mut out = Vec::new();
        for row in &self.rows {
            let mut line: Vec<Option<&Cell>> = Vec::new();
            let mut cells = row.cells.iter();
            let mut column = 0;
            loop {
                if covered.get(column).copied().unwrap_or(0) > 0 {
                    covered[column] -= 1;
                    line.push(None);
                    column += 1;
                    continue;
                }
                let Some(cell) = cells.next() else { break };
                let span = cell.colspan.max(1) as usize;
                for k in 0..span {
                    if covered.len() <= column + k {
                        covered.resize(column + k + 1, 0);
                    }
                    covered[column + k] = cell.rowspan.max(1) as usize - 1;
                    line.push(if k == 0 { Some(cell) } else { None });
                }
                column += span;
            }
            // Slots still covered at the end of the row.
            while column < covered.len() && covered[column] > 0 {
                covered[column] -= 1;
                line.push(None);
                column += 1;
            }
            out.push(line);
        }
        let columns = out.iter().map(|l| l.len()).max().unwrap_or(0);
        for line in &mut out {
            line.resize(columns, None);
        }
        out
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Row {
    pub cells: Vec<Cell>,
    /// Minimum height (pt, 0 = auto).
    pub height: f32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Cell {
    pub blocks: Vec<Block>,
    pub colspan: u32,
    pub rowspan: u32,
    pub shading: String,
    /// top, middle, bottom
    pub valign: String,
    /// Borders of its own, over the table's: top, right, bottom, left, each "" (the table's),
    /// "none" (no line) or "0.5pt solid #000000". Empty: none of its own.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub borders: Vec<String>,
    /// Margins of its own, diagonal lines, the direction of its text (objx.rs).
    #[serde(skip_serializing_if = "crate::objx::CellX::is_empty")]
    pub x: crate::objx::CellX,
}

impl Default for Cell {
    fn default() -> Self {
        Cell { blocks: Vec::new(), colspan: 1, rowspan: 1, shading: String::new(), valign: String::new(), borders: Vec::new(), x: Default::default() }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Note {
    pub id: String,
    pub blocks: Vec<Block>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Comment {
    pub id: String,
    pub author: String,
    pub date: String,
    pub text: String,
    pub done: bool,
    /// Replies (same shape, no nesting below one level).
    pub replies: Vec<Comment>,
    /// A proofreading sign (commentx.rs: "space", "close", "delete"…).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub sign: String,
}

// ───────────────────────── helpers used by importers and exporters

impl Document {
    /// The setups of the document's sections, in order (the last is the document's own).
    pub fn sections(&self) -> Vec<&PageSetup> {
        self.blocks.iter().filter_map(|b| if let Block::SectionBreak { page } = b { Some(page) } else { None }).chain(std::iter::once(&self.page)).collect()
    }
}

impl Paragraph {
    pub fn styled(style: &str, inlines: Vec<Inline>) -> Self {
        Paragraph { style: style.into(), inlines, ..Default::default() }
    }

    pub fn text(style: &str, text: &str) -> Self {
        Paragraph::styled(style, if text.is_empty() { Vec::new() } else { vec![Inline::text(text)] })
    }

    /// The plain text of the paragraph (tabs as \t, breaks as \n).
    pub fn plain(&self) -> String {
        let mut out = String::new();
        for inline in &self.inlines {
            match inline {
                Inline::Text(run) if run.marks.del.is_none() => out.push_str(&run.text),
                Inline::Tab => out.push('\t'),
                Inline::Break => out.push('\n'),
                Inline::Shape(shape) => out.push_str(&shape.text),
                _ => {}
            }
        }
        out
    }

    /// The label of a numbered caption ("Figure" for one with a `seq:Figure` field).
    pub fn caption_label(&self) -> Option<&str> {
        self.inlines.iter().find_map(|i| match i {
            Inline::Field { field } => crate::export::seq_label(field),
            _ => None,
        })
    }

    /// The index entries marked in the paragraph (`xe:Main` or `xe:Main:Sub` fields).
    pub fn index_entries(&self) -> Vec<(String, String)> {
        self.inlines
            .iter()
            .filter_map(|i| match i {
                Inline::Field { field } => crate::export::index_entry(field),
                _ => None,
            })
            .collect()
    }

    /// The text with the caption numbers in it (`seq:Figure:3` → 3).
    pub fn plain_with_numbers(&self) -> String {
        let mut out = String::new();
        for inline in &self.inlines {
            match inline {
                Inline::Text(run) if run.marks.del.is_none() => out.push_str(&run.text),
                Inline::Tab => out.push('\t'),
                Inline::Field { field } if crate::export::seq_label(field).is_some() => out.push_str(&crate::export::seq_number(field)),
                _ => {}
            }
        }
        out
    }

    /// Heading level 1..=6 (title counts as 0 = not a heading).
    pub fn heading_level(&self) -> Option<u8> {
        let style = self.style.as_bytes();
        if style.len() == 2 && style[0] == b'h' && (b'1'..=b'6').contains(&style[1]) {
            Some(style[1] - b'0')
        } else {
            None
        }
    }
}

impl Inline {
    pub fn text(text: &str) -> Self {
        Inline::Text(TextRun { text: text.into(), marks: Marks::default() })
    }

    pub fn marked(text: &str, marks: Marks) -> Self {
        Inline::Text(TextRun { text: text.into(), marks })
    }
}

impl Block {
    pub fn para(style: &str, text: &str) -> Self {
        Block::Paragraph(Paragraph::text(style, text))
    }
}

impl Document {
    pub fn new() -> Self {
        Document { look: Look { font: String::new(), font_size: 11.0, ..Default::default() }, ..Default::default() }
    }

    /// Every paragraph of the body, tables included (document order).
    pub fn paragraphs(&self) -> Vec<&Paragraph> {
        let mut out = Vec::new();
        collect_paragraphs(&self.blocks, &mut out);
        out
    }

    /// The document as plain text (paragraphs on lines, table cells separated by tabs).
    pub fn plain_text(&self) -> String {
        let mut out = String::new();
        plain_blocks(&self.blocks, &mut out);
        out
    }
}

/// Every inline of these blocks (also in table cells), in order.
pub fn for_each_inline_mut(blocks: &mut [Block], f: &mut dyn FnMut(&mut Inline)) {
    for block in blocks {
        match block {
            Block::Paragraph(p) => each_inline(&mut p.inlines, f),
            Block::Table(table) => {
                for row in &mut table.rows {
                    for cell in &mut row.cells {
                        for_each_inline_mut(&mut cell.blocks, f);
                    }
                }
            }
            _ => {}
        }
    }
}

/// These inlines, and those in the shapes and groups among them.
fn each_inline(inlines: &mut [Inline], f: &mut dyn FnMut(&mut Inline)) {
    for one in inlines {
        f(one);
        if let Inline::Shape(s) = one {
            each_inline(&mut s.parts, f);
            for_each_inline_mut(&mut s.blocks, f);
        }
    }
}

impl Document {
    /// Every inline of the body, headers, footers and notes.
    pub fn for_each_inline_mut(&mut self, f: &mut dyn FnMut(&mut Inline)) {
        for blocks in [&mut self.blocks, &mut self.header, &mut self.footer, &mut self.first_header, &mut self.first_footer, &mut self.even_header, &mut self.even_footer] {
            for_each_inline_mut(blocks, f);
        }
        for note in self.footnotes.iter_mut().chain(self.endnotes.iter_mut()) {
            for_each_inline_mut(&mut note.blocks, f);
        }
    }

    /// Linked text boxes read from a file: each box marked with `next` = "\u{0}chain:<chain>:<order>"
    /// gets a name and the name of the box after it in its chain (the first box keeps the text).
    pub fn link_text_boxes(&mut self) {
        let mut found: Vec<(String, u32)> = Vec::new();
        let mut used: Vec<String> = Vec::new();
        self.for_each_inline_mut(&mut |i| {
            if let Inline::Shape(s) = i {
                if !s.name.is_empty() {
                    used.push(s.name.clone());
                }
                if let Some(rest) = s.next.strip_prefix("\u{0}chain:") {
                    let (chain, order) = rest.rsplit_once(':').unwrap_or((rest, "0"));
                    found.push((chain.to_string(), order.parse().unwrap_or(0)));
                }
            }
        });
        if found.is_empty() {
            return;
        }
        // Names, then each box's next in its chain.
        let mut names: Vec<String> = Vec::new();
        let mut n = 0;
        let mut k = 0;
        self.for_each_inline_mut(&mut |i| {
            if let Inline::Shape(s) = i {
                if s.next.starts_with("\u{0}chain:") {
                    if s.name.is_empty() || names.contains(&s.name) {
                        loop {
                            n += 1;
                            let name = format!("TextBox{n}");
                            if !used.contains(&name) && !names.contains(&name) {
                                s.name = name;
                                break;
                            }
                        }
                    }
                    names.push(s.name.clone());
                    k += 1;
                }
            }
        });
        let next_of = |index: usize| -> String {
            let (chain, order) = &found[index];
            found
                .iter()
                .enumerate()
                .filter(|(_, (c, o))| c == chain && o > order)
                .min_by_key(|(_, (_, o))| *o)
                .map(|(j, _)| names[j].clone())
                .unwrap_or_default()
        };
        let nexts: Vec<String> = (0..k).map(next_of).collect();
        let mut index = 0;
        self.for_each_inline_mut(&mut |i| {
            if let Inline::Shape(s) = i {
                if s.next.starts_with("\u{0}chain:") {
                    s.next = nexts[index].clone();
                    index += 1;
                }
            }
        });
    }

    /// Text box names that no chain uses are dropped (a reader names every box).
    pub fn keep_chain_names(&mut self) {
        let mut linked: Vec<String> = Vec::new();
        self.for_each_inline_mut(&mut |i| {
            if let Inline::Shape(s) = i {
                if !s.next.is_empty() {
                    linked.push(s.name.clone());
                    linked.push(s.next.clone());
                }
            }
        });
        self.for_each_inline_mut(&mut |i| {
            if let Inline::Shape(s) = i {
                if !linked.contains(&s.name) {
                    s.name.clear();
                }
            }
        });
    }

    /// The chains of linked text boxes: for each box that starts one, the names in order.
    pub fn text_box_chains(&self) -> Vec<Vec<String>> {
        let mut boxes: Vec<(String, String)> = Vec::new();
        let mut copy = self.clone();
        copy.for_each_inline_mut(&mut |i| {
            if let Inline::Shape(s) = i {
                if s.kind == "textbox" && !s.name.is_empty() {
                    boxes.push((s.name.clone(), s.next.clone()));
                }
            }
        });
        let targets: Vec<&str> = boxes.iter().map(|(_, n)| n.as_str()).filter(|n| !n.is_empty()).collect();
        let mut out = Vec::new();
        for (name, next) in &boxes {
            if next.is_empty() || targets.contains(&name.as_str()) {
                continue;
            }
            let mut chain = vec![name.clone()];
            let mut at = next.clone();
            while let Some((n, after)) = boxes.iter().find(|(n, _)| *n == at) {
                if chain.contains(n) {
                    break;
                }
                chain.push(n.clone());
                at = after.clone();
            }
            if chain.len() > 1 {
                out.push(chain);
            }
        }
        out
    }
}

pub fn collect_paragraphs<'a>(blocks: &'a [Block], out: &mut Vec<&'a Paragraph>) {
    for block in blocks {
        match block {
            Block::Paragraph(p) => out.push(p),
            Block::Table(table) => {
                for row in &table.rows {
                    for cell in &row.cells {
                        collect_paragraphs(&cell.blocks, out);
                    }
                }
            }
            _ => {}
        }
    }
}

fn plain_blocks(blocks: &[Block], out: &mut String) {
    for block in blocks {
        match block {
            Block::Paragraph(p) => {
                out.push_str(&p.plain());
                out.push('\n');
            }
            Block::Table(table) => {
                for row in &table.rows {
                    let cells: Vec<String> = row
                        .cells
                        .iter()
                        .map(|cell| {
                            let mut text = String::new();
                            plain_blocks(&cell.blocks, &mut text);
                            text.trim_end().replace('\n', " ")
                        })
                        .collect();
                    out.push_str(&cells.join("\t"));
                    out.push('\n');
                }
            }
            Block::PageBreak | Block::SectionBreak { .. } => out.push('\u{c}'),
            Block::Rule | Block::Toc { .. } | Block::ColumnBreak | Block::SubDoc(_) | Block::SubDocEnd => {}
        }
    }
}

/// Word, character and paragraph counts (the DOCX layout's statistics dialog).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Stats {
    pub words: usize,
    pub characters: usize,
    pub characters_no_spaces: usize,
    pub paragraphs: usize,
    pub sentences: usize,
    pub tables: usize,
    pub images: usize,
    pub headings: usize,
    /// Minutes to read at 230 words a minute (rounded up).
    pub reading_minutes: usize,
}

pub fn stats(doc: &Document) -> Stats {
    let mut stats = Stats::default();
    count_blocks(&doc.blocks, &mut stats);
    stats.reading_minutes = stats.words.div_ceil(230);
    stats
}

fn count_blocks(blocks: &[Block], stats: &mut Stats) {
    for block in blocks {
        match block {
            Block::Paragraph(p) => {
                let text = p.plain();
                if !text.trim().is_empty() {
                    stats.paragraphs += 1;
                }
                if p.heading_level().is_some() {
                    stats.headings += 1;
                }
                count_text(&text, stats);
                stats.images += p.inlines.iter().filter(|i| matches!(i, Inline::Image(_))).count();
            }
            Block::Table(table) => {
                stats.tables += 1;
                for row in &table.rows {
                    for cell in &row.cells {
                        count_blocks(&cell.blocks, stats);
                    }
                }
            }
            _ => {}
        }
    }
}

/// Words are runs of letters/digits separated by spaces or punctuation; each CJK ideograph
/// or kana counts as a word (as the DOCX layout does), Hangul words are space separated.
pub fn count_text(text: &str, stats: &mut Stats) {
    let mut in_word = false;
    for c in text.chars() {
        if c == '\n' {
            in_word = false;
            continue;
        }
        stats.characters += 1;
        if !c.is_whitespace() {
            stats.characters_no_spaces += 1;
        }
        if is_ideograph(c) {
            stats.words += 1;
            in_word = false;
        } else if c.is_whitespace() {
            in_word = false;
        } else if !in_word {
            stats.words += 1;
            in_word = true;
        }
        if matches!(c, '.' | '!' | '?' | '。' | '？' | '！') {
            stats.sentences += 1;
        }
    }
}

fn is_ideograph(c: char) -> bool {
    matches!(c as u32, 0x3040..=0x30FF | 0x3400..=0x4DBF | 0x4E00..=0x9FFF | 0xF900..=0xFAFF)
}
