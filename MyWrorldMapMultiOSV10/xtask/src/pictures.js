// Runs inside the page (cargo xtask pictures): a place or a background of the start page as a WebP picture.
const app = window.__app;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
app.saved = true;
const small = (from, w, h) => {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'); g.imageSmoothingQuality = 'high';
  const k = Math.max(w / from.width, h / from.height);
  g.drawImage(from, (w - from.width * k) / 2, (h - from.height * k) / 2, from.width * k, from.height * k);
  return c.toDataURL('image/webp', 0.86).split(',')[1];
};
if (KIND === 'backdrops') {
  app.keep({ siteKind: ID, siteRate: 0, siteClear: 0, siteView: 'far', siteLight: 'kind' });
  app.keep({ homeView: 'cards' }); app.home(); app.showSite(); (await import('/src/home.js')).dressSite(app);
  const b = app.backdrop; b.camera.lon = 60;
  for (let i = 0; i < 200; i++) { b.draw(); await wait(100); if (b.source.id === b.was && b.calm) break; b.was = b.source.id; }
  await wait(300); b.camera.far = 1.5;
  return small(b.picture(), 240, 135);
}
app.keep({ detail: 'fine' });
await app.visit(ID);
if (app.stale) throw new Error('the land was not made');
app.show('3d');
await wait(200);
const v = app.v3; v.w = 840; v.h = 472.5;
return small(await v.picture(1680, false), 560, 315);
