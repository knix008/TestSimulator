// npm run docs: takes the pictures in doc/images from the real program, in both languages,
// with made-up files. Everything it makes outside doc/images is removed again.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { build, launch, root, sleep, until } from "../test/harness.js";

const out = path.join(root, "doc", "images");
const picture = fs.readFileSync(path.join(root, "assets", "icon.png"));
const FILES = {
  ko: { name: "내 파일", folders: ["문서", "사진", "음악", "프로젝트"], files: { "계획 2.txt": 420, "계획 10.txt": 1300, "2026 보고서.pdf": 284000, "예산.xlsx": 48200, "발표 자료.pptx": 921000, "여행.zip": 5200000 }, deep: ["문서/보관/지난 보고서.docx", "프로젝트/시안/보고서 초안.md", "프로젝트/보고서 표지.png"], find: "보고서" },
  en: { name: "My files", folders: ["Documents", "Music", "Pictures", "Projects"], files: { "plan 2.txt": 420, "plan 10.txt": 1300, "2026 report.pdf": 284000, "budget.xlsx": 48200, "slides.pptx": 921000, "travel.zip": 5200000 }, deep: ["Documents/archive/old report.docx", "Projects/drafts/report draft.md", "Projects/report cover.png"], find: "report" },
};

async function shoot(exe, language) {
  const words = FILES[language];
  // Not in a user's folder, because the path is in the picture.
  const base = fs.mkdtempSync(path.join(process.platform === "win32" ? process.env.PUBLIC : os.tmpdir(), "mfe-"));
  const lab = path.join(base, words.name);
  let app;
  try {
    for (const name of words.folders) fs.mkdirSync(path.join(lab, name), { recursive: true });
    for (const [name, size] of Object.entries(words.files)) fs.writeFileSync(path.join(lab, name), Buffer.alloc(size));
    for (const name of [...words.deep, "logo.png"]) {
      fs.mkdirSync(path.dirname(path.join(lab, name)), { recursive: true });
      fs.writeFileSync(path.join(lab, name), name.endsWith(".png") ? picture : "x".repeat(2000));
    }
    app = await launch(exe, { settings: { language, transparency: 0, favorites: [path.join(lab, words.folders[3])] }, windows: [{ tabs: [lab, path.join(lab, words.folders[0])], width: 860, height: 520 }], index: [lab] });
    const page = await app.page("index.html");
    const save = (from, name) => from.shot(path.join(out, `${name}.${language}.png`));
    const ready = (from, selector) => until(() => from.eval((s) => Boolean(document.querySelector(s)), selector), selector);
    await ready(page, ".item");
    await sleep(700);
    await save(page, "main");

    await page.click('[data-word="viewGrid"], [data-word="viewList"]');
    await ready(page, ".item img");
    await sleep(400);
    await save(page, "icons");
    await page.click('[data-word="viewGrid"], [data-word="viewList"]');

    await page.eval((text) => {
      const box = document.querySelector(".search input");
      box.value = text;
      box.dispatchEvent(new Event("input"));
    }, words.find);
    await until(() => page.eval(() => document.querySelectorAll(".item").length === 4), "four hits");
    await sleep(300);
    await save(page, "search");
    await page.click(".search .clear");
    await until(() => page.eval(() => document.querySelectorAll(".item").length > 6), "the folder again");

    await page.click(".item:nth-child(7) .name");
    await page.click(".item:nth-child(7) .name", { button: "right" });
    const menu = await app.page("menu.html");
    await ready(menu, "[data-id=properties]");
    await sleep(300);
    await save(menu, "menu");
    await menu.key("Escape");

    page.invoke("open_popup", { kind: "settings", spec: {} }).catch(() => {});
    const settings = await app.page("popup.html", { fresh: true });
    for (const tab of ["general", "look", "files", "searchTab"]) {
      await settings.click(`[data-page="${tab}"][role=tab]`);
      await sleep(400);
      await save(settings, `settings-${tab === "searchTab" ? "search" : tab}`);
    }
  } finally {
    await app?.quit();
    await app?.clean();
    fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

fs.mkdirSync(out, { recursive: true });
const exe = await build();
for (const language of ["ko", "en"]) await shoot(exe, language);
console.log(fs.readdirSync(out).join("\n"));
process.exit(0);
