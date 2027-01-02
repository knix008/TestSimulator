// A debugging session: drives GDB over its machine interface and keeps what the window shows.
// It knows nothing of the window or of Tauri: `send` passes a line to GDB, `receive` takes each
// line GDB prints, and `onChange` gets a new state whenever there is something new to show.
import { parseLine, quote } from "./mi.js";
import { describeRegister, sortRegisters, vectorHex } from "./registers.js";

const SETUP = [
  "mi-async on", "confirm off", "style enabled off", "width 0", "height 0", "host-charset UTF-8", "target-charset UTF-8",
  "print elements 200", "print sevenbit-strings on", "unwindonsignal on", "disassembly-flavor intel", "breakpoint pending on",
];
const MAX_FRAMES = 100;
/** Members or elements of one value shown at first, and added with each "more". */
export const CHILDREN = 100;
const MAX_INSTRUCTIONS = 1500;
export const MEMORY_BYTES = 256;
const CONSOLE_LINES = 500;
/** A step is over in a moment: the window only shows "running" when it takes longer than this. */
const SHOW_RUNNING_AFTER = 150;

export const initialDebugState = {
  status: "starting", // starting | running | stopped | ended
  reason: null, // { kind, ... } of the last stop
  frames: [], frame: 0, threads: [], thread: null,
  location: null, // { file, line } of the chosen frame, file null without source
  locals: [], watches: [], registers: [], disassembly: null, memory: null,
  points: {}, // breakpoint id -> { line, times, error }
  hex: false, notice: null, console: [],
};

const signature = (point) => [point.kind, point.file, point.line, point.func, point.expr].join("|");

export class DebugSession {
  /**
   * `places` turns the editor's file names into what GDB finds them by and back:
   * { toSource(file), toFile(path) }; toFile returns null for a file that cannot be shown.
   */
  constructor({ send, places, onChange = () => {}, onLog = () => {} }) {
    Object.assign(this, { sendLine: send, places, onChange, onLog });
    this.state = initialDebugState;
    this.token = 0;
    this.pending = new Map();
    this.applied = new Map(); // breakpoint id -> { number, point }
    this.syncing = Promise.resolve();
    this.expanded = new Map(); // path of a value -> how many of its children are shown
    this.variables = []; // GDB's variable objects made for this stop
    this.before = new Map(); // values by path at the stop before, to show what changed
    this.now = new Map();
    this.expressions = [];
    this.views = new Set();
    this.names = null; // registers
    this.registerValues = new Map();
    this.memory = { expression: "$sp", offset: 0 };
    this.generation = 0;
    this.stops = [];
  }

  /* ------------------------------------------------------------ talking to GDB */

  /** Sends a command; resolves to its result, or rejects with GDB's message. */
  command(line) {
    const token = ++this.token;
    return new Promise((resolve, reject) => {
      this.pending.set(token, { resolve, reject });
      Promise.resolve(this.sendLine(`${token}${line}`)).catch((error) => {
        this.pending.delete(token);
        reject(new Error(String(error?.message ?? error)));
      });
    });
  }

  receive(line) {
    const record = parseLine(line);
    if (!record) return;
    if (record.type === "result") {
      const waiting = this.pending.get(record.token);
      this.pending.delete(record.token);
      if (record.name === "error") waiting?.reject(new Error(record.data.msg ?? "error"));
      else waiting?.resolve(record.data);
    } else if (record.type === "console" || record.type === "log") {
      if (this.capture && !(record.type === "log" && record.text.trim() === this.capture.echo)) this.capture.text += record.text;
    } else if (record.name === "running") {
      this.running();
    } else if (record.name === "stopped") {
      void this.stopped(record.data);
    } else if (record.name === "breakpoint-modified") {
      this.counted(record.data.bkpt);
    } else if (record.name === "breakpoint-created" && this.capture) {
      this.capture.created = record.data.bkpt;
    }
  }

  /** GDB is gone: whoever still waits for an answer gets none. */
  closed() {
    clearTimeout(this.runningTimer);
    for (const { reject } of this.pending.values()) reject(new Error("the debugger has ended"));
    this.pending.clear();
    this.generation++;
    this.set({ status: "ended", location: null, reason: null });
  }

  set(patch) {
    this.state = { ...this.state, ...patch };
    this.onChange(this.state);
  }

  /** A command of GDB's own console; its text output. */
  async console(text) {
    const capture = { text: "", echo: text, created: null };
    this.capture = capture;
    try {
      await this.command(`-interpreter-exec console ${quote(text)}`);
    } finally {
      if (this.capture === capture) this.capture = null;
    }
    return capture;
  }

  /* ------------------------------------------------------------ running */

  /** `entry` stops in main; `to` ({ file, line }) runs to a line of the code. */
  async start({ breakpoints = [], watches = [], entry = false, to = null }) {
    this.expressions = watches;
    for (const setting of SETUP) this.command(`-gdb-set ${setting}`).catch(() => {});
    await this.command("-enable-pretty-printing").catch(() => {});
    await this.setBreakpoints(breakpoints);
    if (entry) await this.temporary("main", "entry");
    if (to) await this.temporary(this.place(to), "cursor");
    await this.command("-exec-run");
  }

  place = ({ file, line }) => `--source ${quote(this.places.toSource(file))} --line ${line}`;

  /** A breakpoint that is gone after one stop, wherever that is. */
  async temporary(place, kind) {
    const { bkpt } = await this.command(`-break-insert -t ${place}`);
    this.once = { number: bkpt.number, kind };
    return bkpt;
  }

  running() {
    if (this.status === "running") return;
    this.status = "running";
    this.generation++;
    clearTimeout(this.runningTimer);
    this.runningTimer = setTimeout(() => {
      if (this.status === "running") this.set({ status: "running", location: null, reason: null });
    }, SHOW_RUNNING_AFTER);
  }

  /** Lets the program go on with an -exec command; why it cannot is told as a notice. */
  async go(command) {
    if (this.status !== "stopped") return false;
    this.running();
    try {
      await this.command(command);
      return true;
    } catch (error) {
      clearTimeout(this.runningTimer);
      this.status = "stopped";
      this.set({ status: "stopped", notice: error.message });
      await this.refresh();
      return false;
    }
  }

  resume() {
    return this.go("-exec-continue");
  }

  /** "into" | "over" | "out"; `instruction` steps by single instructions. */
  step(how, instruction = false) {
    const { frames } = this.state;
    const thread = `--thread ${this.state.thread}`;
    // In code without source (a pause usually ends up in the system) a step goes to where there is some.
    const known = frames.findIndex((frame) => frame.file);
    if (!instruction && known > 0) return this.go(`-exec-finish ${thread} --frame ${known - 1}`);
    if (how === "out") {
      if (this.state.frame + 1 >= frames.length) return this.resume();
      return this.go(`-exec-finish ${thread} --frame ${this.state.frame}`);
    }
    return this.go(`-exec-${how === "into" ? "step" : "next"}${instruction ? "-instruction" : ""} ${thread}`);
  }

  async runTo(to) {
    if (this.status !== "stopped") return false;
    try {
      await this.temporary(this.place(to), "cursor");
    } catch (error) {
      this.set({ notice: error.message });
      return false;
    }
    return this.resume();
  }

  /** The next line to run becomes `to`, without running what is between. Only inside the function. */
  async setNext(to) {
    if (this.status !== "stopped" || !this.state.frames.length) return "stopped";
    let target;
    try {
      ({ bkpt: target } = await this.command(`-break-insert -t ${this.place(to)}`));
      await this.command(`-break-delete ${target.number}`);
    } catch (error) {
      return error.message;
    }
    target = target.locations?.[0] ?? target;
    if (target.func !== this.state.frames[0].func || Number(target.line) !== to.line) return "function";
    await this.command(`-data-evaluate-expression --thread ${this.state.thread} --frame 0 ${quote(`$pc = ${target.addr}`)}`);
    await this.refresh({ top: true });
    return null;
  }

  async pause() {
    if (this.status !== "running") return;
    this.pausing = true;
    await this.command("-exec-interrupt --all").catch((error) => this.set({ notice: error.message }));
  }

  /** Runs the program again from the start, in the same debugger. */
  async restart() {
    if (this.status === "running") {
      const stop = new Promise((resolve) => this.stops.push(resolve));
      this.silent = true;
      await this.command("-exec-interrupt --all");
      await stop;
    }
    for (const [id, item] of this.applied) if (item.point.kind === "data") await this.remove(id);
    this.before = new Map();
    this.now = new Map();
    this.restarting = true;
    await this.console("kill").catch(() => {});
    this.restarting = false;
    this.status = "stopped";
    this.running();
    await this.command("-exec-run");
  }

  async stopped(data) {
    if (this.restarting) return;
    clearTimeout(this.runningTimer);
    const reason = this.reasonOf(data);
    this.pausing = false;
    if (reason.kind === "exited") {
      this.status = "ended";
      this.onLog(reason);
      this.command("-gdb-exit").catch(() => {});
      return;
    }
    const waiting = this.stops.splice(0);
    if (this.once) {
      // Stopped somewhere else first: the temporary breakpoint is not wanted any more.
      if (this.once.number !== data.bkptno) this.command(`-break-delete ${this.once.number}`).catch(() => {});
      this.once = null;
    }
    this.status = "stopped";
    if (this.silent) {
      this.silent = false;
      for (const resolve of waiting) resolve();
      return;
    }
    const hit = [...this.applied.values()].find((item) => item.number === data.bkptno);
    if (hit?.point.log) {
      await this.logPoint(hit.point, data);
      await this.go("-exec-continue");
      return;
    }
    this.before = this.now;
    this.now = new Map();
    this.state = { ...this.state, reason, thread: data["thread-id"] ?? this.state.thread, notice: null };
    await this.refresh({ top: true });
    for (const resolve of waiting) resolve();
  }

  reasonOf(data) {
    const kind = data.reason ?? "";
    if (kind.startsWith("exited")) return { kind: "exited", code: kind === "exited-normally" ? 0 : Number.parseInt(data["exit-code"] ?? "0", 8), signal: data["signal-name"] ?? null };
    if (kind === "breakpoint-hit") return this.once?.number === data.bkptno ? { kind: this.once.kind } : { kind: "breakpoint" };
    if (kind.includes("watchpoint")) {
      if (kind === "watchpoint-scope") return { kind: "scope" };
      return { kind: "data", expr: (data.wpt ?? data["hw-awpt"])?.exp?.replace(/^-location /, "") ?? "", from: data.value?.old ?? "", to: data.value?.new ?? data.value?.value ?? "" };
    }
    if (kind === "function-finished") return { kind: "step", returned: data["return-value"] ?? null };
    if (kind === "signal-received" && !(this.pausing || data["signal-name"] === "0" || data["signal-name"] === "SIGINT")) return { kind: "signal", signal: data["signal-name"], meaning: data["signal-meaning"] };
    if (kind === "signal-received" || this.pausing) return { kind: "pause" };
    return { kind: "step" };
  }

  /* ------------------------------------------------------------ what is shown at a stop */

  frameOf = (frame) => ({
    level: Number(frame.level ?? 0),
    func: frame.func ?? "??",
    addr: frame.addr,
    file: this.places.toFile(frame.fullname ?? frame.file ?? ""),
    line: Number(frame.line ?? 0),
    from: frame.from?.split(/[\\/]/).pop() ?? null,
    args: "",
  });

  async framesOf(thread) {
    const [{ stack }, { "stack-args": args }] = await Promise.all([
      this.command(`-stack-list-frames --thread ${thread} 0 ${MAX_FRAMES - 1}`),
      this.command(`-stack-list-arguments --thread ${thread} --simple-values 0 ${MAX_FRAMES - 1}`).catch(() => ({ "stack-args": [] })),
    ]);
    return stack.map((frame, index) => ({ ...this.frameOf(frame), args: (args[index]?.args ?? []).map((arg) => (arg.value === undefined ? arg.name : `${arg.name}=${arg.value}`)).join(", ") }));
  }

  /**
   * Reads everything again for the thread and frame chosen. `top` chooses the frame anew: the
   * innermost, or after a pause or a crash the innermost with source to show.
   */
  async refresh({ top = false } = {}) {
    const turn = ++this.generation;
    const { reason } = this.state;
    // Overtaken by another call before the frame was chosen: that one chooses it.
    this.anew ||= top;
    const stale = () => turn !== this.generation;
    try {
      const { threads } = await this.command("-thread-info");
      let thread = this.state.thread ?? threads[0]?.id;
      if (!threads.some((item) => item.id === thread)) thread = threads[0]?.id;
      let frames = await this.framesOf(thread);
      // A pause can catch a thread of the system: the program's own is the first one.
      if (this.anew && reason?.kind === "pause" && !frames.some((frame) => frame.file) && threads.some((item) => item.id === "1")) {
        const own = await this.framesOf("1");
        if (own.some((frame) => frame.file)) [thread, frames] = ["1", own];
      }
      if (stale()) return;
      const innermost = ["pause", "signal"].includes(reason?.kind) ? Math.max(0, frames.findIndex((frame) => frame.file)) : 0;
      const frame = this.anew ? innermost : Math.min(this.state.frame, Math.max(0, frames.length - 1));
      this.anew = false;
      this.set({
        status: "stopped",
        thread,
        threads: threads.map((item) => ({ id: item.id, name: item.name ?? item["target-id"] ?? "", func: item.frame?.func ?? "" })),
        frames,
        frame,
        location: frames[frame] ? { file: frames[frame].file, line: frames[frame].line } : null,
      });
      for (const name of this.variables.splice(0)) this.command(`-var-delete ${name}`).catch(() => {});
      await Promise.all([this.readLocals(stale), this.readWatches(stale), this.readViews(stale)]);
    } catch (error) {
      if (!stale()) this.set({ notice: error.message });
    }
  }

  async selectFrame(level) {
    if (this.status !== "stopped") return;
    this.state = { ...this.state, frame: level };
    await this.refresh();
  }

  async selectThread(thread) {
    if (this.status !== "stopped") return;
    this.state = { ...this.state, thread };
    await this.refresh({ top: true });
  }

  get at() {
    return `--thread ${this.state.thread} --frame ${this.state.frame}`;
  }

  /* ------------------------------------------------------------ values */

  /** A value as the tree shows it. `path` names it from stop to stop. */
  node(path, name, data) {
    const value = data.value ?? "";
    this.now.set(path, value);
    return {
      path, name, value,
      type: data.type ?? "",
      variable: data.name,
      count: Number(data.numchild ?? 0) || (data.dynamic && data.has_more !== "0" ? 1 : 0),
      changed: this.before.has(path) && this.before.get(path) !== value,
      children: null, more: false,
    };
  }

  async variable(path, name, expression) {
    const object = `v${++this.token}`;
    const made = this.command(`-var-create ${this.at} ${object} * ${quote(expression)}`);
    this.variables.push(object);
    const data = await made.catch(async (error) => {
      // That answer never says why; evaluating it does.
      await this.command(`-data-evaluate-expression ${this.at} ${quote(expression)}`);
      throw error;
    });
    const node = this.node(path, name, { ...data, name: object });
    await this.fill(node);
    return node;
  }

  /** Reads the members of a value that is open in the tree, and theirs. */
  async fill(node) {
    const count = this.expanded.get(node.path);
    if (!count || !node.count) return;
    const { children = [], has_more: more } = await this.command(`-var-list-children --all-values ${quote(node.variable)} 0 ${count}`);
    node.more = more === "1";
    node.children = (await Promise.all(children.map(async (child) => {
      const access = child.type === undefined && ["public", "private", "protected"].includes(child.exp);
      const made = this.node(`${node.path}/${child.exp}`, /^\d+$/.test(child.exp) ? `[${child.exp}]` : child.exp, child);
      // C++ puts a level for public and private between a class and its members.
      if (access) {
        this.expanded.set(made.path, CHILDREN);
        await this.fill(made);
        return made.children ?? [];
      }
      await this.fill(made);
      return [made];
    }))).flat();
  }

  async readLocals(stale) {
    const { frames, frame } = this.state;
    if (!frames[frame]?.file) {
      this.set({ locals: [] });
      return;
    }
    const { variables } = await this.command(`-stack-list-variables ${this.at} --no-values`);
    // An inner variable hides an outer one of the same name.
    const names = [...new Set(variables.map((item) => item.name))];
    const locals = await Promise.all(names.map((name) => this.variable(`${frames[frame].func}:${name}`, name, name).catch((error) => ({ path: name, name, value: "", type: "", error: error.message }))));
    if (!stale()) this.set({ locals });
  }

  async readWatches(stale) {
    const watches = await Promise.all(this.expressions.map((expression) => this.variable(`watch:${expression}`, expression, expression).catch((error) => ({ path: `watch:${expression}`, name: expression, value: "", type: "", error: error.message }))));
    if (!stale()) this.set({ watches });
  }

  async setWatches(expressions) {
    this.expressions = expressions;
    if (this.status === "stopped") await this.readWatches(() => this.status !== "stopped");
  }

  /** Opens or closes a value; `more` shows the next members of a long one. */
  async toggle(node, more = false) {
    if (more) this.expanded.set(node.path, (this.expanded.get(node.path) ?? 0) + CHILDREN);
    else if (this.expanded.has(node.path)) this.expanded.delete(node.path);
    else this.expanded.set(node.path, CHILDREN);
    if (!this.expanded.has(node.path)) node.children = null;
    else await this.fill(node).catch((error) => this.set({ notice: error.message }));
    this.set({ locals: [...this.state.locals], watches: [...this.state.watches] });
  }

  /** Gives a variable a new value: null, or why not. */
  async assign(node, text) {
    try {
      await this.command(`-var-assign ${quote(node.variable)} ${quote(text)}`);
    } catch (error) {
      return error.message;
    }
    await this.refresh();
    return null;
  }

  /** What a member or element is called in C, from the variable it is in. */
  async expressionOf(node) {
    return (await this.command(`-var-info-path-expression ${quote(node.variable)}`)).path_expr;
  }

  async assignRegister(name, text) {
    try {
      await this.command(`-data-evaluate-expression ${this.at} ${quote(`$${name} = ${text}`)}`);
    } catch (error) {
      return error.message;
    }
    await this.refresh();
    return null;
  }

  /** The value and type of an expression, for the tip at the mouse; null when it has none. */
  async peek(expression) {
    if (this.status !== "stopped") return null;
    const object = `v${++this.token}`;
    try {
      const made = await this.command(`-var-create ${this.at} ${object} * ${quote(expression)}`);
      let value = made.value;
      // A structure has no value of its own in the tree, but a tip can show it whole.
      if (value === "{...}" || /^\[\d+\]$/.test(value)) ({ value } = await this.command(`-data-evaluate-expression ${this.at} ${quote(expression)}`));
      return { expression, value, type: made.type };
    } catch {
      return null;
    } finally {
      this.command(`-var-delete ${object}`).catch(() => {});
    }
  }

  async setHex(hex) {
    await this.command(`-gdb-set output-radix ${hex ? 16 : 10}`);
    // The same values in other digits have not changed.
    this.before = new Map();
    this.set({ hex });
    if (this.status === "stopped") await this.refresh();
  }

  /* ------------------------------------------------------------ registers, code, memory */

  /** Which of "registers", "disassembly" and "memory" are on view: only those are read. */
  async setViews(views) {
    const added = views.filter((view) => !this.views.has(view));
    this.views = new Set(views);
    if (added.length && this.status === "stopped") await this.readViews(() => this.status !== "stopped", new Set(added));
  }

  readViews(stale, views = this.views) {
    const readers = { registers: () => this.readRegisters(stale), disassembly: () => this.readDisassembly(stale), memory: () => this.readMemory(stale) };
    return Promise.all([...views].map((view) => readers[view]().catch((error) => !stale() && this.set({ notice: error.message }))));
  }

  async readRegisters(stale) {
    this.names ??= sortRegisters((await this.command("-data-list-register-names"))["register-names"]);
    const all = this.names.map((item) => item.number).join(" ");
    const [hex, natural] = await Promise.all(["x", "N"].map(async (format) => {
      const { "register-values": values } = await this.command(`-data-list-register-values ${this.at} --skip-unavailable ${format} ${all}`);
      return new Map(values.map((item) => [Number(item.number), item.value]));
    }));
    if (stale()) return;
    const registers = this.names.filter((item) => hex.has(item.number)).map((item) => {
      const value = item.group === "vector" ? vectorHex(hex.get(item.number)) : hex.get(item.number);
      const old = this.registerValues.get(item.name);
      const same = old?.value === value;
      // A change stays marked while the same stop is shown, and is forgotten at the next one.
      const changed = same && old.before === this.before ? old.changed : old !== undefined && !same;
      this.registerValues.set(item.name, { value, changed, before: this.before });
      return { ...item, value, text: describeRegister(item, value, natural.get(item.number) ?? ""), changed };
    });
    this.set({ registers });
  }

  async readDisassembly(stale) {
    const frame = this.state.frames[this.state.frame];
    if (!frame) return;
    const lines = await this.command(`-data-disassemble -a ${frame.addr} -- 5`)
      .then((data) => data.asm_insns)
      .catch(() => this.command(`-data-disassemble -s ${frame.addr} -e ${quote(`${frame.addr} + 96`)} -- 2`).then((data) => data.asm_insns));
    const rows = lines.flatMap((item) => (item.line_asm_insn ? [
      { source: { file: this.places.toFile(item.fullname ?? item.file ?? ""), line: Number(item.line) } },
      ...item.line_asm_insn,
    ] : [item])).map((item) => (item.source ? item : { address: item.address, offset: item.offset ?? null, opcodes: item.opcodes ?? "", text: item.inst.replace(/\t/g, " ") }));
    if (!stale()) this.set({ disassembly: { func: frame.func, pc: frame.addr, rows: rows.slice(0, MAX_INSTRUCTIONS) } });
  }

  async readMemory(stale) {
    const { expression, offset } = this.memory;
    let memory = { expression, offset, start: null, bytes: [], changed: [], error: null };
    try {
      // `&` for what has a place of its own, as the address otherwise: both are what one means.
      const { value } = await this.command(`-data-evaluate-expression ${this.at} ${quote(`(unsigned long long)(${expression})`)}`);
      const start = BigInt(value) + BigInt(offset);
      const data = await this.command(`-data-read-memory-bytes 0x${start.toString(16)} ${MEMORY_BYTES}`);
      const bytes = data.memory[0].contents.match(/../g);
      const old = this.state.memory;
      const comparable = old?.start === `0x${start.toString(16)}`;
      memory = { ...memory, start: `0x${start.toString(16)}`, bytes, changed: bytes.map((byte, index) => comparable && old.bytes[index] !== undefined && old.bytes[index] !== byte) };
    } catch (error) {
      memory.error = error.message;
    }
    if (!stale()) this.set({ memory });
  }

  async showMemory(expression, offset = 0) {
    this.memory = { expression, offset };
    if (this.status === "stopped") await this.readMemory(() => this.status !== "stopped");
  }

  /* ------------------------------------------------------------ breakpoints */

  /** Makes GDB's breakpoints those of `list`; also while the program runs. One call after another. */
  setBreakpoints(list) {
    this.syncing = this.syncing.then(() => this.sync(list)).catch((error) => this.set({ notice: error.message }));
    return this.syncing;
  }

  async sync(list) {
    for (const [id, item] of [...this.applied]) {
      const wanted = list.find((point) => point.id === id);
      if (!wanted || signature(wanted) !== signature(item.point)) await this.remove(id);
    }
    for (const point of list) {
      const have = this.applied.get(point.id);
      try {
        if (!have) await this.insert(point);
        else if (have.point !== point) await this.change(have, point);
      } catch (error) {
        this.point(point.id, { error: error.message });
      }
    }
  }

  point(id, patch) {
    const old = this.state.points[id] ?? { line: null, times: 0, error: null };
    this.set({ points: { ...this.state.points, [id]: { ...old, ...patch } } });
  }

  async insert(point) {
    let bkpt;
    if (point.kind === "data") {
      if (this.status !== "stopped") throw new Error("the program is running");
      bkpt = (await this.console(`watch -location ${point.expr}`)).created;
      if (!bkpt) throw new Error(point.expr);
    } else {
      const options = [point.enabled ? "" : " -d", point.condition ? ` -c ${quote(point.condition)}` : "", point.hits > 1 ? ` -i ${point.hits - 1}` : ""].join("");
      ({ bkpt } = await this.command(`-break-insert -f${options} ${point.kind === "function" ? `--function ${quote(point.func)}` : this.place(point)}`));
    }
    this.applied.set(point.id, { number: bkpt.number, point });
    const line = Number(bkpt.line ?? bkpt.locations?.[0]?.line ?? 0) || null;
    this.point(point.id, { line, times: 0, error: bkpt.addr === "<PENDING>" ? "pending" : null });
  }

  async change(have, point) {
    const old = have.point;
    have.point = point;
    if (old.condition !== point.condition) await this.command(`-break-condition ${have.number} ${point.condition ?? ""}`);
    if (old.hits !== point.hits) await this.command(`-break-after ${have.number} ${Math.max(0, (point.hits || 1) - 1)}`);
    if (old.enabled !== point.enabled) await this.command(`-break-${point.enabled ? "enable" : "disable"} ${have.number}`);
    this.point(point.id, { error: null });
  }

  async remove(id) {
    const { number } = this.applied.get(id);
    this.applied.delete(id);
    await this.command(`-break-delete ${number}`).catch(() => {});
    const { [id]: _gone, ...points } = this.state.points;
    this.set({ points });
  }

  counted(bkpt) {
    for (const [id, item] of this.applied) if (item.number === bkpt?.number) this.point(id, { times: Number(bkpt.times ?? 0) });
  }

  /** A breakpoint that writes a message instead of stopping: {expression} in it becomes its value. */
  async logPoint(point, data) {
    const thread = data["thread-id"] ?? "1";
    const parts = await Promise.all(point.log.split(/(\{[^{}]+\})/).map(async (part) => {
      if (!/^\{.+\}$/.test(part)) return part;
      try {
        return (await this.command(`-data-evaluate-expression --thread ${thread} --frame 0 ${quote(part.slice(1, -1))}`)).value;
      } catch (error) {
        return `<${error.message}>`;
      }
    }));
    this.onLog({ kind: "log", text: parts.join("") });
  }

  /* ------------------------------------------------------------ the immediate window */

  say(kind, text) {
    this.set({ console: [...this.state.console, { kind, text }].slice(-CONSOLE_LINES) });
  }

  clearConsole() {
    this.set({ console: [] });
  }

  /** Evaluates an expression (also an assignment or a call); with ">" in front, a command of GDB itself. */
  async immediate(text) {
    this.say("input", text);
    if (this.status !== "stopped") {
      this.say("error", "running");
      return;
    }
    try {
      if (text.startsWith(">")) {
        const { text: output } = await this.console(text.slice(1).trim());
        if (output.trim()) this.say("output", output.replace(/\n$/, ""));
      } else {
        this.say("output", (await this.command(`-data-evaluate-expression ${this.at} ${quote(text)}`)).value);
      }
    } catch (error) {
      this.say("error", error.message);
    }
    if (this.status === "stopped") await this.refresh();
  }
}
