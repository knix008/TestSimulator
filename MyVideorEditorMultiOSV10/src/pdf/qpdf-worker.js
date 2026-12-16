// QPDF (WebAssembly) away from the page: one file in, one file out. A classic worker: the module is no ES module.
// Its messages go to the console; they are read here (one file at a time).
let said = [];
console.error = (...line) => said.push(line.join(' '));
console.log = () => {};
importScripts('../vendor/qpdf/qpdf.js');
const WASM = new URL('../vendor/qpdf/qpdf.wasm', self.location.href).href;
let compiled = null;

let turn = Promise.resolve();
self.onmessage = ({ data }) => { turn = turn.then(() => run(data)); };

async function run({ id, bytes, args }) {
  said = [];
  try {
    compiled ??= await WebAssembly.compile(await (await fetch(WASM)).arrayBuffer());
    // The program ends after each file (its messages are closed with it): every file gets a fresh one.
    const module = await self.Module({ noInitialRun: true, locateFile: () => WASM, instantiateWasm: (imports, done) => { WebAssembly.instantiate(compiled, imports).then((instance) => done(instance, compiled)); return {}; } });
    module.FS.writeFile('/in.pdf', bytes);
    let code;
    try { code = module.callMain(args.map((a) => (a === 'in' ? '/in.pdf' : a === 'out' ? '/out.pdf' : a))); } catch (error) { if (typeof error?.status !== 'number') throw error; code = error.status; }
    // 3: done, with warnings.
    if (code !== 0 && code !== 3) throw new Error(said.join('\n') || `qpdf ${code}`);
    const out = module.FS.readFile('/out.pdf');
    self.postMessage({ id, bytes: out }, [out.buffer]);
  } catch (error) { self.postMessage({ id, error: said.join('\n') || String(error?.message ?? error), dead: !said.length }); }
}
