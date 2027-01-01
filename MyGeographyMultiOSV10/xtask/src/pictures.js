// Runs inside the page (cargo xtask pictures): an example or a moving background as a WebP picture.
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
const shot = (v, w, h) => { v.w = w; v.h = h; return v.picture(w * 2, false); };
if (KIND === 'backdrops') {
  app.home();
  const b = app.backdrop;
  b.run(false); b.change(ID); b.set({ speed: 0, clear: 0, view: 'far', light: 'day' });
  return small(await shot(b.view, 480, 270), 240, 135);
}
app.keep({ detail: 'fine' });
if (KIND === 'samples') {
  const { EXAMPLES } = await import('/src/examples.js'); const { placer } = await import('/src/map2d.js');
  const e = EXAMPLES.find((x) => x.id === ID.split('/')[1]);
  const camera = { x: 0, y: 0, turn: e.turn ?? 20, tilt: e.tilt ?? 38, far: e.far ?? 1.25 };
  const d = app.fresh({ name: e.ko, en: e.en, region: { lon: e.lon, lat: e.lat, w: e.w * 1000, h: e.h * 1000 }, map: e.map ?? 'esri-imagery', height: 'terrarium', date: `2027-${e.date}`, minutes: e.minutes, zone: '', camera, look: { up: e.up ?? 1, ...e.look } });
  await app.opened(d);
  if (app.stale) throw new Error('the land was not made');
  // The highest point of the real heights, and what its group is about.
  const l = app.scene.land; let top = 0; l.z.forEach((z, i) => { if (z > l.z[top]) top = i; });
  const P = placer(d.region); const at = (x, y) => P.lonlat(x, y).map((v) => Number(v.toFixed(5)));
  const [tx, ty] = [((top % l.nx) / (l.nx - 1) - 0.5) * l.w, (0.5 - Math.floor(top / l.nx) / (l.ny - 1)) * l.h];
  const peak = at(tx, ty); const [w, h] = [l.w * 0.47, l.h * 0.47];
  const shape = (id, kind, name, en, color, points, more = {}) => ({ id, kind, name, en, color, points, ...more });
  const across = shape('s1', 'cut', '동서 단면', 'Section west to east', '#c9437f', [at(-w, ty), at(w, ty)]);
  const along = shape('s1', 'cut', '남북 단면', 'Section south to north', '#c9437f', [at(tx, -h), at(tx, h)]);
  const sight = shape('s2', 'sight', '가장 높은 곳에서 보이는 땅', 'Seen from the highest point', '#5560d8', [peak], { eye: 1.7, reach: 40 });
  const way = shape('s1', 'line', '가운데에서 가장 높은 곳까지', 'From the middle to the highest point', '#e8820c', [at(0, 0), peak]);
  const k = Math.min(l.w, l.h) >= 6000 ? 1000 : 500;
  const square = shape('s2', 'area', `가운데 ${k === 1000 ? 1 : 0.25} km²`, `${k === 1000 ? 1 : 0.25} km² in the middle`, '#2f8f4a', [at(-k / 2, -k / 2), at(k / 2, -k / 2), at(k / 2, k / 2), at(-k / 2, k / 2)]);
  const shapes = { korea: [across], towns: [way, square], world: [across, sight], fire: [across], dry: [along], ice: [along], sea: [across, sight], cities: [way, square] }[e.group];
  const time = await import('/src/time.js'); const clock = (t, other) => (t === null ? other : Math.round(time.minutesOf(app.zone(), t)));
  const day = { rise: clock(app.day.rise, 240), set: clock(app.day.set, 1320) }; if (day.set < day.rise) day.set = 1420;
  const min = (v) => Math.round(Math.min(1439, Math.max(0, v)));
  const view = (id, name, en, minutes, more) => ({ id, name, en, camera: { ...camera, ...more }, date: d.date, minutes });
  const views = [view('v1', '아침', 'Morning', min(day.rise + 90), {}), view('v2', '저녁, 반대쪽에서', 'Evening, from the other side', min(day.set - 75), { turn: (camera.turn + 180) % 360 }), view('v3', '위에서', 'From above', 720, { turn: 0, tilt: 84, far: 1.45 })];
  const text = JSON.stringify({ format: 'mygeo', version: 1, ...d, camera, marks: [{ id: 'm1', lon: peak[0], lat: peak[1], name: '가장 높은 곳', en: 'Highest point', color: '#e0362c' }], shapes, views }, null, 1).replace(/\[\s+(-?[\d.]+),\s+(-?[\d.]+)\s+\]/g, '[$1, $2]');
  return btoa(String.fromCharCode(...new TextEncoder().encode(`${text}\n`)));
}
await app.sample(ID);
if (app.stale) throw new Error('the land was not made');
app.show('3d');
await wait(200);
return small(await shot(app.v3, 840, 472.5), 560, 315);
