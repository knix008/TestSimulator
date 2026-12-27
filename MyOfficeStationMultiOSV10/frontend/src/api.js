// The only way to the server: JSON over HTTP, in the desktop program through the program itself.
const T = window.__TAURI__;
export const desktop = Boolean(T);
export const invoke = (name, args) => T.core.invoke(name, args);
const KEY = 'myofficestation.session';

/** What everybody sees: who is signed in and the state the server keeps sending. */
export const S = { me: null, live: null, events: [], online: false };
let token = sessionStorage.getItem(KEY) ?? '';
let signedOut = () => {};
export const onSignedOut = (f) => { signedOut = f; };

export async function api(method, path, body) {
  let status; let text;
  try {
    if (desktop) ({ status, body: text } = await invoke('api', { method, path, body: body === undefined ? '' : JSON.stringify(body), token }));
    else { const r = await fetch(`api/${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) } }); status = r.status; text = await r.text(); }
  } catch { throw new Error('no-server'); }
  let v = null;
  try { v = JSON.parse(text); } catch { throw new Error('no-server'); }
  if (status === 200) return v;
  if (status === 401 && v?.error === 'sign-in') { forget(); signedOut(); }
  throw new Error(v?.error ?? `HTTP ${status}`);
}
export const get = (p) => api('GET', p);
export const post = (p, b = {}) => api('POST', p, b);
export const put = (p, b = {}) => api('PUT', p, b);
export const del = (p) => api('DELETE', p);
export const query = (f) => new URLSearchParams(Object.entries(f).filter(([, v]) => v !== '' && v != null)).toString();

export const signedIn = () => Boolean(token);
export function remember(r) { token = r.token; sessionStorage.setItem(KEY, token); S.me = { name: r.name, role: r.role, rights: r.rights, defaultPassword: r.defaultPassword, master: r.master }; }
export function forget() { token = ''; sessionStorage.removeItem(KEY); S.me = null; round += 1; }
/** Whether the role of who is signed in reaches `r`; an account with rights of its own is asked for the area. */
export const may = (r, area) => { if (S.me?.role === 'custom') return Boolean(area) && (S.me.rights?.[area] ?? 0) >= (r === 'viewer' ? 1 : 2); const n = { viewer: 1, operator: 2, admin: 3 }; return (n[S.me?.role] ?? 0) >= n[r]; };

let round = 0;
/** Asks for what is new, again and again; `heard` after every answer. */
export async function follow(heard) {
  const mine = ++round;
  S.live = null; S.events = [];
  while (mine === round) {
    try {
      // A few events are asked for again: their pictures arrive after them.
      const v = await get(`live?since=${S.live?.version ?? 0}&after=${Math.max(0, (S.events[0]?.id ?? 0) - 15)}`);
      if (mine !== round) return;
      const known = new Map(S.events.map((e) => [e.id, e]));
      const fresh = S.live ? v.events.filter((e) => !known.has(e.id)) : [];
      for (const e of v.events) known.set(e.id, e);
      S.events = [...known.values()].sort((a, b) => b.id - a.id).slice(0, 200);
      S.live = v; S.online = true;
      heard(fresh);
    } catch {
      if (mine !== round) return;
      if (S.online) { S.online = false; heard([]); }
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}
