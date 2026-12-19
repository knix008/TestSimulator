//! Whole macros, as guides and forums write them, run from their source.

use serde_json::{json, Value as Json};
use std::rc::Rc;
use vba::lang::compiler::{compile, Source};
use vba::project::ModuleKind;
use vba::run::vm::{Failure, Machine, NoHost, Status};

fn machine(modules: &[(&str, ModuleKind, &str)]) -> Machine {
    vba::run::set_lang("en");
    vba::run::set_clock(vba::run::dates::serial(2026, 12, 19) + 0.5);
    let sources: Vec<Source> = modules.iter().map(|(n, k, s)| Source { name: n.to_string(), kind: *k, source: s.to_string() }).collect();
    Machine::new(Rc::new(compile(&sources, 1252, &NoHost)))
}

fn go(m: &mut Machine, name: &str, answers: &[Json]) -> Result<(String, Vec<Json>), Failure> {
    let mut host = NoHost;
    let mut asked = Vec::new();
    let mut answers = answers.iter();
    m.start(&mut host, name, Vec::new())?;
    for _ in 0..100_000 {
        match m.run(&mut host, 10_000) {
            Status::Done(_) => return Ok((std::mem::take(&mut m.output), asked)),
            Status::More => {}
            Status::Ask(q) => {
                asked.push(q);
                m.answer(&mut host, answers.next().cloned().unwrap_or(Json::Null));
            }
            Status::Paused { .. } => {}
            Status::Failed(f) => return Err(f),
        }
    }
    panic!("the macro does not end");
}

/// Runs the body of one Sub and gives what it printed.
fn sub(body: &str) -> String {
    module(&format!("Sub Main()\n{body}\nEnd Sub"))
}
fn module(source: &str) -> String {
    let mut m = machine(&[("Module1", ModuleKind::Module, source)]);
    match go(&mut m, "Main", &[]) {
        Ok((out, _)) => out,
        Err(f) => panic!("{f:?}\n{source}"),
    }
}
fn fails(source: &str) -> Failure {
    let mut m = machine(&[("Module1", ModuleKind::Module, source)]);
    go(&mut m, "Main", &[]).expect_err("an error was expected")
}

#[test]
fn loops_and_branches() {
    assert_eq!(sub("Dim i As Long, s\nFor i = 1 To 10 Step 3\ns = s & i & \",\"\nNext i\nDebug.Print s"), "1,4,7,10,\n");
    assert_eq!(sub("For i = 3 To 1 Step -1: Debug.Print i;: Next\nDebug.Print"), " 3  2  1 \n");
    assert_eq!(sub("Dim i\ni = 0\nDo While i < 5\ni = i + 1\nIf i = 3 Then Exit Do\nLoop\nDebug.Print i"), " 3 \n");
    assert_eq!(sub("i = 10\nDo\ni = i - 1\nLoop Until i <= 7\nDebug.Print i\nWhile i > 0\ni = i - 3\nWend\nDebug.Print i"), " 7 \n-2 \n");
    assert_eq!(sub("For Each v In Array(\"a\", \"b\", 3)\nSelect Case v\nCase \"a\", \"z\": Debug.Print \"first\"\nCase \"3\" To \"5\": Debug.Print \"num\"\nCase Else: Debug.Print \"other\"\nEnd Select\nNext"), "first\nother\nnum\n");
    assert_eq!(sub("For i = 1 To 2\nFor j = 1 To 2\nDebug.Print i * j;\nNext j, i"), " 1  2  2  4 ");
    assert_eq!(sub("x = 5\nIf x > 10 Then\nDebug.Print \"big\"\nElseIf x > 3 Then\nDebug.Print \"mid\"\nElse\nDebug.Print \"small\"\nEnd If"), "mid\n");
    assert_eq!(sub("i = 1\nagain:\nIf i < 4 Then i = i + 1: GoTo again\nDebug.Print i\nGoSub part\nDebug.Print \"back\"\nExit Sub\npart:\nDebug.Print \"part\"\nReturn"), " 4 \npart\nback\n");
    assert_eq!(sub("On 2 GoTo a, b\na: Debug.Print \"a\"\nb: Debug.Print \"b\""), "b\n");
}

#[test]
fn procedures() {
    let code = "
Sub Main()
    Dim a As Long, b As Long
    a = 1: b = 2
    Swap a, b
    Debug.Print a; b
    Swap (a), b
    Debug.Print a; b
    Debug.Print Fact(10), Fib(15)
    Debug.Print Area(Height:=3, Width:=2)
    Debug.Print Opt(1); Opt(1, 5)
    Debug.Print Total(1, 2, 3.5); Total()
    Debug.Print IsGiven(); IsGiven(1)
    Call Count: Count: Count
    Dim arr(2) As Long
    Fill arr
    Debug.Print arr(0); arr(1); arr(2)
    Bump arr(1)
    Debug.Print arr(1)
End Sub
Sub Swap(x As Long, ByRef y As Long)
    Dim t As Long
    t = x: x = y: y = t
End Sub
Function Fact(n)
    If n <= 1 Then Fact = 1 Else Fact = n * Fact(n - 1)
End Function
Function Fib(ByVal n As Integer) As Long
    If n < 2 Then
        Fib = n
        Exit Function
    End If
    Fib = Fib(n - 1) + Fib(n - 2)
End Function
Function Area(Width As Double, Height As Double) As Double
    Area = Width * Height
End Function
Function Opt(a, Optional b As Long = 10)
    Opt = a + b
End Function
Function Total(ParamArray items()) As Double
    Dim v
    For Each v In items
        Total = Total + v
    Next
End Function
Function IsGiven(Optional x) As Boolean
    IsGiven = Not IsMissing(x)
End Function
Sub Count()
    Static n As Integer
    n = n + 1
    Debug.Print n;
End Sub
Sub Fill(a() As Long)
    Dim i As Integer
    For i = LBound(a) To UBound(a)
        a(i) = i * i
    Next
End Sub
Sub Bump(ByRef n As Long)
    n = n + 100
End Sub";
    assert_eq!(module(code), " 2  1 \n 2  2 \n 3628800       610 \n 6 \n 11  6 \n 6.5  0 \nFalseTrue\n 1  2  3  0  1  4 \n 101 \n");
}

#[test]
fn arrays_and_types() {
    let code = "
Option Base 1
Type Person
    Name As String
    Age As Integer
    Marks(3) As Double
End Type
Enum Level
    Low = 1
    Mid
    High = 10
End Enum
Const Title = \"List\" & \" of \" & \"people\"
Sub Main()
    Dim people() As Person, i As Long
    ReDim people(2)
    people(1).Name = \"Kim\": people(1).Age = 30
    people(2) = people(1)
    people(2).Name = \"Lee\"
    people(2).Marks(3) = 4.5
    For i = 1 To UBound(people)
        With people(i)
            .Age = .Age + i
            Debug.Print .Name; .Age; .Marks(3)
        End With
    Next
    Debug.Print Title; Level.Mid; High
    Dim a() As Variant
    a = Array(1, \"two\", 3)
    ReDim Preserve a(1 To 5)
    a(5) = \"end\"
    Debug.Print Join(a, \"|\"); LBound(a); UBound(a)
    Dim g(1 To 2, 0 To 2) As Integer
    g(2, 1) = 7
    Debug.Print g(2, 1); UBound(g, 2)
    Erase g
    Debug.Print g(2, 1)
    Dim b: b = a: b(1) = 99
    Debug.Print a(1); b(1)
End Sub";
    assert_eq!(module(code), "Kim 31  0 \nLee 32  4.5 \nList of people 2  10 \n1|two|3||end 1  5 \n 7  2 \n 0 \n 1  99 \n");
}

#[test]
fn errors() {
    let f = fails("Sub Main()\n  Dim x As Integer\n  x = 5\n  x = x / 0\nEnd Sub");
    assert_eq!((f.number, f.line, f.proc.as_str()), (11, 4, "Main"));
    assert_eq!(fails("Sub Main()\nDim a(3)\na(4) = 1\nEnd Sub").number, 9);
    assert_eq!(fails("Sub Main()\nx = 200 * 200\nEnd Sub").number, 6);
    assert_eq!(fails("Sub Main()\nx = \"a\" * 2\nEnd Sub").number, 13);
    assert_eq!(fails("Sub Main()\nDim c As Collection\nc.Add 1\nEnd Sub").number, 91);
    assert_eq!(fails("Sub Main()\nMain\nEnd Sub").number, 28);
    let f = fails("Option Explicit\nSub Main()\n\ny = 1\nEnd Sub");
    assert!(f.compile && f.line == 4 && f.message.contains("y is not defined"), "{f:?}");
    let f = fails("Sub Main()\nx = Shell(\"calc\", 1)\nEnd Sub");
    assert_eq!((f.number, f.line), (70, 2));
    assert_eq!(fails("Sub Main()\nSet f = CreateObject(\"WScript.Shell\")\nEnd Sub").number, 429);
    assert_eq!(fails("Private Declare PtrSafe Sub ExitProcess Lib \"kernel32\" (ByVal n As Long)\nSub Main()\nExitProcess 10\nEnd Sub").number, 453);
    assert_eq!(fails("Sub Main()\nKill \"C:\\x.txt\"\nEnd Sub").number, 70);
    let code = "
Sub Main()
    On Error GoTo Oops
    Debug.Print Divide(1, 0)
    Debug.Print \"after\"
    Err.Raise vbObjectError + 513, \"Me\", \"Mine\"
Done:
    Debug.Print \"done\"; Err.Number
    Exit Sub
Oops:
    Debug.Print Err.Number; Err.Description
    If Err.Number = 11 Then Resume Next
    Resume Done
End Sub
Function Divide(a, b)
    Divide = a / b
End Function";
    assert_eq!(module(code), " 11 Division by zero\nafter\n-2147220991 Mine\ndone 0 \n");
    assert_eq!(sub("On Error Resume Next\nx = 1 / 0\nDebug.Print Err.Number\nErr.Clear\nDebug.Print Err.Number\nOn Error GoTo 0"), " 11 \n 0 \n");
    // The famous quirk: a failing condition goes into the block.
    assert_eq!(sub("On Error Resume Next\nIf 1 / 0 > 1 Then\nDebug.Print \"in\"\nElse\nDebug.Print \"else\"\nEnd If\nDebug.Print \"out\""), "in\nout\n");
    assert_eq!(sub("10 On Error GoTo e\n20 x = 1 / 0\nExit Sub\ne: Debug.Print Erl"), " 20 \n");
}

#[test]
fn classes() {
    let account = "Attribute VB_Name = \"Account\"
Option Explicit
Public Event Changed(ByVal NewBalance As Currency)
Private mBalance As Currency
Public Owner As String
Private Sub Class_Initialize()
    Owner = \"nobody\"
    Debug.Print \"made\"
End Sub
Private Sub Class_Terminate()
    Debug.Print \"gone \" & Owner
End Sub
Public Property Get Balance() As Currency
Attribute Balance.VB_UserMemId = 0
    Balance = mBalance
End Property
Public Property Let Balance(ByVal v As Currency)
    If v < 0 Then Err.Raise 5, , \"negative\"
    mBalance = v
    RaiseEvent Changed(v)
End Property
Public Sub Deposit(ByVal amount As Currency)
    Me.Balance = mBalance + amount
End Sub
Public Function Twin() As Account
    Set Twin = New Account
    Twin.Owner = Owner & \"2\"
End Function";
    let watcher = "Private WithEvents acc As Account
Public Sub Watch(a As Account)
    Set acc = a
End Sub
Private Sub acc_Changed(ByVal NewBalance As Currency)
    Debug.Print \"now\"; NewBalance
End Sub";
    let shape = "Public Function Area() As Double\nEnd Function";
    let circle = "Implements Shape\nPublic R As Double\nPrivate Function Shape_Area() As Double\nShape_Area = 3 * R * R\nEnd Function";
    let list = "Private items As New Collection
Public Sub Add(x): items.Add x: End Sub
Public Property Get Item(i): Item = items(i): End Property
Public Property Get NewEnum() As IUnknown
Attribute NewEnum.VB_UserMemId = -4
Set NewEnum = items.[_NewEnum]
End Property";
    let main = "Sub Main()
    Dim a As New Account, w As Watcher, b As Account
    a.Owner = \"Kim\"
    Set w = New Watcher
    w.Watch a
    a.Deposit 10.5
    a.Balance = a.Balance * 2
    Debug.Print a; a + 1; TypeName(a)
    Set b = a.Twin
    Debug.Print b.Owner; b Is a; a Is a
    Set b = Nothing
    On Error Resume Next
    a.Balance = -1
    Debug.Print Err.Description
    On Error GoTo 0
    Dim s As Shape, c As New Circle
    c.R = 2
    Set s = c
    Debug.Print s.Area; TypeOf s Is Circle; TypeOf c Is Shape
    Dim l As New List, v
    l.Add 5: l.Add \"six\"
    For Each v In l: Debug.Print v;: Next
    Debug.Print l.Item(2)
End Sub";
    let mut m = machine(&[("Account", ModuleKind::Class, account), ("Watcher", ModuleKind::Class, watcher), ("Shape", ModuleKind::Class, shape), ("Circle", ModuleKind::Class, circle), ("List", ModuleKind::Class, list), ("Module1", ModuleKind::Module, main)]);
    assert!(m.program.errors.is_empty(), "{:?}", m.program.errors);
    let (out, _) = go(&mut m, "Main", &[]).unwrap();
    assert_eq!(out, "made\nnow 10.5 \nnow 21 \n 21  22 Account\nmade\nKim2FalseTrue\ngone Kim2\nnegative\n 12 TrueTrue\n 5 six\ngone Kim\n".replace(" 5 sixg", " 5 six\ng").replace(" 5 six\n", " 5 sixsix\n"));
}

#[test]
fn built_in_objects() {
    let code = "
Sub Main()
    Dim d As Object, k
    Set d = CreateObject(\"Scripting.Dictionary\")
    d.CompareMode = vbTextCompare
    For Each k In Split(\"red green Red blue red\")
        If d.Exists(k) Then d(k) = d(k) + 1 Else d.Add k, 1
    Next
    For Each k In d.Keys
        Debug.Print k & \"=\" & d(k);
    Next
    Debug.Print d.Count; d.Items()(0)
    Dim c As New Collection
    c.Add 10, \"ten\": c.Add 20, \"twenty\": c.Add 15, , \"twenty\"
    Debug.Print c(2); c(\"ten\"); c.Count
    c.Remove \"ten\"
    Debug.Print c(1)
    Dim re As Object, m
    Set re = CreateObject(\"VBScript.RegExp\")
    re.Pattern = \"(\\w+)@(\\w+)\": re.Global = True
    For Each m In re.Execute(\"a@b, cc@dd\")
        Debug.Print m.Value; m.SubMatches(1); m.FirstIndex
    Next
    Debug.Print re.Replace(\"a@b\", \"$2 at $1\")
    c.Add 1, \"twenty\"
End Sub";
    let mut m = machine(&[("M", ModuleKind::Module, code)]);
    let f = go(&mut m, "Main", &[]).unwrap_err();
    assert_eq!(f.number, 457);
    assert_eq!(m.output, "red=3green=1blue=1 3  3 \n 15  10  3 \n 15 \na@bb 0 \ncc@dddd 5 \nb at a\n");
}

#[test]
fn asking_and_files() {
    let code = "
Sub Main()
    Dim n As String, f As Integer, line As String, total As Double, name As String, v As Double
    n = InputBox(\"Who?\", \"Ask\", \"me\")
    If MsgBox(\"Hello \" & n, vbYesNo + vbQuestion, \"Title\") = vbYes Then Debug.Print \"yes \" & n
    f = FreeFile
    Open \"C:\\data\\in.csv\" For Input As #f
    Do Until EOF(f)
        Input #f, name, v
        total = total + v
    Loop
    Close #f
    Open \"out.txt\" For Output As #1
    Print #1, \"Total\"; total
    Write #1, \"a\", 1.5, True
    Close #1
End Sub";
    let mut m = machine(&[("M", ModuleKind::Module, code)]);
    let (out, asked) = go(&mut m, "Main", &[json!("Kim"), json!(6), json!({ "text": "\"x\",1.5\r\ny,2\r\n" })]).unwrap();
    assert_eq!(out, "yes Kim\n");
    assert_eq!(asked[0]["default"], "me");
    assert_eq!((asked[1]["buttons"].as_i64(), asked[1]["title"].as_str()), (Some(36), Some("Title")));
    assert_eq!(asked[2]["kind"], "open");
    assert_eq!(asked[3]["text"], "Total 3.5 \r\n\"a\",1.5,#TRUE#\r\n");
    // A cancelled file dialog is "File not found".
    let mut m = machine(&[("M", ModuleKind::Module, "Sub Main()\nOpen \"x\" For Input As #1\nEnd Sub")]);
    assert_eq!(go(&mut m, "Main", &[Json::Null]).unwrap_err().number, 53);
}

#[test]
fn state_stays_between_runs() {
    let mut m = machine(&[("M", ModuleKind::Module, "Public n As Long\nSub Main()\nn = n + 1\nDebug.Print n\nEnd Sub\nSub Over()\nEnd\nEnd Sub")]);
    assert_eq!(go(&mut m, "Main", &[]).unwrap().0, " 1 \n");
    assert_eq!(go(&mut m, "M.Main", &[]).unwrap().0, " 2 \n");
    go(&mut m, "Over", &[]).unwrap();
    assert_eq!(go(&mut m, "Main", &[]).unwrap().0, " 1 \n");
}

#[test]
fn endless_loops_give_control_back() {
    let mut m = machine(&[("M", ModuleKind::Module, "Sub Main()\nDo\nLoop\nEnd Sub")]);
    m.start(&mut NoHost, "Main", Vec::new()).unwrap();
    for _ in 0..5 {
        assert!(matches!(m.run(&mut NoHost, 1000), Status::More));
    }
    m.stop();
    assert!(!m.is_running());
    m.max_steps = 100;
    m.start(&mut NoHost, "Main", Vec::new()).unwrap();
    assert!(matches!(m.run(&mut NoHost, 100_000), Status::Failed(f) if f.number == 18));
}

#[test]
fn stepping() {
    let mut m = machine(&[("M", ModuleKind::Module, "Sub Main()\nx = 1\nx = x + 1\nEnd Sub")]);
    m.step_mode = true;
    m.start(&mut NoHost, "Main", Vec::new()).unwrap();
    let mut lines = Vec::new();
    while let Status::Paused { line, .. } = m.run(&mut NoHost, 1000) {
        lines.push(line);
        if line == 3 {
            assert_eq!(m.locals(), [("x".to_string(), "Integer".to_string(), "1".to_string())]);
        }
    }
    assert_eq!(lines, [2, 3, 4]);
}

#[test]
fn more_language() {
    assert_eq!(sub("Dim s As String\ns = \"abcdef\"\nMid(s, 2, 3) = \"XYZ\"\nDebug.Print s\nDim t As String * 5\nt = \"ab\"\nDebug.Print t & \"|\"\nRSet t = \"z\"\nDebug.Print t"), "aXYZef\nab   |\n    z\n");
    assert_eq!(sub("Debug.Print 1 = 1 And Not 2 > 3, 7 \\ 2, 7 Mod 4, 2 ^ 10, -2 ^ 2"), "True           3             3             1024         -4 \n");
    assert_eq!(sub("Debug.Print TypeName(1), TypeName(1.5), TypeName(100000), TypeName(\"\"), TypeName(Now), TypeName(1@)"), "Integer       Double        Long          String        Date          Currency\n");
    assert_eq!(sub("a$ = \"x\": b% = 3.7\nDebug.Print a$; b%"), "x 4 \n");
    assert_eq!(sub("Debug.Print Format(#3/9/2026#, \"yyyy-mm-dd\"); IIf(True, \" a\", \" b\"); Choose(2, \"x\", \"y\")"), "2026-03-09 ay\n");
    assert_eq!(sub("Dim v\nDebug.Print IsEmpty(v); IsNull(Null); IsNumeric(\"12\"); VarType(v)\nv = Null\nIf v = 1 Then Debug.Print 1 Else Debug.Print \"no\""), "TrueTrueTrue 0 \nno\n");
    assert_eq!(sub("Dim x As Byte\nx = 250\nOn Error Resume Next\nx = x + 10\nDebug.Print x; Err.Number"), " 250  6 \n");
    assert_eq!(sub("Debug.Print Len(\"한글\"); Len(5); UCase(\"abc\") & LCase(\"DEF\") & Trim(\"  x \")"), " 2  2 ABCdefx\n");
    assert_eq!(sub("Dim a(1 To 3) As Variant\na(1) = Array(1, 2)\nDebug.Print a(1)(1); VBA.Left(\"abc\", 1); VBA.Strings.UCase(\"x\"); Tab(20); \"t\"; Spc(2); \"u\""), " 2 aX              t  u\n");
    // Colons, continuation, line numbers, Rem.
    assert_eq!(sub("Rem note\n100 x = 1: y = _\n 2\nIf x = 1 Then If y = 2 Then Debug.Print \"both\" Else Debug.Print \"one\""), "both\n");
    assert_eq!(module("Option Compare Text\nSub Main()\nDebug.Print \"ABC\" = \"abc\"; InStr(\"HELLO\", \"l\"); \"Foo\" Like \"f*\"\nEnd Sub"), "True 3 True\n");
    assert_eq!(module("Property Get P()\nP = q\nEnd Property\nProperty Let P(v)\nq = v * 2\nEnd Property\nPublic q\nSub Main()\nP = 4\nDebug.Print P\nCallIt \"Main2\"\nEnd Sub\nSub CallIt(s)\nDebug.Print s\nEnd Sub"), " 8 \nMain2\n");
}

#[test]
fn bubble_sort_and_primes() {
    let code = "
Sub Main()
    Dim a, i As Integer, j As Integer, t
    a = Array(5, 3, 9, 1, 7)
    For i = LBound(a) To UBound(a) - 1
        For j = i + 1 To UBound(a)
            If a(i) > a(j) Then
                t = a(i): a(i) = a(j): a(j) = t
            End If
        Next j
    Next i
    Debug.Print Join(a, \" \")
    Dim n As Long, k As Long, s As String
    For n = 2 To 30
        For k = 2 To Int(Sqr(n))
            If n Mod k = 0 Then GoTo NextN
        Next k
        s = s & n & \" \"
NextN:
    Next n
    Debug.Print s
End Sub";
    assert_eq!(module(code), "1 3 5 7 9\n2 3 5 7 11 13 17 19 23 29 \n");
}

#[test]
fn types_by_first_letter() {
    let src = "DefInt A-C, X\nDefStr S\nDim a1, s1, v1\nFunction cut(b)\ncut = b / 2\nEnd Function\nSub Main()\nDim c, w\nc = 2.6: x = 7.4: s9 = 12\nw = 2.6\nDebug.Print TypeName(a1); TypeName(s1); TypeName(v1); c; x; TypeName(s9); w; cut(5)\nEnd Sub";
    assert_eq!(module(src), "IntegerStringEmpty 3  7 String 2.6  2 \n");
}

#[test]
fn pictures_by_name_are_refused() {
    assert_eq!(sub("Debug.Print LoadPicture(\"\") Is Nothing"), "True\n");
    assert_eq!(fails("Sub Main()\nSet p = LoadPicture(\"C:\\a.bmp\")\nEnd Sub").number, 70);
}

#[test]
fn a_member_of_with_as_the_argument() {
    let src = "Type P\nx As Long\nEnd Type\nSub Twice(ByRef n As Long)\nn = n * 2\nEnd Sub\nSub Main()\nDim v As P, c As New Collection\nv.x = 4\nWith v\nTwice .x\nIf .x = 8 Then Twice .x\nDebug.Print .x\nEnd With\nc _\n  .Add 5\nDebug.Print c(1)\nEnd Sub";
    assert_eq!(module(src), " 16 \n 5 \n");
}

#[test]
fn an_item_set_in_a_new_dictionary() {
    let src = "Function Make(o As Object) As Scripting.Dictionary\nDim t As New Scripting.Dictionary\nSet t(\"o\") = o\nt(\"n\") = 3\nSet Make = t\nEnd Function\nSub Main()\nDim c As New Collection\nc.Add 1\nDebug.Print Make(c)(\"o\").Count; Make(c)(\"n\")\nEnd Sub";
    assert_eq!(module(src), " 1  3 \n");
}

#[test]
fn asking_what_an_object_is() {
    assert_eq!(sub("Dim c As New Collection, d As New Dictionary, n As Object\nDebug.Print IsArray(c); IsNumeric(c); IsEmpty(d); IsNull(d); IsDate(d); IsError(c); IsEmpty(n); IsObject(n); IsArray(Array(1))"), "FalseFalseFalseFalseFalseFalseFalseTrueTrue\n");
}

#[test]
fn library_stand_ins() {
    let code = r#"
Option Explicit
Private Declare PtrSafe Sub Sleep Lib "kernel32" (ByVal ms As Long)
Private Declare PtrSafe Function Ticks Lib "kernel32.dll" Alias "GetTickCount" () As Long
Private Declare PtrSafe Function UserOf Lib "advapi32.dll" Alias "GetUserNameA" (ByVal s As String, n As Long) As Long
Private Declare PtrSafe Function QueryPerformanceCounter Lib "kernel32" (c As Currency) As Long
Private Declare PtrSafe Function SetTimer Lib "user32" (ByVal h As LongPtr, ByVal id As LongPtr, ByVal ms As Long, ByVal f As LongPtr) As LongPtr
Private Declare PtrSafe Function KillTimer Lib "user32" (ByVal h As LongPtr, ByVal id As LongPtr) As Long
Sub Main()
    Dim s As String, n As Long, c As Currency, id As LongPtr
    Sleep 20
    Debug.Print Ticks() > 0
    s = Space$(50): n = 50
    If UserOf(s, n) Then Debug.Print Left$(s, n - 1); n
    QueryPerformanceCounter c
    Debug.Print c > 0
    id = SetTimer(0, 0, 500, AddressOf Tick)
    KillTimer 0, id
    Debug.Print Environ("UserName")
End Sub
Sub Tick()
End Sub"#;
    let mut m = machine(&[("Module1", ModuleKind::Module, code)]);
    m.user = "Kim".into();
    let (out, asked) = go(&mut m, "Main", &[]).unwrap();
    assert_eq!(out, "True\nKim 4 \nTrue\nKim\n");
    assert_eq!(asked, [json!({ "kind": "wait", "ms": 20 })]);
    assert_eq!(m.wishes[0]["macro"], "module1.tick");
    assert_eq!(m.wishes[0]["ms"], 500);
    assert_eq!(m.wishes[1], json!({ "kind": "timer", "id": m.wishes[0]["id"] }));
    let free = "Declare Function MessageBoxA Lib \"user32\" (ByVal h As Long, ByVal t As String) As Long\nSub Main()\nMessageBoxA 0, \"x\"\nEnd Sub";
    assert_eq!(fails(free).number, 453);
}

#[test]
fn files_through_the_page() {
    let code = r#"
Sub Main()
    Dim f, fso, t, x
    f = Dir("C:\work\*.csv")
    Do While f <> ""
        Debug.Print f;
        f = Dir
    Loop
    Debug.Print FileLen("C:\work\a.csv")
    MkDir "C:\work\new"
    FileCopy "C:\work\a.csv", "C:\work\new\a.csv"
    Set fso = CreateObject("Scripting.FileSystemObject")
    Debug.Print fso.FileExists("C:\work\a.csv"); fso.GetBaseName("C:\work\a.b.csv"); fso.GetParentFolderName("C:\work\a"); fso.BuildPath("C:\work", "x")
    For Each x In fso.GetFolder("C:\work").Files
        Debug.Print x.Name; x.Size
    Next
    Set t = fso.OpenTextFile("C:\work\a.csv", 1)
    Do Until t.AtEndOfStream
        Debug.Print t.ReadLine; "|";
    Loop
    t.Close
    Set t = fso.CreateTextFile("C:\work\out.txt", True)
    t.WriteLine "one"
    t.Write "two"
    t.Close
End Sub"#;
    let mut m = machine(&[("Module1", ModuleKind::Module, code)]);
    let a = json!({ "path": "C:\\work\\a.csv", "size": 12, "date": 46000.5 });
    let folder = json!({ "path": "C:\\work", "folder": true });
    let (out, asked) = go(&mut m, "Main", &[json!({ "names": ["a.csv", "b.csv"] }), a.clone(), json!(true), json!(true), a.clone(), folder, json!({ "items": [a, { "path": "C:\\work\\new", "folder": true }] }), json!({ "text": "1,2\r\n3" }), json!(true)]).unwrap();
    assert_eq!(out, "a.csvb.csv 12 \nTruea.bC:\\workC:\\work\\x\na.csv 12 \n1,2|3|");
    assert_eq!(asked.last().unwrap(), &json!({ "kind": "save", "path": "C:\\work\\out.txt", "text": "one\r\ntwo" }));
    for refused in ["Kill \"a\"", "RmDir \"a\"", "Name \"a\" As \"b\"", "CreateObject(\"Scripting.FileSystemObject\").DeleteFile \"a\"", "x = Environ(\"PATH\")", "Shell \"calc\""] {
        assert!(fails(&format!("Sub Main()\n{refused}\nEnd Sub")).number > 0, "{refused}");
    }
}
