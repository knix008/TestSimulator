//! xlsx writer: hand-written package parts.

use super::*;
use crate::addr::{cell_name, Rect};
use crate::formula::{self, Expr};
use crate::model::{BorderSide, Borders, Cell, Sheet, Style};
use crate::util::{xml_escape, ZipOut};
use crate::value::{ErrKind, Value};
use crate::Workbook;
use std::collections::{BTreeMap, HashMap};
use std::fmt::Write as _;
use super::features;
use super::read::book_links;
#[path = "misc_write.rs"]
mod misc_write;
#[path = "links_write.rs"]
mod links_write;

const DEFAULT_FONT: &str = "Arial";
const DEFAULT_SIZE: f64 = 11.0;
pub(super) const XML_HEAD: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n";

const CT_CHART_SHEET: &str = "application/vnd.openxmlformats-officedocument.spreadsheetml.chartsheet+xml";
const CT_SHEET: &str = "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml";
const CT_DRAWING: &str = "application/vnd.openxmlformats-officedocument.drawing+xml";
const CT_CHART: &str = "application/vnd.openxmlformats-officedocument.drawingml.chart+xml";
const CT_COMMENTS: &str = "application/vnd.openxmlformats-officedocument.spreadsheetml.comments+xml";

/// Functions newer than the original file format carry a prefix in files.
const FUTURE: &[&str] = &[
    "ACOT", "ACOTH", "AGGREGATE", "ARABIC", "ARRAYTOTEXT", "BASE", "BETA.DIST", "BETA.INV", "BINOM.DIST", "BINOM.DIST.RANGE", "BINOM.INV",
    "BITAND", "BITLSHIFT", "BITOR", "BITRSHIFT", "BITXOR", "BYCOL", "BYROW", "CEILING.MATH", "CEILING.PRECISE", "CHISQ.DIST",
    "CHISQ.DIST.RT", "CHISQ.INV", "CHISQ.INV.RT", "CHISQ.TEST", "CHOOSECOLS", "CHOOSEROWS", "COMBINA", "CONCAT", "CONFIDENCE.NORM",
    "CONFIDENCE.T", "COT", "COTH", "COVARIANCE.P", "COVARIANCE.S", "CSC", "CSCH", "DAYS", "DECIMAL", "DETECTLANGUAGE", "DROP",
    "ENCODEURL", "ERF.PRECISE", "ERFC.PRECISE", "EXPAND", "EXPON.DIST", "F.DIST", "F.DIST.RT", "F.INV", "F.INV.RT", "F.TEST", "FILTERXML",
    "FLOOR.MATH", "FLOOR.PRECISE", "FORECAST.ETS", "FORECAST.ETS.CONFINT", "FORECAST.ETS.SEASONALITY", "FORECAST.ETS.STAT",
    "FORECAST.LINEAR", "FORMULATEXT", "GAMMA", "GAMMA.DIST", "GAMMA.INV", "GAMMALN.PRECISE", "GAUSS", "GROUPBY", "HSTACK", "HYPGEOM.DIST",
    "IFNA", "IFS", "IMAGE", "IMCOSH", "IMCOT", "IMCSC", "IMCSCH", "IMPORTCSV", "IMPORTTEXT", "IMSEC", "IMSECH", "IMSINH", "IMTAN",
    "ISFORMULA", "ISOMITTED", "ISOWEEKNUM", "LAMBDA", "LET", "LOGNORM.DIST", "LOGNORM.INV", "MAKEARRAY", "MAP", "MAXIFS", "MINIFS",
    "MODE.MULT", "MODE.SNGL", "MUNIT", "NEGBINOM.DIST", "NORM.DIST", "NORM.INV", "NORM.S.DIST", "NORM.S.INV", "NUMBERVALUE", "PDURATION",
    "PERCENTILE.EXC", "PERCENTILE.INC", "PERCENTOF", "PERCENTRANK.EXC", "PERCENTRANK.INC", "PERMUTATIONA", "PHI", "PIVOTBY",
    "POISSON.DIST", "QUARTILE.EXC", "QUARTILE.INC", "RANDARRAY", "RANK.AVG", "RANK.EQ", "REDUCE", "REGEXEXTRACT", "REGEXREPLACE",
    "REGEXTEST", "RRI", "SCAN", "SEC", "SECH", "SEQUENCE", "SHEET", "SHEETS", "SKEW.P", "SORTBY", "STDEV.P", "STDEV.S", "STOCKHISTORY",
    "SWITCH", "T.DIST", "T.DIST.2T", "T.DIST.RT", "T.INV", "T.INV.2T", "T.TEST", "TAKE", "TEXTAFTER", "TEXTBEFORE", "TEXTJOIN",
    "TEXTSPLIT", "TOCOL", "TOROW", "TRANSLATE", "TRIMRANGE", "UNICHAR", "UNICODE", "UNIQUE", "VALUETOTEXT", "VAR.P", "VAR.S", "VSTACK",
    "WEBSERVICE", "WEIBULL.DIST", "WRAPCOLS", "WRAPROWS", "XLOOKUP", "XMATCH", "XOR", "Z.TEST",
];
const FUTURE_WS: &[&str] = &["FILTER", "SORT"];

/// Formula text as stored in a file (prefixes on newer functions).
pub(crate) fn file_formula(e: &Expr) -> String {
    formula::print_file(&file_names(e))
}

/// Marks a function given as a value (GROUPBY(…, SUM), also several in HSTACK).
fn mark_function(e: &mut Expr, params: &[String]) {
    match e {
        Expr::Name(n) if !params.contains(&n.to_lowercase()) && crate::eval::is_function(&n.to_ascii_uppercase()) => {
            let up = n.to_ascii_uppercase();
            let pre = if FUTURE.contains(&up.as_str()) { "_xlfn." } else { "" };
            *n = format!("_xleta.{pre}{up}");
        }
        Expr::Func(name, args) if name == "HSTACK" || name == "VSTACK" => args.iter_mut().for_each(|a| mark_function(a, params)),
        _ => {}
    }
}

/// A formula with the names its functions and variables have in files.
pub(crate) fn file_names(e: &Expr) -> Expr {
    let mut e = e.clone();
    let mut params: Vec<String> = Vec::new();
    e.walk_mut(&mut |x| {
        if let Expr::Func(name, args) = x {
            if name == "LAMBDA" {
                for a in args.iter().take(args.len().saturating_sub(1)) {
                    if let Expr::Name(n) = a {
                        params.push(n.to_lowercase());
                    }
                }
            } else if name == "LET" {
                for a in args.iter().step_by(2).take(args.len() / 2) {
                    if let Expr::Name(n) = a {
                        params.push(n.to_lowercase());
                    }
                }
            }
            // (Elsewhere a name that is also a function's, like "Rate", is a name of the user's.)
            let takes = match name.as_str() {
                "GROUPBY" => Some(2),
                "PIVOTBY" => Some(3),
                "MAP" | "REDUCE" | "SCAN" | "BYROW" | "BYCOL" | "MAKEARRAY" => args.len().checked_sub(1),
                _ => None,
            };
            if let Some(a) = takes.and_then(|i| args.get_mut(i)) {
                mark_function(a, &params);
            }
            if FUTURE_WS.contains(&name.as_str()) {
                *name = format!("_xlfn._xlws.{name}");
            } else if FUTURE.contains(&name.as_str()) {
                *name = format!("_xlfn.{name}");
            }
        }
    });
    e.walk_mut(&mut |x| {
        if let Expr::Name(n) = x {
            if params.contains(&n.to_lowercase()) {
                *n = format!("_xlpm.{n}");
            }
        }
    });
    e
}

pub(super) fn argb(color: &str) -> String {
    let hex = color.trim_start_matches('#');
    let hex = if hex.len() == 3 { hex.chars().flat_map(|c| [c, c]).collect::<String>() } else { hex.to_string() };
    let hex = if hex.len() == 6 && hex.chars().all(|c| c.is_ascii_hexdigit()) { hex } else { "000000".into() };
    format!("FF{}", hex.to_uppercase())
}

fn rgb6(color: &str) -> String {
    argb(color)[2..].to_string()
}

fn num(n: f64) -> String {
    if n.fract() == 0.0 && n.abs() < 1e15 {
        format!("{}", n as i64)
    } else {
        format!("{n}")
    }
}

/// Styles, fonts, fills, borders, number formats and conditional-format styles.
pub(super) struct StyleTable {
    fmts: Vec<(u32, String)>,
    fmt_ids: HashMap<String, u32>,
    fonts: Vec<String>,
    fills: Vec<String>,
    borders: Vec<String>,
    xfs: Vec<String>,
    dxfs: Vec<String>,
    /// Named styles (misc_write): their formats and names; Normal (0) is implicit.
    style_xfs: Vec<String>,
    cell_styles: Vec<String>,
    /// The tableStyles element (custom table and pivot styles, calcx.rs); empty: none of them.
    table_styles: String,
}

fn intern(list: &mut Vec<String>, item: String) -> usize {
    if let Some(i) = list.iter().position(|x| *x == item) {
        return i;
    }
    list.push(item);
    list.len() - 1
}

fn side_xml(tag: &str, side: &Option<BorderSide>) -> String {
    match side {
        Some(s) if !s.style.is_empty() && s.style != "none" => {
            let style = match s.style.as_str() {
                "thin" | "medium" | "thick" | "dashed" | "dotted" | "double" | "hair" | "mediumDashed" | "dashDot" | "mediumDashDot" | "dashDotDot" | "mediumDashDotDot" | "slantDashDot" => s.style.as_str(),
                _ => "thin",
            };
            let color = s.color.as_deref().map(|c| format!("<color rgb=\"{}\"/>", argb(c))).unwrap_or_else(|| "<color auto=\"1\"/>".into());
            format!("<{tag} style=\"{style}\">{color}</{tag}>")
        }
        _ => format!("<{tag}/>"),
    }
}

fn border_xml(b: &Borders) -> String {
    let diag = b.diag_down.clone().or_else(|| b.diag_up.clone());
    let mut attrs = String::new();
    if b.diag_up.is_some() {
        attrs.push_str(" diagonalUp=\"1\"");
    }
    if b.diag_down.is_some() {
        attrs.push_str(" diagonalDown=\"1\"");
    }
    format!(
        "<border{attrs}>{}{}{}{}{}</border>",
        side_xml("left", &b.left),
        side_xml("right", &b.right),
        side_xml("top", &b.top),
        side_xml("bottom", &b.bottom),
        side_xml("diagonal", &diag)
    )
}

fn font_parts(s: &Style, dxf: bool) -> String {
    let mut f = String::new();
    if s.bold == Some(true) {
        f.push_str("<b/>");
    }
    if s.italic == Some(true) {
        f.push_str("<i/>");
    }
    if s.strike == Some(true) {
        f.push_str("<strike/>");
    }
    if s.underline == Some(true) {
        f.push_str(match s.underline_kind.as_deref() {
            Some("double") => "<u val=\"double\"/>",
            Some("accounting") => "<u val=\"singleAccounting\"/>",
            Some("doubleAccounting") => "<u val=\"doubleAccounting\"/>",
            _ => "<u/>",
        });
    }
    match s.vert.as_deref() {
        Some("super") => f.push_str("<vertAlign val=\"superscript\"/>"),
        Some("sub") => f.push_str("<vertAlign val=\"subscript\"/>"),
        _ => {}
    }
    if !dxf {
        let _ = write!(f, "<sz val=\"{}\"/>", num(s.size.unwrap_or(DEFAULT_SIZE)));
    }
    if let Some(t) = s.color_theme.as_deref().filter(|_| s.color.is_some()).and_then(misc_write::color_attrs) {
        let _ = write!(f, "<color {t}/>");
    } else if let Some(c) = &s.color {
        let _ = write!(f, "<color rgb=\"{}\"/>", argb(c));
    } else if !dxf {
        f.push_str("<color theme=\"1\"/>");
    }
    if !dxf {
        let _ = write!(f, "<name val=\"{}\"/><family val=\"2\"/>{}", xml_escape(s.font.as_deref().unwrap_or(DEFAULT_FONT)), misc_write::font_scheme(s));
    }
    f
}

/// The run properties of a part of a text.
fn run_props(s: &Style) -> String {
    let mut f = format!("<rFont val=\"{}\"/><family val=\"2\"/>", xml_escape(s.font.as_deref().unwrap_or(DEFAULT_FONT)));
    let flags = font_parts(s, true);
    // The order the format asks for: weight and slant, colour, size, underline, raising.
    let (head, tail) = match flags.find("<color") {
        Some(p) => (&flags[..p], &flags[p..]),
        None => (flags.as_str(), ""),
    };
    let cut = head.find("<u").or_else(|| head.find("<vertAlign")).unwrap_or(head.len());
    f.push_str(&head[..cut]);
    f.push_str(if tail.is_empty() { "<color theme=\"1\"/>" } else { tail });
    let _ = write!(f, "<sz val=\"{}\"/>", num(s.size.unwrap_or(DEFAULT_SIZE)));
    f.push_str(&head[cut..]);
    f
}

fn fill_xml(s: &Style) -> Option<String> {
    if let Some(g) = s.gradient.as_ref().filter(|g| g.stops.len() > 1) {
        let stops: String = g.stops.iter().map(|(p, c)| format!("<stop position=\"{}\"><color rgb=\"{}\"/></stop>", num(*p), argb(c))).collect();
        return Some(if g.kind.as_deref() == Some("path") {
            format!("<fill><gradientFill type=\"path\" left=\"{}\" right=\"{}\" top=\"{}\" bottom=\"{}\">{stops}</gradientFill></fill>", num(g.left), num(g.right), num(g.top), num(g.bottom))
        } else {
            format!("<fill><gradientFill degree=\"{}\">{stops}</gradientFill></fill>", num(g.angle))
        });
    }
    if let Some(p) = s.pattern.as_ref().filter(|p| crate::looks::PATTERNS[2..].contains(&p.kind.as_str())) {
        let fg = p.color.as_ref().map(|c| format!("<fgColor rgb=\"{}\"/>", argb(c))).unwrap_or_default();
        let bg = s.fill.as_ref().map(|c| format!("<bgColor rgb=\"{}\"/>", argb(c))).unwrap_or_default();
        return Some(format!("<fill><patternFill patternType=\"{}\">{fg}{bg}</patternFill></fill>", p.kind));
    }
    let c = s.fill.as_ref()?;
    Some(format!("<fill><patternFill patternType=\"solid\">{}<bgColor indexed=\"64\"/></patternFill></fill>", misc_write::fill_fg(s, &argb(c))))
}

impl StyleTable {
    fn new() -> StyleTable {
        StyleTable {
            fmts: Vec::new(),
            fmt_ids: HashMap::new(),
            fonts: vec![format!("<font>{}</font>", font_parts(&Style::default(), false))],
            fills: vec![
                "<fill><patternFill patternType=\"none\"/></fill>".into(),
                "<fill><patternFill patternType=\"gray125\"/></fill>".into(),
            ],
            borders: vec!["<border><left/><right/><top/><bottom/><diagonal/></border>".into()],
            xfs: Vec::new(),
            dxfs: Vec::new(),
            style_xfs: Vec::new(),
            cell_styles: Vec::new(),
            table_styles: String::new(),
        }
    }

    fn fmt_id(&mut self, code: &str) -> u32 {
        if let Some(id) = builtin_id(code) {
            return id;
        }
        if let Some(&id) = self.fmt_ids.get(code) {
            return id;
        }
        let id = 164 + self.fmts.len() as u32;
        self.fmts.push((id, code.to_string()));
        self.fmt_ids.insert(code.to_string(), id);
        id
    }

    fn add_xf(&mut self, s: &Style) {
        let fmt = self.fmt_id(s.num_fmt.as_deref().unwrap_or("General"));
        let font = intern(&mut self.fonts, format!("<font>{}</font>", font_parts(s, false)));
        let fill = match fill_xml(s) {
            Some(x) => intern(&mut self.fills, x),
            None => 0,
        };
        let border = match &s.border {
            Some(b) if !b.is_empty() => intern(&mut self.borders, border_xml(b)),
            _ => 0,
        };
        let mut align = String::new();
        if let Some(h) = &s.h_align {
            let h = match h.as_str() {
                "centerAcross" => "centerContinuous",
                "left" | "center" | "right" | "justify" | "fill" | "distributed" => h.as_str(),
                _ => "general",
            };
            let _ = write!(align, " horizontal=\"{h}\"");
        }
        if let Some(v) = &s.v_align {
            let v = match v.as_str() {
                "middle" | "center" => "center",
                "top" | "justify" | "distributed" => v.as_str(),
                _ => "bottom",
            };
            let _ = write!(align, " vertical=\"{v}\"");
        }
        if s.wrap == Some(true) {
            align.push_str(" wrapText=\"1\"");
        }
        if s.shrink == Some(true) {
            align.push_str(" shrinkToFit=\"1\"");
        }
        match s.read_order.as_deref() {
            Some("ltr") => align.push_str(" readingOrder=\"1\""),
            Some("rtl") => align.push_str(" readingOrder=\"2\""),
            _ => {}
        }
        if let Some(i) = s.indent.filter(|i| *i > 0.0) {
            let _ = write!(align, " indent=\"{}\"", i.round() as i64);
        }
        if let Some(r) = s.rotate.filter(|r| *r != 0.0) {
            let v = if r == 255.0 {
                255
            } else if r < 0.0 {
                (90.0 - r.max(-90.0)) as i64
            } else {
                r.min(90.0) as i64
            };
            let _ = write!(align, " textRotation=\"{v}\"");
        }
        let mut prot = String::new();
        if s.locked == Some(false) {
            prot.push_str(" locked=\"0\"");
        }
        if s.hidden == Some(true) {
            prot.push_str(" hidden=\"1\"");
        }
        let mut xf = format!("<xf numFmtId=\"{fmt}\" fontId=\"{font}\" fillId=\"{fill}\" borderId=\"{border}\" xfId=\"0\"");
        if fmt != 0 {
            xf.push_str(" applyNumberFormat=\"1\"");
        }
        if font != 0 {
            xf.push_str(" applyFont=\"1\"");
        }
        if fill != 0 {
            xf.push_str(" applyFill=\"1\"");
        }
        if border != 0 {
            xf.push_str(" applyBorder=\"1\"");
        }
        if !align.is_empty() {
            xf.push_str(" applyAlignment=\"1\"");
        }
        if !prot.is_empty() {
            xf.push_str(" applyProtection=\"1\"");
        }
        if align.is_empty() && prot.is_empty() {
            xf.push_str("/>");
        } else {
            xf.push('>');
            if !align.is_empty() {
                let _ = write!(xf, "<alignment{align}/>");
            }
            if !prot.is_empty() {
                let _ = write!(xf, "<protection{prot}/>");
            }
            xf.push_str("</xf>");
        }
        self.xfs.push(xf);
    }

    pub(super) fn add_dxf(&mut self, s: &Style) -> usize {
        let d = self.dxf(s, "");
        intern(&mut self.dxfs, d)
    }

    /// A differential format; `align`: its alignment element.
    fn dxf(&mut self, s: &Style, align: &str) -> String {
        let mut d = String::from("<dxf>");
        let font = font_parts(s, true);
        if !font.is_empty() {
            let _ = write!(d, "<font>{font}</font>");
        }
        if let Some(code) = &s.num_fmt {
            let id = self.fmt_id(code);
            let _ = write!(d, "<numFmt numFmtId=\"{id}\" formatCode=\"{}\"/>", xml_escape(code));
        }
        if let Some(c) = &s.fill {
            let _ = write!(d, "<fill><patternFill patternType=\"solid\"><fgColor rgb=\"{0}\"/><bgColor rgb=\"{0}\"/></patternFill></fill>", argb(c));
        }
        d.push_str(align);
        if let Some(b) = &s.border {
            if !b.is_empty() {
                d.push_str(&border_xml(b));
            }
        }
        d.push_str("</dxf>");
        d
    }

    fn xml(&self) -> String {
        let mut x = String::from(XML_HEAD);
        let _ = write!(x, "<styleSheet xmlns=\"{NS_MAIN}\">");
        if !self.fmts.is_empty() {
            let _ = write!(x, "<numFmts count=\"{}\">", self.fmts.len());
            for (id, code) in &self.fmts {
                let _ = write!(x, "<numFmt numFmtId=\"{id}\" formatCode=\"{}\"/>", xml_escape(code));
            }
            x.push_str("</numFmts>");
        }
        let _ = write!(x, "<fonts count=\"{}\">{}</fonts>", self.fonts.len(), self.fonts.concat());
        let _ = write!(x, "<fills count=\"{}\">{}</fills>", self.fills.len(), self.fills.concat());
        let _ = write!(x, "<borders count=\"{}\">{}</borders>", self.borders.len(), self.borders.concat());
        let _ = write!(
            x,
            "<cellStyleXfs count=\"{}\"><xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\"/>{}</cellStyleXfs>",
            1 + self.style_xfs.len(),
            self.style_xfs.concat()
        );
        let _ = write!(x, "<cellXfs count=\"{}\">{}</cellXfs>", self.xfs.len(), self.xfs.concat());
        let _ = write!(
            x,
            "<cellStyles count=\"{}\"><cellStyle name=\"Normal\" xfId=\"0\" builtinId=\"0\"/>{}</cellStyles>",
            1 + self.cell_styles.len(),
            self.cell_styles.concat()
        );
        let _ = write!(x, "<dxfs count=\"{}\">{}</dxfs>", self.dxfs.len(), self.dxfs.concat());
        if self.table_styles.is_empty() {
            x.push_str("<tableStyles count=\"0\" defaultTableStyle=\"TableStyleMedium2\" defaultPivotStyle=\"PivotStyleLight16\"/>");
        } else {
            x.push_str(&self.table_styles);
        }
        x.push_str("</styleSheet>");
        x
    }
}

#[derive(Default)]
struct Strings {
    list: Vec<String>,
    map: HashMap<String, usize>,
    rich: HashMap<usize, String>,
    count: usize,
}

impl Strings {
    fn add(&mut self, s: &str) -> usize {
        self.count += 1;
        if let Some(&i) = self.map.get(s) {
            return i;
        }
        self.list.push(s.to_string());
        self.map.insert(s.to_string(), self.list.len() - 1);
        self.list.len() - 1
    }
    /// A text with its own body (phonetic runs): never shared with another one.
    fn add_body(&mut self, body: String) -> usize {
        self.count += 1;
        self.rich.insert(self.list.len(), body);
        self.list.push(String::new());
        self.list.len() - 1
    }
    /// A text whose parts look different: never shared with another one.
    fn add_rich(&mut self, parts: &[(String, Style)]) -> usize {
        self.count += 1;
        let xml: String = parts.iter().map(|(t, s)| format!("<r><rPr>{}</rPr><t xml:space=\"preserve\">{}</t></r>", run_props(s), xml_escape(t))).collect();
        self.rich.insert(self.list.len(), xml);
        self.list.push(String::new());
        self.list.len() - 1
    }
    fn xml(&self) -> String {
        let mut x = String::from(XML_HEAD);
        let _ = write!(x, "<sst xmlns=\"{NS_MAIN}\" count=\"{}\" uniqueCount=\"{}\">", self.count, self.list.len());
        for (i, s) in self.list.iter().enumerate() {
            if let Some(r) = self.rich.get(&i) {
                let _ = write!(x, "<si>{r}</si>");
                continue;
            }
            let _ = write!(x, "<si><t xml:space=\"preserve\">{}</t></si>", xml_escape(s));
        }
        x.push_str("</sst>");
        x
    }
}

/// Relationship list of one part.
#[derive(Default)]
pub(super) struct Rels(Vec<(String, String, bool)>, Vec<(String, String, String, bool)>);

impl Rels {
    pub(super) fn add(&mut self, kind: &str, target: &str, external: bool) -> String {
        self.0.push((kind.to_string(), target.to_string(), external));
        format!("rId{}", self.0.len())
    }
    pub(super) fn xml(&self) -> String {
        let mut x = String::from(XML_HEAD);
        let _ = write!(x, "<Relationships xmlns=\"{NS_PKG_REL}\">");
        // Those with an id of their own (shapes), then the numbered ones.
        let own = self.1.iter().map(|(id, k, t, e)| (id.clone(), k, t, e));
        for (id, kind, target, ext) in own.chain(self.0.iter().enumerate().map(|(i, (k, t, e))| (format!("rId{}", i + 1), k, t, e))) {
            let t = if kind.starts_with("http") { kind.clone() } else { format!("{REL}{kind}") };
            let _ = write!(x, "<Relationship Id=\"{id}\" Type=\"{t}\" Target=\"{}\"", xml_escape(target));
            if *ext {
                x.push_str(" TargetMode=\"External\"");
            }
            x.push_str("/>");
        }
        x.push_str("</Relationships>");
        x
    }
}

pub(super) struct Package {
    pub(super) zip: ZipOut,
    overrides: Vec<(String, String)>,
    pub(super) defaults: BTreeMap<String, String>,
}

impl Package {
    pub(super) fn part(&mut self, name: &str, ctype: Option<&str>, text: &str) -> Result<(), String> {
        if let Some(ct) = ctype {
            self.overrides.push((format!("/{name}"), ct.to_string()));
        }
        self.zip.add_text(name, text)
    }
    /// A part that is no text.
    pub(super) fn file(&mut self, name: &str, ctype: &str, data: &[u8]) -> Result<(), String> {
        self.overrides.push((format!("/{name}"), ctype.to_string()));
        self.zip.add(name, data, false)
    }
}

pub(super) fn cv(op: &str) -> &'static str {
    match op {
        "between" => "between",
        "notBetween" => "notBetween",
        "equal" | "=" => "equal",
        "notEqual" | "<>" => "notEqual",
        "greater" | ">" => "greaterThan",
        "less" | "<" => "lessThan",
        "greaterOrEqual" | ">=" => "greaterThanOrEqual",
        "lessOrEqual" | "<=" => "lessThanOrEqual",
        _ => "equal",
    }
}

/// A rule value as an OOXML formula ("10", "=A1" → "A1", "abc" → "\"abc\"").
pub(super) fn rule_formula(v: &str) -> String {
    if let Some(f) = v.strip_prefix('=') {
        return f.to_string();
    }
    if v.trim().parse::<f64>().is_ok() {
        return v.trim().to_string();
    }
    if let Some((n, _)) = crate::numfmt::parse_number_text(v, 2000) {
        return num(n);
    }
    format!("\"{}\"", v.replace('"', "\"\""))
}

/// px offset → (index, offset px) along columns or rows.
fn anchor_xml(sheet: &Sheet, x: f64, y: f64, w: f64, h: f64) -> String {
    super::drawing::markers(&crate::shapes::Grid::of(sheet), x, y, w.max(1.0), h.max(1.0))
}

fn str_cache(items: &[String]) -> String {
    let mut x = format!("<c:strCache><c:ptCount val=\"{}\"/>", items.len());
    for (i, s) in items.iter().enumerate() {
        let _ = write!(x, "<c:pt idx=\"{i}\"><c:v>{}</c:v></c:pt>", xml_escape(s));
    }
    x.push_str("</c:strCache>");
    x
}

fn num_cache(items: &[Option<f64>]) -> String {
    let mut x = format!("<c:numCache><c:formatCode>General</c:formatCode><c:ptCount val=\"{}\"/>", items.len());
    for (i, v) in items.iter().enumerate() {
        if let Some(v) = v {
            let _ = write!(x, "<c:pt idx=\"{i}\"><c:v>{}</c:v></c:pt>", num(*v));
        }
    }
    x.push_str("</c:numCache>");
    x
}

fn chart_xml(chart: &crate::model::Chart, series: &[Series], sheet_name: &str) -> String {
    let family = chart_family(&chart.kind);
    let stacked = chart.kind.ends_with("Stacked");
    let colors: Vec<String> = chart.colors.clone().unwrap_or_default();
    let mut ser_xml = String::new();
    for (i, s) in series.iter().enumerate() {
        let _ = write!(ser_xml, "<c:ser><c:idx val=\"{i}\"/><c:order val=\"{i}\"/>");
        match s.name_f(sheet_name) {
            Some(r) => {
                let _ = write!(
                    ser_xml,
                    "<c:tx><c:strRef><c:f>{}</c:f>{}</c:strRef></c:tx>",
                    xml_escape(&r),
                    str_cache(std::slice::from_ref(&s.name))
                );
            }
            None => {
                let _ = write!(ser_xml, "<c:tx><c:v>{}</c:v></c:tx>", xml_escape(&s.name));
            }
        }
        if let Some(c) = colors.get(i) {
            let fill = format!("<a:solidFill><a:srgbClr val=\"{}\"/></a:solidFill>", rgb6(c));
            if family == "line" || family == "scatter" || family == "radar" {
                let _ = write!(ser_xml, "<c:spPr><a:ln w=\"28575\">{fill}</a:ln></c:spPr>");
            } else {
                let _ = write!(ser_xml, "<c:spPr>{fill}</c:spPr>");
            }
        }
        match family {
            "bar" => ser_xml.push_str("<c:invertIfNegative val=\"0\"/>"),
            "line" | "radar" => {
                if chart.kind != "lineMarkers" {
                    ser_xml.push_str("<c:marker><c:symbol val=\"none\"/></c:marker>");
                }
            }
            "scatter" => ser_xml.push_str("<c:marker><c:symbol val=\"circle\"/><c:size val=\"5\"/></c:marker>"),
            _ => {}
        }
        let (cat_tag, val_tag) = if family == "scatter" { ("c:xVal", "c:yVal") } else { ("c:cat", "c:val") };
        match s.cat_f(sheet_name) {
            Some(r) => {
                let f = xml_escape(&r);
                match &s.cat_nums {
                    Some(nums) if nums.iter().all(|n| n.is_some()) && !nums.is_empty() => {
                        let _ = write!(ser_xml, "<{cat_tag}><c:numRef><c:f>{f}</c:f>{}</c:numRef></{cat_tag}>", num_cache(nums));
                    }
                    _ => {
                        let _ = write!(ser_xml, "<{cat_tag}><c:strRef><c:f>{f}</c:f>{}</c:strRef></{cat_tag}>", str_cache(&s.cats));
                    }
                }
            }
            None => {
                let _ = write!(ser_xml, "<{cat_tag}><c:strLit><c:ptCount val=\"{}\"/>", s.cats.len());
                for (k, c) in s.cats.iter().enumerate() {
                    let _ = write!(ser_xml, "<c:pt idx=\"{k}\"><c:v>{}</c:v></c:pt>", xml_escape(c));
                }
                let _ = write!(ser_xml, "</c:strLit></{cat_tag}>");
            }
        }
        ser_xml.push_str(&super::chartx::val_xml(s, sheet_name, val_tag));
        if family == "line" || family == "scatter" {
            ser_xml.push_str("<c:smooth val=\"0\"/>");
        }
        ser_xml.push_str("</c:ser>");
    }
    let axes = "<c:axId val=\"500000001\"/><c:axId val=\"500000002\"/>";
    let grouping = if stacked { "stacked" } else if family == "bar" { "clustered" } else { "standard" };
    let plot = match family {
        "bar" => format!(
            "<c:barChart><c:barDir val=\"{}\"/><c:grouping val=\"{grouping}\"/><c:varyColors val=\"0\"/>{ser_xml}<c:gapWidth val=\"150\"/>{}{axes}</c:barChart>",
            if chart.kind.starts_with("bar") { "bar" } else { "col" },
            if stacked { "<c:overlap val=\"100\"/>" } else { "" }
        ),
        "line" => format!(
            "<c:lineChart><c:grouping val=\"standard\"/><c:varyColors val=\"0\"/>{ser_xml}<c:marker val=\"1\"/>{axes}</c:lineChart>"
        ),
        "area" => format!("<c:areaChart><c:grouping val=\"{grouping}\"/><c:varyColors val=\"0\"/>{ser_xml}{axes}</c:areaChart>"),
        "pie" => format!("<c:pieChart><c:varyColors val=\"1\"/>{ser_xml}<c:firstSliceAng val=\"0\"/></c:pieChart>"),
        "doughnut" => {
            format!("<c:doughnutChart><c:varyColors val=\"1\"/>{ser_xml}<c:firstSliceAng val=\"0\"/><c:holeSize val=\"50\"/></c:doughnutChart>")
        }
        "scatter" => format!("<c:scatterChart><c:scatterStyle val=\"lineMarker\"/><c:varyColors val=\"0\"/>{ser_xml}{axes}</c:scatterChart>"),
        _ => format!("<c:radarChart><c:radarStyle val=\"marker\"/><c:varyColors val=\"0\"/>{ser_xml}{axes}</c:radarChart>"),
    };
    let common = "<c:majorTickMark val=\"out\"/><c:minorTickMark val=\"none\"/><c:tickLblPos val=\"nextTo\"/>";
    let axis_xml = match family {
        "pie" | "doughnut" => String::new(),
        "scatter" => format!(
            "<c:valAx><c:axId val=\"500000001\"/><c:scaling><c:orientation val=\"minMax\"/></c:scaling><c:delete val=\"0\"/><c:axPos val=\"b\"/>\
             <c:numFmt formatCode=\"General\" sourceLinked=\"1\"/>{common}<c:crossAx val=\"500000002\"/><c:crosses val=\"autoZero\"/><c:crossBetween val=\"midCat\"/></c:valAx>\
             <c:valAx><c:axId val=\"500000002\"/><c:scaling><c:orientation val=\"minMax\"/></c:scaling><c:delete val=\"0\"/><c:axPos val=\"l\"/><c:majorGridlines/>\
             <c:numFmt formatCode=\"General\" sourceLinked=\"1\"/>{common}<c:crossAx val=\"500000001\"/><c:crosses val=\"autoZero\"/><c:crossBetween val=\"midCat\"/></c:valAx>"
        ),
        _ => {
            let horizontal = chart.kind.starts_with("bar");
            let (cat_pos, val_pos) = if horizontal { ("l", "b") } else { ("b", "l") };
            format!(
                "<c:catAx><c:axId val=\"500000001\"/><c:scaling><c:orientation val=\"minMax\"/></c:scaling><c:delete val=\"0\"/><c:axPos val=\"{cat_pos}\"/>\
                 <c:numFmt formatCode=\"General\" sourceLinked=\"1\"/>{common}<c:crossAx val=\"500000002\"/><c:crosses val=\"autoZero\"/><c:auto val=\"1\"/>\
                 <c:lblAlgn val=\"ctr\"/><c:lblOffset val=\"100\"/><c:noMultiLvlLbl val=\"0\"/></c:catAx>\
                 <c:valAx><c:axId val=\"500000002\"/><c:scaling><c:orientation val=\"minMax\"/></c:scaling><c:delete val=\"0\"/><c:axPos val=\"{val_pos}\"/><c:majorGridlines/>\
                 <c:numFmt formatCode=\"General\" sourceLinked=\"1\"/>{common}<c:crossAx val=\"500000001\"/><c:crosses val=\"autoZero\"/><c:crossBetween val=\"{}\"/></c:valAx>",
                if family == "area" { "midCat" } else { "between" }
            )
        }
    };
    let title = if chart.title.is_empty() {
        "<c:autoTitleDeleted val=\"1\"/>".to_string()
    } else {
        format!(
            "<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>{}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val=\"0\"/></c:title><c:autoTitleDeleted val=\"0\"/>",
            xml_escape(&chart.title)
        )
    };
    let legend = match chart.legend.as_str() {
        "none" => String::new(),
        pos => format!(
            "<c:legend><c:legendPos val=\"{}\"/><c:overlay val=\"0\"/></c:legend>",
            match pos {
                "bottom" => "b",
                "top" => "t",
                "left" => "l",
                _ => "r",
            }
        ),
    };
    format!(
        "{XML_HEAD}<c:chartSpace xmlns:c=\"{NS_C}\" xmlns:a=\"{NS_A}\" xmlns:r=\"{NS_R}\"><c:roundedCorners val=\"0\"/>\
         <c:chart>{title}<c:plotArea><c:layout/>{plot}{axis_xml}</c:plotArea>{legend}<c:plotVisOnly val=\"1\"/><c:dispBlanksAs val=\"gap\"/></c:chart></c:chartSpace>"
    )
}

fn error_ok(e: ErrKind) -> bool {
    !matches!(e, ErrKind::Circ)
}

/// A drawing whose one chart fills the sheet: it has a place on the page, not between cells.
fn whole_page(drawing: &str) -> String {
    let (Some(a), Some(b)) = (drawing.find("<xdr:from>"), drawing.rfind("</xdr:to>")) else { return drawing.to_string() };
    format!("{}<xdr:pos x=\"0\" y=\"0\"/><xdr:ext cx=\"9144000\" cy=\"5905500\"/>{}", &drawing[..a], &drawing[b + "</xdr:to>".len()..]).replace("twoCellAnchor", "absoluteAnchor")
}

/// The part of a chart sheet; `drawing`: the relation of its drawing.
fn chart_sheet_xml(sheet: &Sheet, active: bool, drawing: &str) -> String {
    let mut x = format!("{XML_HEAD}<chartsheet xmlns=\"{NS_MAIN}\" xmlns:r=\"{NS_R}\">");
    let code = sheet.misc.code_name.as_ref().map(|c| format!(" codeName=\"{}\"", xml_escape(c))).unwrap_or_default();
    let color = sheet.color.as_ref().map(|c| format!("<tabColor rgb=\"{}\"/>", argb(c))).unwrap_or_default();
    let zoom = (sheet.zoom * 100.0).round().clamp(10.0, 400.0);
    let _ = write!(x, "<sheetPr{code}>{color}</sheetPr><sheetViews><sheetView{}{} workbookViewId=\"0\" zoomToFit=\"1\"/></sheetViews>", if active { " tabSelected=\"1\"" } else { "" }, if zoom == 100.0 { String::new() } else { format!(" zoomScale=\"{zoom}\"") });
    if let Some(p) = &sheet.protection {
        x.push_str(&features::chart_sheet_protection_xml(p));
    }
    x.push_str(&crate::pagefiles::xlsx_chart_page_xml(sheet));
    let _ = write!(x, "<drawing r:id=\"{drawing}\"/></chartsheet>");
    x
}

pub fn write(wb: &Workbook) -> Result<Vec<u8>, String> {
    let mut pkg = Package { zip: ZipOut::new(), overrides: Vec::new(), defaults: BTreeMap::new() };
    let mut st = StyleTable::new();
    for s in &wb.styles.list {
        st.add_xf(s);
    }
    misc_write::named_styles(&mut st, wb);
    let links = book_links::BookLinks::of(&wb.doc);
    let mut sst = Strings::default();
    let mut wb_rels = Rels::default();
    let mut pics = super::cellpics::CellPics::default();
    let mut sheets_xml = String::new();
    let mut defined = String::new();
    let (mut n_drawing, mut n_chart, mut n_comments, mut n_object) = (0usize, 0usize, 0usize, 0usize);
    let mut n_table = 0usize;
    let mut n_pivot = 0usize;
    let slicers = links_write::plan(&wb.doc);
    // The caches of the pivot tables (linked from the book); every table names its own.
    let (pivot_plan, caches) = pivot_write::plan(&wb.doc, &wb.styles, &|si, pi| links_write::pivot_fields(&slicers, si, pi));
    let mut cache_defs: Vec<String> = Vec::new();
    for (i, c) in caches.iter().enumerate() {
        let n = i + 1;
        let (def, records) = pivot_write::cache_parts(c, &wb.doc, n);
        pkg.part(&format!("xl/pivotCache/pivotCacheDefinition{n}.xml"), Some(features::CT_PIVOT_DEF), &def)?;
        pkg.part(&format!("xl/pivotCache/pivotCacheRecords{n}.xml"), Some(features::CT_PIVOT_RECORDS), &records)?;
        let mut crels = Rels::default();
        crels.add("pivotCacheRecords", &format!("pivotCacheRecords{n}.xml"), false);
        pkg.part(&format!("xl/pivotCache/_rels/pivotCacheDefinition{n}.xml.rels"), None, &crels.xml())?;
        cache_defs.push(def);
    }
    let mut n_slicer = 0usize;
    let mut connections = links_write::Connections::new(&wb.doc);
    let active = wb.doc.active.min(wb.doc.sheets.len().saturating_sub(1));

    for (si, sheet) in wb.doc.sheets.iter().enumerate() {
        let sheet: &Sheet = sheet;
        let many = |n: &str| crate::links::many_cells(&wb.doc, si, n);
        // A sheet that is one chart is a part of its own kind.
        let chart_sheet = sheet.misc.view.chart && sheet.charts.len() == 1;
        let (folder, part_kind) = if chart_sheet { ("chartsheets", "chartsheet") } else { ("worksheets", "worksheet") };
        let path = format!("xl/{folder}/sheet{}.xml", si + 1);
        let rid = wb_rels.add(part_kind, &format!("{folder}/sheet{}.xml", si + 1), false);
        let _ = write!(
            sheets_xml,
            "<sheet name=\"{}\" sheetId=\"{}\"{} r:id=\"{rid}\"/>",
            xml_escape(&sheet.name),
            si + 1,
            if sheet.hidden { " state=\"hidden\"" } else { "" }
        );
        let mut rels = Rels::default();
        let mut x = String::from(XML_HEAD);
        let _ = write!(x, "<worksheet xmlns=\"{NS_MAIN}\" xmlns:r=\"{NS_R}\">");
        // sheetPr
        let has_filter = sheet.filter.is_some();
        let outline_pr = !sheet.summary_below || !sheet.summary_right;
        if sheet.color.is_some() || has_filter || outline_pr || sheet.page.fit || sheet.misc.code_name.is_some() {
            x.push_str("<sheetPr");
            if let Some(code) = &sheet.misc.code_name {
                let _ = write!(x, " codeName=\"{}\"", xml_escape(code));
            }
            if has_filter && sheet.filter.as_ref().is_some_and(|f| !f.columns.is_empty()) {
                x.push_str(" filterMode=\"1\"");
            }
            let mut inner = String::new();
            if let Some(c) = &sheet.color {
                let _ = write!(inner, "<tabColor rgb=\"{}\"/>", argb(c));
            }
            if outline_pr {
                let _ = write!(
                    inner,
                    "<outlinePr summaryBelow=\"{}\" summaryRight=\"{}\"/>",
                    u8::from(sheet.summary_below),
                    u8::from(sheet.summary_right)
                );
            }
            inner.push_str(crate::pagefiles::xlsx_sheet_pr(sheet));
            if inner.is_empty() {
                x.push_str("/>");
            } else {
                let _ = write!(x, ">{inner}</sheetPr>");
            }
        }
        let (rows, cols) = sheet.extent();
        let dim = if rows == 0 || cols == 0 { "A1".to_string() } else { Rect::new(0, 0, rows - 1, cols - 1).a1() };
        let _ = write!(x, "<dimension ref=\"{dim}\"/>");
        // sheetViews
        x.push_str("<sheetViews><sheetView");
        if si == active {
            x.push_str(" tabSelected=\"1\"");
        }
        if !sheet.gridlines {
            x.push_str(" showGridLines=\"0\"");
        }
        if sheet.show_formulas {
            x.push_str(" showFormulas=\"1\"");
        }
        x.push_str(&super::views::sheet_attrs(&sheet.misc.view));
        let zoom = (sheet.zoom * 100.0).round() as i64;
        if zoom != 100 && zoom > 0 {
            let _ = write!(x, " zoomScale=\"{}\" zoomScaleNormal=\"{}\"", zoom.clamp(10, 400), zoom.clamp(10, 400));
        }
        x.push_str(" workbookViewId=\"0\"");
        let (fr, fc) = sheet.freeze;
        if fr > 0 || fc > 0 {
            let pane = match (fr > 0, fc > 0) {
                (true, true) => "bottomRight",
                (true, false) => "bottomLeft",
                _ => "topRight",
            };
            x.push('>');
            x.push_str("<pane");
            if fc > 0 {
                let _ = write!(x, " xSplit=\"{fc}\"");
            }
            if fr > 0 {
                let _ = write!(x, " ySplit=\"{fr}\"");
            }
            let _ = write!(x, " topLeftCell=\"{}\" activePane=\"{pane}\" state=\"frozen\"/>", cell_name(fr, fc));
            let _ = write!(x, "<selection pane=\"{pane}\" activeCell=\"{0}\" sqref=\"{0}\"/>", cell_name(fr, fc));
            x.push_str("</sheetView></sheetViews>");
        } else {
            x.push_str("/></sheetViews>");
        }
        let max_level = |m: &BTreeMap<u32, u8>| m.values().copied().max().unwrap_or(0);
        let (lr, lc) = (max_level(&sheet.row_levels), max_level(&sheet.col_levels));
        let _ = write!(
            x,
            "<sheetFormatPr defaultColWidth=\"{}\" defaultRowHeight=\"{}\" customHeight=\"1\"{}{}/>",
            width_chars(sheet.default_col_width),
            px_to_pt(sheet.default_row_height),
            if lr > 0 { format!(" outlineLevelRow=\"{lr}\"") } else { String::new() },
            if lc > 0 { format!(" outlineLevelCol=\"{lc}\"") } else { String::new() }
        );
        // cols: runs of equal width / hidden state.
        let mut col_keys: Vec<u32> =
            sheet.col_widths.keys().chain(sheet.hidden_cols.iter()).chain(sheet.col_levels.keys()).chain(sheet.collapsed_cols.iter()).chain(sheet.col_styles.keys()).copied().collect();
        col_keys.sort_unstable();
        col_keys.dedup();
        if !col_keys.is_empty() {
            x.push_str("<cols>");
            let mut i = 0;
            while i < col_keys.len() {
                let c = col_keys[i];
                let w = sheet.col_width(c);
                let hid = sheet.hidden_cols.contains(&c);
                let level = sheet.col_levels.get(&c).copied().unwrap_or(0);
                let coll = sheet.collapsed_cols.contains(&c);
                let mut j = i;
                while j + 1 < col_keys.len()
                    && col_keys[j + 1] == col_keys[j] + 1
                    && sheet.col_width(col_keys[j + 1]) == w
                    && sheet.hidden_cols.contains(&col_keys[j + 1]) == hid
                    && sheet.col_levels.get(&col_keys[j + 1]).copied().unwrap_or(0) == level
                    && sheet.collapsed_cols.contains(&col_keys[j + 1]) == coll
                    && sheet.col_styles.get(&col_keys[j + 1]) == sheet.col_styles.get(&c)
                {
                    j += 1;
                }
                let _ = write!(
                    x,
                    "<col min=\"{}\" max=\"{}\" width=\"{}\"{}{}{}{}{}/>",
                    c + 1,
                    col_keys[j] + 1,
                    width_chars(w),
                    sheet.col_styles.get(&c).filter(|s| **s != 0).map_or(String::new(), |s| format!(" style=\"{s}\"")),
                    if sheet.col_widths.contains_key(&c) { " customWidth=\"1\"" } else { "" },
                    if hid { " hidden=\"1\"" } else { "" },
                    if level > 0 { format!(" outlineLevel=\"{level}\"") } else { String::new() },
                    if coll { " collapsed=\"1\"" } else { "" }
                );
                i = j + 1;
            }
            x.push_str("</cols>");
        }
        // sheetData
        let mut row_keys: Vec<u32> = sheet.cells.keys().map(|k| k.0).collect();
        row_keys.extend(sheet.row_heights.keys());
        row_keys.extend(sheet.hidden_rows.iter());
        row_keys.extend(sheet.filtered_rows.iter());
        row_keys.extend(sheet.row_levels.keys());
        row_keys.extend(sheet.row_styles.keys());
        row_keys.extend(sheet.collapsed_rows.iter());
        // Data tables: the first result cell carries the table.
        let tables: HashMap<(u32, u32), String> = sheet.data_tables.iter().filter_map(features::data_table_f).collect();
        row_keys.extend(tables.keys().map(|k| k.0));
        row_keys.sort_unstable();
        row_keys.dedup();
        x.push_str("<sheetData>");
        for r in row_keys {
            let _ = write!(x, "<row r=\"{}\"", r + 1);
            if let Some(s) = sheet.row_styles.get(&r) {
                let _ = write!(x, " s=\"{s}\" customFormat=\"1\"");
            }
            if let Some(h) = sheet.row_heights.get(&r) {
                let _ = write!(x, " ht=\"{}\" customHeight=\"1\"", px_to_pt(*h));
            }
            if sheet.hidden_rows.contains(&r) || sheet.filtered_rows.contains(&r) {
                x.push_str(" hidden=\"1\"");
            }
            if let Some(l) = sheet.row_levels.get(&r).filter(|l| **l > 0) {
                let _ = write!(x, " outlineLevel=\"{l}\"");
            }
            if sheet.collapsed_rows.contains(&r) {
                x.push_str(" collapsed=\"1\"");
            }
            x.push('>');
            let mut row_cols: Vec<u32> = sheet.cells.range((r, 0)..=(r, u32::MAX)).map(|(&(_, c), _)| c).collect();
            row_cols.extend(tables.keys().filter(|k| k.0 == r).map(|k| k.1));
            row_cols.sort_unstable();
            row_cols.dedup();
            let blank = Cell::default();
            for c in row_cols {
                let cell = sheet.cells.get(&(r, c)).unwrap_or(&blank);
                let a = cell_name(r, c);
                let s = if cell.style != 0 && (cell.style as usize) < wb.styles.list.len() { format!(" s=\"{}\"", cell.style) } else { String::new() };
                if let Some(fxml) = tables.get(&(r, c)) {
                    let (t, v) = match &cell.value {
                        Value::Num(n) => ("", format!("<v>{}</v>", num(*n))),
                        Value::Str(t) => (" t=\"str\"", format!("<v>{}</v>", xml_escape(&crate::value::display_text(t)))),
                        Value::Bool(b) => (" t=\"b\"", format!("<v>{}</v>", u8::from(*b))),
                        Value::Err(e) if error_ok(*e) => (" t=\"e\"", format!("<v>{}</v>", e.text())),
                        _ => ("", String::new()),
                    };
                    let _ = write!(x, "<c r=\"{a}\"{s}{t}>{fxml}{v}</c>");
                    continue;
                }
                if let Some(f) = &cell.formula {
                    let ftext = xml_escape(&links.text(f));
                    let fxml = match cell.spill_size {
                        Some((h, w)) if h * w > 1 && cell.value != Value::Err(ErrKind::Spill) => {
                            format!("<f t=\"array\" ref=\"{}\">{ftext}</f>", Rect::new(r, c, r + h - 1, c + w - 1).a1())
                        }
                        // The older rule would take single cells out of the ranges.
                        _ if formula::legacy::needs_array(f, &many) => format!("<f t=\"array\" ref=\"{a}\">{ftext}</f>"),
                        _ => format!("<f>{ftext}</f>"),
                    };
                    let (t, v) = match &cell.value {
                        Value::Num(n) => ("", format!("<v>{}</v>", num(*n))),
                        Value::Str(t) => (" t=\"str\"", format!("<v>{}</v>", xml_escape(&crate::value::display_text(t)))),
                        Value::Bool(b) => (" t=\"b\"", format!("<v>{}</v>", u8::from(*b))),
                        Value::Err(e) if error_ok(*e) => (" t=\"e\"", format!("<v>{}</v>", e.text())),
                        _ => ("", String::new()),
                    };
                    let _ = write!(x, "<c r=\"{a}\"{s}{t}>{fxml}{v}</c>");
                    continue;
                }
                match &cell.value {
                    Value::Empty => {
                        let _ = write!(x, "<c r=\"{a}\"{s}/>");
                    }
                    Value::Num(n) => {
                        let _ = write!(x, "<c r=\"{a}\"{s}><v>{}</v></c>", num(*n));
                    }
                    Value::Str(t) => {
                        if let Some(vm) = crate::value::image_parts(t).and_then(|p| pics.add(&p)) {
                            let _ = write!(x, "<c r=\"{a}\"{s} t=\"e\" vm=\"{vm}\"><v>#VALUE!</v></c>");
                            continue;
                        }
                        let mut ph = "";
                        let i = match crate::looks::pieces(cell, &wb.styles) {
                            Some(parts) => sst.add_rich(&parts),
                            None => match crate::calcx::xlsx_phonetic(sheet, r, c, &crate::value::display_text(t)) {
                                Some((body, show)) => {
                                    if show {
                                        ph = " ph=\"1\"";
                                    }
                                    sst.add_body(body)
                                }
                                None => sst.add(&crate::value::display_text(t)),
                            },
                        };
                        let _ = write!(x, "<c r=\"{a}\"{s} t=\"s\"{ph}><v>{i}</v></c>");
                    }
                    Value::Bool(b) => {
                        let _ = write!(x, "<c r=\"{a}\"{s} t=\"b\"><v>{}</v></c>", u8::from(*b));
                    }
                    Value::Err(e) => {
                        if error_ok(*e) {
                            let _ = write!(x, "<c r=\"{a}\"{s} t=\"e\"><v>{}</v></c>", e.text());
                        } else {
                            let _ = write!(x, "<c r=\"{a}\"{s}/>");
                        }
                    }
                }
            }
            x.push_str("</row>");
        }
        x.push_str("</sheetData>");
        if let Some(p) = &sheet.protection {
            x.push_str(&features::sheet_protection_xml(p));
        }
        x.push_str(&super::views::open_ranges(&sheet.misc.view));
        x.push_str(&features::scenarios_xml(&sheet.scenarios));
        // autoFilter
        if let Some(f) = &sheet.filter {
            let _ = write!(x, "<autoFilter ref=\"{}\"", f.range.a1());
            if f.columns.is_empty() {
                x.push_str("/>");
            } else {
                x.push('>');
                x.push_str(&super::filters::write(&f.columns, f.range.c1, f.range.c2, wb.now(), &mut |s| st.add_dxf(s)));
                x.push_str("</autoFilter>");
            }
            let _ = write!(
                defined,
                "<definedName name=\"_xlnm._FilterDatabase\" localSheetId=\"{si}\" hidden=\"1\">{}</definedName>",
                xml_escape(&abs_ref(&sheet.name, &f.range))
            );
        }
        if let Some(m) = &sheet.solver {
            defined.push_str(&crate::solver::xlsx_names(&sheet.name, si, m));
        }
        if !sheet.merges.is_empty() {
            let _ = write!(x, "<mergeCells count=\"{}\">", sheet.merges.len());
            for m in &sheet.merges {
                let _ = write!(x, "<mergeCell ref=\"{}\"/>", m.a1());
            }
            x.push_str("</mergeCells>");
        }
        let (rules, new_rules) = super::rules::conditional_xml(sheet, si, &mut st);
        x.push_str(&rules);
        let dvs: Vec<String> = sheet.validation.iter().map(super::rules::validation_xml).filter(|s| !s.is_empty()).collect();
        if !dvs.is_empty() {
            let _ = write!(x, "<dataValidations count=\"{}\">{}</dataValidations>", dvs.len(), dvs.concat());
        }
        let links: Vec<(u32, u32, &String)> =
            sheet.cells.iter().filter_map(|(&(r, c), cell)| cell.link.as_ref().filter(|l| !l.is_empty()).map(|l| (r, c, l))).collect();
        if !links.is_empty() {
            x.push_str("<hyperlinks>");
            for (r, c, l) in links {
                if let Some(loc) = l.strip_prefix('#') {
                    let _ = write!(x, "<hyperlink ref=\"{}\" location=\"{}\" display=\"{}\"/>", cell_name(r, c), xml_escape(loc), xml_escape(loc));
                } else {
                    let id = rels.add("hyperlink", l, true);
                    let _ = write!(x, "<hyperlink ref=\"{}\" r:id=\"{id}\"/>", cell_name(r, c));
                }
            }
            x.push_str("</hyperlinks>");
        }
        x.push_str(&crate::pagefiles::xlsx_page_xml(sheet));
        defined.push_str(&crate::pagefiles::xlsx_names(si, sheet));
        // Legacy shapes: notes (threaded comments get one too), form controls, files as objects.
        let thread_notes = misc_write::thread_notes(sheet);
        let mut notes: Vec<(u32, u32, &crate::model::Note)> =
            sheet.cells.iter().filter_map(|(&(r, c), cell)| cell.note.as_ref().map(|n| (r, c, n))).collect();
        notes.extend(thread_notes.iter().map(|(r, c, n)| (*r, *c, n)));
        notes.sort_by_key(|(r, c, _)| (*r, *c));
        let objects = super::objects::of(sheet);
        if !notes.is_empty() || misc_write::form_controls(sheet) || !objects.is_empty() {
            n_comments += 1;
        }
        let first_object = 1024 * n_comments + notes.len() + sheet.misc.controls.len() + 1;
        // Drawing: charts, slicers, pictures and shapes.
        let mut chart_sheet_drawing = String::new();
        if super::drawing::any(sheet) || !sheet.charts.is_empty() || links_write::any(&slicers, si) {
            n_drawing += 1;
            let dpath = format!("xl/drawings/drawing{n_drawing}.xml");
            let id = rels.add("drawing", &format!("../drawings/drawing{n_drawing}.xml"), false);
            let _ = write!(x, "<drawing r:id=\"{id}\"/>");
            let mut drels = Rels::default();
            let mut d = String::from(XML_HEAD);
            let _ = write!(d, "<xdr:wsDr xmlns:xdr=\"{NS_XDR}\" xmlns:a=\"{NS_A}\" xmlns:r=\"{NS_R}\">");
            let mut shape_id = 1;
            for chart in &sheet.charts {
                n_chart += 1;
                shape_id += 1;
                let series = chart_series(&wb.doc.sheets, sheet, chart, &wb.styles);
                let data_sheet = crate::chartx::home_of(&wb.doc.sheets, sheet, &series);
                let cpath = format!("xl/charts/chart{n_chart}.xml");
                let classic = if super::chartx::extended(chart) { super::chartx::classic_xml(data_sheet, &wb.styles, chart, &series, &sheet.name) } else { chart_xml(chart, &series, &sheet.name) };
                pkg.part(&cpath, Some(CT_CHART), &classic)?;
                let rid = drels.add("chart", &format!("../charts/chart{n_chart}.xml"), false);
                if crate::chartx::is_chartex(&chart.kind) {
                    // The newer chart part, with the classic one as the fallback.
                    let xpath = format!("xl/charts/chartEx{n_chart}.xml");
                    pkg.part(&xpath, Some(super::chartx::CT_CHARTEX), &super::chartx::chartex_xml(data_sheet, &wb.styles, chart, &series, &sheet.name))?;
                    let xrid = drels.add(super::chartx::REL_CHARTEX, &format!("../charts/chartEx{n_chart}.xml"), false);
                    let name = if chart.id.is_empty() { "Chart" } else { &chart.id };
                    let _ = write!(
                        d,
                        "<xdr:twoCellAnchor>{}{}<xdr:clientData/></xdr:twoCellAnchor>",
                        anchor_xml(sheet, chart.x, chart.y, chart.w.max(50.0), chart.h.max(50.0)),
                        super::chartx::chartex_frame(&chart.kind, shape_id, name, &xrid, &rid)
                            .replace("macro=\"\"", &format!("macro=\"{}\"", misc_write::frame_macro(&chart.extra)))
                            .replace("/><xdr:cNvGraphicFramePr/>", &format!("{}/><xdr:cNvGraphicFramePr/>", misc_write::descr(&chart.extra)))
                    );
                    continue;
                }
                let _ = write!(
                    d,
                    "<xdr:twoCellAnchor>{}<xdr:graphicFrame macro=\"{}\"><xdr:nvGraphicFramePr><xdr:cNvPr id=\"{shape_id}\" name=\"{}\"{}/><xdr:cNvGraphicFramePr/>\
                     </xdr:nvGraphicFramePr><xdr:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"0\" cy=\"0\"/></xdr:xfrm><a:graphic>\
                     <a:graphicData uri=\"{NS_C}\"><c:chart xmlns:c=\"{NS_C}\" r:id=\"{rid}\"/></a:graphicData></a:graphic></xdr:graphicFrame>\
                     <xdr:clientData/></xdr:twoCellAnchor>",
                    anchor_xml(sheet, chart.x, chart.y, chart.w.max(50.0), chart.h.max(50.0)),
                    misc_write::frame_macro(&chart.extra),
                    xml_escape(if chart.id.is_empty() { "Chart" } else { &chart.id }),
                    misc_write::descr(&chart.extra)
                );
            }
            d.push_str(&links_write::frames(&slicers, si, sheet, &mut shape_id));
            let (shapes, parts) = super::drawing::anchors(wb, si, sheet, shape_id as u32, first_object);
            d.push_str(&shapes);
            for (name, bytes) in &parts.media {
                pkg.zip.add(&format!("xl/media/{name}"), bytes, false)?;
                pkg.defaults.insert(name.rsplit('.').next().unwrap_or("png").to_string(), crate::util::image_mime(bytes).to_string());
            }
            let tag = format!("s{}x", si + 1);
            for (i, xml) in parts.charts.iter().enumerate() {
                pkg.part(&format!("xl/charts/chart{tag}{}.xml", i + 1), Some(CT_CHART), xml)?;
            }
            for (path, ct, xml) in super::drawing::diagram_parts(&parts, &tag) {
                pkg.part(&path, Some(ct), &xml)?;
            }
            drels.1 = parts.rels;
            if chart_sheet {
                d = whole_page(&d);
                chart_sheet_drawing = id;
            }
            d.push_str("</xdr:wsDr>");
            pkg.part(&dpath, Some(CT_DRAWING), &d)?;
            if !drels.0.is_empty() || !drels.1.is_empty() {
                pkg.part(&format!("xl/drawings/_rels/drawing{n_drawing}.xml.rels"), None, &drels.xml())?;
            }
        }
        // Notes: comments part + legacy shapes so they show.
        if !notes.is_empty() {
            let mut authors: Vec<String> = Vec::new();
            let mut list = String::new();
            for (r, c, n) in &notes {
                let a = intern(&mut authors, n.author.clone());
                let _ = write!(
                    list,
                    "<comment ref=\"{}\" authorId=\"{a}\"><text><r><t xml:space=\"preserve\">{}</t></r></text></comment>",
                    cell_name(*r, *c),
                    xml_escape(&n.text)
                );
            }
            let auth: String = authors.iter().map(|a| format!("<author>{}</author>", xml_escape(a))).collect();
            let cx = format!("{XML_HEAD}<comments xmlns=\"{NS_MAIN}\"><authors>{auth}</authors><commentList>{list}</commentList></comments>");
            pkg.part(&format!("xl/comments{n_comments}.xml"), Some(CT_COMMENTS), &cx)?;
            rels.add("comments", &format!("../comments{n_comments}.xml"), false);
        }
        let objects = super::objects::write(&mut pkg, &mut rels, sheet, &objects, first_object, &mut n_object)?;
        if !notes.is_empty() || misc_write::form_controls(sheet) || !objects.vml.is_empty() {
            let vid = rels.add("vmlDrawing", &format!("../drawings/vmlDrawing{n_comments}.vml"), false);
            pkg.defaults.insert("vml".into(), "application/vnd.openxmlformats-officedocument.vmlDrawing".into());
            let mut v = vml(&notes, n_comments);
            v.insert_str(v.len() - "</xml>".len(), &(misc_write::control_shapes(sheet, n_comments, notes.len()) + &objects.vml));
            pkg.zip.add_text(&format!("xl/drawings/vmlDrawing{n_comments}.vml"), &v)?;
            if !objects.vml.is_empty() {
                pkg.zip.add_text(&format!("xl/drawings/_rels/vmlDrawing{n_comments}.vml.rels"), &objects.rels.xml())?;
            }
            let _ = write!(x, "<legacyDrawing r:id=\"{vid}\"/>");
        }
        x.push_str(&super::views::write_pictures(&mut pkg, &mut rels, &sheet.misc.view, si + 1)?);
        if let Some((mime, bytes)) = sheet.misc.view.background.as_deref().and_then(crate::util::parse_data_url) {
            let e = crate::util::extension_of_mime(&mime);
            pkg.zip.add(&format!("xl/media/background{}.{e}", si + 1), &bytes, false)?;
            pkg.defaults.insert(e.to_string(), mime.clone());
            let id = rels.add("image", &format!("../media/background{}.{e}", si + 1), false);
            let _ = write!(x, "<picture r:id=\"{id}\"/>");
        }
        x.push_str(&objects.xml);
        misc_write::threaded_part(&mut pkg, &mut rels, sheet, si + 1)?;
        // Formatted tables: one part each, listed in <tableParts>.
        if !sheet.tables.is_empty() {
            let mut ids = Vec::new();
            for t in &sheet.tables {
                n_table += 1;
                pkg.part(&format!("xl/tables/table{n_table}.xml"), Some(super::tables::CT_TABLE), &super::tables::table_xml(t, n_table, wb.now(), &mut |s| st.add_dxf(s)))?;
                ids.push(rels.add("table", &format!("../tables/table{n_table}.xml"), false));
            }
            let _ = write!(x, "<tableParts count=\"{}\">", ids.len());
            for id in ids {
                let _ = write!(x, "<tablePart r:id=\"{id}\"/>");
            }
            x.push_str("</tableParts>");
        }
        let mut ext = new_rules;
        ext.push_str(&features::sparklines_ext(sheet));
        ext.push_str(&links_write::sheet_parts(&mut pkg, &mut rels, &slicers, si, &mut n_slicer)?);
        if !ext.is_empty() {
            let _ = write!(x, "<extLst>{ext}</extLst>");
        }
        // Pivot tables: the table part (linked from the sheet) and its cache (linked from the book).
        defined.push_str(&connections.sheet(&mut pkg, &mut rels, si, sheet)?);
        for t in pivot_plan.iter().filter(|t| t.sheet == si) {
            let p = &sheet.pivots[t.index];
            let cache = &caches[t.cache - 1];
            n_pivot += 1;
            let (n, c) = (n_pivot, t.cache);
            let mut formats: HashMap<u32, String> = HashMap::new();
            let table = pivot_write::table_xml(cache, p, c, &t.name, wb.lang.starts_with("ko"), &mut |code| {
                let id = st.fmt_id(code);
                formats.insert(id, code.to_string());
                id
            });
            let table = pivot_write::with_own(table, &cache_defs[c - 1], n, p, &|id| formats.get(&id).cloned());
            pkg.part(&format!("xl/pivotTables/pivotTable{n}.xml"), Some(features::CT_PIVOT_TABLE), &table)?;
            let mut trels = Rels::default();
            trels.add("pivotCacheDefinition", &format!("../pivotCache/pivotCacheDefinition{c}.xml"), false);
            pkg.part(&format!("xl/pivotTables/_rels/pivotTable{n}.xml.rels"), None, &trels.xml())?;
            rels.add("pivotTable", &format!("../pivotTables/pivotTable{n}.xml"), false);
        }
        x.push_str("</worksheet>");
        if chart_sheet {
            x = chart_sheet_xml(sheet, si == active, &chart_sheet_drawing);
        }
        pkg.part(&path, Some(if chart_sheet { CT_CHART_SHEET } else { CT_SHEET }), &x)?;
        if !rels.0.is_empty() {
            pkg.part(&format!("xl/{folder}/_rels/sheet{}.xml.rels", si + 1), None, &rels.xml())?;
        }
    }

    let (slicer_names, wb_ext) = links_write::cache_parts(&mut pkg, &mut wb_rels, &wb.doc, &slicers, &pivot_plan, &caches)?;
    defined.push_str(&slicer_names);
    connections.finish(&mut pkg, &mut wb_rels)?;
    pics.finish(&mut pkg, &mut wb_rels)?;
    for n in &wb.doc.names {
        let mut a = String::new();
        if let Some(s) = &n.scope {
            let Some(i) = wb.doc.sheet_index(s) else { continue };
            let _ = write!(a, " localSheetId=\"{i}\"");
        }
        if !n.comment.is_empty() {
            let _ = write!(a, " comment=\"{}\"", xml_escape(&n.comment));
        }
        let refers = n.expr.as_deref().map_or_else(|| n.refers.clone(), |e| links.text(e));
        let _ = write!(defined, "<definedName name=\"{}\"{a}>{}</definedName>", xml_escape(&n.name), xml_escape(&refers));
    }
    let linked = links.parts(&mut pkg, &mut wb_rels)?;
    let mut w = String::from(XML_HEAD);
    let _ = write!(
        w,
        "<workbook xmlns=\"{NS_MAIN}\" xmlns:r=\"{NS_R}\"><workbookPr{}/>{}<bookViews><workbookView xWindow=\"0\" yWindow=\"0\" windowWidth=\"28800\" windowHeight=\"12300\" activeTab=\"{active}\"/></bookViews>\
         <sheets>{sheets_xml}</sheets>{linked}",
        crate::misc::book(&wb.doc).and_then(|b| b.code_name.as_ref()).map(|c| format!(" codeName=\"{}\"", xml_escape(c))).unwrap_or_default(),
        wb.doc.protection.as_ref().map(features::book_protection_xml).unwrap_or_default()
    );
    if !defined.is_empty() {
        let _ = write!(w, "<definedNames>{defined}</definedNames>");
    }
    let own_book = crate::misc::book(&wb.doc);
    w.push_str(&book_links::calc_xml(&crate::misc::calc(&wb.doc), own_book.is_some_and(|b| b.r1c1)));
    if !caches.is_empty() {
        w.push_str("<pivotCaches>");
        for n in 1..=caches.len() {
            let rid = wb_rels.add("pivotCacheDefinition", &format!("pivotCache/pivotCacheDefinition{n}.xml"), false);
            let _ = write!(w, "<pivotCache cacheId=\"{n}\" r:id=\"{rid}\"/>");
        }
        w.push_str("</pivotCaches>");
    }
    let wb_ext = wb_ext + &super::views::named_ext(own_book.map_or(&[][..], |b| &b.views)) + &super::devext::ext(&wb.doc);
    // The change history: the parts of the format, and what they cannot say.
    let st_cell = std::cell::RefCell::new(&mut st);
    let journal = super::revisions::write(&mut super::revisions::Book {
        doc: &wb.doc,
        styles: &wb.styles,
        tz: wb.tz_minutes,
        formula: &|e| links.text(e),
        format_id: &mut |code| st_cell.borrow_mut().fmt_id(code),
        look: &mut |s| {
            let word = |name: &str, v: Option<String>| v.map(|v| format!(" {name}=\"{v}\"")).unwrap_or_default();
            let align = word("horizontal", s.h_align.clone()) + &word("vertical", s.v_align.as_ref().map(|v| if v == "middle" { "center".into() } else { v.clone() })) + &word("wrapText", s.wrap.map(|w| u8::from(w).to_string()));
            let align = if align.is_empty() { align } else { format!("<alignment{align}/>") };
            st_cell.borrow_mut().dxf(s, &align)
        },
    });
    let changes = own_book.and_then(|b| b.changes.as_ref());
    let wb_ext = match &journal {
        Some((_, true)) => wb_ext,
        Some((parts, false)) => wb_ext + &super::views::changes_ext(changes, Some(&parts.digest())),
        None => wb_ext + &super::views::changes_ext(changes, None),
    };
    if let Some((parts, _)) = &journal {
        let mut rels = Rels::default();
        for (i, log) in parts.logs.iter().enumerate() {
            let name = format!("revisionLog{}.xml", i + 1);
            rels.add("revisionLog", &name, false);
            pkg.part(&format!("xl/revisions/{name}"), Some("application/vnd.openxmlformats-officedocument.spreadsheetml.revisionLog+xml"), log)?;
        }
        pkg.part("xl/revisions/revisionHeaders.xml", Some("application/vnd.openxmlformats-officedocument.spreadsheetml.revisionHeaders+xml"), &parts.headers)?;
        pkg.part("xl/revisions/_rels/revisionHeaders.xml.rels", None, &rels.xml())?;
        pkg.part("xl/revisions/userNames.xml", Some("application/vnd.openxmlformats-officedocument.spreadsheetml.userNames+xml"), &format!("{XML_HEAD}<users xmlns=\"{NS_MAIN}\" xmlns:r=\"{NS_R}\" count=\"0\"/>"))?;
        wb_rels.add("revisionHeaders", "revisions/revisionHeaders.xml", false);
        wb_rels.add("usernames", "revisions/userNames.xml", false);
    }
    if !wb_ext.is_empty() {
        let _ = write!(w, "<extLst>{wb_ext}</extLst>");
    }
    w.push_str("</workbook>");
    pkg.part("xl/workbook.xml", Some("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"), &w)?;
    wb_rels.add("styles", "styles.xml", false);
    pkg.part("xl/theme/theme1.xml", Some(misc_write::CT_THEME), &misc_write::theme_xml(&crate::misc::theme(&wb.doc)))?;
    wb_rels.add("theme", "theme/theme1.xml", false);
    misc_write::persons_part(&mut pkg, &mut wb_rels, wb)?;
    wb_rels.add("sharedStrings", "sharedStrings.xml", false);
    pkg.part("xl/_rels/workbook.xml.rels", None, &wb_rels.xml())?;
    let table_styles = crate::calcx::xlsx_table_styles(&wb.doc, &mut |s| st.add_dxf(s));
    st.table_styles = table_styles;
    pkg.part("xl/styles.xml", Some("application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"), &st.xml())?;
    pkg.part("xl/sharedStrings.xml", Some("application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"), &sst.xml())?;
    let core = format!(
        "{XML_HEAD}<cp:coreProperties xmlns:cp=\"http://schemas.openxmlformats.org/package/2006/metadata/core-properties\" \
         xmlns:dc=\"http://purl.org/dc/elements/1.1/\" xmlns:dcterms=\"http://purl.org/dc/terms/\" xmlns:dcmitype=\"http://purl.org/dc/dcmitype/\" \
         xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\"><dc:title>{}</dc:title><dc:creator>{}</dc:creator>{}</cp:coreProperties>",
        xml_escape(&wb.doc.props.title),
        xml_escape(&wb.doc.props.author),
        misc_write::core_extra(wb)
    );
    pkg.part("docProps/core.xml", Some("application/vnd.openxmlformats-package.core-properties+xml"), &core)?;
    let app = format!(
        "{XML_HEAD}<Properties xmlns=\"http://schemas.openxmlformats.org/officeDocument/2006/extended-properties\"><Application>MyOmniDocs</Application>{}</Properties>",
        misc_write::app_extra(wb)
    );
    pkg.part("docProps/app.xml", Some("application/vnd.openxmlformats-officedocument.extended-properties+xml"), &app)?;
    let mut root = Rels::default();
    root.add("officeDocument", "xl/workbook.xml", false);
    root.add("http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties", "docProps/core.xml", false);
    root.add("extended-properties", "docProps/app.xml", false);
    pkg.zip.add_text("_rels/.rels", &root.xml())?;
    let mut ct = String::from(XML_HEAD);
    let _ = write!(ct, "<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">");
    ct.push_str("<Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>");
    ct.push_str("<Default Extension=\"xml\" ContentType=\"application/xml\"/>");
    for (ext, mime) in &pkg.defaults {
        let _ = write!(ct, "<Default Extension=\"{ext}\" ContentType=\"{mime}\"/>");
    }
    for (name, t) in &pkg.overrides {
        let _ = write!(ct, "<Override PartName=\"{}\" ContentType=\"{t}\"/>", xml_escape(name));
    }
    ct.push_str("</Types>");
    pkg.zip.add_text("[Content_Types].xml", &ct)?;
    pkg.zip.finish()
}

/// Legacy shapes for notes (the program needs them to show notes).
fn vml(notes: &[(u32, u32, &crate::model::Note)], n: usize) -> String {
    // Namespace URIs fixed by the format.
    let ns_v = "urn:schemas-microsoft-com:vml";
    let ns_o = "urn:schemas-microsoft-com:office:office";
    let ns_x = "urn:schemas-microsoft-com:office:excel";
    let mut x = format!(
        "<xml xmlns:v=\"{ns_v}\" xmlns:o=\"{ns_o}\" xmlns:x=\"{ns_x}\"><o:shapelayout v:ext=\"edit\"><o:idmap v:ext=\"edit\" data=\"{n}\"/></o:shapelayout>\
         <v:shapetype id=\"_x0000_t202\" coordsize=\"21600,21600\" o:spt=\"202\" path=\"m,l,21600r21600,l21600,xe\"><v:stroke joinstyle=\"miter\"/>\
         <v:path gradientshapeok=\"t\" o:connecttype=\"rect\"/></v:shapetype>"
    );
    for (i, (r, c, _)) in notes.iter().enumerate() {
        let _ = write!(
            x,
            "<v:shape id=\"_x0000_s{}\" type=\"#_x0000_t202\" style=\"position:absolute;margin-left:80pt;margin-top:2pt;width:108pt;height:60pt;z-index:{};visibility:hidden\" \
             fillcolor=\"#ffffe1\" o:insetmode=\"auto\"><v:fill color2=\"#ffffe1\"/><v:shadow on=\"t\" color=\"black\" obscured=\"t\"/><v:path o:connecttype=\"none\"/>\
             <v:textbox style=\"mso-direction-alt:auto\"><div style=\"text-align:left\"></div></v:textbox><x:ClientData ObjectType=\"Note\"><x:MoveWithCells/>\
             <x:SizeWithCells/><x:Anchor>{}, 15, {}, 2, {}, 15, {}, 16</x:Anchor><x:AutoFill>False</x:AutoFill><x:Row>{r}</x:Row><x:Column>{c}</x:Column></x:ClientData></v:shape>",
            1024 * n + i + 1,
            i + 1,
            c + 1,
            r,
            c + 3,
            r + 4
        );
    }
    x.push_str("</xml>");
    x
}
