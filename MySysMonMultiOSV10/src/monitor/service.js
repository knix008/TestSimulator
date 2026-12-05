/**
 * Where a window's numbers come from.
 *
 *   local   - this computer, through the Rust sampler (desktop program, or the
 *             page served by mysysmon-web)
 *   remote  - another computer running mysysmon-web, at the address the
 *             window was given
 *   browser - a page opened without the server; only what a browser may see
 *
 * Every source answers the same two questions: the newest snapshot with the
 * history after a sequence number, and the process list.
 */

export const HISTORY_LIMIT = 600;
export const HISTORY_SERIES = [
  "cpu",
  "memory",
  "swap",
  "disk",
  "diskRead",
  "diskWrite",
  "diskIo",
  "netRx",
  "netTx",
  "network",
  "processes",
  "temperature",
  "battery",
  "load",
];

export const PROCESS_SORTS = ["cpu", "memory", "name", "pid"];

export function createHistory() {
  const store = { seq: [], time: [], series: {} };
  for (const name of HISTORY_SERIES) store.series[name] = [];
  return store;
}

export function lastSeq(store) {
  return store?.seq?.length ? store.seq[store.seq.length - 1] : 0;
}

/**
 * Add the points a snapshot carries that the store has not seen. A sequence
 * that went backwards means the sampler restarted, so the old points go.
 */
export function mergeHistory(store, incoming, limit = HISTORY_LIMIT) {
  const target = store || createHistory();
  const seqs = Array.isArray(incoming?.seq) ? incoming.seq : [];
  if (!seqs.length) return target;
  if (seqs[seqs.length - 1] < lastSeq(target)) {
    const fresh = createHistory();
    Object.assign(target, fresh);
  }
  const from = lastSeq(target);
  seqs.forEach((seq, index) => {
    if (seq <= from) return;
    target.seq.push(seq);
    target.time.push(incoming.time?.[index] ?? null);
    for (const name of HISTORY_SERIES) {
      const value = incoming[name]?.[index];
      target.series[name].push(typeof value === "number" && Number.isFinite(value) ? value : null);
    }
  });
  const extra = target.seq.length - limit;
  if (extra > 0) {
    target.seq.splice(0, extra);
    target.time.splice(0, extra);
    for (const name of HISTORY_SERIES) target.series[name].splice(0, extra);
  }
  return target;
}

/** The last `count` values of one series, oldest first; missing values stay null. */
export function seriesTail(store, name, count = 60) {
  const values = store?.series?.[name] || [];
  return values.slice(Math.max(0, values.length - count));
}

/** "192.168.0.5:7878" → "http://192.168.0.5:7878". Empty means this computer. */
export function normalizeHost(text) {
  const raw = String(text || "").trim();
  if (!raw) return "";
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `http://${raw}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    const token = url.searchParams.get("token");
    return `${url.protocol}//${url.host}${token ? `/?token=${encodeURIComponent(token)}` : ""}`;
  } catch {
    return "";
  }
}

/** An API address on a host, keeping the host's token. */
export function apiUrl(host, path, params = {}) {
  const base = new URL(normalizeHost(host) || host);
  const token = base.searchParams.get("token");
  const url = new URL(`/api/${path}`, `${base.protocol}//${base.host}`);
  for (const [key, value] of Object.entries(params)) {
    if (value != null && value !== "") url.searchParams.set(key, String(value));
  }
  if (token) url.searchParams.set("token", token);
  return url.toString();
}

/** The host part a window title or a tray entry can show. */
export function hostLabel(host) {
  const normal = normalizeHost(host);
  if (!normal) return "";
  try {
    return new URL(normal).host;
  } catch {
    return normal;
  }
}

function unreachable(host, detail = "") {
  const error = new Error(`HOST_UNREACHABLE ${host}${detail ? ` ${detail}` : ""}`);
  error.code = "HOST_UNREACHABLE";
  error.host = host;
  return error;
}

async function getJson(platform, url, host) {
  let response;
  try {
    response = await platform.fetch(url, {});
  } catch (error) {
    if (error?.name === "AbortError") throw error;
    throw unreachable(host, error?.message || "");
  }
  if (response.status === 401) {
    const error = new Error(`TOKEN_REQUIRED ${host}`);
    error.code = "TOKEN_REQUIRED";
    error.host = host;
    throw error;
  }
  if (!response.ok) throw unreachable(host, `HTTP ${response.status}`);
  try {
    return await response.json();
  } catch {
    throw unreachable(host, "not a MySysMon server");
  }
}

export function createSource({ platform, host = "" }) {
  const remote = normalizeHost(host);
  if (remote) {
    return {
      kind: "remote",
      host: remote,
      snapshot: (since = 0) => getJson(platform, apiUrl(remote, "snapshot", { since }), remote),
      processes: ({ sort = "cpu", limit = 50, filter = "" } = {}) => getJson(platform, apiUrl(remote, "processes", { sort, limit, filter }), remote),
      setInterval: async () => null,
    };
  }
  return {
    kind: typeof platform.monitorKind === "function" ? platform.monitorKind() : "local",
    host: "",
    snapshot: (since = 0) => platform.sysSnapshot(since),
    processes: (options = {}) => platform.sysProcesses(options),
    setInterval: (ms) => platform.sysInterval?.(ms) ?? null,
  };
}
