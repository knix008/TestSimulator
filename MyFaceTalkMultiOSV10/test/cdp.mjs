// Minimal Chrome DevTools Protocol client (Node's built-in WebSocket) for headless Edge/Chrome and WebView2.
import fs from "node:fs";

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class Page {
  constructor(target) {
    this.target = target;
    this.id = 0;
    this.pending = new Map();
    this.errors = [];
    this.logs = [];
  }

  async open() {
    this.ws = new WebSocket(this.target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = reject;
    });
    this.ws.onclose = () => {
      for (const done of this.pending.values()) done({ error: { message: "page closed" } });
      this.pending.clear();
    };
    this.ws.onmessage = (message) => {
      const data = JSON.parse(message.data);
      if (data.id && this.pending.has(data.id)) {
        this.pending.get(data.id)(data);
        this.pending.delete(data.id);
      } else if (data.method === "Runtime.exceptionThrown") {
        const d = data.params.exceptionDetails;
        this.errors.push(`${d.exception?.description ?? d.text} @ ${d.url ?? ""}:${d.lineNumber}`);
      } else if (data.method === "Runtime.consoleAPICalled" && data.params.type === "error") {
        this.errors.push(data.params.args.map((a) => a.value ?? a.description ?? "").join(" "));
      }
    };
    await this.send("Runtime.enable");
    await this.send("Page.enable");
    return this;
  }

  get closed() {
    return !this.ws || this.ws.readyState !== WebSocket.OPEN;
  }

  send(method, params = {}, timeout = 20000) {
    return new Promise((resolve) => {
      if (this.closed) return resolve({ error: { message: "page closed" } });
      const id = ++this.id;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({ error: { message: `${method} timed out` } });
      }, timeout);
      this.pending.set(id, (response) => {
        clearTimeout(timer);
        resolve(response);
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression, timeout) {
    const response = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true }, timeout);
    if (response.error) throw new Error(response.error.message);
    const details = response.result?.exceptionDetails;
    if (details) throw new Error(details.exception?.description ?? details.text);
    return response.result?.result?.value;
  }

  async click(selector) {
    const result = await this.eval(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return "missing";
      if (el.disabled) return "disabled";
      el.click();
      return "ok";
    })()`);
    if (result !== "ok") throw new Error(`${selector}: ${result}`);
  }

  async waitFor(expression, { timeout = 15000, interval = 150, message } = {}) {
    const end = Date.now() + timeout;
    let last;
    while (Date.now() < end) {
      if (this.closed) throw new Error(`page closed while waiting for ${message ?? expression}`);
      try {
        last = await this.eval(expression, 5000);
        if (last) return last;
      } catch (e) {
        last = e.message;
      }
      await sleep(interval);
    }
    throw new Error(`timed out: ${message ?? expression.slice(0, 120)} (last: ${JSON.stringify(last)?.slice(0, 200)})`);
  }

  async screenshot(file) {
    const response = await this.send("Page.captureScreenshot", { format: "png" });
    if (response.error) throw new Error(response.error.message);
    fs.writeFileSync(file, Buffer.from(response.result.data, "base64"));
  }

  close() {
    try {
      this.ws?.close();
    } catch {
      /* gone */
    }
  }
}

/** Page targets listed by a browser's debugging port. */
export async function targets(port) {
  const response = await fetch(`http://127.0.0.1:${port}/json/list`);
  return (await response.json()).filter((t) => t.type === "page");
}

export async function waitForTargets(port, predicate, timeout = 20000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try {
      const list = (await targets(port)).filter(predicate);
      if (list.length) return list;
    } catch {
      /* not up yet */
    }
    await sleep(200);
  }
  throw new Error(`no matching page on debugging port ${port}`);
}

export async function newTab(port, url) {
  const response = await fetch(`http://127.0.0.1:${port}/json/new?${encodeURI(url)}`, { method: "PUT" });
  return new Page(await response.json()).open();
}

/**
 * Closes the whole browser behind a debugging port. Killing the process we spawned is not enough on
 * Windows: Edge may hand over to another browser process, which then outlives the test, and its pages
 * reconnect to the next run's servers on the same ports.
 */
export async function closeBrowser(port) {
  try {
    const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
    const browser = await new Page({ webSocketDebuggerUrl: version.webSocketDebuggerUrl }).open();
    await browser.send("Browser.close", {}, 3000).catch(() => {});
    browser.close();
  } catch {
    /* already gone */
  }
  // Wait until the port stops answering (the browser has really gone).
  for (let i = 0; i < 25; i++) {
    try {
      await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(500) });
    } catch {
      return;
    }
    await sleep(200);
  }
}
