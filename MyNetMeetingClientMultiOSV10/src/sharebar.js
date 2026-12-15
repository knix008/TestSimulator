// The bar over the stage while one shares: the part that is shared, oneself over the material, who may
// turn the slides, the video file's controls, and stop. Also the bar of someone who may turn the
// presenter's slides.
import { t } from './i18n.js';
import { icon } from './icons.js';
import { escapeHtml as h } from './ui/dom.js';
import { CORNERS, FACE, SHAPES } from './meet/share.js';

const b = (act, glyph, label, { on = undefined, value = '', cls = '', words = true } = {}) => `<button class="share-button ${on ? 'active' : ''} ${cls}" data-act="${act}" ${value !== '' ? `data-value="${h(value)}"` : ''} ${on === undefined ? '' : `aria-pressed="${Boolean(on)}"`} title="${h(label)}" aria-label="${h(label)}">${icon(glyph)}${words ? `<span>${h(label)}</span>` : ''}</button>`;
export const clockText = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const CORNER_ICONS = { tl: '↖', tr: '↗', bl: '↙', br: '↘' };
const SHAPE_ICONS = { circle: 'ellipseTool', rect: 'rectTool', cutout: 'user' };

export function shareBarHtml(session) {
  const s = session.share;
  if (session.local.screen && s) {
    const film = s.clock;
    return `<div class="share-bar" data-share-bar role="toolbar" aria-label="${h(t('share.bar'))}">
      <span class="share-title">${icon(s.kind === 'file' ? 'film' : 'screenShare')}<b>${h(s.kind === 'file' ? s.name : t('share.now'))}</b></span>
      ${film ? `<span class="film-row">${b('film-toggle', film.playing ? 'pause' : 'play', t(film.playing ? 'share.pause' : 'share.play'), { words: false })}
        <input type="range" data-film-seek min="0" max="${Math.max(1, Math.round(film.length * 10))}" value="${Math.round(film.at * 10)}" aria-label="${h(t('share.seek'))}" title="${h(t('share.seek'))}" />
        <span class="share-clock" data-film-clock>${clockText(film.at)} / ${clockText(film.length)}</span>
        ${b('film-mute', film.volume ? 'speaker' : 'speakerOff', t('share.hear'), { on: film.volume > 0, words: false })}</span>` : ''}
      ${b('share-region', 'shareRegion', t(s.region ? 'share.regionOn' : 'share.region'), { on: Boolean(s.region) })}
      ${b('share-face', 'selfView', t('share.face'), { on: s.face.on })}${b('share-face-menu', 'chevronDown', t('share.faceOptions'), { words: false, cls: 'arrow' })}
      ${b('share-slides', 'presentation', t('slides.let'), { on: session.slideTurners.length > 0 })}
      ${b('share-stop', 'screenShareOff', t('action.stopShare'), { cls: 'danger' })}</div>`;
  }
  const who = session.slidesOf;
  if (!who) return '';
  return `<div class="share-bar" data-slides-bar role="toolbar" aria-label="${h(t('slides.bar'))}">
    <span class="share-title">${icon('presentation')}<b>${h(t('slides.of', { name: session.people.get(who)?.name ?? '' }))}</b></span>
    ${b('slides-turn', 'pagePrev', t('slides.first'), { value: 'first', words: false })}${b('slides-turn', 'chevronLeft', t('slides.prev'), { value: 'prev' })}${b('slides-turn', 'chevronRight', t('slides.next'), { value: 'next' })}${b('slides-turn', 'pageNext', t('slides.last'), { value: 'last', words: false })}
    ${b('slides-end', 'close', t('slides.end'), { words: false, cls: 'danger' })}</div>`;
}

/** The film moved on: its clock and its slider (unless it is being dragged) change, nothing else. */
export function updateClock(bar, session) {
  const film = session.share?.clock;
  if (!bar || !film) return;
  const range = bar.querySelector('[data-film-seek]');
  if (range && !range.matches(':active')) { range.max = String(Math.max(1, Math.round(film.length * 10))); range.value = String(Math.round(film.at * 10)); }
  const text = bar.querySelector('[data-film-clock]');
  if (text) text.textContent = `${clockText(film.at)} / ${clockText(film.length)}`;
}

/** How the presenter is shown over the material. */
export function faceMenu(face, change) {
  return [
    { grid: true, title: t('share.faceShape'), glyph: 'selfView', columns: 3, items: SHAPES.map((id) => ({ label: t(`share.shape.${id}`), glyph: SHAPE_ICONS[id], checked: face.shape === id, run: () => change({ on: true, shape: id }) })) },
    { grid: true, title: t('share.faceCorner'), glyph: 'position', columns: 2, items: CORNERS.map((id) => ({ label: t(`share.corner.${id}`), html: `<span>${CORNER_ICONS[id]}</span>`, checked: face.corner === id, run: () => change({ on: true, corner: id }) })) },
    { grid: true, title: t('share.faceSize'), glyph: 'magnifyIn', columns: 4, items: [15, FACE.def, 32, 45].map((n, i) => ({ label: t(`share.size.${['s', 'm', 'l', 'xl'][i]}`), glyph: `n:${n}`, checked: face.size === n, run: () => change({ on: true, size: n }) })) },
  ];
}
