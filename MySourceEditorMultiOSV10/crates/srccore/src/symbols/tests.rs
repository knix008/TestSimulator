use super::*;
use crate::lang::by_id;

fn syms(id: &str, src: &str) -> Vec<Symbol> {
    parse(src, by_id(id).unwrap())
}
fn names(id: &str, src: &str) -> Vec<(String, &'static str)> {
    syms(id, src).into_iter().map(|s| (s.name, s.kind)).collect()
}
fn has(v: &[(String, &'static str)], name: &str, kind: &str) -> bool {
    v.iter().any(|(n, k)| n == name && *k == kind)
}
#[track_caller]
fn expect(id: &str, src: &str, want: &[(&str, &str)]) {
    let got = names(id, src);
    for (n, k) in want {
        assert!(has(&got, n, k), "{id}: missing {n} ({k}) in {got:?}");
    }
}

#[test]
fn c_language() {
    let src = r#"
#include <stdio.h>
#define MAX_LEN 128
#define SQUARE(x) ((x) * (x))
typedef unsigned int uint;
typedef int (*Callback)(int, void *);
typedef struct { int x, y; } Point;
typedef struct node { struct node *next; int value; } Node;
struct config { const char *name; int flags : 3; };
enum color { RED, GREEN = 2, BLUE };
static int counter = 0;
extern const char *names[];
int add(int a, int b);
static inline int
square(int v)
{
    return SQUARE(v);
}
int main(int argc, char **argv) {
    printf("%d\n", add(1, 2));
    if (argc > 1) { square(3); }
    return 0;
}
"#;
    expect("c", src, &[("MAX_LEN", "macro"), ("SQUARE", "macro"), ("uint", "typedef"), ("Callback", "typedef"), ("Point", "struct"), ("node", "struct"), ("Node", "typedef"), ("config", "struct"), ("name", "field"), ("flags", "field"), ("color", "enum"), ("RED", "enumerator"), ("GREEN", "enumerator"), ("BLUE", "enumerator"), ("counter", "variable"), ("names", "variable"), ("add", "prototype"), ("square", "function"), ("main", "function")]);
    let s = syms("c", src);
    let main = s.iter().find(|s| s.name == "main").unwrap();
    assert_eq!(main.calls, vec!["printf", "add", "square"]);
    assert_eq!((main.line, main.end_line), (19, 23));
    let x = s.iter().find(|s| s.name == "x").unwrap();
    assert_eq!(x.parent.as_deref(), Some("Point"));
    assert!(!s.iter().any(|s| s.name == "if" || s.name == "printf"));
}

#[test]
fn cpp_language() {
    let src = r#"
namespace app {
namespace detail { int helper(); }
template <typename T>
class Stack : public Container<T>, private Logger {
public:
    Stack();
    ~Stack();
    void push(const T& v) { items.push_back(v); }
    T pop() const;
    bool operator==(const Stack& o) const;
    static constexpr int kMax = 10;
private:
    std::vector<T> items;
};
enum class Mode : int { Fast, Slow };
}
template <typename T> T app::Stack<T>::pop() const { return items.back(); }
app::Stack<int>::Stack() : items() {}
extern "C" { void c_api(void); }
using Bytes = std::vector<unsigned char>;
"#;
    expect("cpp", src, &[("app", "namespace"), ("detail", "namespace"), ("helper", "prototype"), ("Stack", "class"), ("push", "method"), ("pop", "prototype"), ("operator==", "prototype"), ("kMax", "field"), ("items", "field"), ("Mode", "enum"), ("Fast", "enumerator"), ("c_api", "prototype"), ("Bytes", "typedef")]);
    let s = syms("cpp", src);
    let class = s.iter().find(|s| s.name == "Stack" && s.kind == "class").unwrap();
    assert_eq!(class.bases, vec!["Container", "Logger"]);
    let pop_def = s.iter().find(|s| s.name == "pop" && s.kind == "method").expect("out-of-class pop");
    assert_eq!(pop_def.parent.as_deref(), Some("app::Stack"));
    assert!(s.iter().any(|s| s.name == "Stack" && s.kind == "method"));
    assert!(s.iter().any(|s| s.name == "~Stack" && s.kind == "prototype"));
}

#[test]
fn java_csharp() {
    let java = r#"
package com.example.app;
import java.util.List;
@Service
public class UserService extends BaseService implements Runnable, AutoCloseable {
    private static final int LIMIT = 5;
    private final List<String> names = new ArrayList<>();
    public UserService(String n) { super(n); }
    @Override
    public void run() { process(names); }
    public <T> T find(Class<T> type) throws IOException { return null; }
    interface Listener { void changed(int v); }
    enum State { ON, OFF; boolean isOn() { return this == ON; } }
}
"#;
    expect("java", java, &[("com.example.app", "package"), ("UserService", "class"), ("LIMIT", "field"), ("names", "field"), ("UserService", "method"), ("run", "method"), ("find", "method"), ("Listener", "interface"), ("changed", "prototype"), ("State", "enum"), ("ON", "enumerator"), ("OFF", "enumerator"), ("isOn", "method")]);
    let s = syms("java", java);
    assert_eq!(s.iter().find(|s| s.name == "UserService" && s.kind == "class").unwrap().bases, vec!["BaseService", "Runnable", "AutoCloseable"]);
    let cs = r#"
using System;
namespace Shop.Models
{
    [Serializable]
    public record Item(string Name);
    public interface IRepo<T> where T : class { T Get(int id); }
    public sealed class Cart : IDisposable
    {
        public const int Max = 3;
        public int Count { get; private set; }
        public decimal Total => items.Sum();
        private readonly List<Item> items = new();
        public Cart() { }
        public void Add(Item i) { items.Add(i); Count++; }
        public void Dispose() => items.Clear();
        public Item this[int i] { get { return items[i]; } }
    }
}
"#;
    expect("csharp", cs, &[("Shop.Models", "namespace"), ("IRepo", "interface"), ("Get", "prototype"), ("Cart", "class"), ("Max", "constant"), ("Count", "property"), ("items", "field"), ("Cart", "method"), ("Add", "method"), ("Dispose", "method"), ("this[]", "property")]);
}

#[test]
fn javascript_typescript() {
    let js = r#"
import { x } from './x.js';
export const API = 'https://example';
let counter = 0
export function start(opts) {
  const inner = () => helper(opts);
  function nested() { return inner(); }
  return nested();
}
const helper = async (o) => {
  await fetch(API);
}
export default class App extends Base {
  state = {};
  constructor(props) { super(props); this.init(); }
  render() { return h('div'); }
  handleClick = (e) => { this.setState({}); }
  static create() { return new App(); }
}
module.exports.legacy = function legacy() {};
"#;
    expect("javascript", js, &[("API", "constant"), ("counter", "variable"), ("start", "function"), ("nested", "function"), ("helper", "function"), ("App", "class"), ("constructor", "method"), ("render", "method"), ("handleClick", "method"), ("create", "method")]);
    let s = syms("javascript", js);
    assert_eq!(s.iter().find(|s| s.name == "App").unwrap().bases, vec!["Base"]);
    assert!(s.iter().find(|s| s.name == "start").unwrap().calls.contains(&"nested".to_string()));
    let ts = r#"
export interface Shape { area(): number; name?: string }
export type Id = string | number;
export enum Dir { Up = 1, Down }
namespace Geo { export function dist(a: P, b: P): number { return 0; } }
export abstract class Circle implements Shape {
  private r: number = 1;
  constructor(private readonly radius: number) {}
  area(): number { return Math.PI * this.radius ** 2; }
  abstract draw(ctx: CanvasRenderingContext2D): void;
}
function overload(a: string): void;
function overload(a: any) {}
"#;
    expect("typescript", ts, &[("Shape", "interface"), ("Id", "typedef"), ("Dir", "enum"), ("Up", "enumerator"), ("Down", "enumerator"), ("Geo", "namespace"), ("dist", "function"), ("Circle", "class"), ("r", "field"), ("area", "method"), ("overload", "function")]);
}

#[test]
fn go_rust() {
    let go = r#"
package server

import (
	"fmt"
)

const (
	DefaultPort = 8080
	maxConns    = 100
)

var logger = newLogger()

type Handler func(w Writer)

type Server struct {
	Config
	addr string
	port int
}

type Store interface {
	Get(key string) (string, error)
}

func New(addr string) *Server {
	return &Server{addr: addr}
}

func (s *Server) Start() error {
	fmt.Println("start", s.addr)
	return s.listen()
}
"#;
    expect("go", go, &[("server", "package"), ("DefaultPort", "constant"), ("maxConns", "constant"), ("logger", "variable"), ("Handler", "typedef"), ("Server", "struct"), ("addr", "field"), ("Store", "interface"), ("Get", "method"), ("New", "function"), ("Start", "method")]);
    let s = syms("go", go);
    let start = s.iter().find(|s| s.name == "Start").unwrap();
    assert_eq!(start.parent.as_deref(), Some("Server"));
    assert_eq!(start.calls, vec!["Println", "listen"]);
    assert_eq!(s.iter().find(|s| s.name == "Server").unwrap().bases, vec!["Config"]);
    let rs = r#"
use std::fmt;
pub const LIMIT: usize = 10;
static mut COUNT: u32 = 0;
#[derive(Debug, Clone)]
pub struct Point { pub x: i32, y: i32 }
pub struct Unit;
pub enum Shape { Circle(f64), Rect { w: f64, h: f64 }, Empty }
pub trait Area: fmt::Debug { fn area(&self) -> f64; fn name(&self) -> &str { "shape" } }
impl Area for Shape {
    fn area(&self) -> f64 { match self { Shape::Circle(r) => r * r, _ => helper(0.0) } }
}
impl<T> Wrapper<T> where T: Clone { pub fn new(v: T) -> Self { Wrapper(v) } }
mod tests { #[test] fn works() { assert!(true); } }
macro_rules! square { ($x:expr) => { $x * $x }; }
type Map = std::collections::HashMap<String, u32>;
fn helper(v: f64) -> f64 { println!("{}", v); v }
"#;
    expect("rust", rs, &[("LIMIT", "constant"), ("COUNT", "variable"), ("Point", "struct"), ("x", "field"), ("Unit", "struct"), ("Shape", "enum"), ("Circle", "enumerator"), ("Rect", "enumerator"), ("Empty", "enumerator"), ("Area", "trait"), ("area", "prototype"), ("name", "method"), ("Shape", "impl"), ("area", "method"), ("Wrapper", "impl"), ("new", "method"), ("tests", "module"), ("works", "function"), ("square", "macro"), ("Map", "typedef"), ("helper", "function")]);
    let s = syms("rust", rs);
    assert_eq!(s.iter().find(|s| s.kind == "impl" && s.name == "Shape").unwrap().bases, vec!["Area"]);
    assert!(s.iter().find(|s| s.name == "helper").unwrap().calls.contains(&"println!".to_string()));
}

#[test]
fn python() {
    let py = r#"
import os
MAX = 10
cache = {}

class Model(Base, metaclass=Meta):
    """Docs."""
    name: str = ""
    count = 0

    def __init__(self, n):
        self.n = n
        self.setup()

    @property
    def size(self):
        return len(self.n)

    class Meta:
        ordering = ["id"]

async def fetch(url):
    def inner():
        return os.path.join(url)
    return inner()

def main():
    m = Model(1)
    print(fetch("x"))
"#;
    expect("python", py, &[("MAX", "constant"), ("cache", "variable"), ("Model", "class"), ("name", "field"), ("count", "field"), ("__init__", "method"), ("size", "method"), ("Meta", "class"), ("fetch", "function"), ("inner", "function"), ("main", "function")]);
    let s = syms("python", py);
    let model = s.iter().find(|s| s.name == "Model").unwrap();
    assert_eq!(model.bases, vec!["Base"]);
    assert_eq!((model.line, model.end_line), (6, 20));
    assert_eq!(s.iter().find(|s| s.name == "main").unwrap().calls, vec!["Model", "print", "fetch"]);
    assert_eq!(s.iter().find(|s| s.name == "inner").unwrap().parent.as_deref(), Some("fetch"));
}

#[test]
fn keyword_languages() {
    expect("ruby", "module Shop\n  VERSION = '1'\n  class Cart < Base\n    def add(item)\n      items.each do |i|\n        puts i\n      end\n    end\n    def self.build\n    end\n  end\nend\n", &[("Shop", "module"), ("VERSION", "constant"), ("Cart", "class"), ("add", "method"), ("build", "method")]);
    let r = syms("ruby", "class A\n  def x\n    if y\n      z\n    end\n  end\nend\n");
    assert_eq!(r.iter().find(|s| s.name == "x").unwrap().end_line, 6);
    expect("lua", "local M = {}\nfunction M.greet(n)\n  print(n)\nend\nlocal function helper()\nend\nM.run = function() helper() end\nreturn M\n", &[("greet", "method"), ("helper", "function"), ("run", "method")]);
    expect("pascal", "unit Shapes;\ninterface\ntype\n  TShape = class(TObject)\n    procedure Draw; virtual;\n  end;\n  TPoint = record X, Y: Integer; end;\nimplementation\nprocedure TShape.Draw;\nbegin\nend;\nfunction Area(r: Double): Double;\nbegin\nend;\nend.\n", &[("Shapes", "module"), ("TShape", "class"), ("Draw", "prototype"), ("TPoint", "struct"), ("Draw", "method"), ("Area", "function")]);
    expect("vb", "Public Class Form1\n    Private Const MAX As Integer = 5\n    Public Sub New()\n    End Sub\n    Public Property Name As String\n    Private Function Calc(x As Integer) As Integer\n        Return x\n    End Function\nEnd Class\nModule Main\n    Sub Run()\n    End Sub\nEnd Module\n", &[("Form1", "class"), ("MAX", "constant"), ("New", "method"), ("Name", "property"), ("Calc", "method"), ("Main", "module"), ("Run", "function")]);
    expect("fortran", "program demo\n  call work()\ncontains\n  integer function twice(x)\n  end function\n  subroutine work()\n  end subroutine\nend program\nmodule types\n  type :: point\n  end type\nend module\n", &[("demo", "module"), ("twice", "function"), ("work", "procedure"), ("types", "module"), ("point", "struct")]);
    expect("verilog", "module counter(input clk);\n  function automatic [3:0] inc(input [3:0] v);\n  endfunction\n  task reset;\n  endtask\nendmodule\n", &[("counter", "module"), ("inc", "function"), ("reset", "procedure")]);
    expect("haskell", "module Main where\ndata Shape = Circle Double\nclass Show a => Pretty a where\nmain :: IO ()\nmain = print 1\narea s = 0\n", &[("Main", "module"), ("Shape", "struct"), ("Pretty", "interface"), ("main", "function"), ("area", "function")]);
    expect("julia", "module Geo\nstruct Point\n  x::Float64\nend\nmutable struct Box\nend\nfunction dist(a, b)\n  if a\n  end\nend\nend\n", &[("Geo", "module"), ("Point", "class"), ("Box", "class"), ("dist", "function")]);
    expect("elixir", "defmodule App.Server do\n  def start(x), do: x\n  defp loop(s) do\n    receive do\n      m -> m\n    end\n  end\nend\n", &[("App.Server", "module"), ("start", "function"), ("loop", "function")]);
    expect("matlab", "function [a, b] = stats(x)\n  a = mean(x);\nend\nfunction plotit(y)\nend\n", &[("stats", "function"), ("plotit", "function")]);
    expect("r", "square <- function(x) {\n  x^2\n}\nsetClass(\"Person\", representation(name = \"character\"))\n", &[("square", "function"), ("Person", "class")]);
    expect("perl", "package Foo::Bar;\nsub new {\n  my $c = shift;\n}\nsub run { }\n", &[("Foo::Bar", "package"), ("new", "function"), ("run", "function")]);
    expect("erlang", "-module(math2).\n-record(point, {x, y}).\n-define(PI, 3.14).\nadd(A, B) -> A + B.\nadd(A) -> A.\n", &[("math2", "module"), ("point", "struct"), ("PI", "macro"), ("add", "function")]);
    expect("vhdl", "entity adder is\nend entity;\narchitecture rtl of adder is\nbegin\n  p1 : process(clk)\n  begin\n  end process;\nend architecture;\n", &[("adder", "module"), ("rtl", "module"), ("p1", "procedure")]);
}

#[test]
fn other_languages() {
    expect("shell", "#!/bin/bash\nPREFIX=/usr\nfunction setup() {\n  echo hi\n}\nbuild_all () {\n  setup\n}\n", &[("PREFIX", "variable"), ("setup", "function"), ("build_all", "function")]);
    expect("powershell", "function Get-Thing {\n param($x)\n}\nclass Car { }\n", &[("Get-Thing", "function"), ("Car", "class")]);
    expect("batch", "@echo off\ngoto :main\n:main\necho hi\n:cleanup\n", &[("main", "label"), ("cleanup", "label")]);
    expect("sql", "CREATE TABLE IF NOT EXISTS dbo.users (\n  id INT PRIMARY KEY,\n  name VARCHAR(20),\n  PRIMARY KEY (id)\n);\nCREATE OR REPLACE VIEW active AS SELECT 1;\ncreate procedure do_it() begin end;\nCREATE INDEX idx_name ON users(name);\n", &[("users", "table"), ("id", "field"), ("name", "field"), ("active", "view"), ("do_it", "procedure"), ("idx_name", "index")]);
    expect("asm", "section .text\nglobal _start\n_start:\n  call print\n.loop:\n  jmp .loop\nprint:\n  ret\nmsg db 'hi', 0\n%macro PUSHALL 0\n%endmacro\n", &[("_start", "label"), (".loop", "label"), ("print", "label"), ("msg", "variable"), ("PUSHALL", "macro")]);
    expect("html", "<!doctype html>\n<html><head><style>\n.btn { color: red }\n</style></head>\n<body>\n<h1>Title <b>x</b></h1>\n<div id=\"main\"></div>\n<script>\nfunction init() { }\n</script>\n</body></html>\n", &[("Title x", "heading"), ("div#main", "element"), (".btn", "selector"), ("init", "function")]);
    expect("xml", "<?xml version=\"1.0\"?>\n<project>\n  <dependencies>\n    <dependency name=\"core\"/>\n  </dependencies>\n</project>\n", &[("project", "element"), ("dependencies", "element"), ("dependency#core", "element")]);
    expect("css", ":root { --main: #fff; }\n@media (max-width: 600px) {\n  .nav a:hover { color: red; }\n}\n@keyframes spin { from { } }\n", &[(":root", "selector"), ("--main", "variable"), ("@media (max-width: 600px)", "section"), (".nav a:hover", "selector"), ("spin", "function")]);
    expect("scss", "$gap: 4px;\n@mixin flex($d) { display: flex; }\n.card { .title { } }\n", &[("$gap", "variable"), ("flex", "macro"), (".card", "selector"), (".title", "selector")]);
    expect("json", "{\n  \"name\": \"x\",\n  \"scripts\": { \"build\": \"vite\" },\n  \"list\": [ { \"deep\": 1 } ]\n}\n", &[("name", "key"), ("scripts", "key"), ("build", "key"), ("list", "key")]);
    expect("yaml", "name: ci\non:\n  push:\n    branches: [main]\njobs:\n  build:\n    runs-on: ubuntu\n", &[("name", "key"), ("on", "key"), ("push", "key"), ("jobs", "key"), ("build", "key"), ("runs-on", "key")]);
    expect("toml", "[package]\nname = \"x\"\n[[bin]]\npath = \"a\"\n", &[("package", "section"), ("name", "key"), ("bin", "section"), ("path", "key")]);
    expect("ini", "; c\n[general]\nkey=value\n", &[("general", "section"), ("key", "key")]);
    expect("markdown", "# Title\nText\n## Part\n```\n# not a heading\n```\nSetext\n------\n", &[("Title", "heading"), ("Part", "heading"), ("Setext", "heading")]);
    expect("makefile", "CC := gcc\nall: app lib\napp: main.o\n\t$(CC) -o app\n.PHONY: all\n", &[("CC", "variable"), ("all", "target"), ("app", "target")]);
    expect("cmake", "project(demo)\nadd_executable(app main.c)\nfunction(helper arg)\nendfunction()\n", &[("demo", "module"), ("app", "target"), ("helper", "function")]);
    expect("dockerfile", "FROM node:20 AS build\nARG VERSION\nFROM nginx\n", &[("build", "stage"), ("VERSION", "variable")]);
    expect("diff", "diff --git a/x.c b/x.c\n--- a/x.c\n+++ b/x.c\n@@ -1,2 +1,2 @@ main\n-a\n+b\n", &[("x.c", "section")]);
    expect("kotlin", "package app\nclass User(val name: String) : Person(name) {\n    fun greet() { println(name) }\n}\nfun String.shout() = uppercase()\nobject Registry { val all = mutableListOf<User>() }\nval top = 1\n", &[("User", "class"), ("greet", "method"), ("Registry", "class"), ("top", "variable")]);
    expect("swift", "protocol Drawable { func draw() }\nstruct Point: Drawable {\n  var x: Int\n  func draw() { render(x) }\n}\nenum Dir { case up, down }\nextension Point { }\n", &[("Drawable", "interface"), ("Point", "struct"), ("draw", "method"), ("Dir", "enum"), ("up", "enumerator"), ("down", "enumerator"), ("Point", "extension")]);
    expect("php", "<?php\nnamespace App\\Http;\nclass Controller extends Base {\n  public function index($r) { return view('x'); }\n}\nfunction helper() {}\n", &[("Controller", "class"), ("index", "method"), ("helper", "function")]);
    expect("scala", "object Main {\n  def main(args: Array[String]): Unit = { run() }\n}\ntrait Shape { def area: Double }\nclass Circle(r: Double) extends Shape { }\n", &[("Main", "class"), ("main", "method"), ("Shape", "trait"), ("Circle", "class")]);
    expect("dart", "class Counter extends ChangeNotifier {\n  int value = 0;\n  void increment() { value++; notifyListeners(); }\n}\nvoid main() { runApp(App()); }\n", &[("Counter", "class"), ("value", "field"), ("increment", "method"), ("main", "function")]);
}

#[test]
fn every_language_parses() {
    // A mixed text in every language: no panic, sorted output.
    let text = "int a; def f(x): pass\nfunction g() { return 1 }\n# x\nclass X { }\n<a id=\"b\">\n[s]\nk = v\n";
    for l in crate::lang::LANGUAGES {
        let s = parse(text, l);
        assert!(s.windows(2).all(|w| (w[0].line, w[0].col) <= (w[1].line, w[1].col)), "{}", l.id);
        let s = parse("", l);
        assert!(s.is_empty(), "{}", l.id);
        let s = parse("{{{{ (((( [[[[ \"unterminated", l);
        let _ = s;
    }
}
