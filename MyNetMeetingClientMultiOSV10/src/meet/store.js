// What this app keeps between runs besides the window's preferences: the profile (name), the servers
// (address, name, the certificate fingerprint trusted), the meetings scheduled from here (with their host
// keys), the recent meetings, and a device id (so a host's "do not let back in" holds). Desktop: the
// app's data.json (src-tauri files.rs, written atomically); browser: localStorage.
import { host, isDesktop } from '../platform/api.js';

const KEY = 'mynetmeeting.data.v1';
const DEFAULTS = { profile: { name: '' }, servers: [], scheduled: [], recent: [], registrations: [], deviceId: '', lastServer: '' };
let data = structuredClone(DEFAULTS);

const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');

export async function loadStore() {
  let raw = {};
  try {
    raw = isDesktop() ? (await host('data_all')) ?? {} : JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {};
  } catch { raw = {}; }
  data = { ...structuredClone(DEFAULTS), ...raw };
  if (!Array.isArray(data.servers)) data.servers = [];
  if (!Array.isArray(data.scheduled)) data.scheduled = [];
  if (!Array.isArray(data.recent)) data.recent = [];
  if (!Array.isArray(data.registrations)) data.registrations = [];
  if (!data.profile || typeof data.profile !== 'object') data.profile = { name: '' };
  if (!data.deviceId) { data.deviceId = randomId(); await save('deviceId'); }
  return data;
}

export const store = () => data;

/** Single sign-on sessions by server address ('' = the server that served this page). */
export const ssoOf = (address = '') => (data.sso && typeof data.sso === 'object' ? data.sso[address] ?? null : null);
export function putSso(address, value) {
  const all = data.sso && typeof data.sso === 'object' ? { ...data.sso } : {};
  if (value) all[address] = value; else delete all[address];
  return save('sso', all);
}

/** Account sign-ins by server address ({ token, login, name }): the server knows the person again next time. */
export const accountOf = (address = '') => (data.accounts && typeof data.accounts === 'object' ? data.accounts[address] ?? null : null);
export function putAccount(address, value) {
  const all = data.accounts && typeof data.accounts === 'object' ? { ...data.accounts } : {};
  if (value) all[address] = value; else delete all[address];
  return save('accounts', all);
}

/** The secret that makes this app's person in team chat (only its hash reaches the server). */
export function teamSecret() {
  // (One kept is never replaced: with it goes the person, their conversations, documents and clips.)
  if (!/^[0-9a-f]{40,64}$/.test(data.teamSecret ?? '')) { data.teamSecret = randomId() + randomId() + randomId().slice(0, 16); save('teamSecret'); }
  return data.teamSecret;
}

/** The last message read in each team chat conversation, by server and channel. */
export const teamReadOf = (address, channel) => Number(data.teamRead?.[`${address}|${channel}`] ?? 0);
export function putTeamRead(address, channel, id) {
  const all = data.teamRead && typeof data.teamRead === 'object' ? { ...data.teamRead } : {};
  all[`${address}|${channel}`] = id;
  return save('teamRead', all);
}

/** The key of this app's calendar feed on the servers (sent with each scheduled meeting). */
export function calendarKey() {
  if (!/^[0-9a-f]{32}$/.test(data.calendarKey ?? '')) { data.calendarKey = randomId() + randomId().slice(0, 8); save('calendarKey'); }
  return data.calendarKey;
}

/** Stores one part (desktop) or everything (browser). */
export async function save(key, value = data[key]) {
  data[key] = value;
  try {
    if (isDesktop()) await host('data_set', { key, value });
    else localStorage.setItem(KEY, JSON.stringify(data));
  } catch { /* the next save writes it */ }
}

// ───────── servers

export function serverOf(address) {
  return data.servers.find((s) => s.address === address) ?? null;
}

export async function rememberServer(address, patch = {}) {
  const list = data.servers.filter((s) => s.address !== address);
  const old = serverOf(address) ?? { address, name: '', fingerprint: '', added: Date.now() };
  list.unshift({ ...old, ...patch, address, used: Date.now() });
  await save('servers', list.slice(0, 30));
  await save('lastServer', address);
}

export async function forgetServer(address) {
  await save('servers', data.servers.filter((s) => s.address !== address));
  if (data.lastServer === address) await save('lastServer', data.servers[0]?.address ?? '');
}

// ───────── meetings

export async function addRecent(item) {
  const list = data.recent.filter((r) => !(r.code === item.code && r.server === item.server));
  list.unshift({ ...item, at: Date.now() });
  await save('recent', list.slice(0, 40));
}

/** The host key someone handed this window goes again (the meeting stays in the list). */
export async function forgetHostKey(code, server) {
  await save('recent', data.recent.map((r) => (r.code === code && r.server === server ? { ...r, hostKey: undefined } : r)));
}

export async function clearRecent() { await save('recent', []); }

// ───────── registrations (meetings that ask people to register first): { server, code, token, status, title, name }

export function registrationOf(code, server) {
  return data.registrations.find((r) => r.code === code && (r.server ?? '') === (server ?? '')) ?? null;
}

export async function putRegistration(item) {
  const list = data.registrations.filter((r) => !(r.code === item.code && (r.server ?? '') === (item.server ?? '')));
  list.unshift({ ...registrationOf(item.code, item.server), ...item });
  await save('registrations', list.slice(0, 100));
}

export async function putScheduled(item) {
  const list = data.scheduled.filter((s) => !(s.code === item.code && s.server === item.server));
  list.push(item);
  list.sort((a, b) => a.start - b.start);
  await save('scheduled', list);
}

/** What the server's calendar sync changed (caldav.rs): meetings moved or renamed in the calendar
 *  program, and those deleted there. Resolves with whether the list changed. */
export async function applyCalendar(server, items = [], removed = []) {
  let changed = false;
  const gone = new Set(removed);
  const list = data.scheduled.filter((s) => {
    if ((s.server ?? '') !== (server ?? '') || !gone.has(s.code)) return true;
    changed = true;
    return false;
  }).map((s) => {
    const now = (s.server ?? '') === (server ?? '') && items.find((i) => i.code === s.code);
    if (!now || (now.start === s.start && now.minutes === s.minutes && now.title === s.title)) return s;
    changed = true;
    return { ...s, start: now.start, minutes: now.minutes, title: now.title };
  });
  if (changed) { list.sort((a, b) => a.start - b.start); await save('scheduled', list); }
  return changed;
}

export async function removeScheduled(code, server) {
  await save('scheduled', data.scheduled.filter((s) => !(s.code === code && s.server === server)));
}

/** The next time a scheduled meeting happens (repeats move it on); 0 when it is over. */
export function nextStart(item, now = Date.now()) {
  const end = (at) => at + item.minutes * 60_000;
  if (item.repeat === 'always') return item.start;
  if (item.repeat === 'none' || !item.repeat) return end(item.start) > now ? item.start : 0;
  let at = item.start;
  const date = new Date(at);
  for (let i = 0; i < 2000 && end(at) <= now; i += 1) {
    if (item.repeat === 'daily') date.setDate(date.getDate() + 1);
    else if (item.repeat === 'weekly') date.setDate(date.getDate() + 7);
    else date.setMonth(date.getMonth() + 1);
    at = date.getTime();
  }
  return at;
}

/** The host key of a meeting this app scheduled or started (it lets one in as the host). */
export function hostKeyOf(code, server) {
  return data.scheduled.find((s) => s.code === code && s.server === server)?.hostKey
    ?? data.recent.find((r) => r.code === code && r.server === server && r.hostKey)?.hostKey
    ?? '';
}
