// Adding an example (or another workspace) to the open workspace instead of replacing it, so the start page
// and the project list keep every project that was opened. What is already there stays as it is:
//   people   — the same person (e-mail, else login) is the one already there; others join;
//   teams    — a team with the same name is the one already there (its new members join it); others join;
//   company  — the incoming company workspace's pages join the company workspace already there;
//   projects, page workspaces, pages, documents, work calendars — join, with a fresh id where one is taken.
// A project whose key is taken gets the next free key (SHOP → SHOP2) and its issue keys follow.
import { uid } from './util.js';

const lower = (value) => String(value || '').trim().toLowerCase();

/** The incoming projects already in `ws` (same key and name): opening them again adds nothing. */
export function alreadyOpen(ws, incoming) {
  const projects = incoming.projects || [];
  return projects.length > 0 && projects.every((project) => (ws.projects || []).some((item) => item.key === project.key && item.name === project.name));
}

/**
 * Merges `incoming` into `ws` (changed in place) and returns the ids of the projects that were added.
 * `meId` is the signed-in person: the incoming person with their login becomes them.
 */
export function mergeWorkspace(ws, incoming, { meId = '' } = {}) {
  const next = structuredClone(incoming);
  const map = new Map();
  const taken = new Set();
  for (const key of ['users', 'teams', 'groups', 'projects', 'spaces', 'articles', 'documents', 'calendars']) {
    for (const item of ws[key] || []) if (item?.id) taken.add(item.id);
  }
  const fresh = (id, prefix) => {
    if (!taken.has(id)) { taken.add(id); return id; }
    const made = uid(prefix);
    taken.add(made);
    map.set(id, made);
    return made;
  };

  // People.
  const me = (ws.users || []).find((user) => user.id === meId);
  const joinUsers = [];
  for (const user of next.users || []) {
    const same = (me && lower(user.login) && lower(user.login) === lower(me.login) ? me : null)
      || (ws.users || []).find((item) => !item.deleted && lower(user.email) && lower(item.email) === lower(user.email))
      || (ws.users || []).find((item) => !item.deleted && lower(user.login) && lower(item.login) === lower(user.login));
    if (same) { if (same.id !== user.id) map.set(user.id, same.id); continue; }
    fresh(user.id, 'u');
    joinUsers.push(user);
  }

  // Teams (ws.groups is the older name of the same list).
  const joinTeams = [];
  const teamMembers = [];
  for (const team of next.teams || []) {
    const same = (ws.teams || []).find((item) => lower(item.name) === lower(team.name));
    if (same) { if (same.id !== team.id) map.set(team.id, same.id); teamMembers.push([same, team.members || []]); continue; }
    fresh(team.id, 'team');
    joinTeams.push(team);
  }

  // Page workspaces: the company one is shared; team ones follow their team.
  const joinSpaces = [];
  for (const space of next.spaces || []) {
    const scope = space.scope || 'company';
    const same = scope === 'company' ? (ws.spaces || []).find((item) => (item.scope || 'company') === 'company') : null;
    if (same) { if (same.id !== space.id) map.set(space.id, same.id); continue; }
    fresh(space.id, 'sp');
    joinSpaces.push(space);
  }

  // Everything else simply joins.
  const join = (key, prefix) => (next[key] || []).map((item) => { if (item?.id) fresh(item.id, prefix); return item; });
  const joinProjects = join('projects', 'p');
  const joinArticles = join('articles', 'kb');
  const joinDocuments = join('documents', 'doc');
  const joinCalendars = (next.calendars || []).filter((calendar) => {
    const same = (ws.calendars || []).find((item) => item.name === calendar.name);
    if (same) { if (same.id !== calendar.id) map.set(calendar.id, same.id); return false; }
    fresh(calendar.id, 'cal');
    return true;
  });

  // Every reference to a changed id follows it (ids are whole JSON strings).
  const rewrite = (value) => {
    if (!map.size) return value;
    let text = JSON.stringify(value);
    for (const [from, to] of map) text = text.split(JSON.stringify(from)).join(JSON.stringify(to));
    return JSON.parse(text);
  };
  const add = (key, list) => { if (list.length) ws[key] = [...(ws[key] || []), ...rewrite(list)]; };

  add('users', joinUsers);
  add('teams', joinTeams);
  for (const [team, members] of teamMembers) {
    team.members = team.members || [];
    for (const member of rewrite(members)) if (!team.members.some((item) => item.userId === member.userId)) team.members.push(member);
  }
  add('spaces', joinSpaces);
  add('articles', joinArticles);
  add('documents', joinDocuments);
  add('calendars', joinCalendars);

  // Projects last: a taken key becomes the next free one, and the project's issue keys follow it.
  const added = [];
  for (const project of rewrite(joinProjects)) {
    const keys = new Set((ws.projects || []).map((item) => item.key));
    if (keys.has(project.key)) {
      const old = project.key;
      let n = 2;
      while (keys.has(`${old}${n}`)) n += 1;
      project.key = `${old}${n}`;
      for (const issue of project.issues || []) if (String(issue.key || '').startsWith(`${old}-`)) issue.key = `${project.key}-${issue.key.slice(old.length + 1)}`;
    }
    ws.projects = [...(ws.projects || []), project];
    added.push(project.id);
  }
  return added;
}
