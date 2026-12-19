// Start screen (as MyEditor): a moving WebGL picture (lib/startbg.js) behind a fixed title card (logo, name and
// version, one line, the user's guide / about) and a board of translucent cards that can be moved (the handle)
// and resized (the corner; a double click fits it again):
//   시작하기      add a repository, check, all programs, build tools, settings, the user's guide
//   새 소식       new programs and updates (a click shows the program; 업데이트 updates it)
//   설치된 프로그램  quick launch: click runs
//   저장소        the repositories and their state
//   배경 효과      scene, transparency and speeds
// The arrangement is kept in the settings (startLayout). While the start screen is up — and only then — it asks
// once per run whether to open the user's guide (unless 다시 묻지 않기 was chosen).
import React, { useEffect, useRef, useState } from 'react';
import { t, useLanguage } from '../lib/i18n';
import { StartBackground } from '../lib/startbg';
import { otherScene, sceneEvery } from '../lib/startscenes';
import { startBoard } from '../lib/startboard';
import buildInfo from '../build-info.json';
import { Icon } from './Icons';
import { AppIcon } from './AppIcon';
import { appTooltip } from '../lib/apptip';
import { ContextMenu } from './ContextMenu';
import { StartScreenControls, StartScreenReset, screenOf } from './StartScreenControls';

const BEGIN = [
  ['addSource', 'github', 'add_source', 'start_add_text', true],
  ['checkAll', 'refresh', 'check_all', 'start_check_text', false],
  ['view:catalog', 'apps', 'v_catalog', 'start_all_text', false],
  ['settings:tools', 'wrench', 'set_tools', 'start_tools_text', false],
  ['settings', 'settings', 'settings', 'start_settings_text', false],
  ['usage', 'bookOpen', 'start_guide', 'start_guide_text', false],
];

const GRIP = (<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="20" cy="20" r="2" /><circle cx="14" cy="20" r="2" /><circle cx="20" cy="14" r="2" /><circle cx="8" cy="20" r="2" /><circle cx="14" cy="14" r="2" /><circle cx="20" cy="8" r="2" /></svg>);
const HANDLE = (<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">{[4, 9, 14, 19].map((y) => <rect key={y} x="3" y={y - 1} width="18" height="2" rx="1" />)}</svg>);   // four lines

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

/** The question on the start screen: open the user's guide? */
function GuidePrompt({ onOpen, onLater, onNever }) {
  useLanguage();
  return (
    <div className="guide-ask" role="dialog" aria-label={t('guide_ask_title')}>
      <div className="guide-ask-head"><Icon name="bookOpen" size={18} /><b>{t('guide_ask_title')}</b><span className="grow" /><button type="button" className="icon-btn" title={t('close')} onClick={onLater}><Icon name="close" size={14} /></button></div>
      <p>{t('guide_ask_text')}</p>
      <div className="guide-ask-actions">
        <button type="button" className="btn primary" autoFocus onClick={onOpen}><Icon name="bookOpen" size={14} />{t('guide_ask_open')}</button>
        <button type="button" className="btn" onClick={onLater}><Icon name="clock" size={14} />{t('guide_ask_later')}</button>
        <span className="grow" />
        <button type="button" className="btn small-btn" onClick={onNever}><Icon name="eyeOff" size={13} />{t('guide_ask_never')}</button>
      </div>
    </div>
  );
}

let askedThisRun = false;
/** Settings › 시작 화면 turned the question back on: ask again the next time the start screen opens. */
export function resetGuideAsk() { askedThisRun = false; }

export function StartPage({ settings, apps, sources, reading = '', fresh: current = true, onAction, onSettings, onScreen, menuFor }) {
  useLanguage();
  const host = useRef(null);
  const bg = useRef(null);
  const boardRef = useRef(null);
  const board = useRef(null);
  const screenRef = useRef(screenOf(settings));
  const screen = screenOf(settings);
  // "At random each time it opens": the scene is picked before the first frame and saved right after it.
  const opening = useRef(undefined);
  if (opening.current === undefined) opening.current = screen.random ? otherScene(screen.scene) : '';
  screenRef.current = opening.current ? { ...screen, scene: opening.current } : screen;
  const setScreen = useRef(onScreen);
  setScreen.current = onScreen;
  const saveLayout = useRef(onSettings);
  saveLayout.current = onSettings;
  const [ask, setAsk] = useState(() => settings.askGuide !== false && !askedThisRun);
  const [menu, setMenu] = useState(null);   // the right-click menu of a program item
  const openMenu = (e, app) => { if (!menuFor) return; e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, app }); };

  useEffect(() => {
    const picture = new StartBackground(host.current, () => screenRef.current);
    bg.current = picture;
    picture.show();
    return () => { picture.hide(); bg.current = null; };
  }, []);
  useEffect(() => { if (opening.current) { setScreen.current({ scene: opening.current }); opening.current = ''; } }, []);
  useEffect(() => { bg.current?.refresh(); }, [settings.startScreen]);
  // By itself every n seconds, counted from the last change; not while the window is hidden.
  useEffect(() => {
    if (!screen.auto) return undefined;
    const id = setInterval(() => { if (!document.hidden) setScreen.current({ scene: otherScene(screenRef.current.scene, screenRef.current.order) }); }, sceneEvery(screen.every) * 1000);
    return () => clearInterval(id);
  }, [screen.auto, screen.every, screen.scene]);
  useEffect(() => {
    const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    board.current = startBoard(boardRef.current, { saved: settings.startLayout, reduced, onSave: (startLayout) => saveLayout.current?.({ startLayout }) });
    return () => { board.current?.destroy(); board.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (ask) askedThisRun = true; }, [ask]);

  const fresh = apps.filter((a) => a.isNew && !a.removed).slice(0, 6);
  const updates = apps.filter((a) => a.update).slice(0, 6);
  const installed = apps.filter((a) => a.installed).sort((a, b) => a.name.localeCompare(b.name));   // every installed program (the card scrolls)
  return (
    <div className="start-page">
      <div className="start-bg" ref={host} />
      <div className="start-scroll">
        <div className="start">
          <div className="start-tools">
            {!current && <span className="start-btn start-live" role="status"><span className="inst-spinner" /><span>{t('start_checking')}</span></span>}
            <label className="start-btn check" title={t('start_show_always')}>
              <input type="checkbox" checked={settings.showStartOnLaunch !== false} onChange={(e) => onSettings({ showStartOnLaunch: e.target.checked })} />
              <span>{t('start_show_always')}</span>
            </label>
            <button type="button" className="start-btn" title={t('start_arrange_tip')} onClick={() => board.current?.arrange()}><Icon name="grid" size={15} /><span>{t('start_arrange')}</span></button>
            <button type="button" className="start-btn" onClick={() => onAction('hideStart')}><Icon name="apps" size={15} /><span>{t('start_close')}</span></button>
          </div>
          <section className="start-card start-card-hero start-head fixed-card" aria-label={t('appName')}>
            <div className="card-body">
              <img src="./icon.svg" alt="" className="start-logo" width={72} height={72} draggable={false} />
              <div className="start-hero-text">
                <h1><span>{t('appName')}</span><small>v{buildInfo.version}</small></h1>
                <p>{t('start_lead')}</p>
              </div>
              <div className="start-hero-actions">
                <div className="start-docs" role="group">
                  <button type="button" className="start-big primary" onClick={() => onAction('usage')}><Icon name="bookOpen" size={16} /><span>{t('start_guide')}</span></button>
                  <button type="button" className="start-big" onClick={() => onAction('about')}><Icon name="info" size={16} /><span>{t('about')}</span></button>
                </div>
              </div>
            </div>
          </section>
          <div className="start-board" ref={boardRef}>
            <Card id="begin" icon="play" title={t('start_begin')}>
              <div className="start-actions">
                {BEGIN.map(([id, icon, label, text, primary]) => (
                  <button key={id} type="button" className="action-card" data-primary={primary ? '' : undefined} title={t(text)} onClick={() => onAction(id)}>
                    <span className="action-icon"><Icon name={icon} size={18} /></span>
                    <span className="action-text"><b>{t(label)}</b><small>{t(text)}</small></span>
                  </button>
                ))}
              </div>
            </Card>
            <Card id="news" icon="sparkle" title={t('start_news')} extra={<span className="start-card-note">{fresh.length + updates.length}</span>}>
              {!fresh.length && !updates.length && <p className="start-muted">{reading || t('start_no_news')}</p>}
              <ul className="news-list">
                {updates.map((a) => (
                  <li key={`u${a.id}`} className="news-row">
                    <button type="button" className="news-item" title={appTooltip(a)} onClick={() => onAction({ id: 'showApp', app: a })} onContextMenu={(e) => openMenu(e, a)}>
                      <AppIcon app={a} size={24} /><span className="news-name">{a.name}</span>
                      <span className="badge update"><Icon name="update" size={11} />{a.installed && a.installed.version ? `v${a.installed.version} → ` : ''}{a.version ? `v${a.version}` : t('badge_update')}</span>
                    </button>
                    <button type="button" className="btn small-btn" disabled={!!a.job} onClick={() => onAction({ id: 'update', app: a })}><Icon name="update" size={13} />{t('update')}</button>
                  </li>
                ))}
                {fresh.map((a) => (
                  <li key={`n${a.id}`} className="news-row">
                    <button type="button" className="news-item" title={appTooltip(a)} onClick={() => onAction({ id: 'showApp', app: a })} onContextMenu={(e) => openMenu(e, a)}>
                      <AppIcon app={a} size={24} /><span className="news-name">{a.name}</span>
                      <span className="badge new"><Icon name="sparkle" size={11} />{t('badge_new')}</span>
                    </button>
                    <button type="button" className="btn small-btn" disabled={!!a.job || !a.supported || !a.buildable} onClick={() => onAction({ id: 'install', app: a })}><Icon name="packageDown" size={13} />{t('install')}</button>
                  </li>
                ))}
              </ul>
            </Card>
            <Card id="installed" icon="installed" title={t('start_installed')} extra={<span className="start-card-note">{apps.filter((a) => a.installed).length}</span>}>
              {!installed.length && <p className="start-muted">{reading || t(sources.length ? 'start_no_installed' : 'start_no_installed_src')}</p>}
              <div className="quick-grid">
                {installed.map((a) => (
                  <button key={a.id} type="button" className="quick-tile" title={appTooltip(a)} onClick={() => onAction({ id: 'showApp', app: a })} onDoubleClick={() => onAction({ id: 'launch', app: a })} onContextMenu={(e) => openMenu(e, a)}>
                    <AppIcon app={a} size={36} /><span>{a.name}</span>
                  </button>
                ))}
              </div>
            </Card>
            <Card id="sources" icon="github" title={t('start_sources')} extra={<button type="button" className="start-btn start-card-btn" title={t('start_source_settings_tip')} onClick={() => onAction('settings:sources')}><Icon name="settings" size={13} /><span>{t('start_source_settings')}</span></button>}>
              {!sources.length && <p className="start-muted">{reading || t('start_no_sources')}</p>}
              {!sources.length && !reading && <button type="button" className="btn primary small-btn" onClick={() => onAction('addSource')}><Icon name="github" size={13} />{t('add_source')}</button>}
              <ul className="news-list">
                {sources.map((s) => (
                  <li key={s.id} className="news-row">
                    <button type="button" className="news-item" title={s.url} onClick={() => onAction({ id: 'sourceFilter', value: s.id })}>
                      <Icon name="github" size={16} /><span className="news-name">{s.owner}/{s.repo}{s.root ? `/${s.root}` : ''}</span>
                      <span className="start-muted small">{s.scanning ? t('sb_scanning') : s.lastError ? t('sb_scan_error', { msg: s.lastError }) : t('sb_apps', { n: s.appCount })}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </Card>
            <Card id="scenes" icon="fileImage" title={t('start_background')} extra={<StartScreenReset onScreen={onScreen} />}>
              <StartScreenControls settings={opening.current ? { ...settings, startScreen: screenRef.current } : settings} onScreen={onScreen} reset={false} />
            </Card>
          </div>
          <footer className="start-foot">
            <Icon name="info" size={15} /><span className="grow">{t('appName')} · v{buildInfo.version}</span>
            <span className="start-muted">© SHKWON</span>
          </footer>
        </div>
      </div>
      {menu && (
        <ContextMenu x={menu.x} y={menu.y} items={menuFor(menu.app)} onClose={() => setMenu(null)}
          onPick={(id) => { const app = menu.app; setMenu(null); onAction({ id, app }); }} />
      )}
      {ask && (
        <GuidePrompt
          onOpen={() => { setAsk(false); onAction('usage'); }}
          onLater={() => setAsk(false)}
          onNever={() => { setAsk(false); onSettings({ askGuide: false }); }} />
      )}
    </div>
  );
}

export default StartPage;
