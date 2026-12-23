/**
 * Draws the cards. Everything here returns markup and holds no state, so the main
 * window, an area's own window and the tests all draw the same way.
 *
 * `ctx` is { t, language, now, thumbnails, city, filters, loading }.
 */
import { MARKETS, dateFacts, dustGrade, findCity } from "../today/info.js";
import { findArea, findSite, siteName } from "../today/sites.js";
import { esc } from "./html.js";
import { gripIcon, icon } from "./icons.js";

export function areaName(id, t) {
  return t(`area.${id}`);
}

const pad = (n) => String(n).padStart(2, "0");
export const clockText = (time) => {
  const date = new Date(time);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

/** "5 min ago", "3 h ago", "yesterday 21:40", or the date. */
export function agoText(time, { t, now, language }) {
  if (time == null) return "";
  const minutes = Math.floor((now - time) / 6e4);
  if (minutes < 1) return t("time.now");
  if (minutes < 60) return t("time.minutes", { n: minutes });
  const date = new Date(time);
  if (date.toDateString() === new Date(now).toDateString()) return t("time.hours", { n: Math.floor(minutes / 60) });
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return t("time.yesterday", { t: clockText(time) });
  return date.toLocaleDateString(language === "en" ? "en-US" : "ko-KR", { month: "short", day: "numeric" });
}

/** The headlines on show once one site was picked on the card. */
export function visibleItems(entry, filter) {
  const items = entry?.items || [];
  return filter ? items.filter((item) => item.site === filter) : items;
}

function message(text, tone = "") {
  return `<p class="empty"${tone ? ` data-tone="${tone}"` : ""} data-gui="empty">${esc(text)}</p>`;
}

/** Said over old content, or alone when there is nothing to show. */
function problem(entry, t) {
  if (!entry?.error) return "";
  return t({ OFFLINE: "card.offline", NO_SERVER: "msg.webProxy" }[entry.error] || "card.failed");
}

function link(url, className, inner, title = "") {
  const data = url ? ` data-url="${esc(url)}"` : " disabled";
  return `<button type="button" class="${className}" data-gui="link"${data} title="${esc(title)}">${inner}</button>`;
}

function picture(url, className) {
  // A picture that does not load leaves its frame empty rather than a broken mark.
  return `<span class="${className}">${url ? `<img src="${esc(url)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : ""}</span>`;
}

// ---------------------------------------------------------------------------------------
// News

function chips(area, entry, ctx) {
  const sites = entry?.sites || [];
  if (sites.length < 2) return "";
  const filter = ctx.filters?.[area] || "";
  const chip = (id, label, extra = "", title = label) =>
    `<button type="button" class="chip-btn" data-gui="site-chip" data-area="${esc(area)}" data-site="${esc(id)}" aria-pressed="${filter === id}"${extra} title="${esc(title)}">${id ? `<i style="background:${esc(findSite(id)?.color || "")}"></i>` : ""}<span>${esc(label)}</span></button>`;
  const each = sites.map((site) => {
    const name = siteName(site.id, ctx.language);
    if (!site.ok) return chip(site.id, name, ' data-failed="1"', ctx.t("tip.siteFailed", { n: name, e: site.error }));
    return chip(site.id, name, site.count ? "" : ' data-empty="1"');
  });
  return `<div class="chips" data-gui="chips">${chip("", ctx.t("card.all"))}${each.join("")}</div>`;
}

/** A card in the main window starts with this many headlines; scrolling brings the rest. */
export const FIRST_ROWS = 8;

/** The headlines from `from` up to `to`, to put below the ones a card has. */
export function renderMoreRows(area, entry, ctx, from, to) {
  return visibleItems(entry, ctx.filters?.[area]).slice(from, to).map((item) => newsRow(item, ctx)).join("");
}

function newsRow(item, ctx) {
  const name = siteName(item.site, ctx.language);
  const from = item.source && item.source !== name ? `${name} · ${item.source}` : name;
  const meta = [from, agoText(item.time, ctx)].filter(Boolean).join(" · ");
  const inner = `${ctx.thumbnails ? picture(item.image, "news-thumb") : ""}<span class="news-copy"><span class="news-title" data-font-role="name">${esc(item.title)}</span><span class="news-meta" data-font-role="note"><i style="background:${esc(findSite(item.site)?.color || "")}"></i>${esc(meta)}</span></span>`;
  return link(item.url, "news-row", inner, item.summary ? `${item.title}\n\n${item.summary}` : item.title);
}

function newsBody(area, entry, ctx) {
  const items = visibleItems(entry, ctx.filters?.[area]).slice(0, ctx.shown?.[area] || (ctx.shown ? FIRST_ROWS : Infinity));
  let list = items.map((item) => newsRow(item, ctx)).join("");
  if (!list) list = message(problem(entry, ctx.t) || ctx.t(entry.sites?.length ? "card.empty" : "card.noSites"), entry.error ? "alert" : "");
  return `${chips(area, entry, ctx)}<div class="rows news-rows" data-gui="rows">${list}</div>`;
}

// ---------------------------------------------------------------------------------------
// Information

function dateBody(ctx) {
  const { t, language } = ctx;
  const facts = dateFacts(new Date(ctx.now), language);
  const lunar = facts.lunar ? t(facts.lunar.leap ? "date.lunarLeap" : "date.lunar", { m: facts.lunar.month, d: facts.lunar.day }) : "";
  const locale = language === "en" ? "en-US" : "ko-KR";
  const coming = facts.coming
    .map((day) => {
      const when = day.date.toLocaleDateString(locale, { month: "short", day: "numeric", weekday: "short" });
      return `<div class="info-row"><span class="info-name" data-font-role="name">${esc(day.name)}</span><span class="info-note" data-font-role="note">${esc(when)}</span><span class="info-value" data-font-role="price">${esc(day.days ? t("date.dday", { n: day.days }) : t("date.today"))}</span></div>`;
    })
    .join("");
  const weekend = facts.weekdayIndex === 0 ? "sun" : facts.weekdayIndex === 6 ? "sat" : "";
  return `<div class="date-hero" data-weekend="${weekend}"><strong class="date-day">${facts.day}</strong><span class="date-copy"><span class="date-weekday">${esc(facts.weekday)}</span><span class="date-month" data-font-role="note">${esc(facts.monthText)}</span><span class="date-month" data-font-role="note">${esc([lunar, t("date.week", { n: facts.week })].filter(Boolean).join(" · "))}</span></span></div>
    <div class="year-line"><span class="year-bar"><i style="width:${facts.progress}%"></i></span><span class="year-copy" data-font-role="note"><span>${esc(t("date.dayOfYear", { n: facts.dayOfYear }))}</span><span>${esc(t("date.left", { n: facts.daysLeft }))}</span></span></div>
    <div class="rows info-rows" data-gui="rows"><h3 class="info-head">${esc(t("date.coming"))}</h3>${coming}</div>`;
}

const SKY = {
  sun: '<circle cx="24" cy="24" r="10" fill="#ffb52e"/><path d="M24 5v5M24 38v5M5 24h5M38 24h5M10.6 10.6l3.5 3.5M33.9 33.9l3.5 3.5M37.4 10.6l-3.5 3.5M14.1 33.9l-3.5 3.5" stroke="#ffb52e" stroke-width="3" stroke-linecap="round"/>',
  moon: '<path d="M34 29.5A14 14 0 0 1 18.5 14a14 14 0 1 0 15.5 15.5z" fill="#ffd76a"/>',
  smallSun: '<circle cx="31" cy="16" r="8" fill="#ffb52e"/><path d="M31 3v3M44 16h-3M40.2 6.8l-2.1 2.1" stroke="#ffb52e" stroke-width="2.6" stroke-linecap="round"/>',
  smallMoon: '<path d="M39 19.5A8.5 8.5 0 0 1 29.5 10a8.5 8.5 0 1 0 9.5 9.5z" fill="#ffd76a"/>',
  cloud: '<path d="M14 37h20a8.5 8.5 0 0 0 1.2-16.9A12 12 0 0 0 12.6 22 7.6 7.6 0 0 0 14 37z" fill="#b9c8da" stroke="#8fa3ba" stroke-width="1"/>',
  highCloud: '<path d="M14 30h20a8 8 0 0 0 1.2-15.9A11.5 11.5 0 0 0 13 16.2 7 7 0 0 0 14 30z" fill="#a9bad0" stroke="#8398b2" stroke-width="1"/>',
};

/** A small picture of the sky. */
export function skyIcon(kind, day = true) {
  const art = {
    clear: day ? SKY.sun : SKY.moon,
    partly: (day ? SKY.smallSun : SKY.smallMoon) + SKY.cloud,
    cloudy: SKY.cloud,
    fog: `${SKY.highCloud}<path d="M10 35h28M14 41h20" stroke="#8fa3ba" stroke-width="3" stroke-linecap="round"/>`,
    rain: `${SKY.highCloud}<path d="M16 34l-2.5 7M25 34l-2.5 7M34 34l-2.5 7" stroke="#3d9bff" stroke-width="3" stroke-linecap="round"/>`,
    snow: `${SKY.highCloud}<g fill="#7cc4ff"><circle cx="15" cy="37" r="2.4"/><circle cx="24" cy="41" r="2.4"/><circle cx="33" cy="37" r="2.4"/></g>`,
    storm: `${SKY.highCloud}<path d="M26 30l-7 9h6l-3 7 9-10h-6l4-6z" fill="#ffc22e"/>`,
  }[kind];
  return `<svg class="sky" viewBox="0 0 48 48" aria-hidden="true">${art || SKY.cloud}</svg>`;
}

const degree = (value) => (value == null ? "–" : `${Math.round(value)}°`);

function weatherBody(data, ctx) {
  const { t, language } = ctx;
  const dust = (kind, value) => {
    const grade = dustGrade(kind, value);
    return grade ? `<span class="dust" data-grade="${grade}" title="${esc(`${Math.round(value)} ㎍/㎥`)}">${esc(t(`weather.${kind}`))} <b>${esc(t(`dust.${grade}`))}</b></span>` : "";
  };
  const notes = [
    data.feels == null ? "" : t("weather.feels", { n: Math.round(data.feels) }),
    data.humidity == null ? "" : t("weather.humidity", { n: Math.round(data.humidity) }),
    data.wind == null ? "" : t("weather.wind", { n: data.wind }),
  ].filter(Boolean);
  const hours = data.hours.map((hour) => `<span class="hour"><span data-font-role="note">${esc(t("weather.hour", { n: hour.hour }))}</span>${skyIcon(hour.kind, hour.hour >= 6 && hour.hour < 19)}<b>${degree(hour.temperature)}</b><em>${hour.rain ? `${hour.rain}%` : ""}</em></span>`).join("");
  const locale = language === "en" ? "en-US" : "ko-KR";
  const lows = data.days.map((day) => day.min).filter((value) => value != null);
  const highs = data.days.map((day) => day.max).filter((value) => value != null);
  const [low, high] = [Math.min(...lows), Math.max(...highs)];
  const span = Math.max(1, high - low);
  const days = data.days
    .map((day, index) => {
      const name = index === 0 ? t("date.today") : new Date(`${day.date}T12:00`).toLocaleDateString(locale, { weekday: "short", day: "numeric" });
      const bar = `left:${(((day.min - low) / span) * 100).toFixed(1)}%;right:${(((high - day.max) / span) * 100).toFixed(1)}%`;
      return `<div class="info-row day-row"><span class="info-name" data-font-role="name">${esc(name)}</span>${skyIcon(day.kind)}<span class="day-rain">${day.rain ? `${day.rain}%` : ""}</span><span class="day-low">${degree(day.min)}</span><span class="day-bar"><i style="${bar}"></i></span><span class="day-high">${degree(day.max)}</span></div>`;
    })
    .join("");
  return `<div class="weather-hero">${skyIcon(data.kind, data.day)}<strong class="weather-now">${degree(data.temperature)}</strong><span class="date-copy"><span class="date-weekday">${esc(`${findCity(ctx.city)[language === "en" ? "en" : "ko"]} · ${t(`weather.${data.kind}`)}`)}</span><span class="date-month" data-font-role="note">${esc(notes.join(" · "))}</span><span class="dusts">${dust("pm10", data.pm10)}${dust("pm25", data.pm25)}</span></span></div>
    <div class="rows info-rows" data-gui="rows"><div class="hours">${hours}</div>${days}<p class="info-foot" data-font-role="note">${esc(t("weather.sun", { rise: data.sunrise, set: data.sunset }))}</p></div>`;
}

function trendsBody(data, ctx) {
  const rows = data.rows.map((row, index) => {
    const note = [row.story, row.source].filter(Boolean).join(" · ");
    const inner = `<span class="rank-no">${index + 1}</span><span class="news-copy"><span class="news-title one-line" data-font-role="name">${esc(row.word)}</span><span class="news-meta" data-font-role="note">${esc(note)}</span></span><span class="info-value" data-font-role="note">${row.traffic ? esc(ctx.t("trends.traffic", { n: row.traffic })) : ""}</span>`;
    return link(row.url, "news-row rank-row", inner, row.story || row.word);
  });
  return `<div class="rows" data-gui="rows">${rows.join("")}</div>`;
}

/** A line of the last few closes, in the colour of today's move. */
function spark(closes) {
  if (closes.length < 2) return "";
  const [low, high] = [Math.min(...closes), Math.max(...closes)];
  const points = closes.map((value, index) => `${((index / (closes.length - 1)) * 46 + 1).toFixed(1)},${(17 - ((value - low) / (high - low || 1)) * 14).toFixed(1)}`);
  return `<svg class="spark" viewBox="0 0 48 20" aria-hidden="true"><polyline points="${points.join(" ")}"/></svg>`;
}

function marketsBody(data, ctx) {
  const locale = ctx.language === "en" ? "en-US" : "ko-KR";
  const rows = data.rows.map((row) => {
    const market = MARKETS.find((item) => item.symbol === row.symbol);
    const name = market[ctx.language === "en" ? "en" : "ko"];
    const text = (value) => value.toLocaleString(locale, { minimumFractionDigits: market.digits, maximumFractionDigits: market.digits });
    const tone = !row.percent ? "flat" : row.percent > 0 ? "up" : "down";
    const move = row.percent == null ? "" : `${tone === "up" ? "▲" : tone === "down" ? "▼" : ""} ${Math.abs(row.percent).toFixed(2)}%`;
    const inner = `<span class="info-name" data-font-role="name">${esc(name)}</span>${spark(row.closes)}<span class="info-value" data-font-role="price">${esc(text(row.price))}</span><span class="market-move" data-font-role="note">${esc(move)}</span>`;
    return link(row.url, "info-row market-row", inner, `${name} ${text(row.price)} ${move}`).replace("<button", `<button data-tone="${tone}"`);
  });
  return `<div class="rows info-rows" data-gui="rows">${rows.join("")}</div>`;
}

function booksBody(data, ctx) {
  const rows = data.rows.map((row, index) => {
    const inner = `<span class="rank-no">${row.rank || index + 1}</span>${ctx.thumbnails ? picture(row.image, "book-thumb") : ""}<span class="news-copy"><span class="news-title" data-font-role="name">${esc(row.title)}</span><span class="news-meta" data-font-role="note">${esc([row.author, row.publisher].filter(Boolean).join(" · "))}</span></span>`;
    return link(row.url, "news-row rank-row", inner, row.title);
  });
  return `<div class="rows" data-gui="rows">${rows.join("")}</div>`;
}

function historyBody(data, ctx) {
  const rows = data.rows.map((row) => {
    const year = row.year < 0 ? ctx.t("history.bc", { n: -row.year }) : ctx.t("history.year", { n: row.year });
    return link(row.url, "news-row history-row", `<span class="history-year" data-font-role="price">${esc(year)}</span><span class="news-copy"><span class="news-title" data-font-role="name">${esc(row.text)}</span></span>`, `${year} ${row.text}`);
  });
  return `<div class="rows" data-gui="rows">${rows.join("")}</div>`;
}

function triviaBody(data) {
  const rows = data.rows.map((row) => link(row.url, "news-row trivia-row", `<span class="news-copy"><span class="trivia-text" data-font-role="name">${esc(row.text)}</span></span>`, row.text));
  return `<div class="rows" data-gui="rows">${rows.join("")}</div>`;
}

const INFO_BODY = { weather: weatherBody, trends: trendsBody, rates: marketsBody, markets: marketsBody, books: booksBody, history: historyBody, trivia: triviaBody };

/** What is inside a card, below its title. */
export function renderAreaBody(area, entry, ctx) {
  if (area === "date") return dateBody(ctx);
  if (!entry) return message(ctx.t("card.loading"));
  if (entry.kind === "news") return newsBody(area, entry, ctx);
  if (!entry.data || (Array.isArray(entry.data.rows) && !entry.data.rows.length)) return message(problem(entry, ctx.t) || ctx.t("card.empty"), entry.error ? "alert" : "");
  return INFO_BODY[area](entry.data, ctx);
}

/** The small text right of a card's title: how many, when, and a mark when it is old. */
export function areaNote(area, entry, ctx) {
  if (ctx.loading?.has(area)) return ctx.t("card.loading");
  if (area === "date" || !entry) return "";
  if (entry.error && !entry.items?.length && !entry.data) return "";
  const count = entry.kind === "news" ? ctx.t("card.count", { n: visibleItems(entry, ctx.filters?.[area]).length }) : "";
  return [count, entry.error ? ctx.t("card.old") : "", clockText(entry.time)].filter(Boolean).join(" · ");
}

const EDGES = ["n", "e", "s", "w", "nw", "ne", "sw"];

export function renderCard(area, entry, ctx, { rect = null, movable = true } = {}) {
  const t = ctx.t;
  const name = areaName(area, t);
  const place = rect ? ` style="left:${rect.x}px;top:${rect.y}px;width:${rect.width}px;height:${rect.height}px;z-index:${rect.z || 0}"` : "";
  const button = (action, tip, glyph) => `<button type="button" class="card-btn" data-gui="card-button" data-card-action="${action}" title="${esc(tip)}" aria-label="${esc(tip)}">${icon(glyph)}</button>`;
  const edges = movable ? EDGES.map((edge) => `<span class="ov-edge" data-gui="overview-edge" data-edge="${edge}"></span>`).join("") : "";
  const kind = findArea(area).kind;
  return `<section class="ov-card" data-gui="card" data-section="${area}" data-kind="${kind}" aria-label="${esc(name)}"${place}>
    <header class="ov-head"${movable ? ' data-card-move="1" data-no-drag="1"' : ""}>${movable ? `<span class="ov-move" data-gui="overview-move" title="${esc(t("tip.moveCard"))}">${icon("drag")}</span>` : ""}<span class="ov-icon">${icon(findArea(area).icon, { colorful: true })}</span><span class="ov-title">${esc(name)}</span><span class="card-note" data-gui="card-note">${esc(areaNote(area, entry, ctx))}</span>${area === "date" ? "" : button("refresh", t("tip.refreshCard"), "refresh")}${button("popout", t("tip.popout"), "popout")}</header>
    <div class="ov-body" data-gui="panel" data-panel-kind="${area}">${ctx.isFar?.(area) ? "" : renderAreaBody(area, entry, ctx)}</div>
    ${edges}${movable ? `<span class="ov-resize" data-gui="overview-resize" title="${esc(t("tip.resizeCard"))}">${gripIcon()}</span>` : ""}
  </section>`;
}

/** The whole board: one card per area, on the grid or in the places the reader gave them. */
export function renderBoard({ areas, entries, layout, extent, focus }, ctx) {
  if (focus) return `<div class="overview is-focus" data-gui="overview">${renderCard(focus, entries[focus], ctx, { movable: false })}</div>`;
  if (!areas.length) return message(ctx.t("card.noAreas"));
  const cards = areas.map((area) => renderCard(area, entries[area], ctx, { rect: layout?.[area] || null })).join("");
  return layout ? `<div class="overview is-free" data-gui="overview" style="width:${extent.width}px;height:${extent.height}px">${cards}</div>` : `<div class="overview" data-gui="overview">${cards}</div>`;
}

/** One line under the cards: when, how much, and what could not be read. */
export function statusText({ areas, entries, progress, lastRead }, ctx) {
  const t = ctx.t;
  if (progress) return t("status.reading", progress);
  const news = areas.map((area) => entries[area]).filter((entry) => entry?.kind === "news");
  const sites = new Map();
  for (const entry of news) {
    for (const site of entry.sites || []) sites.set(site.id, Boolean(sites.get(site.id)) || site.ok);
  }
  const failed = [...sites].filter(([, ok]) => !ok).map(([id]) => siteName(id, ctx.language));
  for (const area of areas) if (entries[area]?.kind === "info" && entries[area].error) failed.push(areaName(area, t));
  return [
    lastRead ? t("status.updated", { time: clockText(lastRead) }) : "",
    news.length ? t("status.headlines", { n: news.reduce((sum, entry) => sum + (entry.items?.length || 0), 0) }) : "",
    sites.size ? t("status.sites", { ok: [...sites.values()].filter(Boolean).length, total: sites.size }) : "",
    failed.length ? t("status.failed", { n: failed.join(", ") }) : "",
  ]
    .filter(Boolean)
    .join("  ·  ");
}
