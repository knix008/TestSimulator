// Outside data for formulas (WEBSERVICE, STOCKHISTORY, TRANSLATE, RTD quotes): which address answers each request
// and how its answer becomes a value. Pure: the window fetches (src/external-data.js) and caches.

const serial = (unix) => unix / 86400 + 25569; // seconds since 1970 → a date serial (UTC days)
const unixOf = (serialDay) => Math.round((serialDay - 25569) * 86400);

/** How long an answer of each kind stays fresh (ms). */
export const FRESH = { web: 10 * 60e3, stock: 60 * 60e3, translate: Infinity, quote: 60e3, py: Infinity, ai: Infinity };

/** The address for a request: { url } or null when the request is malformed. `key` as formula-ext.js builds it. */
export function requestFor(kind, key) {
  if (kind === 'web') return /^https?:\/\//i.test(key) ? { url: key } : null;
  if (kind === 'quote') return /^[A-Z0-9.^=\-]{1,20}$/.test(key) ? { url: `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(key)}?range=1d&interval=1d` } : null;
  let q;
  try { q = JSON.parse(key); } catch { return null; }
  if (kind === 'stock') {
    const interval = ['1d', '1wk', '1mo'][q.interval] ?? '1d';
    const p1 = unixOf(q.start); const p2 = unixOf(q.end + 1);
    return { url: `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(q.symbol)}?period1=${p1}&period2=${p2}&interval=${interval}` };
  }
  if (kind === 'translate') {
    return { url: `https://translate.googleapis.com/translate_a/single?client=gtx&dt=t&sl=${encodeURIComponent(q.from)}&tl=${encodeURIComponent(q.to)}&q=${encodeURIComponent(q.text)}` };
  }
  return null;
}

/** The answer's text → the formula's value; null when it holds nothing usable (the formula shows #CONNECT!). */
export function parseAnswer(kind, key, text) {
  if (kind === 'web') return String(text);
  let json;
  try { json = JSON.parse(text); } catch { return null; }
  if (kind === 'quote') { const p = json?.chart?.result?.[0]?.meta?.regularMarketPrice; return typeof p === 'number' ? p : null; }
  if (kind === 'stock') {
    const r = json?.chart?.result?.[0];
    const ts = r?.timestamp ?? [];
    const q = r?.indicators?.quote?.[0] ?? {};
    if (!ts.length) return null;
    const off = (r.meta?.gmtoffset ?? 0);
    const rows = ts.map((t, i) => [Math.floor(serial(t + off)), q.close?.[i] ?? '', q.open?.[i] ?? '', q.high?.[i] ?? '', q.low?.[i] ?? '', q.volume?.[i] ?? ''])
      .filter((row) => row[1] !== '' && row[1] != null);
    return { name: r.meta?.longName ?? r.meta?.shortName ?? r.meta?.symbol ?? '', rows };
  }
  if (kind === 'translate') {
    const parts = Array.isArray(json?.[0]) ? json[0] : [];
    const s = parts.map((p) => (Array.isArray(p) ? p[0] ?? '' : '')).join('');
    return s || null;
  }
  return null;
}
