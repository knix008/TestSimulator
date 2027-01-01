// A document's pages (editor/printpages.js: every page cut out on its own) put to other uses: two on
// a sheet in the order a folded booklet needs, and each as a picture.

const PX = 96 / 25.4;

/** The pages of a booklet, two to a side in the order they are printed: [left, right] each (0: empty). */
export function bookletOrder(count) {
  const total = Math.ceil(count / 4) * 4;
  const at = (n) => (n <= count ? n : 0);
  const out = [];
  for (let k = 0; k < total / 2; k += 1) out.push(k % 2 ? [at(k + 1), at(total - k)] : [at(total - k), at(k + 1)]);
  return out;
}

const read = (content) => new DOMParser().parseFromString(content.html, 'text/html');

/** What printedPages gave, as a booklet: sheets of the same paper lying on their side. */
export function bookletOf(content) {
  const doc = read(content);
  const pages = [...doc.querySelectorAll('.pd-page')];
  const [w, h] = [Math.max(content.page.width, content.page.height), Math.min(content.page.width, content.page.height)];
  const root = doc.createElement('div');
  for (const pair of bookletOrder(pages.length)) {
    const sheet = doc.createElement('div');
    sheet.className = 'bk-sheet';
    for (const n of pair) {
      const half = doc.createElement('div');
      half.className = 'bk-half';
      const page = n ? pages[n - 1] : null;
      if (page) {
        // (Its own size in px stands in its style.)
        const [pw, ph] = [parseFloat(page.style.width) || content.page.width * PX, parseFloat(page.style.height) || content.page.height * PX];
        const k = Math.min((w / 2) * PX / pw, h * PX / ph);
        const hold = doc.createElement('div');
        hold.className = 'bk-page';
        hold.style.cssText = `width:${pw}px;height:${ph}px;transform:translate(${((w / 2) * PX - pw * k) / 2}px,${(h * PX - ph * k) / 2}px) scale(${k})`;
        hold.append(page);
        half.append(hold);
      }
      sheet.append(half);
    }
    root.append(sheet);
  }
  doc.body.replaceChildren(root);
  const style = doc.createElement('style');
  // (The pages' own paper sizes and breaks do not count on these sheets.)
  style.textContent = `.bk-sheet { display: flex; width: ${w}mm; height: ${h - 0.1}mm; overflow: hidden; break-after: page; break-inside: avoid; }
.bk-sheet:last-child { break-after: auto; }
.bk-half { position: relative; width: 50%; height: 100%; overflow: hidden; }
.bk-page { position: absolute; left: 0; top: 0; transform-origin: 0 0; }
.bk-page .pd-page { page: auto !important; break-after: auto !important; }`;
  doc.head.append(style);
  return { ...content, pages: root.children.length, page: { width: w, height: h, margins: [0, 0, 0, 0] }, html: `<!DOCTYPE html>${doc.documentElement.outerHTML}` };
}

/** Each page of printedPages as a PNG (base64), `dpi` fine; `each(data, i)` gets them as they are made (false: no more). */
export async function pagePictures(content, dpi = 150, each = null) {
  const maker = pageMaker(content);
  const out = [];
  for (let i = 0; i < maker.count; i += 1) {
    const url = (await maker.draw(i, 0, dpi / 96)).toDataURL('image/png');
    out.push(url.slice(url.indexOf(',') + 1));
    if (each?.(out[out.length - 1], i) === false) break;
  }
  return out;
}

/** The pages of printedPages one by one: draw(i, width in px, or 0 and the scale) gives a canvas, key(i) changes when the page does. */
export function pageMaker(content) {
  const doc = read(content);
  const css = [...doc.querySelectorAll('style')].map((s) => s.textContent).join('\n');
  const pages = [...doc.querySelectorAll('.pd-page')];
  const keys = [];
  const draw = async (i, width, scale = 1) => {
    const page = pages[i];
    // (They are half a pixel shorter than their paper, so that none runs onto a second sheet.)
    const [w, h] = [parseFloat(page.style.width) || content.page.width * PX, parseFloat(page.style.height) + 0.5 || content.page.height * PX];
    const hold = document.implementation.createHTMLDocument('');
    const root = hold.createElement('div');
    root.className = doc.body.className;
    const style = hold.createElement('style');
    style.textContent = css;
    root.append(style, hold.importNode(page, true));
    const markup = new XMLSerializer().serializeToString(root);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><foreignObject width="${w}" height="${h}">${markup}</foreignObject></svg>`;
    const img = new Image();
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    await img.decode();
    const canvas = document.createElement('canvas');
    const k = width ? width / w : scale;
    [canvas.width, canvas.height] = [Math.round(w * k), Math.round(h * k)];
    const g = canvas.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.scale(k, k);
    g.drawImage(img, 0, 0, w, h);
    return canvas;
  };
  return { count: pages.length, draw, key: (i) => (pages[i] ? (keys[i] ??= css + pages[i].outerHTML) : '') };
}
