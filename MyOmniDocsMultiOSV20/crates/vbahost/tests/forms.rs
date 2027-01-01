//! User forms: the designer data, controls as objects, events and modal showing.

use serde_json::{json, Value as Json};
use std::collections::VecDeque;
use std::rc::Rc;
use vba::lang::compiler::{compile, Source};
use vba::project::ModuleKind;
use vba::run::vm::{Machine, Status};
use vbahost::forms::{design, Control, Form, FormHost, Kind};
use vbahost::slides::SlideHost;

fn block(major: u8, mask: &[u8], body: &[u8]) -> Vec<u8> {
    let mut out = vec![0, major];
    out.extend(((mask.len() + body.len()) as u16).to_le_bytes());
    out.extend(mask);
    out.extend(body);
    out
}
fn words(list: &[u32]) -> Vec<u8> {
    list.iter().flat_map(|w| w.to_le_bytes()).collect()
}
fn padded(t: &str) -> Vec<u8> {
    let mut b = t.as_bytes().to_vec();
    b.resize(b.len().next_multiple_of(4), 0);
    b
}

#[test]
fn designer_data() {
    // A button: caption and size; then a font (size and bold).
    let mut o = block(2, &words(&[1 << 3 | 1 << 5]), &[words(&[0x8000_0002]), padded("Go"), words(&[2540, 1270])].concat());
    o.extend(block(2, &words(&[1 << 1 | 1 << 2]), &words(&[1, 240])));
    // A box to tick (wide mask): value and caption.
    let check = block(2, &[words(&[1 << 8 | 1 << 22 | 1 << 23]), words(&[0])].concat(), &[words(&[0x8000_0001, 0x8000_0004]), words(&[5080, 635]), padded("1"), padded("Tick")].concat());
    let site = |name: &str, size: usize, class: u16, left: u32| block(0, &words(&[1 | 1 << 2 | 1 << 5 | 1 << 7 | 1 << 8]), &[words(&[0x8000_0000 | name.len() as u32, 3, size as u32]), words(&[class as u32]), padded(name), words(&[left, 254])].concat());
    let sites = [site("cmdGo", o.len(), 17, 2540), site("chkOn", check.len(), 26, 0)].concat();
    // The form: no class table, its size and caption; two controls at depth 0.
    let mut f = block(4, &words(&[1 << 6 | 1 << 10 | 1 << 19]), &[words(&[0x8004, 0x8000_0005]), words(&[5080, 2540]), padded("Hello")].concat());
    f.extend(words(&[2, 4 + sites.len() as u32]));
    f.extend([0, 0x82, 1, 0]);
    f.extend(sites);
    let all = [o, check].concat();
    let form = design::read("UserForm1", &|s| match s { "f" => Some(f.clone()), "o" => Some(all.clone()), _ => None }).unwrap();
    assert_eq!(form.controls.len(), 3);
    assert_eq!(form.controls[0].words("caption"), "Hello");
    let go = form.named("CMDGO").unwrap();
    assert_eq!((go.kind, go.words("caption").as_str(), go.number("left"), go.number("width"), go.font.size, go.font.bold), (Kind::CommandButton, "Go", 72, 72, 12.0, true));
    let tick = form.named("chkOn").unwrap();
    assert_eq!((tick.kind, tick.words("caption").as_str(), tick.on("value")), (Kind::CheckBox, "Tick", true));
    assert!(design::read("UserForm1", &|_| None).is_err());
    assert!(design::read("UserForm1", &|_| Some(vec![0, 4, 200, 0, 1])).is_err());
}

struct Bench {
    host: FormHost<SlideHost>,
    machine: Machine,
    asked: Vec<Json>,
    seen: Vec<Json>,
}

impl Bench {
    fn new(form: &str, module: &str) -> Bench {
        vba::run::set_lang("en");
        let mut f = Form::new("UserForm1");
        for (name, kind, parent) in [("TextBox1", Kind::TextBox, 0), ("ListBox1", Kind::ListBox, 0), ("cmdOK", Kind::CommandButton, 0), ("Frame1", Kind::Frame, 0), ("Opt1", Kind::OptionButton, 4), ("Opt2", Kind::OptionButton, 4), ("Combo1", Kind::ComboBox, 0)] {
            let id = f.next_id();
            f.controls.push(Control::new(id, name, kind, Some(parent)));
        }
        let mut host = FormHost::new(SlideHost::new());
        host.set_designs(vec![("UserForm1".into(), Ok(f)), ("Broken".into(), Err("no data".into()))]);
        let list = [Source { name: "Module1".into(), kind: ModuleKind::Module, source: module.into() }, Source { name: "UserForm1".into(), kind: ModuleKind::Form, source: form.into() }, Source { name: "Broken".into(), kind: ModuleKind::Form, source: String::new() }];
        let program = compile(&list, 1252, &host);
        assert!(program.errors.is_empty(), "{:?}", program.errors);
        for m in &program.modules {
            host.handlers.extend(m.members.keys().filter(|k| k.contains('_')).cloned());
        }
        Bench { machine: Machine::new(Rc::new(program)), host, asked: Vec::new(), seen: Vec::new() }
    }
    fn run(&mut self, answers: Vec<Json>) -> Result<String, String> {
        let mut answers = VecDeque::from(answers);
        self.machine.output.clear();
        self.machine.start(&mut self.host, "Test", Vec::new()).map_err(|e| e.message)?;
        loop {
            match self.machine.run(&mut self.host, 1_000_000) {
                Status::Done(_) => return Ok(self.machine.output.replace("\r\n", "\n").trim_end().to_string()),
                Status::More => {}
                Status::Ask(q) => {
                    self.asked.push(q);
                    self.seen.push(self.host.visible());
                    let a = answers.pop_front().expect("an answer");
                    self.machine.answer(&mut self.host, a);
                }
                Status::Failed(f) => return Err(format!("{} ({} line {})", f.message, f.module, f.line)),
                Status::Paused { .. } => unreachable!(),
            }
        }
    }
}

#[test]
fn a_form_is_filled_shown_and_read() {
    let mut b = Bench::new(r#"
Public Answer As String
Private Sub UserForm_Initialize()
    Dim i
    For i = 1 To 3: ListBox1.AddItem "Item " & i: Next
    Me.ListBox1.ListIndex = 0
    Combo1.List = Array("red", "green")
    TextBox1.Text = "start"
    Opt1.Value = True
    Caption = "Pick"
End Sub
Private Sub UserForm_Activate()
    Debug.Print "shown"
End Sub
Private Sub TextBox1_Change()
    Debug.Print "text " & TextBox1.Text
End Sub
Private Sub Opt2_Click()
    Debug.Print Opt1.Value; Opt2.Value
End Sub
Private Sub TextBox1_Exit(ByVal Cancel As MSForms.ReturnBoolean)
    If TextBox1 = "" Then Cancel = True: Debug.Print "stay"
End Sub
Private Sub cmdOK_Click()
    Answer = TextBox1.Value & "/" & ListBox1.Value & "/" & ListBox1.List(1) & "/" & Combo1.ListIndex
    Me.Hide
End Sub
"#, r#"
Sub Test()
    Dim c As Control, n
    Load UserForm1
    For Each c In UserForm1.Controls
        n = n + 1
    Next
    UserForm1.Show
    Debug.Print UserForm1.Answer; n
    Debug.Print UserForm1.Controls("TextBox1").Text, TypeName(UserForm1.Frame1.Controls(0))
    Unload UserForm1
    Debug.Print UserForm1.TextBox1.Text
End Sub"#);
    let out = b.run(vec![
        json!({ "state": { "1": { "text": "" } }, "events": [{ "control": 1, "event": "change" }, { "control": 1, "event": "exit" }, { "control": 3, "event": "click" }] }),
        json!({ "state": { "1": { "text": "new" }, "5": { "value": false }, "6": { "value": true } }, "events": [{ "control": 1, "event": "change" }, { "control": 6, "event": "click" }] }),
        json!({ "state": { "2": { "listindex": 2 }, "7": { "listindex": 1, "text": "green" } }, "events": [{ "control": 3, "event": "click" }] }),
    ]).unwrap();
    assert_eq!(out, "text start\nshown\ntext \nstay\ntext new\nFalseTrue\nnew/Item 3/Item 2/1 7 \nnew           OptionButton\ntext start\nstart");
    assert_eq!(b.asked.len(), 3);
    let f = &b.seen[0][0];
    assert_eq!((f["controls"][0]["caption"].as_str(), f["controls"][2]["shown"][2].as_str(), f["modal"].as_bool()), (Some("Pick"), Some("Item 3"), Some(true)));
    // The user could not leave the box.
    assert_eq!(b.seen[1][0]["focus"], 1);
    assert_eq!(b.host.visible(), json!([]));
}

#[test]
fn closing_and_listeners() {
    let mut b = Bench::new(r#"
Private Sub UserForm_QueryClose(Cancel As Integer, CloseMode As Integer)
    Static n
    n = n + 1
    Debug.Print "close"; CloseMode
    If CloseMode = vbFormControlMenu And n = 1 Then Cancel = True
End Sub
Private Sub UserForm_Terminate()
    Debug.Print "gone"
End Sub
"#, r#"
Sub Test()
    Dim b As Object
    Set b = UserForm1.Controls.Add("Forms.CommandButton.1", "New1")
    b.Caption = "More": b.Move 5, 6
    UserForm1.Show
    Debug.Print "after"
End Sub"#);
    let out = b.run(vec![json!({ "close": true }), json!({ "close": true })]).unwrap();
    assert_eq!(out.lines().filter(|l| !l.is_empty()).collect::<Vec<_>>(), ["close 0 ", "close 0 ", "gone", "after"]);
    let c = b.seen[0][0]["controls"].as_array().unwrap().last().unwrap().clone();
    assert_eq!((c["caption"].as_str(), c["left"].as_f64(), c["kind"].as_str()), (Some("More"), Some(5.0), Some("CommandButton")));
}

#[test]
fn beside_the_document() {
    let mut b = Bench::new("Public Stopped As Boolean\nPrivate Sub cmdOK_Click()\nStopped = True\nEnd Sub", r#"
Sub Test()
    UserForm1.Show vbModeless
    Debug.Print "goes on"
End Sub"#);
    assert_eq!(b.run(vec![]).unwrap(), "goes on");
    assert_eq!(b.host.visible()[0]["modal"], false);
    for e in b.host.happened(1, &json!({ "events": [{ "control": 3, "event": "click" }] })) {
        b.machine.start_event(&mut b.host, e).unwrap();
        assert!(matches!(b.machine.run(&mut b.host, 10_000), Status::Done(_)));
    }
    let mut broken = Bench::new("", "Sub Test()\nBroken.Show\nEnd Sub");
    assert!(broken.run(vec![]).unwrap_err().contains("no data"));
    let mut bad = Bench::new("", "Sub Test()\nUserForm1.TextBox1.ListCount = 3\nEnd Sub");
    assert!(bad.run(vec![]).is_err());
}

/// A project with a form, as the page's checks use it (crates/docscore/tests/fixtures/userform.bin):
/// written again when VBA_FIXTURE is set, and read here as any other.
#[test]
fn a_project_with_a_form() {
    let file = concat!(env!("CARGO_MANIFEST_DIR"), "/../docscore/tests/fixtures/userform.bin");
    if std::env::var_os("VBA_FIXTURE").is_some() {
        let text = block(2, &[words(&[1 << 8]), words(&[0])].concat(), &words(&[5080, 635]));
        let button = block(2, &words(&[1 << 3 | 1 << 5]), &[words(&[0x8000_0002]), padded("OK"), words(&[2540, 800])].concat());
        let site = |name: &str, size: usize, class: u16, top: u32, n: u16| block(0, &words(&[1 | 1 << 2 | 1 << 5 | 1 << 6 | 1 << 7 | 1 << 8]), &[words(&[0x8000_0000 | name.len() as u32, 3, size as u32]), words(&[u32::from(class) << 16 | u32::from(n)]), padded(name), words(&[400, top])].concat());
        let sites = [site("txtName", text.len(), 23, 400, 0), site("cmdOK", button.len(), 17, 1400, 1)].concat();
        let mut f = block(4, &words(&[1 << 6 | 1 << 10 | 1 << 19]), &[words(&[0x8004, 0x8000_0004]), words(&[6000, 2600]), padded("Name")].concat());
        f.extend(words(&[2, 4 + sites.len() as u32]));
        f.extend([0, 0x82, 1, 0]);
        f.extend(sites);
        let mut p = vba::project::Project::create("xl", &["ThisWorkbook".into(), "Sheet1".into()], 1252);
        p.add_form("UserForm1", "Private Sub cmdOK_Click()\r\n    Range(\"A1\").Value = txtName.Text\r\n    Unload Me\r\nEnd Sub\r\n", vec![("f".into(), f), ("o".into(), [text, button].concat())]);
        p.set_modules(&p.modules.iter().map(|m| vba::project::Edited { name: m.name.clone(), was: m.name.clone(), kind: m.kind, code: vba::project::split_source(&m.source).1 }).chain([vba::project::Edited { name: "Module1".into(), was: String::new(), kind: ModuleKind::Module, code: "Sub AskName()\r\n    UserForm1.Show\r\n    Range(\"A2\").Value = \"after\"\r\nEnd Sub\r\n".into() }]).collect::<Vec<_>>()).unwrap();
        std::fs::write(file, p.write().unwrap()).unwrap();
    }
    let p = vba::project::Project::read(&std::fs::read(file).unwrap()).unwrap();
    let form = vbahost::forms::from_project(&p, "UserForm1").unwrap();
    assert_eq!(form.controls[0].words("caption"), "Name");
    assert_eq!(form.named("txtName").map(|c| (c.kind, c.number("width"))), Some((Kind::TextBox, 144)));
    assert_eq!(form.named("cmdOK").map(|c| c.words("caption")), Some("OK".into()));
}

#[test]
fn controls_made_by_code() {
    let mut b = Bench::new("", r#"
Sub Test()
    Dim a, f
    Set f = UserForm1.Controls.Add("Forms.Frame.1", "Grid")
    Set a = UserForm1.Frame1.Controls.Add("Forms.Label.1", "Grid")
    a.BorderStyle = fmBorderStyleSingle
    Set a.MouseIcon = LoadPicture("")
    Debug.Print TypeName(f); TypeName(a); f.InsideWidth = f.Width; a.BorderStyle
    UserForm1.TextBox1.BorderStyle = fmBorderStyleSingle
    Debug.Print UserForm1.TextBox1.SpecialEffect;
    UserForm1.TextBox1.SpecialEffect = fmSpecialEffectSunken
    Debug.Print UserForm1.TextBox1.BorderStyle
    On Error Resume Next
    UserForm1.Controls.Add "Forms.Label.1", "grid"
    Debug.Print Err.Number
End Sub
"#);
    assert_eq!(b.run(vec![]).unwrap(), "FrameLabelTrue 1 \n 0  0 \n 457");
}

/// A form with a control of every kind, pages and a frame.
fn every_kind() -> Json {
    let c = |id: u32, name: &str, kind: &str, parent: u32, props: Json| json!({ "id": id, "name": name, "kind": kind, "parent": parent, "props": props, "picture": null, "tabs": [] });
    let mut list = vec![json!({ "id": 0, "name": "Ask", "kind": "UserForm", "parent": null, "props": { "caption": "물어보기", "width": 300.0, "height": 200.0, "backcolor": 0xC0FFC0, "startupposition": 2, "showmodal": false, "scrollbars": 2, "scrollheight": 400.0 }, "font": { "name": "Tahoma", "size": 10, "bold": true } })];
    for (i, (name, kind, props)) in [
        ("lbl", "Label", json!({ "caption": "이름:", "wordwrap": false, "textalign": 3 })),
        ("txt", "TextBox", json!({ "value": "a\r\nb", "multiline": true, "maxlength": 20, "tag": "t", "controltiptext": "Tip", "imemode": 10, "enterfieldbehavior": 1, "scrollbars": 2 })),
        ("cmd", "CommandButton", json!({ "caption": "OK", "default": true, "accelerator": "O", "takefocusonclick": false })),
        ("lst", "ListBox", json!({ "columncount": 2, "columnwidths": "20 pt;40 pt", "multiselect": 1, "rowsource": "A1:B3" })),
        ("cbo", "ComboBox", json!({ "style": 2, "listwidth": "90 pt", "boundcolumn": 2 })),
        ("chk", "CheckBox", json!({ "caption": "Yes", "value": true, "alignment": 0 })),
        ("opt", "OptionButton", json!({ "caption": "One", "value": false, "groupname": "g" })),
        ("tgl", "ToggleButton", json!({ "caption": "T", "value": null, "triplestate": true })),
        ("spn", "SpinButton", json!({ "min": 1, "max": 9, "value": 3 })),
        ("bar", "ScrollBar", json!({ "max": 50, "value": 20, "largechange": 5, "orientation": 1 })),
        ("img", "Image", json!({ "picturesizemode": 3, "borderstyle": 0 })),
    ].into_iter().enumerate() {
        let mut d = c(i as u32 + 1, name, kind, 0, props);
        for (k, v) in [("left", 10.0), ("top", 12.0 * i as f64), ("width", 60.0), ("height", 18.0), ("tabindex", i as f64)] {
            d["props"][k] = json!(v);
        }
        list.push(d);
    }
    list.push(c(20, "tabs", "TabStrip", 0, json!({ "width": 100.0, "height": 50.0, "value": 1 })));
    list.last_mut().unwrap()["tabs"] = json!([["TabA", "A"], ["TabB", "비"]]);
    list.push(c(21, "box", "Frame", 0, json!({ "caption": "Box", "width": 120.0, "height": 80.0 })));
    list.push(c(22, "inBox", "TextBox", 21, json!({ "width": 50.0, "height": 18.0 })));
    list.push(c(23, "pages", "MultiPage", 0, json!({ "width": 150.0, "height": 90.0, "value": 1, "taborientation": 1 })));
    list.push(c(24, "PageA", "Page", 23, json!({ "caption": "First", "index": 0 })));
    list.push(c(25, "PageB", "Page", 23, json!({ "caption": "둘째", "index": 1 })));
    list.push(c(26, "onB", "Label", 25, json!({ "caption": "here", "width": 50.0, "height": 18.0 })));
    list[11]["picture"] = json!("data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7");
    json!(list)
}
fn b64(p: &vba::project::Project) -> String {
    use base64::Engine;
    base64::engine::general_purpose::STANDARD.encode(p.write().unwrap())
}

#[test]
fn a_form_is_designed() {
    let p = vba::project::Project::create("xl", &["ThisWorkbook".into()], 949);
    let code = "Private Sub cmd_Click()\r\n    Unload Me\r\nEnd Sub";
    let made = vbahost::api::call("vba.write", &json!({ "data": b64(&p), "modules": [{ "name": "Ask", "was": "", "kind": "form", "code": code, "design": every_kind() }] })).unwrap();
    let read = vbahost::api::call("vba.read", &json!({ "data": made["data"] })).unwrap();
    let form = &read["forms"]["Ask"];
    assert!(form["error"].is_null(), "{form}");
    // Everything that was set is there again.
    let by = |list: &Json, name: &str| list.as_array().unwrap().iter().find(|c| c["name"] == name).cloned().unwrap_or_else(|| panic!("no {name}"));
    let (want, have) = (every_kind(), &form["design"]);
    assert_eq!(have.as_array().unwrap().len(), want.as_array().unwrap().len());
    for w in want.as_array().unwrap() {
        let h = by(have, w["name"].as_str().unwrap());
        assert_eq!(h["kind"], w["kind"]);
        let holder = |list: &Json, c: &Json| list.as_array().unwrap().iter().find(|x| x["id"] == c["parent"]).map(|x| x["name"].clone());
        assert_eq!(holder(have, &h), holder(&want, w));
        for (k, v) in w["props"].as_object().unwrap() {
            let (a, b) = (&h["props"][k], v);
            let same = match (a.as_f64(), b.as_f64()) { (Some(a), Some(b)) => (a - b).abs() < 0.06, _ => a == b };
            // (Column widths are kept in hundredths of a millimetre.)
            let same = same || (k == "columnwidths" && a == "20.01 pt;40 pt");
            // (What is the default needs no entry.)
            assert!(same || (a.is_null() && (b == 0 || b.is_null())), "{} {k}: {a} for {b}", w["name"]);
        }
        assert!(h["tabs"] == w["tabs"] || w["tabs"].is_null(), "{}", w["name"]);
        assert_eq!(h["picture"].is_string(), w["picture"].is_string());
    }
    assert_eq!((have[0]["font"]["size"].as_f64(), have[0]["font"]["bold"].as_bool()), (Some(10.0), Some(true)));
    let p = { use base64::Engine; vba::project::Project::read(&base64::engine::general_purpose::STANDARD.decode(made["data"].as_str().unwrap()).unwrap()).unwrap() };
    let frame = vba::project::decode(p.designer("Ask", "\u{3}VBFrame").unwrap(), 949);
    assert!(frame.contains("Begin {C62A69F0-16DC-11CE-9E98-00AA00574A4F} Ask \r\n") && frame.contains("\"물어보기\"") && frame.contains("ClientWidth     =   6000") && frame.contains("ShowModal       =   0"), "{frame}");

    // One property changes: every other control's data stays byte for byte; a renamed form keeps all.
    let mut again = have.clone();
    again[1]["props"]["caption"] = json!("New");
    again.as_array_mut().unwrap().retain(|c| !matches!(c["name"].as_str(), Some("box" | "inBox")));
    let next = vbahost::api::call("vba.write", &json!({ "data": made["data"], "modules": [{ "name": "Ask2", "was": "Ask", "kind": "form", "code": code, "design": again }] })).unwrap();
    let q = { use base64::Engine; vba::project::Project::read(&base64::engine::general_purpose::STANDARD.decode(next["data"].as_str().unwrap()).unwrap()).unwrap() };
    let f = vbahost::forms::from_project(&q, "Ask2").unwrap();
    let old = vbahost::forms::from_project(&p, "Ask").unwrap();
    assert_eq!(f.controls[1].words("caption"), "New");
    assert!(f.named("box").is_none() && f.named("inBox").is_none() && f.named("onB").is_some());
    for c in &f.controls[2..] {
        assert_eq!(c.raw.as_ref().unwrap().part, old.named(&c.name).unwrap().raw.as_ref().unwrap().part, "{}", c.name);
    }
    assert_eq!(q.designer("Ask2", "i21/f"), None);
    assert!(q.designer("Ask", "f").is_none());
    // A name twice, a control where none can lie.
    let mut bad = have.clone();
    bad[2]["name"] = json!("LBL");
    assert!(vbahost::api::call("vba.formDraw", &json!({ "name": "Ask", "design": bad })).unwrap_err().contains("LBL"));
    let kinds = vbahost::api::call("vba.formKinds", &json!({})).unwrap();
    for (kind, k) in kinds.as_object().unwrap() {
        for p in k["props"].as_array().unwrap() {
            assert!(p["name"].as_str().unwrap().starts_with(char::is_uppercase), "{kind} {p}");
        }
    }
}

#[test]
fn closing_can_be_refused() {
    // Unload from code, then the user closing a form beside the document.
    let form = "Private n\nPrivate Sub UserForm_QueryClose(Cancel As Integer, CloseMode As Integer)\nn = n + 1\nDebug.Print \"close\"; CloseMode; n\nIf n Mod 2 = 1 Then Cancel = 1\nEnd Sub\nPrivate Sub UserForm_Terminate()\nDebug.Print \"gone\"\nEnd Sub";
    let mut b = Bench::new(form, "Sub Test()\nUserForm1.Show vbModeless\nUnload UserForm1\nDebug.Print UserForms.Count\nUnload UserForm1\nDebug.Print UserForms.Count\nUserForm1.Show vbModeless\nEnd Sub");
    assert_eq!(b.run(vec![]).unwrap().lines().filter(|l| !l.is_empty()).collect::<Vec<_>>(), ["close 1  1 ", " 1 ", "close 1  2 ", "gone", " 0"]);
    for (shown, said) in [(true, "close 0  1"), (false, "close 0  2 \ngone")] {
        b.machine.output.clear();
        let id = b.host.visible()[0]["id"].as_u64().unwrap() as u32;
        let events = b.host.happened(id, &json!({ "close": true }));
        b.machine.start_events(&mut b.host, events).unwrap();
        let mut end = b.machine.run(&mut b.host, 10_000);
        while matches!(end, Status::More) {
            end = b.machine.run(&mut b.host, 10_000);
        }
        assert!(matches!(end, Status::Done(_)));
        assert_eq!((b.machine.output.replace("\r\n", "\n").replace("\n\n", "\n").trim(), b.host.any_shown()), (said, shown));
    }
}

#[test]
fn keys_and_deeds() {
    let mut b = Bench::new("Private Sub TextBox1_KeyDown(ByVal KeyCode As MSForms.ReturnInteger, ByVal Shift As Integer)\nIf KeyCode = vbKeyA Then KeyCode = vbKeyB\nIf KeyCode = vbKeyDelete Then KeyCode = 0\nEnd Sub\nPrivate Sub cmdOK_Click()\nTextBox1.Copy\nUndoAction\nMe.Scroll fmScrollActionNoChange, fmScrollActionEnd\nDebug.Print ScrollTop\nUnload Me\nEnd Sub", r#"
Sub Test()
    Debug.Print LoadPicture("") Is Nothing
    Dim d As New MSForms.DataObject
    d.SetText "clip": d.PutInClipboard
    d.GetFromClipboard
    Debug.Print d.GetText(1); d.GetFormat(1)
    UserForm1.ScrollHeight = 500
    UserForm1.Image = 1
End Sub"#.replace("    UserForm1.Image = 1\n", "    Set UserForm1.Picture = LoadPicture(\"C:\\a.gif\")\n    UserForm1.Show\n    UserForm1.PrintForm\n").as_str());
    let key = |code: u32, name: &str| json!({ "events": [{ "control": 1, "event": "keydown", "args": [code, 0, name] }] });
    let out = b.run(vec![json!(true), json!("from"), json!({ "data": "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" }), key(65, "a"), key(46, "Delete"), json!({ "events": [{ "control": 3, "event": "click" }] }), json!(true)]).unwrap();
    assert_eq!(out, "True\nfromTrue\n 320");
    assert_eq!(b.asked.iter().map(|a| a["kind"].as_str().unwrap()).collect::<Vec<_>>(), ["putText", "getText", "bytes", "form", "form", "form", "printForm"]);
    assert_eq!(b.asked[0]["text"], "clip");
    let codes: Vec<(i64, i64)> = b.seen[5][0]["deeds"].as_array().unwrap().iter().map(|d| (d["code"].as_i64().unwrap(), d["was"].as_f64().unwrap() as i64)).collect();
    assert_eq!(codes, [(66, 65), (0, 46)]);
    assert!(b.seen[3][0]["controls"][0]["picture"].as_str().unwrap().starts_with("data:image/gif"));
}
