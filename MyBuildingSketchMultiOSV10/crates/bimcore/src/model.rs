//! The building model: levels, grids, types and elements. An element has a category, a type, a
//! level, a path or outline in plan, and parameters; what is missing comes from its type and then
//! from the defaults of its category.
use crate::geom::*;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;

pub const FORMAT: &str = "mybuildingsketch";
pub const VERSION: u32 = 1;
pub type Id = u32;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Level {
    pub id: Id,
    pub name: String,
    pub z: f64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Grid {
    pub id: Id,
    pub name: String,
    pub a: P2,
    pub b: P2,
}

/// One layer of a wall, floor, roof or ceiling, from the outside in (from the top down).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Layer {
    pub material: String,
    pub t: f64,
    #[serde(default)]
    pub role: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct EType {
    pub id: String,
    pub cat: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub layers: Vec<Layer>,
    #[serde(default)]
    pub p: Map<String, Value>,
}

impl EType {
    pub fn thickness(&self) -> f64 {
        self.layers.iter().map(|l| l.t).sum()
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Elem {
    #[serde(default)]
    pub id: Id,
    pub cat: String,
    #[serde(default)]
    pub ty: String,
    #[serde(default)]
    pub level: Id,
    /// Wall, beam, pipe: the line. Floor, roof, room: the outline. Others: the place.
    #[serde(default)]
    pub path: Vec<P2>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub holes: Vec<Vec<P2>>,
    /// The wall a door, window or opening sits in.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub host: Option<Id>,
    #[serde(default)]
    pub p: Map<String, Value>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Doc {
    pub format: String,
    pub version: u32,
    pub name: String,
    /// Client, address, author, number, north …
    #[serde(default)]
    pub info: Map<String, Value>,
    pub levels: Vec<Level>,
    #[serde(default)]
    pub grids: Vec<Grid>,
    pub types: Vec<EType>,
    pub elems: BTreeMap<Id, Elem>,
    /// Components made in the editor, placed like furniture.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub components: Vec<crate::component::Component>,
    /// Groups: every copy of a group knows its place, so that a change can go to all of them.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub groups: BTreeMap<Id, Group>,
    /// Other buildings shown in this one.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub links: Vec<Link>,
    /// Scanned points.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub clouds: Vec<crate::cloud::Cloud>,
    /// Measured weather, when a file of it was read.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub weather: Option<std::sync::Arc<crate::weather::File>>,
    /// Views, sheets and schedules of the user, as the page keeps them.
    #[serde(default)]
    pub views: Vec<Value>,
    pub next: Id,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Group {
    /// Copies of one group share this number.
    pub def: Id,
    pub at: P2,
    pub rot: f64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Link {
    pub id: Id,
    pub name: String,
    pub doc: std::sync::Arc<Doc>,
    #[serde(default)]
    pub at: P2,
    #[serde(default)]
    pub z: f64,
    #[serde(default)]
    pub rot: f64,
}

impl Default for Doc {
    fn default() -> Doc {
        Doc {
            format: FORMAT.into(),
            version: VERSION,
            name: String::new(),
            info: Map::new(),
            levels: vec![Level { id: 1, name: "1F".into(), z: 0.0 }, Level { id: 2, name: "2F".into(), z: 3300.0 }],
            grids: vec![],
            types: default_types(),
            elems: BTreeMap::new(),
            components: vec![],
            groups: BTreeMap::new(),
            links: vec![],
            clouds: vec![],
            weather: None,
            views: vec![],
            next: 10,
        }
    }
}

/// The categories: id, Korean, English, and what `path` means.
pub const CATEGORIES: &[(&str, &str, &str, &str)] = &[
    ("wall", "벽", "Walls", "line"),
    ("curtain", "커튼월", "Curtain walls", "line"),
    ("door", "문", "Doors", "hosted"),
    ("window", "창", "Windows", "hosted"),
    ("opening", "개구부", "Openings", "hosted"),
    ("skylight", "천창", "Skylights", "roof"),
    ("dormer", "지붕창", "Dormers", "roof"),
    ("floor", "바닥", "Floors", "area"),
    ("ceiling", "천장", "Ceilings", "area"),
    ("roof", "지붕", "Roofs", "area"),
    ("column", "기둥", "Columns", "point"),
    ("beam", "보", "Beams", "line"),
    ("brace", "가새", "Braces", "line"),
    ("foundation", "기초", "Foundations", "point"),
    ("strip", "줄기초", "Wall footings", "line"),
    ("mat", "온통기초", "Foundation slabs", "area"),
    ("rebar", "철근", "Reinforcement", "host"),
    ("fabric", "용접 철망", "Fabric reinforcement", "host"),
    ("stair", "계단", "Stairs", "line"),
    ("ramp", "경사로", "Ramps", "line"),
    ("railing", "난간", "Railings", "line"),
    ("room", "실", "Rooms", "area"),
    ("asset", "가구·비품", "Furniture and equipment", "point"),
    ("duct", "덕트", "Ducts", "line"),
    ("pipe", "배관", "Pipes", "line"),
    ("tray", "케이블 트레이", "Cable trays", "line"),
    ("conduit", "전선관", "Conduits", "line"),
    ("inline", "배관·덕트 부속", "Pipe and duct accessories", "run"),
    ("wire", "배선", "Wires", "line"),
    ("mass", "매스", "Masses", "area"),
    ("site", "대지", "Site", "area"),
    ("terrain", "지형", "Terrain", "area"),
    ("joint", "철골 접합", "Steel connections", "host"),
    ("form", "자유 형상", "Free forms", "area"),
    ("skin", "커튼 시스템", "Curtain systems", "host"),
    ("joists", "보 시스템", "Beam systems", "area"),
    ("truss", "트러스", "Trusses", "line"),
    ("shaft", "샤프트", "Shafts", "area"),
    ("divider", "실 구분선", "Room separation lines", "line"),
    ("area", "면적", "Areas", "area"),
    ("lot", "대지 경계", "Property lines", "area"),
    ("parking", "주차 구획", "Parking", "line"),
    ("letters", "입체 글자", "Model text", "point"),
    ("mline", "모델 선", "Model lines", "line"),
    ("decal", "벽 그림", "Decals", "hosted"),
    ("load", "하중", "Loads", "note"),
    ("image", "밑그림", "Pictures", "point"),
    ("solid", "가져온 형상", "Imported solids", "point"),
    ("note", "주석", "Annotations", "note"),
];

pub fn category(id: &str) -> Option<&'static (&'static str, &'static str, &'static str, &'static str)> {
    CATEGORIES.iter().find(|c| c.0 == id)
}

/// What a parameter is when neither the element nor its type says it.
pub fn fallback(cat: &str, key: &str) -> f64 {
    match (cat, key) {
        ("wall" | "curtain", "height") => 3000.0,
        ("curtain", "panel") => 1500.0,
        ("curtain", "row") => 1500.0,
        ("curtain", "mullion") => 60.0,
        ("door", "width") => 900.0,
        ("door", "height") => 2100.0,
        ("window", "width" | "height") => 1200.0,
        ("window", "sill") => 900.0,
        ("opening", "width") => 1000.0,
        ("opening", "height") => 2100.0,
        ("ceiling", "offset") => 2600.0,
        ("roof", "slope") => 30.0,
        ("skylight", "width") => 800.0,
        ("skylight", "height") => 1200.0,
        ("skylight", "curb") => 100.0,
        ("dormer", "width") => 2000.0,
        ("dormer", "height") => 1500.0,
        ("dormer", "slope") => 35.0,
        ("dormer", "overhang") => 200.0,
        ("fabric", "bar") => 8.0,
        ("fabric", "gap") => 150.0,
        ("fabric", "cover") => 40.0,
        ("fabric", "lap") => 300.0,
        ("fabric", "sheetWidth") => 2400.0,
        ("fabric", "sheetLength") => 6000.0,
        ("conduit", "width") => 28.0,
        ("conduit", "offset") => 2700.0,
        ("inline", "height") => 0.0,
        ("parking", "width") => 2500.0,
        ("parking", "depth") => 5000.0,
        ("parking", "angle") => 90.0,
        ("letters", "height") => 400.0,
        ("letters", "depth") => 50.0,
        ("decal", "width" | "height") => 1200.0,
        ("decal", "sill") => 900.0,
        ("roof", "overhang") => 0.0,
        ("column", "width" | "depth") => 500.0,
        ("column", "height") => 3300.0,
        ("beam" | "brace", "width") => 300.0,
        ("beam" | "brace", "depth") => 500.0,
        ("foundation", "width" | "depth") => 1800.0,
        ("foundation", "height") => 500.0,
        ("strip", "width") => 800.0,
        ("strip", "height") => 400.0,
        ("mat", "height") => 800.0,
        ("stair", "width") => 1200.0,
        ("stair", "height") => 3300.0,
        ("stair", "tread") => 280.0,
        ("stair", "riser") => 175.0,
        ("ramp", "width") => 1500.0,
        ("ramp", "thick") => 150.0,
        ("railing", "height") => 1100.0,
        ("railing", "gap") => 120.0,
        ("room", "height") => 2700.0,
        ("duct", "width") => 400.0,
        ("duct", "depth") => 250.0,
        ("duct", "offset") => 2900.0,
        ("pipe", "width") => 100.0,
        ("pipe", "offset") => 2800.0,
        ("tray", "width") => 300.0,
        ("tray", "depth") => 100.0,
        ("tray", "offset") => 2850.0,
        ("mass", "height") => 9000.0,
        ("form", "height") => 3000.0,
        ("form" | "mass", "width" | "depth") => 300.0,
        ("skin", "panel" | "row") => 1500.0,
        ("skin", "mullion") => 60.0,
        ("skin", "flat") => 25.0,
        ("joists", "gap") => 2000.0,
        ("joists", "width") => 150.0,
        ("joists", "depth") => 300.0,
        ("truss", "panel") => 1500.0,
        ("truss", "depth") => 1500.0,
        ("truss", "width") => 120.0,
        ("shaft", "height") => 12000.0,
        ("image", "width") => 10000.0,
        ("floor", "edgeWidth") => 300.0,
        ("site", "thick") => 300.0,
        ("terrain", "step") => 1000.0,
        ("terrain", "base") => 3000.0,
        ("terrain", "batter") => 1.5,
        ("rebar", "bar") => 22.0,
        ("rebar", "tie") => 10.0,
        ("rebar", "gap") => 200.0,
        ("rebar", "cover") => 40.0,
        ("rebar", "count") => 8.0,
        ("joint", "thick") => 16.0,
        ("joint", "bolt") => 20.0,
        ("joint", "rows") => 3.0,
        _ => 0.0,
    }
}

fn ty(id: &str, cat: &str, name: &str, layers: &[(&str, f64, &str)], p: Value) -> EType {
    EType {
        id: id.into(),
        cat: cat.into(),
        name: name.into(),
        layers: layers.iter().map(|(m, t, r)| Layer { material: (*m).into(), t: *t, role: (*r).into() }).collect(),
        p: p.as_object().cloned().unwrap_or_default(),
    }
}

/// The types every new project starts with.
pub fn default_types() -> Vec<EType> {
    let n = || json!({});
    vec![
        ty("w-ext", "wall", "외벽 벽돌 350", &[("brick", 90., "finish"), ("air", 40., "air"), ("insulation", 60., "insulation"), ("concrete", 150., "structure"), ("plaster", 10., "finish")], json!({"exterior": true, "fire": 120})),
        ty("w-ext-stone", "wall", "외벽 석재 380", &[("stone", 30., "finish"), ("air", 70., "air"), ("insulation", 70., "insulation"), ("concrete", 200., "structure"), ("plaster", 10., "finish")], json!({"exterior": true, "fire": 120})),
        ty("w-ext-wood", "wall", "외벽 목재 220", &[("wood", 20., "finish"), ("insulation", 140., "structure"), ("board", 60., "finish")], json!({"exterior": true, "fire": 60})),
        ty("w-ext-clad", "wall", "외벽 목재 마감 350", &[("wood", 20., "finish"), ("air", 40., "air"), ("insulation", 100., "insulation"), ("concrete", 180., "structure"), ("plaster", 10., "finish")], json!({"exterior": true, "fire": 120})),
        ty("w-ext-white", "wall", "외벽 미장 300", &[("white", 20., "finish"), ("insulation", 70., "insulation"), ("concrete", 200., "structure"), ("plaster", 10., "finish")], json!({"exterior": true, "fire": 120})),
        ty("w-bear", "wall", "내력벽 180", &[("plaster", 15., "finish"), ("concrete", 150., "structure"), ("plaster", 15., "finish")], json!({"fire": 120, "structural": true})),
        ty("w-core", "wall", "코어 콘크리트 200", &[("concrete", 200., "structure")], json!({"fire": 180, "structural": true})),
        ty("w-part", "wall", "칸막이 100", &[("board", 12.5, "finish"), ("insulation", 75., "structure"), ("board", 12.5, "finish")], json!({"fire": 60})),
        ty("w-glass", "wall", "유리 칸막이 40", &[("glass", 40., "finish")], n()),
        ty("w-tile", "wall", "욕실 벽 150", &[("tile", 10., "finish"), ("block", 130., "structure"), ("tile", 10., "finish")], n()),
        ty("cw-glass", "curtain", "커튼월 1500", &[], json!({"exterior": true, "panel": 1500, "row": 1650})),
        ty("cw-fin", "curtain", "커튼월 수직 루버", &[], json!({"exterior": true, "panel": 1200, "row": 3300, "fin": 350})),
        ty("d-single", "door", "외여닫이문 900", &[], json!({"width": 900, "height": 2100})),
        ty("d-double", "door", "양여닫이문 1800", &[], json!({"width": 1800, "height": 2100, "leaves": 2})),
        ty("d-fire", "door", "방화문 1000", &[], json!({"width": 1000, "height": 2100, "fire": 60, "material": "steel"})),
        ty("d-glass", "door", "유리문 1800", &[], json!({"width": 1800, "height": 2400, "leaves": 2, "material": "glass"})),
        ty("d-slide", "door", "미닫이문 1600", &[], json!({"width": 1600, "height": 2100, "slide": true})),
        ty("n-fixed", "window", "고정창", &[], json!({"width": 1500, "height": 1500, "sill": 900})),
        ty("n-double", "window", "이중 미서기창", &[], json!({"width": 1800, "height": 1500, "sill": 900, "sashes": 2})),
        ty("n-tall", "window", "전면창", &[], json!({"width": 2400, "height": 2300, "sill": 200, "sashes": 2})),
        ty("n-store", "window", "상점 진열창", &[], json!({"width": 4500, "height": 2700, "sill": 100, "cols": 3, "rows": 2})),
        ty("d-pocket", "door", "포켓 도어 900", &[], json!({"width": 900, "height": 2100, "op": "pocket"})),
        ty("d-fold", "door", "접이문 2400", &[], json!({"width": 2400, "height": 2100, "leaves": 4, "op": "fold"})),
        ty("d-revolve", "door", "회전문 2400", &[], json!({"width": 2400, "height": 2300, "op": "revolve", "material": "glass"})),
        ty("d-overhead", "door", "오버헤드 도어 3000", &[], json!({"width": 3000, "height": 2700, "op": "overhead", "material": "steel"})),
        ty("n-high", "window", "고창", &[], json!({"width": 1200, "height": 600, "sill": 1800})),
        ty("o-plain", "opening", "개구부", &[], n()),
        ty("f-conc", "floor", "콘크리트 바닥 200", &[("screed", 50., "finish"), ("concrete", 150., "structure")], n()),
        ty("f-wood", "floor", "마루 바닥 220", &[("wood", 15., "finish"), ("screed", 55., "screed"), ("concrete", 150., "structure")], n()),
        ty("f-tile", "floor", "타일 바닥 210", &[("tile", 10., "finish"), ("screed", 50., "screed"), ("concrete", 150., "structure")], n()),
        ty("f-carpet", "floor", "카펫 바닥 210", &[("carpet", 10., "finish"), ("screed", 50., "screed"), ("concrete", 150., "structure")], n()),
        ty("f-deck", "floor", "목재 데크 120", &[("wood", 30., "finish"), ("steel", 90., "structure")], n()),
        ty("c-board", "ceiling", "석고보드 천장", &[("board", 12.5, "finish")], n()),
        ty("c-tile", "ceiling", "흡음 텍스 천장", &[("acoustic", 15., "finish")], n()),
        ty("r-flat", "roof", "평지붕 320", &[("membrane", 20., "finish"), ("insulation", 120., "insulation"), ("concrete", 180., "structure")], json!({"shape": "flat", "slope": 0})),
        ty("r-gable", "roof", "박공지붕 250", &[("rooftile", 30., "finish"), ("insulation", 140., "insulation"), ("wood", 80., "structure")], json!({"shape": "gable"})),
        ty("r-hip", "roof", "모임지붕 250", &[("rooftile", 30., "finish"), ("insulation", 140., "insulation"), ("wood", 80., "structure")], json!({"shape": "hip"})),
        ty("r-shed", "roof", "외쪽지붕 200", &[("zinc", 10., "finish"), ("insulation", 120., "insulation"), ("wood", 70., "structure")], json!({"shape": "shed", "slope": 10})),
        ty("r-barrel", "roof", "원통 지붕 200", &[("zinc", 10., "finish"), ("insulation", 120., "insulation"), ("steel", 70., "structure")], json!({"shape": "profile"})),
        ty("r-butterfly", "roof", "나비 지붕 200", &[("zinc", 10., "finish"), ("insulation", 120., "insulation"), ("wood", 70., "structure")], json!({"shape": "profile", "peak": 1200, "profile": [[0, 1], [0.5, 0], [1, 1]]})),
        ty("r-mansard", "roof", "꺾인 지붕 250", &[("rooftile", 30., "finish"), ("insulation", 140., "insulation"), ("wood", 80., "structure")], json!({"shape": "profile", "peak": 3200, "profile": [[0, 0], [0.12, 0.62], [0.5, 1], [0.88, 0.62], [1, 0]]})),
        ty("w-stack", "wall", "적층 벽 (석재 위 미장)", &[], json!({"exterior": true, "stack": [{"ty": "w-ext-stone", "h": 900}, {"ty": "w-ext-white"}], "sweeps": [{"z": 900, "h": 80, "depth": 60, "material": "stone"}]})),
        ty("r-own", "roof", "변마다 기울기 지붕 250", &[("rooftile", 30., "finish"), ("insulation", 140., "insulation"), ("wood", 80., "structure")], json!({"shape": "hip", "each": true})),
        ty("sl-fixed", "skylight", "고정 천창", &[], n()),
        ty("sl-open", "skylight", "여닫는 천창", &[], json!({"width": 780, "height": 1180, "opens": true})),
        ty("sl-dome", "skylight", "평지붕 천창 1500", &[], json!({"width": 1500, "height": 1500, "curb": 300})),
        ty("dm-gable", "dormer", "박공 지붕창", &[], n()),
        ty("dm-shed", "dormer", "외쪽 지붕창", &[], json!({"shape": "shed", "slope": 10, "width": 3200})),
        ty("r-green", "roof", "옥상 정원 450", &[("grass", 150., "finish"), ("insulation", 120., "insulation"), ("concrete", 180., "structure")], json!({"shape": "flat", "slope": 0})),
        ty("k-rc", "column", "철근콘크리트 기둥", &[], json!({"material": "concrete", "structural": true})),
        ty("k-round", "column", "원형 기둥", &[], json!({"material": "concrete", "shape": "round", "structural": true})),
        ty("k-steel", "column", "H형강 기둥", &[], json!({"material": "steel", "shape": "h", "width": 300, "depth": 300, "structural": true})),
        ty("b-rc", "beam", "철근콘크리트 보", &[], json!({"material": "concrete", "structural": true})),
        ty("b-steel", "beam", "H형강 보", &[], json!({"material": "steel", "shape": "h", "width": 200, "depth": 500, "structural": true})),
        ty("b-wood", "beam", "집성목 보", &[], json!({"material": "wood", "width": 180, "depth": 400, "structural": true})),
        ty("x-steel", "brace", "강관 가새", &[], json!({"material": "steel", "shape": "round", "width": 200, "structural": true})),
        ty("fd-pad", "foundation", "독립기초", &[], json!({"material": "concrete", "structural": true})),
        ty("fd-strip", "strip", "줄기초", &[], json!({"material": "concrete", "structural": true})),
        ty("fd-mat", "mat", "온통기초", &[], json!({"material": "concrete", "structural": true})),
        ty("s-conc", "stair", "콘크리트 계단", &[], json!({"material": "concrete"})),
        ty("s-wood", "stair", "목재 계단", &[], json!({"material": "wood", "open": true})),
        ty("s-wind", "stair", "돌음 계단", &[], json!({"material": "wood", "shape": "winder"})),
        ty("s-spiral", "stair", "나선 계단", &[], json!({"material": "steel", "shape": "spiral", "width": 900, "tread": 240})),
        ty("s-l", "stair", "꺾인 계단", &[], json!({"material": "concrete", "shape": "l"})),
        ty("s-u", "stair", "되돌음 계단", &[], json!({"material": "concrete", "shape": "u"})),
        ty("tn-ground", "terrain", "지형", &[], json!({"material": "grass"})),
        ty("j-end", "joint", "엔드 플레이트", &[], json!({"shape": "end"})),
        ty("j-fin", "joint", "전단 탭", &[], json!({"shape": "fin"})),
        ty("j-base", "joint", "베이스 플레이트", &[], json!({"shape": "base", "thick": 25, "bolt": 24})),
        ty("rp-conc", "ramp", "콘크리트 경사로", &[], json!({"material": "concrete"})),
        ty("rl-steel", "railing", "금속 난간", &[], json!({"material": "steel"})),
        ty("rl-glass", "railing", "유리 난간", &[], json!({"material": "steel", "glass": true})),
        ty("du-supply", "duct", "급기 덕트", &[], json!({"material": "galvanized", "system": "supply"})),
        ty("du-return", "duct", "환기 덕트", &[], json!({"material": "galvanized", "system": "return"})),
        ty("pi-cold", "pipe", "급수관", &[], json!({"material": "pipe-blue", "system": "cold", "width": 80})),
        ty("pi-hot", "pipe", "급탕관", &[], json!({"material": "pipe-red", "system": "hot", "width": 65})),
        ty("pi-drain", "pipe", "배수관", &[], json!({"material": "pipe-grey", "system": "drain", "width": 125, "fall": 10})),
        ty("pi-fire", "pipe", "소화관", &[], json!({"material": "pipe-red", "system": "fire", "width": 100})),
        ty("du-flex", "duct", "플렉시블 덕트", &[], json!({"material": "galvanized", "system": "supply", "shape": "round", "width": 200, "flex": true})),
        ty("pi-flex", "pipe", "플렉시블 배관", &[], json!({"material": "pipe-blue", "system": "cold", "width": 20, "flex": true})),
        ty("cd-steel", "conduit", "강제 전선관 28", &[], json!({"material": "galvanized", "system": "power", "width": 28})),
        ty("cd-pvc", "conduit", "합성수지 전선관 22", &[], json!({"material": "pipe-grey", "system": "power", "width": 22})),
        ty("in-gate", "inline", "게이트 밸브", &[], json!({"on": "pipe", "kind": "gate", "loss": 0.2})),
        ty("in-globe", "inline", "글로브 밸브", &[], json!({"on": "pipe", "kind": "globe", "loss": 6.0})),
        ty("in-check", "inline", "체크 밸브", &[], json!({"on": "pipe", "kind": "check", "loss": 2.5})),
        ty("in-strainer", "inline", "스트레이너", &[], json!({"on": "pipe", "kind": "strainer", "loss": 2.0})),
        ty("in-meter", "inline", "계량기", &[], json!({"on": "pipe", "kind": "meter", "loss": 4.0})),
        ty("in-volume", "inline", "풍량 조절 댐퍼", &[], json!({"on": "duct", "kind": "volume", "loss": 0.3})),
        ty("in-fire", "inline", "방화 댐퍼", &[], json!({"on": "duct", "kind": "fire", "loss": 0.2, "fire": 90})),
        ty("in-silencer", "inline", "소음기", &[], json!({"on": "duct", "kind": "silencer", "loss": 0.8, "length": 900})),
        ty("wr-branch", "wire", "분기 배선", &[], json!({"system": "power"})),
        ty("fb-150", "fabric", "용접 철망 8@150", &[], json!({"bar": 8, "gap": 150})),
        ty("fb-200", "fabric", "용접 철망 6@200", &[], json!({"bar": 6, "gap": 200, "lap": 250})),
        ty("pk-90", "parking", "직각 주차", &[], n()),
        ty("pk-60", "parking", "60° 주차", &[], json!({"angle": 60})),
        ty("pk-par", "parking", "평행 주차", &[], json!({"angle": 0, "width": 2000, "depth": 6000})),
        ty("lt-steel", "letters", "금속 글자", &[], json!({"material": "steel"})),
        ty("lt-wood", "letters", "목재 글자", &[], json!({"material": "wood"})),
        ty("ml-line", "mline", "모델 선", &[], n()),
        ty("dc-wall", "decal", "벽 그림", &[], n()),
        ty("tr-power", "tray", "전력 트레이", &[], json!({"material": "galvanized", "system": "power"})),
        ty("m-mass", "mass", "매스", &[], json!({"material": "mass"})),
        ty("fm-form", "form", "콘크리트 형상", &[], json!({"material": "concrete"})),
        ty("fm-wood", "form", "목재 형상", &[], json!({"material": "wood"})),
        ty("fm-void", "form", "빈 형상 (깎기)", &[], json!({"material": "void", "void": true})),
        ty("sk-glass", "skin", "유리 커튼 시스템", &[], n()),
        ty("sk-panel", "skin", "금속 패널 시스템", &[], json!({"material": "zinc", "panel": 1000, "row": 1000, "mullion": 30})),
        ty("js-steel", "joists", "철골 작은보 배열", &[], json!({"material": "steel", "shape": "h", "structural": true})),
        ty("js-wood", "joists", "목재 장선 배열", &[], json!({"material": "wood", "gap": 450, "width": 50, "depth": 250, "structural": true})),
        ty("ts-pratt", "truss", "프랫 트러스", &[], json!({"material": "steel", "shape": "pratt", "section": "round", "structural": true})),
        ty("ts-howe", "truss", "하우 트러스", &[], json!({"material": "steel", "shape": "howe", "section": "round", "structural": true})),
        ty("ts-warren", "truss", "워런 트러스", &[], json!({"material": "steel", "shape": "warren", "section": "round", "structural": true})),
        ty("ts-gable", "truss", "박공 목재 트러스", &[], json!({"material": "wood", "shape": "howe", "depth": 300, "peak": 2400, "width": 150, "structural": true})),
        ty("t-grass", "site", "잔디", &[], json!({"material": "grass"})),
        ty("t-paving", "site", "포장", &[], json!({"material": "paving"})),
        ty("t-road", "site", "도로", &[], json!({"material": "asphalt"})),
        ty("t-water", "site", "수공간", &[], json!({"material": "water"})),
    ]
}

impl Doc {
    pub fn parse(text: &str) -> Result<Doc, String> {
        let mut d: Doc = serde_json::from_str(text).map_err(|e| format!("not a building file: {e}"))?;
        if d.format != FORMAT {
            return Err("not a building file".into());
        }
        if d.version > VERSION {
            return Err("made by a newer version".into());
        }
        // A broken or hostile file must not reach the geometry with numbers that are none.
        let fine = |p: &P2| p.x.is_finite() && p.y.is_finite() && p.x.abs() < 1e8 && p.y.abs() < 1e8;
        d.elems.retain(|_, e| category(&e.cat).is_some() && e.path.iter().chain(e.holes.iter().flatten()).all(fine));
        for (id, e) in &mut d.elems {
            e.id = *id;
        }
        for t in default_types() {
            if d.ty(&t.id).is_none() {
                d.types.push(t);
            }
        }
        if d.levels.is_empty() {
            d.levels = Doc::default().levels;
        }
        d.sort_levels();
        let top = d.elems.keys().copied().chain(d.levels.iter().map(|l| l.id)).chain(d.grids.iter().map(|g| g.id)).max().unwrap_or(0);
        d.next = d.next.max(top + 1);
        Ok(d)
    }
    pub fn to_json(&self) -> String {
        serde_json::to_string(self).unwrap_or_default()
    }
    pub fn sort_levels(&mut self) {
        self.levels.sort_by(|a, b| a.z.total_cmp(&b.z));
    }
    pub fn fresh(&mut self) -> Id {
        self.next += 1;
        self.next - 1
    }
    pub fn add(&mut self, mut e: Elem) -> Id {
        let id = self.fresh();
        e.id = id;
        self.elems.insert(id, e);
        id
    }
    pub fn ty(&self, id: &str) -> Option<&EType> {
        self.types.iter().find(|t| t.id == id)
    }
    pub fn level(&self, id: Id) -> Option<&Level> {
        self.levels.iter().find(|l| l.id == id)
    }
    pub fn level_z(&self, id: Id) -> f64 {
        self.level(id).map_or(0.0, |l| l.z)
    }
    /// Element, then type, then nothing.
    pub fn val<'a>(&'a self, e: &'a Elem, key: &str) -> Option<&'a Value> {
        e.p.get(key).or_else(|| self.ty(&e.ty).and_then(|t| t.p.get(key)))
    }
    pub fn num(&self, e: &Elem, key: &str) -> f64 {
        self.val(e, key).and_then(Value::as_f64).filter(|v| v.is_finite()).unwrap_or_else(|| fallback(&e.cat, key))
    }
    pub fn text<'a>(&'a self, e: &'a Elem, key: &str) -> &'a str {
        self.val(e, key).and_then(Value::as_str).unwrap_or("")
    }
    pub fn flag(&self, e: &Elem, key: &str) -> bool {
        self.val(e, key).and_then(Value::as_bool).unwrap_or(false)
    }
    /// The height at which an element starts.
    pub fn base(&self, e: &Elem) -> f64 {
        self.level_z(e.level) + self.num(e, "offset")
    }
    /// The line of a wall or curtain wall, which may be an arc.
    pub fn track(&self, e: &Elem) -> Track {
        match e.path[..] {
            [a, b, ..] => Track { a, b, bulge: if matches!(e.cat.as_str(), "wall" | "curtain") { self.num(e, "bulge") } else { 0.0 } },
            _ => Track::default(),
        }
    }
    pub fn thickness(&self, e: &Elem) -> f64 {
        if let Some(s) = self.val(e, "stack").and_then(Value::as_array).filter(|s| !s.is_empty()) {
            return s.iter().filter_map(|s| self.ty(s["ty"].as_str().unwrap_or(""))).map(EType::thickness).fold(50.0, f64::max);
        }
        let t = self.ty(&e.ty).map_or(0.0, EType::thickness);
        if t > 0.0 {
            return t;
        }
        match e.cat.as_str() {
            "decal" => 6.0,
            "curtain" => self.num(e, "mullion").max(20.0) * 2.0,
            "wall" | "floor" | "roof" => 200.0,
            _ => 20.0,
        }
    }
    pub fn hosted(&self, wall: Id) -> impl Iterator<Item = &Elem> {
        self.elems.values().filter(move |e| e.host == Some(wall))
    }
    /// Removes elements and what sits in them.
    pub fn remove(&mut self, ids: &[Id]) -> usize {
        let before = self.elems.len();
        self.elems.retain(|id, e| !ids.contains(id) && !e.host.is_some_and(|h| ids.contains(&h)));
        before - self.elems.len()
    }
}
