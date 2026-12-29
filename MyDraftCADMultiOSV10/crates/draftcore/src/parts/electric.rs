//! Electronic symbols, logic, and the land patterns of a circuit board.
use super::*;

const ENDS: &str = "L 0,0 5,0/L 20,0 25,0/";
const TURN: &str = "/L 6,-7 19,7/F 19,7 15.9,5.4 17.4,3.9";
const TRIM: &str = "/L 6,-7 18,6/L 16.6,7.3 19.4,4.7";
const IN: &str = "/L 9,11 13,7/F 13,7 10.7,7.9 12.1,9.3/L 13,12 17,8/F 17,8 14.7,8.9 16.1,10.3";

fn electronics() -> Group {
    let boxed = "R 5,-2.5 20,2.5";
    let zig = "L 5,0 6.25,3 8.75,-3 11.25,3 13.75,-3 16.25,3 18.75,-3 20,0";
    let more = [("", "", "", ""), ("var", " 가변", ", variable", TURN), ("trim", " 반고정", ", trimmer", TRIM), ("pot", " 전위차계", ", potentiometer", "/L 12.5,10 12.5,3/F 12.5,3 11.5,5.6 13.5,5.6"), ("ntc", " 서미스터", ", thermistor", "/L 3,-6 8,-6 18,6/T 2,-9 3.5 t°"), ("vdr", " 배리스터", ", varistor", "/L 3,-6 8,-6 18,6/T 2,-9 3.5 U"), ("ldr", " 광 의존", ", light dependent", IN), ("tap", " 탭 붙이", ", tapped", "/L 12.5,2.5 12.5,8")];
    let resistors = [("r", "저항", "Resistor", boxed), ("rz", "저항 (지그재그)", "Resistor, zigzag", zig)].into_iter().flat_map(|b| more.map(|m| (b, m))).filter(|(b, m)| !(b.0 == "r" && m.0.is_empty())).map(|(b, m)| item(format!("el_{}{}", b.0, m.0), format!("{}{}", b.1, m.1), format!("{}{}", b.2, m.2), format!("{ENDS}{}{}", b.3, m.3)));
    let caps = list(&[
        ("resistor", "저항", "Resistor", "L 0,0 5,0/R 5,-2.5 20,2.5/L 20,0 25,0"),
        ("capacitor", "콘덴서", "Capacitor", "L 0,0 11,0/L 11,-5 11,5/L 14,-5 14,5/L 14,0 25,0"),
        ("el_cpol", "전해 콘덴서", "Electrolytic capacitor", "L 0,0 10.5,0/R 10.5,-5 12,5/F 13.5,-5 15,-5 15,5 13.5,5/L 15,0 25,0/T 7.5,4.5 4 +"),
        ("el_ccurve", "극성 콘덴서 (곡선)", "Polarised capacitor, curved", "L 0,0 11,0/L 11,-5 11,5/A 21,0 7.5 142 218/L 13.5,0 25,0/T 7.5,4.5 4 +"),
        ("el_cbip", "무극성 전해 콘덴서", "Bipolar electrolytic capacitor", "L 0,0 10.5,0/R 10.5,-5 12,5/R 13.5,-5 15,5/L 15,0 25,0"),
        ("el_cvar", "가변 콘덴서", "Variable capacitor", "L 0,0 11,0/L 11,-5 11,5/L 14,-5 14,5/L 14,0 25,0/L 6,-7 19,7/F 19,7 15.9,5.4 17.4,3.9"),
        ("el_ctrim", "트리머 콘덴서", "Trimmer capacitor", "L 0,0 11,0/L 11,-5 11,5/L 14,-5 14,5/L 14,0 25,0/L 6,-7 18,6/L 16.6,7.3 19.4,4.7"),
        ("el_cfeed", "관통 콘덴서", "Feed-through capacitor", "L 0,0 25,0/A 12.5,-4 5.5 30 150/A 12.5,4 5.5 210 330/L 12.5,-1.8 12.5,-1.2/L 12.5,-9 12.5,-2"),
        ("el_csuper", "슈퍼 콘덴서", "Supercapacitor", "L 0,0 9.5,0/L 9.5,-5 9.5,5/L 11.5,-5 11.5,5/L 13.5,-5 13.5,5/L 15.5,-5 15.5,5/L 11.5,0 13.5,0/L 15.5,0 25,0"),
    ]);
    let wound = "L 0,0 4.5,0/A 6.5,0 2 0 180/A 10.5,0 2 0 180/A 14.5,0 2 0 180/A 18.5,0 2 0 180/L 20.5,0 25,0";
    let coils = [("", "코일", "Coil", ""), ("iron", "철심 코일", "Coil with iron core", "/L 5,3.4 20,3.4/L 5,4.6 20,4.6"), ("ferrite", "페라이트 코일", "Coil with ferrite core", "/-L 5,3.4 20,3.4/-L 5,4.6 20,4.6"), ("var", "가변 코일", "Variable coil", "/L 6,-7 19,7/F 19,7 15.9,5.4 17.4,3.9"), ("trim", "반고정 코일", "Trimmer coil", "/L 6,-7 18,6/L 16.6,7.3 19.4,4.7"), ("tap", "탭 붙이 코일", "Tapped coil", "/L 12.5,0 12.5,-7"), ("shield", "차폐 코일", "Shielded coil", "/-R 2.5,-3 22.5,6"), ("ironvar", "가변 철심 코일", "Variable coil with iron core", "/L 5,3.4 20,3.4/L 5,4.6 20,4.6/L 6,-7 19,8/F 19,8 15.9,6.4 17.4,4.9")].map(|c| item(if c.0.is_empty() { "coil".into() } else { format!("el_coil_{}", c.0) }, c.1, c.2, format!("{wound}{}", c.3)));
    let bead = list(&[("el_bead", "페라이트 비드", "Ferrite bead", "L 0,0 25,0/R 6,-2 19,2/L 8,-4 10,4/L 15,-4 17,4"), ("el_choke", "공통 모드 초크", "Common mode choke", "L 0,6 4.5,6/A 6.5,6 2 0 180/A 10.5,6 2 0 180/A 14.5,6 2 0 180/A 18.5,6 2 0 180/L 20.5,6 25,6/L 0,-6 4.5,-6/A 6.5,-6 2 180 0/A 10.5,-6 2 180 0/A 14.5,-6 2 180 0/A 18.5,-6 2 180 0/L 20.5,-6 25,-6/L 5,1 20,1/L 5,-1 20,-1")]);
    let body = "L 0,0 25,0/G 9,-4 9,4 16,0/";
    let diodes = [("diode", "다이오드", "Diode", "L 16,-4 16,4"), ("el_zener", "제너 다이오드", "Zener diode", "L 14,-4 16,-4 16,4 18,4"), ("el_schottky", "쇼트키 다이오드", "Schottky diode", "L 14,-2.6 14,-4 16,-4 16,4 18,4 18,2.6"), ("el_tunnel", "터널 다이오드", "Tunnel diode", "L 14,-4 16,-4 16,4 14,4"), ("el_varicap", "가변 용량 다이오드", "Varactor diode", "L 16,-4 16,4/L 18,-4 18,4"), ("el_tvs", "서지 흡수 다이오드", "Transient suppressor", "G 23,-4 23,4 16,0/L 14,-4.8 16,-4 16,4 18,4.8"), ("el_ccd", "정전류 다이오드", "Current regulator diode", "L 16,-4 16,4/C 12.5,0 7"), ("el_photodiode", "포토 다이오드", "Photodiode", "L 16,-4 16,4/L 9,11 13,7/F 13,7 10.7,7.9 12.1,9.3/L 13,12 17,8/F 17,8 14.7,8.9 16.1,10.3"), ("el_laser", "레이저 다이오드", "Laser diode", "L 16,-4 16,4/L 13,6 17,10/F 17,10 14.7,9.1 16.1,7.7/L 17,5 21,9/F 21,9 18.7,8.1 20.1,6.7/C 12.5,0 7.5"), ("el_thermaldiode", "온도 감지 다이오드", "Temperature sensing diode", "L 16,-4 16,4/T 12.5,8 4 t°"), ("el_scr", "사이리스터 (SCR)", "Thyristor (SCR)", "L 16,-4 16,4/L 16,0 21,-7"), ("el_gto", "GTO 사이리스터", "GTO thyristor", "L 16,-4 16,4/L 16,0 21,-7/L 17.6,-5 20.4,-3.2")].map(|d| item(d.0, d.1, d.2, format!("{body}{}", d.3)));
    let diodes2 = list(&[
        ("led", "발광 다이오드", "LED", "L 0,0 25,0/G 9,-4 9,4 16,0/L 16,-4 16,4/L 13,6 17,10/L 17,10 15.2,9.6/L 17,10 16.6,8.2/L 17,5 21,9/L 21,9 19.2,8.6/L 21,9 20.6,7.2"),
        ("el_led2", "2색 발광 다이오드", "Two-colour LED", "L 0,8 5,8/L 0,-8 5,-8/G 5,4.5 5,11.5 11,8/L 11,4.5 11,11.5/G 5,-11.5 5,-4.5 11,-8/L 11,-11.5 11,-4.5/L 11,8 16,8 16,-8 11,-8/L 16,0 25,0/L 9,13 12,16/F 12,16 9.8,15.2 11.2,13.8"),
        ("el_diac", "다이악", "Diac", "L 0,0 9.5,0/L 15.5,0 25,0/L 9.5,-8 9.5,8/L 15.5,-8 15.5,8/G 9.5,7 9.5,1 15.5,4/G 15.5,-7 15.5,-1 9.5,-4"),
        ("el_triac", "트라이악", "Triac", "L 0,0 9.5,0/L 15.5,0 25,0/L 9.5,-8 9.5,8/L 15.5,-8 15.5,8/G 9.5,7 9.5,1 15.5,4/G 15.5,-7 15.5,-1 9.5,-4/L 15.5,-5 20,-10"),
        ("el_bridge", "브리지 정류기", "Bridge rectifier", "G 0,-12 12,0 0,12 -12,0/L 12,0 18,0/L -12,0 -18,0/L 0,12 0,18/L 0,-12 0,-18/G -3,-2.6 -3,2.6 2.4,0/L 2.4,-2.6 2.4,2.6/L -6,0 6,0"),
        ("el_dualcc", "공통 캐소드 다이오드", "Dual diode, common cathode", "L 0,6 5,6/G 5,2.5 5,9.5 11,6/L 11,2.5 11,9.5/L 11,6 16,6 16,-6 11,-6/L 0,-6 5,-6/G 5,-9.5 5,-2.5 11,-6/L 11,-9.5 11,-2.5/L 16,0 22,0"),
        ("el_dualca", "공통 애노드 다이오드", "Dual diode, common anode", "L 22,6 17,6/G 11,2.5 11,9.5 17,6/L 17,2.5 17,9.5/L 11,6 6,6 6,-6 11,-6/L 22,-6 17,-6/G 11,-9.5 11,-2.5 17,-6/L 17,-9.5 17,-2.5/L 0,0 6,0"),
        ("el_segment", "7세그먼트 표시기", "Seven-segment display", "R 0,0 14,20/G 4,17 5,16.2 9.5,16.2 10.5,17 9.5,17.8 5,17.8/G 4,10 5,9.2 9.5,9.2 10.5,10 9.5,10.8 5,10.8/G 3.4,3 4.4,2.2 8.9,2.2 9.9,3 8.9,3.8 4.4,3.8/L 3.6,16 3.4,11/L 3.2,9 3,4/L 10.8,16 10.6,11/L 10.4,9 10.2,4/C 12,3 0.7"),
    ]);
    let npn = "L 0,0 7,0/L 7,-5 7,5/L 7,2 14,7 14,12/L 7,-2 14,-7 14,-12/";
    let (arrow_n, arrow_p) = ("F 14,-7 11.2,-6.3 12.6,-4.4", "F 7,-2 9.8,-2.7 8.4,-4.6");
    let fet = "L 0,-4 6,-4/L 6,-5 6,5/L 14,12 14,4 8,4/L 14,-12 14,-4 8,-4/";
    let transistors = [
        ("transistor".to_string(), "트랜지스터 NPN".to_string(), "Transistor NPN".to_string(), format!("C 10,0 8/{npn}{arrow_n}")),
        ("el_pnp".into(), "트랜지스터 PNP".into(), "Transistor PNP".into(), format!("C 10,0 8/{npn}{arrow_p}")),
        ("el_npn0".into(), "트랜지스터 NPN (원 없음)".into(), "Transistor NPN, no circle".into(), format!("{npn}{arrow_n}")),
        ("el_pnp0".into(), "트랜지스터 PNP (원 없음)".into(), "Transistor PNP, no circle".into(), format!("{npn}{arrow_p}")),
        ("el_photonpn".into(), "포토 트랜지스터 NPN".into(), "Phototransistor NPN".into(), format!("C 10,0 8/L 7,-5 7,5/L 7,2 14,7 14,12/L 7,-2 14,-7 14,-12/{arrow_n}/L -4,8 1,5/F 1,5 -1.6,5.4 -0.6,7.1/L -4,3 1,0/F 1,0 -1.6,0.4 -0.6,2.1")),
        ("el_photopnp".into(), "포토 트랜지스터 PNP".into(), "Phototransistor PNP".into(), format!("C 10,0 8/L 7,-5 7,5/L 7,2 14,7 14,12/L 7,-2 14,-7 14,-12/{arrow_p}/L -4,8 1,5/F 1,5 -1.6,5.4 -0.6,7.1/L -4,3 1,0/F 1,0 -1.6,0.4 -0.6,2.1")),
        ("el_darlington".into(), "달링턴 트랜지스터 NPN".into(), "Darlington transistor NPN".into(), "L 0,4 5,4/L 5,0 5,8/L 5,6 9,9 18,9/L 5,2 9,-1 12,-1/L 12,-5 12,3/L 12,1 18,5 18,14/L 12,-3 18,-7 18,-12/F 18,-7 15.3,-6.4 16.6,-4.5/F 9,-1 6.5,-0.3 7.7,1.4".into()),
        ("el_njfet".into(), "접합형 FET N채널".into(), "JFET N-channel".into(), "C 10,0 8/L 0,-3 8,-3/F 8,-3 5.4,-4 5.4,-2/L 8,-5 8,5/L 8,4 14,4 14,12/L 8,-4 14,-4 14,-12".into()),
        ("el_pjfet".into(), "접합형 FET P채널".into(), "JFET P-channel".into(), "C 10,0 8/L 0,-3 8,-3/F 4,-3 6.6,-4 6.6,-2/L 8,-5 8,5/L 8,4 14,4 14,12/L 8,-4 14,-4 14,-12".into()),
        ("el_nmos".into(), "MOSFET N채널 증가형".into(), "MOSFET N-channel, enhancement".into(), format!("C 10,0 9/{fet}L 8,2.6 8,5.4/L 8,-1.4 8,1.4/L 8,-5.4 8,-2.6/L 8,0 14,0 14,-4/F 8.4,0 11,1 11,-1")),
        ("el_pmos".into(), "MOSFET P채널 증가형".into(), "MOSFET P-channel, enhancement".into(), format!("C 10,0 9/{fet}L 8,2.6 8,5.4/L 8,-1.4 8,1.4/L 8,-5.4 8,-2.6/L 8,0 14,0 14,-4/F 13.6,0 11,1 11,-1")),
        ("el_nmosd".into(), "MOSFET N채널 공핍형".into(), "MOSFET N-channel, depletion".into(), format!("C 10,0 9/{fet}L 8,-5.4 8,5.4/L 8,0 14,0 14,-4/F 8.4,0 11,1 11,-1")),
        ("el_pmosd".into(), "MOSFET P채널 공핍형".into(), "MOSFET P-channel, depletion".into(), format!("C 10,0 9/{fet}L 8,-5.4 8,5.4/L 8,0 14,0 14,-4/F 13.6,0 11,1 11,-1")),
        ("el_igbt".into(), "IGBT N채널".into(), "IGBT N-channel".into(), "C 10,0 9/L 0,-4 5.4,-4/L 5.4,-5 5.4,5/L 7.4,-5.4 7.4,5.4/L 7.4,2 14,7 14,12/L 7.4,-2 14,-7 14,-12/F 14,-7 11.2,-6.3 12.6,-4.4".into()),
        ("el_igbtp".into(), "IGBT P채널".into(), "IGBT P-channel".into(), "C 10,0 9/L 0,-4 5.4,-4/L 5.4,-5 5.4,5/L 7.4,-5.4 7.4,5.4/L 7.4,2 14,7 14,12/L 7.4,-2 14,-7 14,-12/F 7.4,-2 10.2,-2.7 8.8,-4.6".into()),
        ("el_ujt".into(), "단접합 트랜지스터".into(), "Unijunction transistor".into(), "C 10,0 8/L 8,-5 8,5/L 8,4 14,4 14,12/L 8,-4 14,-4 14,-12/L 0,5 3,5 8,0/F 8,0 5.5,1.1 6.9,2.5".into()),
        ("el_opto".into(), "포토 커플러 (트랜지스터)".into(), "Optocoupler, transistor".into(), "R 0,-10 26,10/L -5,7 5,7 5,-7 -5,-7/G 1.5,3 8.5,3 5,-3/L 1.5,-3 8.5,-3/L 10,2 14,2/F 14,2 11.8,2.9 11.8,1.1/L 10,-2 14,-2/F 14,-2 11.8,-1.1 11.8,-2.9/L 17,-5 17,5/L 17,2 22,7 31,7/L 17,-2 22,-7 31,-7/F 22,-7 19.3,-5.8 20.9,-4.2".into()),
        ("el_optotriac".into(), "포토 커플러 (트라이악)".into(), "Optocoupler, triac".into(), "R 0,-10 28,10/L -5,7 5,7 5,-7 -5,-7/G 1.5,3 8.5,3 5,-3/L 1.5,-3 8.5,-3/L 10,2 14,2/F 14,2 11.8,2.9 11.8,1.1/L 10,-2 14,-2/F 14,-2 11.8,-1.1 11.8,-2.9/L 16,3 26,3/L 16,-3 26,-3/G 17,3 21,3 19,-3/G 21,-3 25,-3 23,3/L 21,3 21,7 33,7/L 21,-3 21,-7 33,-7".into()),
        ("el_optogate".into(), "포토 인터럽터".into(), "Slotted optical switch".into(), "L 10,-10 0,-10 0,10 10,10 10,-10/L 16,-10 16,10 26,10 26,-10 16,-10/L -5,7 5,7 5,-7 -5,-7/G 1.5,3 8.5,3 5,-3/L 1.5,-3 8.5,-3/L 11,0 15,0/F 15,0 12.8,0.9 12.8,-0.9/L 19,-5 19,5/L 19,2 24,7 31,7/L 19,-2 24,-7 31,-7".into()),
    ].map(|t| item(t.0, t.1, t.2, t.3));
    let round = |s: &str| format!("L 0,0 5,0/L 21,0 26,0/C 13,0 8/{s}");
    let sources = [("el_ac", "교류 전원", "AC source", "S 8.5,0 10.8,3.6 13,0 15.2,-3.6 17.5,0"), ("el_dc", "직류 전원", "DC source", "L 9,1.5 17,1.5/-L 9,-1.5 17,-1.5"), ("el_isource", "전류원", "Current source", "L 8,0 18,0/F 18,0 14.6,1.4 14.6,-1.4"), ("el_vsource", "전압원", "Voltage source", "T 9.5,0 4 +/T 16.5,0 4 -"), ("el_pulse", "구형파 발생기", "Pulse generator", "L 8.5,-3 11,-3 11,3 15,3 15,-3 17.5,-3"), ("el_saw", "톱니파 발생기", "Sawtooth generator", "L 8.5,-3 13,3 13,-3 17.5,3")].map(|s| item(s.0, s.1, s.2, round(s.3)));
    let meters = [("v", "전압계", "Voltmeter", "V"), ("a", "전류계", "Ammeter", "A"), ("ma", "밀리암페어계", "Milliammeter", "mA"), ("w", "전력계", "Wattmeter", "W"), ("ohm", "저항계", "Ohmmeter", "Ω"), ("hz", "주파수계", "Frequency meter", "Hz"), ("cos", "역률계", "Power factor meter", "cosφ"), ("var", "무효 전력계", "Varmeter", "var"), ("m", "전동기 (직렬)", "Motor, in line", "M"), ("g", "발전기", "Generator", "G"), ("t", "온도 센서", "Temperature sensor", "t°")].map(|(id, ko, en, t)| item(format!("el_meter_{id}"), ko, en, round(&format!("T 13,0 {} {t}", if t.len() > 3 { 4.5 } else { 6.5 }))));
    let supply = list(&[
        ("battery", "전지", "Battery", "L 0,0 10,0/L 10,-6 10,6/L 13,-3 13,3/L 13,0 25,0/T 7,8 4 +"),
        ("el_battery3", "전지 (여러 셀)", "Battery of cells", "L 0,0 6,0/L 6,-6 6,6/L 8.5,-3 8.5,3/-L 8.5,0 15,0/L 15,-6 15,6/L 17.5,-3 17.5,3/L 17.5,0 25,0/T 3,8 4 +"),
        ("el_solar", "태양 전지", "Solar cell", "L 0,0 11,0/L 11,-6 11,6/L 14,-3 14,3/L 14,0 25,0/C 12.5,0 8/L 3,14 8,9/F 8,9 5.7,9.9 7.1,11.3/L 8,16 13,11/F 13,11 10.7,11.9 12.1,13.3"),
        ("el_vcvs", "제어 전압원", "Controlled voltage source", "L 0,0 5,0/L 21,0 26,0/G 5,0 13,8 21,0 13,-8/T 9.5,0 4 +/T 16.5,0 4 -"),
        ("el_vccs", "제어 전류원", "Controlled current source", "L 0,0 5,0/L 21,0 26,0/G 5,0 13,8 21,0 13,-8/L 8,0 18,0/F 18,0 14.6,1.4 14.6,-1.4"),
        ("ground", "접지", "Earth", "L 0,0 0,-6/L -6,-6 6,-6/L -4,-8 4,-8/L -2,-10 2,-10"),
        ("el_protective", "보호 접지", "Protective earth", "L 0,6 0,-3/L -5,-3 5,-3/L -3.4,-4.8 3.4,-4.8/L -1.6,-6.6 1.6,-6.6/C 0,-1.5 7.5"),
        ("el_chassis", "프레임 접지", "Chassis ground", "L 0,0 0,-6/L -6,-6 6,-6/L -6,-6 -8,-10/L 0,-6 -2,-10/L 6,-6 4,-10"),
        ("el_signal", "신호 접지", "Signal ground", "L 0,0 0,-6/G -5,-6 5,-6 0,-11"),
        ("el_plus", "양 전원", "Positive supply", "L 0,0 0,6/L -4,6 4,6/T 0,10 4 +V"),
        ("el_minus", "음 전원", "Negative supply", "L 0,0 0,-6/L -4,-6 4,-6/T 0,-10 4 -V"),
        ("lamp", "전등", "Lamp", "C 0,0 5/L -3.5355,-3.5355 3.5355,3.5355/L -3.5355,3.5355 3.5355,-3.5355"),
        ("el_neon", "네온 램프", "Neon lamp", "L 0,0 9,0/L 16,0 25,0/C 12.5,0 7/L 9,-3.5 9,3.5/L 16,-3.5 16,3.5/F 12.2,-3.8 12.8,-3.8 12.8,-3.2 12.2,-3.2"),
        ("motor", "전동기", "Motor", "C 0,0 8/T 0,0 7 M/L 0,8 0,14"),
        ("fuse", "퓨즈", "Fuse", "L 0,0 25,0/R 5,-2.5 20,2.5"),
        ("el_ptcfuse", "복귀형 퓨즈", "Resettable fuse", "L 0,0 25,0/R 5,-2.5 20,2.5/L 3,-6 8,-6 18,6"),
        ("el_thermalfuse", "온도 퓨즈", "Thermal fuse", "L 0,0 5,0/L 20,0 25,0/R 5,-2.5 20,2.5/S 5,0 9,2 12.5,0 16,-2 20,0/T 12.5,6 3.5 t°"),
        ("el_arrester", "피뢰기", "Surge arrester", "L 0,0 9,0/L 16,0 25,0/R 4,-5 21,5/F 11,0 8,-1.6 8,1.6/L 16,-3 16,3/L 14,-3 14,3"),
        ("el_gastube", "가스 방전관", "Gas discharge tube", "L 0,0 9,0/L 16,0 25,0/C 12.5,0 8/F 11.6,0 8.4,-2 8.4,2/F 13.4,0 16.6,-2 16.6,2/C 12.5,-5.6 0.6"),
        ("switch", "스위치", "Switch", "L 0,0 6,0/C 7,0 1/L 7.8,0.6 18,6/C 18,0 1/L 19,0 25,0"),
    ]);
    let left = "A 0,8 2 270 90/A 0,4 2 270 90/A 0,0 2 270 90/A 0,-4 2 270 90/L 0,10 -8,10/L 0,-6 -8,-6/";
    let right = "A 10,8 2 90 270/A 10,4 2 90 270/A 10,0 2 90 270/A 10,-4 2 90 270/L 10,10 18,10/L 10,-6 18,-6/";
    let trans = [("air", "변압기", "Transformer", ""), ("iron", "철심 변압기", "Transformer with iron core", "L 4.3,10 4.3,-6/L 5.7,10 5.7,-6"), ("ferrite", "페라이트 변압기", "Transformer with ferrite core", "-L 4.3,10 4.3,-6/-L 5.7,10 5.7,-6"), ("tap", "중간 탭 변압기", "Centre-tapped transformer", "L 4.3,10 4.3,-6/L 5.7,10 5.7,-6/L 10,2 18,2"), ("tap2", "양쪽 중간 탭 변압기", "Transformer, both sides tapped", "L 4.3,10 4.3,-6/L 5.7,10 5.7,-6/L 10,2 18,2/L 0,2 -8,2"), ("shield", "차폐 변압기", "Shielded transformer", "-L 5,11 5,-8/L 5,-8 5,-10/L 2.5,-10 7.5,-10"), ("dot", "극성 표시 변압기", "Transformer with polarity marks", "L 4.3,10 4.3,-6/L 5.7,10 5.7,-6/C -2.5,7.6 0.6/C 12.5,7.6 0.6")].map(|t| item(format!("el_tr_{}", t.0), t.1, t.2, format!("{left}{right}{}", t.3).trim_end_matches('/').to_string()));
    let trans2 = list(&[
        ("el_tr_auto", "단권 변압기", "Autotransformer", "A 0,8 2 270 90/A 0,4 2 270 90/A 0,0 2 270 90/A 0,-4 2 270 90/L 0,10 -8,10/L 0,-6 -8,-6/L 0,-6 10,-6/L 2,3 10,3/F 2,3 4.4,4 4.4,2"),
        ("el_tr_circle", "변압기 (단선도)", "Transformer, one-line", "C 0,4 6/C 0,-4 6/L 0,10 0,16/L 0,-10 0,-16"),
        ("el_tr_three", "3권선 변압기 (단선도)", "Three-winding transformer, one-line", "C 0,4 6/C -4.5,-4 6/C 4.5,-4 6/L 0,10 0,16/L -4.5,-10 -4.5,-16/L 4.5,-10 4.5,-16"),
        ("el_ct", "변류기", "Current transformer", "L 0,12 0,-12/C 0,0 5/L 5,1.4 12,1.4/L 5,-1.4 12,-1.4"),
    ]);
    let sound = list(&[
        ("el_speaker", "스피커", "Loudspeaker", "R 0,-3.5 5,3.5/L 5,3.5 11,9 11,-9 5,-3.5/L 0,1.8 -6,1.8/L 0,-1.8 -6,-1.8"),
        ("el_mic", "마이크", "Microphone", "C 5,0 5/L 10,-6 10,6/L -5,2 1,2/L -5,-2 1,-2"),
        ("el_buzzer", "부저", "Buzzer", "A 0,0 6 270 90/L 0,-6 0,6/L 0,2.5 -6,2.5/L 0,-2.5 -6,-2.5"),
        ("el_bell", "벨", "Bell", "A 0,0 7 0 180/L -7,0 7,0/L -3,0 -3,-6/L 3,0 3,-6"),
        ("el_siren", "사이렌", "Siren", "G -7,0 7,0 4,7 -4,7/L -3,0 -3,-6/L 3,0 3,-6"),
        ("el_piezo", "압전 소자", "Piezo element", "L 0,0 9,0/L 16,0 25,0/L 9,-5 9,5/L 16,-5 16,5/R 10.5,-7 14.5,7"),
        ("el_crystal", "수정 진동자", "Crystal", "L 0,0 9,0/L 9,-4 9,4/R 11,-5.5 14,5.5/L 16,-4 16,4/L 16,0 25,0"),
        ("el_resonator", "세라믹 공진기", "Ceramic resonator", "L 0,0 9,0/L 9,-4 9,4/R 11,-5.5 14,5.5/L 16,-4 16,4/L 16,0 25,0/L 12.5,-5.5 12.5,-12"),
        ("el_headphone", "헤드폰", "Headphones", "A 0,0 9 0 180/R -11,-7 -7,0/R 7,-7 11,0"),
        ("el_antenna", "안테나", "Antenna", "L 0,0 0,12/L 0,7 -5,12/L 0,7 5,12"),
        ("el_dipole", "다이폴 안테나", "Dipole antenna", "L -1.5,0 -1.5,10 -11,10/L 1.5,0 1.5,10 11,10"),
        ("el_loop", "루프 안테나", "Loop antenna", "L -1.5,0 -1.5,3 -7,8.5 0,15.5 7,8.5 1.5,3 1.5,0"),
    ]);
    let amps = [("opamp", "연산 증폭기", "Operational amplifier", "T 3.5,4 4 -/T 3.5,-4 4 +"), ("opampflip", "연산 증폭기 (+ 위)", "Operational amplifier, + above", "T 3.5,4 4 +/T 3.5,-4 4 -"), ("opamppower", "연산 증폭기 (전원 핀)", "Operational amplifier with supply", "T 3.5,4 4 -/T 3.5,-4 4 +/L 9,4.8 9,12/L 9,-4.8 9,-12"), ("comparator", "비교기", "Comparator", "T 3.5,4 4 -/T 3.5,-4 4 +/L 6,-1.5 8,-1.5 8,1.5 10,1.5"), ("fullydiff", "차동 출력 증폭기", "Fully differential amplifier", "T 3.5,4 4 +/T 3.5,-4 4 -/L 12,3.2 24,3.2/L 12,-3.2 24,-3.2")].map(|a| item(format!("el_{}", a.0), a.1, a.2, format!("G 0,-10 0,10 18,0/L -6,4 0,4/L -6,-4 0,-4/L 18,0 24,0/{}", a.3)));
    let wires = list(&[
        ("el_node", "접속점", "Junction", "L -8,0 8,0/L 0,-8 0,0/D 0,0 1"),
        ("el_cross", "교차 (접속 안 함)", "Crossing, not joined", "L -8,0 -2,0/A 0,0 2 0 180/L 2,0 8,0/L 0,-8 0,8"),
        ("el_nc", "연결 안 함", "No connection", "L -8,0 0,0/L -1.5,-1.5 1.5,1.5/L -1.5,1.5 1.5,-1.5"),
        ("el_testpoint", "시험점", "Test point", "L 0,0 0,6/C 0,8 2"),
        ("el_terminal", "단자", "Terminal", "L -8,0 -1.4,0/C 0,0 1.4"),
        ("el_plugpin", "플러그 핀", "Plug pin", "L -8,0 0,0/F 0,-0.8 6,-0.8 6,0.8 0,0.8"),
        ("el_socketpin", "소켓 핀", "Socket pin", "L 8,0 3,0/A 0,0 3 270 90"),
        ("el_pair", "플러그와 소켓", "Plug and socket", "L -10,0 -3,0/F -3,-0.8 2,-0.8 2,0.8 -3,0.8/A 1,0 3 270 90/L 4,0 11,0"),
        ("el_coax", "동축 커넥터", "Coaxial connector", "C 0,0 5/C 0,0 1.2/L -12,0 -1.2,0/L 0,-5 0,-9/L -3,-9 3,-9"),
        ("el_jack", "이어폰 잭", "Audio jack", "R 0,-7 3,7/L 3,5 14,5/L 3,-5 7,-5 9,-2.5 11,-5 18,-5/L 14,5 18,5"),
        ("el_twisted", "꼬인 전선", "Twisted pair", "S 0,2 4,2 7,0 10,-2 13,0 16,2 20,2/S 0,-2 4,-2 7,0 10,2 13,0 16,-2 20,-2"),
        ("el_shieldwire", "차폐 전선", "Shielded wire", "L -10,0 10,0/-C 0,0 4/L 0,-4 0,-9/L -3,-9 3,-9"),
        ("el_bus", "버스선", "Bus", "L 0,0 20,0/L 8,-3 12,3/T 15,4 3.5 8"),
    ]);
    Group { id: "electronics", field: "electric", ko: "전자 회로 기호", en: "Electronic symbols", sets: vec![set("저항과 콘덴서", "Resistors and capacitors", caps.into_iter().chain(resistors)), set("코일과 변압기", "Coils and transformers", coils.into_iter().chain(bead).chain(trans).chain(trans2)), set("다이오드", "Diodes", diodes.into_iter().chain(diodes2)), set("트랜지스터", "Transistors", transistors), set("전원과 보호", "Supplies and protection", sources.into_iter().chain(supply)), set("계기", "Meters", meters), set("증폭기", "Amplifiers", amps), set("소리와 진동", "Sound and oscillation", sound), set("배선과 단자", "Wires and terminals", wires)] }
}

/// A box with pins: names on the left and the right, `>` before a name: a clock, `!`: a circle on the pin.
fn chip(title: &str, left: &[&str], right: &[&str]) -> String {
    let rows = left.len().max(right.len()) as f64;
    let (w, h) = (24.0f64.max(title.chars().count() as f64 * 2.6 + 6.0), rows * 5.0 + 8.0);
    let mut s = format!("R 0,0 {w},{h}");
    if !title.is_empty() { s += &format!("/T {},{} 3.2 {title}", r3(w / 2.0), h - 3.4); }
    for (names, x, d) in [(left, 0.0, -1.0), (right, w, 1.0)] {
        for (i, n) in names.iter().enumerate() {
            let y = h - 9.0 - 5.0 * i as f64;
            if n.is_empty() { continue; }
            let ball = n.contains('!');
            let clock = n.contains('>');
            let n = n.trim_matches(['!', '>']);
            if ball { s += &format!("/C {},{y} 0.8", x + d * 0.8); }
            s += &format!("/L {},{y} {},{y}", x + d * if ball { 1.6 } else { 0.0 }, x + d * 6.0);
            if clock { s += &format!("/L {x},{} {},{y} {x},{}", y + 1.5, x - d * 2.4, y - 1.5); }
            if !n.is_empty() { s += &format!("/T {},{y} 2.4 {n}", r3(x - d * (if clock { 3.4 } else { 1.2 } + n.chars().count() as f64 * 0.85))); }
        }
    }
    s
}
fn logic() -> Group {
    let kinds = [("and", "AND"), ("nand", "NAND"), ("or", "OR"), ("nor", "NOR"), ("xor", "XOR"), ("xnor", "XNOR")];
    let gates = kinds.into_iter().flat_map(|k| [2usize, 3, 4, 8].map(|n| (k, n))).filter(|(k, n)| *n == 2 || !k.0.starts_with('x')).map(|((id, t), n)| {
        let not = id.starts_with('n') || id == "xnor";
        let and = id.ends_with("and");
        let h = if n == 8 { 10.0 } else { 6.0 };
        let mut s = if and { format!("L {c},{h} 0,{h} 0,-{h} {c},-{h}/A {c},0 {h} 270 90", c = 14.0 - h) } else { format!("S 0,{h} 2,0 0,-{h}/S 0,{h} 8,{} 14,0/S 0,-{h} 8,-{} 14,0", r3(h * 0.72), r3(h * 0.72)) };
        if id.starts_with('x') { s += &format!("/S -2,{h} 0,0 -2,-{h}"); }
        for i in 0..n { let y = r3(h * 0.72 * (1.0 - 2.0 * i as f64 / (n as f64 - 1.0))); let x = if and { 0.0 } else { r3(2.0 * (1.0 - (y / h).powi(2)) - if id.starts_with('x') { 2.0 } else { 0.0 }) }; s += &format!("/L -7,{y} {x},{y}"); }
        s += if not { "/C 15,0 1/L 16,0 22,0" } else { "/L 14,0 22,0" };
        item(format!("logic_{id}{n}"), format!("{t} 게이트, 입력 {n}개"), format!("{t} gate, {n} inputs"), s)
    });
    let iec = [("and", "&", false), ("nand", "&", true), ("or", "≥1", false), ("nor", "≥1", true), ("xor", "=1", false), ("xnor", "=1", true)].into_iter().flat_map(|k| [2usize, 3, 4].map(|n| (k, n))).filter(|(k, n)| *n == 2 || !k.0.starts_with('x')).map(|((id, t, not), n)| { let pins: String = (0..n).map(|i| { let y = r3(6.5 - 13.0 * i as f64 / (n as f64 - 1.0)); format!("/L -6,{y} 0,{y}") }).collect(); item(format!("logic_iec_{id}{n}"), format!("{} 게이트 (사각형), 입력 {n}개", id.to_uppercase()), format!("{} gate, rectangular, {n} inputs", id.to_uppercase()), format!("R 0,-9 12,9/T 6,5 4 {t}{pins}/{}", if not { "C 13,0 1/L 14,0 20,0" } else { "L 12,0 20,0" })) });
    let one = [("buffer", "버퍼", "Buffer", "L 12,0 20,0"), ("not", "NOT 게이트", "NOT gate", "C 13,0 1/L 14,0 20,0"), ("tri", "3상태 버퍼", "Three-state buffer", "L 12,0 20,0/L 6,3 6,10"), ("trinot", "3상태 인버터", "Three-state inverter", "C 13,0 1/L 14,0 20,0/L 6,3 6,10"), ("trilow", "3상태 버퍼 (낮음 유효)", "Three-state buffer, active low", "L 12,0 20,0/C 6,4 1/L 6,5 6,10"), ("schmitt", "슈미트 트리거 버퍼", "Schmitt trigger buffer", "L 12,0 20,0/L 1.6,-1.6 5,-1.6 5,1.6 7,1.6/L 3.4,-1.6 3.4,1.6 5,1.6"), ("schmittnot", "슈미트 트리거 인버터", "Schmitt trigger inverter", "C 13,0 1/L 14,0 20,0/L 1.6,-1.6 5,-1.6 5,1.6 7,1.6/L 3.4,-1.6 3.4,1.6 5,1.6"), ("opencollector", "오픈 컬렉터 버퍼", "Open-collector buffer", "L 12,0 20,0/G 3,0 4.6,1.6 6.2,0 4.6,-1.6/L 3,-2 6.2,-2")].map(|b| item(format!("logic_{}", b.0), b.1, b.2, format!("G 0,-6 0,6 12,0/L -7,0 0,0/{}", b.3)));
    let boxes: [(&str, &str, &str, &str, &[&str], &[&str]); 50] = [
        ("dff", "D 플립플롭", "D flip-flop", "", &["D", ">"], &["Q", "Q!"]),
        ("dffsr", "D 플립플롭 (세트, 리셋)", "D flip-flop with set and reset", "", &["S!", "D", ">", "R!"], &["", "Q", "Q!"]),
        ("jkff", "JK 플립플롭", "JK flip-flop", "", &["J", ">", "K"], &["Q", "", "Q!"]),
        ("jkffsr", "JK 플립플롭 (세트, 리셋)", "JK flip-flop with set and reset", "", &["S!", "J", ">", "K", "R!"], &["", "Q", "", "Q!"]),
        ("tff", "T 플립플롭", "T flip-flop", "", &["T", ">"], &["Q", "Q!"]),
        ("srlatch", "SR 래치", "SR latch", "", &["S", "R"], &["Q", "Q!"]),
        ("dlatch", "D 래치", "D latch", "", &["D", "EN"], &["Q", "Q!"]),
        ("mux2", "멀티플렉서 2:1", "Multiplexer 2:1", "MUX", &["0", "1", "S"], &["Y"]),
        ("mux4", "멀티플렉서 4:1", "Multiplexer 4:1", "MUX", &["0", "1", "2", "3", "S0", "S1"], &["Y"]),
        ("mux8", "멀티플렉서 8:1", "Multiplexer 8:1", "MUX", &["0", "1", "2", "3", "4", "5", "6", "7", "S0", "S1", "S2"], &["Y"]),
        ("demux4", "디멀티플렉서 1:4", "Demultiplexer 1:4", "DEMUX", &["D", "S0", "S1"], &["0", "1", "2", "3"]),
        ("demux8", "디멀티플렉서 1:8", "Demultiplexer 1:8", "DEMUX", &["D", "S0", "S1", "S2"], &["0", "1", "2", "3", "4", "5", "6", "7"]),
        ("dec24", "디코더 2-4", "Decoder 2 to 4", "DEC", &["A0", "A1", "EN!"], &["0", "1", "2", "3"]),
        ("dec38", "디코더 3-8", "Decoder 3 to 8", "DEC", &["A0", "A1", "A2", "E1!", "E2!", "E3"], &["0!", "1!", "2!", "3!", "4!", "5!", "6!", "7!"]),
        ("dec7", "7세그먼트 디코더", "Seven-segment decoder", "BCD-7", &["A", "B", "C", "D"], &["a", "b", "c", "d", "e", "f", "g"]),
        ("enc42", "인코더 4-2", "Encoder 4 to 2", "ENC", &["0", "1", "2", "3"], &["A0", "A1", "V"]),
        ("enc83", "우선순위 인코더 8-3", "Priority encoder 8 to 3", "PRI", &["0", "1", "2", "3", "4", "5", "6", "7"], &["A0", "A1", "A2", "GS"]),
        ("halfadder", "반가산기", "Half adder", "HA", &["A", "B"], &["S", "C"]),
        ("fulladder", "전가산기", "Full adder", "FA", &["A", "B", "Ci"], &["S", "Co"]),
        ("adder4", "4비트 가산기", "4-bit adder", "ADD", &["A0", "A1", "A2", "A3", "B0", "B1", "B2", "B3", "Ci"], &["S0", "S1", "S2", "S3", "Co"]),
        ("cmp4", "4비트 크기 비교기", "4-bit comparator", "COMP", &["A0", "A1", "A2", "A3", "B0", "B1", "B2", "B3"], &["A>B", "A=B", "A<B"]),
        ("alu", "연산 장치", "Arithmetic logic unit", "ALU", &["A", "B", "OP", "Ci"], &["F", "Co", "Z", "N"]),
        ("parity", "패리티 발생기", "Parity generator", "2k", &["A", "B", "C", "D", "E", "F", "G", "H"], &["EVEN", "ODD"]),
        ("cnt4", "4비트 카운터", "4-bit counter", "CTR", &[">", "EN", "R!"], &["Q0", "Q1", "Q2", "Q3", "CO"]),
        ("cntud", "업다운 카운터", "Up/down counter", "CTR", &["UP>", "DN>", "LD!", "R"], &["Q0", "Q1", "Q2", "Q3"]),
        ("cntdec", "10진 카운터", "Decade counter", "CTR10", &[">", "EN", "R!"], &["QA", "QB", "QC", "QD", "CO"]),
        ("ripple", "리플 카운터 12비트", "Ripple counter, 12-bit", "CTR12", &[">", "R"], &["Q1", "Q4", "Q5", "Q6", "Q7", "Q8", "Q12"]),
        ("shiftsp", "시프트 레지스터 (직렬-병렬)", "Shift register, serial to parallel", "SRG8", &["D", ">", "R!"], &["Q0", "Q1", "Q2", "Q3", "Q4", "Q5", "Q6", "Q7"]),
        ("shiftps", "시프트 레지스터 (병렬-직렬)", "Shift register, parallel to serial", "SRG8", &["P0", "P1", "P2", "P3", "P4", "P5", "P6", "P7", "LD!", ">"], &["Q", "Q!"]),
        ("reg8", "8비트 레지스터", "8-bit register", "REG", &["D0", "D1", "D2", "D3", "D4", "D5", "D6", "D7", ">", "OE!"], &["Q0", "Q1", "Q2", "Q3", "Q4", "Q5", "Q6", "Q7"]),
        ("latch8", "8비트 래치", "8-bit latch", "LATCH", &["D0", "D1", "D2", "D3", "D4", "D5", "D6", "D7", "LE", "OE!"], &["Q0", "Q1", "Q2", "Q3", "Q4", "Q5", "Q6", "Q7"]),
        ("bus8", "버스 송수신기", "Bus transceiver", "BUS", &["A0", "A1", "A2", "A3", "A4", "A5", "A6", "A7", "DIR", "OE!"], &["B0", "B1", "B2", "B3", "B4", "B5", "B6", "B7"]),
        ("ram", "램", "RAM", "RAM", &["A", "CS!", "WE!", "OE!"], &["DQ"]),
        ("rom", "롬", "ROM", "ROM", &["A", "CS!", "OE!"], &["Q"]),
        ("fifo", "FIFO 메모리", "FIFO memory", "FIFO", &["D", "WR>", "RD>", "R!"], &["Q", "FULL", "EMPTY"]),
        ("adc", "A/D 변환기", "A/D converter", "A∕D", &["IN", "REF", ">", "CS!"], &["D0", "D1", "D2", "D3", "D4", "D5", "D6", "D7"]),
        ("dac", "D/A 변환기", "D/A converter", "D∕A", &["D0", "D1", "D2", "D3", "D4", "D5", "D6", "D7", "REF"], &["OUT"]),
        ("timer555", "타이머 IC", "Timer IC", "TIMER", &["TRIG", "THR", "DIS", "R!", "CV"], &["OUT", "VCC", "GND"]),
        ("mono", "단안정 멀티바이브레이터", "Monostable", "1 shot", &["A!", "B", "RC", "R!"], &["Q", "Q!"]),
        ("osc", "발진기 모듈", "Oscillator module", "OSC", &["EN", "GND"], &["VCC", "OUT"]),
        ("pll", "위상 고정 루프", "Phase-locked loop", "PLL", &["REF", "FB"], &["OUT", "LOCK"]),
        ("mcu", "마이크로컨트롤러", "Microcontroller", "MCU", &["VCC", "GND", "R!", "X1", "X2", "RX", "TX"], &["P0", "P1", "P2", "P3", "SDA", "SCL", "PWM"]),
        ("cpu", "프로세서", "Processor", "CPU", &["CLK>", "R!", "INT", "HOLD"], &["A", "D", "RD!", "WR!"]),
        ("uart", "직렬 통신기", "Serial interface", "UART", &["D", "WR!", "RD!", ">"], &["TX", "RX", "RTS", "CTS"]),
        ("flash", "직렬 플래시", "Serial flash", "FLASH", &["CS!", "SCK>", "SI", "WP!"], &["SO", "VCC", "GND"]),
        ("eeprom", "직렬 EEPROM", "Serial EEPROM", "EEPROM", &["A0", "A1", "A2", "GND"], &["VCC", "WP", "SCL", "SDA"]),
        ("regulator", "3단자 정전압기", "Voltage regulator", "REG", &["IN"], &["OUT", "GND"]),
        ("dcdc", "DC-DC 변환기", "DC-DC converter", "DC-DC", &["VIN", "EN", "GND"], &["SW", "FB", "VOUT"]),
        ("rs485", "차동 송수신기", "Differential transceiver", "XCVR", &["RO", "RE!", "DE", "DI"], &["A", "B"]),
        ("hbridge", "모터 구동기 (H 브리지)", "Motor driver (H bridge)", "DRV", &["IN1", "IN2", "EN", "VM"], &["OUT1", "OUT2", "FLT!"]),
    ];
    let boxes = boxes.into_iter().map(|(id, ko, en, t, l, r)| item(format!("logic_{id}"), ko.replace('/', "∕"), en.replace('/', "∕"), chip(t, l, r)));
    let ladder = list(&[
        ("lad_no", "래더 a접점", "Ladder contact, open", "L 0,0 8,0/L 8,-5 8,5/L 14,-5 14,5/L 14,0 22,0"),
        ("lad_nc", "래더 b접점", "Ladder contact, closed", "L 0,0 8,0/L 8,-5 8,5/L 14,-5 14,5/L 14,0 22,0/L 7,-5 15,5"),
        ("lad_rise", "래더 상승 펄스 접점", "Ladder contact, rising edge", "L 0,0 8,0/L 8,-5 8,5/L 14,-5 14,5/L 14,0 22,0/T 11,0 4 P"),
        ("lad_fall", "래더 하강 펄스 접점", "Ladder contact, falling edge", "L 0,0 8,0/L 8,-5 8,5/L 14,-5 14,5/L 14,0 22,0/T 11,0 4 N"),
        ("lad_coil", "래더 출력 코일", "Ladder coil", "L 0,0 7,0/A 14,0 7 145 215/A 8,0 7 325 35/L 15,0 22,0"),
        ("lad_coilnot", "래더 반전 코일", "Ladder coil, negated", "L 0,0 7,0/A 14,0 7 145 215/A 8,0 7 325 35/L 15,0 22,0/L 9,-3 13,3"),
        ("lad_set", "래더 세트 코일", "Ladder coil, set", "L 0,0 7,0/A 14,0 7 145 215/A 8,0 7 325 35/L 15,0 22,0/T 11,0 4 S"),
        ("lad_reset", "래더 리셋 코일", "Ladder coil, reset", "L 0,0 7,0/A 14,0 7 145 215/A 8,0 7 325 35/L 15,0 22,0/T 11,0 4 R"),
        ("lad_jump", "래더 점프", "Ladder jump", "L 0,0 10,0/L 10,-3 16,0 10,3/L 13,-3 19,0 13,3"),
        ("lad_rails", "래더 모선", "Ladder rails", "L 0,0 0,60/L 120,0 120,60"),
    ]);
    let blocks: [(&str, &str, &str, &str, &[&str], &[&str]); 16] = [("ton", "켜짐 지연 타이머 TON", "On-delay timer TON", "TON", &["IN", "PT"], &["Q", "ET"]), ("tof", "꺼짐 지연 타이머 TOF", "Off-delay timer TOF", "TOF", &["IN", "PT"], &["Q", "ET"]), ("tp", "펄스 타이머 TP", "Pulse timer TP", "TP", &["IN", "PT"], &["Q", "ET"]), ("ctu", "업 카운터 CTU", "Up counter CTU", "CTU", &["CU>", "R", "PV"], &["Q", "CV"]), ("ctd", "다운 카운터 CTD", "Down counter CTD", "CTD", &["CD>", "LD", "PV"], &["Q", "CV"]), ("ctud", "업다운 카운터 CTUD", "Up-down counter CTUD", "CTUD", &["CU>", "CD>", "R", "LD", "PV"], &["QU", "QD", "CV"]), ("eq", "같음 비교 EQ", "Compare equal EQ", "EQ", &["EN", "IN1", "IN2"], &["OUT"]), ("ne", "다름 비교 NE", "Compare not equal NE", "NE", &["EN", "IN1", "IN2"], &["OUT"]), ("gt", "큼 비교 GT", "Compare greater GT", "GT", &["EN", "IN1", "IN2"], &["OUT"]), ("lt", "작음 비교 LT", "Compare less LT", "LT", &["EN", "IN1", "IN2"], &["OUT"]), ("add", "더하기 ADD", "Add ADD", "ADD", &["EN", "IN1", "IN2"], &["ENO", "OUT"]), ("sub", "빼기 SUB", "Subtract SUB", "SUB", &["EN", "IN1", "IN2"], &["ENO", "OUT"]), ("mul", "곱하기 MUL", "Multiply MUL", "MUL", &["EN", "IN1", "IN2"], &["ENO", "OUT"]), ("div", "나누기 DIV", "Divide DIV", "DIV", &["EN", "IN1", "IN2"], &["ENO", "OUT"]), ("move", "값 옮기기 MOVE", "Move MOVE", "MOVE", &["EN", "IN"], &["ENO", "OUT"]), ("pid", "PID 제어기", "PID controller", "PID", &["SP", "PV", "KP", "TI", "TD"], &["OUT", "ERR"])];
    let blocks = blocks.into_iter().map(|(id, ko, en, t, l, r)| item(format!("lad_{id}"), ko, en, chip(t, l, r)));
    Group { id: "logic", field: "electric", ko: "논리 회로와 래더", en: "Logic and ladder diagrams", sets: vec![set("논리 게이트", "Logic gates", gates.chain(one)), set("사각형 게이트", "Rectangular gates", iec), set("기능 블록", "Function blocks", boxes), set("래더", "Ladder diagram", ladder.into_iter().chain(blocks))] }
}

fn footprints() -> Group {
    let pad = |x: f64, y: f64, w: f64, h: f64| format!("/R {},{} {},{}", r3(x - w / 2.0), r3(y - h / 2.0), r3(x + w / 2.0), r3(y + h / 2.0));
    let drill = |x: f64, y: f64, d: f64, h: f64| format!("/C {},{} {}/C {},{} {}", r3(x), r3(y), r3(d / 2.0), r3(x), r3(y), r3(h / 2.0));
    // Two rows: pins, pitch, distance of the rows, body, pad; round pads with holes when there is no pad size.
    let rows = |id: String, name: String, n: usize, p: f64, row: f64, body: f64, size: Option<(f64, f64)>| {
        let k = n / 2;
        let long = p * (k as f64 - 1.0);
        let (y, x) = (long / 2.0 + p.max(1.0) * 0.6, body / 2.0);
        let pads: String = (0..n).map(|i| { let (side, j) = if i < k { (-1.0, i) } else { (1.0, n - 1 - i) }; let (px, py) = (side * row / 2.0, long / 2.0 - p * j as f64); match size { Some((w, h)) => pad(px, py, w, h), None => { let one = if i == 0 { format!("/R {},{} {},{}/C {},{} 0.4", px - 0.8, r3(py - 0.8), px + 0.8, r3(py + 0.8), px, r3(py)) } else { drill(px, py, 1.6, 0.8) }; one } } }).collect();
        item(id, format!("{name} 풋프린트"), format!("{name} footprint"), format!("L {x},{y} {x},-{y} -{x},-{y} -{x},{y} -{a},{y}/A 0,{y} {a} 180 0/L {a},{y} {x},{y}{pads}", a = r3((x * 0.3).min(1.0)), x = r3(x), y = r3(y)))
    };
    let dip = [(6, 7.62), (8, 7.62), (14, 7.62), (16, 7.62), (18, 7.62), (20, 7.62), (24, 7.62), (24, 15.24), (28, 7.62), (28, 15.24), (40, 15.24)].map(|(n, r)| { let wide = if r > 10.0 { "W" } else { "" }; rows(format!("fp_dip{n}{}", wide.to_lowercase()), format!("DIP-{n}{wide}"), n, 2.54, r, r - 1.4 - 0.8, None) });
    let soic = [(8, 5.4, 3.9), (14, 5.4, 3.9), (16, 5.4, 3.9), (16, 9.4, 7.5), (18, 9.4, 7.5), (20, 9.4, 7.5), (24, 9.4, 7.5), (28, 9.4, 7.5)].map(|(n, r, b)| { let wide = if b > 5.0 { "W" } else { "" }; rows(format!("fp_soic{n}{}", wide.to_lowercase()), format!("SOIC-{n}{wide}"), n, 1.27, r, b - 1.2, Some((1.55, 0.6))) });
    let tssop = [8, 14, 16, 20, 24, 28].map(|n| rows(format!("fp_tssop{n}"), format!("TSSOP-{n}"), n, 0.65, 5.8, 3.4, Some((1.5, 0.4)))).into_iter().chain([16, 20, 24, 28].map(|n| rows(format!("fp_ssop{n}"), format!("SSOP-{n}"), n, 0.65, 7.2, 4.6, Some((1.7, 0.4)))));
    let quad = |id: &str, name: &str, n: usize, p: f64, body: f64, at: f64, (l, w): (f64, f64), middle: f64| {
        let k = n / 4;
        let from = p * (k as f64 - 1.0) / 2.0;
        let pads: String = (0..n).map(|i| { let v = from - p * (i % k) as f64; match i / k { 0 => pad(-at, v, l, w), 1 => pad(-v, -at, w, l), 2 => pad(at, -v, l, w), _ => pad(v, at, w, l) } }).collect();
        let b = body / 2.0;
        let heat = if middle > 0.0 { pad(0.0, 0.0, middle, middle) } else { String::new() };
        item(format!("fp_{id}{n}"), format!("{name}-{n} 풋프린트"), format!("{name}-{n} footprint"), format!("G -{},{b} -{b},{} -{b},-{b} {b},-{b} {b},{b}/C -{},{} 0.3{pads}{heat}", r3(b - 0.8), r3(b - 0.8), r3(b + 1.0), r3(b + 1.0)))
    };
    let qfp = [(32, 0.8, 7.0), (44, 0.8, 10.0), (48, 0.5, 7.0), (64, 0.5, 10.0), (80, 0.5, 12.0), (100, 0.5, 14.0), (144, 0.5, 20.0)].map(|(n, p, b)| quad("qfp", "QFP", n, p, b, b / 2.0 + 0.85, (1.5, p * 0.56), 0.0));
    let qfn = [(16, 0.5, 3.0), (20, 0.5, 4.0), (24, 0.5, 4.0), (32, 0.5, 5.0), (48, 0.5, 7.0), (64, 0.5, 9.0)].map(|(n, p, b)| quad("qfn", "QFN", n, p, b, b / 2.0, (0.8, 0.28), b * 0.56));
    let chips = [("0402", 1.0, 0.5, 0.5, 0.55, 0.48), ("0603", 1.6, 0.8, 0.8, 0.95, 0.8), ("0805", 2.0, 1.25, 1.0, 1.4, 0.95), ("1206", 3.2, 1.6, 1.1, 1.75, 1.5), ("1210", 3.2, 2.5, 1.1, 2.65, 1.5), ("2010", 5.0, 2.5, 1.2, 2.65, 2.4), ("2512", 6.3, 3.2, 1.3, 3.35, 3.0)].map(|(n, l, w, pw, ph, at): (&str, f64, f64, f64, f64, f64)| item(format!("fp_{n}"), format!("칩 {n} 풋프린트"), format!("Chip {n} footprint"), format!("~R -{},-{} {},{}{}{}", l / 2.0, w / 2.0, l / 2.0, w / 2.0, pad(-at, 0.0, pw, ph), pad(at, 0.0, pw, ph))));
    let cans = [(4.0, 1.5), (5.0, 2.0), (6.3, 2.5), (8.0, 3.5), (10.0, 5.0), (12.5, 5.0), (16.0, 7.5), (18.0, 7.5)].map(|(d, p): (f64, f64)| item(format!("fp_can{}", tag(d)), format!("전해 콘덴서 지름 {d} 풋프린트"), format!("Electrolytic can {d} footprint"), format!("C 0,0 {}{}{}/T -{},{} 1.5 +", d / 2.0, drill(-p / 2.0, 0.0, 1.5_f64.min(p * 0.8), 0.7), drill(p / 2.0, 0.0, 1.5_f64.min(p * 0.8), 0.7), r3(d / 2.0 + 0.8), r3(d * 0.3))));
    let axial = [("0.125W", 3.3, 1.8, 7.62), ("0.25W", 6.3, 2.4, 10.16), ("0.5W", 9.0, 3.2, 12.7), ("1W", 11.5, 4.5, 15.24), ("2W", 15.5, 5.0, 20.32)].map(|(n, l, d, p): (&str, f64, f64, f64)| item(format!("fp_axial_{}", n.replace('.', "_").to_lowercase()), format!("리드 저항 {n} 풋프린트"), format!("Axial resistor {n} footprint"), format!("R -{a},-{b} {a},{b}/L -{q},0 -{a},0/L {q},0 {a},0{}{}", drill(-p / 2.0, 0.0, 1.6, 0.8), drill(p / 2.0, 0.0, 1.6, 0.8), a = l / 2.0, b = d / 2.0, q = r3(p / 2.0 - 0.8))));
    let two = [("sod123", "SOD-123", 1.65, 0.9, 1.2, 2.7, 1.6), ("sma", "SMA", 2.0, 2.0, 1.7, 4.3, 2.6), ("smb", "SMB", 2.15, 2.5, 2.2, 4.3, 3.6), ("smc", "SMC", 3.4, 2.5, 3.2, 6.9, 5.9)].map(|(id, n, at, w, h, l, b): (&str, &str, f64, f64, f64, f64, f64)| item(format!("fp_{id}"), format!("다이오드 {n} 풋프린트"), format!("Diode {n} footprint"), format!("R -{},-{} {},{}/L -{c},-{y} -{c},{y}{}{}", l / 2.0, b / 2.0, l / 2.0, b / 2.0, pad(-at, 0.0, w, h), pad(at, 0.0, w, h), c = r3(l * 0.3), y = b / 2.0)));
    let small = list(&[
        ("fp_sot23", "SOT-23 풋프린트", "SOT-23 footprint", "~R -0.65,-1.45 0.65,1.45/R -1.6,0.65 -0.6,1.25/R -1.6,-1.25 -0.6,-0.65/R 0.6,-0.3 1.6,0.3"),
        ("fp_sot235", "SOT-23-5 풋프린트", "SOT-23-5 footprint", "~R -0.8,-1.45 0.8,1.45/R -1.9,0.65 -0.8,1.25/R -1.9,-0.3 -0.8,0.3/R -1.9,-1.25 -0.8,-0.65/R 0.8,0.65 1.9,1.25/R 0.8,-1.25 1.9,-0.65"),
        ("fp_sot236", "SOT-23-6 풋프린트", "SOT-23-6 footprint", "~R -0.8,-1.45 0.8,1.45/R -1.9,0.65 -0.8,1.25/R -1.9,-0.3 -0.8,0.3/R -1.9,-1.25 -0.8,-0.65/R 0.8,0.65 1.9,1.25/R 0.8,-0.3 1.9,0.3/R 0.8,-1.25 1.9,-0.65"),
        ("fp_sot223", "SOT-223 풋프린트", "SOT-223 footprint", "~R -1.75,-3.25 1.75,3.25/R -4.1,1.55 -2.1,3.05/R -4.1,-0.75 -2.1,0.75/R -4.1,-3.05 -2.1,-1.55/R 2.1,-1.9 4.1,1.9"),
        ("fp_sot89", "SOT-89 풋프린트", "SOT-89 footprint", "~R -1.25,-2.25 1.25,2.25/R -2.6,1.1 -1.1,1.9/R -2.6,-0.45 0.9,0.45/R -2.6,-1.9 -1.1,-1.1/R 0.9,-0.9 2.3,0.9"),
        ("fp_to92", "TO-92 풋프린트", "TO-92 footprint", "A 0,0 2.4 317 223/L -1.755,-1.637 1.755,-1.637/C -1.27,0 0.65/C -1.27,0 0.35/C 0,0 0.65/C 0,0 0.35/C 1.27,0 0.65/C 1.27,0 0.35"),
        ("fp_to126", "TO-126 풋프린트", "TO-126 footprint", "R -4,-1.3 4,1.3/C -2.28,0 0.9/C -2.28,0 0.5/C 0,0 0.9/C 0,0 0.5/C 2.28,0 0.9/C 2.28,0 0.5"),
        ("fp_to220", "TO-220 풋프린트", "TO-220 footprint", "R -5.2,-1.9 5.2,2.8/L -5.2,1.5 5.2,1.5/R -3.54,-1 -1.54,1/C -2.54,0 0.6/C 0,0 1/C 0,0 0.6/C 2.54,0 1/C 2.54,0 0.6"),
        ("fp_to2205", "TO-220-5 풋프린트", "TO-220-5 footprint", "R -5.2,-5 5.2,2.8/L -5.2,1.5 5.2,1.5/C -3.4,0 0.75/C -3.4,0 0.45/C -1.7,-3.7 0.75/C -1.7,-3.7 0.45/C 0,0 0.75/C 0,0 0.45/C 1.7,-3.7 0.75/C 1.7,-3.7 0.45/C 3.4,0 0.75/C 3.4,0 0.45"),
        ("fp_to247", "TO-247 풋프린트", "TO-247 footprint", "R -7.95,-2.4 7.95,2.6/L -7.95,1 7.95,1/R -6.7,-1.25 -4.2,1.25/C -5.45,0 0.7/C 0,0 1.25/C 0,0 0.7/C 5.45,0 1.25/C 5.45,0 0.7"),
        ("fp_to252", "TO-252 풋프린트", "TO-252 footprint", "~R -3.3,-3 3.3,3.1/R -3,-0.4 3,5.8/R -2.98,-5.4 -1.58,-3/R 1.58,-5.4 2.98,-3"),
        ("fp_to263", "TO-263 풋프린트", "TO-263 footprint", "~R -5,-4.6 5,4.6/R -5.4,-1.4 5.4,8/R -3.29,-9.5 -1.79,-6/R 1.79,-9.5 3.29,-6"),
        ("fp_do35", "DO-35 풋프린트", "DO-35 footprint", "R -2,-1 2,1/L -1.4,-1 -1.4,1/L -3.1,0 -2,0/L 2,0 3.1,0/C -3.81,0 0.7/C -3.81,0 0.35/C 3.81,0 0.7/C 3.81,0 0.35"),
        ("fp_do41", "DO-41 풋프린트", "DO-41 footprint", "R -2.6,-1.35 2.6,1.35/L -1.8,-1.35 -1.8,1.35/L -4.1,0 -2.6,0/L 2.6,0 4.1,0/C -5.08,0 1/C -5.08,0 0.5/C 5.08,0 1/C 5.08,0 0.5"),
        ("fp_led3", "LED 3 mm 풋프린트", "LED 3 mm footprint", "C 0,0 1.9/L 1.6,-1.02 1.6,1.02/R -2.07,-0.8 -0.47,0.8/C -1.27,0 0.4/C 1.27,0 0.8/C 1.27,0 0.4"),
        ("fp_led5", "LED 5 mm 풋프린트", "LED 5 mm footprint", "C 0,0 2.9/L 2.5,-1.47 2.5,1.47/R -2.07,-0.8 -0.47,0.8/C -1.27,0 0.4/C 1.27,0 0.8/C 1.27,0 0.4"),
        ("fp_hc49", "수정 진동자 풋프린트", "Crystal footprint", "L -3.2,2.3 3.2,2.3/L -3.2,-2.3 3.2,-2.3/A -3.2,0 2.3 90 270/A 3.2,0 2.3 270 90/C -2.44,0 0.75/C -2.44,0 0.4/C 2.44,0 0.75/C 2.44,0 0.4"),
        ("fp_xtal3225", "SMD 수정 진동자 풋프린트", "SMD crystal footprint", "~R -1.6,-1.25 1.6,1.25/R -1.8,-1.45 -0.4,-0.25/R 0.4,-1.45 1.8,-0.25/R -1.8,0.25 -0.4,1.45/R 0.4,0.25 1.8,1.45"),
        ("fp_tact", "택트 스위치 6 × 6 풋프린트", "Tactile switch 6 × 6 footprint", "R -3,-3 3,3/C 0,0 1.75/C -3.25,2.25 0.9/C -3.25,2.25 0.5/C 3.25,2.25 0.9/C 3.25,2.25 0.5/C -3.25,-2.25 0.9/C -3.25,-2.25 0.5/C 3.25,-2.25 0.9/C 3.25,-2.25 0.5"),
        ("fp_trimpot", "반고정 저항 풋프린트", "Trimmer footprint", "R -4.8,-2.4 4.8,2.4/C -3,1 0.9/L -3.6,1 -2.4,1/C -2.54,0 0.8/C -2.54,0 0.4/C 0,0 0.8/C 0,0 0.4/C 2.54,0 0.8/C 2.54,0 0.4"),
        ("fp_relay", "소형 릴레이 풋프린트", "Small relay footprint", "R -9.5,-7.7 9.5,7.7/C -8.1,0 1.2/C -8.1,0 0.65/C -6.1,6 1.2/C -6.1,6 0.65/C -6.1,-6 1.2/C -6.1,-6 0.65/C 6.1,6 1.2/C 6.1,6 0.65/C 6.1,-6 1.2/C 6.1,-6 0.65"),
        ("fp_coincell", "코인 전지 홀더 20 mm 풋프린트", "Coin cell holder 20 mm footprint", "C 0,0 10.6/C -10.2,0 1.3/C -10.2,0 0.7/C 10.2,0 1.3/C 10.2,0 0.7"),
        ("fp_rj45", "RJ45 커넥터 풋프린트", "RJ45 connector footprint", "R -8,-13.5 8,2.5/C -4.445,0 0.75/C -3.175,2.54 0.75/C -1.905,0 0.75/C -0.635,2.54 0.75/C 0.635,0 0.75/C 1.905,2.54 0.75/C 3.175,0 0.75/C 4.445,2.54 0.75/C -5.715,-6.35 1.6/C 5.715,-6.35 1.6"),
        ("fp_usbb", "USB B 커넥터 풋프린트", "USB B connector footprint", "R -6,-13.3 6,2.7/C -1.25,2 0.8/C 1.25,2 0.8/C -1.25,0 0.8/C 1.25,0 0.8/C -6.02,-2.71 1.2/C 6.02,-2.71 1.2"),
    ]);
    let heads = [(1usize, 2usize), (1, 3), (1, 4), (1, 5), (1, 6), (1, 8), (1, 10), (1, 20), (2, 3), (2, 5), (2, 7), (2, 8), (2, 10), (2, 13), (2, 20)].map(|(r, n)| { let pads: String = (0..n).flat_map(|i| (0..r).map(move |j| (i, j))).map(|(i, j)| { let (x, y) = (2.54 * j as f64, -2.54 * i as f64); if i + j == 0 { "/R -0.85,-0.85 0.85,0.85/C 0,0 0.5".into() } else { drill(x, y, 1.7, 1.0) } }).collect(); item(format!("fp_head{r}x{n}"), format!("핀 헤더 {r}×{n} 풋프린트"), format!("Pin header {r}×{n} footprint"), format!("R -1.27,1.27 {},{}{pads}", r3(2.54 * r as f64 - 1.27), r3(1.27 - 2.54 * n as f64))) });
    let screws = [2usize, 3, 4, 6, 8].map(|n| { let w = r3(5.08 * n as f64); let pads: String = (0..n).map(|i| { let x = 5.08 * (i as f64 + 0.5); drill(x, 0.0, 2.6, 1.3) + &format!("/C {},4 1.6/L {},{} {},{}", r3(x), r3(x - 1.1), 2.9, r3(x + 1.1), 5.1) }).collect(); item(format!("fp_term{n}"), format!("나사 단자대 {n}극 풋프린트"), format!("Screw terminal, {n} poles footprint"), format!("R 0,-4 {w},6.5/L 0,-2 {w},-2{pads}")) });
    let dsub = [9usize, 15, 25].map(|n| { let k = n.div_ceil(2); let w = 2.77 * (k as f64 - 1.0); let pads: String = (0..n).map(|i| if i < k { drill(2.77 * i as f64 - w / 2.0, 1.42, 1.6, 1.0) } else { drill(2.77 * ((i - k) as f64 + 0.5) - w / 2.0, -1.42, 1.6, 1.0) }).collect(); let h = r3(w / 2.0 + 6.95); item(format!("fp_dsub{n}"), format!("D-SUB {n} 풋프린트"), format!("D-SUB {n} footprint"), format!("R -{},-5 {},5{pads}{}{}", r3(h + 3.0), r3(h + 3.0), drill(-h, 0.0, 5.0, 3.2), drill(h, 0.0, 5.0, 3.2))) });
    let bga = [(8usize, 0.8), (10, 0.8), (12, 1.0), (16, 1.0)].map(|(n, p)| { let f = p * (n as f64 - 1.0) / 2.0; let b = r3(f + p); let balls: String = (0..n * n).map(|i| format!("/C {},{} {}", r3(p * (i % n) as f64 - f), r3(f - p * (i / n) as f64), r3(p * 0.25))).collect(); item(format!("fp_bga{}", n * n), format!("BGA-{} 풋프린트", n * n), format!("BGA-{} footprint", n * n), format!("R -{b},-{b} {b},{b}/C -{},{b} 0.3{balls}", r3(b + 0.7))) });
    let mounts = [(2.0, 2.2, 4.4), (2.5, 2.7, 5.4), (3.0, 3.2, 6.4), (4.0, 4.3, 8.6)].map(|(m, h, d): (f64, f64, f64)| item(format!("fp_mount{}", tag(m)), format!("기판 고정 구멍 M{m} 풋프린트"), format!("Mounting hole M{m} footprint"), format!("C 0,0 {}/C 0,0 {}", h / 2.0, d / 2.0)));
    Group { id: "footprints", field: "electric", ko: "기판 풋프린트", en: "Board footprints", sets: vec![set("DIP와 SOIC", "DIP and SOIC", dip.into_iter().chain(soic)), set("TSSOP와 SSOP", "TSSOP and SSOP", tssop), set("QFP, QFN, BGA", "QFP, QFN and BGA", qfp.into_iter().chain(qfn).chain(bga)), set("칩과 리드 부품", "Chips and leaded parts", chips.into_iter().chain(cans).chain(axial).chain(two)), set("소형 부품", "Small parts", small), set("커넥터와 고정 구멍", "Connectors and holes", heads.into_iter().chain(screws).chain(dsub).chain(mounts))] }
}

pub fn groups() -> Vec<Group> {
    vec![electronics(), logic(), footprints()]
}
