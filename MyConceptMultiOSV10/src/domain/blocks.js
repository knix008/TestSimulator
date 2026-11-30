// Blocks: the parts a page is made of. A block is { id, type, text, props, children }.
// `text` is rich text (richtext.js); `children` are nested blocks (indented list items, the
// inside of a toggle, a callout or a column). This file names every block type (the slash menu,
// "Turn into", the toolbar), makes blocks, and walks and edits block trees.
import { newId } from './ids.js';
import { fromPlain, isEmptyRich, plainText } from './richtext.js';

/**
 * Every block type. `group`: the slash menu section. `keys`: extra words the slash menu matches.
 * `turn`: may be turned into from / to text blocks. `text`: has an editable text line.
 * `md`: the Markdown shortcut typed at the start of a line (then a space).
 */
export const BLOCK_TYPES = {
  text: { icon: 'blkText', ko: '텍스트', en: 'Text', group: 'basic', keys: 'text plain paragraph p 텍스트 문단 본문', turn: true, text: true, descKo: '일반 텍스트로 작성을 시작하세요.', descEn: 'Just start writing with plain text.' },
  page: { icon: 'blkPage', ko: '페이지', en: 'Page', group: 'basic', keys: 'page subpage 하위 페이지', descKo: '이 페이지 안에 하위 페이지를 넣습니다.', descEn: 'Embed a sub-page inside this page.' },
  todo: { icon: 'blkTodo', ko: '할 일 목록', en: 'To-do list', group: 'basic', keys: 'todo task check checkbox 할일 체크', turn: true, text: true, md: '[]', descKo: '할 일 목록으로 작업을 추적합니다.', descEn: 'Track tasks with a to-do list.' },
  h1: { icon: 'blkH1', ko: '제목1', en: 'Heading 1', group: 'basic', keys: 'heading h1 title 제목 큰제목', turn: true, text: true, md: '#', descKo: '섹션 제목(대)', descEn: 'Big section heading.' },
  h2: { icon: 'blkH2', ko: '제목2', en: 'Heading 2', group: 'basic', keys: 'heading h2 subtitle 제목 중제목', turn: true, text: true, md: '##', descKo: '섹션 제목(중)', descEn: 'Medium section heading.' },
  h3: { icon: 'blkH3', ko: '제목3', en: 'Heading 3', group: 'basic', keys: 'heading h3 제목 소제목', turn: true, text: true, md: '###', descKo: '섹션 제목(소)', descEn: 'Small section heading.' },
  table: { icon: 'blkTable', ko: '표', en: 'Table', group: 'basic', keys: 'table grid simple 표 테이블', descKo: '페이지에 간단한 표를 추가합니다.', descEn: 'Add a simple table to this page.' },
  bulleted: { icon: 'blkBullet', ko: '글머리 기호 목록', en: 'Bulleted list', group: 'basic', keys: 'bullet list ul unordered 글머리 목록', turn: true, text: true, md: '-', descKo: '간단한 글머리 기호 목록을 만듭니다.', descEn: 'Create a simple bulleted list.' },
  numbered: { icon: 'blkNumber', ko: '번호 매기기 목록', en: 'Numbered list', group: 'basic', keys: 'number numbered ordered ol list 번호 목록', turn: true, text: true, md: '1.', descKo: '번호가 매겨진 목록을 만듭니다.', descEn: 'Create a list with numbering.' },
  toggle: { icon: 'blkToggle', ko: '토글 목록', en: 'Toggle list', group: 'basic', keys: 'toggle collapse fold 토글 접기', turn: true, text: true, md: '>', descKo: '토글은 안에 내용을 숨길 수 있습니다.', descEn: 'Toggles can hide and show content inside.' },
  quote: { icon: 'blkQuote', ko: '인용', en: 'Quote', group: 'basic', keys: 'quote blockquote citation 인용', turn: true, text: true, md: '"', descKo: '인용문을 작성합니다.', descEn: 'Capture a quote.' },
  divider: { icon: 'blkDivider', ko: '구분선', en: 'Divider', group: 'basic', keys: 'divider hr line separator 구분선 선', md: '---', descKo: '블록을 시각적으로 나눕니다.', descEn: 'Visually divide blocks.' },
  link: { icon: 'blkLink', ko: '페이지 링크', en: 'Link to page', group: 'basic', keys: 'link page reference 링크 페이지', descKo: '기존 페이지로 연결합니다.', descEn: 'Link to an existing page.' },
  callout: { icon: 'blkCallout', ko: '콜아웃', en: 'Callout', group: 'basic', keys: 'callout note tip info box 콜아웃 강조 상자', turn: true, text: true, descKo: '글을 돋보이게 합니다.', descEn: 'Make writing stand out.' },
  toggleH1: { icon: 'blkToggleH1', ko: '토글 제목1', en: 'Toggle heading 1', group: 'basic', keys: 'toggle heading h1 토글 제목', turn: true, text: true, md: '>#', descKo: '안에 내용을 숨기는 큰 제목', descEn: 'Hide content inside a large heading.' },
  toggleH2: { icon: 'blkToggleH2', ko: '토글 제목2', en: 'Toggle heading 2', group: 'basic', keys: 'toggle heading h2 토글 제목', turn: true, text: true, md: '>##', descKo: '안에 내용을 숨기는 중간 제목', descEn: 'Hide content inside a medium heading.' },
  toggleH3: { icon: 'blkToggleH3', ko: '토글 제목3', en: 'Toggle heading 3', group: 'basic', keys: 'toggle heading h3 토글 제목', turn: true, text: true, md: '>###', descKo: '안에 내용을 숨기는 작은 제목', descEn: 'Hide content inside a small heading.' },
  // Media
  image: { icon: 'blkImage', ko: '이미지', en: 'Image', group: 'media', keys: 'image picture photo img 이미지 그림 사진', descKo: '파일을 올리거나 링크로 넣습니다.', descEn: 'Upload or embed with a link.' },
  video: { icon: 'blkVideo', ko: '동영상', en: 'Video', group: 'media', keys: 'video movie mp4 youtube 동영상 비디오', descKo: '동영상을 올리거나 링크로 넣습니다.', descEn: 'Upload or embed a video.' },
  audio: { icon: 'blkAudio', ko: '오디오', en: 'Audio', group: 'media', keys: 'audio sound music mp3 오디오 소리 음악', descKo: '오디오 파일을 올리거나 링크로 넣습니다.', descEn: 'Upload or embed audio.' },
  code: { icon: 'blkCode', ko: '코드', en: 'Code', group: 'media', keys: 'code snippet pre program 코드 프로그램', md: '```', descKo: '코드 조각을 기록합니다.', descEn: 'Capture a code snippet.' },
  file: { icon: 'blkFile', ko: '파일', en: 'File', group: 'media', keys: 'file attachment upload 파일 첨부', descKo: '파일을 올리거나 링크로 넣습니다.', descEn: 'Upload or link to a file.' },
  bookmark: { icon: 'blkBookmark', ko: '웹 북마크', en: 'Web bookmark', group: 'media', keys: 'bookmark url web link 북마크 웹', descKo: '웹 링크를 시각적 북마크로 저장합니다.', descEn: 'Save a link as a visual bookmark.' },
  embed: { icon: 'blkEmbed', ko: '임베드', en: 'Embed', group: 'media', keys: 'embed iframe web 임베드 삽입', descKo: '웹 페이지를 페이지 안에 넣습니다.', descEn: 'Embed a web page in this page.' },
  // Databases
  dbTable: { icon: 'dbTable', ko: '표 보기', en: 'Table view', group: 'database', keys: 'database table inline db 데이터베이스 표', db: 'table', descKo: '인라인 데이터베이스(표)', descEn: 'Inline database with a table view.' },
  dbBoard: { icon: 'dbBoard', ko: '보드 보기', en: 'Board view', group: 'database', keys: 'database board kanban 데이터베이스 보드 칸반', db: 'board', descKo: '인라인 데이터베이스(보드)', descEn: 'Inline database with a board view.' },
  dbGallery: { icon: 'dbGallery', ko: '갤러리 보기', en: 'Gallery view', group: 'database', keys: 'database gallery cards 데이터베이스 갤러리 카드', db: 'gallery', descKo: '인라인 데이터베이스(갤러리)', descEn: 'Inline database with a gallery view.' },
  dbList: { icon: 'dbList', ko: '리스트 보기', en: 'List view', group: 'database', keys: 'database list 데이터베이스 리스트', db: 'list', descKo: '인라인 데이터베이스(리스트)', descEn: 'Inline database with a list view.' },
  dbCalendar: { icon: 'dbCalendar', ko: '캘린더 보기', en: 'Calendar view', group: 'database', keys: 'database calendar month 데이터베이스 캘린더 달력', db: 'calendar', descKo: '인라인 데이터베이스(캘린더)', descEn: 'Inline database with a calendar view.' },
  dbTimeline: { icon: 'dbTimeline', ko: '타임라인 보기', en: 'Timeline view', group: 'database', keys: 'database timeline gantt 데이터베이스 타임라인 간트', db: 'timeline', descKo: '인라인 데이터베이스(타임라인)', descEn: 'Inline database with a timeline view.' },
  dbChart: { icon: 'dbChart', ko: '차트 보기', en: 'Chart view', group: 'database', keys: 'database chart graph bar pie 데이터베이스 차트 그래프', db: 'chart', descKo: '인라인 데이터베이스(차트)', descEn: 'Inline database with a chart view.' },
  linkedDb: { icon: 'dbLinked', ko: '링크된 데이터베이스 보기', en: 'Linked view of database', group: 'database', keys: 'linked database view reference 링크 데이터베이스', descKo: '기존 데이터베이스를 이 페이지에 보여 줍니다.', descEn: 'Show an existing database here.' },
  fullDb: { icon: 'dbFull', ko: '데이터베이스 - 전체 페이지', en: 'Database - Full page', group: 'database', keys: 'database full page 데이터베이스 전체 페이지', descKo: '하위 페이지로 데이터베이스를 만듭니다.', descEn: 'Add a database as a sub-page.' },
  // Advanced
  toc: { icon: 'blkToc', ko: '목차', en: 'Table of contents', group: 'advanced', keys: 'toc table of contents outline 목차 개요', descKo: '페이지의 제목들로 목차를 보여 줍니다.', descEn: 'Show an outline of the headings.' },
  equation: { icon: 'blkEquation', ko: '블록 수학 공식', en: 'Block equation', group: 'advanced', keys: 'equation math tex latex formula 수식 공식 수학', md: '$$', descKo: 'TeX 수식을 표시합니다.', descEn: 'Display a standalone math equation.' },
  columns2: { icon: 'blkColumns2', ko: '2개의 열', en: '2 columns', group: 'advanced', keys: 'columns layout 2 열 단', cols: 2, descKo: '두 열로 나란히 배치합니다.', descEn: 'Create 2 columns of blocks.' },
  columns3: { icon: 'blkColumns3', ko: '3개의 열', en: '3 columns', group: 'advanced', keys: 'columns layout 3 열 단', cols: 3, descKo: '세 열로 나란히 배치합니다.', descEn: 'Create 3 columns of blocks.' },
  columns4: { icon: 'blkColumns4', ko: '4개의 열', en: '4 columns', group: 'advanced', keys: 'columns layout 4 열 단', cols: 4, descKo: '네 열로 나란히 배치합니다.', descEn: 'Create 4 columns of blocks.' },
  breadcrumb: { icon: 'blkBreadcrumb', ko: '이동 경로', en: 'Breadcrumb', group: 'advanced', keys: 'breadcrumb path location 경로 위치', descKo: '이 페이지의 위치를 보여 줍니다.', descEn: 'Show where this page sits.' },
  button: { icon: 'blkButton', ko: '버튼', en: 'Button', group: 'advanced', keys: 'button template insert action 버튼 템플릿', descKo: '누르면 블록을 넣는 버튼', descEn: 'A button that inserts blocks.' },
  synced: { icon: 'blkSynced', ko: '동기화 블록', en: 'Synced block', group: 'advanced', keys: 'synced sync mirror 동기화', descKo: '여러 곳에 같은 내용을 보여 줍니다.', descEn: 'Show the same content in several places.' },
  ai: { icon: 'aiSparkle', ko: 'AI 블록', en: 'AI block', group: 'advanced', keys: 'ai assistant claude write generate summary 인공지능 생성 요약', descKo: '프롬프트로 내용을 만들고 다시 만들 수 있습니다.', descEn: 'Content generated from a prompt, regenerable.' },
  // Inline (slash menu only: they insert into the current line)
  mentionPage: { icon: 'mentionPage', ko: '페이지 멘션', en: 'Mention a page', group: 'inline', keys: 'mention page link @ 멘션 페이지', inline: true, descKo: '페이지를 언급합니다.', descEn: 'Mention a page.' },
  mentionDate: { icon: 'mentionDate', ko: '날짜 또는 리마인더', en: 'Date or reminder', group: 'inline', keys: 'date today reminder @ 날짜 오늘', inline: true, descKo: '날짜를 넣습니다.', descEn: 'Insert a date.' },
  mentionUser: { icon: 'mentionUser', ko: '사람 멘션', en: 'Mention a person', group: 'inline', keys: 'mention person user @ 사람 멘션', inline: true, descKo: '구성원을 언급합니다.', descEn: 'Mention a member.' },
  inlineEquation: { icon: 'inlineEquation', ko: '인라인 수학 공식', en: 'Inline equation', group: 'inline', keys: 'inline equation math tex 인라인 수식', inline: true, descKo: '문장 안에 수식을 넣습니다.', descEn: 'Insert an equation in the line.' },
  emoji: { icon: 'emojiSmile', ko: '이모지', en: 'Emoji', group: 'inline', keys: 'emoji icon smile 이모지 아이콘', inline: true, descKo: '이모지를 넣습니다.', descEn: 'Insert an emoji.' },
};

/** Internal block types (made by the types above, not chosen directly). */
export const INTERNAL_TYPES = ['database', 'columns', 'column'];

export const SLASH_GROUPS = ['basic', 'media', 'database', 'advanced', 'inline'];

/** Types that "Turn into" offers (text-like blocks). */
export const TURN_TYPES = Object.keys(BLOCK_TYPES).filter((type) => BLOCK_TYPES[type].turn).concat(['page', 'code']);

export const isTextType = (type) => Boolean(BLOCK_TYPES[type]?.text);
export const isHeading = (type) => /^(h[1-3]|toggleH[1-3])$/.test(type);
export const headingLevel = (type) => Number(/([1-3])$/.exec(type)?.[1] ?? 0);
export const isToggleType = (type) => type === 'toggle' || /^toggleH[1-3]$/.test(type);
/** Blocks whose children show under them (indented); the others keep children only through Tab. */
export const canHaveChildren = (type) => ['text', 'todo', 'bulleted', 'numbered', 'toggle', 'toggleH1', 'toggleH2', 'toggleH3', 'quote', 'callout', 'column', 'synced', 'button', 'ai'].includes(type);

/** The block colours (Notion's palette): text colours and backgrounds. */
export const BLOCK_COLORS = ['default', 'gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'];

export const CODE_LANGUAGES = [
  'plain', 'auto', 'bash', 'c', 'cpp', 'csharp', 'css', 'diff', 'go', 'html', 'java', 'javascript', 'json', 'kotlin', 'latex', 'lua', 'markdown',
  'mermaid', 'php', 'powershell', 'python', 'r', 'ruby', 'rust', 'scala', 'shell', 'sql', 'swift', 'toml', 'typescript', 'xml', 'yaml',
];

export function blockLabel(type, language = 'ko') {
  const def = BLOCK_TYPES[type];
  if (def) return language === 'ko' ? def.ko : def.en;
  return { database: language === 'ko' ? '데이터베이스' : 'Database', columns: language === 'ko' ? '열' : 'Columns', column: language === 'ko' ? '열' : 'Column' }[type] ?? type;
}

/** A new block. Database and column types become their real structure (database: see workspace.addInlineDatabase). */
export function createBlock(type = 'text', text = '', props = {}) {
  const block = { id: newId(), type, text: text ?? '', props: { ...props }, children: [] };
  if (type === 'todo' && block.props.checked == null) block.props.checked = false;
  if (type === 'code') { block.props.language ??= 'plain'; block.text = text ?? ''; }
  if (type === 'callout') block.props.icon ??= '💡';
  if (type === 'table') {
    block.props.rows ??= [['', '', ''], ['', '', ''], ['', '', '']];
    block.props.headerRow ??= true;
    block.props.headerCol ??= false;
  }
  if (isToggleType(type)) block.props.open ??= true;
  if (type === 'equation') block.props.tex ??= '';
  if (type === 'ai') { block.props.prompt ??= ''; block.props.action ??= 'ask'; }
  if (type === 'button') { block.props.label ??= ''; block.children = [createBlock('todo')]; }
  if (/^columns[234]$/.test(type)) {
    const count = Number(type.slice(-1));
    block.type = 'columns';
    block.children = Array.from({ length: count }, () => ({ id: newId(), type: 'column', text: '', props: {}, children: [createBlock('text')] }));
  }
  return block;
}

export const textBlock = (text) => createBlock('text', fromPlain(text));

// ───────────────────────── walking

/** Calls fn(block, parentList, index, depth, parentBlock) for every block, depth first. Stops when fn returns false. */
export function walk(blocks, fn, depth = 0, parent = null) {
  const list = blocks ?? [];
  for (let i = 0; i < list.length; i++) {
    const block = list[i];
    if (fn(block, list, i, depth, parent) === false) return false;
    if (block.children?.length && walk(block.children, fn, depth + 1, block) === false) return false;
  }
  return true;
}

/** { block, list, index, parent, depth } of the block with `id`, or null. */
export function findBlock(blocks, id) {
  let found = null;
  walk(blocks, (block, list, index, depth, parent) => {
    if (block.id === id) { found = { block, list, index, parent, depth }; return false; }
    return true;
  });
  return found;
}

/** All blocks in reading order (flat). */
export function flatten(blocks) {
  const out = [];
  walk(blocks, (block) => { out.push(block); });
  return out;
}

/**
 * Blocks in the order the cursor visits them: what is visible on the page (a closed toggle hides its
 * children). Columns are read column by column.
 */
export function visibleOrder(blocks) {
  const out = [];
  const visit = (list) => {
    for (const block of list ?? []) {
      if (block.type !== 'columns' && block.type !== 'column') out.push(block);
      if (isToggleType(block.type) && !block.props?.open) continue;
      if (block.type === 'synced' && block.props?.sourceId) continue;
      if (block.children?.length) visit(block.children);
    }
  };
  visit(blocks);
  return out;
}

export function removeBlock(blocks, id) {
  const at = findBlock(blocks, id);
  if (!at) return null;
  at.list.splice(at.index, 1);
  return at.block;
}

/** Inserts `block` after (or before) the block `refId`; at the end when refId is missing. */
export function insertBlock(blocks, block, refId = null, { before = false, inside = false } = {}) {
  if (refId) {
    const at = findBlock(blocks, refId);
    if (at) {
      if (inside) { at.block.children ??= []; at.block.children.push(block); }
      else at.list.splice(at.index + (before ? 0 : 1), 0, block);
      return block;
    }
  }
  blocks.push(block);
  return block;
}

/** A copy with new ids (duplicate, templates, paste). `map` collects old → new ids. */
export function cloneBlocks(blocks, map = new Map()) {
  return (blocks ?? []).map((block) => {
    const copy = JSON.parse(JSON.stringify({ ...block, children: [] }));
    copy.id = newId();
    map.set(block.id, copy.id);
    copy.children = cloneBlocks(block.children, map);
    return copy;
  });
}

/** Changes a block's type, keeping its text (Turn into). */
export function turnInto(block, type) {
  const def = BLOCK_TYPES[type];
  if (!def) return block;
  const keepChildren = canHaveChildren(type) || isToggleType(type);
  if (type === 'code' && block.type !== 'code') { block.text = plainText(block.text); block.props = { language: 'plain' }; }
  else if (block.type === 'code' && type !== 'code') { block.text = fromPlain(block.text); block.props = {}; }
  block.type = type;
  if (type === 'todo') block.props.checked ??= false;
  if (type === 'callout') block.props.icon ??= '💡';
  if (isToggleType(type)) block.props.open ??= true;
  if (type !== 'todo') delete block.props.checked;
  if (!keepChildren && block.children?.length) {
    // Children of a block that cannot hold them move out under it (they are not lost).
    const moved = block.children;
    block.children = [];
    return { block, moved };
  }
  return { block, moved: [] };
}

/** The heading outline of a page (table of contents). */
export function headings(blocks) {
  const out = [];
  walk(blocks, (block) => {
    if (isHeading(block.type)) out.push({ id: block.id, level: headingLevel(block.type), text: plainText(block.text) });
  });
  return out;
}

/** Number of the numbered-list item at `index` in `list` (runs restart after another type). */
export function listNumber(list, index) {
  let n = 1;
  for (let i = index - 1; i >= 0 && list[i].type === 'numbered'; i--) n++;
  return n;
}

/** Plain text of a block tree, one line per block (search, word count, export to text). */
export function blocksText(blocks) {
  const lines = [];
  walk(blocks, (block) => {
    if (block.type === 'table') { for (const row of block.props.rows ?? []) lines.push(row.map(plainText).join('\t')); return; }
    if (block.type === 'equation') { lines.push(block.props.tex ?? ''); return; }
    if (block.type === 'code') { lines.push(block.text ?? ''); return; }
    if (block.type === 'bookmark' || block.type === 'embed') { lines.push([block.props.title, block.props.url].filter(Boolean).join(' ')); return; }
    if (block.props?.caption) lines.push(plainText(block.props.caption));
    if (block.text) lines.push(plainText(block.text));
  });
  return lines.join('\n');
}

export const isBlankText = (block) => isTextType(block.type) && isEmptyRich(block.text) && !(block.children?.length);
