// The incoming-call card: who is calling (their photo, name, department, position, phone, email, memo),
// or only their IP address when nothing is known, plus answer/decline buttons.
// Used by the desktop's incoming-call window and by the web page's in-page alert.

import { t } from "./i18n.js";
import { icon } from "./icons.js";
import { avatar, h } from "./ui.js";
import { esc, hasInfo, mergeCards, peerKey } from "./util.js";

/** The contact registered for the caller (same address and port, else the only one at that address). */
export function findContact(contacts, call) {
  const same = contacts.filter((c) => (c.host || "").trim().toLowerCase() === String(call.host).toLowerCase());
  return same.find((c) => peerKey(c.host, c.port) === call.key) ?? (same.length === 1 ? same[0] : null);
}

/** What the card shows: contact fields first, the caller's own profile for the rest. */
export function callerInfo(call, contacts) {
  const contact = call.contactId ? contacts.find((c) => c.id === call.contactId) ?? findContact(contacts, call) : findContact(contacts, call);
  const card = mergeCards(contact, call.peer);
  return { contact, card, known: hasInfo(card) };
}

export function incomingCard(call, contacts, { accept, decline }) {
  const { card, known } = callerInfo(call, contacts);
  const lines = [
    ["contacts", [card.department, card.position].filter(Boolean).join(" · ")],
    ["phone", card.phone],
    ["message", card.email],
    ["edit", card.memo],
  ].filter(([, v]) => v);
  const el = h(`<div class="incoming-card ${known ? "" : "address-only"}" data-call="${esc(call.id)}">
      <div class="inc-kind">${icon(call.peerVideo ? "video" : "phone", 18)}<span>${esc(t(call.peerVideo ? "incomingVideo" : "incomingVoice"))}</span></div>
      <div class="inc-person">
        <div class="inc-avatar ringing">${known ? avatar(card, call.key, 84, "big") : `<span class="avatar none big" style="--s:84px">${icon("network", 46)}</span>`}</div>
        <div class="inc-text">
          ${known && card.name ? `<b class="inc-name">${esc(card.name)}</b>` : ""}
          ${lines.map(([i, v]) => `<span class="inc-line">${icon(i, 14)}<span>${esc(v)}</span></span>`).join("")}
          <span class="inc-line inc-addr">${icon("network", 14)}<b>${esc(call.host)}</b></span>
        </div>
      </div>
      <div class="inc-buttons">
        <button class="inc-btn decline" data-act="decline">${icon("hangup", 22)}<span>${esc(t("decline"))}</span></button>
        <button class="inc-btn voice" data-act="voice">${icon("phone", 22)}<span>${esc(t("acceptVoice"))}</span></button>
        <button class="inc-btn video" data-act="video">${icon("video", 22)}<span>${esc(t("acceptVideo"))}</span></button>
      </div>
    </div>`);
  el.querySelector(".inc-buttons").addEventListener("click", (e) => {
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (!act) return;
    el.querySelectorAll(".inc-btn").forEach((b) => (b.disabled = true));
    if (act === "decline") decline();
    else accept(act === "video");
  });
  return el;
}
