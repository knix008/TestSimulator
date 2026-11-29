// The open workspace: collections, environments, globals, current values, history, cookies, mock servers,
// monitors, runs, API definitions, OAuth 2.0 tokens, the vault, client certificates, the open tabs. Loaded from
// the store (domain/store.js) when a workspace opens; every change is saved shortly after (saveSoon). Listeners hear
// which part changed ('collections', 'environments', 'history', …) to redraw the panels.
import { uid } from '../domain/ids.js';
import { decryptBytes, encryptBytes } from '../domain/crypto.js';
import { newCollection, newEnvironment } from './model.js';

const enc = new TextEncoder();
const dec = new TextDecoder();
const b64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

export const PARTS = ['collections', 'environments', 'globals', 'current', 'history', 'cookies', 'mocks', 'monitors', 'runs', 'apis', 'tokens', 'vault', 'captures', 'flows'];
export const HISTORY_MAX = 1000;

export function createWorkspace({ store, onError = () => {} }) {
  const listeners = new Set();
  const ws = {
    store,
    workspaces: [],
    id: null,
    meta: { activeEnvironment: null, order: [] },
    collections: [],
    environments: [],
    globals: { id: 'globals', name: 'Globals', values: [], _postman_variable_scope: 'globals' },
    current: {},
    history: [],
    cookies: [],
    mocks: [],
    monitors: [],
    runs: [],
    apis: [],
    tokens: [],
    captures: [],
    flows: [],
    vault: { encrypted: null },
    vaultOpen: null,
    certs: { ca: { enabled: false, paths: [] }, client: [] },
    session: null,
    loaded: false,
  };

  const emit = (part, detail) => { for (const fn of listeners) { try { fn(part, detail); } catch (error) { onError(error); } } };
  const key = (part) => `${part}.${ws.id}`;
  const colKey = (id) => `col.${ws.id}.${id}`;

  function saveMeta() { store.saveSoon(key('meta'), { ...ws.meta, order: ws.collections.map((c) => c.info._postman_id) }); }
  const savers = {
    environments: () => store.saveSoon(key('env'), ws.environments),
    globals: () => store.saveSoon(key('globals'), ws.globals),
    current: () => store.saveSoon(key('current'), ws.current),
    history: () => store.saveSoon(key('history'), ws.history, 1200),
    cookies: () => store.saveSoon(key('cookies'), ws.cookies),
    mocks: () => store.saveSoon(key('mocks'), ws.mocks),
    monitors: () => store.saveSoon(key('monitors'), ws.monitors),
    runs: () => store.saveSoon(key('runs'), ws.runs, 1200),
    apis: () => store.saveSoon(key('apis'), ws.apis),
    tokens: () => store.saveSoon(key('tokens'), ws.tokens),
    captures: () => store.saveSoon(key('captures'), ws.captures, 1200),
    flows: () => store.saveSoon(key('flows'), ws.flows),
    vault: () => store.saveSoon(key('vault'), ws.vault),
    certs: () => store.saveSoon('certs', ws.certs),
    meta: saveMeta,
  };

  const api = {
    state: ws,
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    emit,

    /** Marks a part changed: saved soon, listeners told. `collections` takes the collection id. */
    changed(part, id = null) {
      if (part === 'collections') {
        const cols = id ? ws.collections.filter((c) => c.info._postman_id === id) : ws.collections;
        for (const c of cols) { c.mypm = { ...(c.mypm ?? {}), updatedAt: Date.now() }; store.saveSoon(colKey(c.info._postman_id), c); }
        saveMeta();
      } else savers[part]?.();
      emit(part, id);
    },

    async loadWorkspaces() {
      ws.workspaces = (await store.read('workspaces')) ?? [];
      if (!ws.workspaces.length) {
        ws.workspaces = [{ id: uid(), name: 'My Workspace', description: '', createdAt: Date.now() }];
        await store.write('workspaces', ws.workspaces);
      }
      ws.certs = (await store.read('certs')) ?? ws.certs;
      return ws.workspaces;
    },

    async createWorkspace(name, description = '') {
      const entry = { id: uid(), name, description, createdAt: Date.now() };
      ws.workspaces.push(entry);
      await store.write('workspaces', ws.workspaces);
      emit('workspaces');
      return entry;
    },
    async renameWorkspace(id, name, description) {
      const w = ws.workspaces.find((x) => x.id === id);
      if (!w) return;
      w.name = name;
      if (description != null) w.description = description;
      await store.write('workspaces', ws.workspaces);
      emit('workspaces');
    },
    async deleteWorkspace(id) {
      if (ws.workspaces.length <= 1) throw new Error('last workspace');
      ws.workspaces = ws.workspaces.filter((x) => x.id !== id);
      await store.write('workspaces', ws.workspaces);
      for (const k of await store.list('')) if (k.endsWith(`.${id}`) || k.startsWith(`col.${id}.`)) await store.remove(k).catch(() => {});
      emit('workspaces');
    },

    /** Opens a workspace: reads every part. */
    async open(id) {
      await store.flush();
      ws.id = ws.workspaces.find((x) => x.id === id)?.id ?? ws.workspaces[0].id;
      const read = async (k, fallback) => (await store.read(k).catch(() => null)) ?? fallback;
      ws.meta = { activeEnvironment: null, order: [], ...(await read(key('meta'), {})) };
      const colKeys = await store.list(`col.${ws.id}.`);
      const cols = (await Promise.all(colKeys.map((k) => read(k, null)))).filter((c) => c?.info?._postman_id);
      const order = ws.meta.order ?? [];
      cols.sort((a, b) => ((order.indexOf(a.info._postman_id) + 1 || 1e9) - (order.indexOf(b.info._postman_id) + 1 || 1e9)));
      ws.collections = cols;
      ws.environments = await read(key('env'), []);
      ws.globals = await read(key('globals'), { id: 'globals', name: 'Globals', values: [], _postman_variable_scope: 'globals' });
      ws.current = await read(key('current'), {});
      ws.history = await read(key('history'), []);
      ws.cookies = await read(key('cookies'), []);
      ws.mocks = (await read(key('mocks'), [])).map((m) => ({ ...m, running: false, url: null }));
      ws.monitors = await read(key('monitors'), []);
      ws.runs = await read(key('runs'), []);
      ws.apis = await read(key('apis'), []);
      ws.tokens = await read(key('tokens'), []);
      ws.captures = await read(key('captures'), []);
      ws.flows = await read(key('flows'), []);
      ws.vault = await read(key('vault'), { encrypted: null });
      ws.vaultOpen = null;
      ws.session = await read(key('session'), null);
      ws.loaded = true;
      emit('workspace');
      return ws;
    },

    saveSession(session) { ws.session = session; store.saveSoon(key('session'), session, 800); },
    flush: () => store.flush(),
    current() { return ws.workspaces.find((x) => x.id === ws.id) ?? null; },

    // ── collections
    collection: (id) => ws.collections.find((c) => c.info._postman_id === id) ?? null,
    addCollection(collection = newCollection(), index = null) {
      if (index == null) ws.collections.push(collection); else ws.collections.splice(index, 0, collection);
      api.changed('collections', collection.info._postman_id);
      return collection;
    },
    async removeCollection(id) {
      ws.collections = ws.collections.filter((c) => c.info._postman_id !== id);
      await store.remove(colKey(id)).catch(() => {});
      saveMeta();
      emit('collections', id);
    },
    moveCollection(id, index) {
      const i = ws.collections.findIndex((c) => c.info._postman_id === id);
      if (i < 0) return;
      const [c] = ws.collections.splice(i, 1);
      ws.collections.splice(Math.max(0, Math.min(ws.collections.length, index)), 0, c);
      saveMeta();
      emit('collections');
    },
    /** The collection that holds an item id: { collection, item, parent }. */
    locate(itemId) {
      for (const c of ws.collections) {
        const stack = [[c, c]];
        while (stack.length) {
          const [node] = stack.pop();
          for (const item of node.item ?? []) {
            if (item.id === itemId) return { collection: c, item, parent: node };
            if (item.item) stack.push([item, c]);
          }
        }
      }
      return null;
    },

    // ── environments and variables
    environment: (id) => ws.environments.find((e) => e.id === id) ?? null,
    activeEnvironment: () => ws.environments.find((e) => e.id === ws.meta.activeEnvironment) ?? null,
    setActiveEnvironment(id) { ws.meta.activeEnvironment = id || null; saveMeta(); emit('environments'); emit('active-environment'); },
    addEnvironment(env = newEnvironment()) { ws.environments.push(env); api.changed('environments'); return env; },
    removeEnvironment(id) {
      ws.environments = ws.environments.filter((e) => e.id !== id);
      delete ws.current[id];
      if (ws.meta.activeEnvironment === id) ws.meta.activeEnvironment = null;
      api.changed('environments'); api.changed('current'); saveMeta();
    },
    /** The current (local) value of a variable, or its initial value. */
    currentValue(scopeId, key, initial) {
      const v = ws.current[scopeId]?.[key];
      return v === undefined ? initial : v;
    },
    setCurrentValue(scopeId, key, value) {
      ws.current[scopeId] ??= {};
      if (value === undefined) delete ws.current[scopeId][key]; else ws.current[scopeId][key] = value;
      api.changed('current');
    },
    resetCurrentValues(scopeId) { delete ws.current[scopeId]; api.changed('current'); },
    /** [{ key, value (current), initial, type, enabled }] of a scope ('globals', an environment id, 'col:<id>'). */
    scopeRows(scopeId) {
      const values = scopeId === 'globals' ? ws.globals.values : scopeId.startsWith('col:') ? (api.collection(scopeId.slice(4))?.variable ?? []) : (api.environment(scopeId)?.values ?? []);
      return values.map((v) => ({ key: v.key, initial: v.value, value: api.currentValue(scopeId, v.key, v.value), type: v.type ?? 'default', enabled: v.enabled !== false && !v.disabled, description: v.description ?? '' }));
    },

    // ── history
    addHistory(entry) {
      ws.history.unshift({ id: uid(), at: Date.now(), ...entry });
      if (ws.history.length > HISTORY_MAX) ws.history.length = HISTORY_MAX;
      api.changed('history');
    },
    clearHistory() { ws.history = []; api.changed('history'); },

    // ── vault (Postman Vault): secrets encrypted with a password, open only in memory
    vaultIsSet: () => Boolean(ws.vault?.encrypted),
    async unlockVault(password) {
      if (!ws.vault?.encrypted) { ws.vaultOpen = []; return ws.vaultOpen; }
      const plain = await decryptBytes(unb64(ws.vault.encrypted), password);
      ws.vaultOpen = JSON.parse(dec.decode(plain));
      ws.vaultPassword = password;
      emit('vault');
      return ws.vaultOpen;
    },
    lockVault() { ws.vaultOpen = null; ws.vaultPassword = null; emit('vault'); },
    async saveVault(secrets, password = ws.vaultPassword) {
      if (!password) throw new Error('vault locked');
      const sealed = await encryptBytes(enc.encode(JSON.stringify(secrets)), password);
      ws.vault = { encrypted: b64(sealed), updatedAt: Date.now() };
      ws.vaultOpen = secrets;
      ws.vaultPassword = password;
      api.changed('vault');
    },
    vaultValues() { return Object.fromEntries((ws.vaultOpen ?? []).filter((s) => s.enabled !== false).map((s) => [s.key, s.value])); },
  };
  return api;
}
