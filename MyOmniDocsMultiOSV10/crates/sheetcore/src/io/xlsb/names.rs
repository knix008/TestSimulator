//! The words of the XML form, in the order of their numbers in the binary one.

/// Words whose numbers have gaps, with the number of each.
pub type Numbered = [(u32, &'static str)];

pub fn name_of(list: &Numbered, n: u32) -> Option<&'static str> {
    list.iter().find(|x| x.0 == n).map(|x| x.1)
}
pub fn number_of(list: &Numbered, name: &str) -> Option<u32> {
    list.iter().find(|x| x.1 == name).map(|x| x.0)
}
pub fn index_of(list: &[&str], name: &str) -> Option<u32> {
    list.iter().position(|x| *x == name).map(|i| i as u32)
}

pub const UNDERLINES: [(u32, &str); 4] = [(1, "single"), (2, "double"), (0x21, "singleAccounting"), (0x22, "doubleAccounting")];
#[rustfmt::skip]
pub const PATTERNS: [&str; 19] = [
    "none", "solid", "mediumGray", "darkGray", "lightGray", "darkHorizontal", "darkVertical", "darkDown", "darkUp", "darkGrid", "darkTrellis",
    "lightHorizontal", "lightVertical", "lightDown", "lightUp", "lightGrid", "lightTrellis", "gray125", "gray0625",
];
/// The pattern number that means a gradient.
pub const GRADIENT: u32 = 40;
#[rustfmt::skip]
pub const BORDERS: [&str; 14] = [
    "none", "thin", "medium", "dashed", "dotted", "thick", "double", "hair", "mediumDashed", "dashDot", "mediumDashDot", "dashDotDot", "mediumDashDotDot",
    "slantDashDot",
];
pub const H_ALIGN: [&str; 8] = ["general", "left", "center", "right", "fill", "justify", "centerContinuous", "distributed"];
pub const V_ALIGN: [&str; 5] = ["top", "center", "bottom", "justify", "distributed"];
pub const PANES: [&str; 4] = ["bottomRight", "topRight", "bottomLeft", "topLeft"];
/// What a protected sheet forbids (the first says that it is protected).
#[rustfmt::skip]
pub const GUARDS: [&str; 16] = [
    "sheet", "objects", "scenarios", "formatCells", "formatColumns", "formatRows", "insertColumns", "insertRows", "insertHyperlinks", "deleteColumns",
    "deleteRows", "selectLockedCells", "sort", "autoFilter", "pivotTables", "selectUnlockedCells",
];
#[rustfmt::skip]
pub const ICON_SETS: [&str; 17] = [
    "3Arrows", "3ArrowsGray", "3Flags", "3TrafficLights1", "3TrafficLights2", "3Signs", "3Symbols", "3Symbols2", "4Arrows", "4ArrowsGray", "4RedToBlack",
    "4Rating", "4TrafficLights", "5Arrows", "5ArrowsGray", "5Rating", "5Quarters",
];
/// The kinds of points of scales, bars and icons.
pub const POINTS: [(u32, &str); 6] = [(1, "num"), (2, "min"), (3, "max"), (4, "percent"), (5, "percentile"), (7, "formula")];
/// How a rule compares (from 1).
pub const RULE_OPS: [&str; 8] = ["between", "notBetween", "equal", "notEqual", "greaterThan", "lessThan", "greaterThanOrEqual", "lessThanOrEqual"];
/// Rules for texts: the kind and its operator.
pub const TEXT_RULES: [(&str, &str); 4] = [("containsText", "containsText"), ("notContainsText", "notContains"), ("beginsWith", "beginsWith"), ("endsWith", "endsWith")];
/// Days of a rule.
#[rustfmt::skip]
pub const DAYS: [(u32, &str); 10] = [
    (0, "today"), (1, "yesterday"), (2, "last7Days"), (3, "thisWeek"), (4, "lastWeek"), (5, "lastMonth"), (6, "tomorrow"), (7, "nextWeek"),
    (8, "nextMonth"), (9, "thisMonth"),
];
/// The same days as kinds of rules.
#[rustfmt::skip]
pub const DAY_RULES: [(u32, &str); 10] = [
    (15, "today"), (16, "tomorrow"), (17, "yesterday"), (18, "last7Days"), (19, "lastMonth"), (20, "nextMonth"), (21, "thisWeek"), (22, "nextWeek"),
    (23, "lastWeek"), (24, "thisMonth"),
];
pub const CHECKS: [&str; 8] = ["none", "whole", "decimal", "list", "date", "time", "textLength", "custom"];
pub const CHECK_OPS: [&str; 8] = ["between", "notBetween", "equal", "notEqual", "greaterThan", "lessThan", "greaterThanOrEqual", "lessThanOrEqual"];
pub const FILTER_OPS: [(u32, &str); 6] = [(1, "lessThan"), (2, "equal"), (3, "lessThanOrEqual"), (4, "greaterThan"), (5, "notEqual"), (6, "greaterThanOrEqual")];
pub const DATE_PARTS: [&str; 6] = ["year", "month", "day", "hour", "minute", "second"];
/// Filters by averages and days.
#[rustfmt::skip]
pub const PERIODS: [(u32, &str); 34] = [
    (1, "aboveAverage"), (2, "belowAverage"), (8, "tomorrow"), (9, "today"), (10, "yesterday"), (11, "nextWeek"), (12, "thisWeek"), (13, "lastWeek"),
    (14, "nextMonth"), (15, "thisMonth"), (16, "lastMonth"), (17, "nextQuarter"), (18, "thisQuarter"), (19, "lastQuarter"), (20, "nextYear"),
    (21, "thisYear"), (22, "lastYear"), (23, "yearToDate"), (24, "Q1"), (25, "Q2"), (26, "Q3"), (27, "Q4"), (28, "M1"), (29, "M2"), (30, "M3"), (31, "M4"),
    (32, "M5"), (33, "M6"), (34, "M7"), (35, "M8"), (36, "M9"), (37, "M10"), (38, "M11"), (39, "M12"),
];
/// What the last row of a table works out.
#[rustfmt::skip]
pub const TOTALS: [(u32, &str); 10] = [
    (0, "none"), (1, "average"), (2, "count"), (3, "countNums"), (4, "max"), (5, "min"), (6, "sum"), (7, "stdDev"), (8, "var"), (9, "custom"),
];
/// Marks of cells that are left alone.
#[rustfmt::skip]
pub const ERRORS_LEFT: [&str; 9] = [
    "evalError", "emptyCellReference", "numberStoredAsText", "formulaRange", "formula", "twoDigitTextYear", "unlockedFormula", "listDataValidation",
    "calculatedColumn",
];
