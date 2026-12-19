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
