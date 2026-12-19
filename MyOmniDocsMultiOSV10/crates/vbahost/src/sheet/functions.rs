//! Sheet functions in macros: WorksheetFunction.X, Application.X and Evaluate.

use super::*;
use sheetcore::eval::{Arr, Ctx, V};
use sheetcore::formula::{CRef, Expr, RefExpr};

/// Functions that mean nothing outside a cell, or that the language has itself.
const NOT_FUNCTIONS: &[&str] = &["LET", "LAMBDA", "IF", "IFS", "SWITCH", "TRUE", "FALSE", "CELL", "FORMULATEXT"];

/// A model value for the calculation.
pub fn to_v(v: &Value) -> Run<V> {
    Ok(match v {
        Value::Empty | Value::Missing => V::Empty,
        Value::Bool(b) => V::Bool(*b),
        Value::Str(s) => V::Str(s.to_string()),
        Value::Error(n) => V::Err(error_kind(*n)),
        Value::Date(d) => V::Num(*d),
        Value::Null => V::Err(ErrKind::Value),
        Value::Array(a) => {
            let (rows, cols) = a.shape();
            let mut data = Vec::with_capacity(rows * cols);
            for r in 0..rows {
                for c in 0..cols {
                    data.push(match a.at(r, c) {
                        Some(Value::Array(_)) | None => V::Err(ErrKind::Value),
                        Some(x) => to_v(x)?,
                    });
                }
            }
            if data.is_empty() {
                return Err(RtError::new(5));
            }
            V::Arr(Rc::new(Arr::new(rows, cols, data)))
        }
        Value::Record(_) | Value::Object(_) => return Err(RtError::new(13)),
        n => V::Num(n.to_f64()?),
    })
}

/// The result of a calculation as the language's value: tables become arrays from 1.
pub fn from_v(ctx: &Ctx, v: V) -> Value {
    match ctx.deref(v) {
        V::Arr(a) => {
            let one = |x: &V| from_cell(&x.to_value());
            if a.data.len() == 1 {
                return one(&a.data[0]);
            }
            let arr = if a.rows == 1 {
                let mut l = Array::list(a.data.iter().map(one).collect());
                l.dims = vec![(1, a.cols as i32)];
                l
            } else {
                Array::grid(a.rows, a.cols, |r, c| one(a.get(r, c)))
            };
            Value::Array(Rc::new(arr))
        }
        v => from_cell(&v.to_value()),
    }
}

impl SheetHost {
    /// Works something out as a formula of a sheet would.
    pub(super) fn with_ctx(&mut self, si: usize, f: impl FnOnce(&Ctx) -> V) -> Value {
        let _book = sheetcore::udf::enter(self.wb.id, &self.wb.file);
        let ctx = Ctx::new(&self.wb.doc, &self.wb.styles, si, 0, 0, self.wb.now(), self.wb.seed);
        let v = f(&ctx);
        from_v(&ctx, v)
    }

    /// Calls a sheet function by the name macros use for it (`Norm_S_Dist`, `VLookup`).
    pub(super) fn worksheet_function(&mut self, name: &str, a: &Args) -> Run<Value> {
        let plain = name.to_ascii_uppercase();
        let name_ = [plain.replace('_', "."), plain.clone()].into_iter().find(|n| sheetcore::eval::is_function(n)).filter(|n| !NOT_FUNCTIONS.contains(&n.as_str()));
        let Some(func) = name_ else { return Err(RtError::no_member("WorksheetFunction", name)) };
        self.settle();
        let mut exprs = Vec::new();
        let mut locals = Vec::new();
        let mut all: Vec<Value> = a.pos.clone();
        // Arg1:=… by its number.
        for (n, v) in &a.named {
            let i = n.strip_prefix("arg").and_then(|i| i.parse::<usize>().ok()).filter(|i| (1..=30).contains(i)).ok_or_else(|| RtError::new(448))?;
            if all.len() < i {
                all.resize(i, Value::Missing);
            }
            all[i - 1] = v.clone();
        }
        while matches!(all.last(), Some(Value::Missing)) {
            all.pop();
        }
        for v in all {
            let v = match v {
                Value::Object(Some(Obj::Host(h))) => match node::<Node>(&h)? {
                    Node::Range(r) => {
                        let sheet = self.wb.doc.sheets[self.si(r.sheet)?].name.clone();
                        for x in &r.areas {
                            let at = |r: u32, c: u32| CRef { row: Some(r), col: Some(c), row_abs: true, col_abs: true };
                            let b = (x.area() > 1).then(|| at(x.r2, x.c2));
                            exprs.push(Expr::Ref(RefExpr { sheet: Some(sheet.clone()), a: at(x.r1, x.c1), b, invalid: false }));
                        }
                        continue;
                    }
                    _ => self.plain(Value::obj(Obj::Host(h)))?,
                },
                Value::Object(_) => self.plain(v)?,
                Value::Array(x) if x.data.iter().any(Value::is_object) => {
                    let mut y = (*x).clone();
                    for v in &mut y.data {
                        *v = self.plain(std::mem::take(v))?;
                    }
                    Value::Array(Rc::new(y))
                }
                v => v,
            };
            exprs.push(match to_v(&v)? {
                V::Empty if matches!(v, Value::Missing) => Expr::Missing,
                V::Empty => Expr::Num(0.0),
                V::Num(n) => Expr::Num(n),
                V::Str(s) => Expr::Str(s),
                V::Bool(b) => Expr::Bool(b),
                V::Err(e) => Expr::Err(e),
                v => {
                    let n = format!("_arg{}", locals.len());
                    locals.push((n.clone(), v));
                    Expr::Name(n)
                }
            });
        }
        let si = self.wb.doc.active;
        Ok(self.with_ctx(si, |ctx| {
            ctx.push_locals(locals);
            sheetcore::eval::call(ctx, &func, &exprs)
        }))
    }
}
