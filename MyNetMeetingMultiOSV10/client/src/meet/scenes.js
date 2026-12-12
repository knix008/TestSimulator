// The immersive view's scenes: a drawn room (an SVG picture, 16:9) and the seats in it, where the
// people's videos sit. The host chooses the scene; every window draws the same room with everyone in it.

export const SCENES = ['classroom', 'lounge', 'boardroom', 'auditorium', 'cafe'];
export const MAX_SEATS = 25;

/** Rows of seats, front row last: {y: the middle of the row, n: seats, w: a seat's width, x0, x1}
 *  (fractions of the scene). Seats fill the front rows first, from the middle out. */
const ROWS = {
  classroom: [{ y: 0.42, n: 7, w: 0.1, x0: 0.14, x1: 0.86 }, { y: 0.6, n: 6, w: 0.12, x0: 0.12, x1: 0.88 }, { y: 0.8, n: 5, w: 0.14, x0: 0.1, x1: 0.9 }],
  lounge: [{ y: 0.47, n: 6, w: 0.11, x0: 0.16, x1: 0.84 }, { y: 0.74, n: 5, w: 0.15, x0: 0.1, x1: 0.9 }],
  boardroom: [{ y: 0.38, n: 5, w: 0.09, x0: 0.3, x1: 0.7 }, { y: 0.56, n: 6, w: 0.11, x0: 0.16, x1: 0.84 }, { y: 0.78, n: 6, w: 0.13, x0: 0.08, x1: 0.92 }],
  auditorium: [{ y: 0.34, n: 8, w: 0.085, x0: 0.1, x1: 0.9 }, { y: 0.5, n: 7, w: 0.1, x0: 0.1, x1: 0.9 }, { y: 0.67, n: 6, w: 0.12, x0: 0.09, x1: 0.91 }, { y: 0.85, n: 4, w: 0.14, x0: 0.18, x1: 0.82 }],
  cafe: [{ y: 0.46, n: 6, w: 0.11, x0: 0.12, x1: 0.88 }, { y: 0.72, n: 5, w: 0.15, x0: 0.09, x1: 0.91 }],
};

/** Seat boxes for n people: [{x, y, w, h}] as fractions of the scene (16:9 tiles inside). */
export function seats(scene, n) {
  const rows = ROWS[scene] ?? ROWS.lounge;
  const all = [];
  for (let r = rows.length - 1; r >= 0; r -= 1) {
    const row = rows[r];
    const step = row.n > 1 ? (row.x1 - row.x0 - row.w) / (row.n - 1) : 0;
    const order = [...Array(row.n).keys()].sort((a, b) => Math.abs(a - (row.n - 1) / 2) - Math.abs(b - (row.n - 1) / 2) || a - b);
    for (const i of order) {
      // A seat is a 16:9 box in a 16:9 scene: the same fraction of the width and of the height.
      all.push({ x: row.x0 + i * step, y: row.y - row.w * 0.5, w: row.w, h: row.w, row: r });
    }
  }
  return all.slice(0, Math.min(n, MAX_SEATS, all.length));
}

/** The room behind the seats, as an SVG data URL. */
export function sceneUrl(scene) {
  return `url("data:image/svg+xml,${encodeURIComponent(svg(scene))}")`;
}

function svg(scene) {
  const head = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice">';
  const rows = ROWS[scene] ?? ROWS.lounge;
  const desks = (color, depth = 26) => rows.map((r) => `<rect x="${r.x0 * 1600 - 20}" y="${(r.y + r.w * 0.5) * 900 - 6}" width="${(r.x1 - r.x0) * 1600 + 40}" height="${depth}" rx="8" fill="${color}"/>`).join('');
  switch (scene) {
    case 'classroom':
      return `${head}<rect width="1600" height="900" fill="#e9dcc3"/><rect y="560" width="1600" height="340" fill="#b98e5f"/>
        <rect x="420" y="40" width="760" height="190" rx="10" fill="#2f4b3a" stroke="#8a6a3d" stroke-width="14"/>
        <path d="M480 110h200M480 150h300M900 100l60 60M960 100l-60 60" stroke="#e7efe9" stroke-width="5" stroke-linecap="round" opacity=".7"/>
        <rect x="60" y="70" width="230" height="160" rx="6" fill="#bfe0f4" stroke="#fff" stroke-width="10"/><rect x="1310" y="70" width="230" height="160" rx="6" fill="#bfe0f4" stroke="#fff" stroke-width="10"/>
        ${desks('#8a5f36', 30)}</svg>`;
    case 'boardroom':
      return `${head}<rect width="1600" height="900" fill="#283342"/><rect y="600" width="1600" height="300" fill="#1b2430"/>
        <rect x="560" y="40" width="480" height="210" rx="8" fill="#0f1722" stroke="#55657a" stroke-width="6"/><rect x="585" y="62" width="430" height="166" fill="#1f3550"/>
        <path d="M120 860 Q800 300 1480 860Z" fill="#6b4a33"/><path d="M180 860 Q800 340 1420 860Z" fill="#7d5a40"/>
        ${[0.2, 0.4, 0.6, 0.8].map((x) => `<rect x="${x * 1600 - 4}" y="0" width="8" height="600" fill="#334155" opacity=".5"/>`).join('')}</svg>`;
    case 'auditorium':
      return `${head}<rect width="1600" height="900" fill="#3b1f2b"/>
        ${rows.map((r, i) => `<rect x="0" y="${(r.y + r.w * 0.45) * 900}" width="1600" height="${18 + i * 6}" fill="#7a2f3f"/>`).join('')}
        <rect x="0" y="0" width="1600" height="150" fill="#2a1520"/><path d="M0 0h260v150Q130 120 0 150zM1600 0h-260v150q130-30 260 0z" fill="#9b2335"/>
        <circle cx="400" cy="40" r="18" fill="#ffe8a3" opacity=".8"/><circle cx="800" cy="40" r="18" fill="#ffe8a3" opacity=".8"/><circle cx="1200" cy="40" r="18" fill="#ffe8a3" opacity=".8"/></svg>`;
    case 'cafe':
      return `${head}<rect width="1600" height="900" fill="#a8553a"/>
        ${[...Array(18).keys()].map((i) => `<path d="M0 ${i * 34}h1600" stroke="#8f4630" stroke-width="3"/>`).join('')}
        <rect y="560" width="1600" height="340" fill="#4a3426"/>
        <rect x="80" y="50" width="420" height="200" rx="8" fill="#20140d" stroke="#3d2a1d" stroke-width="10"/><path d="M120 110h180M120 150h260M120 190h140" stroke="#f2e6d6" stroke-width="6" stroke-linecap="round" opacity=".75"/>
        ${[400, 800, 1200].map((x) => `<path d="M${x} 0v80" stroke="#222" stroke-width="3"/><path d="M${x - 40} 110 Q${x} 60 ${x + 40} 110Z" fill="#2b2b2b"/><circle cx="${x}" cy="114" r="10" fill="#ffd98a"/>`).join('')}
        ${desks('#2e2019', 22)}</svg>`;
    default: // lounge
      return `${head}<rect width="1600" height="900" fill="#d9c7b0"/><rect y="600" width="1600" height="300" fill="#8a6f57"/>
        <rect x="100" y="60" width="320" height="230" rx="6" fill="#a9d4ee" stroke="#f6efe6" stroke-width="12"/><rect x="1180" y="60" width="320" height="230" rx="6" fill="#a9d4ee" stroke="#f6efe6" stroke-width="12"/>
        <path d="M640 60h320v180H640z" fill="#c9a57a" stroke="#6b5240" stroke-width="10"/><path d="M670 210l80-80 60 50 50-40 70 70" fill="none" stroke="#6b8f5e" stroke-width="10"/>
        ${rows.map((r) => `<rect x="${r.x0 * 1600 - 30}" y="${(r.y + r.w * 0.3) * 900}" width="${(r.x1 - r.x0) * 1600 + 60}" height="${70}" rx="34" fill="#6d8a8c"/>`).join('')}
        <circle cx="90" cy="760" r="60" fill="#5f8a4f"/><rect x="70" y="780" width="40" height="90" fill="#6b4a33"/></svg>`;
  }
}
