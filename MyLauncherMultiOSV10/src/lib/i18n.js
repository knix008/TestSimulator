// Tiny i18n: `t(key, params)` with Korean (the reference UI) and English.
import { useSyncExternalStore } from 'react';

const ko = {
  appName: 'MyLauncher',
  ready: '준비됨',

  // start screen (the background texts come from MyEditor)
  start_checking: '최신 상태 확인 중…', start_random_now: '랜덤', start_random_now_tip: '지금 다른 배경으로 바꿉니다', start_random_open: '열 때마다 랜덤', start_auto: '자동 변경', start_every: '바꾸는 간격 (5~3600초)', start_every_less: '간격 줄이기', start_every_more: '간격 늘리기', start_seconds: '초', start_order: '바꾸는 순서', start_order_random: '랜덤', start_order_next: '순서대로',
  start_move_card: "카드 옮기기 (끌기)", start_resize_card: "크기 조절 (끌기) · 두 번 클릭하면 내용에 맞춤", start_arrange: "카드 정렬", start_arrange_tip: "카드를 기본 배치로 되돌립니다", start_background: "배경 효과", start_speed_down: "느리게", start_speed_up: "빠르게", start_speed_reset: "속도 초기화", start_reset: "초기화", start_reset_tip: "배경 효과의 모든 설정(배경, 투명도, 속도)을 처음 값으로 되돌립니다", start_transparency: "배경 투명도 (%)", start_motion: "전체 속도 (%)", start_speed_camera: "카메라 이동 (%)", start_speed_objects: "물체 움직임 (%)", start_speed_sky: "하늘·빛 (%)", start_scene_terminal: "터미널", start_scene_coderain: "코드 비", start_scene_circuit: "회로", start_scene_racks: "서버실", start_scene_git: "브랜치", start_scene_tokens: "토큰", start_scene_binary: "이진수", start_scene_keyboard: "키보드", start_scene_chip: "칩", start_scene_network: "네트워크", start_scene_stack: "호출 스택", start_scene_ast: "구문 트리", start_scene_debug: "디버거", start_scene_containers: "컨테이너", start_scene_fiber: "광섬유", start_scene_hex: "16진수", start_scene_pipeline: "파이프라인", start_scene_repo: "저장소", start_scene_api: "API", start_scene_glyphs: "기호", start_scene_memory: "메모리",
  set_start: '시작 화면', set_start_launch: '시작할 때', set_start_guide: '시작 화면에서 사용 설명서를 열어 볼지 묻기', set_start_guide_hint: '「다시 묻지 않기」를 눌렀어도 여기서 다시 켤 수 있습니다. 다음에 시작 화면이 열릴 때 묻습니다.', set_start_open_guide: '지금 사용 설명서 열기',
  start_source_settings: '저장소 설정', start_source_settings_tip: '설정 › 저장소에서 저장소를 추가 · 다시 검사 · 제거합니다', start_no_installed_src: '저장소를 등록하면 그 저장소의 프로그램 중 이 컴퓨터에 설치된 것이 여기에 나타납니다.',
  jt_install: '{name} 설치', jt_update: '{name} 업데이트', jt_build: '{name} 빌드', jt_uninstall: '{name} 제거', jt_tool: '빌드 도구 설치: {name}',
  tt_hint: '클릭: 자세한 정보', tt_hint_installed: '클릭: 자세한 정보 · 더블클릭: 실행',
  cmp_title: '저장소와 비교', cmp_latest: '최신', cmp_update: '업데이트 있음', cmp_newer: '설치본이 더 새로움', cmp_unknown: '비교 불가', cmp_none: '설치되지 않음', cmp_by_commit: '빌드한 폴더 기준', cmp_by_version: '버전 번호 기준', cmp_by_date: '설치 시각과 저장소의 마지막 변경 시각 기준', cmp_dates: '설치 {installed} · 저장소 변경 {changed}',
  refresh: '새로 고침', tip_refresh: '저장소를 다시 읽고 설치된 프로그램과 비교합니다 (백그라운드, F5)',
  start_nav: '시작', tip_start: '시작 화면 열기 / 닫기', start_lead: 'GitHub 저장소의 프로그램을 받아 빌드 환경을 갖추고, 빌드 · 설치 · 업데이트 · 제거까지 관리합니다.', start_begin: '시작하기', start_add_text: 'GitHub 저장소의 프로그램을 목록에 올립니다', start_check_text: '새 프로그램과 업데이트를 확인합니다', start_all_text: '모든 프로그램을 봅니다', start_tools_text: '빌드 도구를 확인하고 설치합니다', start_settings_text: '업데이트 간격, 폴더, 테마를 바꿉니다', start_guide: '사용 설명서', start_guide_text: '모든 기능을 그림과 함께 별도 창에서 봅니다', start_news: '새 소식', start_no_news: '새 프로그램과 업데이트가 없습니다.', start_installed: '설치된 프로그램', start_no_installed: '아직 설치한 프로그램이 없습니다.', start_sources: '저장소', start_no_sources: '등록된 저장소가 없습니다.', start_show_always: '시작할 때 시작 화면 보기', start_close: '목록으로', guide_ask_title: '사용 설명서', guide_ask_text: '사용 설명서를 열어 볼까요? 저장소 등록부터 설치 · 업데이트 · 제거까지 그림과 함께 설명합니다.', guide_ask_open: '설명서 열기', guide_ask_later: '나중에', guide_ask_never: '다시 묻지 않기',

  // menus
  m_file: '파일', m_edit: '편집', m_app: '프로그램', m_view: '보기', m_help: '도움말',
  add_source: '저장소 추가…', check_all: '업데이트 확인', settings: '설정', settings_menu: '설정…', exit: '종료',
  undo: '실행 취소', redo: '다시 실행',
  install: '설치', update: '업데이트', reinstall: '다시 설치', build_only: '빌드만', launch: '실행', uninstall: '제거…', uninstall_btn: '제거', cancel_job: '작업 취소',
  open_github: 'GitHub 에서 보기', open_source_dir: '소스 폴더 열기', open_install_dir: '설치 폴더 열기', open_data_dir: '데이터 폴더 열기', clean_source: '소스 폴더 정리',
  hide_app: '목록에서 숨기기', show_app: '목록에 다시 표시', favorite: '즐겨찾기', mark_all_seen: '새 프로그램 모두 확인함',
  v_catalog: '모든 프로그램', v_new: '새 프로그램', v_installed: '설치됨', v_updates: '업데이트', v_favorites: '즐겨찾기', v_jobs: '작업',
  ul_title: '보기 방식', ul_icons: '큰 아이콘', ul_tiles: '타일', ul_list: '목록', ul_details: '자세히', ul_size: '크기', ul_smaller: '작게', ul_larger: '크게', col_changed: '바뀐 날짜',
  layout_grid: '격자', layout_list: '목록', toolbar: '도구 모음', statusbar: '상태 표시줄',
  show_unsupported: '이 OS 에서 실행되지 않는 프로그램 표시', show_hidden: '숨긴 프로그램 표시',
  about: '정보', menu_info: '정보', help_usage: '사용 설명서', help_title: '사용 설명서', help_font_size: '글자 크기', help_font_reset: '기본 크기', help_print: '설명서 인쇄', help_search: '설명서에서 찾기', help_found: '{n}개 장에서 찾음',

  // window
  win_minimize: '최소화', win_maximize: '최대화', win_restore: '이전 크기로', win_close: '닫기', win_resize: '창 크기 조절',
  panel_left: '왼쪽 패널', panel_right: '속성 패널', panel_bottom: '작업 패널', panel_collapse: '접기', panel_expand: '펼치기',

  // toolbar
  tb_add: '저장소', tb_check: '확인', tb_install: '설치', tb_update: '업데이트', tb_build: '빌드', tb_launch: '실행', tb_uninstall: '제거', tb_cancel: '취소',
  tip_add: '저장소 추가 (Ctrl+N) — GitHub 저장소의 프로그램을 목록에 올립니다', tip_check: '모든 저장소에서 새 프로그램과 업데이트 확인 (F5)',
  tip_install: '받기 → 빌드 → 설치 (설치 창에서 진행이 필요할 수 있습니다)', tip_update: '새 버전을 받아 빌드하고 설치', tip_build: '설치하지 않고 빌드만 합니다',
  tip_launch: '설치된 프로그램 실행 (더블클릭)', tip_uninstall: '프로그램 제거 (사용자 데이터 삭제 여부 선택)', tip_cancel: '진행 중인 작업 취소',
  tip_undo: '실행 취소 (Ctrl+Z)', tip_redo: '다시 실행 (Ctrl+Y)', tip_layout: '보는 방식 바꾸기 (큰 아이콘 · 타일 · 목록 · 자세히)', tip_kind: '종류로 거르기', tip_sort: '정렬',
  tip_next_theme: '다음 테마: {theme}', tip_theme: '테마 목록', tip_language: '언어', tip_settings: '설정 (Ctrl+,)', tip_about: 'MyLauncher 정보',
  search_ph: '프로그램 찾기…', kind_all: '모든 종류', sort_name: '이름순', sort_updated: '최근 변경순', sort_kind: '종류순',
  set_theme_dark: '어두운 테마', set_theme_light: '밝은 테마',

  // sidebar
  sb_default: '기본', sb_views: '보기', sb_sources: '저장소', sb_all_sources: '모든 저장소', sb_add_source: '저장소 추가', sb_rescan: '다시 검사', sb_remove_source: '저장소 제거', sb_open_repo: 'GitHub 에서 열기',
  sb_no_sources: '등록된 저장소가 없습니다.\nGitHub 저장소를 추가하면 그 안의 프로그램이 모두 목록에 나타납니다.',
  sb_scanning: '검사 중…', sb_scan_error: '검사 실패: {msg}', sb_apps: '프로그램 {n}개',

  // catalog
  c_empty: '표시할 프로그램이 없습니다.', c_empty_filter: '조건에 맞는 프로그램이 없습니다.', c_count: '{n}개',
  badge_new: '새 프로그램', badge_installed: '설치됨', badge_update: '업데이트', badge_unsupported: '이 OS 미지원', badge_hidden: '숨김', badge_removed: '저장소에서 삭제됨',
  badge_running: '진행 중', badge_queued: '대기', badge_failed: '실패', badge_not_buildable: '빌드 방법 없음',
  col_name: '이름', col_kind: '종류', col_version: '저장소 버전', col_installed: '설치 버전', col_status: '상태', col_path: '경로',
  installed_empty: '설치된 프로그램이 없습니다.\n모든 프로그램에서 고른 뒤 설치하세요.', installed_hint: '더블클릭으로 실행 · 오른쪽 클릭으로 메뉴',
  updates_empty: '모든 프로그램이 최신입니다.', update_all: '모두 업데이트',
  new_empty: '새로 올라온 프로그램이 없습니다.',

  // properties
  p_none: '프로그램을 고르세요', p_status: '상태', p_installed: '설치 버전', p_repo_version: '저장소 버전', p_method: '설치 방식', p_location: '설치 위치', p_kind: '종류', p_source: '저장소',
  p_changed: '마지막 변경', p_build: '마지막 빌드', p_not_installed: '설치되지 않음', p_installed_outside: '(MyLauncher 밖에서 설치됨)',
  p_updates: '업데이트', p_auto_update: '자동 업데이트', au_off: '끔', au_notify: '알림', au_auto: '자동 설치', p_silent: '자동 업데이트는 설치 창 없이 (지원하는 설치 프로그램만)',
  p_uninstall: '제거', p_remove_data: '제거할 때 사용자 데이터도 삭제', p_data_paths: '사용자 데이터 폴더', p_data_none: '알려진 데이터 폴더가 없습니다.', p_add_path: '폴더 추가', p_path_ph: '데이터 폴더 경로',
  p_exists: '있음', p_missing: '없음', p_unsafe: '보호됨 (삭제하지 않음)',
  p_build_sec: '빌드', p_steps: '빌드 단계', p_tools: '필요한 도구', p_build_cmd: '빌드 명령 (비우면 자동)', p_artifact: '결과 파일 패턴 (예: dist/*.exe)', p_source_dir: '소스 폴더',
  p_other: '기타', p_hidden: '목록에서 숨김', p_fav: '즐겨찾기', p_note: '참고',
  meth_installer: '설치 프로그램', meth_portable: '복사 설치', meth_app: '앱 번들', meth_deb: 'deb 패키지', meth_rpm: 'rpm 패키지',
  os_win: 'Windows', os_linux: 'Linux', os_mac: 'macOS',

  // jobs / log
  j_title: '작업', j_log: '로그', j_empty: '작업이 없습니다.', j_clear: '끝난 작업 지우기', j_select: '작업을 고르면 로그가 보입니다.',
  j_queued: '대기 중', j_running: '진행 중', j_done: '완료', j_failed: '실패', j_cancelled: '취소됨', j_gone: '없음',
  st_tools: '빌드 도구', st_source: '소스 받기', st_build: '빌드', st_install: '설치', st_verify: '확인', st_uninstall: '제거', st_data: '사용자 데이터', st_download: '내려받기', st_cleanup: '정리 (받은 것 · 빌드한 것 삭제)', j_cancelling: '취소하는 중',
  user_installer: '설치 프로그램 창에서 설치를 진행하세요.', user_uninstaller: '제거 프로그램 창에서 제거를 진행하세요.', user_tool_admin: '관리자 권한 확인 창에서 허용하세요.',
  jp_hide: '숨기기', copy_log: '로그 복사', open_log: '로그 파일 열기', follow: '자동 스크롤',

  // status bar
  s_counts: '저장소 {s} · 프로그램 {a} · 설치 {i}', s_updates: '업데이트 {n}', s_new: '새 프로그램 {n}', s_jobs: '작업 {n}', s_next: '다음 확인 {time}', s_last: '마지막 확인 {time}', s_never: '확인 안 함', s_checking: '확인 중…',

  // dialogs
  pr_printer: '프린터', pr_reading: '프린터를 찾는 중…', pr_none: '설치된 프린터가 없습니다', pr_system: '프린터 · 매수 · 양면은 [인쇄]를 누르면 열리는 시스템 인쇄 창에서 고릅니다.', pr_copies: '매수', pr_color: '색', pr_color_on: '컬러', pr_color_off: '흑백',
  pr_duplex: '양면 인쇄', pr_duplex_off: '단면', pr_duplex_long: '양면 (긴 쪽으로 넘김)', pr_duplex_short: '양면 (짧은 쪽으로 넘김)', pr_page: '페이지 설정', pr_paper: '용지', pr_direction: '방향', pr_portrait: '세로', pr_landscape: '가로', pr_font: '글자 크기',
  pr_margins: '여백', pr_m_top: '위', pr_m_bottom: '아래', pr_m_left: '왼쪽', pr_m_right: '오른쪽', pr_content: '인쇄할 내용', pr_range: '인쇄할 쪽', pr_range_ph: '전체 (예: 1-3, 5)', pr_header: '머리글', pr_numbers: '쪽 번호', pr_with_toc: '차례 넣기', pr_toc: '차례', pr_pictures: '그림 넣기', pr_break: '장마다 새 쪽에서 시작',
  pr_chapters: '장', pr_all: '모두', pr_this: '지금 장만', pr_preview: '미리 보기', pr_prev: '이전 쪽', pr_next: '다음 쪽', pr_zoom_in: '크게', pr_zoom_out: '작게', pr_fit: '한 쪽 보기', pr_empty: '인쇄할 장을 하나 이상 고르세요.', pr_print: '인쇄', pr_pdf: 'PDF로 저장…',
  pr_working: '인쇄하는 중…', pr_sent: '{name} 프린터로 {n}쪽을 보냈습니다.', pr_saved: 'PDF 파일로 저장했습니다.', pr_err_unavailable: '프린터를 사용할 수 없습니다. 전원과 연결을 확인하세요.', pr_err_failed: '인쇄하지 못했습니다.', pr_err_timeout: '프린터가 응답하지 않습니다.',
  ok: '확인', cancel: '취소', set_defaults: '기본값으로', set_defaults_tip: '설정을 처음 값으로 되돌립니다 (확인을 눌러야 저장됩니다). 언어 · GitHub 토큰 · 내 테마 · 저장소는 그대로 둡니다.', close: '닫기', add: '추가', remove: '제거', browse: '찾아보기…', save: '저장', apply: '적용', yes: '예', no: '아니요',
  add_title: '저장소 추가', add_url: 'GitHub 저장소 주소', add_url_ph: 'https://github.com/owner/repo  (또는 …/tree/main/폴더)', add_branch: '브랜치 (비우면 기본 브랜치)',
  add_hint: '저장소 안의 프로그램(Tauri · Electron · .NET · Rust · Go · CMake …)을 찾아 목록에 올립니다. 나중에 저장소에 새 프로그램이 생기면 자동으로 목록에 추가됩니다. 특정 폴더 주소를 주면 그 폴더만 봅니다.',
  add_busy: '저장소를 읽는 중… (큰 저장소는 30초 정도 걸립니다)', add_done: '프로그램 {n}개를 찾았습니다.',
  un_title: '프로그램 제거', un_text: '{name} 을(를) 제거합니다.', un_data: '사용자 데이터도 삭제 (설정 · 기록 · 캐시)', un_remember: '이 선택을 이 프로그램의 기본값으로 저장',
  un_installer_note: '제거 프로그램 창이 열리면 그 창에서 진행하세요.', un_no_paths: '삭제할 데이터 폴더가 없습니다.',
  rm_source_title: '저장소 제거', rm_source_text: '{name} 저장소를 목록에서 뺍니다. 설치된 프로그램은 그대로 둡니다.',
  err_title: '오류', notice: '알림', quit_busy: '진행 중인 작업이 있습니다. 종료하면 작업이 취소됩니다.',
  about_title: 'MyLauncher 정보', about_desc: 'GitHub 저장소의 프로그램을 받아 빌드 환경을 갖추고, 빌드 · 설치 · 업데이트 · 제거까지 관리합니다.', about_version: '버전', about_build: '빌드', about_config: '설정 폴더', about_host: '실행 환경',

  // toasts
  t_new_apps: '새 프로그램 {n}개: {names}', t_updates: '업데이트 {n}개: {names}', t_installed: '설치 완료: {name}', t_updated: '업데이트 완료: {name}', t_built: '빌드 완료: {name}', t_uninstalled: '제거 완료: {name}',
  t_failed: '실패: {name} — {msg}', t_user_step: '{name}: 설치 창에서 진행하세요', t_check_done: '확인 완료 — 새 프로그램 {n}개, 업데이트 {u}개', t_check_err: '확인 실패: {msg}',
  t_view: '보기', t_run: '실행', t_log: '로그',

  // settings
  settings_title: '설정', set_general: '일반', set_updates: '업데이트', set_tools: '빌드 도구', set_sources: '저장소', set_theme: '테마',
  set_language: '언어', set_lang_ko: '한국어', set_lang_en: 'English', set_theme_pick: '테마',
  set_check_start: '시작할 때 업데이트 확인', set_interval: '확인 간격', set_minutes: '분', set_interval_off: '0 = 자동 확인 안 함',
  set_default_au: '새 프로그램의 자동 업데이트', set_default_rm: '새 프로그램은 제거할 때 사용자 데이터 삭제', set_silent: '자동 업데이트는 설치 창 없이 설치 (지원하는 경우)', set_notify_new: '새 프로그램이 생기면 알림',
  set_auto_tools: '필요한 빌드 도구를 자동으로 내려받아 설치', set_prefer_managed: 'MyLauncher 가 받은 도구를 시스템 도구보다 먼저 사용',
  set_token: 'GitHub 토큰 (선택 — 비공개 저장소 · 요청 한도 증가)', set_token_ph: 'ghp_… (이 컴퓨터의 설정 파일에만 저장)',
  set_workdir: '작업 폴더 (소스 · 빌드)', set_installroot: '복사 설치 폴더 (설치 프로그램이 없는 프로그램)', set_keep_sources: '빌드 후 소스 유지 (다음 빌드가 빨라짐)', set_default_folder: '(기본값)',
  set_tools_dir: '도구 폴더', set_tools_refresh: '다시 검사',
  tool_managed: 'MyLauncher 설치', tool_system: '시스템', tool_missing: '없음', tool_outdated: '버전 낮음', tool_installing: '설치 중…',
  inv_reading: '설치된 프로그램을 읽는 중입니다…', inv_failed: '설치된 프로그램을 읽지 못했습니다. 잠시 뒤 다시 읽습니다.',
  popup_failed: '창을 열지 못했습니다.',
  tool_install: '설치', tool_reinstall: '다시 설치', tool_reinstall_all: '모두 다시 설치', tool_install_missing: '없는 도구 설치 ({n})', tool_all_hint: '도구에 문제가 있으면 다시 설치하세요. 실패하면 이전 것으로 되돌립니다.', tool_all_ask: '차례로 다시 설치합니다 (시간이 걸립니다): {names}', tool_re_managed: 'MyLauncher 의 도구 폴더에 새로 받아 설치합니다', tool_re_own: '시스템에 있는 것은 그대로 두고 MyLauncher 의 도구 폴더에 따로 설치합니다', tool_re_system: '시스템의 설치 프로그램 · 패키지 관리자로 다시 설치 (복구) 합니다', tool_remove: '삭제', tool_admin: '관리자', tool_col_tool: '도구', tool_col_status: '상태', tool_col_version: '버전', tool_col_path: '위치',
  set_sources_hint: '등록된 저장소의 프로그램이 목록에 나타납니다. 저장소에 새 프로그램이 생기면 다음 확인 때 자동으로 추가됩니다.',
  tc_title: '사용자 정의 테마', tc_new: '새 테마', tc_new_tip: '지금 테마({name})의 색으로 새 테마를 만듭니다', tc_new_name: '내 테마', tc_empty: '아직 없습니다. 새 테마를 누르면 지금 테마를 바탕으로 만들어집니다.', tc_pick: '편집하려면 사용자 정의 테마를 고르세요.',
  tc_name: '이름', tc_dark: '어두움', tc_light: '밝음', tc_delete: '삭제',
  tc_bg: '배경', tc_panel: '패널', tc_raised: '막대 · 메뉴', tc_hover: '가리킬 때', tc_active: '선택 (비활성)', tc_border: '테두리', tc_borderStrong: '진한 테두리', tc_text: '글자', tc_textDim: '흐린 글자', tc_accent: '강조', tc_accentStrong: '진한 강조', tc_accentText: '강조 위 글자', tc_folder: '폴더 · 경고', tc_file: '파일', tc_danger: '위험',
  src_col_repo: '저장소', src_col_branch: '브랜치', src_col_apps: '프로그램', src_col_scan: '마지막 검사',
};

const en = {
  appName: 'MyLauncher',
  ready: 'Ready',
  start_checking: 'Checking for changes…', start_random_now: 'Random', start_random_now_tip: 'Another background now', start_random_open: 'Random each time', start_auto: 'Change by itself', start_every: 'Every (5 to 3600 seconds)', start_every_less: 'More often', start_every_more: 'Less often', start_seconds: 's', start_order: 'Order', start_order_random: 'At random', start_order_next: 'In turn',
  start_move_card: "Move the card (drag)", start_resize_card: "Resize (drag) · double-click to fit the content", start_arrange: "Arrange cards", start_arrange_tip: "Put the cards back in the default arrangement", start_background: "Background", start_speed_down: "Slower", start_speed_up: "Faster", start_speed_reset: "Reset speeds", start_reset: "Reset", start_reset_tip: "Put every background setting (scene, transparency, speeds) back to its default", start_transparency: "Background transparency (%)", start_motion: "Overall speed (%)", start_speed_camera: "Camera (%)", start_speed_objects: "Objects (%)", start_speed_sky: "Sky and light (%)", start_scene_terminal: "Terminal", start_scene_coderain: "Code rain", start_scene_circuit: "Circuit", start_scene_racks: "Racks", start_scene_git: "Branches", start_scene_tokens: "Tokens", start_scene_binary: "Binary", start_scene_keyboard: "Keyboard", start_scene_chip: "Chip", start_scene_network: "Network", start_scene_stack: "Call stack", start_scene_ast: "Syntax tree", start_scene_debug: "Debugger", start_scene_containers: "Containers", start_scene_fiber: "Fiber", start_scene_hex: "Hex", start_scene_pipeline: "Pipeline", start_scene_repo: "Repository", start_scene_api: "API", start_scene_glyphs: "Glyphs", start_scene_memory: "Memory",
  set_start: 'Start screen', set_start_launch: 'At start', set_start_guide: "Ask on the start screen whether to open the user's guide", set_start_guide_hint: "Turns the question back on after Don't ask again; it is asked the next time the start screen opens.", set_start_open_guide: "Open the user's guide now",
  start_source_settings: 'Repository settings', start_source_settings_tip: 'Add, scan again or remove repositories in Settings › Repositories', start_no_installed_src: 'Add a repository: the programs of it that are installed on this computer show up here.',
  jt_install: 'Install {name}', jt_update: 'Update {name}', jt_build: 'Build {name}', jt_uninstall: 'Uninstall {name}', jt_tool: 'Install build tool: {name}',
  tt_hint: 'Click: details', tt_hint_installed: 'Click: details · Double-click: run',
  cmp_title: 'Against the repository', cmp_latest: 'Up to date', cmp_update: 'Update available', cmp_newer: 'Installed is newer', cmp_unknown: 'Cannot compare', cmp_none: 'Not installed', cmp_by_commit: 'by the folder it was built from', cmp_by_version: 'by version number', cmp_by_date: 'by when it was installed and when its folder last changed', cmp_dates: 'installed {installed} · changed {changed}',
  refresh: 'Refresh', tip_refresh: 'Read the repositories again and compare the installed programs (in the background, F5)',
  start_nav: 'Start', tip_start: 'Show / hide the start screen', start_lead: 'Fetch programs from GitHub repositories, set up their build tools, and build, install, update and remove them.', start_begin: 'Begin', start_add_text: 'List the programs of a GitHub repository', start_check_text: 'Look for new programs and updates', start_all_text: 'See every program', start_tools_text: 'Check and install the build tools', start_settings_text: 'Update interval, folders, themes', start_guide: "User's guide", start_guide_text: 'Every feature with pictures, in a window of its own', start_news: "What's new", start_no_news: 'No new programs and no updates.', start_installed: 'Installed programs', start_no_installed: 'Nothing installed yet.', start_sources: 'Repositories', start_no_sources: 'No repository yet.', start_show_always: 'Show the start screen at start', start_close: 'To the list', guide_ask_title: "User's guide", guide_ask_text: "Open the user's guide? It shows everything from adding a repository to installing, updating and removing, with pictures.", guide_ask_open: 'Open the guide', guide_ask_later: 'Later', guide_ask_never: "Don't ask again",
  m_file: 'File', m_edit: 'Edit', m_app: 'Program', m_view: 'View', m_help: 'Help',
  add_source: 'Add repository…', check_all: 'Check for updates', settings: 'Settings', settings_menu: 'Settings…', exit: 'Exit',
  undo: 'Undo', redo: 'Redo',
  install: 'Install', update: 'Update', reinstall: 'Reinstall', build_only: 'Build only', launch: 'Run', uninstall: 'Uninstall…', uninstall_btn: 'Uninstall', cancel_job: 'Cancel job',
  open_github: 'View on GitHub', open_source_dir: 'Open source folder', open_install_dir: 'Open install folder', open_data_dir: 'Open data folder', clean_source: 'Clean source folder',
  hide_app: 'Hide from the list', show_app: 'Show in the list again', favorite: 'Favorite', mark_all_seen: 'Mark all new programs as seen',
  v_catalog: 'All programs', v_new: 'New programs', v_installed: 'Installed', v_updates: 'Updates', v_favorites: 'Favorites', v_jobs: 'Jobs',
  ul_title: 'View', ul_icons: 'Large icons', ul_tiles: 'Tiles', ul_list: 'List', ul_details: 'Details', ul_size: 'Size', ul_smaller: 'Smaller', ul_larger: 'Larger', col_changed: 'Changed',
  layout_grid: 'Grid', layout_list: 'List', toolbar: 'Toolbar', statusbar: 'Status bar',
  show_unsupported: 'Show programs that do not run on this OS', show_hidden: 'Show hidden programs',
  about: 'About', menu_info: 'About', help_usage: "User's guide", help_title: "User's guide", help_font_size: 'Text size', help_font_reset: 'Default size', help_print: 'Print the guide', help_search: 'Search the guide', help_found: 'Found in {n} chapters',
  win_minimize: 'Minimize', win_maximize: 'Maximize', win_restore: 'Restore', win_close: 'Close', win_resize: 'Resize the window',
  panel_left: 'Left panel', panel_right: 'Properties panel', panel_bottom: 'Jobs panel', panel_collapse: 'Collapse', panel_expand: 'Expand',
  tb_add: 'Repository', tb_check: 'Check', tb_install: 'Install', tb_update: 'Update', tb_build: 'Build', tb_launch: 'Run', tb_uninstall: 'Uninstall', tb_cancel: 'Cancel',
  tip_add: 'Add a repository (Ctrl+N) — lists the programs of a GitHub repository', tip_check: 'Check every repository for new programs and updates (F5)',
  tip_install: 'Fetch → build → install (the installer may need you)', tip_update: 'Fetch, build and install the new version', tip_build: 'Build without installing',
  tip_launch: 'Run the installed program (double-click)', tip_uninstall: 'Uninstall (choose whether the user data goes too)', tip_cancel: 'Cancel the running job',
  tip_undo: 'Undo (Ctrl+Z)', tip_redo: 'Redo (Ctrl+Y)', tip_layout: 'Change how the programs are shown (large icons · tiles · list · details)', tip_kind: 'Filter by kind', tip_sort: 'Sort',
  tip_next_theme: 'Next theme: {theme}', tip_theme: 'Themes', tip_language: 'Language', tip_settings: 'Settings (Ctrl+,)', tip_about: 'About MyLauncher',
  search_ph: 'Find a program…', kind_all: 'All kinds', sort_name: 'By name', sort_updated: 'Recently changed', sort_kind: 'By kind',
  set_theme_dark: 'Dark themes', set_theme_light: 'Light themes',
  sb_default: 'default', sb_views: 'Views', sb_sources: 'Repositories', sb_all_sources: 'All repositories', sb_add_source: 'Add repository', sb_rescan: 'Scan again', sb_remove_source: 'Remove repository', sb_open_repo: 'Open on GitHub',
  sb_no_sources: 'No repository yet.\nAdd a GitHub repository and every program in it shows up here.',
  sb_scanning: 'Scanning…', sb_scan_error: 'Scan failed: {msg}', sb_apps: '{n} programs',
  c_empty: 'No programs to show.', c_empty_filter: 'No program matches.', c_count: '{n}',
  badge_new: 'New', badge_installed: 'Installed', badge_update: 'Update', badge_unsupported: 'Not for this OS', badge_hidden: 'Hidden', badge_removed: 'Gone from the repository',
  badge_running: 'Running', badge_queued: 'Queued', badge_failed: 'Failed', badge_not_buildable: 'No build method',
  col_name: 'Name', col_kind: 'Kind', col_version: 'Repository', col_installed: 'Installed', col_status: 'Status', col_path: 'Path',
  installed_empty: 'Nothing installed yet.\nPick a program in All programs and install it.', installed_hint: 'Double-click to run · right-click for the menu',
  updates_empty: 'Everything is up to date.', update_all: 'Update all',
  new_empty: 'No new programs.',
  p_none: 'Pick a program', p_status: 'Status', p_installed: 'Installed', p_repo_version: 'Repository version', p_method: 'Installed as', p_location: 'Location', p_kind: 'Kind', p_source: 'Repository',
  p_changed: 'Last changed', p_build: 'Last build', p_not_installed: 'Not installed', p_installed_outside: '(installed outside MyLauncher)',
  p_updates: 'Updates', p_auto_update: 'Automatic update', au_off: 'Off', au_notify: 'Notify', au_auto: 'Install', p_silent: 'Automatic updates install without the installer window (where supported)',
  p_uninstall: 'Uninstall', p_remove_data: 'Delete the user data when uninstalling', p_data_paths: 'User data folders', p_data_none: 'No data folder is known.', p_add_path: 'Add folder', p_path_ph: 'Data folder path',
  p_exists: 'present', p_missing: 'absent', p_unsafe: 'protected (never deleted)',
  p_build_sec: 'Build', p_steps: 'Build steps', p_tools: 'Tools needed', p_build_cmd: 'Build command (empty = automatic)', p_artifact: 'Output pattern (e.g. dist/*.exe)', p_source_dir: 'Source folder',
  p_other: 'Other', p_hidden: 'Hidden from the list', p_fav: 'Favorite', p_note: 'Note',
  meth_installer: 'Installer', meth_portable: 'Copied', meth_app: 'App bundle', meth_deb: 'deb package', meth_rpm: 'rpm package',
  os_win: 'Windows', os_linux: 'Linux', os_mac: 'macOS',
  j_title: 'Jobs', j_log: 'Log', j_empty: 'No jobs.', j_clear: 'Clear finished jobs', j_select: 'Pick a job to see its log.',
  j_queued: 'Queued', j_running: 'Running', j_done: 'Done', j_failed: 'Failed', j_cancelled: 'Cancelled', j_gone: 'Gone',
  st_tools: 'Build tools', st_source: 'Source', st_build: 'Build', st_install: 'Install', st_verify: 'Verify', st_uninstall: 'Uninstall', st_data: 'User data', st_download: 'Download', st_cleanup: 'Cleaning up (download and build removed)', j_cancelling: 'Cancelling',
  user_installer: 'Go through the installer window.', user_uninstaller: 'Go through the uninstaller window.', user_tool_admin: 'Allow the administrator prompt.',
  jp_hide: 'Hide', copy_log: 'Copy log', open_log: 'Open the log file', follow: 'Follow',
  s_counts: '{s} repositories · {a} programs · {i} installed', s_updates: '{n} updates', s_new: '{n} new', s_jobs: '{n} jobs', s_next: 'Next check {time}', s_last: 'Last check {time}', s_never: 'never checked', s_checking: 'Checking…',
  pr_printer: 'Printer', pr_reading: 'Looking for printers…', pr_none: 'No printer is installed', pr_system: 'The printer, copies and both sides are chosen in the system print dialog that [Print] opens.', pr_copies: 'Copies', pr_color: 'Colour', pr_color_on: 'Colour', pr_color_off: 'Greys',
  pr_duplex: 'Both sides', pr_duplex_off: 'One side', pr_duplex_long: 'Both (long edge)', pr_duplex_short: 'Both (short edge)', pr_page: 'Page', pr_paper: 'Paper', pr_direction: 'Direction', pr_portrait: 'Portrait', pr_landscape: 'Landscape', pr_font: 'Text size',
  pr_margins: 'Margins', pr_m_top: 'Top', pr_m_bottom: 'Bottom', pr_m_left: 'Left', pr_m_right: 'Right', pr_content: 'What to print', pr_range: 'Pages', pr_range_ph: 'All (e.g. 1-3, 5)', pr_header: 'Header', pr_numbers: 'Page numbers', pr_with_toc: 'Contents page', pr_toc: 'Contents', pr_pictures: 'Pictures', pr_break: 'Each chapter on a new page',
  pr_chapters: 'Chapters', pr_all: 'All', pr_this: 'This one', pr_preview: 'Preview', pr_prev: 'Previous page', pr_next: 'Next page', pr_zoom_in: 'Larger', pr_zoom_out: 'Smaller', pr_fit: 'Whole page', pr_empty: 'Choose at least one chapter to print.', pr_print: 'Print', pr_pdf: 'Save as PDF…',
  pr_working: 'Printing…', pr_sent: '{n} pages sent to {name}.', pr_saved: 'Saved as a PDF file.', pr_err_unavailable: 'The printer is not available. Check its power and connection.', pr_err_failed: 'Printing failed.', pr_err_timeout: 'The printer does not answer.',
  ok: 'OK', cancel: 'Cancel', set_defaults: 'Reset to defaults', set_defaults_tip: 'Puts the settings back to their first values (saved only with OK). The language, GitHub token, your themes and the repositories stay.', close: 'Close', add: 'Add', remove: 'Remove', browse: 'Browse…', save: 'Save', apply: 'Apply', yes: 'Yes', no: 'No',
  add_title: 'Add repository', add_url: 'GitHub repository address', add_url_ph: 'https://github.com/owner/repo  (or …/tree/main/folder)', add_branch: 'Branch (empty = default branch)',
  add_hint: 'Finds the programs in the repository (Tauri, Electron, .NET, Rust, Go, CMake …) and lists them. Programs added to the repository later show up by themselves. A folder address limits it to that folder.',
  add_busy: 'Reading the repository… (a large one takes about 30 seconds)', add_done: '{n} programs found.',
  un_title: 'Uninstall', un_text: 'Uninstall {name}.', un_data: 'Delete the user data too (settings, history, caches)', un_remember: 'Make this the default for this program',
  un_installer_note: 'When the uninstaller window opens, go through it.', un_no_paths: 'No data folder to delete.',
  rm_source_title: 'Remove repository', rm_source_text: 'Remove {name} from the list. Installed programs stay installed.',
  err_title: 'Error', notice: 'Notice', quit_busy: 'A job is still running. Quitting cancels it.',
  about_title: 'About MyLauncher', about_desc: 'Fetches programs from GitHub repositories, sets up their build tools and manages building, installing, updating and removing them.', about_version: 'Version', about_build: 'Build', about_config: 'Settings folder', about_host: 'Host',
  t_new_apps: '{n} new programs: {names}', t_updates: '{n} updates: {names}', t_installed: 'Installed: {name}', t_updated: 'Updated: {name}', t_built: 'Built: {name}', t_uninstalled: 'Uninstalled: {name}',
  t_failed: 'Failed: {name} — {msg}', t_user_step: '{name}: go through the installer window', t_check_done: 'Checked — {n} new programs, {u} updates', t_check_err: 'Check failed: {msg}',
  t_view: 'Show', t_run: 'Run', t_log: 'Log',
  settings_title: 'Settings', set_general: 'General', set_updates: 'Updates', set_tools: 'Build tools', set_sources: 'Repositories', set_theme: 'Theme',
  set_language: 'Language', set_lang_ko: '한국어', set_lang_en: 'English', set_theme_pick: 'Theme',
  set_check_start: 'Check for updates at start', set_interval: 'Check every', set_minutes: 'min', set_interval_off: '0 = never automatically',
  set_default_au: 'Automatic update of new programs', set_default_rm: 'New programs delete their user data when uninstalled', set_silent: 'Automatic updates install without the installer window (where supported)', set_notify_new: 'Notify me about new programs',
  set_auto_tools: 'Download and install missing build tools automatically', set_prefer_managed: 'Use the tools MyLauncher downloaded before the system ones',
  set_token: 'GitHub token (optional — private repositories, higher request limit)', set_token_ph: 'ghp_… (kept in this computer\'s settings file only)',
  set_workdir: 'Work folder (sources, builds)', set_installroot: 'Folder for copied programs (programs without an installer)', set_keep_sources: 'Keep the source after a build (faster next builds)', set_default_folder: '(default)',
  set_tools_dir: 'Tools folder', set_tools_refresh: 'Check again',
  tool_managed: 'MyLauncher', tool_system: 'System', tool_missing: 'Missing', tool_outdated: 'Too old', tool_installing: 'Installing…',
  inv_reading: 'Reading the installed programs…', inv_failed: 'The installed programs could not be read. Trying again shortly.',
  popup_failed: 'The window could not be opened.',
  tool_install: 'Install', tool_reinstall: 'Reinstall', tool_reinstall_all: 'Reinstall all', tool_install_missing: 'Install missing ({n})', tool_all_hint: 'Reinstall a tool that does not work. When that fails, the previous one comes back.', tool_all_ask: 'Reinstalled one after another (this takes a while): {names}', tool_re_managed: "Downloads it again into MyLauncher's tools folder", tool_re_own: "Leaves the system's one alone and installs a copy in MyLauncher's tools folder", tool_re_system: "Reinstalls (repairs) it with the system's installer or package manager", tool_remove: 'Delete', tool_admin: 'Admin', tool_col_tool: 'Tool', tool_col_status: 'Status', tool_col_version: 'Version', tool_col_path: 'Location',
  set_sources_hint: 'The programs of these repositories are listed. A program added to a repository shows up at the next check.',
  tc_title: 'Custom themes', tc_new: 'New theme', tc_new_tip: 'Make a new theme from the colours of the current one ({name})', tc_new_name: 'My theme', tc_empty: 'None yet. New theme starts from the current theme.', tc_pick: 'Pick a custom theme to edit it.',
  tc_name: 'Name', tc_dark: 'Dark', tc_light: 'Light', tc_delete: 'Delete',
  tc_bg: 'Background', tc_panel: 'Panel', tc_raised: 'Bars · menus', tc_hover: 'Hover', tc_active: 'Selection (inactive)', tc_border: 'Border', tc_borderStrong: 'Strong border', tc_text: 'Text', tc_textDim: 'Dim text', tc_accent: 'Accent', tc_accentStrong: 'Strong accent', tc_accentText: 'Text on accent', tc_folder: 'Folder · warning', tc_file: 'File', tc_danger: 'Danger',
  src_col_repo: 'Repository', src_col_branch: 'Branch', src_col_apps: 'Programs', src_col_scan: 'Last scan',
};

const dicts = { ko, en };
let current = 'ko';
const listeners = new Set();

export function setLanguage(lang) {
  const next = dicts[lang] ? lang : 'ko';
  if (next === current) return;
  current = next;
  document.documentElement.lang = current;
  for (const l of listeners) l();
}
export function getLanguage() { return current; }
/** Dates and times in the UI language (not the OS locale): "오후 4:20" in Korean, "4:20 PM" in English. */
export function locale() { return current === 'ko' ? 'ko-KR' : 'en-US'; }

/** The text of a key in every language (labels that must keep the width of the widest, see Widest.jsx). */
export function tAll(key, params) {
  return Object.keys(dicts).map((lang) => {
    let s = dicts[lang][key] || ko[key] || key;
    if (params) for (const [k, v] of Object.entries(params)) s = s.split(`{${k}}`).join(String(v));
    return s;
  });
}

export function t(key, params) {
  let s = (dicts[current] && dicts[current][key]) || ko[key] || key;
  if (params) for (const [k, v] of Object.entries(params)) s = s.split(`{${k}}`).join(String(v));
  return s;
}

export function useLanguage() {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, () => current);
}

export const KEYS = { ko, en };

/** A job's title in the UI language (the core's own title is English, for the log file). */
export function jobTitle(j) { return j ? (j.subject ? t(`jt_${j.action}`, { name: j.subject }) : j.title) : ''; }
