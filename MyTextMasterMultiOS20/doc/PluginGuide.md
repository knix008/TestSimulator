# MyTextMaster 플러그인 개발 안내

MyTextMaster 플러그인은 **JavaScript 모듈 파일 하나**입니다. 명령을 메뉴(**도구 › 플러그인**)에 더하고, 문서를 열거나 저장할 때 끼어들 수 있습니다. 이 문서는 플러그인 인터페이스 **버전 2** 를 설명합니다.

## 1. 5분 만에 만들기

1. **도구 › 플러그인 › 새 플러그인 만들기 (템플릿)** — 모든 기능을 보여 주는 예제가 새 문서(`my-plugin.js`)로 열립니다.
2. 고칩니다. `name` 은 메뉴에 보이는 이름이고, 같은 이름으로 다시 설치하면 덮어씁니다.
3. **도구 › 플러그인 › 이 문서를 플러그인으로 설치** — 문서를 저장하지 않아도 됩니다. 문법 오류가 있으면 알림과 **로그**에 줄 정보가 나옵니다.
4. **도구 › 플러그인 › (플러그인 이름)** 에서 명령을 실행합니다. 고친 뒤 3번을 다시 하면 새 코드로 바뀝니다.

파일로 저장해 두고 개발한다면 **플러그인 관리자 › 파일에서 추가** 로 설치하고, 고친 뒤 **도구 › 플러그인 › 플러그인 파일 다시 불러오기** 로 한 번에 갱신할 수 있습니다(데스크톱 버전, 설치한 파일 경로를 기억합니다).

## 2. 플러그인의 모양

```js
export default {
  name: '줄 도구',            // 필수: 메뉴 이름이자 플러그인의 이름표
  version: '1.0.0',          // 선택: 관리자에 보임
  description: '줄 뒤집기 등', // 선택: 관리자에 보임
  apiVersion: 2,             // 선택: 이 문서의 인터페이스 (없으면 1 로 봄 — 1 의 기능은 2 에 모두 있음)

  commands: [
    { id: 'reverse', label: '줄 거꾸로', key: 'Ctrl+Alt+1', run(ctx) { return { text: ctx.text.split('\n').reverse().join('\n') }; } },
  ],

  onOpen(ctx) { return {}; },  // 선택: 문서를 연 뒤
  onSave(ctx) { return {}; },  // 선택: 문서를 저장하기 직전
};
```

- `commands` 의 각 항목: `id`(플러그인 안에서 고유), `label`(메뉴 글자), `run(ctx)`, 그리고 선택으로 `key`(바로 가기 키).
- `run`, `onOpen`, `onSave` 는 **결과 객체**를 돌려주거나, 그것으로 끝나는 `Promise` 를 돌려줍니다(`async` 함수 가능).
- `commands` 없이 `onOpen` / `onSave` 만 있어도 됩니다.

## 3. 실행 환경 (보안)

- 플러그인은 호출될 때마다 **새 Web Worker** 안에서 실행됩니다. 화면(DOM), 파일, 프로그램 내부에는 손댈 수 없고 **받은 `ctx` 와 돌려주는 결과**로만 일합니다.
- 한 번의 호출은 **15초** 안에 끝나야 합니다(넘으면 멈추고 알림).
- Worker 에서 쓸 수 있는 표준 기능(`fetch`, `crypto`, `TextEncoder`, `Intl`, `setTimeout` …)은 쓸 수 있습니다. 다른 모듈은 `import('https://…')` 로 불러올 수 있지만 오프라인에서는 실패하니 되도록 한 파일에 담으세요.
- 호출 사이에 값을 기억하려면 전역 변수 대신 **`ctx.storage` / 결과의 `storage`** 를 쓰세요(Worker 는 매번 새로 만들어집니다).

## 4. `ctx` — 플러그인이 받는 것

| 이름 | 형식 | 뜻 |
|---|---|---|
| `apiVersion` | 수 | 프로그램의 인터페이스 버전 (`2`) |
| `event` | 문자열 | `'command'`, `'onOpen'`, `'onSave'` 중 하나 |
| `text` | 문자열 | 문서 전체 글 (줄 끝은 늘 `\n`) |
| `selection` | `{ from, to, text }` | 주 선택 영역 (`from`·`to` 는 `text` 안의 글자 위치) |
| `selections` | `[{ from, to }]` | 모든 선택 영역(여러 커서) |
| `cursor` | `{ offset, line, col }` | 커서 위치 (`line`·`col` 은 1부터) |
| `fileName` | 문자열 | 파일 이름 (`notes.md`, 새 문서는 `제목 없음-1.txt` 등) |
| `filePath` | 문자열 \| `null` | 디스크 경로 (데스크톱에서 저장된 문서만) |
| `kind` | 문자열 | `'markdown'`, `'html'`, `'text'` |
| `language` | 문자열 | 구문 강조 언어 이름 (`'JavaScript'`, `'Python'`, `'text'` …) |
| `encoding` | 문자열 | 저장 인코딩 (`'utf-8'`, `'euc-kr'`, `'shift_jis'` …) |
| `eol` | 문자열 | `ctx.text` 의 줄 끝 (늘 `'\n'`; 파일의 실제 줄 끝은 저장할 때 적용) |
| `uiLanguage` | 문자열 | 화면 언어 `'ko'` / `'en'` — 메시지를 맞춰 쓸 때 |
| `documents` | `[{ name, path, kind, active, modified }]` | 열린 문서 목록 (글은 없음) |
| `storage` | 객체 | 이 플러그인이 지난번에 저장한 값 (`{}` 부터 시작) |

## 5. 결과 — 플러그인이 돌려주는 것

아무것도 바꾸지 않으려면 `{}` 를 돌려주세요. 여러 항목을 함께 돌려줄 수 있습니다(글 바꾸기는 아래 순서대로 **하나만** 적용).

**글 바꾸기 (하나만)**

| 이름 | 형식 | 하는 일 |
|---|---|---|
| `text` | 문자열 | 문서 전체를 이 글로 (바뀐 부분만 적용되어 **실행 취소 한 번**으로 되돌림) |
| `replaceSelection` | 문자열 | 선택 영역(들)을 이 글로 |
| `insert` | 문자열 | 커서 자리에 넣기 |
| `replacements` | `[{ from, to, insert }]` | 여러 곳을 한 번에 바꾸기 (위치는 **바꾸기 전** `ctx.text` 기준, 겹치면 안 됨) |

**그 밖**

| 이름 | 형식 | 하는 일 |
|---|---|---|
| `select` | `{ from, to }` 또는 그 배열 | 선택 영역을 정합니다 (배열이면 여러 커서) |
| `goto` | 수 또는 `{ line, col }` | 그 줄로 이동 |
| `results` | `[{ line, col, length, text? }]` | 아래 패널 **찾기 결과** 에 목록으로 보여 줌 (누르면 그 자리로 이동) |
| `open` | `{ name, text, kind? }` | 새 문서로 열기 (`kind`: `'markdown'`, `'html'`, `'text'`) |
| `copy` | 문자열 | 클립보드에 복사 |
| `storage` | 객체 | 이 플러그인의 저장 값을 이것으로 바꿈 (다음 `ctx.storage`, JSON 으로 저장, 모두 합쳐 1 MB 이하) |
| `message` | 문자열 | 상태 표시줄 알림 |
| `error` | 문자열 | 오류 알림 (빨강) |
| `log` | 문자열 | 아래 패널 **로그** 에 한 줄 |

`onOpen` 과 `onSave` 의 결과도 똑같이 적용됩니다. `onSave` 에서 `text` 를 돌려주면 **바뀐 글이 저장**됩니다(포매터, 줄 끝 공백 지우기 등).

## 6. 바로 가기 키

- 명령의 `key` 는 `'Ctrl+Alt+U'`, `'Ctrl+Shift+F9'`, `'Alt+F12'` 처럼 씁니다. 수식 키 순서는 상관없습니다.
- 프로그램 자신의 명령이 같은 키를 쓰면 **프로그램 명령이 이깁니다**. 겹치지 않는 키를 고르세요(**도움말 › 바로 가기 키** 에서 쓰는 키를 볼 수 있습니다).
- 키는 고칠 수 있는 문서가 열려 있을 때만 동작합니다.

## 7. 예제

### 선택한 줄 정렬 (여러 곳 바꾸기)

```js
export default {
  name: '선택 줄 정렬', apiVersion: 2,
  commands: [{
    id: 'sort', label: '선택한 줄 정렬', key: 'Ctrl+Alt+S',
    run(ctx) {
      const { text, selection } = ctx;
      const start = text.lastIndexOf('\n', selection.from - 1) + 1;
      let end = text.indexOf('\n', selection.to);
      if (end < 0) end = text.length;
      const sorted = text.slice(start, end).split('\n').sort((a, b) => a.localeCompare(b)).join('\n');
      return { replacements: [{ from: start, to: end, insert: sorted }] };
    },
  }],
};
```

### 링크 목록 (찾기 결과에 보이기)

```js
export default {
  name: '링크 찾기', apiVersion: 2,
  commands: [{
    id: 'links', label: '문서의 링크 모두 보기',
    run(ctx) {
      const results = [];
      ctx.text.split('\n').forEach((line, i) => {
        for (const m of line.matchAll(/https?:\/\/\S+/g)) results.push({ line: i + 1, col: m.index + 1, length: m[0].length });
      });
      return { results, message: ctx.uiLanguage === 'ko' ? `링크 ${results.length}개` : `${results.length} links` };
    },
  }],
};
```

### 저장할 때 JSON 정리 (onSave)

```js
export default {
  name: 'JSON 정리', apiVersion: 2,
  onSave(ctx) {
    if (!ctx.fileName.endsWith('.json')) return {};
    try { return { text: JSON.stringify(JSON.parse(ctx.text), null, 2) + '\n' }; }
    catch (e) { return { error: 'JSON 오류: ' + e.message }; }   // 오류여도 저장은 그대로 진행
  },
};
```

### 실행 횟수 기억 (storage)

```js
export default {
  name: '카운터', apiVersion: 2,
  commands: [{ id: 'count', label: '몇 번 눌렀나', run: (ctx) => {
    const n = (ctx.storage.n ?? 0) + 1;
    return { storage: { n }, message: `${n}번째` };
  } }],
};
```

## 8. 디버깅

- 오류(문법 오류 포함)는 상태 표시줄 알림과 아래 패널 **로그** 에 나옵니다. 로그에는 오류가 난 위치(스택의 앞부분)가 함께 남습니다.
- 값을 확인할 때는 `{ log: JSON.stringify(값) }` 을 돌려주는 것이 가장 쉽습니다.
- 플러그인 관리자에서 끄고 켜거나(스위치) 지울 수 있습니다. 꺼진 플러그인의 명령·키·onOpen·onSave 는 동작하지 않습니다.

## 9. 배포

- 플러그인은 `.js` 파일 하나이므로 그대로 나눠 주면 됩니다. 받는 사람은 **도구 › 플러그인 › 플러그인 관리자 › 파일에서 추가** 로 설치합니다.
- 플러그인은 프로그램 데이터(사용자별)에 저장되며 모든 창에서 같이 쓰입니다.

## 10. 인터페이스 버전

| 버전 | 내용 |
|---|---|
| 1 | `name`, `commands[].run(ctx)`; `ctx`: `text`, `selection`, `selections`, `fileName`, `language`, `eol`; 결과: `text`, `replaceSelection`, `insert`, `message`, `log` |
| 2 | 1 의 모든 것 + `version`, `description`, `apiVersion`, 명령 `key`, `onOpen`, `onSave`; `ctx`: `cursor`, `filePath`, `kind`, `encoding`, `uiLanguage`, `documents`, `storage`, `event`, `apiVersion`; 결과: `replacements`, `select`, `goto`, `results`, `open`, `copy`, `storage`, `error` |

버전 1 플러그인은 바꾸지 않아도 그대로 동작합니다.
