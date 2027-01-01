// Programs on this computer, started by xtask: spawn (in the background, its output read as it
// comes), spawnSync / execFileSync / execSync (to the end).
import { fromBase64, host, hostSync, info, toBase64 } from '../host.js';
import { Buffer } from './buffer.js';
import { EventEmitter } from './events.js';

const envOf = (options) => (options?.env ? Object.fromEntries(Object.entries(options.env).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => [k, String(v)])) : undefined);
const stdioMode = (stdio, index) => (Array.isArray(stdio) ? stdio[index] ?? 'pipe' : stdio ?? 'pipe');

class Stream extends EventEmitter {
  encoding = null;

  setEncoding(encoding) {
    this.encoding = encoding;
    return this;
  }

  push(bytes) {
    if (!bytes.length) return;
    const chunk = Buffer.wrap(bytes);
    this.emit('data', this.encoding ? chunk.toString(this.encoding) : chunk);
  }

  pipe(target) {
    this.on('data', (chunk) => target.write?.(chunk));
    return target;
  }
}

class Input extends EventEmitter {
  constructor(child) {
    super();
    this.child = child;
  }

  write(data, encodingOrCallback, callback) {
    const what = typeof data === 'string' ? { text: data } : { b64: toBase64(data) };
    const done = typeof encodingOrCallback === 'function' ? encodingOrCallback : callback;
    this.child.ready.then(() => host('proc', { id: this.child.id, op: 'write', ...what })).then(() => done?.(), (error) => { done?.(error); this.emit('error', error); });
    return true;
  }

  end(data) {
    if (data !== undefined) this.write(data);
    this.child.ready.then(() => host('proc', { id: this.child.id, op: 'end' })).catch(() => {});
  }
}

export class ChildProcess extends EventEmitter {
  pid = undefined;
  exitCode = null;
  signalCode = null;
  killed = false;

  constructor(command, args, options) {
    super();
    this.spawnfile = command;
    this.spawnargs = [command, ...args];
    this.stdout = stdioMode(options.stdio, 1) === 'pipe' ? new Stream() : null;
    this.stderr = stdioMode(options.stdio, 2) === 'pipe' ? new Stream() : null;
    this.stdin = stdioMode(options.stdio, 0) === 'pipe' ? new Input(this) : null;
    const ignore = !this.stdout && !this.stderr;
    try {
      const answer = hostSync('spawn', { cmd: command, args: args.map(String), cwd: options.cwd ? String(options.cwd) : undefined, env: envOf(options), stdio: ignore ? 'ignore' : 'pipe', stdin: Boolean(this.stdin), windowsHide: Boolean(options.windowsHide) });
      this.id = answer.id;
      this.pid = answer.pid;
      this.ready = Promise.resolve();
      this.#poll();
    } catch (error) {
      this.ready = Promise.reject(error);
      this.ready.catch(() => {});
      setTimeout(() => {
        this.emit('error', error);
        this.emit('close', -2, null);
      });
    }
  }

  async #poll() {
    for (;;) {
      let answer;
      try {
        answer = await host('proc', { id: this.id, op: 'poll' });
      } catch {
        answer = { exited: true, code: -1, stdout: '', stderr: '' };
      }
      this.stdout?.push(fromBase64(answer.stdout));
      this.stderr?.push(fromBase64(answer.stderr));
      if (answer.exited) {
        // As on Windows: a process that was ended has an exit code too (exitCode != null = it has ended).
        this.exitCode = answer.code ?? -1;
        if (this.killed) this.signalCode = 'SIGKILL';
        this.emit('exit', this.exitCode, this.signalCode);
        this.stdout?.emit('end');
        this.stderr?.emit('end');
        this.emit('close', this.exitCode, this.signalCode);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
  }

  kill() {
    if (this.id === undefined || this.exitCode !== null) return false;
    this.killed = true;
    host('proc', { id: this.id, op: 'kill' }).catch(() => {});
    return true;
  }

  unref() {}
  ref() {}
}

export function spawn(command, args = [], options = {}) {
  if (!Array.isArray(args)) {
    options = args ?? {};
    args = [];
  }
  return new ChildProcess(command, args, options);
}

export function spawnSync(command, args = [], options = {}) {
  if (!Array.isArray(args)) {
    options = args ?? {};
    args = [];
  }
  let answer;
  try {
    answer = hostSync('exec', { cmd: command, args: args.map(String), cwd: options.cwd ? String(options.cwd) : undefined, env: envOf(options), input: options.input === undefined ? '' : String(options.input), timeout: options.timeout, windowsHide: Boolean(options.windowsHide) });
  } catch (error) {
    return { pid: 0, status: null, signal: null, stdout: null, stderr: null, output: null, error };
  }
  const out = Buffer.wrap(fromBase64(answer.stdout));
  const err = Buffer.wrap(fromBase64(answer.stderr));
  const encoding = options.encoding && options.encoding !== 'buffer' ? options.encoding : null;
  const stdout = encoding ? out.toString(encoding) : out;
  const stderr = encoding ? err.toString(encoding) : err;
  const error = answer.timedOut ? Object.assign(new Error(`spawnSync ${command} ETIMEDOUT`), { code: 'ETIMEDOUT' }) : undefined;
  return { pid: answer.pid, status: answer.status, signal: answer.timedOut ? 'SIGTERM' : null, stdout, stderr, output: [null, stdout, stderr], error };
}

export function execFileSync(command, args = [], options = {}) {
  if (!Array.isArray(args)) {
    options = args ?? {};
    args = [];
  }
  const result = spawnSync(command, args, options);
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const error = new Error(`Command failed: ${command} ${args.join(' ')}\n${String(result.stderr ?? '')}`);
    Object.assign(error, { status: result.status, stdout: result.stdout, stderr: result.stderr });
    throw error;
  }
  return result.stdout;
}

export function execSync(commandLine, options = {}) {
  const shell = info.platform === 'win32' ? ['cmd.exe', ['/d', '/s', '/c', commandLine]] : ['/bin/sh', ['-c', commandLine]];
  return execFileSync(shell[0], shell[1], options);
}

export default { spawn, spawnSync, execFileSync, execSync, ChildProcess };
