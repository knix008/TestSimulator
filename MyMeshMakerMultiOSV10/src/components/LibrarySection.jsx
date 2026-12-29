import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Section } from './Form.jsx';
import { IconCube, IconTrash, IconExport, IconWand, IconStar, IconCheckList } from './Icons.jsx';
import { formatDuration } from '../lib/platform.js';
import { searchItems } from '../lib/library.js';

// The library in the left panel: search, filter, stars, and several items at
// once (saved as one ZIP, or deleted).
export default function LibrarySection({ items, currentId, onShow, onSave, onSaveMany, onRemove, onStar, onMenu }) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const [filter, setFilter] = useState('all');
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState([]);
  const shown = searchItems(items, { text, filter });
  const chosen = items.filter((h) => picked.includes(h.id));
  const flip = (id) => setPicked((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]));
  const stop = () => { setSelecting(false); setPicked([]); };

  return (
    <Section
      title={t('library.title', { n: items.length })}
      actions={items.length ? (
        <button className={`icon-btn${selecting ? ' active' : ''}`} onClick={() => (selecting ? stop() : setSelecting(true))} title={t('library.select')} aria-label={t('library.select')} aria-pressed={selecting} data-library-select>
          <IconCheckList size={15} />
        </button>
      ) : null}
    >
      {items.length === 0 ? <p className="panel-note">{t('library.empty')}</p> : (
        <>
          <div className="library-find">
            <input className="input" type="search" value={text} placeholder={t('library.search')} aria-label={t('library.search')} onChange={(e) => setText(e.target.value)} />
            <select className="input" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label={t('library.filter.all')}>
              {['all', 'star', 'made', 'opened'].map((f) => <option key={f} value={f}>{t(`library.filter.${f}`)}</option>)}
            </select>
          </div>
          {selecting ? (
            <div className="library-many">
              <span>{t('library.selected', { n: chosen.length })}</span>
              <button className="icon-btn" disabled={!chosen.length} onClick={() => onSaveMany(chosen)} title={t('library.saveAll')} aria-label={t('library.saveAll')}><IconExport size={15} /></button>
              <button className="icon-btn" disabled={!chosen.length} onClick={() => { onRemove(chosen); stop(); }} title={t('library.removeSelected')} aria-label={t('library.removeSelected')}><IconTrash size={15} /></button>
            </div>
          ) : null}
          {shown.length === 0 ? <p className="panel-note">{t('library.none')}</p> : null}
          <ul className="history-list">
            {shown.map((h) => (
              <li key={h.id} className={h.id === currentId ? 'active' : ''} onContextMenu={(e) => { e.preventDefault(); onMenu?.(e.clientX, e.clientY, h); }}>
                {selecting ? <input type="checkbox" checked={picked.includes(h.id)} onChange={() => flip(h.id)} aria-label={h.name} /> : null}
                <button className="history-item" onClick={() => (selecting ? flip(h.id) : onShow(h))} title={h.prompt ? `${h.name}\n${h.prompt}` : h.name}>
                  {h.thumb ? <img src={h.thumb} alt="" /> : <span className="history-icon">{h.kind === 'model' ? <IconCube size={22} /> : <IconWand size={22} />}</span>}
                  <span className="history-text">
                    <span className="history-name">{h.name}</span>
                    <span className="history-meta">
                      {h.task && h.task !== 'convert' ? t(`tools.name.${h.task}`, t(`make.mode.${{ text3d: 'text', views3d: 'video' }[h.task] || 'image'}`)) : h.kind === 'model' ? (h.format || '').toUpperCase() : h.modelName}
                      {h.elapsed ? ` · ${formatDuration(h.elapsed)}` : ''}
                    </span>
                  </span>
                </button>
                <button className={`icon-btn star${h.star ? ' on' : ''}`} onClick={() => onStar(h)} title={t(h.star ? 'library.unstar' : 'library.star')} aria-label={t(h.star ? 'library.unstar' : 'library.star')} aria-pressed={!!h.star}><IconStar size={14} filled={!!h.star} /></button>
                <button className="icon-btn" onClick={() => onSave(h)} title={t('left.saveItem')} aria-label={t('left.saveItem')}><IconExport size={14} /></button>
                <button className="icon-btn" onClick={() => onRemove([h])} title={t('left.removeItem')} aria-label={t('left.removeItem')}><IconTrash size={14} /></button>
              </li>
            ))}
          </ul>
        </>
      )}
    </Section>
  );
}
