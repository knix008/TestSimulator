// The Help window — the user's guide (as MyEditor): a window of its own (Tauri popup "help" on the desktop, a
// browser popup on the web).
//   top bar   the guide's language (only this window), its type size (− n px +, kept in localStorage), print
//   left      search, the chapters, the sections of the open chapter
//   right     the illustrated chapter, previous / next (Alt+← / Alt+→)
// Printing puts the contents and every chapter (pictures included, one chapter per page) into a hidden frame.
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { t, useLanguage, setLanguage } from '../lib/i18n';
import { Dialog } from '../dialogs/Dialogs';
import { openExternal } from '../lib/backend';
import { helpChapters, helpChapter, helpHtml, searchHelp } from '../help';
import { Icon, Flag } from './Icons';
import { SizeGrip } from './StatusBar';

const FONT_KEY = 'mla.helpFontSize';
const FONT_MIN = 11;
const FONT_MAX = 24;
const FONT_DEFAULT = 15;
const storedFont = () => { const n = Number(typeof localStorage !== 'undefined' && localStorage.getItem(FONT_KEY)); return n >= FONT_MIN && n <= FONT_MAX ? n : FONT_DEFAULT; };

const PRINT_CSS = `
  body { font: 11pt/1.6 'Segoe UI', 'Noto Sans KR', 'Malgun Gothic', sans-serif; color: #1c2530; margin: 0; }
  h1 { font-size: 20pt; border-bottom: 2px solid #1565c0; padding-bottom: 4px; }
  h2 { font-size: 14pt; border-bottom: 1px solid #ccd; padding-bottom: 2px; margin-top: 1.4em; }
  h3 { font-size: 12pt; }
  img { max-width: 100%; border: 1px solid #ccd; border-radius: 6px; page-break-inside: avoid; }
  table { border-collapse: collapse; } th, td { border: 1px solid #bbc; padding: 3px 8px; text-align: left; vertical-align: top; }
  code, kbd { font-family: Consolas, monospace; font-size: 9.5pt; background: #f0f2f5; padding: 0 4px; border-radius: 3px; }
  section.chapter { page-break-before: always; }
  ol.toc li { margin: 4px 0; }
  p > em:only-child { display: block; color: #667; font-size: 9.5pt; }
  @page { margin: 16mm 14mm; }
`;

function printAll(title, chapters) {
  const esc = (x) => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const body = `<h1>${esc(title)}</h1><ol class="toc">${chapters.map((c) => `<li>${esc(c.title)}</li>`).join('')}</ol>`
    + chapters.map((c) => `<section class="chapter">${helpHtml(c).replace(/ loading="lazy"/g, '')}</section>`).join('');
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  doc.open();
  doc.write(`<!doctype html><html><head><meta charset="utf-8"><base href="${document.baseURI}"><title>${esc(title)}</title><style>${PRINT_CSS}</style></head><body>${body}</body></html>`);
  doc.close();
  const imgs = [...doc.images];
  Promise.all(imgs.map((im) => (im.complete ? 0 : new Promise((r) => { im.onload = r; im.onerror = r; })))).then(() => {
    frame.contentWindow.focus();
    frame.contentWindow.print();
    setTimeout(() => frame.remove(), 1000);
  });
}

function markMatches(root, word) {
  if (!root || !word) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const hits = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) if (node.nodeValue.toLowerCase().includes(word)) hits.push(node);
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
  const CHAPTERS = helpChapters(lang);
  const [id, setId] = useState(() => helpChapter(lang, initialId).id);
  const [query, setQuery] = useState('');
  const [fontSize, setFontSize] = useState(storedFont);
  const changeFont = (n) => { const v = Math.max(FONT_MIN, Math.min(FONT_MAX, n)); setFontSize(v); try { localStorage.setItem(FONT_KEY, String(v)); } catch { /* private mode */ } };
  const article = useRef(null);
  const chapter = helpChapter(lang, id);
  const index = CHAPTERS.indexOf(chapter);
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
      if (target) target.scrollIntoView({ block: 'start' }); else el.scrollTop = 0;
    });
  };

  const onArticleClick = (e) => {
    const a = e.target.closest('a');
    if (!a) return;
    const href = a.getAttribute('href') || '';
    e.preventDefault();
    if (/^https?:/i.test(href)) { openExternal(href); return; }
    const file = href.split('#')[0].replace(/^\.\//, '');
    if (file.endsWith('.md')) open(helpChapter(lang, file).id);
  };

  useEffect(() => {
    const onKey = (e) => {
      if (e.altKey && e.key === 'ArrowLeft' && index > 0) { e.preventDefault(); open(CHAPTERS[index - 1].id); }
      else if (e.altKey && e.key === 'ArrowRight' && index < CHAPTERS.length - 1) { e.preventDefault(); open(CHAPTERS[index + 1].id); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [index, lang]);   // eslint-disable-line react-hooks/exhaustive-deps

  const list = found ? CHAPTERS.filter((c) => found.has(c.id)) : CHAPTERS;
  return (
    <Dialog embedded className="help-window" icon="bookOpen" title={t('help_title')} onClose={onClose}>
      <div className="help-top">
        <span className="help-top-label"><Icon name="text" size={14} />{t('set_language')}</span>
        <span className="help-seg" role="group">
          <button type="button" className={lang === 'ko' ? 'on' : ''} onClick={() => setLanguage('ko')}><Flag country="kr" width={18} />한국어</button>
          <button type="button" className={lang === 'en' ? 'on' : ''} onClick={() => setLanguage('en')}><Flag country="gb" width={18} />English</button>
        </span>
        <span className="help-top-sep" />
        <span className="help-top-label"><Icon name="zoomIn" size={14} />{t('help_font_size')}</span>
        <span className="help-step">
          <button type="button" disabled={fontSize <= FONT_MIN} onClick={() => changeFont(fontSize - 1)}><Icon name="minus" size={13} /></button>
          <span className="help-step-value">{fontSize}px</span>
          <button type="button" disabled={fontSize >= FONT_MAX} onClick={() => changeFont(fontSize + 1)}><Icon name="plus" size={13} /></button>
        </span>
        <button type="button" className="btn small-btn" disabled={fontSize === FONT_DEFAULT} onClick={() => changeFont(FONT_DEFAULT)}><Icon name="refresh" size={13} />{t('help_font_reset')}</button>
        <span className="spacer" />
        <button type="button" className="btn small-btn help-print" onClick={() => printAll(`MyLauncher — ${t('help_title')}`, CHAPTERS)}><Icon name="print" size={14} />{t('help_print')}</button>
      </div>
      <div className="help-layout">
        <nav className="help-nav">
          <label className="help-search">
            <Icon name="search" size={14} />
            <input type="search" value={query} placeholder={t('help_search')} onChange={(e) => setQuery(e.target.value)} />
          </label>
          {found && <div className="help-found">{t('help_found', { n: list.length })}</div>}
          <ol className="help-chapters">
            {list.map((c) => (
              <li key={c.id} className={c.id === chapter.id ? 'on' : ''}>
                <button type="button" className="help-chapter" data-chapter={c.id} onClick={() => open(c.id)}>
                  <Icon name={c.id === chapter.id ? 'bookOpen' : 'fileText'} size={14} /><span>{c.title}</span>
                  {found && <small>{found.get(c.id)}</small>}
                </button>
                {c.id === chapter.id && c.sections.length > 0 && (
                  <ul className="help-sections">
                    {c.sections.map((sec, i) => <li key={sec}><button type="button" onClick={() => open(c.id, i)}><Icon name="chevronRight" size={11} />{sec}</button></li>)}
                  </ul>
                )}
              </li>
            ))}
          </ol>
        </nav>
        <div className="help-main">
          <article className="help-article selectable" ref={article} onClick={onArticleClick} style={{ fontSize }} />
          <div className="help-pager">
            <button type="button" className="btn" disabled={index <= 0} onClick={() => open(CHAPTERS[index - 1].id)}><Icon name="chevronLeft" size={14} />{index > 0 ? CHAPTERS[index - 1].title : ''}</button>
            <span className="help-page-no">{index + 1} / {CHAPTERS.length}</span>
            <button type="button" className="btn" disabled={index >= CHAPTERS.length - 1} onClick={() => open(CHAPTERS[index + 1].id)}>{index < CHAPTERS.length - 1 ? CHAPTERS[index + 1].title : ''}<Icon name="chevronRight" size={14} /></button>
          </div>
        </div>
      </div>
      <SizeGrip />
    </Dialog>
  );
}

export default HelpWindow;
