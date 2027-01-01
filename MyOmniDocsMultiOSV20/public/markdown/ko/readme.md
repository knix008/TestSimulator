# 날씨 알리미

아침마다 오늘 날씨와 우산이 필요한지를 한 줄로 알려 주는 작은 명령줄 도구입니다.

## 설치

```sh
git clone https://example.com/weather-note.git
cd weather-note
python -m pip install .
```

## 쓰는 법

```sh
weather-note --city 서울 --at 07:30
```

```text
서울  맑음  12°  낮 최고 21°  우산은 두고 가세요
```

| 옵션      | 뜻              | 기본값 |
| --------- | --------------- | :----: |
| `--city`  | 도시 이름       |  필수  |
| `--at`    | 알릴 시각       | 07:00  |
| `--quiet` | 비 올 때만 알림 |   끔   |

## 폴더

```text
weather-note/
├─ src/        프로그램
├─ tests/      시험
└─ README.md   이 문서
```

## 기여

고칠 점을 찾으면 먼저 이슈로 알려 주세요. 코드를 보내기 전에 `python -m pytest`를 돌려 주세요.

## 라이선스

MIT
