// The one menu window. It is filled and measured while hidden, then Rust shows it.
import { invoke, on } from "./core/api.js";
import { t } from "./core/i18n.js";
import { forTray } from "./explorer/menus.js";
import { el } from "./ui/dom.js";
import { color } from "./ui/icons.js";
import { applyLook } from "./ui/look.js";

// Tray commands have ids of their own; these are their words.
const WORDS = { show: "showWindows", hide: "hideWindows", "new-window": "newWindow" };
const word = (id) => t(WORDS[id] ?? id);
const pick = (id) => invoke("menu_pick", { id });

function build({ strip, items }) {
  return el(
    "div.menu-box",
    { role: "menu" },
    strip.length > 0 && el("div.strip", {}, strip.map(({ id, icon }) => el("button.strip-btn", { type: "button", title: word(id), "aria-label": word(id), data: { id }, html: color(icon) }))),
    strip.length > 0 && items.length > 0 && el("div.menu-line"),
    items.map((item) =>
      item === "-"
        ? el("div.menu-line")
        : el(
            "button.menu-item",
            { type: "button", role: item.checked === undefined ? "menuitem" : "menuitemcheckbox", "aria-checked": item.checked, data: { id: item.id } },
            el("span.menu-icon", { html: color(item.icon) }),
            el("span.menu-word", {}, word(item.id)),
            item.checked && el("span.menu-check", {}, "✓"),
            item.key && el("span.menu-key", {}, item.key),
          ),
    ),
  );
}

async function show() {
  const spec = await invoke("menu_spec");
  if (!spec) return;
  applyLook(spec.settings, { opaque: true });
  const box = build(spec.menu.tray ? forTray() : spec.menu);
  document.body.replaceChildren(box);
  await invoke("menu_fit", { width: box.offsetWidth, height: box.offsetHeight });
}

document.addEventListener("click", (event) => {
  const id = event.target.closest("[data-id]")?.dataset.id;
  if (id) pick(id);
});
document.addEventListener("contextmenu", (event) => event.preventDefault());
document.addEventListener("keydown", (event) => {
  const buttons = [...document.querySelectorAll("[data-id]")];
  const at = buttons.indexOf(document.activeElement);
  const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
  if (event.key === "Escape") pick(null);
  if (step) buttons[at < 0 ? (step > 0 ? 0 : buttons.length - 1) : (at + step + buttons.length) % buttons.length]?.focus();
  if (step || event.key === "Escape") event.preventDefault();
});
await on("menu", show);
show();
