// Documents for the examples: a few kept in Documents (shared with the company, one private), linked from the
// example's project and one of its issues, and a file the project keeps itself — so Documents and a project's
// Documents & files show how they work together.
import { createDocument, shareDocument } from './documents.js';
import { linkToProject } from './links.js';
import { nowIso, uid } from './util.js';

const text = (lang, ko, en) => (lang === 'en' ? en : ko);

/** A small text file as a data URL (UTF-8). */
function textFile(name, body) {
  const bytes = new TextEncoder().encode(body);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const base64 = typeof btoa === 'function' ? btoa(binary) : Buffer.from(bytes).toString('base64');
  return { name, mime: 'text/plain', size: bytes.length, data: `data:text/plain;base64,${base64}` };
}

export function addSampleDocuments(ws, project, { lang = 'ko', author = 'u1', issueId = '' } = {}) {
  const name = project.name;
  const kickoff = createDocument(ws, {
    templateId: 'meeting',
    lang,
    title: text(lang, `${name} 시작 회의록`, `${name} kick-off notes`),
    body: text(lang,
      `## 참석자\n\n- 과제 책임자, 개발, 품질\n\n## 안건\n\n- 범위와 일정\n- 역할 나누기\n\n## 결정\n\n- 2주 단위로 일합니다.\n- 문서는 '문서'에 두고 과제에서는 링크합니다.\n\n## 할 일\n\n- 일정 초안 만들기\n- 첫 스프린트 계획`,
      `## Attendees\n\n- Project lead, development, quality\n\n## Agenda\n\n- Scope and schedule\n- Who does what\n\n## Decisions\n\n- We work in two-week cycles.\n- Documents live in Documents; the project links them.\n\n## Actions\n\n- Draft the schedule\n- Plan the first sprint`),
  }, author);
  shareDocument(ws, kickoff.id, 'company', author);
  const spec = createDocument(ws, {
    templateId: 'spec',
    lang,
    title: text(lang, `${name} 기능 명세`, `${name} specification`),
    body: text(lang,
      `## 목적\n\n이 과제가 사용자에게 주는 것을 한 문단으로 적습니다.\n\n## 범위\n\n- 포함: 핵심 화면과 흐름\n- 제외: 다음 단계의 기능\n\n## 요구 사항\n\n| 번호 | 내용 | 우선순위 |\n| --- | --- | --- |\n| R1 | 사용자가 로그인한다 | 높음 |\n| R2 | 사용자가 목록에서 찾는다 | 보통 |\n\n## 확인 방법\n\n- 테스트 케이스로 확인합니다.`,
      `## Purpose\n\nOne paragraph on what this project gives its users.\n\n## Scope\n\n- In: the main screens and flows\n- Out: features of the next phase\n\n## Requirements\n\n| No. | What | Priority |\n| --- | --- | --- |\n| R1 | A user signs in | High |\n| R2 | A user finds an item in the list | Medium |\n\n## How we check\n\n- With test cases.`),
  }, author);
  shareDocument(ws, spec.id, 'company', author);
  const note = createDocument(ws, {
    templateId: 'weekly',
    lang,
    title: text(lang, '내 주간 메모', 'My weekly note'),
  }, author);
  // The project links the shared documents (a private note stays the author's, unlinked).
  linkToProject(ws, project.id, { kind: 'doc', refId: kickoff.id }, author);
  linkToProject(ws, project.id, { kind: 'doc', refId: spec.id }, author);
  if (issueId) linkToProject(ws, project.id, { kind: 'doc', refId: spec.id, issueId }, author);
  // A file the project keeps itself.
  const file = textFile(text(lang, '출시-점검표.txt', 'release-checklist.txt'), text(lang,
    '출시 점검표\n- 테스트 통과\n- 문서 갱신\n- 배포 승인\n',
    'Release checklist\n- Tests pass\n- Documents updated\n- Release approved\n'));
  project.files = Array.isArray(project.files) ? project.files : [];
  project.files.push({ id: uid('f'), ...file, by: author, created: nowIso() });
  return { kickoff, spec, note };
}
