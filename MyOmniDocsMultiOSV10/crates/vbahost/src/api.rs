//! The macro calls of the page (`vba.*`): reading and writing a project, and sessions that run its
//! macros. A session keeps the variables of its project between runs.
//!
//!   vba.read   { data, password? }                 → { name, locked, signed, codePage, modules, forms }
//!   vba.create { host, documents, codePage? }      → { data }
//!   vba.write  { data, modules }                   → { data }
//!   vba.sync   { data, book, modules? }            → { data, changed } (a workbook's sheets and their modules)
//!   vba.load   { id, host, data, lang, book?, functions? }  → { errors, macros, procs, handlers, functions }
//!              (functions: the user allowed the macros, cells may call them)
//!   vba.start  { id, macro | event, state, budget, step, breaks } → a reply
//!   vba.resume { id, budget, step?, forms? } · vba.answer { id, answer, budget } · vba.stop { id } → a reply
//!   vba.form   { id, form, what, budget }          → a reply (a form beside the document)
//!   vba.close  { id }
//!   vba.addinInfo { name, data }                → { name, modules, functions } (an add-in: .xlam/.xlsm/.xlsb, a vbaProject.bin or a .bas module)
//!   vba.functions { book, data?, addins }       → { functions, delta } (the cells' functions: the workbook's and its add-ins')
//!              `addins` [{ name, data }] may also be given to vba.load.
//!
//! A reply: { status: more|ask|paused|done|failed|idle, ask?, error?, output?, module?, line?, locals?,
//! forms?, delta? | model? | pres?, selection?, message?, wishes? }. The page asks again while the
//! status is `more`, so an endless loop can be stopped between two slices.
//!
//! The interpreter's values stay on one thread: the desktop has a thread for them, the browser one
//! thread only.

use crate::desk::{Desk, DocHost};
use crate::forms::{self, FormHost};
use crate::sheet::{udf, SheetHost};
use crate::slides::SlideHost;
use crate::word::WordHost;
use base64::Engine;
use serde_json::{json, Value as Json};
use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::rc::Rc;
use vba::lang::ast::ProcKind;
use vba::lang::compiler::{compile, Program, Source};
use vba::project::{split_source, Edited, ModuleKind, Project};
use vba::run::value::Value;
use vba::run::vm::{Failure, Machine, Status};

type Res = Result<Json, String>;

fn b64() -> base64::engine::GeneralPurpose {
    base64::engine::general_purpose::STANDARD
}
fn text<'a>(args: &'a Json, key: &str) -> Result<&'a str, String> {
    args[key].as_str().ok_or_else(|| format!("vba: no {key}"))
}
fn bytes(args: &Json) -> Result<Vec<u8>, String> {
    b64().decode(text(args, "data")?).map_err(|e| format!("vba: {e}"))
}
/// The project in a vbaProject.bin.
fn project(args: &Json) -> Result<Project, String> {
    Project::read(&bytes(args)?)
}

enum App {
    Sheet(Box<FormHost<Desk<SheetHost>>>),
    Word(Box<FormHost<Desk<WordHost>>>),
    Slide(Box<FormHost<Desk<SlideHost>>>),
}

/// The same for every kind of host: `on!(app, h => …)`.
macro_rules! on {
    ($app:expr, $h:ident => $e:expr) => {
        match $app {
            App::Sheet($h) => $e,
            App::Word($h) => $e,
            App::Slide($h) => $e,
        }
    };
}

/// What a workbook was when the run began, and when the page last heard of it.
struct Books {
    before: sheetcore::model::Doc,
    shown: sheetcore::model::Doc,
    styles: usize,
}

/// What the page knows of one document.
#[derive(Default)]
struct Keep {
    books: Option<Books>,
    /// The presentation as the page has it.
    sent: slidecore::model::Pres,
    /// The selection of the document as the page knows it.
    at: Json,
}

struct Session {
    app: App,
    machine: Machine,
    /// Beside the documents of the desk.
    keeps: Vec<Keep>,
    /// The document in front as the page knows it.
    front: usize,
    /// How much of the output the page has.
    told: usize,
    forms: Json,
    modules: Vec<String>,
}

thread_local! {
    static SESSIONS: RefCell<HashMap<String, Session>> = RefCell::new(HashMap::new());
}

/// One request. On the desktop it runs on the macro thread.
#[cfg(not(target_family = "wasm"))]
pub fn call(method: &str, args: &Json) -> Res {
    use std::sync::mpsc::{channel, Sender};
    use std::sync::{Mutex, OnceLock};
    type Job = (String, Json, Sender<Res>);
    static THREAD: OnceLock<Mutex<Option<Sender<Job>>>> = OnceLock::new();
    let gone = || "the macro thread ended".to_string();
    let (tx, rx) = channel();
    {
        let mut guard = THREAD.get_or_init(Default::default).lock().map_err(|_| gone())?;
        let mut job = (method.to_string(), args.clone(), tx);
        for _ in 0..2 {
            if guard.is_none() {
                let (send, jobs) = channel::<Job>();
                // Formulas and deeply nested values need a large stack.
                std::thread::Builder::new()
                    .name("macros".into())
                    .stack_size(64 << 20)
                    .spawn(move || {
                        for (method, args, reply) in jobs {
                            let _ = reply.send(run(&method, &args));
                        }
                    })
                    .map_err(|e| e.to_string())?;
                *guard = Some(send);
            }
            let Some(send) = guard.as_ref() else { return Err(gone()) };
            match send.send(job) {
                Ok(()) => break,
                Err(e) => {
                    // It broke down before: a new one.
                    job = e.0;
                    *guard = None;
                }
            }
        }
    }
    rx.recv().map_err(|_| gone())?
}
#[cfg(target_family = "wasm")]
pub fn call(method: &str, args: &Json) -> Res {
    run(method, args)
}

fn run(method: &str, args: &Json) -> Res {
    if let Some(l) = args["lang"].as_str() {
        vba::run::set_lang(l);
    }
    if let Some(now) = args["clock"].as_f64() {
        vba::run::set_clock(now);
    }
    if let (Some(w), Some(h)) = (args["window"][0].as_f64(), args["window"][1].as_f64()) {
        crate::obj::set_window(w, h);
    }
    match method {
        "vba.read" => read(args),
        "vba.create" => {
            let names: Vec<String> = args["documents"].as_array().into_iter().flatten().filter_map(|n| n.as_str().map(String::from)).collect();
            let p = Project::create(text(args, "host")?, &names, args["codePage"].as_u64().unwrap_or(1252) as u16);
            Ok(json!({ "data": b64().encode(p.write()?) }))
        }
        "vba.write" => {
            let mut p = project(args)?;
            p.set_modules(&edited(args))?;
            for m in args["modules"].as_array().into_iter().flatten().filter(|m| m["kind"] == "form") {
                forms::draft::put(&mut p, m)?;
            }
            let lost = p.fit_code_page();
            Ok(json!({ "data": b64().encode(p.write()?), "supplement": b64().encode(supplement(&p)), "lost": lost }))
        }
        "vba.formKinds" => Ok(forms::draft::catalogue()),
        "vba.formNew" => Ok(forms::draft::of(&forms::Form::new(text(args, "name")?))),
        "vba.formDraw" => {
            let f = forms::draft::read(args["name"].as_str().unwrap_or(""), &args["design"], None)?;
            Ok(json!({ "controls": f.controls.iter().map(forms::Control::spec).collect::<Vec<_>>() }))
        }
        "vba.sync" => sync(args),
        "vba.addinInfo" => {
            let sources = addin_modules(text(args, "name").unwrap_or("addin"), &bytes(args)?)?;
            let names = function_names(&sources);
            Ok(json!({ "name": text(args, "name").unwrap_or(""), "modules": sources.iter().map(|s| s.name.clone()).collect::<Vec<_>>(), "functions": names }))
        }
        "vba.functions" => {
            let book = args["book"].as_u64().ok_or("vba: no book")? as u32;
            let (mut sources, code_page, modules) = match args["data"].as_str().filter(|d| !d.is_empty()) {
                Some(_) => {
                    let p = project(args)?;
                    let sources: Vec<Source> = p.modules.iter().map(|m| Source { name: m.name.clone(), kind: m.kind, source: m.source.clone() }).collect();
                    (sources, p.code_page, documents(&p))
                }
                None => (Vec::new(), 1252, Vec::new()),
            };
            sources.extend(addin_sources(args, &sources));
            let functions = udf::register(book, &sources, code_page, &modules);
            Ok(json!({ "functions": functions, "delta": recalculated(book) }))
        }
        "vba.load" => load(args),
        "vba.close" => {
            if let Some(s) = SESSIONS.with(|s| s.borrow_mut().remove(args["id"].as_str().unwrap_or(""))) {
                if let App::Sheet(h) = s.app {
                    if let Some(book) = h.app.slots[0].book {
                        udf::forget(book);
                    }
                }
            }
            Ok(Json::Null)
        }
        _ => {
            let id = text(args, "id")?;
            // Taken out while it works: a session that breaks down is gone.
            let mut s = SESSIONS.with(|s| s.borrow_mut().remove(id)).ok_or("vba: the macros are not loaded")?;
            let r = s.work(method, args);
            SESSIONS.with(|all| all.borrow_mut().insert(id.to_string(), s));
            r
        }
    }
}

fn edited(args: &Json) -> Vec<Edited> {
    args["modules"].as_array().into_iter().flatten().map(|m| {
        let t = |k: &str| m[k].as_str().unwrap_or("").to_string();
        Edited { name: t("name"), was: t("was"), kind: ModuleKind::parse(m["kind"].as_str().unwrap_or("")), code: t("code") }
    }).collect()
}

fn read(args: &Json) -> Res {
    let p = project(args)?;
    let open = !p.protection.locked || args["password"].as_str().is_some_and(|w| p.check_password(w));
    let modules: Vec<Json> = p.modules.iter().map(|m| {
        let code = split_source(&m.source).1;
        json!({ "name": m.name, "kind": m.kind.id(), "code": if open { code.as_str() } else { "" }, "lines": code.lines().count(), "readOnly": m.read_only })
    }).collect();
    let mut forms = serde_json::Map::new();
    for m in p.modules.iter().filter(|m| m.kind == ModuleKind::Form) {
        forms.insert(m.name.clone(), match forms::from_project(&p, &m.name) {
            Ok(f) => json!({ "controls": f.controls.iter().map(forms::Control::spec).collect::<Vec<_>>(), "design": forms::draft::of(&f) }),
            Err(e) => json!({ "error": e }),
        });
    }
    Ok(json!({ "name": p.name, "locked": p.protection.locked, "open": open, "signed": p.signed, "codePage": p.code_page, "modules": modules, "forms": forms }))
}

/// A workbook's sheets and the modules behind them: sheets made here get one, those of deleted
/// sheets go; every sheet knows its module's name (so the file keeps them together).
fn sync(args: &Json) -> Res {
    let mut p = project(args)?;
    let book = args["book"].as_u64().ok_or("vba: no book")? as u32;
    let before: Vec<String> = documents(&p).into_iter().map(|d| d.0).collect();
    let mut h = SheetHost::new();
    h.modules = documents(&p);
    let main = h.modules.iter().find(|m| m.1).map_or("ThisWorkbook".to_string(), |m| m.0.clone());
    let names = sheetcore::api::with_workbook(book, |wb| {
        std::mem::swap(&mut h.wb, wb);
        h.sync();
        let mut names: Vec<String> = (0..h.wb.doc.sheets.len()).map(|i| h.code_name(i)).collect();
        for i in 0..names.len() {
            let twice = names[..i].iter().any(|n| n.eq_ignore_ascii_case(&names[i]));
            if names[i].is_empty() || twice {
                let free = (1..).map(|n| format!("Sheet{n}")).find(|n| !names.iter().chain(&before).any(|x| x.eq_ignore_ascii_case(n)));
                names[i] = free.unwrap_or_default();
            }
            if h.wb.doc.sheets[i].misc.code_name.as_deref() != Some(&names[i]) {
                std::sync::Arc::make_mut(&mut h.wb.doc.sheets[i]).misc.code_name = Some(names[i].clone());
            }
        }
        if sheetcore::misc::book(&h.wb.doc).and_then(|b| b.code_name.as_deref()) != Some(&main) {
            sheetcore::misc::book_mut(&mut h.wb.doc).code_name = Some(main.clone());
        }
        std::mem::swap(&mut h.wb, wb);
        names
    }).ok_or("vba: the workbook is not open")?;
    for n in &names {
        if !before.iter().any(|b| b.eq_ignore_ascii_case(n)) {
            p.add_document(n, "xl", false);
        }
    }
    let mut keep = names.clone();
    keep.push(main);
    p.keep_documents(&keep);
    let after: Vec<String> = documents(&p).into_iter().map(|d| d.0).collect();
    let changed = after != before;
    Ok(json!({ "changed": changed, "data": if changed { b64().encode(p.write()?) } else { text(args, "data")?.to_string() } }))
}

/// The document modules in the project's order: (name, is the workbook's or document's own).
fn documents(p: &Project) -> Vec<(String, bool)> {
    let list: Vec<&vba::project::Module> = p.modules.iter().filter(|m| m.kind == ModuleKind::Document).collect();
    let main = list.iter().position(|m| m.source.contains("00020819-0000")).or_else(|| list.iter().position(|m| m.name.eq_ignore_ascii_case("ThisWorkbook"))).unwrap_or(0);
    list.iter().enumerate().map(|(i, m)| (m.name.clone(), i == main)).collect()
}

/// The module with the macros that show a form for a try.
const SHOWS: &str = "~shows";

fn load(args: &Json) -> Res {
    let p = project(args)?;
    let id = text(args, "id")?.to_string();
    let sources: Vec<Source> = p.modules.iter().map(|m| Source { name: m.name.clone(), kind: m.kind, source: m.source.clone() }).collect();
    let designs: Vec<_> = p.modules.iter().filter(|m| m.kind == ModuleKind::Form).map(|m| (m.name.clone(), forms::from_project(&p, &m.name))).collect();
    let mut functions = Vec::new();
    let mut app = match text(args, "host")? {
        "sheet" => {
            let book = args["book"].as_u64().ok_or("vba: no book")? as u32;
            let mut h = SheetHost::new();
            h.modules = documents(&p);
            if args["functions"].as_bool().unwrap_or(false) {
                let mut all: Vec<Source> = sources.iter().map(|s| Source { name: s.name.clone(), kind: s.kind, source: s.source.clone() }).collect();
                all.extend(addin_sources(args, &sources));
                functions = udf::register(book, &all, p.code_page, &h.modules);
            }
            let mut d = Desk::new(h);
            d.slots[0].book = Some(book);
            App::Sheet(Box::new(FormHost::new(d)))
        }
        "word" => App::Word(Box::new(FormHost::new(Desk::new(WordHost::new())))),
        _ => App::Slide(Box::new(FormHost::new(Desk::new(SlideHost::new())))),
    };
    if let App::Word(h) = &mut app {
        if sources.iter().any(|m| m.source.to_ascii_lowercase().contains(".undo")) {
            h.app.undo = true;
            h.app.home().watch_undo();
        }
    }
    // The editor shows a form for a try: a macro of its own for each, which no list names.
    let mut sources = sources;
    let shows: String = designs.iter().map(|(n, _)| format!("Sub Show_{n}()\r\n    {n}.Show\r\nEnd Sub\r\n")).collect();
    sources.push(Source { name: SHOWS.into(), kind: ModuleKind::Module, source: shows });
    let program = on!(&mut app, h => {
        h.set_designs(designs);
        compile(&sources, p.code_page, &**h)
    });
    let hidden = p.protection.locked;
    let mut handlers: HashSet<String> = HashSet::new();
    let mut procs = Vec::new();
    for m in program.modules.iter().filter(|m| &*m.name != SHOWS) {
        handlers.extend(m.members.keys().filter(|k| k.contains('_')).cloned());
        for x in &m.procs {
            let kind = match x.kind { ProcKind::Sub => "sub", ProcKind::Function => "function", _ => "property" };
            procs.push(json!({ "module": &*m.name, "name": x.name, "kind": kind, "params": x.params.len(), "line": x.line, "end": x.end_line, "private": x.private }));
        }
    }
    let ends: HashSet<String> = handlers.iter().filter_map(|h| h.rsplit_once('_').map(|x| x.1.to_string())).collect();
    on!(&mut app, h => h.handlers = handlers.clone());
    match &mut app {
        App::Sheet(h) => h.app.home().handlers = ends.clone(),
        App::Word(h) => h.app.home().handlers = ends.clone(),
        App::Slide(h) => h.app.home().handlers = ends.clone(),
    }
    let errors: Vec<Json> = program.errors.iter().map(|e| json!({ "module": e.module, "line": e.line, "message": e.text() })).collect();
    let keys = keys(&p);
    let macros: Vec<Json> = Machine::macros(&program).into_iter().filter(|m| *m.0 != *SHOWS).map(|(m, n, l)| {
        let mut x = json!({ "module": m, "name": n, "line": l });
        if let Some(k) = keys.get(&n.to_lowercase()) {
            x["key"] = json!(k);
        }
        x
    }).collect();
    let modules = program.modules.iter().map(|m| m.name.to_string()).collect();
    let reply = json!({ "errors": errors, "macros": macros, "procs": if hidden { Json::Array(vec![]) } else { Json::Array(procs) }, "handlers": ends.iter().collect::<Vec<_>>(), "functions": functions });
    let mut reply = reply;
    if !reply["functions"].as_array().is_none_or(Vec::is_empty) {
        // The cells that call them have their values now.
        reply["delta"] = recalculated(args["book"].as_u64().unwrap_or(0) as u32);
    }
    let program: Rc<Program> = Rc::new(program);
    let s = Session { app, machine: Machine::new(program), keeps: vec![Keep::default()], front: 0, told: 0, forms: Json::Array(vec![]), modules };
    SESSIONS.with(|all| all.borrow_mut().insert(id, s));
    Ok(reply)
}

/// A workbook calculated again: the delta, or null when nothing changed.
fn recalculated(book: u32) -> Json {
    sheetcore::api::with_workbook(book, |wb| {
        let before = wb.doc.clone();
        let styles = wb.styles.list.len();
        wb.recalc_all();
        if wb.doc == before { Json::Null } else { sheetcore::json::delta(wb, &before, styles, None, false) }
    })
    .unwrap_or(Json::Null)
}

/// The standard modules of an add-in: a package with a macro project (.xlam, .xlsm, .xlsb), a project itself
/// (vbaProject.bin) or the text of an exported module (.bas).
pub fn addin_modules(name: &str, data: &[u8]) -> Result<Vec<Source>, String> {
    let project = |bin: &[u8]| -> Result<Vec<Source>, String> {
        let p = Project::read(bin)?;
        Ok(p.modules.iter().filter(|m| m.kind == ModuleKind::Module).map(|m| Source { name: m.name.clone(), kind: m.kind, source: m.source.clone() }).collect())
    };
    if data.starts_with(b"PK") {
        let mut zip = sheetcore::util::ZipIn::open(data)?;
        let path = zip.names().into_iter().find(|n| n.to_ascii_lowercase().ends_with("vbaproject.bin")).ok_or("vba: the add-in has no macros")?;
        return project(&zip.bytes(&path).unwrap_or_default());
    }
    if data.starts_with(&[0xD0, 0xCF, 0x11, 0xE0]) {
        return project(data);
    }
    let text = String::from_utf8(data.to_vec()).unwrap_or_else(|_| data.iter().map(|&b| b as char).collect());
    let own = text.lines().find_map(|l| l.trim().strip_prefix("Attribute VB_Name").map(|r| r.trim_start_matches([' ', '=']).trim().trim_matches('"').to_string()));
    let stem = name.rsplit(['/', '\\']).next().unwrap_or(name).split('.').next().unwrap_or("AddIn").chars().filter(|c| c.is_alphanumeric() || *c == '_').collect::<String>();
    let module = own.filter(|n| !n.is_empty()).unwrap_or(if stem.is_empty() { "AddIn".into() } else { stem });
    if !text.to_ascii_lowercase().contains("function") && !text.to_ascii_lowercase().contains("sub") {
        return Err("vba: the add-in has no macros".into());
    }
    Ok(vec![Source { name: module, kind: ModuleKind::Module, source: text }])
}

/// The public functions modules define (upper case).
fn function_names(sources: &[Source]) -> Vec<String> {
    let program = compile(sources, 1252, &crate::sheet::SheetHost::new());
    let mut out: Vec<String> = program.modules.iter().flat_map(|m| m.procs.iter().filter(|p| p.kind == ProcKind::Function && !p.private).map(|p| p.name.to_string())).collect();
    out.sort();
    out.dedup();
    out
}

/// The modules of the add-ins in `args["addins"]`, renamed where a module of the workbook (or another add-in) has the name.
fn addin_sources(args: &Json, taken: &[Source]) -> Vec<Source> {
    let mut names: HashSet<String> = taken.iter().map(|s| s.name.to_ascii_lowercase()).collect();
    let mut out = Vec::new();
    for a in args["addins"].as_array().into_iter().flatten() {
        let Some(data) = a["data"].as_str().and_then(|d| b64().decode(d).ok()) else { continue };
        let Ok(list) = addin_modules(a["name"].as_str().unwrap_or("addin"), &data) else { continue };
        for mut s in list {
            let base = s.name.clone();
            let mut n = 1;
            while names.contains(&s.name.to_ascii_lowercase()) {
                n += 1;
                s.name = format!("{base}{n}");
            }
            names.insert(s.name.to_ascii_lowercase());
            out.push(s);
        }
    }
    out
}

/// The shortcuts of macros (a hidden attribute holds the letter): name in lower case → "Ctrl+M".
fn keys(p: &Project) -> HashMap<String, String> {
    let mut out = HashMap::new();
    for m in &p.modules {
        for (member, line) in split_source(&m.source).2 {
            let letter = line.split_once("VB_Invoke_Func").and_then(|(_, r)| r.split_once('"')).and_then(|(_, r)| r.chars().next());
            if let Some(c) = letter.filter(char::is_ascii_alphabetic) {
                out.insert(member, format!("Ctrl+{}{}", if c.is_ascii_uppercase() { "Shift+" } else { "" }, c.to_ascii_uppercase()));
            }
        }
    }
    out
}

/// The part beside a document's project that names its macros and the events it listens to.
fn supplement(p: &Project) -> String {
    let procs = |code: &str| -> Vec<String> {
        code.lines().filter_map(|l| {
            let words: Vec<&str> = l.split(|c: char| c.is_whitespace() || c == '(').filter(|w| !w.is_empty()).collect();
            let at = words.iter().position(|w| w.eq_ignore_ascii_case("sub")).filter(|&i| i < 2)?;
            (at == 0 || words[0].eq_ignore_ascii_case("public") || words[0].eq_ignore_ascii_case("private")).then(|| words.get(at + 1).map(|n| n.to_string()))?
        }).collect()
    };
    let mut events = String::new();
    let mut macros = String::new();
    for m in &p.modules {
        let code = split_source(&m.source).1;
        match m.kind {
            ModuleKind::Document => for (handler, tag) in [("document_new", "eventDocNew"), ("document_open", "eventDocOpen"), ("document_close", "eventDocClose")] {
                if procs(&code).iter().any(|n| n.eq_ignore_ascii_case(handler)) {
                    events += &format!("<wne:{tag}/>");
                }
            },
            ModuleKind::Module => for n in procs(&code) {
                let full = format!("{}.{}.{n}", p.name, m.name);
                macros += &format!("<wne:mcd wne:macroName=\"{}\" wne:name=\"{full}\" wne:bEncrypt=\"00\" wne:cmg=\"56\"/>", full.to_uppercase());
            },
            _ => {}
        }
    }
    let events = if events.is_empty() { events } else { format!("<wne:docEvents>{events}</wne:docEvents>") };
    let macros = if macros.is_empty() { macros } else { format!("<wne:mcds>{macros}</wne:mcds>") };
    format!("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\r\n<wne:vbaSuppData xmlns:wne=\"http://schemas.microsoft.com/office/word/2006/wordml\">{events}{macros}</wne:vbaSuppData>")
}

fn value_of(v: &Json) -> Value {
    match v {
        Json::Bool(b) => Value::Bool(*b),
        Json::Number(n) => n.as_i64().and_then(|n| i32::try_from(n).ok()).map_or(Value::Double(n.as_f64().unwrap_or(0.0)), Value::Long),
        Json::String(s) => Value::str(s),
        _ => Value::Empty,
    }
}

impl Session {
    /// Puts the open workbooks into their hosts while something works on them. Other requests to the
    /// workbooks wait, and they go back even when the work breaks down.
    fn with_book(&mut self, f: impl FnOnce(&mut Session) -> Json) -> Res {
        use std::panic::{catch_unwind, AssertUnwindSafe};
        let broken = |_| "vba: internal error".to_string();
        let App::Sheet(h) = &mut self.app else { return catch_unwind(AssertUnwindSafe(|| f(self))).map_err(broken) };
        let mut list: Vec<(usize, u32)> = Vec::new();
        for (i, s) in h.app.slots.iter_mut().enumerate() {
            let Some(book) = s.book.filter(|_| s.host.is_some() && (s.ready || i == 0)) else { continue };
            if i > 0 && !sheetcore::api::is_open(book) {
                // The user closed it meanwhile.
                (s.host, s.ready, s.gone) = (None, false, true);
                continue;
            }
            list.push((i, book));
        }
        let ids: Vec<u32> = list.iter().map(|x| x.1).collect();
        let swap = |s: &mut Session, books: &mut [sheetcore::workbook::Workbook]| {
            if let App::Sheet(h) = &mut s.app {
                for ((i, _), wb) in list.iter().zip(books) {
                    // (A document closed while it was here takes what is left of it along.)
                    if let Some(host) = h.app.slots[*i].host.as_mut() {
                        std::mem::swap(wb, &mut host.wb);
                    }
                }
            }
        };
        sheetcore::api::with_workbooks(&ids, |books| {
            swap(self, books);
            let r = catch_unwind(AssertUnwindSafe(|| {
                self.meet();
                f(self)
            }));
            swap(self, books);
            r.map_err(broken)
        }).ok_or("vba: the workbook is not open")?
    }

    /// Workbooks that came since the run began: what they were.
    fn meet(&mut self) {
        let App::Sheet(h) = &mut self.app else { return };
        while self.keeps.len() < h.app.slots.len() {
            self.keeps.push(Keep::default());
        }
        let (now, tz) = h.app.slots[0].host.as_ref().map_or((None, 0.0), |x| (x.wb.now_ms, x.wb.tz_minutes));
        for (i, s) in h.app.slots.iter_mut().enumerate().skip(1) {
            let Some(x) = s.host.as_mut().filter(|_| s.ready && self.keeps[i].books.is_none()) else { continue };
            (x.wb.now_ms, x.wb.tz_minutes) = (now, tz);
            x.sync();
            let at = json!({ "sheet": x.wb.doc.active });
            x.set_selection(&at);
            let doc = x.wb.doc.clone();
            self.keeps[i].books = Some(Books { before: doc.clone(), shown: doc, styles: x.wb.styles.list.len() });
        }
    }

    /// The page handed a document over or renamed one.
    fn newcomer(&mut self, answer: &Json) -> Result<(), String> {
        if answer["key"].is_string() {
            let i = on!(&mut self.app, h => h.app.attach(answer))?;
            while self.keeps.len() <= i {
                self.keeps.push(Keep::default());
            }
            match &mut self.app {
                App::Slide(h) => self.keeps[i].sent = h.app.slots[i].host.as_ref().map(|x| x.page_pres().into_owned()).unwrap_or_default(),
                App::Word(h) => self.keeps[i].at = h.app.slots[i].host.as_mut().map_or(Json::Null, |x| x.selection_json()),
                App::Sheet(_) => {}
            }
        }
        if answer["renamed"].is_object() {
            on!(&mut self.app, h => h.app.renamed(&answer["renamed"]));
        }
        Ok(())
    }

    fn work(&mut self, method: &str, args: &Json) -> Res {
        let budget = args["budget"].as_u64().unwrap_or(200_000);
        match method {
            "vba.start" => {
                if self.machine.is_running() {
                    return Err("vba: a macro runs already".into());
                }
                self.take(&args["state"])?;
                self.machine.step_mode = args["step"].as_bool().unwrap_or(false);
                self.breaks(args);
                self.machine.output.clear();
                self.told = 0;
                self.with_book(|s| {
                    s.begin(args);
                    match s.ready(args) {
                        Ok(true) => s.slice(budget, args["event"].is_object()),
                        Ok(false) => s.end(json!({ "status": "idle" })),
                        Err(f) => s.failed(f),
                    }
                })
            }
            "vba.resume" => {
                if let Some(step) = args["step"].as_bool() {
                    self.machine.step_mode = step;
                }
                self.breaks(args);
                for f in args["forms"].as_array().into_iter().flatten() {
                    let id = f["form"].as_u64().unwrap_or(0) as u32;
                    on!(&mut self.app, h => h.later(id, &f["what"]));
                }
                self.with_book(|s| s.slice(budget, false))
            }
            "vba.answer" => {
                self.newcomer(&args["answer"])?;
                self.with_book(|s| {
                    on!(&mut s.app, h => s.machine.answer(&mut **h, args["answer"].clone()));
                    s.slice(budget, false)
                })
            }
            "vba.stop" => {
                self.machine.stop();
                on!(&mut self.app, h => h.close_all());
                self.with_book(|s| s.end(json!({ "status": "stopped" })))
            }
            "vba.form" => {
                let id = args["form"].as_u64().unwrap_or(0) as u32;
                let events = on!(&mut self.app, h => h.happened(id, &args["what"]));
                self.take(&args["state"])?;
                self.machine.output.clear();
                self.told = 0;
                self.with_book(|s| {
                    s.begin(args);
                    match on!(&mut s.app, h => s.machine.start_events(&mut **h, events)) {
                        Ok(true) => s.slice(budget, false),
                        Ok(false) => s.end(json!({ "status": "idle" })),
                        Err(f) => s.failed(f),
                    }
                })
            }
            _ => Err(format!("unknown method {method}")),
        }
    }

    fn breaks(&mut self, args: &Json) {
        if let Some(list) = args["breaks"].as_array() {
            self.machine.breaks = list.iter().filter_map(|b| {
                let m = self.modules.iter().position(|m| Some(m.as_str()) == b["module"].as_str())?;
                Some((m, b["line"].as_u64()? as u32))
            }).collect();
        }
    }

    /// The page's document, its selection and names, and the other documents that are open.
    fn take(&mut self, state: &Json) -> Result<(), String> {
        on!(&mut self.app, h => {
            h.app.projects.clear(); // (the user may have changed the modules since the last run)
            if state["docs"].is_array() {
                h.app.open_now(&state["docs"]);
            }
            h.app.home().take_state(state)?;
            (h.app.slots[0].name, h.app.slots[0].path) = h.app.home().title();
            if let Some(k) = state["key"].as_str() {
                h.app.slots[0].key = k.into();
            }
        });
        if let Some(u) = state["user"].as_str() {
            self.machine.user = u.into();
            on!(&mut self.app, h => h.app.user = u.into());
        }
        if let (Some(w), Some(h)) = (state["screen"][0].as_f64(), state["screen"][1].as_f64()) {
            self.machine.screen = (w as i32, h as i32);
        }
        self.front = 0;
        self.keeps.truncate(1);
        match &mut self.app {
            App::Sheet(_) => {}
            App::Word(h) => self.keeps[0].at = h.app.home().selection_json(),
            App::Slide(h) => if state["pres"].is_object() {
                self.keeps[0].sent = h.app.home().page_pres().into_owned();
            },
        }
        Ok(())
    }

    /// The workbook is in the host: what it was, its sheets and the selection.
    fn begin(&mut self, args: &Json) {
        if let App::Sheet(h) = &mut self.app {
            let h = h.app.home();
            if let Some(ms) = args["now"].as_f64() {
                h.wb.now_ms = Some(ms);
            }
            if let Some(tz) = args["tz"].as_f64() {
                h.wb.tz_minutes = tz;
            }
            h.sync();
            if args["state"]["selection"].is_object() {
                h.set_selection(&args["state"]["selection"]);
            }
            let doc = h.wb.doc.clone();
            self.keeps[0].books = Some(Books { before: doc.clone(), shown: doc, styles: h.wb.styles.list.len() });
        }
    }

    /// Makes the macro or the handlers of an event ready; false: nothing is to run.
    fn ready(&mut self, args: &Json) -> Result<bool, Failure> {
        if let Some(name) = args["macro"].as_str() {
            let form = name.strip_suffix(".Show").map(|f| format!("{SHOWS}.Show_{f}")).filter(|n| self.machine.find(n).is_some());
            let name = form.as_deref().unwrap_or(name);
            let list = args["args"].as_array().map(|a| a.iter().map(value_of).collect()).unwrap_or_default();
            return on!(&mut self.app, h => self.machine.start(&mut **h, name, list)).map(|()| true);
        }
        let e = &args["event"];
        let events = match &mut self.app {
            App::Sheet(h) => h.app.home().user_events(e),
            App::Word(h) => h.app.home().user_events(e),
            App::Slide(_) => Vec::new(),
        };
        let mut events = on!(&self.app, h => h.app.events_out(events));
        if let Some(key) = e["doc"].as_str() {
            events = on!(&mut self.app, h => h.app.app_events(e["name"].as_str().unwrap_or(""), key));
        }
        let any = on!(&mut self.app, h => self.machine.start_events(&mut **h, events))?;
        // The older way: a macro with a certain name.
        let auto = match (&self.app, e["name"].as_str()) { (App::Sheet(_), Some("open")) => "Auto_Open", (App::Sheet(_), Some("beforeclose")) => "Auto_Close", (App::Word(_), Some("open")) => "AutoOpen", (App::Word(_), Some("new")) => "AutoNew", (App::Word(_), Some("beforeclose")) => "AutoClose", _ => return Ok(any) };
        if !any && self.machine.find(auto).is_some() {
            return on!(&mut self.app, h => self.machine.start(&mut **h, auto, Vec::new())).map(|()| true);
        }
        Ok(any)
    }

    fn slice(&mut self, budget: u64, event: bool) -> Json {
        let status = on!(&mut self.app, h => self.machine.run(&mut **h, budget as _));
        match status {
            Status::Done(_) => {
                // Cancel of a Before… event.
                let cancel = event && matches!(self.machine.last_result(), Value::Array(a) if a.data.last().is_some_and(|v| matches!(v, Value::Bool(true))));
                self.end(json!({ "status": "done", "cancel": cancel }))
            }
            Status::More => {
                let mut r = json!({ "status": "more" });
                self.news(&mut r);
                r
            }
            Status::Ask(q) => {
                let mut r = json!({ "status": "ask", "ask": q });
                self.news(&mut r);
                self.document(&mut r);
                r
            }
            Status::Paused { module, line } => {
                let locals: Vec<Json> = self.machine.locals().into_iter().map(|(n, t, v)| json!([n, t, v])).collect();
                let mut r = json!({ "status": "paused", "module": module, "line": line, "locals": locals });
                self.news(&mut r);
                self.document(&mut r);
                r
            }
            Status::Failed(f) => self.failed(f),
        }
    }

    fn failed(&mut self, f: Failure) -> Json {
        self.machine.stop();
        on!(&mut self.app, h => h.close_all());
        self.end(json!({ "status": "failed", "error": { "number": f.number, "message": f.message, "module": f.module, "proc": f.proc, "line": f.line, "compile": f.compile } }))
    }

    /// The output since the last time, the forms when they changed, what the page is asked to do.
    fn news(&mut self, r: &mut Json) {
        let out = &self.machine.output;
        if out.len() < self.told || !out.is_char_boundary(self.told) {
            self.told = 0;
        }
        if out.len() > self.told {
            r["output"] = json!(&out[self.told..]);
            self.told = out.len();
        }
        let shown = on!(&self.app, h => h.visible());
        if shown != self.forms {
            r["forms"] = shown.clone();
            self.forms = shown;
        }
        let (message, mut wishes) = match &mut self.app {
            App::Sheet(h) => told(&mut h.app, |x| (x.status.clone(), std::mem::take(&mut x.wishes))),
            App::Word(h) => told(&mut h.app, |x| (x.status.clone(), std::mem::take(&mut x.wishes))),
            App::Slide(h) => told(&mut h.app, |x| (x.status.clone(), std::mem::take(&mut x.wishes))),
        };
        wishes.append(&mut self.machine.wishes);
        r["message"] = json!(message);
        if !wishes.is_empty() {
            r["wishes"] = Json::Array(wishes);
        }
    }

    /// The documents as they are now, when they changed since the page last heard of them: the macros'
    /// own in the reply, the others in `docs: [{key, …}]`; `front`: the one in front now.
    fn document(&mut self, r: &mut Json) {
        let n = on!(&self.app, h => h.app.slots.len());
        while self.keeps.len() < n {
            self.keeps.push(Keep::default());
        }
        self.document_at(0, r);
        let mut docs = Vec::new();
        for i in 1..n {
            let mut one = json!({});
            self.document_at(i, &mut one);
            if one.as_object().is_some_and(|o| !o.is_empty()) {
                one["key"] = json!(on!(&self.app, h => h.app.slots[i].key.clone()));
                docs.push(one);
            }
        }
        if !docs.is_empty() {
            r["docs"] = Json::Array(docs);
        }
        let front = on!(&self.app, h => h.app.active);
        if front != self.front {
            r["front"] = json!(on!(&self.app, h => h.app.slots[front].key.clone()));
            self.front = front;
        }
    }
    fn document_at(&mut self, i: usize, r: &mut Json) {
        let keep = &mut self.keeps[i];
        match &mut self.app {
            App::Sheet(h) => {
                let s = &mut h.app.slots[i];
                let (Some(h), Some(b)) = (s.host.as_mut().filter(|_| s.ready), &mut keep.books) else { return };
                let wb = &mut h.wb;
                if wb.doc != b.shown || wb.styles.list.len() != b.styles {
                    r["delta"] = sheetcore::json::delta(wb, &b.shown, b.styles, None, false);
                    b.shown = wb.doc.clone();
                    b.styles = wb.styles.list.len();
                }
                if h.moved {
                    r["selection"] = h.selection_json();
                    h.moved = false;
                }
            }
            App::Word(h) => {
                let s = &mut h.app.slots[i];
                let Some(h) = s.host.as_mut().filter(|_| s.ready) else { return };
                // The selection is a bookmark in the document; a new one alone also brings it.
                let at = h.selection_json();
                if h.changed || at != keep.at {
                    r["model"] = serde_json::to_value(h.document_selected()).unwrap_or(Json::Null);
                    r["changed"] = json!(h.changed);
                    h.changed = false;
                    keep.at = at;
                }
            }
            App::Slide(h) => {
                let s = &mut h.app.slots[i];
                let Some(h) = s.host.as_mut().filter(|_| s.ready) else { return };
                let now = h.page_pres();
                if *now != keep.sent {
                    r["pres"] = serde_json::to_value(&*now).unwrap_or(Json::Null);
                    keep.sent = now.into_owned();
                }
                let at = h.selection_json();
                if i == 0 || at != keep.at {
                    r["selection"] = at.clone();
                    keep.at = at;
                }
            }
        }
    }

    /// A run is over: settings go back, the workbook gets its undo step, the page the rest.
    fn end(&mut self, mut r: Json) -> Json {
        let mut again = Vec::new();
        match &mut self.app {
            App::Sheet(h) => for (i, (s, k)) in h.app.slots.iter_mut().zip(&self.keeps).enumerate() {
                let Some(h) = s.host.as_mut().filter(|_| s.ready) else { continue };
                h.end_run();
                if let Some(b) = k.books.as_ref().filter(|b| h.wb.doc != b.before) {
                    h.wb.push_undo("macro", b.before.clone());
                    again.push(i);
                }
            },
            App::Word(h) => h.app.slots.iter_mut().filter_map(|s| s.host.as_mut()).for_each(|h| h.end_run()),
            App::Slide(h) => h.app.slots.iter_mut().filter_map(|s| s.host.as_mut()).for_each(|h| h.end_run()),
        }
        self.document(&mut r);
        for i in again {
            // The cells went to the page before; that the run can be undone did not.
            let App::Sheet(h) = &mut self.app else { break };
            let s = &mut h.app.slots[i];
            let (Some(x), Some(b)) = (s.host.as_mut(), &self.keeps[i].books) else { continue };
            let mut fresh = || sheetcore::json::delta(&mut x.wb, &b.shown, b.styles, None, false);
            if i == 0 {
                if r.get("delta").is_none() {
                    r["delta"] = fresh();
                }
                continue;
            }
            if r["docs"].is_null() {
                r["docs"] = json!([]);
            }
            let Some(docs) = r["docs"].as_array_mut() else { continue };
            match docs.iter_mut().find(|d| d["key"].as_str() == Some(&s.key)) {
                Some(d) => if d.get("delta").is_none() {
                    d["delta"] = fresh();
                },
                None => docs.push(json!({ "key": s.key, "delta": fresh() })),
            }
        }
        self.keeps.iter_mut().for_each(|k| k.books = None);
        self.news(&mut r);
        match &mut self.app {
            App::Sheet(h) => h.app.home().status = None,
            App::Word(h) => h.app.home().status = None,
            App::Slide(h) => h.app.home().status = None,
        }
        r
    }
}

/// The message and the wishes of the documents' hosts.
fn told<H: DocHost>(desk: &mut Desk<H>, f: impl Fn(&mut H) -> (Option<String>, Vec<Json>)) -> (Option<String>, Vec<Json>) {
    let mut message = None;
    let mut wishes = std::mem::take(&mut desk.wishes);
    for s in &mut desk.slots {
        if let Some(h) = &mut s.host {
            let (m, w) = f(h);
            message = message.or(m);
            wishes.extend(w);
        }
    }
    (message, wishes)
}
