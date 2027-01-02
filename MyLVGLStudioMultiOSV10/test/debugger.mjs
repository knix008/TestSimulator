// Tests of the debugger: GDB's machine interface as text, and a whole session with the real GDB on
// a small program. The session needs gcc and gdb: on Windows those the app has installed
// (MLS_TEST_TOOLCHAIN names another folder), elsewhere the system's.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseLine, quote } from "../src/debug/mi.js";
import { describeRegister, sortRegisters, vectorFloats, vectorHex } from "../src/debug/registers.js";
import { expressionAt } from "../src/editor/debugMarks.js";
import { createState } from "../src/editor/codemirror.js";
import { fileOfPath, readDebug, sanitizeDebug, shiftPoints, sourceOfFile, writeDebug } from "../src/debug/points.js";
import { DebugSession } from "../src/debug/session.js";

const PROGRAM = `#include <stdio.h>
#ifdef _WIN32
#include <windows.h>
#define nap(ms) Sleep(ms)
#else
#include <unistd.h>
#define nap(ms) usleep((ms) * 1000)
#endif
typedef struct { int x, y; const char * name; int list[5]; } point_t;
static int total;
static int add(int a, int b)
{
    int sum = a + b;
    total += sum;
    return sum;
}
int main(void)
{
    point_t p = { 1, 2, "한글 \\"q\\"", { 1, 2, 3, 4, 5 } };
    for(int i = 0; i < 2000; i++) {
        p.x = add(p.x, i);
        if(i > 30) nap(5);
    }
    printf("%d\\n", p.x);
    return 3;
}
`;
const line = (text) => PROGRAM.split("\n").findIndex((item) => item.includes(text)) + 1;

function tools() {
  if (process.platform !== "win32") {
    try {
      for (const name of ["gcc", "gdb"]) execFileSync(name, ["--version"], { stdio: "ignore" });
      return { gcc: "gcc", gdb: "gdb", env: process.env };
    } catch {
      return null;
    }
  }
  const dir = process.env.MLS_TEST_TOOLCHAIN ?? path.join(process.env.LOCALAPPDATA ?? "", "MyLVGLStudio", "toolchain");
  const [gcc, gdb] = [path.join(dir, "mingw64", "bin", "gcc.exe"), path.join(dir, "gdb", "bin", "gdb.exe")];
  if (!fs.existsSync(gcc) || !fs.existsSync(gdb)) return null;
  return { gcc, gdb, env: { ...process.env, PATH: `${path.dirname(gcc)};${process.env.SystemRoot}\\System32`, PYTHONHOME: path.join(dir, "gdb"), PYTHONDONTWRITEBYTECODE: "1" } };
}

/** A session on the program, with what the window would keep. */
function open({ gdb, env }, folder) {
  const child = spawn(gdb, ["-nx", "-q", "--interpreter=mi3", process.platform === "win32" ? "main.exe" : "./main"], { cwd: folder, env, stdio: ["pipe", "pipe", "ignore"] });
  const logs = [];
  const session = new DebugSession({
    send: (text) => void child.stdin.write(`${text}\n`),
    places: { toSource: (file) => file, toFile: (full) => (/main\.c$/.test(full) ? "main.c" : null) },
    onLog: (item) => logs.push(item),
  });
  let rest = "";
  child.stdout.setEncoding("utf8").on("data", (text) => {
    const lines = (rest + text).split(/\r?\n/);
    rest = lines.pop();
    for (const item of lines) session.receive(item);
  });
  const ended = new Promise((resolve) => child.on("exit", () => {
    session.closed();
    resolve();
  }));
  const until = async (what, check, ms = 15000) => {
    for (const end = Date.now() + ms; Date.now() < end;) {
      if (check(session.state)) return session.state;
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
    throw new Error(`never: ${what}; ${JSON.stringify({ ...session.state, registers: undefined, disassembly: undefined, memory: undefined }).slice(0, 1500)}`);
  };
  /** The next stop, all of it read. */
  const stop = async (action, kind) => {
    const before = session.before;
    await action();
    await until(`a stop (${kind})`, (state) => session.status === "stopped" && session.before !== before && state.reason?.kind === kind);
    await session.refresh();
    return session.state;
  };
  return { child, session, logs, ended, until, stop };
}

const point = (id, patch) => ({ id, kind: "line", file: "main.c", enabled: true, condition: "", hits: 0, log: "", ...patch });
const named = (list, name) => list.find((item) => item.name === name);

export async function registerDebuggerTests({ category, note, test }) {
  category("Debugger: breakpoints and names");
  await test("Breakpoints and watches are kept for each project; data breakpoints are not", () => {
    const kept = new Map();
    const storage = { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) };
    writeDebug("a", { points: [point("1", { line: 4 }), { id: "2", kind: "data", expression: "x" }], watches: ["x", "y.z"] }, storage);
    writeDebug("b", { points: [], watches: ["q"] }, storage);
    assert.deepEqual(readDebug("a", storage), { points: [point("1", { line: 4 })], watches: ["x", "y.z"] });
    assert.deepEqual(readDebug("b", storage).watches, ["q"]);
    assert.deepEqual(readDebug("c", storage), { points: [], watches: [] });
  });
  await test("Damaged settings give what is right in them, never an error", () => {
    assert.deepEqual(readDebug("a", { getItem: () => "{broken" }), { points: [], watches: [] });
    const { points, watches } = sanitizeDebug({ points: [null, { kind: "line", file: "a.c", line: 0 }, { kind: "line", file: "a.c", line: 2, hits: -1 }, { kind: "function" }, { kind: "function", func: "f" }], watches: ["x", "x", 3, " "] });
    assert.deepEqual(points.map((item) => item.func ?? `${item.file}:${item.line}:${item.hits}`), ["a.c:2:0", "f"]);
    assert.deepEqual(watches, ["x"]);
  });
  await test("Breakpoints move with their lines; two on one line become one", () => {
    const points = [point("1", { line: 3 }), point("2", { line: 4 }), point("3", { line: 9, file: "other.c" })];
    assert.deepEqual(shiftPoints(points, "main.c", (at) => at + 2).map((item) => item.line), [5, 6, 9]);
    assert.deepEqual(shiftPoints(points, "main.c", () => 3).map((item) => item.id), ["1", "3"]);
    assert.equal(shiftPoints(points, "main.c", (at) => at), points);
  });
  await test("The files of GDB and of the editor find each other", () => {
    assert.equal(fileOfPath("C:\\Users\\모터\\native\\9.6.0\\project\\src\\app\\app.c", "9.6.0"), "src/app/app.c");
    assert.equal(fileOfPath("C:/data/lvgl/9.6.0/src/misc/lv_timer.c", "9.6.0"), "lvgl/src/misc/lv_timer.c");
    assert.equal(fileOfPath("C:/other/crt.c", "9.6.0"), null);
    assert.equal(sourceOfFile("src/app/app.c", "9.6.0"), "project/src/app/app.c");
    assert.equal(sourceOfFile("lvgl/src/misc/lv_timer.c", "9.6.0"), "9.6.0/src/misc/lv_timer.c");
  });
  await test("The expression under the mouse is read with what it belongs to, not in comments or text", () => {
    const at = (text, part) => expressionAt(createState(text, { items: () => [], actions: {}, onUpdate: () => {} }), text.indexOf(part) + 1)?.text ?? null;
    assert.equal(at("x = motor.speed + 1;", "speed"), "motor.speed");
    assert.equal(at("x = motor.speed + 1;", "motor"), "motor");
    assert.equal(at("x = p->list[2].y;", ".y"), "p->list[2].y");
    assert.equal(at("/* the speed */ x = 1;", "speed"), null);
    assert.equal(at("puts(\"speed\");", "speed"), null);
  });
  category("Debugger: protocol");
  await test("A result: its token, names, tuples and lists", () => {
    const record = parseLine('12^done,stack=[frame={level="0",func="add"},frame={level="1",func="main"}],empty=[],x={}');
    assert.deepEqual(record, { type: "result", token: 12, name: "done", data: { stack: [{ level: "0", func: "add" }, { level: "1", func: "main" }], empty: [], x: {} } });
  });
  await test("Text comes back with its quotes, line ends and Korean letters", () => {
    assert.equal(parseLine('~"\\355\\225\\234 \\"a\\\\b\\"\\n"').text, '한 "a\\b"\n');
    assert.equal(parseLine('~"한 x"').text, "한 x");
  });
  await test("Events are told from results, and other lines are ignored", () => {
    assert.equal(parseLine('*stopped,reason="exited",exit-code="03"').data["exit-code"], "03");
    assert.equal(parseLine('=breakpoint-modified,bkpt={number="1",times="2"}').name, "breakpoint-modified");
    for (const other of ["(gdb) ", "", "hello", "^", '5^done,broken={"']) assert.ok(!parseLine(other) || parseLine(other).type, other);
    assert.equal(parseLine("(gdb) "), null);
  });
  await test("What is sent is quoted and stays one line", () => {
    assert.equal(quote('a "b" \\ c\nd'), '"a \\"b\\" \\\\ c d"');
  });
  await test("Registers: grouped, signed, and vectors as four numbers", () => {
    assert.deepEqual(sortRegisters(["rax", "", "al", "cs", "st0", "xmm0"]).map((item) => `${item.number}:${item.group}`), ["0:general", "3:segment", "4:float", "5:vector"]);
    assert.equal(describeRegister({ name: "rax", group: "general" }, "0xffffffffffffffff", ""), "-1");
    const hex = vectorHex("{v4_float = {0x3fc00000, 0x0}, uint128 = 0x3fc00000}");
    assert.equal(hex, `0x${"3fc00000".padStart(32, "0")}`);
    assert.equal(vectorFloats(hex), "1.5, 0, 0, 0");
  });

  category("Debugger: a session with GDB");
  const found = tools();
  if (!found) {
    note("gcc and gdb were not found: the session tests are skipped.");
    return;
  }
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "mls-debug-"));
  fs.writeFileSync(path.join(folder, "main.c"), PROGRAM);
  execFileSync(found.gcc, ["-g", "-O0", "main.c", "-o", process.platform === "win32" ? "main.exe" : "main"], { cwd: folder, env: found.env, stdio: "pipe" });
  const it = open(found, folder);
  const { session, stop, until } = it;
  let points = [point("a", { line: line("int sum") })];
  const setPoints = (list) => session.setBreakpoints((points = list));
  try {
    await test("It stops at the start of main when asked to", async () => {
      const state = await stop(() => session.start({ breakpoints: points, watches: ["p.x", "nothing"], entry: true }), "entry");
      assert.deepEqual(state.location, { file: "main.c", line: line("point_t p =") });
      assert.equal(state.watches[1].error?.includes("nothing"), true, "a watch that cannot be read says why");
    });
    await test("Step over goes line by line; what changed is marked", async () => {
      const state = await stop(() => session.step("over"), "step");
      assert.equal(state.location.line, line("for(int i"));
      assert.equal(named(state.watches, "p.x").value, "1");
      const p = named(state.locals, "p");
      assert.ok(p.count > 0 && p.type === "point_t");
    });
    await test("Continue stops at the breakpoint, with the call stack and arguments", async () => {
      const state = await stop(() => session.resume(), "breakpoint");
      assert.deepEqual(state.frames.slice(0, 2).map((frame) => frame.func), ["add", "main"]);
      assert.match(state.frames[0].args, /a=1, b=0/);
      assert.equal(state.points.a.times, 1);
    });
    await test("The caller's variables are shown when its frame is chosen", async () => {
      await session.selectFrame(1);
      assert.ok(named(session.state.locals, "p"));
      assert.equal(session.state.location.line, line("p.x = add"));
      await session.selectFrame(0);
      assert.ok(named(session.state.locals, "sum"));
    });
    await test("Structures and arrays open, and keep open at the next stop", async () => {
      await session.selectFrame(1);
      await session.toggle(named(session.state.locals, "p"));
      const p = named(session.state.locals, "p");
      assert.match(named(p.children, "name").value, /한글/);
      await session.toggle(named(p.children, "list"));
      assert.deepEqual(named(named(session.state.locals, "p").children, "list").children.map((item) => `${item.name}=${item.value}`), ["[0]=1", "[1]=2", "[2]=3", "[3]=4", "[4]=5"]);
      await session.selectFrame(0);
      const state = await stop(() => session.step("out"), "step");
      assert.equal(state.reason.returned, "1");
      assert.equal(named(named(state.locals, "p").children, "list").children.length, 5);
    });
    await test("A variable can be given a new value; a wrong one says why", async () => {
      const y = named(named(session.state.locals, "p").children, "y");
      assert.equal(await session.assign(y, "40 + 2"), null);
      assert.equal(named(named(session.state.locals, "p").children, "y").value, "42");
      assert.ok(await session.assign(named(named(session.state.locals, "p").children, "y"), "nonsense"));
    });
    await test("Step into enters the function; run to a line runs there", async () => {
      await setPoints([]);
      // Just returned from add: in the middle of its line, where there is nothing left to step into.
      do await stop(() => session.step("over"), "step"); while (session.state.location.line !== line("p.x = add"));
      let state = await stop(() => session.step("into"), "step");
      assert.equal(state.frames[0].func, "add");
      state = await stop(() => session.runTo({ file: "main.c", line: line("return sum") }), "cursor");
      assert.equal(state.location.line, line("return sum"));
    });
    await test("The next line can be set, but only inside the function", async () => {
      assert.equal(await session.setNext({ file: "main.c", line: line("int sum") }), null);
      assert.equal(session.state.location.line, line("int sum"));
      assert.equal(await session.setNext({ file: "main.c", line: line("return 3") }), "function");
      assert.equal(session.state.location.line, line("int sum"));
    });
    await test("Registers are read, marked when they change, and can be set", async () => {
      await session.setViews(["registers", "disassembly", "memory"]);
      const count = session.state.registers.length;
      assert.ok(count > 20, `${count} registers`);
      const register = (name) => session.state.registers.find((item) => item.name === name);
      const pc = process.arch === "arm64" ? "pc" : "rip";
      assert.match(register(pc).value, /^0x/);
      await stop(() => session.step("over"), "step");
      assert.equal(register(pc).changed, true);
      const some = process.arch === "arm64" ? "x1" : "rcx";
      assert.equal(await session.assignRegister(some, "0x1234"), null);
      assert.deepEqual([register(some).value, register(some).text], ["0x1234", "4660"]);
    });
    await test("The machine code of the function, with the instruction that comes next", async () => {
      const { rows, pc } = session.state.disassembly;
      assert.ok(rows.some((row) => row.address && BigInt(row.address) === BigInt(pc)));
      assert.ok(rows.some((row) => row.source?.line === line("int sum")));
      const before = pc;
      await stop(() => session.step("over", true), "step");
      assert.notEqual(session.state.disassembly.pc, before);
    });
    await test("Memory at an address, page by page", async () => {
      await session.showMemory("&total");
      assert.equal(session.state.memory.bytes.length, 256);
      const first = session.state.memory.start;
      await session.showMemory("&total", 256);
      assert.equal(BigInt(session.state.memory.start) - BigInt(first), 256n);
      await session.showMemory("nowhere");
      assert.ok(session.state.memory.error);
    });
    await test("The immediate window evaluates, calls functions and passes commands", async () => {
      await session.immediate("add(2, 3)");
      await session.immediate("> info line main");
      await session.immediate("nothing");
      const kinds = session.state.console.map((item) => item.kind);
      assert.deepEqual(kinds, ["input", "output", "input", "output", "input", "error"]);
      assert.equal(session.state.console[1].text, "5");
      assert.match(session.state.console[3].text, /main\.c/);
    });
    await test("A tip for what is under the mouse, whole structures too", async () => {
      await session.selectFrame(1);
      assert.match((await session.peek("p")).value, /x = .*list = \{1, 2, 3, 4, 5\}/);
      assert.equal(await session.peek("nothing"), null);
      await session.selectFrame(0);
    });
    await test("Values can be shown in hexadecimal", async () => {
      await session.setHex(true);
      assert.match(named(session.state.locals, "a").value, /^0x/);
      await session.setHex(false);
      assert.match(named(session.state.locals, "a").value, /^-?\d+$/);
    });
    await test("A data breakpoint stops when the value changes", async () => {
      await setPoints([{ ...point("d"), kind: "data", expr: "total" }]);
      assert.equal(session.state.points.d.error, null);
      const state = await stop(() => session.resume(), "data");
      assert.equal(state.reason.expr, "total");
      assert.notEqual(state.reason.from, state.reason.to);
      await setPoints([]);
    });
    await test("A condition and a count decide when a breakpoint stops", async () => {
      await setPoints([point("c", { line: line("int sum"), condition: "b == 12" })]);
      await stop(() => session.resume(), "breakpoint");
      assert.equal(named(session.state.locals, "b").value, "12");
      await setPoints([point("n", { line: line("int sum"), hits: 3 })]);
      await stop(() => session.resume(), "breakpoint");
      assert.equal(named(session.state.locals, "b").value, "15");
      await setPoints([point("f", { kind: "function", func: "add" })]);
      await stop(() => session.resume(), "breakpoint");
      assert.equal(named(session.state.locals, "b").value, "16");
    });
    await test("A message breakpoint writes and goes on", async () => {
      await setPoints([point("m", { line: line("int sum"), log: "b is {b}", condition: "b < 20" }), point("s", { line: line("int sum"), condition: "b == 21" })]);
      await stop(() => session.resume(), "breakpoint");
      assert.deepEqual(it.logs.map((item) => item.text), ["b is 17", "b is 18", "b is 19"]);
    });
    await test("A breakpoint in the wrong place says so and harms nothing", async () => {
      await setPoints([point("w", { line: 9999 })]);
      assert.ok(session.state.points.w.error);
    });
    await test("Pause stops a running program and shows its own code", async () => {
      await setPoints([]);
      await session.resume();
      await until("running", (state) => state.status === "running");
      await new Promise((resolve) => setTimeout(resolve, 400));
      const state = await stop(() => session.pause(), "pause");
      assert.equal(state.location?.file, "main.c", JSON.stringify(state.frames));
      const next = await stop(() => session.step("over"), "step");
      assert.equal(next.frames[0].file, "main.c", "a step leaves the system's code");
    });
    await test("Breakpoints can be set, switched off and removed while the program runs", async () => {
      await session.resume();
      await until("running", (state) => state.status === "running");
      const off = point("r", { line: line("total +="), enabled: false });
      await setPoints([off]);
      await new Promise((resolve) => setTimeout(resolve, 200));
      assert.equal(session.status, "running");
      await stop(() => setPoints([{ ...off, enabled: true }]), "breakpoint");
    });
    await test("Restart begins again from the start, also from a running program", async () => {
      await setPoints([point("z", { line: line("for(int i") })]);
      let state = await stop(() => session.restart(), "breakpoint");
      assert.equal(named(named(state.locals, "p").children, "y").value, "2");
      await session.resume();
      await until("running", (now) => now.status === "running");
      state = await stop(() => session.restart(), "breakpoint");
      assert.equal(state.location.line, line("for(int i"));
    });
    await test("What GDB says is plain text, without the colours of a terminal", async () => {
      await session.immediate("no_such_name_1");
      const said = session.state.console.at(-1);
      assert.equal(said.kind, "error");
      assert.doesNotMatch(said.text, /\x1b/);
      assert.match(said.text, /no_such_name_1/);
      await session.immediate("malloc(1)");
      assert.doesNotMatch(session.state.console.at(-1).text, /\x1b/);
    });
    await test("The end of the program ends the session, with its exit code", async () => {
      await setPoints([]);
      await stop(() => session.step("over"), "step");
      await session.immediate("i = 1999");
      await session.resume();
      await it.ended;
      assert.equal(session.state.status, "ended");
      assert.deepEqual(it.logs.at(-1), { kind: "exited", code: 3, signal: null });
    });
  } finally {
    it.child.kill();
    await it.ended;
    fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
