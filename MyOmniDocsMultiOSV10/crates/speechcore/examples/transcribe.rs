//! Reads WAV files with a speech model, to measure speed and accuracy:
//!   cargo run --release -p speechcore --example transcribe -- model.bin [ko|en|auto] file.wav …
//! With a text file of the same name beside a WAV file, the share of wrong characters is shown.

use speechcore::{quiet_pieces, read_wav, transcribe, Event, Model, Options, Resampler, Session};
use std::time::Instant;

fn letters(s: &str) -> Vec<char> {
    s.to_lowercase().chars().filter(|c| c.is_alphanumeric()).collect()
}

fn distance(a: &[char], b: &[char]) -> usize {
    let mut row: Vec<usize> = (0..=b.len()).collect();
    for (i, x) in a.iter().enumerate() {
        let mut last = row[0];
        row[0] = i + 1;
        for (j, y) in b.iter().enumerate() {
            let next = (last + usize::from(x != y)).min(row[j] + 1).min(row[j + 1] + 1);
            last = row[j + 1];
            row[j + 1] = next;
        }
    }
    row[b.len()]
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let t = Instant::now();
    let model = Model::read(&std::fs::read(&args[0]).expect("model")).expect("model");
    println!("model read in {:.2} s: {:?}", t.elapsed().as_secs_f32(), model.sizes);
    let quiet = quiet_pieces(&model);
    let (mut wrong, mut all, mut sound_s, mut work_s) = (0, 0, 0.0, 0.0);
    for f in &args[2..] {
        let (raw, rate) = read_wav(&std::fs::read(f).expect("sound")).expect("sound");
        let mut sound = Resampler::new(rate).run(&raw);
        sound.extend(vec![0.0; 1600]);
        let t = Instant::now();
        let text = if std::env::var("LIVE").is_ok() {
            let mut s = Session::new(&model, Options { language: args[1].clone(), ..Default::default() });
            let mut parts = Vec::new();
            for c in sound.chunks(1600) {
                s.push(c);
                while let Some(e) = s.step(&model) {
                    match e {
                        Event::Final { text, .. } => parts.push(text),
                        Event::Partial { text, .. } => println!("   … {text}"),
                        _ => {}
                    }
                }
            }
            s.finish();
            while let Some(Event::Final { text, .. }) = s.step(&model) {
                parts.push(text);
            }
            parts.join(" | ")
        } else {
            let h = transcribe(&model, &sound, &args[1], &quiet);
            print!("[{} {:.2} {:.2}] ", h.language, h.sure, h.silence);
            h.text
        };
        let (a, b) = (sound.len() as f32 / 16_000.0, t.elapsed().as_secs_f32());
        sound_s += a;
        work_s += b;
        print!("{a:.1} s in {b:.2} s: {text}");
        if let Ok(want) = std::fs::read_to_string(std::path::Path::new(f).with_extension("txt")) {
            let (w, g) = (letters(&want), letters(&text));
            let d = distance(&w, &g);
            wrong += d;
            all += w.len();
            print!("   [{d}/{}]", w.len());
        }
        println!();
    }
    println!("{sound_s:.0} s of sound in {work_s:.1} s; {:.1} % of the characters wrong", 100.0 * wrong as f32 / all.max(1) as f32);
}
