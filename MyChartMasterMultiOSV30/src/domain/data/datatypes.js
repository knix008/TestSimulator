// Linked data types: a cell that stands for a stock, a currency pair or a country rather than for its text. The cell
// keeps the whole record — '\u0001type\u0001' + JSON { kind, query, label, fields, at } — so copying, moving and saving it
// need nothing special; it shows its label, and =A2.Price or =FIELDVALUE(A2, "Price") reads one of its fields.
// This module is pure: it builds the request for a type and reads the answer; the window fetches and refreshes.
import { findCountry } from './geo.js';

export const TYPE_PREFIX = '\u0001type\u0001';
export const TYPE_KINDS = ['stock', 'currency', 'geography'];
export const isTypedValue = (v) => typeof v === 'string' && v.startsWith(TYPE_PREFIX);
export function typedOf(v) { try { return isTypedValue(v) ? JSON.parse(v.slice(TYPE_PREFIX.length)) : null; } catch { return null; } }
export const typedText = (v) => typedOf(v)?.label ?? '';
export function makeTyped(kind, query, label, fields, at = Date.now()) {
  return TYPE_PREFIX + JSON.stringify({ kind, query: String(query), label: String(label), fields, at });
}

/** The fields each kind offers (in the order the insert-field list shows them). */
export const TYPE_FIELDS = {
  stock: ['Name', 'Symbol', 'Price', 'Currency', 'Change', 'Change (%)', 'Previous close', 'High', 'Low', '52 week high', '52 week low', 'Volume', 'Exchange', 'Instrument type', 'Last trade time'],
  currency: ['Name', 'Base', 'Quote', 'Rate', 'Inverse rate', 'Last updated'],
  geography: ['Name', 'Official name', 'Capital', 'Population', 'Area', 'Population density', 'Region', 'Subregion', 'Currency', 'Languages', 'Latitude', 'Longitude', 'Time zones', 'Calling code', 'Top level domain', 'Flag'],
};

/** A field of a typed value, by name (any case; spaces and brackets optional) — a value, or undefined. */
export function fieldOf(v, field) {
  const t = typeof v === 'object' && v ? v : typedOf(v);
  if (!t) return undefined;
  const want = String(field).replace(/^\[|\]$/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
  const key = Object.keys(t.fields ?? {}).find((k) => k.toLowerCase() === want || k.toLowerCase().replace(/[^a-z0-9%]/g, '') === want.replace(/[^a-z0-9%]/g, ''));
  return key === undefined ? undefined : t.fields[key];
}

/** What the user typed → the kind's query: "005930.KS", "usd/krw", "대한민국". */
export function normalizeQuery(kind, text) {
  const s = String(text ?? '').trim();
  if (kind === 'stock') return s.toUpperCase().replace(/\s+/g, '');
  if (kind === 'currency') { const m = /^([A-Za-z]{3})\s*[/\-: ]?\s*([A-Za-z]{3})$/.exec(s); return m ? `${m[1].toUpperCase()}/${m[2].toUpperCase()}` : s.toUpperCase(); }
  return s;
}

/** The request for a value: { url } — or null if the text cannot be one of `kind`. */
export function typeRequest(kind, text) {
  const q = normalizeQuery(kind, text);
  if (!q) return null;
  if (kind === 'stock') return /^[A-Z0-9.^=\-]{1,20}$/.test(q) ? { url: `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(q)}?range=5d&interval=1d` } : null;
  if (kind === 'currency') { const m = /^([A-Z]{3})\/([A-Z]{3})$/.exec(q); return m ? { url: `https://open.er-api.com/v6/latest/${m[1]}` } : null; }
  if (kind === 'geography') {
    const c = findCountry(q);
    const name = c?.name ?? q;
    return { url: `https://restcountries.com/v3.1/name/${encodeURIComponent(name)}?fullText=${c ? 'true' : 'false'}` };
  }
  return null;
}

/** The answer (parsed JSON, or null when the request failed) → the typed value, or null when nothing matched. */
export function typeFromResponse(kind, text, json, at = Date.now()) {
  const q = normalizeQuery(kind, text);
  if (kind === 'stock') {
    const r = json?.chart?.result?.[0];
    const m = r?.meta;
    if (!m || m.regularMarketPrice == null) return null;
    const prev = m.chartPreviousClose ?? m.previousClose ?? null;
    const price = m.regularMarketPrice;
    const change = prev != null ? price - prev : null;
    return makeTyped(kind, q, m.longName ?? m.shortName ?? m.symbol ?? q, {
      Name: m.longName ?? m.shortName ?? m.symbol ?? q, Symbol: m.symbol ?? q, Price: price, Currency: m.currency ?? '',
      Change: change, 'Change (%)': change != null && prev ? change / prev : null, 'Previous close': prev,
      High: m.regularMarketDayHigh ?? null, Low: m.regularMarketDayLow ?? null, '52 week high': m.fiftyTwoWeekHigh ?? null, '52 week low': m.fiftyTwoWeekLow ?? null,
      Volume: m.regularMarketVolume ?? null, Exchange: m.fullExchangeName ?? m.exchangeName ?? '', 'Instrument type': m.instrumentType ?? '',
      'Last trade time': m.regularMarketTime ? new Date(m.regularMarketTime * 1000).toISOString().slice(0, 16).replace('T', ' ') : '',
    }, at);
  }
  if (kind === 'currency') {
    const m = /^([A-Z]{3})\/([A-Z]{3})$/.exec(q);
    const rate = json?.rates?.[m?.[2]];
    if (!m || typeof rate !== 'number') return null;
    return makeTyped(kind, q, q, {
      Name: q, Base: m[1], Quote: m[2], Rate: rate, 'Inverse rate': rate ? 1 / rate : null,
      'Last updated': json.time_last_update_utc ?? (json.time_last_update_unix ? new Date(json.time_last_update_unix * 1000).toISOString().slice(0, 16).replace('T', ' ') : ''),
    }, at);
  }
  if (kind === 'geography') {
    const list = Array.isArray(json) ? json : [];
    const want = String(text).trim().toLowerCase();
    const c = findCountry(text);
    const hit = list.find((x) => x?.name?.common?.toLowerCase() === (c?.name ?? want).toLowerCase()) ?? list[0];
    if (!hit) {
      // Offline (or not found online): what the map data knows.
      if (!c) return null;
      return makeTyped(kind, text, c.name, { Name: c.name, Latitude: round(c.center[1]), Longitude: round(c.center[0]) }, at);
    }
    const pop = hit.population ?? null;
    const area = hit.area ?? null;
    return makeTyped(kind, text, hit.name?.common ?? String(text), {
      Name: hit.name?.common ?? '', 'Official name': hit.name?.official ?? '', Capital: (hit.capital ?? []).join(', '), Population: pop, Area: area,
      'Population density': pop != null && area ? pop / area : null, Region: hit.region ?? '', Subregion: hit.subregion ?? '',
      Currency: Object.entries(hit.currencies ?? {}).map(([code, v]) => `${v?.name ?? code} (${code})`).join(', '),
      Languages: Object.values(hit.languages ?? {}).join(', '), Latitude: hit.latlng?.[0] ?? null, Longitude: hit.latlng?.[1] ?? null,
      'Time zones': (hit.timezones ?? []).join(', '), 'Calling code': hit.idd?.root ? `${hit.idd.root}${(hit.idd.suffixes ?? []).length === 1 ? hit.idd.suffixes[0] : ''}` : '',
      'Top level domain': (hit.tld ?? []).join(', '), Flag: hit.flag ?? '',
    }, at);
  }
  return null;
}
const round = (x) => Math.round(x * 1e4) / 1e4;

/** The kind to try for a text when the user does not say: currency pairs, then tickers, then places. */
export function guessKind(text) {
  const s = String(text ?? '').trim();
  if (/^[A-Za-z]{3}\s*[/\-]\s*[A-Za-z]{3}$/.test(s)) return 'currency';
  if (findCountry(s)) return 'geography';
  if (/^[A-Za-z0-9.^=\-]{1,12}$/.test(s) && /[A-Z0-9]/.test(s) && s === s.toUpperCase()) return 'stock';
  return 'geography';
}

/** Install FIELDVALUE into the formula functions. */
export function install(F, { text, err, scalar }) {
  F.FIELDVALUE = (args) => {
    const v = scalar(args[0]);
    if (v && typeof v === 'object' && v.error) return v;
    if (!isTypedValue(v)) return err('#FIELD!');
    const f = fieldOf(v, text(scalar(args[1])));
    return f === undefined || f === null || f === '' ? err('#FIELD!') : f;
  };
  return { categories: { lookup: ['FIELDVALUE'] }, lifted: [] };
}
