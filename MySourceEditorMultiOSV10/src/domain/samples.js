// The sample project of the start page: a small code base in several languages (no files ship with the program),
// so the symbol window, the relation window (callers, callees, class tree), references, the context window, find
// in files and smart rename can be tried at once. Opening one sample indexes all of them under "samples/".

const C_LIST_H = `/* list.h — a singly linked list of integers */
#ifndef LIST_H
#define LIST_H

#include <stddef.h>

#define LIST_MAX 1024

typedef struct node {
    int value;
    struct node *next;
} Node;

typedef struct {
    Node *head;
    size_t count;
} List;

List *list_new(void);
void list_free(List *list);
int list_push(List *list, int value);
int list_sum(const List *list);
void list_print(const List *list);

#endif /* LIST_H */
`;

const C_LIST_C = `/* list.c — the list functions */
#include <stdio.h>
#include <stdlib.h>
#include "list.h"

static Node *node_new(int value)
{
    Node *n = malloc(sizeof *n);
    if (n) {
        n->value = value;
        n->next = NULL;
    }
    return n;
}

List *list_new(void)
{
    List *list = calloc(1, sizeof *list);
    return list;
}

void list_free(List *list)
{
    Node *n = list ? list->head : NULL;
    while (n) {
        Node *next = n->next;
        free(n);
        n = next;
    }
    free(list);
}

int list_push(List *list, int value)
{
    if (list->count >= LIST_MAX)
        return -1;
    Node *n = node_new(value);
    if (!n)
        return -1;
    n->next = list->head;
    list->head = n;
    list->count++;
    return 0;
}

int list_sum(const List *list)
{
    int sum = 0;
    for (Node *n = list->head; n; n = n->next)
        sum += n->value;
    return sum;
}

void list_print(const List *list)
{
    printf("[");
    for (Node *n = list->head; n; n = n->next)
        printf(n->next ? "%d, " : "%d", n->value);
    printf("] (%zu items, sum %d)\\n", list->count, list_sum(list));
}
`;

const C_MAIN = `/* main.c — builds a list and prints it */
#include <stdio.h>
#include "list.h"

enum mode { MODE_QUIET, MODE_VERBOSE = 2 };

static int fill(List *list, int n)
{
    for (int i = 1; i <= n; i++)
        if (list_push(list, i * i) != 0)
            return -1;
    return 0;
}

int main(int argc, char **argv)
{
    enum mode mode = argc > 1 ? MODE_VERBOSE : MODE_QUIET;
    List *list = list_new();
    if (!list || fill(list, 10) != 0) {
        fprintf(stderr, "out of memory\\n");
        return 1;
    }
    if (mode == MODE_VERBOSE)
        list_print(list);
    printf("sum = %d\\n", list_sum(list));
    list_free(list);
    return 0;
}
`;

const CPP_SHAPES = `// shapes.hpp — a small class hierarchy
#pragma once
#include <memory>
#include <string>
#include <vector>

namespace geo {

class Shape {
public:
    virtual ~Shape() = default;
    virtual double area() const = 0;
    virtual std::string name() const { return "shape"; }
};

class Circle : public Shape {
public:
    explicit Circle(double r) : radius_(r) {}
    double area() const override;
    std::string name() const override { return "circle"; }
private:
    double radius_;
};

class Rect : public Shape {
public:
    Rect(double w, double h) : w_(w), h_(h) {}
    double area() const override { return w_ * h_; }
    std::string name() const override { return "rect"; }
private:
    double w_, h_;
};

class Square final : public Rect {
public:
    explicit Square(double side) : Rect(side, side) {}
    std::string name() const override { return "square"; }
};

double total_area(const std::vector<std::unique_ptr<Shape>>& shapes);

} // namespace geo
`;

const CPP_MAIN = `// shapes.cpp — the shapes in use
#include "shapes.hpp"
#include <cmath>
#include <iostream>

namespace geo {

double Circle::area() const { return M_PI * radius_ * radius_; }

double total_area(const std::vector<std::unique_ptr<Shape>>& shapes)
{
    double sum = 0;
    for (const auto& s : shapes) sum += s->area();
    return sum;
}

} // namespace geo

int main()
{
    std::vector<std::unique_ptr<geo::Shape>> shapes;
    shapes.push_back(std::make_unique<geo::Circle>(1.5));
    shapes.push_back(std::make_unique<geo::Rect>(2, 3));
    shapes.push_back(std::make_unique<geo::Square>(4));
    for (const auto& s : shapes) std::cout << s->name() << ": " << s->area() << "\\n";
    std::cout << "total: " << geo::total_area(shapes) << std::endl;
}
`;

const JAVA = `// Inventory.java — classes, an interface, an enum
package com.example.shop;

import java.util.ArrayList;
import java.util.List;

interface Priced {
    double price();
}

enum Category { FOOD, TOOLS, BOOKS }

class Item implements Priced {
    private final String name;
    private final double price;
    final Category category;

    Item(String name, double price, Category category) {
        this.name = name;
        this.price = price;
        this.category = category;
    }

    public double price() { return price; }
    public String getName() { return name; }
}

public class Inventory {
    private static final int LIMIT = 100;
    private final List<Item> items = new ArrayList<>();

    public boolean add(Item item) {
        if (items.size() >= LIMIT) return false;
        return items.add(item);
    }

    public double total() {
        double sum = 0;
        for (Item i : items) sum += i.price();
        return sum;
    }

    public static void main(String[] args) {
        Inventory inv = new Inventory();
        inv.add(new Item("apple", 0.5, Category.FOOD));
        inv.add(new Item("hammer", 12.0, Category.TOOLS));
        System.out.println("total = " + inv.total());
    }
}
`;

const PY = `"""report.py — reads numbers and prints a summary."""
import statistics
from dataclasses import dataclass

MAX_ROWS = 1000


@dataclass
class Summary:
    count: int
    mean: float
    median: float

    def describe(self) -> str:
        return f"{self.count} values, mean {self.mean:.2f}, median {self.median:.2f}"


class Reader:
    def __init__(self, path):
        self.path = path

    def rows(self):
        with open(self.path, encoding="utf-8") as f:
            for n, line in enumerate(f):
                if n >= MAX_ROWS:
                    break
                yield float(line)


def summarize(values):
    values = list(values)
    return Summary(len(values), statistics.mean(values), statistics.median(values))


def main():
    reader = Reader("numbers.txt")
    print(summarize(reader.rows()).describe())


if __name__ == "__main__":
    main()
`;

const JS = `// todo.js — a small module with a class and functions
export const STORAGE_KEY = 'todo.items';

export class TodoList {
  constructor(storage = globalThis.localStorage) {
    this.storage = storage;
    this.items = load(storage);
  }

  add(text) {
    const item = { id: Date.now(), text, done: false };
    this.items.push(item);
    save(this.storage, this.items);
    return item;
  }

  toggle(id) {
    const item = this.items.find((x) => x.id === id);
    if (item) item.done = !item.done;
    save(this.storage, this.items);
  }

  get remaining() {
    return this.items.filter((x) => !x.done).length;
  }
}

function load(storage) {
  try { return JSON.parse(storage.getItem(STORAGE_KEY) ?? '[]'); } catch { return []; }
}

function save(storage, items) {
  storage.setItem(STORAGE_KEY, JSON.stringify(items));
}

export const summary = (list) => \`\${list.remaining} of \${list.items.length} left\`;
`;

const GO = `// server.go — an HTTP handler with a struct and methods
package main

import (
	"fmt"
	"net/http"
)

const defaultPort = 8080

type Counter struct {
	hits int
	name string
}

func NewCounter(name string) *Counter {
	return &Counter{name: name}
}

func (c *Counter) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	c.hits++
	fmt.Fprintf(w, "%s: %d hits\\n", c.name, c.hits)
}

func main() {
	http.Handle("/", NewCounter("home"))
	fmt.Println("listening on", defaultPort)
	http.ListenAndServe(fmt.Sprintf(":%d", defaultPort), nil)
}
`;

const RUST = `// stack.rs — a generic stack with a trait
use std::fmt;

pub const CAPACITY: usize = 16;

pub trait Container {
    fn len(&self) -> usize;
    fn is_empty(&self) -> bool { self.len() == 0 }
}

#[derive(Debug, Default)]
pub struct Stack<T> {
    items: Vec<T>,
}

impl<T> Stack<T> {
    pub fn new() -> Self { Stack { items: Vec::with_capacity(CAPACITY) } }
    pub fn push(&mut self, v: T) { self.items.push(v); }
    pub fn pop(&mut self) -> Option<T> { self.items.pop() }
}

impl<T> Container for Stack<T> {
    fn len(&self) -> usize { self.items.len() }
}

impl<T: fmt::Display> fmt::Display for Stack<T> {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        for v in &self.items { write!(f, "{} ", v)?; }
        Ok(())
    }
}

fn main() {
    let mut s = Stack::new();
    for i in 1..=3 { s.push(i); }
    println!("{} (len {})", s, s.len());
    s.pop();
}
`;

const HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Sample page</title>
  <style>
    body { font-family: sans-serif; margin: 2rem; }
    .card { border: 1px solid #ccc; padding: 1rem; border-radius: 8px; }
  </style>
</head>
<body>
  <h1>Sample page</h1>
  <section id="intro" class="card">
    <h2>Intro</h2>
    <p>Edit this file and open <b>Preview</b> to see it.</p>
    <button id="hello">Say hello</button>
  </section>
  <script>
    function greet(name) { return 'Hello, ' + name + '!'; }
    document.getElementById('hello').addEventListener('click', () => alert(greet('world')));
  </script>
</body>
</html>
`;

const SQL = `-- schema.sql — tables, a view and a procedure
CREATE TABLE customers (
  id INTEGER PRIMARY KEY,
  name VARCHAR(80) NOT NULL,
  email VARCHAR(120)
);

CREATE TABLE orders (
  id INTEGER PRIMARY KEY,
  customer_id INTEGER REFERENCES customers(id),
  total DECIMAL(10, 2),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_orders_customer ON orders(customer_id);

CREATE VIEW big_orders AS
  SELECT o.id, c.name, o.total FROM orders o JOIN customers c ON c.id = o.customer_id WHERE o.total > 100;
`;

const MD = `# Sample project

This folder shows what MySourceEditor reads from code:

- **Symbol window** (right): every function, class, struct, macro … of the file.
- **Relation window**: who calls a function, what it calls, the class tree.
- **Context window** (bottom): the definition of the symbol under the caret.

## Try

1. Open \`main.c\`, put the caret on \`list_push\` and press **F12** (jump to definition).
2. Press **Shift+F12** to list the references.
3. Open \`shapes.hpp\` and look at the class tree of \`Rect\`.

## Files

| File | Language |
| --- | --- |
| main.c, list.c, list.h | C |
| shapes.hpp, shapes.cpp | C++ |
| Inventory.java | Java |
| report.py | Python |
| todo.js | JavaScript |
| server.go | Go |
| stack.rs | Rust |
`;

const JSON_TEXT = `{
  "name": "sample-project",
  "version": "1.0.0",
  "scripts": {
    "build": "make all",
    "test": "make test"
  },
  "languages": ["c", "cpp", "java", "python", "javascript", "go", "rust"],
  "settings": { "tabSize": 4, "encoding": "utf-8" }
}
`;

const KOREAN = `안내문 (UTF-8, 한글)
==================

이 파일은 한글이 들어 있는 텍스트입니다. 인코딩 메뉴에서 EUC-KR 로 바꿔 저장하거나,
줄 끝을 CRLF/LF 로 바꿔 보세요. 열 모드(Alt+C)로 아래 표의 한 열만 고를 수 있습니다.

이름      나이   도시
홍길동     32    서울
김영희     28    부산
이철수     41    대구
`;

const MAKEFILE = `# Makefile — builds the C sample
CC := gcc
CFLAGS := -Wall -O2
OBJS := main.o list.o

all: app

app: $(OBJS)
\t$(CC) $(CFLAGS) -o $@ $^

%.o: %.c list.h
\t$(CC) $(CFLAGS) -c $<

clean:
\trm -f app $(OBJS)

.PHONY: all clean
`;

/** The sample files: id, file name, icon, text. */
export const SAMPLES = [
  { id: 'c', file: 'main.c', icon: 'fileC', text: C_MAIN },
  { id: 'clist', file: 'list.c', icon: 'fileC', text: C_LIST_C, hidden: true },
  { id: 'cheader', file: 'list.h', icon: 'fileC', text: C_LIST_H, hidden: true },
  { id: 'cpp', file: 'shapes.hpp', icon: 'fileCode', text: CPP_SHAPES },
  { id: 'cppmain', file: 'shapes.cpp', icon: 'fileCode', text: CPP_MAIN, hidden: true },
  { id: 'java', file: 'Inventory.java', icon: 'fileCode', text: JAVA },
  { id: 'python', file: 'report.py', icon: 'fileCode', text: PY },
  { id: 'javascript', file: 'todo.js', icon: 'fileCode', text: JS },
  { id: 'go', file: 'server.go', icon: 'fileCode', text: GO },
  { id: 'rust', file: 'stack.rs', icon: 'fileCode', text: RUST },
  { id: 'html', file: 'index.html', icon: 'htmlFile', text: HTML },
  { id: 'sql', file: 'schema.sql', icon: 'database', text: SQL },
  { id: 'markdown', file: 'README.md', icon: 'markdownFile', text: MD },
  { id: 'json', file: 'package.json', icon: 'fileCode', text: JSON_TEXT },
  { id: 'make', file: 'Makefile', icon: 'fileCode', text: MAKEFILE, hidden: true },
  { id: 'korean', file: '안내문.txt', icon: 'editorText', text: KOREAN },
];
export const SAMPLE_ROOT = 'samples';
export const samplePath = (s) => `${SAMPLE_ROOT}/${s.file}`;
export const sampleText = (id) => SAMPLES.find((s) => s.id === id)?.text ?? '';
