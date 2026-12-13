// The sample vaults of the start page: small, linked note collections that show the features
// (links, embeds, properties, tags, callouts, math, diagrams, tasks, queries, canvas, daily notes,
// templates). Each builds { name, files: { path: text } } in Korean or English.

import { MORE_SAMPLES } from './samples-more.js';
import { sampleCover } from './sampleart.js';

export const SAMPLE_VAULTS = [
  { id: 'guide', icon: 'sample', ko: ['기능 둘러보기', '링크·임베드·콜아웃·수식·다이어그램·캔버스'], en: ['Feature tour', 'Links, embeds, callouts, math, diagrams, canvas'] },
  { id: 'zettel', icon: 'unique', ko: ['제텔카스텐', '짧은 생각 노트를 링크로 엮기'], en: ['Zettelkasten', 'Short idea notes woven by links'] },
  { id: 'project', icon: 'tasks', ko: ['프로젝트 관리', '할 일·회의록·결정 기록'], en: ['Project notes', 'Tasks, meeting notes, decisions'] },
  { id: 'journal', icon: 'daily', ko: ['일기와 데일리 노트', '날짜별 노트와 템플릿'], en: ['Journal and daily notes', 'Notes by date with templates'] },
  { id: 'research', icon: 'searchPane', ko: ['연구 노트', '논문 요약·개념 지도·인용'], en: ['Research notes', 'Paper summaries, concept map, quotes'] },
  { id: 'study', icon: 'mathBlock', ko: ['공부 노트', '수식·코드·암기 카드'], en: ['Study notes', 'Math, code, flash cards'] },
  ...MORE_SAMPLES.map(({ id, icon, ko, en }) => ({ id, icon, ko, en })),
];

const pad = (n) => String(n).padStart(2, '0');
const isoDay = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return d; };

// A small PNG (a blue square with a white note) so the image embeds have something to show.
const SAMPLE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180" viewBox="0 0 320 180">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3b82f6"/><stop offset="1" stop-color="#8b5cf6"/></linearGradient></defs>
<rect width="320" height="180" rx="16" fill="url(#g)"/><rect x="104" y="34" width="112" height="112" rx="10" fill="#fff" opacity="0.95"/>
<path d="M124 64h72M124 86h72M124 108h48" stroke="#3b82f6" stroke-width="8" stroke-linecap="round"/></svg>`;

function guide(L) {
  const ko = L === 'ko';
  const canvas = {
    nodes: [
      { id: 'n1', type: 'text', x: -380, y: -140, width: 260, height: 120, color: '4', text: ko ? '# 캔버스\n카드를 끌어 옮기고, 가장자리 점을 끌어 연결하세요.' : '# Canvas\nDrag cards to move them; drag the side dots to connect.' },
      { id: 'n2', type: 'file', file: ko ? '시작하기.md' : 'Start here.md', x: -40, y: -160, width: 320, height: 240 },
      { id: 'n3', type: 'file', file: 'attachments/sample.svg', x: 340, y: -120, width: 240, height: 140 },
      { id: 'n4', type: 'link', url: 'https://example.com', x: -380, y: 60, width: 260, height: 90 },
      { id: 'g1', type: 'group', label: ko ? '그룹' : 'Group', x: -400, y: -180, width: 300, height: 350 },
    ],
    edges: [
      { id: 'e1', fromNode: 'n1', fromSide: 'right', toNode: 'n2', toSide: 'left', toEnd: 'arrow', label: ko ? '읽어 보기' : 'read' },
      { id: 'e2', fromNode: 'n2', fromSide: 'right', toNode: 'n3', toSide: 'left', toEnd: 'arrow', color: '5' },
    ],
  };
  const start = ko ? 'Start' : 'Start';
  const files = ko ? {
    '시작하기.md': `---
tags: [안내, 시작]
aliases: [홈, 처음]
created: ${isoDay(new Date())}
---
# MyMDShare에 오신 것을 환영합니다

이 보관함(vault)은 **마크다운 노트**가 들어 있는 보통 폴더입니다. 노트끼리 링크로 이어져 지식의 그물을 만듭니다.

## 먼저 해 볼 것
- [ ] [[링크와 백링크]] 노트를 열어 보세요
- [ ] [[서식 모음]]에서 마크다운 서식을 확인하세요
- [ ] [[수식과 다이어그램]]을 읽기 보기(Ctrl+E)로 보세요
- [ ] 오른쪽 패널의 **백링크**, **개요**, **로컬 그래프**를 살펴보세요
- [ ] Ctrl+O로 빠른 전환기를, Ctrl+P로 명령 팔레트를 열어 보세요
- [x] 첫 보관함 열기

## 둘러보기
| 기능 | 어디서 |
| --- | --- |
| 그래프 보기 | 도구 모음의 그래프 단추 또는 Ctrl+G |
| 캔버스 | [[캔버스 예제.canvas]] |
| 데일리 노트 | 도구 모음의 달력 단추 |
| 태그 | 왼쪽 패널의 태그 탭: #안내 |

> [!tip] 팁
> \`[[\`를 입력하면 노트 이름이 제안되고, \`/\`를 입력하면 명령이 제안됩니다.

## 그림과 파일

그림을 노트로 끌어 놓거나 **그림 넣기**로 고르세요. 그림의 오른쪽 아래 모서리를 끌면 크기가, 그림을 끌면 위치가 바뀝니다.

![[sample.svg|240]]

그림이 아닌 파일은 링크로 들어갑니다. 누르면 그 파일의 프로그램으로 열립니다(웹에서는 내려받기): [[체크리스트.txt]]

## 크기를 바꾼 표

표의 열 경계를 끌면 열 너비가, 오른쪽 아래 모서리를 끌면 표 너비가 바뀝니다.

<!-- table: width=70% cols=30,45,25 -->
| 항목 | 설명 | 상태 |
| --- | --- | --- |
| 그림 | 끌어서 크기·위치 바꾸기 | 완료 |
| 표 | 열 경계를 끌어 너비 바꾸기 | 완료 |
`,
    '링크와 백링크.md': `---
tags: [안내]
---
# 링크와 백링크

다른 노트로 가는 링크는 \`[[노트 이름]]\`으로 씁니다: [[시작하기]].

- 별칭: [[시작하기|첫 화면으로]]
- 제목으로: [[서식 모음#표]]
- 블록으로: [[서식 모음#^중요한-문단]]
- 아직 없는 노트: [[새 아이디어]] — 누르면 새로 만듭니다.

이 노트를 가리키는 다른 노트는 오른쪽 **백링크** 패널에 나옵니다. 이름만 적고 링크하지 않은 곳(링크되지 않은 언급)도 찾아 줍니다.

## 임베드
노트 일부를 그대로 넣을 수 있습니다:

![[서식 모음#목록]]
`,
    '서식 모음.md': `---
tags: [안내, 서식]
status: 진행 중
rating: 4
---
# 서식 모음

**굵게**, *기울임*, ~~취소선~~, ==강조==, \`인라인 코드\`, [외부 링크](https://example.com).

이 문단은 블록 링크의 대상입니다. ^중요한-문단

## 목록
1. 첫째
2. 둘째
   - 들여쓴 항목
   - [ ] 할 일
   - [x] 끝난 일

## 표
| 이름 | 수량 | 가격 |
| :--- | ---: | ---: |
| 사과 | 3 | 1,500 |
| 배 | 2 | 3,000 |
| 귤 | 5 | 800 |
| 포도 | 1 | 4,500 |

표 안에서 오른쪽 단추를 누르면 열로 정렬하거나(데이터 정렬) 표를 차트 창으로 그립니다. 행을 골라 그 행만 그릴 수도 있습니다.

## 콜아웃
> [!note] 메모
> 콜아웃은 \`> [!종류]\`로 시작합니다.

> [!warning]- 접힌 경고
> 제목 줄을 누르면 펼쳐집니다.

## 코드
\`\`\`js
function greet(name) {
  return \`안녕하세요, \${name}!\`;
}
\`\`\`

## 각주
본문에 각주를 달 수 있습니다.[^1]

[^1]: 각주의 내용입니다.

%% 이 주석은 읽기 보기에서 보이지 않습니다 %%

---
#서식 #안내/심화
`,
    '수식과 다이어그램.md': `---
tags: [안내, 수식]
---
# 수식과 다이어그램

인라인 수식: $E = mc^2$, 그리고 블록 수식:

$$
\\int_0^1 x^2\\,dx = \\frac{1}{3}
$$

## 순서도
\`\`\`mermaid
flowchart LR
  A[아이디어] --> B{쓸 만한가?}
  B -- 예 --> C[노트로 쓰기]
  B -- 아니오 --> D[버리기]
\`\`\`

## 검색 결과 넣기
\`\`\`query
tag:#안내
\`\`\`
`,
    '캔버스 예제.canvas': JSON.stringify(canvas, null, 2),
    'Templates/회의록.md': `---
date: {{date}}
tags: [회의]
---
# {{title}}

- 날짜: {{date}} {{time}}
- 참석자:

## 안건

## 결정

## 할 일
- [ ]
`,
    '슬라이드 예제.md': `---
tags: [안내, 발표]
---
# 노트로 만드는 발표

한 줄에 \`---\` 만 쓰면 다음 슬라이드가 됩니다.

---

## 순서

1. 노트를 씁니다
2. \`---\` 로 나눕니다
3. F5 를 누릅니다

---

## 무엇이든 넣을 수 있습니다

- **서식**, ==강조==, [[시작하기|링크]]
- 수식: $E = mc^2$

> [!tip] 팁
> 화살표 키로 넘기고 Esc 로 끝냅니다.

---

# 감사합니다
`,
    'attachments/sample.svg': SAMPLE_SVG,
    'attachments/체크리스트.txt': '여행 준비물\n- 여권\n- 충전기\n- 우산\n',
  } : {
    'Start here.md': `---
tags: [guide, start]
aliases: [Home, Welcome]
created: ${isoDay(new Date())}
---
# Welcome to MyMDShare

This vault is an ordinary folder of **Markdown notes**. Notes link to each other and grow into a web of knowledge.

## Try these first
- [ ] Open the note [[Links and backlinks]]
- [ ] See the Markdown formatting in [[Formatting]]
- [ ] Read [[Math and diagrams]] in reading view (Ctrl+E)
- [ ] Look at **Backlinks**, **Outline** and **Local graph** in the right panel
- [ ] Press Ctrl+O for the quick switcher and Ctrl+P for the command palette
- [x] Open your first vault

## Tour
| Feature | Where |
| --- | --- |
| Graph view | Graph button on the toolbar or Ctrl+G |
| Canvas | [[Canvas example.canvas]] |
| Daily notes | Calendar button on the toolbar |
| Tags | Tags tab of the left panel: #guide |

> [!tip] Tip
> Type \`[[\` to get note names suggested, and \`/\` for commands.

## Pictures and files

Drop a picture on the note or choose **Insert a picture**. Drag a picture's bottom-right corner to size it, or the picture itself to move it.

![[sample.svg|240]]

Other files go in as links. Clicking one opens it in its own program (on the web it downloads): [[Checklist.txt]]

## A sized table

Drag a column border to change the column's width, or the bottom-right corner to change the table's width.

<!-- table: width=70% cols=30,45,25 -->
| Item | What | State |
| --- | --- | --- |
| Pictures | Drag to size and move | done |
| Tables | Drag a border to set a width | done |
`,
    'Links and backlinks.md': `---
tags: [guide]
---
# Links and backlinks

A link to another note is written \`[[Note name]]\`: [[Start here]].

- With an alias: [[Start here|back to the start]]
- To a heading: [[Formatting#Tables]]
- To a block: [[Formatting#^key-paragraph]]
- A note that does not exist yet: [[New idea]] — click it to create it.

Notes that link here are listed in the **Backlinks** panel on the right, along with places that mention this note's name without a link (unlinked mentions).

## Embeds
Part of another note can be shown in place:

![[Formatting#Lists]]
`,
    'Formatting.md': `---
tags: [guide, formatting]
status: in progress
rating: 4
---
# Formatting

**Bold**, *italic*, ~~strikethrough~~, ==highlight==, \`inline code\`, [external link](https://example.com).

This paragraph is the target of a block link. ^key-paragraph

## Lists
1. First
2. Second
   - Nested item
   - [ ] A task
   - [x] A done task

## Tables
| Name | Qty | Price |
| :--- | ---: | ---: |
| Apple | 3 | 1.50 |
| Pear | 2 | 3.00 |
| Orange | 5 | 0.80 |
| Grape | 1 | 4.50 |

Right-click inside a table to sort it by a column (Sort data) or to draw it in a chart window. Select some rows to chart only those.

## Callouts
> [!note] Note
> A callout starts with \`> [!type]\`.

> [!warning]- Folded warning
> Click the title line to unfold it.

## Code
\`\`\`js
function greet(name) {
  return \`Hello, \${name}!\`;
}
\`\`\`

## Footnotes
Text can have footnotes.[^1]

[^1]: This is the footnote.

%% This comment is hidden in reading view %%

---
#formatting #guide/advanced
`,
    'Math and diagrams.md': `---
tags: [guide, math]
---
# Math and diagrams

Inline math: $E = mc^2$, and a math block:

$$
\\int_0^1 x^2\\,dx = \\frac{1}{3}
$$

## Flowchart
\`\`\`mermaid
flowchart LR
  A[Idea] --> B{Useful?}
  B -- yes --> C[Write a note]
  B -- no --> D[Drop it]
\`\`\`

## Embedded search
\`\`\`query
tag:#guide
\`\`\`
`,
    'Canvas example.canvas': JSON.stringify(canvas, null, 2),
    'Slides example.md': `---
tags: [guide, talk]
---
# A talk made from a note

A line with only \`---\` starts the next slide.

---

## Steps

1. Write the note
2. Split it with \`---\`
3. Press F5

---

## Anything goes

- **Formatting**, ==highlights==, [[Start here|links]]
- Math: $E = mc^2$

> [!tip] Tip
> Arrow keys move between slides; Esc ends the show.

---

# Thank you
`,
    'Templates/Meeting.md': `---
date: {{date}}
tags: [meeting]
---
# {{title}}

- Date: {{date}} {{time}}
- Attendees:

## Agenda

## Decisions

## Tasks
- [ ]
`,
    'attachments/sample.svg': SAMPLE_SVG,
    'attachments/Checklist.txt': 'Packing list\n- Passport\n- Charger\n- Umbrella\n',
  };
  return { name: ko ? '기능 둘러보기' : 'Feature tour', files };
}

function zettel(L) {
  const ko = L === 'ko';
  const notes = ko ? [
    ['202601011000 작은 노트', '한 노트에는 한 가지 생각만 담는다. 작게 나누면 [[202601011010 링크가 맥락을 만든다|다시 엮기]] 쉽다.', ['제텔', '원칙']],
    ['202601011010 링크가 맥락을 만든다', '노트의 가치는 다른 노트와의 연결에서 나온다. [[202601011000 작은 노트]]와 [[202601011020 자기 말로 쓰기]]를 보라.', ['제텔', '원칙']],
    ['202601011020 자기 말로 쓰기', '베껴 쓰지 말고 이해한 대로 다시 쓴다. 그래야 [[202601011030 구조 노트]]로 묶을 수 있다.', ['제텔', '글쓰기']],
    ['202601011030 구조 노트', '여러 노트를 주제별로 모아 가리키는 노트. 목차 역할을 한다.\n\n- [[202601011000 작은 노트]]\n- [[202601011010 링크가 맥락을 만든다]]\n- [[202601011020 자기 말로 쓰기]]', ['제텔', '구조']],
    ['202601011040 문헌 노트 - 생각의 도구', '> 쓰는 것은 생각하는 것이다.\n\n읽은 책에서 얻은 생각을 [[202601011020 자기 말로 쓰기|내 말로]] 정리한다.', ['문헌']],
  ] : [
    ['202601011000 Atomic notes', 'One note holds one idea. Small notes are easier to [[202601011010 Links create context|weave together]].', ['zettel', 'principle']],
    ['202601011010 Links create context', 'A note is worth its connections. See [[202601011000 Atomic notes]] and [[202601011020 Write in your own words]].', ['zettel', 'principle']],
    ['202601011020 Write in your own words', 'Do not copy: rewrite what you understood. Then it fits into a [[202601011030 Structure note]].', ['zettel', 'writing']],
    ['202601011030 Structure note', 'A note that gathers notes on a topic, like a table of contents.\n\n- [[202601011000 Atomic notes]]\n- [[202601011010 Links create context]]\n- [[202601011020 Write in your own words]]', ['zettel', 'structure']],
    ['202601011040 Literature note - Tools for thought', '> Writing is thinking.\n\nIdeas from a book, [[202601011020 Write in your own words|in my own words]].', ['literature']],
  ];
  const files = {};
  for (const [title, body, tags] of notes) files[`${title}.md`] = `---\ntags: [${tags.join(', ')}]\n---\n# ${title.replace(/^\d+ /, '')}\n\n${body}\n`;
  files[ko ? '색인.md' : 'Index.md'] = `# ${ko ? '색인' : 'Index'}\n\n${notes.map(([title]) => `- [[${title}]]`).join('\n')}\n\n\`\`\`query\ntag:#${ko ? '제텔' : 'zettel'}\n\`\`\`\n`;
  return { name: ko ? '제텔카스텐' : 'Zettelkasten', files };
}

function project(L) {
  const ko = L === 'ko';
  const today = isoDay(new Date());
  const files = ko ? {
    '프로젝트 개요.md': `---\ntags: [프로젝트]\nstatus: 진행 중\ndue: ${isoDay(daysAgo(-30))}\nowner: 홍길동\n---\n# 웹사이트 개편\n\n## 목표\n- 첫 화면 속도 2초 이내\n- 모바일 화면 개선\n\n## 노트\n- [[할 일]]\n- [[회의록/${today} 킥오프]]\n- [[결정 기록]]\n\n\`\`\`mermaid\ngantt\n  title 일정\n  dateFormat YYYY-MM-DD\n  section 설계\n  요구 사항 :a1, ${today}, 7d\n  디자인 :after a1, 10d\n  section 개발\n  구현 :2026-12-30, 20d\n\`\`\`\n`,
    '할 일.md': `---\ntags: [프로젝트, 할일]\n---\n# 할 일\n\n- [x] 저장소 만들기\n- [ ] 디자인 시안 받기 #디자인\n- [ ] 이미지 최적화 #성능\n- [ ] 모바일 메뉴 #디자인\n    - [ ] 아이콘 정하기\n    - [ ] 접근성 확인\n`,
    [`회의록/${today} 킥오프.md`]: `---\ndate: ${today}\ntags: [회의]\n---\n# 킥오프 회의\n\n참석: 홍길동, 김철수\n\n## 결정\n- 개편 범위는 [[프로젝트 개요]]의 목표 두 가지\n- 매주 화요일 점검\n\n## 할 일\n- [ ] 일정표 공유 — 홍길동\n`,
    '결정 기록.md': `---\ntags: [프로젝트, 결정]\n---\n# 결정 기록\n\n| 날짜 | 결정 | 이유 |\n| --- | --- | --- |\n| ${today} | 정적 사이트로 전환 | 속도와 비용 |\n\n> [!info] 참고\n> 결정마다 회의록을 링크합니다: [[회의록/${today} 킥오프]]\n`,
  } : {
    'Project overview.md': `---\ntags: [project]\nstatus: active\ndue: ${isoDay(daysAgo(-30))}\nowner: Alex\n---\n# Website redesign\n\n## Goals\n- First page under 2 seconds\n- Better mobile layout\n\n## Notes\n- [[Tasks]]\n- [[Meetings/${today} Kickoff]]\n- [[Decision log]]\n\n\`\`\`mermaid\ngantt\n  title Schedule\n  dateFormat YYYY-MM-DD\n  section Design\n  Requirements :a1, ${today}, 7d\n  Mockups :after a1, 10d\n  section Build\n  Implementation :2026-12-30, 20d\n\`\`\`\n`,
    'Tasks.md': `---\ntags: [project, tasks]\n---\n# Tasks\n\n- [x] Create the repository\n- [ ] Get the design mockups #design\n- [ ] Optimize images #performance\n- [ ] Mobile menu #design\n    - [ ] Pick icons\n    - [ ] Check accessibility\n`,
    [`Meetings/${today} Kickoff.md`]: `---\ndate: ${today}\ntags: [meeting]\n---\n# Kickoff meeting\n\nAttendees: Alex, Sam\n\n## Decisions\n- Scope: the two goals of [[Project overview]]\n- Weekly check on Tuesdays\n\n## Tasks\n- [ ] Share the schedule — Alex\n`,
    'Decision log.md': `---\ntags: [project, decision]\n---\n# Decision log\n\n| Date | Decision | Why |\n| --- | --- | --- |\n| ${today} | Move to a static site | Speed and cost |\n\n> [!info] Note\n> Each decision links its meeting: [[Meetings/${today} Kickoff]]\n`,
  };
  return { name: ko ? '프로젝트 관리' : 'Project notes', files };
}

function journal(L) {
  const ko = L === 'ko';
  const files = {};
  const moods = ko ? ['맑음', '흐림', '비', '바쁨', '여유'] : ['sunny', 'cloudy', 'rainy', 'busy', 'calm'];
  for (let i = 4; i >= 0; i--) {
    const day = isoDay(daysAgo(i));
    files[`${ko ? '일기' : 'Journal'}/${day}.md`] = `---\ndate: ${day}\nmood: ${moods[i]}\ntags: [${ko ? '일기' : 'journal'}]\n---\n# ${day}\n\n## ${ko ? '오늘 한 일' : 'Done today'}\n- [x] ${ko ? '산책 30분' : 'A 30-minute walk'}\n- [ ] ${ko ? '책 읽기' : 'Reading'}\n\n## ${ko ? '감사한 일' : 'Grateful for'}\n- ${ko ? '따뜻한 커피' : 'A warm coffee'}\n\n${i < 4 ? `← [[${isoDay(daysAgo(i + 1))}]]` : ''}\n`;
  }
  files[`Templates/${ko ? '데일리' : 'Daily'}.md`] = `---\ndate: {{date}}\nmood: \ntags: [${ko ? '일기' : 'journal'}]\n---\n# {{date}}\n\n## ${ko ? '오늘 한 일' : 'Done today'}\n- [ ] \n\n## ${ko ? '감사한 일' : 'Grateful for'}\n- \n`;
  files[ko ? '사용법.md' : 'How to.md'] = ko
    ? '# 데일리 노트\n\n도구 모음의 **데일리 노트** 단추(달력)를 누르면 오늘 날짜의 노트가 열립니다. 설정 › 데일리 노트에서 폴더를 `일기`, 템플릿을 `Templates/데일리`로 정해 보세요.\n'
    : '# Daily notes\n\nPress the **Daily note** button (calendar) on the toolbar to open today\'s note. In Settings › Daily notes set the folder to `Journal` and the template to `Templates/Daily`.\n';
  return { name: ko ? '일기와 데일리 노트' : 'Journal and daily notes', files };
}

function research(L) {
  const ko = L === 'ko';
  const files = ko ? {
    '연구 주제.md': '---\ntags: [연구]\n---\n# 연구 주제: 기억과 반복\n\n- [[간격 반복]]\n- [[망각 곡선]]\n- [[논문/2024 - 학습 전략 비교]]\n\n```mermaid\nmindmap\n  root((기억))\n    망각 곡선\n    간격 반복\n    인출 연습\n```\n',
    '간격 반복.md': '---\ntags: [개념]\n---\n# 간격 반복\n\n복습 간격을 점점 늘리면 [[망각 곡선]]을 늦출 수 있다.\n\n> [!quote] 인용\n> 같은 시간을 써도 나누어 공부한 쪽이 오래 남는다.\n',
    '망각 곡선.md': '---\ntags: [개념]\n---\n# 망각 곡선\n\n기억 유지율 $R = e^{-t/S}$ 에서 $S$는 기억의 강도.\n\n관련: [[간격 반복]]\n',
    '논문/2024 - 학습 전략 비교.md': '---\ntags: [논문]\nyear: 2024\nauthors: [김, 이]\n---\n# 학습 전략 비교\n\n## 요약\n[[간격 반복]]과 집중 학습을 비교했다.\n\n## 결과\n| 방법 | 1주 후 점수 |\n| --- | --- |\n| 간격 반복 | 82 |\n| 집중 학습 | 64 |\n',
  } : {
    'Research topic.md': '---\ntags: [research]\n---\n# Topic: memory and repetition\n\n- [[Spaced repetition]]\n- [[Forgetting curve]]\n- [[Papers/2024 - Comparing study strategies]]\n\n```mermaid\nmindmap\n  root((Memory))\n    Forgetting curve\n    Spaced repetition\n    Retrieval practice\n```\n',
    'Spaced repetition.md': '---\ntags: [concept]\n---\n# Spaced repetition\n\nGrowing gaps between reviews slow down the [[Forgetting curve]].\n\n> [!quote] Quote\n> The same time, spread out, is remembered longer.\n',
    'Forgetting curve.md': '---\ntags: [concept]\n---\n# Forgetting curve\n\nRetention $R = e^{-t/S}$ where $S$ is the strength of the memory.\n\nRelated: [[Spaced repetition]]\n',
    'Papers/2024 - Comparing study strategies.md': '---\ntags: [paper]\nyear: 2024\nauthors: [Kim, Lee]\n---\n# Comparing study strategies\n\n## Summary\nCompares [[Spaced repetition]] with massed study.\n\n## Results\n| Method | Score after 1 week |\n| --- | --- |\n| Spaced | 82 |\n| Massed | 64 |\n',
  };
  return { name: ko ? '연구 노트' : 'Research notes', files };
}

function study(L) {
  const ko = L === 'ko';
  const files = ko ? {
    '수학/이차방정식.md': '---\ntags: [수학]\n---\n# 이차방정식\n\n$ax^2 + bx + c = 0$ 의 근:\n\n$$\nx = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}\n$$\n\n판별식 $D = b^2 - 4ac$ 가 0보다 크면 서로 다른 두 실근.\n',
    '코딩/파이썬 리스트.md': '---\ntags: [코딩]\n---\n# 파이썬 리스트\n\n```python\nsquares = [n * n for n in range(10)]\nprint(squares[:3])  # [0, 1, 4]\n```\n\n- 리스트는 바꿀 수 있다\n- 튜플은 바꿀 수 없다\n',
    '암기 카드.md': '---\ntags: [복습]\n---\n# 암기 카드\n\n> [!question]- 근의 공식은?\n> $x = \\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}$ — [[수학/이차방정식]]\n\n> [!question]- 리스트 내포 문법은?\n> `[식 for 변수 in 반복]` — [[코딩/파이썬 리스트]]\n',
  } : {
    'Math/Quadratic equations.md': '---\ntags: [math]\n---\n# Quadratic equations\n\nThe roots of $ax^2 + bx + c = 0$:\n\n$$\nx = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}\n$$\n\nWith the discriminant $D = b^2 - 4ac$ above 0 there are two real roots.\n',
    'Code/Python lists.md': '---\ntags: [code]\n---\n# Python lists\n\n```python\nsquares = [n * n for n in range(10)]\nprint(squares[:3])  # [0, 1, 4]\n```\n\n- Lists can change\n- Tuples cannot\n',
    'Flash cards.md': '---\ntags: [review]\n---\n# Flash cards\n\n> [!question]- The quadratic formula?\n> $x = \\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}$ — [[Math/Quadratic equations]]\n\n> [!question]- List comprehension syntax?\n> `[expr for var in iterable]` — [[Code/Python lists]]\n',
  };
  return { name: ko ? '공부 노트' : 'Study notes', files };
}

const BUILDERS = { guide, zettel, project, journal, research, study };

/** Bases (database views) of some samples: [file name, YAML] by language. */
const view = (name, type, columns, extra = '') => `  - name: ${JSON.stringify(name)}\n    type: "${type}"\n    columns: [${columns.map((c) => JSON.stringify(c)).join(', ')}]\n${extra}`;
const SAMPLE_BASES = {
  guide: { ko: ['노트 목록.base', `filter: ""\nviews:\n${view('표', 'table', ['file.name', 'file.tags', 'file.links', 'file.backlinks', 'file.mtime'], '    sort: "-file.backlinks"\n')}${view('목록', 'list', ['file.name', 'file.tags'])}`],
    en: ['Note list.base', `filter: ""\nviews:\n${view('Table', 'table', ['file.name', 'file.tags', 'file.links', 'file.backlinks', 'file.mtime'], '    sort: "-file.backlinks"\n')}${view('List', 'list', ['file.name', 'file.tags'])}`] },
  recipes: { ko: ['레시피 모음.base', `filter: "tag:#요리 -file:목차"\nformulas:\n  "인당_시간": "round(time / servings, 1)"\nviews:\n${view('카드', 'cards', ['file.name', 'time', 'servings'])}${view('표', 'table', ['file.name', 'time', 'servings', 'formula.인당_시간', 'tags'], '    sort: "time"\n    summaries:\n      "time": "average"\n      "servings": "sum"\n')}`],
    en: ['Recipe box.base', `filter: "tag:#cooking -file:index"\nformulas:\n  "per_serving": "round(time / servings, 1)"\nviews:\n${view('Cards', 'cards', ['file.name', 'time', 'servings'])}${view('Table', 'table', ['file.name', 'time', 'servings', 'formula.per_serving', 'tags'], '    sort: "time"\n    summaries:\n      "time": "average"\n      "servings": "sum"\n')}`] },
  reading: { ko: ['책장.base', `filter: "[rating]"\nviews:\n${view('표', 'table', ['file.name', 'rating', 'finished', 'tags'], '    sort: "-rating"\n')}${view('카드', 'cards', ['file.name', 'rating'])}`],
    en: ['Bookshelf.base', `filter: "[rating]"\nviews:\n${view('Table', 'table', ['file.name', 'rating', 'finished', 'tags'], '    sort: "-rating"\n')}${view('Cards', 'cards', ['file.name', 'rating'])}`] },
  contacts: { ko: ['연락처.base', `filter: "[company]"\nviews:\n${view('표', 'table', ['file.name', 'company', 'birthday', 'file.tags'])}${view('회사별', 'list', ['file.name', 'company'], '    group: "company"\n')}`],
    en: ['Contacts.base', `filter: "[company]"\nviews:\n${view('Table', 'table', ['file.name', 'company', 'birthday', 'file.tags'])}${view('By company', 'list', ['file.name', 'company'], '    group: "company"\n')}`] },
};

function buildRaw(id, L) {
  const more = MORE_SAMPLES.find((s) => s.id === id);
  if (more) return { name: more[L][0], files: more.build(L === 'ko') };
  return (BUILDERS[id] ?? guide)(L);
}

/**
 * { name, files: { path: text } } of a sample vault in the language ('ko' | 'en'). Every vault gets a
 * cover picture (attachments/<id>-cover.svg) shown under the first heading of the note it opens with.
 */
export function buildSampleVault(id, language = 'ko') {
  const L = language === 'en' ? 'en' : 'ko';
  const vault = buildRaw(id, L);
  const index = Math.max(0, SAMPLE_VAULTS.findIndex((s) => s.id === id));
  const tile = SAMPLE_VAULTS[index];
  const cover = `${tile.id}-cover.svg`;
  const files = { ...vault.files, [`attachments/${cover}`]: sampleCover(index, tile.icon, tile[L][0], tile[L][1]) };
  const start = startNoteOf(id, files);
  if (start && files[start] != null) {
    const lines = files[start].split('\n');
    let at = lines.findIndex((l) => /^#\s/.test(l));
    if (at < 0) at = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
    const base = SAMPLE_BASES[id]?.[L];
    if (base) files[base[0]] = base[1];
    const baseLine = base ? [`${L === 'ko' ? '데이터베이스 보기' : 'Database view'}: [[${base[0]}]]`, ''] : [];
    lines.splice(at + 1, 0, ...(at >= 0 ? [''] : []), `![[${cover}|480]]`, '', ...baseLine);
    if (!lines[at + 4 + baseLine.length]?.trim()) lines.splice(at + 3 + baseLine.length, 1);
    files[start] = lines.join('\n');
  }
  return { ...vault, files };
}

/** The note a sample vault opens with. */
export function sampleStartNote(id, language = 'ko') {
  return startNoteOf(id, buildRaw(id, language === 'en' ? 'en' : 'ko').files);
}

function startNoteOf(id, files) {
  const notes = Object.keys(files).filter((p) => p.endsWith('.md') && !p.startsWith('Templates/'));
  const more = MORE_SAMPLES.find((s) => s.id === id);
  if (more) return more.start.find((p) => files[p]) ?? notes[0] ?? null;
  const preferred = { guide: ['시작하기.md', 'Start here.md'], zettel: ['색인.md', 'Index.md'], project: ['프로젝트 개요.md', 'Project overview.md'], journal: ['사용법.md', 'How to.md'], research: ['연구 주제.md', 'Research topic.md'], study: ['암기 카드.md', 'Flash cards.md'] }[id] ?? [];
  return preferred.find((p) => files[p]) ?? notes[0] ?? null;
}
