// The list of workspaces: each holds one or more screens (trees of areas), the mode it works in and, when pinned, its own scene. No drawing here.
import { ensureBottom, plainScreen } from '../core/areas.js';
import { freeName } from '../core/opprops.js';
import { WORKSPACES } from './layouts.js';

const kindOf = (id) => WORKSPACES.find((w) => w.id === id) ?? WORKSPACES[0];
const fresh = (kind, id = kind, name = null) => { const { en, ko, mode, make } = kindOf(kind); return { id, kind, en, ko, name, mode, make, scene: null, at: 0, screens: [null] }; };

export function createWorkspaces() {
  const list = WORKSPACES.map((w) => fresh(w.id));
  const byId = (id) => list.find((w) => w.id === id) ?? null;
  const newId = (kind) => { let i = 2; while (byId(`${kind}-${i}`)) i++; return byId(kind) ? `${kind}-${i}` : kind; };
  const label = (w, ko = false) => w.name ?? (ko ? w.ko : w.en);
  return {
    list, byId, label,
    /** The screen in use: a tree made when it is first seen. */
    tree(w) { return (w.screens[w.at] ??= w.make()); },
    reset(w) { w.screens[w.at] = w.make(); },
    add(kind, after = null, ko = false) {
      const w = fresh(kind, newId(kind));
      const name = freeName(list.map((x) => label(x, ko)), label(w, ko));
      if (name !== label(w, ko)) w.name = name;
      list.splice(after ? list.indexOf(after) + 1 : list.length, 0, w);
      return w;
    },
    duplicate(w, ko = false) {
      const made = { ...fresh(w.kind, newId(w.kind)), name: freeName(list.map((x) => label(x, ko)), label(w, ko)), mode: w.mode, scene: w.scene, at: w.at, screens: w.screens.map((s) => (s ? plainScreen(s) : null)) };
      list.splice(list.indexOf(w) + 1, 0, made);
      return made;
    },
    /** Takes one away; returns the one to show then, or null when it is the last. */
    remove(w) { if (list.length < 2) return null; const i = list.indexOf(w); list.splice(i, 1); return list[Math.min(i, list.length - 1)]; },
    reorder(w, to) { const i = list.indexOf(w); const at = Math.max(0, Math.min(list.length - 1, to)); if (i < 0 || i === at) return false; list.splice(at, 0, list.splice(i, 1)[0]); return true; },
    next(w, by = 1) { return list[(list.indexOf(w) + by + list.length) % list.length]; },
    // ─────────────── screens of one workspace
    newScreen(w) { w.screens.splice(w.at + 1, 0, plainScreen(this.tree(w))); w.at++; },
    deleteScreen(w) { if (w.screens.length < 2) return false; w.screens.splice(w.at, 1); w.at = Math.min(w.at, w.screens.length - 1); return true; },
    cycleScreen(w, by) { if (w.screens.length < 2) return false; w.at = (w.at + by + w.screens.length) % w.screens.length; return true; },
    // ─────────────── files
    /** Whether anything differs from what the program comes with. */
    changed() { return list.length !== WORKSPACES.length || list.some((w, i) => w.id !== WORKSPACES[i].id || w.name || w.scene || w.screens.length > 1 || (w.screens[0] && JSON.stringify(shape(w.screens[0])) !== JSON.stringify(shape(w.make())))); },
    plain(active) { return { active, list: list.map((w) => ({ id: w.id, kind: w.kind, ...(w.name ? { name: w.name } : {}), ...(w.scene ? { scene: w.scene } : {}), ...(w.mode !== kindOf(w.kind).mode ? { mode: w.mode } : {}), ...(w.at ? { at: w.at } : {}), ...(w.screens.some(Boolean) ? { screens: w.screens.map((s) => (s ? plainScreen(s) : null)) } : {}) })) }; },
    /** Takes what a file holds; false when there is nothing to take. `editors`: the kinds of areas there are. */
    restore(data, editors) {
      const good = (n, depth = 0) => Boolean(n) && depth < 12 && (n.split ? ['h', 'v'].includes(n.split) && n.ratio > 0 && n.ratio < 1 && good(n.a, depth + 1) && good(n.b, depth + 1) : editors.includes(n.editor));
      const made = (Array.isArray(data?.list) ? data.list : []).flatMap((x) => {
        if (!x || typeof x.id !== 'string') return [];
        const screens = (x.screens ?? [null]).map((s) => (s && good(s) ? s : null));
        for (const s of screens) if (s) ensureBottom(s); // files from before every screen had one
        return [{ ...fresh(x.kind, x.id, x.name ?? null), ...(x.mode ? { mode: x.mode } : {}), scene: x.scene ?? null, screens: screens.length ? screens : [null], at: Math.max(0, Math.min(x.at ?? 0, screens.length - 1)) }];
      }).filter((w, i, all) => all.findIndex((x) => x.id === w.id) === i);
      if (!made.length) return false;
      list.splice(0, list.length, ...made);
      return true;
    },
  };
}
/** A screen without what its editors remember. */
const shape = (n) => (n.split ? { split: n.split, ratio: n.ratio, a: shape(n.a), b: shape(n.b) } : { editor: n.editor });
