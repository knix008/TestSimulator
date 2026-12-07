// Release notes: the issues of one version, written out as a page (Markdown), grouped by issue type.
import { isArchived } from './archive.js';

const done = (project, issue) => project.statuses.find((status) => status.id === issue.statusId)?.category === 'done';

/**
 * The issues fixed in a version, grouped by type in the project's type order. Finished issues come under
 * their type; unfinished ones are listed apart so nothing is missed. Sub-tasks are left out (their parent counts).
 */
export function releaseGroups(project, versionId) {
  const issues = (project.issues || []).filter((issue) => (issue.fixVersionIds || []).includes(versionId) && issue.typeId !== 'subtask');
  const finished = issues.filter((issue) => done(project, issue) || isArchived(issue));
  const open = issues.filter((issue) => !finished.includes(issue));
  const types = project.issueTypes || [];
  const order = (typeId) => { const at = types.findIndex((type) => type.id === typeId); return at < 0 ? types.length : at; };
  const groups = [];
  for (const issue of [...finished].sort((a, b) => order(a.typeId) - order(b.typeId) || String(a.key).localeCompare(String(b.key), undefined, { numeric: true }))) {
    let group = groups.find((item) => item.typeId === issue.typeId);
    if (!group) { group = { typeId: issue.typeId, issues: [] }; groups.push(group); }
    group.issues.push(issue);
  }
  return { groups, open, total: issues.length };
}

/** The release notes as Markdown: a heading, the date, one section per type, then the unfinished issues. */
export function releaseNotes(project, versionId, english = false) {
  const version = (project.versions || []).find((item) => item.id === versionId);
  if (!version) throw new Error('not-found');
  const L = (ko, en) => (english ? en : ko);
  const typeName = (typeId) => {
    const type = (project.issueTypes || []).find((item) => item.id === typeId);
    return (english ? type?.en || type?.ko : type?.ko || type?.en) || type?.name || typeId || L('기타', 'Other');
  };
  const { groups, open, total } = releaseGroups(project, versionId);
  const line = (issue) => `- **${issue.key}** ${issue.summary}`;
  const out = [`# ${L(`${project.name} ${version.name} 릴리스 노트`, `${project.name} ${version.name} release notes`)}`, ''];
  if (version.releaseDate) out.push(`${L('출시일', 'Release date')}: ${String(version.releaseDate).slice(0, 10)}`, '');
  if (version.description) out.push(version.description, '');
  if (!total) out.push(L('이 버전에 넣은 이슈가 없습니다.', 'No issues are in this version.'), '');
  for (const group of groups) out.push(`## ${typeName(group.typeId)} (${group.issues.length})`, '', ...group.issues.map(line), '');
  if (open.length) out.push(`## ${L('아직 끝나지 않은 이슈', 'Not finished yet')} (${open.length})`, '', ...open.map(line), '');
  return out.join('\n').replace(/\n+$/, '\n');
}
