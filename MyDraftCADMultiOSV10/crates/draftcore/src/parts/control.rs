//! Control circuits, wiring plans of buildings, fire and safety.
use super::*;

fn control() -> Group {
    // Contacts stand upright: 0,0 to 0,24; the blade turns to the left and is worked from the left.
    let base = [("no", "a접점", "normally open", "L 0,0 0,7/L 0,7 -4.5,16/L 0,16.5 0,24", -2.4), ("nc", "b접점", "normally closed", "L 0,0 0,7/L 0,7 4.5,17/L 0,24 0,15.5 5,15.5", 2.4)];
    // The act is drawn left of x = 0 at the height of the blade's middle.
    let acts = [("contact", "보조 접점", "Contact", ""), ("push", "누름 버튼", "Push button", "L -13,14 -13,9/L -13,14 -12,14/L -13,9 -12,9/-L -13,11.5 0,11.5"), ("pull", "당김 버튼", "Pull button", "L -13,14 -13,9/L -13,14 -14.4,14/L -13,9 -14.4,9/-L -13,11.5 0,11.5"), ("turn", "회전 스위치", "Rotary switch", "L -13,14 -13,9/L -13,14 -14.4,14/L -13,9 -11.6,9/-L -13,11.5 0,11.5"), ("manual", "수동 스위치", "Manual switch", "L -13,14 -13,9/-L -13,11.5 0,11.5"), ("emergency", "비상 정지 버튼", "Emergency stop", "A -13,11.5 3 90 270/L -13,8.5 -13,14.5/-L -13,11.5 0,11.5"), ("key", "열쇠 스위치", "Key switch", "C -13,13 1.6/L -14,11.7 -13.6,8.5 -12.4,8.5 -12,11.7/-L -11.8,11.5 0,11.5"), ("foot", "발 스위치", "Foot switch", "L -15,9 -12,14 -9,12.5/-L -11.5,11.5 0,11.5"), ("lever", "레버 스위치", "Lever switch", "C -13,11.5 1.3/L -13,12.8 -15,17/-L -11.7,11.5 0,11.5"), ("limit", "리밋 스위치", "Limit switch", "G -7,9.5 -7,13.5 -3.4,11.5/-L -3.4,11.5 0,11.5"), ("roller", "롤러 리밋 스위치", "Roller limit switch", "C -12,11.5 2/-L -10,11.5 0,11.5"), ("thermal", "열동 과부하", "Thermal overload", "L -14,8 -14,10.5 -11,10.5 -11,12.5 -14,12.5 -14,15/-L -11,11.5 0,11.5"), ("temperature", "온도 스위치", "Temperature switch", "T -9,11.5 4 t°/-L -5,11.5 0,11.5"), ("pressure", "압력 스위치 접점", "Pressure contact", "R -14,8.5 -8,14.5/T -11,11.5 4 P/-L -8,11.5 0,11.5"), ("level", "액면 스위치", "Level switch contact", "C -11,11.5 3/-L -14,11.5 -8,11.5/-L -8,11.5 0,11.5"), ("flow", "유량 스위치", "Flow switch", "R -14,8.5 -8,14.5/T -11,11.5 4 F/-L -8,11.5 0,11.5"), ("ondelay", "켜짐 지연 접점", "On-delay contact", "L -10,12 0,12/L -10,11 0,11/A -8,11.5 3 110 250"), ("offdelay", "꺼짐 지연 접점", "Off-delay contact", "L -10,12 0,12/L -10,11 0,11/A -12,11.5 3 290 70"), ("proximity", "근접 센서", "Proximity sensor", "G -15,11.5 -11.5,15 -8,11.5 -11.5,8/L -13,11 -10,11/L -13,12 -10,12/-L -8,11.5 0,11.5"), ("photo", "광전 센서", "Photoelectric sensor", "R -15,8 -8,15/L -20,13.5 -15.4,13.5/F -15.4,13.5 -17.4,14.3 -17.4,12.7/L -20,10.5 -15.4,10.5/F -15.4,10.5 -17.4,11.3 -17.4,9.7/-L -8,11.5 0,11.5"), ("magnet", "자석 센서", "Magnetic sensor", "L -15,14 -10,14 -10,9 -15,9/L -15,12.6 -11.6,12.6 -11.6,10.4 -15,10.4/-L -10,11.5 0,11.5")];
    let contacts = acts.into_iter().flat_map(|a| base.map(|b| (a, b))).map(|(a, b)| item(format!("ct_{}_{}", a.0, b.0), format!("{} {}", a.1, b.1), format!("{}, {}", a.2, b.2), if a.3.is_empty() { b.3.to_string() } else { format!("{}/{}", b.3, a.3.replace(" 0,11.5", &format!(" {},11.5", b.4)).replace(" 0,12", &format!(" {},12", b.4)).replace(" 0,11/", &format!(" {},11/", b.4))) }));
    let coils = [("", "릴레이 코일", "Relay coil", ""), ("on", "켜짐 지연 코일", "On-delay coil", "/R -9,6 -5,14/L -9,6 -5,14/L -9,14 -5,6"), ("off", "꺼짐 지연 코일", "Off-delay coil", "/F -9,6 -5,6 -5,14 -9,14"), ("latch", "자기 유지 코일", "Latching coil", "/L -2,12 2,12 2,10"), ("ac", "교류 코일", "AC coil", "/S -3,10 -1.5,12 0,10 1.5,8 3,10"), ("polar", "유극 릴레이 코일", "Polarised coil", "/T 0,10 4 P"), ("thermal", "열동 계전기 소자", "Thermal relay element", "/L -5,10 -2,10 -2,12 2,12 2,8 -2,8 -2,10"), ("over", "과전류 계전기", "Overcurrent relay", "/T 0,10 3.4 I>"), ("undervolt", "부족 전압 계전기", "Undervoltage relay", "/T 0,10 3.4 U<"), ("overvolt", "과전압 계전기", "Overvoltage relay", "/T 0,10 3.4 U>"), ("earth", "지락 계전기", "Earth fault relay", "/T 0,10 3 I⏚"), ("sol", "솔레노이드 밸브 코일", "Solenoid valve coil", "/L 5,10 9,10/G 9,7 9,13 14,7 14,13"), ("brake", "전자 브레이크", "Electromagnetic brake", "/-L 5,10 9,10/A 13,10 4 110 250/C 14.4,10 3"), ("clutch", "전자 클러치", "Electromagnetic clutch", "/-L 5,10 9,10/L 9,6 9,14/L 11,6 11,14/L 11,10 15,10")].map(|c| item(format!("ct_coil{}{}", if c.0.is_empty() { "" } else { "_" }, c.0), c.1, c.2, format!("L 0,0 0,6/R -5,6 5,14/L 0,14 0,20{}", c.3)));
    let poles = |one: &str, n: usize| -> String { (0..n).map(|i| format!("@ {},0/{one}/", 10 * i)).collect::<String>() + "@" };
    let gear = [("breaker", "배선용 차단기", "Circuit breaker", "L 0,0 0,7/L 0,7 -4.5,16/L 0,16.5 0,24/L -1.3,15.2 1.3,17.8/L -1.3,17.8 1.3,15.2"), ("disconnector", "단로기", "Disconnector", "L 0,0 0,7/L 0,7 -4.5,16/L 0,16.5 0,24/L -2,16.5 2,16.5"), ("loadswitch", "부하 개폐기", "Load break switch", "L 0,0 0,7/L 0,7 -4.5,16/L 0,18 0,24/L -2,18 2,18/C 0,17 1"), ("contactor", "전자 접촉기", "Contactor", "L 0,0 0,7/L 0,7 -4.5,16/L 0,16.5 0,24/A 0,15 1.5 90 270"), ("fusepole", "퓨즈 (세로)", "Fuse, upright", "L 0,0 0,24/R -2,7 2,17"), ("fuseswitch", "퓨즈 붙이 개폐기", "Fused switch", "L 0,0 0,5/L 0,5 -5,17/R -4.4,8 -0.6,14/L 0,16.5 0,24/L -2,16.5 2,16.5"), ("overload", "과부하 계전기 주회로", "Overload relay, main circuit", "L 0,0 0,8 -3,8 -3,16 0,16 0,24"), ("terminal", "단자대", "Terminal", "L 0,0 0,10.6/C 0,12 1.4/L 0,13.4 0,24")].into_iter().flat_map(|g| [1usize, 2, 3].map(|n| (g, n))).map(|(g, n)| { let bar = if n > 1 && !["fusepole", "terminal"].contains(&g.0) { format!("/-L -2.4,11.5 {},11.5", 10 * (n - 1)) } else { String::new() }; item(format!("ct_{}{n}", g.0), format!("{} {n}극", g.1), format!("{}, {n} pole{}", g.2, if n > 1 { "s" } else { "" }), poles(g.3, n) + &bar) });
    let leakage = [2usize, 3].map(|n| item(format!("ct_rcd{n}"), format!("누전 차단기 {n}극"), format!("Residual current breaker, {n} poles"), poles("L 0,-6 0,7/L 0,7 -4.5,16/L 0,16.5 0,24/L -1.3,15.2 1.3,17.8/L -1.3,17.8 1.3,15.2", n) + &format!("/-L -2.4,11.5 {w},11.5/E {},2 {},2/L {},2 {},2 {},11.5", 5 * (n - 1), 5 * (n - 1) + 4, 10 * (n - 1) + 4, 10 * n, 10 * n, w = 10 * n)));
    let motors = [("m1", "단상 전동기", "Single-phase motor", 2, "M", "1~"), ("m3", "3상 유도 전동기", "Three-phase motor", 3, "M", "3~"), ("ms", "동기 전동기", "Synchronous motor", 3, "MS", "3~"), ("mdc", "직류 전동기", "DC motor", 2, "M", "="), ("servo", "서보 전동기", "Servo motor symbol", 3, "SM", "3~"), ("step", "스테핑 전동기", "Stepping motor symbol", 4, "M", "⎍"), ("g3", "3상 발전기", "Three-phase generator", 3, "G", "3~"), ("gdc", "직류 발전기", "DC generator", 2, "G", "=")].map(|(id, ko, en, n, a, b)| { let w: String = (0..n).map(|i| { let x = r3(5.0 * (i as f64 - (n as f64 - 1.0) / 2.0)); format!("/L {x},{} {x},16", r3((81.0 - x * x).sqrt())) }).collect(); let b = if b == "⎍" { "L -3,-5 -3,-3 -1,-3 -1,-5 1,-5 1,-3 3,-3 3,-5".to_string() } else { format!("T 0,-4 3.4 {b}") }; item(format!("ct_motor_{id}"), ko, en, format!("C 0,0 9{w}/T 0,2 5 {a}/{b}")) });
    let lamps = [("rd", "적색", "red"), ("ye", "황색", "yellow"), ("gn", "녹색", "green"), ("bu", "청색", "blue"), ("wh", "백색", "white")].map(|(c, ko, en)| item(format!("ct_lamp_{c}"), format!("표시등 {ko}"), format!("Pilot lamp, {en}"), format!("C 0,0 4/L -2.828,-2.828 2.828,2.828/L -2.828,2.828 2.828,-2.828/L 0,4 0,10/L 0,-4 0,-10/T 8,0 3.4 {}", c.to_uppercase())));
    let power = [("inverter", "인버터", "Inverter", "=", "~"), ("rectifier", "정류기", "Rectifier", "~", "="), ("vfd", "주파수 변환기", "Frequency converter", "~", "~"), ("chopper", "직류 변환기", "DC converter", "=", "=")].map(|(id, ko, en, a, b)| item(format!("ct_{id}"), ko, en, format!("R -8,-8 8,8/L -8,-8 8,8/T -3.6,4 5 {a}/T 3.6,-4 5 {b}/L 0,8 0,14/L 0,-8 0,-14")));
    let other = list(&[
        ("ct_changeover", "c접점", "Changeover contact", "L 0,0 0,7/L 0,7 -4.5,16/L -5,24 -5,16.5/L 5,24 5,16.5 -0.4,16.5"),
        ("ct_select2", "선택 스위치 2단", "Selector switch, 2 positions", "L 0,0 0,7/C 0,8 1/L -0.6,8.8 -5,16/C -5,17 1/C 5,17 1/L -5,18 -5,24/L 5,18 5,24"),
        ("ct_select3", "선택 스위치 3단", "Selector switch, 3 positions", "L 0,0 0,7/C 0,8 1/L 0,9 0,17/C -8,17 1/C 0,18 1/C 8,17 1/L -8,18 -8,24/L 0,19 0,24/L 8,18 8,24"),
        ("ct_ssr", "무접점 릴레이", "Solid state relay", "R -9,-9 9,9/L -5,9 -5,15/L -5,-9 -5,-15/L 5,9 5,15/L 5,-9 5,-15/L -9,0 9,0/T 0,4.5 4 SSR/G 2,-6 8,-6 5,-2/L 2,-2 8,-2"),
        ("ct_plcin", "PLC 입력", "PLC input", "R 0,-4 20,4/T 10,0 4 X000/L -8,0 0,0/C -9,0 1"),
        ("ct_plcout", "PLC 출력", "PLC output", "R 0,-4 20,4/T 10,0 4 Y000/L 20,0 28,0/C 29,0 1"),
        ("ct_buzzer", "경보 부저", "Alarm buzzer", "A 0,0 6 180 0/L -6,0 6,0/L -3,0 -3,6/L 3,0 3,6"),
        ("ct_horn", "경적", "Horn", "R -3,-3 2,3/L 2,3 8,6 8,-6 2,-3/L -3,1.5 -9,1.5/L -3,-1.5 -9,-1.5"),
        ("ct_counter", "적산계", "Hour counter", "R -8,-5 8,5/T 0,0 4 h/L 0,5 0,11/L 0,-5 0,-11"),
        ("ct_socket3", "3상 콘센트", "Three-phase socket", "A 0,0 7 180 0/L -7,0 7,0/L -4,0 -4,7/L 0,0 0,7/L 4,0 4,7/T 0,-3 3 3P"),
        ("ct_plcrack", "PLC 유닛", "PLC unit", "R 0,0 60,30/L 15,0 15,30/L 30,0 30,30/L 45,0 45,30/T 7.5,26 3 PWR/T 22.5,26 3 CPU/T 37.5,26 3 IN/T 52.5,26 3 OUT"),
    ]);
    Group { id: "control", field: "electric", ko: "제어 회로 기호", en: "Control circuit symbols", sets: vec![set("접점과 스위치", "Contacts and switches", contacts), set("코일과 계전기", "Coils and relays", coils), set("차단기와 접촉기", "Breakers and contactors", gear.chain(leakage)), set("전동기", "Motors", motors), set("표시등과 변환기", "Lamps and converters", lamps.into_iter().chain(power)), set("그 밖의 기호", "Other symbols", other)] }
}

/// The same mark with different letters beside it.
fn lettered(id: &str, ko: &str, en: &str, mark: &str, at: (f64, f64, f64), l: &[(&str, &str, &str)]) -> Vec<Item> {
    l.iter().enumerate().map(|(i, (t, k, e))| item(format!("{id}_{i}"), if k.is_empty() { ko.to_string() } else { format!("{ko}, {k}") }, if e.is_empty() { en.to_string() } else { format!("{en}, {e}") }, if t.is_empty() { mark.to_string() } else { format!("{mark}/T {},{} {} {t}", at.0 + if t.chars().count() > 1 { t.chars().count() as f64 * at.2 * 0.28 } else { 0.0 }, at.1, at.2) })).collect()
}
const DISC: &str = "D 0,0 2.5";
fn wiring() -> Group {
    let outlet = "C 0,0 4/L -4,0 -7,0/L -7,-4 -7,4/L -1.4,4.6 -1.4,-4.6/L 1.4,4.6 1.4,-4.6";
    let outlets = lettered("wire_outlet", "콘센트", "Socket outlet", outlet, (7.0, -4.0, 3.5), &[("", "1구", "single"), ("2", "2구", "double"), ("3", "3구", "triple"), ("4", "4구", "four-way"), ("E", "접지극", "earth pin"), ("2E", "2구 접지극", "double, earth pins"), ("ET", "접지 단자", "earth terminal"), ("WP", "방수형", "weatherproof"), ("EX", "방폭형", "explosion-proof"), ("LK", "빠짐 방지형", "locking"), ("T", "걸림형", "twist-lock"), ("EL", "누전 차단기 붙이", "with residual current breaker"), ("3P", "3극", "three-pole"), ("20A", "20 A", "20 A"), ("30A", "30 A", "30 A"), ("250V", "250 V", "250 V"), ("H", "의료용", "medical"), ("TM", "타이머 붙이", "with timer")]);
    let switches = lettered("wire_switch", "점멸기", "Light switch", DISC, (4.6, -2.6, 3.5), &[("", "단극", "single pole"), ("2P", "2극", "two-pole"), ("3", "3로", "three-way"), ("4", "4로", "four-way"), ("P", "풀 스위치", "pull cord"), ("R", "리모컨", "remote control"), ("WP", "방수형", "weatherproof"), ("EX", "방폭형", "explosion-proof"), ("L", "표시등 붙이", "with pilot lamp"), ("H", "위치 표시등", "with locator lamp"), ("D", "지연 스위치", "delayed"), ("T", "타이머", "timer"), ("A", "자동 점멸기", "photo switch"), ("S", "인체 감지", "motion sensing"), ("15A", "15 A", "15 A"), ("DM", "조광기", "dimmer")]);
    let lights = lettered("wire_light", "전등", "Light", "C 0,0 5", (0.0, 0.0, 3.2), &[("", "백열등", "incandescent"), ("CL", "천장등", "ceiling"), ("DL", "매입등", "downlight"), ("CH", "샹들리에", "chandelier"), ("P", "펜던트", "pendant"), ("R", "리셉터클", "receptacle"), ("H", "수은등", "mercury lamp"), ("M", "메탈 할라이드등", "metal halide lamp"), ("N", "나트륨등", "sodium lamp"), ("WP", "방수형", "weatherproof"), ("EX", "방폭형", "explosion-proof"), ("LED", "LED", "LED")]).into_iter().map(|mut i| { if let Some(t) = i.strokes.rfind("/T ") { let words = i.strokes[t + 3..].splitn(3, ' ').nth(2).unwrap_or("").to_string(); i.strokes = format!("C 0,0 5/T 0,0 {} {words}", if words.len() > 2 { 2.6 } else { 3.4 }); } i });
    let tubes = [1usize, 2, 3, 4].into_iter().flat_map(|n| [600.0, 1200.0].map(|l| (n, l))).map(|(n, l)| { let (w, h) = (l / 50.0, 2.0 + 2.0 * n as f64); let bars: String = (0..n).map(|i| { let y = r3(h / 2.0 - h * (i as f64 + 0.5) / n as f64); format!("/L -{},{y} {},{y}", w / 2.0 - 1.0, w / 2.0 - 1.0) }).collect(); item(format!("wire_tube_{n}_{l}"), format!("직관등 {n}등용 {l}"), format!("Tube light, {n} tubes, {l}"), format!("R -{},-{} {},{}{bars}", w / 2.0, h / 2.0, w / 2.0, h / 2.0)) });
    let lamps = list(&[
        ("wire_wall", "벽등", "Wall light", "C 0,0 4/L -4,0 -7,0/L -7,-5 -7,5/D 0,0 4 90 270"),
        ("wire_emergency", "비상 조명등", "Emergency light", "D 0,0 5/C 0,0 6.4"),
        ("wire_street", "가로등", "Street light", "C 0,0 4/C 0,0 1.2/L 4,0 12,0/C 14,0 2"),
        ("wire_garden", "정원등", "Garden light", "C 0,0 4/L -4,0 4,0/L 0,-4 0,4/C 0,0 1.4"),
        ("wire_flood", "투광등", "Floodlight", "C 0,0 3.4/L 2,2.8 9,6/L 3.4,0 10,0/L 2,-2.8 9,-6"),
        ("wire_spot", "스포트라이트", "Spotlight", "A 0,0 4 90 270/L 0,-4 0,4/L 1.4,2.6 7,4.6/L 1.4,-2.6 7,-4.6"),
        ("wire_track", "레일 조명", "Track light", "R -20,-1 20,1/C -13,0 2.6/C 0,0 2.6/C 13,0 2.6"),
        ("wire_panel600", "평판등 600 × 600", "Panel light 600 × 600", "R -6,-6 6,6/L -6,-6 6,6/L -6,6 6,-6"),
        ("wire_strip", "띠 조명", "Strip light", "-L -20,1 20,1/-L -20,-1 20,-1/L -20,-1 -20,1/L 20,-1 20,1"),
        ("wire_fanlight", "실링 팬 조명", "Ceiling fan with light", "C 0,0 2/E 7,0 5,1.8/E -7,0 5,1.8/E 0,7 1.8,5/E 0,-7 1.8,5"),
        ("wire_exit", "유도등", "Exit light", "R -7,-3.5 7,3.5/F -7,-3.5 0,0 -7,3.5/F 7,-3.5 0,0 7,3.5"),
    ]);
    let boards = list(&[
        ("wire_panel_light", "분전반 (전등용)", "Distribution board, lighting", "R -8,-3.5 8,3.5/F -8,-3.5 8,-3.5 8,3.5"),
        ("wire_panel_power", "분전반 (동력용)", "Distribution board, power", "R -8,-3.5 8,3.5/F -8,-3.5 0,0 -8,3.5/F 8,-3.5 0,0 8,3.5"),
        ("wire_switchboard", "배전반", "Switchboard", "R -8,-3.5 8,3.5/L -8,-3.5 8,3.5/L -8,3.5 8,-3.5"),
        ("wire_controlboard", "제어반", "Control board", "R -8,-3.5 8,3.5/F -8,-3.5 0,-3.5 0,3.5 -8,3.5"),
        ("wire_meter", "전력량계", "Energy meter", "R -5,-5 5,5/T 0,0 3.4 Wh/L -5,2.6 5,2.6"),
        ("wire_meterbox", "전력량계함", "Meter box", "R -6,-6 6,6/C 0,0 4.4/T 0,0 3 Wh"),
        ("wire_breaker", "배선용 차단기 함", "Breaker box", "R -4,-4 4,4/T 0,0 4 B"),
        ("wire_elb", "누전 차단기 함", "Residual current breaker box", "R -4,-4 4,4/T 0,0 4 E"),
        ("wire_starter", "전동기 기동기", "Motor starter box", "R -4,-4 4,4/T 0,0 4 S"),
        ("wire_box", "풀 박스", "Pull box", "R -4,-4 4,4/L -4,-4 4,4/L -4,4 4,-4"),
        ("wire_junction", "접속함", "Junction box", "R -3,-3 3,3/L -8,0 -3,0/L 3,0 8,0/L 0,3 0,8"),
        ("wire_outletbox", "아우트렛 박스", "Outlet box", "R -3.4,-3.4 3.4,3.4"),
        ("wire_transformer", "변압기 설비", "Transformer plant", "R -8,-6 8,6/C -2,0 3.4/C 2,0 3.4"),
        ("wire_condenser", "진상용 콘덴서", "Power factor capacitor", "R -5,-5 5,5/L -1,-3 -1,3/L 1,-3 1,3/L -5,0 -1,0/L 1,0 5,0"),
        ("wire_generator", "발전기 설비", "Generator set", "C 0,0 6/T 0,0 5 G/R -8,-8 8,8"),
        ("wire_ups", "무정전 전원", "Uninterruptible supply", "R -8,-5 8,5/T 0,0 4 UPS"),
        ("wire_batteryset", "축전지 설비", "Battery set", "R -8,-5 8,5/L -3,-3 -3,3/L -1,-1.6 -1,1.6/L 1.4,-3 1.4,3/L 3.4,-1.6 3.4,1.6"),
        ("wire_evcharger", "전기차 충전기", "Vehicle charger", "R -4,-6 4,6/T 0,2.4 3 EV/L 4,-2 7,-2 7,3 6,5"),
        ("wire_solarpanel", "태양광 모듈", "Solar module", "R -10,-6 10,6/L -5,-6 -5,6/L 0,-6 0,6/L 5,-6 5,6/L -10,0 10,0"),
    ]);
    let lines = list(&[
        ("wire_ceiling", "천장 은폐 배선", "Wiring hidden in ceiling", "L 0,0 40,0/L 18,-2 20,2/L 20,-2 22,2"),
        ("wire_floor", "바닥 은폐 배선", "Wiring hidden in floor", "-L 0,0 40,0/L 18,-2 20,2/L 20,-2 22,2"),
        ("wire_open", "노출 배선", "Exposed wiring", ".L 0,0 40,0/L 18,-2 20,2/L 20,-2 22,2"),
        ("wire_three", "전선 3가닥", "Three wires", "L 0,0 40,0/L 16,-2 18,2/L 18,-2 20,2/L 20,-2 22,2"),
        ("wire_four", "전선 4가닥", "Four wires", "L 0,0 40,0/L 15,-2 17,2/L 17,-2 19,2/L 19,-2 21,2/L 21,-2 23,2"),
        ("wire_earthwire", "접지선", "Earth wire", "L 0,0 40,0/L 18,-2 20,2/L 20,-2 22,2/T 27,3 3.4 E"),
        ("wire_up", "올림", "Rising wiring", "C 0,0 2.5/L 1.77,1.77 8,8/F 8,8 5.4,7 7,5.4"),
        ("wire_down", "내림", "Falling wiring", "C 0,0 2.5/L 1.77,1.77 8,8/F 1.8,1.8 4.4,2.8 2.8,4.4"),
        ("wire_through", "통과", "Wiring passing through", "C 0,0 2.5/L 1.77,1.77 8,8/F 8,8 5.4,7 7,5.4/L -1.77,-1.77 -8,-8/F -8,-8 -5.4,-7 -7,-5.4"),
        ("wire_home", "분전반 귀로", "Home run", "L 0,0 24,0/F 24,0 20.6,1.4 20.6,-1.4/L 10,-2 12,2/L 12,-2 14,2"),
        ("wire_duct", "금속 덕트", "Metal duct", "R 0,-2.5 40,2.5/T 20,0 3 MD"),
        ("wire_tray", "케이블 트레이", "Cable tray", "L 0,3 40,3/L 0,-3 40,-3/L 5,-3 5,3/L 15,-3 15,3/L 25,-3 25,3/L 35,-3 35,3"),
        ("wire_busduct", "버스 덕트", "Busbar trunking", "R 0,-2.5 40,2.5/L 0,0 40,0/T 20,5 3 BD"),
        ("wire_race", "레이스웨이", "Raceway", "L 0,1.5 40,1.5/L 0,-1.5 40,-1.5/C 10,0 1/C 20,0 1/C 30,0 1"),
        ("wire_floorbox", "플로어 박스", "Floor box", "C 0,0 5/R -3,-3 3,3"),
        ("wire_earthrod", "접지봉", "Earth rod", "L 0,8 0,0/L -5,0 5,0/L -3.2,-2 3.2,-2/L -1.4,-4 1.4,-4/T 7,-1 3.4 E"),
        ("wire_lightning", "피뢰침", "Lightning rod", "C 0,0 4/D 0,0 2.5"),
    ]);
    let signal = [("tel", "전화 콘센트", "Telephone outlet", "T"), ("lan", "랜 콘센트", "Network outlet", "L"), ("tv", "TV 콘센트", "Television outlet", "TV"), ("fiber", "광 콘센트", "Fibre outlet", "F"), ("int", "인터폰", "Interphone", "t"), ("spk", "매입 스피커", "Ceiling speaker", "S"), ("vol", "음량 조절기", "Volume control", "V")].map(|(id, ko, en, t)| item(format!("wire_{id}"), ko, en, format!("C 0,0 4/R -5.4,-5.4 5.4,5.4/T 0,0 3.4 {t}")));
    let more = list(&[
        ("wire_doorbell", "초인종 단추", "Bell push", "C 0,0 3/F 1.2,0 0,1.2 -1.2,0 0,-1.2"),
        ("wire_chime", "차임", "Door chime", "A 0,0 5 0 180/L -5,0 5,0/L 0,0 0,-4"),
        ("wire_videodoor", "비디오 도어폰", "Video door station", "R -5,-6 5,6/C 0,3 1.6/R -3,-4 3,0"),
        ("wire_clock", "시계", "Clock", "C 0,0 5/L 0,0 0,3.6/L 0,0 2.6,0"),
        ("wire_masterclock", "모시계", "Master clock", "R -6,-6 6,6/C 0,0 5/L 0,0 0,3.6/L 0,0 2.6,0"),
        ("wire_wifi", "무선 공유기", "Wireless access point", "C 0,-3 1/A 0,-3 3.4 45 135/A 0,-3 6 45 135/A 0,-3 8.6 45 135"),
        ("wire_rack", "통신 랙", "Network rack", "R -6,-9 6,9/L -6,6 6,6/L -6,3 6,3/L -6,0 6,0/L -6,-3 6,-3/L -6,-6 6,-6"),
        ("wire_hub", "스위칭 허브", "Network switch", "R -9,-3 9,3/R -7,-1.4 -5,1/R -4,-1.4 -2,1/R -1,-1.4 1,1/R 2,-1.4 4,1/R 5,-1.4 7,1"),
        ("wire_antenna", "공시청 안테나", "Shared antenna", "L 0,-8 0,8/L -6,8 6,8/L -4.5,5 4.5,5/L -3,2 3,2"),
        ("wire_fanunit", "환풍기", "Extractor fan", "C 0,0 6/O 0,0 2,2.6 0,5 -2,2.6/O 0,0 2.6,-2 5,0 2.6,2/O 0,0 -2,-2.6 0,-5 2,-2.6/O 0,0 -2.6,2 -5,0 -2.6,-2"),
        ("wire_aircon", "에어컨 실내기", "Air conditioner, indoor unit", "R -9,-3 9,3/L -7,-1.4 7,-1.4/T 0,0.8 2.6 AC"),
        ("wire_outdoor", "에어컨 실외기", "Air conditioner, outdoor unit", "R -9,-4 9,4/C -3,0 3.2/L 3,-3 3,3/L 5,-3 5,3/L 7,-3 7,3"),
        ("wire_heater", "전기 온수기", "Electric water heater", "C 0,0 6/T 0,0 4.4 WH"),
        ("wire_motor", "전동기 (평면도)", "Motor, on plan", "C 0,0 5/T 0,0 5 M"),
        ("wire_handdryer", "손 건조기", "Hand dryer", "R -5,-4 5,4/T 0,0 3.4 HD"),
        ("wire_thermostat", "온도 조절기", "Thermostat", "C 0,0 4/T 0,0 4 t°"),
    ]);
    Group { id: "wiring", field: "electric", ko: "옥내 배선 기호", en: "Building wiring symbols", sets: vec![set("콘센트", "Socket outlets", outlets), set("점멸기", "Switches", switches), set("조명", "Lights", lights.chain(tubes).chain(lamps)), set("반과 설비", "Boards and plant", boards), set("배선", "Wiring runs", lines), set("통신과 기기", "Signals and appliances", signal.into_iter().chain(more))] }
}

fn safety() -> Group {
    let detectors = list(&[
        ("fire_heatdiff", "차동식 열 감지기", "Rate-of-rise heat detector", "A 0,0 5 0 180/L -5,0 5,0"),
        ("fire_heatfixed", "정온식 열 감지기", "Fixed heat detector", "A 0,0 5 180 0/L -5,0 5,0"),
        ("fire_heatwp", "정온식 열 감지기 (방수)", "Fixed heat detector, weatherproof", "A 0,0 5 180 0/L -5,0 5,0/L -6.4,1.6 6.4,1.6"),
        ("fire_heatcomp", "보상식 열 감지기", "Combined heat detector", "A 0,0 5 0 180/L -5,0 5,0/A 0,0 3 0 180"),
        ("fire_smoke", "연기 감지기", "Smoke detector", "R -5,-5 5,5/T 0,0 6 S"),
        ("fire_smokerecess", "연기 감지기 (매입)", "Smoke detector, recessed", "R -5,-5 5,5/R -6.6,-6.6 6.6,6.6/T 0,0 6 S"),
        ("fire_smokecheck", "연기 감지기 (점검 상자)", "Smoke detector with test box", "R -5,-5 5,5/T 0,0 6 S/R -6.4,5 6.4,7"),
        ("fire_beam", "광전식 분리형 감지기 (송광)", "Beam detector, sender", "R -5,-5 5,5/T 0,0 6 S/L 5,0 14,0/F 14,0 11.4,1.1 11.4,-1.1"),
        ("fire_beamin", "광전식 분리형 감지기 (수광)", "Beam detector, receiver", "R -5,-5 5,5/T 0,0 6 S/L 5,0 14,0/F 5,0 7.6,1.1 7.6,-1.1"),
        ("fire_flame", "불꽃 감지기", "Flame detector", "A 0,0 5 270 90/L 0,-5 0,5/L -5,0 0,0/O -2,-3 -0.8,-1 -1.6,1 -2.2,3 -3.4,0.6 -3.2,-2"),
        ("fire_gas", "가스 누설 감지기", "Gas detector", "R -5,-5 5,5/T 0,0 5.4 G"),
        ("fire_co", "일산화탄소 감지기", "Carbon monoxide detector", "R -5,-5 5,5/T 0,0 4.4 CO"),
        ("fire_linear", "선형 감지기", "Linear heat detector", "L -14,0 14,0/C 0,0 2/C -10,0 1/C 10,0 1"),
        ("fire_multi", "복합형 감지기", "Multi-sensor detector", "R -5,-5 5,5/T 0,1.8 4 S/A 0,-4 3 0 180/L -3,-4 3,-4"),
        ("fire_duct", "덕트 연기 감지기", "Duct smoke detector", "R -14,-4 14,4/R -4,-4 4,4/T 0,0 5 S"),
    ]);
    let alarm = [("bell", "경종", "Fire bell", "B"), ("lamp", "표시등", "Indicator lamp", "◐"), ("manual", "발신기", "Manual call point", "P"), ("tel", "비상 전화", "Emergency telephone", "ET"), ("end", "종단 저항", "End-of-line resistor", "Ω"), ("relay", "중계기", "Relay module", "RM")].map(|(id, ko, en, t)| item(format!("fire_{id}"), ko, en, if t == "◐" { "C 0,0 5/D 0,0 5 90 270".to_string() } else { format!("C 0,0 5/T 0,0 {} {t}", if t.chars().count() > 1 { 4.0 } else { 5.6 }) }));
    let alarm2 = list(&[
        ("fire_set", "발신기 세트", "Call point set", "R -13,-5 13,5/C -8,0 3.4/T -8,0 4 P/C 0,0 3.4/F 0,3.4 -2.4,2.4 -3.4,0 -2.4,-2.4 0,-3.4/C 8,0 3.4/T 8,0 4 B"),
        ("fire_receiver", "수신기", "Fire alarm panel", "R -9,-6 9,6/L -9,-6 9,6/L -9,6 9,-6/R -7,-4 7,4"),
        ("fire_subpanel", "부수신기", "Repeater panel", "R -9,-6 9,6/R -7,-4 7,4"),
        ("fire_siren", "전자 사이렌", "Electronic siren", "G -5,-5 -5,5 5,0/L 5,-4 5,4"),
        ("fire_strobe", "시각 경보기", "Visual alarm", "C 0,0 5/L -3.54,-3.54 3.54,3.54/L -3.54,3.54 3.54,-3.54/L 6,2 9,3/L 6,0 9,0/L 6,-2 9,-3"),
        ("fire_speaker", "비상 방송 스피커", "Voice alarm speaker", "R -5,-3 0,3/L 0,3 5,6 5,-6 0,-3"),
        ("fire_amp", "비상 방송 앰프", "Voice alarm amplifier", "R -8,-5 8,5/T 0,0 4 AMP"),
        ("fire_auto", "자동 화재 속보 설비", "Automatic fire reporting", "R -6,-6 6,6/L -6,-6 6,6/F -6,-6 6,-6 6,6"),
        ("fire_doorholder", "자동 방화문 유지 장치", "Fire door holder", "R -5,-5 5,5/T 0,0 4.4 ER"),
        ("fire_zone", "경계 구역 표시", "Zone mark", "C 0,0 6/L -6,0 6,0/T 0,2.8 3.6 1/T 0,-2.8 3.6 1F"),
    ]);
    let water = list(&[
        ("fire_sprink_down", "스프링클러 헤드 (하향)", "Sprinkler head, pendent", "C 0,0 3/L -8,0 -3,0/L 3,0 8,0/L 0,-3 0,-7/F 0,-7 -1.4,-4.4 1.4,-4.4"),
        ("fire_sprink_up", "스프링클러 헤드 (상향)", "Sprinkler head, upright", "C 0,0 3/L -8,0 -3,0/L 3,0 8,0/L 0,3 0,7/F 0,7 -1.4,4.4 1.4,4.4"),
        ("fire_sprink_side", "스프링클러 헤드 (측벽)", "Sprinkler head, sidewall", "L -4,-5 -4,5/A -4,0 3 270 90/L -1,0 5,0/F 5,0 2.6,1.2 2.6,-1.2"),
        ("fire_sprink_plan", "스프링클러 헤드 (평면)", "Sprinkler head, on plan", "C 0,0 2.4/L -6,0 6,0/L 0,-6 0,6"),
        ("fire_sprink_range", "스프링클러 살수 반경 2.3 m", "Sprinkler coverage 2.3 m", "C 0,0 60/.C 0,0 2300/.L -2300,0 2300,0/.L 0,-2300 0,2300"),
        ("fire_drencher", "드렌처 헤드", "Drencher head", "G -4,0 4,0 0,-6/L 0,0 0,6"),
        ("fire_spray", "물분무 헤드", "Water spray head", "C 0,0 3/L -2,-2.4 -5,-7/L 0,-3 0,-8/L 2,-2.4 5,-7/L 0,3 0,8"),
        ("fire_foam", "포 헤드", "Foam head", "G -4,-3 4,-3 0,4/L 0,4 0,9/T 0,-1 3 F"),
        ("fire_hydrantin", "옥내 소화전함", "Indoor hydrant cabinet", "R -9,-5 9,5/F -9,-5 9,-5 -9,5"),
        ("fire_hydrantset", "옥내 소화전함 (발신기 붙이)", "Indoor hydrant with call point", "R -9,-5 9,5/F -9,-5 9,-5 -9,5/R -9,5 9,10/C -5,7.5 1.8/C 0,7.5 1.8/C 5,7.5 1.8"),
        ("fire_hydrantout", "옥외 소화전", "Outdoor hydrant", "C 0,0 5/T 0,0 6 H"),
        ("fire_hydrantunder", "지하식 소화전", "Underground hydrant", "R -6,-6 6,6/C 0,0 4/T 0,0 5 H"),
        ("fire_hosebox", "호스 보관함", "Hose box", "R -7,-5 7,5/O -4,0 0,3 4,0 0,-3/O -2,0 0,1.4 2,0 0,-1.4"),
        ("fire_siamese", "송수구 (쌍구형)", "Fire brigade inlet, twin", "L 0,0 10,0/L -6,5 0,0 -6,-5/C -7.4,6.2 1.8/C -7.4,-6.2 1.8"),
        ("fire_inlet", "송수구 (단구형)", "Fire brigade inlet, single", "L 0,0 10,0/L 0,-3 0,3/C -1.8,0 1.8"),
        ("fire_outlet", "연결 송수관 방수구", "Riser outlet", "L 0,-10 0,10/L 0,0 7,0/L 7,-3 7,3/C 0,0 2"),
        ("fire_alarmvalve", "알람 밸브", "Wet alarm valve", "G -7,-5 -7,5 7,-5 7,5/F -7,-5 -7,5 0,0/L -12,0 -7,0/L 7,0 12,0/C 0,8 2.4/L 0,0 0,5.6"),
        ("fire_dryvalve", "건식 밸브", "Dry pipe valve", "G -7,-5 -7,5 7,-5 7,5/L -12,0 -7,0/L 7,0 12,0/T 0,7 4 D"),
        ("fire_preaction", "준비 작동식 밸브", "Pre-action valve", "G -7,-5 -7,5 7,-5 7,5/L -12,0 -7,0/L 7,0 12,0/T 0,7 4 P/F 7,-5 7,5 0,0"),
        ("fire_deluge", "일제 개방 밸브", "Deluge valve", "G -7,-5 -7,5 7,-5 7,5/L -12,0 -7,0/L 7,0 12,0/L 0,0 0,8/F 0,8 -1.4,5.4 1.4,5.4"),
        ("fire_flowswitch", "유수 검지 장치", "Flow detector", "L -12,0 12,0/C 0,0 5/T 0,0 4 FS"),
        ("fire_tamper", "탬퍼 스위치", "Tamper switch", "L -12,0 12,0/R -5,-4 5,4/T 0,0 4 TS"),
        ("fire_pump", "소화 펌프", "Fire pump", "C 0,0 7/G -4,-5 -4,5 6.4,0/L -14,0 -7,0/L 7,0 14,0"),
        ("fire_tank", "소화 수조", "Fire water tank", "R -10,-6 10,6/~L -10,3 10,3/T 0,-1 4 FW"),
    ]);
    let extinguish = [("abc", "분말 소화기", "Powder extinguisher", "D"), ("co2", "이산화탄소 소화기", "Carbon dioxide extinguisher", "C"), ("foamx", "포 소화기", "Foam extinguisher", "F"), ("waterx", "물 소화기", "Water extinguisher", "W"), ("halon", "가스 소화기", "Clean agent extinguisher", "G"), ("kitchen", "주방용 소화기", "Kitchen extinguisher", "K"), ("big", "대형 소화기", "Wheeled extinguisher", "L")].map(|(id, ko, en, t)| item(format!("fire_ext_{id}"), ko, en, format!("G -5,-4 5,-4 0,5/T 0,-1.2 3.6 {t}")));
    let gas = list(&[
        ("fire_gashead", "가스계 소화 헤드", "Gas extinguishing nozzle", "C 0,0 3.4/L -2.4,-2.4 2.4,2.4/L -2.4,2.4 2.4,-2.4/L 0,3.4 0,8"),
        ("fire_cylinder", "소화 가스 용기", "Extinguishing gas cylinder", "L -2.5,-8 -2.5,4/L 2.5,-8 2.5,4/L -2.5,-8 2.5,-8/A 0,4 2.5 0 180/L 0,6.5 0,9/L -2,9 2,9"),
        ("fire_autoext", "자동 확산 소화기", "Automatic extinguisher", "G -5,-4 5,-4 0,5/C 0,-1.2 2/L 0,5 0,9"),
        ("fire_blanket", "소화 담요", "Fire blanket", "R -5,-5 5,5/L -5,2 5,2/L -2.5,2 -2.5,-5/L 2.5,2 2.5,-5"),
    ]);
    let runner = "C 2.4,3.6 1/L 1.8,2.4 -0.4,-0.4 1.4,-2 0.4,-4.4/L -0.4,-0.4 -2,-2.4 -4.4,-2.2/L 1.6,2 3.4,0.6 4.8,1.2/L 1.4,1.9 -1.2,2.2 -2.4,0.6";
    let escape = vec![item("esc_exit", "피난구 유도등", "Exit sign", format!("R -8,-6 8,6/{runner}")), item("esc_left", "통로 유도등 (왼쪽)", "Exit sign, left", format!("R -16,-6 8,6/{runner}/F -14,0 -10,2.6 -10,1 -6.4,1 -6.4,-1 -10,-1 -10,-2.6")), item("esc_right", "통로 유도등 (오른쪽)", "Exit sign, right", format!("R -8,-6 16,6/{runner}/F 14,0 10,2.6 10,1 6.6,1 6.6,-1 10,-1 10,-2.6"))];
    let escape2 = list(&[
        ("esc_floor", "바닥 통로 유도등", "Floor exit marker", "C 0,0 6/F 0,4.6 3,1 1.2,1 1.2,-4 -1.2,-4 -1.2,1 -3,1"),
        ("esc_seat", "객석 유도등", "Seat aisle light", "R -4,-2.5 4,2.5/F -4,-2.5 4,-2.5 0,2.5"),
        ("esc_route", "피난 경로", "Escape route", "L 0,0 30,0/F 34,0 28,2.4 28,-2.4/L 4,-1.4 4,1.4"),
        ("esc_you", "현재 위치", "You are here", "D 0,6 3.4 0 180 0,0/T 0,-3 3 YOU"),
        ("esc_assembly", "집결지", "Assembly point", "R -8,-8 8,8/F -8,8 -3.4,7 -7,3.4/F 8,8 3.4,7 7,3.4/F -8,-8 -3.4,-7 -7,-3.4/F 8,-8 3.4,-7 7,-3.4/C 0,1.6 1.2/L 0,0.4 0,-2/L -1.6,-0.4 1.6,-0.4/L -1.2,-4 0,-2 1.2,-4"),
        ("esc_ladder", "피난 사다리", "Escape ladder", "L -2.5,-9 -2.5,9/L 2.5,-9 2.5,9/L -2.5,-7 2.5,-7/L -2.5,-4 2.5,-4/L -2.5,-1 2.5,-1/L -2.5,2 2.5,2/L -2.5,5 2.5,5"),
        ("esc_descender", "완강기", "Descent device", "R -4,-4 4,4/L 0,4 0,8/C 0,9.4 1.4/T 0,0 4 D"),
        ("esc_chute", "구조대", "Escape chute", "R -4,3 4,8/S -3,3 -1,-3 -3,-9/S 3,3 5,-3 3,-9/L -3,-9 3,-9"),
        ("esc_hatch", "피난 해치", "Escape hatch", "R -5,-5 5,5/R -3.4,-3.4 3.4,3.4/L -3.4,-1 3.4,-1/L -3.4,1 3.4,1"),
        ("esc_smokevent", "배연창", "Smoke vent", "R -7,-3 7,3/L -7,-3 7,3/T 0,6 3.4 SV"),
        ("esc_damper", "방화 댐퍼", "Fire damper", "R -8,-4 8,4/L -5,-3 5,3/C 0,0 1/T 0,7 3.4 FD"),
        ("esc_aed", "자동 심장 충격기", "Defibrillator", "R -7,-7 7,7/O 0,-4.6 -4.6,1 -3.6,4 -1.2,4 0,2.6 1.2,4 3.6,4 4.6,1/L 0.8,2 -1.2,-0.4 0.8,-0.4 -0.8,-3"),
        ("esc_firstaid", "구급함", "First aid", "R -7,-7 7,7/F -1.6,-4.6 1.6,-4.6 1.6,-1.6 4.6,-1.6 4.6,1.6 1.6,1.6 1.6,4.6 -1.6,4.6 -1.6,1.6 -4.6,1.6 -4.6,-1.6 -1.6,-1.6"),
    ]);
    let security = list(&[
        ("sec_dome", "돔 카메라", "Dome camera", "C 0,0 5/C 0,0 2.4/L -5,0 5,0"),
        ("sec_bullet", "뷸렛 카메라", "Bullet camera", "R -6,-2.5 4,2.5/L 4,-1.6 6,-2.4 6,2.4 4,1.6/L -3,-2.5 -3,-6/L -5.4,-6 -0.6,-6"),
        ("sec_ptz", "회전 카메라", "Pan-tilt camera", "C 0,0 5/C 1.6,-1.6 1.8/A 0,0 7 20 110/F -2.4,6.6 0.2,5.7 0.2,8"),
        ("sec_view", "카메라 화각", "Camera with field of view", "R -4,-2 2,2/~L 2,0 40,16/~L 2,0 40,-16/~A 2,0 41.2 337.2 22.8"),
        ("sec_card", "카드 판독기", "Card reader", "R -3,-5 3,5/R -1.8,0 1.8,3.6/L -1.8,-2.6 1.8,-2.6"),
        ("sec_keypad", "출입 번호판", "Keypad", "R -4,-6 4,6/R -2.8,2.6 2.8,4.8/C -2,0.8 0.7/C 0,0.8 0.7/C 2,0.8 0.7/C -2,-1.4 0.7/C 0,-1.4 0.7/C 2,-1.4 0.7/C -2,-3.6 0.7/C 0,-3.6 0.7/C 2,-3.6 0.7"),
        ("sec_finger", "지문 인식기", "Fingerprint reader", "R -4,-6 4,6/A 0,0 1 0 180/A 0,0 2 340 200/A 0,0 3 330 210/L -1,0 -1,-2/L 1,0 1,-2.4"),
        ("sec_face", "얼굴 인식기", "Face reader", "B -4,-6.5 4,6.5 1/C 0,2 2.4/C -0.8,2.4 0.2/C 0.8,2.4 0.2/A 0,1.9 1 210 330/C 0,-4 1"),
        ("sec_maglock", "전자석 잠금", "Magnetic lock", "R -7,-1.6 7,1.6/T 0,4.4 3 EM"),
        ("sec_strike", "전기 스트라이크", "Electric strike", "R -2,-5 2,5/L -2,2 0.4,1 0.4,-1 -2,-2/T 5,0 3 ES"),
        ("sec_exitbtn", "퇴실 단추", "Exit button", "R -4,-4 4,4/C 0,0 2.2/T 0,-6.6 2.6 EXIT"),
        ("sec_contact", "문 열림 감지기", "Door contact", "R -5,-1.4 -0.6,1.4/R 0.6,-1.4 5,1.4"),
        ("sec_pir", "동작 감지기", "Motion detector", "A 0,0 5 90 270/L 0,-5 0,5/~L 0,0 12,6/~L 0,0 13,0/~L 0,0 12,-6"),
        ("sec_glass", "유리 파손 감지기", "Glass break detector", "R -4,-4 4,4/L -4,4 -1,0.8 0.6,1.6 -0.4,-1.4 2,-2 4,-4"),
        ("sec_beam", "적외선 울타리 감지기", "Infrared beam barrier", "R -14,-3 -11,3/R 11,-3 14,3/-L -11,1.4 11,1.4/-L -11,-1.4 11,-1.4"),
        ("sec_vibration", "진동 감지기", "Vibration detector", "C 0,0 5/L -3.4,0 -2,0 -1,2.4 0,-2.4 1,2.4 2,0 3.4,0"),
        ("sec_panic", "비상 호출 단추", "Panic button", "C 0,0 5/D 0,0 2.6"),
        ("sec_recorder", "영상 저장 장치", "Video recorder", "R -9,-4 9,4/C -5,0 2/T 3,0 4 NVR"),
        ("sec_monitor", "감시 화면", "Monitor", "R -8,-4 8,6/L 0,-4 0,-6/L -4,-6 4,-6"),
        ("sec_gate", "스피드 게이트", "Turnstile gate", "R -20,-6 -16,6/R 16,-6 20,6/L -16,0 -1,0/L 1,0 16,0"),
        ("sec_barrier", "차량 차단기", "Vehicle barrier", "R -4,-4 4,4/R 4,-0.8 44,0.8/L 12,-0.8 14,0.8/L 20,-0.8 22,0.8/L 28,-0.8 30,0.8/L 36,-0.8 38,0.8"),
    ]);
    let tri = "G -8,-6 8,-6 0,7.86/G -6.6,-5.2 6.6,-5.2 0,6.2/";
    let warn = [("general", "일반 위험", "general", "F -0.5,3 0.5,3 0.3,-1.6 -0.3,-1.6/C 0,-3 0.6"), ("electric", "감전 위험", "electric shock", "F 0.8,3.4 -1.6,-0.6 0.2,-0.6 -0.8,-4.4 1.8,0.4 0,0.4"), ("laser", "레이저", "laser", "C 0,-1.6 0.8/L -4,-1.6 4,-1.6/L 0,-4.4 0,2/L -2,-3.6 2,0.4/L -2,0.4 2,-3.6"), ("hot", "고온", "hot surface", "L -3,-4 3,-4/S -1.6,-3 -2.2,-1.4 -1.2,0 -1.6,1.6/S 0,-3 -0.6,-1.4 0.4,0 0,1.6/S 1.6,-3 1,-1.4 2,0 1.6,1.6"), ("fall", "추락", "drop", "L -4,-2 0,-2 0,-4.4/C 1.6,2 0.7/L 1.2,1.2 0.2,-0.6 -1.6,-1.8/L 0.2,-0.6 1.8,-1.4/L 1,0.9 2.8,0.4"), ("crush", "끼임", "crushing", "R -3,-0.4 3,0.6/L -4,-4 4,-4/L 0,2.4 0,0.6/F -1.4,-3.6 1.4,-3.6 0,-0.8"), ("gear", "회전체", "rotating parts", "C -1.4,-1.8 1.8/C -1.4,-1.8 0.6/C 1.7,0.2 1.4/C 1.7,0.2 0.5"), ("slip", "미끄러움", "slippery floor", "C 1,2.4 0.7/L 0.6,1.6 -0.6,-0.4 1.4,-1.6 2.8,-0.6/L -0.6,-0.4 -2.4,-2/L -4,-4 4,-4")].map(|(id, ko, en, s)| item(format!("sign_warn_{id}"), format!("경고 표지, {ko}"), format!("Warning sign, {en}"), format!("{tri}{s}")));
    let ban = [("general", "일반 금지", "general", ""), ("smoking", "금연", "no smoking", "R -4,-0.7 2,0.7/R 2.4,-0.7 3.6,0.7"), ("fire", "화기 금지", "no open flame", "R -0.6,-4 0.6,0/O 0,0.4 1.4,2 0,4.6 -1.4,2"), ("entry", "출입 금지", "no entry for people", "C 0,3.4 1/L 0,2.4 0,-1/L -2,1 2,1/L -1.6,-4.4 0,-1 1.6,-4.4"), ("touch", "손대지 마시오", "do not touch", "B -1.6,-4 1.6,0 0.6/L -1.2,0 -1.2,3/L -0.4,0 -0.4,3.8/L 0.4,0 0.4,3.8/L 1.2,0 1.2,3"), ("water", "물 뿌림 금지", "no water", "O 0,3.6 1.8,-0.6 0,-2.8 -1.8,-0.6")].map(|(id, ko, en, s)| item(format!("sign_ban_{id}"), format!("금지 표지, {ko}"), format!("Prohibition sign, {en}"), format!("C 0,0 7/C 0,0 6/L -4.6,3.9 3.9,-4.6/L -3.9,4.6 4.6,-3.9{}{s}", if s.is_empty() { "" } else { "/" })));
    let must = [("helmet", "안전모", "helmet", "A 0,-1 3.4 0 180/L -4.6,-1 4.6,-1"), ("glasses", "보안경", "goggles", "C -2,0 1.6/C 2,0 1.6/L -0.4,0 0.4,0/L -3.6,0 -5,1/L 3.6,0 5,1"), ("gloves", "안전 장갑", "gloves", "B -1.8,-4 1.8,1 0.6/L -1.4,1 -1.4,3.4/L -0.5,1 -0.5,4/L 0.5,1 0.5,4/L 1.4,1 1.4,3.4/L -1.8,-1 -3.2,0.6"), ("ear", "귀마개", "ear protection", "A 0,0 3 0 180/R -3.8,-2.4 -2.2,0/R 2.2,-2.4 3.8,0"), ("shoes", "안전화", "safety boots", "G -2.4,3.4 0.2,3.4 0.4,-0.4 4,-1.6 4,-3.4 -2.4,-3.4"), ("mask", "방진 마스크", "mask", "C 0,0 4/O -2.4,-0.6 0,0.6 2.4,-0.6 0,-3"), ("harness", "안전대", "harness", "C 0,3.6 1/L -1.8,2 1.4,-3.4/L 1.8,2 -1.4,-3.4/L -1.8,-0.6 1.8,-0.6")].map(|(id, ko, en, s)| item(format!("sign_must_{id}"), format!("지시 표지, {ko}"), format!("Mandatory sign, {en}"), format!("C 0,0 6.4/{s}")));
    Group { id: "safety", field: "electric", ko: "소방, 보안, 안전 표지", en: "Fire, security and safety signs", sets: vec![set("화재 감지기", "Fire detectors", detectors), set("경보 설비", "Fire alarms", alarm.into_iter().chain(alarm2)), set("소화 설비", "Extinguishing", water.into_iter().chain(extinguish).chain(gas)), set("피난 설비", "Escape", escape.into_iter().chain(escape2)), set("출입과 감시", "Access and surveillance", security), set("안전 표지", "Safety signs", warn.into_iter().chain(ban).chain(must))] }
}

pub fn groups() -> Vec<Group> {
    vec![control(), wiring(), safety()]
}
