// The windows of the program's own operators: many names at once, the last operation's settings with its presets, what has been done, what the file holds,
// and what the program runs on.
import { applySteps, newStep, renameTargets, RENAME_KINDS, RENAME_STEPS, stepError } from '../core/batchrename.js';
import { redrawTimes } from '../core/redrawtimer.js';
import { activeObject } from '../core/doc.js';
import { getOp, register } from '../core/ops.js';
import { choice, given, int } from '../core/opprops.js';
import { memoryOf, presetsOf, pyCall, reportText } from '../core/windowops.js';
import { appInfo, isTauri, saveTextFile } from '../platform/native.js';
import { openDialog } from './dialogs.js';
import { h } from './dom.js';
import { enumName, nameOf, t } from './i18n.js';
import { icon } from './icons.js';
import { propsForm } from './opform.js';
import { button, row, select, textField, toggle } from './widgets.js';

const KIND_ICONS = { OBJECT: 'object', COLLECTION: 'collection', MATERIAL: 'material', SCENE: 'scene', IMAGE: 'image', TEXT_BLOCK: 'ed-text', BONE: 'bone', NODE: 'ed-node' };
const STEP_NAMES = { SET: ['Set Name', '이름 붙이기'], STRIP: ['Strip Characters', '글자 떼기'], REPLACE: ['Find/Replace', '찾아 바꾸기'], CASE: ['Change Case', '대소문자'] };

/** Presets of an operator: one picked puts its values in; the buttons keep the values there are now, or forget one. */
export function presetRow(app, id, values, use) {
  const { ctx } = app;
  const names = Object.keys(presetsOf(ctx, id));
  let name = names.find((n) => JSON.stringify(presetsOf(ctx, id)[n]) === JSON.stringify(Object.fromEntries(Object.keys(presetsOf(ctx, id)[n]).map((k) => [k, values()[k]])))) ?? '';
  const box = h('div', { className: 'preset-row', dataset: { testid: 'preset-row' } });
  const build = (typing = false) => {
    if (typing) {
      const input = textField({ value: '', placeholder: t('Name of the preset', '프리셋 이름'), testid: 'preset-name', onChange: () => {} });
      const keep = () => { const n = input.value.trim(); if (!n) { build(); return; } app.op('wm.operator_preset_add', { name: n, operator: id, values: values() }); name = n; build(); };
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') keep(); if (e.key === 'Escape') build(); });
      box.replaceChildren(input, h('button', { type: 'button', className: 'icon-btn', title: t('Keep', '저장'), dataset: { testid: 'preset-keep' }, onClick: keep }, icon('check', 13)), h('button', { type: 'button', className: 'icon-btn', title: t('Cancel', '취소'), onClick: () => build() }, icon('close', 13)));
      input.focus();
      return;
    }
    const list = Object.keys(presetsOf(ctx, id));
    box.replaceChildren(
      select({ value: name, options: [['', t('Presets', '프리셋')], ...list.map((n) => [n, n])], testid: 'preset-pick', onChange: (v) => { name = v; if (v) use(structuredClone(presetsOf(ctx, id)[v])); build(); } }),
      h('button', { type: 'button', className: 'icon-btn', title: t('Keep These Settings as a Preset', '지금 설정을 프리셋으로 저장'), dataset: { testid: 'preset-add' }, onClick: () => build(true) }, icon('add', 13)),
      h('button', { type: 'button', className: 'icon-btn', title: t('Remove This Preset', '이 프리셋 삭제'), disabled: !name, dataset: { testid: 'preset-remove' }, onClick: () => { app.op('wm.operator_preset_add', { name, operator: id, remove_active: true }); name = ''; build(); } }, icon('remove', 13)));
  };
  build();
  return box;
}

export function connectDialogs(app) {
  const { ctx } = app;
  const kindName = (k) => (k === 'TEXT_BLOCK' ? t('Text (script)', '텍스트 (스크립트)') : enumName(k));

  ctx.openBatchRename = (p = {}) => {
    const state = { kind: p.data_type ?? 'OBJECT', all: p.data_source === 'ALL', steps: structuredClone(app.renameSteps ?? [newStep()]) };
    const body = h('div', { className: 'rename-form', dataset: { testid: 'rename-form' } });
    const seen = h('div', { className: 'rename-seen', dataset: { testid: 'rename-seen' } });
    const go = button(t('Rename', '이름 바꾸기'), () => { opened.then((d) => d.close()); app.renameSteps = state.steps; app.op('wm.batch_rename', { data_type: state.kind, data_source: state.all ? 'ALL' : 'SELECT', actions: state.steps }); }, { icon: 'rename', className: 'primary', testid: 'rename-run' });
    const preview = () => {
      const list = renameTargets(ctx, state.kind, state.all);
      const bad = state.steps.map(stepError).find(Boolean);
      const next = bad ? [] : list.map((x) => [x.name, applySteps(x.name, state.steps)]);
      const n = next.filter(([a, b]) => b && a !== b).length;
      go.disabled = !n;
      seen.replaceChildren(
        h('div', { className: 'note-line' }, bad ? `${t('The pattern cannot be read', '찾을 패턴을 읽을 수 없습니다')}: ${bad}` : !list.length ? t('Nothing of this kind is selected', '이 종류로 선택한 것이 없습니다') : t(`${n} of ${list.length} names change`, `${list.length}개 중 ${n}개의 이름이 바뀝니다`)),
        ...next.slice(0, 50).map(([a, b]) => h('div', { className: `rename-pair${a === b || !b ? ' same' : ''}` }, h('span', null, a), icon('right', 10), h('span', null, b || a))));
    };
    const build = () => {
      const set = (s, key) => (v) => { s[key] = v; preview(); };
      const part = (s, key, id, label) => toggle({ value: s[key].includes(id), label, testid: `rename-${key}-${id}`, onChange: (on) => { s[key] = on ? [...s[key], id] : s[key].filter((x) => x !== id); preview(); } });
      const fields = {
        SET: (s) => [row(t('Method', '방법'), select({ value: s.method, options: [['NEW', t('New', '새 이름')], ['PREFIX', t('Prefix', '앞에 붙이기')], ['SUFFIX', t('Suffix', '뒤에 붙이기')]], testid: 'rename-method', onChange: set(s, 'method') })), row(t('Name', '이름'), textField({ value: s.name, testid: 'rename-name', onChange: set(s, 'name') }))],
        STRIP: (s) => [row(t('Characters', '글자'), h('div', { className: 'rename-flags' }, part(s, 'chars', 'SPACE', t('Spaces', '빈칸')), part(s, 'chars', 'DIGIT', t('Digits', '숫자')), part(s, 'chars', 'PUNCT', t('Punctuation', '문장 부호')))), row(t('Strip From', '위치'), h('div', { className: 'rename-flags' }, part(s, 'part', 'START', t('Start', '앞')), part(s, 'part', 'END', t('End', '뒤'))))],
        REPLACE: (s) => [row(t('Find', '찾을 글'), textField({ value: s.find, testid: 'rename-find', onChange: set(s, 'find') })), row(t('Replace', '바꿀 글'), textField({ value: s.replace, testid: 'rename-replace', onChange: set(s, 'replace') })),
          toggle({ value: s.matchCase, label: t('Case Sensitive', '대소문자 구분'), testid: 'rename-case', onChange: set(s, 'matchCase') }), toggle({ value: s.regex, label: t('Regular Expression in Find', '찾을 글에 정규식 사용'), testid: 'rename-regex', onChange: (v) => { s.regex = v; build(); } }),
          ...(s.regex ? [toggle({ value: s.regexReplace, label: t('Groups in Replace (\\1)', '바꿀 글에 묶음 사용 (\\1)'), testid: 'rename-groups', onChange: set(s, 'regexReplace') })] : [])],
        CASE: (s) => [row(t('Convert To', '바꿀 모양'), select({ value: s.method, options: [['UPPER', t('Upper Case', '대문자')], ['LOWER', t('Lower Case', '소문자')], ['TITLE', t('Title Case', '단어 첫 글자만 대문자')]], testid: 'rename-to', onChange: set(s, 'method') }))],
      };
      body.replaceChildren(
        row(t('Type', '종류'), select({ value: state.kind, options: RENAME_KINDS.map((k) => [k, kindName(k)]), testid: 'rename-kind', onChange: (v) => { state.kind = v; preview(); } })),
        row(t('Which', '대상'), select({ value: state.all ? 'ALL' : 'SELECT', options: [['SELECT', t('Selected', '선택한 것')], ['ALL', t('All', '모두')]], testid: 'rename-source', onChange: (v) => { state.all = v === 'ALL'; preview(); } })),
        ...state.steps.map((s, i) => h('section', { className: 'rename-step', dataset: { testid: `rename-step-${i}` } },
          row(`${i + 1}`, select({ value: s.type, options: RENAME_STEPS.map((k) => [k, t(...STEP_NAMES[k])]), testid: `rename-type-${i}`, onChange: (v) => { state.steps[i] = newStep(v); build(); } }), h('button', { type: 'button', className: 'icon-btn', title: t('Remove This Step', '이 단계 빼기'), disabled: state.steps.length < 2, onClick: () => { state.steps.splice(i, 1); build(); } }, icon('remove', 12))),
          ...fields[s.type](s))),
        button(t('Add a Step', '단계 추가'), () => { state.steps.push(newStep('REPLACE')); build(); }, { icon: 'add', className: 'block', testid: 'rename-add-step' }),
        seen);
      preview();
    };
    build();
    const opened = openDialog({ id: 'batch-rename', title: t('Batch Rename', '한꺼번에 이름 바꾸기'), icon: 'rename', width: 440, height: 480, body, actions: [button(t('Cancel', '취소'), () => opened.then((d) => d.close()), { icon: 'close', testid: 'rename-cancel' }), go] });
    return true;
  };

  ctx.showMemory = (rows) => {
    const size = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1024).toFixed(1)} KB`);
    const most = Math.max(1, ...rows.map((r) => r[2]));
    const heap = performance.memory?.usedJSHeapSize;
    openDialog({
      id: 'memory', title: t('Memory Statistics', '메모리 통계'), icon: 'scope', width: 460, height: 420,
      body: h('div', { className: 'memory-table', dataset: { testid: 'memory-table' } },
        rows.map(([kind, n, bytes]) => h('div', { className: 'memory-row' }, icon(KIND_ICONS[kind] ?? 'data', 14), h('span', null, enumName(kind)), h('b', null, String(n)), h('i', null, h('i', { style: { width: `${(bytes / most) * 100}%` } })), h('b', null, size(bytes)))),
        h('div', { className: 'note-line' }, `${t('In the file', '파일 속 크기')}: ${size(rows.reduce((sum, r) => sum + r[2], 0))}${heap ? ` · ${t('Used by the program', '프로그램이 쓰는 메모리')}: ${size(heap)}` : ''}`)),
    });
  };

  ctx.openRepeatHistory = () => {
    const list = [...(ctx.ran ?? [])].reverse();
    if (!list.length) return false;
    return app.askList(t('Repeat', '다시 하기'), list.slice(0, 24).map((r, i) => { const op = getOp(r.id); return { label: op ? nameOf(op) : r.id, icon: op?.icon ?? 'tool', testid: `repeat-${i}`, onClick: () => app.op('screen.repeat_history', { index: i }) }; }));
  };
  ctx.openUndoHistory = () => {
    const { items, index } = ctx.history.entries();
    return app.askList(t('Undo History', '실행 취소 기록'), items.map((label, i) => ({ label, icon: 'history', checked: i === index, testid: `history-${i}`, onClick: () => app.op('ed.undo_history', { item: i }) })).reverse());
  };

  /** The settings of the last operation in a window of their own: each change does it again with the new values. */
  app.openLastOp = () => {
    const { lastOp } = ctx;
    const op = lastOp && getOp(lastOp.id);
    if (!op || !op.props.some((p) => !p.hidden)) return false;
    const body = h('div', { className: 'ask-form remesh-form', dataset: { testid: 'redo-form' } });
    const build = () => { if (ctx.lastOp?.id === op.id) body.replaceChildren(presetRow(app, op.id, () => ctx.lastOp?.props ?? {}, (v) => { app.adjustLast(v); build(); }), ...propsForm(op, ctx.lastOp.props, (v) => { app.adjustLast(v); build(); })); };
    build();
    openDialog({ id: 'redo-last', title: nameOf(op), icon: op.icon ?? 'settings', width: 340, height: Math.min(460, 130 + 28 * op.props.filter((p) => !p.hidden).length), body, modal: false, resizable: true, actions: [button(t('Defaults', '기본값'), () => { app.op('wm.operator_defaults'); build(); }, { icon: 'reset', testid: 'redo-defaults' })] });
    return true;
  };
  const entry = (id, label, name, props = {}) => ({ label, icon: name, op: id, shortcut: getOp(id)?.key, testid: `edit-${id}`, disabled: !app.canRun(id), onClick: () => app.op(id, props) });
  app.screens.editRows = () => [
    null,
    entry('screen.repeat_last', t('Repeat Last', '마지막 작업 반복'), 'refresh'), entry('screen.repeat_history', t('Repeat History...', '작업 기록에서 반복...'), 'history', { index: -1 }),
    entry('screen.redo_last', t('Adjust Last Operation...', '마지막 작업 조정...'), 'settings'),
    null,
    entry('wm.batch_rename', t('Batch Rename...', '한꺼번에 이름 바꾸기...'), 'rename'),
    entry('wm.search_menu', t('Search the Menus...', '메뉴 검색...'), 'search'),
    { label: t('About This File', '이 파일의 상태'), icon: 'scope', testid: 'menu-file-state', items: () => [entry('wm.memory_statistics', t('Memory Statistics', '메모리 통계'), 'scope'), entry('wm.blend_strings_utf8_validate', t('Validate Text Encoding', '글자 부호 검사'), 'check'), entry('wm.previews_ensure', t('Refresh Previews', '미리보기 새로 만들기'), 'image'), entry('wm.previews_clear', t('Clear Previews', '미리보기 지우기'), 'clear'), entry('wm.operator_cheat_sheet', t('List of Operators', '작업 목록 만들기'), 'ed-text'), entry('wm.redraw_timer', t('Measure Drawing Speed', '그리기 속도 재기'), 'clock'), entry('wm.sysinfo', t('Save System Info...', '시스템 정보 저장...'), 'ed-info')] },
  ];
}

export function registerDialogOps(app) {
  const { ctx } = app;
  const quiet = { undo: false };
  register({ id: 'screen.redo_last', en: 'Redo Last', ko: '마지막 작업 조정', icon: 'settings', key: 'F9', ...quiet, poll: () => Boolean(ctx.lastOp), exec: () => (app.openLastOp() ? undefined : 'CANCELLED') });
  register({
    id: 'wm.redraw_timer', en: 'Redraw Timer', ko: '그리기 시간 재기', icon: 'clock', ...quiet,
    props: [choice('type', 'Type', '종류', 'DRAW', ['DRAW', 'DRAW_SWAP', 'DRAW_WIN', 'DRAW_WIN_SWAP', 'ANIM_STEP', 'ANIM_PLAY', 'UNDO']), int('iterations', 'Iterations', '횟수', 10, 1, 1000), { name: 'time_limit', en: 'Time Limit', ko: '시간 한도', type: 'number', def: 0, min: 0, step: 1 }],
    exec: (_, p) => {
      const views = () => app.editorsOf('view3d');
      const draw = { one: () => views().slice(0, 1).forEach((v) => v.api.draw()), all: () => { for (const m of app.screens.mounted) { m.instance.update?.(); m.instance.api?.draw?.(); m.instance.frame?.(); } } };
      const r = redrawTimes(app, p, draw);
      ctx.report(`${p.type}: ${r.count} times in ${r.ms.toFixed(1)} ms, ${(r.ms / r.count).toFixed(2)} ms each`, `${enumName(p.type)}: ${r.count}회 ${r.ms.toFixed(1)} ms, 한 번에 ${(r.ms / r.count).toFixed(2)} ms`);
    },
  });
  register({
    id: 'wm.sysinfo', en: 'Save System Info', ko: '시스템 정보 저장', icon: 'ed-info', ...quiet, props: [given('filepath', '')],
    exec: () => {
      (async () => {
        const info = await appInfo();
        const canvas = document.createElement('canvas');
        const gl = canvas.getContext('webgl2');
        const card = gl?.getExtension('WEBGL_debug_renderer_info');
        const lines = [
          ['Program', `My3DBlender ${info.version} (${info.commit ?? ''})`], ['System', [info.os, info.arch].filter(Boolean).join(' ')], ['Window', isTauri ? `Tauri ${info.tauri}` : navigator.userAgent], ['Processors', navigator.hardwareConcurrency], ['Screen', `${window.innerWidth} x ${window.innerHeight}, scale ${window.devicePixelRatio}`],
          ['Graphics', gl ? (card ? gl.getParameter(card.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) : 'no WebGL2'], ['WebGL', gl?.getParameter(gl.VERSION) ?? '-'], ['Largest texture', gl?.getParameter(gl.MAX_TEXTURE_SIZE) ?? '-'], ['WebGPU', navigator.gpu ? 'yes' : 'no'], ['Language', app.settings.language], ['Theme', app.settings.theme], ['Add-ons', (app.settings.addons?.enabled ?? []).join(', ') || '-'],
          ['Objects', app.doc.objects.length], ['Active', activeObject(app.doc)?.type ?? '-'],
        ];
        const data = memoryOf(app.doc).map(([kind, n, size]) => `  ${kind}: ${n}, ${(size / 1024).toFixed(1)} KB`);
        const last = app.logLines.filter((l) => l.kind === 'error').slice(-20).map((l) => `  ${reportText(l)}`);
        const text = `My3DBlender system information\n\n${lines.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\nData in the file\n${data.join('\n')}\n\nLast errors\n${last.join('\n') || '  -'}\n`;
        const target = await saveTextFile('system-info.txt', text, [{ name: 'Text', extensions: ['txt'] }]);
        if (target) app.status(t(`Saved ${target}`, `저장 완료: ${target}`));
      })().catch((error) => app.status(String(error?.message ?? error), true));
    },
  });
  void pyCall;
}
