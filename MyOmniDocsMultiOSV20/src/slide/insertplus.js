// What the Insert menu adds beside shapes and pictures: dates that stay up to date, links with a tip, a sound
// and pointing, zooms to a section, files put on the slide, video from the web, recordings of the microphone
// and the screen — and the panel of a clip: loudness, coming up and going down, playing on, bookmarks.
import { slideTitle, dateText, DATE_FIELDS } from './render.js';
import { soundNames, soundUrl } from './sounds.js';
import { SlideRecorder } from './showsetup.js';
import { section, row, num, text, select, toggle, actions } from '../office/panel.js';
import { typeOfName } from '../office/common.js';
import { showMenu } from '../ui/menu.js';
import { formDialog, openDialog } from '../ui/dialog.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';

const given = (arg) => (arg && typeof arg === 'object' && !(arg instanceof Element) && arg.values ? arg.values : null);
const MIME = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', txt: 'text/plain', csv: 'text/csv', zip: 'application/zip' };
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** The choices of a sound for a list: none, the one kept, the built-in ones, a file of one's own. */
const soundChoices = (kept) => [['', t('slide.sound.none')], ...(kept ? [['kept', soundNames().includes(kept.name) ? t(`slide.sound.${kept.name}`) : kept.name || t('slide.sound.own')]] : []), ...soundNames().map((n) => [`b:${n}`, t(`slide.sound.${n}`)]), ['file', t('slide.sound.file')]];

const nameOf = (el) => el.file || el.name || 'object';
/** Whether a file on a slide is of a kind this program opens. */
export const opensHere = (el) => /\.(docx?|hwpx?|odt|rtf|md|txt|html?|xlsx?|xlsm|csv|tsv|ods|pptx?|odp|pdf)$/i.test(nameOf(el)) && Boolean(typeOfName(nameOf(el)));
/** Opens a file of a slide in a tab, or writes it out (asked for, or no kind this program opens). */
export async function objectFile(app, el, save = false) {
  const name = nameOf(el); const data = String(el.src ?? '').slice(String(el.src ?? '').indexOf(',') + 1);
  if (!save && opensHere(el)) { await app.openBytes(name, data); return; }
  const ext = name.split('.').pop();
  await app.saveBytesAs(name, data, [{ name: ext.toUpperCase(), extensions: [ext] }]);
}

export function insertPart(app, { ed, has, hasSel, C, insertField }) {
  const sel = () => ed()?.selected[0];
  const many = () => has() && ed().pres.slides.length > 1 && !ed().masterMode;

  async function soundOf(value, kept) {
    if (!value) return undefined;
    if (value === 'kept') return kept;
    if (typeof value === 'object') return value;
    if (value.startsWith('b:')) return { name: value.slice(2), src: soundUrl(value.slice(2)) };
    const file = await app.chooseFile(['wav', 'mp3', 'ogg', 'm4a']);
    if (!file?.data) return kept;
    const mime = { mp3: 'audio/mpeg', ogg: 'audio/ogg', m4a: 'audio/mp4' }[file.name.split('.').pop().toLowerCase()] ?? 'audio/wav';
    return { name: file.name, src: `data:${mime};base64,${file.data}` };
  }

  // ───────────────────────── date and time

  async function dateTime(arg) {
    const v = given(arg) ?? await formDialog({ title: t('slide.dateTime'), icon: 'slDateTime', fields: [
      { id: 'format', label: t('slide.dateFormat'), icon: 'calendar', type: 'select', value: 'datetime1', options: DATE_FIELDS.map((f) => [f, dateText(f)]) },
      { id: 'update', label: t('slide.dateUpdate'), icon: 'refresh', type: 'checkbox', value: true },
    ] });
    if (!v) return;
    insertField('date', { field: v.update === false ? null : v.format, text: dateText(v.format) });
  }

  // ───────────────────────── links

  /** Where a click can lead: [value, label]; the address field is for everything else. */
  function places(e) {
    const slides = e.pres.slides.map((s, i) => [`#slide=${s.id}`, `${i + 1}. ${slideTitle(s) || t('slide.untitled')}`]);
    const shows = (e.pres.customShows ?? []).map((s) => [`#show=${s.name}`, `${t('slide.customShows')}: ${s.name}`]);
    return [['', t('slide.linkWeb')], ...['next', 'prev', 'first', 'last', 'back', 'end'].map((a) => [`#${a}`, t(`slide.action.${a}`)]), ...slides, ...shows];
  }
  async function link(arg) {
    const e = ed();
    const el = e.selected[0];
    const list = places(e);
    const now = el?.link ?? ''; const over = el?.hover ?? '';
    const inside = list.some(([v]) => v && v === now);
    const mail = /^mailto:([^?]*)(?:\?subject=(.*))?$/i.exec(now);
    const v = given(arg) ?? await formDialog({ title: t('slide.link'), icon: 'link', fields: [
      { id: 'place', label: t('slide.linkPlace'), icon: 'pagesPanel', type: 'select', value: inside ? now : '', options: list },
      { id: 'url', label: t('slide.linkAddress'), icon: 'link', value: inside || mail ? '' : now, placeholder: 'https://', autofocus: true },
      { id: 'mail', label: t('slide.linkMail'), icon: 'slIcMail', value: mail?.[1] ?? '', placeholder: 'name@example.com' },
      { id: 'subject', label: t('slide.linkSubject'), icon: 'textTool', value: mail?.[2] ? decodeURIComponent(mail[2]) : '' },
      ...(e.editing || !el ? [] : [
        { id: 'tip', label: t('slide.linkTip'), icon: 'info', value: el.linkTip ?? '' },
        { id: 'hover', label: t('slide.linkHover'), icon: 'slPointAt', type: 'select', value: list.some(([x]) => x === over) ? over : '', options: [['', t('slide.hoverNone')], ...list.slice(1)] },
        { id: 'sound', label: t('slide.clickSound'), icon: 'slAudio', type: 'select', value: el.clickSound ? 'kept' : '', options: soundChoices(el.clickSound) },
      ]),
    ] });
    if (!v) return;
    const url = (v.mail ? `mailto:${v.mail.trim()}${v.subject ? `?subject=${encodeURIComponent(v.subject)}` : ''}` : v.place || v.url || '').trim();
    if (e.editing) {
      e.editing.box.focus();
      document.execCommand(url ? 'createLink' : 'unlink', false, url);
      e.editing.box.querySelectorAll('a[href]').forEach((a) => { a.dataset.link = a.getAttribute('href'); a.classList.add('sp-link'); });
      return;
    }
    const sound = 'sound' in v ? await soundOf(v.sound, el?.clickSound) : el?.clickSound;
    e.updateSelected('link', (x) => {
      x.link = url || undefined;
      if ('tip' in v) x.linkTip = v.tip || undefined;
      if ('hover' in v) x.hover = v.hover || undefined;
      x.clickSound = sound;
      for (const p of x.text?.paragraphs ?? []) for (const r of p.runs) { if (url) r.link = url; else delete r.link; }
    });
    app.renderPanels('right');
  }

  // ───────────────────────── zoom to a section

  const sectionsOf = (e) => (e.pres.sections ?? []).map((s, i, all) => ({ name: s.name, first: e.pres.slides[s.start], last: e.pres.slides[(all[i + 1]?.start ?? e.pres.slides.length) - 1] })).filter((s) => s.first && s.last);
  function sectionZoom(arg) {
    const e = ed();
    const add = (s) => { const w = 240; return e.insert({ type: 'zoom', name: s.name, zoom: s.first.id, zoomEnd: s.last.id, zoomBack: true, w, h: (w * e.pres.height) / e.pres.width, line: { color: e.pres.theme?.colors?.accent2 ?? '#ed7d31', width: 1.5 } }, { label: 'zoom' }); };
    const v = given(arg);
    const list = sectionsOf(e);
    if (v) { const s = list[v.section]; return s ? add(s) : null; }
    showMenu(list.map((s) => ({ label: s.name, icon: 'slSectionZoom', run: () => add(s) })), app.anchor('sl.sectionZoom'));
    return null;
  }

  // ───────────────────────── files and video from the web

  async function object(arg) {
    const file = given(arg) ?? await app.chooseFile(['*']);
    if (!file?.data) return null;
    const ext = file.name.split('.').pop().toLowerCase();
    return ed().insert({ type: 'object', w: 120, h: 110, name: file.name, file: file.name, src: `data:${MIME[ext] ?? 'application/octet-stream'};base64,${file.data}` }, { label: 'object' });
  }
  const isObject = () => hasSel() && sel()?.type === 'object';
  const openObject = (save = false) => objectFile(app, sel(), save);
  async function onlineVideo(arg) {
    const v = given(arg) ?? await formDialog({ title: t('slide.onlineVideo'), icon: 'slOnlineVideo', note: t('slide.onlineVideo.note'), fields: [{ id: 'url', label: t('slide.linkAddress'), icon: 'link', value: '', placeholder: 'https://', autofocus: true }] });
    const url = v?.url?.trim();
    if (!url) return null;
    if (!/^https?:\/\/[^\s/]+/i.test(url)) { app.notify('warning', t('slide.onlineVideo.bad')); return null; }
    let host = ''; try { host = new URL(url).hostname.replace(/^www\./, ''); } catch { /* shown without it */ }
    return ed().insert({ type: 'media', w: 480, h: 270, name: host, src: url, media: { kind: 'online', mime: 'text/html' } }, { label: 'video' });
  }

  // ───────────────────────── recordings

  /** Records what `open()` gives as a stream until Stop; { values: { seconds }, stream } records without asking. */
  async function record({ video, title, glyph, note, open }, arg) {
    const opts = arg && typeof arg === 'object' && !(arg instanceof Element) ? arg : {};
    let stream = opts.stream ?? null; let recorder = null; let clip = null; let ticker = 0;
    const begin = async () => { stream ??= await open(); recorder = new SlideRecorder(stream, video); recorder.slide(0); };
    const finish = async () => { clearInterval(ticker); recorder.end(); [clip] = await recorder.results(); };
    if (given(arg)) { await begin(); await new Promise((r) => { setTimeout(r, (given(arg).seconds ?? 1) * 1000); }); await finish(); } else {
      const done = await openDialog({
        title: t(title), icon: glyph, width: 420,
        body: `<p class="dialog-note">${escapeHtml(t(note))}</p><div class="record-box"><button type="button" class="record-dot" data-rec aria-label="${escapeHtml(t('slide.rec.start'))}" title="${escapeHtml(t('slide.rec.start'))}">${icon(glyph)}</button><output data-time>0:00</output></div>`,
        buttons: [{ id: 'cancel', label: t('action.cancel'), icon: 'close' }, { id: 'ok', label: t('slide.insertIt'), icon: 'check', primary: true }],
        onMount: (box) => {
          const button = box.querySelector('[data-rec]'); const out = box.querySelector('[data-time]');
          const ok = box.querySelector('[data-dialog-button="ok"]'); if (ok) ok.disabled = true;
          let secs = 0; let busy = false;
          button.addEventListener('click', async () => {
            if (busy) return;
            busy = true;
            try {
              if (recorder) { await finish(); recorder = null; stream = null; button.classList.remove('on'); if (ok) ok.disabled = !clip; } else {
                await begin(); clip = null; secs = 0; out.textContent = '0:00'; button.classList.add('on'); if (ok) ok.disabled = true;
                ticker = setInterval(() => { secs += 1; out.textContent = clock(secs); }, 1000);
                // The browser's own "stop sharing" ends the recording too.
                stream.getVideoTracks()[0]?.addEventListener('ended', () => { if (recorder) button.click(); });
              }
              const label = t(recorder ? 'slide.rec.stop' : 'slide.rec.start'); button.title = label; button.setAttribute('aria-label', label);
            } catch (error) { if (error?.name !== 'NotAllowedError') app.notify('error', t('slide.rec.failed')); else app.notify('warning', t('slide.rec.denied')); stream = null; recorder = null; }
            busy = false;
          });
        },
      });
      clearInterval(ticker);
      if (recorder) recorder.end();
      if (done !== 'ok') return null;
    }
    if (!clip) return null;
    const e = ed();
    return e.insert({ type: 'media', ...(video ? { w: 480, h: 270 } : { w: 64, h: 64 }), name: t(title), src: clip.src, media: { kind: video ? 'video' : 'audio', mime: clip.mime, duration: clip.seconds || undefined } }, { label: video ? 'video' : 'audio' });
  }
  const recordSound = (arg) => record({ video: false, title: 'slide.recordSound', glyph: 'slRecordSound', note: 'slide.recordSound.note', open: () => navigator.mediaDevices.getUserMedia({ audio: true }) }, arg);
  const recordScreen = (arg) => record({ video: true, title: 'slide.recordScreen', glyph: 'slRecordScreen', note: 'slide.recordScreen.note', open: () => navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: true }) }, arg);

  const commands = {
    'sl.dateTime': C('slide.dateTime', 'slDateTime', (arg) => dateTime(arg)),
    'sl.link': C('slide.link', 'link', (arg) => link(arg), { key: 'Ctrl+K' }),
    'sl.sectionZoom': C('slide.sectionZoom', 'slSectionZoom', (arg) => sectionZoom(arg), { enabled: () => many() && sectionsOf(ed()).length > 0 }),
    'sl.object': C('slide.object', 'slObject', (arg) => object(arg)),
    'sl.openObject': C('slide.openObject', 'slObjectOpen', () => openObject(), { enabled: isObject }),
    'sl.saveObject': C('slide.saveObject', 'slObjectSave', () => openObject(true), { enabled: isObject }),
    'sl.onlineVideo': C('slide.onlineVideo', 'slOnlineVideo', (arg) => onlineVideo(arg)),
    'sl.recordSound': C('slide.recordSound', 'slRecordSound', (arg) => recordSound(arg)),
    'sl.recordScreen': C('slide.recordScreen', 'slRecordScreen', (arg) => recordScreen(arg)),
  };

  // ───────────────────────── panels

  const ACROSS = [0, 1, 2, 3, 5, 10, 999];
  function panel(el) {
    if (el.type === 'object') return section('slObject', t('slide.object'), [row('file', t('slide.objectFile'), text('objFile', el.file ?? '')), actions([['sl.openObject', 'slObjectOpen', t('slide.openObject')], ['sl.saveObject', 'slObjectSave', t('slide.saveObject')]])].join(''));
    if (el.type === 'zoom') return section('slSectionZoom', t('slide.zoomWay'), row('undo', t('slide.zoomBack'), toggle('zoomBack', Boolean(el.zoomBack))));
    if (el.type !== 'media') return '';
    const m = el.media ?? {};
    if (m.kind === 'online') return section('slOnlineVideo', t('slide.onlineVideo'), [row('link', t('slide.linkAddress'), text('mediaUrl', el.src ?? '')), actions([['mediaWeb', 'hyperlink', t('slide.openLink')]])].join(''));
    const video = m.kind !== 'audio';
    return section('slVolume', t('slide.playback'), [
      row('slVolume', t('slide.volume'), num('media:volume', Math.round((m.volume ?? 1) * 100), 0, 100, 5, '%')),
      row('slFadeIn', t('slide.fadeIn'), num('media:fadeIn', m.fadeIn ?? 0, 0, 60, 0.25, 's')),
      row('slFadeOut', t('slide.fadeOut'), num('media:fadeOut', m.fadeOut ?? 0, 0, 60, 0.25, 's')),
      row('pagesPanel', t('slide.across'), select('media:across', String(m.across ?? 0), [...new Set([...ACROSS, m.across ?? 0])].map((n) => [String(n), n === 0 ? t('slide.across.none') : n === 999 ? t('slide.across.all') : t('slide.across.n', { n })]))),
      row('slHide', t('slide.hideStill'), toggle('media:hide', Boolean(m.hide))),
      row('undo', t('slide.rewind'), toggle('media:rewind', Boolean(m.rewind))),
      video ? row('fullscreen', t('slide.wholeScreen'), toggle('media:fullScreen', Boolean(m.fullScreen))) : '',
    ].join(''))
      + section('slBookmark', t('slide.bookmarks'), [
        ...(m.bookmarks ?? []).map((b, i) => `<div class="insp-row bookmark-row">${text(`mark:${i}:name`, b.name)}${num(`mark:${i}:time`, b.time, 0, 36000, 0.1, 's')}<button type="button" class="icon-button" data-act="markDrop:${i}" title="${escapeHtml(t('action.delete'))}" aria-label="${escapeHtml(t('action.delete'))}">${icon('trash')}</button></div>`),
        actions([['markAdd', 'slBookmark', t('slide.bookmarkAdd')]]),
        `<p class="insp-note">${escapeHtml(t('slide.bookmarks.note'))}</p>`,
      ].join(''));
  }
  function onField(key, value, input) {
    const e = ed();
    const checked = Boolean(input?.checked); const n = Number(value);
    if (key === 'zoomBack') { e.updateSelected('zoom', (x) => { x.zoomBack = checked || undefined; }); return true; }
    if (key === 'objFile') { e.updateSelected('object', (x) => { x.file = value; }); return true; }
    if (key === 'mediaUrl') { e.updateSelected('media', (x) => { x.src = value.trim(); }); return true; }
    const [kind, what, part] = key.split(':');
    if (kind === 'media' && what) {
      e.updateSelected('media', (x) => {
        if (!x.media) return;
        if (what === 'volume') x.media.volume = Math.max(0, Math.min(1, n / 100));
        else if (what === 'across') x.media.across = n || undefined;
        else if (what === 'fadeIn' || what === 'fadeOut') x.media[what] = n > 0 ? n : undefined;
        else x.media[what] = checked || undefined;
      });
      return true;
    }
    if (kind === 'mark') { e.updateSelected('media', (x) => { const b = x.media?.bookmarks?.[Number(what)]; if (b) b[part] = part === 'time' ? Math.max(0, n || 0) : value; }); return true; }
    return false;
  }
  function onAct(kind, arg) {
    const e = ed(); const el = e.selected[0];
    if (kind === 'markAdd') { e.updateSelected('media', (x) => { const list = x.media.bookmarks ?? []; x.media.bookmarks = [...list, { name: `${t('slide.bookmark')} ${list.length + 1}`, time: list.length ? list.at(-1).time + 1 : 1 }]; }); app.renderPanels('right'); return true; }
    if (kind === 'markDrop') { e.updateSelected('media', (x) => { x.media.bookmarks.splice(Number(arg), 1); }); app.renderPanels('right'); return true; }
    if (kind === 'mediaWeb') { app.openLink(el.src); return true; }
    return false;
  }
  return { commands, panel, onField, onAct };
}
