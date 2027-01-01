//! The language's own functions and constants.

use super::dates::{self, parts};
use super::error::{RtError, Run};
use super::ops::compare_text;
use super::value::{double_text, parse_number, Array, Ty, Value};
use super::{code_page, finance, format, korean, lang};
use crate::project::{decode, encode};
use std::cell::Cell;
use std::rc::Rc;

thread_local! {
    /// The running module has Option Compare Text.
    static TEXT: Cell<bool> = const { Cell::new(false) };
    static SEED: Cell<u32> = const { Cell::new(0x50000) };
}

pub fn set_text_compare(on: bool) {
    TEXT.with(|t| t.set(on));
}
/// Puts the random numbers back to their start.
pub fn reset_random() {
    SEED.with(|s| s.set(0x50000));
}

type F = fn(&[Value]) -> Run<Value>;

pub struct Func {
    pub name: &'static str,
    /// Parameter names, for named arguments; `*` at the end: any number more.
    pub params: &'static str,
    pub min: usize,
    /// Takes objects as they are, not their default values.
    pub objects: bool,
    pub call: F,
}

/// Functions the interpreter does itself.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Special {
    MsgBox,
    InputBox,
    DoEvents,
    CreateObject,
    CallByName,
    FreeFile,
    Eof,
    Lof,
    Input,
    /// `Error(n)`: the message of an error number.
    ErrorText,
    Array,
    /// The line number of the last error.
    Erl,
    Load,
    Unload,
    Dir,
    FileLen,
    FileDate,
    GetAttr,
    CurDir,
    MkDir,
    FileCopy,
    Environ,
    /// Functions and statements of files and the computer that vm/reach.rs does, by name.
    Reach(&'static str),
    GetObject,
}

pub fn special(name: &str) -> Option<(Special, &'static str, usize)> {
    Some(match name {
        "msgbox" => (Special::MsgBox, "prompt,buttons,title,helpfile,context", 1),
        "inputbox" => (Special::InputBox, "prompt,title,default,xpos,ypos,helpfile,context", 1),
        "doevents" => (Special::DoEvents, "", 0),
        "createobject" => (Special::CreateObject, "class,servername", 1),
        "callbyname" => (Special::CallByName, "object,procname,calltype,*", 3),
        "freefile" => (Special::FreeFile, "rangenumber", 0),
        "eof" => (Special::Eof, "filenumber", 1),
        "lof" => (Special::Lof, "filenumber", 1),
        "input" => (Special::Input, "number,filenumber", 2),
        "error" => (Special::ErrorText, "errornumber", 0),
        "array" => (Special::Array, "*", 0),
        "erl" => (Special::Erl, "", 0),
        "load" => (Special::Load, "object", 1),
        "unload" => (Special::Unload, "object", 1),
        "dir" => (Special::Dir, "pathname,attributes", 0),
        "filelen" => (Special::FileLen, "pathname", 1),
        "filedatetime" => (Special::FileDate, "pathname", 1),
        "getattr" => (Special::GetAttr, "pathname", 1),
        "curdir" => (Special::CurDir, "drive", 0),
        "mkdir" => (Special::MkDir, "path", 1),
        "filecopy" => (Special::FileCopy, "source,destination", 2),
        "environ" => (Special::Environ, "expression", 1),
        "shell" => (Special::Reach("shell"), "pathname,windowstyle", 1),
        "kill" => (Special::Reach("kill"), "pathname", 1),
        "rmdir" => (Special::Reach("rmdir"), "path", 1),
        "\u{1}name" => (Special::Reach("name"), "from,to", 2),
        "chdir" => (Special::Reach("chdir"), "path", 1),
        "chdrive" => (Special::Reach("chdrive"), "drive", 1),
        "setattr" => (Special::Reach("setattr"), "pathname,attributes", 2),
        "sendkeys" => (Special::Reach("sendkeys"), "string,wait", 1),
        "appactivate" => (Special::Reach("appactivate"), "title,wait", 1),
        "savesetting" => (Special::Reach("savesetting"), "appname,section,key,setting", 4),
        "deletesetting" => (Special::Reach("deletesetting"), "appname,section,key", 1),
        "getsetting" => (Special::Reach("getsetting"), "appname,section,key,default", 3),
        "getallsettings" => (Special::Reach("getallsettings"), "appname,section", 2),
        "command" => (Special::Reach("command"), "", 0),
        "seek" => (Special::Reach("seek"), "filenumber", 1),
        "loc" => (Special::Reach("loc"), "filenumber", 1),
        "\u{1}seek" => (Special::Reach("seekto"), "filenumber,position", 2),
        "\u{1}lock" => (Special::Reach("lock"), "filenumber", 1),
        "getobject" => (Special::GetObject, "pathname,class", 0),
        _ => return None,
    })
}

/// Functions that reach outside the document: refused when they run.
pub fn forbidden(name: &str) -> bool {
    matches!(name, "varptr" | "strptr" | "objptr" | "macscript")
}

macro_rules! table {
    ($($name:literal $params:literal $min:literal $objects:literal $f:expr;)*) => {
        pub static FUNCS: &[Func] = &[$(Func { name: $name, params: $params, min: $min, objects: $objects, call: $f }),*];
    };
}

table! {
    "len" "expression" 1 false len;
    "\u{1}lentext" "expression" 1 false |a| len_text(&a[0]);
    "lenb" "expression" 1 false lenb;
    "left" "string,length" 2 false |a| null_or(a, |t| Ok(t.chars().take(size(&a[1])?).collect()));
    "right" "string,length" 2 false |a| null_or(a, |t| { let n = size(&a[1])?; let c = t.chars().count(); Ok(t.chars().skip(c.saturating_sub(n)).collect()) });
    "mid" "string,start,length" 2 false mid;
    "leftb" "string,length" 2 false |a| bytes_part(a, 0, size(&a[1])?);
    "rightb" "string,length" 2 false |a| { let b = bytes_of(&a[0])?; let n = size(&a[1])?.min(b.len()); Ok(byte_array(b[b.len() - n..].to_vec())) };
    "midb" "string,start,length" 2 false |a| bytes_part(a, start(&a[1])?, opt_i(a, 2, i32::MAX as i64)?.max(0) as usize);
    "ascb" "string" 1 false |a| bytes_of(&a[0])?.first().map(|b| Value::Int(*b as i16)).ok_or_else(|| RtError::new(5));
    "chrb" "charcode" 1 false |a| Ok(byte_array(vec![a[0].to_whole(0, 255)? as u8]));
    "instr" "start,string1,string2,compare" 2 false instr;
    "instrb" "start,string1,string2,compare" 2 false instr;
    "instrrev" "stringcheck,stringmatch,start,compare" 2 false instr_rev;
    "lcase" "string" 1 false |a| null_or(a, |t| Ok(t.to_lowercase()));
    "ucase" "string" 1 false |a| null_or(a, |t| Ok(t.to_uppercase()));
    "trim" "string" 1 false |a| null_or(a, |t| Ok(t.trim_matches(' ').into()));
    "ltrim" "string" 1 false |a| null_or(a, |t| Ok(t.trim_start_matches(' ').into()));
    "rtrim" "string" 1 false |a| null_or(a, |t| Ok(t.trim_end_matches(' ').into()));
    "space" "number" 1 false |a| repeat(" ", &a[0]);
    "string" "number,character" 2 false string;
    "strreverse" "expression" 1 false |a| Ok(Value::str(&a[0].to_text()?.chars().rev().collect::<String>()));
    "strcomp" "string1,string2,compare" 2 false strcomp;
    "strconv" "string,conversion,localeid" 2 false strconv;
    "replace" "expression,find,replace,start,count,compare" 3 false replace;
    "split" "expression,delimiter,limit,compare" 1 false split;
    "join" "sourcearray,delimiter" 1 false join;
    "filter" "sourcearray,match,include,compare" 2 false filter;
    "chr" "charcode" 1 false chr;
    "chrw" "charcode" 1 false chrw;
    "asc" "string" 1 false asc;
    "ascw" "string" 1 false |a| { let t = a[0].to_text()?; t.encode_utf16().next().map(|u| Value::Int(u as i16)).ok_or_else(|| RtError::new(5)) };
    "hex" "number" 1 false |a| radix(&a[0], 16);
    "oct" "number" 1 false |a| radix(&a[0], 8);
    "str" "number" 1 false |a| { if matches!(a[0], Value::Null) { return Ok(Value::Null); } let t = match &a[0] { Value::Str(s) => double_text(parse_number(s).ok_or_else(|| RtError::new(13))?, 15), v => v.to_text()?.to_string() }; Ok(Value::str(&if t.starts_with('-') { t } else { format!(" {t}") })) };
    "val" "string" 1 false |a| Ok(Value::Double(val(&a[0].to_text()?)));
    "format" "expression,format,firstdayofweek,firstweekofyear" 1 false |a| Ok(Value::str(&format::format(&a[0], &opt_s(a, 1, "")?, &lang(), first_day(a, 2)?, first_week(a, 3)?)?));
    "formatnumber" "expression,numdigitsafterdecimal,includeleadingdigit,useparensfornegativenumbers,groupdigits" 1 false |a| format_number(a, "", "");
    "formatcurrency" "expression,numdigitsafterdecimal,includeleadingdigit,useparensfornegativenumbers,groupdigits" 1 false |a| format_number(a, if korean() { "₩" } else { "$" }, "");
    "formatpercent" "expression,numdigitsafterdecimal,includeleadingdigit,useparensfornegativenumbers,groupdigits" 1 false |a| { let mut b = a.to_vec(); b[0] = Value::Double(a[0].to_f64()? * 100.0); format_number(&b, "", "%") };
    "formatdatetime" "date,namedformat" 1 false |a| { let p = match opt_i(a, 1, 0)? { 0 => "General Date", 1 => "Long Date", 2 => "Short Date", 3 => "Long Time", 4 => "Short Time", _ => return Err(RtError::new(5)) }; Ok(Value::str(&format::format(&Value::Date(a[0].to_date()?), p, &lang(), 1, 1)?)) };
    "monthname" "month,abbreviate" 1 false |a| { let m = a[0].to_whole(1, 12).map_err(|_| RtError::new(5))?; let n = dates::MONTHS[m as usize - 1]; Ok(Value::str(&if korean() { if opt_b(a, 1, false)? { m.to_string() } else { format!("{m}월") } } else if opt_b(a, 1, false)? { n[..3].to_string() } else { n.to_string() })) };
    "weekdayname" "weekday,abbreviate,firstdayofweek" 1 false |a| { let d = a[0].to_whole(1, 7).map_err(|_| RtError::new(5))?; let i = ((d - 1 + first_day(a, 2)? - 1) % 7) as usize; let short = opt_b(a, 1, false)?; Ok(Value::str(&match (korean(), short) { (true, true) => dates::KO_DAYS[i].to_string(), (true, false) => format!("{}요일", dates::KO_DAYS[i]), (false, true) => dates::DAYS[i][..3].to_string(), _ => dates::DAYS[i].to_string() })) };

    "cbool" "expression" 1 false |a| a[0].clone().coerce(&Ty::Bool);
    "cbyte" "expression" 1 false |a| a[0].clone().coerce(&Ty::Byte);
    "cint" "expression" 1 false |a| a[0].clone().coerce(&Ty::Int);
    "clng" "expression" 1 false |a| a[0].clone().coerce(&Ty::Long);
    "clnglng" "expression" 1 false |a| a[0].clone().coerce(&Ty::LongLong);
    "clngptr" "expression" 1 false |a| a[0].clone().coerce(&Ty::LongLong);
    "csng" "expression" 1 false |a| a[0].clone().coerce(&Ty::Single);
    "cdbl" "expression" 1 false |a| a[0].clone().coerce(&Ty::Double);
    "ccur" "expression" 1 false |a| a[0].clone().coerce(&Ty::Currency);
    "cdec" "expression" 1 false |a| Ok(Value::Decimal(a[0].to_decimal()?));
    "cdate" "expression" 1 false |a| a[0].clone().coerce(&Ty::Date);
    "cvdate" "expression" 1 false |a| a[0].clone().coerce(&Ty::Date);
    "cstr" "expression" 1 false |a| a[0].clone().coerce(&Ty::Str);
    "cvar" "expression" 1 false |a| Ok(a[0].clone());
    "cverr" "expression" 1 false |a| Ok(Value::Error(a[0].to_i32()?));
    "int" "number" 1 false |a| whole_part(&a[0], f64::floor);
    "fix" "number" 1 false |a| whole_part(&a[0], f64::trunc);

    "abs" "number" 1 false |a| match &a[0] { Value::Null => Ok(Value::Null), v @ (Value::Str(_) | Value::Empty) => Ok(Value::Double(v.to_f64()?.abs())), v if v.to_f64()? < 0.0 => super::ops::unary(crate::lang::ast::UnOp::Neg, v, true), Value::Bool(_) => Ok(Value::Int(0)), v => Ok(v.clone()) };
    "sgn" "number" 1 false |a| { let x = a[0].to_f64()?; Ok(Value::Int(if x > 0.0 { 1 } else if x < 0.0 { -1 } else { 0 })) };
    "sqr" "number" 1 false |a| real(a, f64::sqrt);
    "exp" "number" 1 false |a| real(a, f64::exp);
    "log" "number" 1 false |a| real(a, |x| if x > 0.0 { x.ln() } else { f64::NAN });
    "sin" "number" 1 false |a| real(a, f64::sin);
    "cos" "number" 1 false |a| real(a, f64::cos);
    "tan" "number" 1 false |a| real(a, f64::tan);
    "atn" "number" 1 false |a| real(a, f64::atan);
    "rnd" "number" 0 false rnd;
    "randomize" "number" 0 false randomize;
    "round" "number,numdigitsafterdecimal" 1 false round;

    "now" "" 0 false |_| Ok(Value::Date(super::clock()));
    "date" "" 0 false |_| Ok(Value::Date(super::clock().floor()));
    "time" "" 0 false |_| Ok(Value::Date(super::clock().fract()));
    "timer" "" 0 false |_| Ok(Value::Single((super::clock().fract() * 86400.0) as f32));
    "dateserial" "year,month,day" 3 false |a| { let y = a[0].to_i32()? as i64; let y = if (0..30).contains(&y) { y + 2000 } else if (30..100).contains(&y) { y + 1900 } else { y }; date_value(dates::serial(y, a[1].to_i32()? as i64, a[2].to_i32()? as i64)) };
    "timeserial" "hour,minute,second" 3 false |a| Ok(Value::Date(dates::time(a[0].to_i32()? as i64, a[1].to_i32()? as i64, a[2].to_i32()? as i64)));
    "datevalue" "date" 1 false |a| Ok(Value::Date(a[0].to_date()?.trunc()));
    "timevalue" "time" 1 false |a| Ok(Value::Date(a[0].to_date()?.fract().abs()));
    "dateadd" "interval,number,date" 3 false date_add;
    "datediff" "interval,date1,date2,firstdayofweek,firstweekofyear" 3 false date_diff;
    "datepart" "interval,date,firstdayofweek,firstweekofyear" 2 false date_part;
    "year" "date" 1 false |a| part(a, |p| p.y);
    "month" "date" 1 false |a| part(a, |p| p.m);
    "day" "date" 1 false |a| part(a, |p| p.d);
    "hour" "time" 1 false |a| part(a, |p| p.h);
    "minute" "time" 1 false |a| part(a, |p| p.min);
    "second" "time" 1 false |a| part(a, |p| p.s);
    "weekday" "date,firstdayofweek" 1 false |a| { if matches!(a[0], Value::Null) { return Ok(Value::Null); } let f = first_day(a, 1)?; Ok(Value::Int(((parts(a[0].to_date()?).weekday - f).rem_euclid(7) + 1) as i16)) };

    "isnumeric" "expression" 1 false |a| Ok(Value::Bool(match &a[0] { Value::Str(s) => parse_number(s).is_some(), Value::Empty => true, v => v.is_numeric() }));
    "isdate" "expression" 1 false |a| Ok(Value::Bool(match &a[0] { Value::Date(_) => true, Value::Str(s) => dates::parse(s, dates::this_year(), &lang()).is_some(), _ => false }));
    "isempty" "expression" 1 false |a| Ok(Value::Bool(matches!(a[0], Value::Empty)));
    "isnull" "expression" 1 false |a| Ok(Value::Bool(matches!(a[0], Value::Null)));
    "iserror" "expression" 1 false |a| Ok(Value::Bool(matches!(a[0], Value::Error(_))));
    "isarray" "varname" 1 false |a| Ok(Value::Bool(matches!(a[0], Value::Array(_))));
    "isobject" "identifier" 1 true |a| Ok(Value::Bool(a[0].is_object()));
    "ismissing" "argname" 0 true |a| Ok(Value::Bool(a.first().is_none_or(|v| matches!(v, Value::Missing))));
    "typename" "varname" 1 true |a| Ok(Value::str(&a[0].type_name()));
    "vartype" "varname" 1 false |a| Ok(Value::Int(a[0].var_type() as i16));
    "objptr" "object" 1 true |a| match &a[0] { Value::Object(Some(o)) => Ok(Value::LongLong(o.address() as i64)), Value::Object(None) => Ok(Value::LongLong(0)), _ => Err(RtError::new(424)) };
    "lbound" "arrayname,dimension" 1 false |a| bound(a, false);
    "ubound" "arrayname,dimension" 1 false |a| bound(a, true);
    "choose" "index,*" 2 true |a| { let i = a[0].to_whole(i64::MIN, i64::MAX)?; Ok(if i >= 1 && (i as usize) < a.len() { a[i as usize].clone() } else { Value::Null }) };
    "switch" "*" 0 true |a| { for p in a.chunks(2) { if p.len() < 2 { return Err(RtError::new(5)); } if p[0].to_bool()? { return Ok(p[1].clone()); } } Ok(Value::Null) };
    "iif" "expression,truepart,falsepart" 3 true |a| Ok(if !matches!(a[0], Value::Null) && a[0].to_bool()? { a[1].clone() } else { a[2].clone() });
    // An empty name is the usual way to clear a picture; files may not be read by name.
    "rgb" "red,green,blue" 3 false |a| { let c = |i: usize| -> Run<i32> { let n = a[i].to_i32()?; if n < 0 { Err(RtError::new(5)) } else { Ok(n.min(255)) } }; Ok(Value::Long(c(0)? + c(1)? * 256 + c(2)? * 65536)) };
    "qbcolor" "color" 1 false |a| Ok(Value::Long([0, 0x800000, 0x8000, 0x808000, 0x80, 0x800080, 0x8080, 0xC0C0C0, 0x808080, 0xFF0000, 0xFF00, 0xFFFF00, 0xFF, 0xFF00FF, 0xFFFF, 0xFFFFFF][a[0].to_whole(0, 15).map_err(|_| RtError::new(5))? as usize]));
    "partition" "number,start,stop,interval" 4 false partition;
    "beep" "" 0 false |_| Ok(Value::Empty);

    "pmt" "rate,nper,pv,fv,due" 3 false finance::pmt;
    "fv" "rate,nper,pmt,pv,due" 3 false finance::fv;
    "pv" "rate,nper,pmt,fv,due" 3 false finance::pv;
    "ipmt" "rate,per,nper,pv,fv,due" 4 false finance::ipmt;
    "ppmt" "rate,per,nper,pv,fv,due" 4 false finance::ppmt;
    "nper" "rate,pmt,pv,fv,due" 3 false finance::nper;
    "rate" "nper,pmt,pv,fv,due,guess" 3 false finance::rate;
    "npv" "rate,valuearray" 2 false finance::npv;
    "irr" "valuearray,guess" 1 false finance::irr;
    "mirr" "valuearray,financerate,reinvestrate" 3 false finance::mirr;
    "sln" "cost,salvage,life" 3 false finance::sln;
    "syd" "cost,salvage,life,period" 4 false finance::syd;
    "ddb" "cost,salvage,life,period,factor" 4 false finance::ddb;

    "\u{1}midset" "target,start,length,value" 4 false mid_set;
    "\u{1}align" "target,left,value" 3 false align;
}

pub fn find(name: &str) -> Option<&'static Func> {
    FUNCS.iter().find(|f| f.name == name)
}

/// The language's constants (`vbCrLf`…); lower-case name.
pub fn constant(name: &str) -> Option<Value> {
    let text = |s: &str| Some(Value::str(s));
    let n: i32 = match name {
        "vbcrlf" | "vbnewline" => return text("\r\n"),
        "vbcr" => return text("\r"),
        "vblf" => return text("\n"),
        "vbtab" => return text("\t"),
        "vbnullchar" => return text("\0"),
        "vbnullstring" => return text(""),
        "vbback" => return text("\u{8}"),
        "vbformfeed" => return text("\u{c}"),
        "vbverticaltab" => return text("\u{b}"),
        "vbobjecterror" => -2147221504,
        "vbok" | "vbokcancel" => 1,
        "vbcancel" | "vbabortretryignore" => 2,
        "vbabort" | "vbyesnocancel" => 3,
        "vbretry" | "vbyesno" => 4,
        "vbignore" | "vbretrycancel" => 5,
        "vbyes" => 6,
        "vbno" => 7,
        "vbokonly" | "vbdefaultbutton1" | "vbapplicationmodal" => 0,
        "vbcritical" => 16,
        "vbquestion" => 32,
        "vbexclamation" => 48,
        "vbinformation" => 64,
        "vbdefaultbutton2" => 256,
        "vbdefaultbutton3" => 512,
        "vbdefaultbutton4" => 768,
        "vbsystemmodal" => 4096,
        "vbmsgboxhelpbutton" => 16384,
        "vbmsgboxsetforeground" => 65536,
        "vbmsgboxright" => 524288,
        "vbmsgboxrtlreading" => 1048576,
        "vbbinarycompare" | "vbusesystem" | "vbusesystemdayofweek" | "vbgeneraldate" | "vbblack" | "vbhide" | "vbfalse" => 0,
        "vbtextcompare" | "vbsunday" | "vbfirstjan1" | "vblongdate" | "vbuppercase" | "vbmethod" | "vbnormalfocus" => 1,
        "vbmonday" | "vbfirstfourdays" | "vbshortdate" | "vblowercase" | "vbget" | "vbdatabasecompare" => 2,
        "vbtuesday" | "vbfirstfullweek" | "vblongtime" | "vbpropercase" => 3,
        "vbwednesday" | "vbshorttime" | "vblet" | "vbwide" => 4,
        "vbthursday" => 5,
        "vbfriday" => 6,
        "vbsaturday" => 7,
        "vbset" | "vbnarrow" => 8,
        "vbkatakana" => 16,
        "vbhiragana" => 32,
        "vbunicode" => 64,
        "vbfromunicode" => 128,
        "vbtrue" => -1,
        "vbusedefault" => -2,
        "vbred" => 0xFF,
        "vbgreen" => 0xFF00,
        "vbyellow" => 0xFFFF,
        "vbblue" => 0xFF0000,
        "vbmagenta" => 0xFF00FF,
        "vbcyan" => 0xFFFF00,
        "vbwhite" => 0xFFFFFF,
        "vbempty" => 0,
        "vbnull" => 1,
        "vbinteger" => 2,
        "vblong" => 3,
        "vbsingle" => 4,
        "vbdouble" => 5,
        "vbcurrency" => 6,
        "vbdate" => 7,
        "vbstring" => 8,
        "vbobject" => 9,
        "vberror" => 10,
        "vbboolean" => 11,
        "vbvariant" => 12,
        "vbdataobject" => 13,
        "vbdecimal" => 14,
        "vbbyte" => 17,
        "vblonglong" => 20,
        "vbuserdefinedtype" => 36,
        "vbarray" => 8192,
        "vbmodal" => 1,
        "vbmodeless" => 0,
        "vbkeyreturn" => 13,
        "vbkeyescape" => 27,
        "vbkeytab" => 9,
        "vbkeyspace" => 32,
        "vbkeyback" => 8,
        "vbkeydelete" => 46,
        "vbkeyleft" => 37,
        "vbkeyup" => 38,
        "vbkeyright" => 39,
        "vbkeydown" => 40,
        "vbkeycancel" => 3,
        "vbkeyclear" => 12,
        "vbkeyshift" => 16,
        "vbkeycontrol" => 17,
        "vbkeymenu" => 18,
        "vbkeypause" => 19,
        "vbkeycapital" => 20,
        "vbkeypageup" => 33,
        "vbkeypagedown" => 34,
        "vbkeyend" => 35,
        "vbkeyhome" => 36,
        "vbkeyselect" => 41,
        "vbkeyprint" => 42,
        "vbkeysnapshot" => 44,
        "vbkeyinsert" => 45,
        "vbkeyhelp" => 47,
        "vbkeynumlock" => 144,
        "vbkeymultiply" => 106,
        "vbkeyadd" => 107,
        "vbkeyseparator" => 108,
        "vbkeysubtract" => 109,
        "vbkeydecimal" => 110,
        "vbkeydivide" => 111,
        _ if name.starts_with("vbkey") => {
            // Letters, digits, the number pad and the function keys.
            let rest = &name[5..];
            let number = |t: &str, last: i32| t.parse::<i32>().ok().filter(|n| *n <= last && n.to_string() == t);
            match rest.as_bytes() {
                [c @ (b'a'..=b'z' | b'0'..=b'9')] => i32::from(c.to_ascii_uppercase()),
                _ => match (rest.strip_prefix("numpad").and_then(|t| number(t, 9)), rest.strip_prefix('f').and_then(|t| number(t, 16)).filter(|n| *n > 0)) {
                    (Some(n), _) => 96 + n,
                    (_, Some(n)) => 111 + n,
                    _ => return None,
                },
            }
        }
        "vbformcontrolmenu" => 0,
        "vbformcode" => 1,
        "vbnormal" | "vbreadonly" | "vbhidden" | "vbsystem" | "vbdirectory" | "vbarchive" => return Some(Value::Long(match name { "vbreadonly" => 1, "vbhidden" => 2, "vbsystem" => 4, "vbdirectory" => 16, "vbarchive" => 32, _ => 0 })),
        _ => return None,
    };
    Some(Value::Long(n))
}

// ───────────────────────── arguments

fn given(a: &[Value], i: usize) -> Option<&Value> {
    a.get(i).filter(|v| !matches!(v, Value::Missing))
}
fn opt_i(a: &[Value], i: usize, default: i64) -> Run<i64> {
    given(a, i).map_or(Ok(default), |v| v.to_whole(i32::MIN as i64, i32::MAX as i64))
}
fn opt_b(a: &[Value], i: usize, default: bool) -> Run<bool> {
    given(a, i).map_or(Ok(default), Value::to_bool)
}
fn opt_s(a: &[Value], i: usize, default: &str) -> Run<Rc<str>> {
    given(a, i).map_or(Ok(Rc::from(default)), Value::to_text)
}
fn size(v: &Value) -> Run<usize> {
    let n = v.to_i32()?;
    usize::try_from(n).map_err(|_| RtError::new(5))
}
fn start(v: &Value) -> Run<usize> {
    let n = v.to_i32()?;
    if n < 1 { Err(RtError::new(5)) } else { Ok(n as usize - 1) }
}
fn text_mode(a: &[Value], i: usize) -> Run<bool> {
    let n = opt_i(a, i, -1)?;
    Ok(if n < 0 { TEXT.with(Cell::get) } else { n == 1 })
}
fn first_day(a: &[Value], i: usize) -> Run<i64> {
    let n = opt_i(a, i, 1)?;
    if !(0..=7).contains(&n) {
        return Err(RtError::new(5));
    }
    Ok(n.max(1))
}
fn first_week(a: &[Value], i: usize) -> Run<i64> {
    Ok(opt_i(a, i, 1)?.clamp(1, 3))
}
fn null_or(a: &[Value], f: impl Fn(&str) -> Run<String>) -> Run<Value> {
    if matches!(a[0], Value::Null) {
        return Ok(Value::Null);
    }
    Ok(Value::str(&f(&a[0].to_text()?)?))
}
fn date_value(d: f64) -> Run<Value> {
    if (-657434.0..2958466.0).contains(&d) { Ok(Value::Date(d)) } else { Err(RtError::new(5)) }
}

// ───────────────────────── texts

/// The bytes a value of a type takes in a record (a text that can grow: its pointer).
fn width(ty: &Ty) -> usize {
    match ty {
        Ty::Byte => 1,
        Ty::Bool | Ty::Int => 2,
        Ty::Long | Ty::Single | Ty::Str | Ty::Object(_) => 4,
        Ty::LongLong | Ty::Double | Ty::Currency | Ty::Date => 8,
        Ty::Variant => 16,
        Ty::FixedStr(n) => *n as usize,
        Ty::Record(d) => d.fields.iter().map(|f| width(&f.1)).sum(),
        Ty::Array(t, dims) if !dims.is_empty() => width(t) * dims.iter().map(|(a, b)| (b - a + 1).max(0) as usize).product::<usize>(),
        Ty::Array(..) => 4,
    }
}
fn len(a: &[Value]) -> Run<Value> {
    Ok(match &a[0] {
        Value::Null => Value::Null,
        Value::Record(r) => Value::Long(width(&Ty::Record(r.def.clone())) as i32),
        // A typed number's size in bytes.
        Value::Byte(_) => Value::Long(1),
        Value::Int(_) | Value::Bool(_) => Value::Long(2),
        Value::Long(_) | Value::Single(_) => Value::Long(4),
        Value::Double(_) | Value::LongLong(_) | Value::Currency(_) | Value::Date(_) => Value::Long(8),
        v => {
            let t = v.to_text()?;
            Value::Long(if t.is_ascii() { t.len() } else { t.encode_utf16().count() } as i32)
        }
    })
}
/// Len of a Variant: the length of its text, whatever it holds.
fn len_text(v: &Value) -> Run<Value> {
    Ok(match v {
        Value::Null => Value::Null,
        Value::Record(_) => len(std::slice::from_ref(v))?,
        v => Value::Long(v.to_text()?.encode_utf16().count() as i32),
    })
}
fn bytes_of(v: &Value) -> Run<Vec<u8>> {
    Ok(match v {
        Value::Array(a) if matches!(a.ty, Ty::Byte) => a.data.iter().map(|v| if let Value::Byte(b) = v { *b } else { 0 }).collect(),
        v => v.to_text()?.encode_utf16().flat_map(u16::to_le_bytes).collect(),
    })
}
fn byte_array(b: Vec<u8>) -> Value {
    Value::Array(Rc::new(Array { ty: Ty::Byte, dims: vec![(0, b.len() as i32 - 1)], data: b.into_iter().map(Value::Byte).collect(), fixed: false }))
}
fn bytes_part(a: &[Value], from: usize, n: usize) -> Run<Value> {
    let b = bytes_of(&a[0])?;
    Ok(byte_array(b.into_iter().skip(from).take(n).collect()))
}
fn lenb(a: &[Value]) -> Run<Value> {
    Ok(match &a[0] {
        Value::Null => Value::Null,
        v => Value::Long(bytes_of(v)?.len() as i32),
    })
}
fn mid(a: &[Value]) -> Run<Value> {
    let from = start(&a[1])?;
    let n = match given(a, 2) {
        Some(v) => size(v)?,
        None => usize::MAX,
    };
    null_or(a, |t| Ok(t.chars().skip(from).take(n).collect()))
}

/// The character position of `what` in `text` from `from`.
fn find_text(text: &[char], what: &[char], from: usize) -> Option<usize> {
    if what.is_empty() {
        return Some(from);
    }
    (from..(text.len() + 1).saturating_sub(what.len())).find(|&i| text[i..i + what.len()] == *what)
}
fn chars_of(t: &str, text: bool) -> Vec<char> {
    // One character stays one, so positions hold.
    t.chars().map(|c| if text { c.to_lowercase().next().unwrap_or(c) } else { c }).collect()
}

fn instr(a: &[Value]) -> Run<Value> {
    // InStr([start, ]s1, s2[, compare]): the first argument may be left out.
    let has_start = a.len() >= 3 && given(a, 2).is_some();
    let (from, s1, s2) = if has_start { (if given(a, 0).is_some() { start(&a[0])? } else { 0 }, &a[1], &a[2]) } else if given(a, 0).is_some() { (0, &a[0], &a[1]) } else { return Err(RtError::new(449)) };
    if matches!(s1, Value::Null) || matches!(s2, Value::Null) {
        return Ok(Value::Null);
    }
    let text = text_mode(a, 3)?;
    let (t, w) = (chars_of(&s1.to_text()?, text), chars_of(&s2.to_text()?, text));
    if from > t.len() || t.is_empty() {
        return Ok(Value::Long(0));
    }
    Ok(Value::Long(find_text(&t, &w, from).map_or(0, |i| i as i32 + 1)))
}
fn instr_rev(a: &[Value]) -> Run<Value> {
    if matches!(a[0], Value::Null) || matches!(a[1], Value::Null) {
        return Ok(Value::Null);
    }
    let text = text_mode(a, 3)?;
    let (t, w) = (chars_of(&a[0].to_text()?, text), chars_of(&a[1].to_text()?, text));
    let from = opt_i(a, 2, -1)?;
    let end = if from < 0 { t.len() } else { from as usize };
    if t.is_empty() || end > t.len() {
        return Ok(Value::Long(0));
    }
    if w.is_empty() {
        return Ok(Value::Long(end as i32));
    }
    let at = (0..(end + 1).saturating_sub(w.len())).rev().find(|&i| t[i..i + w.len()] == *w);
    Ok(Value::Long(at.map_or(0, |i| i as i32 + 1)))
}
fn repeat(s: &str, n: &Value) -> Run<Value> {
    let n = size(n)?;
    if n > 100_000_000 {
        return Err(RtError::new(7));
    }
    Ok(Value::str(&s.repeat(n)))
}
fn string(a: &[Value]) -> Run<Value> {
    let c = match &a[1] {
        Value::Str(s) => s.chars().next().ok_or_else(|| RtError::new(5))?.to_string(),
        v => chr(std::slice::from_ref(v))?.to_text()?.to_string(),
    };
    repeat(&c, &a[0])
}
fn strcomp(a: &[Value]) -> Run<Value> {
    if matches!(a[0], Value::Null) || matches!(a[1], Value::Null) {
        return Ok(Value::Null);
    }
    Ok(Value::Int(compare_text(&a[0].to_text()?, &a[1].to_text()?, text_mode(a, 2)?) as i16))
}
fn strconv(a: &[Value]) -> Run<Value> {
    if matches!(a[0], Value::Null) {
        return Ok(Value::Null);
    }
    let how = a[1].to_i32()?;
    if how & 128 != 0 {
        return Ok(byte_array(encode(&a[0].to_text()?, code_page())));
    }
    if how & 64 != 0 {
        return Ok(Value::str(&decode(&bytes_of(&a[0])?, code_page())));
    }
    let mut t = a[0].to_text()?.to_string();
    t = match how & 3 {
        1 => t.to_uppercase(),
        2 => t.to_lowercase(),
        3 => {
            let mut out = String::new();
            let mut start = true;
            for c in t.chars() {
                if start {
                    out.extend(c.to_uppercase());
                } else {
                    out.extend(c.to_lowercase());
                }
                start = matches!(c, ' ' | '\t' | '\r' | '\n' | '\0' | '\u{b}' | '\u{c}');
            }
            out
        }
        _ => t,
    };
    // Half-width letters and their full-width forms.
    t = match how & 12 {
        4 => t.chars().map(|c| match c {
            ' ' => '\u{3000}',
            '!'..='~' => char::from_u32(c as u32 + 0xFEE0).unwrap_or(c),
            _ => c,
        }).collect(),
        8 => t.chars().map(|c| match c {
            '\u{3000}' => ' ',
            '\u{FF01}'..='\u{FF5E}' => char::from_u32(c as u32 - 0xFEE0).unwrap_or(c),
            _ => c,
        }).collect(),
        _ => t,
    };
    Ok(Value::str(&t))
}
fn replace(a: &[Value]) -> Run<Value> {
    if a[..3].iter().any(|v| matches!(v, Value::Null)) {
        return Err(RtError::new(94));
    }
    let text: Vec<char> = a[0].to_text()?.chars().collect();
    let mode = text_mode(a, 5)?;
    let (look, what) = (chars_of(&a[0].to_text()?, mode), chars_of(&a[1].to_text()?, mode));
    let with = a[2].to_text()?;
    let from = match given(a, 3) {
        Some(v) => start(v)?,
        None => 0,
    };
    let mut left = opt_i(a, 4, -1)?;
    let mut out = String::new();
    let mut at = from.min(text.len());
    if !what.is_empty() {
        while left != 0 {
            let Some(i) = find_text(&look, &what, at) else { break };
            out.extend(&text[at..i]);
            out.push_str(&with);
            at = i + what.len();
            left -= 1;
        }
    }
    out.extend(&text[at..]);
    Ok(Value::str(&out))
}
fn split(a: &[Value]) -> Run<Value> {
    let t = a[0].to_text()?;
    if t.is_empty() {
        return Ok(Value::Array(Rc::new(Array { ty: Ty::Str, dims: vec![(0, -1)], data: Vec::new(), fixed: false })));
    }
    let d = opt_s(a, 1, " ")?;
    let limit = opt_i(a, 2, -1)?;
    let mut list = Vec::new();
    if d.is_empty() || limit == 1 {
        list.push(t.to_string());
    } else {
        let mode = text_mode(a, 3)?;
        let chars: Vec<char> = t.chars().collect();
        let (look, what) = (chars_of(&t, mode), chars_of(&d, mode));
        let mut at = 0;
        while limit < 0 || (list.len() as i64) < limit - 1 {
            let Some(i) = find_text(&look, &what, at) else { break };
            list.push(chars[at..i].iter().collect());
            at = i + what.len();
        }
        list.push(chars[at..].iter().collect());
    }
    Ok(Value::Array(Rc::new(Array::strings(list))))
}
fn items(v: &Value) -> Run<&Rc<Array>> {
    match v {
        Value::Array(a) => Ok(a),
        _ => Err(RtError::new(13)),
    }
}
fn join(a: &[Value]) -> Run<Value> {
    let l = items(&a[0])?;
    if l.dims.len() > 1 {
        return Err(RtError::new(5));
    }
    let parts = l.data.iter().map(Value::to_text).collect::<Run<Vec<_>>>()?;
    Ok(Value::str(&parts.join(&*opt_s(a, 1, " ")?)))
}
fn filter(a: &[Value]) -> Run<Value> {
    let mode = text_mode(a, 3)?;
    let want = opt_b(a, 2, true)?;
    let m = chars_of(&a[1].to_text()?, mode);
    let mut out = Vec::new();
    for v in &items(&a[0])?.data {
        let t = v.to_text()?;
        if find_text(&chars_of(&t, mode), &m, 0).is_some() == want {
            out.push(t.to_string());
        }
    }
    Ok(Value::Array(Rc::new(Array::strings(out))))
}
fn chr(a: &[Value]) -> Run<Value> {
    let n = a[0].to_i32()?;
    if n < 128 {
        return u8::try_from(n).map(|b| Value::str(&(b as char).to_string())).map_err(|_| RtError::new(5));
    }
    let bytes = if n < 256 { vec![n as u8] } else { vec![(n >> 8) as u8, n as u8] };
    Ok(Value::str(&decode(&bytes, code_page())))
}
fn chrw(a: &[Value]) -> Run<Value> {
    let n = a[0].to_whole(-32768, 65535)? as u16;
    Ok(Value::str(&String::from_utf16_lossy(&[n])))
}
fn asc(a: &[Value]) -> Run<Value> {
    let c = a[0].to_text()?.chars().next().ok_or_else(|| RtError::new(5))?;
    let b = encode(&c.to_string(), code_page());
    Ok(Value::Int(match b.as_slice() {
        [x] => *x as i16,
        [x, y, ..] => i16::from_be_bytes([*x, *y]),
        _ => 63,
    }))
}
fn radix(v: &Value, base: u32) -> Run<Value> {
    if matches!(v, Value::Null) {
        return Ok(Value::Null);
    }
    let n = v.to_whole(i64::MIN, i64::MAX)?;
    let bits = match v {
        Value::Int(_) => n as u16 as u64,
        Value::LongLong(_) => n as u64,
        _ if i32::try_from(n).is_ok() => n as i32 as u32 as u64,
        _ => n as u64,
    };
    Ok(Value::str(&if base == 16 { format!("{bits:X}") } else { format!("{bits:o}") }))
}
/// The number a text starts with; spaces are skipped.
fn val(t: &str) -> f64 {
    let s: String = t.chars().filter(|c| !matches!(c, ' ' | '\t' | '\n' | '\r')).collect();
    let up = s.to_ascii_uppercase();
    for (mark, base) in [("&H", 16), ("&O", 8)] {
        if let Some(r) = up.strip_prefix(mark) {
            let d: String = r.chars().take_while(|c| c.is_digit(base)).collect();
            let long = r[d.len()..].starts_with('&');
            return u32::from_str_radix(&d, base).map_or(0.0, |n| if n <= 0xFFFF && !long { n as u16 as i16 as f64 } else { n as i32 as f64 });
        }
    }
    let b = s.as_bytes();
    let mut i = usize::from(matches!(b.first(), Some(b'+' | b'-')));
    let mut dot = false;
    while i < b.len() && (b[i].is_ascii_digit() || b[i] == b'.' && !dot) {
        dot |= b[i] == b'.';
        i += 1;
    }
    let plain = i;
    if i < b.len() && matches!(b[i], b'e' | b'E' | b'd' | b'D') {
        let mut k = i + 1;
        if k < b.len() && matches!(b[k], b'+' | b'-') {
            k += 1;
        }
        let from = k;
        while k < b.len() && b[k].is_ascii_digit() {
            k += 1;
        }
        if k > from {
            i = k;
        }
    }
    s[..i].replace(['d', 'D'], "e").parse().or_else(|_| s[..plain].parse()).unwrap_or(0.0)
}
fn format_number(a: &[Value], before: &str, after: &str) -> Run<Value> {
    let x = a[0].to_f64()?;
    let default = if before == "₩" { 0 } else { 2 };
    let n = match opt_i(a, 1, -1)? {
        -1 => default,
        n => n.clamp(0, 99) as usize,
    };
    let yes = |i: usize, default: bool| -> Run<bool> { Ok(match opt_i(a, i, -2)? { -2 => default, n => n != 0 }) };
    let s = format::fixed(x, n);
    let (w, f) = s.split_once('.').unwrap_or((&s, ""));
    let mut t = if yes(4, after.is_empty())? { format::group(w) } else { w.to_string() };
    if !yes(2, true)? && t == "0" && !f.is_empty() {
        t.clear();
    }
    if !f.is_empty() {
        t = format!("{t}.{f}");
    }
    let t = format!("{before}{t}{after}");
    let zero = !s.chars().any(|c| c.is_ascii_digit() && c != '0');
    Ok(Value::str(&if x < 0.0 && !zero { if yes(3, before == "$")? { format!("({t})") } else { format!("-{t}") } } else { t }))
}
fn mid_set(a: &[Value]) -> Run<Value> {
    let t: Vec<char> = a[0].to_text()?.chars().collect();
    let from = start(&a[1])?;
    if from >= t.len() {
        return Err(RtError::new(5));
    }
    let with: Vec<char> = a[3].to_text()?.chars().collect();
    let n = match given(a, 2) {
        Some(v) => size(v)?,
        None => usize::MAX,
    }.min(with.len()).min(t.len() - from);
    Ok(Value::str(&t[..from].iter().chain(&with[..n]).chain(&t[from + n..]).collect::<String>()))
}
/// LSet and RSet: the text in the old text's length.
fn align(a: &[Value]) -> Run<Value> {
    if let (Value::Record(_), v @ Value::Record(_)) = (&a[0], &a[2]) {
        return Ok(v.clone());
    }
    let n = a[0].to_text()?.chars().count();
    let t: String = a[2].to_text()?.chars().take(n).collect();
    let pad = " ".repeat(n - t.chars().count());
    Ok(Value::str(&if a[1].to_bool()? { t + &pad } else { pad + &t }))
}

// ───────────────────────── numbers

fn real(a: &[Value], f: fn(f64) -> f64) -> Run<Value> {
    let x = f(a[0].to_f64()?);
    if x.is_nan() {
        return Err(RtError::new(5));
    }
    if x.is_infinite() {
        return Err(RtError::new(6));
    }
    Ok(Value::Double(x))
}
fn whole_part(v: &Value, f: fn(f64) -> f64) -> Run<Value> {
    Ok(match v {
        Value::Null => Value::Null,
        Value::Byte(_) | Value::Int(_) | Value::Long(_) | Value::LongLong(_) => v.clone(),
        Value::Bool(b) => Value::Int(-(*b as i16)),
        Value::Single(x) => Value::Single(f(*x as f64) as f32),
        Value::Currency(_) => Value::Currency((f(v.to_f64()?) * 10000.0) as i64),
        Value::Date(x) => Value::Date(f(*x)),
        Value::Decimal(d) => Value::Decimal(if f(-0.5) == -1.0 { d.floor() } else { d.trunc() }),
        _ => Value::Double(f(v.to_f64()?)),
    })
}
fn next_random() -> f32 {
    SEED.with(|s| {
        let n = s.get().wrapping_mul(0x43FD43FD).wrapping_add(0xC39EC3) & 0xFFFFFF;
        s.set(n);
        n as f32 / 16777216.0
    })
}
fn rnd(a: &[Value]) -> Run<Value> {
    if let Some(v) = given(a, 0) {
        let x = v.to_f64()? as f32;
        if x < 0.0 {
            let n = x.to_bits();
            SEED.with(|s| s.set(n.wrapping_add(n >> 24) & 0xFFFFFF));
        } else if x == 0.0 {
            return Ok(Value::Single(SEED.with(Cell::get) as f32 / 16777216.0));
        }
    }
    Ok(Value::Single(next_random()))
}
fn randomize(a: &[Value]) -> Run<Value> {
    let x = match given(a, 0) {
        Some(v) => v.to_f64()?,
        None => super::clock().fract() * 86400.0,
    };
    let high = (x.to_bits() >> 32) as u32;
    let mix = (high & 0xFFFF) ^ (high >> 16);
    SEED.with(|s| s.set((s.get() & 0xFF0000FF) | (mix << 8) & 0xFFFF00));
    Ok(Value::Empty)
}
fn round(a: &[Value]) -> Run<Value> {
    let n = opt_i(a, 1, 0)?;
    if n < 0 {
        return Err(RtError::new(5));
    }
    Ok(match &a[0] {
        Value::Null => Value::Null,
        v @ (Value::Byte(_) | Value::Int(_) | Value::Long(_) | Value::LongLong(_)) => v.clone(),
        Value::Decimal(d) => Value::Decimal(d.round_dp(n as u32)),
        Value::Currency(c) if n < 4 => {
            let f = 10f64.powi(4 - n as i32);
            Value::Currency((super::value::round_even(*c as f64 / f) * f) as i64)
        }
        v @ Value::Currency(_) => v.clone(),
        Value::Single(x) => Value::Single(format::round_to(*x as f64, n as i32) as f32),
        v => Value::Double(format::round_to(v.to_f64()?, n.min(22) as i32)),
    })
}
fn bound(a: &[Value], upper: bool) -> Run<Value> {
    let l = items(&a[0])?;
    let d = opt_i(a, 1, 1)?;
    let (low, high) = usize::try_from(d - 1).ok().and_then(|d| l.dims.get(d)).ok_or_else(|| RtError::new(9))?;
    Ok(Value::Long(if upper { *high } else { *low }))
}
fn partition(a: &[Value]) -> Run<Value> {
    let (n, low, high, step) = (a[0].to_i32()? as i64, a[1].to_i32()? as i64, a[2].to_i32()? as i64, a[3].to_i32()? as i64);
    if low < 0 || high <= low || step < 1 {
        return Err(RtError::new(5));
    }
    let w = (high + 1).to_string().len().max((low - 1).to_string().len());
    let (x, y) = if n < low {
        (String::new(), (low - 1).to_string())
    } else if n > high {
        ((high + 1).to_string(), String::new())
    } else {
        let s = low + (n - low) / step * step;
        (s.to_string(), (s + step - 1).min(high).to_string())
    };
    Ok(Value::str(&format!("{x:>w$}:{y:>w$}")))
}

// ───────────────────────── dates

fn part(a: &[Value], f: fn(dates::Parts) -> i64) -> Run<Value> {
    if matches!(a[0], Value::Null) {
        return Ok(Value::Null);
    }
    Ok(Value::Int(f(parts(a[0].to_date()?)) as i16))
}
/// Whole seconds since day 0.
fn seconds(d: f64) -> i64 {
    let day = d.trunc();
    day as i64 * 86400 + ((d - day).abs() * 86400.0).round() as i64
}
fn from_seconds(s: i64) -> f64 {
    dates::join(s.div_euclid(86400) as f64, s.rem_euclid(86400) as f64 / 86400.0)
}
fn date_add(a: &[Value]) -> Run<Value> {
    if matches!(a[2], Value::Null) {
        return Ok(Value::Null);
    }
    let d = a[2].to_date()?;
    let n = a[1].to_f64()?.trunc() as i64;
    date_value(match a[0].to_text()?.to_lowercase().as_str() {
        "yyyy" => dates::add_months(d, n * 12),
        "q" => dates::add_months(d, n * 3),
        "m" => dates::add_months(d, n),
        "d" | "y" | "w" => from_seconds(seconds(d) + n * 86400),
        "ww" => from_seconds(seconds(d) + n * 7 * 86400),
        "h" => from_seconds(seconds(d) + n * 3600),
        "n" => from_seconds(seconds(d) + n * 60),
        "s" => from_seconds(seconds(d) + n),
        _ => return Err(RtError::new(5)),
    })
}
fn date_diff(a: &[Value]) -> Run<Value> {
    if matches!(a[1], Value::Null) || matches!(a[2], Value::Null) {
        return Ok(Value::Null);
    }
    let (d1, d2) = (a[1].to_date()?, a[2].to_date()?);
    let (p, q) = (parts(d1), parts(d2));
    let (s1, s2) = (seconds(d1), seconds(d2));
    let first = first_day(a, 3)?;
    Ok(Value::Long(match a[0].to_text()?.to_lowercase().as_str() {
        "yyyy" => q.y - p.y,
        "q" => (q.y * 4 + (q.m - 1) / 3) - (p.y * 4 + (p.m - 1) / 3),
        "m" => q.y * 12 + q.m - p.y * 12 - p.m,
        "d" | "y" => d2.floor() as i64 - d1.floor() as i64,
        "w" => (d2.floor() as i64 - d1.floor() as i64) / 7,
        "ww" => {
            // Week starts crossed.
            let week = |d: f64, w: i64| (d.floor() as i64 - (w - first).rem_euclid(7)).div_euclid(7);
            week(d2, q.weekday) - week(d1, p.weekday)
        }
        "h" => s2.div_euclid(3600) - s1.div_euclid(3600),
        "n" => s2.div_euclid(60) - s1.div_euclid(60),
        "s" => s2 - s1,
        _ => return Err(RtError::new(5)),
    } as i32))
}
fn date_part(a: &[Value]) -> Run<Value> {
    if matches!(a[1], Value::Null) {
        return Ok(Value::Null);
    }
    let d = a[1].to_date()?;
    let p = parts(d);
    let first = first_day(a, 2)?;
    Ok(Value::Int(match a[0].to_text()?.to_lowercase().as_str() {
        "yyyy" => p.y,
        "q" => (p.m - 1) / 3 + 1,
        "m" => p.m,
        "y" => p.yday,
        "d" => p.d,
        "w" => (p.weekday - first).rem_euclid(7) + 1,
        "ww" => dates::week_of(d, first, first_week(a, 3)?),
        "h" => p.h,
        "n" => p.min,
        "s" => p.s,
        _ => return Err(RtError::new(5)),
    } as i16))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(name: &str, args: &[Value]) -> Value {
        (find(name).unwrap().call)(args).unwrap()
    }
    fn text(name: &str, args: &[Value]) -> String {
        run(name, args).to_text().unwrap().to_string()
    }
    fn s(t: &str) -> Value {
        Value::str(t)
    }

    #[test]
    fn strings() {
        assert_eq!(text("left", &[s("한글 text"), Value::Int(3)]), "한글 ");
        assert_eq!(text("right", &[s("abc"), Value::Int(2)]), "bc");
        assert_eq!(text("mid", &[s("abcdef"), Value::Int(2), Value::Int(3)]), "bcd");
        assert_eq!(text("instr", &[s("hello"), s("l")]), "3");
        assert_eq!(text("instr", &[Value::Int(4), s("hello"), s("l")]), "4");
        assert_eq!(text("instr", &[Value::Int(1), s("HELLO"), s("l"), Value::Int(1)]), "3");
        assert_eq!(text("instrrev", &[s("a/b/c"), s("/")]), "4");
        assert_eq!(text("replace", &[s("aXbX"), s("x"), s("-"), Value::Missing, Value::Missing, Value::Int(1)]), "a-b-");
        assert_eq!(text("join", &[run("split", &[s("a,b,c"), s(",")]), s("+")]), "a+b+c");
        assert_eq!(text("strconv", &[s("john SMITH"), Value::Int(3)]), "John Smith");
        assert_eq!(text("val", &[s(" 12.5 kg")]), "12.5");
        assert_eq!(text("val", &[s("&HFF")]), "255");
        assert_eq!(text("str", &[Value::Int(5)]), " 5");
        assert_eq!(text("hex", &[Value::Int(-1)]), "FFFF");
        assert_eq!(text("string", &[Value::Int(3), s("*")]), "***");
        assert_eq!(text("formatnumber", &[Value::Double(1234.567)]), "1,234.57");
        assert_eq!(text("formatpercent", &[Value::Double(0.256), Value::Int(1)]), "25.6%");
        super::super::set_code_page(949);
        assert_eq!(text("lenb", &[run("strconv", &[s("한글a"), Value::Int(128)])]), "5");
        assert_eq!(text("chr", &[run("asc", &[s("한")]).to_i32().map(|n| Value::Long(n & 0xFFFF)).unwrap()]), "한");
        super::super::set_code_page(1252);
        assert_eq!(text("partition", &[Value::Int(21), Value::Int(0), Value::Int(99), Value::Int(10)]), " 20: 29");
    }

    #[test]
    fn numbers_and_dates() {
        reset_random();
        assert_eq!(text("rnd", &[]), "0.7055475");
        assert_eq!(text("rnd", &[]), "0.533424");
        assert_eq!(text("int", &[Value::Double(-2.5)]), "-3");
        assert_eq!(text("fix", &[Value::Double(-2.5)]), "-2");
        assert_eq!(text("round", &[Value::Double(2.5)]), "2");
        let d = |y, m, dd| Value::Date(dates::serial(y, m, dd));
        assert_eq!(text("dateadd", &[s("m"), Value::Int(1), d(2025, 1, 31)]), "2/28/2025");
        assert_eq!(text("datediff", &[s("d"), d(2025, 1, 1), d(2025, 12, 31)]), "364");
        assert_eq!(text("datediff", &[s("yyyy"), d(2025, 12, 31), d(2026, 1, 1)]), "1");
        assert_eq!(text("datediff", &[s("ww"), d(2026, 12, 18), d(2026, 12, 20)]), "1");
        assert_eq!(text("datepart", &[s("q"), d(2025, 5, 1)]), "2");
        assert_eq!(text("weekday", &[d(2026, 12, 19)]), "7");
        assert_eq!(text("weekday", &[d(2026, 12, 19), Value::Int(2)]), "6");
        assert_eq!(text("rgb", &[Value::Int(255), Value::Int(1), Value::Int(0)]), "511");
        assert_eq!(text("isdate", &[s("2026-01-01")]), "True");
        assert_eq!(text("isnumeric", &[s("1,200")]), "True");
    }
}
