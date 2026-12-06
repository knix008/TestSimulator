import { formatBytes, formatDuration, formatFreq, formatPercent, formatRate, formatStamp } from "../monitor/format.js";
import { readMetric } from "../monitor/metrics.js";
import { hostLabel } from "../monitor/service.js";
import { systemRows, watchedMetrics } from "../ui/monitor-view.js";
import { printDocumentCss } from "./print-style.js";

/** What can go on paper: the metrics of the window and each of its panels. */
export const PRINT_SECTIONS = ["metrics", "cores", "disks", "network", "processes", "system"];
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

/** The sheet in millimetres, turned on its side when the setup asks for landscape. */
export function paperSize(setup) {
  const size = PAPER_MM[setup?.paper] || PAPER_MM.A4;
  return setup?.orientation === "landscape" ? { width: size.height, height: size.width } : { ...size };
}

/** Rows that fit one sheet, so a long process list runs onto more pages. */
function rowsPerPage(setup) {
  const size = paperSize(setup);
  const usable = size.height - 2 * setup.margin - 40;
  const rowMm = 7 * (setup.scale / 100);
  return Math.max(4, Math.floor(usable / rowMm));
}

const WORDS = {
  ko: {
    title: "시스템 보고서",
    sections: { metrics: "지표", cores: "CPU 코어", disks: "디스크", network: "네트워크", processes: "프로세스", system: "시스템 정보" },
    empty: "인쇄할 내용이 없습니다",
    none: "값 없음",
    local: "이 컴퓨터",
    cols: { metric: "지표", value: "값", detail: "세부", core: "코어", usage: "사용률", freq: "클럭", drive: "드라이브", fs: "파일 시스템", used: "사용", free: "남음", total: "전체", read: "읽기", write: "쓰기", iface: "인터페이스", address: "주소", rx: "받기", tx: "보내기", rxTotal: "누적 받기", txTotal: "누적 보내기", name: "이름", pid: "PID", cpu: "CPU", memory: "메모리", time: "실행 시간", label: "항목" },
  },
  en: {
    title: "System report",
    sections: { metrics: "Metrics", cores: "CPU cores", disks: "Disks", network: "Network", processes: "Processes", system: "System" },
    empty: "Nothing to print",
    none: "No values",
    local: "This computer",
    cols: { metric: "Metric", value: "Value", detail: "Detail", core: "Core", usage: "Use", freq: "Clock", drive: "Drive", fs: "File system", used: "Used", free: "Free", total: "Total", read: "Read", write: "Write", iface: "Interface", address: "Address", rx: "Down", tx: "Up", rxTotal: "Received", txTotal: "Sent", name: "Name", pid: "PID", cpu: "CPU", memory: "Memory", time: "Running", label: "Item" },
  },
};

/**
 * A report of the values on screen: a page per tab and section, laid out as
 * plain tables. `view` carries the reader's units, alerts and translator.
 */
export function buildPrintModel({ scope, tabs, activeIndex, pageSetup, language, sections, view = {}, today = new Date() }) {
  const setup = normalizeSetup(pageSetup);
  const lang = language === "en" ? "en" : "ko";
  const words = WORDS[lang];
  const wanted = normalizeSections(sections);
  const options = { ...view, language: lang, t: view.t || ((key) => key) };
  const pages = [];
  for (const tab of selectTabs(scope, tabs || [], activeIndex)) {
    const host = hostLabel(tab?.board?.host) || tab?.data?.info?.hostName || words.local;
    const when = tab?.data?.time ? formatStamp(tab.data.time) : formatStamp(today);
    const add = (section, chunks) => {
      for (const body of chunks) pages.push({ city: host, country: words.title, range: section, rangeLabel: words.sections[section], when, body });
    };
    for (const section of wanted) {
      if (!tab?.data?.seq) {
        add(section, emptyPage(words.none));
        continue;
      }
      if (section === "metrics") add(section, metricPages(tab, options, setup, words));
      if (section === "cores") add(section, corePages(tab, options, setup, words));
      if (section === "disks") add(section, diskPages(tab, options, setup, words));
      if (section === "network") add(section, networkPages(tab, options, setup, words));
      if (section === "processes") add(section, processPages(tab, options, setup, words));
      if (section === "system") add(section, systemPages(tab, options, setup, words));
    }
  }
  if (!pages.length) pages.push({ city: "MySysMon", country: "", range: "metrics", rangeLabel: "", when: "", body: `<p class="empty">${esc(words.empty)}</p>` });
  return { pages, pageSetup: setup, sections: wanted, html: renderDocument(pages, setup) };
}

export function normalizeSections(sections) {
  const wanted = PRINT_SECTIONS.filter((section) => (Array.isArray(sections) ? sections.includes(section) : true));
  return wanted.length ? wanted : [...PRINT_SECTIONS];
}

export function normalizeSetup(pageSetup = {}) {
  const paper = PAPERS.includes(pageSetup.paper) ? pageSetup.paper : "A4";
  const orientation = pageSetup.orientation === "landscape" ? "landscape" : "portrait";
  const margin = MARGINS.includes(Number(pageSetup.margin)) ? Number(pageSetup.margin) : 15;
  const scale = SCALES.includes(Number(pageSetup.scale)) ? Number(pageSetup.scale) : 100;
  const header = pageSetup.header === undefined ? true : Boolean(pageSetup.header);
  const pageNumber = pageSetup.pageNumber === undefined ? true : Boolean(pageSetup.pageNumber);
  const pageNumberAt = PAGE_NUMBER_SPOTS.includes(pageSetup.pageNumberAt) ? pageSetup.pageNumberAt : "right";
  return { paper, orientation, margin, scale, header, pageNumber, pageNumberAt };
}

/** The head block a page carries, used by the preview and the printed sheet alike. */
export function pageHeadHtml(page, header = true) {
  if (!header) return "";
  return `<header class="sheet-head"><span class="sheet-city">${esc(page.city)}</span><span class="sheet-country">${esc(page.country)}</span><span class="sheet-range">${esc(page.rangeLabel)}</span></header><div class="sheet-when">${esc(page.when)}</div>`;
}

/** The foot carries the page number where the setup asks for it, or nothing at all. */
export function pageFootHtml(setup, index, total) {
  if (!setup?.pageNumber) return "";
  const at = PAGE_NUMBER_SPOTS.includes(setup.pageNumberAt) ? setup.pageNumberAt : "right";
  return `<footer class="sheet-foot" data-at="${at}"><span class="page-no">${index + 1} / ${total}</span></footer>`;
}

export function pageHtml(page, setup, index = 0, total = 1) {
  return `${pageHeadHtml(page, setup.header)}<div class="sheet-body">${page.body}</div>${pageFootHtml(setup, index, total)}`;
}

function renderDocument(pages, setup) {
  const sheets = pages.map((page, index) => `<section class="sheet">${pageHtml(page, setup, index, pages.length)}</section>`).join("");
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>MySysMon</title><style>${printDocumentCss(setup)}</style></head><body class="print-doc">${sheets}</body></html>`;
}

function selectTabs(scope, tabs, activeIndex) {
  if (scope === "all") return tabs.filter(Boolean);
  const index = Math.max(0, Math.min(tabs.length - 1, Number(activeIndex) || 0));
  return [tabs[index]].filter(Boolean);
}

function chunk(rows, size) {
  const out = [];
  for (let at = 0; at < rows.length; at += size) out.push(rows.slice(at, at + size));
  return out;
}

function emptyPage(text) {
  return [`<p class="empty">${esc(text)}</p>`];
}

function table(section, head, rows, setup, caption = "") {
  return chunk(rows, rowsPerPage(setup)).map((part) => `${caption}<table class="print-table" data-section="${section}"><thead>${head}</thead><tbody>${part.join("")}</tbody></table>`);
}

function metricPages(tab, options, setup, words) {
  const c = words.cols;
  const head = `<tr><th style="width:28%">${esc(c.metric)}</th><th class="num" style="width:18%">${esc(c.value)}</th><th>${esc(c.detail)}</th></tr>`;
  const rows = watchedMetrics(tab).map((id) => {
    const metric = readMetric(tab.data, id, options);
    return `<tr data-tone="${esc(metric.tone)}"><td class="name"><strong>${esc(metric.name)}</strong></td><td class="num tone">${esc(metric.text)}</td><td>${esc(metric.detail)}</td></tr>`;
  });
  if (!rows.length) return emptyPage(words.none);
  return table("metrics", head, rows, setup);
}

function corePages(tab, options, setup, words) {
  const cores = tab.data.cpu?.cores || [];
  if (!cores.length) return emptyPage(words.none);
  const c = words.cols;
  const head = `<tr><th>${esc(c.core)}</th><th class="num">${esc(c.usage)}</th><th class="num">${esc(c.freq)}</th></tr>`;
  const rows = cores.map((core, index) => `<tr><td>${esc(`${c.core} ${index}`)}</td><td class="num">${esc(formatPercent(core.usage, options.language))}</td><td class="num">${esc(formatFreq(core.freq, options.language))}</td></tr>`);
  const caption = `<p class="empty">${esc(`${tab.data.info?.cpuBrand || "CPU"} · ${formatPercent(tab.data.cpu?.usage, options.language)}`)}</p>`;
  return table("cores", head, rows, setup, caption);
}

function diskPages(tab, options, setup, words) {
  const list = tab.data.disk?.list || [];
  if (!list.length) return emptyPage(words.none);
  const c = words.cols;
  const bytes = (value) => formatBytes(value, options.byteUnits, options.language);
  const head = `<tr><th style="width:18%">${esc(c.drive)}</th><th>${esc(c.fs)}</th><th class="num">${esc(c.used)}</th><th class="num">${esc(c.free)}</th><th class="num">${esc(c.total)}</th><th class="num">${esc(c.read)}</th><th class="num">${esc(c.write)}</th></tr>`;
  const rows = list.map(
    (disk) =>
      `<tr><td class="name"><strong>${esc(disk.mount || disk.name)}</strong></td><td>${esc(disk.fs || "")}</td><td class="num">${esc(formatPercent(disk.percent, options.language))}</td><td class="num">${esc(bytes(disk.available))}</td><td class="num">${esc(bytes(disk.total))}</td><td class="num">${esc(formatRate(disk.read, options.byteUnits, options.language))}</td><td class="num">${esc(formatRate(disk.write, options.byteUnits, options.language))}</td></tr>`,
  );
  return table("disks", head, rows, setup);
}

function networkPages(tab, options, setup, words) {
  const list = tab.data.network?.interfaces || [];
  if (!list.length) return emptyPage(words.none);
  const c = words.cols;
  const bytes = (value) => formatBytes(value, options.byteUnits, options.language);
  const head = `<tr><th style="width:26%">${esc(c.iface)}</th><th style="width:22%">${esc(c.address)}</th><th class="num">${esc(c.rx)}</th><th class="num">${esc(c.tx)}</th><th class="num">${esc(c.rxTotal)}</th><th class="num">${esc(c.txTotal)}</th></tr>`;
  const rows = list.map((item) => {
    const address = (item.ips || []).find((ip) => !ip.includes(":")) || (item.ips || [])[0] || "";
    return `<tr><td class="name"><strong>${esc(item.name)}</strong></td><td>${esc(address)}</td><td class="num">${esc(formatRate(item.rx, options.byteUnits, options.language))}</td><td class="num">${esc(formatRate(item.tx, options.byteUnits, options.language))}</td><td class="num">${esc(bytes(item.rxTotal))}</td><td class="num">${esc(bytes(item.txTotal))}</td></tr>`;
  });
  return table("network", head, rows, setup);
}

function processPages(tab, options, setup, words) {
  const list = tab.processes?.list || [];
  if (!list.length) return emptyPage(words.none);
  const c = words.cols;
  const head = `<tr><th style="width:40%">${esc(c.name)}</th><th class="num">${esc(c.pid)}</th><th class="num">${esc(c.cpu)}</th><th class="num">${esc(c.memory)}</th><th class="num">${esc(c.time)}</th></tr>`;
  const rows = list.map(
    (row) =>
      `<tr><td class="name"><strong>${esc(row.name)}</strong></td><td class="num">${esc(row.pid)}</td><td class="num">${esc(formatPercent(row.cpu, options.language))}</td><td class="num">${esc(formatBytes(row.memory, options.byteUnits, options.language))}</td><td class="num">${esc(formatDuration(row.runTime, options.language))}</td></tr>`,
  );
  return table("processes", head, rows, setup);
}

function systemPages(tab, options, setup, words) {
  const c = words.cols;
  const head = `<tr><th style="width:32%">${esc(c.label)}</th><th>${esc(c.value)}</th></tr>`;
  const rows = systemRows(tab, options).map(([label, value]) => `<tr><td>${esc(label)}</td><td>${esc(value)}</td></tr>`);
  return table("system", head, rows, setup);
}

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
}
