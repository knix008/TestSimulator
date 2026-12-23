import { MARKETS, dateFacts, dustGrade, findCity } from "../today/info.js";
import { siteName } from "../today/sites.js";
import { agoText, clockText } from "../ui/today-view.js";
import { esc } from "../ui/html.js";
import { printDocumentCss } from "./print-style.js";

/** Paper sizes in millimetres, upright. The preview keeps these proportions whatever is on them. */
export const PAPER_MM = {
  A4: { width: 210, height: 297 },
  A3: { width: 297, height: 420 },
  A5: { width: 148, height: 210 },
  Letter: { width: 216, height: 279 },
  Legal: { width: 216, height: 356 },
  B5: { width: 176, height: 250 },
};
export const PAPERS = Object.keys(PAPER_MM);
export const PAGE_NUMBER_SPOTS = ["left", "center", "right"];
export const MARGINS = [5, 10, 15, 20, 25, 30];
export const SCALES = [80, 90, 100, 110, 125];
/** Headlines printed per area; 0 is all of them. */
export const PRINT_COUNTS = [5, 10, 20, 0];

/** The sheet in millimetres, turned on its side when the setup asks for landscape. */
export function paperSize(setup) {
  const size = PAPER_MM[setup?.paper] || PAPER_MM.A4;
  return setup?.orientation === "landscape" ? { width: size.height, height: size.width } : { ...size };
}

export function normalizeSetup(pageSetup = {}) {
  const pick = (list, value, fallback) => (list.includes(value) ? value : fallback);
  return {
    paper: pick(PAPERS, pageSetup.paper, "A4"),
    orientation: pageSetup.orientation === "landscape" ? "landscape" : "portrait",
    margin: pick(MARGINS, Number(pageSetup.margin), 15),
    scale: pick(SCALES, Number(pageSetup.scale), 100),
    header: pageSetup.header === undefined ? true : Boolean(pageSetup.header),
    pageNumber: pageSetup.pageNumber === undefined ? true : Boolean(pageSetup.pageNumber),
    pageNumberAt: pick(PAGE_NUMBER_SPOTS, pageSetup.pageNumberAt, "right"),
  };
}

/** Heights in millimetres at 100%, as print-style.js draws them. */
const LINE_MM = 7;
const HEADING_MM = 12;
/** The page's own title, its page number and a little slack. */
const CHROME_MM = 26;

function linkText(url, text) {
  return url ? `<a href="${esc(url)}">${esc(text)}</a>` : esc(text);
}

/** One printed line: a number or label, the text, and a note at the right. */
function line(lead, text, note = "", url = "") {
  return `<div class="line"><span class="lead">${esc(lead)}</span><span class="text">${linkText(url, text)}</span><span class="note">${esc(note)}</span></div>`;
}

const degree = (value) => (value == null ? "–" : `${Math.round(value)}°`);

function infoLines(area, entry, ctx) {
  const { t, language } = ctx;
  const locale = language === "en" ? "en-US" : "ko-KR";
  if (area === "date") {
    const facts = dateFacts(new Date(ctx.now), language);
    const lunar = facts.lunar ? t(facts.lunar.leap ? "date.lunarLeap" : "date.lunar", { m: facts.lunar.month, d: facts.lunar.day }) : "";
    return [
      line("", [`${facts.monthText} ${facts.day}${language === "en" ? "" : "일"} ${facts.weekday}`, lunar].filter(Boolean).join(" · "), t("date.left", { n: facts.daysLeft })),
      ...facts.coming.map((day) => line("", `${day.name} (${day.date.toLocaleDateString(locale, { month: "short", day: "numeric", weekday: "short" })})`, day.days ? t("date.dday", { n: day.days }) : t("date.today"))),
    ];
  }
  const data = entry?.data;
  if (!data) return [];
  if (area === "weather") {
    const dust = dustGrade("pm25", data.pm25);
    const now = [`${findCity(ctx.city)[language === "en" ? "en" : "ko"]} ${t(`weather.${data.kind}`)} ${degree(data.temperature)}`, data.feels == null ? "" : t("weather.feels", { n: Math.round(data.feels) }), dust ? `${t("weather.pm25")} ${t(`dust.${dust}`)}` : ""];
    return [
      line("", now.filter(Boolean).join(" · ")),
      ...data.days.map((day, index) => line("", `${index ? new Date(`${day.date}T12:00`).toLocaleDateString(locale, { month: "short", day: "numeric", weekday: "short" }) : t("date.today")} · ${t(`weather.${day.kind}`)}`, `${degree(day.min)} / ${degree(day.max)}`)),
    ];
  }
  const rows = data.rows || [];
  if (area === "markets" || area === "rates") {
    return rows.map((row) => {
      const market = MARKETS.find((item) => item.symbol === row.symbol);
      const price = row.price.toLocaleString(locale, { minimumFractionDigits: market.digits, maximumFractionDigits: market.digits });
      const move = row.percent == null ? "" : ` (${row.percent > 0 ? "+" : ""}${row.percent.toFixed(2)}%)`;
      return line("", market[language === "en" ? "en" : "ko"], `${price}${move}`);
    });
  }
  if (area === "trends") return rows.map((row, index) => line(`${index + 1}.`, row.story ? `${row.word} — ${row.story}` : row.word, row.source, row.url));
  if (area === "books") return rows.map((row, index) => line(`${row.rank || index + 1}.`, row.title, [row.author, row.publisher].filter(Boolean).join(" · "), row.url));
  if (area === "history") return rows.map((row) => line(row.year < 0 ? t("history.bc", { n: -row.year }) : t("history.year", { n: row.year }), row.text));
  if (area === "trivia") return rows.map((row, index) => line(`${index + 1}.`, row.text, "", row.url));
  return [];
}

function areaLines(area, entry, ctx, count) {
  if (entry?.kind !== "news") {
    const lines = infoLines(area, entry, ctx);
    return count && ["trends", "books", "history", "trivia"].includes(area) ? lines.slice(0, count) : lines;
  }
  const items = count ? entry.items.slice(0, count) : entry.items;
  return items.map((item, index) => line(`${index + 1}.`, item.title, [item.source || siteName(item.site, ctx.language), agoText(item.time, ctx)].filter(Boolean).join(" · "), item.url));
}

/**
 * The briefing as pages. Areas follow one another down the sheet; a heading is never
 * left alone at the foot of a page, and an area that runs over carries its name on.
 */
export function buildPrintModel({ areas, entries, pageSetup, count = 10, ctx }) {
  const setup = normalizeSetup(pageSetup);
  const { t } = ctx;
  const room = paperSize(setup).height - 2 * setup.margin - CHROME_MM * (setup.scale / 100);
  const [lineMm, headingMm] = [LINE_MM, HEADING_MM].map((mm) => (mm * setup.scale) / 100);
  const pages = [];
  let body = "";
  let used = 0;
  const flush = () => {
    if (body) pages.push(body);
    body = "";
    used = 0;
  };
  for (const area of areas) {
    const lines = areaLines(area, entries[area], ctx, count);
    if (!lines.length) continue;
    const heading = `<h2>${esc(t(`area.${area}`))}</h2>`;
    if (used && used + headingMm + 2 * lineMm > room) flush();
    body += heading;
    used += headingMm;
    for (const row of lines) {
      if (used + lineMm > room) {
        flush();
        body += heading;
        used += headingMm;
      }
      body += row;
      used += lineMm;
    }
  }
  flush();
  if (!pages.length) pages.push(`<p class="empty">${esc(t("print.empty"))}</p>`);
  const facts = dateFacts(new Date(ctx.now), ctx.language);
  const when = `${facts.monthText} ${facts.day}${ctx.language === "en" ? "" : "일"} ${facts.weekday} ${clockText(ctx.now)}`;
  const made = pages.map((text) => ({ title: t("print.title"), when, body: text }));
  return { pages: made, pageSetup: setup, html: renderDocument(made, setup, ctx) };
}

export function pageHtml(page, setup, index = 0, total = 1) {
  const head = setup.header ? `<header class="sheet-head"><span class="sheet-title">${esc(page.title)}</span><span class="sheet-when">${esc(page.when)}</span></header>` : "";
  const foot = setup.pageNumber ? `<footer class="sheet-foot" data-at="${setup.pageNumberAt}"><span class="page-no">${index + 1} / ${total}</span></footer>` : "";
  return `${head}<div class="sheet-body">${page.body}</div>${foot}`;
}

function renderDocument(pages, setup, ctx) {
  const sheets = pages.map((page, index) => `<section class="sheet">${pageHtml(page, setup, index, pages.length)}</section>`).join("");
  return `<!DOCTYPE html><html lang="${ctx.language}"><head><meta charset="utf-8"><title>${esc(`${pages[0].title} ${pages[0].when}`)}</title><style>${printDocumentCss(setup)}</style></head><body class="print-doc">${sheets}</body></html>`;
}
