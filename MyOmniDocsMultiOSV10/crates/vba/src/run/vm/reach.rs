//! What reaches outside the document, always with the page's help: files, programs, the environment
//! (the page or the desktop's host asks the user), and stand-ins for the few library functions macros commonly declare (Sleep, tick counts, timers).

use super::*;

/// A file or folder as the file system object gives it.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct FileItem {
    pub path: String,
    pub size: f64,
    pub date: f64,
    pub folder: bool,
}

#[derive(Debug)]
pub enum Files {
    System,
    /// (Its path changes when the macro moves it.)
    Item(RefCell<FileItem>),
    /// A drive as the host tells of it.
    Drive(Json),
    Drives(Vec<Value>),
    /// The object that starts programs.
    Shell,
    Environment,
    /// A program that ended: its exit code, its number, the streams of its output and its errors.
    Ran { code: i32, id: f64, out: i32, err: i32 },
    /// The files (false) or subfolders (true) of a folder.
    List(Vec<Value>, bool),
    /// An open text file's number.
    Stream(i32),
}

/// What the answer to a question about files is for.
pub(super) enum Want {
    /// Dir: the names that match.
    Dir,
    Exists(bool),
    Item(bool),
    /// Files (false) or SubFolders (true) of a folder, and which one of them when one is named.
    List(bool, Option<Args>),
    Size,
    Date,
    Attr,
    Text,
    Done,
    /// A folder that was made.
    Made(String),
    /// A program that was started: its number.
    Started,
    /// Its exit code, when the macro waited for it.
    Code(bool),
    /// An object with its output.
    Ran,
    /// A drive (None: all of them) and whether only its being there was asked.
    Drives(Option<String>, bool),
    /// A folder of the system, and whether only its path is wanted.
    Folder(bool),
    /// A file object that moved.
    Moved(Rc<Files>, String),
    /// A setting, and what it is when there is none.
    Setting(Value),
    Settings,
    /// The same for an assignment: no value is left.
    Set(Box<Want>),
    /// A text file that was opened: its number, its path, whether text is added to it.
    Stream(i32, String, bool),
}

/// The stand-in for a declared library function; "" when there is none.
pub fn native_kind(lib: &str, name: &str) -> &'static str {
    let lib = lib.rsplit(['\\', '/']).next().unwrap_or(lib).to_lowercase();
    let lib = lib.trim_end_matches(".dll");
    let name = name.to_lowercase();
    match (lib, name.as_str()) {
        ("kernel32", "sleep") => "sleep",
        ("kernel32", "gettickcount" | "gettickcount64") | ("winmm", "timegettime") => "ticks",
        ("kernel32", "queryperformancecounter") => "counter",
        ("kernel32", "queryperformancefrequency") => "frequency",
        ("kernel32", "beep") | ("user32", "messagebeep") => "beep",
        ("user32", "settimer") => "settimer",
        ("user32", "killtimer") => "killtimer",
        ("user32", "getsystemmetrics") => "metrics",
        ("advapi32", "getusername" | "getusernamea" | "getusernamew") => "username",
        _ => "",
    }
}

/// Numbers AddressOf gives start here.
const ADDRESS: i64 = 0x10_0000;
/// The numbers of text streams, beside those of `Open … As #n`.
const STREAMS: i32 = 600;

fn base_name(p: &str) -> &str {
    p.trim_end_matches(['\\', '/']).rsplit(['\\', '/']).next().unwrap_or("")
}

fn parent_of(p: &str) -> &str {
    let p = p.trim_end_matches(['\\', '/']);
    match p.rfind(['\\', '/']) {
        // The root of a drive keeps its line.
        Some(i) if i == 0 || p[..i].ends_with(':') => &p[..i + 1],
        Some(i) => &p[..i],
        None => "",
    }
}

fn joined(folder: &str, name: &str) -> String {
    let sep = if folder.contains('/') && !folder.contains('\\') { "/" } else { "\\" };
    if folder.is_empty() || folder.ends_with(['\\', '/']) {
        format!("{folder}{name}")
    } else {
        format!("{folder}{sep}{name}")
    }
}

fn item_of(a: &Json) -> Option<FileItem> {
    Some(FileItem { path: a["path"].as_str()?.to_string(), size: a["size"].as_f64().unwrap_or(0.0), date: a["date"].as_f64().unwrap_or(0.0), folder: a["folder"].as_bool().unwrap_or(false) })
}

fn files(f: Files) -> Value {
    Value::obj(Obj::Files(Rc::new(f)))
}
fn item(i: FileItem) -> Value {
    files(Files::Item(RefCell::new(i)))
}

/// "c", "C:" and "C:\\" name the same drive.
fn letter(t: &str) -> String {
    t.trim_end_matches([':', '\\', '/']).to_uppercase()
}

/// Copying into a folder keeps the name.
fn copy_question(from: &str, to: &str) -> Json {
    let to = if to.ends_with(['\\', '/']) { joined(to, base_name(from)) } else { to.to_string() };
    json!({ "kind": "files", "what": "copy", "path": from, "to": to })
}

impl Files {
    pub fn type_name(&self) -> &'static str {
        match self {
            Files::System => "FileSystemObject",
            Files::Item(i) if i.borrow().folder => "Folder",
            Files::Item(_) => "File",
            Files::Drive(_) => "Drive",
            Files::Drives(_) => "Drives",
            Files::Shell => "WshShell",
            Files::Environment => "WshEnvironment",
            Files::Ran { .. } => "WshExec",
            Files::List(_, true) => "Folders",
            Files::List(_, false) => "Files",
            Files::Stream(_) => "TextStream",
        }
    }

    /// Members that need no question.
    pub fn plain(&self, name: &str, args: &Args) -> Run<Value> {
        match (self, name) {
            (Files::List(l, _) | Files::Drives(l), "count") => Ok(Value::int(l.len() as i64)),
            (Files::List(l, _), "item" | "") => {
                let key = args.need(0, "key")?.to_text()?.to_lowercase();
                let named = |v: &&Value| match v {
                    Value::Object(Some(Obj::Files(f))) => matches!(&**f, Files::Item(i) if *base_name(&i.borrow().path).to_lowercase() == *key),
                    _ => false,
                };
                l.iter().find(named).cloned().ok_or_else(|| RtError::new(53))
            }
            (Files::Drives(l), "item" | "") => {
                let key = letter(&args.need(0, "key")?.to_text()?);
                let named = |v: &&Value| matches!(v, Value::Object(Some(Obj::Files(f))) if matches!(&**f, Files::Drive(d) if letter(d["path"].as_str().unwrap_or("")) == key));
                l.iter().find(named).cloned().ok_or_else(|| RtError::new(68))
            }
            (Files::Drive(d), _) => {
                let text = |k: &str| Value::str(d[k].as_str().unwrap_or(""));
                let size = |k: &str| d[k].as_f64().filter(|_| d["ready"] == json!(true)).map(Value::Double).ok_or_else(|| RtError::new(71));
                Ok(match name {
                    "" | "path" => text("path"),
                    "driveletter" => text("letter"),
                    "isready" => Value::Bool(d["ready"] == json!(true)),
                    "drivetype" => Value::Long(d["type"].as_i64().unwrap_or(0) as i32),
                    "totalsize" => size("total")?,
                    "freespace" | "availablespace" => size("free")?,
                    "volumename" => text("name"),
                    "filesystem" => text("system"),
                    "serialnumber" => Value::Long(d["serial"].as_i64().unwrap_or(0) as i32),
                    "sharename" => Value::str(""),
                    "rootfolder" => item(FileItem { path: joined(d["path"].as_str().unwrap_or(""), ""), folder: true, ..Default::default() }),
                    _ => return Err(RtError::no_member("Drive", name)),
                })
            }
            (Files::Item(i), "" | "path") => Ok(Value::str(&i.borrow().path)),
            _ => Err(RtError::new(438)),
        }
    }
}

impl Machine {
    fn question(&mut self, what: &str, path: &str, want: Want) -> Run<Flow> {
        self.waiting = Some(Waiting::Files(want));
        Ok(Flow::Ask(json!({ "kind": "files", "what": what, "path": path })))
    }

    /// Something the desktop's host does when the user allows it there (src-tauri/src/macroact.rs).
    fn act(&mut self, want: Want, mut q: Json) -> Run<Flow> {
        q["kind"] = json!("act");
        self.waiting = Some(Waiting::Files(want));
        Ok(Flow::Ask(q))
    }
    fn setting(&mut self, want: Want, mut q: Json) -> Run<Flow> {
        q["kind"] = json!("setting");
        self.waiting = Some(Waiting::Files(want));
        Ok(Flow::Ask(q))
    }

    /// The statements and functions that reach further: programs, deleting, keys, settings.
    fn reach(&mut self, name: &str, list: &[Value]) -> Run<Flow> {
        let given = |i: usize| list.get(i).filter(|v| !matches!(v, Value::Missing));
        let text = |i: usize| given(i).map_or(Ok(String::new()), |v| v.to_text().map(|t| t.to_string()));
        let number = |i: usize, or: i32| given(i).map_or(Ok(or), Value::to_i32);
        let v = match name {
            "shell" => return self.act(Want::Started, json!({ "what": "shell", "text": text(0)?, "number": number(1, 2)? })),
            "kill" => return self.act(Want::Done, json!({ "what": "deletefile", "path": text(0)? })),
            "rmdir" => return self.act(Want::Done, json!({ "what": "rmdir", "path": text(0)? })),
            "name" => return self.act(Want::Done, json!({ "what": "name", "path": text(0)?, "to": text(1)? })),
            "setattr" => return self.act(Want::Done, json!({ "what": "setattr", "path": text(0)?, "number": number(1, 0)? })),
            "sendkeys" => return self.act(Want::Done, json!({ "what": "keys", "text": text(0)? })),
            "appactivate" => return self.act(Want::Done, json!({ "what": "activate", "text": text(0)? })),
            "chdir" => return self.question("chdir", &text(0)?, Want::Done),
            "chdrive" => {
                let l = text(0)?.chars().next().map_or(String::new(), |c| format!("{c}:\\"));
                return self.question("chdir", &l, Want::Done);
            }
            "savesetting" => return self.setting(Want::Done, json!({ "what": "set", "app": text(0)?, "section": text(1)?, "key": text(2)?, "value": text(3)? })),
            "deletesetting" => {
                let part = |i: usize| given(i).map(|_| text(i)).transpose();
                let q = json!({ "what": "delete", "app": text(0)?, "section": part(1)?, "key": part(2)? });
                return self.setting(Want::Done, q);
            }
            "getsetting" => return self.setting(Want::Setting(Value::str(&text(3)?)), json!({ "what": "get", "app": text(0)?, "section": text(1)?, "key": text(2)? })),
            "getallsettings" => return self.setting(Want::Settings, json!({ "what": "all", "app": text(0)?, "section": text(1)? })),
            // What the program was started with is not told.
            "command" => Value::str(""),
            "seek" | "loc" => self.file_place(name, number(0, 0)?, None)?,
            "seekto" => self.file_place(name, number(0, 0)?, given(1))?,
            "lock" => {
                self.file_place("loc", number(0, 0)?, None)?;
                Value::Empty
            }
            _ => return Err(RtError::new(51)),
        };
        self.push(v);
        Ok(Flow::Next)
    }

    /// Dir, FileLen, MkDir and their like.
    pub(super) fn file_function(&mut self, s: Special, list: &[Value]) -> Run<Flow> {
        let text = |i: usize| list.get(i).filter(|v| !matches!(v, Value::Missing)).map(|v| v.to_text().map(|t| t.to_string())).transpose();
        let need = |i: usize| text(i).and_then(|t| t.ok_or_else(|| RtError::new(449)));
        match s {
            Special::Dir => match text(0)? {
                Some(p) => {
                    let attributes = list.get(1).filter(|v| !matches!(v, Value::Missing)).map_or(Ok(0), Value::to_i32)?;
                    self.waiting = Some(Waiting::Files(Want::Dir));
                    Ok(Flow::Ask(json!({ "kind": "files", "what": "dir", "path": p, "folders": attributes & 16 != 0 })))
                }
                None => {
                    let next = if self.dir.is_empty() { String::new() } else { self.dir.remove(0) };
                    self.push(Value::str(&next));
                    Ok(Flow::Next)
                }
            },
            Special::FileLen => self.question("stat", &need(0)?, Want::Size),
            Special::FileDate => self.question("stat", &need(0)?, Want::Date),
            Special::GetAttr => self.question("stat", &need(0)?, Want::Attr),
            Special::CurDir => self.question("current", "", Want::Text),
            Special::MkDir => self.question("mkdir", &need(0)?, Want::Done),
            Special::FileCopy => {
                self.waiting = Some(Waiting::Files(Want::Done));
                Ok(Flow::Ask(json!({ "kind": "files", "what": "copy", "path": need(0)?, "to": need(1)? })))
            }
            Special::Environ => {
                let v = need(0)?.to_lowercase();
                if v != "username" {
                    return self.act(Want::Text, json!({ "what": "environ", "text": need(0)? }));
                }
                self.push(Value::str(&self.user.clone()));
                Ok(Flow::Next)
            }
            Special::Reach(name) => self.reach(name, list),
            _ => Err(RtError::new(51)),
        }
    }

    /// The page's answer about files.
    pub(super) fn files_answer(&mut self, want: Want, a: Json) -> Run<Flow> {
        let want = match want {
            Want::Set(w) => {
                self.files_answer(*w, a)?;
                self.pop()?;
                return Ok(Flow::Next);
            }
            w => w,
        };
        let it = item_of(&a);
        let done = |v: Value| if a == json!(true) { Ok(v) } else { Err(RtError::new(70)) };
        let v = match want {
            Want::Dir => {
                self.dir = a["names"].as_array().into_iter().flatten().filter_map(|n| n.as_str().map(String::from)).collect();
                let first = if self.dir.is_empty() { String::new() } else { self.dir.remove(0) };
                Value::str(&first)
            }
            Want::Exists(folder) => Value::Bool(it.is_some_and(|i| i.folder == folder)),
            Want::Item(folder) => item(it.filter(|i| i.folder == folder).ok_or_else(|| RtError::new(if folder { 76 } else { 53 }))?),
            Want::List(folders, which) => {
                let items: Vec<Value> = a["items"].as_array().into_iter().flatten().filter_map(item_of).filter(|i| i.folder == folders).map(item).collect();
                let list = Files::List(items, folders);
                match which {
                    Some(args) => list.plain("item", &args)?,
                    None => files(list),
                }
            }
            Want::Size => Value::int(it.filter(|i| !i.folder).ok_or_else(|| RtError::new(53))?.size as i64),
            Want::Date => Value::Date(it.ok_or_else(|| RtError::new(53))?.date),
            Want::Attr => Value::Int(if it.ok_or_else(|| RtError::new(53))?.folder { 16 } else { 32 }),
            Want::Text => Value::str(a["text"].as_str().unwrap_or("")),
            Want::Done | Want::Set(_) => done(Value::Empty)?,
            Want::Made(path) => done(item(FileItem { path, size: 0.0, date: crate::run::clock(), folder: true }))?,
            Want::Started => Value::Double(a["id"].as_f64().ok_or_else(|| RtError::new(70))?),
            Want::Code(wait) => Value::Long(if wait { a["code"].as_i64().unwrap_or(0) as i32 } else { 0 }),
            Want::Ran => {
                let mut stream = |k: &str| {
                    let bytes = base64::Engine::decode(&base64::engine::general_purpose::STANDARD, a[k].as_str().unwrap_or("")).unwrap_or_default();
                    let n = (STREAMS..).find(|n| !self.files.contains_key(n)).unwrap_or(STREAMS);
                    self.files.insert(n, FileState::Read(crate::project::decode(&bytes, crate::run::code_page()).chars().collect(), 0));
                    n
                };
                let (out, err) = (stream("out"), stream("err"));
                files(Files::Ran { code: a["code"].as_i64().unwrap_or(0) as i32, id: a["id"].as_f64().unwrap_or(0.0), out, err })
            }
            Want::Drives(which, there) => {
                let all = a["items"].as_array().cloned().unwrap_or_default();
                match which {
                    None => files(Files::Drives(all.into_iter().map(|d| files(Files::Drive(d))).collect())),
                    Some(w) => {
                        let found = all.into_iter().find(|d| letter(d["path"].as_str().unwrap_or("")) == letter(&w));
                        if there { Value::Bool(found.is_some()) } else { files(Files::Drive(found.ok_or_else(|| RtError::new(68))?)) }
                    }
                }
            }
            Want::Folder(path) => {
                let p = a["path"].as_str().unwrap_or("").to_string();
                if path { Value::str(&p) } else { item(FileItem { path: p, folder: true, ..Default::default() }) }
            }
            Want::Moved(f, to) => {
                let v = done(Value::Empty)?;
                if let Files::Item(i) = &*f {
                    i.borrow_mut().path = to;
                }
                v
            }
            Want::Setting(or) => a["text"].as_str().map_or(or, Value::str),
            Want::Settings => match a["list"].as_array().filter(|l| !l.is_empty()) {
                Some(l) => {
                    let mut g = Array::grid(l.len(), 2, |r, c| Value::str(l[r][c].as_str().unwrap_or("")));
                    g.dims = vec![(0, l.len() as i32 - 1), (0, 1)];
                    Value::Array(Rc::new(g))
                }
                None => Value::Empty,
            },
            Want::Stream(n, path, append) => {
                let t = a["text"].as_str();
                if t.is_none() && !append {
                    return Err(RtError::new(53));
                }
                let t = t.unwrap_or("").to_string();
                self.files.insert(n, if append { FileState::Write(path, t) } else { FileState::Read(t.chars().collect(), 0) });
                files(Files::Stream(n))
            }
        };
        self.push(v);
        Ok(Flow::Next)
    }

    fn stream(&mut self, path: &str, mode: i32) -> Run<Flow> {
        let n = (STREAMS..).find(|n| !self.files.contains_key(n)).unwrap_or(STREAMS);
        match mode {
            2 => {
                self.files.insert(n, FileState::Write(path.into(), String::new()));
                self.push(files(Files::Stream(n)));
                Ok(Flow::Next)
            }
            1 | 8 => {
                self.waiting = Some(Waiting::Files(Want::Stream(n, path.into(), mode == 8)));
                Ok(Flow::Ask(json!({ "kind": "open", "path": path, "append": mode == 8 })))
            }
            _ => Err(RtError::new(5)),
        }
    }

    /// Members of the file objects.
    pub(super) fn files_member(&mut self, o: &Rc<Files>, name: &str, a: &Args) -> Run<Flow> {
        let text = |i: usize, n: &str| a.need(i, n).and_then(|v| v.to_text()).map(|t| t.to_string());
        let mode = |i: usize| a.get(i, "iomode").map_or(Ok(1), |v| v.to_i32());
        let v = match &**o {
            Files::System => match name {
                "fileexists" => return self.question("stat", &text(0, "filespec")?, Want::Exists(false)),
                "folderexists" => return self.question("stat", &text(0, "folderspec")?, Want::Exists(true)),
                "getfile" => return self.question("stat", &text(0, "filepath")?, Want::Item(false)),
                "getfolder" => return self.question("stat", &text(0, "folderpath")?, Want::Item(true)),
                "getfilename" => Value::str(base_name(&text(0, "path")?)),
                "getbasename" => {
                    let t = text(0, "path")?;
                    let n = base_name(&t);
                    Value::str(n.rsplit_once('.').map_or(n, |x| x.0))
                }
                "getextensionname" => Value::str(base_name(&text(0, "path")?).rsplit_once('.').map_or("", |x| x.1)),
                "getparentfoldername" => Value::str(parent_of(&text(0, "path")?)),
                "getabsolutepathname" => Value::str(&text(0, "path")?),
                "getdrivename" => {
                    let t = text(0, "path")?;
                    Value::str(if t.get(1..2) == Some(":") { &t[..2] } else { "" })
                }
                "buildpath" => Value::str(&joined(&text(0, "path")?, &text(1, "name")?)),
                "gettempname" => Value::str(&format!("rad{:05X}.tmp", (crate::run::clock().fract() * 1_048_575.0) as u32)),
                "opentextfile" => return self.stream(&text(0, "filename")?, mode(1)?),
                "createtextfile" => return self.stream(&text(0, "filename")?, 2),
                "createfolder" => {
                    let p = text(0, "path")?;
                    return self.question("mkdir", &p, Want::Made(p.clone()));
                }
                "copyfile" => {
                    let q = copy_question(&text(0, "source")?, &text(1, "destination")?);
                    self.waiting = Some(Waiting::Files(Want::Done));
                    return Ok(Flow::Ask(q));
                }
                "deletefile" | "deletefolder" => {
                    let p = text(0, if name == "deletefile" { "filespec" } else { "folderspec" })?;
                    return self.act(Want::Done, json!({ "what": name, "path": p }));
                }
                "movefile" | "movefolder" | "copyfolder" => {
                    let (from, to) = (text(0, "source")?, text(1, "destination")?);
                    let over = a.get(2, "overwrite").map_or(Ok(true), |v| v.to_i32().map(|n| n != 0))?;
                    return self.act(Want::Done, json!({ "what": name, "path": from, "to": to, "replace": name == "copyfolder" && over }));
                }
                "getspecialfolder" => {
                    let n = a.need(0, "folderspec")?.to_i32()?;
                    return self.act(Want::Folder(false), json!({ "what": "folder", "number": n }));
                }
                "drives" => {
                    let which = a.get(0, "key").map(|k| k.to_text().map(|t| t.to_string())).transpose()?;
                    return self.act(Want::Drives(which, false), json!({ "what": "drives" }));
                }
                "getdrive" | "driveexists" => return self.act(Want::Drives(Some(text(0, "drivespec")?), name == "driveexists"), json!({ "what": "drives" })),
                _ => return Err(RtError::no_member(o.type_name(), name)),
            },
            Files::Item(i) => {
                let i = i.borrow().clone();
                match name {
                "path" | "" => Value::str(&i.path),
                "name" | "shortname" => Value::str(base_name(&i.path)),
                "size" if !i.folder => Value::int(i.size as i64),
                "datelastmodified" | "datecreated" | "datelastaccessed" => Value::Date(i.date),
                "attributes" => Value::Long(if i.folder { 16 } else { 32 }),
                "type" if i.folder => Value::str("File folder"),
                "type" => Value::str(format!("{} File", base_name(&i.path).rsplit_once('.').map_or("", |x| x.1).to_uppercase()).trim_start()),
                "parentfolder" => item(FileItem { path: parent_of(&i.path).into(), folder: true, ..Default::default() }),
                "files" | "subfolders" if i.folder => return self.question("list", &i.path, Want::List(name == "subfolders", (!a.is_empty()).then(|| a.clone()))),
                "openastextstream" if !i.folder => return self.stream(&i.path, mode(0)?),
                "createtextfile" if i.folder => return self.stream(&joined(&i.path, &text(0, "filename")?), 2),
                "copy" if !i.folder => {
                    let q = copy_question(&i.path, &text(0, "destination")?);
                    self.waiting = Some(Waiting::Files(Want::Done));
                    return Ok(Flow::Ask(q));
                }
                "copy" => {
                    let over = a.get(1, "overwrite").map_or(Ok(true), |v| v.to_i32().map(|n| n != 0))?;
                    return self.act(Want::Done, json!({ "what": "copyfolder", "path": i.path, "to": text(0, "destination")?, "replace": over }));
                }
                "delete" => return self.act(Want::Done, json!({ "what": if i.folder { "deletefolder" } else { "deletefile" }, "path": i.path })),
                "move" => {
                    let to = text(0, "destination")?;
                    let new = if to.ends_with(['\\', '/']) { joined(&to, base_name(&i.path)) } else { to.clone() };
                    return self.act(Want::Moved(o.clone(), new), json!({ "what": if i.folder { "movefolder" } else { "movefile" }, "path": i.path, "to": to }));
                }
                "drive" => return self.act(Want::Drives(Some(i.path.get(..2).unwrap_or("").to_string()), false), json!({ "what": "drives" })),
                _ => return Err(RtError::no_member(o.type_name(), name)),
                }
            }
            Files::List(..) | Files::Drive(_) | Files::Drives(_) => o.plain(name, a)?,
            Files::Stream(n) => return self.stream_member(*n, name, a),
            Files::Shell => return self.shell_member(name, a),
            Files::Environment => return self.act(Want::Text, json!({ "what": "environ", "text": text(0, "name")? })),
            Files::Ran { code, id, out, err } => match name {
                "stdout" => files(Files::Stream(*out)),
                "stderr" => files(Files::Stream(*err)),
                "exitcode" => Value::Long(*code),
                "processid" => Value::Double(*id),
                // It ended before the macro went on.
                "status" => Value::Long(1),
                "terminate" => Value::Empty,
                _ => return Err(RtError::no_member(o.type_name(), name)),
            },
        };
        self.push(v);
        Ok(Flow::Next)
    }

    /// The object that starts programs.
    fn shell_member(&mut self, name: &str, a: &Args) -> Run<Flow> {
        let text = |i: usize, n: &str| a.need(i, n).and_then(|v| v.to_text()).map(|t| t.to_string());
        let number = |i: usize, n: &str, or: i32| a.get(i, n).map_or(Ok(or), |v| v.to_i32());
        match name {
            "run" => {
                let wait = number(2, "waitonreturn", 0)? != 0;
                self.act(Want::Code(wait), json!({ "what": "shell", "text": text(0, "command")?, "number": number(1, "windowstyle", 1)?, "wait": wait }))
            }
            "exec" => self.act(Want::Ran, json!({ "what": "shell", "text": text(0, "command")?, "number": 1, "wait": true, "output": true })),
            "popup" => {
                let title = a.get(2, "title").map_or(Ok(String::new()), |v| v.to_text().map(|t| t.to_string()))?;
                let q = json!({ "kind": "msgbox", "prompt": text(0, "text")?, "buttons": number(3, "type", 0)?, "title": title });
                self.waiting = Some(Waiting::MsgBox);
                Ok(Flow::Ask(q))
            }
            "expandenvironmentstrings" => self.act(Want::Text, json!({ "what": "environ", "text": text(0, "text")? })),
            "environment" => {
                self.push(files(Files::Environment));
                Ok(Flow::Next)
            }
            "specialfolders" => self.act(Want::Folder(true), json!({ "what": "folder", "number": 3, "text": text(0, "name")? })),
            "currentdirectory" => self.question("current", "", Want::Text),
            "sendkeys" => self.reach("sendkeys", &[a.need(0, "keys")?]),
            "appactivate" => self.reach("appactivate", &[a.need(0, "title")?]),
            "regread" | "regwrite" | "regdelete" | "createshortcut" | "logevent" => Err(RtError::blocked(&format!("WshShell.{name}"))),
            _ => Err(RtError::no_member("WshShell", name)),
        }
    }

    /// Members that are set: a file's name and attributes, the current folder.
    pub(super) fn files_put(&mut self, o: &Rc<Files>, name: &str, v: &Value) -> Run<Flow> {
        match (&**o, name) {
            (Files::Item(i), "name") => {
                let from = i.borrow().path.clone();
                let to = joined(parent_of(&from), &v.to_text()?);
                self.act(Want::Set(Box::new(Want::Moved(o.clone(), to.clone()))), json!({ "what": "name", "path": from, "to": to }))
            }
            (Files::Item(i), "attributes") => {
                let path = i.borrow().path.clone();
                self.act(Want::Set(Box::new(Want::Done)), json!({ "what": "setattr", "path": path, "number": v.to_i32()? }))
            }
            (Files::Shell, "currentdirectory") => self.question("chdir", &v.to_text()?, Want::Set(Box::new(Want::Done))),
            _ => Err(RtError::no_member(o.type_name(), name)),
        }
    }

    fn stream_write(&mut self, n: i32, t: &str) -> Run<Value> {
        match self.files.get_mut(&n) {
            Some(FileState::Write(_, s)) if s.len() + t.len() < 100_000_000 => {
                s.push_str(t);
                Ok(Value::Empty)
            }
            _ => Err(RtError::new(54)),
        }
    }

    fn stream_member(&mut self, n: i32, name: &str, a: &Args) -> Run<Flow> {
        let given = || a.get(0, "text").map_or(Ok(String::new()), |v| v.to_text().map(|t| t.to_string()));
        let v = match name {
            "write" => self.stream_write(n, &given()?)?,
            "writeline" => self.stream_write(n, &format!("{}\r\n", given()?))?,
            "writeblanklines" => {
                let k = a.get(0, "lines").map_or(Ok(1), |v| v.to_i32())?.clamp(0, 1_000_000);
                self.stream_write(n, &"\r\n".repeat(k as usize))?
            }
            "close" => {
                self.push(Value::Empty);
                return Ok(match self.files.remove(&n) {
                    Some(FileState::Write(path, text)) => {
                        self.waiting = Some(Waiting::Save);
                        Flow::Ask(json!({ "kind": "save", "path": path, "text": text }))
                    }
                    _ => Flow::Next,
                });
            }
            "atendofstream" | "atendofline" | "readline" | "skipline" | "readall" | "read" | "skip" | "line" | "column" => {
                let (c, at) = self.reading(n)?;
                let from = *at;
                let mut part = |end: usize, next: usize, wanted: bool| {
                    let t: String = c[from..end].iter().collect();
                    *at = next.min(c.len());
                    if wanted { Value::str(&t) } else { Value::Empty }
                };
                match name {
                    "atendofstream" => Value::Bool(from >= c.len()),
                    "atendofline" => Value::Bool(from >= c.len() || matches!(c[from], '\r' | '\n')),
                    "line" => Value::Long(c[..from].iter().filter(|x| **x == '\n').count() as i32 + 1),
                    "column" => Value::Long((from - c[..from].iter().rposition(|x| *x == '\n').map_or(0, |i| i + 1)) as i32 + 1),
                    _ if from >= c.len() => return Err(RtError::new(62)),
                    "readline" | "skipline" => {
                        let end = (from..c.len()).find(|&i| matches!(c[i], '\r' | '\n')).unwrap_or(c.len());
                        let pair = c.get(end) == Some(&'\r') && c.get(end + 1) == Some(&'\n');
                        part(end, end + 1 + pair as usize, name == "readline")
                    }
                    "readall" => part(c.len(), c.len(), true),
                    _ => {
                        let k = a.get(0, "characters").map_or(Ok(1), |v| v.to_i32())?.max(0) as usize;
                        let end = (from + k).min(c.len());
                        part(end, end, name == "read")
                    }
                }
            }
            _ => return Err(RtError::no_member("TextStream", name)),
        };
        self.push(v);
        Ok(Flow::Next)
    }

    // ───────────────────────── stand-ins for library functions

    /// A number for a procedure, which the stand-in of SetTimer takes back.
    pub(super) fn address_of(&mut self, name: &str) -> Value {
        let i = self.addresses.iter().position(|n| n == name).unwrap_or_else(|| {
            self.addresses.push(name.to_string());
            self.addresses.len() - 1
        });
        Value::Long((ADDRESS + i as i64) as i32)
    }

    pub(super) fn native(&mut self, kind: &str, count: u16) -> Run<Flow> {
        let items = self.pop_items(count)?;
        let value = |i: usize| match items.get(i) {
            Some(Item::V(v)) => Ok(v.clone()),
            Some(Item::P(p)) => read(p),
            None => Err(RtError::new(449)),
        };
        let number = |i: usize| value(i)?.to_whole(i64::MIN / 2, i64::MAX / 2);
        // Local time in milliseconds: it grows steadily while the macro runs.
        let ms = crate::run::clock() * 86_400_000.0;
        // A 64-bit count in what the macro gave: Currency holds it in ten-thousandths.
        let count_to = |i: usize, n: f64| match items.get(i) {
            Some(Item::P(p)) => with_mut(p, &mut |v, ty| {
                *v = match ty {
                    Ty::Currency => Value::Currency(n as i64),
                    Ty::Double => Value::Double(n),
                    _ => Value::LongLong(n as i64),
                };
                Ok(())
            }),
            _ => Ok(()),
        };
        let v = match kind {
            "sleep" => {
                self.waiting = Some(Waiting::Nothing);
                return Ok(Flow::Ask(json!({ "kind": "wait", "ms": number(0)?.clamp(0, 3_600_000) })));
            }
            "ticks" => Value::Long((ms % 2_147_483_648.0) as i32),
            "counter" => {
                count_to(0, (ms % 8.64e10) * 10_000.0)?;
                Value::Long(1)
            }
            "frequency" => {
                count_to(0, 10_000_000.0)?;
                Value::Long(1)
            }
            "beep" => {
                self.wishes.push(json!({ "kind": "beep" }));
                Value::Long(1)
            }
            "metrics" => match number(0)? {
                0 | 16 | 78 => Value::Long(self.screen.0),
                1 | 17 | 79 => Value::Long(self.screen.1),
                // (0 is what the system says for what it does not know.)
                _ => Value::Long(0),
            },
            "username" => {
                let name = self.user.clone();
                let length = name.chars().count() + 1;
                if let Some(Item::P(p)) = items.first() {
                    let old = read(p)?.to_text()?.to_string();
                    let new: String = name.chars().chain(['\0']).chain(old.chars().skip(length)).collect();
                    write(p, Value::str(&new))?;
                }
                if let Some(Item::P(p)) = items.get(1) {
                    write(p, Value::Long(length as i32))?;
                }
                Value::Long(1)
            }
            "settimer" => {
                let at = number(3)? - ADDRESS;
                let proc = usize::try_from(at).ok().and_then(|i| self.addresses.get(i)).cloned().ok_or_else(|| RtError::new(5))?;
                let mut id = number(1)?;
                if id == 0 {
                    self.timers += 1;
                    id = 0x7000 + self.timers;
                }
                self.wishes.push(json!({ "kind": "timer", "id": id, "ms": number(2)?.max(10), "macro": proc }));
                Value::int(id)
            }
            "killtimer" => {
                self.wishes.push(json!({ "kind": "timer", "id": number(1)? }));
                Value::Long(1)
            }
            _ => return Err(RtError::new(453)),
        };
        self.push(v);
        Ok(Flow::Next)
    }
}
