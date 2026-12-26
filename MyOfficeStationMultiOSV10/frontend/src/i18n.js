// Korean and English, side by side where they are used: L('저장', 'Save').
let language = 'ko';
export const setLanguage = (v) => { language = v === 'en' ? 'en' : 'ko'; document.documentElement.lang = language; };
export const lang = () => language;
export const L = (ko, en) => (language === 'en' ? en : ko);

const PROBLEMS = {
  'sign-in': ['다시 로그인하세요.', 'Please sign in again.'], 'not-allowed': ['이 작업을 할 권한이 없습니다.', 'Your role does not allow this.'], missing: ['찾을 수 없습니다. 다른 사람이 지웠을 수 있습니다.', 'Not found. Somebody may have deleted it.'],
  'name-missing': ['이름을 입력하세요.', 'Enter a name.'], 'name-taken': ['이미 있는 이름입니다.', 'This name is taken.'], 'password-short': ['비밀번호는 8자 이상이어야 합니다.', 'The password needs at least 8 characters.'], 'wrong-password': ['이름 또는 비밀번호가 맞지 않습니다.', 'Wrong name or password.'],
  'password-again': ['주소가 바뀌었습니다. 비밀번호를 다시 입력하세요.', 'The address changed: enter the password again.'], 'too-many-tries': ['여러 번 틀렸습니다. 30초 뒤에 다시 하세요.', 'Too many tries. Try again in 30 seconds.'], 'already-set-up': ['이미 관리자가 있습니다.', 'There is an administrator already.'],
  pin: ['번호는 1~9자리 숫자이고 0으로 시작하지 않습니다.', 'The number has 1 to 9 digits and does not begin with 0.'], 'pin-taken': ['이미 쓰는 번호입니다.', 'This number is taken.'], card: ['카드 번호는 숫자만 20자리까지입니다.', 'A card number has up to 20 digits.'], 'card-taken': ['다른 사람의 카드입니다.', 'This card belongs to somebody else.'],
  dates: ['날짜를 확인하세요.', 'Check the dates.'], 'terminal-password': ['단말기 비밀번호는 숫자 4~6자리입니다.', 'The password for terminals has 4 to 6 digits.'], consent: ['얼굴 사진에는 본인의 동의가 필요합니다.', 'A face photo needs the person’s consent.'], photo: ['사진을 읽을 수 없습니다.', 'The photo cannot be read.'],
  times: ['시간을 확인하세요. 시작이 끝보다 빨라야 합니다.', 'Check the times: the start must be before the end.'], 'in-use': ['사용 중이라 바꾸거나 지울 수 없습니다.', 'In use: it cannot be changed or deleted.'], 'device-offline': ['단말기가 연결되어 있지 않아 문을 열 수 없습니다.', 'The terminal is offline, so the door cannot be opened.'],
  yourself: ['자기 자신은 지울 수 없습니다.', 'You cannot delete yourself.'], role: ['역할을 고르세요.', 'Choose a role.'], 'camera-offline': ['카메라가 응답하지 않습니다.', 'The camera does not answer.'], 'camera-refused': ['카메라가 이름과 비밀번호를 받아들이지 않습니다.', 'The camera refuses the name and password.'],
  'bad-address': ['주소를 확인하세요.', 'Check the address.'], 'bad-guid': ['Genetec 엔터티 번호가 올바르지 않습니다.', 'A Genetec entity number is not valid.'], 'genetec-refused': ['Genetec이 사용자, 비밀번호 또는 애플리케이션 ID를 받아들이지 않습니다.', 'Genetec refuses the user, password or application ID.'],
  'standby-not-ready': ['예비 데이터베이스가 아직 준비되지 않았습니다.', 'The standby database is not ready yet.'], 'not-empty': ['이미 사용자가 있어 예제를 넣지 않았습니다.', 'There are people already, so no examples were added.'], question: ['질문을 입력하세요.', 'Enter a question.'],
  'own-role': ['자기 자신의 관리자 권한은 뺄 수 없습니다.', 'You cannot take away your own administrator role.'], 'no-webcam': ['이 컴퓨터에 웹캠이 없습니다. 연결하면 바로 시작합니다.', 'This computer has no webcam. It starts as soon as one is connected.'], 'webcam-gone': ['고른 웹캠이 연결되어 있지 않습니다.', 'The chosen webcam is not connected.'], 'camera-user': ['사용자 이름은 공백 없는 영문자·숫자·기호여야 합니다.', 'The user name needs Latin letters, digits or signs, without spaces.'], 'camera-password': ['비밀번호는 공백 없는 영문자·숫자·기호여야 합니다.', 'The password needs Latin letters, digits or signs, without spaces.'],
  'camera-busy': ['웹캠 프로그램을 시작할 수 없습니다. 이미 실행 중인지 확인하세요.', 'The webcam program cannot start: is it running already?'],
  'camera-is-terminal': ['카메라 프로그램이 얼굴 인식기로 쓰이고 있습니다. 그 창에서 IP 카메라로 바꾸면 연결할 수 있습니다.', 'The camera program is working as a face terminal. Switch it to IP camera in its window to connect.'],
  'menu-password': ['비밀번호가 맞지 않습니다.', 'Wrong password.'], locked: ['먼저 관리자 메뉴를 여세요.', 'Open the administrator’s menu first.'], 'not-ready': ['아직 준비 중입니다.', 'Not ready yet.'], 'face-time': ['얼굴을 등록하지 못했습니다. 밝은 곳에서 정면을 보고 다시 하세요.', 'The face was not registered. Try again in good light, looking straight ahead.'],
  'terminal-damaged': ['등록 정보(terminal.dat)를 읽을 수 없습니다. 열쇠 파일(terminal.key)이 바뀌었는지 확인하세요.', 'The registered people (terminal.dat) cannot be read: has the key file (terminal.key) changed?'],
  'no-server': ['서버에 연결할 수 없습니다.', 'The server cannot be reached.'],
};
/** An error in words: codes of the server, or what it said. */
export const problem = (e) => { const c = String(e?.message ?? e); return PROBLEMS[c] ? L(...PROBLEMS[c]) : c; };

const EVENTS = {
  0: ['출입 승인', 'Let in'], 1: ['출입 승인 (상시 열림 시간)', 'Let in (door open by schedule)'], 2: ['첫 카드로 상시 열림', 'Opened by first card'], 3: ['여러 명 인증으로 열림', 'Opened by several people'], 4: ['비상 비밀번호로 열림', 'Opened by emergency password'], 5: ['상시 열림', 'Open by schedule'],
  8: ['원격으로 문 열림', 'Opened from here'], 9: ['원격으로 문 닫힘', 'Closed from here'], 14: ['출입 승인', 'Let in'], 20: ['너무 빠른 반복', 'Repeated too soon'], 21: ['문을 쓰지 않는 시간', 'Door not in use now'], 22: ['허용되지 않은 시간', 'Outside the permitted hours'], 23: ['권한 없음', 'No permission'], 24: ['재입장 제한', 'Entered twice'], 25: ['다른 문이 열려 있음', 'Another door is open'], 26: ['다음 사람 기다림', 'Waiting for the next person'],
  27: ['등록되지 않은 사람', 'Unknown person'], 28: ['문이 오래 열려 있음', 'Door open too long'], 29: ['기간 만료', 'Expired'], 30: ['비밀번호 틀림', 'Wrong password'], 37: ['문이 닫히지 않음', 'Door cannot be closed'], 100: ['단말기 훼손 경보', 'Terminal tampered with'], 101: ['협박 신호', 'Duress'], 102: ['문이 강제로 열림', 'Door forced open'],
  200: ['문 열림', 'Door opened'], 201: ['문 닫힘', 'Door closed'], 202: ['나가기 버튼', 'Exit button'], 206: ['단말기 시작', 'Terminal started'],
};
export const eventName = (n) => (EVENTS[n] ? L(...EVENTS[n]) : L(`단말기 코드 ${n}`, `Terminal code ${n}`));
export const className = (c) => ({ granted: L('승인', 'Granted'), denied: L('거부', 'Denied'), alarm: L('경보', 'Alarm'), info: L('알림', 'Info') }[c] ?? c);
export const methodName = (m) => String(m ?? '').split(/[,+ ]+/).filter(Boolean).map((x) => ({ face: L('얼굴', 'Face'), palm: L('손바닥', 'Palm'), finger: L('지문', 'Fingerprint'), password: L('비밀번호', 'Password'), id: L('번호', 'Number'), card: L('카드', 'Card') }[x] ?? x)).join(' + ');
export const roleName = (r) => ({ admin: L('관리자', 'Administrator'), operator: L('사용자', 'User'), viewer: L('사용자', 'User') }[r] ?? r);
const ACTIONS = {
  'operator-changed': ['계정 바꿈', 'Account changed'], 'own-account': ['자기 계정 바꿈', 'Own account changed'], 'admin-reset': ['관리자 비밀번호 되돌림', 'Administrator reset'],
  'alarm-silenced': ['경보 끔', 'Alarm silenced'], 'database-changed': ['데이터베이스 변경', 'Database changed'], 'database-switched': ['데이터베이스 전환', 'Database switched'], 'device-added': ['단말기 추가', 'Terminal added'], 'device-approved': ['단말기 승인', 'Terminal approved'], 'device-deleted': ['단말기 삭제', 'Terminal deleted'], 'device-rebooted': ['단말기 재시작', 'Terminal restarted'],
  'door-changed': ['출입문 변경', 'Door changed'], 'door-opened': ['문 열기', 'Door opened'], 'group-deleted': ['출입 그룹 삭제', 'Access group deleted'], 'group-saved': ['출입 그룹 저장', 'Access group saved'], 'operator-added': ['운영 계정 추가', 'Account added'], 'operator-deleted': ['운영 계정 삭제', 'Account deleted'], 'person-deleted': ['사용자 삭제', 'Person deleted'], 'person-saved': ['사용자 저장', 'Person saved'],
  'photo-expired': ['보관 기간이 지난 사진 삭제', 'Old photo deleted'], 'photo-from-terminal': ['단말기에서 얼굴 등록', 'Face registered at a terminal'], 'person-from-terminal': ['단말기에서 사용자 등록', 'Person registered at a terminal'], 'person-refused': ['번호가 겹치는 사용자 거절', 'Person with a number in use refused'], 'photo-refused': ['동의 없는 사진 거절', 'Photo without consent refused'], 'schedule-deleted': ['일정 삭제', 'Schedule deleted'], 'schedule-saved': ['일정 저장', 'Schedule saved'], 'set-up': ['처음 설정', 'First set-up'], 'settings-changed': ['설정 변경', 'Settings changed'], 'signed-in': ['로그인', 'Signed in'], demo: ['예제 데이터 추가', 'Examples added'],
};
export const actionName = (a) => (ACTIONS[a] ? L(...ACTIONS[a]) : a);
export const dayNames = () => (language === 'en' ? ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] : ['일', '월', '화', '수', '목', '금', '토']);
