//! What macros ask of the computer, and files as bytes. The answers are the test's: nothing is touched.

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde_json::{json, Value as Json};
use std::collections::HashMap;
use std::rc::Rc;
use vba::lang::compiler::{compile, Source};
use vba::project::ModuleKind;
use vba::run::vm::{Machine, NoHost, Status};

/// Runs Main: what it printed, and the questions; `answer` gives the answers.
fn run(code: &str, answer: &mut dyn FnMut(&Json) -> Json) -> Result<(String, Vec<Json>), (i32, u32)> {
    vba::run::set_lang("en");
    vba::run::set_clock(46000.5);
    let sources = [Source { name: "Module1".into(), kind: ModuleKind::Module, source: code.to_string() }];
    let mut m = Machine::new(Rc::new(compile(&sources, 1252, &NoHost)));
    let mut asked = Vec::new();
    m.start(&mut NoHost, "Main", Vec::new()).map_err(|f| (f.number, f.line))?;
    for _ in 0..100_000 {
        match m.run(&mut NoHost, 10_000) {
            Status::Done(_) => return Ok((std::mem::take(&mut m.output), asked)),
            Status::Ask(q) => {
                let a = answer(&q);
                asked.push(q);
                m.answer(&mut NoHost, a);
            }
            Status::Failed(f) => return Err((f.number, f.line)),
            _ => {}
        }
    }
    panic!("the macro does not end");
}

/// Runs the body of Main with files kept in memory.
fn with_files(disk: &mut HashMap<String, Vec<u8>>, declared: &str, body: &str) -> Result<String, (i32, u32)> {
    run(&format!("{declared}\nSub Main()\n{body}\nEnd Sub"), &mut |q| {
        let path = q["path"].as_str().unwrap().to_string();
        match q["kind"].as_str().unwrap() {
            "open" if q["bytes"] == true => disk.get(&path).map_or(Json::Null, |d| json!({ "data": STANDARD.encode(d) })),
            "open" => disk.get(&path).map_or(Json::Null, |d| json!({ "text": String::from_utf8_lossy(d) })),
            "save" => {
                let data = q["data"].as_str().map_or_else(|| q["text"].as_str().unwrap().as_bytes().to_vec(), |d| STANDARD.decode(d).unwrap());
                disk.insert(path, data);
                json!(true)
            }
            k => panic!("{k}"),
        }
    })
    .map(|r| r.0)
}

#[test]
fn statements_that_reach_the_computer_ask_for_it() {
    let code = r#"
Sub Main()
    Dim fso, f, d, sh, x
    Debug.Print Shell("cmd /c exit", vbHide)
    Kill "C:\w\*.tmp"
    RmDir "C:\w\old"
    Name "C:\w\a.txt" As "C:\w\b.txt"
    SetAttr "C:\w\b.txt", vbReadOnly + vbHidden
    SendKeys "%{F4}", True
    AppActivate "Notes"
    ChDir "C:\w": ChDrive "D"
    Debug.Print Environ("PATH"); Environ$("TEMP"); Command()
    Set fso = CreateObject("Scripting.FileSystemObject")
    fso.DeleteFile "C:\w\x.txt", True
    fso.DeleteFolder "C:\w\y"
    fso.MoveFile "C:\w\b.txt", "C:\w\z\"
    fso.MoveFolder "C:\w\p", "C:\w\q"
    fso.CopyFolder "C:\w\q", "C:\w\r", False
    Debug.Print fso.GetSpecialFolder(2).Path; fso.DriveExists("c"); fso.GetDrive("C:\").FreeSpace; fso.Drives.Count
    For Each d In fso.Drives
        Debug.Print d.DriveLetter; d.IsReady;
    Next
    Debug.Print
    Set f = fso.GetFile("C:\w\m.txt")
    f.Name = "n.txt"
    Debug.Print f.Path
    f.Attributes = 1
    f.Move "C:\v\"
    Debug.Print f.Path
    f.Delete
    Set sh = CreateObject("WScript.Shell")
    Debug.Print sh.Run("tool.exe ""a b""", 0, True); sh.Run("tool.exe")
    Set x = sh.Exec("tool.exe")
    Debug.Print x.ExitCode; x.StdOut.ReadLine; x.StdOut.AtEndOfStream
    Debug.Print sh.ExpandEnvironmentStrings("%TEMP%"); sh.Popup("Hi", 0, "T", 4); sh.SpecialFolders("Desktop")
End Sub"#;
    let drive = json!({ "letter": "C", "path": "C:", "type": 2, "ready": true, "free": 1234.0, "total": 5000, "name": "SYS", "system": "NTFS", "serial": 7 });
    let (out, asked) = run(code, &mut |q| match (q["kind"].as_str().unwrap(), q["what"].as_str().unwrap_or("")) {
        ("act", "shell") if q["output"] == true => json!({ "id": 9, "code": 3, "out": STANDARD.encode("made"), "err": "" }),
        ("act", "shell") => json!({ "id": 77, "code": 5 }),
        ("act", "environ") => json!({ "text": q["text"] }),
        ("act", "folder") => json!({ "path": "C:\\T" }),
        ("act", "drives") => json!({ "items": [drive] }),
        ("files", "stat") => json!({ "path": q["path"], "size": 3 }),
        ("msgbox", _) => json!(6),
        _ => json!(true),
    })
    .unwrap();
    assert_eq!(out, " 77 \nPATHTEMP\nC:\\TTrue 1234  1 \nCTrue\nC:\\w\\n.txt\nC:\\v\\n.txt\n 5  0 \n 3 madeTrue\n%TEMP% 6 C:\\T\n");
    let acts: Vec<String> = asked.iter().filter(|q| q["kind"] == "act").map(|q| format!("{} {}{}", q["what"].as_str().unwrap(), q["path"].as_str().or(q["text"].as_str()).unwrap_or(""), q["to"].as_str().map_or(String::new(), |t| format!(" > {t}")))).collect();
    let wanted = [
        "shell cmd /c exit", "deletefile C:\\w\\*.tmp", "rmdir C:\\w\\old", "name C:\\w\\a.txt > C:\\w\\b.txt", "setattr C:\\w\\b.txt", "keys %{F4}", "activate Notes", "environ PATH", "environ TEMP",
        "deletefile C:\\w\\x.txt", "deletefolder C:\\w\\y", "movefile C:\\w\\b.txt > C:\\w\\z\\", "movefolder C:\\w\\p > C:\\w\\q", "copyfolder C:\\w\\q > C:\\w\\r", "folder ", "drives ", "drives ", "drives ", "drives ",
        "name C:\\w\\m.txt > C:\\w\\n.txt", "setattr C:\\w\\n.txt", "movefile C:\\w\\n.txt > C:\\v\\", "deletefile C:\\v\\n.txt", "shell tool.exe \"a b\"", "shell tool.exe", "shell tool.exe", "environ %TEMP%", "folder Desktop",
    ];
    assert_eq!(acts, wanted);
    let shell = asked.iter().find(|q| q["what"] == "shell").unwrap();
    assert_eq!(shell["number"], 0);
    assert_eq!(asked.iter().find(|q| q["what"] == "copyfolder").unwrap()["replace"], false);
    assert_eq!(asked.iter().filter(|q| q["what"] == "chdir").map(|q| q["path"].as_str().unwrap()).collect::<Vec<_>>(), ["C:\\w", "D:\\"]);
}

#[test]
fn a_refusal_is_an_error_the_macro_can_handle() {
    let no = &mut |_: &Json| json!({ "error": "The user did not allow it.", "number": 70 });
    for code in ["Kill \"a\"", "x = Shell(\"calc\")", "RmDir \"a\"", "Name \"a\" As \"b\"", "x = Environ(\"PATH\")", "SetAttr \"a\", 1", "SendKeys \"x\"", "CreateObject(\"WScript.Shell\").Run \"calc\""] {
        assert_eq!(run(&format!("Sub Main()\n{code}\nEnd Sub"), no), Err((70, 2)), "{code}");
    }
    let (out, _) = run("Sub Main()\nOn Error Resume Next\nKill \"a\"\nDebug.Print Err.Number; Err.Description\nEnd Sub", no).unwrap();
    assert_eq!(out, " 70 The user did not allow it.\n");
    // These stay away from macros in any case.
    for code in ["x = VarPtr(y)", "x = MacScript(\"a\")", "Date = #1/1/2020#", "CreateObject(\"WScript.Shell\").RegWrite \"a\", 1"] {
        assert_eq!(run(&format!("Sub Main()\n{code}\nEnd Sub"), &mut |q| panic!("{q}")), Err((70, 2)), "{code}");
    }
}

#[test]
fn settings_are_kept_by_the_page() {
    let mut kept: Vec<(String, String)> = Vec::new();
    let code = "Sub Main()\nSaveSetting \"App\", \"Start\", \"Top\", 75\nSaveSetting appname:=\"App\", section:=\"Start\", key:=\"Left\", setting:=\"5\"\nDebug.Print GetSetting(\"App\", \"Start\", \"Top\"); GetSetting(\"App\", \"Start\", \"None\", \"?\")\nDim a, i\na = GetAllSettings(\"App\", \"Start\")\nFor i = LBound(a, 1) To UBound(a, 1)\nDebug.Print a(i, 0); \"=\"; a(i, 1);\nNext\nDeleteSetting \"App\", \"Start\", \"Top\"\nEnd Sub";
    let (out, asked) = run(code, &mut |q| match q["what"].as_str().unwrap() {
        "set" => { kept.push((q["key"].as_str().unwrap().into(), q["value"].as_str().unwrap().into())); json!(true) }
        "get" => kept.iter().find(|k| k.0 == q["key"].as_str().unwrap()).map_or(Json::Null, |k| json!({ "text": k.1 })),
        "all" => json!({ "list": kept }),
        _ => json!(true),
    })
    .unwrap();
    assert_eq!(out, "75?\nTop=75Left=5");
    assert_eq!(asked.last().unwrap(), &json!({ "kind": "setting", "what": "delete", "app": "App", "section": "Start", "key": "Top" }));
}

#[test]
fn files_of_bytes() {
    let mut disk = HashMap::new();
    let out = with_files(&mut disk, "", "Dim b(0 To 3) As Byte, n As Long, i As Integer, s As String, d As Double\nOpen \"a.bin\" For Binary Access Write As #1\nb(0) = 1: b(3) = 255\nPut #1, , b\nn = -2: Put #1, , n\ni = 258: Put #1, 5, i\ns = \"héllo\": Put #1, 20, s\nd = 1.5: Put 1, , d\nDebug.Print LOF(1); Loc(1); Seek(1)\nClose #1").unwrap();
    assert_eq!(out, " 32  32  33 \n");
    let mut want = vec![1u8, 0, 0, 255, 2, 1, 255, 255];
    want.resize(19, 0);
    want.extend(b"h\xe9llo");
    want.extend(1.5f64.to_le_bytes());
    assert_eq!(disk["a.bin"], want);
    // Read again: whole, by place, until the end.
    let body = "Dim b() As Byte, s As String, d As Double, i As Integer, c As Byte, k\nOpen \"a.bin\" For Binary Access Read Shared As #1\nReDim b(LOF(1) - 1)\nGet #1, , b\nDebug.Print UBound(b); b(3); b(20); EOF(1)\nSeek #1, 5\nGet #1, , i\ns = Space(5): Get #1, 20, s\nGet #1, , d\nDebug.Print i; s; d\nSeek #1, 1\nDo\nGet #1, , c\nIf EOF(1) Then Exit Do\nk = k + 1\nLoop\nDebug.Print k\nClose";
    assert_eq!(with_files(&mut disk, "", body).unwrap(), " 31  255  233 False\n 258 héllo 1.5 \n 32 \n");
    assert_eq!(with_files(&mut disk, "", "Dim c As Byte\nOpen \"a.bin\" For Binary Access Read As #1\nPut #1, , c"), Err((54, 5)));
    assert_eq!(with_files(&mut disk, "", "Open \"none.bin\" For Binary Access Read As #1"), Err((53, 3)));
    // Text out of a file of bytes; text put behind what is there.
    disk.insert("t.txt".into(), b"one\r\ntwo\nthree".to_vec());
    assert_eq!(with_files(&mut disk, "", "Dim a, b\nOpen \"t.txt\" For Binary As #1\nLine Input #1, a\nb = Input(LOF(1) - Loc(1), #1)\nDebug.Print a; Len(b); EOF(1)\nPrint #1, \"!\"\nClose").unwrap(), "one 9 True\n");
    assert_eq!(disk["t.txt"], b"one\r\ntwo\nthree!\r\n");
}

#[test]
fn files_of_records() {
    let mut disk = HashMap::new();
    let kind = "Private Type Person\nName As String * 6\nAge As Integer\nPaid As Currency\nEnd Type";
    let write = "Dim p As Person\nOpen \"p.dat\" For Random As #1 Len = Len(p)\np.Name = \"Kim\": p.Age = 30: p.Paid = 1.25\nPut #1, 1, p\np.Name = \"Lee\": p.Age = 41\nPut #1, 3, p\nDebug.Print LOF(1); Seek(1); Loc(1)\nClose #1";
    assert_eq!(with_files(&mut disk, kind, write).unwrap(), " 48  4  3 \n");
    assert_eq!(&disk["p.dat"][..8], b"Kim   \x1e\x00");
    let read = "Dim p As Person\nOpen \"p.dat\" For Random Access Read As #1 Len = Len(p)\nGet #1, 3, p\nDebug.Print p.Name; p.Age; p.Paid\nGet #1, 1, p\nDebug.Print p.Name; p.Age\nGet #1, 9, p\nDebug.Print EOF(1)";
    assert_eq!(with_files(&mut disk, kind, read).unwrap(), "Lee    41  1.25 \nKim    30 \nTrue\n");
    // Texts and Variants tell their length; a record that is too long is an error.
    assert_eq!(with_files(&mut disk, "", "Dim s As String, v\nOpen \"v.dat\" For Random As #1 Len = 20\ns = \"abc\": Put #1, 1, s\nv = 2.5: Put #1, 2, v\nv = \"xy\": Put #1, 3, v\ns = \"\": v = Empty\nGet #1, 1, s\nGet #1, 2, v: Debug.Print s; v;\nGet #1, 3, v: Debug.Print v").unwrap(), "abc 2.5 xy\n");
    assert_eq!(with_files(&mut disk, "", "Dim s As String\nOpen \"w.dat\" For Random As #1 Len = 4\ns = \"abcdef\"\nPut #1, 1, s"), Err((59, 6)));
}

#[test]
fn words_of_the_language_still_name_procedures() {
    let code = "Sub Main()\nPut 5\nGet 6\nDebug.Print Seek2(3)\nEnd Sub\nSub Put(n)\nDebug.Print n;\nEnd Sub\nSub Get(n)\nDebug.Print n;\nEnd Sub\nFunction Seek2(n)\nSeek2 = n\nEnd Function";
    assert_eq!(run(code, &mut |q| panic!("{q}")).unwrap().0, " 5  6  3 \n");
}
