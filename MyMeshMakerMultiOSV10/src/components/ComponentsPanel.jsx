import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconAlert, IconChip, IconClose, IconCube, IconDownload, IconImage, IconLayers, IconRefresh, IconTrash, IconVideo, IconSparkles, IconBrush } from './Icons.jsx';
import { formatBytes } from '../lib/platform.js';

const ICONS = { base: IconChip, image: IconImage, views: IconVideo, 'trellis2-1024': IconLayers, 'trellis2-encoder': IconBrush, trellis2: IconSparkles };
const COLUMNS = [['base', 'feature'], ['model']];

// Settings → Components: everything the engine has downloaded or can, with
// its size; each piece also comes by itself when it is first needed.
//   client          the engine, or null
//   removed         the engine itself was removed (desktop)
//   onEngine(do)    'install' | 'reinstall' | 'remove' for the engine itself;
//                   canRemove tells whether 'remove' is possible here
export default function ComponentsPanel({ client, active, removed, canRemove, onEngine, onAsk, onChanged }) {
  const { t } = useTranslation();
  const [data, setData] = useState(null);
  const [asking, setAsking] = useState(null);           // {id, action}
  const [shared, setShared] = useState(false);
  const [error, setError] = useState('');
  const before = useRef('');
  const changed = useRef(onChanged);
  changed.current = onChanged;

  const load = useCallback(async () => {
    if (!client) { setData(null); return null; }
    try {
      const d = await client.components();
      setData(d);
      const now = d.items.map((i) => i.status).join();
      if (before.current && before.current !== now) changed.current?.();
      before.current = now;
      return d;
    } catch { setData(null); return null; }
  }, [client]);

  useEffect(() => {
    if (!active) return undefined;
    let alive = true;
    let timer = 0;
    const tick = async () => {
      const d = await load();
      if (alive) timer = setTimeout(tick, !d || d.items.some((i) => i.action || i.size === null) ? 700 : 3000);
    };
    tick();
    return () => { alive = false; clearTimeout(timer); };
  }, [active, load]);

  const run = async (id, action, withShared) => {
    setAsking(null);
    setError('');
    try {
      if (id === 'base') await onEngine(action);
      else if (action !== 'install' || !onAsk?.(id)) await client.component(id, action, withShared);
    } catch (err) { setError(err?.message || String(err)); }
    load();
  };
  const ask = (id, action) => { setShared(false); setAsking({ id, action }); };

  const items = data?.items || [{ id: 'base', group: 'base', status: removed ? 'not-installed' : 'offline', size: 0, shared: 0 }];
  const total = items.reduce((n, i) => n + (i.size || 0), 0);
  const all = total + items.reduce((n, i) => n + (i.shared || 0), 0);

  const row = (it) => {
    const Icon = ICONS[it.id] || IconCube;
    const name = it.name || t(`components.name.${it.id}`);
    const here = it.status === 'installed';
    const busy = !!it.action;
    const locked = busy || data?.busy;
    const install = it.id === 'base' ? removed : (!here && it.status !== 'unavailable' && !!data?.ready);
    const progress = it.progress?.size ? it.progress.done / it.progress.size : null;
    const status = busy ? t(it.active ? `components.doing.${it.action}` : 'components.waiting') : t(`components.status.${it.partial ? 'partial' : it.status}`, t('components.status.other'));
    const size = here || it.size ? (it.size === null ? '…' : formatBytes(it.size + (it.shared || 0))) : it.download ? formatBytes(it.download) : it.label;
    const confirm = asking?.id === it.id ? asking.action : '';
    return (
      <li key={it.id} className={`comp${here ? ' here' : ''}`} data-component={it.id}>
        <div className="comp-row">
          <Icon size={18} />
          <div className="comp-name">
            <strong>{name}</strong>
            <small>{it.active && it.progress?.size ? `${formatBytes(it.progress.done)} / ${formatBytes(it.progress.size)}` : t(`components.about.${it.id}`, '')}</small>
          </div>
          <span className="comp-state">
            <span className={`comp-status s-${busy ? 'busy' : here ? 'ok' : it.error || it.status === 'failed' ? 'bad' : 'none'}`}>{status}</span>
            <span className="comp-size">{size}</span>
          </span>
          {busy && it.action !== 'remove'
            ? <button className="btn small" data-do="cancel" onClick={() => client.component(it.id, 'cancel').then(load, () => {})}><IconClose size={13} /> {t('components.cancel')}</button>
            : here ? <button className="btn small" data-do="reinstall" disabled={locked} onClick={() => ask(it.id, 'reinstall')}><IconRefresh size={13} /> {t('components.reinstall')}</button>
            : <button className="btn small" data-do="install" disabled={!install || busy} onClick={() => run(it.id, 'install')}><IconDownload size={13} /> {t('components.install')}</button>}
          <button className="btn small danger-ghost" data-do="remove" disabled={locked || !(here || it.size) || (it.id === 'base' && !canRemove)} title={it.id === 'base' && !canRemove ? t('components.removeDesktop') : undefined} onClick={() => ask(it.id, 'remove')}><IconTrash size={13} /> {t('components.remove')}</button>
        </div>
        {it.active && it.action !== 'remove' ? (
          <div className="comp-progress">
            <div className="progbar"><div className={`progbar-fill${progress === null ? ' indeterminate' : ''}`} style={{ width: progress === null ? '35%' : `${Math.max(2, progress * 100)}%` }} /></div>
          </div>
        ) : null}
        {it.error ? <p className="comp-note bad"><IconAlert size={13} /> {it.error}</p> : null}
        {!it.error && it.status === 'needs-token' ? <p className="comp-note">{t('components.needsToken')}</p> : null}
        {confirm ? (
          <div className="comp-confirm">
            <p>{it.id === 'base' ? t(`components.confirmBase.${confirm}`, { size: formatBytes(total) }) : t(`components.confirm.${confirm}`, { name, size: formatBytes(it.size || 0) })}</p>
            {confirm === 'remove' && it.shared ? (
              <label className="check"><input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} /><span>{t('components.shared', { size: formatBytes(it.shared) })}</span></label>
            ) : null}
            <div className="row">
              <button className="btn small" data-do="no" onClick={() => setAsking(null)}><IconClose size={13} /> {t('components.no')}</button>
              <button className="btn small danger-ghost" data-do="yes" onClick={() => run(it.id, confirm, shared)}>{confirm === 'remove' ? <IconTrash size={13} /> : <IconRefresh size={13} />} {t(`components.${confirm}`)}</button>
            </div>
          </div>
        ) : null}
      </li>
    );
  };

  return (
    <div className="comp-pane">
      <p className="panel-note">{t('components.intro')} <strong>{data ? t('components.total', { size: formatBytes(all) }) : ''}</strong></p>
      {data?.busy ? <p className="comp-note"><IconAlert size={13} /> {t('components.busy')}</p> : null}
      {error ? <p className="comp-note bad"><IconAlert size={13} /> {error}</p> : null}
      {!data && !removed ? <p className="comp-note"><IconAlert size={13} /> {t('components.offline')}</p> : null}
      <div className="settings-split halves">
        {COLUMNS.map((groups) => (
          <div key={groups[0]} className="settings-side">
            {groups.map((g) => {
              const some = items.filter((i) => i.group === g);
              return some.length ? <section key={g} className="sgroup"><h4>{t(`components.group.${g}`)}</h4><ul className="comp-list">{some.map(row)}</ul></section> : null;
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
