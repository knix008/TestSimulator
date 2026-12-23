/** The areas and sites as the pages use them; the lists themselves are in catalog.js. */
import catalog from "./catalog.js";

export const AREAS = catalog.areas;
export const AREA_IDS = AREAS.map((area) => area.id);
export const NEWS_AREAS = AREAS.filter((area) => area.kind === "news").map((area) => area.id);

/** The news areas by the group they are shown under in Settings: [[group, [area, …]], …]. */
export const NEWS_GROUPS = [...new Set(AREAS.map((area) => area.group).filter(Boolean))].map((group) => [group, AREAS.filter((area) => area.group === group).map((area) => area.id)]);

export const SITES = catalog.sites;
export const SITE_IDS = SITES.map((site) => site.id);

export function findArea(id) {
  return AREAS.find((area) => area.id === id) || null;
}

export function findSite(id) {
  return SITES.find((site) => site.id === id) || null;
}

export function siteName(id, language) {
  const site = findSite(id);
  return site ? site.name[language === "en" ? "en" : "ko"] : String(id || "");
}

/** The sites that cover an area, in the order their headlines are dealt out. */
export function sitesFor(area) {
  return SITES.filter((site) => site.areas[area]);
}
