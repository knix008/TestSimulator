//! Runs macros against a workbook and answers their questions.
#![allow(dead_code)]

use serde_json::{json, Value as Json};
use std::rc::Rc;
use vba::lang::compiler::{compile, Source};
use vba::project::ModuleKind;
use vba::run::value::Value;
use vba::run::vm::{Machine, Status};
use vbahost::sheet::SheetHost;

pub struct Bench {
    pub host: SheetHost,
    pub machine: Option<Machine>,
    pub answers: Vec<Json>,
    pub asked: Vec<Json>,
}

impl Bench {
    pub fn new() -> Bench {
        vba::run::set_lang("en");
        let mut host = SheetHost::new();
        host.modules = vec![("ThisWorkbook".into(), true), ("Sheet1".into(), false), ("Sheet2".into(), false)];
        host.sync();
        host.set_selection(&json!({ "sheet": 0, "ranges": [], "r": 0, "c": 0 }));
        Bench { host, machine: None, answers: vec![], asked: vec![] }
    }

    pub fn load(&mut self, modules: &[(&str, ModuleKind, &str)]) {
        let sources: Vec<Source> = modules.iter().map(|(n, k, s)| Source { name: n.to_string(), kind: *k, source: s.to_string() }).collect();
        let program = compile(&sources, 1252, &self.host);
        assert!(program.errors.is_empty(), "{:?}", program.errors);
        self.host.handlers = program.modules.iter().flat_map(|m| m.procs.iter()).filter_map(|p| p.name.split_once('_').map(|x| x.1.to_lowercase())).collect();
        self.machine = Some(Machine::new(Rc::new(program)));
    }

    pub fn go(&mut self, proc: &str) -> Result<Value, String> {
        let mut m = self.machine.take().expect("loaded");
        if let Err(f) = m.start(&mut self.host, proc, vec![]) {
            return Err(format!("{} {} (line {})", f.number, f.message, f.line));
        }
        let r = loop {
            match m.run(&mut self.host, 100_000) {
                Status::Done(v) => break Ok(v),
                Status::More => assert!(m.steps < 50_000_000, "endless"),
                Status::Ask(q) => {
                    self.asked.push(q);
                    let a = if self.answers.is_empty() { Json::Null } else { self.answers.remove(0) };
                    m.answer(&mut self.host, a);
                }
                Status::Paused { .. } => {}
                Status::Failed(f) => break Err(format!("{} {} (line {})", f.number, f.message, f.line)),
            }
        };
        self.host.end_run();
        self.machine = Some(m);
        r
    }

    pub fn run(&mut self, code: &str) {
        self.load(&[("Module1", ModuleKind::Module, code)]);
        self.go("Test").unwrap_or_else(|e| panic!("{e}\n{code}"));
    }
    pub fn fails(&mut self, code: &str) -> String {
        self.load(&[("Module1", ModuleKind::Module, code)]);
        self.go("Test").expect_err("an error")
    }
    pub fn at(&self, a1: &str) -> String {
        let (s, a) = a1.split_once('!').map_or((0, a1), |(s, a)| (self.host.wb.doc.sheet_index(s).expect("sheet"), a));
        let (r, c) = sheetcore::addr::parse_cell(a).expect("cell");
        self.host.wb.display(s, r, c)
    }
    pub fn input(&self, a1: &str) -> String {
        let (r, c) = sheetcore::addr::parse_cell(a1).expect("cell");
        self.host.wb.doc.sheets[0].get(r, c).map_or(String::new(), |x| x.input.clone())
    }
    pub fn output(&mut self, code: &str) -> String {
        self.run(code);
        self.machine.as_ref().map(|m| m.output.clone()).unwrap_or_default().replace("\r\n", "\n")
    }
}

pub fn sub(body: &str) -> String {
    format!("Sub Test()\n{body}\nEnd Sub")
}
