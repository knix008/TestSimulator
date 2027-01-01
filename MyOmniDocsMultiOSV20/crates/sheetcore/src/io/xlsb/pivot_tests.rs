//! Pivot tables in binary parts. This program writes them beside the records only, so the parts are made here, record
//! by record as the published format describes them, out of the XML parts.

use super::formula::{err_code, Book, Tokens, Want, Where};
use super::names::number_of;
use super::pivot::{AXES, CONTAINS, FILTERS, FUNCTIONS, GROUPS, ITEMS, SHOWN_AS, SHOWN_AS_14, STYLE, SUBTOTALS};
use super::records::{Body, Part};
use super::write::filter;
use super::{from_xlsx, read};
use crate::addr::Rect;
use crate::util::{attr, child, children, descendant, parse_xml, Node, ZipIn, ZipOut};
use crate::value::ErrKind;

fn int(n: Node, k: &str, usual: i64) -> i64 {
    attr(n, k).map_or(usual, |v| v.parse().unwrap_or_else(|_| i64::from(v == "true")))
}
fn real(n: Node, k: &str) -> f64 {
    attr(n, k).and_then(|v| v.parse().ok()).unwrap_or(0.0)
}
fn area(b: Body, r: &Rect) -> Body {
    b.u32(r.r1).u32(r.r2).u32(r.c1).u32(r.c2)
}
fn at(list: &[&str], k: &str) -> u32 {
    list.iter().position(|x| *x == k).unwrap_or_else(|| panic!("{k}")) as u32
}
/// Year, month, day, hour, minute, second.
fn time(t: &str) -> [u32; 6] {
    let mut p = t.split(['-', 'T', ':']).map(|x| x.parse().unwrap());
    std::array::from_fn(|_| p.next().unwrap_or(0))
}
fn moment(b: Body, t: &str) -> Body {
    let d = time(t);
    b.u16(d[0] as u16).u16(d[1] as u16).u8(d[2] as u8).u8(d[3] as u8).u8(d[4] as u8).u8(d[5] as u8)
}
fn serial(t: &str) -> f64 {
    let d = time(t);
    crate::dates::serial(d[0] as i64, d[1] as i64, d[2] as i64).unwrap() + (d[3] * 3600 + d[4] * 60 + d[5]) as f64 / 86_400.0
}

fn item(p: &mut Part, n: Node) {
    let v = attr(n, "v").unwrap_or("");
    let (id, b) = match n.tag_name().name() {
        "m" => (20, Body::new()),
        "n" => (21, Body::new().f64(v.parse().unwrap())),
        "b" => (22, Body::new().u8(v.parse().unwrap())),
        "e" => (23, Body::new().u8(err_code(ErrKind::parse(v).unwrap()))),
        "s" => (24, Body::new().text(v)),
        "d" => (25, moment(Body::new(), v)),
        "x" => (26, Body::new().u32(v.parse().unwrap())),
        t => panic!("{t}"),
    };
    // Calculated items are said with more: that they are, no caption, no properties.
    if int(n, "f", 0) == 1 {
        p.add(if id == 20 { 27 } else { id + 7 }.min(32), b.u16(2).u32(0));
    } else {
        p.add(id, b);
    }
}

fn elements<'a, 'i>(n: Node<'a, 'i>) -> Vec<Node<'a, 'i>> {
    n.children().filter(|x| x.is_element()).collect()
}

/// The formula of a calculated field or item: the names in it are numbers of the records behind it.
fn formula(text: &str, names: &[String]) -> (Tokens, Vec<usize>) {
    let mut t = text.to_string();
    let mut used = Vec::new();
    for (i, n) in names.iter().enumerate().filter(|n| !n.1.is_empty()) {
        if t.contains(n.as_str()) {
            t = t.replace(n.as_str(), &format!("{}", 40_000 + used.len()));
            used.push(i);
        }
    }
    let mut k = Book::default().tokens(&t, Where::cell(0), Want::Value).unwrap();
    for i in 0..used.len() {
        let number = (40_000 + i as u16).to_le_bytes();
        let from = k.rgce.windows(3).position(|w| w == [0x1E, number[0], number[1]]).unwrap();
        k.rgce.splice(from..from + 3, [0x18, 0x1D, i as u8, 0, 0, 0]);
    }
    (k, used)
}

fn rule(p: &mut Part, n: Node) {
    p.add(247, Body::new().u32(u32::MAX).u8(1).u8(0x10).u8(0).u8(0));
    let refs: Vec<Node> = descendant(n, "references").map(|r| children(r, "reference").collect()).unwrap_or_default();
    p.add(249, Body::new().u32(refs.len() as u32));
    for r in refs {
        let items: Vec<Node> = children(r, "x").collect();
        p.add(251, Body::new().u32(int(r, "field", 0) as u32).u32(items.len() as u32).u16(1).u8(0));
        for i in items {
            p.add(382, Body::new().u32(int(i, "v", 0) as u32));
            p.mark(383);
        }
        p.mark(252);
    }
    p.mark(250);
    p.mark(248);
}

fn cache(root: Node) -> Vec<u8> {
    let mut p = Part::default();
    let on_load = int(root, "refreshOnLoad", 0) as u8;
    p.add(179, Body::new().u8(6).u8(3).u8(6).u8(1 | on_load << 2 | 0x10).u32(u32::MAX).f64(45_000.0).u8(3).u32(int(root, "recordCount", 0) as u32).text("Who").text(attr(root, "id").unwrap()));
    p.add(185, Body::new().u32(0).u32(0));
    let w = descendant(root, "worksheetSource").unwrap();
    p.add(187, area(Body::new().u8(0).u8(0).u8(2).text(attr(w, "sheet").unwrap()), &Rect::parse(attr(w, "ref").unwrap()).unwrap()));
    p.mark(188);
    p.mark(186);
    let fields: Vec<Node> = children(child(root, "cacheFields").unwrap(), "cacheField").collect();
    let names: Vec<String> = fields.iter().map(|f| attr(*f, "name").unwrap().to_string()).collect();
    let shared = |f: Node| -> Vec<String> { child(f, "sharedItems").map(elements).unwrap_or_default().iter().map(|n| attr(*n, "v").unwrap_or("").to_string()).collect() };
    p.add(181, Body::new().u32(fields.len() as u32));
    for f in &fields {
        let made = attr(*f, "formula").map(|t| formula(t, &names));
        let flags = (int(*f, "databaseField", 1) as u16) << 2 | u16::from(made.is_some()) << 8;
        let b = Body::new().u16(flags).u32(int(*f, "numFmtId", 0) as u32).u16(0).u32(0).u32(0).u32(0).text(attr(*f, "name").unwrap());
        match made {
            Some((t, used)) => {
                p.add(183, b.formula(&t));
                p.add(253, Body::new().u32(used.len() as u32));
                for i in used {
                    p.add(255, Body::new().u32(i as u32).u8(255).u8(0));
                    p.mark(256);
                }
                p.mark(254);
            }
            None => p.add(183, b),
        }
        if let Some(s) = child(*f, "sharedItems") {
            let usual = |k: &str| i64::from(matches!(k, "SemiMixedTypes" | "NonDate" | "String"));
            let mut flags = 0;
            CONTAINS.iter().enumerate().for_each(|(i, k)| flags |= (int(s, &format!("contains{k}"), usual(k)) as u16) << i);
            let ends = [("minDate", "maxDate"), ("minValue", "maxValue")].into_iter().find(|e| attr(s, e.0).is_some());
            let mut b = Body::new().u16(flags | u16::from(ends.is_some()) << 8).u32(elements(s).len() as u32);
            if let Some((lo, hi)) = ends {
                let v = |k: &str| if k.ends_with("Date") { serial(attr(s, k).unwrap()) } else { real(s, k) };
                b = b.f64(v(lo)).f64(v(hi));
            }
            p.add(189, b);
            // Texts alone come all in one record.
            let list = elements(s);
            if list.len() > 1 && list.iter().all(|n| n.tag_name().name() == "s" && int(*n, "f", 0) == 0) {
                p.add(191, list.iter().fold(Body::new().u16(2).u32(list.len() as u32), |b, n| b.text(attr(*n, "v").unwrap())));
                p.mark(192);
            } else {
                list.into_iter().for_each(|n| item(&mut p, n));
            }
            p.mark(190);
        }
        if let Some(g) = child(*f, "fieldGroup") {
            p.add(219, Body::new().u32(int(g, "par", -1) as u32).u32(int(g, "base", -1) as u32));
            if let Some(r) = child(g, "rangePr") {
                let by = attr(r, "groupBy").unwrap_or("range");
                let dates = by != "range";
                let end = |a: &str, b: &str| if dates { serial(attr(r, b).unwrap()) } else { real(r, a) };
                let flags = int(r, "autoStart", 1) as u8 | (int(r, "autoEnd", 1) as u8) << 1 | u8::from(dates) << 2;
                p.add(223, Body::new().u8(at(&GROUPS, by) as u8).u8(flags).f64(end("startNum", "startDate")).f64(end("endNum", "endDate")).f64(attr(r, "groupInterval").map_or(1.0, |v| v.parse().unwrap())));
                p.mark(224);
            }
            if let Some(d) = child(g, "discretePr") {
                p.add(225, Body::new().u32(elements(d).len() as u32));
                elements(d).into_iter().for_each(|n| item(&mut p, n));
                p.mark(226);
            }
            if let Some(d) = child(g, "groupItems") {
                p.add(221, Body::new().u32(elements(d).len() as u32));
                elements(d).into_iter().for_each(|n| item(&mut p, n));
                p.mark(222);
            }
            p.mark(220);
        }
        p.mark(184);
    }
    p.mark(182);
    if let Some(list) = child(root, "calculatedItems") {
        p.add(243, Body::new().u32(elements(list).len() as u32));
        for c in elements(list) {
            let f = int(descendant(c, "reference").unwrap(), "field", 0) as usize;
            let (t, used) = formula(attr(c, "formula").unwrap(), &shared(fields[f]));
            p.add(245, Body::new().u32(0).formula(&t));
            rule(&mut p, c);
            p.add(253, Body::new().u32(used.len() as u32));
            for i in used {
                p.add(255, Body::new().u32(u32::MAX).u8(255).u8(0));
                p.add(257, Body::new().u32(1));
                p.add(259, Body::new().u8(0).u32(f as u32).u32(i as u32));
                p.mark(260);
                p.mark(258);
                p.mark(256);
            }
            p.mark(254);
            p.mark(246);
        }
        p.mark(244);
    }
    p.mark(180);
    p.0
}

/// The records; a row every two as values of their own.
fn rows(root: Node) -> Vec<u8> {
    let mut p = Part::default();
    let list = elements(root);
    p.add(193, Body::new().u32(list.len() as u32));
    for (i, r) in list.into_iter().enumerate() {
        if i % 2 == 1 {
            p.mark(34);
            elements(r).into_iter().for_each(|n| item(&mut p, n));
            continue;
        }
        let row = elements(r).into_iter().fold(Body::new(), |b, n| {
            let v = attr(n, "v").unwrap_or("");
            match n.tag_name().name() {
                "x" => b.u32(v.parse().unwrap()),
                "n" => b.f64(v.parse().unwrap()),
                "d" => moment(b, v),
                _ => b.text(v),
            }
        });
        p.add(33, row);
    }
    p.mark(194);
    p.0
}

fn table(t: Node) -> Vec<u8> {
    let mut p = Part::default();
    let on = |n: Node, k: &str, usual: bool, i: u32| ((int(n, k, i64::from(usual)) != 0) as u32) << i;
    let f = on(t, "showError", false, 9) | on(t, "showMissing", true, 10) | on(t, "rowGrandTotals", true, 13) | on(t, "colGrandTotals", true, 14) | 1 << 19;
    let g = on(t, "compact", true, 0) | on(t, "outline", false, 1) | on(t, "outlineData", false, 2) | on(t, "compactData", true, 3);
    let g = g | u32::from(attr(t, "errorCaption").is_none()) << 6 | u32::from(attr(t, "missingCaption").is_none()) << 7;
    let axis = if int(t, "dataOnRows", 0) != 0 { 1 } else { 2 };
    let b = Body::new().u8(6).u8(1).u16(0).u32(f).u32(g).u8(axis).u8(0).u8(6).u8(3).u32(u32::MAX).u16(1).u16(0).u32(0).u32(int(t, "cacheId", 0) as u32);
    let b = b.text(attr(t, "name").unwrap()).text(attr(t, "dataCaption").unwrap());
    p.add(280, ["errorCaption", "missingCaption"].iter().filter_map(|k| attr(t, k)).fold(b, |b, v| b.text(v)));
    let l = child(t, "location").unwrap();
    let r = Rect::parse(attr(l, "ref").unwrap()).unwrap();
    p.add(314, area(Body::new(), &r).u32(r.r1 + 1).u32(r.r1 + int(l, "firstDataRow", 1) as u32).u32(r.c1 + int(l, "firstDataCol", 1) as u32).u32(int(l, "rowPageCount", 0) as u32).u32(int(l, "colPageCount", 0) as u32));
    p.mark(313);
    let fields = elements(child(t, "pivotFields").unwrap());
    p.add(287, Body::new().u32(fields.len() as u32));
    for n in fields {
        let totals = SUBTOTALS.iter().enumerate().fold(on(n, "defaultSubtotal", true, 0), |v, (i, k)| v | on(n, k, false, i as u32 + 1));
        let axes = attr(n, "axis").map_or(0, |a| number_of(AXES, a).unwrap()) | on(n, "dataField", false, 3);
        let more = on(n, "compact", true, 4) | u32::from(attr(n, "name").is_some()) << 5;
        let sort = match attr(n, "sortType") {
            Some("ascending") => 3 << 12,
            Some("descending") => 1 << 12,
            _ => 1 << 13,
        };
        let looks = 0x1F | on(n, "showAll", true, 5) | on(n, "outline", true, 6) | on(n, "insertBlankRow", false, 7) | on(n, "subtotalTop", true, 8) | on(n, "multipleItemSelectionAllowed", false, 19) | sort;
        let b = Body::new().u8(axes as u8).u16(totals as u16).u8(more as u8).u32(int(n, "numFmtId", 0) as u32).u32(looks).u32(10).u32(u32::MAX);
        p.add(285, attr(n, "name").into_iter().fold(b, |b, v| b.text(v)));
        if let Some(list) = child(n, "items") {
            p.add(283, Body::new().u32(elements(list).len() as u32));
            for i in elements(list) {
                let f = on(i, "h", false, 0) | u32::from(attr(i, "sd") == Some("0")) << 1 | on(i, "f", false, 2) | on(i, "m", false, 3);
                p.add(282, Body::new().u8(at(&ITEMS, attr(i, "t").unwrap_or("data")) as u8).u16(f as u16).u32(int(i, "x", -1) as u32));
                p.mark(281);
            }
            p.mark(284);
        }
        if let Some(s) = child(n, "autoSortScope") {
            p.mark(459);
            rule(&mut p, s);
            p.mark(460);
        }
        if let Some(e) = child(n, "extLst") {
            assert!(e.descendants().any(|x| attr(x, "fillDownLabels") == Some("1")));
            p.add(35, Body::new().u32(0));
            p.add(1061, Body::new().u32(0).u32(1).u32(0));
            p.mark(36);
        }
        p.mark(286);
    }
    p.mark(288);
    for (tag, id) in [("rowFields", 309), ("colFields", 311)] {
        if let Some(l) = child(t, tag) {
            let list = elements(l);
            p.add(id, list.iter().fold(Body::new().u32(list.len() as u32), |b, n| b.u32(int(*n, "x", 0) as u32)));
            p.mark(id + 1);
        }
    }
    if let Some(l) = child(t, "pageFields") {
        p.add(291, Body::new().u32(elements(l).len() as u32));
        for n in elements(l) {
            p.add(289, Body::new().u32(int(n, "fld", 0) as u32).u32(int(n, "item", 0x10_00FE) as u32).u32(u32::MAX).u8(0));
            p.mark(290);
        }
        p.mark(292);
    }
    if let Some(l) = child(t, "dataFields") {
        p.add(295, Body::new().u32(elements(l).len() as u32));
        for n in elements(l) {
            let show = at(&SHOWN_AS, attr(n, "showDataAs").unwrap_or("normal"));
            let how = at(&FUNCTIONS, attr(n, "subtotal").unwrap_or("sum"));
            p.add(293, Body::new().u32(int(n, "fld", 0) as u32).u32(how).u32(show).u32(int(n, "baseField", 0) as u32).u32(int(n, "baseItem", 0) as u32).u32(int(n, "numFmtId", 0) as u32).u8(1).text(attr(n, "name").unwrap()));
            if let Some(s) = n.descendants().find_map(|x| attr(x, "pivotShowAs")) {
                p.add(35, Body::new().u32(0));
                p.add(1044, Body::new().u32(0).u32(9 + at(&SHOWN_AS_14, s)).u32(u32::MAX).u8(0));
                p.mark(36);
            }
            p.mark(294);
        }
        p.mark(296);
    }
    let s = child(t, "pivotTableStyleInfo").unwrap();
    let flags = STYLE.iter().enumerate().fold(0, |v, (i, k)| v | on(s, k, false, i as u32 + 1));
    p.add(513, Body::new().u16(flags as u16).maybe(attr(s, "name")));
    if let Some(l) = child(t, "filters") {
        p.add(599, Body::new().u32(elements(l).len() as u32));
        for n in elements(l) {
            let texts: Vec<Option<&str>> = ["name", "description", "stringValue1", "stringValue2"].iter().map(|k| attr(n, k)).collect();
            let has = texts.iter().enumerate().fold(0, |v, (i, t)| v | u16::from(t.is_some()) << i);
            let kind = at(&FILTERS, attr(n, "type").unwrap()) + 1;
            let b = Body::new().u32(int(n, "fld", 0) as u32).u32(u32::MAX).u32(kind).u32(0).u32(int(n, "id", 0) as u32).u32(int(n, "iMeasureFld", -1) as u32).u32(u32::MAX).u16(has);
            p.add(601, texts.into_iter().flatten().fold(b, |b, t| b.text(t)));
            filter(&mut p, child(n, "autoFilter").unwrap());
            p.mark(602);
        }
        p.mark(600);
    }
    p.mark(315);
    p.0
}

/// A binary workbook with the pivot tables of an .xlsx package in binary parts, and nothing beside them.
fn sample(xlsx: &[u8]) -> Vec<u8> {
    let mut from = ZipIn::open(xlsx).unwrap();
    let mut plain = ZipIn::open(&from_xlsx(xlsx).unwrap()).unwrap();
    let mut out = ZipOut::new();
    let bins = |t: String| t.replace(".xml\"", ".bin\"");
    for name in plain.names().into_iter().filter(|n| !n.starts_with("myomnidocs/") && !n.contains("_rels/sheet")) {
        out.add(&name, &plain.bytes(&name).unwrap(), false).unwrap();
    }
    for name in from.names() {
        let pivot = name.starts_with("xl/pivot");
        if name.ends_with(".rels") && (pivot || name.contains("_rels/sheet")) {
            out.add_text(&name.replace(".xml.rels", ".bin.rels"), &bins(from.text(&name).unwrap())).unwrap();
        } else if pivot {
            let t = from.text(&name).unwrap();
            let xml = parse_xml(&t).unwrap();
            let root = xml.root_element();
            let data = match root.tag_name().name() {
                "pivotCacheDefinition" => cache(root),
                "pivotCacheRecords" => rows(root),
                _ => table(root),
            };
            out.add(&name.replace(".xml", ".bin"), &data, false).unwrap();
        }
    }
    out.finish().unwrap()
}

/// Every setting of a pivot table comes out of the records.
#[test]
fn pivot_tables_in_records() {
    let mut bad = Vec::new();
    for (what, p) in crate::io::pivot_tests::settings() {
        let wb = crate::io::pivot_tests::made(&p);
        let file = sample(&crate::io::xlsx::write(&wb).unwrap());
        let back = read(&file).unwrap_or_else(|e| panic!("{what}: {e}"));
        let text = crate::io::pivot_tests::text;
        let (want, got) = (text(&wb.doc.sheets[0].pivots[0]), back.doc.sheets[0].pivots.iter().map(text).collect::<Vec<_>>());
        if got != [want.clone()] {
            bad.push(format!("{what}:\n  {want}\n  {}", got.join("\n")));
        }
    }
    assert!(bad.is_empty(), "{}", bad.join("\n"));
}

/// The data is in another file: the records of the cache stand in for it, rows of either kind.
#[test]
fn records_of_a_cache() {
    let wb = crate::io::pivot_tests::made(&serde_json::json!({}));
    let x = crate::io::xlsx::write(&wb).unwrap();
    let mut zip = ZipIn::open(&sample(&x)).unwrap();
    let mut out = ZipOut::new();
    for name in zip.names() {
        let mut data = zip.bytes(&name).unwrap();
        if name.ends_with("pivotCacheDefinition1.bin") {
            // "in another file" and its relation, which is nothing but a text here.
            let sheet = Body::new().u8(0).u8(0).u8(2).text("Sheet1").0;
            let at = data.windows(sheet.len()).position(|w| w == sheet).unwrap();
            let more = Body::new().u8(0).u8(0).u8(3).text("Sheet1").text("rId9").0;
            data[at - 1] += (more.len() - sheet.len()) as u8;
            data.splice(at..at + sheet.len(), more);
        }
        out.add(&name, &data, false).unwrap();
    }
    let l = read(&out.finish().unwrap()).unwrap();
    assert_eq!(l.doc.sheets[0].pivots[0].source, "PivotData!A1:E6");
    for (at, c) in &wb.doc.sheets[0].cells {
        if at.0 < 6 && at.1 < 5 {
            let there = l.doc.sheets[1].cells.get(at).map(|c| crate::pivot::item_text(&c.value)).unwrap_or_default();
            assert_eq!(there, crate::pivot::item_text(&c.value), "{at:?}");
        }
    }
}

/// The example the format's description prints value by value.
#[test]
fn the_published_example() {
    let mut p = Part::default();
    p.add(179, Body::new().u8(3).u8(3).u8(3).u8(0x11).u32(u32::MAX).f64(f64::from_bits(0x40E3_5575_8E27_E5E8)).u8(3).u32(44).text("John Smith").text("rId1"));
    p.add(185, Body::new().u32(0).u32(0));
    p.add(187, Body::new().u8(0).u8(0).u8(2).text("Source Data").u32(0).u32(44).u32(0).u32(4));
    for (name, flags, n) in [("CustomerName", 0x9u16, 5), ("UnitPrice", 0x142, 0)] {
        p.add(183, Body::new().u16(4).u32(0).u16(0).u32(0).u32(0).u32(0).text(name));
        let b = Body::new().u16(flags).u32(n);
        p.add(189, if flags & 0x100 != 0 { b.f64(2.5).f64(55.0) } else { b });
        if n > 0 {
            p.add(24, Body::new().text("Great Lakes Food Market"));
            p.add(24, Body::new().text("Great Lakes"));
        }
        p.mark(190);
        p.mark(184);
    }
    let (xml, kinds) = super::pivot::cache(&p.0);
    for part in ["<worksheetSource ref=\"A1:E45\" sheet=\"Source Data\"/>", "recordCount=\"44\"", "containsSemiMixedTypes=\"1\"", "minValue=\"2.5\" maxValue=\"55\"", "<s v=\"Great Lakes Food Market\"/>"] {
        assert!(xml.contains(part), "{part} not in {xml}");
    }
    let mut p = Part::default();
    p.add(33, Body::new().u32(0).f64(f64::from_bits(0x4004_0000_0000_0000)));
    assert!(super::pivot::rows(&p.0, &kinds).contains("<r><x v=\"0\"/><n v=\"2.5\"/></r>"));
    // The table: the bits of the example, a byte at a time.
    let mut p = Part::default();
    p.add(280, Body::new().u8(3).u8(0xA1).u16(0x0080).u32(0x200B_65E0).u32(0x0000_02DF).u8(2).u8(0).u8(3).u8(3).u32(u32::MAX).u16(1).u16(0).u32(0).u32(0x41).text("OrdersPivotTable").text("Values"));
    let t = super::pivot::table(&p.0);
    for part in ["name=\"OrdersPivotTable\" cacheId=\"65\" dataOnRows=\"0\" dataCaption=\"Values\"", "rowGrandTotals=\"1\" colGrandTotals=\"1\" compact=\"1\" outline=\"1\" outlineData=\"1\" compactData=\"1\""] {
        assert!(t.contains(part), "{part} not in {t}");
    }
}
