// Which variables an open tab sees (for {{highlighting}}, hovers, completion and the Variables panel): in the usual
// order local → data → environment → collection → globals, plus the vault ({{vault:key}}) and dynamic variables.
import { DYNAMIC_VARIABLES } from '../runtime/dynamic.js';

/** [{ key, value, initial, type, scope, scopeId, editable, shadowed }] nearest scope first. */
export function variablesInScope(workspace, collection) {
  const out = [];
  const seen = new Set();
  const add = (scope, scopeId, rows, editable = true) => {
    for (const r of rows) {
      if (!r.enabled || !r.key) continue;
      out.push({ key: r.key, value: r.value ?? '', initial: r.initial, type: r.type, scope, scopeId, editable, shadowed: seen.has(r.key) });
      seen.add(r.key);
    }
  };
  const env = workspace.activeEnvironment();
  if (env) add('environment', env.id, workspace.scopeRows(env.id));
  if (collection) add('collection', `col:${collection.info._postman_id}`, workspace.scopeRows(`col:${collection.info._postman_id}`));
  add('globals', 'globals', workspace.scopeRows('globals'));
  if (workspace.state.vaultOpen) for (const s of workspace.state.vaultOpen) if (s.enabled !== false) out.push({ key: `vault:${s.key}`, value: s.value, type: 'secret', scope: 'vault', scopeId: 'vault', editable: false, shadowed: false });
  return out;
}

/** name → { value, scope } | null */
export function lookupFor(workspace, collection) {
  const map = new Map();
  for (const v of variablesInScope(workspace, collection)) if (!v.shadowed && !map.has(v.key)) map.set(v.key, { value: v.type === 'secret' ? '••••••' : v.value, scope: v.scope, raw: v.value });
  return (name) => map.get(name) ?? (name.startsWith('vault:') && workspace.state.vaultOpen === null && workspace.vaultIsSet() ? { value: '🔒', scope: 'vault' } : null);
}

/** Names for completion after `{{`. */
export function namesFor(workspace, collection) {
  const list = variablesInScope(workspace, collection).filter((v) => !v.shadowed).map((v) => ({ name: v.key, scope: v.scope, value: v.type === 'secret' ? '••••••' : v.value }));
  let dynamic = [];
  try { dynamic = (DYNAMIC_VARIABLES ?? []).map((d) => ({ name: d.name.startsWith('$') ? d.name : `$${d.name}`, scope: 'dynamic', value: d.description })); } catch { dynamic = []; }
  return [...list, ...dynamic];
}
