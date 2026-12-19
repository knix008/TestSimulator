//! Workbooks beside the macros' own: ranges and sheets that go from one to another.

use super::*;
use crate::desk::DocHost;
use sheetcore::model::Sheet;

/// The name of the sheet a copied range waits on while it is pasted into another workbook.
const GUEST: &str = "~copied";

impl SheetHost {
    /// A sheet of another workbook as this one can hold it: its formats come along, formulas that
    /// reach other sheets or names become their values.
    fn taken_over(&mut self, from: &mut SheetHost, si: usize) -> Sheet {
        from.settle();
        let mut s: Sheet = (*from.wb.doc.sheets[si]).clone();
        let mut known: HashMap<u32, u32> = HashMap::new();
        let names: Vec<String> = from.wb.doc.names.iter().map(|n| n.name.to_lowercase()).filter(|n| self.wb.doc.name(n).is_none()).collect();
        for c in s.cells.values_mut() {
            c.style = *known.entry(c.style).or_insert_with(|| self.wb.styles.add(from.wb.styles.get(c.style).clone()));
            let t = c.input.to_lowercase();
            if c.formula.is_some() && (t.contains('!') || names.iter().any(|n| t.contains(n.as_str()))) {
                c.formula = None;
                c.input = match &c.value {
                    Cell::Empty => String::new(),
                    Cell::Num(n) => num_input(*n),
                    Cell::Str(t) => t.to_string(),
                    Cell::Bool(b) => if *b { "TRUE" } else { "FALSE" }.into(),
                    Cell::Err(k) => k.text().into(),
                };
                c.spill_size = None;
            }
        }
        s.misc.code_name = None;
        s
    }

    /// The sheet `GUEST` at the end, with the copied cells.
    fn take_guest(&mut self, from: &mut SheetHost, r: &Rng) -> Run<Rc<Rng>> {
        self.settle();
        let mut s = self.taken_over(from, from.si(r.sheet)?);
        s.name = GUEST.into();
        s.tables.clear();
        s.pivots.clear();
        s.protection = None;
        s.misc = Default::default();
        self.wb.doc.sheets.push(std::sync::Arc::new(s));
        self.wb.invalidate();
        let uid = self.next_uid;
        self.next_uid += 1;
        self.uids.push(uid);
        self.names.push(GUEST.into());
        Ok(Rc::new(Rng { sheet: uid, ..r.clone() }))
    }
    fn send_guest_home(&mut self) {
        if let Some(i) = self.wb.doc.sheets.iter().position(|s| s.name == GUEST) {
            self.settle();
            self.wb.doc.sheets.remove(i);
            self.uids.remove(i);
            self.names.remove(i);
            self.wb.doc.active = self.wb.doc.active.min(self.wb.doc.sheets.len().saturating_sub(1));
            self.wb.invalidate();
            self.wb.recalc_all();
        }
    }

    /// The sheets an object stands for.
    fn sheets_of(&self, obj: &HostRef) -> Run<Vec<usize>> {
        match node::<Node>(obj)? {
            Node::Sheet(u) => Ok(vec![self.si(u)?]),
            Node::Sheets(false) => Ok((0..self.wb.doc.sheets.len()).collect()),
            _ => Err(RtError::new(438)),
        }
    }
    /// Puts sheets of another workbook in at a place; moved ones leave it.
    fn bring_sheets(&mut self, from: &mut SheetHost, list: &[usize], at: usize, cut: bool) -> Run<()> {
        self.guard()?;
        self.settle();
        if cut && list.len() >= from.wb.doc.sheets.len() {
            return Err(RtError::say(1004, "A workbook must keep a sheet.", "통합 문서에는 시트가 하나는 남아 있어야 합니다."));
        }
        for (k, &si) in list.iter().enumerate() {
            let mut s = self.taken_over(from, si);
            let base = s.name.clone();
            let mut n = 1;
            while self.wb.doc.sheet_index(&s.name).is_some() {
                n += 1;
                s.name = format!("{base} ({n})");
            }
            let at = (at + k).min(self.wb.doc.sheets.len());
            self.names.insert(at, s.name.clone());
            self.wb.doc.sheets.insert(at, std::sync::Arc::new(s));
            self.uids.insert(at, self.next_uid);
            self.next_uid += 1;
        }
        self.wb.invalidate();
        self.wb.recalc_all();
        self.saved = false;
        self.activate_sheet(at);
        if cut {
            for &si in list.iter().rev() {
                from.op(json!({ "op": "deleteSheet", "sheet": si }))?;
                from.after_delete();
            }
        }
        Ok(())
    }
}

impl DocHost for SheetHost {
    const ALL: &'static str = "workbooks";
    const ONE: &'static str = "workbook";
    const ACTIVE: &'static str = "activeworkbook";
    const THIS: &'static str = "thisworkbook";
    fn root() -> HostRef {
        href(Node::Book)
    }
    fn window() -> HostRef {
        href(Node::Window)
    }
    fn blank() -> Self {
        SheetHost::new()
    }
    fn title(&self) -> (String, String) {
        (self.book_name.clone(), self.book_path.clone())
    }
    fn rename(&mut self, name: &str, path: &str) {
        (self.book_name, self.book_path) = (name.into(), path.into());
    }
    fn take_state(&mut self, state: &Json) -> Result<(), String> {
        if let Some(n) = state["name"].as_str().filter(|n| !n.is_empty()) {
            self.rename(n, state["path"].as_str().unwrap_or(""));
        }
        Ok(())
    }
    fn clip_from(&mut self, other: &mut Self) {
        if let Some((r, _)) = other.copied.clone() {
            if let Ok(r) = self.take_guest(other, &r) {
                self.copied = Some((r, false));
            }
        }
    }
    fn clip_done(&mut self) {
        self.send_guest_home();
        self.copied = None;
    }
    fn send(&mut self, obj: &HostRef, name: &str, args: &Args, to: &mut Self) -> Option<Run<Outcome>> {
        let cut = matches!(name, "cut" | "move");
        match (node::<Node>(obj).ok()?, name) {
            (Node::Range(r), "copy" | "cut") => {
                let work = |me: &mut SheetHost, to: &mut SheetHost| -> Run<Outcome> {
                    let home = to.active_uid();
                    let target = Rc::new(to.range_arg(home, args.need(0, "destination")?)?);
                    let src = to.take_guest(me, &r)?;
                    let done = to.paste(&target, "all", false, false, Some((src, false)));
                    to.send_guest_home();
                    done?;
                    if cut {
                        me.clear(&r, "all")?;
                    }
                    yes()
                };
                Some(work(self, to))
            }
            (Node::Sheet(_) | Node::Sheets(false), "copy" | "move") => {
                let work = |me: &mut SheetHost, to: &mut SheetHost| -> Run<Outcome> {
                    let at = to.place(args, 0)?.ok_or_else(|| RtError::new(1004))?;
                    let list = me.sheets_of(obj)?;
                    to.bring_sheets(me, &list, at, cut)?;
                    nothing()
                };
                Some(work(self, to))
            }
            _ => None,
        }
    }
    fn to_new(&mut self, obj: &HostRef, cut: bool, to: &mut Self) -> Run<()> {
        let list = self.sheets_of(obj)?;
        let empty = to.wb.doc.sheets.len();
        to.bring_sheets(self, &list, 0, cut)?;
        // The new workbook's own sheets go.
        for _ in 0..empty {
            let last = to.wb.doc.sheets.len() - 1;
            to.op(json!({ "op": "deleteSheet", "sheet": last }))?;
            to.after_delete();
        }
        Ok(())
    }
    fn wants_new(&self, obj: &HostRef, name: &str, args: &Args) -> bool {
        matches!(name, "copy" | "move") && args.get(0, "before").is_none() && args.get(1, "after").is_none() && matches!(node::<Node>(obj), Ok(Node::Sheet(_) | Node::Sheets(false)))
    }
}
