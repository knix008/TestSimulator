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
    /// The named cell style the cell was given (misc.rs); None = Normal.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub style_name: Option<String>,
    /// Theme references ("index:tint" / "major" | "minor") that `color`, `fill` and `font` follow.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color_theme: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fill_theme: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font_theme: Option<String>,
    /// With `underline`: "double", "accounting" or "doubleAccounting" instead of one line under the text.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub underline_kind: Option<String>,
    /// "super" or "sub".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vert: Option<String>,
    /// The text is made smaller until it fits the cell.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shrink: Option<bool>,
    /// Reading order: "ltr" or "rtl" (None: by the text).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub read_order: Option<String>,
    /// Lines or dots over the fill colour.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pattern: Option<Pattern>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gradient: Option<Gradient>,
}

/// A fill pattern by its name in the files ("gray125", "darkDown", …) and its colour; `fill` lies behind it.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Pattern {
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
}

/// A gradient fill: along `angle`, or ("path") outwards from the box given by its edges (parts of 1).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Gradient {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    #[serde(default)]
    pub angle: f64,
    #[serde(default)]
    pub left: f64,
    #[serde(default)]
    pub right: f64,
    #[serde(default)]
    pub top: f64,
    #[serde(default)]
    pub bottom: f64,
    pub stops: Vec<(f64, String)>,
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
        // A plain colour / fill / font replaces the theme reference it came from.
        for (plain, themed) in [("color", "colorTheme"), ("fill", "fillTheme"), ("font", "fontTheme")] {
            if patch.contains_key(plain) && !patch.contains_key(themed) {
                base.remove(themed);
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
    /// More areas of the same rule (its values count together).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub also: Vec<Rect>,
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

impl Rule {
    /// Every area of the rule.
    pub fn areas(&self) -> impl Iterator<Item = Rect> + '_ {
        std::iter::once(self.range).chain(self.also.iter().copied())
    }

    /// Its areas, changed one by one; false when none is left.
    pub fn map_areas(&mut self, f: impl Fn(Rect) -> Option<Rect>) -> bool {
        let mut left: Vec<Rect> = self.areas().filter_map(f).collect();
        if left.is_empty() {
            return false;
        }
        self.range = left.remove(0);
        self.also = left;
        true
    }

    /// The texts that may be formulas: the values, and the thresholds of scales.
    pub fn texts_mut(&mut self) -> Vec<&mut String> {
        let points = match self.extra.get_mut("points") {
            Some(Json::Array(a)) => a.iter_mut().filter_map(|p| if let Some(Json::String(s)) = p.get_mut("value") { Some(s) } else { None }).collect(),
            _ => Vec::new(),
        };
        self.values.iter_mut().chain(points).collect()
    }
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

/// A cell position in JSON: `{ "r", "c" }`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct At {
    pub r: u32,
    pub c: u32,
}

/// One sparkline: the cell it is drawn in and the data it draws (`"Sheet1!A2:E2"` or `"A2:E2"`).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Sparkline {
    pub r: u32,
    pub c: u32,
    #[serde(default)]
    pub data: String,
}

fn line() -> String {
    "line".into()
}

fn spark_color() -> String {
    "#376092".into()
}

fn neg_color() -> String {
    "#d00000".into()
}

/// A group of sparklines that share a type and colours.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SparkGroup {
    /// line | column | winLoss
    #[serde(rename = "type", default = "line")]
    pub kind: String,
    #[serde(default = "spark_color")]
    pub color: String,
    #[serde(default = "neg_color")]
    pub negative_color: String,
    #[serde(default = "neg_color")]
    pub marker_color: String,
    #[serde(default)]
    pub markers: bool,
    #[serde(default)]
    pub high: bool,
    #[serde(default)]
    pub low: bool,
    #[serde(default)]
    pub first: bool,
    #[serde(default)]
    pub last: bool,
    #[serde(default)]
    pub negative: bool,
    #[serde(default)]
    pub items: Vec<Sparkline>,
    #[serde(flatten)]
    pub extra: Map<String, Json>,
}

/// A value field of a pivot table: the source field and how it is summed up.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct PivotValue {
    pub field: String,
    /// sum | count | average | min | max | product | countNums | stdDev | stdDevp | var | varp
    #[serde(default = "sum")]
    pub func: String,
    /// The caption; empty = "Sum of …".
    #[serde(default)]
    pub name: String,
    /// How the values are shown; empty = as they are. grand | row | col | parentRow | parentCol | parent | pctOf |
    /// diff | pctDiff | running | pctRunning | rankAsc | rankDesc | index.
    #[serde(default, rename = "showAs", skip_serializing_if = "String::is_empty")]
    pub show_as: String,
    /// The row or column field that `show_as` compares along.
    #[serde(default, rename = "baseField", skip_serializing_if = "String::is_empty")]
    pub base_field: String,
    /// The item compared with; `@previous` and `@next` are the neighbours.
    #[serde(default, rename = "baseItem", skip_serializing_if = "String::is_empty")]
    pub base_item: String,
    /// The number format; empty = the source column's.
    #[serde(default, rename = "numFmt", skip_serializing_if = "String::is_empty")]
    pub num_fmt: String,
}

fn sum() -> String {
    "sum".into()
}

/// A report filter: the items shown (None = all).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct PivotFilter {
    pub field: String,
    #[serde(default)]
    pub items: Option<Vec<String>>,
    /// First and last day (date serials) that a timeline leaves.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub days: Option<[f64; 2]>,
    /// A period beside today ("thisMonth", "lastWeek", …; `days` holds it as of the last refresh), or
    /// a month or quarter of any year ("M3", "Q1").
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub period: Option<String>,
}

/// A condition on an item's label or value. Operators: equals | notEquals | greater | greaterEqual | less |
/// lessEqual | between | notBetween, and for labels also beginsWith | notBeginsWith | endsWith | notEndsWith |
/// contains | notContains.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct PivotTest {
    pub op: String,
    #[serde(default)]
    pub a: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub b: String,
    /// The value field (its place among the values) a value filter looks at.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub by: usize,
}

/// The first or last items of a field by a value.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct PivotTop {
    pub n: f64,
    /// items | percent | sum
    #[serde(default)]
    pub kind: String,
    #[serde(default, skip_serializing_if = "is_false")]
    pub bottom: bool,
    #[serde(default, skip_serializing_if = "is_zero")]
    pub by: usize,
}

fn is_zero(n: &usize) -> bool {
    *n == 0
}

fn is_false(b: &bool) -> bool {
    !*b
}

/// An item of a field.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct PivotItem {
    pub field: String,
    pub item: String,
}

/// How one field of a pivot table is sorted, filtered, totalled and folded.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PivotField {
    pub field: String,
    /// The name shown instead of the field's own.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub caption: String,
    /// asc | desc | manual (by `order`); empty = ascending.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub sort: String,
    /// Sort by this value field instead of the labels.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sort_by: Option<usize>,
    /// The items of the other axis (field, item) whose values `sort_by` takes; none: the grand total.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sort_at: Vec<PivotItem>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub order: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<PivotTest>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub value: Option<PivotTest>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub top: Option<PivotTop>,
    /// Subtotal functions: None = the table's setting with each value's own function, empty = none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub subtotals: Option<Vec<String>>,
    /// Items whose details are folded away.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub collapsed: Vec<String>,
}

/// Items of a manual group.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct PivotGroupItem {
    pub name: String,
    pub items: Vec<String>,
}

/// A field made by grouping the items of another one. With the name of its base it takes the base's place.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct PivotGroup {
    pub name: String,
    /// The field that is grouped.
    pub field: String,
    /// number | seconds | minutes | hours | days | months | quarters | years | items
    pub by: String,
    /// Where the groups start and end (None: at the smallest and largest value).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub end: Option<f64>,
    /// The width of number groups, or the days of day groups.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub step: Option<f64>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub groups: Vec<PivotGroupItem>,
}

/// A calculated field (a formula over the sums of fields), or a calculated item of a field (a formula over its items).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct PivotCalc {
    pub name: String,
    pub formula: String,
    /// The field of a calculated item; empty for a calculated field.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub field: String,
}

/// The pivot style: `PivotStyleLight16` … and what it marks.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PivotStyle {
    pub name: String,
    #[serde(default = "yes")]
    pub row_headers: bool,
    #[serde(default = "yes")]
    pub col_headers: bool,
    #[serde(default)]
    pub row_stripes: bool,
    #[serde(default)]
    pub col_stripes: bool,
}

impl Default for PivotStyle {
    fn default() -> Self {
        PivotStyle { name: String::new(), row_headers: true, col_headers: true, row_stripes: false, col_stripes: false }
    }
}

/// A pivot table: a summary of a source range written into the cells from (r, c).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Pivot {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub name: String,
    /// The source with its header row, as `Sheet1!A1:D20`.
    pub source: String,
    #[serde(default)]
    pub r: u32,
    #[serde(default)]
    pub c: u32,
    #[serde(default)]
    pub rows: Vec<String>,
    #[serde(default)]
    pub cols: Vec<String>,
    #[serde(default)]
    pub values: Vec<PivotValue>,
    #[serde(default)]
    pub filters: Vec<PivotFilter>,
    /// A grand total column (when there are column fields).
    #[serde(default = "yes")]
    pub row_totals: bool,
    /// A grand total row.
    #[serde(default = "yes")]
    pub col_totals: bool,
    /// A total under each outer row item.
    #[serde(default = "yes")]
    pub subtotals: bool,
    /// compact | outline; empty = tabular.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub form: String,
    /// Outer labels on every row (tabular and outline).
    #[serde(default, skip_serializing_if = "is_false")]
    pub repeat_labels: bool,
    /// Totals on the group's own row (compact and outline).
    #[serde(default, skip_serializing_if = "is_false")]
    pub subtotals_top: bool,
    /// An empty row after each outer item.
    #[serde(default, skip_serializing_if = "is_false")]
    pub blank_rows: bool,
    /// Several values stand below each other instead of side by side.
    #[serde(default, skip_serializing_if = "is_false")]
    pub values_on_rows: bool,
    /// The place of the values among the fields of their axis (None: after them).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub values_at: Option<usize>,
    /// What empty cells and cells with an error show.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub empty_text: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub error_text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub style: Option<PivotStyle>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub fields: Vec<PivotField>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub groups: Vec<PivotGroup>,
    /// Calculated fields and items.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub calc: Vec<PivotCalc>,
    /// The cells the table covers now (set when it is drawn).
    #[serde(default)]
    pub range: Option<Rect>,
    #[serde(flatten)]
    pub extra: Map<String, Json>,
}

/// A named set of values for some cells (what-if analysis).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Scenario {
    pub name: String,
    #[serde(default)]
    pub comment: String,
    #[serde(default)]
    pub cells: Vec<At>,
    #[serde(default)]
    pub values: Vec<String>,
}

/// A what-if data table: `range` covers the formulas, the input values and the results
/// (the results are `range` without its first row and column).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DataTable {
    pub range: Rect,
    #[serde(default)]
    pub row_input: Option<At>,
    #[serde(default)]
    pub col_input: Option<At>,
}

fn yes_t() -> bool {
    true
}

fn medium2() -> String {
    "TableStyleMedium2".into()
}

/// A column of a formatted table.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TableColumn {
    /// The header text (unique in the table).
    pub name: String,
    /// The total row's function: none|sum|average|count|countNums|max|min|stdDev|var|custom.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub total: Option<String>,
    /// The total row's label (in a column without a function).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub total_label: Option<String>,
    /// A calculated column's formula (with `=`), filled into every data row.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub formula: Option<String>,
}

/// A formatted table: `range` covers the header row, the data and the total row.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Table {
    pub name: String,
    pub range: Rect,
    #[serde(default = "yes_t")]
    pub header: bool,
    #[serde(default)]
    pub totals: bool,
    #[serde(default)]
    pub columns: Vec<TableColumn>,
    #[serde(default = "medium2")]
    pub style: String,
    #[serde(default = "yes_t")]
    pub banded_rows: bool,
    #[serde(default)]
    pub banded_cols: bool,
    #[serde(default)]
    pub first_col: bool,
    #[serde(default)]
    pub last_col: bool,
    #[serde(default = "yes_t")]
    pub filter_button: bool,
    /// Filter criteria by sheet column (as the sheet filter's `columns`).
    #[serde(default)]
    pub filter: BTreeMap<String, Json>,
    #[serde(flatten)]
    pub extra: Map<String, Json>,
}

impl Default for Table {
    fn default() -> Self {
        serde_json::from_value(serde_json::json!({ "name": "Table1", "range": { "r1": 0, "c1": 0, "r2": 0, "c2": 0 } })).expect("defaults")
    }
}

impl Table {
    /// The data rows (without header and total rows); None when there are none.
    pub fn data(&self) -> Option<Rect> {
        let r1 = self.range.r1 + self.header as u32;
        let r2 = self.range.r2 as i64 - self.totals as i64;
        (r2 >= r1 as i64).then(|| Rect::new(r1, self.range.c1, r2 as u32, self.range.c2))
    }
    pub fn header_row(&self) -> Option<u32> {
        self.header.then_some(self.range.r1)
    }
    pub fn totals_row(&self) -> Option<u32> {
        self.totals.then_some(self.range.r2)
    }
    /// The sheet column of a table column, by name (case-insensitive).
    pub fn col_of(&self, name: &str) -> Option<u32> {
        self.columns.iter().position(|c| c.name.eq_ignore_ascii_case(name)).map(|i| self.range.c1 + i as u32)
    }
}

/// The settings of a timeline.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Timeline {
    /// years | quarters | months | days
    pub level: String,
}

/// A slicer: a floating box of item buttons for a table column or a pivot field.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Slicer {
    pub id: String,
    pub name: String,
    /// The table's name (for a table slicer).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub table: Option<String>,
    /// The pivot table's id (for a pivot slicer).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pivot: Option<String>,
    /// More pivot tables that a pivot slicer filters.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub more: Vec<String>,
    /// A timeline: the slicer chooses a span of days of a date field.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub timeline: Option<Timeline>,
    /// The table column or the pivot field (the source's header text).
    pub field: String,
    #[serde(default)]
    pub caption: String,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    /// Button columns.
    #[serde(default)]
    pub columns: u32,
    #[serde(default)]
    pub style: String,
    #[serde(flatten)]
    pub extra: Map<String, Json>,
}

impl DataTable {
    pub fn results(&self) -> Option<Rect> {
        if self.range.r2 > self.range.r1 && self.range.c2 > self.range.c1 {
            Some(Rect::new(self.range.r1 + 1, self.range.c1 + 1, self.range.r2, self.range.c2))
        } else {
            None
        }
    }
}

/// A password kept as the file had it: the legacy 16-bit hash, or a salted hash.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Password {
    /// The legacy hash, four hex digits.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hash: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub algorithm: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hash_value: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub salt_value: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub spin_count: Option<u32>,
}

impl Password {
    pub fn is_set(&self) -> bool {
        self.hash.is_some() || self.hash_value.is_some()
    }
}

/// A protected sheet: what may still be done on it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SheetProtection {
    #[serde(default)]
    pub password: Password,
    #[serde(default = "yes")]
    pub select_locked: bool,
    #[serde(default = "yes")]
    pub select_unlocked: bool,
    #[serde(default)]
    pub format_cells: bool,
    #[serde(default)]
    pub format_columns: bool,
    #[serde(default)]
    pub format_rows: bool,
    #[serde(default)]
    pub insert_columns: bool,
    #[serde(default)]
    pub insert_rows: bool,
    #[serde(default)]
    pub insert_hyperlinks: bool,
    #[serde(default)]
    pub delete_columns: bool,
    #[serde(default)]
    pub delete_rows: bool,
    #[serde(default)]
    pub sort: bool,
    #[serde(default)]
    pub auto_filter: bool,
    #[serde(default)]
    pub pivot_tables: bool,
    #[serde(default)]
    pub objects: bool,
    #[serde(default)]
    pub scenarios: bool,
}

impl Default for SheetProtection {
    fn default() -> Self {
        serde_json::from_value(Json::Object(Map::new())).expect("defaults")
    }
}

/// A protected workbook structure (sheets cannot be added, removed, moved, renamed or hidden).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookProtection {
    #[serde(default)]
    pub password: Password,
    #[serde(default = "yes")]
    pub structure: bool,
    #[serde(default)]
    pub windows: bool,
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
    /// Parts of a typed text that look different from the cell (looks.rs).
    pub rich: Option<Arc<Vec<crate::looks::Run>>>,
}

impl Cell {
    pub fn is_blank(&self) -> bool {
        self.style == 0 && self.is_bare()
    }
    /// Nothing but a look.
    pub fn is_bare(&self) -> bool {
        self.input.is_empty()
            && self.formula.is_none()
            && self.value.is_empty()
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
    /// The looks of whole columns and rows, for the cells that are not there (a row's go first). A cell
    /// that is there has its own.
    pub col_styles: BTreeMap<u32, u32>,
    pub row_styles: BTreeMap<u32, u32>,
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
    /// Drawing shapes over the cells (see shapes.rs): boxes in points (72 an inch), not in the px of charts
    /// and pictures. In JSON they are the sheet's "shapes" (missing: none), so a writer that keeps a sheet's
    /// JSON for what its format cannot say (xls) has them with `json::sheet_meta` and back with `sheet_fields`.
    pub shapes: Vec<crate::shapes::Shape>,
    pub gridlines: bool,
    pub zoom: f64,
    /// Outline (grouping) levels 1‥8 of rows and columns (missing = 0).
    pub row_levels: BTreeMap<u32, u8>,
    pub col_levels: BTreeMap<u32, u8>,
    /// Summary rows / columns whose group is collapsed.
    pub collapsed_rows: BTreeSet<u32>,
    pub collapsed_cols: BTreeSet<u32>,
    /// Where a group's summary row / column sits: below / right of the details (default).
    pub summary_below: bool,
    pub summary_right: bool,
    pub sparklines: Vec<SparkGroup>,
    pub pivots: Vec<Pivot>,
    pub scenarios: Vec<Scenario>,
    pub data_tables: Vec<DataTable>,
    pub protection: Option<SheetProtection>,
    /// Formatted tables (list objects); their names are unique in the workbook.
    pub tables: Vec<Table>,
    /// Slicers: item buttons that filter a table column or a pivot field.
    pub slicers: Vec<Slicer>,
    /// Form controls, threaded comments, linked pictures, queries (and, on sheet 0, the
    /// workbook's theme, cell styles and properties): see misc.rs.
    pub misc: crate::misc::SheetMisc,
    /// Page setup, print area, print titles and manual page breaks.
    pub page: crate::pagesetup::PageSetup,
    /// Cells show their formulas instead of their values.
    pub show_formulas: bool,
    /// Error-checking results the user chose to ignore.
    pub ignored_errors: Vec<crate::audit::IgnoredError>,
    /// The Solver model of this sheet.
    pub solver: Option<crate::solver::SolverModel>,
}

pub const DEFAULT_COL_WIDTH: f64 = 72.0;
pub const DEFAULT_ROW_HEIGHT: f64 = 22.0;

impl Sheet {
    /// Makes it a chart sheet: no cells to see, its one chart over the whole of it and of a landscape page.
    pub fn make_chart_sheet(&mut self) {
        self.misc.view.chart = true;
        self.gridlines = false;
        self.page.landscape = true;
    }

    pub fn new(name: &str) -> Sheet {
        Sheet {
            name: name.to_string(),
            color: None,
            hidden: false,
            cells: BTreeMap::new(),
            col_widths: BTreeMap::new(),
            row_heights: BTreeMap::new(),
            col_styles: BTreeMap::new(),
            row_styles: BTreeMap::new(),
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
            shapes: Vec::new(),
            gridlines: true,
            zoom: 1.0,
            row_levels: BTreeMap::new(),
            col_levels: BTreeMap::new(),
            collapsed_rows: BTreeSet::new(),
            collapsed_cols: BTreeSet::new(),
            summary_below: true,
            summary_right: true,
            sparklines: Vec::new(),
            pivots: Vec::new(),
            scenarios: Vec::new(),
            data_tables: Vec::new(),
            protection: None,
            tables: Vec::new(),
            slicers: Vec::new(),
            misc: Default::default(),
            page: Default::default(),
            show_formulas: false,
            ignored_errors: Vec::new(),
            solver: None,
        }
    }

    /// Whether a cell may not be changed (a protected sheet and a locked cell).
    pub fn locked(&self, styles: &Styles, r: u32, c: u32) -> bool {
        self.protection.is_some() && styles.get(self.style_of(r, c)).locked != Some(false) && !self.misc.view.lets(r, c)
    }

    /// The data table whose results cover (r, c).
    pub fn table_at(&self, r: u32, c: u32) -> Option<&DataTable> {
        self.data_tables.iter().find(|t| t.results().is_some_and(|x| x.contains(r, c)))
    }

    pub fn get(&self, r: u32, c: u32) -> Option<&Cell> {
        self.cells.get(&(r, c))
    }

    pub fn value(&self, r: u32, c: u32) -> &Value {
        static EMPTY: Value = Value::Empty;
        self.cells.get(&(r, c)).map(|c| &c.value).unwrap_or(&EMPTY)
    }

    pub fn cell_mut(&mut self, r: u32, c: u32) -> &mut Cell {
        let base = self.base_style(r, c);
        self.cells.entry((r, c)).or_insert_with(|| Cell { style: base, ..Default::default() })
    }

    /// The look of a cell that is not there: its row's, else its column's.
    pub fn base_style(&self, r: u32, c: u32) -> u32 {
        if self.row_styles.is_empty() && self.col_styles.is_empty() {
            return 0;
        }
        self.row_styles.get(&r).or_else(|| self.col_styles.get(&c)).copied().unwrap_or(0)
    }
    pub fn style_of(&self, r: u32, c: u32) -> u32 {
        self.get(r, c).map_or_else(|| self.base_style(r, c), |x| x.style)
    }
    /// Nothing is in the cell, and it looks as if it were not there.
    pub fn is_idle(&self, r: u32, c: u32, cell: &Cell) -> bool {
        let base = self.base_style(r, c);
        if base == 0 { cell.is_blank() } else { cell.style == base && cell.is_bare() }
    }

    /// Removes the cell when nothing is left in it.
    pub fn tidy(&mut self, r: u32, c: u32) {
        if self.cells.get(&(r, c)).is_some_and(|x| self.is_idle(r, c, x)) {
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
    /// The sheet the name belongs to (None: the whole workbook).
    pub scope: Option<String>,
    pub comment: String,
}

impl DefName {
    pub fn new(name: &str, refers: &str) -> DefName {
        let refers = refers.trim().trim_start_matches('=').to_string();
        let expr = crate::formula::parse_areas(&refers).ok().map(Arc::new);
        DefName { name: name.to_string(), refers, expr, scope: None, comment: String::new() }
    }
    pub fn scoped(mut self, scope: Option<String>) -> DefName {
        self.scope = scope;
        self
    }
    /// The same name in the same scope.
    pub fn is(&self, name: &str, scope: Option<&str>) -> bool {
        self.name.to_lowercase() == name.to_lowercase() && self.scope.as_deref().map(str::to_lowercase) == scope.map(str::to_lowercase)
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
    pub protection: Option<BookProtection>,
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
        let mut all = self.names.iter().filter(|n| n.name.to_lowercase() == lower);
        let first = all.next()?;
        Some(if first.scope.is_none() { first } else { all.find(|n| n.scope.is_none()).unwrap_or(first) })
    }
    /// What a name means in a formula on sheet `home`: the sheet's own name first, then the workbook's.
    /// `Sheet1!Rate` asks for the name of that sheet.
    pub fn name_at(&self, home: usize, name: &str) -> Option<&DefName> {
        if self.names.is_empty() {
            return None;
        }
        let split = crate::formula::split_name(name);
        let (sheet, plain) = match &split {
            Some((s, n)) => (Some(s.as_str()), *n),
            None => (self.sheets.get(home).map(|s| s.name.as_str()), name),
        };
        let (lower, sheet) = (plain.to_lowercase(), sheet.map(str::to_lowercase));
        let mut global = None;
        for n in self.names.iter().filter(|n| n.name.to_lowercase() == lower) {
            match &n.scope {
                Some(s) if Some(s.to_lowercase()) == sheet => return Some(n),
                None => global = global.or(Some(n)),
                _ => {}
            }
        }
        global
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
