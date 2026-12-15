// The browser's FFmpeg: the WebAssembly build runs in this worker. Input files are mounted (not copied
// into memory), results are written to memory and handed over.
let core = null;
let log = [];
let current = null;

const post = (message, transfer = []) => self.postMessage(message, transfer);

async function load({ js, wasm }) {
  const url = URL.createObjectURL(new Blob([js], { type: 'text/javascript' }));
  const wasmURL = URL.createObjectURL(new Blob([wasm], { type: 'application/wasm' }));
  const { default: create } = await import(url);
  core = await create({ mainScriptUrlOrBlob: `${url}#${btoa(JSON.stringify({ wasmURL, workerURL: '' }))}` });
  URL.revokeObjectURL(url);
  URL.revokeObjectURL(wasmURL);
  core.setLogger(({ message }) => {
    log.push(message);
    if (log.length > 4000) log.splice(0, 1000);
    const time = current && /time=(\d+):(\d+):([\d.]+)/.exec(message);
    if (time) post({ type: 'progress', id: current, seconds: Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3]), speed: Number(/speed=\s*([\d.]+)x/.exec(message)?.[1]) || 0 });
  });
  core.FS.mkdir('/out');
  core.FS.mkdir('/in');
}

function exec(args) {
  log = [];
  core.setTimeout(-1);
  core.exec('-hide_banner', '-y', ...args);
  const code = core.ret;
  core.reset();
  return code;
}

/** files: [{ name, data: Blob }] mounted under /in; `writes`: [{ name, data: Uint8Array }] put under /out. */
function run({ id, files = [], writes = [], steps, output }) {
  const { FS } = core;
  current = id;
  if (files.length) FS.mount(FS.filesystems.WORKERFS, { blobs: files }, '/in');
  try {
    for (const file of writes) FS.writeFile(`/out/${file.name}`, file.data);
    for (const args of steps) {
      const code = exec(args);
      if (code !== 0 && output) throw new Error(log.filter((line) => !/^\s*(configuration|lib\w+ )/.test(line)).slice(-12).join('\n') || `FFmpeg ${code}`);
    }
    const bytes = output ? FS.readFile(`/out/${output}`) : null;
    post({ type: 'done', id, bytes, log: log.join('\n') }, bytes ? [bytes.buffer] : []);
  } finally {
    current = null;
    if (files.length) FS.unmount('/in');
    for (const name of FS.readdir('/out')) if (name !== '.' && name !== '..') { try { FS.unlink(`/out/${name}`); } catch { /* a folder */ } }
  }
}

self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'load') { await load(data); post({ type: 'done', id: data.id }); } else run(data);
  } catch (error) {
    post({ type: 'error', id: data.id, message: error?.message ?? String(error), crashed: true, fault: error instanceof WebAssembly.RuntimeError });
  }
};
