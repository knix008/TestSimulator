// A picture of the program's own page or of one editor: its elements drawn again inside a picture, with what its canvases show. Nothing outside is looked at.
import { saveBlobFile } from '../platform/native.js';
import { showError } from './dialogs.js';
import { t } from './i18n.js';

const asData = (blob) => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = () => reject(r.error); r.readAsDataURL(blob); });

/** A canvas with what the element shows now. */
export async function pictureOf(el) {
  const doc = el.ownerDocument;
  const box = el.getBoundingClientRect();
  const scale = doc.defaultView.devicePixelRatio || 1;
  const copy = el.cloneNode(true);
  const [from, to] = [[el, ...el.querySelectorAll('*')], [copy, ...copy.querySelectorAll('*')]];
  for (let i = 0; i < from.length; i++) {
    const [a, b] = [from[i], to[i]];
    if (a.tagName === 'CANVAS') {
      const img = doc.createElement('img');
      try { img.src = a.toDataURL('image/png'); } catch { /* a picture from outside: left empty */ }
      img.className = a.className;
      img.style.cssText = a.style.cssText;
      const r = a.getBoundingClientRect();
      img.style.width = `${r.width}px`; img.style.height = `${r.height}px`;
      b.replaceWith(img);
    } else if (a.tagName === 'IMG') {
      try { b.setAttribute('src', await asData(await (await fetch(a.src)).blob())); } catch { b.removeAttribute('src'); }
    } else if (a.tagName === 'TEXTAREA') b.textContent = a.value;
    else if (a.tagName === 'INPUT') { b.setAttribute('value', a.value); if (a.checked) b.setAttribute('checked', ''); } else if (a.tagName === 'SELECT') [...b.options].forEach((o, k) => { if (k === a.selectedIndex) o.setAttribute('selected', ''); else o.removeAttribute('selected'); });
    if ((a.scrollTop || a.scrollLeft) && a.children.length) for (const c of b.children) c.style.translate = `${-a.scrollLeft}px ${-a.scrollTop}px`;
  }
  const css = [...doc.styleSheets].map((sheet) => { try { return [...sheet.cssRules].map((r) => r.cssText).join('\n'); } catch { return ''; } }).join('\n');
  const shell = doc.createElement('div');
  const app = el.closest('.app');
  if (app && app !== el) { shell.className = app.className; shell.style.cssText = app.style.cssText; for (const [k, v] of Object.entries(app.dataset)) shell.dataset[k] = v; }
  Object.assign(shell.style, { position: 'relative', display: 'flex', width: `${box.width}px`, height: `${box.height}px`, minWidth: '0', overflow: 'hidden', colorScheme: doc.defaultView.getComputedStyle(doc.documentElement).colorScheme });
  Object.assign(copy.style, { width: `${box.width}px`, height: `${box.height}px`, flex: 'none' });
  const style = doc.createElement('style');
  style.textContent = css;
  shell.append(style, copy);
  const markup = new XMLSerializer().serializeToString(shell);
  const [w, h] = [Math.max(1, Math.round(box.width)), Math.max(1, Math.round(box.height))];
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><foreignObject width="100%" height="100%">${markup}</foreignObject></svg>`)}`;
  await img.decode();
  const out = document.createElement('canvas');
  out.width = Math.round(w * scale); out.height = Math.round(h * scale);
  const g = out.getContext('2d');
  g.scale(scale, scale);
  g.drawImage(img, 0, 0);
  return out;
}
export async function savePicture(app, el, name) {
  try {
    // The menu the order came from is gone by the next frame.
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const canvas = await pictureOf(el);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    const target = await saveBlobFile(name, blob, [{ name: 'PNG', extensions: ['png'] }]);
    if (target) app.status(t(`Saved ${target}`, `저장 완료: ${target}`));
  } catch (error) { showError(t('The picture could not be made', '그림을 만들 수 없습니다'), error?.message ?? error); }
}
