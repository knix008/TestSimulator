//! A form while the app's designer works on it: its controls with the properties that were set, as
//! JSON, and what a property grid needs to know of every property.
//!
//! `[{ id, name, kind, parent, props: { backcolor: 255, … }, font, picture, tabs: [[name, caption]] }]`,
//! the form first. Colours and choices are the numbers code sees.

use super::control::{plain, PROPS};
use super::{design, prop, write, Control, Font, Form, Kind, KINDS};
use serde_json::{json, Map, Value as Json};
use vba::project::Project;
use vba::run::value::Value;

/// The names of the properties as they are written.
const NAMES: &str = "Left Top Width Height Visible Enabled Tag TabIndex TabStop ControlTipText HelpContextID BackColor ForeColor MousePointer Caption Accelerator Default Cancel TakeFocusOnClick Value Text Locked MaxLength PasswordChar MultiLine EnterKeyBehavior TabKeyBehavior EnterFieldBehavior HideSelection AutoTab SelectionMargin AutoWordSelect DragBehavior IntegralHeight IMEMode SelStart SelLength TextAlign WordWrap AutoSize BackStyle BorderStyle BorderColor SpecialEffect ScrollBars Cycle Zoom StartUpPosition ShowModal PicturePosition PictureSizeMode PictureAlignment PictureTiling ListIndex ColumnCount ColumnWidths ColumnHeads BoundColumn TextColumn MultiSelect ListStyle ListRows ListWidth Style MatchEntry MatchRequired TopIndex ShowDropButtonWhen DropButtonStyle RowSource ControlSource GroupName TripleState Alignment Min Max SmallChange LargeChange Orientation Delay ProportionalThumb ScrollWidth ScrollHeight ScrollLeft ScrollTop KeepScrollBarsVisible TabOrientation MultiRow Index";
/// What the code sets while it runs, not the design.
const RUNNING: &[&str] = &["selstart", "sellength", "listindex", "topindex", "index", "text"];
/// The choices of a property: the beginning of the constants' names; the ones that differ by kind first.
const CHOICES: &[(&str, Option<Kind>, &[(i32, &str)])] = &[
    ("specialeffect", Some(Kind::CheckBox), BUTTON), ("specialeffect", Some(Kind::OptionButton), BUTTON), ("specialeffect", Some(Kind::ToggleButton), BUTTON),
    ("specialeffect", None, &[(0, "fmSpecialEffectFlat"), (1, "fmSpecialEffectRaised"), (2, "fmSpecialEffectSunken"), (3, "fmSpecialEffectEtched"), (6, "fmSpecialEffectBump")]),
    ("style", Some(Kind::ComboBox), &[(0, "fmStyleDropDownCombo"), (2, "fmStyleDropDownList")]),
    ("style", None, &[(0, "fmTabStyleTabs"), (1, "fmTabStyleButtons"), (2, "fmTabStyleNone")]),
    ("borderstyle", None, &[(0, "fmBorderStyleNone"), (1, "fmBorderStyleSingle")]),
    ("backstyle", None, &[(0, "fmBackStyleTransparent"), (1, "fmBackStyleOpaque")]),
    ("textalign", None, &[(1, "fmTextAlignLeft"), (2, "fmTextAlignCenter"), (3, "fmTextAlignRight")]),
    ("alignment", None, &[(0, "fmAlignmentLeft"), (1, "fmAlignmentRight")]),
    ("scrollbars", None, &[(0, "fmScrollBarsNone"), (1, "fmScrollBarsHorizontal"), (2, "fmScrollBarsVertical"), (3, "fmScrollBarsBoth")]),
    ("orientation", None, &[(-1, "fmOrientationAuto"), (0, "fmOrientationVertical"), (1, "fmOrientationHorizontal")]),
    ("multiselect", None, &[(0, "fmMultiSelectSingle"), (1, "fmMultiSelectMulti"), (2, "fmMultiSelectExtended")]),
    ("liststyle", None, &[(0, "fmListStylePlain"), (1, "fmListStyleOption")]),
    ("matchentry", None, &[(0, "fmMatchEntryFirstLetter"), (1, "fmMatchEntryComplete"), (2, "fmMatchEntryNone")]),
    ("enterfieldbehavior", None, &[(0, "fmEnterFieldBehaviorSelectAll"), (1, "fmEnterFieldBehaviorRecallSelection")]),
    ("dragbehavior", None, &[(0, "fmDragBehaviorDisabled"), (1, "fmDragBehaviorEnabled")]),
    ("showdropbuttonwhen", None, &[(0, "fmShowDropButtonWhenNever"), (1, "fmShowDropButtonWhenFocus"), (2, "fmShowDropButtonWhenAlways")]),
    ("dropbuttonstyle", None, &[(0, "fmDropButtonStylePlain"), (1, "fmDropButtonStyleArrow"), (2, "fmDropButtonStyleEllipsis"), (3, "fmDropButtonStyleReduce")]),
    ("picturesizemode", None, &[(0, "fmPictureSizeModeClip"), (1, "fmPictureSizeModeStretch"), (3, "fmPictureSizeModeZoom")]),
    ("picturealignment", None, &[(0, "fmPictureAlignmentTopLeft"), (1, "fmPictureAlignmentTopRight"), (2, "fmPictureAlignmentCenter"), (3, "fmPictureAlignmentBottomLeft"), (4, "fmPictureAlignmentBottomRight")]),
    ("pictureposition", None, &[(0, "fmPicturePositionLeftTop"), (1, "fmPicturePositionLeftCenter"), (2, "fmPicturePositionLeftBottom"), (3, "fmPicturePositionRightTop"), (4, "fmPicturePositionRightCenter"), (5, "fmPicturePositionRightBottom"), (6, "fmPicturePositionAboveLeft"), (7, "fmPicturePositionAboveCenter"), (8, "fmPicturePositionAboveRight"), (9, "fmPicturePositionBelowLeft"), (10, "fmPicturePositionBelowCenter"), (11, "fmPicturePositionBelowRight"), (12, "fmPicturePositionCenter")]),
    ("taborientation", None, &[(0, "fmTabOrientationTop"), (1, "fmTabOrientationBottom"), (2, "fmTabOrientationLeft"), (3, "fmTabOrientationRight")]),
    ("cycle", None, &[(0, "fmCycleAllForms"), (2, "fmCycleCurrentForm")]),
    ("startupposition", None, &[(0, "Manual"), (1, "CenterOwner"), (2, "CenterScreen"), (3, "WindowsDefault")]),
    ("mousepointer", None, &[(0, "fmMousePointerDefault"), (1, "fmMousePointerArrow"), (2, "fmMousePointerCross"), (3, "fmMousePointerIBeam"), (6, "fmMousePointerSizeNESW"), (7, "fmMousePointerSizeNS"), (8, "fmMousePointerSizeNWSE"), (9, "fmMousePointerSizeWE"), (10, "fmMousePointerUpArrow"), (11, "fmMousePointerHourGlass"), (12, "fmMousePointerNoDrop"), (13, "fmMousePointerAppStarting"), (14, "fmMousePointerHelp"), (15, "fmMousePointerSizeAll")]),
    ("imemode", None, &[(0, "fmIMEModeNoControl"), (1, "fmIMEModeOn"), (2, "fmIMEModeOff"), (3, "fmIMEModeDisable"), (4, "fmIMEModeHiragana"), (5, "fmIMEModeKatakana"), (6, "fmIMEModeKatakanaHalf"), (7, "fmIMEModeAlphaFull"), (8, "fmIMEModeAlpha"), (9, "fmIMEModeHangulFull"), (10, "fmIMEModeHangul")]),
];
const BUTTON: &[(i32, &str)] = &[(0, "fmButtonEffectFlat"), (2, "fmButtonEffectSunken")];

/// Every kind of control: how large a new one is and what properties it has:
/// `{ kind: { size, props: [{ key, name, type, default, choices }] } }`.
pub fn catalogue() -> Json {
    let title = |key: &str| NAMES.split(' ').find(|n| n.eq_ignore_ascii_case(key)).unwrap_or(key).to_string();
    let mut out = Map::new();
    for (kind, name) in KINDS {
        let new = Control::new(0, "", *kind, None);
        let mut props: Vec<Json> = Vec::new();
        for (key, _) in PROPS {
            let of_form = *kind == Kind::Form && matches!(*key, "visible" | "tabindex" | "tabstop" | "controltiptext");
            let of_page = *kind == Kind::Page && matches!(*key, "left" | "top" | "width" | "height" | "backcolor" | "forecolor" | "tabstop" | "mousepointer");
            if prop(*kind, key).is_none() || RUNNING.contains(key) || of_form || of_page || (*kind == Kind::CommandButton && *key == "value") || (*kind == Kind::ListBox && *key == "value") {
                continue;
            }
            let v = new.get(key);
            let choices = CHOICES.iter().find(|c| c.0 == *key && c.1.is_none_or(|k| k == *kind)).map(|c| c.2);
            let ty = match &v {
                _ if key.ends_with("color") => "color",
                _ if choices.is_some() => "choice",
                Value::Bool(_) => "bool",
                Value::Str(_) => "text",
                Value::Single(_) => "points",
                _ => "number",
            };
            let mut p = json!({ "key": key, "name": title(key), "type": ty, "default": plain(&v) });
            if let Some(c) = choices {
                p["choices"] = json!(c);
            }
            props.push(p);
        }
        if *kind != Kind::Unknown && !matches!(kind, Kind::SpinButton | Kind::ScrollBar | Kind::Image) {
            props.push(json!({ "key": "font", "name": "Font", "type": "font" }));
        }
        if matches!(kind, Kind::Form | Kind::Label | Kind::CommandButton | Kind::CheckBox | Kind::OptionButton | Kind::ToggleButton | Kind::Frame | Kind::Page | Kind::Image) {
            props.push(json!({ "key": "picture", "name": "Picture", "type": "picture" }));
        }
        props.sort_by_key(|p| p["name"].as_str().unwrap_or("").to_string());
        let (w, h) = kind.size();
        out.insert((*name).into(), json!({ "size": [w, h], "props": props }));
    }
    Json::Object(out)
}

/// The form for the designer.
pub fn of(f: &Form) -> Json {
    Json::Array(f.controls.iter().map(|c| {
        let props: Map<String, Json> = c.set_names().filter(|n| !matches!(*n, "text" | "listindex")).map(|n| (n.to_string(), plain(&c.get(n)))).collect();
        json!({
            "id": c.id, "name": c.name, "kind": c.kind.title(), "parent": c.parent, "props": props, "picture": c.picture, "tabs": c.tabs,
            "font": { "name": c.font.name, "size": c.font.size, "bold": c.font.bold, "italic": c.font.italic, "underline": c.font.underline, "strike": c.font.strike },
        })
    }).collect())
}

/// The form the designer sends back; `old`: as the project has it.
pub fn read(name: &str, list: &Json, old: Option<&Form>) -> Result<Form, String> {
    let mut form = Form::new(name);
    form.controls.clear();
    for d in list.as_array().ok_or("no form")? {
        let id = d["id"].as_u64().ok_or("a control without a number")? as u32;
        let kind = KINDS.iter().find(|k| Some(k.1) == d["kind"].as_str()).map_or(Kind::Unknown, |k| k.0);
        let first = form.controls.is_empty();
        if first != (kind == Kind::Form) || form.control(id).is_some() {
            return Err("the controls of the form do not fit together".into());
        }
        let parent = if first { None } else { Some(d["parent"].as_u64().unwrap_or(0) as u32) };
        let own = d["name"].as_str().unwrap_or("");
        if !first && form.controls.iter().any(|c| c.name.eq_ignore_ascii_case(own)) {
            return Err(format!("two controls named {own}"));
        }
        let mut c = Control::new(id, if first { name } else { own }, kind, parent);
        for (key, v) in d["props"].as_object().into_iter().flatten() {
            let Some(p) = prop(kind, key) else { continue };
            let n = v.as_f64();
            let v = match c.get(p) {
                Value::Bool(_) if v.is_null() => Value::Null,
                Value::Bool(_) => Value::Bool(v.as_bool().unwrap_or(n.unwrap_or(0.0) != 0.0)),
                Value::Single(_) => Value::Single(n.unwrap_or(0.0) as f32),
                Value::Long(_) if v.is_boolean() => Value::Bool(v.as_bool().unwrap_or(false)),
                Value::Long(_) => Value::Long(n.unwrap_or(0.0) as i64 as i32),
                Value::Null => Value::Null,
                _ => Value::str(v.as_str().unwrap_or("")),
            };
            c.set(p, v);
        }
        if let Some(v) = d["props"]["value"].as_str().filter(|_| matches!(kind, Kind::TextBox | Kind::ComboBox)) {
            c.set("text", Value::str(v));
        }
        let f = &d["font"];
        if f.is_object() {
            let on = |k: &str| f[k].as_bool().unwrap_or(false);
            c.font = Font { name: f["name"].as_str().unwrap_or("Tahoma").into(), size: f["size"].as_f64().unwrap_or(8.25).clamp(1.0, 400.0), bold: on("bold"), italic: on("italic"), underline: on("underline"), strike: on("strike") };
        }
        c.picture = d["picture"].as_str().map(String::from);
        c.tabs = d["tabs"].as_array().into_iter().flatten().map(|t| (t[0].as_str().unwrap_or("").into(), t[1].as_str().unwrap_or("").into())).collect();
        c.raw = old.and_then(|o| o.control(id)).filter(|o| o.kind == kind).and_then(|o| o.raw.clone());
        form.controls.push(c);
    }
    // Every control lies in one that can hold it.
    for c in &form.controls[1..] {
        let holder = c.parent.and_then(|p| form.control(p)).map(|p| p.kind);
        let fits = match holder { Some(Kind::MultiPage) => c.kind == Kind::Page, Some(Kind::Form | Kind::Frame | Kind::Page) => c.kind != Kind::Page, _ => false };
        if !fits || c.kind == Kind::Unknown && c.raw.is_none() {
            return Err(format!("{} cannot lie there", c.name));
        }
    }
    Ok(form)
}

/// Puts a form module's design (`design`) into its project; a form that is new or has another name
/// gets its streams in any case.
pub fn put(p: &mut Project, m: &Json) -> Result<(), String> {
    let name = m["name"].as_str().unwrap_or("");
    let was = m["was"].as_str().unwrap_or("");
    let old = super::from_project(p, name);
    let form = match (&m["design"], &old) {
        (Json::Array(_), _) => read(name, &m["design"], old.as_ref().ok())?,
        (_, Ok(f)) if was != name => f.clone(),
        (_, Err(_)) if was.is_empty() => Form::new(name),
        _ => return Ok(()),
    };
    let mut form = form;
    form.name = name.into();
    form.controls[0].name = name.into();
    let mut made = write::write(&form, old.as_ref().ok())?;
    let frame = p.designer(name, "\u{3}VBFrame").map(|b| vba::project::decode(b, p.code_page));
    made.files.push(("\u{3}VBFrame".into(), vba::project::encode(&write::frame(&form, frame.as_deref()), p.code_page)));
    p.set_designer(name, made.files, &made.folders);
    // What was written can be read again.
    design::read(name, &|s| p.designer(name, s).map(<[u8]>::to_vec)).map(|_| ())
}
