const UNITS = ["B", "KB", "MB", "GB", "TB", "PB"];

export function size(bytes) {
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  // 999.96 would otherwise round to a four digit number with a decimal.
  const digits = unit === 0 || value >= 99.95 ? 0 : 1;
  return `${value.toFixed(digits)} ${UNITS[unit]}`;
}

export function count(number) {
  return number.toLocaleString("en-US");
}

const pad = (number) => String(number).padStart(2, "0");

export function date(millis) {
  if (!millis) return "";
  const at = new Date(millis);
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

/** Everything before the extension: what a rename selects first. */
export function stem(name, dir) {
  const dot = dir ? -1 : name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

export function folderOf(path) {
  const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  const parent = path.slice(0, cut);
  // "C:" is not a folder and "" is not the root.
  return parent === "" || parent.endsWith(":") ? path.slice(0, cut + 1) : parent;
}

export function nameOf(path) {
  const trimmed = path.replace(/[\\/]+$/, "");
  return trimmed.slice(Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\")) + 1) || path;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** The same order Rust gives a folder, for search results that are sorted here. */
export function compare({ sort, descending, foldersFirst }) {
  const by = { size: (a, b) => a.size - b.size, kind: (a, b) => collator.compare(a.ext, b.ext), modified: (a, b) => a.modified - b.modified }[sort];
  return (a, b) => {
    if (foldersFirst && a.dir !== b.dir) return a.dir ? -1 : 1;
    const order = (by ? by(a, b) : 0) || collator.compare(a.name, b.name);
    return descending ? -order : order;
  };
}
