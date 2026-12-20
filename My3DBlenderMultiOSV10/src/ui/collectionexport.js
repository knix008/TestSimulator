// Collections with their own list of files to write. A collection keeps { op, props, name } for each: the operator that writes the file, its settings, and
// the file's name. Where it goes is never in the document: the person exporting chooses the place every time, on the desktop, and a browser downloads it.
import { EXPORTERS, exporterId, exporterStem, exporterValues, fileNameOf } from '../core/exporters.js';
import { endingOf, SCENE_FILES, writeSceneFile } from '../core/sceneexport.js';
import { getOp, register } from '../core/ops.js';
import { given } from '../core/opprops.js';
import { zipFiles } from '../core/simexport.js';
import { activeLayer, findCollection, layerFlag, objectsIn, rootCollection, setLayerFlag } from '../core/viewlayers.js';
import { isTauri, invoke, saveBlobFile } from '../platform/native.js';
import { chooseFolder, writeTreeFiles } from '../platform/treefiles.js';
import { ask, showError } from './dialogs.js';
import { askOp } from './askop.js';
import { customPanel } from './custompropsui.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { t } from './i18n.js';
import { openMenuBelow } from './menus.js';
import { propsForm } from './opform.js';
import { pictureTools, saveScene } from './scenefilesui.js';
import { button, panel, row, textField, toggle, vecField } from './widgets.js';

const OF_SELECTION = new Set(['selected', 'use_selection', 'selected_objects_only', 'export_selected_objects']);

/** Writing whole scenes, under the reference's names, with what may go in. Run by a collection's exporter, the file joins the others. */
export function registerSceneExports(app) {
  for (const file of SCENE_FILES) {
    register({
      id: file.id, en: file.en, ko: file.ko, icon: 'export', undo: false, props: [...file.props, ...['check_existing', 'filepath'].filter((n) => !file.props.some((p) => p.name === n)).map((n) => given(n, n === 'filepath' ? '' : true))],
      exec: (ctx, p) => {
        const stem = app.exportTo?.name ?? (app.projectName ?? 'untitled').replace(/\.[^.]+$/, '');
        const bytes = writeSceneFile(app.doc, file, p, null, { name: stem, ...pictureTools(app) });
        if (bytes?.left?.length) app.log(t(`Left out: ${bytes.left.join('; ')}`, `내보내지 못한 것: ${bytes.left.join('; ')}`), 'warning');
        if (!bytes) { app.status(t('Nothing to export', '내보낼 것이 없습니다'), true); return 'CANCELLED'; }
        const files = bytes.files ?? [{ name: `${stem}.${endingOf(file, p)}`, bytes: typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes }];
        app.lastExport = files;
        if (app.exportTo) { app.exportTo.files.push(...files); return undefined; }
        saveScene(app, files, stem)
          .catch((error) => showError(t('Could not export', '내보낼 수 없습니다'), error?.message ?? error));
        return undefined;
      },
    });
  }
}

export function registerCollectionExport(app) {
  const active = (c) => findCollection(c.doc, c.doc.activeCollection);
  const wrong = (error) => showError(t('Could not export', '내보낼 수 없습니다'), error?.message ?? error);
  const done = (target, n) => { app.log(t(`Exported ${target}`, `${target} 내보내기 완료`), 'report'); app.status(n > 1 ? t(`Exported ${n} files: ${target}`, `파일 ${n}개 내보내기 완료: ${target}`) : t(`Exported ${target}`, `내보내기 완료: ${target}`)); };

  /** What some exporters make, as files in memory: { files, empty: the exporters nothing went into }. */
  app.exporterFiles = (list) => {
    const { doc } = app;
    const was = { selected: doc.selected, activeId: doc.activeId };
    const files = [];
    const empty = [];
    try {
      for (const [collection, e] of list) {
        const op = getOp(e.op);
        if (!EXPORTERS[e.op] || !op) continue;
        doc.selected = objectsIn(doc, collection.id, true).map((o) => o.id);
        app.exportTo = { name: exporterStem(collection, e), files: [] };
        const only = Object.fromEntries(op.props.filter((p) => OF_SELECTION.has(p.name)).map((p) => [p.name, true]));
        const values = { ...exporterValues(op, e), ...only };
        const ok = doc.selected.length > 0 && op.exec(app.ctx, values) !== 'CANCELLED' && app.exportTo.files.length > 0;
        if (ok) files.push(...app.exportTo.files); else empty.push([collection, e]);
      }
    } finally { app.exportTo = null; Object.assign(doc, was); }
    // Two of the same name: the later ones are numbered.
    const taken = new Set();
    const same = (a, b) => a.name === b.name && a.bytes.length === b.bytes.length && a.bytes.every((x, i) => x === b.bytes[i]);
    files.splice(0, files.length, ...files.filter((f, i) => files.findIndex((x) => same(x, f)) === i)); // a picture two files share
    for (const f of files) {
      const [, stem, end] = /^(.*?)(\.[^.]*)?$/s.exec(f.name);
      for (let i = 1; taken.has(f.name.toLowerCase()); i++) f.name = `${stem}.${String(i).padStart(3, '0')}${end ?? ''}`;
      taken.add(f.name.toLowerCase());
    }
    return { files, empty };
  };
  /** Into a folder the user chooses, asking before anything there is replaced; a browser gets one file, or an archive of several. */
  async function deliver(files, name) {
    app.lastExport = files;
    if (files.length === 1) { const end = files[0].name.split('.').pop(); const target = await saveBlobFile(files[0].name, new Blob([files[0].bytes]), [{ name: end.toUpperCase(), extensions: [end] }]); if (target) done(target, 1); return; }
    if (!isTauri) { const target = await saveBlobFile(`${name}.zip`, new Blob([zipFiles(files)]), [{ name: 'ZIP', extensions: ['zip'] }]); if (target) done(target, files.length); return; }
    const folder = (await (app.chooseFolder ?? chooseFolder)())?.replace(/[\\/]+$/, '');
    if (!folder) return;
    const there = [];
    for (const f of files) if (await invoke('read_base64_file', { path: `${folder}/${f.name}` }).then(() => true, () => false)) there.push(f.name);
    if (there.length && await ask({ title: t('Export', '내보내기'), message: t(`Replace in “${folder}”: ${there.join(', ')}?`, `“${folder}”에 이미 있습니다. 바꿀까요? ${there.join(', ')}`), buttons: [['cancel', t('Cancel', '취소')], ['write', t('Replace', '바꾸기'), true]] }) !== 'write') return;
    await writeTreeFiles(files.map((f) => [`${folder}/${f.name}`, f.bytes]));
    done(folder, files.length);
  }
  app.deliverFiles = deliver;
  const send = (list, name) => {
    const { files, empty } = app.exporterFiles(list);
    for (const [c, e] of empty) app.log(t(`${c.name}: nothing to write as ${EXPORTERS[e.op][0]}`, `${c.name}: ${EXPORTERS[e.op][0]}로 쓸 것이 없습니다`), 'warning');
    if (!files.length) { app.say(t('Nothing to export', '내보낼 것이 없습니다'), true); return 'CANCELLED'; }
    deliver(files, name).catch(wrong);
    return undefined;
  };
  const all = (collections) => collections.flatMap((c) => (c.exporters ?? []).map((e) => [c, e]));
  const has = (c) => Boolean(active(c)?.exporters?.length);
  const op = (id, en, ko, symbol, props, exec, more = {}) => register({ id, en, ko, icon: symbol, props, exec, ...more });

  op('collection.exporter_add', 'Add Exporter', '내보내기 추가', 'add', [given('name')], (c, p) => {
    const id = exporterId(p.name);
    if (!id) { app.say(t(`There is no exporter “${p.name}”`, `“${p.name}” 내보내기가 없습니다`), true); return 'CANCELLED'; }
    const at = active(c);
    (at.exporters ??= []).push({ op: id, props: {} });
    at.exporter = at.exporters.length - 1;
    return undefined;
  }, { poll: (c) => Boolean(active(c)) });
  op('collection.exporter_remove', 'Remove Exporter', '내보내기 제거', 'remove', [given('index', 0)], (c, p) => {
    const at = active(c);
    if (!at.exporters[p.index]) return 'CANCELLED';
    at.exporters.splice(p.index, 1);
    at.exporter = Math.max(0, Math.min(at.exporter ?? 0, at.exporters.length - 1));
    return undefined;
  }, { poll: has });
  op('collection.exporter_export', 'Export', '내보내기', 'export', [given('index', 0)], (c, p) => { const at = active(c); const e = at.exporters[p.index]; return e ? send([[at, e]], at.name) : 'CANCELLED'; }, { poll: has, undo: false });
  op('collection.export_all', 'Export All', '모두 내보내기', 'export', [], (c) => send(all([active(c)]), active(c).name), { poll: has, undo: false });
  op('wm.collection_export_all', 'Export All Collections', '컬렉션 모두 내보내기', 'export', [], (c) => send(all(c.doc.collections), app.projectName?.replace(/\.[^.]+$/, '') ?? 'untitled'), { poll: (c) => c.doc.collections.some((x) => x.exporters?.length), undo: false });

  const on = (c, id, props) => { app.doc.activeCollection = c.id; app.op(id, props); };
  const addRows = (c) => Object.keys(EXPORTERS).map((id) => ({ label: EXPORTERS[id][0], icon: 'add', testid: `exporter-add-${id}`, onClick: () => on(c, 'collection.exporter_add', { name: id }) }));
  /** An exporter's settings: everything but which objects, as those are the collection's. */
  const settings = (e) => ({ ...getOp(e.op), props: getOp(e.op).props.filter((p) => !OF_SELECTION.has(p.name)) });
  app.editExporter = (collection, e) => askOp(app, e.op, { height: 420, values: exporterValues(getOp(e.op), e), title: `${collection.name}: ${EXPORTERS[e.op][0]}`, run: (values) => { e.props = Object.fromEntries(Object.entries(values).filter(([k]) => !OF_SELECTION.has(k))); app.commit(t('Exporter', '내보내기')); } });
  app.exporterRows = (c) => [
    ...(c.exporters ?? []).map((e, index) => ({ label: `${exporterStem(c, e)}: ${EXPORTERS[e.op][0]}`, icon: 'new', testid: `exporter-${index}`, items: [
      { label: t('Export', '내보내기'), icon: 'export', testid: `exporter-export-${index}`, onClick: () => on(c, 'collection.exporter_export', { index }) },
      { label: t('Settings...', '설정...'), icon: 'settings', testid: `exporter-edit-${index}`, onClick: () => app.editExporter(c, e) },
      { label: t('Remove Exporter', '내보내기 제거'), icon: 'delete', testid: `exporter-remove-${index}`, onClick: () => on(c, 'collection.exporter_remove', { index }) },
    ] })),
    ...(c.exporters?.length ? [null, { label: t('Export All', '모두 내보내기'), icon: 'export', testid: 'exporter-export-all', onClick: () => on(c, 'collection.export_all') }] : []),
    { label: t('Add Exporter', '내보내기 추가'), icon: 'add', testid: 'exporter-add', items: addRows(c) },
    ...(app.canRun('wm.collection_export_all') ? [null, { label: t('Export All Collections', '컬렉션 모두 내보내기'), icon: 'export', op: 'wm.collection_export_all', testid: 'exporter-all', onClick: () => app.op('wm.collection_export_all') }] : []),
  ];

  // ─────────────── the Collection tab
  const small = (symbol, title, testid, onClick) => h('button', { type: 'button', className: 'icon-btn', title, dataset: { testid }, onClick: (e) => { e.stopPropagation(); onClick(e); } }, icon(symbol, 12));
  const exporterPanel = (c) => {
    const list = c.exporters ?? [];
    const at = Math.min(c.exporter ?? 0, list.length - 1);
    const e = list[at];
    return panel('col-exporters', t('Exporters', '내보내기'), [
      h('div', { className: 'slot-list', dataset: { testid: 'exporter-list' } }, list.map((x, i) => h('div', { className: `slot${i === at ? ' on' : ''}`, dataset: { testid: `exporter-slot-${i}` }, onClick: () => { c.exporter = i; app.invalidate(); } },
        icon('new', 12), h('span', { className: 'name' }, `${exporterStem(c, x)}.${EXPORTERS[x.op][1]}`),
        small('export', t('Export', '내보내기'), `exporter-run-${i}`, () => on(c, 'collection.exporter_export', { index: i })), small('remove', t('Remove Exporter', '내보내기 제거'), `exporter-drop-${i}`, () => on(c, 'collection.exporter_remove', { index: i }))))),
      h('div', { className: 'btn-row' },
        button(t('Add', '추가'), (ev) => openMenuBelow(ev.currentTarget, addRows(c)), { icon: 'add', testid: 'exporter-add-menu' }),
        button(t('Export All', '모두 내보내기'), () => on(c, 'collection.export_all'), { icon: 'export', disabled: !list.length, testid: 'exporter-run-all' })),
      ...(e ? [
        row(t('File Name', '파일 이름'), textField({ value: e.name ?? '', placeholder: c.name, testid: 'exporter-name', onChange: (v) => { const name = fileNameOf(v); if (name) e.name = name; else delete e.name; app.changed(t('Exporter', '내보내기'), true); } })),
        ...propsForm(settings(e), exporterValues(getOp(e.op), e), (next) => { Object.assign(e.props, next); app.changed(t('Exporter', '내보내기'), true); }),
      ] : [h('div', { className: 'note-line' }, t('Each exporter writes everything in this collection to its own file. The folder is chosen when exporting.', '내보내기마다 이 컬렉션에 든 것을 파일 하나로 씁니다. 폴더는 내보낼 때 고릅니다.'))]),
    ], { icon: 'export' });
  };
  app.collectionTab = () => {
    const { doc } = app;
    const c = findCollection(doc, doc.activeCollection) ?? rootCollection(doc);
    const root = c === rootCollection(doc);
    const sw = (value, label, testid, set) => toggle({ value, label, testid, onChange: (v) => { set(v); app.changed(label, true); } });
    const own = (key, label) => sw(!c[key], label, `col-${key}`, (v) => { if (v) delete c[key]; else c[key] = true; });
    const layer = activeLayer(doc);
    const flag = (key, label, not = false) => sw(layerFlag(layer, c.id, key) !== not, label, `col-${key}`, (v) => setLayerFlag(doc, c.id, key, v !== not));
    return [
      panel('col-name', t('Collection', '컬렉션'), [row(t('Name', '이름'), textField({ value: c.name, testid: 'col-name', onChange: (v) => { c.name = v.trim() || c.name; app.changed(t('Name', '이름'), true); } }))], { icon: 'collection' }),
      ...(root ? [] : [
        panel('col-visibility', t('Visibility', '보이기'), [own('hideSelect', t('Selectable', '선택할 수 있음')), own('hideViewport', t('Show in Viewports', '뷰포트에 보이기')), own('hideRender', t('Show in Renders', '렌더에 보이기'))], { icon: 'eye' }),
        panel('col-layer', t('View Layer', '뷰 레이어'), [flag('exclude', t('Include', '넣기'), true), flag('holdout', t('Holdout', '구멍으로')), flag('indirectOnly', t('Indirect Only', '간접 빛에만'))], { icon: 'view-layer' }),
        panel('col-instancing', t('Instancing', '인스턴싱'), [h('div', { className: 'note-line' }, t('Instance Offset', '인스턴스 오프셋')), vecField({ value: [...(c.instanceOffset ?? [0, 0, 0])], step: 0.1, testid: 'col-instanceOffset', onChange: (v, final) => { c.instanceOffset = [...v]; app.changed(t('Instance Offset', '인스턴스 오프셋'), final); } })], { icon: 'duplicate', closed: !c.instanceOffset }),
      ]),
      exporterPanel(c), customPanel(app, c, `collection:${c.id}`, 'c-props'),
    ];
  };
}
