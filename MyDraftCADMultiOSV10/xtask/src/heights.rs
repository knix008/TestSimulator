//! How the parts of the example drawings stand in space: kept in the drawings, used when they become models.
//! The outlines come from the drawn lines; only heights, planes and colours are told here.
use serde_json::{json, Value};

const STEEL: &str = "#9aa9ba";
const DARK: &str = "#5f7188";
const BRASS: &str = "#cfa748";
const WOOD: &str = "#c08a52";
const LIGHT: &str = "#e6cfa6";
const WHITE: &str = "#f2f4f7";
const PLASTER: &str = "#e9e4da";
const GLASS: &str = "#8cc4e8";
const GREEN: &str = "#5da05a";
const GROUND: &str = "#a9c795";

/// Walls, floor, windows and doors of the plan that two examples share.
fn plan(w: &dyn Fn(&str, &str) -> String, high: f64) -> Vec<Value> {
    let windows = [[1500, -100, 3900, 100], [7400, -100, 9200, 100], [1000, 7400, 2800, 7600], [4700, 7400, 5500, 7600], [7300, 7400, 9100, 7600], [-100, 1600, 100, 3400], [9900, 2300, 10100, 3500]];
    let doors = [[5590, -10, 5610, 1010], [4090, 1490, 5010, 1510], [2690, 4190, 2710, 5110], [7790, 4190, 7810, 5110], [3990, 5190, 4810, 5210]];
    vec![
        json!({ "name": w("바닥", "Floor"), "layers": ["walls"], "plate": true, "low": -150, "high": 150, "color": "#d8c7a8" }),
        json!({ "name": w("벽", "Walls"), "layers": ["walls"], "pick": "each", "high": high, "color": PLASTER }),
        json!({ "name": w("창 아래 벽", "Walls below windows"), "layers": ["openings"], "only": "poly", "pick": "each", "high": 900, "color": PLASTER }),
        json!({ "name": w("창 위 벽", "Walls above windows"), "layers": ["openings"], "only": "poly", "pick": "each", "low": 2100, "high": high - 2100.0, "color": PLASTER }),
        json!({ "name": w("유리", "Glass"), "layers": ["openings"], "only": "line", "within": windows, "line": 40, "low": 900, "high": 1200, "color": GLASS, "clear": 0.5 }),
        json!({ "name": w("문", "Doors"), "layers": ["openings"], "only": "line", "within": doors, "line": 40, "high": 2050, "color": WOOD }),
    ]
}
/// A circuit: a board with raised wires and signs.
fn circuit(w: &dyn Fn(&str, &str) -> String) -> Vec<Value> {
    vec![
        json!({ "name": w("판", "Board"), "layers": ["wires", "symbols"], "plate": true, "rim": 10, "low": -4, "high": 4, "color": WHITE }),
        json!({ "name": w("전선", "Wires"), "layers": ["wires"], "only": "line", "line": 1.4, "high": 2, "color": "#1a8fc4" }),
        json!({ "name": w("이음점", "Joints"), "layers": ["wires"], "only": "solid", "pick": "each", "high": 3, "color": "#1a8fc4" }),
        json!({ "name": w("기호", "Signs"), "layers": ["symbols"], "line": 1.4, "high": 3, "color": "#1f2937" }),
    ]
}

pub fn of(id: &str, ko: bool) -> Value {
    let w = |k: &str, e: &str| if ko { k } else { e }.to_string();
    let w: &dyn Fn(&str, &str) -> String = &w;
    let ring = |r: f64, n: usize| (0..n).map(|i| { let a = std::f64::consts::TAU * i as f64 / n as f64; json!([r * a.cos(), r * a.sin()]) }).collect::<Vec<_>>();
    let l = match id {
        // The section beside the front view, turned about the axis; the bolt holes from the front view.
        "flange" => vec![
            json!({ "name": w("플랜지", "Flange"), "only": "poly", "within": [[125, 20, 185, 80]], "map": [0, 1, 1, 0, 0, -130], "plane": "XZ", "turn": "y", "color": STEEL }),
            json!({ "name": w("볼트 구멍", "Bolt holes"), "only": "circle", "at": ring(57.0, 8), "low": -1, "high": 20, "op": "cut", "of": w("플랜지", "Flange") }),
        ],
        "gears" => {
            let (a, b) = ([[-80, -80, 80, 80]], [[66, -48, 162, 48]]);
            let (big, small) = (w("큰 기어", "Large gear"), w("작은 기어", "Small gear"));
            vec![
                json!({ "name": big, "within": a, "at": [[28, 0]], "high": 20, "color": STEEL }),
                json!({ "name": w("큰 기어 허브", "Hub of the large gear"), "within": a, "at": [[17, 0]], "low": -4, "high": 28, "op": "join", "of": big }),
                json!({ "name": small, "within": b, "at": [[132, 0]], "high": 20, "color": BRASS }),
                json!({ "name": w("작은 기어 허브", "Hub of the small gear"), "within": b, "at": [[125, 0]], "low": -4, "high": 28, "op": "join", "of": small }),
            ]
        }
        "shaft" => {
            let (all, name) = ([[-1, -30, 266, 30]], w("축", "Shaft"));
            vec![
                json!({ "name": name, "within": all, "turn": "x", "color": STEEL }),
                json!({ "name": w("왼쪽 키 홈", "Left keyway"), "within": all, "at": [[23, 0]], "low": 11, "high": 6, "op": "cut", "of": name }),
                json!({ "name": w("오른쪽 키 홈", "Right keyway"), "within": all, "at": [[240, 0]], "low": 10, "high": 6, "op": "cut", "of": name }),
            ]
        }
        "bolt" => {
            let name = w("볼트", "Bolt");
            vec![
                json!({ "name": name, "layers": ["visible"], "within": [[-8, -11, 51, 11]], "at": [[10, 1], [30, 1], [49, 1]], "turn": "x", "color": STEEL }),
                json!({ "name": w("볼트 머리", "Head"), "only": "poly", "within": [[-46, -12, -18, 12]], "map": [1, 0, 0, 1, 32, 0], "plane": "YZ", "low": -7.5, "high": 7.5, "op": "join", "of": name }),
                json!({ "name": w("너트", "Nut"), "layers": ["visible"], "within": [[58, -12, 86, 12]], "pick": "odd", "map": [1, 0, 0, 1, -72, 0], "plane": "YZ", "low": 62, "high": 10.8, "color": BRASS }),
            ]
        }
        "house" => {
            let mut l = plan(w, 2400.0);
            let mut put = |ko: &str, en: &str, within: Value, low: f64, high: f64, color: &str| l.push(json!({ "name": w(ko, en), "layers": ["furniture"], "within": within, "pick": "each", "low": low, "high": high, "color": color }));
            put("소파", "Sofa", json!([[400, 700, 1250, 2900]]), 0.0, 420.0, "#5b7fa6");
            put("소파 등받이", "Back of the sofa", json!([[400, 700, 620, 2900]]), 420.0, 380.0, "#5b7fa6");
            put("탁자", "Low table", json!([[1700, 1300, 2500, 2300]]), 0.0, 420.0, WOOD);
            put("식탁", "Table", json!([[8000, 1400, 9000, 3000]]), 0.0, 740.0, WOOD);
            put("의자", "Chairs", json!([[7480, 1580, 7900, 2020], [9100, 1580, 9520, 2020], [7480, 2380, 7900, 2820], [9100, 2380, 9520, 2820]]), 0.0, 450.0, "#8a6a4a");
            put("조리대", "Kitchen", json!([[5160, 2700, 5760, 4100]]), 0.0, 850.0, "#b9c2cc");
            put("침대", "Beds", json!([[300, 5000, 1800, 7000], [8200, 5000, 9700, 7000]]), 0.0, 450.0, "#c9d6e6");
            put("베개", "Pillows", json!([[300, 6500, 1800, 7000], [8200, 6500, 9700, 7000]]), 450.0, 120.0, WHITE);
            put("변기 물통", "Cistern", json!([[5590, 4330, 6090, 4570]]), 0.0, 800.0, WHITE);
            put("변기", "Toilet", json!([[5600, 4500, 6100, 5100]]), 0.0, 420.0, WHITE);
            l.push(json!({ "name": w("욕조", "Bath tub"), "layers": ["furniture"], "within": [[4200, 6700, 5900, 7340]], "pick": "odd", "high": 550, "color": WHITE }));
            l
        }
        "front" => {
            let (house, roof) = (w("벽체", "House"), w("지붕", "Roof"));
            let up = |v: Value| { let mut v = v; v["plane"] = json!("XZ"); v };
            let panes = json!([[1600, 900, 3500, 2200], [7500, 900, 9400, 2200]]);
            let mut l = vec![
                json!({ "name": w("땅", "Ground"), "boxes": [[-2600, -3000, -100, 15200, 13000, 100]], "color": GROUND }),
                up(json!({ "name": house, "layers": ["walls"], "within": [[0, 0, 10200, 3000]], "high": 7500, "color": PLASTER })),
                up(json!({ "name": w("창과 문 자리", "Openings"), "layers": ["walls"], "within": [[1600, 900, 3500, 2200], [7500, 900, 9400, 2200], [5500, 0, 6600, 2200]], "low": 0, "high": 200, "op": "cut", "of": house })),
                up(json!({ "name": w("창틀", "Window frames"), "layers": ["walls", "thin"], "within": panes, "pick": "odd", "low": 80, "high": 80, "color": WHITE })),
                up(json!({ "name": w("유리", "Glass"), "layers": ["thin"], "within": panes, "low": 110, "high": 30, "color": "#4f86ad" })),
                up(json!({ "name": w("창대", "Sills"), "layers": ["thin"], "within": [[1500, 800, 3600, 900], [7400, 800, 9500, 900]], "low": -120, "high": 120, "color": "#b9b3a6" })),
                up(json!({ "name": w("현관문", "Door"), "layers": ["walls"], "within": [[5500, 0, 6600, 2200]], "low": 120, "high": 60, "color": "#8a5a34" })),
                up(json!({ "name": w("문판", "Panels"), "layers": ["thin"], "within": [[5600, 150, 6500, 2100]], "only": "poly", "low": 90, "high": 30, "color": "#a87245" })),
                up(json!({ "name": w("손잡이", "Knob"), "layers": ["thin"], "within": [[5900, 1000, 6200, 1100]], "only": "circle", "low": 30, "high": 90, "color": BRASS })),
                up(json!({ "name": roof, "layers": ["walls"], "within": [[-600, 2900, 10800, 5400]], "only": "poly", "at": [[5000, 4600]], "low": -600, "high": 8700, "color": "#b4553f" })),
            ];
            // The slopes at the front and at the back: the same outline seen from the side, made as long as the house is deep.
            let k = 4350.0 / 2700.0;
            for (n, m) in [(w("앞 경사", "Front slope"), [k, 0.0, 0.0, 1.0, 600.0 * k - 600.0, 0.0]), (w("뒤 경사", "Back slope"), [-k, 0.0, 0.0, 1.0, 8100.0 - 600.0 * k, 0.0])] {
                l.push(json!({ "name": n, "layers": ["walls"], "within": [[-600, 2900, 10800, 5400]], "only": "poly", "at": [[5000, 4600]], "map": m, "plane": "YZ", "low": -700, "high": 11600, "op": "intersect", "of": roof }));
            }
            let s = 1200.0 / 790.0;
            l.push(up(json!({ "name": w("굴뚝", "Chimney"), "layers": ["walls"], "at": [[7900, 5800]], "map": [1, 0, 0, s, 0, 6100.0 * (1.0 - s)], "low": 3400, "high": 700, "color": "#9c6a55" })));
            l.push(up(json!({ "name": w("굴뚝 갓", "Cap"), "layers": ["walls"], "within": [[7540, 6100, 8260, 6200]], "low": 3300, "high": 900, "color": "#7d7468" })));
            for (n, x) in [("", -1500.0), (" 2", 11700.0)] { l.push(up(json!({ "name": format!("{}{n}", w("나무", "Tree")), "layers": ["trees"], "within": [[x - 1100.0, 1500, x + 1100.0, 4000]], "ball": 1500, "color": GREEN }))) }
            l.push(up(json!({ "name": w("줄기", "Trunks"), "layers": ["trees"], "only": "line", "line": 160, "low": 1420, "high": 160, "color": "#8a6a4a" })));
            l
        }
        "stairs" => vec![
            json!({ "name": w("바닥판", "Floor"), "layers": ["concrete"], "at": [[-700, -100]], "plane": "XZ", "low": -500, "high": 2200, "color": "#c6c9cc" }),
            json!({ "name": w("계단", "Stair"), "layers": ["concrete"], "at": [[1500, 850]], "plane": "XZ", "low": 0, "high": 1200, "color": "#c9a27a" }),
            json!({ "name": w("난간", "Rails"), "layers": ["rail"], "line": 40, "plane": "XZ", "low": 40, "high": 40, "again": [1120], "color": "#2f6fe0" }),
        ],
        "roof" => vec![
            json!({ "name": w("트러스", "Truss"), "layers": ["visible", "thin"], "within": [[-700, -400, 12700, 2900]], "slim": 150, "plane": "XZ", "low": 0, "high": 140, "again": [3000, 6000, 9000], "color": WOOD }),
            json!({ "name": w("받침 벽", "Walls"), "layers": ["visible"], "only": "poly", "within": [[-160, -590, 160, -70], [11840, -590, 12160, -70]], "plane": "XZ", "low": -200, "high": 9540, "color": "#c6c9cc" }),
            json!({ "name": w("중도리", "Purlins"), "layers": ["visible"], "only": "circle", "within": [[1000, 500, 11000, 2700]], "map": [1, 0, 0, 1, 0, 150], "plane": "XZ", "low": -500, "high": 10140, "color": LIGHT }),
        ],
        "site" => vec![
            json!({ "name": w("대지", "Ground"), "layers": ["boundary"], "low": -0.3, "high": 0.3, "color": GROUND }),
            json!({ "name": w("도로", "Road"), "layers": ["roads"], "plate": true, "low": -0.3, "high": 0.2, "color": "#6b7480" }),
            json!({ "name": w("도로 중심선", "Middle of the road"), "layers": ["roadaxis"], "line": 0.2, "low": -0.1, "high": 0.05, "color": WHITE }),
            json!({ "name": w("본관", "Main building"), "layers": ["buildings"], "within": [[12, 14, 34, 30]], "high": 13.2, "color": PLASTER }),
            json!({ "name": w("별관", "Annexe"), "layers": ["buildings"], "within": [[38, 20, 54, 32]], "high": 6.6, "color": "#d9b99a" }),
            json!({ "name": w("주차 칸", "Parking"), "layers": ["parking"], "line": 0.15, "high": 0.05, "color": WHITE }),
            json!({ "name": w("나무", "Tree"), "layers": ["trees"], "only": "circle", "ball": 3.6, "color": GREEN }),
        ],
        "motor" => {
            let mut l = circuit(w);
            l.push(json!({ "name": w("전동기", "Motor"), "layers": ["symbols"], "within": [[1, 18, 29, 46]], "only": "circle", "pick": "each", "high": 12, "color": "#5b8fd6" }));
            l.push(json!({ "name": w("코일과 보호기", "Coil and relays"), "layers": ["symbols"], "only": "poly", "within": [[-5, 63, 35, 77], [141, 41, 159, 53]], "pick": "each", "high": 6, "color": BRASS }));
            l.push(json!({ "name": w("표시등", "Lamp"), "layers": ["symbols"], "only": "circle", "within": [[203, 40, 217, 54]], "pick": "each", "high": 7, "color": "#5fbf6a" }));
            l
        }
        "amplifier" => {
            let mut l = circuit(w);
            l.push(json!({ "name": w("저항", "Resistors"), "layers": ["symbols"], "only": "poly", "pick": "each", "high": 6, "color": "#cda66b" }));
            l.push(json!({ "name": w("트랜지스터", "Transistor"), "layers": ["symbols"], "only": "circle", "within": [[78, 43, 102, 67]], "pick": "each", "high": 2.4, "color": "#b8c3d0" }));
            l
        }
        "logic" => {
            let mut l = circuit(w);
            l.push(json!({ "name": w("게이트", "Gates"), "layers": ["symbols"], "within": [[70, 25, 110, 95]], "high": 7, "color": "#5b8fd6" }));
            l.push(json!({ "name": w("표 판", "Table board"), "layers": ["thin"], "plate": true, "rim": 4, "low": -4, "high": 4, "color": WHITE }));
            l.push(json!({ "name": w("진리표", "Truth table"), "layers": ["thin"], "line": 0.8, "high": 1.5, "color": DARK }));
            l
        }
        "wiring" => {
            let mut l = plan(w, 2400.0);
            let all = json!([[-200, -200, 10200, 7700]]);
            l.push(json!({ "name": w("전선", "Cables"), "layers": ["cables"], "line": 45, "low": 2400, "high": 45, "color": "#cf4336" }));
            l.push(json!({ "name": w("전등", "Lamps"), "layers": ["lamps"], "only": "circle", "within": all, "low": 2250, "high": 150, "color": "#f0c64a" }));
            l.push(json!({ "name": w("스위치", "Switches"), "layers": ["switches"], "only": "circle", "within": all, "low": 1100, "high": 160, "color": "#2f6fe0" }));
            l.push(json!({ "name": w("콘센트", "Sockets"), "layers": ["sockets"], "within": all, "low": 300, "high": 160, "color": "#2f8f4a" }));
            l
        }
        "panel" => {
            let up = |ko: &str, en: &str, layer: &str, within: Value, near: f64, back: f64, color: &str| json!({ "name": w(ko, en), "layers": [layer], "only": "poly", "within": within, "pick": "each", "plane": "XZ", "low": near, "high": back - near, "color": color });
            vec![
                json!({ "name": w("뒤판", "Back"), "layers": ["visible"], "plane": "XZ", "low": 210, "high": 5, "color": "#d5dae0" }),
                json!({ "name": w("외함", "Cabinet"), "layers": ["visible"], "pick": "odd", "plane": "XZ", "low": 0, "high": 210, "color": "#aab4c0" }),
                up("배선 덕트", "Ducts", "thin", json!([[40, 40, 80, 760], [520, 40, 560, 760], [80, 720, 520, 760], [80, 520, 520, 560], [80, 320, 520, 360], [80, 140, 520, 180]]), 130.0, 210.0, "#8f9cab"),
                up("레일", "Rails", "thin", json!([[90, 622, 510, 658], [90, 422, 510, 458], [90, 232, 510, 268], [90, 72, 510, 108]]), 195.0, 210.0, "#c9b36a"),
                up("차단기", "Breakers", "devices", json!([[99, 570, 206, 710], [224, 590, 500, 690]]), 115.0, 195.0, "#3f4a57"),
                up("접촉기", "Contactors", "devices", json!([[99, 385, 480, 495]]), 95.0, 195.0, "#5b8fd6"),
                up("제어기", "Controller", "devices", json!([[99, 190, 505, 310]]), 105.0, 195.0, "#4a9a8a"),
                up("단자대", "Terminals", "devices", json!([[99, 60, 505, 120]]), 145.0, 195.0, "#d99a3c"),
            ]
        }
        "rosette" => vec![
            json!({ "name": w("바탕", "Ground"), "layers": ["rings"], "only": "circle", "low": -4, "high": 4, "color": WHITE }),
            json!({ "name": w("꽃잎", "Petals"), "layers": ["petals"], "pick": "odd", "high": 4, "color": "#8b4fd0" }),
            json!({ "name": w("잎", "Leaves"), "layers": ["leaves"], "pick": "each", "high": 6, "color": GREEN }),
            json!({ "name": w("테", "Rim"), "layers": ["rings"], "only": "circle", "at": [[74.5, 0]], "high": 9, "color": "#cf4336" }),
            json!({ "name": w("별", "Star"), "layers": ["rings"], "only": "poly", "low": 0, "high": 9, "color": "#e08a1e" }),
        ],
        "snowflake" => ["#1a8fc4", "#5560d8", "#8b4fd0", "#c9437f"].iter().enumerate().map(|(i, c)| json!({ "name": format!("{} {}", w("층", "Step"), i + 1), "layers": [format!("curve {}", i + 1)], "low": 5 * i, "high": 5, "color": c })).collect(),
        "stars" => vec![
            json!({ "name": w("바탕", "Ground"), "layers": ["edge"], "low": -5, "high": 5, "color": WHITE }),
            json!({ "name": w("별", "Stars"), "layers": ["stars"], "pick": "each", "high": 5, "color": "#2f6fe0" }),
            json!({ "name": w("꽃", "Rosettes"), "layers": ["rosettes"], "pick": "each", "low": 5, "high": 4, "color": "#e08a1e" }),
            json!({ "name": w("가운데", "Middles"), "layers": ["fill"], "pick": "each", "low": 9, "high": 3, "color": "#9cc4f0" }),
        ],
        "curves" => {
            let mut l = vec![json!({ "name": w("판", "Boards"), "layers": ["thin"], "pick": "each", "low": -4, "high": 4, "color": WHITE })];
            for (ko, en, wide, high, color) in [("심장", "Heart", 0.0, 12, "#cf4336"), ("리사주", "Lissajous", 1.8, 6, "#2f6fe0"), ("장미", "Rose", 1.4, 6, "#2f8f4a"), ("외굴림", "Trochoid", 1.2, 6, "#8b4fd0"), ("나선", "Spiral", 1.8, 6, "#e08a1e"), ("매듭", "Knot", 1.6, 6, "#12897c")] {
                l.push(json!({ "name": w(ko, en), "layers": [en], "line": wide, "pick": "each", "high": high, "color": color }));
            }
            l
        }
        // A picture of boxes says nothing of their backs: they are told here as they are stacked.
        "cubes" => {
            let high = [[4, 3, 2, 1], [3, 3, 1, 1], [2, 1, 1, 0], [1, 1, 0, 0]];
            let s = 18.0;
            let colors = ["#3a74c9", "#5b93de", "#8ab4ee", "#bcd6f7"];
            (0..4).map(|z| json!({ "name": format!("{} {}", w("상자", "Boxes"), z + 1), "color": colors[z], "boxes": (0..16).filter(|n| high[n / 4][n % 4] > z).map(|n| json!([(n / 4) as f64 * s, (3 - n % 4) as f64 * s, z as f64 * s, s, s, s])).collect::<Vec<_>>() })).collect()
        }
        "clock" => vec![
            json!({ "name": w("문자판", "Dial"), "layers": ["visible"], "only": "circle", "high": 12, "color": WHITE }),
            json!({ "name": w("테", "Rim"), "layers": ["visible"], "only": "circle", "at": [[112.5, 0]], "low": 12, "high": 10, "color": DARK }),
            json!({ "name": w("시 눈금", "Hours"), "layers": ["visible"], "only": "solid", "pick": "each", "low": 12, "high": 2, "color": "#1f2937" }),
            json!({ "name": w("분 눈금", "Minutes"), "layers": ["visible"], "only": "line", "line": 0.8, "low": 12, "high": 1.5, "color": "#1f2937" }),
            json!({ "name": w("시침", "Hour hand"), "layers": ["hands"], "at": [[45.0 * (-215f64).to_radians().cos(), 45.0 * (-215f64).to_radians().sin()]], "low": 14, "high": 2, "color": "#2f6fe0" }),
            json!({ "name": w("분침", "Minute hand"), "layers": ["hands"], "at": [[70.0 * 30f64.to_radians().cos(), 70.0 * 30f64.to_radians().sin()]], "low": 16.5, "high": 2, "color": "#2f6fe0" }),
            json!({ "name": w("초침", "Second hand"), "layers": ["second"], "only": "line", "line": 1.4, "low": 19, "high": 1, "color": "#cf4336" }),
            json!({ "name": w("축", "Pin"), "layers": ["second"], "only": "circle", "low": 12, "high": 9.5, "color": "#cf4336" }),
        ],
        // The net folded up, its upper flaps open.
        "box" => {
            let t = 2;
            let side = |ko: &str, en: &str, at: [i32; 2], plane: &str, map: [i32; 6], low: i32, color: &str| json!({ "name": w(ko, en), "layers": ["cut", "fold"], "at": [at], "map": map, "plane": plane, "low": low, "high": t, "color": color });
            let (a, b) = ("#c99a64", "#d8ad7a");
            vec![
                side("앞", "Front", [60, 75], "XZ", [1, 0, 0, 1, 0, 0], 0, a),
                side("오른쪽 옆", "Right side", [155, 75], "YZ", [1, 0, 0, 1, -120, 0], 118, a),
                side("뒤", "Back", [250, 75], "XZ", [-1, 0, 0, 1, 310, 0], 68, a),
                side("왼쪽 옆", "Left side", [345, 75], "YZ", [-1, 0, 0, 1, 380, 0], 0, a),
                side("앞 바닥", "Front bottom flap", [60, -30], "XY", [1, 0, 0, -1, 0, 0], 0, a),
                side("뒤 바닥", "Back bottom flap", [250, -30], "XY", [-1, 0, 0, 1, 310, 70], 2, a),
                side("앞 날개", "Front flap", [60, 180], "XY", [1, 0, 0, -1, 0, 150], 148, b),
                side("오른쪽 날개", "Right flap", [155, 170], "XY", [0, 1, 1, 0, -30, -120], 148, b),
                side("뒤 날개", "Back flap", [250, 180], "XY", [-1, 0, 0, 1, 310, -80], 148, b),
                side("왼쪽 날개", "Left flap", [345, 170], "XY", [0, -1, -1, 0, 150, 380], 148, b),
            ]
        }
        "court" => vec![
            json!({ "name": w("마루", "Floor"), "layers": ["lines"], "plate": true, "rim": 2, "low": -0.2, "high": 0.2, "color": LIGHT }),
            json!({ "name": w("선", "Lines"), "layers": ["lines"], "line": 0.08, "high": 0.03, "color": "#1f4f8f" }),
            json!({ "name": w("백보드", "Backboards"), "layers": ["basket"], "only": "line", "line": 0.06, "low": 2.9, "high": 1.05, "color": WHITE }),
            json!({ "name": w("림", "Rings"), "layers": ["basket"], "only": "circle", "line": 0.05, "low": 3.05, "high": 0.05, "color": "#cf4336" }),
            json!({ "name": w("기둥", "Posts"), "boxes": [[-1.1, 7.4, 0, 0.2, 0.2, 3.5], [-0.9, 7.42, 3.3, 2.07, 0.16, 0.16], [28.9, 7.4, 0, 0.2, 0.2, 3.5], [26.83, 7.42, 3.3, 2.07, 0.16, 0.16]], "color": DARK }),
        ],
        // The front view gives what runs across, the side view what runs from front to back.
        "chair" => {
            let front = |ko: &str, en: &str, within: Value, low: f64, high: f64, color: &str| json!({ "name": w(ko, en), "layers": ["visible"], "within": within, "pick": "each", "plane": "XZ", "low": low, "high": high, "color": color });
            let side = |ko: &str, en: &str, within: Value, low: f64, high: f64, again: f64| json!({ "name": w(ko, en), "layers": ["visible"], "within": within, "pick": "each", "map": [1, 0, 0, 1, -640, 0], "plane": "YZ", "low": low, "high": high, "again": [again], "color": WOOD });
            vec![
                front("앞다리", "Front legs", json!([[0, 0, 40, 430], [410, 0, 450, 430]]), 0.0, 40.0, WOOD),
                side("뒷다리와 등받이 기둥", "Back legs and posts", json!([[1015, 0, 1125, 865]]), 0.0, 40.0, 410.0),
                front("좌판", "Seat", json!([[-10, 430, 460, 455]]), -20.0, 400.0, LIGHT),
                front("앞 가로대", "Front rails", json!([[40, 370, 410, 430], [40, 180, 410, 210]]), 8.0, 24.0, WOOD),
                side("옆 가로대", "Side rails", json!([[680, 370, 1020, 430], [680, 180, 1020, 210]]), 8.0, 24.0, 410.0),
                front("등받이 살 아래", "Lower slat", json!([[40, 560, 410, 605]]), 408.0, 18.0, LIGHT),
                front("등받이 살 가운데", "Middle slat", json!([[40, 680, 410, 725]]), 426.0, 18.0, LIGHT),
                front("등받이 살 위", "Upper slat", json!([[40, 800, 410, 845]]), 444.0, 18.0, LIGHT),
            ]
        }
        "board" => vec![
            json!({ "name": w("체스판", "Chess board"), "layers": ["visible"], "within": [[-20, -20, 340, 340]], "low": -16, "high": 16, "color": LIGHT }),
            json!({ "name": w("어두운 칸", "Dark squares"), "layers": ["dark"], "pick": "each", "high": 2, "color": "#8a5a34" }),
            json!({ "name": w("장기판", "Janggi board"), "layers": ["visible"], "within": [[360, -20, 700, 330]], "low": -16, "high": 16, "color": "#d9b077" }),
            json!({ "name": w("줄", "Lines"), "layers": ["grid"], "line": 1.6, "high": 1.5, "color": "#3a2a1c" }),
        ],
        _ => vec![],
    };
    json!(l)
}
