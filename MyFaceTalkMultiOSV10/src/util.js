// Small helpers shared by the pages. No DOM work here except `esc`'s purpose (text → safe HTML).

export const DEFAULT_PORT = 47554;

export function esc(text) {
  return String(text ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

/** The same key the core files threads and history under: "host:port", IPv6 in brackets. */
export function peerKey(host, port) {
  let h = String(host ?? "").trim().replace(/^\[|\]$/g, "").toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(h);
  if (mapped) h = mapped[1];
  return h.includes(":") ? `[${h}]:${port}` : `${h}:${port}`;
}

/** "host:port" → { host, port }. */
export function parseKey(key) {
  const v6 = /^\[(.+)\]:(\d+)$/.exec(key);
  if (v6) return { host: v6[1], port: Number(v6[2]) };
  const i = key.lastIndexOf(":");
  return { host: key.slice(0, i), port: Number(key.slice(i + 1)) };
}

/** Accepts "192.168.0.5", "192.168.0.5:5000", "[fe80::1]:5000", "pc-name". */
export function parseAddress(text, fallbackPort = DEFAULT_PORT) {
  const value = String(text ?? "").trim();
  if (!value) return null;
  const v6 = /^\[([0-9a-f:.%]+)\](?::(\d+))?$/i.exec(value);
  if (v6) return { host: v6[1], port: v6[2] ? Number(v6[2]) : fallbackPort };
  if ((value.match(/:/g) || []).length > 1) return /^[0-9a-f:.%]+$/i.test(value) ? { host: value, port: fallbackPort } : null;
  const m = /^([a-z0-9.-]+)(?::(\d{1,5}))?$/i.exec(value);
  if (!m) return null;
  const port = m[2] ? Number(m[2]) : fallbackPort;
  if (port < 1 || port > 65535) return null;
  return { host: m[1], port };
}

export function validPort(port) {
  return Number.isInteger(port) && port >= 1024 && port <= 65535;
}

/** Up to two letters for an avatar: "홍길동" → "길동", "Jane Doe" → "JD", "" → "". */
export function initials(name) {
  const text = String(name ?? "").trim();
  if (!text) return "";
  if (/[가-힣]/.test(text[0])) return text.replace(/\s+/g, "").slice(-2);
  const words = text.split(/\s+/).filter(Boolean);
  return (words.length > 1 ? words[0][0] + words[words.length - 1][0] : words[0].slice(0, 2)).toUpperCase();
}

/** A stable colour pair for someone without a photo. */
export function avatarColors(seed) {
  let h = 0;
  for (const ch of String(seed ?? "")) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  const hue = h % 360;
  return [`hsl(${hue} 70% 62%)`, `hsl(${(hue + 30) % 360} 65% 42%)`];
}

/** The fields of a person to show: contact's own values first, the caller's profile for the rest. */
export function mergeCards(contact, peer) {
  const fields = ["name", "phone", "email", "department", "position", "memo", "photo"];
  const out = {};
  for (const f of fields) out[f] = (contact?.[f] || peer?.[f] || "").trim?.() ?? "";
  return out;
}

export function hasInfo(card) {
  return ["name", "phone", "email", "department", "position", "memo", "photo"].some((f) => card?.[f]);
}

export function pad(n) {
  return String(n).padStart(2, "0");
}

export function clock(ms) {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function sameDay(a, b) {
  const x = new Date(a);
  const y = new Date(b);
  return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate();
}

/** "00:42" / "1:02:03" call timer. */
export function timer(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${pad(m)}:${pad(s % 60)}`;
}

export function matches(contact, query) {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return ["name", "phone", "email", "department", "position", "memo", "host"].some((f) => String(contact[f] ?? "").toLowerCase().includes(q));
}

/** Contacts in list order: favourites first, then by name (people without a name by address). */
export function sortContacts(list, locale = "ko") {
  return [...list].sort((a, b) => {
    if (!!a.favorite !== !!b.favorite) return a.favorite ? -1 : 1;
    const an = a.name || "￿" + a.host;
    const bn = b.name || "￿" + b.host;
    return an.localeCompare(bn, locale);
  });
}

/** Shrinks a picture file to a centred square JPEG data URL (`size` px). */
export async function pictureToDataUrl(file, size = 256) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = reject;
      image.src = url;
    });
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, size, size);
    return canvas.toDataURL("image/jpeg", 0.86);
  } finally {
    URL.revokeObjectURL(url);
  }
}
