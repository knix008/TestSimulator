// The Help window (Help › 도움말, the start page's 사용법 보기): a chapter list
// with each chapter's sections and a search box on the left, the illustrated
// chapter on the right. Opened as its own window (popup kind "help").
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { t, useLanguage, setLanguage } from '../lib/i18n';
import { Dialog } from '../dialogs/Dialogs';
import { openExternal } from '../lib/backend';
import { helpChapters, helpChapter, helpHtml, searchHelp } from '../help';
import { Icon, Flag } from './Icons';
import { SizeGrip } from './StatusBar';

const FONT_KEY = 'med.helpFontSize';
const FONT_MIN = 11;
const FONT_MAX = 24;
const FONT_DEFAULT = 15;
const storedFont = () => { const n = Number(typeof localStorage !== 'undefined' && localStorage.getItem(FONT_KEY)); return n >= FONT_MIN && n <= FONT_MAX ? n : FONT_DEFAULT; };

// Prints the whole help: a contents page, then every chapter starting on a new page, in a hidden frame
// (the help images resolve against this page; lazy loading is switched off so every picture is there), then the system print dialog.
function printAllHelp(title, chapters) {
  const toc = `<h1>${title}</h1><ol class="toc">${chapters.map((c) => `<li>${c.title}</li>`).join('')}</ol>`;
  const html = toc + chapters.map((c) => `<section class="chapter">${helpHtml(c).replace(/ loading="lazy"/g, '')}</section>`).join('');
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  Object.assign(frame.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0' });
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  doc.open();
  doc.write(`<!doctype html><html><head><meta charset="utf-8"><base href="${document.baseURI}"><title>${title.replace(/</g, '&lt;')}</title><style>
    body{font-family:Segoe UI,Malgun Gothic,Apple SD Gothic Neo,sans-serif;color:#1f2328;line-height:1.65;font-size:11pt;margin:16mm}
    h1{font-size:20pt;border-bottom:1px solid #d0d7de;padding-bottom:4px}h2{font-size:15pt;margin-top:1.6em;border-bottom:1px solid #d0d7de}h3{font-size:12.5pt}
    section.chapter{break-before:page}ol.toc{font-size:12pt;line-height:2}
    img{max-width:100%;border:1px solid #d0d7de;border-radius:6px;break-inside:avoid}table{border-collapse:collapse}th,td{border:1px solid #d0d7de;padding:4px 8px}
    code{background:#f6f8fa;padding:1px 4px;border-radius:4px}pre{background:#f6f8fa;padding:8px;border-radius:6px;white-space:pre-wrap}
    kbd{border:1px solid #d0d7de;border-bottom-width:2px;border-radius:4px;padding:0 4px;font-size:.9em}blockquote{border-left:3px solid #0969da;margin:8px 0;padding:4px 12px;background:#f6f8fa}
  </style></head><body>${html}</body></html>`);
  doc.close();
  const go = () => { try { frame.contentWindow.focus(); frame.contentWindow.print(); } finally { setTimeout(() => frame.remove(), 1000); } };
  const imgs = [...doc.images].filter((i) => !i.complete);
  if (!imgs.length) setTimeout(go, 50);
  else { let left = imgs.length; const done = () => { if (--left === 0) go(); }; imgs.forEach((i) => { i.addEventListener('load', done); i.addEventListener('error', done); }); }
}

// Wraps every match of `word` in the article's text in <mark>.
function markMatches(root, word) {
  if (!root || !word) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const hits = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeValue.toLowerCase().includes(word)) hits.push(node);
  }
  for (const node of hits) {
    const text = node.nodeValue;
    const lower = text.toLowerCase();
    const frag = document.createDocumentFragment();
    let at = 0;
    for (let i = lower.indexOf(word); i >= 0; i = lower.indexOf(word, at)) {
      frag.append(text.slice(at, i));
      const m = document.createElement('mark');
      m.textContent = text.slice(i, i + word.length);
      frag.append(m);
      at = i + word.length;
    }
    frag.append(text.slice(at));
    node.replaceWith(frag);
  }
}

export function HelpWindow({ initialId = '', onClose }) {
  const lang = useLanguage();
  const HELP_CHAPTERS = helpChapters(lang);
  const [id, setId] = useState(() => helpChapter(lang, initialId).id);
  const [query, setQuery] = useState('');
  const [fontSize, setFontSize] = useState(storedFont);
  const changeFont = (n) => { const v = Math.max(FONT_MIN, Math.min(FONT_MAX, n)); setFontSize(v); try { localStorage.setItem(FONT_KEY, String(v)); } catch { /* private mode */ } };
  const article = useRef(null);
  const chapter = helpChapter(lang, id);   // the same number in the other language when the UI language changes
  const index = HELP_CHAPTERS.indexOf(chapter);
  const html = useMemo(() => helpHtml(chapter), [chapter]);
  const found = useMemo(() => searchHelp(lang, query), [lang, query]);
  const word = query.trim().toLowerCase().split(/\s+/)[0] || '';

  useLayoutEffect(() => {
    const el = article.current;
    if (!el) return;
    el.innerHTML = html;
    markMatches(el, word);
    const first = word && el.querySelector('mark');
    if (first) first.scrollIntoView({ block: 'center' });
  }, [html, word]);

  const open = (next, section = -1) => {
    setId(next);
    requestAnimationFrame(() => {
      const el = article.current;
      if (!el) return;
      const target = section >= 0 ? el.querySelector(`#help-s${section}`) : null;
      if (target) target.scrollIntoView({ block: 'start' });
      else el.scrollTop = 0;
    });
  };

  // Links inside a chapter: another chapter (NN-name.md), a section (#…), or a web page.
  const onArticleClick = (e) => {
    const a = e.target.closest('a');
    if (!a) return;
    const href = a.getAttribute('href') || '';
    e.preventDefault();
    if (/^https?:/i.test(href)) { openExternal(href); return; }
    const file = href.split('#')[0].replace(/^\.\//, '');
    if (file.endsWith('.md')) { open(helpChapter(lang, file).id); return; }
    if (href.startsWith('#')) { const el = article.current && article.current.querySelector(href); if (el) el.scrollIntoView({ block: 'start' }); }
  };

  useEffect(() => {
    const onKey = (e) => {
      if (e.altKey && e.key === 'ArrowLeft' && index > 0) { e.preventDefault(); open(HELP_CHAPTERS[index - 1].id); }
      else if (e.altKey && e.key === 'ArrowRight' && index < HELP_CHAPTERS.length - 1) { e.preventDefault(); open(HELP_CHAPTERS[index + 1].id); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [index, lang]);   // eslint-disable-line react-hooks/exhaustive-deps

  const list = found ? HELP_CHAPTERS.filter((c) => found.has(c.id)) : HELP_CHAPTERS;
  return (
    <Dialog embedded modal={false} kind="help" className="help-window" icon="help" title={t('help_menu')} onClose={onClose}>
      {/* top bar: the help's language, its type size, and printing the chapter */}
      <div className="help-top">
        <span className="help-top-label"><Icon name="text" size={14} />{t('help_language')}</span>
        <span className="help-seg" role="group" aria-label={t('help_language')}>
          <button type="button" className={lang === 'ko' ? 'on' : ''} onClick={() => setLanguage('ko')}><Flag country="kr" width={18} />한국어</button>
          <button type="button" className={lang === 'en' ? 'on' : ''} onClick={() => setLanguage('en')}><Flag country="gb" width={18} />English</button>
        </span>
        <span className="help-top-sep" />
        <span className="help-top-label"><Icon name="zoomIn" size={14} />{t('help_font_size')}</span>
        <span className="help-step">
          <button type="button" disabled={fontSize <= FONT_MIN} title={t('zoom_out')} onClick={() => changeFont(fontSize - 1)}>−</button>
          <span className="help-step-value">{fontSize}px</span>
          <button type="button" disabled={fontSize >= FONT_MAX} title={t('zoom_in')} onClick={() => changeFont(fontSize + 1)}>+</button>
        </span>
        <button type="button" className="btn small help-font-reset" disabled={fontSize === FONT_DEFAULT} onClick={() => changeFont(FONT_DEFAULT)}><Icon name="zoomReset" size={13} />{t('help_font_reset')}</button>
        <span className="spacer" />
        <button type="button" className="btn help-print" onClick={() => printAllHelp(`${t('appName')} — ${t('help_menu')}`, HELP_CHAPTERS)}><Icon name="print" size={14} />{t('help_print')}</button>
      </div>
      <div className="help-layout">
        <nav className="help-nav" aria-label={t('help_menu')}>
          <label className="help-search">
            <Icon name="search" size={14} />
            <input type="search" value={query} placeholder={t('help_search')} aria-label={t('help_search')} onChange={(e) => setQuery(e.target.value)} />
          </label>
          {found && <div className="help-found">{t('help_found', { n: list.length })}</div>}
          <ol className="help-chapters">
            {list.map((c) => (
              <li key={c.id} className={c.id === chapter.id ? 'on' : ''}>
                <button type="button" className="help-chapter" data-chapter={c.id} onClick={() => open(c.id)}>
                  <span>{c.title}</span>
                  {found && <small>{found.get(c.id)}</small>}
                </button>
                {c.id === chapter.id && c.sections.length > 0 && (
                  <ul className="help-sections">
                    {c.sections.map((s, i) => <li key={s}><button type="button" onClick={() => open(c.id, i)}>{s}</button></li>)}
                  </ul>
                )}
              </li>
            ))}
          </ol>
        </nav>
        <div className="help-main">
          <article className="help-article" ref={article} onClick={onArticleClick} style={{ fontSize }} />
          <div className="help-pager">
            <button type="button" className="btn" disabled={index <= 0} onClick={() => open(HELP_CHAPTERS[index - 1].id)}>
              <Icon name="chevronLeft" size={14} />{index > 0 ? HELP_CHAPTERS[index - 1].title : ''}
            </button>
            <span className="help-page-no">{index + 1} / {HELP_CHAPTERS.length}</span>
            <button type="button" className="btn" disabled={index >= HELP_CHAPTERS.length - 1} onClick={() => open(HELP_CHAPTERS[index + 1].id)}>
              {index < HELP_CHAPTERS.length - 1 ? HELP_CHAPTERS[index + 1].title : ''}<Icon name="chevronRight" size={14} />
            </button>
          </div>
        </div>
      </div>
      <SizeGrip />
    </Dialog>
  );
}

export default HelpWindow;
