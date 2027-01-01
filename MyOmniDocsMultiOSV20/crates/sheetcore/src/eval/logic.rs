//! Logical functions, LET / LAMBDA and the lambda helpers (MAP, REDUCE, SCAN, BYROW, BYCOL, MAKEARRAY).

use super::{arity, to_bool, Arr, Ctx, Lambda, NumOpts, V};
use crate::formula::Expr;
use crate::tri;
use crate::value::ErrKind;
use std::rc::Rc;

pub const NAMES: &[&str] = &[
    "IF", "IFS", "IFERROR", "IFNA", "AND", "OR", "XOR", "NOT", "TRUE", "FALSE", "SWITCH", "LET", "LAMBDA", "MAP", "REDUCE", "SCAN",
    "MAKEARRAY", "BYROW", "BYCOL", "ISOMITTED",
];

/// Truth values of every item (ranges skip text and blanks).
fn logicals(ctx: &Ctx, args: &[Expr]) -> Result<Vec<bool>, ErrKind> {
    let mut out = Vec::new();
    ctx.visit(args, NumOpts::default(), &mut |v, direct| {
        match v {
            V::Num(n) => out.push(*n != 0.0),
            V::Bool(b) => out.push(*b),
            V::Str(s) => {
                if direct {
                    out.push(to_bool(&V::Str(s.clone()))?);
                }
            }
            V::Err(e) => return Err(*e),
            _ => {}
        }
        Ok(())
    })?;
    if out.is_empty() {
        return Err(ErrKind::Value);
    }
    Ok(out)
}

fn lambda_arg(ctx: &Ctx, e: &Expr) -> Result<Rc<Lambda>, ErrKind> {
    match ctx.eval(e) {
        V::Lambda(l) => Ok(l),
        V::Err(e) => Err(e),
        _ => Err(ErrKind::Value),
    }
}

/// IF over arrays: the condition chooses per element.
fn if_fn(ctx: &Ctx, args: &[Expr]) -> V {
    if let Some(e) = arity(args, 1, 3) {
        return e;
    }
    let cond = ctx.val(&args[0]);
    let branch = |i: usize, default: V| -> V {
        match args.get(i) {
            None => default,
            Some(Expr::Missing) => V::Num(0.0),
            Some(e) => ctx.eval(e),
        }
    };
    match cond {
        V::Arr(a) => {
            let t = ctx.deref(branch(1, V::Bool(true)));
            let f = ctx.deref(branch(2, V::Bool(false)));
            ctx.lift(vec![V::Arr(a), t, f], &|v| match to_bool(&v[0]) {
                Ok(true) => v[1].clone(),
                Ok(false) => v[2].clone(),
                Err(e) => V::Err(e),
            })
        }
        other => match to_bool(&other) {
            Ok(true) => branch(1, V::Bool(true)),
            Ok(false) => branch(2, V::Bool(false)),
            Err(e) => V::Err(e),
        },
    }
}

pub fn call(ctx: &Ctx, name: &str, args: &[Expr]) -> Option<V> {
    if !NAMES.contains(&name) {
        return None;
    }
    Some(dispatch(ctx, name, args))
}

fn dispatch(ctx: &Ctx, name: &str, args: &[Expr]) -> V {
    match name {
        "TRUE" => V::Bool(true),
        "FALSE" => V::Bool(false),
        "IF" => if_fn(ctx, args),
        "IFS" => {
            if args.len() < 2 || !args.len().is_multiple_of(2) {
                return V::Err(ErrKind::Value);
            }
            for pair in args.chunks(2) {
                match to_bool(&ctx.scalar(&pair[0])) {
                    Ok(true) => return ctx.eval(&pair[1]),
                    Ok(false) => {}
                    Err(e) => return V::Err(e),
                }
            }
            V::Err(ErrKind::NA)
        }
        "IFERROR" | "IFNA" => {
            if let Some(e) = arity(args, 2, 2) {
                return e;
            }
            let v = ctx.val(&args[0]);
            let na_only = name == "IFNA";
            let hit = |x: &V| matches!(x, V::Err(e) if !na_only || *e == ErrKind::NA);
            match v {
                V::Arr(a) => {
                    let alt = ctx.val(&args[1]);
                    ctx.lift(vec![V::Arr(a), alt], &|x| if hit(&x[0]) { x[1].clone() } else { x[0].clone() })
                }
                x if hit(&x) => ctx.eval(&args[1]),
                x => x,
            }
        }
        "AND" => V::Bool(tri!(logicals(ctx, args)).iter().all(|b| *b)),
        "OR" => V::Bool(tri!(logicals(ctx, args)).iter().any(|b| *b)),
        "XOR" => V::Bool(tri!(logicals(ctx, args)).iter().filter(|b| **b).count() % 2 == 1),
        "NOT" => {
            if let Some(e) = arity(args, 1, 1) {
                return e;
            }
            ctx.lift_args(args, &|v| match to_bool(&v[0]) {
                Ok(b) => V::Bool(!b),
                Err(e) => V::Err(e),
            })
        }
        "SWITCH" => {
            if args.len() < 3 {
                return V::Err(ErrKind::Value);
            }
            let key = ctx.scalar(&args[0]);
            if let V::Err(e) = key {
                return V::Err(e);
            }
            let rest = &args[1..];
            let pairs = rest.len() / 2;
            for i in 0..pairs {
                let cand = ctx.scalar(&rest[2 * i]);
                if super::equal(&key, &cand) {
                    return ctx.eval(&rest[2 * i + 1]);
                }
            }
            if rest.len() % 2 == 1 {
                ctx.eval(&rest[rest.len() - 1])
            } else {
                V::Err(ErrKind::NA)
            }
        }
        "LET" => {
            if args.len() < 3 || args.len().is_multiple_of(2) {
                return V::Err(ErrKind::Value);
            }
            let mark = ctx.push_locals(Vec::new());
            for pair in args[..args.len() - 1].chunks(2) {
                let Expr::Name(n) = &pair[0] else {
                    ctx.pop_locals(mark);
                    return V::Err(ErrKind::Value);
                };
                let v = ctx.eval(&pair[1]);
                ctx.push_local(strip_param(n), v);
            }
            let v = ctx.eval(&args[args.len() - 1]);
            ctx.pop_locals(mark);
            v
        }
        "LAMBDA" => {
            if args.is_empty() {
                return V::Err(ErrKind::Value);
            }
            let mut params = Vec::new();
            for p in &args[..args.len() - 1] {
                match p {
                    Expr::Name(n) => params.push(strip_param(n)),
                    _ => return V::Err(ErrKind::Value),
                }
            }
            V::Lambda(Rc::new(Lambda { params, body: args[args.len() - 1].clone(), captured: ctx.locals_snapshot() }))
        }
        "ISOMITTED" => match args.first() {
            Some(Expr::Name(n)) => V::Bool(ctx.eval(&Expr::Name(n.clone())).is_empty()),
            _ => V::Bool(false),
        },
        "MAP" => {
            if args.len() < 2 {
                return V::Err(ErrKind::Value);
            }
            let f = tri!(lambda_arg(ctx, &args[args.len() - 1]));
            let arrays: Vec<Arr> = args[..args.len() - 1].iter().map(|a| ctx.to_arr(ctx.eval(a))).collect();
            let rows = arrays.iter().map(|a| a.rows).max().unwrap_or(1);
            let cols = arrays.iter().map(|a| a.cols).max().unwrap_or(1);
            let mut data = Vec::with_capacity(rows * cols);
            for r in 0..rows {
                for c in 0..cols {
                    let vals = arrays.iter().map(|a| a.at(r, c)).collect();
                    data.push(ctx.to_scalar(ctx.call_lambda(&f, vals)));
                }
            }
            V::arr(Arr::new(rows, cols, data))
        }
        "REDUCE" | "SCAN" => {
            if let Some(e) = arity(args, 3, 3) {
                return e;
            }
            let mut acc = if matches!(args[0], Expr::Missing) { V::Num(0.0) } else { ctx.val(&args[0]) };
            let arr = ctx.to_arr(ctx.eval(&args[1]));
            let f = tri!(lambda_arg(ctx, &args[2]));
            let mut out = Vec::with_capacity(arr.data.len());
            for x in &arr.data {
                acc = ctx.deref(ctx.call_lambda(&f, vec![acc, x.clone()]));
                if name == "SCAN" {
                    out.push(ctx.to_scalar(acc.clone()));
                }
            }
            if name == "SCAN" {
                V::arr(Arr::new(arr.rows, arr.cols, out))
            } else {
                acc
            }
        }
        "BYROW" | "BYCOL" => {
            if let Some(e) = arity(args, 2, 2) {
                return e;
            }
            let arr = ctx.to_arr(ctx.eval(&args[0]));
            let f = tri!(lambda_arg(ctx, &args[1]));
            if name == "BYROW" {
                let data = (0..arr.rows)
                    .map(|r| ctx.to_scalar(ctx.call_lambda(&f, vec![V::arr(Arr::row_of(arr.row(r).to_vec()))])))
                    .collect();
                V::arr(Arr::column(data))
            } else {
                let data = (0..arr.cols).map(|c| ctx.to_scalar(ctx.call_lambda(&f, vec![V::arr(Arr::column(arr.col(c)))]))).collect();
                V::arr(Arr::row_of(data))
            }
        }
        "MAKEARRAY" => {
            if let Some(e) = arity(args, 3, 3) {
                return e;
            }
            let rows = tri!(ctx.num(&args[0])) as i64;
            let cols = tri!(ctx.num(&args[1])) as i64;
            if rows < 1 || cols < 1 || rows * cols > 1_000_000 {
                return V::Err(ErrKind::Value);
            }
            let f = tri!(lambda_arg(ctx, &args[2]));
            let mut data = Vec::new();
            for r in 1..=rows {
                for c in 1..=cols {
                    data.push(ctx.to_scalar(ctx.call_lambda(&f, vec![V::Num(r as f64), V::Num(c as f64)])));
                }
            }
            V::arr(Arr::new(rows as usize, cols as usize, data))
        }
        _ => V::Err(ErrKind::Name),
    }
}

fn strip_param(n: &str) -> String {
    n.strip_prefix("_xlpm.").unwrap_or(n).to_string()
}

#[cfg(test)]
mod tests {
    use crate::eval::testutil::{doc, eval};
    use crate::value::{ErrKind, Value};

    #[test]
    fn logical() {
        let wb = doc(&[("A1", "5"), ("A2", "0"), ("A3", "x"), ("B1", "=1/0")]);
        assert_eq!(eval(&wb, "=IF(A1>3,\"big\",\"small\")"), Value::Str("big".into()));
        assert_eq!(eval(&wb, "=IF(A2,1)"), Value::Bool(false));
        assert_eq!(eval(&wb, "=IF(A1,,2)"), Value::Num(0.0));
        assert_eq!(eval(&wb, "=IFS(A1<0,\"neg\",A1<10,\"small\",TRUE,\"big\")"), Value::Str("small".into()));
        assert_eq!(eval(&wb, "=IFS(A1<0,1)"), Value::Err(ErrKind::NA));
        assert_eq!(eval(&wb, "=IFERROR(B1,\"err\")"), Value::Str("err".into()));
        assert_eq!(eval(&wb, "=IFNA(B1,1)"), Value::Err(ErrKind::Div0));
        assert_eq!(eval(&wb, "=IFNA(NA(),1)"), Value::Num(1.0));
        assert_eq!(eval(&wb, "=AND(A1,TRUE)"), Value::Bool(true));
        assert_eq!(eval(&wb, "=AND(A1:A3)"), Value::Bool(false));
        assert_eq!(eval(&wb, "=OR(A2,FALSE)"), Value::Bool(false));
        assert_eq!(eval(&wb, "=XOR(TRUE,TRUE,TRUE)"), Value::Bool(true));
        assert_eq!(eval(&wb, "=NOT(A2)"), Value::Bool(true));
        assert_eq!(eval(&wb, "=SWITCH(A1,1,\"one\",5,\"five\",\"other\")"), Value::Str("five".into()));
        assert_eq!(eval(&wb, "=SWITCH(9,1,\"one\")"), Value::Err(ErrKind::NA));
        assert_eq!(eval(&wb, "=LET(x,2,y,x*3,x+y)"), Value::Num(8.0));
        assert_eq!(eval(&wb, "=LAMBDA(x,x*x)(4)"), Value::Num(16.0));
        assert_eq!(eval(&wb, "=LET(sq,LAMBDA(x,x*x),sq(5))"), Value::Num(25.0));
        assert_eq!(eval(&wb, "=SUM(MAP({1,2,3},LAMBDA(x,x*10)))"), Value::Num(60.0));
        assert_eq!(eval(&wb, "=REDUCE(0,{1,2,3},LAMBDA(a,b,a+b))"), Value::Num(6.0));
        assert_eq!(eval(&wb, "=INDEX(SCAN(0,{1,2,3},LAMBDA(a,b,a+b)),3)"), Value::Num(6.0));
        assert_eq!(eval(&wb, "=SUM(BYROW({1,2;3,4},LAMBDA(r,SUM(r))))"), Value::Num(10.0));
        assert_eq!(eval(&wb, "=INDEX(MAKEARRAY(2,3,LAMBDA(r,c,r*c)),2,3)"), Value::Num(6.0));
        assert_eq!(eval(&wb, "=SUM(IF({1,0,1},{1,2,3},10))"), Value::Num(14.0));
    }
}
