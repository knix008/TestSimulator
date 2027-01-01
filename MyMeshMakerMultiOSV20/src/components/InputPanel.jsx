import React from 'react';
import { useTranslation } from 'react-i18next';
import Panel from './Panel.jsx';
import { Section } from './Form.jsx';
import CreatePanel from './CreatePanel.jsx';
import LibrarySection from './LibrarySection.jsx';
import { IconImage, IconCube, IconTrash, IconClose } from './Icons.jsx';
import { isDesktop } from '../lib/platform.js';

// A small "clear all" for a section heading.
function ClearAll({ label, onClick }) {
  return (
    <button className="clear-all" onClick={onClick} title={label} aria-label={label}>
      <IconTrash size={13} /> {label}
    </button>
  );
}

// The left panel: what to make a model from (picture, words, video, photos),
// the picture as the model saw it after background removal, the library of
// everything made and opened, and the recent files.
export default function InputPanel({
  settings, onSettings, prepared, history, currentId, busy, create, library, onOpenRecent, onRemoveRecent, onClearRecent,
}) {
  const { t } = useTranslation();
  const recent = settings.recentFiles.slice(0, 10);
  return (
    <Panel
      side="left"
      open={settings.leftPanel}
      width={settings.leftPanelWidth}
      onResize={(w) => onSettings((s) => ({ ...s, leftPanelWidth: w }))}
      onOpen={() => onSettings((s) => ({ ...s, leftPanel: true }))}
      onClose={() => onSettings((s) => ({ ...s, leftPanel: false }))}
      icon={IconImage}
      title={t('left.title')}
      expandLabel={t('left.expand')}
      collapseLabel={t('left.collapse')}
    >
      <div className="panel-scroll">
        <div className="info-body">
          <CreatePanel settings={settings} onSettings={onSettings} busy={busy} {...create} />

          {prepared ? (
            <Section title={t('left.prepared')}>
              <figure className="input-figure">
                <img src={prepared} alt={t('left.prepared')} className="checker" />
                <figcaption><span>{t('left.preparedNote')}</span></figcaption>
              </figure>
            </Section>
          ) : null}

          <LibrarySection items={history} currentId={currentId} {...library} />

          {/* Paths only mean something on the desktop. */}
          {isDesktop ? (
            <Section
              title={t('recent.title')}
              actions={recent.length ? <ClearAll label={t('recent.clear')} onClick={onClearRecent} /> : null}
            >
              {recent.length === 0 ? <p className="panel-note">{t('recent.empty')}</p> : (
                <ul className="recent-list">
                  {recent.map((f) => (
                    <li key={f.path || f.name}>
                      <button className="recent-item" onClick={() => onOpenRecent(f)} title={f.path || f.name}>
                        {f.kind === 'model' ? <IconCube size={14} /> : <IconImage size={14} />}
                        <span className="recent-name">{f.name}</span>
                      </button>
                      <button className="icon-btn" onClick={() => onRemoveRecent(f.path || f.name)} title={t('recent.remove')} aria-label={t('recent.remove')}>
                        <IconClose size={12} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          ) : null}
        </div>
      </div>
    </Panel>
  );
}
