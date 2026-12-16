// The menu of a DVD or Blu-ray disc: what its pages hold, where the buttons are, and how it looks. A DVD's
// picture is 720 wide with pixels that are not square; a page is drawn as it looks on the screen, then squeezed.
export const MENU_THEMES = {
  night: { from: '#0f1f3d', to: '#2b2f77', text: '#ffffff', card: '#ffffff1f', line: '#7dd3fc' },
  ember: { from: '#3b0d0c', to: '#a63c06', text: '#fff7ed', card: '#ffffff1f', line: '#fdba74' },
  forest: { from: '#052e2b', to: '#166534', text: '#f0fdf4', card: '#ffffff1f', line: '#86efac' },
  rose: { from: '#fdf2f8', to: '#fbcfe8', text: '#4a044e', card: '#ffffffb3', line: '#db2777' },
  paper: { from: '#fbf7ee', to: '#e7dcc3', text: '#3f3a2d', card: '#ffffffb3', line: '#b45309' },
  stage: { from: '#09090b', to: '#27272a', text: '#fafafa', card: '#ffffff14', line: '#facc15' },
};
const PER_PAGE = 6;
/** Pictures between two entry points of the stream: chapters start only there. */
const step = (minutes, pal) => { const unit = pal ? 0.6 : 0.5005; return Math.ceil((minutes * 60) / unit - 1e-6) * unit; };

/** How the page looks on the screen, in square pixels. */
export const menuSize = (pal, wide) => (pal ? { width: wide ? 1024 : 768, height: 576 } : { width: wide ? 854 : 640, height: 480 });

/** The chapters of a title of `seconds` (as disc/src/dvd.rs and bd.rs cut them): their start times. */
export function chapterTimes(seconds, minutes, pal, videos = 1, bluray = false) {
  if (!minutes) return [0];
  if (bluray) return Array.from({ length: Math.max(1, Math.ceil((seconds - 5) / (minutes * 60))) }, (_, i) => i * minutes * 60);
  let wide = minutes;
  while (seconds / (wide * 60) + videos > 98) wide += 1;
  const each = step(wide, pal);
  // One that would start within the last seconds is not worth a button.
  return Array.from({ length: Math.max(1, Math.ceil((seconds - 5) / each)) }, (_, i) => i * each);
}

/**
 * What can be chosen: the videos (titles 2 …; title 1 plays them all), or the scenes of a single one.
 * `videos`: [{ name, seconds }]. Answers [{ title, chapter, name, video, at }].
 */
export function menuEntries(videos, { minutes = 0, pal = false, bluray = false, sceneName = (n) => `${n}` } = {}) {
  if (videos.length > 1) return videos.slice(0, 98).map((v, i) => ({ title: i + 2, chapter: 1, name: v.name, video: i, at: Math.min(v.seconds * 0.15, 20) }));
  const [video] = videos;
  if (!video) return [];
  const times = chapterTimes(video.seconds, minutes, pal, 1, bluray);
  if (times.length < 2) return [{ title: 1, chapter: 1, name: video.name, video: 0, at: Math.min(video.seconds * 0.15, 20) }];
  return times.map((at, i) => ({ title: 1, chapter: i + 1, name: sceneName(i + 1), video: 0, at: at + 2 }));
}

/** The pages: each { entries, buttons: [{ kind, entry, x, y, w, h, to: [title, chapter, page] }] } in square pixels. */
export function menuPages(entries, { width, height }) {
  const count = Math.max(1, Math.ceil(entries.length / PER_PAGE));
  const unit = height / 576;
  const side = Math.round(width * 0.075);
  const head = Math.round(104 * unit);
  const foot = Math.round(76 * unit);
  const gap = Math.round(22 * unit);
  return Array.from({ length: count }, (_, page) => {
    const own = entries.slice(page * PER_PAGE, (page + 1) * PER_PAGE);
    const columns = own.length <= 1 ? 1 : own.length <= 4 ? 2 : 3;
    const rows = Math.ceil(own.length / columns);
    const room = { w: width - side * 2, h: height - head - foot - Math.round(34 * unit) };
    const name = Math.round(30 * unit);
    // Pictures of 16:9 with the name below, as large as the rows and columns allow.
    const w = Math.floor(Math.min((room.w - gap * (columns - 1)) / columns, ((room.h - gap * (rows - 1)) / rows - name) * (16 / 9)));
    const h = Math.round((w * 9) / 16) + name;
    const top = head + Math.max(0, (room.h - rows * h - (rows - 1) * gap) / 2);
    const buttons = own.map((entry, i) => {
      const row = Math.floor(i / columns);
      const inRow = Math.min(columns, own.length - row * columns);
      const left = (width - inRow * w - (inRow - 1) * gap) / 2;
      return { kind: 'item', entry, name, x: Math.round(left + (i % columns) * (w + gap)), y: Math.round(top + row * (h + gap)), w, h, to: [entry.title, entry.chapter, 0] };
    });
    const bar = { y: height - foot, h: Math.round(44 * unit) };
    const play = Math.round(210 * unit);
    if (entries.length > 1) buttons.push({ kind: 'all', ...bar, x: Math.round((width - play) / 2), w: play, to: [1, 1, 0] });
    const turn = Math.round(64 * unit);
    if (page > 0) buttons.push({ kind: 'back', ...bar, x: side, w: turn, to: [0, 0, page] });
    if (page < count - 1) buttons.push({ kind: 'next', ...bar, x: width - side - turn, w: turn, to: [0, 0, page + 2] });
    return { entries: own, buttons };
  });
}

/** The buttons as the disc keeps them: in its own pixels (`across` in a line), on even places, with the frame around. */
export function discButtons(page, { width, height }, across = 720) {
  const even = (n) => Math.round(n / 2) * 2;
  const squeeze = across / width;
  const m = Math.round((8 * height) / 576);
  return page.buttons.map((b) => {
    const x = Math.max(0, even((b.x - m) * squeeze));
    const y = Math.max(0, even(b.y - m));
    return [x, y, Math.min(across, even((b.x + b.w + m) * squeeze)) - x, Math.min(height, even(b.y + b.h + m)) - y, ...b.to];
  });
}

function fitted(g, text, room) {
  if (g.measureText(text).width <= room) return text;
  let short = text;
  while (short.length > 1 && g.measureText(`${short}…`).width > room) short = short.slice(0, -1);
  return `${short}…`;
}
const cover = (g, image, x, y, w, h) => {
  const [iw, ih] = [image.naturalWidth || image.width, image.naturalHeight || image.height];
  const k = Math.max(w / iw, h / ih);
  g.drawImage(image, (iw - w / k) / 2, (ih - h / k) / 2, w / k, h / k, x, y, w, h);
};

/** Draws a page. `picture(entry)` answers an image or null; `words`: { all }. `chosen`: a button to show as selected. */
export function drawMenu(g, page, { width, height }, { theme = 'night', title = '', background = null, picture = () => null, words = {}, chosen = -1 } = {}) {
  const c = MENU_THEMES[theme] ?? MENU_THEMES.night;
  const unit = height / 576;
  const fill = g.createLinearGradient(0, 0, width, height);
  fill.addColorStop(0, c.from);
  fill.addColorStop(1, c.to);
  g.fillStyle = fill;
  g.fillRect(0, 0, width, height);
  if (background) {
    cover(g, background, 0, 0, width, height);
    // The names stay readable on any picture.
    g.globalAlpha = 0.5;
    g.fillStyle = fill;
    g.fillRect(0, 0, width, height);
    g.globalAlpha = 1;
  }
  const font = (size, weight = 600) => { g.font = `${weight} ${Math.round(size * unit)}px "Segoe UI", "Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans CJK KR", sans-serif`; };
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = c.text;
  font(38, 700);
  g.fillText(fitted(g, title, width * 0.82), width / 2, 66 * unit);
  for (const [n, b] of page.buttons.entries()) {
    const round = 10 * unit;
    if (b.kind === 'item') {
      const high = b.h - b.name;
      g.save();
      g.beginPath();
      g.roundRect(b.x, b.y, b.w, high, round);
      g.fillStyle = c.card;
      g.fill();
      g.clip();
      const image = picture(b.entry);
      if (image) cover(g, image, b.x, b.y, b.w, high);
      else { g.fillStyle = c.line; font(Math.min(60, high / unit / 2)); g.fillText('▶', b.x + b.w / 2, b.y + high / 2); }
      g.restore();
      g.fillStyle = c.text;
      font(19);
      g.fillText(fitted(g, b.entry.name, b.w), b.x + b.w / 2, b.y + high + b.name / 2 + unit);
    } else {
      g.fillStyle = c.card;
      g.beginPath();
      g.roundRect(b.x, b.y, b.w, b.h, b.h / 2);
      g.fill();
      g.fillStyle = c.text;
      font(20);
      g.fillText(b.kind === 'all' ? fitted(g, `▶  ${words.all ?? ''}`, b.w - 24 * unit) : b.kind === 'back' ? '◀' : '▶', b.x + b.w / 2, b.y + b.h / 2 + unit);
    }
    if (n === chosen) {
      g.strokeStyle = '#ffc81e';
      g.lineWidth = 6 * unit;
      g.strokeRect(b.x - 5 * unit, b.y - 5 * unit, b.w + 10 * unit, b.h + 10 * unit);
    }
  }
}

/** A page as a program stream: the picture for as long as the music, or for a second in silence. */
export function menuArgs({ picture, music = null, output, pal, wide, seconds = 1 }) {
  const rate = pal ? '25' : '30000/1001';
  return [
    '-loop', '1', '-framerate', rate, '-i', picture, ...(music ? ['-i', music] : ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo']), '-t', String(seconds), '-map', '0:v:0', '-map', '1:a:0', '-sn', '-dn',
    '-vf', `scale=720:${pal ? 576 : 480},setdar=${wide ? '16/9' : '4/3'},fps=${rate}`, ...(music ? ['-af', `afade=t=out:st=${Math.max(0, seconds - 1.5)}:d=1.5,apad`] : []),
    '-c:v', 'mpeg2video', '-b:v', '5000k', '-maxrate', '8000k', '-bufsize', '1835k', '-g', '15', '-bf', '2', '-flags', '+cgop', '-sc_threshold', '1000000000', '-pix_fmt', 'yuv420p',
    '-c:a', 'ac3', '-ar', '48000', '-ac', '2', '-b:a', '192k', '-map_metadata', '-1', '-f', 'dvd', '-muxrate', '10080000', '-packetsize', '2048', output,
  ];
}
