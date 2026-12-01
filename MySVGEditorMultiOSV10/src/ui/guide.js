// The user's guide: contents on the left (a list of the sections, indented by level, the one being
// read marked), the guide with its pictures on the right, and a bar with the text size (− 100 % +),
// the language as two flags and Print (the print window: printer, page setup, preview).
import { escapeHtml } from './dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { call } from '../editor/rustcore.js';
import { PREVIEW_CSS } from '../domain/previewcss.js';
import { flagOf } from '../flags.js';
import { withGuideImages } from '../help.js';

export const GUIDE_SIZES = [70, 80, 90, 100, 110, 125, 140, 160, 180, 200];

const GUIDE_CSS = `.markdown-body img { display: block; max-width: 100%; height: auto; margin: 10px 0 16px; border: 1px solid rgba(127, 127, 127, 0.35); border-radius: 8px; box-shadow: 0 2px 10px rgba(0, 0, 0, 0.12); }
.markdown-body img[alt$="#small"] { display: inline-block; max-width: 48%; margin-right: 1%; vertical-align: top; }`;

/** The guide as one page of its own (the frame, and the print window). */
export function guideHtml(markdown, { dark = false, size = 100 } = {}) {
  // Markdown → HTML by the Rust core (crates/svgcore/src/markdown.rs): raw HTML in the text is shown
  // as text and script links are dropped, so the guide needs no separate sanitizer.
  const body = withGuideImages(call('markdown', { text: markdown }));
  return `<!doctype html><html><head><meta charset="utf-8"><style>${PREVIEW_CSS} ${GUIDE_CSS} body { font-size: ${size}%; } .markdown-body { font-size: 1em; }</style></head><body class="preview-body style-github${dark ? ' dark' : ''}"><article class="markdown-body">${body}</article></body></html>`;
}

/** hooks: text(language) → markdown, settings(), update(patch), dark(), openLink(href), print(html, title) */
export function showGuide(host, hooks) {
  let headings = [];
  const markCurrent = () => {
    const doc = host.querySelector('.guide-frame')?.contentDocument;
    if (!doc) return;
    const items = [...doc.querySelectorAll('h1, h2, h3')];
    const top = 24;
    let current = 0;
    items.forEach((heading, i) => { if (heading.getBoundingClientRect().top <= top) current = i; });
    for (const item of host.querySelectorAll('[data-guide-heading]')) {
      const on = Number(item.dataset.guideHeading) === current;
      item.classList.toggle('active', on);
      if (on) item.setAttribute('aria-current', 'true'); else item.removeAttribute('aria-current');
    }
  };
  const draw = () => {
    const s = hooks.settings();
    const language = s.guideLanguage === 'en' ? 'en' : 'ko';
    const markdown = hooks.text(language);
    headings = call('markdownOutline', { text: markdown }).filter((h) => h.level <= 3);
    const flag = (lang) => `<button type="button" class="guide-flag ${language === lang ? 'active' : ''}" data-guide-lang="${lang}" aria-pressed="${language === lang}" title="${escapeHtml(t(lang === 'ko' ? 'guide.flagKo' : 'guide.flagEn'))}" aria-label="${escapeHtml(t(lang === 'ko' ? 'guide.flagKo' : 'guide.flagEn'))}">${flagOf(lang)}</button>`;
    host.innerHTML = `<div class="viewer-bar guide-bar">
        ${icon('userGuide')}<b class="viewer-title">${escapeHtml(t('action.userGuide'))}</b><span class="grow"></span>
        <span class="guide-label">${icon('font')}<span>${escapeHtml(t('guide.textSize'))}</span></span>
        <span class="stepper"><button class="stepper-button" data-guide="smaller" title="${escapeHtml(t('guide.smaller'))}" aria-label="${escapeHtml(t('guide.smaller'))}">${icon('minus')}</button><span class="stepper-value guide-size">${s.guideSize}%</span><button class="stepper-button" data-guide="larger" title="${escapeHtml(t('guide.larger'))}" aria-label="${escapeHtml(t('guide.larger'))}">${icon('plus')}</button></span>
        <button class="small-button" data-guide="reset" title="${escapeHtml(t('guide.reset'))}">${icon('zoomReset')}<span>100%</span></button>
        <span class="tool-sep"></span>
        <span class="guide-label">${icon('globe')}<span>${escapeHtml(t('guide.language'))}</span></span>
        <span class="guide-flags" role="group" aria-label="${escapeHtml(t('guide.language'))}">${flag('ko')}${flag('en')}</span>
        <span class="tool-sep"></span>
        <button class="small-button guide-print" data-guide="print" title="${escapeHtml(t('guide.printTip'))}">${icon('print')}<span>${escapeHtml(t('guide.print'))}</span></button>
      </div>
      <div class="guide-body">
        <nav class="guide-toc" aria-label="${escapeHtml(t('guide.contents'))}"><h3>${icon('outline')}<span>${escapeHtml(t('guide.contents'))}</span></h3>
          <ol class="guide-toc-list">${headings.map((h, i) => `<li class="toc-level-${h.level}"><button type="button" class="guide-toc-item level-${h.level}" data-guide-heading="${i}" title="${escapeHtml(h.text)}">${h.level === 1 ? icon('userGuide') : ''}<span>${escapeHtml(h.text)}</span></button></li>`).join('')}</ol>
        </nav>
        <iframe class="guide-frame" title="${escapeHtml(t('action.userGuide'))}" sandbox="allow-same-origin"></iframe>
      </div>`;
    const frame = host.querySelector('.guide-frame');
    // The frame first loads its empty initial page: only the guide itself (about:srcdoc) is wired.
    const onLoad = () => {
      const doc = frame.contentDocument;
      if (!doc?.body || doc.URL !== 'about:srcdoc') return;
      frame.removeEventListener('load', onLoad);
      doc.body.style.fontSize = `${hooks.settings().guideSize}%`;
      doc.addEventListener('click', (event) => {
        const link = event.target.closest('a[href]');
        if (!link) return;
        event.preventDefault();
        const href = link.getAttribute('href');
        if (href.startsWith('#')) doc.getElementById(decodeURIComponent(href.slice(1)))?.scrollIntoView();
        else hooks.openLink(href);
      });
      doc.addEventListener('scroll', markCurrent, { passive: true });
      markCurrent();
    };
    frame.addEventListener('load', onLoad);
    frame.srcdoc = guideHtml(markdown, { dark: hooks.dark(), size: s.guideSize });
  };
  host.onclick = (event) => {
    const s = hooks.settings();
    const action = event.target.closest('[data-guide]')?.dataset.guide;
    const lang = event.target.closest('[data-guide-lang]')?.dataset.guideLang;
    const heading = event.target.closest('[data-guide-heading]')?.dataset.guideHeading;
    if (action === 'print') {
      const language = s.guideLanguage === 'en' ? 'en' : 'ko';
      hooks.print?.(guideHtml(hooks.text(language)), `${t('action.userGuide')}${language === 'en' ? ' (English)' : ' (한국어)'}`);
    } else if (action) {
      const i = GUIDE_SIZES.indexOf(s.guideSize);
      const size = action === 'reset' ? 100 : GUIDE_SIZES[Math.max(0, Math.min(GUIDE_SIZES.length - 1, (i < 0 ? 3 : i) + (action === 'larger' ? 1 : -1)))];
      hooks.update({ guideSize: size });
      const body = host.querySelector('.guide-frame')?.contentDocument?.body;
      if (body) body.style.fontSize = `${size}%`;
      host.querySelector('.guide-size').textContent = `${size}%`;
    } else if (lang) {
      if (lang === (s.guideLanguage === 'en' ? 'en' : 'ko')) return;
      hooks.update({ guideLanguage: lang });
      draw();
    } else if (heading !== undefined) {
      host.querySelector('.guide-frame')?.contentDocument?.querySelectorAll('h1, h2, h3')[Number(heading)]?.scrollIntoView({ block: 'start' });
    }
  };
  draw();
  return { redraw: draw };
}
