// The libraries behind the PDF tool, loaded when it first needs them (src/vendor, see README "Licences"):
// PDF.js reads and draws pages, pdf-lib writes them, QPDF (WebAssembly, in a worker) handles passwords,
// repairs and packs files. And the fonts new text is written with.
const VENDOR = new URL('../vendor/', import.meta.url).href;
const kept = new Map();
const once = (key, make) => { if (!kept.has(key)) kept.set(key, make().catch((error) => { kept.delete(key); throw error; })); return kept.get(key); };

export const reader = () => once('reader', async () => {
  const pdfjs = await import('../vendor/pdfjs/pdf.js');
  pdfjs.GlobalWorkerOptions.workerSrc = `${VENDOR}pdfjs/pdf.worker.js`;
  return pdfjs;
});
export const writer = () => once('writer', () => import('../vendor/pdf-lib.js'));
export const fontkit = () => once('fontkit', async () => (await import('../vendor/fontkit.js')).default);

/** A PDF opened for reading. `bytes` are copied: the reader takes its data away. */
export async function openForReading(bytes, password = '') {
  const pdfjs = await reader();
  const worker = once('worker', async () => new pdfjs.PDFWorker());
  return pdfjs.getDocument({ data: bytes.slice(), password, worker: typeof Worker === 'undefined' ? undefined : await worker, cMapUrl: `${VENDOR}pdfjs/cmaps/`, cMapPacked: true, standardFontDataUrl: `${VENDOR}pdfjs/standard_fonts/`, wasmUrl: `${VENDOR}pdfjs/wasm/`, iccUrl: `${VENDOR}pdfjs/iccs/`, verbosity: 0 }).promise;
}

/** The fonts of new text: `file` is put into the PDF (only the letters used), `css` shows it on the screen. */
export const FONTS = {
  sans: { file: 'NanumGothic-Regular.ttf', css: 'PdfSans', bold: 'sansBold' },
  sansBold: { file: 'NanumGothic-Bold.ttf', css: 'PdfSansBold' },
  serif: { file: 'NanumMyeongjo-Regular.ttf', css: 'PdfSerif' },
};
export const fontBytes = (id) => once(`font:${id}`, async () => new Uint8Array(await (await fetch(`${VENDOR}fonts/${FONTS[id].file}`)).arrayBuffer()));
/** Makes the fonts known to the page, so that the screen shows what the file will hold. */
export const showFonts = () => once('faces', async () => {
  for (const [id, { css }] of Object.entries(FONTS)) { const face = new FontFace(css, await fontBytes(id)); await face.load(); document.fonts.add(face); }
});

let worker = null;
let number = 0;
/**
 * Runs QPDF over a file: `args` hold 'in' and 'out' where the files stand. Answers the new bytes.
 * Throws Error('password') when the file wants (another) one.
 */
export function qpdf(bytes, args) {
  worker ??= new Worker(new URL('./qpdf-worker.js', import.meta.url));
  const id = (number += 1);
  return new Promise((resolve, reject) => {
    const take = ({ data }) => {
      if (data.id !== id) return;
      worker.removeEventListener('message', take);
      if (data.bytes) resolve(data.bytes);
      else { if (data.dead) { worker.terminate(); worker = null; } reject(new Error(/password/i.test(data.error) ? 'password' : data.error)); }
    };
    worker.addEventListener('message', take);
    worker.addEventListener('error', (event) => { worker?.terminate(); worker = null; reject(new Error(event.message)); }, { once: true });
    const copy = bytes.slice();
    worker.postMessage({ id, bytes: copy, args }, [copy.buffer]);
  });
}

/** Takes the password off (an empty one opens files that are only restricted). */
export const unlock = (bytes, password = '') => qpdf(bytes, [`--password=${password}`, '--decrypt', 'in', 'out']);
/** AES with 256 bits; `allow`: { print, copy, modify }. Without an owner password a random one keeps the restrictions. */
export function lock(bytes, { user = '', owner = '', allow = {} }) {
  const own = owner || [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  return qpdf(bytes, ['in', 'out', '--encrypt', user, own, '256', `--print=${allow.print === false ? 'none' : 'full'}`, `--extract=${allow.copy === false ? 'n' : 'y'}`, `--modify=${allow.modify === false ? 'none' : 'all'}`, '--']);
}
/** Packs the file again without losing anything; mends broken ones. */
export const pack = (bytes) => qpdf(bytes, ['--object-streams=generate', '--recompress-flate', '--compression-level=9', 'in', 'out']);
export const mend = (bytes) => qpdf(bytes, ['in', 'out']);
/** Is it a file that asks for a password or keeps restrictions? */
export const isLocked = (bytes) => { const text = new TextDecoder('latin1').decode(bytes); return /\/Encrypt\s*(<<|\d+\s+\d+\s+R)/.test(text); };
