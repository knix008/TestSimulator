//! Every field of the document model through the word processor formats and back. Each case sets one
//! thing in a small document. `what_the_formats_say_themselves` reads the files without what this
//! program keeps beside them (keep.rs); `nothing_is_lost` reads them as they are.
//! COVERAGE=rtf,doc prints what those formats lose (CASE=text: only the cases with that in the name).

use docscore::model::*;
use serde_json::{json, Value};
use std::collections::BTreeSet;

const PNG: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

struct Case {
    name: String,
    doc: Document,
}

fn merge(into: &mut Value, more: &Value) {
    match (into, more) {
        (Value::Object(a), Value::Object(b)) => {
            for (k, v) in b {
                merge(a.entry(k.clone()).or_insert(Value::Null), v);
            }
        }
        (a, b) => *a = b.clone(),
    }
}

fn with(mut base: Value, more: &Value) -> Value {
    merge(&mut base, more);
    base
}

fn text(t: &str) -> Value {
    json!({ "type": "text", "text": t })
}

fn field(f: &str) -> Value {
    json!({ "type": "field", "field": f })
}

fn para(inlines: Vec<Value>) -> Value {
    json!({ "type": "paragraph", "style": "p", "inlines": inlines })
}

fn line(t: &str) -> Value {
    para(vec![text(t)])
}

/// A document with these blocks between two lines, and `more` over the whole.
fn doc(blocks: Vec<Value>, more: &Value) -> Document {
    let mut all = vec![line("before")];
    all.extend(blocks);
    all.push(line("after"));
    let base = json!({ "meta": { "title": "T" }, "look": { "fontSize": 11.0 }, "blocks": all });
    serde_json::from_value(with(base, more)).expect("a document")
}

fn cell(t: &str) -> Value {
    json!({ "blocks": [line(t)] })
}

fn table() -> Value {
    let row = |r: usize| json!({ "cells": (0..3).map(|c| cell(&format!("r{r}c{c}"))).collect::<Vec<_>>() });
    json!({ "type": "table", "rows": [row(0), row(1), row(2)], "widths": [120.0, 120.0, 120.0], "borders": "grid" })
}

/// A text file as an embedded object's storage.
fn ole() -> String {
    docscore::embedded::url(&docscore::embedded::storage("a b.txt", b"hello").unwrap())
}

/// `name | patch` lines of JSON: many cases in little room.
fn rows(text: &'static str) -> Vec<(&'static str, Value)> {
    text.lines()
        .filter_map(|l| l.trim().split_once('|'))
        .map(|(name, patch)| (name.trim(), serde_json::from_str(&patch.replace("$PNG", PNG).replace("$OLE", &ole())).unwrap_or_else(|e| panic!("{name}: {e}"))))
        .collect()
}

const LETTERS: &str = r##"
bold | {"bold":true}
italic | {"italic":true}
underline single | {"underline":"single"}
underline double | {"underline":"double"}
underline dotted | {"underline":"dotted"}
underline dashed | {"underline":"dashed"}
underline wavy | {"underline":"wavy"}
strike | {"strike":true}
sup | {"sup":true}
sub | {"sub":true}
smallCaps | {"smallCaps":true}
caps | {"caps":true}
code | {"code":true}
color | {"color":"#ff0000"}
highlight | {"highlight":"#ffff00"}
highlight of any colour | {"highlight":"#ffe4c4"}
font | {"font":"Arial"}
size | {"size":14.0}
spacing | {"spacing":2.0}
link | {"link":"https://example.com/a?b=c"}
link to a bookmark | {"link":"#place"}
ins | {"ins":{"author":"Ann","date":"2026-01-02T03:04:00Z"}}
del | {"del":{"author":"Bob","date":"2026-01-02T03:04:00Z"}}
moved away | {"del":{"author":"Bob","date":"2026-01-02T03:04:00Z","moved":"move1"}}
moved here | {"ins":{"author":"Bob","date":"2026-01-02T03:04:00Z","moved":"move1"}}
formatting was | {"bold":true,"x":{"was":{"author":"Ann","date":"2026-01-02T03:04:00Z","marks":{"italic":true}}}}
ruby | {"ruby":"note"}
rubyUnder | {"ruby":"note","rubyUnder":true}
enclose | {"text":"A","enclose":"circle"}
enclose filled | {"text":"A","enclose":"squareFill"}
stack | {"text":"AX","stack":true}
effect outline | {"effect":"outline:#c00000:0.75"}
effect shadow | {"effect":"shadow:#808080:1:1:2"}
effect glow | {"effect":"glow:#ffc000:4"}
effect emboss | {"effect":"emboss"}
effect engrave | {"effect":"shadow:#808080:1:1:2;engrave"}
control text | {"control":{"id":"c1","kind":"text","title":"Name","tag":"tg","prompt":"type","lockDelete":true}}
control empty | {"text":"type here","control":{"id":"c1","kind":"text","title":"Name","prompt":"type here","empty":true,"lockEdit":true}}
control checkbox | {"text":"☒","control":{"id":"c1","kind":"checkbox","checked":true}}
control dropdown | {"text":"two","control":{"id":"c1","kind":"dropdown","items":["one","two"]}}
control combo | {"text":"two","control":{"id":"c1","kind":"combo","items":["one","two"]}}
control date | {"text":"2026-01-02","control":{"id":"c1","kind":"date","format":"yyyy-MM-dd"}}
control rich | {"control":{"id":"c1","kind":"rich"}}
control legacy text | {"text":"Lee","control":{"id":"c1","kind":"text","title":"Name","legacy":true,"textType":"number","maxLen":5,"defaultText":"Kim"}}
control legacy checkbox | {"text":"☒","control":{"id":"c1","kind":"checkbox","legacy":true,"checked":true,"size":12.0,"defaultChecked":true}}
scale | {"x":{"scale":80.0}}
rise | {"x":{"rise":3.0}}
emphasis dot | {"x":{"emphasis":"dot"}}
emphasis circle | {"x":{"emphasis":"circle"}}
emphasis sesame | {"x":{"emphasis":"sesame"}}
emphasis open-dot | {"x":{"emphasis":"open-dot"}}
emphasis open-circle | {"x":{"emphasis":"open-circle"}}
emphasis under-dot | {"x":{"emphasis":"under-dot"}}
lineColor | {"underline":"single","x":{"lineColor":"#ff0000"}}
doubleStrike | {"strike":true,"x":{"doubleStrike":true}}
noBold | {"x":{"noBold":true}}
noItalic | {"x":{"noItalic":true}}
overline | {"x":{"overline":true}}
hidden | {"x":{"hidden":true}}
border | {"x":{"border":"0.5pt solid #ff0000"}}
asianFont | {"text":"글 ab","font":"Arial","x":{"asianFont":"Batang"}}
lang | {"x":{"lang":"en-US"}}
lang of East Asian letters | {"text":"글","x":{"lang":"ko-KR"}}
lang none | {"x":{"lang":"zxx"}}
features | {"x":{"features":"\"onum\" 1"}}
"##;

const PARAGRAPHS: &str = r##"
align center | {"align":"center"}
align right | {"align":"right"}
align justify | {"align":"justify"}
align left | {"align":"left"}
align distribute | {"align":"distribute"}
align divide | {"align":"divide"}
indentLeft | {"indentLeft":36.0}
indentRight | {"indentRight":36.0}
indentFirst | {"indentFirst":24.0}
hanging | {"indentLeft":36.0,"indentFirst":-18.0}
spaceBefore | {"spaceBefore":12.0}
spaceAfter | {"spaceAfter":0.0}
lineHeight | {"lineHeight":1.5}
shading | {"shading":"#ffeecc"}
border | {"border":"1pt solid #ff0000"}
border double | {"border":"3pt double #0000ff"}
pageBreakBefore | {"pageBreakBefore":true}
keepWithNext | {"keepWithNext":true}
keepLines | {"keepLines":true}
dropCap | {"dropCap":3}
rtl | {"rtl":true}
bookmark | {"bookmark":"place"}
tabs | {"tabs":[{"pos":72.0,"kind":"left","leader":""},{"pos":144.0,"kind":"center","leader":"dot"},{"pos":216.0,"kind":"right","leader":"hyphen"},{"pos":288.0,"kind":"decimal","leader":"underscore"}]}
line exact | {"x":{"lineRule":"exact","linePt":18.0}}
look was | {"align":"center","x":{"was":{"author":"Ann","date":"2026-01-02T03:04:00Z","style":"p","align":"right"}}}
line atLeast | {"x":{"lineRule":"atLeast","linePt":18.0}}
line em | {"lineHeight":1.6,"x":{"lineRule":"em"}}
line gap | {"x":{"lineRule":"gap","linePt":6.0}}
line emLeast | {"lineHeight":1.6,"x":{"lineRule":"emLeast","linePt":16.0}}
borders | {"x":{"borders":["1pt solid #ff0000","","2pt dashed #00ff00",""],"padding":6.0}}
outline | {"x":{"outline":2}}
noLineNumbers | {"x":{"noLineNumbers":true}}
noHyphens | {"x":{"noHyphens":true}}
widows | {"x":{"widows":true}}
contextual | {"x":{"contextual":true}}
breaks word | {"x":{"breaks":"word"}}
breaks letter | {"x":{"breaks":"letter"}}
tight | {"x":{"tight":25}}
oneLine | {"x":{"oneLine":true}}
loose heading | {"style":"h2","x":{"loose":true}}
apart | {"border":"1pt solid #ff0000","x":{"apart":true}}
latinAnywhere | {"x":{"breaks":"word","latinAnywhere":true}}
collapsed heading | {"style":"h2","x":{"collapsed":true}}
valign | {"x":{"valign":"center"}}
mark | {"inlines":[],"x":{"markSize":20.0,"markFont":"Arial"}}
style h1 | {"style":"h1"}
style h2 | {"style":"h2"}
style h3 | {"style":"h3"}
style h4 | {"style":"h4"}
style h5 | {"style":"h5"}
style h6 | {"style":"h6"}
style title | {"style":"title"}
style subtitle | {"style":"subtitle"}
style quote | {"style":"quote"}
style code | {"style":"code"}
style caption | {"style":"caption"}
style intense | {"style":"intense"}
style nospacing | {"style":"nospacing"}
"##;

const PICTURES: &str = r##"
plain | {}
alt | {"alt":"a dot"}
hidden | {"fx":{"hidden":true}}
caption | {"caption":"Fig"}
square left | {"wrap":"square","align":"left","float":"left","dist":9.0}
square right | {"wrap":"square","align":"right","float":"right","dist":9.0}
topBottom | {"wrap":"topBottom","align":"center","dist":6.0}
behind | {"wrap":"behind","x":30.0,"y":12.0}
front | {"wrap":"front","x":30.0,"y":12.0}
crop | {"fx":{"crop":[10.0,20.0,5.0,0.0]}}
rotate | {"fx":{"rotate":30.0}}
flip | {"fx":{"flipH":true,"flipV":true}}
unlocked | {"fx":{"unlocked":true}}
brightness | {"fx":{"brightness":20.0}}
contrast | {"fx":{"contrast":-20.0}}
transparency | {"fx":{"transparency":40.0}}
tone gray | {"fx":{"tone":"gray"}}
tone sepia | {"fx":{"tone":"sepia"}}
tone black | {"fx":{"tone":"black"}}
border | {"fx":{"border":"2pt solid #ff0000"}}
shadow | {"fx":{"shadow":"#808080","shadowDist":4.0}}
form | {"fx":{"form":"round","radius":8.0}}
cut to a shape | {"fx":{"form":"star"}}
cut to a heart | {"fx":{"form":"heart"}}
artistic effect | {"fx":{"effect":"pencilSketch","effectAmount":60.0,"original":"$PNG"}}
background removed | {"fx":{"cutout":{"near":18.0,"soft":1.0,"holes":true,"marks":[{"keep":true,"r":0.02,"points":[[0.5,0.5]]}]},"original":"$PNG"}}
saturation | {"fx":{"saturation":-50.0}}
glow | {"fx":{"glow":"#ffc000","glowSize":5.0}}
reflection | {"fx":{"reflection":30.0}}
key | {"fx":{"key":"#ffffff","keyNear":10.0,"original":"$PNG"}}
by the page | {"wrap":"front","fx":{"relH":"page","relV":"margin","relX":50.0,"relY":60.0,"order":3}}
aligned on the page | {"wrap":"front","fx":{"relH":"page","relV":"page","alignH":"center","alignV":"middle"}}
group | {"fx":{"group":"g1"}}
object | {"wrap":"square","align":"left","float":"left","fx":{"obj":{"contour":"tight","side":"left","margins":[1.0,2.0,3.0,4.0],"pad":[1.0,1.0,1.0,1.0],"at":[5.0,6.0],"byPara":true,"byColumn":true,"overlap":true,"loose":true,"keepSize":true,"locked":true,"lineSpacing":true,"widthBy":"page","heightBy":"page","own":[10.0,10.0],"number":"none","cap":{"side":"top","width":50.0,"gap":4.0,"wide":true,"valign":"middle"},"soft":2.0,"link":"a.png","href":"https://example.com","id":7}}}
missing | {"fx":{"obj":{"missing":true}}}
its own file | {"fx":{"obj":{"file":"data:image/tiff;base64,SUkqAAgAAAA="}}}
an embedded object | {"fx":{"obj":{"ole":"data:application/octet-stream;base64,AAAA"}}}
an embedded file | {"alt":"a b.txt","fx":{"obj":{"ole":"$OLE","asIcon":true}}}
an embedded file shown as it is | {"fx":{"obj":{"ole":"$OLE","oleName":"c.txt","oleProg":"Plan.Sheet.3"}}}
a placed embedded file | {"wrap":"square","align":"left","float":"left","fx":{"obj":{"ole":"$OLE","margins":[1.0,2.0,3.0,4.0]}}}
an embedded file in front | {"wrap":"front","x":20.0,"y":10.0,"fx":{"obj":{"ole":"$OLE"}}}
a film | {"fx":{"obj":{"video":{"src":"https://example.com/v","web":true,"code":"<i>","name":"v.mp4"}}}}
a form field | {"fx":{"obj":{"form":{"kind":"edit","name":"n","label":"l","text":"t","on":true,"off":true,"ink":"#000000","paper":"#ffffff","items":["a"],"letters":{"bold":true},"more":{"a":1}}}}}
a list box | {"fx":{"obj":{"form":{"kind":"list","name":"n","text":"b","items":["a","b"],"multi":true}}}}
a chart | {"graphic":{"kind":"chart","data":{"kind":"column","title":"C","categories":["a","b"],"series":[{"name":"s","values":[1.0,2.0]}]}}}
a drawing | {"graphic":{"kind":"drawing","data":{"box":[0,0,60,40],"strokes":[{"tool":"pen","color":"#ff0000","width":2,"points":[{"x":1,"y":1},{"x":20,"y":20}]}]}}}
decorative text | {"fx":{"obj":{"art":{"text":"WOW","font":"Arial","bold":true,"italic":true,"shape":"wave","align":"center","line":1.2,"spacing":1.0}}}}
"##;

const SHAPES: &str = r##"
rect | {}
ellipse | {"kind":"ellipse"}
star | {"kind":"star"}
line | {"kind":"line"}
text | {"kind":"textbox","text":"inside"}
blocks | {"kind":"textbox","text":"one\ntwo","blocks":[{"type":"paragraph","style":"p","align":"center","inlines":[{"type":"text","text":"one"}]},{"type":"paragraph","style":"p","inlines":[{"type":"text","text":"two","bold":true}]}]}
place | {"float":"right","place":{"wrap":"square","align":"right","x":0.0,"y":0.0,"dist":9.0}}
behind | {"place":{"wrap":"behind","align":"","x":20.0,"y":10.0,"dist":0.0}}
turned | {"fx":{"rotate":45.0,"transparency":30.0,"shadow":"#808080","shadowDist":3.0}}
line and fill | {"fx":{"obj":{"line":{"kind":"dash","cap":"flat","head":"arrow","tail":"diamond","headSize":4,"tailSize":8,"edge":"outer","alpha":20.0},"fill":{"kind":"linear","angle":45.0,"cx":50.0,"cy":50.0,"steps":10,"middle":40,"colors":["#ff0000","#0000ff"],"stops":[0.0,100.0]}}}}
picture fill | {"fx":{"obj":{"fill":{"kind":"picture","src":"$PNG","size":[10.0,10.0],"mode":"tile","brightness":10.0,"contrast":10.0,"tone":"gray","alpha":10.0}}}}
pattern fill | {"fx":{"obj":{"fill":{"kind":"pattern","pattern":"cross","ink":"#ff0000"}}}}
its shadow | {"fx":{"obj":{"cast":{"kind":4,"color":"#808080","dx":3.0,"dy":3.0,"alpha":20.0}}}}
geometry | {"fx":{"obj":{"geo":{"kind":"poly","box":[100.0,50.0],"d":"M0 0L100 0L50 50Z","pts":[[0.0,0.0],[100.0,0.0],[50.0,50.0]],"seg":[1],"round":10,"arc":"pie","attr":3,"ends":[1,2,3,4]}}}}
text direction | {"kind":"textbox","text":"t","fx":{"obj":{"valign":"middle","direction":"vertical"}}}
frame | {"kind":"textbox","text":"t","fx":{"obj":{"frame":true}}}
group | {"kind":"group","fill":"","stroke":"","strokeWidth":0.0,"parts":[{"type":"image","src":"$PNG","width":60.0,"height":40.0,"wrap":"front","x":5.0,"y":5.0},{"type":"shape","kind":"rect","width":20.0,"height":20.0,"fill":"#00ff00","stroke":"#000000","strokeWidth":1.0,"place":{"wrap":"front","align":"","x":60.0,"y":10.0,"dist":0.0}}]}
"##;

const TABLES: &str = r##"
plain | {}
borders none | {"borders":"none"}
borders horizontal | {"borders":"horizontal"}
borders outer | {"borders":"outer"}
align | {"align":"center"}
wrap | {"align":"right","wrap":"square","dist":9.0}
style | {"style":"striped","headerRows":1}
headerRows | {"headerRows":1}
caption | {"caption":"Tab"}
captionBlocks | {"caption":"Tab one","captionBlocks":[{"type":"paragraph","style":"caption","inlines":[{"type":"text","text":"Tab "},{"type":"text","text":"one","bold":true}]}]}
caption below | {"caption":"Tab","x":{"captionSide":"bottom","captionGap":5.0,"captionWidth":90.0,"captionFull":true,"captionValign":"middle"}}
margins | {"x":{"margins":[3.0,8.0,3.0,8.0]}}
spacing | {"x":{"spacing":3.0}}
keepRows | {"x":{"keepRows":true}}
indent | {"x":{"indent":20.0}}
alt | {"x":{"alt":"what it is"}}
look | {"style":"striped","x":{"look":"hb"}}
outer | {"x":{"outer":[1.0,2.0,3.0,4.0]}}
whole | {"x":{"whole":true}}
noRepeat | {"headerRows":1,"x":{"noRepeat":true}}
plainHeads | {"headerRows":1,"x":{"plainHeads":true}}
locked | {"x":{"locked":true,"fixed":true,"tight":true}}
place | {"wrap":"square","x":{"place":{"relH":"page","relV":"para","alignH":"center","alignV":"bottom","x":10.0,"y":12.0,"side":"left","free":true,"overlap":true,"hold":true,"z":2,"gap":3.0,"lead":4.0}}}
place as a letter | {"x":{"place":{"asChar":true,"beside":true,"followed":true,"anchored":true,"lineBelow":true,"leads":true}}}
zones | {"x":{"zones":[{"at":[0,0,1,1],"borders":["1pt solid #ff0000","","",""],"color":"#ffeecc"}]}}
widths | {"widths":[60.0,100.0,200.0]}
"##;

const CELLS: &str = r##"
shading | {"shading":"#ffeecc"}
valign middle | {"valign":"middle"}
valign bottom | {"valign":"bottom"}
borders | {"borders":["2pt solid #ff0000","","none",""]}
margins | {"x":{"margins":[3.0,8.0,3.0,8.0]}}
diagonals | {"x":{"diagonalDown":"1pt solid #ff0000","diagonalUp":"1pt solid #0000ff"}}
direction down | {"x":{"direction":"down"}}
direction up | {"x":{"direction":"up"}}
direction vertical | {"x":{"direction":"vertical"}}
noWrap | {"x":{"noWrap":true}}
pattern | {"shading":"#ffffff","x":{"pattern":"cross","patternColor":"#ff0000"}}
kinds | {"borders":["2pt double #ff0000","","",""],"x":{"kinds":["thinThick","","",""]}}
middle lines | {"x":{"middleH":"1pt solid #ff0000","middleV":"1pt solid #ff0000","bent":true}}
squeeze | {"x":{"squeeze":true}}
gradient | {"x":{"gradient":{"kind":"radial","angle":30.0,"cx":50.0,"cy":50.0,"steps":8.0,"middle":40.0,"colors":["#ff0000","#ffffff"],"stops":[0.0,100.0]}}}
picture behind | {"x":{"picture":{"src":"$PNG","mode":"tile"}}}
name | {"x":{"name":"total","heading":true,"protect":true,"inForm":true}}
"##;

const PAGES: &str = r##"
size | {"width":148.0,"height":210.0}
landscape | {"width":297.0,"height":210.0}
margins | {"marginTop":20.0,"marginBottom":15.0,"marginLeft":30.0,"marginRight":10.0,"headerDistance":8.0,"footerDistance":9.0}
columns | {"columns":2,"columnGap":10.0,"columnLine":true}
startNumber | {"startNumber":5}
vertical | {"vertical":true}
manuscript | {"manuscript":{"cols":20,"rows":20,"color":"#ff0000"}}
gutter | {"x":{"gutter":10.0}}
gutterTop | {"x":{"gutter":10.0,"gutterTop":true}}
facing | {"x":{"facing":true}}
numberFormat | {"x":{"numberFormat":"lower-roman"}}
numberFormat hangul | {"x":{"numberFormat":"hangul"}}
valign | {"x":{"valign":"center"}}
columns of widths | {"columns":2,"x":{"columns":[[100.0,10.0],[49.0,0.0]]}}
column kind and line | {"columns":2,"columnLine":true,"x":{"columnKind":"parallel","columnRuleStyle":"dashed","columnRuleWidth":1.5,"columnRuleColor":"#ff0000"}}
balanced columns | {"columns":3,"x":{"columnKind":"balanced"}}
borders | {"x":{"borders":["1pt solid #ff0000","","1pt solid #ff0000",""],"borderSpace":12.0,"borderText":true,"borderPages":"first"}}
lines | {"x":{"lines":{"step":5,"start":11,"restart":"section","distance":12.0}}}
"##;

const LOOKS: &str = r##"
pageColor | {"pageColor":"#ffeecc"}
watermark | {"watermark":"DRAFT"}
the watermark's look | {"watermark":"DRAFT","x":{"watermark":{"color":"#ff0000","size":90.0,"angle":0.0,"strength":25}}}
pageBorder | {"pageBorder":"1.5pt double #008000"}
font | {"font":"Arial","fontSize":13.0}
theme | {"theme":"ocean"}
lineNumbers | {"lineNumbers":true}
hyphenate | {"hyphenate":true}
picture | {"x":{"picture":"$PNG","pictureFit":"tile","pictureStrength":50,"backgroundPages":"first"}}
pageColor2 | {"pageColor":"#ffeecc","x":{"pageColor2":"#ffffff"}}
master | {"x":{"master":{"all":"<p>under</p>"}}}
notes | {"x":{"notes":{"footFormat":"circled","endFormat":"decimal","footText":"%1)","endText":"(%1)","footStart":3,"endStart":2,"footRestart":"section","footPlace":"end","ruleLength":50.0,"rule":"1pt solid #000000","above":5.0,"below":6.0,"between":7.0}}}
spaces | {"x":{"halfSpaces":true,"listsInText":true}}
"##;

const FIELDS: &str = "page pages date time title author filename seq:Figure:1 xe:Main:Sub ta:1:Smith_v._Jones merge:Name if:Name:=:Ann:yes:no var:Client calc:12|#,##0|=SUM(ABOVE) newnum:page:4 hide:header mergerec mergenext cite:Smi20 bm:spot";

const STYLES: &str = r##"{"styles":[
{"id":"u-note","name":"Note","base":"p","next":"p","kind":"para","font":"Arial","size":9.0,"color":"#336699","bold":true,"italic":true,"underline":true,"align":"center","spaceBefore":6.0,"spaceAfter":4.0,"lineHeight":1.5,"indentLeft":18.0,"indentFirst":12.0,"shading":"#eeeeee","border":"1pt solid #ff0000"},
{"id":"u-term","name":"Term","kind":"char","italic":true,"color":"#990000"}]}"##;
const HEADING: &str = r##"{"styles":[{"id":"h1","font":"Arial","size":30.0,"color":"#112233","bold":false,"italic":true,"align":"center","spaceBefore":10.0,"spaceAfter":5.0,"lineHeight":2.0,"lineRule":"em"}]}"##;

fn cases() -> Vec<Case> {
    let mut out: Vec<Case> = Vec::new();
    let none = json!({});
    let read = |t: &str| -> Value { serde_json::from_str(t).expect("a case") };
    let mut add = |name: &str, doc: Document| out.push(Case { name: name.into(), doc });
    add("plain", doc(vec![line("word")], &none));
    let within = |more: &Value| vec![para(vec![text("a "), with(text("word"), more), text(" z")])];

    for (name, more) in rows(LETTERS) {
        add(&format!("letters: {name}"), doc(within(&more), &none));
    }
    let style = |id: &str, t: &str| with(line(t), &json!({ "style": id }));
    add("a character style", doc(within(&json!({ "x": { "style": "u-term" } })), &read(STYLES)));
    add("a paragraph style", doc(vec![style("u-note", "word")], &read(STYLES)));
    add("a changed heading style", doc(vec![style("h1", "Head")], &read(HEADING)));
    let noted = json!({ "comment": "1" });
    add("a comment", doc(within(&noted), &json!({ "comments": [{ "id": "1", "author": "Ann", "date": "2026-01-02T03:04:00Z", "text": "why?\nso", "done": true, "replies": [{ "author": "Bob", "date": "2026-01-03T03:04:00Z", "text": "because" }] }] })));
    add("a proofreading sign", doc(within(&noted), &json!({ "comments": [{ "id": "1", "author": "Ann", "date": "2026-01-02T03:04:00Z", "sign": "space" }] })));
    for (name, more) in rows(PARAGRAPHS) {
        add(&format!("paragraph: {name}"), doc(vec![with(line("word"), &more)], &none));
    }

    let item = |list: Value, t: &str| with(line(t), &json!({ "list": with(json!({ "ordered": true, "level": 0, "format": "decimal", "start": 1 }), &list) }));
    let bullet = |format: &str| json!({ "ordered": false, "format": format });
    for format in ["decimal", "lower-alpha", "upper-alpha", "lower-roman", "upper-roman", "decimal-leading-zero", "hangul", "hangul-jamo", "circled", "korean-digital", "hanja", "ordinal", "decimal:(%1)"] {
        add(&format!("list: {format}"), doc(vec![item(json!({ "format": format }), "one"), item(json!({ "format": format }), "two")], &none));
    }
    for format in ["disc", "circle", "square", "check", "dash", "arrow", "bullet:★"] {
        add(&format!("list: {format}"), doc(vec![item(bullet(format), "one"), item(bullet(format), "two")], &none));
    }
    add("list: levels", doc(vec![item(json!({}), "one"), item(json!({ "level": 1, "format": "lower-alpha" }), "in"), item(json!({ "level": 2, "ordered": false, "format": "square" }), "deep"), item(json!({}), "two")], &none));
    add("list: start", doc(vec![item(json!({ "start": 5 }), "five"), item(json!({ "start": 5 }), "six")], &none));
    add("list: two lists", doc(vec![item(json!({}), "one"), line("-"), item(json!({}), "one again")], &none));
    let task = |on: bool| with(bullet("disc"), &json!({ "checked": on }));
    add("list: tasks", doc(vec![item(task(true), "done"), item(task(false), "open")], &none));
    add("list: the number's own letters", doc(vec![with(item(json!({}), "one"), &json!({ "x": { "number": "14 700 #ff0000" } }))], &none));
    add("list: a picture as the bullet", doc(vec![item(bullet(&format!("bullet:{PNG}")), "one")], &none));

    let source = json!({ "meta": { "author": "Ann", "variables": [["Client", "Kim"]] }, "citationStyle": "mla", "sources": [{ "tag": "Smi20", "kind": "book", "author": "Smith, Ann", "title": "On", "year": "2020", "publisher": "P", "city": "C", "journal": "J", "volume": "1", "issue": "2", "pages": "3-4", "url": "https://example.com" }] });
    for f in FIELDS.split(' ') {
        let mut inlines = vec![text("a "), field(f), text(" z")];
        if f.starts_with("bm:") {
            inlines.extend([field("bme:spot"), text(" out")]);
        }
        let place = if f.contains("place") { json!({ "bookmark": "place" }) } else { json!({}) };
        add(&format!("field: {}", f.split(':').next().unwrap_or(f)), doc(vec![with(para(inlines), &place)], if f.starts_with("cite:") { &source } else { &none }));
    }
    let entry = |f: &str| para(vec![text("a"), field(f)]);
    add("field: ta", doc(vec![entry("ta:1:Smith v. Jones")], &none));
    add("breaks and tabs", doc(vec![para(vec![text("a"), json!({ "type": "break" }), text("b"), json!({ "type": "tab" }), text("c")])], &none));
    let note = |end: bool| json!({ "type": "note", "id": "1", "endnote": end });
    add("notes", doc(vec![para(vec![text("a"), note(false), text("b"), note(true)])], &json!({ "footnotes": [{ "id": "1", "blocks": [line("foot"), line("more")] }], "endnotes": [{ "id": "1", "blocks": [line("end")] }] })));

    let image = json!({ "type": "image", "src": PNG, "width": 60.0, "height": 40.0 });
    for (name, more) in rows(PICTURES) {
        add(&format!("picture: {name}"), doc(vec![para(vec![text("a "), with(image.clone(), &more), text(" z")])], &none));
    }
    let shape = json!({ "type": "shape", "kind": "rect", "width": 100.0, "height": 50.0, "fill": "#ffcc00", "stroke": "#0000ff", "strokeWidth": 1.5 });
    for (name, more) in rows(SHAPES) {
        add(&format!("shape: {name}"), doc(vec![para(vec![text("a "), with(shape.clone(), &more), text(" z")])], &none));
    }
    let chained = |n: &str, next: &str, t: &str| para(vec![with(shape.clone(), &json!({ "kind": "textbox", "text": t, "name": n, "next": next }))]);
    add("shape: linked text boxes", doc(vec![chained("A", "B", "long text"), chained("B", "", "")], &none));
    let script = json!({ "place": { "wrap": "", "align": "", "x": 0.0, "y": 0.0, "dist": 0.0, "fx": { "obj": { "eq": { "script": "a over b", "size": 12.0, "color": "#ff0000", "font": "F", "version": "60", "base": 60.0, "line": true, "tex": "\\frac{a}{b}", "own": [20.0, 20.0] } } } } });
    for (name, place) in [("in line", json!({})), ("placed", json!({ "place": { "wrap": "square", "align": "left", "x": 0.0, "y": 0.0, "dist": 9.0 } })), ("script", script.clone()), ("linear", { let mut l = script; l["place"]["fx"]["obj"]["eq"]["linear"] = json!(true); l })] {
        add(&format!("equation: {name}"), doc(vec![para(vec![text("a "), with(json!({ "type": "equation", "tex": "\\frac{a}{b}" }), &place), text(" z")])], &none));
    }

    for (name, more) in rows(TABLES) {
        add(&format!("table: {name}"), doc(vec![with(table(), &more)], &none));
    }
    let mut tall = table();
    tall["rows"][1]["height"] = json!(40.0);
    add("row: height", doc(vec![tall], &none));
    let span = |t: &str, across: u32, down: u32| with(cell(t), &json!({ "colspan": across, "rowspan": down }));
    let of = |rows: Value| with(table(), &json!({ "rows": rows }));
    add("cell: merged", doc(vec![of(json!([{ "cells": [span("wide", 2, 1), cell("b")] }, { "cells": [span("high", 1, 2), cell("d"), cell("e")] }, { "cells": [cell("f"), cell("g")] }]))], &none));
    add("cell: merged both ways", doc(vec![of(json!([{ "cells": [span("block", 2, 2), cell("b")] }, { "cells": [cell("c")] }, { "cells": [cell("d"), cell("e"), cell("f")] }]))], &none));
    let mut cells = rows(CELLS);
    cells.push(("several paragraphs", json!({ "blocks": [line("one"), line("two")] })));
    cells.push(("a list", json!({ "blocks": [item(json!({}), "one"), item(json!({}), "two")] })));
    cells.push(("a table in it", json!({ "blocks": [line("over"), table(), line("under")] })));
    cells.push(("a picture", json!({ "blocks": [para(vec![image.clone()])] })));
    for (name, more) in cells {
        let mut t = table();
        merge(&mut t["rows"][1]["cells"][1], &more);
        add(&format!("cell: {name}"), doc(vec![t], &none));
    }

    let kind = |t: &str| json!({ "type": t });
    add("page break", doc(vec![line("a"), kind("pageBreak"), line("b")], &none));
    add("rule", doc(vec![line("a"), kind("rule"), line("b")], &none));
    let toc = |label: &str| json!({ "type": "toc", "levels": 1, "label": label });
    add("contents", doc(vec![json!({ "type": "toc", "levels": 2 }), style("h1", "One"), style("h2", "Two")], &none));
    let figure = |n: u32| with(para(vec![text("Figure "), field(&format!("seq:Figure:{n}")), text(" x")]), &json!({ "style": "caption" }));
    add("contents: figures", doc(vec![figure(1), figure(2), toc("Figure")], &none));
    add("contents: index", doc(vec![entry("xe:Main"), toc(":index")], &none));
    add("contents: bibliography", doc(vec![entry("cite:Smi20"), toc(":bibliography")], &source));
    add("contents: authorities", doc(vec![entry("ta:1:Smith v. Jones"), toc(":authorities")], &none));
    add("linked documents", doc(vec![json!({ "type": "subDoc", "href": "one.docx", "collapsed": true, "state": "missing" }), line("its text"), kind("subDocEnd")], &none));

    // Headers and footers.
    let bands = json!({ "header": [line("head")], "footer": [with(para(vec![text("- "), field("page"), text(" -")]), &json!({ "align": "center" }))] });
    let banded = |more: Value| with(bands.clone(), &more);
    add("header and footer", doc(vec![line("a")], &bands));
    add("first header", doc(vec![line("a")], &banded(json!({ "differentFirst": true, "firstHeader": [line("first")], "firstFooter": [line("first foot")] }))));
    add("first page without", doc(vec![line("a")], &banded(json!({ "differentFirst": true }))));
    add("even header", doc(vec![line("a")], &banded(json!({ "differentOddEven": true, "evenHeader": [line("even")], "evenFooter": [line("even foot")] }))));
    add("header with a table", doc(vec![line("a")], &json!({ "header": [table(), line("x")] })));
    let part = |what: &str, html: &str, t: &str| para(vec![field(&format!("part:{what}:<p>{html}</p>")), text(t)]);
    let section = |page: Value| json!({ "type": "sectionBreak", "page": page });
    add("other header within", doc(vec![line("a"), part("header:both", "two", "b"), line("c")], &bands));
    add("other header from a new page", doc(vec![line("a"), kind("pageBreak"), part("footer:both", "two", "b"), with(part("header:both", "three", "c"), &json!({ "pageBreakBefore": true }))], &bands));
    add("other header of even pages", doc(vec![line("a"), part("header:even", "two", "b"), line("c")], &bands));
    add("other header on the first page", doc(vec![], &banded(json!({ "blocks": [part("header:both", "two", "b"), line("c")] }))));
    add("other header in a later section", doc(vec![line("a"), section(json!({ "columns": 2 })), line("b"), part("header:both", "two", "c"), line("d")], &bands));

    for (name, more) in rows(PAGES) {
        add(&format!("page: {name}"), doc(vec![line("a")], &json!({ "page": more })));
        add(&format!("section: {name}"), doc(vec![line("a"), section(more), line("b")], &none));
    }
    let two = |page: Value| doc(vec![line("a"), section(json!({})), line("b")], &banded(json!({ "page": page })));
    add("section: continuous", two(json!({ "continuous": true, "columns": 2 })));
    add("section: restart", two(json!({ "startNumber": 4, "x": { "restart": true } })));
    add("section: startsOn", two(json!({ "x": { "startsOn": "odd" } })));
    add("section: its own header", two(json!({ "x": { "titlePage": true, "own": { "header": [line("second")], "footer": [line("second foot")], "firstHeader": [line("2 first")], "firstFooter": [line("2 first foot")] } } })));
    add("section: its own master", two(json!({ "x": { "master": { "all": "<p>under two</p>" } } })));
    add("column break", doc(vec![line("a"), kind("columnBreak"), line("b")], &json!({ "page": { "columns": 2 } })));

    // The whole document.
    for (name, more) in rows(LOOKS) {
        add(&format!("look: {name}"), doc(vec![para(vec![text("a"), note(false)])], &json!({ "look": more, "footnotes": [{ "id": "1", "blocks": [line("foot")] }] })));
    }
    let outline = json!({ "look": { "x": { "outline": [{ "format": "upper-roman", "text": "Part %1" }, { "format": "decimal", "text": "%1.%2", "start": 3 }, { "format": "hangul", "text": "%3)" }] } } });
    add("heading numbers", doc(vec![style("h1", "One"), style("h2", "Two"), style("h3", "Three"), style("h2", "Four"), style("h1", "Five")], &outline));
    add("heading numbers: own letters", doc(vec![with(style("h1", "One"), &json!({ "x": { "number": "14 700 #ff0000" } }))], &outline));
    add("heading numbers and lists", doc(vec![style("h1", "One"), item(json!({}), "a"), item(json!({}), "b"), style("h2", "Two")], &outline));
    add("meta", doc(vec![line("a")], &json!({ "meta": { "title": "T", "subject": "S", "author": "A", "keywords": "k, l", "description": "D", "created": "2026-01-02T03:04:05Z", "modified": "2026-02-03T04:05:06Z", "language": "ko", "company": "Firm", "manager": "M", "category": "Kind", "custom": [["Number", "A-1"]], "variables": [["Client", "Kim"]] } })));
    add("mail merge", doc(vec![line("a")], &json!({ "mailMerge": { "kind": "labels", "source": "a.csv", "fields": ["Name"], "records": [["Ann"], ["Bob"]], "excluded": [1], "filters": [{ "field": "Name", "op": "=", "value": "Ann" }, { "field": "Name", "op": "=", "value": "Bob", "or": true }], "current": 1, "layout": "a4-21", "sort": [{ "field": "Name", "descending": true }], "matched": [["firstName", "Name"]] } })));
    add("protection", doc(vec![line("a")], &json!({ "protection": { "mode": "readOnly", "hash": "AAAA", "salt": "BBBB", "spin": 1000 } })));
    add("protection: formatting", doc(vec![line("a")], &json!({ "protection": { "mode": "forms", "formatting": true, "styles": ["p", "h1"] } })));
    add("sources", doc(vec![line("a")], &source));
    out
}

/// The paths where two values differ.
fn differences(a: &Value, b: &Value, at: &str, out: &mut Vec<String>) {
    match (a, b) {
        (Value::Object(x), Value::Object(y)) => {
            let keys: BTreeSet<&String> = x.keys().chain(y.keys()).collect();
            for k in keys {
                differences(x.get(k).unwrap_or(&Value::Null), y.get(k).unwrap_or(&Value::Null), &format!("{at}.{k}"), out);
            }
        }
        (Value::Array(x), Value::Array(y)) if x.len() == y.len() => {
            for (k, (p, q)) in x.iter().zip(y).enumerate() {
                differences(p, q, &format!("{at}[{k}]"), out);
            }
        }
        _ if a == b => {}
        _ => {
            let short = |v: &Value| {
                let s = v.to_string();
                if s.chars().count() > 260 && std::env::var("CASE").is_err() { format!("{}…", s.chars().take(260).collect::<String>()) } else { s }
            };
            out.push(format!("{}: {} → {}", at.trim_start_matches('.'), short(a), short(b)));
        }
    }
}

fn lost(doc: &Document, back: &Document) -> Vec<String> {
    let mut out = Vec::new();
    differences(&serde_json::to_value(doc).unwrap(), &serde_json::to_value(back).unwrap(), "", &mut out);
    out
}

/// What each case loses in a format: written and read without what is kept beside (`own` false: with it).
fn losses(format: &str, own: bool, filter: &str) -> Vec<(String, Vec<String>)> {
    let name = format!("a.{format}");
    let mut out = Vec::new();
    for case in cases().iter().filter(|c| c.name.contains(filter)) {
        let bytes = if own { docscore::export_words(&case.doc, format) } else { docscore::export(&case.doc, format) }.unwrap_or_else(|e| panic!("{format}, {}: {e}", case.name));
        let back = docscore::import(&name, &bytes).unwrap_or_else(|e| panic!("{format}, {}: {e}", case.name));
        let lost = lost(&case.doc, &back);
        if !lost.is_empty() {
            out.push((case.name.clone(), lost));
        }
    }
    out
}

const FORMATS: [&str; 4] = ["rtf", "doc", "odt", "docx"];

/// What a file of ours does not bring back: none but these.
const LOST: [(&str, &str, &str); 1] = [("docx", "linked documents", "the text of a linked document stays in that document's own file")];

#[test]
fn nothing_is_lost() {
    let mut bad = Vec::new();
    for format in FORMATS {
        for (case, lost) in losses(format, false, "") {
            if !LOST.iter().any(|(f, c, _)| *f == format && *c == case) {
                bad.push(format!("{format} | {case} | {}", lost.join("\n        ")));
            }
        }
    }
    assert!(bad.is_empty(), "{} losses:\n{}", bad.len(), bad.join("\n"));
}

/// What says the same in other words: the usual font, the names of notes and comments, a list that starts
/// at 1 and one that says nothing of it, the number a caption shows, the look of the style of notes.
fn usual(line: &str) -> bool {
    let (path, change) = line.split_once(": ").unwrap_or((line, ""));
    path == "look.font"
        || [".id", ".comment"].iter().any(|e| path.ends_with(e))
        || (path.ends_with("list.start") && change == "1 → 0")
        || change.starts_with("\"seq:")
        || (path.ends_with(".date") && change.split(" → ").map(|d| d.trim_end_matches("Z\"").trim_end_matches('"')).collect::<BTreeSet<_>>().len() == 1)
        || (path.contains("notes[") && [".size", ".lineHeight", ".spaceAfter"].iter().any(|e| path.ends_with(e)))
}

/// What these formats have no words for: cases (by how their names begin), the formats, the reason. It is
/// kept beside (keep.rs); other programs see the nearest thing. A case that is said after all has to go.
const KEPT: &[(&str, &str, &str)] = &[
    ("letters: noBold", "rtf doc odt docx", "a paragraph that is not bold has nothing to take back (headings: tests/formatting.rs)"),
    ("letters: noItalic", "rtf doc odt docx", "the same for italics"),
    ("letters: code", "rtf docx", "a font is all that says code"),
    ("letters: ruby", "rtf doc", "no ruby text: the note follows its word in brackets"),
    ("letters: enclose", "rtf doc", "no letters in a shape: the nearest characters"),
    ("letters: stack", "rtf doc", "no letters over each other"),
    ("letters: effect", "rtf doc", "an outline and a shadow are on or off, nothing glows"),
    ("letters: control", "rtf doc", "no content controls: their text"),
    ("letters: control rich", "docx", "a control without a title is read as its text"),
    ("letters: emphasis open", "rtf doc docx", "no hollow marks: the full ones"),
    ("letters: overline", "rtf doc docx", "no line above letters"),
    ("letters: features", "rtf doc", "no font features"),
    ("letters: lang", "doc docx", "the usual languages are on every letter there and say nothing"),
    ("a character style", "rtf doc docx", "the look of a style is read as the letters' own, or its kind is not said"),
    ("a paragraph style", "rtf doc docx", "the look of a style is read as the paragraph's own, or its kind is not said"),
    ("a changed heading style", "rtf doc odt docx", "the look of a style is read as the paragraph's own; lines are not measured by the letters"),
    ("a comment", "doc", "no word for a comment that is settled"),
    ("paragraph: align left", "rtf doc docx", "left is what a paragraph is without a word"),
    ("paragraph: align divide", "rtf doc odt docx", "one way only to spread the letters"),
    ("paragraph: line em", "rtf doc odt docx", "lines are not measured by the letters: an exact height"),
    ("paragraph: line gap", "rtf doc odt docx", "lines are not measured by the letters: a multiple"),
    ("paragraph: breaks", "rtf doc", "no rule of where Korean breaks"),
    ("paragraph: tight", "rtf doc docx", "no narrower spaces"),
    ("paragraph: oneLine", "rtf doc docx", "no paragraph squeezed into one line"),
    ("paragraph: apart", "rtf doc docx", "like borders always join"),
    ("paragraph: latinAnywhere", "rtf doc docx", "no such rule"),
    ("paragraph: collapsed heading", "rtf doc docx", "no word for a heading folded when the file opens (kept beside it)"),
    ("paragraph: pageBreakBefore", "odt", "read as a page break before it"),
    ("paragraph: style intense", "odt docx", "the look of the style is read as the paragraph's own"),
    ("paragraph: style quote", "docx", "the look of the style is read as the paragraph's own"),
    ("paragraph: style c", "docx", "the look of the style is read as the paragraph's own"),
    ("paragraph: style nospacing", "docx", "the look of the style is read as the paragraph's own"),
    ("paragraph: style h", "docx", "the bookmark its contents point to is read as the heading's"),
    ("paragraph: loose heading", "docx", "the bookmark its contents point to is read as the heading's"),
    ("list: the number", "rtf doc docx", "the letters of one number alone have no words"),
    ("list: a picture", "rtf doc", "a round bullet stands for the picture"),
    ("field: cite", "rtf doc odt", "the sources have no place"),
    ("sources", "rtf doc odt", "the sources have no place"),
    ("table: style", "rtf doc", "a style of tables is the look it gives"),
    ("table: look", "rtf doc docx", "a style of tables is the look it gives"),
    ("table: captionBlocks", "rtf doc odt docx", "a caption is a paragraph of plain text"),
    ("table: caption below", "rtf doc docx", "the place of a caption is not said"),
    ("table: alt", "rtf doc", "no words for those who cannot see it"),
    ("table: outer", "rtf doc docx", "room round a table only where text flows round it"),
    ("table: whole", "rtf doc docx", "rows are kept whole, not tables"),
    ("table: noRepeat", "rtf doc docx", "an editor's way of showing heading cells"),
    ("table: plainHeads", "rtf doc docx", "an editor's way of showing heading cells"),
    ("table: locked", "rtf doc docx", "tables are not locked"),
    ("table: place", "rtf doc odt docx", "the finer rules of its place"),
    ("table: zones", "rtf doc docx", "no look over several cells"),
    ("table: borders horizontal", "odt", "the lines are the cells'"),
    ("table: borders outer", "odt", "the lines are the cells'"),
    ("cell: borders", "rtf doc odt docx", "a line is drawn when either cell has one"),
    ("cell: kinds", "rtf doc docx", "the finer kinds of lines"),
    ("cell: middle lines", "rtf doc docx", "no lines through a cell"),
    ("cell: gradient", "rtf doc docx", "one colour or a pattern behind a cell"),
    ("cell: picture behind", "rtf doc docx", "one colour or a pattern behind a cell"),
    ("cell: name", "rtf doc docx", "cells have no names"),
    ("picture: caption", "odt docx", "a caption is a paragraph"),
    ("picture: by the page", "odt docx", "the place is read as measured from the text too"),
    ("picture: a drawing", "odt docx", "its data is read in other words (0 and 0.0), its picture made again"),
    ("picture: behind", "docx", "left is said for an object placed freely"),
    ("picture: front", "docx", "left is said for an object placed freely"),
    ("picture: aligned on the page", "docx", "the side is said twice"),
    ("picture: object", "docx", "the room round it is said side by side"),
    ("picture: a chart", "docx", "without its own data it is a picture (the app writes a live chart)"),
    ("picture: artistic effect", "docx", "the effect is drawn into the picture; its name and strength are ours"),
    ("picture: background removed", "docx", "the background is taken out of the picture; how it was found is ours"),
    ("shape: line", "odt", "a line has no fill"),
    ("shape: place", "odt docx", "the float of an object is its place"),
    ("shape: blocks", "docx", "an empty look is said"),
    ("shape: turned", "docx", "a shape is as clear as its fill"),
    ("shape: group", "docx", "an empty look is said"),
    ("shape: linked text boxes", "docx", "a text box has no fill unless it says so"),
    ("contents: ", "rtf doc odt docx", "only a table of contents has levels"),
    ("contents", "docx", "the bookmark its contents point to is read as the heading's"),
    ("header with a table", "docx", "the parts of the plain grid are said"),
    ("linked documents", "rtf doc odt docx", "the link is a link, its state is found again"),
    ("other header", "rtf doc odt docx", "headers belong to sections: a section that runs on begins there"),
    ("page: manuscript", "rtf", "the size of its letters is read as the document's"),
    ("section: manuscript", "rtf doc odt docx", "squared paper is for the whole document"),
    ("page: gutterTop", "doc", "the gutter is at the side"),
    ("section: gutterTop", "rtf doc docx", "a setting of the whole document"),
    ("section: facing", "rtf doc docx", "a setting of the whole document"),
    ("section: its own master", "rtf doc docx", "no master pages"),
    ("page: margins", "odt", "the place of a header is that of its text, when it has some"),
    ("section: margins", "odt", "the place of a header is that of its text, when it has some"),
    ("page: columns of widths", "odt docx", "the gaps stand in the columns, in whole twips"),
    ("section: columns of widths", "odt docx", "the gaps stand in the columns, in whole twips"),
    ("page: lines", "odt", "line numbers are for the whole document"),
    ("section: lines", "odt", "line numbers are for the whole document"),
    ("look: pageColor", "doc", "the colour of a page is a drawing there"),
    ("look: watermark", "doc", "a watermark is a drawing there"),
    ("look: the watermark", "doc", "a watermark is a drawing there"),
    ("look: theme", "rtf doc docx", "the name of a theme is ours"),
    ("look: picture", "rtf doc", "no picture behind every page"),
    ("look: pageColor2", "rtf doc", "one colour only"),
    ("look: master", "rtf doc", "no master pages"),
    ("look: notes", "rtf doc", "the line above notes and the room round it are not said"),
    ("look: spaces", "rtf doc", "spaces are as wide as the font says"),
    ("heading numbers: own letters", "rtf doc docx", "the letters of one number alone have no words"),
    ("heading numbers", "docx", "the bookmark its contents point to is read as the heading's"),
    ("meta", "rtf doc", "a language is said with its country"),
    ("mail merge", "rtf doc odt docx", "the records are not part of a document"),
    ("protection", "rtf doc", "no salted hash of a password"),
    ("letters: moved", "rtf doc", "a change says it was made, not that it was a move"),
    ("letters: formatting was", "rtf doc", "a change of formatting says who and when, not the formatting before"),
    ("paragraph: look was", "rtf doc", "a change of formatting says who and when, not the formatting before"),
    ("page: column kind and line", "rtf doc docx", "only whether a line runs between columns, not its colour, style or width, nor how columns fill"),
    ("section: column kind and line", "rtf doc docx", "only whether a line runs between columns, not its colour, style or width, nor how columns fill"),
    ("page: balanced columns", "rtf doc docx", "columns are evened by a section break there, not a setting"),
    ("section: balanced columns", "rtf doc docx", "columns are evened by a section break there, not a setting"),
];

#[test]
fn what_the_formats_say_themselves() {
    let only = std::env::var("COVERAGE").unwrap_or_default();
    let filter = std::env::var("CASE").unwrap_or_default();
    let (mut bad, mut met) = (Vec::new(), BTreeSet::new());
    for format in FORMATS.iter().filter(|f| only.is_empty() || only.split(',').any(|o| o == **f)) {
        let all = losses(format, true, &filter);
        let mut count = 0;
        for (case, lost) in &all {
            let lost: Vec<&String> = lost.iter().filter(|l| !usual(l)).collect();
            if lost.is_empty() {
                continue;
            }
            count += 1;
            let line = format!("{format} | {case} | {}", lost.iter().map(|l| l.as_str()).collect::<Vec<_>>().join("\n        "));
            if !only.is_empty() {
                println!("{line}");
            }
            let known: Vec<usize> = (0..KEPT.len()).filter(|k| case.starts_with(KEPT[*k].0) && KEPT[*k].1.split(' ').any(|f| f == *format)).collect();
            if known.is_empty() {
                bad.push(line);
            }
            met.extend(known.into_iter().map(|k| (k, *format)));
        }
        println!("{format}: {count} of {} cases need what is kept beside", cases().len());
    }
    if only.is_empty() && filter.is_empty() {
        for (k, (case, formats, _)) in KEPT.iter().enumerate() {
            bad.extend(formats.split(' ').filter(|f| !met.contains(&(k, *f))).map(|f| format!("{f} | {case} | is said now: take it off the list")));
        }
    }
    assert!(bad.is_empty(), "{} not expected:\n{}", bad.len(), bad.join("\n"));
}

/// Fields no case can set, and why.
const NOT_KEPT: [(&str, &str); 5] = [
    ("password", "a file never holds its own password"),
    ("marks", "flattened into the run: its fields are asked for one by one"),
    ("ownHtml", "only between the editor and the model"),
    ("framed", "what objkeep.rs notes while it writes a format without captions"),
    ("lines", "where the lines stood when the file it was read from was last laid out: no other file has them"),
];

/// A field added to the model needs a case here: without one nobody knows whether the formats keep it.
#[test]
fn every_field_of_the_model_has_a_case() {
    let sources = [include_str!("../src/model.rs"), include_str!("../src/fmtx.rs"), include_str!("../src/objx.rs"), include_str!("../src/pagex.rs"), include_str!("../src/drawx.rs"), include_str!("../src/tablefx.rs")];
    let mut fields = BTreeSet::new();
    for source in sources {
        // (Only the structs that are written into documents.)
        for block in source.replace("\r\n", "\n").split("\n#[derive(").skip(1).filter(|b| b.split(")]").next().is_some_and(|d| d.contains("Serialize")) && !b.contains("pub reading_minutes")) {
            let body = block.split("\n}").next().unwrap_or("");
            let mut skipped = false;
            for line in body.lines().map(str::trim) {
                if line.starts_with("#[serde(skip)]") {
                    skipped = true;
                } else if let Some((name, _)) = line.strip_prefix("pub ").and_then(|l| l.split_once(':')).filter(|(n, _)| n.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')) {
                    if !std::mem::take(&mut skipped) {
                        let mut words = name.split('_');
                        let first = words.next().unwrap_or("").to_string();
                        fields.insert(words.fold(first, |a, w| a + &w[..1].to_uppercase() + &w[1..]));
                    }
                }
            }
        }
    }
    fn set(v: &Value, out: &mut BTreeSet<String>) {
        match v {
            Value::Object(o) => {
                for (k, v) in o {
                    let empty = match v {
                        Value::Null | Value::Bool(false) => true,
                        Value::String(s) => s.is_empty(),
                        Value::Array(a) => a.is_empty(),
                        Value::Object(o) => o.is_empty(),
                        Value::Number(n) => n.as_f64() == Some(0.0),
                        _ => false,
                    };
                    if !empty {
                        out.insert(k.clone());
                    }
                    set(v, out);
                }
            }
            Value::Array(a) => a.iter().for_each(|v| set(v, out)),
            _ => {}
        }
    }
    let mut seen = BTreeSet::new();
    cases().iter().for_each(|c| set(&serde_json::to_value(&c.doc).unwrap(), &mut seen));
    let missing: Vec<&String> = fields.iter().filter(|f| !seen.contains(*f) && !NOT_KEPT.iter().any(|(n, _)| n == f)).collect();
    assert!(fields.len() > 200, "only {} fields found", fields.len());
    assert!(missing.is_empty(), "fields without a case: {missing:?}");
}
