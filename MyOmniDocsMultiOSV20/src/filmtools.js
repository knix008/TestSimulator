// Films in a document: the picture on the page stands for one (obj.video: the file itself, or its address
// on the web). Playing it (a window of its own, or the web page in the browser), saving its file, and
// putting one in. wordobjects.js joins it with the other object tools.
import { openDialog } from './ui/dialog.js';
import { t } from './i18n.js';
import * as native from './platform/native.js';
import { escapeHtml } from './ui/dom.js';
import { moreOf, setMore } from './editor/picturelook.js';
import { bytesOfUrl } from './objecttools.js';

const KINDS = { mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', ogv: 'video/ogg', mov: 'video/quicktime', avi: 'video/x-msvideo', wmv: 'video/x-ms-wmv', mpg: 'video/mpeg', mpeg: 'video/mpeg', mkv: 'video/x-matroska', asf: 'video/x-ms-asf' };
const extOf = (name) => /\.([a-z0-9]{2,5})$/i.exec(name ?? '')?.[1].toLowerCase() ?? '';

export function filmTools(ctx) {
  const { C } = ctx;
  const object = () => { const el = ctx.selectedObject(); return ctx.onDoc() && el?.isConnected ? el : null; };
  const film = () => { const el = object(); return el ? moreOf(el).video ?? null : null; };
  const held = () => Boolean(film()?.src.startsWith('data:'));

  /** The film's name and bytes. */
  async function fileOf(v) {
    const ext = extOf(v.name) || Object.keys(KINDS).find((k) => v.src.startsWith(`data:${KINDS[k]}`)) || 'mp4';
    const name = (v.name || `${t('film.film')}.${ext}`).replace(/[\\/:*?"<>|\r\n]+/g, ' ').trim();
    return { name, ext, bytes: await bytesOfUrl(v.src) };
  }

  /** Object → Play the film: in a window here; one on the web in the browser. */
  async function playFilm() {
    const v = film();
    if (!v) { ctx.notify('info', t('film.none')); return false; }
    if (!held()) {
      if (/^https?:\/\//i.test(v.src)) { await native.openExternal(v.src); return true; }
      ctx.notify('warning', t('film.away', { name: v.src || v.name || '' }));
      return false;
    }
    const file = await fileOf(v);
    const url = URL.createObjectURL(new Blob([file.bytes], { type: KINDS[file.ext] ?? '' }));
    try {
      const answer = await openDialog({
        id: 'film', title: file.name, icon: 'filmPlay', width: 760, className: 'film-window',
        body: `<div class="film-stage"><video controls autoplay playsinline src="${url}" aria-label="${escapeHtml(file.name)}"></video><p class="film-cannot" hidden>${escapeHtml(t('film.cannot'))}</p></div>`,
        buttons: [{ id: 'save', label: t('film.saveButton'), icon: 'filmSave' }, { id: 'cancel', label: t('action.close'), icon: 'winClose', primary: true }],
        onMount: (box) => {
          const video = (box.querySelector ? box : document).querySelector('.film-stage video');
          // (A kind of film this browser cannot play: said, with the file to save.)
          video?.addEventListener('error', () => { video.hidden = true; video.parentElement.querySelector('.film-cannot').hidden = false; });
        },
      });
      if (answer === 'save' || answer?.id === 'save') await saveFilm();
    } finally { URL.revokeObjectURL(url); }
    return true;
  }

  /** Object → Save the film's file…. values { only } → { name, bytes } */
  async function saveFilm(values = null) {
    const v = film();
    if (!held()) { ctx.notify('info', t(v ? 'film.noFile' : 'film.none')); return false; }
    const file = await fileOf(v);
    if (values?.only) return file;
    return native.saveBytes(file.bytes, file.name, file.ext.toUpperCase(), file.ext);
  }

  /** A picture that stands for a film: its first moment, or a dark sheet with its name when it cannot be shown. */
  async function posterOf(url, name) {
    const canvas = document.createElement('canvas');
    const g = canvas.getContext('2d');
    const video = document.createElement('video');
    video.muted = true;
    video.preload = 'auto';
    video.src = url;
    const shown = await new Promise((resolve) => {
      const late = setTimeout(() => resolve(false), 4000);
      const end = (ok) => { clearTimeout(late); resolve(ok); };
      video.onerror = () => end(false);
      video.onloadeddata = () => { video.currentTime = Math.min(0.5, (video.duration || 1) / 4); };
      video.onseeked = () => end(video.videoWidth > 0);
    });
    const [w, h] = shown ? [video.videoWidth, video.videoHeight] : [640, 360];
    const k = Math.min(1, 1280 / w);
    [canvas.width, canvas.height] = [Math.round(w * k), Math.round(h * k)];
    if (shown) g.drawImage(video, 0, 0, canvas.width, canvas.height);
    else { g.fillStyle = '#20262e'; g.fillRect(0, 0, canvas.width, canvas.height); g.fillStyle = '#ffffff'; g.font = '22px sans-serif'; g.textAlign = 'center'; g.fillText(name, canvas.width / 2, canvas.height - 40, canvas.width - 40); }
    // The sign of something to play.
    const [x, y, r] = [canvas.width / 2, canvas.height / 2, Math.min(canvas.width, canvas.height) / 8];
    g.fillStyle = 'rgba(0,0,0,0.55)'; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#ffffff'; g.beginPath(); g.moveTo(x - r * 0.35, y - r * 0.5); g.lineTo(x + r * 0.55, y); g.lineTo(x - r * 0.35, y + r * 0.5); g.fill();
    video.removeAttribute('src');
    video.load();
    return canvas.toDataURL(shown ? 'image/jpeg' : 'image/png', 0.88);
  }

  /** Insert → Film…: a film's file in the document, behind a picture of it. values { name, data } (base64) */
  async function insertFilm(values = null) {
    if (!values) {
      ctx.rememberRange?.();
      const [file] = await native.chooseFiles([{ name: t('film.films'), extensions: Object.keys(KINDS) }], { multiple: false });
      if (!file) return false;
      values = { name: native.baseName(file.path), data: await native.readBase64(file) };
    }
    const type = KINDS[extOf(values.name)] ?? 'video/mp4';
    const url = URL.createObjectURL(new Blob([native.fromBase64(values.data)], { type }));
    let poster;
    try { poster = await posterOf(url, values.name); } finally { URL.revokeObjectURL(url); }
    const was = new Set(ctx.view().el.querySelectorAll('img'));
    if (!await ctx.insertPictureUrl(poster, values.name)) return false;
    const img = [...ctx.view().el.querySelectorAll('img')].find((i) => !was.has(i));
    if (!img) return false;
    setMore(img, { video: { src: `data:${type};base64,${values.data}`, name: values.name } });
    ctx.commit('film');
    return true;
  }

  const any = { enabled: () => Boolean(film()) };
  const commands = {
    insertFilm: C('cmd.insertFilm', 'filmInsert', () => insertFilm(), { enabled: ctx.onDoc }),
    playFilm: C('cmd.playFilm', 'filmPlay', () => playFilm(), any),
    saveFilm: C('cmd.saveFilm', 'filmSave', () => saveFilm(), { enabled: held }),
  };
  function contextItems(target) {
    if (!film() || !target.closest?.('img, .shape')) return [];
    return ['playFilm', 'saveFilm'].filter((id) => commands[id].enabled()).map((id) => ({ label: t(`cmd.${id}`), icon: commands[id].icon, run: () => Promise.resolve(commands[id].run()).catch(ctx.showError) }));
  }
  function doubleClick(target) {
    const el = target.closest?.(':is(.doc-body, .doc-notes) img');
    if (!el || object() !== el || !film()) return false;
    playFilm().catch(ctx.showError);
    return true;
  }
  return { commands, menus: { film: ['playFilm', 'saveFilm'], insert: ['insertFilm'] }, contextItems, doubleClick, api: { playFilm, saveFilm, insertFilm } };
}
