// Runs the photo operations off the page's thread: { id, op, image, mask?, options? } → { id, image }.
import { OPS } from '../domain/photo-ops.js';

self.onmessage = ({ data: { id, op, image, mask, other, options } }) => {
  try {
    const run = OPS[op];
    const result = op === 'withColours' ? run(image, other) : mask ? run(image, mask, options) : run(image, options);
    self.postMessage({ id, image: result }, [result.data.buffer]);
  } catch (error) {
    self.postMessage({ id, error: String(error?.message ?? error) });
  }
};
