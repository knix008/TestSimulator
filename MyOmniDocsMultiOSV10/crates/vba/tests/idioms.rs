//! Short macros with what they print, from `idioms.txt`: code, `--`, output, `=====`.

use serde_json::json;
use std::rc::Rc;
use vba::lang::compiler::{compile, Source};
use vba::project::ModuleKind;
use vba::run::vm::{Machine, NoHost, Status};

#[test]
fn idioms() {
    vba::run::set_lang("en");
    vba::run::set_clock(vba::run::dates::serial(2026, 12, 19) + 0.5);
    let text = include_str!("idioms.txt").replace("\r\n", "\n");
    for part in text.split("\n=====\n") {
        let (code, want) = part.split_once("\n--\n").expect("code and output");
        let sources: Vec<Source> = code
            .split("\n@class ")
            .enumerate()
            .map(|(i, m)| match m.split_once('\n').filter(|_| i > 0) {
                Some((name, s)) => Source { name: name.trim().into(), kind: ModuleKind::Class, source: s.into() },
                None => Source { name: "Module1".into(), kind: ModuleKind::Module, source: m.into() },
            })
            .collect();
        let program = compile(&sources, 949, &NoHost);
        assert!(program.errors.is_empty(), "{:?}\n{code}", program.errors);
        let mut m = Machine::new(Rc::new(program));
        m.start(&mut NoHost, "Main", vec![]).expect("it starts");
        let mut end = None;
        for _ in 0..2000 {
            match m.run(&mut NoHost, 10_000) {
                Status::Done(_) => end = Some(String::new()),
                Status::Failed(f) => end = Some(format!("Error {} {}", f.number, f.message)),
                Status::Ask(_) => m.answer(&mut NoHost, json!("7")),
                _ => {}
            }
            if end.is_some() {
                break;
            }
        }
        let got = m.output.replace("\r\n", "\n") + &end.expect("it ends");
        assert_eq!(got.trim_end(), want.trim_end(), "\n{code}");
    }
}
