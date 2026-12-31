// Drives the real program through its web views. Each run has a settings folder, a debugging
// port, a clipboard and a small "disk" of its own, so it touches nothing of the user's.
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { freePort } from "../scripts/free-port.js";
import { stage } from "../scripts/stage-web.js";

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tauri = path.join(root, "src-tauri");
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Builds into a folder of its own, so it can run beside `cargo test`. */
export async function build() {
  stage();
  const target = path.join(tauri, "target", "desktop-test");
  await promisify(execFile)("cargo", ["build", "--manifest-path", path.join(tauri, "Cargo.toml"), "--target-dir", target], { maxBuffer: 1 << 26 });
  return path.join(target, "debug", process.platform === "win32" ? "myfileexplorer.exe" : "myfileexplorer");
}

export async function until(check, what, timeout = 15000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try {
      last = await check();
      if (last) return last;
    } catch (error) {
      last = error;
    }
    await sleep(50);
  }
  throw new Error(`Timed out waiting for ${what}${last instanceof Error ? `: ${last.message}` : ""}`);
}

const KEYS = { Enter: 13, Escape: 27, Delete: 46, F2: 113, F5: 116, ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, ArrowRight: 39, Home: 36, End: 35, Tab: 9, Backspace: 8 };

class Page {
  constructor(target) {
    this.id = target.id;
    this.url = target.url;
    this.socket = new WebSocket(target.webSocketDebuggerUrl);
    this.waiting = new Map();
    this.errors = [];
    this.serial = 0;
    this.socket.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      if (message.method === "Runtime.exceptionThrown") this.errors.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);
      const wait = this.waiting.get(message.id);
      this.waiting.delete(message.id);
      if (wait) message.error ? wait.reject(new Error(message.error.message)) : wait.resolve(message.result);
    };
    this.socket.onclose = () => this.waiting.forEach((wait) => wait.reject(new Error("the window closed")));
  }

  async open() {
    await new Promise((resolve, reject) => Object.assign(this.socket, { onopen: resolve, onerror: () => reject(new Error("no connection")) }));
    await this.send("Runtime.enable");
    return this;
  }

  send(method, params = {}) {
    if (this.socket.readyState !== WebSocket.OPEN) {
      const closed = Promise.reject(new Error("the window has closed"));
      closed.catch(() => {});
      return closed;
    }
    this.serial += 1;
    const id = this.serial;
    const answer = new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
    // A window may close while it is asked something nobody waits for.
    answer.catch(() => {});
    return answer;
  }

  /** `code` is a function run in the page, or an expression. */
  eval(code, ...args) {
    const answer = this.evaluate(code, args);
    answer.catch(() => {});
    return answer;
  }

  async evaluate(code, args) {
    const expression = typeof code === "function" ? `(${code})(${args.map((arg) => JSON.stringify(arg)).join(",")})` : code;
    const { result, exceptionDetails } = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  }

  invoke(command, args = {}) {
    return this.eval((command, args) => window.__TAURI__.core.invoke(command, args), command, args);
  }

  async box(selector) {
    const box = await until(() => this.eval((selector) => {
      const node = document.querySelector(selector);
      const box = node?.getBoundingClientRect();
      return box?.width ? { x: box.x + box.width / 2, y: box.y + box.height / 2, left: box.x, top: box.y, width: box.width, height: box.height } : null;
    }, selector), selector, 6000);
    return box;
  }

  mouse(type, x, y, more = {}) {
    return this.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1, ...more });
  }

  async click(selector, { button = "left", clicks = 1, modifiers = 0, at = null } = {}) {
    const { x, y } = at ?? (await this.box(selector));
    const buttons = { left: 1, right: 2, middle: 4 }[button];
    for (let count = 1; count <= clicks; count += 1) {
      await this.mouse("mousePressed", x, y, { button, buttons, clickCount: count, modifiers });
      await this.mouse("mouseReleased", x, y, { button, buttons: 0, clickCount: count, modifiers });
    }
  }

  async drag(from, to, modifiers = 0) {
    const [a, b] = [await this.box(from), await this.box(to)];
    const start = { x: a.left + 40, y: a.y };
    await this.mouse("mousePressed", start.x, start.y);
    for (let step = 1; step <= 5; step += 1) await this.mouse("mouseMoved", start.x + ((b.x - start.x) * step) / 5, start.y + ((b.y - start.y) * step) / 5, { modifiers });
    return () => this.mouse("mouseReleased", b.x, b.y, { modifiers });
  }

  /** key("c", { ctrl: true }) */
  async key(key, { ctrl = false, shift = false, alt = false } = {}) {
    const letter = key.length === 1;
    const code = letter ? (/[a-z]/i.test(key) ? `Key${key.toUpperCase()}` : key === "," ? "Comma" : key) : key;
    const number = KEYS[key] ?? (key === "," ? 188 : key.toUpperCase().charCodeAt(0));
    const modifiers = (alt ? 1 : 0) + (ctrl ? 2 : 0) + (shift ? 8 : 0);
    const text = letter && !ctrl && !alt ? key : key === "Enter" ? "\r" : undefined;
    const event = { key, code, windowsVirtualKeyCode: number, modifiers };
    await this.send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", text, ...event });
    await this.send("Input.dispatchKeyEvent", { type: "keyUp", ...event });
  }

  type(text) {
    return this.send("Input.insertText", { text });
  }

  async shot(file, clip) {
    const { data } = await this.send("Page.captureScreenshot", { format: "png", ...(clip && { clip: { scale: 1, ...clip } }) });
    fs.writeFileSync(file, Buffer.from(data, "base64"));
  }

  close() {
    this.socket.close();
  }
}

/** A small tree of made-up files. */
export function makeLab(files) {
  const lab = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "mfe-lab-")));
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(lab, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (content !== null) fs.writeFileSync(file, content);
    else fs.mkdirSync(file, { recursive: true });
  }
  return lab;
}

export async function launch(exe, { settings = {}, windows = [{}], index = [], config = null } = {}) {
  const dir = config ?? fs.mkdtempSync(path.join(os.tmpdir(), "mfe-config-"));
  if (!config) {
    fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ language: "en", ...settings }));
    fs.writeFileSync(path.join(dir, "windows.json"), JSON.stringify({ windows }));
  }
  const port = await freePort(9580);
  const env = { ...process.env, MYFILEEXPLORER_CONFIG_DIR: dir, MYFILEEXPLORER_DEBUG_PORT: String(port), MYFILEEXPLORER_INDEX_ROOTS: index.join(path.delimiter) };
  const child = spawn(exe, [], { env, stdio: ["ignore", "ignore", "pipe"] });
  let ended = false;
  let log = "";
  child.stderr.on("data", (part) => (log += part));
  child.on("exit", () => (ended = true));
  const pages = new Map();
  const targets = async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).filter((one) => one.type === "page");
  const app = {
    dir,
    pid: child.pid,
    pages,
    get ended() {
      return ended;
    },
    get log() {
      return log;
    },
    targets,
    /** The page whose address contains `part`; `fresh` waits for one not seen before. */
    async page(part, { fresh = false } = {}) {
      const known = [...pages.values()].find((page) => page.url.includes(part));
      if (known && !fresh) return known;
      const target = await until(async () => (await targets()).find((one) => one.url.includes(part) && !pages.has(one.id)), `the ${part} window`, 30000);
      const page = await new Page(target).open();
      pages.set(page.id, page);
      await until(() => page.eval("document.readyState === 'complete' && Boolean(window.__TAURI__)"), `${part} to load`);
      return page;
    },
    async quit() {
      if (!ended) {
        const page = [...pages.values()].find((one) => one.url.includes("index.html"));
        page?.invoke("quit").catch(() => {});
        await until(() => ended, "the program to end", 9000).catch(() => child.kill());
      }
      pages.forEach((page) => page.close());
    },
    /** Removes the settings folder; the web view may hold it for a moment. */
    async clean() {
      await until(() => {
        fs.rmSync(dir, { recursive: true, force: true });
        return true;
      }, "the test folder to be free", 8000).catch(() => {});
    },
  };
  return app;
}
