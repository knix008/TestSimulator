//! Reading lines of print in small sizes and pen strokes. The pictures in `lines/` are cut to their ink.

use readcore::ink::{self, Stroke};
use readcore::{is_hangul, read_line, Only, Picture};

fn picture(name: &str) -> Picture {
    let file = std::fs::File::open(format!("{}/tests/lines/{name}.png", env!("CARGO_MANIFEST_DIR"))).unwrap();
    let mut reader = png::Decoder::new(std::io::BufReader::new(file)).read_info().unwrap();
    let mut px = vec![0; reader.output_buffer_size().unwrap()];
    let info = reader.next_frame(&mut px).unwrap();
    assert_eq!((info.color_type, info.bit_depth), (png::ColorType::Grayscale, png::BitDepth::Eight));
    Picture { w: info.width as usize, h: info.height as usize, px }
}

fn text(p: &Picture, only: Only) -> String {
    read_line(p, only).iter().map(|c| c.c).collect()
}

fn distance(a: &str, b: &str) -> usize {
    let b: Vec<char> = b.chars().collect();
    let mut row: Vec<usize> = (0..=b.len()).collect();
    for (i, x) in a.chars().enumerate() {
        let mut diag = std::mem::replace(&mut row[0], i + 1);
        for (j, y) in b.iter().enumerate() {
            let v = (diag + usize::from(x != *y)).min(row[j] + 1).min(row[j + 1] + 1);
            diag = std::mem::replace(&mut row[j + 1], v);
        }
    }
    row[b.len()]
}

#[test]
fn small_print_in_korean_and_chinese() {
    let lines = [
        ("gulim-150", "회의는 매주 월요일 오전 10시에 열립니다."),
        ("gulim-100", "깨끗한 물과 맑은 공기는 모든 생명의 바탕이다."),
        ("dotum-100", "지난달 매출은 전년보다 12.5% 늘어났습니다."),
        ("batang-150", "비밀번호는 여덟 자 이상이어야 합니다."),
        ("gothic-sc-150", "新功能可以用于编辑文档、表格和演示文稿。"),
        ("song-sc-100", "如果不能参加，请提前一天通知负责人。"),
        ("gothic-tc-100", "會議定於每週一上午十點舉行。"),
        ("hanja-150", "歷史와 傳統에 빛나는 大韓國民은"),
    ];
    let (mut wrong, mut all) = (0, 0);
    for (name, want) in lines {
        let got = text(&picture(name), Only::ALL);
        let d = distance(want, &got);
        println!("{name:<14} {d} wrong  {got}");
        wrong += d;
        all += want.chars().count();
    }
    assert!(wrong * 100 <= all * 3, "{wrong} of {all} characters are wrong");
}

#[test]
fn the_choice_of_script_holds() {
    let mixed = picture("hanja-150");
    assert!(!text(&mixed, Only::KOREAN).chars().any(readcore::is_han));
    assert!(!text(&mixed, Only::CHINESE).chars().any(is_hangul));
    assert!(!text(&mixed, Only::LATIN).chars().any(|c| is_hangul(c) || readcore::is_han(c)));
}

/// Strokes given as numbers, moved and sized.
fn strokes(list: &[&[(f32, f32)]], x: f32, y: f32, size: f32) -> Vec<Stroke> {
    list.iter().map(|s| s.iter().map(|p| (x + p.0 * size, y + p.1 * size)).collect()).collect()
}

fn ring(cx: f32, cy: f32, rx: f32, ry: f32) -> Vec<(f32, f32)> {
    (0..=24).map(|k| k as f32 / 24.0 * std::f32::consts::TAU).map(|a| (cx - rx * a.sin(), cy - ry * a.cos())).collect()
}

/// "우리" and "나라" written with a pen, `size` high, the first corner at (x, y).
fn written(x: f32, y: f32, size: f32) -> Vec<Stroke> {
    let o = ring(0.5, 0.2, 0.2, 0.19);
    let mut out = strokes(&[&o, &[(0.08, 0.56), (0.93, 0.54)], &[(0.5, 0.56), (0.49, 0.95)]], x, y, size);
    let r: &[(f32, f32)] = &[(0.1, 0.18), (0.48, 0.16), (0.48, 0.42), (0.12, 0.45), (0.11, 0.76), (0.55, 0.7)];
    out.extend(strokes(&[r, &[(0.8, 0.05), (0.81, 0.95)]], x + 1.05 * size, y, size));
    let a: [&[(f32, f32)]; 2] = [&[(0.76, 0.05), (0.77, 0.95)], &[(0.77, 0.46), (0.98, 0.45)]];
    out.extend(strokes(&[&[(0.14, 0.14), (0.15, 0.7), (0.6, 0.62)], a[0], a[1]], x + 2.7 * size, y, size));
    out.extend(strokes(&[r, a[0], a[1]], x + 3.8 * size, y, size));
    out
}

#[test]
fn pen_strokes_are_read_line_by_line() {
    let mut all = written(40.0, 100.0, 30.0);
    let first = all.len();
    all.extend(written(44.0, 152.0, 30.0));
    let read = ink::read(&all, Only::ALL);
    println!("{read:?}");
    assert_eq!(read.iter().map(|l| l.text.as_str()).collect::<Vec<_>>(), ["우리 나라", "우리 나라"]);
    assert!(read[0].strokes.iter().all(|&i| i < first) && read[0].strokes.len() == first, "{:?}", read[0].strokes);
    assert!(read.iter().all(|l| l.sure > 0.6));
}

#[test]
fn odd_input_is_no_problem() {
    assert!(ink::read(&[], Only::ALL).is_empty());
    assert!(ink::read(&[vec![], vec![(f32::NAN, 1.0)]], Only::ALL).is_empty());
    let _ = ink::read(&[vec![(1.0, 1.0)]], Only::ALL);
    let _ = ink::read(&[vec![(0.0, 0.0), (1e7, 0.0)]], Only::ALL);
    assert!(read_line(&Picture { w: 0, h: 0, px: vec![] }, Only::ALL).is_empty());
    assert!(read_line(&Picture { w: 300, h: 20, px: vec![255; 6000] }, Only::ALL).is_empty());
}
