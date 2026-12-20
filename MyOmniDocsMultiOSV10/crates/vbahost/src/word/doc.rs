//! Application, Document and what belongs to it: sections, headers, bookmarks, links, pictures,
//! shapes, fields, comments, notes, form fields, properties.

use super::*;
use crate::dialog::unit;
use docscore::model::{Comment, Control, Inline, Note, Place, Shape};
use docscore::util::{mm_to_pt, pt_to_mm};

/// The fields macros can make: the number, the app's name, the code.
const FIELDS: &[(i64, &str, &str)] = &[(33, "page", "PAGE"), (26, "pages", "NUMPAGES"), (31, "date", "DATE"), (32, "time", "TIME"), (15, "title", "TITLE"), (17, "author", "AUTHOR"), (29, "filename", "FILENAME")];

const SHAPES: &[(i64, &str)] = &[(1, "rect"), (5, "roundrect"), (9, "ellipse"), (7, "triangle"), (4, "diamond"), (33, "arrow"), (92, "star"), (105, "callout")];

const PROPS: &[(i32, &str)] = &[(1, "title"), (2, "subject"), (3, "author"), (4, "keywords"), (5, "comments"), (14, "number of pages"), (15, "number of words"), (16, "number of characters"), (23, "number of lines"), (18, "category"), (20, "manager"), (21, "company"), (24, "number of paragraphs")];

impl WordHost {
    // ───────────────────────── Application

    pub(super) fn app_call(&mut self, name: &str, a: Args) -> Run<Outcome> {
        if let Some(k) = unit(name) {
            let n = self.plain(a.pos.first().or(a.named.first().map(|x| &x.1)).cloned().ok_or_else(|| RtError::new(449))?)?.to_f64()?;
            return done(Value::Single((n * k) as f32));
        }
        if let Some(x) = window_edge(name) {
            return done(Value::Double(x));
        }
        match name {
            "application" | "word" | "parent" => give(Node::App),
            "" | "name" | "caption" => text("MyOmniDocs"),
            "activedocument" | "thisdocument" => give(Node::Doc),
            "documents" => if a.is_empty() { give(Node::Docs) } else { self.doc_call(&Node::Docs, "item", a) },
            "selection" => give(Node::Selection),
            "activewindow" | "windows" => give(Node::Window),
            "options" => give(Node::Options),
            "undorecord" => give(Node::Undo),
            "listgalleries" => {
                let v = self.plain(a.need(0, "index")?)?.to_i32()? as i64;
                give(Node::ListTemplates(v.clamp(1, 3)))
            }
            "version" => text("16.0"),
            "build" => text("16.0.1"),
            "username" => text(&self.user.clone()),
            "visible" => boolean(true),
            "screenupdating" => boolean(self.screen),
            "displayalerts" => long(self.alerts),
            "statusbar" => text(&self.status.clone().unwrap_or_default()),
            "language" => long(if vba::run::korean() { 1042 } else { 1033 }),
            "international" => Err(not_here("International")),
            "run" => {
                let m = self.plain(a.need(0, "macroname")?)?.to_text()?.to_string();
                Ok(Outcome::Run(vba::run::vm::Target::Name(m), a.pos.into_iter().skip(1).filter(|v| !matches!(v, Value::Missing)).collect(), None))
            }
            "cleanstring" => {
                let t = a.need(0, "string")?.to_text()?.to_string();
                text(&t.chars().map(|c| if c < ' ' && !matches!(c, '\t' | '\r' | '\n') { ' ' } else { c }).collect::<String>())
            }
            "filedialog" => {
                self.picker.clear();
                give(Node::Dialog(a.need(0, "filedialogtype")?.to_i32()?))
            }
            "screenrefresh" | "activate" | "goback" => nothing(),
            "quit" => self.ask(json!({ "kind": "quit" }), Pending::Nothing),
            "ontime" | "onkey" => Err(not_here("Application.OnTime")),
            "normaltemplate" | "templates" | "addins" | "dialogs" => Err(not_here(&format!("Application.{name}"))),
            _ => Err(RtError::no_member("Application", name)),
        }
    }

    // ───────────────────────── Document

    pub(super) fn doc_call(&mut self, n: &Node, name: &str, a: Args) -> Run<Outcome> {
        match n {
            Node::Docs => match name {
                "count" => long(1),
                "item" | "" => {
                    let v = self.plain(a.need(0, "index")?)?;
                    match which(&v)? {
                        Which::At(0) => give(Node::Doc),
                        Which::Name(n) if n == self.doc_name.to_lowercase() || n == self.full_name().to_lowercase() => give(Node::Doc),
                        _ => Err(no_item()),
                    }
                }
                "add" | "open" => Err(RtError::say(445, "Macros work with the document they are in: no other documents are opened.", "매크로는 자신이 들어 있는 문서에서만 작동하며 다른 문서를 열 수 없습니다.")),
                "save" => self.ask(json!({ "kind": "saveBook" }), Pending::Nothing),
                _ => Err(RtError::no_member("Documents", name)),
            },
            Node::Doc => self.document_call(name, a),
            Node::Options => done(self.options.get(name).cloned().unwrap_or(Value::Bool(name == "replaceselection"))),
            Node::Window => match name {
                n if window_edge(n).is_some() => done(Value::Double(window_edge(n).unwrap_or(0.0))),
                "view" | "activepane" | "panes" | "item" | "zoom" | "parent" => give(Node::Window),
                "selection" => give(Node::Selection),
                "document" => give(Node::Doc),
                "" | "caption" => text(&self.doc_name.clone()),
                "percentage" => long(100),
                "type" => long(3),
                "seekview" => long(match &self.selection.story { StoryId::Header(_) | StoryId::Own(_, false, _) => 9, StoryId::Footer(_) | StoryId::Own(..) => 10, _ => 0 }),
                "revisionsview" => long(0),
                "scrollintoview" | "activate" | "smallscroll" | "largescroll" | "pagescroll" | "verticalpercentscrolled" | "nextheaderfooter" | "previousheaderfooter" => nothing(),
                "showall" | "showfieldcodes" | "showrevisionsandcomments" | "showparagraphs" | "showbookmarks" | "showhiddentext" | "visible" | "displayrulers" | "fullscreen" | "splitspecial" => done(self.options.get(&format!("view.{name}")).cloned().unwrap_or(Value::Bool(false))),
                "count" | "index" => long(1),
                "close" => self.ask(json!({ "kind": "closeDoc", "save": null, "name": null }), Pending::Nothing),
                _ => Err(RtError::no_member("Window", name)),
            },
            Node::Undo => match name {
                // (A macro is one step of the user's anyway.)
                "startcustomrecord" | "endcustomrecord" => {
                    self.group(name == "startcustomrecord");
                    nothing()
                }
                "isrecordingcustomrecord" => boolean(self.grouped),
                "customrecordname" => text(""),
                "customrecordlevel" => long(i64::from(self.grouped)),
                _ => Err(RtError::no_member("UndoRecord", name)),
            },
            Node::Props => match name {
                "item" | "" => {
                    let v = self.plain(a.need(0, "index")?)?;
                    let key = match &v {
                        Value::Str(s) => s.to_lowercase(),
                        v => {
                            let n = v.to_i32()?;
                            PROPS.iter().find(|p| p.0 == n).map_or(String::new(), |p| p.1.into())
                        }
                    };
                    PROPS.iter().find(|p| p.1 == key).map_or_else(|| Err(no_item()), |p| give(Node::Prop(p.1.into())))
                }
                "count" => long(PROPS.len() as i64),
                _ => Err(RtError::no_member("DocumentProperties", name)),
            },
            Node::Prop(p) => match name {
                "name" => text(p),
                "" | "value" if p == "number of lines" => {
                    let all = self.content();
                    self.statistic_of(&all, 1)
                }
                "" | "value" => {
                    let m = &self.doc.meta;
                    let st = || docscore::model::stats(&self.doc);
                    match p.as_str() {
                        "title" => text(&m.title),
                        "subject" => text(&m.subject),
                        "author" => text(&m.author),
                        "keywords" => text(&m.keywords),
                        "comments" => text(&m.description),
                        "manager" => text(&m.manager),
                        "company" => text(&m.company),
                        "category" => text(&m.category),
                        "number of pages" => long(self.page_count.max(1) as i64),
                        "number of words" => long(st().words as i64),
                        "number of characters" => long(st().characters_no_spaces as i64),
                        _ => long(st().paragraphs as i64),
                    }
                }
                _ => Err(RtError::no_member("DocumentProperty", name)),
            },
            Node::OwnProps => match name {
                "count" => long(self.doc.meta.custom.len() as i64),
                "item" | "" => match which(&self.plain(a.need(0, "index")?)?)? {
                    Which::At(i) => give(Node::OwnProp(self.doc.meta.custom.get(i).ok_or_else(no_item)?[0].clone())),
                    Which::Name(n) => give(Node::OwnProp(self.doc.meta.custom.iter().find(|v| v[0].to_lowercase() == n).ok_or_else(no_item)?[0].clone())),
                },
                "add" => {
                    self.guard()?;
                    let n = a.need(0, "name")?.to_text()?.to_string();
                    let v = a.text(3, "value")?.unwrap_or_default();
                    if self.doc.meta.custom.iter().any(|x| x[0].eq_ignore_ascii_case(&n)) {
                        return Err(RtError::new(5));
                    }
                    self.doc.meta.custom.push([n.clone(), v]);
                    self.changed = true;
                    give(Node::OwnProp(n))
                }
                _ => Err(RtError::no_member("DocumentProperties", name)),
            },
            Node::OwnProp(n) => match name {
                "name" => text(n),
                "type" => long(4),
                "" | "value" => text(&self.doc.meta.custom.iter().find(|x| x[0] == *n).ok_or_else(no_item)?[1]),
                "delete" => {
                    self.guard()?;
                    self.doc.meta.custom.retain(|x| x[0] != *n);
                    self.changed = true;
                    nothing()
                }
                _ => Err(RtError::no_member("DocumentProperty", name)),
            },
            Node::Vars => match name {
                "count" => long(self.doc.meta.variables.len() as i64),
                "add" => {
                    let n = a.need(0, "name")?.to_text()?.to_string();
                    let v = a.text(1, "value")?.unwrap_or_default();
                    if self.doc.meta.variables.iter().any(|x| x[0].eq_ignore_ascii_case(&n)) {
                        return Err(RtError::say(5903, "The variable name exists already.", "변수 이름이 이미 있습니다."));
                    }
                    self.doc.meta.variables.push([n.clone(), v]);
                    self.changed = true;
                    give(Node::Var(n))
                }
                "item" | "" => match self.plain(a.need(0, "index")?)? {
                    // A new one is named as it is written here.
                    Value::Str(n) => give(Node::Var(self.doc.meta.variables.iter().find(|v| v[0].eq_ignore_ascii_case(&n)).map_or(n.to_string(), |v| v[0].clone()))),
                    v => {
                        let Which::At(i) = which(&v)? else { return Err(no_item()) };
                        give(Node::Var(self.doc.meta.variables.get(i).ok_or_else(no_item)?[0].clone()))
                    }
                },
                _ => Err(RtError::no_member("Variables", name)),
            },
            Node::Var(n) => match name {
                "" | "value" => match self.doc.meta.variables.iter().find(|v| v[0].eq_ignore_ascii_case(n)) {
                    Some(v) => text(&v[1]),
                    None => Err(RtError::say(5825, "The object has been deleted.", "개체가 삭제되었습니다.")),
                },
                "name" => text(n),
                "delete" => {
                    self.doc.meta.variables.retain(|v| !v[0].eq_ignore_ascii_case(n));
                    self.changed = true;
                    nothing()
                }
                _ => Err(RtError::no_member("Variable", name)),
            },
            Node::Dialog(kind) => match name {
                "show" => {
                    let q = self.picker.question(*kind);
                    self.ask(q, Pending::Dialog)
                }
                "selecteditems" => if a.is_empty() { give(Node::DialogItems) } else { self.doc_call(&Node::DialogItems, "item", a) },
                "filters" | "clear" | "add" => give(n.clone()),
                "execute" => Err(not_here("FileDialog.Execute")),
                _ => done(self.picker.set.get(name).cloned().unwrap_or(Value::str(""))),
            },
            Node::DialogItems => match name {
                "count" => long(self.picker.picked.len() as i64),
                "item" | "" => {
                    let i = item_at(&a.need(0, "index")?, self.picker.picked.len())?;
                    text(&self.picker.picked[i].clone())
                }
                _ => Err(RtError::no_member("FileDialogSelectedItems", name)),
            },
            _ => Err(RtError::new(438)),
        }
    }

    fn full_name(&self) -> String {
        if self.doc_path.is_empty() {
            return self.doc_name.clone();
        }
        let sep = if self.doc_path.contains('\\') { '\\' } else { '/' };
        format!("{}{sep}{}", self.doc_path.trim_end_matches(sep), self.doc_name)
    }

    fn document_call(&mut self, name: &str, a: Args) -> Run<Outcome> {
        match name {
            "lists" | "listparagraphs" => {
                let all = self.content();
                self.lists(&all, name == "lists", a)
            }
            "" | "name" => text(&self.doc_name.clone()),
            "fullname" => text(&self.full_name()),
            "path" => text(&self.doc_path.clone()),
            "range" | "content" => {
                let all = self.content();
                let n = all.b.get() as i64;
                let x = a.int(0, "start")?.unwrap_or(0);
                let y = a.int(1, "end")?.unwrap_or(if a.get(0, "start").is_some() { n.max(x) } else { n });
                if x < 0 || x > y || y > n {
                    return Err(RtError::say(4608, "The value is out of range.", "값이 범위를 벗어났습니다."));
                }
                give(Node::Range(self.span(&StoryId::Main, x as usize, y as usize)))
            }
            "paragraphs" | "words" | "characters" | "sentences" | "tables" | "fields" | "hyperlinks" | "inlineshapes" | "footnotes" | "endnotes" | "contentcontrols" | "revisions" => {
                let all = self.content();
                self.range_call(&all, false, name, a)
            }
            "bookmarks" => self.maybe_item(Node::Bookmarks(None), a),
            "sections" => self.maybe_item(Node::Sections, a),
            "styles" => self.maybe_item(Node::Styles, a),
            "comments" => self.maybe_item(Node::Comments, a),
            "shapes" => self.maybe_item(Node::Shapes(StoryId::Main), a),
            "tablesofcontents" => self.maybe_item(Node::Tocs(0), a),
            "tablesoffigures" => self.maybe_item(Node::Tocs(1), a),
            "indexes" => self.maybe_item(Node::Tocs(2), a),
            "mailmerge" => give(Node::Merge),
            "variables" => self.maybe_item(Node::Vars, a),
            "storyranges" => {
                if a.is_empty() {
                    return give(Node::Stories);
                }
                let kind = self.plain(a.need(0, "index")?)?.to_i32()?;
                let id = match kind { 1 => StoryId::Main, 6 => StoryId::Header(3), 7 => StoryId::Header(1), 8 => StoryId::Footer(3), 9 => StoryId::Footer(1), 10 => StoryId::Header(2), 11 => StoryId::Footer(2), _ => return Err(no_item()) };
                let n = self.ix(&id).len();
                give(Node::Range(self.span(&id, 0, n)))
            }
            "builtindocumentproperties" => self.maybe_item(Node::Props, a),
            "pagesetup" => give(Node::PageSetup(None)),
            "activewindow" | "windows" => give(Node::Window),
            "listtemplates" => self.maybe_item(Node::ListTemplates(3), a),
            "selectcontentcontrolsbytag" | "selectcontentcontrolsbytitle" => {
                let t = a.need(0, "tag")?.to_text()?.to_string();
                let ids: Vec<Value> = self.controls().into_iter().filter(|c| if name.ends_with("tag") { c.tag == t } else { c.title == t }).map(|c| wrap(Node::Control(c.id))).collect();
                give(Node::ControlList(ids.len(), t, name.ends_with("tag")))
            }
            "saved" => boolean(self.saved),
            "saveformat" => long(formats::number('w', &self.doc_name)),
            "save" => {
                self.saved = true;
                self.ask(json!({ "kind": "saveBook" }), Pending::Nothing)
            }
            "saveas" | "saveas2" => {
                let file = a.text(0, "filename")?;
                let ext = formats::ending('w', a.int(1, "fileformat")?);
                if ext == Some("pdf") {
                    return self.ask(json!({ "kind": "pdf", "name": file }), Pending::Nothing);
                }
                self.saved = true;
                self.ask(json!({ "kind": "saveBook", "as": true, "name": file, "ext": ext }), Pending::Nothing)
            }
            "exportasfixedformat" | "exportasfixedformat2" => self.ask(json!({ "kind": "pdf", "name": a.text(0, "outputfilename")? }), Pending::Nothing),
            "printout" | "printpreview" => self.ask(json!({ "kind": "print" }), Pending::Nothing),
            "close" => self.ask(json!({ "kind": "closeDoc", "save": null, "name": null }), Pending::Nothing),
            "sendmail" => self.ask(json!({ "kind": "mail", "messages": [{ "to": [], "subject": null, "document": true }] }), Pending::Nothing),
            "activate" | "repaginate" | "undoclear" | "updatestyles" | "select" | "acceptallrevisionsshown" | "checkspelling" | "checkgrammar" | "fitToPages" => {
                if name == "select" {
                    self.selection = self.content();
                }
                nothing()
            }
            "undo" | "redo" => {
                let n = a.int(0, "times")?.unwrap_or(1);
                boolean(self.go_back(n, name == "redo"))
            }
            "goto" => {
                let s = self.selection.clone();
                give(Node::Range(self.go_to(&s, &a)?))
            }
            "computestatistics" => {
                let kind = a.need(0, "statistic")?.to_i32()?;
                let all = self.content();
                self.statistic_of(&all, kind)
            }
            "trackrevisions" => boolean(self.track),
            "acceptallrevisions" | "rejectallrevisions" => {
                self.settle_changes(name == "acceptallrevisions")?;
                nothing()
            }
            "protectiontype" => long(match self.doc.protection.mode.as_str() { "trackedChanges" => 0, "comments" => 1, "forms" => 2, "readOnly" => 3, _ => -1 }),
            "protect" => {
                let mode = match a.need(0, "type")?.to_i32()? { 0 => "trackedChanges", 1 => "comments", 2 => "forms", 3 => "readOnly", _ => "" };
                let pw = a.text(2, "password")?.unwrap_or_default();
                if !self.doc.protection.is_off() {
                    return Err(RtError::say(4605, "The document is protected already.", "문서가 이미 보호되어 있습니다."));
                }
                if !mode.is_empty() {
                    self.doc.protection = docscore::crypt::protect(&self.doc.protection, mode, &pw).map_err(|e| RtError::with(4605, e.to_string()))?;
                    self.changed = true;
                }
                nothing()
            }
            "unprotect" => {
                let pw = a.text(0, "password")?.unwrap_or_default();
                if self.doc.protection.is_off() {
                    return nothing();
                }
                self.doc.protection = docscore::crypt::protect(&self.doc.protection, "", &pw).map_err(|_| RtError::say(5485, "The password is not correct.", "암호가 맞지 않습니다."))?;
                self.changed = true;
                nothing()
            }
            "defaulttabstop" => double(36.0),
            "type" => long(0),
            "readonly" | "hasvbproject" | "final" => boolean(name == "hasvbproject"),
            "codename" => text("ThisDocument"),
            "customdocumentproperties" => self.maybe_item(Node::OwnProps, a),
            "attachedtemplate" | "customxmlparts" | "formfields" => Err(not_here(&format!("Document.{name}"))),
            _ => Err(RtError::no_member("Document", name)),
        }
    }

    /// Takes tracked changes into the text, or undoes them.
    fn settle_changes(&mut self, accept: bool) -> Run<()> {
        fn walk(blocks: &mut [Block], accept: bool) {
            for b in blocks {
                match b {
                    Block::Paragraph(p) => {
                        p.inlines.retain(|x| !matches!(x, Inline::Text(r) if if accept { r.marks.del.is_some() } else { r.marks.ins.is_some() }));
                        for x in &mut p.inlines {
                            if let Inline::Text(r) = x {
                                (r.marks.ins, r.marks.del) = (None, None);
                            }
                        }
                        story::tidy(&mut p.inlines);
                    }
                    Block::Table(t) => t.rows.iter_mut().flat_map(|r| r.cells.iter_mut()).for_each(|c| walk(&mut c.blocks, accept)),
                    _ => {}
                }
            }
        }
        for id in self.stories() {
            let id2 = id.clone();
            self.alter(&id, usize::MAX, |h| {
                walk(h.blocks(&id2), accept);
                Ok(())
            })?;
        }
        Ok(())
    }

    /// The texts the document has: the main one, headers and footers in use, notes.
    pub(super) fn stories(&mut self) -> Vec<StoryId> {
        let d = &self.doc;
        let mut out = vec![StoryId::Main];
        for (id, list) in [(StoryId::Header(1), &d.header), (StoryId::Footer(1), &d.footer), (StoryId::Header(2), &d.first_header), (StoryId::Footer(2), &d.first_footer), (StoryId::Header(3), &d.even_header), (StoryId::Footer(3), &d.even_footer)] {
            if !list.is_empty() {
                out.push(id);
            }
        }
        out.extend(d.footnotes.iter().map(|n| StoryId::Foot(n.id.as_str().into())));
        out.extend(d.endnotes.iter().map(|n| StoryId::End(n.id.as_str().into())));
        out
    }

    pub(super) fn doc_put(&mut self, n: &Node, name: &str, _a: Args, v: Value) -> Run<()> {
        let v = self.plain(v)?;
        match (n, name) {
            (Node::App, "screenupdating") => self.screen = v.to_bool()?,
            (Node::App, "displayalerts") => self.alerts = v.to_i32()? as i64,
            (Node::App, "statusbar") => self.status = Some(v.to_text()?.to_string()),
            (Node::App, "username" | "userinitials") => return Err(not_here("Application.UserName")),
            (Node::App, "visible" | "caption" | "windowstate" | "browseextrafiletypes" | "enablecancelkey" | "automationsecurity") => {}
            (Node::Options, _) => {
                self.options.insert(name.into(), v);
            }
            (Node::Window, "seekview") => {
                let id = match v.to_i32()? { 0 | 5..=8 => StoryId::Main, 1 | 9 => self.header_here(false), 4 | 10 => self.header_here(true), 2 => StoryId::Header(2), 3 => StoryId::Header(3), _ => StoryId::Main };
                self.ix(&id);
                self.selection = self.span(&id, 0, 0);
                self.from_end = false;
            }
            (Node::Window, _) => {
                self.options.insert(format!("view.{name}"), v);
            }
            (Node::Undo, _) => {}
            (Node::Doc, "saved") => self.saved = v.to_bool()?,
            (Node::Doc, "trackrevisions") => self.track = v.to_bool()?,
            (Node::Doc, "autohyphenation") => {
                self.guard()?;
                self.doc.look.hyphenate = v.to_bool()?;
                self.changed = true;
            }
            (Node::Doc, "defaulttabstop" | "printrevisions" | "showrevisions" | "updatestylesonopen" | "removepersonalinformation" | "embedtruetypefonts" | "hyphenationzone" | "consecutivehyphenslimit") => {}
            (Node::Doc, "" | "content" | "range") => {
                let all = self.content();
                self.put_text(&all, &v.to_text()?)?;
            }
            (Node::Prop(p), "" | "value") => {
                self.guard()?;
                let t = v.to_text()?.to_string();
                let m = &mut self.doc.meta;
                match p.as_str() {
                    "title" => m.title = t,
                    "subject" => m.subject = t,
                    "author" => m.author = t,
                    "keywords" => m.keywords = t,
                    "comments" => m.description = t,
                    "manager" => m.manager = t,
                    "company" => m.company = t,
                    "category" => m.category = t,
                    _ => return Err(RtError::new(5)),
                }
                self.changed = true;
            }
            (Node::OwnProp(n), "" | "value") => {
                self.guard()?;
                let t = v.to_text()?.to_string();
                self.doc.meta.custom.iter_mut().find(|x| x[0] == *n).ok_or_else(no_item)?[1] = t;
                self.changed = true;
            }
            (Node::Var(n), "" | "value") => {
                let t = v.to_text()?.to_string();
                self.changed = true;
                // An empty value takes the variable away.
                let list = &mut self.doc.meta.variables;
                match list.iter_mut().find(|x| x[0].eq_ignore_ascii_case(n)) {
                    _ if t.is_empty() => list.retain(|x| !x[0].eq_ignore_ascii_case(n)),
                    Some(x) => x[1] = t,
                    None => list.push([n.clone(), t]),
                }
            }
            (Node::Dialog(_), _) => {
                self.picker.set.insert(name.into(), v);
            }
            _ => return Err(RtError::no_member(&n.type_name(), name)),
        }
        Ok(())
    }

    /// The text of a section's header or footer: its own, or that of the section before it.
    fn head_story(&self, section: usize, foot: bool, k: u8) -> StoryId {
        (0..=section).rev().map(|i| StoryId::Own(i, foot, k)).find(|id| self.exists(id)).unwrap_or(if foot { StoryId::Footer(k) } else { StoryId::Header(k) })
    }
    /// Whether a section's first page has a header and footer of its own.
    fn first_page(&mut self, section: usize) -> bool {
        if section == 0 { self.doc.different_first } else { self.page_setup(section).x.title_page }
    }
    fn set_first_page(&mut self, section: usize, own: bool) {
        if section == 0 {
            self.doc.different_first = own;
        } else {
            self.page_setup(section).x.title_page = own;
        }
    }
    /// Gives a section a header or footer of its own (a copy of what it shows now), or takes it away.
    fn link_head(&mut self, section: usize, foot: bool, k: u8, link: bool) {
        let own = StoryId::Own(section, foot, k);
        if section == 0 || link != self.exists(&own) {
            return;
        }
        if link {
            let page = self.page_setup(section);
            if let Some(slot) = page.x.own.as_mut().and_then(|parts| parts.slot(part_name(foot, k))) {
                *slot = None;
            }
            if page.x.own.as_ref().is_some_and(|p| p.is_empty()) {
                page.x.own = None;
            }
            self.index.remove(&own);
            self.ready.remove(&own);
        } else {
            let id = self.head_story(section, foot, k);
            let list = self.blocks(&id).clone();
            *self.blocks_mut(&own) = list;
        }
        self.changed = true;
        self.saved = false;
    }

    /// The header or footer of the page the selection is on.
    fn header_here(&mut self, footer: bool) -> StoryId {
        let at = self.selection.a.get();
        let first = self.doc.different_first && self.selection.story == StoryId::Main && self.page_of(&StoryId::Main, at) == 1;
        let k = if first { 2 } else { 1 };
        if footer { StoryId::Footer(k) } else { StoryId::Header(k) }
    }

    // ───────────────────────── bookmarks

    pub(super) fn bookmark(&mut self, n: &str) -> Run<S> {
        let main = StoryId::Main;
        let end = self.ix(&main).len();
        match n.to_lowercase().as_str() {
            "\\endofdoc" => return Ok(self.span(&main, end - 1, end - 1)),
            "\\startofdoc" => return Ok(self.span(&main, 0, 0)),
            "\\doc" => return Ok(self.content()),
            "\\sel" | "\\para" | "\\section" | "\\table" | "\\cell" => {
                let s = self.selection.clone();
                let (x, y) = s.at();
                let r = self.span(&s.story, x, y);
                let unit = match n.to_lowercase().as_str() { "\\para" => 4, "\\section" => 8, "\\table" => 15, "\\cell" => 12, _ => 0 };
                if unit > 0 {
                    self.range_call(&r, false, "expand", Args::of(vec![Value::int(unit)]))?;
                }
                return Ok(r);
            }
            "\\page" | "\\line" => return self.page_spot(n.eq_ignore_ascii_case("\\page")),
            _ => {}
        }
        self.bookmarks.iter().find(|b| b.0.eq_ignore_ascii_case(n)).map(|b| b.1.clone()).ok_or_else(no_item)
    }

    // ───────────────────────── content controls

    fn controls(&mut self) -> Vec<Control> {
        let all = self.content();
        self.controls_in(&all).into_iter().map(|c| c.0).collect()
    }
    /// The form fields in a stretch and where their text is.
    fn controls_in(&mut self, s: &S) -> Vec<(Control, usize, usize)> {
        let (a, b) = s.at();
        let ix = self.ix(&s.story);
        let blocks = self.blocks(&s.story);
        let mut out: Vec<(Control, usize, usize)> = Vec::new();
        for i in ix.paras_in(a, b) {
            let l = ix.para(i);
            let Some(p) = story::para(blocks, &l.path) else { continue };
            let mut pos = l.start;
            for x in &p.inlines {
                let n = story::inline_len(x);
                if let Inline::Text(r) = x {
                    if let Some(c) = &r.marks.control {
                        match out.iter_mut().find(|o| o.0.id == c.id) {
                            Some(o) => o.2 = pos + n,
                            None => out.push(((**c).clone(), pos, pos + n)),
                        }
                    }
                }
                pos += n;
            }
        }
        out.retain(|c| c.2 > a && c.1 < b || (c.1, c.2) == (a, b));
        out
    }
    fn control(&mut self, id: &str) -> Run<(Control, S)> {
        for story in self.stories() {
            let n = self.ix(&story).len();
            let all = self.span(&story, 0, n);
            if let Some((c, a, b)) = self.controls_in(&all).into_iter().find(|c| c.0.id == id) {
                return Ok((c, self.span(&story, a, b)));
            }
        }
        Err(RtError::say(5825, "The object has been deleted.", "개체가 삭제되었습니다."))
    }
    fn set_control(&mut self, id: &str, f: impl Fn(&mut Control)) -> Run<()> {
        let (_, s) = self.control(id)?;
        let (a, b) = s.at();
        self.format_text(&s.story, a, b, &mut |m| {
            if let Some(c) = m.control.as_mut().filter(|c| c.id == id) {
                f(c);
            }
        })
    }

    // ───────────────────────── links, pictures, fields

    /// The links in a stretch: (address, from, to).
    fn links(&mut self, s: &S) -> Vec<(String, usize, usize)> {
        let (a, b) = s.at();
        let ix = self.ix(&s.story);
        let blocks = self.blocks(&s.story);
        let mut out: Vec<(String, usize, usize)> = Vec::new();
        for i in ix.paras_in(a, b) {
            let l = ix.para(i);
            let Some(p) = story::para(blocks, &l.path) else { continue };
            let mut pos = l.start;
            for x in &p.inlines {
                let n = story::inline_len(x);
                let link = match x {
                    Inline::Text(r) => r.marks.link.as_str(),
                    _ => "",
                };
                if !link.is_empty() {
                    match out.last_mut().filter(|o| o.2 == pos && o.0 == link) {
                        Some(o) => o.2 = pos + n,
                        None => out.push((link.to_string(), pos, pos + n)),
                    }
                }
                pos += n;
            }
        }
        out.retain(|x| x.2 > a && x.1 < b.max(a + 1));
        out
    }
    pub(super) fn places(&mut self, s: &S, c: char) -> Vec<usize> {
        let (a, b) = s.at();
        let ix = self.ix(&s.story);
        (a..b.min(ix.len())).filter(|i| ix.text[*i] == c).collect()
    }
    fn change_shape(&mut self, s: &S, f: impl FnOnce(&mut Shape)) -> Run<()> {
        self.change_inline(&s.story, s.a.get(), |x| {
            if let Inline::Shape(x) = x {
                f(x);
            }
        })
    }

    pub(super) fn part_call(&mut self, n: &Node, name: &str, a: Args) -> Run<Outcome> {
        let index = |h: &mut WordHost, count: usize| -> Run<usize> {
            let v = h.plain(a.need(0, "index")?)?;
            item_at(&v, count)
        };
        match n {
            Node::Stories => {
                let list = self.stories();
                match name {
                    "count" => long(list.len() as i64),
                    "item" => {
                        let id = list[index(self, list.len())?].clone();
                        let n = self.ix(&id).len();
                        give(Node::Range(self.span(&id, 0, n)))
                    }
                    _ => Err(RtError::no_member("StoryRanges", name)),
                }
            }
            Node::Bookmarks(within) => {
                let mut list: Vec<(String, S)> = self.bookmarks.iter().filter(|b| within.as_ref().is_none_or(|s| s.story == StoryId::Main && b.1.b.get() >= s.a.get() && b.1.a.get() <= s.b.get())).cloned().collect();
                list.sort_by(|a, b| if within.is_some() { a.1.a.get().cmp(&b.1.a.get()) } else { a.0.to_lowercase().cmp(&b.0.to_lowercase()) });
                match name {
                    "count" => long(list.len() as i64),
                    "exists" => {
                        let n = a.need(0, "name")?.to_text()?;
                        boolean(if n.starts_with('\\') { self.bookmark(&n).is_ok() } else { self.bookmarks.iter().any(|b| b.0.eq_ignore_ascii_case(&n)) })
                    }
                    "item" | "" => match self.plain(a.need(0, "index")?)? {
                        Value::Str(s) if s.starts_with('\\') => {
                            self.bookmark(&s)?;
                            give(Node::Bookmark(s.to_string()))
                        }
                        Value::Str(s) => give(Node::Bookmark(list.iter().find(|b| b.0.eq_ignore_ascii_case(&s)).ok_or_else(no_item)?.0.clone())),
                        v => give(Node::Bookmark(list[item_at(&v, list.len())?].0.clone())),
                    },
                    "add" => {
                        self.guard()?;
                        let n = a.need(0, "name")?.to_text()?.trim().to_string();
                        let ok = n.chars().next().is_some_and(char::is_alphabetic) && n.chars().count() <= 40 && n.chars().all(|c| c.is_alphanumeric() || c == '_');
                        if !ok {
                            return Err(RtError::say(5828, "The bookmark name is not valid.", "책갈피 이름이 올바르지 않습니다."));
                        }
                        let s = match a.get(1, "range") {
                            Some(v) => self.span_arg(v)?,
                            None => within.clone().unwrap_or_else(|| self.selection.clone()),
                        };
                        if s.story != StoryId::Main {
                            return Err(not_here("Bookmarks.Add"));
                        }
                        let (x, y) = s.at();
                        let s = self.span(&StoryId::Main, x, y);
                        self.bookmarks.retain(|b| !b.0.eq_ignore_ascii_case(&n));
                        self.bookmarks.push((n.clone(), s));
                        self.changed = true;
                        give(Node::Bookmark(n))
                    }
                    "showhidden" | "defaultsorting" => long(0),
                    _ => Err(RtError::no_member("Bookmarks", name)),
                }
            }
            Node::Bookmark(b) => match name {
                "" | "name" => text(b),
                "range" | "select" => {
                    let s = self.bookmark(b)?;
                    let (x, y) = s.at();
                    let r = self.span(&s.story, x, y);
                    if name == "select" {
                        self.selection = r;
                        return nothing();
                    }
                    give(Node::Range(r))
                }
                "start" => long(self.bookmark(b)?.a.get() as i64),
                "end" => long(self.bookmark(b)?.b.get() as i64),
                "empty" => {
                    let s = self.bookmark(b)?;
                    boolean(s.a.get() == s.b.get())
                }
                "delete" => {
                    self.guard()?;
                    self.bookmarks.retain(|x| x.0 != *b);
                    self.changed = true;
                    nothing()
                }
                "storytype" => long(1),
                _ => Err(RtError::no_member("Bookmark", name)),
            },
            Node::Sections => {
                let list = self.section_starts();
                match name {
                    "count" => long(list.len() as i64),
                    "item" | "" => give(Node::Section(index(self, list.len())?)),
                    "first" => give(Node::Section(0)),
                    "last" => give(Node::Section(list.len() - 1)),
                    "add" => {
                        let at = match a.get(0, "range") {
                            Some(v) => self.span_arg(v)?.a.get(),
                            None => self.ix(&StoryId::Main).len() - 1,
                        };
                        self.break_at(&StoryId::Main, at, a.int(1, "start")?.unwrap_or(2).clamp(2, 5))?;
                        let i = self.section_of(at) + 1;
                        give(Node::Section(i))
                    }
                    "pagesetup" => give(Node::PageSetup(None)),
                    _ => Err(RtError::no_member("Sections", name)),
                }
            }
            Node::Section(i) => match name {
                "range" => {
                    let list = self.section_starts();
                    let n = self.ix(&StoryId::Main).len();
                    let x = *list.get(*i).ok_or_else(no_item)?;
                    give(Node::Range(self.span(&StoryId::Main, x, list.get(i + 1).copied().unwrap_or(n))))
                }
                "headers" | "footers" => self.maybe_item(Node::Heads(*i, name == "footers"), a),
                "pagesetup" => give(Node::PageSetup(Some(*i))),
                "index" => long(*i as i64 + 1),
                _ => Err(RtError::no_member("Section", name)),
            },
            Node::Heads(i, foot) => match name {
                "count" => long(3),
                "item" | "" => {
                    let k = index(self, 3)? as u8 + 1;
                    give(Node::Head(*i, *foot, k))
                }
                _ => Err(RtError::no_member("HeadersFooters", name)),
            },
            Node::Head(i, foot, k) => {
                let id = self.head_story(*i, *foot, *k);
                match name {
                    "range" | "" => {
                        let n = self.ix(&id).len();
                        give(Node::Range(self.span(&id, 0, n)))
                    }
                    "exists" => boolean(match k { 2 => self.first_page(*i), 3 => self.doc.different_odd_even, _ => true }),
                    "linktoprevious" => boolean(*i > 0 && id != StoryId::Own(*i, *foot, *k)),
                    "isheader" => boolean(!foot),
                    "index" => long(*k as i64),
                    "pagenumbers" => self.maybe_item(Node::PageNumbers(*i, *foot, *k), a),
                    "shapes" => self.maybe_item(Node::Shapes(id), a),
                    _ => Err(RtError::no_member("HeaderFooter", name)),
                }
            }
            Node::PageNumbers(i, foot, k) => {
                let id = self.head_story(*i, *foot, *k);
                match name {
                    "add" => {
                        let align = match a.int(0, "pagenumberalignment")?.unwrap_or(2) { 0 | 4 => "left", 1 => "center", _ => "right" };
                        let n = self.ix(&id).len();
                        let mut at = 0;
                        if n > 1 {
                            at = self.put_in(&id, n - 1, "\r", None)?.1;
                        }
                        self.put_inline(&id, at, Inline::Field { field: "page".into() })?;
                        self.format_paras(&id, at, at, &mut |p| p.align = align.into())?;
                        nothing()
                    }
                    "count" => {
                        let n = self.ix(&id).len();
                        let s = self.span(&id, 0, n);
                        let list = self.places(&s, story::FIELD);
                        long(list.into_iter().filter(|p| matches!(self.inline_at(&id, *p), Some(Inline::Field { field }) if field == "page")).count() as i64)
                    }
                    "startingnumber" => long(self.page_setup(*i).start_number as i64),
                    "restartnumberingatsection" => boolean(self.page_setup(*i).x.restart || *i == 0 && self.page_setup(0).start_number > 1),
                    "numberstyle" => long(match self.page_setup(*i).x.number_format.as_str() { "upper-roman" => 1, "lower-roman" => 2, "upper-alpha" => 3, "lower-alpha" => 4, _ => 0 }),
                    "showfirstpagenumber" => boolean(!self.first_page(*i)),
                    _ => Err(RtError::no_member("PageNumbers", name)),
                }
            }
            Node::PageSetup(i) => {
                let (first, odd) = (self.first_page(i.unwrap_or(0)), self.doc.different_odd_even);
                let p = self.page_setup(i.unwrap_or(0)).clone();
                let mm = |x: f32| double((mm_to_pt(x) as f64 * 100.0).round() / 100.0);
                match name {
                    "topmargin" => mm(p.margin_top),
                    "bottommargin" => mm(p.margin_bottom),
                    "leftmargin" => mm(p.margin_left),
                    "rightmargin" => mm(p.margin_right),
                    "pagewidth" => mm(p.width),
                    "pageheight" => mm(p.height),
                    "headerdistance" => mm(p.header_distance),
                    "footerdistance" => mm(p.footer_distance),
                    "gutter" => mm(p.x.gutter),
                    "gutterpos" => long(i64::from(p.x.gutter_top)),
                    "mirrormargins" => long(if p.x.facing { -1 } else { 0 }),
                    "verticalalignment" => long(match p.x.valign.as_str() { "center" => 1, "bottom" => 3, _ => 0 }),
                    "orientation" => long(i64::from(p.landscape())),
                    "papersize" => {
                        let (w, h) = (p.width.min(p.height), p.width.max(p.height));
                        long(PAPERS.iter().find(|x| (x.1 - w).abs() < 1.0 && (x.2 - h).abs() < 1.0).map_or(41, |x| x.0))
                    }
                    "differentfirstpageheaderfooter" => long(if first { -1 } else { 0 }),
                    "oddandevenpagesheaderfooter" => long(if odd { -1 } else { 0 }),
                    "textcolumns" => give(Node::Columns(i.unwrap_or(0))),
                    "sectionstart" => long(if p.continuous { 0 } else { match p.x.starts_on.as_str() { "even" => 3, "odd" => 4, _ => 2 } }),
                    "toggleportrait" | "toggleorientation" => {
                        self.part_put(n, "orientation", Value::int(i64::from(!p.landscape())))?;
                        nothing()
                    }
                    _ => Err(RtError::no_member("PageSetup", name)),
                }
            }
            Node::Columns(i) => {
                let p = self.page_setup(*i).clone();
                match name {
                    "count" => long(p.columns.max(1) as i64),
                    "setcount" => {
                        let c = a.need(0, "numcolumns")?.to_i32()?.clamp(1, 12) as u8;
                        self.guard()?;
                        self.page_setup(*i).columns = c;
                        self.changed = true;
                        nothing()
                    }
                    "spacing" => double(mm_to_pt(p.column_gap) as f64),
                    "linebetween" => long(if p.column_line { -1 } else { 0 }),
                    "evenlyspaced" => long(-1),
                    "width" => double(mm_to_pt((p.width - p.margin_left - p.margin_right - p.column_gap * (p.columns.max(1) - 1) as f32) / p.columns.max(1) as f32) as f64),
                    _ => Err(RtError::no_member("TextColumns", name)),
                }
            }
            Node::Links(s) => {
                let list = self.links(s);
                match name {
                    "count" => long(list.len() as i64),
                    "item" | "" => {
                        let i = index(self, list.len())?;
                        give(Node::Link(self.span(&s.story, list[i].1, list[i].2)))
                    }
                    "add" => {
                        let at = self.span_arg(a.need(0, "anchor")?)?;
                        let sub = a.text(2, "subaddress")?.filter(|t| !t.is_empty());
                        let to = format!("{}{}", a.text(1, "address")?.unwrap_or_default(), sub.map(|s| format!("#{s}")).unwrap_or_default());
                        let shown = a.text(4, "texttodisplay")?;
                        let (x, y) = at.at();
                        if let Some(t) = shown.or_else(|| (x == y).then(|| to.clone())) {
                            let y = if y > x && matches!(self.ix(&at.story).text[y - 1], '\r' | story::CELL) { y - 1 } else { y };
                            at.set(x, y);
                            self.put_text(&at, &t)?;
                        }
                        let (x, y) = at.at();
                        self.format_text(&at.story, x, y, &mut |m| m.link = to.clone())?;
                        give(Node::Link(self.span(&at.story, x, y)))
                    }
                    _ => Err(RtError::no_member("Hyperlinks", name)),
                }
            }
            Node::Link(s) => {
                let (x, y) = s.at();
                let link = self.marks_of(&s.story, x, y)[0].link.clone();
                let (address, sub) = link.split_once('#').map_or((link.clone(), String::new()), |(a, b)| (a.to_string(), b.to_string()));
                match name {
                    "" | "name" | "address" => text(&address),
                    "subaddress" => text(&sub),
                    "screentip" | "target" => text(""),
                    "texttodisplay" => text(&self.text_of(&s.story, x, y)),
                    "range" => give(Node::Range(self.span(&s.story, x, y))),
                    "type" => long(0),
                    "follow" => self.ask(json!({ "kind": "link", "url": link }), Pending::Nothing),
                    "delete" => {
                        self.format_text(&s.story, x, y, &mut |m| m.link.clear())?;
                        nothing()
                    }
                    _ => Err(RtError::no_member("Hyperlink", name)),
                }
            }
            Node::Pictures(s) => {
                let list = self.inline_pictures(s);
                match name {
                    "count" => long(list.len() as i64),
                    "item" | "" => {
                        let i = index(self, list.len())?;
                        give(Node::Picture(self.span(&s.story, list[i], list[i] + 1)))
                    }
                    "addpicture" | "addchart" | "addchart2" | "addoleobject" | "new" | "addhorizontallinestandard" => {
                        if name == "addhorizontallinestandard" {
                            let at = match a.get(0, "range") {
                                Some(v) => self.span_arg(v)?,
                                None => s.clone(),
                            };
                            self.put_blocks(&at.story, at.a.get(), vec![Block::Rule], true)?;
                            return nothing();
                        }
                        if name == "new" {
                            return Err(not_here(&format!("InlineShapes.{name}")));
                        }
                        // For the whole document: at the selection.
                        let whole = s.story == StoryId::Main && s.at() == self.content().at();
                        let at = if whole { self.selection.clone() } else { s.clone() };
                        self.add_float(name, false, &at, &a)
                    }
                    _ => Err(RtError::no_member("InlineShapes", name)),
                }
            }
            Node::Picture(s) => {
                let at = s.a.get();
                let Some(Inline::Image(p)) = self.inline_at(&s.story, at) else { return Err(no_item()) };
                // A picture without a size shows as large as it is (96 dots an inch).
                let natural = || docscore::util::parse_data_url(&p.src).and_then(|d| docscore::util::image_size(&d.1)).map_or((0.0, 0.0), |(w, h)| (w as f32 * 0.75, h as f32 * 0.75));
                let size = if p.width > 0.0 && p.height > 0.0 { (p.width, p.height) } else { natural() };
                match name {
                    "width" => double(size.0 as f64),
                    "height" => double(size.1 as f64),
                    "lockaspectratio" => long(if self.options.get("freesize").is_some_and(|v| v.to_bool().unwrap_or(false)) { 0 } else { -1 }),
                    "alternativetext" | "title" => text(&p.alt),
                    "type" => long(if self.chart_of(s).is_some() { 12 } else if docscore::embedded::of(&p).is_some() { 1 } else { 3 }),
                    "oleformat" => if docscore::embedded::of(&p).is_some() { give(Node::Shape(s.clone(), 14)) } else { Err(no_item()) },
                    "chart" => if self.chart_of(s).is_some() { give(Node::Chart(s.clone())) } else { Err(no_item()) },
                    "converttoshape" => {
                        self.change_inline(&s.story, at, |x| if let Inline::Image(x) = x { x.set_placement("square", "left") })?;
                        give(Node::Shape(self.span(&s.story, at, at + 1), 0))
                    }
                    "pictureformat" => give(Node::Shape(s.clone(), 12)),
                    "shadow" => give(Node::Shape(s.clone(), 7)),
                    "glow" => give(Node::Shape(s.clone(), 9)),
                    "reflection" => give(Node::Shape(s.clone(), 11)),
                    "softedge" => give(Node::Shape(s.clone(), 13)),
                    "range" => give(Node::Range(self.span(&s.story, at, at + 1))),
                    "delete" => {
                        self.erase(&s.story, at, at + 1)?;
                        nothing()
                    }
                    "select" => {
                        self.selection = self.span(&s.story, at, at + 1);
                        nothing()
                    }
                    "scalewidth" | "scaleheight" => double((if name == "scalewidth" { size.0 / natural().0.max(1.0) } else { size.1 / natural().1.max(1.0) } * 100.0) as f64),
                    "reset" => {
                        self.change_inline(&s.story, at, |x| if let Inline::Image(x) = x { (x.width, x.height) = (0.0, 0.0) })?;
                        nothing()
                    }
                    "haschart" => boolean(self.chart_of(s).is_some()),
                    _ => Err(RtError::no_member("InlineShape", name)),
                }
            }
            Node::Shapes(id) => {
                let list = self.floats(id);
                match name {
                    "count" => long(list.len() as i64),
                    "item" | "" | "range" => {
                        let at = match which(&self.plain(a.need(0, "index")?)?)? {
                            Which::At(i) => list.get(i).copied(),
                            Which::Name(n) => list.iter().enumerate().find(|(i, p)| {
                                let one = self.span(id, **p, **p + 1);
                                self.float_name(&one).to_lowercase() == n || format!("shape {}", i + 1) == n
                            }).map(|(_, p)| *p),
                        }.ok_or_else(no_item)?;
                        give(Node::Shape(self.span(id, at, at + 1), 0))
                    }
                    "addshape" | "addtextbox" | "addlabel" | "addline" => {
                        let mut v = [0.0f32; 4];
                        for (i, n) in ["left", "top", "width", "height"].iter().enumerate() {
                            let n = if name == "addline" { ["beginx", "beginy", "endx", "endy"][i] } else { n };
                            let from = if name == "addline" { i } else { i + 1 };
                            v[i] = a.num(from, n)?.ok_or_else(|| RtError::new(449))? as f32;
                        }
                        let anchor = match a.get(if name == "addline" { 4 } else { 5 }, "anchor") {
                            Some(v) => self.span_arg(v)?,
                            None if *id != StoryId::Main => self.span(id, 0, 0),
                            None => self.selection.clone(),
                        };
                        let kind = match name {
                            "addline" => "line".to_string(),
                            "addshape" => {
                                let k = a.need(0, "type")?.to_i32()? as i64;
                                SHAPES.iter().find(|s| s.0 == k).map(|s| s.1.to_string()).ok_or_else(|| not_here(&format!("AddShape({k})")))?
                            }
                            _ => "textbox".into(),
                        };
                        if name == "addline" {
                            v = [v[0].min(v[2]), v[1].min(v[3]), (v[2] - v[0]).abs().max(1.0), (v[3] - v[1]).abs()];
                        }
                        // Places on the page count from its corner; the app's from the text.
                        let page = self.page_setup(0).clone();
                        let mut fx = docscore::objx::ImageX::default();
                        let x = super::floats::from_page(v[0], mm_to_pt(page.margin_left), &mut fx.rel_h, &mut fx.rel_x);
                        let y = super::floats::from_page(v[1], mm_to_pt(page.margin_top), &mut fx.rel_v, &mut fx.rel_y);
                        let count = list.len() + 1;
                        let shape = Shape {
                            fill: if kind == "textbox" { "#ffffff" } else if kind == "line" { "" } else { "#4472c4" }.into(),
                            stroke: if kind == "textbox" { "#000000" } else { "#2f528f" }.into(),
                            stroke_width: if kind == "textbox" { 0.75 } else { 1.0 },
                            place: Place::new("front", "", x, y, 0.0),
                            fx,
                            name: format!("{} {count}", if kind == "textbox" { "Text Box" } else { "Shape" }),
                            kind,
                            width: v[2],
                            height: v[3],
                            ..Default::default()
                        };
                        let (p, _) = self.put_inline(&anchor.story, anchor.a.get(), Inline::Shape(shape))?;
                        give(Node::Shape(self.span(&anchor.story, p, p + 1), 0))
                    }
                    "selectall" => Err(not_here("Shapes.SelectAll")),
                    "addpicture" | "addchart" | "addchart2" | "addtexteffect" | "addoleobject" => {
                        let at = if *id == StoryId::Main { self.selection.clone() } else { self.span(id, 0, 0) };
                        self.add_float(name, true, &at, &a)
                    }
                    "addcanvas" => Err(not_here(&format!("Shapes.{name}"))),
                    _ => Err(RtError::no_member("Shapes", name)),
                }
            }
            Node::Shape(s, part) => {
                if let Some(r) = self.float_call(n, s, *part, name, &a) {
                    return r;
                }
                let Some(Inline::Shape(x)) = self.inline_at(&s.story, s.a.get()) else { return Err(RtError::say(5825, "The object has been deleted.", "개체가 삭제되었습니다.")) };
                let sub = |k: u8| give(Node::Shape(s.clone(), k));
                let color = |c: &str| long(if c.is_empty() { 0xFF_FFFF } else { rgb_number(c) });
                match (part, name) {
                    (0, "width") => double(x.width as f64),
                    (0, "height") => double(x.height as f64),
                    (0, "type") => long(match x.kind.as_str() { "textbox" => 17, "group" => 6, "line" => 9, _ => 1 }),
                    (0, "autoshapetype") => long(SHAPES.iter().find(|k| k.1 == x.kind).map_or(-2, |k| k.0)),
                    (0, "textframe" | "textframe2") => sub(1),
                    (0, "fill") => sub(2),
                    (0, "line") => sub(3),
                    (0, "delete") => {
                        let (a, _) = s.at();
                        self.erase(&s.story, a, a + 1)?;
                        nothing()
                    }
                    (0, "select") => {
                        let (a, b) = s.at();
                        self.selection = self.span(&s.story, a, b);
                        nothing()
                    }
                    (0, "alternativetext") => text(""),
                    (1, "" | "text") => text(&x.text.replace('\n', "\r")),
                    (1, "hastext") => long(if x.text.is_empty() { 0 } else { -1 }),
                    (2, "forecolor" | "backcolor") => sub(5),
                    (2, "visible") => long(if x.fill.is_empty() { 0 } else { -1 }),
                    (2, "solid") => nothing(),
                    (3, "forecolor") => sub(6),
                    (3, "visible") => long(if x.stroke.is_empty() { 0 } else { -1 }),
                    (3, "weight") => double(x.stroke_width as f64),
                    (5, "" | "rgb") => color(&x.fill),
                    (6, "" | "rgb") => color(&x.stroke),
                    _ => Err(RtError::no_member(&n.type_name(), name)),
                }
            }
            Node::Fields(s) => {
                let list = self.places(s, story::FIELD);
                match name {
                    "count" => long(list.len() as i64),
                    "item" | "" => {
                        let i = index(self, list.len())?;
                        give(Node::Field(self.span(&s.story, list[i], list[i] + 1)))
                    }
                    // The app keeps fields up to date itself.
                    "update" => long(0),
                    "updatesource" | "toggleshowcodes" => nothing(),
                    "unlink" => {
                        for p in list.into_iter().rev() {
                            let one = self.span(&s.story, p, p + 1);
                            self.part_call(&Node::Field(one), "unlink", Args::default())?;
                        }
                        nothing()
                    }
                    "locked" => long(0),
                    "add" => {
                        let at = self.span_arg(a.need(0, "range")?)?;
                        let kind = a.int(1, "type")?.unwrap_or(-1);
                        let code = a.text(2, "text")?.unwrap_or_default();
                        let other = self.field_of(kind, &code);
                        if let Some(Err(block)) = other {
                            let (x, y) = at.at();
                            self.erase(&at.story, x, y)?;
                            let (x, y) = self.put_blocks(&at.story, x, vec![block], true)?;
                            at.set(x, y);
                            return nothing();
                        }
                        let first = code.split_whitespace().next().unwrap_or("").to_uppercase();
                        let field = if let Some(Ok(f)) = other {
                            f
                        } else if first == "SEQ" {
                            format!("seq:{}:1", code.split_whitespace().nth(1).unwrap_or("Figure"))
                        } else {
                            FIELDS.iter().find(|f| f.0 == kind || (kind == -1 && f.2 == first)).map(|f| f.1.to_string()).ok_or_else(|| not_here(&format!("Fields.Add {first}")))?
                        };
                        let (x, y) = at.at();
                        self.erase(&at.story, x, y)?;
                        let (x, y) = self.put_inline(&at.story, x, Inline::Field { field })?;
                        at.set(x, y);
                        give(Node::Field(self.span(&at.story, x, y)))
                    }
                    _ => Err(RtError::no_member("Fields", name)),
                }
            }
            Node::Field(s) => {
                let at = s.a.get();
                let Some(Inline::Field { field }) = self.inline_at(&s.story, at) else { return Err(no_item()) };
                let known = FIELDS.iter().find(|f| f.1 == field);
                match name {
                    "type" => long(known.map_or(if field.starts_with("seq:") { 12 } else if field.starts_with("merge:") { 59 } else if field.starts_with("var:") { 64 } else if field.starts_with("xe:") { 4 } else { -1 }, |f| f.0)),
                    "code" => give(Node::Plain(format!(" {} ", known.map_or_else(|| match field.split_once(':') { Some(("var", n)) => format!("DOCVARIABLE {n}"), Some(("merge", n)) => format!("MERGEFIELD {n}"), _ => field.replace(':', " ").to_uppercase() }, |f| f.2.to_string())))),
                    "result" => {
                        let t = self.text_of(&s.story, at, at + 1);
                        give(Node::Plain(t))
                    }
                    "unlink" => {
                        let t = self.text_of(&s.story, at, at + 1);
                        self.put_text(s, &t)?;
                        nothing()
                    }
                    "update" | "dotoggle" => boolean(true),
                    "delete" => {
                        self.erase(&s.story, at, at + 1)?;
                        nothing()
                    }
                    "select" => {
                        self.selection = self.span(&s.story, at, at + 1);
                        nothing()
                    }
                    "index" => {
                        let all = self.span(&s.story, 0, at + 1);
                        long(self.places(&all, story::FIELD).len() as i64)
                    }
                    "locked" | "showcodes" => boolean(false),
                    _ => Err(RtError::no_member("Field", name)),
                }
            }
            Node::Plain(t) => match name {
                "" | "text" => text(t),
                _ => Err(RtError::no_member("Range", name)),
            },
            Node::Comments => match name {
                "count" => long(self.doc.comments.len() as i64),
                "item" | "" => {
                    let i = index(self, self.doc.comments.len())?;
                    give(Node::Comment(self.doc.comments[i].id.clone()))
                }
                "add" => {
                    let at = self.span_arg(a.need(0, "range")?)?;
                    if matches!(self.doc.protection.mode.as_str(), "readOnly" | "forms") {
                        self.guard()?;
                    }
                    let t = a.text(1, "text")?.unwrap_or_default();
                    let (mut x, mut y) = at.at();
                    if x == y {
                        let one = self.span(&at.story, x, y);
                        self.range_call(&one, false, "expand", Args::default())?;
                        (x, y) = one.at();
                    }
                    let id = (1..).map(|n| format!("c{n}")).find(|id| self.doc.comments.iter().all(|c| c.id != *id)).unwrap_or_default();
                    self.format_text(&at.story, x, y, &mut |m| m.comment = id.clone())?;
                    self.doc.comments.push(Comment { id: id.clone(), author: self.user.clone(), date: iso_now(), text: t, ..Default::default() });
                    give(Node::Comment(id))
                }
                _ => Err(RtError::no_member("Comments", name)),
            },
            Node::Comment(id) => {
                let i = self.doc.comments.iter().position(|c| c.id == *id).ok_or_else(no_item)?;
                let c = self.doc.comments[i].clone();
                match name {
                    "range" | "" => give(Node::CommentRange(id.clone())),
                    "author" => text(&c.author),
                    "initial" => text(&c.author.split_whitespace().filter_map(|w| w.chars().next()).collect::<String>()),
                    "date" => done(vba::run::dates::parse(&c.date.replace('T', " ").replace('Z', ""), 2000, "en").map_or(Value::Empty, Value::Date)),
                    "index" => long(i as i64 + 1),
                    "done" => boolean(c.done),
                    "replies" => long(c.replies.len() as i64),
                    "scope" | "reference" => {
                        let (x, y) = self.comment_scope(id).unwrap_or((0, 0));
                        give(Node::Range(self.span(&StoryId::Main, x, y)))
                    }
                    "delete" | "deleterecursively" => {
                        let n = self.ix(&StoryId::Main).len();
                        self.format_text(&StoryId::Main, 0, n, &mut |m| {
                            if m.comment == *id {
                                m.comment.clear();
                            }
                        })?;
                        self.doc.comments.remove(i);
                        nothing()
                    }
                    _ => Err(RtError::no_member("Comment", name)),
                }
            }
            Node::CommentRange(id) => match name {
                "" | "text" => text(&self.doc.comments.iter().find(|c| c.id == *id).ok_or_else(no_item)?.text.clone()),
                "insertafter" | "insertbefore" => {
                    let t = a.need(0, "text")?.to_text()?;
                    let c = self.doc.comments.iter_mut().find(|c| c.id == *id).ok_or_else(no_item)?;
                    c.text = if name == "insertafter" { format!("{}{t}", c.text) } else { format!("{t}{}", c.text) };
                    self.changed = true;
                    nothing()
                }
                _ => Err(RtError::no_member("Range", name)),
            },
            Node::Notes(s, end) => {
                let mut list = Vec::new();
                for p in self.places(s, story::NOTE) {
                    if let Some(Inline::Note { id, endnote }) = self.inline_at(&s.story, p) {
                        if endnote == *end {
                            list.push(id);
                        }
                    }
                }
                match name {
                    "count" => long(list.len() as i64),
                    "item" | "" => {
                        let i = index(self, list.len())?;
                        give(Node::Note(list[i].clone(), *end))
                    }
                    "add" => {
                        let at = self.span_arg(a.need(0, "range")?)?;
                        let t = a.text(2, "text")?.unwrap_or_default();
                        if at.story != StoryId::Main {
                            return Err(not_here("Footnotes.Add"));
                        }
                        let taken: Vec<String> = self.doc.footnotes.iter().chain(&self.doc.endnotes).map(|n| n.id.clone()).collect();
                        let id = (1..).map(|n| if *end { format!("e{n}") } else { n.to_string() }).find(|i| !taken.contains(i)).unwrap_or_default();
                        // After the text it is for, before its paragraph's end.
                        let (x, y) = at.at();
                        let p = if y > x && matches!(self.ix(&at.story).text[y - 1], '\r' | story::CELL) { y - 1 } else { y };
                        self.put_inline(&at.story, p, Inline::Note { id: id.clone(), endnote: *end })?;
                        let blocks = t.replace("\r\n", "\r").split(['\r', '\n']).map(|x| Block::para("p", x)).collect();
                        let note = Note { id: id.clone(), blocks };
                        // In the order of their marks.
                        let all = self.content();
                        let Ok(Outcome::Done(v)) = self.part_call(&Node::Notes(all, *end), "ids", Args::default()) else { return Err(RtError::new(51)) };
                        let order: Vec<String> = v.to_text()?.split('\n').map(String::from).collect();
                        let place = order.iter().position(|x| *x == id).unwrap_or(usize::MAX);
                        let notes = if *end { &mut self.doc.endnotes } else { &mut self.doc.footnotes };
                        notes.insert(place.min(notes.len()), note);
                        give(Node::Note(id, *end))
                    }
                    "ids" => text(&list.join("\n")),
                    "location" | "numberstyle" | "numberingrule" => long(0),
                    "startingnumber" => long(1),
                    _ => Err(RtError::no_member(&n.type_name(), name)),
                }
            }
            Node::Note(id, end) => {
                let story = if *end { StoryId::End(id.as_str().into()) } else { StoryId::Foot(id.as_str().into()) };
                if !self.exists(&story) {
                    return Err(no_item());
                }
                let all = self.content();
                let places = self.places(&all, story::NOTE);
                let mut mark = None;
                let mut count = 0;
                for p in places {
                    if let Some(Inline::Note { id: i, .. }) = self.inline_at(&StoryId::Main, p).filter(|x| matches!(x, Inline::Note { endnote, .. } if endnote == end)) {
                        if i == *id {
                            mark = Some((count, p));
                            break;
                        }
                        count += 1;
                    }
                }
                match name {
                    "range" | "" => {
                        let n = self.ix(&story).len() - 1;
                        give(Node::Range(self.span(&story, 0, n)))
                    }
                    "reference" => {
                        let (_, p) = mark.ok_or_else(no_item)?;
                        give(Node::Range(self.span(&StoryId::Main, p, p + 1)))
                    }
                    "index" => long(mark.map_or(0, |m: (i64, usize)| m.0 + 1)),
                    "delete" => {
                        let (_, p) = mark.ok_or_else(no_item)?;
                        self.erase(&StoryId::Main, p, p + 1)?;
                        let notes = if *end { &mut self.doc.endnotes } else { &mut self.doc.footnotes };
                        notes.retain(|n| n.id != *id);
                        self.index.remove(&story);
                        nothing()
                    }
                    _ => Err(RtError::no_member(&n.type_name(), name)),
                }
            }
            Node::Controls(s) => {
                let list = self.controls_in(s);
                match name {
                    "count" => long(list.len() as i64),
                    "item" | "" => match self.plain(a.need(0, "index")?)? {
                        Value::Str(id) => give(Node::Control(list.iter().find(|c| c.0.id == *id).ok_or_else(no_item)?.0.id.clone())),
                        v => give(Node::Control(list[item_at(&v, list.len())?].0.id.clone())),
                    },
                    "add" => {
                        let kind = match a.int(0, "type")?.unwrap_or(0) { 0 => "rich", 1 => "text", 3 => "combo", 4 => "dropdown", 6 => "date", 8 => "checkbox", _ => return Err(not_here("ContentControls.Add")) };
                        let at = match a.get(1, "range") {
                            Some(v) => self.span_arg(v)?,
                            None => self.selection.clone(),
                        };
                        let (x, y) = at.at();
                        let y = if y > x && matches!(self.ix(&at.story).text[y - 1], '\r' | story::CELL) { y - 1 } else { y };
                        let ids: Vec<String> = self.controls().into_iter().map(|c| c.id).collect();
                        let id = (1001..).map(|n: u32| n.to_string()).find(|i| !ids.contains(i)).unwrap_or_default();
                        let mut c = Control { id: id.clone(), kind: kind.into(), ..Default::default() };
                        let (x, y) = if kind == "checkbox" {
                            self.put_in(&at.story, x, docscore::effects::check_mark(false), None)?
                        } else if x == y {
                            c.empty = true;
                            c.prompt = if vba::run::korean() { "텍스트를 입력하려면 여기를 누르세요." } else { "Click here to enter text." }.into();
                            self.put_in(&at.story, x, &c.prompt.clone(), None)?
                        } else {
                            (x, y)
                        };
                        self.format_text(&at.story, x, y, &mut |m| m.control = Some(Box::new(c.clone())))?;
                        give(Node::Control(id))
                    }
                    _ => Err(RtError::no_member("ContentControls", name)),
                }
            }
            Node::ControlList(_, t, tag) => {
                let list: Vec<String> = self.controls().into_iter().filter(|c| if *tag { c.tag == *t } else { c.title == *t }).map(|c| c.id).collect();
                match name {
                    "count" => long(list.len() as i64),
                    "item" | "" => {
                        let i = index(self, list.len())?;
                        give(Node::Control(list[i].clone()))
                    }
                    _ => Err(RtError::no_member("ContentControls", name)),
                }
            }
            Node::Control(id) => {
                let (c, s) = self.control(id)?;
                match name {
                    "range" | "" => give(Node::Range(s)),
                    "id" => text(id),
                    "title" => text(&c.title),
                    "tag" => text(&c.tag),
                    "type" => long(match c.kind.as_str() { "text" => 1, "combo" => 3, "dropdown" => 4, "date" => 6, "checkbox" => 8, _ => 0 }),
                    "checked" => boolean(c.checked),
                    "showingplaceholdertext" => boolean(c.empty),
                    "placeholdertext" => give(Node::Plain(c.prompt)),
                    "setplaceholdertext" => {
                        let t = a.text(2, "text")?.unwrap_or_default();
                        self.set_control(id, |c| c.prompt = t.clone())?;
                        if c.empty {
                            let (_, s) = self.control(id)?;
                            let like = self.marks_of(&s.story, s.a.get(), s.b.get()).into_iter().next();
                            let (x, y) = s.at();
                            self.erase(&s.story, x, y)?;
                            self.put_in(&s.story, x, &t, like)?;
                        }
                        nothing()
                    }
                    "dropdownlistentries" => self.maybe_item(Node::ControlItems(id.clone()), a),
                    "lockcontents" => boolean(c.lock_edit),
                    "lockcontentcontrol" => boolean(c.lock_delete),
                    "datedisplayformat" => text(&c.format),
                    "multiline" => boolean(false),
                    "delete" => {
                        let (x, y) = s.at();
                        if a.flag(0, "deletecontents")?.unwrap_or(false) {
                            self.erase(&s.story, x, y)?;
                        } else {
                            self.format_text(&s.story, x, y, &mut |m| m.control = None)?;
                        }
                        nothing()
                    }
                    _ => Err(RtError::no_member("ContentControl", name)),
                }
            }
            Node::ControlItems(id) => {
                let (c, _) = self.control(id)?;
                match name {
                    "count" => long(c.items.len() as i64),
                    "item" | "" => {
                        let i = index(self, c.items.len())?;
                        give(Node::ControlItem(id.clone(), i))
                    }
                    "add" => {
                        let t = a.need(0, "text")?.to_text()?.to_string();
                        self.set_control(id, |c| c.items.push(t.clone()))?;
                        give(Node::ControlItem(id.clone(), c.items.len()))
                    }
                    "clear" => {
                        self.set_control(id, |c| c.items.clear())?;
                        nothing()
                    }
                    _ => Err(RtError::no_member("ContentControlListEntries", name)),
                }
            }
            Node::ControlItem(id, i) => {
                let (c, s) = self.control(id)?;
                let t = c.items.get(*i).cloned().ok_or_else(no_item)?;
                match name {
                    "" | "text" | "value" => text(&t),
                    "index" => long(*i as i64 + 1),
                    "select" => {
                        self.put_text(&s, &t)?;
                        nothing()
                    }
                    "delete" => {
                        self.set_control(id, |c| {
                            c.items.remove(*i);
                        })?;
                        nothing()
                    }
                    _ => Err(RtError::no_member("ContentControlListEntry", name)),
                }
            }
            _ => Err(RtError::no_member(&n.type_name(), name)),
        }
    }

    fn comment_scope(&mut self, id: &str) -> Option<(usize, usize)> {
        let ix = self.ix(&StoryId::Main);
        let blocks = self.blocks(&StoryId::Main);
        let mut out: Option<(usize, usize)> = None;
        for i in 0..ix.paras.len() {
            let l = ix.para(i);
            let Some(p) = story::para(blocks, &l.path) else { continue };
            let mut pos = l.start;
            for x in &p.inlines {
                let n = story::inline_len(x);
                if matches!(x, Inline::Text(r) if r.marks.comment == id) {
                    out = Some((out.map_or(pos, |o| o.0), pos + n));
                }
                pos += n;
            }
        }
        out
    }

    pub(super) fn part_put(&mut self, n: &Node, name: &str, v: Value) -> Run<()> {
        // Shape.TextFrame.TextRange = …, Footnote.Range = …
        if let (Node::Note(..) | Node::Head(..) | Node::Bookmark(_) | Node::Control(_), "range" | "") = (n, name) {
            let Outcome::Done(o) = self.part_call(n, "range", Args::default())? else { return Err(RtError::new(438)) };
            let s = self.span_arg(o)?;
            return self.range_put(&s, "text", v);
        }
        let v = self.plain(v)?;
        match n {
            Node::Comment(id) | Node::CommentRange(id) => {
                let t = v.to_text()?.to_string();
                let c = self.doc.comments.iter_mut().find(|c| c.id == *id).ok_or_else(no_item)?;
                match (n, name) {
                    (Node::CommentRange(_), "" | "text") => c.text = t,
                    (Node::Comment(_), "author") => c.author = t,
                    (Node::Comment(_), "initial") => {}
                    (Node::Comment(_), "done") => c.done = v.to_bool()?,
                    _ => return Err(RtError::no_member(&n.type_name(), name)),
                }
                self.changed = true;
                Ok(())
            }
            Node::Bookmarks(_) | Node::Fields(_) | Node::Field(_) if matches!(name, "showhidden" | "defaultsorting" | "locked" | "showcodes") => Ok(()),
            Node::Head(i, foot, k) => match name {
                "linktoprevious" => {
                    let link = v.to_bool()?;
                    self.guard()?;
                    self.link_head(*i, *foot, *k, link);
                    Ok(())
                }
                "exists" => {
                    let on = v.to_bool()?;
                    match k {
                        2 => self.doc.different_first = on,
                        3 => self.doc.different_odd_even = on,
                        _ => {}
                    }
                    self.changed = true;
                    Ok(())
                }
                _ => Err(RtError::no_member("HeaderFooter", name)),
            },
            Node::PageNumbers(i, ..) => {
                match name {
                    "startingnumber" => {
                        let p = self.page_setup(*i);
                        p.start_number = v.to_i32()?.max(0) as u32;
                        p.x.restart = *i > 0;
                    }
                    "showfirstpagenumber" => {
                        let own = !v.to_bool()?;
                        self.set_first_page(*i, own);
                    }
                    "restartnumberingatsection" => self.page_setup(*i).x.restart = v.to_bool()?,
                    "numberstyle" => self.page_setup(*i).x.number_format = match v.to_i32()? { 1 => "upper-roman", 2 => "lower-roman", 3 => "upper-alpha", 4 => "lower-alpha", _ => "" }.into(),
                    "includechapternumber" => {}
                    _ => return Err(RtError::no_member("PageNumbers", name)),
                }
                self.changed = true;
                Ok(())
            }
            Node::PageSetup(i) => {
                self.guard()?;
                let many = self.section_starts().len();
                let k = v.to_f64()?;
                match name {
                    "differentfirstpageheaderfooter" => {
                        for i in if let Some(i) = i { *i..*i + 1 } else { 0..many } {
                            self.set_first_page(i, k != 0.0);
                        }
                    }
                    "oddandevenpagesheaderfooter" => self.doc.different_odd_even = k != 0.0,
                    _ => {
                        for i in if let Some(i) = i { *i..*i + 1 } else { 0..many } {
                            let p = self.page_setup(i);
                            let mm = pt_to_mm(k as f32);
                            match name {
                                "topmargin" => p.margin_top = mm,
                                "bottommargin" => p.margin_bottom = mm,
                                "leftmargin" => p.margin_left = mm,
                                "rightmargin" => p.margin_right = mm,
                                "pagewidth" => p.width = mm.max(10.0),
                                "pageheight" => p.height = mm.max(10.0),
                                "headerdistance" => p.header_distance = mm,
                                "footerdistance" => p.footer_distance = mm,
                                "orientation" => {
                                    if (k != 0.0) != p.landscape() {
                                        std::mem::swap(&mut p.width, &mut p.height);
                                        // The margins turn with the page.
                                        let (t, r, b, l) = (p.margin_top, p.margin_right, p.margin_bottom, p.margin_left);
                                        (p.margin_top, p.margin_right, p.margin_bottom, p.margin_left) = if k != 0.0 { (l, t, r, b) } else { (r, b, l, t) };
                                    }
                                }
                                "papersize" => {
                                    let (_, w, h) = PAPERS.iter().find(|x| x.0 == k as i64).copied().ok_or_else(|| RtError::new(380))?;
                                    (p.width, p.height) = if p.landscape() { (h, w) } else { (w, h) };
                                }
                                "sectionstart" => {
                                    p.continuous = k == 0.0;
                                    p.x.starts_on = match k as i64 { 3 => "even", 4 => "odd", _ => "" }.into();
                                }
                                "gutter" => p.x.gutter = mm,
                                "gutterpos" => p.x.gutter_top = k == 1.0,
                                "mirrormargins" => p.x.facing = k != 0.0,
                                "verticalalignment" => p.x.valign = match k as i64 { 1 => "center", 3 => "bottom", _ => "" }.into(),
                                "linenumbering" | "suppressendnotes" | "twopagesonone" | "firstpagetray" | "otherpagestray" | "bookfoldprinting" | "charsline" | "linespage" | "layoutmode" | "sectiondirection" => {}
                                _ => return Err(RtError::no_member("PageSetup", name)),
                            }
                        }
                    }
                }
                self.changed = true;
                Ok(())
            }
            Node::Columns(i) => {
                let k = v.to_f64()?;
                let p = self.page_setup(*i);
                match name {
                    "spacing" => p.column_gap = pt_to_mm(k as f32),
                    "linebetween" => p.column_line = k != 0.0,
                    "evenlyspaced" | "flowdirection" => {}
                    _ => return Err(RtError::no_member("TextColumns", name)),
                }
                self.changed = true;
                Ok(())
            }
            Node::Link(s) => {
                let (x, y) = s.at();
                let now = self.marks_of(&s.story, x, y)[0].link.clone();
                let (address, sub) = now.split_once('#').map_or((now.clone(), None), |(a, b)| (a.to_string(), Some(b.to_string())));
                let t = v.to_text()?.to_string();
                let to = match name {
                    "address" => format!("{t}{}", sub.map(|s| format!("#{s}")).unwrap_or_default()),
                    "subaddress" => if t.is_empty() { address } else { format!("{address}#{t}") },
                    "texttodisplay" => {
                        self.put_text(s, &t)?;
                        let (x, y) = s.at();
                        return self.format_text(&s.story, x, y, &mut |m| m.link = now.clone());
                    }
                    "screentip" | "target" => return Ok(()),
                    _ => return Err(RtError::no_member("Hyperlink", name)),
                };
                self.format_text(&s.story, x, y, &mut |m| m.link = to.clone())
            }
            Node::Picture(s) => {
                let at = s.a.get();
                let get = |h: &mut WordHost, p: &str| match h.part_call(n, p, Args::default()) {
                    Ok(Outcome::Done(v)) => v.to_f64(),
                    _ => Err(RtError::new(438)),
                };
                let (w, h) = (get(self, "width")? as f32, get(self, "height")? as f32);
                let locked = get(self, "lockaspectratio")? != 0.0;
                match name {
                    "width" | "height" | "scalewidth" | "scaleheight" => {
                        let mut k = v.to_f64()? as f32;
                        if name.starts_with("scale") {
                            let now = get(self, name)? as f32;
                            k = k / now.max(0.01) * if name == "scalewidth" { w } else { h };
                        }
                        let wide = name.ends_with("width");
                        let by = k / if wide { w } else { h }.max(0.01);
                        self.change_inline(&s.story, at, |x| {
                            if let Inline::Image(x) = x {
                                (x.width, x.height) = match (wide, locked) { (true, true) => (k, h * by), (true, false) => (k, h), (false, true) => (w * by, k), _ => (w, k) };
                            }
                        })
                    }
                    "lockaspectratio" => {
                        self.options.insert("freesize".into(), Value::Bool(!v.to_bool()?));
                        Ok(())
                    }
                    "alternativetext" | "title" => {
                        let t = v.to_text()?.to_string();
                        self.change_inline(&s.story, at, |x| if let Inline::Image(x) = x { x.alt = t })
                    }
                    _ => Err(RtError::no_member("InlineShape", name)),
                }
            }
            Node::Shape(s, part) => {
                self.guard()?;
                if let Some(r) = self.float_put(s, *part, name, &v) {
                    return r;
                }
                let num = || v.to_f64().map(|x| x as f32);
                let color = || v.to_i32().map(|c| look::color_text(c as i64));
                match (part, name) {
                    (0, "" | "name") => {
                        let t = v.to_text()?.to_string();
                        self.change_shape(s, |x| x.name = t)
                    }
                    (0, "width") => {
                        let k = num()?;
                        self.change_shape(s, |x| x.width = k)
                    }
                    (0, "height") => {
                        let k = num()?;
                        self.change_shape(s, |x| x.height = k)
                    }
                    (0, "lockanchor" | "alternativetext" | "title" | "layoutincell" | "visible") => Ok(()),
                    (1, "" | "text" | "textrange") => {
                        let t = v.to_text()?.to_string();
                        self.set_box_text(s, &t)
                    }
                    (1, "wordwrap" | "autosize") => Ok(()),
                    (2, "visible") => {
                        let on = v.to_bool()?;
                        self.change_shape(s, |x| if !on { x.fill.clear() } else if x.fill.is_empty() { x.fill = "#4472c4".into() })
                    }
                    (2, "forecolor") | (5, "" | "rgb") => {
                        let c = color()?;
                        self.change_shape(s, |x| x.fill = c)
                    }
                    (3, "visible") => {
                        let on = v.to_bool()?;
                        self.change_shape(s, |x| if !on { x.stroke.clear() } else if x.stroke.is_empty() { x.stroke = "#000000".into() })
                    }
                    (3, "weight") => {
                        let k = num()?;
                        self.change_shape(s, |x| x.stroke_width = k)
                    }
                    (3, "forecolor") | (6, "" | "rgb") => {
                        let c = color()?;
                        self.change_shape(s, |x| x.stroke = c)
                    }
                    (3, "dashstyle") => {
                        let kind = match v.to_i32()? { 2 | 3 => "dot", 4 => "dash", 5 => "dashDot", 6 => "dashDotDot", 7 | 8 => "longDash", _ => "" };
                        self.change_shape(s, |x| x.fx.more().line.get_or_insert_with(Default::default).kind = kind.into())
                    }
                    (3, "transparency") => {
                        let k = v.to_f64()?.clamp(0.0, 1.0) * 100.0;
                        self.change_shape(s, |x| x.fx.more().line.get_or_insert_with(Default::default).alpha = k)
                    }
                    (3, "beginarrowheadstyle" | "endarrowheadstyle") => {
                        let end = match v.to_i32()? { 2 => "arrow", 3 => "spear", 4 => "concave", 5 => "diamond", 6 => "circle", _ => "" };
                        self.change_shape(s, |x| {
                            let l = x.fx.more().line.get_or_insert_with(Default::default);
                            if name.starts_with("begin") { l.head = end.into() } else { l.tail = end.into() }
                        })
                    }
                    (2 | 3, "style" | "backcolor") | (5 | 6, "tintandshade" | "brightness") => Ok(()),
                    (4, "allowoverlap") => Ok(()),
                    _ => Err(RtError::no_member(&n.type_name(), name)),
                }
            }
            Node::Control(id) => {
                let t = v.to_text()?.to_string();
                match name {
                    "title" => self.set_control(id, |c| c.title = t.clone()),
                    "tag" => self.set_control(id, |c| c.tag = t.clone()),
                    "lockcontents" => {
                        let on = v.to_bool()?;
                        self.set_control(id, |c| c.lock_edit = on)
                    }
                    "lockcontentcontrol" => {
                        let on = v.to_bool()?;
                        self.set_control(id, |c| c.lock_delete = on)
                    }
                    "datedisplayformat" => self.set_control(id, |c| c.format = t.clone()),
                    "checked" => {
                        let on = v.to_bool()?;
                        self.set_control(id, |c| c.checked = on)?;
                        let (_, s) = self.control(id)?;
                        self.put_text(&s, docscore::effects::check_mark(on))
                    }
                    "multiline" | "appearance" | "color" | "temporary" | "datestorageformat" | "datedisplaylocale" => Ok(()),
                    _ => Err(RtError::no_member("ContentControl", name)),
                }
            }
            Node::Notes(..) if matches!(name, "location" | "numberstyle" | "numberingrule" | "startingnumber") => Ok(()),
            _ => Err(RtError::no_member(&n.type_name(), name)),
        }
    }
}

/// Paper sizes by their numbers (mm).
const PAPERS: &[(i64, f32, f32)] = &[(7, 210.0, 297.0), (2, 215.9, 279.4), (4, 215.9, 355.6), (6, 297.0, 420.0), (9, 148.0, 210.0), (12, 182.0, 257.0), (11, 257.0, 364.0), (5, 184.1, 266.7)];
