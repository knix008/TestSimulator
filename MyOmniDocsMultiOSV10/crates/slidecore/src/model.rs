//! The presentation model (see API.md). Every struct reads leniently: missing keys take defaults,
//! so the page may send partial objects.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

fn one() -> f64 {
    1.0
}
fn is_false(v: &bool) -> bool {
    !*v
}
fn is_zero(v: &f64) -> bool {
    *v == 0.0
}
fn is_one(v: &f64) -> bool {
    *v == 1.0
}
fn is_one_u(v: &u32) -> bool {
    *v == 1
}
fn is_zero_u(v: &u32) -> bool {
    *v == 0
}
fn is_yes(v: &bool) -> bool {
    *v
}
fn yes() -> bool {
    true
}
fn one_u() -> u32 {
    1
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Pres {
    pub width: f64,
    pub height: f64,
    pub theme: Theme,
    pub slides: Vec<Slide>,
    pub meta: Meta,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub sections: Vec<Section>,
    /// The slide master's own elements (drawn behind every slide that does not hide them).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub master: Option<Master>,
    /// How the slide show runs (loop, rehearsed timings).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub show: Option<ShowSettings>,
    /// Drawing guides (editor only): `dir` "h" (a horizontal line at `pos` points from the top) or "v".
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub guides: Vec<Guide>,
    /// The slide layouts when they are not just the nine built-in ones (see `deck::layouts_of`).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub layouts: Vec<LayoutDef>,
    /// Further slide masters (a layout names the one it belongs to).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub masters: Vec<Master>,
    /// Shows of chosen slides in their own order.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub custom_shows: Vec<CustomShow>,
    /// The look of printed notes pages and handouts.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes_master: Option<PageMaster>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub handout_master: Option<PageMaster>,
    /// The author called it finished: the editor asks before changing it.
    #[serde(skip_serializing_if = "is_false")]
    pub finished: bool,
    /// Names with values that macros and add-ins keep here.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub tags: Vec<[String; 2]>,
    /// Font files carried in the file (shown with the presentation where the computer lacks them).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub fonts: Vec<EmbeddedFont>,
    /// Put fonts into the file when saving: "" no, "used" the faces the slides use, "all" every face of their families.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub embed_fonts: String,
}

/// A font file kept in the presentation: the face's family name, its weight and slant, and the file
/// (base64 of a TrueType or OpenType file; with `packed` the file's own compressed form, kept but not shown).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct EmbeddedFont {
    pub name: String,
    #[serde(skip_serializing_if = "is_false")]
    pub bold: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub italic: bool,
    pub data: String,
    #[serde(skip_serializing_if = "is_false")]
    pub packed: bool,
}

/// type "model3d": a 3D model (`src` is the file: binary glTF or OBJ) and how it is turned in its frame.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Model3d {
    /// "glb" or "obj".
    pub format: String,
    /// Turns in degrees about the frame's x (tilt), y (turn) and z (roll) axes, applied in that order.
    pub rx: f64,
    pub ry: f64,
    pub rz: f64,
    /// How large the model is in its frame (1 = it fits).
    pub zoom: f64,
    /// The view last picked ("front", "aboveFrontLeft", …; empty: turned by hand).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub view: String,
    /// A picture of the model as it stands (PNG data URL): what pictures of the slide and other programs show.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub poster: Option<String>,
}

impl Default for Model3d {
    fn default() -> Self {
        Model3d { format: "glb".into(), rx: 0.0, ry: 0.0, rz: 0.0, zoom: 1.0, view: String::new(), poster: None }
    }
}

impl Default for Pres {
    fn default() -> Self {
        Pres {
            width: 960.0,
            height: 540.0,
            theme: Theme::default(),
            slides: Vec::new(),
            meta: Meta::default(),
            sections: Vec::new(),
            master: None,
            show: None,
            guides: Vec::new(),
            layouts: Vec::new(),
            masters: Vec::new(),
            custom_shows: Vec::new(),
            notes_master: None,
            handout_master: None,
            finished: false,
            tags: Vec::new(),
            fonts: Vec::new(),
            embed_fonts: String::new(),
        }
    }
}

/// A slide master: the drawing behind its slides. Its placeholders ("title", "body", "date", "footer",
/// "slideNumber") are not drawn: they say where those go and how their text looks, level by level.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Master {
    pub elements: Vec<El>,
    /// Empty for the presentation's first master.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub id: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub name: String,
    /// A further master's own theme (the first one has the presentation's).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub theme: Option<Theme>,
}

/// A slide layout: its placeholders (with their prompts) and its drawing.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct LayoutDef {
    pub id: String,
    pub name: String,
    /// The built-in layout it is like ("titleContent", …): what programs that know only those show.
    pub base: String,
    /// The master it belongs to (empty: the first).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub master: String,
    pub elements: Vec<El>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub background: Option<Fill>,
    #[serde(skip_serializing_if = "is_false")]
    pub hide_master: bool,
}

/// A show of chosen slides (ids, in order).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct CustomShow {
    pub name: String,
    pub slides: Vec<String>,
}

/// The header, footer, date and number of printed notes pages or handouts, and their drawing.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct PageMaster {
    pub header: String,
    pub footer: String,
    pub date: bool,
    /// A fixed date; empty: today's.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub date_text: String,
    pub number: bool,
    pub landscape: bool,
    /// Handouts: slides a page.
    #[serde(skip_serializing_if = "is_zero_u")]
    pub per: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub background: Option<Fill>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub elements: Vec<El>,
}

impl Default for PageMaster {
    fn default() -> Self {
        PageMaster { header: String::new(), footer: String::new(), date: true, date_text: String::new(), number: true, landscape: false, per: 0, background: None, elements: Vec::new() }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct ShowSettings {
    /// Start again after the last slide (until Esc).
    #[serde(rename = "loop")]
    pub looping: bool,
    /// Slides advance after their `advanceAfter` times.
    pub use_timings: bool,
    /// "" or "speaker": full screen by a speaker; "window": in a window by a reader; "kiosk": by itself.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub kind: String,
    /// The slides shown: a custom show by name, or a range of numbers (0: all).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub custom: String,
    #[serde(skip_serializing_if = "is_zero_u")]
    pub from: u32,
    #[serde(skip_serializing_if = "is_zero_u")]
    pub to: u32,
    #[serde(skip_serializing_if = "is_false")]
    pub no_narration: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub no_animation: bool,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub pen_color: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub laser_color: String,
    /// Clips show their controls when pointed at.
    #[serde(skip_serializing_if = "is_yes")]
    pub media_controls: bool,
    /// Subtitles beside the slide are left to the presenter's view.
    #[serde(skip_serializing_if = "is_false")]
    pub presenter: bool,
}

impl Default for ShowSettings {
    fn default() -> Self {
        ShowSettings {
            looping: false,
            use_timings: true,
            kind: String::new(),
            custom: String::new(),
            from: 0,
            to: 0,
            no_narration: false,
            no_animation: false,
            pen_color: String::new(),
            laser_color: String::new(),
            media_controls: true,
            presenter: false,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Guide {
    pub dir: String,
    pub pos: f64,
}

/// A comment on a slide, pinned at (x, y) points.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Comment {
    pub id: String,
    pub author: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub initials: String,
    pub text: String,
    /// ISO 8601 date and time.
    pub date: String,
    pub x: f64,
    pub y: f64,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub replies: Vec<Comment>,
    #[serde(skip_serializing_if = "is_false")]
    pub resolved: bool,
}

/// A diagram graphic: an outline of nodes (text and level) laid out by `layout` (see `diagram.rs`).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Diagram {
    pub layout: String,
    /// Colour set: "accent1"…"accent6", "colorful", "dark", "light".
    pub colors: String,
    /// Look: "flat", "subtle", "intense", "outline", "gradient".
    pub style: String,
    pub nodes: Vec<DiagramNode>,
}

impl Default for Diagram {
    fn default() -> Self {
        Diagram { layout: "basicBlockList".into(), colors: "accent1".into(), style: "flat".into(), nodes: Vec::new() }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct DiagramNode {
    pub text: String,
    pub level: u32,
    /// Picture diagrams: the node's picture (a data URL).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pic: Option<String>,
}

/// Sound or video on a slide; the clip itself is the element's `src` (a data URL).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct MediaInfo {
    /// "audio" or "video".
    pub kind: String,
    pub mime: String,
    #[serde(skip_serializing_if = "is_false")]
    pub autoplay: bool,
    #[serde(rename = "loop", skip_serializing_if = "is_false")]
    pub looping: bool,
    /// A picture shown while the clip is not playing (data URL).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub poster: Option<String>,
    /// Where the clip starts and ends, in seconds (an end of 0: the clip's own end).
    #[serde(skip_serializing_if = "is_zero")]
    pub trim_start: f64,
    #[serde(skip_serializing_if = "is_zero")]
    pub trim_end: f64,
    /// The clip's length in seconds, once it is known.
    #[serde(skip_serializing_if = "is_zero")]
    pub duration: f64,
    /// Subtitle tracks (WebVTT).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub captions: Vec<Caption>,
    /// Loudness, 0 to 1.
    #[serde(skip_serializing_if = "is_one")]
    pub volume: f64,
    /// Seconds the sound takes to come up at the start and to go down at the end.
    #[serde(skip_serializing_if = "is_zero")]
    pub fade_in: f64,
    #[serde(skip_serializing_if = "is_zero")]
    pub fade_out: f64,
    /// Plays on over this many slides (0: stops with its slide; 999: to the end).
    #[serde(skip_serializing_if = "is_zero_u")]
    pub across: u32,
    /// Not drawn in the show while it is not playing.
    #[serde(skip_serializing_if = "is_false")]
    pub hide: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub rewind: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub full_screen: bool,
    /// Recorded while rehearsing (left out when the show has no narration).
    #[serde(skip_serializing_if = "is_false")]
    pub narration: bool,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub bookmarks: Vec<Bookmark>,
}

impl Default for MediaInfo {
    fn default() -> Self {
        MediaInfo {
            kind: String::new(),
            mime: String::new(),
            autoplay: false,
            looping: false,
            poster: None,
            trim_start: 0.0,
            trim_end: 0.0,
            duration: 0.0,
            captions: Vec::new(),
            volume: 1.0,
            fade_in: 0.0,
            fade_out: 0.0,
            across: 0,
            hide: false,
            rewind: false,
            full_screen: false,
            narration: false,
            bookmarks: Vec::new(),
        }
    }
}

/// A named moment of a clip (seconds).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Bookmark {
    pub name: String,
    pub time: f64,
}

/// One subtitle track of a clip.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Caption {
    pub label: String,
    /// The language ("ko", "en", …).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub lang: String,
    /// The WebVTT text.
    pub vtt: String,
}

/// Where a connector holds on to shapes: they take its ends along when they move.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Conn {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub start: Option<Glue>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub end: Option<Glue>,
}

/// A shape and one of its sides (0 top, 1 left, 2 bottom, 3 right).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Glue {
    pub id: String,
    pub site: u32,
}

/// An equation: LaTeX, with its MathML for the screen.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct MathObj {
    pub latex: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub mathml: String,
    pub size: f64,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub color: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Meta {
    pub title: String,
    pub author: String,
    pub subject: String,
    pub created: String,
    pub modified: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub keywords: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub comments: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub category: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub status: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub company: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub manager: String,
    /// The author's own properties.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub custom: Vec<Property>,
}

/// An own document property: text, or (by `kind`) "number", "date", "yes".
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Property {
    pub name: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub kind: String,
    pub value: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Section {
    pub name: String,
    pub start: usize,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Theme {
    pub id: String,
    pub name: String,
    pub colors: ThemeColors,
    pub fonts: ThemeFonts,
    pub background: Fill,
    #[serde(skip_serializing_if = "is_false")]
    pub dark: bool,
}

impl Default for Theme {
    fn default() -> Self {
        crate::themes::default_theme()
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct ThemeColors {
    pub dk1: String,
    pub lt1: String,
    pub dk2: String,
    pub lt2: String,
    pub accent1: String,
    pub accent2: String,
    pub accent3: String,
    pub accent4: String,
    pub accent5: String,
    pub accent6: String,
    pub hlink: String,
    pub fol_hlink: String,
}

impl Default for ThemeColors {
    fn default() -> Self {
        ThemeColors {
            dk1: "#000000".into(),
            lt1: "#ffffff".into(),
            dk2: "#44546a".into(),
            lt2: "#e7e6e6".into(),
            accent1: "#4472c4".into(),
            accent2: "#ed7d31".into(),
            accent3: "#a5a5a5".into(),
            accent4: "#ffc000".into(),
            accent5: "#5b9bd5".into(),
            accent6: "#70ad47".into(),
            hlink: "#0563c1".into(),
            fol_hlink: "#954f72".into(),
        }
    }
}

impl ThemeColors {
    /// A scheme slot by name; tx1/bg1/tx2/bg2 are the mapped dark/light slots.
    pub fn slot(&self, name: &str) -> Option<&str> {
        Some(match name {
            "dk1" | "tx1" => &self.dk1,
            "lt1" | "bg1" => &self.lt1,
            "dk2" | "tx2" => &self.dk2,
            "lt2" | "bg2" => &self.lt2,
            "accent1" => &self.accent1,
            "accent2" => &self.accent2,
            "accent3" => &self.accent3,
            "accent4" => &self.accent4,
            "accent5" => &self.accent5,
            "accent6" => &self.accent6,
            "hlink" => &self.hlink,
            "folHlink" => &self.fol_hlink,
            _ => return None,
        })
    }
    pub fn set(&mut self, name: &str, value: String) {
        match name {
            "dk1" => self.dk1 = value,
            "lt1" => self.lt1 = value,
            "dk2" => self.dk2 = value,
            "lt2" => self.lt2 = value,
            "accent1" => self.accent1 = value,
            "accent2" => self.accent2 = value,
            "accent3" => self.accent3 = value,
            "accent4" => self.accent4 = value,
            "accent5" => self.accent5 = value,
            "accent6" => self.accent6 = value,
            "hlink" => self.hlink = value,
            "folHlink" => self.fol_hlink = value,
            _ => {}
        }
    }
    pub const SLOTS: [&'static str; 12] = ["dk1", "lt1", "dk2", "lt2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6", "hlink", "folHlink"];
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct ThemeFonts {
    pub major: String,
    pub minor: String,
    pub major_latin: String,
    pub minor_latin: String,
}

impl Default for ThemeFonts {
    fn default() -> Self {
        ThemeFonts { major: "Malgun Gothic".into(), minor: "Malgun Gothic".into(), major_latin: "Calibri Light".into(), minor_latin: "Calibri".into() }
    }
}

/// Fills and backgrounds.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Fill {
    None,
    Solid {
        #[serde(default)]
        color: String,
        #[serde(default = "one", skip_serializing_if = "is_one")]
        alpha: f64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        scheme: Option<String>,
    },
    Gradient {
        #[serde(default)]
        stops: Vec<Stop>,
        #[serde(default)]
        angle: f64,
        #[serde(default, skip_serializing_if = "is_false")]
        radial: bool,
    },
    Image {
        #[serde(default)]
        src: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        fit: Option<String>,
    },
    /// Two colours in a small pattern ("pct50", "ltHorz", "cross", … as in DrawingML).
    Pattern {
        #[serde(default)]
        pattern: String,
        #[serde(default)]
        color: String,
        #[serde(default)]
        back: String,
    },
    #[serde(other)]
    Unknown,
}

impl Default for Fill {
    fn default() -> Self {
        Fill::solid("#ffffff")
    }
}

impl Fill {
    pub fn solid(color: &str) -> Fill {
        Fill::Solid { color: color.to_string(), alpha: 1.0, scheme: None }
    }
    pub fn scheme(color: &str, scheme: &str) -> Fill {
        Fill::Solid { color: color.to_string(), alpha: 1.0, scheme: Some(scheme.to_string()) }
    }
    pub fn is_none(&self) -> bool {
        matches!(self, Fill::None | Fill::Unknown)
    }
    /// A representative colour (solid colour, the first gradient stop).
    pub fn main_color(&self) -> Option<&str> {
        match self {
            Fill::Solid { color, .. } => Some(color),
            Fill::Gradient { stops, .. } => stops.first().map(|s| s.color.as_str()),
            Fill::Pattern { color, .. } => Some(color),
            _ => None,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Stop {
    pub pos: f64,
    pub color: String,
    #[serde(skip_serializing_if = "is_one")]
    pub alpha: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub scheme: Option<String>,
}

impl Default for Stop {
    fn default() -> Self {
        Stop { pos: 0.0, color: "#000000".into(), alpha: 1.0, scheme: None }
    }
}

impl Stop {
    pub fn new(pos: f64, color: &str) -> Stop {
        Stop { pos, color: color.into(), ..Default::default() }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Line {
    pub color: String,
    pub width: f64,
    pub dash: String,
    #[serde(skip_serializing_if = "is_one")]
    pub alpha: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub scheme: Option<String>,
}

impl Default for Line {
    fn default() -> Self {
        Line { color: "#000000".into(), width: 1.0, dash: "solid".into(), alpha: 1.0, scheme: None }
    }
}

impl Line {
    pub fn new(color: &str, width: f64) -> Line {
        Line { color: color.into(), width, ..Default::default() }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Shadow {
    pub color: String,
    pub blur: f64,
    pub dx: f64,
    pub dy: f64,
    pub alpha: f64,
}

impl Default for Shadow {
    fn default() -> Self {
        Shadow { color: "#000000".into(), blur: 6.0, dx: 2.0, dy: 3.0, alpha: 0.35 }
    }
}

/// An element's look beyond fill, line and shadow (see pptx/effects3.rs).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Effects {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub glow: Option<Glow>,
    /// How far the edges fade (pt).
    #[serde(skip_serializing_if = "is_zero")]
    pub soft: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reflection: Option<Reflection>,
    /// A shadow inside the shape.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub inner: Option<Shadow>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bevel: Option<Bevel>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub turn: Option<Turn>,
    /// Opacity of a picture or texture fill (0 to 1).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fill_alpha: Option<f64>,
    /// Pictures: "gray", "bw:0.5", "duo:#dark:#light".
    #[serde(skip_serializing_if = "String::is_empty")]
    pub recolor: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Glow {
    pub color: String,
    pub radius: f64,
    pub alpha: f64,
}
impl Default for Glow {
    fn default() -> Self {
        Glow { color: "#ffc000".into(), radius: 8.0, alpha: 0.6 }
    }
}

/// The mirrored picture below: how strong it starts, how much of the height shows, how far below (pt).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Reflection {
    pub alpha: f64,
    pub size: f64,
    pub gap: f64,
    pub blur: f64,
}
impl Default for Reflection {
    fn default() -> Self {
        Reflection { alpha: 0.5, size: 0.35, gap: 0.0, blur: 0.5 }
    }
}

/// A raised edge ("circle", "angle", "relaxedInset", … as in DrawingML), its size in points.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Bevel {
    pub kind: String,
    pub w: f64,
    pub h: f64,
}
impl Default for Bevel {
    fn default() -> Self {
        Bevel { kind: "circle".into(), w: 6.0, h: 6.0 }
    }
}

/// Turned in space: degrees about the x, y and z axes, and the angle of view (0: no perspective).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Turn {
    pub x: f64,
    pub y: f64,
    pub z: f64,
    pub perspective: f64,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Transition {
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub dir: String,
    pub duration: f64,
    #[serde(default = "yes")]
    pub advance_on_click: bool,
    pub advance_after: Option<f64>,
    /// The variant of the transition ("black", "in", "horizontal", "byWord", … see `effects`).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub option: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sound: Option<Sound>,
}

/// A sound that goes with a transition or an effect.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Sound {
    pub name: String,
    /// The sound (a data URL); empty with `stop`: the sound that plays ends.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub src: String,
    #[serde(rename = "loop", skip_serializing_if = "is_false")]
    pub looping: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub stop: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Slide {
    pub id: String,
    pub layout: String,
    pub background: Option<Fill>,
    pub elements: Vec<El>,
    pub notes: String,
    /// The notes with their formatting (when it is more than plain text; `notes` is its text).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes_body: Option<TextBody>,
    pub hidden: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub transition: Option<Transition>,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub name: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub comments: Vec<Comment>,
    /// The master's elements are not drawn on this slide.
    #[serde(skip_serializing_if = "is_false")]
    pub hide_master: bool,
    /// Names with values that macros and add-ins keep here.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub tags: Vec<[String; 2]>,
}

impl Default for Slide {
    fn default() -> Self {
        Slide { id: String::new(), layout: "blank".into(), background: None, elements: Vec::new(), notes: String::new(), notes_body: None, hidden: false, transition: None, name: String::new(), comments: Vec::new(), hide_master: false, tags: Vec::new() }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Crop {
    pub l: f64,
    pub t: f64,
    pub r: f64,
    pub b: f64,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Arrow {
    /// The end point's head (x + w, y + h before flips).
    pub head: String,
    /// The start point's head.
    pub tail: String,
}

impl Default for Arrow {
    fn default() -> Self {
        Arrow { head: "none".into(), tail: "none".into() }
    }
}

/// A free-form outline in its own coordinate box (scaled to the element's box).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct CustomGeom {
    pub w: f64,
    pub h: f64,
    /// SVG path data (M, L, C, Q, Z, absolute).
    pub path: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Anim {
    pub kind: String,
    pub effect: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub dir: String,
    pub trigger: String,
    pub delay: f64,
    pub duration: f64,
    pub by_paragraph: bool,
    /// With `by_paragraph`: paragraphs of this level and deeper (1 to 5) come with the one before them; 0: each on its own.
    #[serde(skip_serializing_if = "is_zero_u")]
    pub by_level: u32,
    /// Only these paragraphs of the text (the first and the last, counted from 0), not the whole element.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub paras: Option<[u32; 2]>,
    /// Position in the slide's sequence (all elements' animations play by this order).
    pub order: u32,
    /// Motion path (effect "path"): SVG path data (M, L, C, Z) in points, relative to the element's place.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub path: String,
    /// The variant of the effect ("in", "horizontal", "8", … see `effects`); a motion path's shape name.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub option: String,
    /// How much: degrees of a turn, the size in percent, the transparency in percent.
    #[serde(skip_serializing_if = "is_zero")]
    pub amount: f64,
    /// The colour of a colour effect.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub color: String,
    /// How often it plays (0 and 1: once); `until`: "click" or "slide" repeats until then.
    #[serde(skip_serializing_if = "is_zero")]
    pub repeat: f64,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub until: String,
    #[serde(skip_serializing_if = "is_false")]
    pub rewind: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub reverse: bool,
    /// Parts of the time (0 to 1) the effect takes to get up to speed and to slow down.
    #[serde(skip_serializing_if = "is_zero")]
    pub accel: f64,
    #[serde(skip_serializing_if = "is_zero")]
    pub decel: f64,
    /// After the effect: "" nothing, "dim" (to `after_color`), "hide", "hideClick" (at the next click).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub after: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub after_color: String,
    /// Text comes "word" by word or "letter" by letter; `part_delay`: percent of the time between them.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub by: String,
    #[serde(skip_serializing_if = "is_zero")]
    pub part_delay: f64,
    /// Charts and diagrams come by "series", "category", "seriesPoint", "categoryPoint" or "node".
    #[serde(skip_serializing_if = "String::is_empty")]
    pub build: String,
    /// Starts when this element is clicked (its id), or when a clip there reaches `bookmark`.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub on_click: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub bookmark: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sound: Option<Sound>,
}

impl Default for Anim {
    fn default() -> Self {
        Anim {
            kind: "entrance".into(),
            effect: "fade".into(),
            dir: String::new(),
            trigger: "click".into(),
            delay: 0.0,
            duration: 0.5,
            by_paragraph: false,
            by_level: 0,
            paras: None,
            order: 0,
            path: String::new(),
            option: String::new(),
            amount: 0.0,
            color: String::new(),
            repeat: 0.0,
            until: String::new(),
            rewind: false,
            reverse: false,
            accel: 0.0,
            decel: 0.0,
            after: String::new(),
            after_color: String::new(),
            by: String::new(),
            part_delay: 0.0,
            build: String::new(),
            on_click: String::new(),
            bookmark: String::new(),
            sound: None,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct El {
    pub id: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    #[serde(skip_serializing_if = "is_zero")]
    pub rot: f64,
    #[serde(skip_serializing_if = "is_false")]
    pub flip_h: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub flip_v: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub placeholder: Option<String>,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub name: String,
    #[serde(skip_serializing_if = "is_false")]
    pub locked: bool,
    /// Drawn by the slide master / layout (decoration repeated on slides).
    #[serde(skip_serializing_if = "is_false")]
    pub master: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fill: Option<Fill>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub line: Option<Line>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shadow: Option<Shadow>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shape: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub adj: Option<BTreeMap<String, f64>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub custom: Option<CustomGeom>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<TextBody>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub src: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub crop: Option<Crop>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub table: Option<Table>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub chart: Option<Chart>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub arrow: Option<Arrow>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub children: Vec<El>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub link: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub anim: Vec<Anim>,
    /// Alternative text.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub alt: String,
    /// type "diagram": the outline and its look; `children` hold the shapes laid out from it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub diagram: Option<Diagram>,
    /// type "media": sound or video (`src` is the clip).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub media: Option<MediaInfo>,
    /// type "math": an equation.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub math: Option<MathObj>,
    /// type "zoom": the id of the slide it shows (and goes to in the show).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub zoom: Option<String>,
    /// type "line": the shapes its ends are glued to.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub conn: Option<Conn>,
    /// Pictures: brightness and contrast (-1 to 1) and opacity (0 to 1).
    #[serde(skip_serializing_if = "is_zero")]
    pub bright: f64,
    #[serde(skip_serializing_if = "is_zero")]
    pub contrast: f64,
    #[serde(skip_serializing_if = "is_one")]
    pub opacity: f64,
    /// type "wordart": decorative text as data (see src/ui/wordart.js).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub art: Option<serde_json::Value>,
    /// type "ink": the strokes (see `crate::ink`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ink: Option<crate::ink::Ink>,
    /// Not drawn (the selection pane's eye).
    #[serde(skip_serializing_if = "is_false")]
    pub invisible: bool,
    /// What the link says when pointed at, and what pointing at the element does ("#next", an address, …).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub link_tip: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hover: Option<String>,
    /// A sound when the element is clicked.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub click_sound: Option<Sound>,
    /// A zoom comes back to its slide when the slide (or section) it showed ends; `zoomEnd`: the last slide of a section zoom.
    #[serde(skip_serializing_if = "is_false")]
    pub zoom_back: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub zoom_end: Option<String>,
    /// A zoom that is one of a summary zoom's (they are written as one frame).
    #[serde(skip_serializing_if = "is_false")]
    pub zoom_summary: bool,
    /// type "model3d": the model and its turn.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model3d: Option<Model3d>,
    /// type "object": a file put on the slide (`src` is it, `file` its name).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub file: String,
    /// Alternative text is not needed (decoration).
    #[serde(skip_serializing_if = "is_false")]
    pub decorative: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub effects: Option<Effects>,
    /// Names with values that macros and add-ins keep here.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub tags: Vec<[String; 2]>,
}

impl Default for El {
    fn default() -> Self {
        El {
            id: String::new(),
            kind: "shape".into(),
            x: 0.0,
            y: 0.0,
            w: 100.0,
            h: 100.0,
            rot: 0.0,
            flip_h: false,
            flip_v: false,
            placeholder: None,
            name: String::new(),
            locked: false,
            master: false,
            fill: None,
            line: None,
            shadow: None,
            shape: None,
            adj: None,
            custom: None,
            text: None,
            src: None,
            crop: None,
            table: None,
            chart: None,
            arrow: None,
            children: Vec::new(),
            link: None,
            anim: Vec::new(),
            alt: String::new(),
            diagram: None,
            media: None,
            math: None,
            zoom: None,
            conn: None,
            bright: 0.0,
            contrast: 0.0,
            opacity: 1.0,
            art: None,
            ink: None,
            invisible: false,
            link_tip: String::new(),
            hover: None,
            click_sound: None,
            zoom_back: false,
            zoom_end: None,
            zoom_summary: false,
            model3d: None,
            file: String::new(),
            decorative: false,
            effects: None,
            tags: Vec::new(),
        }
    }
}

impl El {
    pub fn new(kind: &str, x: f64, y: f64, w: f64, h: f64) -> El {
        El { kind: kind.into(), x, y, w, h, ..Default::default() }
    }
    /// The plain text of the element (paragraphs joined by new lines).
    pub fn plain_text(&self) -> String {
        if let Some(t) = self.art.as_ref().and_then(|a| a.get("text")).and_then(|t| t.as_str()) {
            return t.to_string();
        }
        self.text.as_ref().map(|t| t.plain()).unwrap_or_default()
    }
    /// Visits this element and every child.
    pub fn walk<'a>(&'a self, f: &mut dyn FnMut(&'a El)) {
        f(self);
        for c in &self.children {
            c.walk(f);
        }
    }
    pub fn walk_mut(&mut self, f: &mut dyn FnMut(&mut El)) {
        f(self);
        for c in &mut self.children {
            c.walk_mut(f);
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct TextBody {
    pub paragraphs: Vec<Para>,
    pub v_align: String,
    pub insets: [f64; 4],
    pub autofit: String,
    pub wrap: bool,
    pub columns: u32,
    pub vertical: bool,
    /// How vertical text stands: "" turned right with upright Hangul, "90", "270", "stacked".
    #[serde(skip_serializing_if = "String::is_empty")]
    pub turn: String,
    /// The room between columns, points.
    #[serde(skip_serializing_if = "is_zero")]
    pub column_gap: f64,
    /// Shrink-on-overflow scale the file carried (1 = none).
    #[serde(skip_serializing_if = "is_one")]
    pub font_scale: f64,
}

impl Default for TextBody {
    fn default() -> Self {
        TextBody { paragraphs: Vec::new(), v_align: "top".into(), insets: [7.2, 3.6, 7.2, 3.6], autofit: "none".into(), wrap: true, columns: 1, vertical: false, turn: String::new(), column_gap: 0.0, font_scale: 1.0 }
    }
}

impl TextBody {
    pub fn plain(&self) -> String {
        self.paragraphs.iter().map(|p| p.plain()).collect::<Vec<_>>().join("\n")
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Para {
    pub align: String,
    pub level: u32,
    pub bullet: Option<Bullet>,
    pub line_spacing: f64,
    pub space_before: f64,
    pub space_after: f64,
    /// First-line indent (negative: hanging), points.
    pub indent: f64,
    /// Left margin of the paragraph, points.
    #[serde(skip_serializing_if = "is_zero")]
    pub margin_left: f64,
    /// Exact line spacing in points (0: `lineSpacing` times the line).
    #[serde(skip_serializing_if = "is_zero")]
    pub line_exact: f64,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub tabs: Vec<TabStop>,
    pub runs: Vec<Run>,
}

/// A tab stop: points from the left; "left", "center", "right", "decimal".
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct TabStop {
    pub pos: f64,
    pub align: String,
}

impl Default for Para {
    fn default() -> Self {
        Para { align: "left".into(), level: 0, bullet: None, line_spacing: 1.0, space_before: 0.0, space_after: 0.0, indent: 0.0, margin_left: 0.0, line_exact: 0.0, tabs: Vec::new(), runs: Vec::new() }
    }
}

impl Para {
    pub fn plain(&self) -> String {
        self.runs.iter().map(|r| r.text.as_str()).collect()
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Bullet {
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub char: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub scheme: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub font: Option<String>,
    /// Size relative to the text (1 = same).
    #[serde(skip_serializing_if = "is_one")]
    pub size: f64,
    #[serde(skip_serializing_if = "is_one_u")]
    pub start_at: u32,
    /// type "picture": the picture (a data URL).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub src: String,
}

impl Default for Bullet {
    fn default() -> Self {
        Bullet { kind: "char".into(), char: "•".into(), scheme: String::new(), color: None, font: None, size: 1.0, start_at: 1, src: String::new() }
    }
}

impl Bullet {
    pub fn char(c: &str) -> Bullet {
        Bullet { char: c.into(), ..Default::default() }
    }
    pub fn number(scheme: &str) -> Bullet {
        Bullet { kind: "number".into(), scheme: scheme.into(), ..Default::default() }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Run {
    /// "\n" inside the text is a line break within the paragraph.
    pub text: String,
    pub font: String,
    /// The East Asian face (Hangul and other CJK text), when it differs from `font`.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub font_ea: String,
    pub size: f64,
    #[serde(skip_serializing_if = "is_false")]
    pub bold: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub italic: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub underline: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub strike: bool,
    pub color: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color_scheme: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub highlight: Option<String>,
    #[serde(skip_serializing_if = "is_zero")]
    pub baseline: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub link: Option<String>,
    #[serde(skip_serializing_if = "is_false")]
    pub caps: bool,
    /// Letter spacing in points.
    #[serde(skip_serializing_if = "is_zero")]
    pub spacing: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub field: Option<String>,
    /// Effects on the letters: "outline:#rrggbb:width;shadow:#rrggbb:dx:dy:blur;glow:#rrggbb:radius" (pt).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub effect: String,
    /// The underline's kind when it is not one line ("double", "heavy", "dotted", "dash", "dotDash", "wavy", "words") and its colour.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub underline_kind: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub underline_color: String,
    #[serde(skip_serializing_if = "is_false")]
    pub double_strike: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub small_caps: bool,
}

impl Default for Run {
    fn default() -> Self {
        Run {
            text: String::new(),
            font: "Calibri".into(),
            font_ea: String::new(),
            size: 18.0,
            bold: false,
            italic: false,
            underline: false,
            strike: false,
            color: "#000000".into(),
            color_scheme: None,
            highlight: None,
            baseline: 0.0,
            link: None,
            caps: false,
            spacing: 0.0,
            field: None,
            effect: String::new(),
            underline_kind: String::new(),
            underline_color: String::new(),
            double_strike: false,
            small_caps: false,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Table {
    pub rows: Vec<Vec<Cell>>,
    pub col_widths: Vec<f64>,
    pub row_heights: Vec<f64>,
    pub first_row: bool,
    pub band_rows: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub first_col: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub last_row: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub last_col: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub band_cols: bool,
    pub style: String,
}

impl Default for Table {
    fn default() -> Self {
        Table {
            rows: Vec::new(),
            col_widths: Vec::new(),
            row_heights: Vec::new(),
            first_row: true,
            band_rows: true,
            first_col: false,
            last_row: false,
            last_col: false,
            band_cols: false,
            style: "medium2-accent1".into(),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Borders {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub l: Option<Line>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub t: Option<Line>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub r: Option<Line>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub b: Option<Line>,
    /// The lines across the cell: from the top left down, from the bottom left up.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub down: Option<Line>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub up: Option<Line>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Cell {
    pub text: TextBody,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fill: Option<Fill>,
    #[serde(default = "one_u")]
    pub grid_span: u32,
    #[serde(default = "one_u")]
    pub row_span: u32,
    #[serde(skip_serializing_if = "is_false")]
    pub h_merge: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub v_merge: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub borders: Option<Borders>,
}

impl Default for Cell {
    fn default() -> Self {
        let text = TextBody { insets: [7.2, 3.6, 7.2, 3.6], ..Default::default() };
        Cell { text, fill: None, grid_span: 1, row_span: 1, h_merge: false, v_merge: false, borders: None }
    }
}

impl Cell {
    pub fn plain(&self) -> String {
        self.text.plain()
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Chart {
    pub kind: String,
    pub title: String,
    pub categories: Vec<String>,
    pub series: Vec<Series>,
    pub legend: String,
    pub stacked: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub percent: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub data_labels: bool,
    /// Axis titles, gridlines, the scale of the value axis.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub x_title: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub y_title: String,
    #[serde(skip_serializing_if = "is_false")]
    pub no_grid: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub y_min: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub y_max: Option<f64>,
    /// What only some charts say: `markers`, `seriesOptions` (type, secondary axis, colour, trendline, error bars,
    /// smoothing), `axes` (log scale, order, steps, number format, second axis), `labels`, `fill`, `plotFill`,
    /// `pointColors`, `binning`, `box`, `totals` (see pptx/chart.rs).
    #[serde(flatten)]
    pub more: serde_json::Map<String, serde_json::Value>,
}

impl Default for Chart {
    fn default() -> Self {
        Chart { kind: "column".into(), title: String::new(), categories: Vec::new(), series: Vec::new(), legend: "bottom".into(), stacked: false, percent: false, data_labels: false, x_title: String::new(), y_title: String::new(), no_grid: false, y_min: None, y_max: None, more: Default::default() }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Series {
    pub name: String,
    pub values: Vec<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    /// Scatter charts: the x values (categories otherwise).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub x_values: Vec<f64>,
}

// ───────────────────────── helpers used by builders

impl Run {
    pub fn new(text: &str, font: &str, size: f64, color: &str) -> Run {
        Run { text: text.into(), font: font.into(), size, color: color.into(), ..Default::default() }
    }
}

impl Pres {
    /// Gives every slide and element without an id (or with a duplicate one) a fresh one.
    pub fn assign_ids(&mut self) {
        let mut seen = std::collections::HashSet::new();
        let mut slide_n = 0;
        let mut el_n = 0;
        for slide in &self.slides {
            seen.insert(format!("slide:{}", slide.id));
            for e in &slide.elements {
                e.walk(&mut |e| {
                    seen.insert(format!("el:{}", e.id));
                });
            }
        }
        let mut used_slides = std::collections::HashSet::new();
        let mut used_els = std::collections::HashSet::new();
        for slide in &mut self.slides {
            if slide.id.is_empty() || !used_slides.insert(slide.id.clone()) {
                loop {
                    slide_n += 1;
                    let id = format!("s{slide_n}");
                    if !seen.contains(&format!("slide:{id}")) && used_slides.insert(id.clone()) {
                        slide.id = id;
                        break;
                    }
                }
            }
            for e in &mut slide.elements {
                e.walk_mut(&mut |e| {
                    if e.id.is_empty() || !used_els.insert(e.id.clone()) {
                        loop {
                            el_n += 1;
                            let id = format!("e{el_n}");
                            if !seen.contains(&format!("el:{id}")) && used_els.insert(id.clone()) {
                                e.id = id;
                                break;
                            }
                        }
                    }
                });
            }
        }
        // The elements of masters and layouts: ids of their own ("m1", …).
        let mut used = std::collections::HashSet::new();
        let mut n = 0;
        let lists = self.master.iter_mut().map(|m| &mut m.elements).chain(self.masters.iter_mut().map(|m| &mut m.elements)).chain(self.layouts.iter_mut().map(|l| &mut l.elements));
        for list in lists {
            for e in list {
                e.walk_mut(&mut |e| {
                    if e.id.is_empty() || !used.insert(e.id.clone()) {
                        loop {
                            n += 1;
                            let id = format!("m{n}");
                            if used.insert(id.clone()) {
                                e.id = id;
                                break;
                            }
                        }
                    }
                });
            }
        }
    }
}
