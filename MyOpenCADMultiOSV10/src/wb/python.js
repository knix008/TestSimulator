// Python scripting commands (Tools and Macro menus) and the plain object group that scripts make with
// doc.addObject('App::DocumentObjectGroup', 'Group'). The work is done by src/py/app-python.js (app.python).
import { defineType, P } from '../core/types.js';
import { defineCommand } from './registry.js';

defineType('app.group', {
  wb: 'part', icon: 'appGroup', ko: '그룹', en: 'Group', base: 'Group', kind: 'group', group: true, placement: false,
  tipKo: '객체를 묶어 트리에서 한곳에 보여 주는 폴더입니다.', tipEn: 'A folder that keeps objects together in the tree.',
  props: [P('Group', 'linkList', [], { group: 'Base', ko: '객체', en: 'Objects' })],
  children: (o) => o.props.Group ?? [],
  build: () => ({}),
});

const py = (app) => app.python ?? null;

defineCommand('tools.pythonConsole', {
  icon: 'pyConsole', ko: 'Python 콘솔', en: 'Python console',
  tipKo: '아래 콘솔을 Python으로 바꾸고 입력란으로 갑니다 (App, Gui, Part, Sketcher …).', tipEn: 'Switches the console below to Python and puts the cursor in it (App, Gui, Part, Sketcher …).',
  run: (app) => py(app)?.openConsole(),
});

defineCommand('macro.stopScript', {
  icon: 'pyStop', ko: '스크립트 멈춤', en: 'Stop script',
  tipKo: '실행 중인 Python 스크립트나 매크로를 멈춥니다.', tipEn: 'Stops the running Python script or macro.',
  enabled: (app) => Boolean(py(app)?.busy()),
  run: (app) => py(app)?.stop(),
});

defineCommand('macro.macros', {
  icon: 'pyMacros', ko: '매크로 목록…', en: 'Macros…',
  tipKo: '매크로 폴더의 매크로(Python · JavaScript)를 실행·편집·삭제하고 폴더를 고릅니다.', tipEn: 'Runs, edits and deletes the macros in the macro folder (Python and JavaScript) and chooses the folder.',
  run: (app) => py(app)?.openMacroList(),
});

defineCommand('macro.addButton', {
  icon: 'pyToolbarButton', ko: '매크로 단추 추가…', en: 'Add macro button…',
  tipKo: '매크로 하나를 도구 모음의 단추로 만듭니다.', tipEn: 'Puts a macro on the toolbar as a button of its own.',
  run: (app) => py(app)?.addMacroButton(),
});

defineCommand('macro.addons', {
  icon: 'pyAddons', ko: '추가 기능 스크립트…', en: 'Add-on scripts…',
  tipKo: '시작할 때 실행할 Python 스크립트 폴더(사용자 명령·워크벤치)를 고르고 지금 실행합니다.', tipEn: 'Chooses the folder of Python scripts run at start (your own commands and workbenches) and runs them now.',
  run: (app) => py(app)?.openAddons(),
});
