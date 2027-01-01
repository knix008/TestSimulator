// Is a signer's certificate still valid? The PDF core (crates/pdfcore/src/revoke.rs) weighs the evidence
// — in the file, in the signature, from the authorities — and says what it would still like to ask; this
// fetches it and lets the core look again. On the desktop the app fetches (src-tauri/src/pkifetch.rs);
// in a browser the page does, and most authorities do not answer pages of other sites: then the panel
// says what could not be checked. Nothing is ever taken as good because nobody answered.
// Also here: time stamps for the web build, which has to fetch them itself.
import { escapeHtml } from '../ui/dom.js';
import { t } from '../i18n.js';
import * as native from '../platform/native.js';

/** The reason a page cannot fetch `url`, as a word the panel explains. */
const blocked = (url) => (location.protocol === 'https:' && /^http:/i.test(url) && !/^http:\/\/(localhost|127\.0\.0\.1)[:/]/i.test(url) ? 'mixedContent' : null);

async function browserFetch(url) {
  const why = blocked(url);
  if (why) throw new Error(why);
  let response;
  try { response = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(15000) }); } catch (error) {
    if (error?.name === 'TimeoutError') throw new Error('timeout');
    // The browser does not tell a refused page from a server that is not there.
    throw new Error(navigator.onLine === false ? 'offline' : 'crossOrigin');
  }
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return native.toBase64(new Uint8Array(await response.arrayBuffer()));
}

/** One question to an authority → the answer in base64. */
async function ask(need) {
  if (native.desktop) return native.invokeCommand('pki_fetch', { url: need.url, request: need.request ?? null });
  // A question in the address needs no permission beforehand, as one with a body would.
  if (need.kind === 'ocsp') return browserFetch(`${need.url.replace(/\/$/, '')}/${encodeURIComponent(need.request)}`);
  return browserFetch(need.url);
}

const needsOf = (list) => {
  const all = list.flatMap((s) => [...(s.revocation?.needs ?? []), ...(s.timestamp?.revocation?.needs ?? [])]);
  return [...new Map(all.map((n) => [`${n.kind} ${n.url} ${n.about}`, n])).values()];
};
const now = () => Math.floor(Date.now() / 1000);

/**
 * The signatures of a document, checked: pdf.signatures, then the questions it has, until none is left.
 * network: ask the authorities. early(list) gets the first answer while they are still being asked.
 */
export async function checkSignatures(core, id, { trusted = [], network = true, early } = {}) {
  const look = () => core('pdf.signatures', { id, trusted, network, time: now(), seed: native.toBase64(crypto.getRandomValues(new Uint8Array(32))) });
  let list = await look();
  for (let round = 0; network && round < 8; round += 1) {
    const needs = needsOf(list);
    if (!needs.length) break;
    if (round === 0) early?.(list);
    await Promise.all(needs.map(async (need) => {
      let reply;
      try { reply = { data: await ask(need) }; } catch (error) { reply = { error: String(error?.message ?? error).slice(0, 200) }; }
      await core('pdf.revocationAdd', { ...need, ...reply, time: now() });
    }));
    list = await look();
  }
  return list;
}

/** Puts the certificates and answers the checks rested on into the file → { added, doc }. */
export async function keepValidation(core, id, { trusted = [], network = true } = {}) {
  await checkSignatures(core, id, { trusted, network });
  return core('pdf.ltvAdd', { id, trusted, network, time: now() });
}

// ───────────────────────── what the panel shows

const reason = (detail) => t(`pdf.rev.net.${detail}`, null, detail);

/** An ISO time in the clock of this computer; a time without a zone is shown as it was written. */
export function localTime(iso) {
  const text = String(iso ?? '');
  const d = new Date(text);
  if (!/(Z|[+-]\d\d:?\d\d)$/.test(text) || Number.isNaN(d.getTime())) return text.replace('T', ' ').slice(0, 19);
  const two = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
}

/** Why a certificate path was not accepted, in the language of the screen. */
const TRUST = {
  'a certificate cannot be read': 'unreadable',
  'self-signed certificate that is not trusted': 'selfSigned',
  'the root certificate is not trusted': 'root',
  "the issuer's certificate is missing": 'missing',
  'a certificate was not valid at the time of signing': 'time',
  'a certificate has been revoked': 'revoked',
};
export const trustText = (problem) => (TRUST[problem] ? t(`pdf.sig.why.${TRUST[problem]}`) : problem);

export function problemText(p) {
  const text = t(`pdf.rev.why.${p.code}`, null, p.code);
  const detail = p.code === 'network' ? reason(p.detail) : '';
  const host = p.url ? p.url.replace(/^[a-z]+:\/\//i, '').split('/')[0] : '';
  return `${text}${detail ? `: ${detail}` : ''}${host ? ` (${host})` : ''}`;
}

const nameOf = (subject) => /(?:^|,\s*)CN=([^,]+)/i.exec(subject ?? '')?.[1] ?? subject ?? '';

/** The summary of a revocation check: { state: good | warn | bad | none, text }. */
export function revocationSummary(rev, busy) {
  if (!rev || (rev.status === 'none' && !rev.needs?.length)) return { state: 'none', text: t('pdf.rev.none') };
  if (busy && rev.needs?.length) return { state: 'none', text: t('pdf.rev.asking') };
  return { state: { good: 'good', revokedLater: 'warn', unknown: 'warn', revoked: 'bad' }[rev.status] ?? 'none', text: t(`pdf.rev.status.${rev.status}`) };
}

/** One entry for each certificate of the path: what is known about it, from whom, and why not more. */
export function revocationDetails(rev) {
  return (rev?.certs ?? []).map((c) => {
    const facts = [
      c.revokedAt ? t('pdf.rev.revokedAt', { time: localTime(c.revokedAt) }) : '',
      c.reason !== undefined && c.reason !== null ? t(`pdf.rev.reason.${c.reason}`, null, '') : '',
      c.kind ? t('pdf.rev.source', { kind: t(`pdf.rev.kind.${c.kind}`), origin: t(`pdf.rev.origin.${c.origin}`) }) : '',
      c.thisUpdate ? t('pdf.rev.asOf', { time: localTime(c.thisUpdate) }) : '',
    ].filter(Boolean);
    const whys = [...new Set((c.status === 'good' ? [] : c.problems ?? []).map(problemText))];
    return `<li class="${c.status}"><b>${escapeHtml(t(`pdf.rev.role.${c.role}`))}: ${escapeHtml(nameOf(c.subject))}</b><span>${escapeHtml([t(`pdf.rev.cert.${c.status}`), ...facts].join(' · '))}</span>${whys.map((w) => `<span class="why">${escapeHtml(w)}</span>`).join('')}</li>`;
  }).join('');
}

// ───────────────────────── time stamps in the web build

/** Asks a time-stamp server from the page: possible only where the server permits other sites. */
export async function fetchTimestamp(url, request) {
  if (blocked(url)) throw new Error(t('pdf.sign.timestampMixed'));
  let response;
  try {
    response = await fetch(url, { method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(30000), headers: { 'Content-Type': 'application/timestamp-query' }, body: native.fromBase64(request) });
  } catch (error) {
    throw new Error(t(error?.name === 'TimeoutError' ? 'pdf.sign.timestampTimeout' : 'pdf.sign.timestampBlocked'));
  }
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return native.toBase64(new Uint8Array(await response.arrayBuffer()));
}
