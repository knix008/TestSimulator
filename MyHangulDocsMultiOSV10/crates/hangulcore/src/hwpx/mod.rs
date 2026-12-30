//! HWPX: a zip package of XML files.
mod read;
mod write;
pub use read::read;
pub use write::write;

/// The words of the XML files; the place in a list is the value in the model.
pub(crate) mod words {
    pub const LANGS: [&str; 7] = ["HANGUL", "LATIN", "HANJA", "JAPANESE", "OTHER", "SYMBOL", "USER"];
    pub const LANG_ATTRS: [&str; 7] = ["hangul", "latin", "hanja", "japanese", "other", "symbol", "user"];
    pub const LINES: [&str; 14] = ["NONE", "SOLID", "DASH", "DOT", "DASH_DOT", "DASH_DOT_DOT", "LONG_DASH", "CIRCLE", "DOUBLE_SLIM", "SLIM_THICK", "THICK_SLIM", "SLIM_THICK_SLIM", "WAVE", "DOUBLEWAVE"];
    pub const ALIGN: [&str; 6] = ["JUSTIFY", "LEFT", "RIGHT", "CENTER", "DISTRIBUTE", "DISTRIBUTE_SPACE"];
    pub const VALIGN_TEXT: [&str; 4] = ["BASELINE", "TOP", "CENTER", "BOTTOM"];
    pub const HEAD: [&str; 4] = ["NONE", "OUTLINE", "NUMBER", "BULLET"];
    pub const LATIN_BREAK: [&str; 3] = ["KEEP_WORD", "HYPHENATION", "BREAK_WORD"];
    pub const SPACING: [&str; 4] = ["PERCENT", "FIXED", "BETWEEN_LINES", "AT_LEAST"];
    pub const TABS: [&str; 4] = ["LEFT", "RIGHT", "CENTER", "DECIMAL"];
    pub const OUTLINE: [&str; 7] = ["NONE", "SOLID", "DOT", "THICK", "DASH", "DASH_DOT", "DASH_DOT_DOT"];
    pub const SHADOW: [&str; 3] = ["NONE", "DROP", "CONTINUOUS"];
    pub const EMPH: [&str; 13] = ["NONE", "DOT_ABOVE", "RING_ABOVE", "TILDE", "CARON", "SIDE", "COLON", "GRAVE_ACCENT", "ACUTE_ACCENT", "CIRCUMFLEX", "MACRON", "HOOK_ABOVE", "DOT_BELOW"];
    pub const NUMBERS: [&str; 17] = [
        "DIGIT", "CIRCLED_DIGIT", "ROMAN_CAPITAL", "ROMAN_SMALL", "LATIN_CAPITAL", "LATIN_SMALL", "CIRCLED_LATIN_CAPITAL", "CIRCLED_LATIN_SMALL",
        "HANGUL_SYLLABLE", "CIRCLED_HANGUL_SYLLABLE", "HANGUL_JAMO", "CIRCLED_HANGUL_JAMO", "HANGUL_PHONETIC", "IDEOGRAPH", "CIRCLED_IDEOGRAPH", "DECAGON_CIRCLE", "DECAGON_CIRCLE_HANJA",
    ];
    pub const NUM_KINDS: [&str; 7] = ["PAGE", "FOOTNOTE", "ENDNOTE", "PICTURE", "TABLE", "EQUATION", "TOTAL_PAGE"];
    pub const PAGE_POS: [&str; 11] = ["NONE", "TOP_LEFT", "TOP_CENTER", "TOP_RIGHT", "BOTTOM_LEFT", "BOTTOM_CENTER", "BOTTOM_RIGHT", "OUTSIDE_TOP", "OUTSIDE_BOTTOM", "INSIDE_TOP", "INSIDE_BOTTOM"];
    pub const APPLY: [&str; 3] = ["BOTH", "EVEN", "ODD"];
    pub const WRAP: [&str; 6] = ["SQUARE", "TOP_AND_BOTTOM", "BEHIND_TEXT", "IN_FRONT_OF_TEXT", "TIGHT", "THROUGH"];
    pub const SIDE: [&str; 4] = ["BOTH_SIDES", "LEFT_ONLY", "RIGHT_ONLY", "LARGEST_ONLY"];
    pub const NUMBERING: [&str; 4] = ["NONE", "PICTURE", "TABLE", "EQUATION"];
    pub const VREL: [&str; 3] = ["PAPER", "PAGE", "PARA"];
    pub const HREL: [&str; 4] = ["PAPER", "PAGE", "COLUMN", "PARA"];
    pub const VALIGN: [&str; 5] = ["TOP", "CENTER", "BOTTOM", "INSIDE", "OUTSIDE"];
    pub const HALIGN: [&str; 5] = ["LEFT", "CENTER", "RIGHT", "INSIDE", "OUTSIDE"];
    pub const WREL: [&str; 5] = ["PAPER", "PAGE", "COLUMN", "PARA", "ABSOLUTE"];
    pub const HEIGHT_REL: [&str; 3] = ["PAPER", "PAGE", "ABSOLUTE"];
    pub const CAPTION: [&str; 4] = ["LEFT", "RIGHT", "TOP", "BOTTOM"];
    pub const TABLE_SPLIT: [&str; 3] = ["NONE", "TABLE", "CELL"];
    pub const GRADS: [&str; 5] = ["", "LINEAR", "RADIAL", "CONICAL", "SQUARE"];
    pub const HATCH: [&str; 6] = ["HORIZONTAL", "VERTICAL", "BACK_SLASH", "SLASH", "CROSS", "CROSS_DIAGONAL"];
    pub const IMAGE_MODES: [&str; 16] = [
        "TILE", "TILE_HORZ_TOP", "TILE_HORZ_BOTTOM", "TILE_VERT_LEFT", "TILE_VERT_RIGHT", "TOTAL", "CENTER", "CENTER_TOP", "CENTER_BOTTOM", "LEFT_CENTER", "LEFT_TOP", "LEFT_BOTTOM",
        "RIGHT_CENTER", "RIGHT_TOP", "RIGHT_BOTTOM", "ZOOM",
    ];
    pub const EFFECTS: [&str; 4] = ["REAL_PIC", "GRAY_SCALE", "BLACK_WHITE", "PATTERN8x8"];
    pub const ARROWS: [&str; 14] = ["NORMAL", "ARROW", "SPEAR", "CONCAVE_ARROW", "EMPTY_DIAMOND", "EMPTY_CIRCLE", "EMPTY_BOX", "FILLED_DIAMOND", "FILLED_CIRCLE", "FILLED_BOX", "", "", "", ""];
    pub const SIZES: [&str; 9] = ["SMALL_SMALL", "SMALL_MEDIUM", "SMALL_LARGE", "MEDIUM_SMALL", "MEDIUM_MEDIUM", "MEDIUM_LARGE", "LARGE_SMALL", "LARGE_MEDIUM", "LARGE_LARGE"];
    pub const COLUMN_KINDS: [&str; 3] = ["NEWSPAPER", "BALANCED_NEWSPAPER", "PARALLEL"];
    pub const COLUMN_DIR: [&str; 3] = ["LEFT", "RIGHT", "MIRROR"];
    pub const MASTER: [&str; 5] = ["BOTH", "EVEN", "ODD", "LAST_PAGE", "OPTIONAL_PAGE"];
    pub const COMPOSE: [&str; 9] = [
        "CHAR", "SHAPE_CIRCLE", "SHAPE_REVERSAL_CIRCLE", "SHAPE_RECTANGLE", "SHAPE_REVERSAL_RECTANGLE", "SHAPE_TRIANGLE", "SHAPE_REVERSAL_TRIANGLE", "SHAPE_LIGHT", "SHAPE_RHOMBUS",
    ];
    pub const ARC: [&str; 3] = ["NORMAL", "PIE", "CHORD"];
    pub const FIELDS: [(&str, &str); 16] = [
        ("%clk", "CLICK_HERE"), ("%hlk", "HYPERLINK"), ("%bmk", "BOOKMARK"), ("%dte", "DATE"), ("%ddt", "DOC_DATE"), ("%pat", "PATH"), ("%mmg", "MAILMERGE"), ("%xrf", "CROSSREF"),
        ("%fmu", "FORMULA"), ("%smr", "SUMMERY"), ("%usr", "USER_INFO"), ("%%me", "MEMO"), ("%cpr", "PRIVATE_INFO"), ("%toc", "TABLEOFCONTENTS"), ("%%*d", "PROOFREADING_MARKS_DELETE"), ("%%*c", "PROOFREADING_MARKS_SIMPLECHANGE"),
    ];
    pub const FORMS: [(&str, &str); 5] = [("pbt", "btn"), ("cbt", "checkBtn"), ("rbt", "radioBtn"), ("cbx", "comboBox"), ("edt", "edit")];
    /// Form properties: in the binary file, in XML, and the type.
    pub const FORM_PROPS: [(&str, &str, &str); 22] = [
        ("Name", "name", "wstring"), ("ForeColor", "foreColor", "int"), ("BackColor", "backColor", "int"), ("GroupName", "groupName", "wstring"), ("TabStop", "tabStop", "bool"), ("Editable", "editable", "bool"),
        ("TabOrder", "tabOrder", "int"), ("Enabled", "enabled", "bool"), ("BorderType", "borderTypeIDRef", "int"), ("DrawFrame", "drawFrame", "bool"), ("Printable", "printable", "bool"), ("Command", "command", "wstring"),
        ("Caption", "caption", "wstring"), ("Value", "value", "int"), ("RadioGroupName", "radioGroupName", "wstring"), ("TriState", "triState", "bool"), ("ListBoxRows", "listBoxRows", "int"),
        ("ListBoxWidth", "listBoxWidth", "int"), ("Text", "selectedValue", "wstring"), ("MultiLine", "multiLine", "bool"), ("MaxLength", "maxLength", "int"), ("ReadOnly", "readOnly", "bool"),
    ];
    pub fn at(list: &[&str], s: &str) -> Option<u32> {
        list.iter().position(|w| *w == s).map(|i| i as u32)
    }
    pub fn of<'a>(list: &[&'a str], v: u32) -> &'a str {
        list.get(v as usize).copied().unwrap_or(list[0])
    }
}
