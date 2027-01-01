use super::*;
use serde_json::json;

fn wb_with(cells: &[(&str, &str)]) -> Workbook {
    crate::eval::testutil::doc(cells)
}

fn run(wb: &mut Workbook, ops: Json) -> Res<Effects> {
    let list = ops.as_array().cloned().unwrap_or_else(|| vec![ops.clone()]);
    let before = wb.doc.clone();
    let fx = apply(wb, &list)?;
    if fx.undoable {
        wb.push_undo("test", before);
    }
    Ok(fx)
}

fn val(wb: &Workbook, a: &str) -> Value {
    let (r, c) = crate::addr::parse_cell(a).unwrap();
    wb.doc.sheets[0].value(r, c).clone()
}

fn input(wb: &Workbook, a: &str) -> String {
    let (r, c) = crate::addr::parse_cell(a).unwrap();
    wb.doc.sheets[0].get(r, c).map(|c| c.input.clone()).unwrap_or_default()
}

fn disp(wb: &Workbook, a: &str) -> String {
    let (r, c) = crate::addr::parse_cell(a).unwrap();
    wb.display(0, r, c)
}

#[test]
fn set_and_undo_redo() {
    let mut wb = wb_with(&[("A1", "1"), ("A2", "=A1*2")]);
    run(&mut wb, json!({"op":"set","sheet":0,"r":0,"c":0,"input":"5"})).unwrap();
    assert_eq!(val(&wb, "A2"), Value::Num(10.0));
    run(&mut wb, json!({"op":"set","sheet":0,"r":0,"c":0,"input":"7"})).unwrap();
    assert_eq!(val(&wb, "A2"), Value::Num(14.0));
    assert!(wb.undo());
    assert_eq!(val(&wb, "A2"), Value::Num(10.0));
    assert!(wb.undo());
    assert_eq!(val(&wb, "A2"), Value::Num(2.0));
    assert!(wb.redo());
    assert_eq!(val(&wb, "A2"), Value::Num(10.0));
    // A failing batch changes nothing.
    assert!(run(&mut wb, json!([{"op":"set","sheet":0,"r":0,"c":0,"input":"9"},{"op":"set","sheet":0,"r":0,"c":1,"input":"=SUM("}])).is_err());
    assert_eq!(val(&wb, "A1"), Value::Num(5.0));
    // Recalculation after undo still works incrementally.
    run(&mut wb, json!({"op":"set","sheet":0,"r":0,"c":0,"input":"3"})).unwrap();
    assert_eq!(val(&wb, "A2"), Value::Num(6.0));
}

#[test]
fn insert_delete_rows_and_cols() {
    let mut wb = wb_with(&[("A1", "1"), ("A2", "2"), ("A3", "3"), ("B1", "=SUM(A1:A3)"), ("C1", "=A3*10")]);
    run(&mut wb, json!({"op":"insertRows","sheet":0,"at":1,"count":2})).unwrap();
    assert_eq!(input(&wb, "B1"), "=SUM(A1:A5)");
    assert_eq!(input(&wb, "C1"), "=A5*10");
    assert_eq!(val(&wb, "A5"), Value::Num(3.0));
    assert_eq!(val(&wb, "B1"), Value::Num(6.0));
    run(&mut wb, json!({"op":"deleteRows","sheet":0,"at":4,"count":1})).unwrap();
    assert_eq!(input(&wb, "C1"), "=#REF!*10");
    assert_eq!(val(&wb, "C1"), Value::Err(crate::value::ErrKind::Ref));
    assert_eq!(input(&wb, "B1"), "=SUM(A1:A4)");
    assert_eq!(val(&wb, "B1"), Value::Num(3.0));
    run(&mut wb, json!({"op":"insertCols","sheet":0,"at":0,"count":1})).unwrap();
    assert_eq!(input(&wb, "C1"), "=SUM(B1:B4)");
    run(&mut wb, json!({"op":"deleteCols","sheet":0,"at":0,"count":1})).unwrap();
    assert_eq!(input(&wb, "B1"), "=SUM(A1:A4)");
    run(&mut wb, json!({"op":"insertCells","sheet":0,"range":"A1:A1","shift":"down"})).unwrap();
    assert_eq!(val(&wb, "A2"), Value::Num(1.0));
    assert_eq!(input(&wb, "B1"), "=SUM(A2:A5)");
    run(&mut wb, json!({"op":"deleteCells","sheet":0,"range":"A1:A1","shift":"up"})).unwrap();
    assert_eq!(val(&wb, "A1"), Value::Num(1.0));
    assert_eq!(input(&wb, "B1"), "=SUM(A1:A4)");
}

#[test]
fn rows_move_settings() {
    let mut wb = wb_with(&[("A5", "x")]);
    {
        let s = wb.doc.sheet_mut(0);
        s.merges.push(Rect::new(4, 0, 5, 1));
        s.row_heights.insert(4, 40.0);
        s.hidden_rows.insert(6);
    }
    run(&mut wb, json!({"op":"insertRows","sheet":0,"at":0,"count":1})).unwrap();
    let s = &wb.doc.sheets[0];
    assert_eq!(s.merges[0], Rect::new(5, 0, 6, 1));
    assert_eq!(s.row_heights.get(&5), Some(&40.0));
    assert!(s.hidden_rows.contains(&7));
}

#[test]
fn fill_series() {
    let mut wb = wb_with(&[
        ("A1", "1"),
        ("A2", "3"),
        ("B1", "Mon"),
        ("C1", "월요일"),
        ("D1", "Item 1"),
        ("E1", "2026-12-30"),
        ("F1", "=A1*10"),
        ("G1", "Jan"),
        ("H1", "x"),
        ("I1", "1월"),
        ("J1", "Q3"),
    ]);
    run(&mut wb, json!({"op":"fill","sheet":0,"from":"A1:J1","to":"A1:J5"})).unwrap();
    // A: from one number copies; the first row of column A has 1 then 3 below would be overwritten.
    assert_eq!(disp(&wb, "B2"), "Tue");
    assert_eq!(disp(&wb, "B5"), "Fri");
    assert_eq!(disp(&wb, "C2"), "화요일");
    assert_eq!(disp(&wb, "D3"), "Item 3");
    assert_eq!(disp(&wb, "E3"), "2027-01-01");
    assert_eq!(input(&wb, "F3"), "=A3*10");
    assert_eq!(disp(&wb, "G5"), "May");
    assert_eq!(disp(&wb, "H4"), "x");
    assert_eq!(disp(&wb, "I5"), "5월");
    assert_eq!(disp(&wb, "J3"), "Q1");
    let mut wb = wb_with(&[("A1", "1"), ("A2", "3"), ("B1", "Sunday"), ("B2", "Tuesday")]);
    run(&mut wb, json!({"op":"fill","sheet":0,"from":"A1:B2","to":"A1:B5"})).unwrap();
    assert_eq!(val(&wb, "A5"), Value::Num(9.0));
    assert_eq!(disp(&wb, "B3"), "Thursday");
    assert_eq!(disp(&wb, "B5"), "Monday");
    // Upwards and right.
    let mut wb = wb_with(&[("C3", "5"), ("C4", "10"), ("A1", "Feb")]);
    run(&mut wb, json!({"op":"fill","sheet":0,"from":"C3:C4","to":"C1:C4"})).unwrap();
    assert_eq!(val(&wb, "C1"), Value::Num(-5.0));
    run(&mut wb, json!({"op":"fill","sheet":0,"from":"A1:A1","to":"A1:C1"})).unwrap();
    assert_eq!(disp(&wb, "C1"), "Apr");
}

#[test]
fn sort_rows() {
    let mut wb = wb_with(&[
        ("A1", "Name"),
        ("B1", "Score"),
        ("A2", "Kim"),
        ("B2", "90"),
        ("A3", "lee"),
        ("B3", "75"),
        ("A4", "Park"),
        ("B4", "82"),
        ("A5", ""),
        ("C2", "=B2*2"),
        ("C3", "=B3*2"),
        ("C4", "=B4*2"),
    ]);
    run(&mut wb, json!({"op":"sort","sheet":0,"range":"A1:C4","keys":[{"col":1,"asc":true}],"header":true})).unwrap();
    assert_eq!(val(&wb, "A2"), Value::Str("lee".into()));
    assert_eq!(val(&wb, "A4"), Value::Str("Kim".into()));
    assert_eq!(input(&wb, "C2"), "=B2*2");
    assert_eq!(val(&wb, "C2"), Value::Num(150.0));
    run(&mut wb, json!({"op":"sort","sheet":0,"range":"A2:C4","keys":[{"col":0,"asc":false}]})).unwrap();
    assert_eq!(val(&wb, "A2"), Value::Str("Park".into()));
    assert_eq!(val(&wb, "A3"), Value::Str("lee".into()));
    run(&mut wb, json!({"op":"sort","sheet":0,"range":"A2:C4","keys":[{"col":0,"asc":true,"custom":["Park","Kim","lee"]}]})).unwrap();
    assert_eq!(val(&wb, "A3"), Value::Str("Kim".into()));
}

#[test]
fn filters() {
    let mut wb = wb_with(&[("A1", "Fruit"), ("B1", "Qty"), ("A2", "apple"), ("B2", "5"), ("A3", "pear"), ("B3", "12"), ("A4", "apple"), ("B4", "20"), ("C1", "=SUBTOTAL(9,B2:B4)")]);
    run(&mut wb, json!({"op":"filter","sheet":0,"range":"A1:B4"})).unwrap();
    run(&mut wb, json!({"op":"filterColumn","sheet":0,"col":0,"criteria":{"values":["apple"]}})).unwrap();
    assert_eq!(wb.doc.sheets[0].filtered_rows.iter().copied().collect::<Vec<_>>(), vec![2]);
    assert_eq!(val(&wb, "C1"), Value::Num(25.0));
    run(&mut wb, json!({"op":"filterColumn","sheet":0,"col":1,"criteria":{"op":">","value":10}})).unwrap();
    assert_eq!(wb.doc.sheets[0].filtered_rows.iter().copied().collect::<Vec<_>>(), vec![1, 2]);
    assert_eq!(val(&wb, "C1"), Value::Num(20.0));
    run(&mut wb, json!({"op":"filterColumn","sheet":0,"col":0,"criteria":null})).unwrap();
    assert_eq!(wb.doc.sheets[0].filtered_rows.iter().copied().collect::<Vec<_>>(), vec![1]);
    run(&mut wb, json!({"op":"filter","sheet":0,"range":null})).unwrap();
    assert!(wb.doc.sheets[0].filtered_rows.is_empty());
    assert_eq!(val(&wb, "C1"), Value::Num(37.0));
}

#[test]
fn copy_paste() {
    let mut wb = wb_with(&[("A1", "1"), ("A2", "2"), ("B1", "=A1*2"), ("B2", "=$A$2+A1")]);
    run(&mut wb, json!({"op":"copy","sheet":0,"from":"A1:B2","toSheet":0,"to":{"r":4,"c":2},"what":"all"})).unwrap();
    assert_eq!(input(&wb, "D5"), "=C5*2");
    assert_eq!(input(&wb, "D6"), "=$A$2+C5");
    assert_eq!(val(&wb, "D5"), Value::Num(2.0));
    run(&mut wb, json!({"op":"copy","sheet":0,"from":"A1:B2","toSheet":0,"to":{"r":9,"c":0},"what":"values"})).unwrap();
    assert_eq!(input(&wb, "B10"), "2");
    run(&mut wb, json!({"op":"copy","sheet":0,"from":"A1:B1","toSheet":0,"to":{"r":19,"c":0},"transpose":true})).unwrap();
    assert_eq!(val(&wb, "A20"), Value::Num(1.0));
    // References turn with the cells: the cell to the left becomes the cell above.
    assert_eq!(input(&wb, "A21"), "=A20*2");
    // Cut moves and references follow.
    let mut wb = wb_with(&[("A1", "5"), ("C1", "=A1+1")]);
    run(&mut wb, json!({"op":"copy","sheet":0,"from":"A1:A1","toSheet":0,"to":{"r":3,"c":0},"cut":true})).unwrap();
    assert_eq!(val(&wb, "A1"), Value::Empty);
    assert_eq!(input(&wb, "C1"), "=A4+1");
    assert_eq!(val(&wb, "C1"), Value::Num(6.0));
}

#[test]
fn merge_freeze_styles() {
    let mut wb = wb_with(&[("A1", "title"), ("B1", "x")]);
    run(&mut wb, json!({"op":"merge","sheet":0,"range":"A1:C1","mode":"center"})).unwrap();
    assert_eq!(wb.doc.sheets[0].merges, vec![Rect::new(0, 0, 0, 2)]);
    assert_eq!(val(&wb, "B1"), Value::Empty);
    let s = wb.doc.sheets[0].get(0, 0).unwrap().style;
    assert_eq!(wb.styles.get(s).h_align.as_deref(), Some("center"));
    run(&mut wb, json!({"op":"unmerge","sheet":0,"range":"A1"})).unwrap();
    assert!(wb.doc.sheets[0].merges.is_empty());
    run(&mut wb, json!({"op":"freeze","sheet":0,"rows":1,"cols":2})).unwrap();
    assert_eq!(wb.doc.sheets[0].freeze, (1, 2));
    run(&mut wb, json!({"op":"style","sheet":0,"ranges":["A1:B2"],"patch":{"bold":true,"numFmt":"0.00"}})).unwrap();
    let s = wb.doc.sheets[0].get(1, 1).unwrap().style;
    assert_eq!(wb.styles.get(s).bold, Some(true));
    run(&mut wb, json!({"op":"style","sheet":0,"ranges":["B2"],"patch":{"bold":null}})).unwrap();
    let s = wb.doc.sheets[0].get(1, 1).unwrap().style;
    assert_eq!(wb.styles.get(s).bold, None);
    assert_eq!(wb.styles.get(s).num_fmt.as_deref(), Some("0.00"));
    run(&mut wb, json!({"op":"border","sheet":0,"ranges":["A1:B2"],"preset":"outside","style":"thin","color":"#000000"})).unwrap();
    let st = |a: &str| {
        let (r, c) = crate::addr::parse_cell(a).unwrap();
        wb.styles.get(wb.doc.sheets[0].get(r, c).unwrap().style).border.clone().unwrap_or_default()
    };
    assert!(st("A1").top.is_some() && st("A1").left.is_some() && st("A1").bottom.is_none());
    assert!(st("B2").bottom.is_some() && st("B2").right.is_some() && st("B2").top.is_none());
    run(&mut wb, json!({"op":"set","sheet":0,"r":1,"c":1,"input":"3.14159"})).unwrap();
    assert_eq!(disp(&wb, "B2"), "3.14");
}

#[test]
fn validation_rejects() {
    let mut wb = wb_with(&[]);
    run(&mut wb, json!({"op":"validation","sheet":0,"index":null,"rule":{"range":"A1:A10","type":"whole","op":"between","values":["1","10"],"error":"1 to 10 only"}})).unwrap();
    run(&mut wb, json!({"op":"validation","sheet":0,"index":null,"rule":{"range":"B1:B10","type":"list","list":["Yes","No"]}})).unwrap();
    run(&mut wb, json!({"op":"validation","sheet":0,"index":null,"rule":{"range":"C1:C10","type":"textLength","op":"lessOrEqual","values":["3"]}})).unwrap();
    run(&mut wb, json!({"op":"validation","sheet":0,"index":null,"rule":{"range":"D1:D10","type":"custom","values":["=D1>A1"]}})).unwrap();
    assert!(run(&mut wb, json!({"op":"set","sheet":0,"r":0,"c":0,"input":"5"})).is_ok());
    assert_eq!(run(&mut wb, json!({"op":"set","sheet":0,"r":0,"c":0,"input":"50"})).err().unwrap(), "invalid: 1 to 10 only");
    assert!(run(&mut wb, json!({"op":"set","sheet":0,"r":0,"c":0,"input":"2.5"})).is_err());
    assert!(run(&mut wb, json!({"op":"set","sheet":0,"r":0,"c":1,"input":"yes"})).is_ok());
    assert!(run(&mut wb, json!({"op":"set","sheet":0,"r":0,"c":1,"input":"maybe"})).is_err());
    assert!(run(&mut wb, json!({"op":"set","sheet":0,"r":0,"c":2,"input":"abcd"})).is_err());
    assert!(run(&mut wb, json!({"op":"set","sheet":0,"r":0,"c":3,"input":"9"})).is_ok());
    assert!(run(&mut wb, json!({"op":"set","sheet":0,"r":0,"c":3,"input":"2"})).is_err());
    assert_eq!(val(&wb, "A1"), Value::Num(5.0));
}

#[test]
fn conditional_formats() {
    let mut wb = wb_with(&[("A1", "1"), ("A2", "5"), ("A3", "10"), ("B1", "a"), ("B2", "a"), ("B3", "b")]);
    run(&mut wb, json!({"op":"conditional","sheet":0,"index":null,"rule":{"range":"A1:A3","type":"cellIs","op":"greater","values":["4"],"style":{"fill":"#ff0000"}}})).unwrap();
    run(&mut wb, json!({"op":"conditional","sheet":0,"index":null,"rule":{"range":"A1:A3","type":"colorScale","colors":["#000000","#ffffff"]}})).unwrap();
    run(&mut wb, json!({"op":"conditional","sheet":0,"index":null,"rule":{"range":"B1:B3","type":"duplicate","style":{"bold":true}}})).unwrap();
    run(&mut wb, json!({"op":"conditional","sheet":0,"index":null,"rule":{"range":"A1:A3","type":"dataBar"}})).unwrap();
    let cf = crate::cf::compute(&wb.doc, &wb.styles, 0, wb.now());
    let red = wb.styles.find(&Style { fill: Some("#ff0000".into()), ..Default::default() }).unwrap();
    assert_eq!(cf[&(1, 0)].styles, [red]);
    assert_eq!(cf[&(0, 0)].styles, [] as [u32; 0]);
    assert_eq!(cf[&(0, 0)].fill.as_deref(), Some("#000000"));
    // The first rule paints; the scale below it does not.
    assert_eq!(cf[&(2, 0)].fill, None);
    assert_eq!(cf[&(2, 0)].bar.as_ref().map(|b| b.to), Some(1.0));
    assert!(!cf[&(0, 1)].styles.is_empty() && !cf.contains_key(&(2, 1)));
    run(&mut wb, json!({"op":"conditional","sheet":0,"index":0,"rule":null})).unwrap();
    assert_eq!(wb.doc.sheets[0].conditional.len(), 3);
}

#[test]
fn sheets_and_names() {
    let mut wb = wb_with(&[("A1", "10")]);
    run(&mut wb, json!({"op":"addSheet","at":1})).unwrap();
    assert_eq!(wb.doc.sheets[1].name, "Sheet2");
    run(&mut wb, json!({"op":"set","sheet":1,"r":0,"c":0,"input":"=Sheet1!A1*2"})).unwrap();
    assert_eq!(wb.doc.sheets[1].value(0, 0), &Value::Num(20.0));
    run(&mut wb, json!({"op":"renameSheet","sheet":0,"name":"Data 1"})).unwrap();
    assert_eq!(wb.doc.sheets[1].get(0, 0).unwrap().input, "='Data 1'!A1*2");
    assert!(run(&mut wb, json!({"op":"renameSheet","sheet":0,"name":"Sheet2"})).is_err());
    run(&mut wb, json!({"op":"name","name":"Total","ref":"'Data 1'!$A$1"})).unwrap();
    run(&mut wb, json!({"op":"set","sheet":1,"r":1,"c":0,"input":"=Total+1"})).unwrap();
    assert_eq!(wb.doc.sheets[1].value(1, 0), &Value::Num(11.0));
    run(&mut wb, json!({"op":"copySheet","sheet":0,"at":2})).unwrap();
    assert_eq!(wb.doc.sheets[2].name, "Data 1 (2)");
    run(&mut wb, json!({"op":"moveSheet","from":2,"to":0})).unwrap();
    assert_eq!(wb.doc.sheets[0].name, "Data 1 (2)");
    run(&mut wb, json!({"op":"deleteSheet","sheet":1})).unwrap();
    assert_eq!(wb.doc.sheets[1].get(0, 0).unwrap().input, "='Data 1'!#REF!*2");
    assert_eq!(wb.doc.sheets[1].value(0, 0), &Value::Err(crate::value::ErrKind::Ref));
    run(&mut wb, json!({"op":"hideSheet","sheet":0,"hidden":true})).unwrap();
    assert!(run(&mut wb, json!({"op":"hideSheet","sheet":1,"hidden":true})).is_err());
    run(&mut wb, json!({"op":"sheetColor","sheet":1,"color":"#ff0000"})).unwrap();
    assert_eq!(wb.doc.sheets[1].color.as_deref(), Some("#ff0000"));
    let fx = run(&mut wb, json!({"op":"activeSheet","sheet":1})).unwrap();
    assert!(!fx.undoable);
}

#[test]
fn charts_comments_links_props() {
    let mut wb = wb_with(&[("A1", ""), ("B1", "Sales"), ("A2", "Jan"), ("B2", "10"), ("A3", "Feb"), ("B3", "20")]);
    run(&mut wb, json!({"op":"chart","sheet":0,"id":"c1","chart":{"type":"column","title":"T","data":"A1:B3","x":0,"y":0,"w":300,"h":200,"legend":"right"}})).unwrap();
    let j = crate::json::sheet_json(&wb, &wb.doc, 0);
    assert_eq!(j["charts"][0]["categories"], json!(["Jan", "Feb"]));
    assert_eq!(j["charts"][0]["series"][0]["name"], json!("Sales"));
    assert_eq!(j["charts"][0]["series"][0]["values"], json!([10, 20]));
    run(&mut wb, json!({"op":"comment","sheet":0,"r":1,"c":1,"note":{"author":"me","text":"hi"}})).unwrap();
    run(&mut wb, json!({"op":"link","sheet":0,"r":1,"c":0,"url":"https://example.test"})).unwrap();
    assert_eq!(wb.doc.sheets[0].get(1, 1).unwrap().note.as_ref().unwrap().text, "hi");
    assert_eq!(wb.doc.sheets[0].get(1, 0).unwrap().link.as_deref(), Some("https://example.test"));
    run(&mut wb, json!({"op":"chart","sheet":0,"id":"c1","chart":null})).unwrap();
    assert!(wb.doc.sheets[0].charts.is_empty());
    run(&mut wb, json!({"op":"props","title":"Report","author":"Kim"})).unwrap();
    assert_eq!(wb.doc.props.title, "Report");
    run(&mut wb, json!({"op":"image","sheet":0,"id":"i1","image":{"x":1,"y":2,"w":3,"h":4,"src":"data:image/png;base64,AA=="}})).unwrap();
    assert_eq!(wb.doc.sheets[0].images[0].id, "i1");
}

#[test]
fn duplicates_and_text_to_columns() {
    let mut wb = wb_with(&[("A1", "k"), ("A2", "a"), ("A3", "b"), ("A4", "A"), ("A5", "c"), ("B2", "1"), ("B3", "2"), ("B4", "3"), ("B5", "4")]);
    let fx = run(&mut wb, json!({"op":"removeDuplicates","sheet":0,"range":"A1:B5","cols":[0],"header":true})).unwrap();
    assert_eq!(fx.count, Some(1));
    assert_eq!(val(&wb, "A4"), Value::Str("c".into()));
    assert_eq!(val(&wb, "B4"), Value::Num(4.0));
    assert_eq!(val(&wb, "A5"), Value::Empty);
    let mut wb = wb_with(&[("A1", "a,1,2026-01-02"), ("A2", "b,2")]);
    run(&mut wb, json!({"op":"textToColumns","sheet":0,"range":"A1:A2","delimiter":","})).unwrap();
    assert_eq!(val(&wb, "A1"), Value::Str("a".into()));
    assert_eq!(val(&wb, "B2"), Value::Num(2.0));
    assert_eq!(disp(&wb, "C1"), "2026-01-02");
}

#[test]
fn widths_hide_autofit_clear() {
    let mut wb = wb_with(&[("A1", "a fairly long piece of text"), ("B1", "x")]);
    run(&mut wb, json!({"op":"colWidth","sheet":0,"cols":[1],"width":120})).unwrap();
    run(&mut wb, json!({"op":"rowHeight","sheet":0,"rows":[2],"height":40})).unwrap();
    run(&mut wb, json!({"op":"autoFit","sheet":0,"cols":[0]})).unwrap();
    run(&mut wb, json!({"op":"hide","sheet":0,"rows":[3],"hidden":true})).unwrap();
    let s = &wb.doc.sheets[0];
    assert_eq!(s.col_widths[&1], 120.0);
    assert_eq!(s.row_heights[&2], 40.0);
    assert!(s.col_widths[&0] > 150.0);
    assert!(s.hidden_rows.contains(&3));
    run(&mut wb, json!({"op":"clear","sheet":0,"ranges":["A1:B1"],"what":"contents"})).unwrap();
    assert!(wb.doc.sheets[0].cells.is_empty());
}

#[test]
fn subtotals_with_outline() {
    let mut wb = wb_with(&[("A1", "Region"), ("B1", "Sales"), ("A2", "East"), ("B2", "10"), ("A3", "East"), ("B3", "20"), ("A4", "West"), ("B4", "5")]);
    run(&mut wb, json!({"op":"subtotal","sheet":0,"range":"A1:B4","groupBy":0,"func":"sum","cols":[1]})).unwrap();
    assert_eq!(input(&wb, "A4"), "East Total");
    assert_eq!(input(&wb, "B4"), "=SUBTOTAL(9,B2:B3)");
    assert_eq!(val(&wb, "B4"), Value::Num(30.0));
    assert_eq!(input(&wb, "A6"), "West Total");
    assert_eq!(input(&wb, "A7"), "Grand Total");
    assert_eq!(val(&wb, "B7"), Value::Num(35.0));
    let s = &wb.doc.sheets[0];
    assert_eq!(s.row_levels.get(&1), Some(&2));
    assert_eq!(s.row_levels.get(&3), Some(&1));
    assert_eq!(s.row_levels.get(&6), None);
    // Show level 2: only the totals.
    run(&mut wb, json!({"op":"outlineLevel","sheet":0,"axis":"rows","level":2})).unwrap();
    assert_eq!(wb.doc.sheets[0].hidden_rows.iter().copied().collect::<Vec<_>>(), vec![1, 2, 4]);
    // Again (replace) keeps one set of totals; removing gives the data back.
    run(&mut wb, json!({"op":"subtotal","sheet":0,"range":"A1:B7","groupBy":0,"func":"count","cols":[1]})).unwrap();
    assert_eq!(input(&wb, "B4"), "=SUBTOTAL(3,B2:B3)");
    assert_eq!(input(&wb, "A7"), "Grand Total");
    let fx = run(&mut wb, json!({"op":"removeSubtotals","sheet":0,"range":"A1:B7"})).unwrap();
    assert_eq!(fx.count, Some(3));
    assert_eq!(input(&wb, "A4"), "West");
    assert!(wb.doc.sheets[0].row_levels.is_empty());
    assert!(wb.doc.sheets[0].hidden_rows.is_empty());
}

#[test]
fn outline_moves_with_rows_and_undoes() {
    let mut wb = wb_with(&[("A1", "1")]);
    run(&mut wb, json!({"op":"group","sheet":0,"axis":"rows","from":2,"to":4})).unwrap();
    run(&mut wb, json!({"op":"group","sheet":0,"axis":"cols","from":1,"to":2})).unwrap();
    run(&mut wb, json!({"op":"insertRows","sheet":0,"at":0,"count":2})).unwrap();
    let s = &wb.doc.sheets[0];
    assert_eq!(s.row_levels.keys().copied().collect::<Vec<_>>(), vec![4, 5, 6]);
    assert_eq!(s.col_levels.len(), 2);
    run(&mut wb, json!({"op":"outlineCollapse","sheet":0,"axis":"rows","at":5,"collapsed":true})).unwrap();
    assert!(wb.doc.sheets[0].collapsed_rows.contains(&7));
    run(&mut wb, json!({"op":"ungroup","sheet":0,"axis":"rows","from":4,"to":6})).unwrap();
    assert!(wb.doc.sheets[0].row_levels.is_empty() && wb.doc.sheets[0].hidden_rows.is_empty());
    assert!(wb.undo());
    assert_eq!(wb.doc.sheets[0].row_levels.len(), 3);
    run(&mut wb, json!({"op":"clearOutline","sheet":0})).unwrap();
    assert!(wb.doc.sheets[0].col_levels.is_empty());
}

#[test]
fn protection_rules() {
    let mut wb = wb_with(&[("A1", "1"), ("B1", "2")]);
    run(&mut wb, json!({"op":"style","sheet":0,"ranges":["B1:B5"],"patch":{"locked":false}})).unwrap();
    run(&mut wb, json!({"op":"protectSheet","sheet":0,"password":"","allow":{"sort":false,"formatColumns":true}})).unwrap();
    assert!(run(&mut wb, json!({"op":"protectSheet","sheet":0})).is_err());
    assert_eq!(run(&mut wb, json!({"op":"set","sheet":0,"r":0,"c":0,"input":"9"})).err().unwrap(), "protected:cell");
    run(&mut wb, json!({"op":"set","sheet":0,"r":0,"c":1,"input":"9"})).unwrap();
    run(&mut wb, json!({"op":"setMany","sheet":0,"r":1,"c":1,"rows":[["1"],["2"]]})).unwrap();
    assert_eq!(run(&mut wb, json!({"op":"setMany","sheet":0,"r":1,"c":0,"rows":[["1","2"]]})).err().unwrap(), "protected:cell");
    assert_eq!(run(&mut wb, json!({"op":"style","sheet":0,"ranges":["B1"],"patch":{"bold":true}})).err().unwrap(), "protected:format");
    run(&mut wb, json!({"op":"colWidth","sheet":0,"cols":[0],"width":90})).unwrap();
    assert_eq!(run(&mut wb, json!({"op":"rowHeight","sheet":0,"rows":[0],"height":30})).err().unwrap(), "protected:formatRows");
    assert_eq!(run(&mut wb, json!({"op":"clear","sheet":0,"ranges":["A1:B1"]})).err().unwrap(), "protected:cell");
    run(&mut wb, json!({"op":"clear","sheet":0,"ranges":["B1:B2"]})).unwrap();
    assert_eq!(run(&mut wb, json!({"op":"copy","sheet":0,"from":"B1","to":{"r":0,"c":0}})).err().unwrap(), "protected:cell");
    assert_eq!(run(&mut wb, json!({"op":"merge","sheet":0,"range":"B1:B2"})).err().unwrap(), "protected:sheet");
    assert_eq!(run(&mut wb, json!({"op":"sort","sheet":0,"range":"B1:B3","keys":[{"col":1}]})).err().unwrap(), "protected:sort");
    // A failed batch changes nothing.
    assert!(run(&mut wb, json!([{"op":"set","sheet":0,"r":3,"c":1,"input":"x"},{"op":"set","sheet":0,"r":3,"c":0,"input":"x"}])).is_err());
    assert_eq!(input(&wb, "B4"), "");
    run(&mut wb, json!({"op":"unprotectSheet","sheet":0,"password":""})).unwrap();
    run(&mut wb, json!({"op":"set","sheet":0,"r":0,"c":0,"input":"9"})).unwrap();
    // Workbook structure.
    run(&mut wb, json!({"op":"protectBook","password":"k"})).unwrap();
    for op in [json!({"op":"addSheet"}), json!({"op":"renameSheet","sheet":0,"name":"X"}), json!({"op":"deleteSheet","sheet":0}), json!({"op":"hideSheet","sheet":0})] {
        assert_eq!(run(&mut wb, op).err().unwrap(), "protected:book");
    }
    assert_eq!(run(&mut wb, json!({"op":"unprotectBook","password":"x"})).err().unwrap(), "protected:password");
    run(&mut wb, json!({"op":"unprotectBook","password":"k"})).unwrap();
    run(&mut wb, json!({"op":"addSheet"})).unwrap();
}

#[test]
fn scenarios_show_and_summary() {
    let mut wb = wb_with(&[("A1", "10"), ("B1", "=A1*2")]);
    run(&mut wb, json!({"op":"scenario","sheet":0,"scenario":{"name":"Low","cells":[{"r":0,"c":0}],"values":["1"]}})).unwrap();
    run(&mut wb, json!({"op":"scenario","sheet":0,"scenario":{"name":"High","cells":[{"r":0,"c":0}],"values":["50"]}})).unwrap();
    assert!(run(&mut wb, json!({"op":"scenario","sheet":0,"scenario":{"name":"low","cells":[{"r":0,"c":0}]}})).is_err());
    run(&mut wb, json!({"op":"showScenario","sheet":0,"index":1})).unwrap();
    assert_eq!(val(&wb, "B1"), Value::Num(100.0));
    run(&mut wb, json!({"op":"scenarioSummary","sheet":0,"results":"B1"})).unwrap();
    assert_eq!(wb.doc.sheets.len(), 2);
    assert_eq!(wb.doc.active, 1);
    let s = &wb.doc.sheets[1];
    assert_eq!(s.name, "Scenario Summary");
    assert_eq!(s.value(5, 2), &Value::Num(2.0));
    assert_eq!(s.value(5, 3), &Value::Num(100.0));
    run(&mut wb, json!({"op":"scenario","sheet":0,"index":0,"scenario":null})).unwrap();
    assert_eq!(wb.doc.sheets[0].scenarios.len(), 1);
}

#[test]
fn pivot_ops_and_refresh() {
    let mut wb = wb_with(&[("A1", "K"), ("B1", "V"), ("A2", "a"), ("B2", "1"), ("A3", "b"), ("B3", "2")]);
    run(&mut wb, json!([{"op":"addSheet"},{"op":"pivot","sheet":1,"pivot":{"source":"Sheet1!A1:B3","r":0,"c":0,"rows":["K"],"values":[{"field":"V"}]}}])).unwrap();
    let p = &wb.doc.sheets[1].pivots[0];
    assert_eq!(p.id, "pivot1");
    assert_eq!(wb.doc.sheets[1].value(3, 1), &Value::Num(3.0));
    run(&mut wb, json!({"op":"set","sheet":0,"r":2,"c":1,"input":"5"})).unwrap();
    assert_eq!(wb.doc.sheets[1].value(3, 1), &Value::Num(3.0));
    run(&mut wb, json!({"op":"refreshPivot"})).unwrap();
    assert_eq!(wb.doc.sheets[1].value(3, 1), &Value::Num(6.0));
    // Rows inserted above the source move its range.
    run(&mut wb, json!({"op":"insertRows","sheet":0,"at":0,"count":1})).unwrap();
    assert_eq!(wb.doc.sheets[1].pivots[0].source, "Sheet1!A2:B4");
    run(&mut wb, json!({"op":"pivot","sheet":1,"id":"pivot1","pivot":null})).unwrap();
    assert!(wb.doc.sheets[1].pivots.is_empty());
    assert_eq!(wb.doc.sheets[1].value(3, 1), &Value::Empty);
    assert!(run(&mut wb, json!({"op":"refreshPivot"})).is_err());
}

#[test]
fn data_table_cells_are_kept() {
    let mut wb = wb_with(&[("E1", "1"), ("B1", "=E1+1"), ("A2", "5"), ("A3", "6")]);
    run(&mut wb, json!({"op":"dataTable","sheet":0,"range":"A1:B3","colInput":"E1"})).unwrap();
    assert_eq!(val(&wb, "B3"), Value::Num(7.0));
    assert_eq!(run(&mut wb, json!({"op":"set","sheet":0,"r":1,"c":1,"input":"x"})).err().unwrap(), "protected:dataTable");
    run(&mut wb, json!({"op":"set","sheet":0,"r":0,"c":1,"input":"=E1*3"})).unwrap();
    assert_eq!(val(&wb, "B3"), Value::Num(18.0));
    run(&mut wb, json!({"op":"dataTable","sheet":0,"range":"A1:B3","remove":true})).unwrap();
    assert_eq!(val(&wb, "B3"), Value::Empty);
}

#[test]
fn sparkline_groups() {
    let mut wb = wb_with(&[("A1", "1"), ("B1", "3")]);
    run(&mut wb, json!({"op":"sparkline","sheet":0,"group":{"type":"line","items":[{"r":0,"c":2,"data":"A1:B1"}]}})).unwrap();
    run(&mut wb, json!({"op":"sparkline","sheet":0,"group":{"type":"winLoss","items":[{"r":0,"c":2,"data":"A1:B1"}]}})).unwrap();
    assert_eq!(wb.doc.sheets[0].sparklines.len(), 1);
    assert_eq!(wb.doc.sheets[0].sparklines[0].kind, "winLoss");
    assert!(run(&mut wb, json!({"op":"sparkline","sheet":0,"group":{"type":"pie","items":[{"r":0,"c":2,"data":"A1:B1"}]}})).is_err());
    run(&mut wb, json!({"op":"insertCols","sheet":0,"at":0})).unwrap();
    let it = &wb.doc.sheets[0].sparklines[0].items[0];
    assert_eq!((it.c, it.data.as_str()), (3, "B1:C1"));
    run(&mut wb, json!({"op":"sparkline","sheet":0,"index":0,"group":null})).unwrap();
    assert!(wb.doc.sheets[0].sparklines.is_empty());
}
