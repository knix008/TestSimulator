//! The interior library. Every piece is made here from simple solids, sized by its own width,
//! depth and height, so any of them can be stretched. Local axes: x to the right, y to the back.
use crate::geom::*;
use crate::mesh::Mesh;

pub struct Asset {
    pub id: &'static str,
    pub group: &'static str,
    pub ko: &'static str,
    pub en: &'static str,
    pub size: [f64; 3],
    /// Height above the floor at which it hangs.
    pub lift: f64,
    recipe: &'static str,
}

/// Groups: id, Korean, English.
pub const GROUPS: &[(&str, &str, &str)] = &[
    ("living", "거실", "Living"),
    ("bedroom", "침실", "Bedroom"),
    ("kitchen", "주방", "Kitchen"),
    ("dining", "식당", "Dining"),
    ("bath", "욕실", "Bathroom"),
    ("office", "사무실", "Office"),
    ("school", "학교", "School"),
    ("medical", "병원", "Medical"),
    ("shop", "상점", "Shop"),
    ("light", "조명", "Lighting"),
    ("decor", "장식·식물", "Decoration and plants"),
    ("equip", "설비", "Equipment"),
    ("outdoor", "옥외", "Outdoor"),
];

const fn a(group: &'static str, id: &'static str, ko: &'static str, en: &'static str, size: [f64; 3], lift: f64, recipe: &'static str) -> Asset {
    Asset { id, group, ko, en, size, lift, recipe }
}

// A recipe is a list of parts: shape material x y z w d h, in fractions of the size. b = box,
// c = cylinder, l = four legs, s = ball-like crown. x and y are the middle, z is the bottom.
const SOFA: &str = "b fabric 0 0 .12 1 .95 .38;b fabric 0 .4 .4 1 .2 .6;b fabric -.46 0 .4 .08 .95 .3;b fabric .46 0 .4 .08 .95 .3;l wood 0 0 0 .9 .8 .12";
const TABLE: &str = "b wood 0 0 .94 1 1 .06;l wood 0 0 0 .92 .88 .94";
const ROUND: &str = "c wood 0 0 .95 1 1 .05;c steel 0 0 .03 .1 .1 .92;c steel 0 0 0 .55 .55 .03";
const CHAIR: &str = "b fabric 0 0 .48 1 1 .07;b wood 0 .45 .55 1 .08 .45;l wood 0 0 0 .9 .9 .48";
const BED: &str = "b wood 0 0 .1 1 1 .2;b linen 0 -.02 .3 .96 .94 .25;b wood 0 .48 0 1 .04 1;b white -.24 .36 .55 .38 .18 .12;b white .24 .36 .55 .38 .18 .12;b fabric 0 -.2 .55 .98 .56 .04";
const BED1: &str = "b wood 0 0 .1 1 1 .2;b linen 0 -.02 .3 .94 .94 .25;b wood 0 .48 0 1 .04 1;b white 0 .36 .55 .7 .18 .12;b fabric 0 -.2 .55 .96 .56 .04";
const CABINET: &str = "b wood 0 .02 0 1 .96 1;b white -.25 -.48 .03 .47 .04 .94;b white .25 -.48 .03 .47 .04 .94;b steel -.03 -.52 .45 .02 .04 .12;b steel .03 -.52 .45 .02 .04 .12";
const DRAWERS: &str = "b wood 0 .02 0 1 .96 1;b white 0 -.48 .04 .94 .04 .28;b white 0 -.48 .36 .94 .04 .28;b white 0 -.48 .68 .94 .04 .28;b steel 0 -.52 .18 .2 .04 .02;b steel 0 -.52 .5 .2 .04 .02;b steel 0 -.52 .82 .2 .04 .02";
const SHELF: &str = "b wood -.48 0 0 .04 1 1;b wood .48 0 0 .04 1 1;b wood 0 .48 0 .92 .04 1;b wood 0 0 0 .92 .96 .03;b wood 0 0 .24 .92 .96 .02;b wood 0 0 .48 .92 .96 .02;b wood 0 0 .72 .92 .96 .02;b wood 0 0 .97 .92 .96 .03;b fabric -.2 .1 .26 .4 .6 .15;b pipe-blue .15 .1 .5 .5 .6 .14;b pipe-red -.1 .1 .74 .6 .6 .14";
const COUNTER: &str = "b white 0 .03 .11 1 .94 .84;b steel 0 .08 0 .98 .8 .11;b stone 0 0 .95 1 1 .05;b steel -.25 -.47 .85 .4 .03 .02;b steel .25 -.47 .85 .4 .03 .02";
const SCREEN: &str = "b dark 0 0 .1 1 .5 .9;b steel 0 0 0 .4 1 .03;b steel 0 0 .03 .08 .4 .1";
const TASK: &str = "b fabric 0 -.05 .42 .75 .75 .08;b fabric 0 .36 .52 .7 .1 .48;c steel 0 0 .08 .1 .1 .34;b dark 0 0 .03 .9 .1 .05;b dark 0 0 .03 .1 .9 .05";
const DESK: &str = "b wood 0 0 .95 1 1 .05;b white -.42 0 0 .1 .9 .95;b white .42 0 0 .1 .9 .95;b white 0 .44 .4 .74 .03 .55";
const PLANT: &str = "c white 0 0 0 .5 .5 .28;c wood 0 0 .28 .06 .06 .25;s leaf 0 0 .42 1 1 .58";
const TREE: &str = "c wood 0 0 0 .08 .08 .45;s leaf 0 0 .3 1 1 .7";
const PENDANT: &str = "c steel 0 0 .4 .04 .04 .6;c lamp 0 0 0 1 1 .4";
const PANEL: &str = "b lamp 0 0 0 .96 .96 .5;b white 0 0 .5 1 1 .5";
const BENCH: &str = "b wood 0 0 .85 1 1 .15;b steel -.4 0 0 .06 .8 .85;b steel .4 0 0 .06 .8 .85";
const APPLIANCE: &str = "b steel 0 .02 0 1 .96 1;b dark 0 -.48 .15 .8 .04 .55;b white 0 -.48 .82 .9 .04 .12";
const MACHINE: &str = "b galvanized 0 0 .06 1 1 .9;b dark -.25 -.5 .2 .35 .02 .6;b dark .25 -.5 .2 .35 .02 .6;b steel 0 0 0 .95 .9 .06;c dark 0 0 .96 .5 .5 .04";
const RACK: &str = "l steel 0 0 0 .98 .95 1;b galvanized 0 0 .1 1 1 .03;b galvanized 0 0 .4 1 1 .03;b galvanized 0 0 .7 1 1 .03;b wood -.25 0 .13 .4 .8 .22;b wood .22 0 .43 .4 .8 .22;b wood -.2 0 .73 .45 .8 .22";
const BASIN: &str = "b white 0 0 .75 1 1 .25;b dark 0 -.08 .985 .7 .55 .02;b steel 0 .4 1 .06 .1 .15;c white 0 .15 0 .3 .3 .75";
const TOILET: &str = "c white 0 -.18 0 .7 .45 .45;c white 0 -.18 .45 1 .62 .08;b white 0 .36 .3 1 .26 .7";
const TUB: &str = "b white 0 -.46 0 1 .08 1;b white 0 .46 0 1 .08 1;b white -.48 0 0 .04 .84 1;b white .48 0 0 .04 .84 1;b white 0 0 0 .92 .84 .25;b water 0 0 .6 .92 .84 .02";
const SHOWER: &str = "b tile 0 0 0 1 1 .03;b glass 0 -.49 .03 1 .02 .93;b glass -.49 0 .03 .02 1 .93;c steel .35 .45 .4 .03 .03 .55;c steel .35 .3 .93 .25 .25 .02";
const HOSPITAL: &str = "b steel 0 0 .25 .95 .95 .08;b linen 0 0 .5 .9 .95 .16;b white 0 .48 .35 1 .04 .65;b white 0 -.48 .35 1 .04 .45;b steel -.48 .1 .7 .03 .5 .15;b steel .48 .1 .7 .03 .5 .15;b white 0 .34 .66 .6 .18 .1;l steel 0 0 0 .85 .85 .25";
const BOARD: &str = "b white 0 -.2 .04 .98 .4 .92;b steel 0 .1 0 1 .8 .04;b steel 0 .1 .96 1 .8 .04";
const RUG: &str = "b carpet 0 0 0 1 1 1";
const CAR: &str = "b pipe-blue 0 0 .18 1 1 .4;b dark 0 .04 .58 .86 .52 .36;b pipe-blue 0 .04 .92 .84 .46 .08;c dark -.42 -.32 0 .16 .16 .3;c dark .42 -.32 0 .16 .16 .3;c dark -.42 .32 0 .16 .16 .3;c dark .42 .32 0 .16 .16 .3";
const UMBRELLA: &str = "c steel 0 0 0 .03 .03 1;c steel 0 0 0 .25 .25 .03;c fabric 0 0 .86 1 1 .06;c fabric 0 0 .92 .5 .5 .06";

pub const ASSETS: &[Asset] = &[
    a("living", "sofa3", "3인 소파", "Three-seat sofa", [2200., 950., 820.], 0., SOFA),
    a("living", "sofa2", "2인 소파", "Two-seat sofa", [1600., 900., 820.], 0., SOFA),
    a("living", "armchair", "안락의자", "Armchair", [850., 850., 820.], 0., SOFA),
    a("living", "coffee", "소파 테이블", "Coffee table", [1200., 600., 400.], 0., TABLE),
    a("living", "sidetable", "협탁", "Side table", [500., 500., 550.], 0., ROUND),
    a("living", "tv", "TV", "Television", [1450., 250., 850.], 450., SCREEN),
    a("living", "tvstand", "TV장", "Media cabinet", [1800., 400., 450.], 0., CABINET),
    a("living", "bookcase", "책장", "Bookcase", [900., 320., 2000.], 0., SHELF),
    a("living", "cornersofa", "코너 소파", "Corner sofa", [2700., 1700., 820.], 0., "b fabric 0 .26 .12 1 .48 .36;b fabric -.33 -.24 .12 .34 .52 .36;b fabric 0 .45 .48 1 .1 .52;b fabric -.47 -.05 .48 .06 .9 .4;b fabric .47 .24 .48 .06 .44 .3;b steel 0 .26 0 .9 .4 .12"),
    a("living", "fireplace", "벽난로", "Fireplace", [1500., 500., 1250.], 0., "b stone -.4 0 0 .2 1 .8;b stone .4 0 0 .2 1 .8;b stone 0 0 .62 .6 1 .18;b dark 0 .4 0 .6 .2 .62;b stone 0 0 .8 1 1 .08;b lamp 0 .1 .05 .3 .2 .15;b white 0 .1 .88 .7 .7 .12"),
    a("living", "piano", "그랜드 피아노", "Grand piano", [1500., 1900., 1000.], 0., "b dark 0 -.1 .6 1 .8 .28;b dark -.12 .38 .6 .7 .24 .28;b white 0 -.46 .66 .84 .08 .05;l dark 0 0 0 .8 .75 .6;b dark -.1 .1 .9 .75 .7 .04"),
    a("living", "ottoman", "스툴 소파", "Ottoman", [700., 700., 420.], 0., "b fabric 0 0 .2 1 1 .8;l wood 0 0 0 .8 .8 .2"),
    a("bedroom", "bed-single", "1인 침대", "Single bed", [1050., 2050., 950.], 0., BED1),
    a("bedroom", "bed-double", "2인 침대", "Double bed", [1650., 2100., 1000.], 0., BED),
    a("bedroom", "bed-king", "킹 침대", "King bed", [1950., 2150., 1050.], 0., BED),
    a("bedroom", "nightstand", "침대 협탁", "Night stand", [450., 400., 500.], 0., DRAWERS),
    a("bedroom", "wardrobe", "옷장", "Wardrobe", [1800., 620., 2200.], 0., CABINET),
    a("bedroom", "dresser", "서랍장", "Chest of drawers", [1000., 480., 900.], 0., DRAWERS),
    a("bedroom", "bunk", "2층 침대", "Bunk bed", [1050., 2100., 1700.], 0., "l wood 0 0 0 1 1 1;b wood 0 0 .18 .95 .95 .06;b linen 0 0 .24 .9 .92 .09;b wood 0 0 .68 .95 .95 .06;b linen 0 0 .74 .9 .92 .09;b wood .48 .1 .88 .04 .8 .08;b wood -.48 0 .88 .04 .95 .08;b steel .49 -.35 .2 .02 .2 .02;b steel .49 -.35 .4 .02 .2 .02;b steel .49 -.35 .6 .02 .2 .02"),
    a("bedroom", "crib", "아기 침대", "Crib", [700., 1300., 950.], 0., "l white 0 0 0 1 1 1;b white 0 0 .3 .95 .95 .05;b linen 0 0 .35 .9 .92 .12;b white -.48 0 .9 .04 .95 .06;b white .48 0 .9 .04 .95 .06;b white 0 -.49 .35 .95 .02 .62;b white 0 .49 .35 .95 .02 .62"),
    a("bedroom", "vanity", "화장대", "Dressing table", [1100., 450., 1450.], 0., "b wood 0 0 .47 1 1 .05;b white .35 0 .2 .28 .9 .27;l wood 0 0 0 .95 .9 .47;b glass 0 .42 .55 .6 .05 .45"),
    a("kitchen", "counter", "하부장", "Base cabinet", [1200., 620., 870.], 0., COUNTER),
    a("kitchen", "island", "아일랜드", "Kitchen island", [2100., 950., 900.], 0., COUNTER),
    a("kitchen", "wallunit", "상부장", "Wall cabinet", [1200., 350., 700.], 1450., CABINET),
    a("kitchen", "fridge", "냉장고", "Refrigerator", [900., 750., 1850.], 0., CABINET),
    a("kitchen", "oven", "오븐", "Oven", [600., 600., 870.], 0., APPLIANCE),
    a("kitchen", "washer", "세탁기", "Washing machine", [600., 620., 850.], 0., APPLIANCE),
    a("kitchen", "sink", "싱크대", "Kitchen sink", [900., 620., 870.], 0., BASIN),
    a("kitchen", "hood", "레인지 후드", "Range hood", [900., 500., 750.], 1550., "b steel 0 0 0 1 1 .15;b steel 0 .1 .15 .6 .6 .15;b steel 0 .2 .3 .3 .4 .7"),
    a("kitchen", "cooktop", "조리대와 화구", "Cooktop cabinet", [900., 620., 900.], 0., "b white 0 .03 .1 1 .94 .82;b steel 0 .08 0 .98 .8 .1;b dark 0 0 .92 1 1 .04;c steel -.24 -.2 .96 .24 .3 .03;c steel .24 -.2 .96 .24 .3 .03;c steel -.24 .2 .96 .24 .3 .03;c steel .24 .2 .96 .24 .3 .03"),
    a("kitchen", "tallunit", "키큰장", "Tall unit", [600., 620., 2200.], 0., CABINET),
    a("dining", "table6", "6인 식탁", "Table for six", [1800., 900., 740.], 0., TABLE),
    a("dining", "table4", "4인 식탁", "Table for four", [1200., 800., 740.], 0., TABLE),
    a("dining", "table-round", "원형 식탁", "Round table", [1100., 1100., 740.], 0., ROUND),
    a("dining", "chair", "의자", "Chair", [450., 500., 850.], 0., CHAIR),
    a("dining", "stool", "바 의자", "Bar stool", [380., 380., 750.], 0., ROUND),
    a("dining", "booth", "부스 좌석", "Booth seating", [1300., 1800., 1150.], 0., "b wood 0 0 .6 .92 .36 .05;c steel 0 0 0 .1 .08 .6;b fabric 0 .36 .1 1 .26 .3;b fabric 0 .47 .4 1 .06 .6;b fabric 0 -.36 .1 1 .26 .3;b fabric 0 -.47 .4 1 .06 .6"),
    a("dining", "sideboard", "찬장", "Sideboard", [1600., 450., 850.], 0., CABINET),
    a("bath", "toilet", "양변기", "Toilet", [400., 700., 780.], 0., TOILET),
    a("bath", "basin", "세면대", "Wash basin", [600., 480., 850.], 0., BASIN),
    a("bath", "tub", "욕조", "Bathtub", [1600., 750., 580.], 0., TUB),
    a("bath", "shower", "샤워 부스", "Shower", [900., 900., 2100.], 0., SHOWER),
    a("bath", "urinal", "소변기", "Urinal", [380., 340., 700.], 450., "b white 0 .4 0 1 .2 1;c white 0 -.05 0 .9 .9 .3;b white -.42 0 .3 .12 .8 .5;b white .42 0 .3 .12 .8 .5;c steel 0 .3 .95 .15 .15 .05"),
    a("bath", "cubicle", "화장실 칸막이", "Toilet cubicle", [1000., 1500., 2000.], 0., "b white -.49 0 .06 .02 1 .94;b white .49 0 .06 .02 1 .94;b white .1 -.49 .06 .7 .02 .9;b steel 0 -.49 .97 1 .02 .03;c white 0 .2 0 .36 .3 .2;c white 0 .2 .2 .4 .32 .02;b white 0 .42 .15 .4 .14 .25"),
    a("bath", "towelrail", "수건 라디에이터", "Towel radiator", [500., 90., 1200.], 500., "b white -.46 0 0 .08 .5 1;b white .46 0 0 .08 .5 1;b white 0 0 .08 .9 .4 .05;b white 0 0 .28 .9 .4 .05;b white 0 0 .48 .9 .4 .05;b white 0 0 .68 .9 .4 .05;b white 0 0 .88 .9 .4 .05"),
    a("office", "desk", "책상", "Desk", [1400., 700., 730.], 0., DESK),
    a("office", "taskchair", "사무용 의자", "Task chair", [620., 620., 1050.], 0., TASK),
    a("office", "meeting", "회의 탁자", "Meeting table", [3200., 1200., 740.], 0., TABLE),
    a("office", "monitor", "모니터", "Monitor", [600., 200., 450.], 730., SCREEN),
    a("office", "cabinet", "서류장", "Filing cabinet", [900., 450., 1200.], 0., CABINET),
    a("office", "reception", "안내 데스크", "Reception desk", [2600., 800., 1100.], 0., COUNTER),
    a("office", "workstation", "4인 업무석", "Four-person bench desk", [2800., 1500., 1150.], 0., "b wood 0 -.26 .6 1 .47 .03;b wood 0 .26 .6 1 .47 .03;l steel 0 0 0 .98 .95 .6;b fabric 0 0 .5 .98 .02 .5;b dark -.25 -.12 .72 .2 .02 .26;b dark .25 -.12 .72 .2 .02 .26;b dark -.25 .12 .72 .2 .02 .26;b dark .25 .12 .72 .2 .02 .26"),
    a("office", "copier", "복합기", "Copier", [650., 700., 1150.], 0., "b white 0 0 .04 1 1 .7;b dark 0 -.5 .3 .8 .02 .02;b dark 0 -.5 .5 .8 .02 .02;b dark 0 0 .76 .9 .8 .03;b white 0 .05 .8 1 .85 .14;b glass .3 -.42 .8 .35 .12 .1"),
    a("office", "phonebooth", "전화 부스", "Phone booth", [1100., 1100., 2250.], 0., "b wood 0 .47 0 1 .06 1;b wood -.47 0 0 .06 1 1;b wood .47 0 0 .06 1 1;b glass 0 -.48 .03 .88 .03 .9;b carpet 0 0 0 .9 .95 .02;b wood 0 0 .96 1 1 .04;b wood 0 .25 .45 .85 .35 .02;b lamp 0 0 .945 .4 .4 .015"),
    a("office", "serverrack", "서버 랙", "Server rack", [600., 1070., 2000.], 0., "b dark 0 0 0 1 1 1;b steel 0 -.5 .08 .85 .02 .1;b steel 0 -.5 .22 .85 .02 .1;b steel 0 -.5 .36 .85 .02 .1;b steel 0 -.5 .5 .85 .02 .1;b steel 0 -.5 .64 .85 .02 .1;b lamp .35 -.51 .8 .05 .01 .02"),
    a("school", "schooldesk", "학생 책상", "Pupil's desk", [650., 450., 720.], 0., TABLE),
    a("school", "board", "칠판", "Classroom board", [3600., 100., 1200.], 900., BOARD),
    a("school", "lectern", "교탁", "Lectern", [800., 550., 1050.], 0., DESK),
    a("school", "stack", "도서 서가", "Library shelving", [1800., 500., 2000.], 0., SHELF),
    a("school", "labbench", "실험대", "Laboratory bench", [2400., 1200., 900.], 0., "b white 0 0 .1 .94 .8 .84;b dark 0 0 .94 1 1 .06;b steel 0 0 1 .7 .12 .02;b steel .4 0 .985 .14 .5 .02;c steel .4 .3 1 .02 .04 .19"),
    a("school", "auditorium", "강당 의자", "Auditorium seats", [2200., 700., 950.], 0., "b fabric -.36 -.1 .4 .2 .7 .1;b fabric -.12 -.1 .4 .2 .7 .1;b fabric .12 -.1 .4 .2 .7 .1;b fabric .36 -.1 .4 .2 .7 .1;b fabric -.36 .35 .45 .2 .15 .55;b fabric -.12 .35 .45 .2 .15 .55;b fabric .12 .35 .45 .2 .15 .55;b fabric .36 .35 .45 .2 .15 .55;b wood -.48 0 0 .03 .8 .65;b wood -.24 0 0 .03 .8 .65;b wood 0 0 0 .03 .8 .65;b wood .24 0 0 .03 .8 .65;b wood .48 0 0 .03 .8 .65"),
    a("school", "lockers", "사물함", "Lockers", [1200., 450., 1800.], 0., "b steel 0 .03 0 1 .94 1;b pipe-blue -.375 -.48 .04 .23 .04 .45;b pipe-blue -.125 -.48 .04 .23 .04 .45;b pipe-blue .125 -.48 .04 .23 .04 .45;b pipe-blue .375 -.48 .04 .23 .04 .45;b pipe-blue -.375 -.48 .52 .23 .04 .45;b pipe-blue -.125 -.48 .52 .23 .04 .45;b pipe-blue .125 -.48 .52 .23 .04 .45;b pipe-blue .375 -.48 .52 .23 .04 .45"),
    a("medical", "hospitalbed", "환자 침대", "Hospital bed", [1000., 2150., 950.], 0., HOSPITAL),
    a("medical", "exam", "진찰대", "Examination couch", [700., 1900., 750.], 0., BED1),
    a("medical", "scanner", "영상 장비", "Imaging unit", [2100., 1700., 1950.], 0., MACHINE),
    a("medical", "dental", "치과 의자", "Dental chair", [900., 1900., 1300.], 0., "c steel 0 0 0 .6 .35 .08;c steel 0 0 .08 .2 .1 .22;b fabric 0 -.2 .3 .6 .5 .1;b fabric 0 .22 .38 .6 .4 .1;b fabric 0 .44 .46 .35 .12 .1;c steel .42 .1 0 .06 .03 .95;b lamp .25 .1 .92 .4 .12 .06"),
    a("medical", "wheelchair", "휠체어", "Wheelchair", [650., 1050., 920.], 0., "b fabric 0 0 .5 .7 .45 .06;b fabric 0 .24 .55 .7 .05 .45;b dark -.45 .1 0 .06 .56 .62;b dark .45 .1 0 .06 .56 .62;b steel 0 -.42 .08 .6 .14 .04;b steel 0 -.28 .1 .06 .3 .42"),
    a("shop", "display", "진열대", "Display shelving", [1200., 450., 1600.], 0., SHELF),
    a("shop", "checkout", "계산대", "Checkout", [1800., 700., 950.], 0., COUNTER),
    a("shop", "rack", "창고 선반", "Storage rack", [2700., 1000., 3000.], 0., RACK),
    a("shop", "clothes", "의류 행거", "Clothes rail", [1500., 550., 1500.], 0., "c steel -.48 0 0 .03 .08 1;c steel .48 0 0 .03 .08 1;b steel 0 0 .97 .96 .06 .03;b steel -.48 0 0 .04 1 .03;b steel .48 0 0 .04 1 .03;b fabric -.3 0 .35 .2 .8 .6;b linen -.05 0 .4 .22 .8 .55;b pipe-blue .25 0 .3 .25 .8 .65"),
    a("shop", "freezer", "냉장 진열장", "Chilled display", [2500., 900., 2050.], 0., "b white 0 .45 0 1 .1 1;b white 0 0 0 1 1 .2;b white 0 .1 .9 1 .8 .1;b glass 0 -.35 .2 .98 .02 .7;b steel 0 .1 .38 .96 .6 .02;b steel 0 .12 .56 .96 .55 .02;b steel 0 .14 .74 .96 .5 .02;b lamp 0 0 .885 .9 .1 .015"),
    a("light", "pendant", "펜던트 조명", "Pendant light", [400., 400., 700.], 1950., PENDANT),
    a("light", "panel", "면 조명", "Ceiling panel light", [600., 600., 60.], 2540., PANEL),
    a("light", "linear", "선형 조명", "Linear light", [1200., 120., 60.], 2540., PANEL),
    a("light", "floorlamp", "스탠드 조명", "Floor lamp", [450., 450., 1600.], 0., "c steel 0 0 0 .6 .6 .02;c steel 0 0 .02 .06 .06 .76;c lamp 0 0 .78 1 1 .22"),
    a("light", "downlight", "매입등", "Downlight", [150., 150., 80.], 2520., "c lamp 0 0 0 .8 .8 .2;c white 0 0 .2 1 1 .8"),
    a("light", "walllight", "벽등", "Wall light", [200., 150., 320.], 1700., "b steel 0 .4 .2 .5 .2 .6;c lamp 0 -.1 0 .8 .8 1"),
    a("light", "chandelier", "샹들리에", "Chandelier", [1000., 1000., 1000.], 1700., "c steel 0 0 .3 .03 .03 .7;c steel 0 0 .25 .9 .9 .03;c lamp .4 0 .28 .12 .12 .2;c lamp -.4 0 .28 .12 .12 .2;c lamp 0 .4 .28 .12 .12 .2;c lamp 0 -.4 .28 .12 .12 .2;s glass 0 0 0 .35 .35 .25"),
    a("decor", "rug", "러그", "Rug", [2400., 1700., 12.], 0., RUG),
    a("decor", "plant", "실내 화분", "Potted plant", [600., 600., 1300.], 0., PLANT),
    a("decor", "picture", "액자", "Picture", [1000., 40., 700.], 1200., "b wood 0 0 0 1 1 1;b linen 0 -.5 .08 .9 .1 .84"),
    a("decor", "curtain", "커튼", "Curtains", [2400., 150., 2400.], 100., "b steel 0 0 .97 1 .2 .03;b linen -.4 -.1 0 .06 .5 .97;b linen -.33 .1 0 .08 .5 .97;b linen -.25 -.1 0 .08 .5 .97;b linen .4 -.1 0 .06 .5 .97;b linen .33 .1 0 .08 .5 .97;b linen .25 -.1 0 .08 .5 .97"),
    a("decor", "aquarium", "수조", "Aquarium", [1200., 450., 1350.], 0., "b wood 0 0 0 1 1 .55;b water 0 0 .56 .96 .9 .36;b glass 0 0 .55 1 1 .4;b dark 0 0 .95 1 1 .05"),
    a("decor", "planter", "긴 화분", "Planter box", [1500., 400., 1100.], 0., "b white 0 0 0 1 1 .4;s leaf -.33 0 .36 .34 1.1 .6;s leaf 0 0 .36 .36 1.1 .64;s leaf .33 0 .36 .34 1.1 .6"),
    a("equip", "ahu", "공조기", "Air handling unit", [3600., 1600., 1900.], 0., MACHINE),
    a("equip", "chiller", "냉동기", "Chiller", [4200., 1800., 2200.], 0., MACHINE),
    a("equip", "boiler", "보일러", "Boiler", [900., 900., 1900.], 0., APPLIANCE),
    a("equip", "outdoorunit", "실외기", "Outdoor unit", [950., 400., 1300.], 0., MACHINE),
    a("equip", "eps", "분전반", "Distribution board", [700., 250., 1800.], 100., CABINET),
    a("equip", "diffuser", "디퓨저", "Air diffuser", [600., 600., 80.], 2520., "b white 0 0 .3 1 1 .7;b dark 0 0 .1 .7 .7 .2;b white 0 0 0 .4 .4 .1"),
    a("equip", "sprinkler", "스프링클러", "Sprinkler head", [80., 80., 90.], 2510., "c steel 0 0 .3 .4 .4 .7;c pipe-red 0 0 0 1 1 .3"),
    a("equip", "lift", "승강기 칸", "Lift car", [1700., 1600., 2400.], 0., "b steel 0 .49 0 1 .02 1;b steel -.49 0 0 .02 1 1;b steel .49 0 0 .02 1 1;b stone 0 0 0 .96 .96 .02;b lamp 0 0 .97 .96 .96 .03"),
    a("equip", "returngrille", "환기 그릴", "Return grille", [600., 600., 60.], 2540., "b white 0 0 .3 1 1 .7;b dark 0 0 .2 .86 .86 .1;b white 0 -.3 0 .86 .06 .2;b white 0 -.1 0 .86 .06 .2;b white 0 .1 0 .86 .06 .2;b white 0 .3 0 .86 .06 .2"),
    a("equip", "extinguisher", "소화기", "Fire extinguisher", [180., 180., 550.], 0., "c pipe-red 0 0 0 .9 .9 .8;c dark 0 0 .8 .3 .3 .12;b dark 0 -.2 .9 .2 .6 .08"),
    a("equip", "hydrant", "옥내 소화전함", "Hose cabinet", [700., 220., 1200.], 300., "b steel 0 .04 0 1 .92 1;b pipe-red 0 -.47 .03 .94 .05 .94;b steel .38 -.51 .45 .04 .03 .12"),
    a("equip", "pump", "펌프", "Pump", [900., 500., 650.], 0., "b stone 0 0 0 1 1 .15;b pipe-blue -.2 0 .2 .5 .55 .55;b steel .22 0 .3 .4 .3 .3;c pipe-blue .38 0 .15 .22 .4 .85"),
    a("equip", "tank", "저수조", "Water tank", [3000., 2000., 2200.], 0., "b stone 0 0 0 1 1 .08;b steel 0 0 .08 .96 .94 .86;b pipe-blue 0 0 .94 .98 .97 .02;c steel .3 .2 .96 .2 .3 .04"),
    a("outdoor", "tree", "활엽수", "Broadleaf tree", [4500., 4500., 7000.], 0., TREE),
    a("outdoor", "shrub", "관목", "Shrub", [1200., 1200., 1000.], 0., "s leaf 0 0 0 1 1 1"),
    a("outdoor", "bench", "벤치", "Bench", [1800., 500., 450.], 0., BENCH),
    a("outdoor", "car", "승용차", "Car", [1850., 4600., 1480.], 0., CAR),
    a("outdoor", "parasol", "파라솔", "Parasol", [2600., 2600., 2500.], 0., UMBRELLA),
    a("outdoor", "conifer", "침엽수", "Conifer", [3000., 3000., 8000.], 0., "c wood 0 0 0 .08 .08 .2;c leaf 0 0 .15 1 1 .15;c leaf 0 0 .3 .82 .82 .15;c leaf 0 0 .45 .64 .64 .15;c leaf 0 0 .6 .46 .46 .15;c leaf 0 0 .75 .28 .28 .13;c leaf 0 0 .88 .12 .12 .12"),
    a("outdoor", "streetlight", "가로등", "Street light", [900., 300., 5000.], 0., "c steel -.4 0 0 .12 .36 1;b steel 0 0 .98 .9 .2 .015;b lamp .3 0 .965 .4 .8 .015"),
    a("outdoor", "bikerack", "자전거 거치대", "Bicycle rack", [2400., 700., 800.], 0., "b steel 0 0 0 1 .1 .06;b steel -.4 0 0 .02 .9 1;b steel -.2 0 0 .02 .9 1;b steel 0 0 0 .02 .9 1;b steel .2 0 0 .02 .9 1;b steel .4 0 0 .02 .9 1"),
    a("outdoor", "playset", "놀이 기구", "Play equipment", [4000., 2200., 3000.], 0., "l wood -.3 0 0 .38 .9 .75;b wood -.3 0 .42 .38 .9 .04;b pipe-red -.3 0 .75 .42 1 .05;b pipe-red -.3 0 .8 .28 .7 .06;b steel .02 0 .34 .26 .4 .05;b steel .22 0 .2 .2 .4 .05;b steel .4 0 .06 .2 .4 .05"),
];

pub fn find(id: &str) -> Option<&'static Asset> {
    ASSETS.iter().find(|a| a.id == id)
}

/// The piece standing on z = 0 around the origin.
pub fn mesh(asset: &Asset, size: [f64; 3]) -> Mesh {
    let mut m = Mesh::default();
    let [w, d, h] = size;
    for part in asset.recipe.split(';') {
        let f: Vec<&str> = part.split_whitespace().collect();
        let n: Vec<f64> = f[2..].iter().filter_map(|v| v.parse().ok()).collect();
        let (mat, c, z) = (f[1], p2(n[0] * w, n[1] * d), n[2] * h);
        let (pw, pd, ph) = (n[3] * w, n[4] * d, n[5] * h);
        let oval = |k: f64, sides: usize| circle(p2(0., 0.), 0.5, sides).iter().map(|p| c + p2(p.x * pw * k, p.y * pd * k)).collect::<Vec<_>>();
        match f[0] {
            "b" => m.prism(mat, &rect(c, pw, pd, 0.), z, z + ph),
            "c" => m.prism(mat, &oval(1.0, 16), z, z + ph),
            "l" => {
                let t = (w.min(d) * 0.08).clamp(20., 60.);
                for (sx, sy) in [(-1., -1.), (1., -1.), (1., 1.), (-1., 1.)] {
                    m.prism(mat, &rect(c + p2(sx * (pw - t) / 2., sy * (pd - t) / 2.), t, t, 0.), z, z + ph);
                }
            }
            "s" => {
                // Rings of a ball, joined by quads.
                let rings: Vec<(Vec<P2>, f64)> = (0..=6)
                    .map(|i| {
                        let v = std::f64::consts::PI * i as f64 / 6.0;
                        (oval(v.sin().max(0.001), 10), z + ph * (1.0 - v.cos()) / 2.0)
                    })
                    .collect();
                for r in rings.windows(2) {
                    for k in 0..10 {
                        let j = (k + 1) % 10;
                        let up = |r: &(Vec<P2>, f64), k: usize| crate::mesh::at(r.0[k], r.1);
                        m.quad(mat, up(&r[0], k), up(&r[0], j), up(&r[1], j), up(&r[1], k));
                    }
                }
            }
            other => unreachable!("unknown shape {other}"),
        }
    }
    m
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_asset_fits_its_size() {
        for a in ASSETS {
            assert!(GROUPS.iter().any(|g| g.0 == a.group), "{}", a.id);
            assert_eq!(ASSETS.iter().filter(|b| b.id == a.id).count(), 1, "{}", a.id);
            let m = mesh(a, a.size);
            let (lo, hi) = m.bounds().unwrap();
            assert!(m.volume() > 0., "{}", a.id);
            for k in 0..2 {
                // Handles and taps may stand out a little.
                assert!(hi[k] - lo[k] <= a.size[k] * 1.25 + 1., "{} axis {k}: {}", a.id, hi[k] - lo[k]);
            }
            assert!(lo[2] >= -1. && hi[2] <= a.size[2] * 1.2, "{} height {}", a.id, hi[2]);
        }
    }
}
