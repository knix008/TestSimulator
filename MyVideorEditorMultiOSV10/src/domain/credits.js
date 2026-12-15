// Attribution of media taken from free online media: who made it, under which license, and where it
// came from. A media item keeps it as `media.credit`; the credits text lists every credit of a project.

const text = (value, max = 300) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const link = (value) => {
  const s = text(value, 2000);
  return /^https?:\/\//i.test(s) ? s : '';
};

/** A credit read from a file (or null): only known fields, only http(s) links. */
export function normalizeCredit(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const credit = {
    title: text(raw.title), creator: text(raw.creator), creatorUrl: link(raw.creatorUrl), license: text(raw.license, 80), licenseUrl: link(raw.licenseUrl),
    source: text(raw.source, 120), url: link(raw.url),
  };
  return credit.title || credit.creator || credit.license || credit.url ? credit : null;
}

/** The site of a link, for people to read ("flickr.com"). */
export function siteOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

/**
 * One line of attribution: "Title" by Creator, License, source (link). `words` gives the joining words
 * in the UI language: { by, untitled, unknown }.
 */
export function creditLine(credit, words = {}) {
  if (!credit) return '';
  const by = words.by ?? 'by';
  const parts = [`“${credit.title || words.untitled || 'Untitled'}”`];
  parts[0] += ` ${by} ${credit.creator || words.unknown || 'unknown'}`;
  if (credit.license) parts.push(credit.license);
  const where = credit.url || credit.source;
  if (where) parts.push(where);
  return parts.join(' · ');
}

/** Every credit of the project's media (once each), as lines; empty when there are none. */
export function projectCredits(project, words = {}) {
  const seen = new Set();
  const lines = [];
  for (const m of project?.media ?? []) {
    if (!m.credit) continue;
    const line = creditLine(m.credit, words);
    if (line && !seen.has(line)) { seen.add(line); lines.push(line); }
  }
  return lines;
}

/** The tooltip of a media item with a credit. */
export function creditTip(credit, words = {}) {
  if (!credit) return '';
  return [
    `${words.creator ?? 'Creator'}: ${credit.creator || words.unknown || 'unknown'}`,
    `${words.license ?? 'License'}: ${credit.license || words.unknown || 'unknown'}`,
    credit.url || credit.source,
  ].filter(Boolean).join('\n');
}
