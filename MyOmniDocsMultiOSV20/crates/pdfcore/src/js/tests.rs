use super::*;

fn run(src: &str) -> String {
    let mut h = NoHost;
    let mut it = Interp::new(&mut h);
    match it.run(src) {
        Ok(v) => it.to_str(&v).map(|s| s.to_string()).unwrap_or_else(|_| "?".into()),
        Err(e) => format!("error: {e}"),
    }
}

#[test]
fn numbers_and_strings() {
    assert_eq!(run("1 + 2 * 3"), "7");
    assert_eq!(run("0.1 + 0.2"), "0.30000000000000004");
    assert_eq!(run("'a' + 1 + 2"), "a12");
    assert_eq!(run("1 + 2 + 'a'"), "3a");
    assert_eq!(run("(1234.5678).toFixed(2)"), "1234.57");
    assert_eq!(run("(1.005).toFixed(2)"), "1.00");
    assert_eq!(run("(2.5).toFixed(0)"), "3");
    assert_eq!(run("1e21"), "1e+21");
    assert_eq!(run("Number('12px')"), "NaN");
    assert_eq!(run("parseInt('12px')"), "12");
    assert_eq!(run("parseFloat(' 3.5e2kg')"), "350");
    assert_eq!(run("(255).toString(16)"), "ff");
    assert_eq!(run("'Hello'.toUpperCase().split('').reverse().join('-')"), "O-L-L-E-H");
    assert_eq!(run("'a,b,,c'.split(',').length"), "4");
    assert_eq!(run("'abc'.substr(-2)"), "bc");
    assert_eq!(run("'  x '.trim() + '|'"), "x|");
    assert_eq!(run("`sum ${1 + 1} and ${'x'.repeat(3)}`"), "sum 2 and xxx");
    assert_eq!(run("'5' == 5 && null == undefined && !('5' === 5)"), "true");
    assert_eq!(run("typeof undeclared + typeof null + typeof function(){}"), "undefinedobjectfunction");
}

#[test]
fn functions_objects_and_control() {
    assert_eq!(run("function f(n) { return n < 2 ? n : f(n - 1) + f(n - 2); } f(15)"), "610");
    assert_eq!(run("var o = { a: 1, get b() { return this.a + 1; } }; o.a = 5; o.b"), "6");
    assert_eq!(run("var s = 0; for (var i = 0; i < 10; i++) { if (i == 3) continue; if (i == 8) break; s += i; } s"), "25");
    assert_eq!(run("var a = [3, 1, 2]; a.sort(); a.join()"), "1,2,3");
    assert_eq!(run("[10, 9, 1].sort(function (x, y) { return x - y; }).join()"), "1,9,10");
    assert_eq!(run("[1,2,3].map(x => x * 2).filter(x => x > 2).reduce((a, b) => a + b, 0)"), "10");
    assert_eq!(run("var k = []; for (var p in { x: 1, y: 2 }) k.push(p); k.join()"), "x,y");
    assert_eq!(run("var t = 0; for (const v of [1, 2, 3]) t += v; t"), "6");
    assert_eq!(run("try { null.x } catch (e) { e.name }"), "TypeError");
    assert_eq!(run("try { throw new RangeError('far') } catch (e) { e.message + (e instanceof Error) }"), "fartrue");
    assert_eq!(run("var r = ''; switch (2) { case 1: r += 'a'; case 2: r += 'b'; case 3: r += 'c'; break; default: r += 'd'; } r"), "bc");
    assert_eq!(run("function C(x) { this.x = x; } C.prototype.twice = function () { return this.x * 2; }; new C(4).twice()"), "8");
    assert_eq!(run("var [a, , b = 7] = [1, 2]; var { c, d: e } = { c: 3, d: 4 }; a + b + c + e"), "15");
    assert_eq!(run("(function () { return arguments.length; })(1, 2, 3)"), "3");
    assert_eq!(run("var f = function (...r) { return r.length; }; f(1, 2)"), "2");
    assert_eq!(run("var x = 1; { let x = 2; } x"), "1");
    assert_eq!(run("JSON.stringify({ a: [1, 'b', null], c: { d: true } })"), r#"{"a":[1,"b",null],"c":{"d":true}}"#);
    assert_eq!(run("JSON.parse('{\"a\":[1,2]}').a[1]"), "2");
    assert_eq!(run("outer: for (var i = 0; i < 3; i++) { for (var j = 0; j < 3; j++) { if (j == 1) continue outer; if (i == 2) break outer; } } i"), "2");
}

#[test]
fn patterns_and_dates() {
    assert_eq!(run("/^\\d{3}-\\d{4}$/.test('555-1234')"), "true");
    assert_eq!(run("'a1b22c333'.replace(/\\d+/g, function (m) { return '[' + m.length + ']'; })"), "a[1]b[2]c[3]");
    assert_eq!(run("'John Smith'.replace(/(\\w+)\\s(\\w+)/, '$2, $1')"), "Smith, John");
    assert_eq!(run("'2026-12-21'.match(/(\\d+)-(\\d+)/)[2]"), "12");
    assert_eq!(run("var d = new Date(2026, 11, 21, 10, 30); d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate() + ' ' + d.getDay()"), "2026/12/21 1");
    assert_eq!(run("new Date(Date.UTC(2000, 0, 1)).toISOString()"), "2000-01-01T00:00:00.000Z");
    assert_eq!(run("var d = new Date(2026, 0, 31); d.setMonth(1); d.getMonth() + ':' + d.getDate()"), "2:3");
}

#[test]
fn closed_room() {
    // Endless loops and deep recursion stop; making code from text is refused.
    assert!(run("while (true) {}").contains("too long"));
    assert!(run("function f() { return f(); } f()").contains("recursion"));
    assert!(run("Function('return 1')()").contains("not allowed"));
    assert!(run("eval('1')").starts_with("error"));
    assert!(run("x = ").starts_with("error: SyntaxError"));
}

