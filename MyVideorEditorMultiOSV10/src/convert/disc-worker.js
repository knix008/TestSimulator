// Runs the disc crate (disc.wasm) in the browser: it asks for the bytes of the files as it needs them
// and hands the image over in pieces, which the browser may keep on the disk.
let files = [];
let pieces = [];
let memory;
const reader = new FileReaderSync();
const bytes = (at, length) => new Uint8Array(memory.buffer, at, length);
let reason = '';

const page = {
  read(file, at, to, length) {
    try { bytes(to, length).set(new Uint8Array(reader.readAsArrayBuffer(files[file].slice(at, at + length)))); return 0; } catch { return 1; }
  },
  write(from, length) { try { pieces.push(new Blob([bytes(from, length).slice()])); return 0; } catch { return 1; } },
  progress(part) { postMessage({ type: 'progress', part }); },
  failed(from, length) { reason = new TextDecoder().decode(bytes(from, length)); },
};

onmessage = async ({ data }) => {
  try {
    files = data.files;
    pieces = [];
    const { instance } = await WebAssembly.instantiate(data.wasm, { page });
    memory = instance.exports.memory;
    const text = new TextEncoder().encode(data.job);
    const at = instance.exports.room(text.length);
    bytes(at, text.length).set(text);
    if (instance.exports.make(at, text.length)) postMessage({ type: 'failed', reason });
    else postMessage({ type: 'done', blob: new Blob(pieces, { type: 'application/x-iso9660-image' }) });
  } catch (error) { postMessage({ type: 'failed', reason: String(error?.message ?? error) }); }
};
