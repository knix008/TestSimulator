// The breakpoints and watches of each project: kept for the next start, and moved with the lines
// they are on. Plain functions, so the tests can use them.
const STORE = "mylvglstudio.debug";
const PROJECTS = 50;

export const newPoint = (patch) => ({ id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`, kind: "line", enabled: true, condition: "", hits: 0, log: "", ...patch });

/** What was stored, as far as it is what it should be. */
export function sanitizeDebug(data) {
  const text = (value) => (typeof value === "string" ? value : "");
  const points = (Array.isArray(data?.points) ? data.points : [])
    .filter((point) => point && ((point.kind === "line" && text(point.file) && Number.isInteger(point.line) && point.line > 0) || (point.kind === "function" && text(point.func))))
    .map((point) => newPoint({
      ...(text(point.id) ? { id: point.id } : {}),
      kind: point.kind,
      ...(point.kind === "line" ? { file: point.file, line: point.line } : { func: point.func }),
      enabled: point.enabled !== false,
      condition: text(point.condition),
      hits: Number.isInteger(point.hits) && point.hits > 0 ? point.hits : 0,
      log: text(point.log),
    }));
  return { points, watches: [...new Set((Array.isArray(data?.watches) ? data.watches : []).filter((item) => text(item).trim()))] };
}

function everything(storage) {
  try {
    const all = JSON.parse(storage.getItem(STORE) ?? "{}");
    return all && typeof all === "object" && !Array.isArray(all) ? all : {};
  } catch {
    return {};
  }
}

export const readDebug = (key, storage = localStorage) => sanitizeDebug(key ? everything(storage)[key] : null);

export function writeDebug(key, { points, watches }, storage = localStorage) {
  if (!key) return;
  const { [key]: _old, ...rest } = everything(storage);
  // A data breakpoint is an address of one run: it means nothing in the next.
  const kept = points.filter((point) => point.kind !== "data");
  const next = Object.entries(rest).slice(-(PROJECTS - 1));
  if (kept.length || watches.length) next.push([key, { points: kept, watches }]);
  try {
    storage.setItem(STORE, JSON.stringify(Object.fromEntries(next)));
  } catch { /* blocked storage: for this session only */ }
}

/** The breakpoints after an edit of `file`; `move` gives a line's new number. Two on one line become one. */
export function shiftPoints(points, file, move) {
  const taken = new Set();
  let changed = false;
  const next = points.flatMap((point) => {
    if (point.kind !== "line" || point.file !== file) return [point];
    const line = move(point.line);
    if (taken.has(line)) {
      changed = true;
      return [];
    }
    taken.add(line);
    if (line === point.line) return [point];
    changed = true;
    return [{ ...point, line }];
  });
  return changed ? next : points;
}

/** The editor's name of a source file GDB names by its path, or null: the build's own folder or LVGL's. */
export function fileOfPath(path, version) {
  const full = path.replace(/\\/g, "/");
  const project = /\/native\/[^/]+\/project\/(.+)$/.exec(full);
  if (project) return project[1];
  const at = full.indexOf(`/lvgl/${version}/`);
  return at < 0 ? null : `lvgl/${full.slice(at + version.length + 7)}`;
}

/** And back: the end of its path, which is enough for GDB and has only plain letters in it. */
export const sourceOfFile = (file, version) => (file.startsWith("lvgl/") ? `${version}/${file.slice(5)}` : `project/${file}`);
