/**
 * Numbers as the windows show them. Sizes follow the setting: "binary"
 * counts in 1024s the way Windows does, "decimal" in 1000s the way
 * drive makers and macOS do. Both print the familiar KB/MB/GB.
 */

const UNITS = ["B", "KB", "MB", "GB", "TB", "PB"];

export const BYTE_UNITS = ["binary", "decimal"];
export const TEMP_UNITS = ["c", "f"];

function locale(language) {
  return language === "en" ? "en-US" : "ko-KR";
}

export function isNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

/** 1536 → "1.5 KB". At most three figures, without trailing zeros: "16 GB", not "16.0 GB". */
export function formatBytes(bytes, units = "binary", language = "ko") {
  if (!isNumber(bytes)) return "—";
  const step = units === "decimal" ? 1000 : 1024;
  let value = Math.max(0, bytes);
  let at = 0;
  while (value >= step * 0.999 && at < UNITS.length - 1) {
    value /= step;
    at += 1;
  }
  const digits = at === 0 || value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toLocaleString(locale(language), { maximumFractionDigits: digits })} ${UNITS[at]}`;
}

export function formatRate(bytesPerSecond, units = "binary", language = "ko") {
  if (!isNumber(bytesPerSecond)) return "—";
  return `${formatBytes(bytesPerSecond, units, language)}/s`;
}

/** One decimal below 10%, whole numbers above: "4.2%", "37%". */
export function formatPercent(value, language = "ko") {
  if (!isNumber(value)) return "—";
  const clamped = Math.max(0, Math.min(100, value));
  const digits = clamped < 10 && clamped > 0 ? 1 : 0;
  return `${clamped.toLocaleString(locale(language), { minimumFractionDigits: digits, maximumFractionDigits: digits })}%`;
}

export function toUnit(celsius, unit = "c") {
  return unit === "f" ? (celsius * 9) / 5 + 32 : celsius;
}

export function formatTemp(celsius, unit = "c", language = "ko") {
  if (!isNumber(celsius)) return "—";
  const value = Math.round(toUnit(celsius, unit));
  return `${value.toLocaleString(locale(language))}°${unit === "f" ? "F" : "C"}`;
}

export function formatCount(value, language = "ko") {
  if (!isNumber(value)) return "—";
  return Math.round(value).toLocaleString(locale(language));
}

export function formatLoad(value, language = "ko") {
  if (!isNumber(value)) return "—";
  return value.toLocaleString(locale(language), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** MHz → "2.30 GHz", or "800 MHz" below a gigahertz. */
export function formatFreq(mhz, language = "ko") {
  if (!isNumber(mhz) || mhz <= 0) return "—";
  if (mhz < 1000) return `${Math.round(mhz).toLocaleString(locale(language))} MHz`;
  return `${(mhz / 1000).toLocaleString(locale(language), { minimumFractionDigits: 2, maximumFractionDigits: 2 })} GHz`;
}

/** Seconds → "3일 4시간 12분" / "3d 4h 12m". Below a minute: seconds. */
export function formatDuration(seconds, language = "ko") {
  if (!isNumber(seconds) || seconds < 0) return "—";
  const total = Math.floor(seconds);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const ko = language !== "en";
  const parts = [];
  if (days) parts.push(ko ? `${days}일` : `${days}d`);
  if (hours || days) parts.push(ko ? `${hours}시간` : `${hours}h`);
  parts.push(ko ? `${minutes}분` : `${minutes}m`);
  if (!days && !hours && !minutes) return ko ? `${total}초` : `${total}s`;
  return parts.join(" ");
}

/** Epoch milliseconds → local time of day. */
export function formatClock(ms, language = "ko") {
  if (!isNumber(ms) || ms <= 0) return "—";
  return new Date(ms).toLocaleTimeString(locale(language), { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
}

/** Epoch milliseconds → date and time, for a printed page or a copied summary. */
export function formatStamp(value) {
  const date = value instanceof Date ? value : new Date(isNumber(value) ? value : Date.now());
  const pad = (n) => String(n).padStart(2, "0");
  const text = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  return text;
}
