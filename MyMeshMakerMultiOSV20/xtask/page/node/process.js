// `process` and `Buffer` as globals, before any test module is loaded: this computer's kind and
// environment (from xtask), the project folder as the working folder, output to xtask's log.
import { emit, host, hostSync, info } from '../host.js';
import { Buffer } from './buffer.js';
import { EventEmitter } from './events.js';

class Output extends EventEmitter {
  isTTY = false;
  columns = 160;
  #line = '';

  write(chunk) {
    this.#line += String(chunk);
    const lines = this.#line.split('\n');
    this.#line = lines.pop();
    for (const text of lines) emit({ type: 'log', text });
    return true;
  }
}

class Process extends EventEmitter {
  platform = info.platform;
  arch = info.arch;
  env = { ...info.env };
  argv = ['xtask-page', location.pathname];
  execArgv = [];
  execPath = '';
  pid = info.pid;
  version = 'v0-xtask-page';
  versions = {};
  exitCode = undefined;
  stdout = new Output();
  stderr = new Output();

  cwd() {
    return info.root;
  }

  exit(code = 0) {
    this.exitCode = code;
    throw new Error(`process.exit(${code}) is not available in a page`);
  }

  kill(pid) {
    hostSync('exec', { cmd: info.platform === 'win32' ? 'taskkill' : 'kill', args: info.platform === 'win32' ? ['/PID', String(pid), '/T', '/F'] : ['-9', String(pid)], windowsHide: true });
    return true;
  }

  nextTick(fn, ...args) {
    queueMicrotask(() => fn(...args));
  }

  hrtime = Object.assign((previous) => {
    const now = performance.now();
    const t = [Math.floor(now / 1000), Math.round((now % 1000) * 1e6)];
    return previous ? [t[0] - previous[0], t[1] - previous[1]] : t;
  }, { bigint: () => BigInt(Math.round(performance.now() * 1e6)) });

  memoryUsage = () => ({ rss: 0, heapUsed: performance.memory?.usedJSHeapSize ?? 0, heapTotal: 0 });
  uptime = () => performance.now() / 1000;
}

export const process = new Process();
globalThis.process = process;

// fetch to a browser's or the app's DevTools endpoint (/json…) is refused to a page (no CORS there):
// xtask fetches it instead. The engine answers a page itself.
const pageFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(String(input?.url ?? input), location.href);
  const local = ['127.0.0.1', 'localhost'].includes(url.hostname) && url.port !== location.port && /^\/json(\/|$)/.test(url.pathname);
  if (!local) return pageFetch(input, init);
  const answer = await host('fetch', { url: url.href.replace('://localhost', '://127.0.0.1'), method: init.method ?? 'GET', body: typeof init.body === 'string' ? init.body : '' });
  const status = answer.status || 502;
  return new Response([101, 204, 205, 304].includes(status) ? null : answer.body, { status, headers: { 'content-type': answer.contentType || 'application/json' } });
};
globalThis.Buffer = Buffer;
globalThis.global = globalThis;

export default process;
