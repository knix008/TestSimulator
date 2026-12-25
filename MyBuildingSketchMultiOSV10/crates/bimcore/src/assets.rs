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
    /// More words to find it by.
    pub tags: &'static str,
    pub(crate) recipe: &'static str,
    /// Where the solids of a packed piece begin (library.rs).
    pub(crate) at: usize,
    /// Its recipe is one of furnish.rs, which knows more shapes.
    pub(crate) rich: bool,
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
    ("work", "업무 공간", "Workplace"),
    ("props", "사무 용품", "Office props"),
    ("computer", "컴퓨터", "Computers"),
    ("serverroom", "서버실", "Server room"),
    ("security", "보안", "Security"),
    ("kids", "아이 방", "Children"),
    ("storage", "수납", "Storage"),
    ("accessories", "생활 소품", "Accessories"),
    ("plants", "식물", "Plants"),
    ("appliances", "가전", "Appliances"),
    ("fixed", "구조·마감", "Structure and finishes"),
    ("landscape", "조경", "Landscaping"),
    ("sport", "운동·체육", "Sports"),
    ("cafe", "카페·음식점", "Cafes and restaurants"),
    ("hotel", "호텔", "Hotel"),
    ("worship", "종교 시설", "Worship"),
    ("stage", "공연·전시", "Stage and exhibition"),
    ("factory", "공장·물류", "Factory and logistics"),
    ("traffic", "교통·주차", "Traffic and parking"),
    ("laundry", "세탁·청소", "Laundry and cleaning"),
    ("barrierfree", "무장애·안내", "Accessibility and signs"),
];

const fn a(group: &'static str, id: &'static str, ko: &'static str, en: &'static str, size: [f64; 3], lift: f64, recipe: &'static str) -> Asset {
    Asset { id, group, ko, en, size, lift, recipe, tags: "", at: 0, rich: false }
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
    a("school", "teacherdesk", "교사 책상", "Teacher's desk", [1400., 700., 740.], 0., DESK),
    a("school", "whiteboardstand", "이동식 칠판", "Mobile whiteboard", [1800., 600., 1900.], 0., "b steel -.46 0 .04 .04 .1 .9;b steel .46 0 .04 .04 .1 .9;b steel -.46 0 0 .05 1 .04;b steel .46 0 0 .05 1 .04;b white 0 0 .36 .9 .06 .6;b steel 0 -.05 .34 .9 .12 .02"),
    a("school", "projscreen", "빔 프로젝터 화면", "Projection screen", [3000., 120., 1900.], 900., "b steel 0 0 .94 1 1 .06;b white 0 0 .05 .94 .1 .9;b dark 0 0 .02 .94 .3 .03"),
    a("school", "globe", "지구본", "Globe", [360., 360., 480.], 740., "c walnut 0 0 0 .6 .6 .06;c brass 0 0 .06 .08 .08 .14;s pipe-blue 0 0 .2 1 1 .78"),
    a("school", "artstool", "미술실 걸상", "Art room stool", [380., 380., 500.], 0., "c oak 0 0 .9 1 1 .1;l greymetal 0 0 0 .8 .8 .9"),
    a("school", "artdesk", "미술 작업대", "Art work table", [1800., 1200., 760.], 0., TABLE),
    a("school", "microscope", "현미경", "Microscope", [200., 260., 400.], 900., "b dark 0 0 0 .9 1 .1;b white 0 .3 .1 .4 .3 .6;b white 0 0 .6 .4 .8 .16;c dark 0 -.25 .3 .3 .24 .34;b steel 0 -.2 .22 .7 .5 .05;c dark 0 .1 .76 .3 .24 .24"),
    a("school", "fumehood", "흄후드", "Fume hood", [1500., 850., 2350.], 0., "b white 0 0 0 1 1 .38;b dark 0 0 .38 1 1 .02;b white 0 .47 .4 1 .06 .6;b white -.47 0 .4 .06 1 .6;b white .47 0 .4 .06 1 .6;b glass 0 -.44 .6 .88 .02 .26;b white 0 0 .86 1 1 .14"),
    a("school", "instrumentrack", "악기 보관장", "Instrument cabinet", [1800., 700., 2000.], 0., SHELF),
    a("school", "vault", "뜀틀", "Vaulting box", [1500., 900., 1100.], 0., "b oak 0 0 0 1 1 .3;b oak 0 0 .31 .94 .86 .28;b oak 0 0 .6 .88 .72 .24;b leather-brown 0 0 .84 .86 .6 .16"),
    a("medical", "ivstand", "수액 걸이", "Infusion stand", [600., 600., 1900.], 0., "c steel 0 0 .02 1 .1 .02;c steel 0 0 .02 .1 1 .02;c chrome 0 0 .03 .05 .05 .95;b chrome 0 0 .96 .5 .04 .02;b water .2 0 .76 .18 .1 .19"),
    a("medical", "monitorcart", "환자 감시 장치", "Patient monitor", [550., 550., 1450.], 0., "b greymetal 0 0 0 1 .12 .05;b greymetal 0 0 0 .12 1 .05;c chrome 0 0 .05 .1 .1 .65;b white 0 0 .7 .8 .4 .28;b screen 0 -.21 .73 .7 .02 .22"),
    a("medical", "overbed", "침상 테이블", "Overbed table", [900., 450., 950.], 0., "b oak 0 0 .95 1 1 .05;b steel -.42 .1 .06 .06 .12 .89;b steel -.1 0 0 .8 .1 .06;b steel -.42 0 0 .08 1 .06"),
    a("medical", "curtaintrack", "병상 커튼", "Bed curtain", [2200., 1600., 2300.], 200., "b steel 0 -.48 .97 1 .02 .03;b steel -.49 0 .97 .02 1 .03;b fabric-green -.49 .1 0 .02 .8 .97;b fabric-green -.2 -.48 0 .56 .02 .97"),
    a("medical", "operating", "수술대", "Operating table", [650., 2000., 950.], 0., "b steel 0 0 0 .8 .4 .1;b steel 0 0 .1 .4 .2 .68;b dark 0 -.3 .8 .9 .38 .12;b dark 0 .13 .8 .9 .46 .12;b dark 0 .43 .84 .6 .13 .12"),
    a("medical", "oplight", "수술 조명", "Operating light", [1500., 800., 900.], 1700., "c white 0 0 .94 .16 .3 .06;c white 0 0 .6 .05 .09 .36;b white 0 0 .56 .62 .1 .05;c white -.3 0 .2 .4 .75 .16;c lamp -.3 0 .17 .34 .64 .03;c white .3 0 .1 .4 .75 .16;c lamp .3 0 .07 .34 .64 .03"),
    a("medical", "anaesthesia", "마취기", "Anaesthesia machine", [750., 700., 1500.], 0., "b white 0 0 .05 1 1 .5;b white 0 .2 .55 .9 .5 .45;b screen 0 -.06 .7 .6 .02 .22;c glass .32 -.3 .56 .2 .22 .2;b dark 0 0 0 .9 .9 .05"),
    a("medical", "stretcher", "이동 침대", "Stretcher", [800., 2050., 900.], 0., "b fabric-white 0 0 .78 .86 .96 .12;b steel 0 0 .7 .92 1 .08;l steel 0 0 .08 .7 .7 .62;b steel -.48 0 .84 .03 .7 .16;b steel .48 0 .84 .03 .7 .16;c dark -.35 -.35 0 .1 .05 .09;c dark .35 -.35 0 .1 .05 .09;c dark -.35 .35 0 .1 .05 .09;c dark .35 .35 0 .1 .05 .09"),
    a("medical", "scrubsink", "수술 전 세면대", "Scrub sink", [1600., 600., 1300.], 0., "b steel 0 0 .3 1 1 .35;b steel 0 .45 .65 1 .1 .35;b water 0 -.05 .651 .9 .7 .01;c chrome -.25 .1 .66 .02 .05 .24;c chrome .25 .1 .66 .02 .05 .24;l steel 0 0 0 .8 .7 .3"),
    a("medical", "medicinecab", "약품장", "Medicine cabinet", [900., 450., 1900.], 0., "b white 0 .05 0 1 .9 .4;b white 0 .47 .4 1 .06 .6;b white -.48 .05 .4 .04 .9 .6;b white .48 .05 .4 .04 .9 .6;b white 0 .05 .97 1 .9 .03;b glass 0 -.42 .42 .94 .02 .54;b white 0 .05 .6 .94 .8 .02;b white 0 .05 .78 .94 .8 .02;b plastic-orange -.2 0 .62 .3 .4 .1;b plastic-blue .2 0 .8 .3 .4 .1"),
    a("medical", "xraywall", "흉부 촬영대", "Chest X-ray stand", [700., 500., 2100.], 0., "b steel 0 .2 0 .8 .6 .03;b white 0 .3 .03 .2 .2 .97;b white 0 0 .5 .8 .3 .3;b dark 0 -.16 .53 .68 .02 .24"),
    a("medical", "ultrasound", "초음파 진단기", "Ultrasound unit", [550., 800., 1500.], 0., "b white 0 0 .06 .9 .8 .4;b greymetal 0 -.1 .46 1 .7 .1;b white 0 .2 .56 .12 .1 .2;b screen 0 .16 .7 .9 .06 .28;b dark 0 0 0 .9 .8 .06"),
    a("medical", "incubator", "신생아 보육기", "Infant incubator", [1000., 600., 1400.], 0., "b white 0 0 .1 .8 .8 .4;b white 0 0 .5 1 1 .1;b glass 0 0 .6 .96 .94 .36;b fabric-white 0 0 .6 .7 .7 .05;l steel 0 0 0 .8 .8 .1"),
    a("medical", "walker", "보행기", "Walking frame", [600., 550., 880.], 0., "l chrome 0 0 0 1 1 .96;b chrome 0 .46 .9 1 .06 .05;b chrome -.47 0 .92 .06 1 .05;b chrome .47 0 .92 .06 1 .05;b chrome 0 .46 .5 1 .05 .04"),
    a("shop", "gondola", "진열 선반", "Display shelving", [1200., 900., 1600.], 0., "b white 0 0 0 1 1 .1;b white 0 0 .1 1 .04 .9;b white 0 -.25 .35 1 .42 .02;b white 0 .25 .35 1 .42 .02;b white 0 -.25 .6 1 .4 .02;b white 0 .25 .6 1 .4 .02;b plastic-orange -.25 -.25 .1 .4 .3 .18;b plastic-green .25 -.25 .1 .4 .3 .2;b plastic-blue -.2 -.25 .37 .5 .28 .16;b plastic-yellow .2 .25 .37 .5 .28 .16;b plastic-red 0 -.25 .62 .8 .26 .14"),
    a("shop", "endcap", "행사 매대", "Promotion table", [1200., 800., 900.], 0., "b oak 0 0 0 1 1 .7;b oak 0 -.48 .7 1 .04 .15;b oak 0 .48 .7 1 .04 .15;b plastic-red -.25 0 .7 .4 .8 .25;b plastic-yellow .25 0 .7 .4 .8 .3"),
    a("shop", "producebin", "과일·채소 매대", "Produce display", [1800., 1000., 950.], 0., "b oak 0 0 0 1 1 .6;b plastic-green -.33 0 .6 .3 .9 .25;b plastic-orange 0 0 .6 .3 .9 .28;b plastic-red .33 0 .6 .3 .9 .25;b oak 0 .48 .6 1 .04 .4"),
    a("shop", "chestfreezer", "아이스크림 냉동고", "Chest freezer", [1800., 800., 880.], 0., "b white 0 0 0 1 1 .9;b glass 0 0 .9 .94 .9 .04;b steel 0 -.47 .88 1 .06 .06;b steel 0 .47 .88 1 .06 .06"),
    a("shop", "opencooler", "개방형 냉장 진열장", "Open cooler", [2500., 950., 2050.], 0., "b white 0 .44 0 1 .12 1;b white 0 0 0 1 1 .2;b white 0 .05 .9 1 .9 .1;b lamp 0 -.35 .89 .94 .05 .01;b steel 0 .12 .4 .98 .5 .02;b steel 0 .15 .57 .98 .46 .02;b steel 0 .17 .74 .98 .42 .02;b plastic-green -.3 .1 .42 .3 .4 .11;b plastic-white 0 .1 .42 .3 .4 .12;b plastic-blue .3 .1 .42 .3 .4 .11;b plastic-red -.2 .14 .59 .5 .36 .11;b plastic-yellow .25 .14 .59 .4 .36 .1;b plastic-orange 0 .15 .2 .9 .5 .16"),
    a("shop", "fittingroom", "탈의실", "Fitting room", [1100., 1100., 2200.], 0., "b oak -.48 0 0 .04 1 1;b oak .48 0 0 .04 1 1;b oak 0 .48 0 1 .04 1;b fabric-charcoal -.2 -.48 .06 .5 .03 .86;b steel 0 -.48 .93 1 .02 .02;b chrome 0 .45 .3 .5 .01 .6"),
    a("shop", "selfcheckout", "무인 계산대", "Self checkout", [900., 700., 1600.], 0., "b greymetal 0 0 0 1 1 .5;b white 0 0 .5 1 1 .05;b greymetal 0 .3 .55 .3 .15 .2;b screen 0 .2 .7 .5 .08 .26;b steel .3 0 .55 .3 .5 .03"),
    a("shop", "cart", "쇼핑 카트", "Shopping cart", [560., 950., 1000.], 0., "b greymetal 0 0 .4 .9 .8 .02;b chrome -.46 0 .4 .02 .84 .4;b chrome .46 0 .4 .02 .84 .4;b chrome 0 -.42 .4 .9 .02 .3;b chrome 0 .42 .4 .9 .02 .5;b plastic-red 0 .47 .94 1 .05 .04;l chrome 0 0 .08 .8 .8 .34;c dark -.38 -.38 0 .1 .06 .1;c dark .38 -.38 0 .1 .06 .1;c dark -.38 .38 0 .1 .06 .1;c dark .38 .38 0 .1 .06 .1"),
    a("shop", "jewelcase", "보석 진열장", "Jewellery case", [1500., 600., 1000.], 0., "b walnut 0 0 0 1 1 .65;b glass 0 0 .65 1 1 .35;b fabric-navy 0 0 .655 .94 .9 .02;s brass -.2 0 .68 .06 .15 .09;s brass .2 0 .68 .06 .15 .09"),
    a("shop", "shoebench", "신발 착용 의자", "Shoe bench", [1400., 600., 450.], 0., "b leather-brown 0 0 .7 1 1 .3;b oak 0 0 .1 .9 .8 .6"),
    a("shop", "gate", "도난 방지 게이트", "Anti-theft gate", [100., 450., 1600.], 0., "b plastic-white 0 0 0 1 1 .04;b plastic-white 0 -.45 .04 .5 .1 .96;b plastic-white 0 .45 .04 .5 .1 .96;b glass 0 0 .1 .2 .8 .86"),
    a("shop", "signpillar", "가격 안내대", "Price stand", [400., 400., 1500.], 0., "c steel 0 0 0 .9 .9 .02;c steel 0 0 .02 .06 .06 .7;b white 0 0 .7 1 .05 .3"),
    a("equip", "genset", "비상 발전기", "Generator set", [3800., 1500., 1900.], 0., "b concrete 0 0 0 1 1 .1;b greymetal 0 0 .1 1 .7 .1;b plastic-yellow -.12 0 .2 .6 .6 .6;c greymetal .34 0 .2 .24 .6 .55;b dark -.46 0 .2 .06 .8 .7;c steel 0 0 .8 .06 .15 .2"),
    a("equip", "transformer", "변압기", "Transformer", [1800., 1200., 1900.], 0., "b greymetal 0 0 0 1 1 .06;b greymetal 0 0 .06 .8 .6 .7;b greymetal 0 -.4 .12 .7 .2 .55;b greymetal 0 .4 .12 .7 .2 .55;c terracotta -.25 0 .76 .07 .1 .24;c terracotta 0 0 .76 .07 .1 .24;c terracotta .25 0 .76 .07 .1 .24"),
    a("equip", "switchgear", "수배전반", "Switchgear", [3200., 1400., 2300.], 0., "b whitemetal 0 .02 .04 1 .95 .96;b dark 0 0 0 1 1 .04;b greymetal -.375 -.47 .08 .23 .03 .86;b greymetal -.125 -.47 .08 .23 .03 .86;b greymetal .125 -.47 .08 .23 .03 .86;b greymetal .375 -.47 .08 .23 .03 .86;b screen -.375 -.49 .7 .1 .02 .07;b screen .125 -.49 .7 .1 .02 .07"),
    a("equip", "ups", "무정전 전원 장치", "Uninterruptible supply", [1200., 850., 1900.], 0., "b blackmetal 0 .02 0 1 .96 1;b greymetal -.25 -.47 .05 .46 .04 .9;b greymetal .25 -.47 .05 .46 .04 .9;b screen -.25 -.49 .7 .2 .02 .1"),
    a("equip", "coolingtower", "냉각탑", "Cooling tower", [3000., 3000., 3600.], 0., "b steel 0 0 0 1 1 .08;b whitemetal 0 0 .08 .96 .96 .67;b dark 0 -.485 .15 .8 .02 .45;b dark 0 .485 .15 .8 .02 .45;c whitemetal 0 0 .75 .7 .7 .2;c dark 0 0 .95 .64 .64 .02"),
    a("equip", "fancoil", "천장형 팬코일", "Ceiling fan coil", [840., 840., 260.], 2340., "b steel 0 0 .3 .8 .8 .7;b white 0 0 0 1 1 .3;b dark 0 0 0 .5 .5 .02;b dark 0 -.38 0 .6 .08 .02;b dark 0 .38 0 .6 .08 .02"),
    a("equip", "heatpump", "히트펌프", "Heat pump", [1100., 1100., 1700.], 0., "b whitemetal 0 0 0 1 1 .95;c dark 0 0 .95 .8 .8 .05;b dark 0 -.5 .1 .8 .02 .7"),
    a("equip", "heatexchanger", "판형 열교환기", "Plate heat exchanger", [1200., 500., 1500.], 0., "b pipe-blue -.46 0 0 .06 1 1;b pipe-blue .3 0 0 .06 1 1;b steel -.08 0 .1 .7 .8 .8;c steel -.05 -.3 .9 .9 .06 .03;c steel -.05 .3 .9 .9 .06 .03"),
    a("equip", "expansion", "팽창 탱크", "Expansion vessel", [700., 700., 1500.], 0., "l greymetal 0 0 0 .7 .7 .2;c pipe-red 0 0 .15 1 1 .7;s pipe-red 0 0 .68 1 1 .32"),
    a("equip", "waterheater", "저탕조", "Hot water store", [1000., 1000., 2200.], 0., "c whitemetal 0 0 .06 1 1 .88;c greymetal 0 0 0 .8 .8 .06;c copper .3 0 .94 .08 .08 .06;c copper -.3 0 .94 .08 .08 .06"),
    a("equip", "firepanel", "화재 수신기", "Fire alarm panel", [600., 200., 900.], 900., "b whitemetal 0 0 0 1 1 1;b pipe-red 0 -.5 .8 .9 .04 .12;b screen 0 -.5 .55 .6 .04 .18;b dark 0 -.5 .15 .8 .04 .3"),
    a("equip", "evcharger", "전기차 충전기", "Car charger", [450., 300., 1650.], 0., "b concrete 0 0 0 1 1 .06;b white 0 0 .06 .9 .8 .94;b screen 0 -.41 .72 .6 .02 .16;c dark .3 -.42 .4 .12 .1 .16;b plastic-green 0 -.41 .92 .9 .02 .03"),
    a("equip", "greasetrap", "그리스 트랩", "Grease trap", [1200., 700., 700.], 0., "b steel 0 0 0 1 1 .95;b greymetal -.25 0 .95 .45 .9 .05;b greymetal .25 0 .95 .45 .9 .05"),
    a("outdoor", "busshelter", "버스 정류장", "Bus shelter", [4000., 1600., 2500.], 0., "b glass 0 .46 .08 .96 .02 .8;b glass -.48 .1 .08 .01 .7 .8;b greymetal 0 0 .95 1 1 .05;b greymetal -.48 .46 0 .02 .05 .95;b greymetal .48 .46 0 .02 .05 .95;b oak 0 .28 .17 .7 .25 .03;b greymetal -.25 .28 0 .02 .2 .17;b greymetal .25 .28 0 .02 .2 .17"),
    a("outdoor", "pergola", "퍼걸러", "Pergola", [4000., 3000., 2600.], 0., "l oak 0 0 0 .94 .92 .92;b oak 0 -.46 .92 1 .04 .05;b oak 0 .46 .92 1 .04 .05;b oak -.4 0 .97 .02 1 .03;b oak -.2 0 .97 .02 1 .03;b oak 0 0 .97 .02 1 .03;b oak .2 0 .97 .02 1 .03;b oak .4 0 .97 .02 1 .03"),
    a("outdoor", "slide", "미끄럼틀", "Playground slide", [1000., 3200., 2200.], 0., "l plastic-yellow 0 .32 0 .9 .3 .95;b oak 0 .32 .6 .9 .3 .03;b plastic-red 0 .1 .42 .55 .16 .12;b plastic-red 0 -.05 .28 .55 .16 .12;b plastic-red 0 -.2 .14 .55 .16 .12;b plastic-red 0 -.38 .05 .55 .22 .06;b plastic-blue 0 .32 .95 1 .34 .04"),
    a("outdoor", "swing", "그네", "Swing", [3200., 1700., 2300.], 0., "b plastic-blue 0 0 .96 1 .05 .04;b plastic-blue -.48 -.4 0 .03 .06 .96;b plastic-blue -.48 .4 0 .03 .06 .96;b plastic-blue .48 -.4 0 .03 .06 .96;b plastic-blue .48 .4 0 .03 .06 .96;b plastic-blue -.48 0 .9 .03 .8 .05;b plastic-blue .48 0 .9 .03 .8 .05;b dark -.2 0 .2 .15 .16 .02;b dark .2 0 .2 .15 .16 .02;b steel -.27 0 .22 .006 .01 .74;b steel -.13 0 .22 .006 .01 .74;b steel .13 0 .22 .006 .01 .74;b steel .27 0 .22 .006 .01 .74"),
    a("sport", "treadmill", "러닝머신", "Treadmill", [850., 1900., 1450.], 0., "b dark 0 0 0 .9 1 .1;b blackmetal 0 0 .1 .6 .86 .02;b greymetal -.42 .4 .1 .08 .06 .7;b greymetal .42 .4 .1 .08 .06 .7;b greymetal 0 .4 .76 .92 .12 .08;b screen 0 .42 .84 .6 .04 .16"),
    a("sport", "exercisebike", "실내 자전거", "Exercise bike", [600., 1100., 1300.], 0., "b greymetal 0 -.42 0 .9 .06 .05;b greymetal 0 .42 0 .9 .06 .05;b greymetal 0 0 .05 .12 .9 .06;c dark 0 .25 .1 .3 .45 .35;b greymetal 0 -.2 .1 .1 .06 .55;b leather-black 0 -.2 .65 .4 .24 .05;b greymetal 0 .3 .1 .1 .06 .74;b dark 0 .26 .82 .9 .05 .03;b screen 0 .32 .86 .5 .04 .14"),
    a("sport", "weightbench", "벤치 프레스", "Weight bench", [1500., 1700., 1250.], 0., "b leather-black 0 -.1 .32 .2 .7 .06;b greymetal 0 -.4 0 .3 .05 .32;b greymetal 0 .2 0 .3 .05 .32;b greymetal -.3 .3 0 .05 .06 .84;b greymetal .3 .3 0 .05 .06 .84;b chrome 0 .3 .84 1 .02 .025;c dark -.42 .3 .68 .05 .24 .32;c dark .42 .3 .68 .05 .24 .32"),
    a("sport", "dumbbells", "아령 거치대", "Dumbbell rack", [2000., 600., 900.], 0., "b greymetal -.46 0 0 .04 .9 .95;b greymetal .46 0 0 .04 .9 .95;b greymetal 0 -.1 .4 .92 .5 .03;b greymetal 0 .15 .8 .92 .5 .03;b dark -.3 -.1 .43 .12 .4 .14;b dark -.1 -.1 .43 .12 .4 .14;b dark .1 -.1 .43 .12 .4 .14;b dark .3 -.1 .43 .12 .4 .14;b dark -.3 .15 .83 .1 .4 .12;b dark -.1 .15 .83 .1 .4 .12;b dark .1 .15 .83 .1 .4 .12;b dark .3 .15 .83 .1 .4 .12"),
    a("sport", "basketball", "농구대", "Basketball stand", [1800., 2600., 3950.], 0., "b blackmetal 0 .3 0 .5 .4 .08;b plastic-blue 0 .25 .08 .1 .08 .68;b plastic-blue 0 .02 .74 .08 .5 .03;b glass 0 -.22 .73 1 .02 .27;b plastic-red 0 -.235 .78 .33 .01 .1;c plastic-orange 0 -.33 .77 .25 .17 .006"),
    a("sport", "footballgoal", "축구 골대", "Football goal", [7320., 2000., 2440.], 0., "b white -.49 -.45 0 .017 .06 1;b white .49 -.45 0 .017 .06 1;b white 0 -.45 .95 1 .06 .05;b white -.49 .1 0 .008 1 .02;b white .49 .1 0 .008 1 .02;b white 0 .48 0 1 .02 .02"),
    a("sport", "tennisnet", "테니스 네트", "Tennis net", [12800., 150., 1070.], 0., "b greymetal -.495 0 0 .01 .8 1;b greymetal .495 0 0 .01 .8 1;b glass 0 0 .05 .98 .1 .85;b white 0 0 .9 .98 .4 .06"),
    a("sport", "volleynet", "배구 네트", "Volleyball net", [9500., 200., 2430.], 0., "b plastic-blue -.49 0 0 .012 .6 1;b plastic-blue .49 0 0 .012 .6 1;b glass 0 0 .6 .97 .05 .37;b white 0 0 .96 .97 .2 .03"),
    a("sport", "tabletennis", "탁구대", "Table tennis table", [1525., 2740., 910.], 0., "b pipe-blue 0 0 .81 1 1 .03;b white 0 0 .84 .012 1 .002;b dark 0 0 .84 1.1 .006 .16;l greymetal 0 0 0 .8 .8 .81"),
    a("sport", "pooltable", "당구대", "Billiard table", [1600., 2900., 820.], 0., "b walnut 0 0 .75 1 1 .25;b fabric-green 0 0 .97 .86 .92 .035;b walnut 0 0 0 .7 .8 .1;l walnut 0 0 0 .88 .92 .75;s white 0 -.25 1 .035 .02 .07;s pipe-red 0 .25 1 .035 .02 .07"),
    a("sport", "boxingring", "권투 링", "Boxing ring", [6100., 6100., 2300.], 0., "b pipe-blue 0 0 0 1 1 .4;b fabric-white 0 0 .4 .98 .98 .02;l pipe-red 0 0 .4 .97 .97 .6;b white 0 -.48 .62 .96 .006 .02;b white 0 .48 .62 .96 .006 .02;b white -.48 0 .62 .006 .96 .02;b white .48 0 .62 .006 .96 .02;b pipe-red 0 -.48 .88 .96 .006 .02;b pipe-red 0 .48 .88 .96 .006 .02;b pipe-red -.48 0 .88 .006 .96 .02;b pipe-red .48 0 .88 .006 .96 .02"),
    a("sport", "bleachers", "관람석", "Bleachers", [4000., 2400., 1400.], 0., "b greymetal 0 -.375 0 1 .25 .28;b oak 0 -.375 .28 1 .2 .04;b greymetal 0 -.125 0 1 .25 .58;b oak 0 -.125 .58 1 .2 .04;b greymetal 0 .125 0 1 .25 .78;b oak 0 .125 .78 1 .2 .04;b greymetal 0 .375 0 1 .25 .95;b oak 0 .375 .95 1 .2 .04"),
    a("sport", "yogamat", "요가 매트", "Exercise mat", [650., 1800., 12.], 0., "b flower-purple 0 0 0 1 1 1"),
    a("sport", "punchbag", "샌드백", "Punch bag", [400., 400., 1500.], 900., "c leather-brown 0 0 0 .9 .9 .8;c steel 0 0 .8 .06 .06 .2"),
    a("sport", "ballrack", "공 보관대", "Ball rack", [1300., 500., 1100.], 0., "b greymetal -.48 0 0 .04 .8 1;b greymetal .48 0 0 .04 .8 1;b greymetal 0 0 .25 .94 .7 .02;b greymetal 0 0 .65 .94 .7 .02;s plastic-orange -.3 0 .27 .2 .5 .24;s plastic-orange 0 0 .27 .2 .5 .24;s plastic-orange .3 0 .27 .2 .5 .24;s white -.3 0 .67 .18 .45 .22;s white 0 0 .67 .18 .45 .22;s white .3 0 .67 .18 .45 .22"),
    a("sport", "scoreboard", "점수판", "Scoreboard", [3000., 150., 1200.], 2600., "b blackmetal 0 0 0 1 1 1;b lamp -.28 -.5 .3 .2 .04 .4;b lamp .28 -.5 .3 .2 .04 .4;b plastic-red 0 -.5 .4 .2 .04 .2"),
    a("sport", "poolladder", "수영장 사다리", "Pool ladder", [600., 700., 1400.], 0., "b chrome -.45 -.3 0 .06 .06 .9;b chrome .45 -.3 0 .06 .06 .9;b chrome -.45 .1 .88 .06 .85 .05;b chrome .45 .1 .88 .06 .85 .05;b chrome 0 -.3 .1 .9 .12 .02;b chrome 0 -.3 .3 .9 .12 .02;b chrome 0 -.3 .5 .9 .12 .02"),
    a("sport", "startblock", "출발대", "Starting block", [600., 750., 700.], 0., "b stone 0 .1 0 .8 .7 .7;b white 0 0 .7 1 1 .15;b pipe-blue 0 0 .85 1 1 .05"),
    a("sport", "lifeguard", "안전 요원 의자", "Lifeguard chair", [900., 1200., 2300.], 0., "l oak 0 0 0 1 1 .7;b oak 0 0 .7 1 .7 .03;b oak 0 .33 .73 1 .04 .27;b oak -.47 0 .85 .05 .7 .03;b oak .47 0 .85 .05 .7 .03;b oak 0 -.46 .2 1 .05 .03;b oak 0 -.46 .4 1 .05 .03"),
    a("cafe", "espresso", "에스프레소 기계", "Espresso machine", [800., 550., 500.], 900., "b steel 0 .05 0 1 .9 .15;b steel 0 .25 .15 1 .5 .5;b steel 0 0 .6 1 1 .3;c dark -.25 -.3 .45 .1 .14 .16;c dark .25 -.3 .45 .1 .14 .16;c white -.2 .1 .9 .1 .14 .1;c white 0 .1 .9 .1 .14 .1;c white .2 .1 .9 .1 .14 .1"),
    a("cafe", "grinder", "원두 분쇄기", "Coffee grinder", [220., 350., 600.], 900., "b dark 0 0 0 1 1 .1;b dark 0 .1 .1 .8 .6 .5;c glass 0 .1 .6 .8 .5 .4;c walnut 0 .1 .6 .7 .44 .2"),
    a("cafe", "cakecase", "케이크 진열장", "Cake display", [1200., 700., 1250.], 0., "b walnut 0 0 0 1 1 .3;b glass 0 0 .3 1 1 .66;b steel 0 0 .96 1 1 .04;b glass 0 0 .52 .94 .9 .01;b glass 0 0 .74 .94 .9 .01;c flower-pink -.25 0 .53 .2 .34 .1;c walnut .2 0 .53 .2 .34 .1;c white -.2 0 .31 .22 .36 .1;c flower-red .25 0 .31 .2 .34 .1;c pine 0 0 .75 .2 .34 .09"),
    a("cafe", "menuboard", "메뉴판", "Menu board", [2400., 60., 900.], 2000., "b blackwood 0 0 0 1 1 1;b paper -.32 -.5 .1 .26 .06 .8;b paper 0 -.5 .1 .26 .06 .8;b paper .32 -.5 .1 .26 .06 .8"),
    a("cafe", "cafecounter", "카페 주문대", "Cafe counter", [3000., 750., 1100.], 0., "b darkwood 0 .04 0 .98 .88 .94;b oak 0 0 .94 1 1 .06;b oak -.33 -.42 .06 .3 .03 .8;b oak 0 -.42 .06 .3 .03 .8;b oak .33 -.42 .06 .3 .03 .8"),
    a("cafe", "pos", "주문 단말기", "Order terminal", [380., 380., 420.], 1050., "b plastic-black 0 0 0 .7 .7 .08;b plastic-black 0 .1 .08 .16 .16 .4;b screen 0 0 .4 1 .12 .6"),
    a("cafe", "kiosk", "무인 주문기", "Order kiosk", [550., 400., 1700.], 0., "b white 0 0 0 .9 .9 .03;b white 0 .1 .03 .7 .4 .5;b white 0 0 .45 1 .4 .55;b screen 0 -.21 .5 .9 .03 .47"),
    a("cafe", "hightable", "높은 원탁", "High table", [650., 650., 1080.], 0., "c blackmetal 0 0 0 .8 .8 .02;c blackmetal 0 0 .02 .1 .1 .94;c oak 0 0 .96 1 1 .04"),
    a("cafe", "bench2", "붙박이 긴 의자", "Banquette", [2400., 650., 1050.], 0., "b walnut 0 0 0 1 1 .32;b leather-brown 0 -.05 .32 .98 .88 .13;b leather-brown 0 .4 .45 .98 .16 .55"),
    a("cafe", "boothset", "칸막이 좌석", "Booth seating", [1500., 1900., 1200.], 0., "b leather-black 0 -.36 .3 1 .26 .1;b leather-black 0 .36 .3 1 .26 .1;b walnut 0 -.36 0 1 .26 .3;b walnut 0 .36 0 1 .26 .3;b leather-black 0 -.47 0 1 .06 1;b leather-black 0 .47 0 1 .06 1;b oak 0 0 .58 .9 .4 .04;b blackmetal .1 0 0 .08 .08 .58"),
    a("cafe", "trolley", "서빙 카트", "Serving trolley", [800., 480., 900.], 0., "l steel 0 0 .08 1 1 .92;b steel 0 0 .9 1 1 .03;b steel 0 0 .5 1 1 .02;b steel 0 0 .15 1 1 .02;c dark -.42 -.42 0 .08 .12 .09;c dark .42 -.42 0 .08 .12 .09;c dark -.42 .42 0 .08 .12 .09;c dark .42 .42 0 .08 .12 .09"),
    a("cafe", "buffet", "뷔페대", "Buffet counter", [2400., 900., 1350.], 0., "b walnut 0 0 0 1 1 .6;b marble 0 0 .6 1 1 .04;b steel -.33 0 .64 .28 .5 .06;b steel 0 0 .64 .28 .5 .06;b steel .33 0 .64 .28 .5 .06;b glass 0 0 .97 1 .6 .02;b steel -.48 0 .64 .02 .04 .33;b steel .48 0 .64 .02 .04 .33"),
    a("cafe", "walkincooler", "조립식 냉장고", "Walk-in cooler", [2400., 2400., 2300.], 0., "b whitemetal 0 0 0 1 1 1;b steel -.15 -.5 .02 .4 .02 .88;b dark .02 -.515 .45 .02 .02 .1"),
    a("cafe", "dishwasher2", "업소용 식기세척기", "Commercial dishwasher", [700., 800., 1600.], 0., "b steel 0 0 0 1 1 .5;b steel 0 0 .55 .96 .96 .32;b steel 0 .45 .5 1 .1 .5;b dark 0 -.5 .1 .8 .02 .06;b chrome 0 -.55 .8 1 .03 .02"),
    a("cafe", "kitchenhood", "주방 배기 후드", "Kitchen hood", [2400., 1200., 550.], 2050., "b steel 0 0 0 1 1 .6;b dark 0 0 0 .92 .88 .03;b steel 0 .2 .6 .3 .4 .4"),
    a("cafe", "fryer", "튀김기", "Deep fryer", [400., 800., 1100.], 0., "b steel 0 0 0 1 1 .78;b brass 0 0 .78 .8 .6 .02;b steel 0 .45 .78 1 .1 .22;b chrome 0 -.2 .82 .6 .4 .06"),
    a("hotel", "frontdesk", "프런트 데스크", "Front desk", [3600., 900., 1150.], 0., "b walnut 0 0 0 1 .8 .95;b marble 0 -.08 .95 1 .84 .05;b brass 0 -.41 .1 .96 .02 .02;b brass 0 -.41 .8 .96 .02 .02;b screen -.25 .25 .95 .14 .04 .2;b screen .25 .25 .95 .14 .04 .2"),
    a("hotel", "bellcart", "수하물 카트", "Luggage cart", [1150., 650., 1850.], 0., "b fabric-rose 0 0 .1 1 1 .04;l brass 0 0 .12 .94 .9 .86;b brass 0 0 .96 1 .06 .03;c dark -.42 -.4 0 .07 .1 .1;c dark .42 -.4 0 .07 .1 .1;c dark -.42 .4 0 .07 .1 .1;c dark .42 .4 0 .07 .1 .1;b leather-brown -.15 0 .14 .5 .7 .3;b fabric-navy .3 0 .14 .25 .6 .2"),
    a("hotel", "luggagerack", "가방 받침대", "Luggage rack", [750., 480., 500.], 0., "l walnut 0 0 0 1 1 .9;b leather-brown -.3 0 .9 .1 1 .05;b leather-brown 0 0 .9 .1 1 .05;b leather-brown .3 0 .9 .1 1 .05"),
    a("hotel", "minibar", "객실 냉장고", "Room refrigerator", [450., 480., 600.], 0., "b blackwood 0 .02 0 1 .96 1;b glass 0 -.48 .05 .9 .03 .9"),
    a("hotel", "safe", "객실 금고", "Room safe", [420., 380., 220.], 600., "b greymetal 0 .03 0 1 .94 1;b blackmetal 0 -.46 .05 .92 .04 .9;b screen -.2 -.49 .5 .3 .02 .3;c chrome .25 -.49 .35 .16 .04 .3"),
    a("hotel", "housecart", "객실 정비 카트", "Housekeeping cart", [1300., 560., 1200.], 0., "b greymetal 0 0 .1 .8 1 .05;b greymetal -.4 0 .1 .03 1 .9;b greymetal .4 0 .1 .03 1 .9;b greymetal 0 0 .95 .82 1 .05;b fabric-white -.15 0 .16 .4 .9 .3;b fabric-white 0 0 .5 .7 .9 .02;b fabric-white .1 0 .52 .5 .8 .25;b fabric-navy -.47 0 .2 .06 .8 .7;b fabric-navy .47 0 .2 .06 .8 .7;c dark -.35 -.4 0 .06 .1 .1;c dark .35 -.4 0 .06 .1 .1;c dark -.35 .4 0 .06 .1 .1;c dark .35 .4 0 .06 .1 .1"),
    a("hotel", "ropepost", "차단봉", "Rope barrier", [1500., 320., 1000.], 0., "c brass -.4 0 0 .2 1 .03;c brass .4 0 0 .2 1 .03;c brass -.4 0 .03 .035 .16 .9;c brass .4 0 .03 .035 .16 .9;s brass -.4 0 .92 .06 .28 .08;s brass .4 0 .92 .06 .28 .08;b fabric-rose 0 0 .72 .78 .1 .05"),
    a("hotel", "revolvingrack", "안내 책자대", "Brochure stand", [400., 400., 1600.], 0., "c greymetal 0 0 0 .9 .9 .03;c greymetal 0 0 .03 .1 .1 .95;b glass 0 0 .3 .9 .1 .2;b glass 0 0 .55 .9 .1 .2;b glass 0 0 .78 .9 .1 .2;b paper 0 -.08 .32 .7 .04 .2;b flower-yellow 0 -.08 .57 .7 .04 .2;b pipe-blue 0 -.08 .8 .7 .04 .19"),
    a("hotel", "fountaintable", "로비 원탁", "Lobby table", [1500., 1500., 1300.], 0., "c walnut 0 0 0 .5 .5 .05;c walnut 0 0 .05 .14 .14 .5;c marble 0 0 .55 1 1 .04;c ceramic 0 0 .59 .2 .2 .16;s flower-white 0 0 .7 .46 .46 .3;s leaf 0 0 .68 .4 .4 .18"),
    a("worship", "pew", "교회 장의자", "Pew", [2400., 600., 900.], 0., "b oak 0 -.1 .45 1 .7 .05;b oak 0 .35 .1 1 .06 .9;b oak -.48 0 0 .03 1 .7;b oak .48 0 0 .03 1 .7;b oak 0 .45 .7 1 .1 .03"),
    a("worship", "altar", "제단", "Altar", [2000., 900., 1000.], 0., "b marble 0 0 0 .8 .7 .9;b marble 0 0 .9 1 1 .1;b fabric-white 0 0 1 .4 1 .01"),
    a("worship", "pulpit", "설교대", "Pulpit", [1000., 800., 1250.], 0., "b walnut 0 0 0 .9 .8 .08;b walnut 0 -.2 .08 .7 .3 .8;b walnut 0 0 .88 1 .8 .06;b oak 0 -.05 .94 .6 .5 .05"),
    a("worship", "font", "세례반", "Baptismal font", [800., 800., 1000.], 0., "c marble 0 0 0 .7 .7 .1;c marble 0 0 .1 .3 .3 .6;c marble 0 0 .7 1 1 .28;c water 0 0 .98 .8 .8 .01"),
    a("worship", "cross", "십자가", "Cross", [1400., 120., 2400.], 1500., "b walnut 0 0 0 .12 1 1;b walnut 0 0 .64 1 1 .07"),
    a("worship", "organ", "파이프 오르간", "Pipe organ", [3600., 1200., 4800.], 0., "b walnut 0 0 0 1 1 .34;b white 0 -.42 .2 .4 .16 .02;c chrome -.42 0 .34 .06 .2 .5;c chrome -.33 0 .34 .06 .2 .54;c chrome -.24 0 .34 .06 .2 .58;c chrome -.15 0 .34 .06 .2 .62;c chrome -.05 0 .34 .06 .2 .66;c chrome .05 0 .34 .06 .2 .66;c chrome .15 0 .34 .06 .2 .62;c chrome .24 0 .34 .06 .2 .58;c chrome .33 0 .34 .06 .2 .54;c chrome .42 0 .34 .06 .2 .5"),
    a("worship", "candlestand", "촛대", "Candle stand", [1000., 400., 1300.], 0., "b brass 0 0 0 .5 .9 .04;b brass 0 0 .04 .05 .12 .7;b brass 0 0 .74 1 .15 .03;c white -.45 0 .77 .06 .15 .18;c white -.15 0 .77 .06 .15 .18;c white .15 0 .77 .06 .15 .18;c white .45 0 .77 .06 .15 .18;s lamp -.45 0 .95 .03 .08 .05;s lamp .15 0 .95 .03 .08 .05;s lamp -.15 0 .95 .03 .08 .05;s lamp .45 0 .95 .03 .08 .05"),
    a("worship", "buddha", "불상", "Buddha statue", [1200., 900., 1900.], 0., "b brass 0 0 0 1 1 .1;c brass 0 0 .1 .9 .9 .1;b brass 0 0 .2 .9 .7 .16;c brass 0 .05 .36 .5 .5 .34;s brass 0 .05 .68 .3 .38 .3"),
    a("worship", "offeringtable", "불단", "Offering table", [2400., 800., 900.], 0., "b darkwood 0 0 .9 1 1 .1;b darkwood 0 0 .1 .94 .8 .8;b pipe-red 0 -.41 .2 .85 .02 .55;c brass -.35 -.1 1 .08 .2 .12;c brass .35 -.1 1 .08 .2 .12"),
    a("worship", "cushion", "예불 방석", "Prayer cushion", [700., 700., 80.], 0., "b fabric-grey 0 0 0 1 1 1"),
    a("worship", "kneeler", "무릎 받침", "Kneeler", [1200., 550., 850.], 0., "b oak 0 -.3 .1 1 .4 .06;b leather-brown 0 -.3 .16 .96 .36 .06;b oak -.47 0 0 .04 1 .3;b oak .47 0 0 .04 1 .3;b oak 0 .4 0 1 .06 .95;b oak 0 .35 .95 1 .3 .05"),
    a("worship", "bellframe", "범종", "Temple bell", [1800., 1800., 2800.], 0., "l pipe-red 0 0 0 1 1 .94;b pipe-red 0 0 .94 1 .1 .06;b pipe-red 0 -.47 .88 1 .06 .06;b pipe-red 0 .47 .88 1 .06 .06;c copper 0 0 .3 .55 .55 .5;c copper 0 0 .8 .3 .3 .08"),
    a("stage", "grandpiano", "그랜드 피아노", "Grand piano", [1500., 2000., 1050.], 0., "b blackwood 0 .05 .6 1 .9 .3;b blackwood 0 -.45 .55 1 .1 .15;b white 0 -.46 .7 .86 .08 .02;c blackwood -.4 -.35 0 .07 .06 .6;c blackwood .4 -.35 0 .07 .06 .6;c blackwood 0 .4 0 .07 .06 .6;b brass 0 .05 .9 .9 .8 .01"),
    a("stage", "musicstand", "보면대", "Music stand", [500., 450., 1200.], 0., "c blackmetal 0 0 0 .9 .9 .02;c blackmetal 0 0 .02 .05 .05 .75;b blackmetal 0 0 .74 1 .15 .26;b paper 0 -.09 .76 .8 .03 .22"),
    a("stage", "drumset", "드럼 세트", "Drum kit", [1900., 1500., 1300.], 0., "c pipe-red 0 -.05 0 .32 .4 .45;c pipe-red -.18 .1 .45 .18 .22 .2;c pipe-red .18 .1 .45 .18 .22 .2;c pipe-red .34 .22 .1 .24 .3 .4;c chrome -.32 .22 .4 .2 .25 .12;c brass -.4 0 .8 .26 .32 .01;c brass .4 0 .9 .26 .32 .01;c chrome -.4 0 0 .02 .02 .8;c chrome .4 0 0 .02 .02 .9;c leather-black 0 .4 .3 .2 .24 .08;c chrome 0 .4 0 .05 .06 .3"),
    a("stage", "stagespeaker", "무대 스피커", "Stage loudspeaker", [700., 700., 1900.], 0., "b blackmetal 0 0 0 1 1 .45;b blackmetal 0 0 .46 .8 .7 .54;c greymetal 0 -.42 .1 .7 .16 .28;c greymetal 0 -.3 .56 .5 .1 .2"),
    a("stage", "mixer", "음향 조정대", "Mixing console", [1800., 900., 1000.], 0., "b blackmetal 0 0 .7 1 1 .15;b greymetal 0 -.05 .85 .94 .8 .02;b screen 0 .42 .85 .5 .06 .15;l blackmetal 0 0 0 .9 .8 .7"),
    a("stage", "trusslight", "무대 조명 트러스", "Lighting truss", [6000., 500., 900.], 3500., "b steel 0 -.3 .8 1 .1 .05;b steel 0 .3 .8 1 .1 .05;b steel 0 -.3 .5 1 .1 .05;b steel 0 .3 .5 1 .1 .05;c blackmetal -.35 0 .1 .05 .5 .4;c blackmetal -.12 0 .1 .05 .5 .4;c blackmetal .12 0 .1 .05 .5 .4;c blackmetal .35 0 .1 .05 .5 .4;c lamp -.35 0 .06 .04 .4 .04;c lamp -.12 0 .06 .04 .4 .04;c lamp .12 0 .06 .04 .4 .04;c lamp .35 0 .06 .04 .4 .04"),
    a("stage", "stagedeck", "조립식 무대", "Stage platform", [2000., 1000., 600.], 0., "b oak 0 0 .93 1 1 .07;l steel 0 0 0 .96 .92 .93;b steel 0 0 .85 .98 .96 .08"),
    a("stage", "stagecurtain", "무대 막", "Stage curtain", [6000., 300., 5000.], 0., "b fabric-rose -.37 0 0 .26 .6 .97;b fabric-rose .37 0 0 .26 .6 .97;b fabric-rose 0 -.1 .84 1 .7 .16"),
    a("stage", "projector", "영사기", "Projector", [450., 400., 180.], 2300., "b white 0 0 .3 1 1 .7;c dark -.2 -.5 .45 .24 .1 .4;b steel 0 0 0 .3 .3 .3"),
    a("stage", "showcase", "전시 진열장", "Museum showcase", [1200., 700., 2100.], 0., "b blackwood 0 0 0 1 1 .38;b glass 0 0 .38 1 1 .57;b blackwood 0 0 .95 1 1 .05;b lamp 0 0 .94 .8 .7 .01;c terracotta 0 0 .38 .28 .4 .25"),
    a("stage", "plinth", "전시 받침대", "Exhibition plinth", [500., 500., 1100.], 0., "b white 0 0 0 1 1 1"),
    a("stage", "sculpture", "추상 조각", "Abstract sculpture", [900., 700., 2200.], 0., "b granite 0 0 0 1 1 .15;b corten 0 0 .15 .3 .3 .5;s corten 0 0 .5 .9 .8 .35;c corten .1 0 .8 .3 .3 .2"),
    a("stage", "panelwall", "전시 가벽", "Exhibition panel", [3000., 800., 2700.], 0., "b white 0 0 0 1 .2 1;b white -.4 0 0 .06 1 .04;b white .4 0 0 .06 1 .04;b oak 0 -.11 .4 .4 .03 .36;b pipe-blue 0 -.13 .42 .36 .02 .32"),
    a("stage", "reelscreen", "극장 화면", "Cinema screen", [9000., 300., 4200.], 800., "b blackmetal 0 .2 0 1 .4 1;b white 0 -.05 .03 .97 .1 .94"),
    a("factory", "palletrack", "파렛트 선반", "Pallet racking", [2800., 1100., 5000.], 0., "l pipe-blue 0 0 0 1 1 1;b plastic-orange 0 -.46 .3 1 .05 .025;b plastic-orange 0 .46 .3 1 .05 .025;b plastic-orange 0 -.46 .64 1 .05 .025;b plastic-orange 0 .46 .64 1 .05 .025;b pine -.24 0 .325 .4 .95 .03;b pine .24 0 .325 .4 .95 .03;b rattan -.24 0 .355 .38 .85 .2;b rattan .24 0 .355 .38 .85 .16;b pine -.24 0 .665 .4 .95 .03;b rattan -.24 0 .695 .38 .85 .22;b pine .24 0 0 .4 .95 .03;b rattan .24 0 .03 .38 .85 .2"),
    a("factory", "forklift", "지게차", "Forklift", [1200., 3300., 2150.], 0., "b plastic-yellow 0 .15 .12 .9 .5 .36;b dark 0 .3 .48 .6 .16 .25;l blackmetal 0 .1 .45 .85 .4 .5;b blackmetal 0 .1 .95 .9 .45 .05;b greymetal -.25 -.18 .05 .08 .05 .93;b greymetal .25 -.18 .05 .08 .05 .93;b greymetal -.22 -.35 .04 .12 .3 .03;b greymetal .22 -.35 .04 .12 .3 .03;c dark -.4 -.08 0 .18 .16 .24;c dark .4 -.08 0 .18 .16 .24;c dark -.4 .32 0 .18 .14 .2;c dark .4 .32 0 .18 .14 .2"),
    a("factory", "conveyor", "컨베이어", "Conveyor", [4000., 800., 850.], 0., "b dark 0 0 .9 1 .8 .06;b greymetal 0 -.45 .84 1 .08 .16;b greymetal 0 .45 .84 1 .08 .16;l greymetal 0 0 0 .9 .9 .84;b greymetal 0 0 .3 .06 .9 .03;b rattan -.25 0 .96 .12 .5 .2;b rattan .15 0 .96 .12 .5 .2"),
    a("factory", "robotarm", "산업용 로봇", "Industrial robot", [1100., 1600., 2100.], 0., "c blackmetal 0 .2 0 .8 .55 .08;c plastic-orange 0 .2 .08 .5 .34 .25;b plastic-orange 0 .2 .3 .22 .18 .45;s plastic-orange 0 .2 .68 .3 .22 .16;b plastic-orange 0 -.12 .72 .18 .55 .1;c blackmetal 0 -.4 .5 .1 .08 .26;b blackmetal 0 -.4 .44 .24 .1 .06"),
    a("factory", "lathe", "선반 기계", "Lathe", [2600., 1100., 1500.], 0., "b greymetal 0 0 0 1 .8 .45;b whitemetal -.32 .05 .45 .34 .8 .45;c chrome -.1 0 .55 .1 .3 .2;b greymetal .1 0 .45 .5 .4 .1;b whitemetal .4 0 .45 .14 .4 .3;b screen -.32 -.36 .65 .16 .02 .15"),
    a("factory", "millingmachine", "공작 기계", "Machining centre", [3200., 2400., 2700.], 0., "b whitemetal 0 0 0 1 1 .85;b dark -.1 -.5 .3 .4 .02 .45;b glass -.1 -.51 .35 .34 .02 .35;b greymetal .38 -.5 .3 .16 .06 .4;b screen .38 -.54 .5 .13 .01 .15;b greymetal -.1 .1 .85 .4 .5 .15"),
    a("factory", "workbench2", "작업대", "Workbench", [2000., 800., 1500.], 0., "b oak 0 0 .54 1 1 .05;l greymetal 0 0 0 .96 .9 .54;b greymetal 0 0 .15 .92 .8 .02;b greymetal 0 .47 .59 1 .04 .41;b plastic-red -.3 .43 .7 .1 .04 .2;b plastic-blue 0 .43 .7 .2 .06 .12;b greymetal .35 -.2 .59 .14 .3 .12"),
    a("factory", "pallettruck", "핸드 파렛트 트럭", "Pallet truck", [550., 1550., 1200.], 0., "b plastic-red -.3 -.15 .05 .3 .7 .06;b plastic-red .3 -.15 .05 .3 .7 .06;b plastic-red 0 .28 .05 .9 .15 .3;c blackmetal 0 .36 .3 .08 .03 .65;b blackmetal 0 .36 .93 .7 .06 .07;c dark 0 .36 0 .3 .1 .15"),
    a("factory", "pallet", "파렛트와 화물", "Loaded pallet", [1200., 1000., 1300.], 0., "b pine 0 0 .08 1 1 .03;b pine 0 0 0 1 .12 .08;b pine 0 .42 0 1 .12 .08;b pine 0 -.42 0 1 .12 .08;b rattan -.25 0 .11 .46 .94 .44;b rattan .25 0 .11 .46 .94 .44;b rattan -.25 0 .56 .46 .94 .43;b rattan .25 0 .56 .46 .94 .43"),
    a("factory", "overheadcrane", "천장 크레인", "Overhead crane", [8000., 1600., 1500.], 4500., "b plastic-yellow 0 -.3 .55 1 .2 .35;b plastic-yellow 0 .3 .55 1 .2 .35;b greymetal -.49 0 .5 .03 1 .2;b greymetal .49 0 .5 .03 1 .2;b greymetal .1 0 .9 .14 .8 .1;c steel .1 0 .15 .006 .03 .75;b plastic-yellow .1 0 .05 .04 .15 .14"),
    a("factory", "silo", "사일로", "Silo", [3000., 3000., 8000.], 0., "l greymetal 0 0 0 .7 .7 .3;c whitemetal 0 0 .25 .5 .5 .05;c whitemetal 0 0 .3 1 1 .64;s whitemetal 0 0 .88 1 1 .12"),
    a("factory", "compressor", "공기 압축기", "Air compressor", [1700., 700., 1300.], 0., "c pipe-blue 0 0 .1 .9 .7 .45;b pipe-blue 0 0 .5 .6 .7 .1;b greymetal -.15 0 .6 .3 .5 .35;c dark .2 0 .6 .25 .4 .3;l greymetal 0 0 0 .8 .8 .15"),
    a("factory", "drumbarrel", "드럼통", "Steel drum", [600., 600., 900.], 0., "c pipe-blue 0 0 0 .96 .96 1;c pipe-blue 0 0 .32 1 1 .03;c pipe-blue 0 0 .65 1 1 .03"),
    a("factory", "toolcabinet", "공구함", "Tool cabinet", [800., 500., 1000.], 0., "b plastic-red 0 .02 .1 1 .96 .87;b greymetal 0 -.48 .7 .94 .04 .2;b greymetal 0 -.48 .45 .94 .04 .22;b greymetal 0 -.48 .15 .94 .04 .27;b dark 0 0 .97 1 1 .03;l dark 0 0 0 .8 .8 .1"),
    a("factory", "dock", "하역 도크", "Dock leveller", [2200., 2500., 600.], 0., "b greymetal 0 .1 .9 1 .8 .1;b greymetal 0 .1 0 .9 .7 .1;b plastic-yellow -.48 .1 .85 .04 .8 .16;b plastic-yellow .48 .1 .85 .04 .8 .16;b dark -.4 -.45 .3 .15 .1 .5;b dark .4 -.45 .3 .15 .1 .5"),
    a("traffic", "turnstile", "개찰구", "Ticket gate", [900., 1600., 1050.], 0., "b steel -.4 0 0 .2 1 .95;b steel .4 0 0 .2 1 .95;b dark -.4 0 .95 .2 1 .05;b dark .4 0 .95 .2 1 .05;b glass -.15 0 .35 .28 .02 .55;b glass .15 0 .35 .28 .02 .55;b plastic-green .4 -.42 1 .14 .08 .01"),
    a("traffic", "ticketmachine", "승차권 발매기", "Ticket machine", [900., 700., 1900.], 0., "b greymetal 0 .02 0 1 .96 1;b pipe-blue 0 -.48 .85 .9 .03 .12;b screen 0 -.48 .55 .55 .03 .2;b dark .32 -.48 .5 .16 .03 .2;b steel 0 -.48 .3 .4 .03 .1"),
    a("traffic", "stationbench", "대합실 의자", "Waiting seats", [2400., 650., 850.], 0., "b greymetal 0 .05 .42 1 .1 .05;b steel -.375 -.05 .47 .22 .75 .04;b steel -.125 -.05 .47 .22 .75 .04;b steel .125 -.05 .47 .22 .75 .04;b steel .375 -.05 .47 .22 .75 .04;b steel -.375 .38 .5 .22 .06 .5;b steel -.125 .38 .5 .22 .06 .5;b steel .125 .38 .5 .22 .06 .5;b steel .375 .38 .5 .22 .06 .5;b greymetal -.4 0 0 .04 .9 .42;b greymetal .4 0 0 .04 .9 .42"),
    a("traffic", "departures", "출발 안내판", "Departure board", [3600., 250., 1200.], 2700., "b blackmetal 0 0 0 1 1 1;b screen 0 -.5 .06 .96 .03 .7;b lamp 0 -.5 .8 .96 .03 .12;b plastic-orange 0 -.52 .6 .9 .01 .04;b plastic-orange 0 -.52 .4 .9 .01 .04;b plastic-orange 0 -.52 .2 .9 .01 .04"),
    a("traffic", "platformdoor", "승강장 안전문", "Platform screen door", [3600., 250., 2500.], 0., "b steel 0 0 .86 1 1 .14;b glass -.36 0 .02 .26 .2 .84;b glass .36 0 .02 .26 .2 .84;b glass -.11 .1 .02 .21 .15 .84;b glass .11 .1 .02 .21 .15 .84;b steel -.49 0 0 .02 .8 .86;b steel .49 0 0 .02 .8 .86;b steel -.23 0 0 .015 .8 .86;b steel .23 0 0 .015 .8 .86"),
    a("traffic", "baggagebelt", "수하물 수취대", "Baggage carousel", [6000., 2600., 650.], 0., "b steel 0 0 0 1 1 .6;b dark 0 0 .6 .98 .96 .05;b steel 0 0 .6 .7 .45 .2;b fabric-navy -.42 .1 .65 .08 .2 .33;b plastic-red .42 -.2 .65 .08 .22 .3"),
    a("traffic", "xraybelt", "수하물 검색대", "Baggage scanner", [2600., 900., 1400.], 0., "b greymetal 0 0 .15 .4 1 .85;b dark 0 0 .46 1 .7 .05;b greymetal 0 0 .1 .96 .8 .36;b dark -.205 0 .52 .01 .7 .3;b dark .205 0 .52 .01 .7 .3"),
    a("traffic", "parkingbarrier", "주차 차단기", "Parking barrier", [3600., 400., 1100.], 0., "b plastic-yellow -.45 0 0 .09 1 .95;b white .05 0 .8 .9 .15 .08;b plastic-red -.1 -.01 .795 .1 .17 .09;b plastic-red .15 -.01 .795 .1 .17 .09;b plastic-red .4 -.01 .795 .1 .17 .09"),
    a("traffic", "wheelstop", "차량 멈춤턱", "Wheel stop", [1800., 150., 120.], 0., "b dark 0 0 0 1 1 1;b plastic-yellow -.3 0 .02 .15 1.02 1;b plastic-yellow 0 0 .02 .15 1.02 1;b plastic-yellow .3 0 .02 .15 1.02 1"),
    a("traffic", "bicyclerack", "자전거 거치대", "Bicycle rack", [2500., 600., 850.], 0., "b steel 0 0 0 1 .15 .05;b steel -.4 0 0 .02 .9 1;b steel -.2 0 0 .02 .9 1;b steel 0 0 0 .02 .9 1;b steel .2 0 0 .02 .9 1;b steel .4 0 0 .02 .9 1"),
    a("traffic", "trafficlight", "보행 신호등", "Traffic light", [500., 400., 3400.], 0., "c greymetal 0 0 0 .5 .6 .04;c greymetal 0 0 .04 .22 .28 .96;b blackmetal 0 -.3 .72 .7 .4 .24;c plastic-red 0 -.5 .85 .4 .06 .08;c plastic-green 0 -.5 .75 .4 .06 .08"),
    a("traffic", "mirrorpost", "도로 반사경", "Traffic mirror", [900., 300., 3000.], 0., "c plastic-orange 0 0 0 .1 .3 .85;c plastic-orange 0 0 .7 1 .3 .3;c chrome 0 -.12 .72 .9 .2 .26"),
    a("traffic", "truck", "화물차", "Lorry", [2500., 8500., 3400.], 0., "b white 0 -.38 .16 .92 .22 .6;b glass 0 -.485 .42 .84 .02 .24;b whitemetal 0 .12 .28 1 .74 .72;b dark 0 .1 .14 .7 .9 .1;c dark -.4 -.34 0 .14 .12 .28;c dark .4 -.34 0 .14 .12 .28;c dark -.4 .3 0 .14 .12 .28;c dark .4 .3 0 .14 .12 .28"),
    a("traffic", "bus", "버스", "Bus", [2500., 11000., 3200.], 0., "b plastic-green 0 0 .1 1 1 .4;b glass 0 0 .5 .99 .99 .32;b white 0 0 .82 1 1 .18;c dark -.42 -.3 0 .14 .09 .3;c dark .42 -.3 0 .14 .09 .3;c dark -.42 .28 0 .14 .09 .3;c dark .42 .28 0 .14 .09 .3"),
    a("traffic", "ambulance", "구급차", "Ambulance", [2100., 5500., 2600.], 0., "b white 0 .12 .15 1 .76 .8;b white 0 -.38 .15 .96 .24 .35;b glass 0 -.29 .5 .9 .1 .3;b plastic-red 0 .12 .4 1.01 .765 .08;b pipe-blue 0 -.1 .95 .7 .08 .05;c dark -.42 -.32 0 .16 .13 .28;c dark .42 -.32 0 .16 .13 .28;c dark -.42 .3 0 .16 .13 .28;c dark .42 .3 0 .16 .13 .28"),
    a("laundry", "coinwasher", "업소용 세탁기", "Commercial washer", [800., 900., 1300.], 0., "b steel 0 .03 0 1 .94 1;c dark 0 -.44 .3 .66 .12 .4;c glass 0 -.47 .34 .5 .1 .32;b screen 0 -.46 .85 .6 .02 .1"),
    a("laundry", "stackdryer", "2단 건조기", "Stacked dryer", [800., 1100., 2000.], 0., "b white 0 .03 0 1 .94 .49;b white 0 .03 .51 1 .94 .49;c glass 0 -.45 .12 .6 .1 .24;c glass 0 -.45 .62 .6 .1 .24;b screen 0 -.45 .42 .6 .02 .04;b screen 0 -.45 .92 .6 .02 .04"),
    a("laundry", "ironingboard", "다림질대", "Ironing board", [400., 1300., 900.], 0., "b fabric-grey 0 0 .95 1 1 .05;b steel 0 -.25 0 .8 .04 .03;b steel 0 .25 0 .8 .04 .03;b steel 0 -.1 .03 .06 .06 .92;b steel 0 .1 .03 .06 .06 .92"),
    a("laundry", "foldtable", "빨래 접는 탁자", "Folding table for linen", [1800., 800., 900.], 0., "b white 0 0 .95 1 1 .05;l steel 0 0 0 .96 .9 .95;b steel 0 0 .3 .9 .8 .03;b fabric-white -.25 0 1 .25 .5 .15;b fabric-navy .1 0 1 .25 .5 .1"),
    a("laundry", "mopcart", "청소 카트", "Mop bucket", [450., 800., 950.], 0., "b plastic-yellow 0 -.1 .1 .9 .6 .4;b plastic-yellow 0 .25 .4 .8 .2 .25;c oak 0 .1 .4 .06 .04 .6;b dark 0 0 0 .8 .7 .1"),
    a("laundry", "laundrytrolley", "세탁물 카트", "Laundry trolley", [900., 600., 850.], 0., "b fabric-navy 0 0 .15 1 1 .75;b fabric-white 0 0 .88 .9 .85 .12;b steel 0 0 .1 1 1 .05;c dark -.4 -.38 0 .08 .12 .1;c dark .4 -.38 0 .08 .12 .1;c dark -.4 .38 0 .08 .12 .1;c dark .4 .38 0 .08 .12 .1"),
    a("laundry", "slopsink", "청소용 싱크", "Slop sink", [600., 550., 950.], 0., "b ceramic 0 0 .2 1 1 .4;b ceramic 0 .44 .6 1 .12 .15;b ceramic 0 .1 0 .4 .5 .2;c chrome 0 .35 .75 .06 .06 .2;b chrome 0 .15 .93 .06 .45 .04"),
    a("laundry", "binset", "분리 수거함", "Recycling bins", [1500., 450., 1000.], 0., "b plastic-blue -.375 0 0 .23 1 .9;b plastic-green -.125 0 0 .23 1 .9;b plastic-yellow .125 0 0 .23 1 .9;b plastic-grey .375 0 0 .23 1 .9;b greymetal 0 0 .9 1 1 .1"),
    a("laundry", "dumpster", "대형 쓰레기 수거함", "Waste container", [1400., 1100., 1300.], 0., "b plastic-green 0 0 .12 .94 .94 .74;b plastic-green 0 0 .86 1 1 .1;c dark -.38 -.35 0 .1 .14 .12;c dark .38 -.35 0 .1 .14 .12;c dark -.38 .35 0 .1 .14 .12;c dark .38 .35 0 .1 .14 .12"),
    a("laundry", "floorscrubber", "바닥 청소기", "Floor scrubber", [650., 1200., 1100.], 0., "b plastic-orange 0 0 .1 .8 .75 .6;b dark 0 -.35 0 1 .3 .16;b dark 0 .42 .8 .8 .08 .06;b greymetal 0 .36 .5 .1 .08 .32;c dark -.38 .15 0 .1 .22 .22;c dark .38 .15 0 .1 .22 .22"),
    a("barrierfree", "grabrail", "안전 손잡이", "Grab rail", [800., 100., 60.], 750., "b chrome 0 -.3 .3 1 .4 .5;c chrome -.47 .2 0 .08 .6 1;c chrome .47 .2 0 .08 .6 1"),
    a("barrierfree", "foldrail", "접이식 손잡이", "Fold-down rail", [120., 800., 250.], 700., "b white 0 .47 0 1 .06 1;b white 0 0 .75 .35 1 .16;b white 0 0 .3 .35 .9 .14;b white 0 -.46 .3 .35 .06 .6"),
    a("barrierfree", "accessbasin", "휠체어용 세면대", "Accessible wash basin", [650., 550., 200.], 700., "b ceramic 0 0 .3 1 1 .5;b ceramic 0 0 0 .6 .7 .3;b water 0 -.1 .801 .7 .6 .01;c chrome 0 .35 .8 .08 .1 .2"),
    a("barrierfree", "changingplace", "성인 기저귀 교환대", "Adult changing bench", [1800., 750., 900.], 0., "b fabric-green 0 0 .8 1 1 .12;b white 0 0 .72 1 1 .08;b white 0 .3 0 .5 .3 .72;b chrome 0 -.48 .92 .6 .03 .08"),
    a("barrierfree", "babychange", "기저귀 교환대", "Baby changing table", [860., 550., 500.], 850., "b plastic-white 0 .4 0 1 .2 1;b plastic-white 0 -.05 .1 .94 .8 .14;b fabric-grey 0 -.05 .24 .8 .6 .06"),
    a("barrierfree", "platformlift", "휠체어 리프트", "Platform lift", [1400., 1500., 2100.], 0., "b greymetal 0 0 0 1 1 .05;b glass -.48 0 .05 .02 1 .5;b glass .48 0 .05 .02 1 .5;b whitemetal 0 .46 .05 1 .08 .95;b plastic-yellow 0 -.46 .05 .9 .02 .5"),
    a("barrierfree", "stairlift", "계단 승강기", "Stair lift", [650., 700., 1050.], 0., "b greymetal 0 .4 0 .5 .2 .4;b leather-brown 0 -.05 .42 .8 .7 .08;b leather-brown 0 .32 .5 .8 .1 .5;b leather-brown -.45 -.05 .62 .08 .6 .05;b leather-brown .45 -.05 .62 .08 .6 .05;b greymetal 0 -.35 .08 .6 .3 .03"),
    a("barrierfree", "tactile", "점자 블록", "Tactile paving", [1200., 300., 12.], 0., "b plastic-yellow 0 0 0 1 1 .5;b plastic-yellow 0 -.35 .5 1 .1 .5;b plastic-yellow 0 -.12 .5 1 .1 .5;b plastic-yellow 0 .12 .5 1 .1 .5;b plastic-yellow 0 .35 .5 1 .1 .5"),
    a("barrierfree", "exitsign", "피난구 유도등", "Exit sign", [600., 60., 220.], 2200., "b plastic-green 0 0 0 1 1 1;b lamp -.2 -.5 .2 .3 .04 .6;b white .2 -.5 .4 .3 .04 .2"),
    a("barrierfree", "wayfinding", "안내 기둥", "Wayfinding pillar", [700., 250., 2200.], 0., "b blackmetal 0 0 0 1 1 .04;b whitemetal 0 0 .04 .9 .7 .96;b pipe-blue 0 -.36 .75 .9 .02 .22;b screen 0 -.36 .3 .7 .02 .38"),
    a("barrierfree", "floorplan", "층별 안내판", "Floor directory", [1200., 80., 1600.], 700., "b blackmetal 0 0 0 1 1 1;b paper 0 -.5 .05 .92 .04 .7;b pipe-blue 0 -.5 .8 .92 .04 .16"),
    a("barrierfree", "roomsign", "실명판", "Room sign", [300., 20., 150.], 1500., "b whitemetal 0 0 0 1 1 1;b pipe-blue -.4 -.5 0 .2 .1 1"),
    a("barrierfree", "defibrillator", "자동 심장 충격기", "Defibrillator cabinet", [400., 220., 450.], 1000., "b white 0 0 0 1 1 1;b glass 0 -.5 .08 .84 .03 .65;b plastic-green 0 -.5 .78 .9 .03 .18;b plastic-red 0 -.4 .15 .5 .1 .4"),
    a("barrierfree", "escape", "피난 미끄럼대", "Escape chute box", [900., 600., 1100.], 0., "b plastic-red 0 0 0 1 1 .92;b plastic-red 0 0 .92 1.02 1.02 .08;b white 0 -.5 .4 .6 .02 .25"),
];

pub fn find(id: &str) -> Option<&'static Asset> {
    static BY_ID: std::sync::OnceLock<std::collections::HashMap<&'static str, &'static Asset>> = std::sync::OnceLock::new();
    BY_ID.get_or_init(|| all().map(|a| (a.id, a)).collect()).get(id).copied()
}

/// The pieces made here and the packed ones.
pub fn all() -> impl Iterator<Item = &'static Asset> {
    ASSETS.iter().chain(crate::library::pieces()).chain(crate::furnish::pieces())
}

/// The piece standing on z = 0 around the origin.
pub fn mesh(asset: &Asset, size: [f64; 3]) -> Mesh {
    if asset.recipe.is_empty() {
        return crate::library::mesh(asset, size);
    }
    if asset.rich {
        return crate::furnish::mesh(asset.recipe, size);
    }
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
        let (mut ids, mut wrong) = (std::collections::HashSet::new(), vec![]);
        for a in all() {
            assert!(GROUPS.iter().any(|g| g.0 == a.group), "{}", a.id);
            assert!(ids.insert(a.id), "{}", a.id);
            let m = mesh(a, a.size);
            let (lo, hi) = m.bounds().unwrap();
            assert!(m.count() > 0 && (!a.tags.is_empty() || m.volume() > 0.), "{}", a.id);
            for k in m.tris.keys() { if !crate::export::MATERIALS.iter().any(|x| x.0 == *k) { wrong.push(format!("{k} of {}", a.id)); } }
            // Handles and taps may stand out a little.
            for k in 0..3 {
                let (over, low) = if k == 2 { (hi[2] / a.size[2], lo[2]) } else { ((hi[k] - lo[k]) / a.size[k], 0.) };
                if over > 1.25 + 1. / a.size[k] || low < -4. { wrong.push(format!("{} axis {k}: {over:.2} {low:.0}", a.id)); }
            }
        }
        assert!(wrong.is_empty(), "{wrong:?}");
    }
}
