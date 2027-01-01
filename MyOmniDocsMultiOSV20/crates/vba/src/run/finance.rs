//! The library's financial functions. Money paid out is negative, as in the language.

use super::error::{RtError, Run};
use super::value::{Array, Value};
use std::rc::Rc;

fn arg(a: &[Value], i: usize, default: f64) -> Run<f64> {
    match a.get(i) {
        None | Some(Value::Missing) => Ok(default),
        Some(v) => v.to_f64(),
    }
}

fn ok(x: f64) -> Run<Value> {
    if x.is_finite() {
        Ok(Value::Double(x))
    } else {
        Err(RtError::new(5))
    }
}

pub fn pay(rate: f64, n: f64, pv: f64, fv: f64, due: f64) -> f64 {
    if rate == 0.0 {
        return -(pv + fv) / n;
    }
    let q = (1.0 + rate).powf(n);
    -(pv * q + fv) * rate / ((1.0 + rate * due) * (q - 1.0))
}

fn future(rate: f64, n: f64, pmt: f64, pv: f64, due: f64) -> f64 {
    if rate == 0.0 {
        return -(pv + pmt * n);
    }
    let q = (1.0 + rate).powf(n);
    -(pv * q + pmt * (1.0 + rate * due) * (q - 1.0) / rate)
}

fn present(rate: f64, n: f64, pmt: f64, fv: f64, due: f64) -> f64 {
    if rate == 0.0 {
        return -(fv + pmt * n);
    }
    let q = (1.0 + rate).powf(n);
    -(fv + pmt * (1.0 + rate * due) * (q - 1.0) / rate) / q
}

fn interest(rate: f64, per: f64, n: f64, pv: f64, fv: f64, due: f64) -> f64 {
    let p = pay(rate, n, pv, fv, due);
    if due != 0.0 && per == 1.0 {
        return 0.0;
    }
    let left = future(rate, per - 1.0, p, pv, due);
    let i = left * rate;
    if due != 0.0 { i / (1.0 + rate) } else { i }
}

pub fn pmt(a: &[Value]) -> Run<Value> {
    ok(pay(arg(a, 0, 0.0)?, arg(a, 1, 0.0)?, arg(a, 2, 0.0)?, arg(a, 3, 0.0)?, arg(a, 4, 0.0)?))
}
pub fn fv(a: &[Value]) -> Run<Value> {
    ok(future(arg(a, 0, 0.0)?, arg(a, 1, 0.0)?, arg(a, 2, 0.0)?, arg(a, 3, 0.0)?, arg(a, 4, 0.0)?))
}
pub fn pv(a: &[Value]) -> Run<Value> {
    ok(present(arg(a, 0, 0.0)?, arg(a, 1, 0.0)?, arg(a, 2, 0.0)?, arg(a, 3, 0.0)?, arg(a, 4, 0.0)?))
}
pub fn ipmt(a: &[Value]) -> Run<Value> {
    let (per, n) = (arg(a, 1, 1.0)?, arg(a, 2, 1.0)?);
    if per < 1.0 || per > n {
        return Err(RtError::new(5));
    }
    ok(interest(arg(a, 0, 0.0)?, per, n, arg(a, 3, 0.0)?, arg(a, 4, 0.0)?, arg(a, 5, 0.0)?))
}
pub fn ppmt(a: &[Value]) -> Run<Value> {
    let i = ipmt(a)?.to_f64()?;
    ok(pay(arg(a, 0, 0.0)?, arg(a, 2, 1.0)?, arg(a, 3, 0.0)?, arg(a, 4, 0.0)?, arg(a, 5, 0.0)?) - i)
}
pub fn nper(a: &[Value]) -> Run<Value> {
    let (r, p, pv, fv, due) = (arg(a, 0, 0.0)?, arg(a, 1, 0.0)?, arg(a, 2, 0.0)?, arg(a, 3, 0.0)?, arg(a, 4, 0.0)?);
    if r == 0.0 {
        return ok(-(pv + fv) / p);
    }
    let z = p * (1.0 + r * due) / r;
    ok(((z - fv) / (z + pv)).ln() / (1.0 + r).ln())
}

/// Finds where `f` is zero, starting near `x`.
fn solve(f: impl Fn(f64) -> f64, mut x: f64) -> Run<f64> {
    let mut x1 = x + 0.01;
    let mut y = f(x);
    for _ in 0..100 {
        let y1 = f(x1);
        if (y1 - y).abs() < 1e-300 {
            break;
        }
        let next = x1 - y1 * (x1 - x) / (y1 - y);
        x = x1;
        y = y1;
        x1 = if next <= -1.0 { (x - 0.999999) / 2.0 } else { next };
        if (x1 - x).abs() < 1e-12 {
            return Ok(x1);
        }
    }
    if f(x1).abs() < 1e-6 { Ok(x1) } else { Err(RtError::new(5)) }
}

pub fn rate(a: &[Value]) -> Run<Value> {
    let (n, p, pv, fv, due) = (arg(a, 0, 1.0)?, arg(a, 1, 0.0)?, arg(a, 2, 0.0)?, arg(a, 3, 0.0)?, arg(a, 4, 0.0)?);
    ok(solve(|r| future(r, n, p, pv, due) - fv, arg(a, 5, 0.1)?)?)
}
fn list(v: &Value) -> Run<Vec<f64>> {
    match v {
        Value::Array(a) => a.data.iter().map(Value::to_f64).collect(),
        _ => Err(RtError::new(13)),
    }
}
fn net(rate: f64, l: &[f64]) -> f64 {
    l.iter().enumerate().map(|(i, v)| v / (1.0 + rate).powi(i as i32 + 1)).sum()
}
pub fn npv(a: &[Value]) -> Run<Value> {
    ok(net(a[0].to_f64()?, &list(&a[1])?))
}
pub fn irr(a: &[Value]) -> Run<Value> {
    let l = list(&a[0])?;
    if !l.iter().any(|x| *x > 0.0) || !l.iter().any(|x| *x < 0.0) {
        return Err(RtError::new(5));
    }
    ok(solve(|r| net(r, &l), arg(a, 1, 0.1)?)?)
}
pub fn mirr(a: &[Value]) -> Run<Value> {
    let l = list(&a[0])?;
    let (finance, reinvest) = (arg(a, 1, 0.0)?, arg(a, 2, 0.0)?);
    let n = l.len() as f64;
    let part = |f: &dyn Fn(f64) -> bool| l.iter().map(|v| if f(*v) { *v } else { 0.0 }).collect::<Vec<_>>();
    let plus = net(reinvest, &part(&|v| v > 0.0)) * (1.0 + reinvest).powf(n);
    let minus = net(finance, &part(&|v| v < 0.0)) * (1.0 + finance);
    if minus == 0.0 {
        return Err(RtError::new(11));
    }
    ok((-plus / minus).powf(1.0 / (n - 1.0)) - 1.0)
}
pub fn sln(a: &[Value]) -> Run<Value> {
    ok((arg(a, 0, 0.0)? - arg(a, 1, 0.0)?) / arg(a, 2, 1.0)?)
}
pub fn syd(a: &[Value]) -> Run<Value> {
    let (c, s, l, p) = (arg(a, 0, 0.0)?, arg(a, 1, 0.0)?, arg(a, 2, 1.0)?, arg(a, 3, 1.0)?);
    ok((c - s) * (l - p + 1.0) * 2.0 / (l * (l + 1.0)))
}
pub fn ddb(a: &[Value]) -> Run<Value> {
    let (cost, salvage, life, period, factor) = (arg(a, 0, 0.0)?, arg(a, 1, 0.0)?, arg(a, 2, 1.0)?, arg(a, 3, 1.0)?, arg(a, 4, 2.0)?);
    if period < 1.0 || period > life {
        return Err(RtError::new(5));
    }
    let (mut gone, mut this) = (0.0, 0.0);
    for _ in 0..period.ceil() as i64 {
        this = ((cost - gone) * (factor / life).min(1.0)).min(cost - salvage - gone).max(0.0);
        gone += this;
    }
    ok(this)
}

/// For tests and hosts: numbers as an array value.
pub fn numbers(l: &[f64]) -> Value {
    Value::Array(Rc::new(Array::list(l.iter().map(|x| Value::Double(*x)).collect())))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(l: &[f64]) -> Vec<Value> {
        l.iter().map(|x| Value::Double(*x)).collect()
    }
    fn near(v: Run<Value>, want: f64) {
        let x = v.unwrap().to_f64().unwrap();
        assert!((x - want).abs() < 0.005, "{x} {want}");
    }

    #[test]
    fn money() {
        near(pmt(&d(&[0.08 / 12.0, 10.0, 10000.0])), -1037.03);
        near(fv(&d(&[0.06 / 12.0, 10.0, -200.0, -500.0, 1.0])), 2581.40);
        near(pv(&d(&[0.08 / 12.0, 240.0, 500.0])), -59777.15);
        near(nper(&d(&[0.01, -100.0, -1000.0, 10000.0, 1.0])), 59.67);
        assert!((rate(&d(&[48.0, -200.0, 8000.0])).unwrap().to_f64().unwrap() - 0.00770147).abs() < 1e-7);
        near(ipmt(&d(&[0.1 / 12.0, 1.0, 36.0, 8000.0])), -66.67);
        near(ppmt(&d(&[0.1 / 12.0, 1.0, 24.0, 2000.0])), -75.62);
        near(npv(&[Value::Double(0.1), numbers(&[-10000.0, 3000.0, 4200.0, 6800.0])]), 1188.44);
        assert!((irr(&[numbers(&[-70000.0, 12000.0, 15000.0, 18000.0, 21000.0, 26000.0])]).unwrap().to_f64().unwrap() - 0.0866).abs() < 1e-4);
        assert!((mirr(&[numbers(&[-120000.0, 39000.0, 30000.0, 21000.0, 37000.0, 46000.0]), Value::Double(0.1), Value::Double(0.12)]).unwrap().to_f64().unwrap() - 0.1261).abs() < 1e-4);
        near(sln(&d(&[30000.0, 7500.0, 10.0])), 2250.0);
        near(syd(&d(&[30000.0, 7500.0, 10.0, 1.0])), 4090.91);
        near(ddb(&d(&[2400.0, 300.0, 10.0, 2.0])), 384.0);
    }
}
