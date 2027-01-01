//! Functions of the workbook's macros used in cells (=MyFunction(A1:A5)).
//!
//! Every thread that calculates compiles the project for itself (the interpreter's values cannot move
//! between threads); the sources are shared. Such a function may read the workbook but not change it.

use super::functions::{from_v, to_v};
use super::*;
use sheetcore::eval::{Arr, Ctx, Ref, V};
use sheetcore::formula::Expr;
use std::cell::RefCell;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError};
use vba::lang::compiler::{compile, Source};
use vba::run::vm::{Machine, Status};

/// What one cell's function may do before it is given up.
const MAX_STEPS: u64 = 30_000_000;

struct Functions {
    stamp: u64,
    sources: Vec<(String, ModuleKind, String)>,
    code_page: u16,
    modules: Vec<(String, bool)>,
    /// Upper-case names; true: Application.Volatile was called.
    names: HashMap<String, bool>,
}

type Shared = Mutex<(u64, HashMap<u32, Arc<Functions>>, HashSet<(u32, String)>)>;

fn shared() -> MutexGuard<'static, (u64, HashMap<u32, Arc<Functions>>, HashSet<(u32, String)>)> {
    static ALL: OnceLock<Shared> = OnceLock::new();
    ALL.get_or_init(Default::default).lock().unwrap_or_else(PoisonError::into_inner)
}

struct Ready {
    stamp: u64,
    machine: Machine,
    host: SheetHost,
    styles: usize,
}

thread_local! {
    static READY: RefCell<HashMap<u32, Ready>> = RefCell::new(HashMap::new());
}

/// Gives a workbook's functions to its cells; the names it has now. Nothing: takes them away.
pub fn register(book: u32, sources: &[Source], code_page: u16, modules: &[(String, bool)]) -> Vec<String> {
    sheetcore::udf::install(sheetcore::udf::Hook { call, volatile });
    let host = SheetHost { modules: modules.to_vec(), ..SheetHost::new() };
    let program = compile(sources, code_page, &host);
    let mut names = HashMap::new();
    for m in program.modules.iter().filter(|m| m.kind == ModuleKind::Module) {
        for p in m.procs.iter().filter(|p| p.kind == vba::lang::ast::ProcKind::Function && !p.private) {
            names.insert(p.name.to_uppercase(), false);
        }
    }
    let list: Vec<String> = names.keys().cloned().collect();
    let mut all = shared();
    all.0 += 1;
    let stamp = all.0;
    all.2.retain(|(b, _)| *b != book);
    if names.is_empty() {
        all.1.remove(&book);
    } else {
        let sources = sources.iter().map(|s| (s.name.clone(), s.kind, s.source.clone())).collect();
        all.1.insert(book, Arc::new(Functions { stamp, sources, code_page, modules: modules.to_vec(), names }));
    }
    list
}

pub fn forget(book: u32) {
    let mut all = shared();
    all.1.remove(&book);
    all.2.retain(|(b, _)| *b != book);
}

fn volatile(book: u32, name: &str) -> bool {
    shared().2.contains(&(book, name.to_uppercase()))
}

fn call(book: u32, ctx: &Ctx, name: &str, args: &[Expr]) -> Option<V> {
    let upper = name.to_uppercase();
    let f = shared().1.get(&book).cloned().filter(|f| f.names.contains_key(&upper))?;
    // Taken out while it works: a function that makes cells calculate gets another one.
    let ready = READY.with(|r| r.borrow_mut().remove(&book)).filter(|r| r.stamp == f.stamp);
    let mut ready = ready.unwrap_or_else(|| {
        let host = SheetHost { modules: f.modules.clone(), readonly: true, ..SheetHost::new() };
        let sources: Vec<Source> = f.sources.iter().map(|(n, k, s)| Source { name: n.clone(), kind: *k, source: s.clone() }).collect();
        let program = compile(&sources, f.code_page, &host);
        Ready { stamp: f.stamp, machine: Machine::new(Rc::new(program)), host, styles: usize::MAX }
    });
    let h = &mut ready.host;
    h.wb.doc = ctx.doc.clone();
    h.wb.id = book;
    h.wb.now_ms = Some((ctx.now - 25569.0) * 86_400_000.0);
    h.wb.seed = ctx.rng.get();
    if ready.styles != ctx.styles.list.len() {
        h.wb.styles = ctx.styles.clone();
        ready.styles = ctx.styles.list.len();
    }
    h.sync();
    h.volatile = false;
    h.caller = Some((h.uid(ctx.sheet), Rect::cell(ctx.row, ctx.col)));
    let out = run(&mut ready, ctx, name, args);
    if ready.host.volatile {
        shared().2.insert((book, upper));
    }
    // The sheets belong to the caller again before anything is written.
    ready.host.wb.doc.sheets.clear();
    ready.machine.stop();
    READY.with(|r| r.borrow_mut().insert(book, ready));
    Some(out)
}

fn run(ready: &mut Ready, ctx: &Ctx, name: &str, args: &[Expr]) -> V {
    let bad = V::Err(ErrKind::Value);
    let mut values = Vec::with_capacity(args.len());
    for e in args {
        values.push(match e {
            Expr::Missing => Value::Missing,
            e => match ctx.eval(e) {
                V::Ref(r) => wrap(Node::Range(Rc::new(Rng { sheet: ready.host.uid(r.sheet), areas: vec![r.rect], by: By::Cells }))),
                V::Lambda(_) => return bad,
                v => from_v(ctx, v),
            },
        });
    }
    vba::run::set_clock(ctx.now);
    let (machine, host) = (&mut ready.machine, &mut ready.host);
    if machine.start(host, name, values).is_err() {
        return bad;
    }
    machine.max_steps = MAX_STEPS;
    let result = loop {
        match machine.run(host, 1_000_000) {
            Status::Done(v) => break v,
            Status::More if machine.steps < MAX_STEPS => {}
            // Questions cannot be asked while a sheet is calculated.
            _ => return bad,
        }
    };
    // A range as the result stays a reference.
    if let Value::Object(Some(Obj::Host(h))) = &result {
        if let Ok(Node::Range(r)) = node::<Node>(h) {
            return match host.si(r.sheet) {
                Ok(sheet) => V::Ref(Ref { sheet, rect: r.first() }),
                Err(_) => V::Err(ErrKind::Ref),
            };
        }
    }
    let plain = match host.plain(result) {
        Ok(v) => v,
        Err(_) => return bad,
    };
    match to_v(&plain) {
        // An empty result shows as 0, as an empty cell does.
        Ok(V::Empty) => V::Num(0.0),
        Ok(V::Arr(a)) if a.data.len() == 1 => a.data[0].clone(),
        Ok(V::Arr(a)) => V::Arr(Rc::new(Arr::new(a.rows, a.cols, a.data.clone()))),
        Ok(v) => v,
        Err(_) => bad,
    }
}
