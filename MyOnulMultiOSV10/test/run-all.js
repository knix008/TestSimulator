import fs from "node:fs";
import { JSDOM } from "jsdom";
import { createReporter } from "./reporter.js";

// Node makes its WebSocket when it is first asked for, from the Event it finds then. The
// desktop tests need one made from Node's own, so it is asked for before jsdom's goes in.
void globalThis.WebSocket;
void globalThis.MessageEvent;

const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>", {
  url: "http://127.0.0.1/",
  pretendToBeVisual: true,
});
const { window } = dom;
// Node's WebSocket (used by the desktop suite) needs Node's own Event, not jsdom's.
globalThis.__nodeEvent = globalThis.Event;
globalThis.window = window;
globalThis.document = window.document;
globalThis.HTMLElement = window.HTMLElement;
globalThis.SVGElement = window.SVGElement;
globalThis.Element = window.Element;
globalThis.Node = window.Node;
globalThis.DocumentFragment = window.DocumentFragment;
globalThis.Event = window.Event;
globalThis.CustomEvent = window.CustomEvent;
globalThis.KeyboardEvent = window.KeyboardEvent;
globalThis.MouseEvent = window.MouseEvent;
globalThis.WheelEvent = window.WheelEvent;
globalThis.FocusEvent = window.FocusEvent;
globalThis.DragEvent = window.DragEvent;
globalThis.DataTransfer = window.DataTransfer;
globalThis.File = window.File;
globalThis.FileReader = window.FileReader;
globalThis.Blob = window.Blob;
globalThis.FormData = window.FormData;
globalThis.MutationObserver = window.MutationObserver;
globalThis.Image = window.Image;
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
globalThis.DOMParser = window.DOMParser;
for (const key of ["navigator", "localStorage"]) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
  if (!descriptor || descriptor.writable || descriptor.configurable) {
    try {
      Object.defineProperty(globalThis, key, { configurable: true, writable: true, value: window[key] });
    } catch {
      /* Node already exposes this global. */
    }
  }
}

const css = fs.readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
const style = window.document.createElement("style");
style.textContent = css;
window.document.head.appendChild(style);

function createHarness() {
  const groups = [];
  let current = null;
  return {
    category(name) {
      current = { name, tests: [] };
      groups.push(current);
    },
    test(name, fn) {
      if (!current) throw new Error(`Test "${name}" has no category`);
      current.tests.push({ name, fn });
    },
    /** Tests that run elsewhere: `stream(report)` calls report(name, ms, error?) for each of `names`. */
    stream(names, stream) {
      Object.assign(current, { tests: names.map((name) => ({ name })), stream });
    },
    async run() {
      const reporter = createReporter(groups.reduce((sum, group) => sum + group.tests.length, 0));
      const rows = [];
      for (const group of groups) {
        reporter.category(group.name, group.tests.length);
        const row = { name: group.name, passed: 0, failed: 0, ms: 0 };
        const report = (name, ms, error) => {
          row.ms += ms;
          if (error) {
            row.failed += 1;
            reporter.fail(group.name, name, ms, error);
          } else {
            row.passed += 1;
            reporter.pass(name, ms);
          }
        };
        if (group.stream) {
          await group.stream(report, (name) => reporter.start(name));
        } else {
          for (const test of group.tests) {
            const began = Date.now();
            reporter.start(test.name);
            let failure = null;
            try {
              await test.fn();
            } catch (error) {
              failure = error instanceof Error ? error : new Error(String(error));
            }
            report(test.name, Date.now() - began, failure);
          }
        }
        rows.push(row);
      }
      reporter.summary(rows);
      if (rows.some((row) => row.failed)) process.exitCode = 1;
    },
  };
}

const harness = createHarness();
// TEST_ONLY=logic,gui runs just those suites (logic, gui, rust, desktop).
const only = new Set(String(process.env.TEST_ONLY || "").split(",").map((part) => part.trim()).filter(Boolean));
const wanted = (name) => !only.size || only.has(name);
if (wanted("logic")) (await import("./suites/logic.js")).registerLogic(harness);
if (wanted("gui")) (await import("./suites/gui.js")).registerGui(harness);
if (wanted("rust") || wanted("desktop")) console.log("Building the tests ...");
const desktop = wanted("rust") || wanted("desktop") ? await import("./suites/desktop.js") : null;
if (wanted("rust")) desktop.registerRust(harness);
if (wanted("desktop")) desktop.registerDesktop(harness);
await harness.run();
