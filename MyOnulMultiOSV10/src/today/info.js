/**
 * What the information cards need in the page: the lists from the catalog, the grades of
 * fine dust, and the date card, which is worked out here. The other cards are read and
 * prepared by src-tauri/core/src/info.rs.
 */
import catalog from "./catalog.js";

export const CITIES = catalog.cities;
export const MARKETS = catalog.markets;

export function findCity(id) {
  return CITIES.find((city) => city.id === id) || CITIES[0];
}

/** Korea's own steps for fine dust: good, fair, bad, very bad. */
export function dustGrade(kind, value) {
  if (!Number.isFinite(value)) return "";
  const steps = kind === "pm25" ? [15, 35, 75] : [30, 80, 150];
  return ["good", "fair", "bad", "worst"][steps.filter((step) => value > step).length];
}

// ---------------------------------------------------------------------------------------
// The date card

const LUNAR = (() => {
  try {
    return new Intl.DateTimeFormat("en-u-ca-dangi", { month: "numeric", day: "numeric", timeZone: "Asia/Seoul" });
  } catch {
    return null;
  }
})();

/** The Korean lunar date of a day, e.g. { month: 11, day: 15, leap: false }. */
export function lunarDate(date) {
  if (!LUNAR) return null;
  const parts = Object.fromEntries(LUNAR.formatToParts(date).map((part) => [part.type, part.value]));
  const month = parseInt(parts.month, 10);
  const day = parseInt(parts.day, 10);
  return month && day ? { month, day, leap: /bis/i.test(parts.month) } : null;
}

const FIXED_DAYS = [
  [1, 1, "신정", "New Year's Day"],
  [3, 1, "삼일절", "Independence Movement Day"],
  [5, 5, "어린이날", "Children's Day"],
  [6, 6, "현충일", "Memorial Day"],
  [7, 17, "제헌절", "Constitution Day"],
  [8, 15, "광복절", "Liberation Day"],
  [10, 3, "개천절", "National Foundation Day"],
  [10, 9, "한글날", "Hangeul Day"],
  [12, 25, "성탄절", "Christmas Day"],
];
const LUNAR_DAYS = [
  [1, 1, "설날", "Lunar New Year"],
  [4, 8, "부처님 오신 날", "Buddha's Birthday"],
  [8, 15, "추석", "Chuseok"],
];

/** The next named days from today on: [{ days, date, name }]. Today itself counts as 0. */
export function comingDays(now, language = "ko", count = 3) {
  const at = language === "en" ? 3 : 2;
  const found = [];
  for (let ahead = 0; ahead <= 370 && found.length < count; ahead += 1) {
    // Noon, so neither a clock change nor the Seoul time zone shifts the day.
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + ahead, 12);
    const [month, day] = [date.getMonth() + 1, date.getDate()];
    const lunar = lunarDate(date);
    const names = [
      ...FIXED_DAYS.filter((entry) => entry[0] === month && entry[1] === day),
      ...LUNAR_DAYS.filter((entry) => lunar && !lunar.leap && entry[0] === lunar.month && entry[1] === lunar.day),
    ];
    for (const entry of names) found.push({ days: ahead, date, name: entry[at] });
  }
  return found.slice(0, count);
}

export function dateFacts(now, language = "ko") {
  const locale = language === "en" ? "en-US" : "ko-KR";
  const year = now.getFullYear();
  const noon = new Date(year, now.getMonth(), now.getDate(), 12);
  const dayOfYear = Math.round((noon - new Date(year, 0, 1, 12)) / 864e5) + 1;
  const daysInYear = Math.round((new Date(year + 1, 0, 1, 12) - new Date(year, 0, 1, 12)) / 864e5);
  // ISO week: the week of this week's Thursday.
  const thursday = new Date(noon);
  thursday.setDate(noon.getDate() + 3 - ((noon.getDay() + 6) % 7));
  const week = 1 + Math.floor(Math.round((thursday - new Date(thursday.getFullYear(), 0, 1, 12)) / 864e5) / 7);
  return {
    day: now.getDate(),
    monthText: now.toLocaleDateString(locale, { year: "numeric", month: "long" }),
    weekday: now.toLocaleDateString(locale, { weekday: "long" }),
    weekdayIndex: now.getDay(),
    lunar: lunarDate(noon),
    dayOfYear,
    daysLeft: daysInYear - dayOfYear,
    progress: Math.round((dayOfYear / daysInYear) * 100),
    week,
    coming: comingDays(now, language),
  };
}
