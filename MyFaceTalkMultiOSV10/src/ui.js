// DOM building blocks: avatars, toasts, dialogs, context menus, icon drop-downs, steppers, switches.

import { icon } from "./icons.js";
import { t } from "./i18n.js";
import { avatarColors, esc, initials } from "./util.js";

export function h(html) {
  const tpl = document.createElement("template");
  tpl.innerHTML = html.trim();
  return tpl.content.firstElementChild;
}

/** Photo, else initials on a colour, else a person icon. */
export function avatar(card, seed, size = 40, cls = "") {
  if (card?.photo) return `<span class="avatar ${cls}" style="--s:${size}px"><img src="${esc(card.photo)}" alt=""></span>`;
  const letters = initials(card?.name);
  const [a, b] = avatarColors(seed || card?.name || "");
  if (!letters) return `<span class="avatar none ${cls}" style="--s:${size}px">${icon("user", Math.round(size * 0.62))}</span>`;
  return `<span class="avatar ${cls}" style="--s:${size}px;background:linear-gradient(145deg,${a},${b})"><b>${esc(letters)}</b></span>`;
}

let toastHost;
export function toast(text, kind = "info", ms = 3200) {
  toastHost ??= document.body.appendChild(h(`<div class="toasts"></div>`));
  const names = { info: "info", ok: "check", warn: "bell", error: "close" };
  const el = h(`<div class="toast ${kind}">${icon(names[kind] ?? "info", 18)}<span>${esc(text)}</span></div>`);
  toastHost.appendChild(el);
  setTimeout(() => el.classList.add("out"), ms);
  setTimeout(() => el.remove(), ms + 400);
}

/**
 * Puts text on the system clipboard, so other programs can paste it. The async Clipboard API needs a
 * secure context (the desktop app and localhost); the web version on a LAN address is plain http,
 * so there it falls back to a hidden text box and the copy command (which works inside a click).
 */
export async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to the copy command */
  }
  const box = document.createElement("textarea");
  box.value = text;
  box.setAttribute("readonly", "");
  box.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
  const focused = document.activeElement;
  document.body.appendChild(box);
  box.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  box.remove();
  focused?.focus?.();
  return ok;
}

/** An address (or other short text) that copies itself when clicked; see the click handler in app.js. */
export function copyable(text, tag = "b") {
  return `<${tag} class="copyable" data-copy="${esc(text)}" role="button" tabindex="0" title="${esc(t("clickToCopy"))}">${esc(text)}</${tag}>`;
}

/** Clicking (or Enter/Space on) any [data-copy] element copies its text and says so. Once per page. */
export function installCopyHandler() {
  const copyFrom = async (el) => {
    const ok = await copyText(el.dataset.copy);
    toast(ok ? `${t("copied")} ${el.dataset.copy}` : t("copyFailed"), ok ? "ok" : "error", 2000);
  };
  addEventListener(
    "click",
    (e) => {
      const el = e.target.closest?.("[data-copy]");
      if (!el) return;
      e.stopPropagation();
      copyFrom(el);
    },
    true,
  );
  addEventListener("keydown", (e) => {
    const el = (e.key === "Enter" || e.key === " ") && e.target.closest?.("[data-copy]");
    if (!el) return;
    e.preventDefault();
    copyFrom(el);
  });
}

/**
 * A modal dialog. `buttons`: [{ label, icon, kind: "primary"|"danger"|"", onClick }] — onClick may
 * return false (or a promise of false) to keep the dialog open. Escape and the × close it.
 */
export function dialog({ title, iconName, body, buttons = [], width = 460, onClose, cls = "" }) {
  const back = h(`<div class="modal-back"></div>`);
  const box = h(`<div class="modal ${cls}" role="dialog" aria-modal="true" style="width:min(${width}px, calc(100vw - 32px))">
      <header class="modal-head">${icon(iconName ?? "info", 20)}<h2>${esc(title)}</h2>
        <button class="icon-btn close" title="${esc(t("close"))}">${icon("close", 16)}</button></header>
      <div class="modal-body"></div>
      <footer class="modal-foot"></footer>
    </div>`);
  back.appendChild(box);
  if (typeof body === "string") box.querySelector(".modal-body").innerHTML = body;
  else if (body) box.querySelector(".modal-body").appendChild(body);
  const foot = box.querySelector(".modal-foot");
  if (!buttons.length) foot.remove();
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    back.remove();
    document.removeEventListener("keydown", onKey, true);
    onClose?.();
  };
  const onKey = (e) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      close();
    }
  };
  for (const b of buttons) {
    const el = h(`<button class="btn ${b.kind ?? ""}">${icon(b.icon ?? "check", 16)}<span>${esc(b.label)}</span></button>`);
    el.addEventListener("click", async () => {
      el.disabled = true;
      try {
        const keep = await b.onClick?.();
        if (keep !== false) close();
      } finally {
        el.disabled = false;
      }
    });
    foot.appendChild(el);
  }
  box.querySelector(".close").addEventListener("click", close);
  back.addEventListener("mousedown", (e) => {
    if (e.target === back) close();
  });
  document.addEventListener("keydown", onKey, true);
  document.body.appendChild(back);
  requestAnimationFrame(() => box.querySelector("input:not([type=file]),textarea,select,.btn.primary")?.focus());
  return { el: box, close };
}

export function confirmBox(text, { okLabel, okIcon = "check", danger = false } = {}) {
  return new Promise((resolve) => {
    let answer = false;
    dialog({
      title: t("appName"),
      iconName: danger ? "trash" : "info",
      body: `<p class="confirm-text">${esc(text)}</p>`,
      width: 400,
      buttons: [
        { label: t("cancel"), icon: "close" },
        { label: okLabel ?? t("ok"), icon: okIcon, kind: danger ? "danger" : "primary", onClick: () => (answer = true) },
      ],
      onClose: () => resolve(answer),
    });
  });
}

let openMenu = null;
export function closeMenu() {
  openMenu?.remove();
  openMenu = null;
}

/** Context menu at (x, y). Items: { icon, label, onClick, danger, disabled } or "-" for a line. */
export function contextMenu(x, y, items) {
  closeMenu();
  const menu = h(`<div class="menu" role="menu"></div>`);
  for (const item of items) {
    if (item === "-") {
      menu.appendChild(h(`<div class="menu-sep"></div>`));
      continue;
    }
    const el = h(`<button class="menu-item ${item.danger ? "danger" : ""}" role="menuitem" ${item.disabled ? "disabled" : ""}>${icon(item.icon, 18)}<span>${esc(item.label)}</span></button>`);
    el.addEventListener("click", () => {
      closeMenu();
      item.onClick?.();
    });
    menu.appendChild(el);
  }
  document.body.appendChild(menu);
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(4, Math.min(x, innerWidth - r.width - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(y, innerHeight - r.height - 4))}px`;
  openMenu = menu;
  menu.querySelector(".menu-item:not([disabled])")?.focus();
}

addEventListener("mousedown", (e) => {
  if (openMenu && !openMenu.contains(e.target)) closeMenu();
  for (const list of document.querySelectorAll(".select-list")) {
    if (!list.parentElement.contains(e.target)) list.parentElement.classList.remove("open");
  }
});
addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    closeMenu();
    for (const s of document.querySelectorAll(".select.open")) s.classList.remove("open");
  }
});
addEventListener("blur", closeMenu);

/** A drop-down whose button and options all carry icons. options: [{ value, label, icon }]. */
export function iconSelect({ value, options, onChange, title = "", cls = "" }) {
  const el = h(`<div class="select ${cls}" title="${esc(title)}">
      <button type="button" class="select-btn"><span class="select-current"></span>${icon("chevron", 14, "chev")}</button>
      <div class="select-list" role="listbox"></div></div>`);
  let current = value;
  let opts = options;
  const render = () => {
    const chosen = opts.find((o) => o.value === current) ?? opts[0];
    el.querySelector(".select-current").innerHTML = chosen ? `${icon(chosen.icon, 18)}<span>${esc(chosen.label)}</span>` : "";
    const list = el.querySelector(".select-list");
    list.innerHTML = "";
    for (const o of opts) {
      const item = h(`<button type="button" class="select-item ${o.value === current ? "on" : ""}" role="option">${icon(o.icon, 18)}<span>${esc(o.label)}</span></button>`);
      item.addEventListener("click", () => {
        el.classList.remove("open");
        if (o.value !== current) {
          current = o.value;
          render();
          onChange?.(o.value);
        }
      });
      list.appendChild(item);
    }
  };
  el.querySelector(".select-btn").addEventListener("click", () => {
    const opening = !el.classList.contains("open");
    for (const s of document.querySelectorAll(".select.open")) s.classList.remove("open");
    if (!opening) return;
    el.classList.add("open");
    // A fixed list escapes containers that clip (the toolbar); it opens upwards when there is no room below.
    const r = el.getBoundingClientRect();
    const list = el.querySelector(".select-list");
    const width = Math.max(r.width, list.scrollWidth);
    list.style.width = `${width}px`;
    list.style.left = `${Math.max(4, Math.min(r.right - width, innerWidth - width - 4))}px`;
    const up = r.bottom + list.offsetHeight + 8 > innerHeight && r.top > list.offsetHeight;
    list.style.top = up ? `${r.top - list.offsetHeight - 4}px` : `${r.bottom + 4}px`;
  });
  el.setValue = (v) => {
    current = v;
    render();
  };
  el.setOptions = (list, v = current) => {
    opts = list;
    current = v;
    render();
  };
  el.value = () => current;
  render();
  return el;
}

/** − value unit + ; typing a number works too. `slider`: a slide bar between − and the value. */
export function stepper({ value, min, max, step = 1, unit = "", onChange, width = 72, slider = false }) {
  const el = h(`<div class="stepper${slider ? " with-slider" : ""}">
      <button type="button" class="step minus" aria-label="-">−</button>
      ${slider ? `<input type="range" class="step-slider" min="${min}" max="${max}" step="${step}">` : ""}
      <span class="step-box" style="width:${width}px"><input type="text" inputmode="numeric"><i>${esc(unit)}</i></span>
      <button type="button" class="step plus" aria-label="+">+</button></div>`);
  const input = el.querySelector(".step-box input");
  const range = el.querySelector(".step-slider");
  const paint = () => {
    if (!range) return;
    range.value = String(v);
    range.style.setProperty("--fill", `${((v - min) / (max - min || 1)) * 100}%`);
  };
  let v = value;
  const set = (next, fire = true) => {
    const n = Math.min(max, Math.max(min, Math.round(Number(next) / step) * step));
    if (!Number.isFinite(n)) {
      input.value = String(v);
      return paint();
    }
    const changed = n !== v;
    v = n;
    input.value = String(v);
    paint();
    if (changed && fire) onChange?.(v);
  };
  // Dragging shows the value as it moves; the change is saved when the bar is let go.
  range?.addEventListener("input", () => {
    input.value = range.value;
    range.style.setProperty("--fill", `${((Number(range.value) - min) / (max - min || 1)) * 100}%`);
  });
  range?.addEventListener("change", () => set(range.value));
  el.querySelector(".minus").addEventListener("click", () => set(v - step));
  el.querySelector(".plus").addEventListener("click", () => set(v + step));
  input.addEventListener("change", () => set(input.value));
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowUp") set(v + step);
    if (e.key === "ArrowDown") set(v - step);
  });
  el.value = () => v;
  el.setValue = (n) => set(n, false);
  set(value, false);
  return el;
}

export function toggle({ checked, label, iconName, onChange }) {
  const el = h(`<label class="switch-row">${iconName ? icon(iconName, 18) : ""}<span class="switch-label">${esc(label)}</span>
      <input type="checkbox" ${checked ? "checked" : ""}><span class="switch"></span></label>`);
  const input = el.querySelector("input");
  input.addEventListener("change", () => onChange?.(input.checked));
  el.value = () => input.checked;
  el.setValue = (on) => (input.checked = !!on);
  return el;
}
