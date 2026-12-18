//! The workbook model.

use crate::addr::Rect;
use crate::formula::Expr;
use crate::value::Value;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value as Json};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::sync::Arc;

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BorderSide {
    #[serde(default)]
    pub style: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Borders {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub top: Option<BorderSide>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub right: Option<BorderSide>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bottom: Option<BorderSide>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub left: Option<BorderSide>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub diag_down: Option<BorderSide>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub diag_up: Option<BorderSide>,
}

impl Borders {
    pub fn is_empty(&self) -> bool {
        *self == Borders::default()
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Style {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bold: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub italic: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub underline: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub strike: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fill: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub h_align: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub v_align: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub wrap: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub indent: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rotate: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub num_fmt: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub border: Option<Borders>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub locked: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hidden: Option<bool>,
}

impl Style {
    pub fn to_json(&self) -> Json {
        serde_json::to_value(self).unwrap_or(Json::Null)
    }
    /// Applies a patch: a field set to null removes it.
    pub fn patched(&self, patch: &Map<String, Json>) -> Style {
        let mut base = match self.to_json() {
            Json::Object(m) => m,
            _ => Map::new(),
        };
        for (k, v) in patch {
            if v.is_null() {
                base.remove(k);
            } else if k == "border" {
                // Borders merge side by side.
                let mut b = base.get("border").and_then(|b| b.as_object().cloned()).unwrap_or_default();
                if let Some(sides) = v.as_object() {
                    for (side, val) in sides {
                        if val.is_null() {
                            b.remove(side);
                        } else {
                            b.insert(side.clone(), val.clone());
                        }
                    }
                }
                if b.is_empty() {
                    base.remove("border");
                } else {
                    base.insert("border".into(), Json::Object(b));
                }
            } else {
                base.insert(k.clone(), v.clone());
            }
        }
        let mut s: Style = serde_json::from_value(Json::Object(base)).unwrap_or_default();
        if s.border.as_ref().is_some_and(|b| b.is_empty()) {
            s.border = None;
        }
        s
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Note {
    #[serde(default)]
    pub author: String,
    #[serde(default)]
    pub text: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Rule {
    pub range: Rect,
    #[serde(rename = "type", default)]
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub op: Option<String>,
    #[serde(default)]
    pub values: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub style: Option<Style>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub colors: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rank: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub percent: Option<bool>,
    #[serde(flatten)]
    pub extra: Map<String, Json>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Validation {
    pub range: Rect,
    #[serde(rename = "type", default)]
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub op: Option<String>,
    #[serde(default)]
    pub values: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub list: Vec<String>,
    #[serde(default = "yes")]
    pub allow_blank: bool,
    #[serde(default)]
    pub prompt: String,
    #[serde(default)]
    pub error: String,
    #[serde(flatten)]
    pub extra: Map<String, Json>,
}

fn yes() -> bool {
    true
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Chart {
    #[serde(default)]
    pub id: String,
    #[serde(rename = "type", default)]
    pub kind: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub data: String,
    #[serde(default)]
    pub series_in_rows: bool,
    #[serde(default = "yes")]
    pub headers: bool,
    #[serde(default)]
    pub x: f64,
    #[serde(default)]
    pub y: f64,
    #[serde(default)]
    pub w: f64,
    #[serde(default)]
    pub h: f64,
    #[serde(default)]
    pub legend: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub colors: Option<Vec<String>>,
    #[serde(flatten)]
    pub extra: Map<String, Json>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Image {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub x: f64,
    #[serde(default)]
    pub y: f64,
    #[serde(default)]
    pub w: f64,
    #[serde(default)]
    pub h: f64,
    #[serde(default)]
    pub src: String,
    #[serde(flatten)]
    pub extra: Map<String, Json>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Filter {
    pub range: Rect,
    /// Column offset (as text, absolute column index) → criteria.
    #[serde(default)]
    pub columns: BTreeMap<String, Json>,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Cell {
    /// As typed; empty for style-only and spilled cells.
    pub input: String,
    pub formula: Option<Arc<Expr>>,
    pub value: Value,
    pub style: u32,
    pub note: Option<Note>,
    pub link: Option<String>,
    /// This cell shows part of the array spilled from the anchor (row, col).
    pub spill_from: Option<(u32, u32)>,
    /// On an anchor: the array size it wants to spill (rows, cols), even when blocked.
    pub spill_size: Option<(u32, u32)>,
}

impl Cell {
    pub fn is_blank(&self) -> bool {
        self.input.is_empty()
            && self.formula.is_none()
            && self.value.is_empty()
            && self.style == 0
            && self.note.is_none()
            && self.link.is_none()
            && self.spill_from.is_none()
    }
    /// Has content (typed or spilled).
    pub fn has_content(&self) -> bool {
        !self.input.is_empty() || self.spill_from.is_some()
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Sheet {
    pub name: String,
    pub color: Option<String>,
    pub hidden: bool,
    pub cells: BTreeMap<(u32, u32), Cell>,
    pub col_widths: BTreeMap<u32, f64>,
    pub row_heights: BTreeMap<u32, f64>,
    pub default_col_width: f64,
    pub default_row_height: f64,
    pub hidden_rows: BTreeSet<u32>,
    pub hidden_cols: BTreeSet<u32>,
    pub merges: Vec<Rect>,
    pub freeze: (u32, u32),
    pub filter: Option<Filter>,
    /// Rows the filter hides (computed).
    pub filtered_rows: BTreeSet<u32>,
    pub conditional: Vec<Rule>,
    pub validation: Vec<Validation>,
    pub charts: Vec<Chart>,
    pub images: Vec<Image>,
    pub gridlines: bool,
    pub zoom: f64,
}

pub const DEFAULT_COL_WIDTH: f64 = 72.0;
pub const DEFAULT_ROW_HEIGHT: f64 = 22.0;

impl Sheet {
    pub fn new(name: &str) -> Sheet {
        Sheet {
            name: name.to_string(),
            color: None,
            hidden: false,
            cells: BTreeMap::new(),
            col_widths: BTreeMap::new(),
            row_heights: BTreeMap::new(),
            default_col_width: DEFAULT_COL_WIDTH,
            default_row_height: DEFAULT_ROW_HEIGHT,
            hidden_rows: BTreeSet::new(),
            hidden_cols: BTreeSet::new(),
            merges: Vec::new(),
            freeze: (0, 0),
            filter: None,
            filtered_rows: BTreeSet::new(),
            conditional: Vec::new(),
            validation: Vec::new(),
            charts: Vec::new(),
            images: Vec::new(),
            gridlines: true,
            zoom: 1.0,
        }
    }

    pub fn get(&self, r: u32, c: u32) -> Option<&Cell> {
        self.cells.get(&(r, c))
    }

    pub fn value(&self, r: u32, c: u32) -> &Value {
        static EMPTY: Value = Value::Empty;
        self.cells.get(&(r, c)).map(|c| &c.value).unwrap_or(&EMPTY)
    }

    pub fn cell_mut(&mut self, r: u32, c: u32) -> &mut Cell {
        self.cells.entry((r, c)).or_default()
    }

    /// Removes the cell when nothing is left in it.
    pub fn tidy(&mut self, r: u32, c: u32) {
        if self.cells.get(&(r, c)).is_some_and(|c| c.is_blank()) {
            self.cells.remove(&(r, c));
        }
    }

    /// (rows, cols): last used row / col + 1.
    pub fn extent(&self) -> (u32, u32) {
        let mut rows = 0;
        let mut cols = 0;
        if let Some(((r, _), _)) = self.cells.iter().next_back() {
            rows = r + 1;
        }
        for (_, c) in self.cells.keys() {
            cols = cols.max(c + 1);
        }
        for m in &self.merges {
            rows = rows.max(m.r2 + 1);
            cols = cols.max(m.c2 + 1);
        }
        (rows, cols)
    }

    /// Cells inside a rectangle (only those that exist), in row order.
    pub fn cells_in<'a>(&'a self, rect: Rect) -> Box<dyn Iterator<Item = (u32, u32, &'a Cell)> + 'a> {
        let last = match self.cells.keys().next_back() {
            Some(&(r, _)) => r,
            None => return Box::new(std::iter::empty()),
        };
        if rect.r1 > last {
            return Box::new(std::iter::empty());
        }
        let r2 = rect.r2.min(last);
        if rect.cols() < 64 {
            Box::new((rect.r1..=r2).flat_map(move |r| self.cells.range((r, rect.c1)..=(r, rect.c2)).map(|(&(r, c), cell)| (r, c, cell))))
        } else {
            Box::new(
                self.cells
                    .range((rect.r1, 0)..=(r2, u32::MAX))
                    .filter(move |((_, c), _)| *c >= rect.c1 && *c <= rect.c2)
                    .map(|(&(r, c), cell)| (r, c, cell)),
            )
        }
    }

    pub fn merge_at(&self, r: u32, c: u32) -> Option<Rect> {
        self.merges.iter().copied().find(|m| m.contains(r, c))
    }

    pub fn col_width(&self, c: u32) -> f64 {
        self.col_widths.get(&c).copied().unwrap_or(self.default_col_width)
    }
    pub fn row_height(&self, r: u32) -> f64 {
        self.row_heights.get(&r).copied().unwrap_or(self.default_row_height)
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct DefName {
    pub name: String,
    /// Formula text without `=` (usually a reference such as `Sheet1!$B$2:$B$9`).
    pub refers: String,
    pub expr: Option<Arc<Expr>>,
}

impl DefName {
    pub fn new(name: &str, refers: &str) -> DefName {
        let refers = refers.trim().trim_start_matches('=').to_string();
        let expr = crate::formula::parse(&refers).ok().map(Arc::new);
        DefName { name: name.to_string(), refers, expr }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Props {
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub author: String,
}

/// Everything an undo step restores. Sheets are shared until changed (copy on write).
#[derive(Debug, Clone, PartialEq)]
pub struct Doc {
    pub sheets: Vec<Arc<Sheet>>,
    pub names: Vec<DefName>,
    pub props: Props,
    pub active: usize,
}

impl Doc {
    pub fn sheet_index(&self, name: &str) -> Option<usize> {
        let lower = name.to_lowercase();
        self.sheets.iter().position(|s| s.name.to_lowercase() == lower)
    }
    pub fn sheet_mut(&mut self, i: usize) -> &mut Sheet {
        Arc::make_mut(&mut self.sheets[i])
    }
    pub fn name(&self, name: &str) -> Option<&DefName> {
        let lower = name.to_lowercase();
        self.names.iter().find(|n| n.name.to_lowercase() == lower)
    }
}

/// Book-level style table: index 0 is the default style.
#[derive(Debug, Clone)]
pub struct Styles {
    pub list: Vec<Style>,
    index: HashMap<String, u32>,
}

impl Default for Styles {
    fn default() -> Self {
        let mut s = Styles { list: Vec::new(), index: HashMap::new() };
        s.add(Style::default());
        s
    }
}

impl Styles {
    pub fn add(&mut self, style: Style) -> u32 {
        let key = serde_json::to_string(&style).unwrap_or_default();
        if let Some(&i) = self.index.get(&key) {
            return i;
        }
        let i = self.list.len() as u32;
        self.list.push(style);
        self.index.insert(key, i);
        i
    }
    pub fn find(&self, style: &Style) -> Option<u32> {
        self.index.get(&serde_json::to_string(style).unwrap_or_default()).copied()
    }
    pub fn get(&self, i: u32) -> &Style {
        self.list.get(i as usize).unwrap_or(&self.list[0])
    }
    pub fn num_fmt(&self, i: u32) -> &str {
        self.get(i).num_fmt.as_deref().unwrap_or("General")
    }
}
