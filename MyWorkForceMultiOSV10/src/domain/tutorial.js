export const TUTORIAL = [
  { view: 'home', ko: '작업 공간', en: 'Workspace', bodyKo: '홈에서 과제를 고릅니다. 예제를 바꾸거나 빈 작업 공간에서 직접 만들 수 있습니다.', bodyEn: 'Home is where you pick a project. You can switch examples or start from an empty workspace.' },
  { view: 'board', ko: '보드', en: 'Board', bodyKo: '스크럼 보드는 진행 중인 스프린트만 보여 줍니다. 카드를 다른 열로 끌어 상태를 바꿉니다.', bodyEn: 'The scrum board shows the active sprint. Drag a card to another column to change its status.' },
  { view: 'backlog', ko: '백로그', en: 'Backlog', bodyKo: '아직 스프린트에 없는 이슈가 백로그입니다. 예정 스프린트로 끌어 넣은 뒤 시작합니다.', bodyEn: 'Issues without a sprint stay in the backlog. Drag them into a future sprint, then start it.' },
  { view: 'issues', query: 'type = bug', ko: '질의', en: 'Query', bodyKo: '이슈 화면의 검색칸에 WQL을 적습니다. 예: type = bug AND status != done', bodyEn: 'The issue screen accepts WQL. Example: type = bug AND status != done' },
  { view: 'roadmap', ko: '로드맵', en: 'Roadmap', bodyKo: '에픽마다 안에 든 이슈가 얼마나 끝났는지 봅니다.', bodyEn: 'Each epic shows how much of the work inside it is done.' },
  { view: 'knowledge', ko: '페이지', en: 'Pages', bodyKo: '작업 공간은 회사나 팀의 것입니다. 함께 볼 설명은 페이지에 쓰고, 과제는 필요한 작업 공간이나 페이지를 링크합니다.', bodyEn: 'Workspaces belong to the company or a team. Write what people should know on pages; a project links the workspaces and pages it needs.' },
  { view: 'documents', ko: '문서', en: 'Documents', bodyKo: '문서는 회사의 보관함에 따로 둡니다. 새 문서는 템플릿으로 만들고, 가진 파일은 올려서 보관합니다. 공유는 나만, 팀, 회사 전체입니다.', bodyEn: 'Documents are kept in the company store, apart from projects. Start a new one from a template or upload a file; share it with yourself, a team or the company.' },
  { view: 'project-docs', ko: '문서와 파일', en: 'Documents & files', bodyKo: '과제는 문서를 링크로 붙이고, 계약서 같은 파일은 직접 첨부합니다. 이슈도 문서를 링크합니다.', bodyEn: 'A project links the documents it needs and attaches files such as contracts itself. Issues link documents too.' },
  { view: 'calendar', ko: '근무 달력', en: 'Work calendar', bodyKo: '달력을 고르면 장애와 요청의 기한이 근무 시간으로 계산됩니다.', bodyEn: 'Choose a calendar and time limits for incidents and requests follow working hours.' },
  { view: 'reports', ko: '보고서', en: 'Reports', bodyKo: '번다운, 속도, 제어 차트, 에픽 번다운은 보고서 화면에 있습니다.', bodyEn: 'Burndown, velocity, the control chart and epic burndown are on Reports.' },
  { view: 'help', ko: '사용 설명서', en: 'User guide', bodyKo: '자세한 메뉴와 단축키는 도움말의 사용 설명서에 있습니다. 이 안내를 닫아도 다시 열 수 있습니다.', bodyEn: 'Menus and shortcuts are in the user guide under Help. You can close this coach and open the guide again.' },
];
