// Names of files.
/** The name with its last number one higher, as wide as it was; a name without one gets a 1 at the end. */
export function nextFileName(path) {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1;
  const [folder, file] = [path.slice(0, cut), path.slice(cut)];
  const dot = file.lastIndexOf('.');
  const [stem, ext] = dot > 0 ? [file.slice(0, dot), file.slice(dot)] : [file, ''];
  const m = /^(.*?)(\d+)(\D*)$/.exec(stem);
  if (!m) return `${folder}${stem}1${ext}`;
  return `${folder}${m[1]}${String(Number(m[2]) + 1).padStart(m[2].length, '0')}${m[3]}${ext}`;
}
