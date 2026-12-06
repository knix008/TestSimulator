// Tools › Add-on manager: the command that opens it (the manager itself is src/addons/manager.js, app.addons).
import { defineCommand } from './registry.js';

defineCommand('tools.addonManager', {
  icon: 'addonManager', ko: '추가 기능 관리자…', en: 'Add-on manager…',
  tipKo: '매크로와 Python 워크벤치를 설치·업데이트·제거하고 켜고 끕니다: 프로그램에 든 목록이나 주소(스크립트 파일, git 저장소 ZIP)에서.',
  tipEn: 'Installs, updates, removes, enables and disables macros and Python workbenches: from the list that comes with the program or from an address (a script file, a git repository ZIP).',
  run: (app) => app.addons?.open(),
});
