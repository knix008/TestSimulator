// What the LaTeX editor asks of the computer: the program's own ways (platform/native.js), with files as bytes and
// the pictures a LaTeX document can take in.
import { baseName, extOf, fromBase64, readBase64 } from '../platform/native.js';

export * from '../platform/native.js';

/** A file's bytes: { path } on the desktop, { file | handle } in the browser → { name, bytes }. */
export async function openBytes(file, op = 'open') {
  const name = file.file?.name ?? baseName(file.path ?? file.name);
  return { name, bytes: fromBase64(await readBase64(file, op)) };
}
/** (Kinds the engine does not know become PNG files on the way: desk.js.) */
export const PICTURE_TYPES = ['png', 'jpg', 'jpeg', 'pdf', 'eps', 'ps', 'svg', 'webp', 'gif', 'bmp'];
export const isPicture = (name) => PICTURE_TYPES.includes(extOf(name));
