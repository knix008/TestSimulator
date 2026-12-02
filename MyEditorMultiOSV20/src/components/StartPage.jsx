// Start page: a moving WebGL picture (lib/startbg.js) behind a fixed title card
// (logo, name and version, one line, guide / about / tutorial) and a board of
// translucent cards that can be moved (the handle) and resized (the corner; a
// double click fits it again): ways to begin, what you can do, recent files
// with the daily tip, and the background controls. The board is the one of
// MyCommandCenter / MyUMLMaker (lib/startboard.js + lib/startlayout.js); the
// arrangement is kept in the settings (startLayout).
import React, { useEffect, useRef, useState } from 'react';
import { t, useLanguage } from '../lib/i18n';
import { StartBackground } from '../lib/startbg';
import { startBoard } from '../lib/startboard';
import buildInfo from '../build-info.json';
import { Icon } from './Icons';
import { StartScreenControls, StartScreenReset, screenOf } from './StartScreenControls';

const TIP_COUNT = 7;
const BEGIN = [
  ['new', 'filePlus', 'new_file', 'start_new_text', true],
  ['open', 'fileOpen', 'open_file', 'start_open_text', false],
  ['openFolder', 'folderOpen', 'open_folder', 'start_folder_text', false],
  ['settings', 'settings', 'settings', 'start_settings_text', false],
  ['shortcuts', 'keyboard', 'shortcuts', 'start_shortcuts_text', false],
];
const TASKS = [
  ['find', 'search', 'find', 'start_desc_find'],
  ['replace', 'replace', 'replace', 'start_desc_replace'],
  ['togglePreview', 'eye', 'md_preview', 'start_desc_preview'],
  ['toggle:mdWysiwyg', 'wysiwyg', 'md_wysiwyg_menu', 'start_desc_wysiwyg'],
  ['html:browser', 'play', 'html_browser', 'start_desc_run'],
  ['toggleStructure', 'listTree', 'md_outline', 'start_desc_structure'],
  ['toggleTerminal', 'terminal', 'terminal', 'start_desc_terminal'],
  ['toggleLog', 'log', 'log_tab', 'start_desc_log'],
  ['formatDoc', 'format', 'format_doc', 'start_desc_format'],
  ['print', 'print', 'print', 'start_desc_print'],
  ['toggleSplit', 'splitCols', 'split_cols', 'start_desc_split'],
  ['nextTheme', 'palette', 'start_task_theme', 'start_desc_theme'],
];

const GRIP = (
  <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="20" cy="20" r="2" /><circle cx="14" cy="20" r="2" /><circle cx="20" cy="14" r="2" /><circle cx="8" cy="20" r="2" /><circle cx="14" cy="14" r="2" /><circle cx="20" cy="8" r="2" /></svg>
);
const HANDLE = (
  <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><circle cx="9" cy="6" r="1.6" /><circle cx="15" cy="6" r="1.6" /><circle cx="9" cy="12" r="1.6" /><circle cx="15" cy="12" r="1.6" /><circle cx="9" cy="18" r="1.6" /><circle cx="15" cy="18" r="1.6" /></svg>
);

function fileLabel(path) {
  const parts = String(path).split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || path;
}
function folderLabel(path) {
  const parts = String(path).split(/[\\/]/).filter(Boolean);
  return parts.slice(0, -1).join('/') || '';
}

function TipCard() {
  useLanguage();
  const index = Math.floor(Date.now() / 86400000) % TIP_COUNT;
  const [open, setOpen] = useState(false);
  return (
    <div className="start-tip">
      <button type="button" className="start-tip-toggle" aria-expanded={open ? 'true' : 'false'} onClick={() => setOpen((v) => !v)}>
        <Icon name="star" size={16} />
        <span className="start-tip-text"><b>{t('start_tip')} </b>{t(`start_tip_${index}`)}</span>
        <span className="start-tip-more-label">{t(open ? 'start_tip_less' : 'start_tip_more')}</span>
      </button>
      {open && <p className="start-tip-more">{t(`start_tip_${index}_more`)}</p>}
    </div>
  );
}

// One card: the handle and title, the body and the resize corner.
function Card({ id, icon, title, extra, children }) {
  return (
    <section className={`start-card start-card-${id}`} data-card={id} data-group={id} aria-label={title}>
      <h2>
        <button type="button" className="card-handle" data-card-handle={id} title={t('start_move_card')} aria-label={t('start_move_card')}>{HANDLE}</button>
        <Icon name={icon} size={16} /><span className="start-card-title">{title}</span><span className="grow" />{extra}
      </h2>
      <div className="card-body">{children}</div>
      <span className="card-resize" data-card-resize={id} title={t('start_resize_card')}>{GRIP}</span>
    </section>
  );
}

export function StartPage({ settings, recent, onAction, onSettings, onScreen }) {
  useLanguage();
  const host = useRef(null);
  const bg = useRef(null);
  const boardRef = useRef(null);
  const board = useRef(null);
  const screenRef = useRef(screenOf(settings));
  screenRef.current = screenOf(settings);
  const saveLayout = useRef(onSettings);
  saveLayout.current = onSettings;

  useEffect(() => {
    const picture = new StartBackground(host.current, () => screenRef.current);
    bg.current = picture;
    picture.show();
    return () => { picture.hide(); bg.current = null; };
  }, []);
  useEffect(() => { bg.current?.refresh(); }, [settings.startScreen]);
  useEffect(() => {
    const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    board.current = startBoard(boardRef.current, { saved: settings.startLayout, reduced, onSave: (startLayout) => saveLayout.current?.({ startLayout }) });
    return () => { board.current?.destroy(); board.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const list = recent.slice(0, 10);
  return (
    <div className="start-page">
      <div className="start-bg" ref={host} />
      <div className="start-scroll">
        <div className="start">
          <div className="start-tools">
            <label className="start-btn check start-always" title={t('set_start_always')}>
              <input type="checkbox" checked={!!settings.showStartOnLaunch} onChange={(e) => onSettings({ showStartOnLaunch: e.target.checked })} />
              <span>{t('set_start_always')}</span>
            </label>
            <button type="button" className="start-btn" id="start-arrange" title={t('start_arrange_tip')} onClick={() => board.current?.arrange()}><Icon name="grid" size={15} /><span>{t('start_arrange')}</span></button>
          </div>
          {/* The title card is fixed: always on top, full width, no handle and no resize corner. */}
          <section className="start-card start-card-hero start-head fixed-card" aria-label={t('appName')}>
            <div className="card-body">
              <img src="./icon.svg" alt="" className="start-logo" width={72} height={72} draggable={false} />
              <div className="start-hero-text">
                <h1><span>{t('appName')}</span><small>v{buildInfo.version}</small></h1>
                <p>{t('start_lead')}</p>
              </div>
              <div className="start-hero-actions">
                <div className="start-docs" role="group">
                  <button type="button" className="start-big" id="start-guide" title={t('start_help_text')} onClick={() => onAction('openHelp')}><Icon name="bookOpen" size={16} /><span>{t('start_guide')}</span></button>
                  <button type="button" className="start-big" id="start-about" title={t('start_about_text')} onClick={() => onAction('about')}><Icon name="info" size={16} /><span>{t('about')}</span></button>
                </div>
                <button type="button" className="start-big primary" id="start-tutorial" title={t('start_tutorial_text')} onClick={() => onAction('tutorial')}><Icon name="play" size={16} /><span>{t('tut_menu')}</span></button>
              </div>
            </div>
          </section>
          <div className="start-board" ref={boardRef}>
            <Card id="begin" icon="play" title={t('start_begin')}>
              <div className="start-actions">
                {BEGIN.map(([id, icon, label, text, primary]) => (
                  <button key={id} type="button" className="action-card" id={`start-${id}`} data-primary={primary ? '' : undefined} title={t(text)} onClick={() => onAction(id)}>
                    <span className="action-icon"><Icon name={icon} size={18} /></span>
                    <span className="action-text"><b>{t(label)}</b><small>{t(text)}</small></span>
                  </button>
                ))}
              </div>
            </Card>
            <Card id="tasks" icon="grid" title={t('start_tasks')} extra={<span className="start-card-note">{TASKS.length}</span>}>
              <div className="task-grid">
                {TASKS.map(([id, icon, label, text]) => (
                  <button key={id} type="button" className="task-card" data-task={id} title={t(text)} onClick={() => onAction(id)}>
                    <span className="task-icon"><Icon name={icon} size={18} /></span>
                    <span className="task-text"><b>{t(label)}</b><small>{t(text)}</small></span>
                  </button>
                ))}
              </div>
              <button type="button" className="action-card start-help" id="start-help" title={t('help_open')} onClick={() => onAction('openHelp')}>
                <span className="action-icon"><Icon name="help" size={18} /></span>
                <span className="action-text"><b>{t('help_open')}</b><small>{t('start_help_text')}</small></span>
              </button>
            </Card>
            <Card id="recent" icon="clock" title={t('start_recent_card')}
              extra={<button type="button" className="recent-clear" disabled={!list.length} title={t('recent_clear')} onClick={() => onAction('recentClear')}><Icon name="trash" size={13} /></button>}>
              {list.length ? (
                <ul className="recent-list">
                  {list.map((path) => (
                    <li key={path} className="recent-row">
                      <button type="button" className="recent-item" title={path} onClick={() => onAction(`recent:${path}`)}>
                        <Icon name="file" size={15} /><span className="recent-name">{fileLabel(path)}</span><span className="recent-dir">{folderLabel(path)}</span>
                      </button>
                      <button type="button" className="recent-x" title={t('recent_remove')} aria-label={t('recent_remove')} onClick={() => onAction(`recentRemove:${path}`)}><Icon name="close" size={12} /></button>
                    </li>
                  ))}
                </ul>
              ) : <p className="start-muted">{t('start_no_recent')}</p>}
              <TipCard />
            </Card>
            <Card id="scenes" icon="fileImage" title={t('start_background')} extra={<StartScreenReset onScreen={onScreen} />}>
              <StartScreenControls settings={settings} onScreen={onScreen} reset={false} />
            </Card>
          </div>
          <footer className="start-foot">
            <Icon name="info" size={15} /><span className="grow">{t('appName')} · v{buildInfo.version}</span>
            <span className="start-muted">© SHKWON</span>
          </footer>
        </div>
      </div>
    </div>
  );
}

export default StartPage;
