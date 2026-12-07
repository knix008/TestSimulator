# WQL 설명서

WQL(작업 질의 언어)은 한 과제 안에서 원하는 이슈만 골라내는 짧은 문장입니다. **꼭 알아야 하는 것은 아닙니다.** 대부분은 이슈 화면 위쪽의 검색칸과 분류(유형, 상태, 우선순위, 담당), 전체 검색으로 충분합니다. 조건이 여럿일 때, 자주 보는 목록을 **필터**로 저장할 때, 페이지에 **이슈 목록**을 넣을 때 WQL을 씁니다.

이 설명서의 그림은 모두 쇼핑몰 예제(`SHOP`)에서 실제로 질의를 넣은 화면입니다.

## 어디에 쓰나요

| 곳 | 하는 일 |
| --- | --- |
| 이슈 화면의 질의칸 | 질의를 적고 Enter를 누르면 목록이 그 이슈만 남습니다 |
| 도구 막대의 검색칸 | `status = done`처럼 WQL을 적고 Enter를 누르면 이슈 화면이 열립니다(낱말만 적으면 전체 검색) |
| 필터 | 지금 질의를 이름으로 저장하고, 누르면 다시 적용합니다 |
| 페이지의 이슈 넣기 | 질의 목록을 고르면 그 질의의 이슈가 표로 들어갑니다 |
| 서비스 대기열 | 대기열마다 질의로 요청을 모읍니다 |

## 첫 질의

왼쪽 **이 과제 → 이슈**를 열고, 질의칸(깔때기 아이콘)에 다음을 적은 뒤 Enter를 누릅니다.

```text
assignee = currentUser() AND status != Done
```

내게 맡겨진 이슈 가운데 아직 끝나지 않은 것만 남습니다. `currentUser()`는 로그인한 사람, `!=`는 "아님", `AND`는 "그리고"입니다.

![내게 맡겨진 끝나지 않은 이슈](../assets/guide/wql-mine.ko.jpg)

질의칸을 비우고 Enter를 누르면 다시 모든 이슈가 순위 순으로 나옵니다.

## 조건 하나의 모양

조건은 **필드 연산자 값** 세 부분입니다.

```text
type = bug
priority >= high
summary ~ 결제
```

- 필드와 값은 한국어 이름도 됩니다: `유형 = 결함`, `상태 = 진행 중`.
- 대소문자는 가리지 않습니다: `status = done`과 `STATUS = Done`은 같습니다.
- 값에 빈칸이 있으면 따옴표로 묶습니다: `status = "In Progress"`.

## 조건 여러 개

조건을 `AND`, `OR`, `NOT`, 괄호로 잇습니다. 조건을 그냥 나란히 쓰면 `AND`입니다.

```text
type = bug AND priority >= high
type = bug OR type = incident
(type = bug OR type = incident) AND status != Done
NOT labels = ui
```

아래 그림은 `type = bug AND priority >= high` — 우선순위가 높음 이상인 결함입니다. 우선순위는 최저 → 낮음 → 보통 → 높음 → 최고 순서로 비교합니다.

![급한 결함](../assets/guide/wql-bugs.ko.jpg)

## 필드

| 필드 | 뜻 | 예 |
| --- | --- | --- |
| key, 키 | 이슈 키 | `key = SHOP-9` |
| summary, 요약 / description, 설명 | 요약, 설명 | `summary ~ 쿠폰` |
| text, 텍스트 | 키, 요약, 설명, 환경, 의견을 함께 | `text ~ 결제` |
| comment, 의견 | 의견 | `comment ~ 재현` |
| type, 유형 | 이슈 유형 | `type = story` |
| status, 상태 | 상태 | `status != Done` |
| priority, 우선순위 | 우선순위 | `priority >= high` |
| resolution, 해결 | 해결 | `resolution is empty` |
| assignee, 담당 / reporter, 보고자 | 사람 | `assignee = currentUser()` |
| labels, 라벨 / component, 구성 요소 / version, 버전 | 묶음 | `labels = ui` |
| sprint, 스프린트 / epic, 에픽 / parent, 상위 | 계획 | `sprint = openSprints()` |
| points, 포인트 | 스토리 포인트 | `points >= 5` |
| created, 생성 / updated, 수정 / due, 기한 | 날짜 | `due < now()` |
| watcher, 관찰 | 관찰하는 사람 | `watcher = currentUser()` |
| votes, 투표 / voter, 투표자 | 투표 수, 투표한 사람 | `votes >= 3 ORDER BY votes DESC` |
| flagged, 막힘 | 막힘 표시가 있는 이슈 | `flagged = true`, `flagged IS EMPTY` |
| security, 보안수준 | 보안 수준 이름 (하위 작업은 상위 이슈의 수준) | `security = "보안 담당만"`, `security IS EMPTY` |
| sla | 서비스 기한 | `sla = breached` |
| project, 과제 / rank, 순위 | 과제, 순위 | `ORDER BY rank` |

요구 사항과 테스트를 쓰는 과제에서는 `coverage`(커버리지: failed, blocked, uncovered, notrun, partial, passed), `result`(결과: pass, fail, blocked, notrun), `suspect`(재검증: true, false), `category`(분류), `verification`(검증), `level`(수준)도 씁니다.

## 연산자

| 연산자 | 뜻 | 예 |
| --- | --- | --- |
| `=`, `!=` | 같음, 같지 않음 | `status = Done` |
| `~`, `!~` | 일부를 포함함, 포함하지 않음 | `text ~ 환불` |
| `>`, `>=`, `<`, `<=` | 크기·순서·날짜 비교 | `points > 3`, `created >= -7d` |
| `IN`, `NOT IN` | 여러 값 가운데 하나 | `status IN (todo, progress)` |
| `IS EMPTY`, `IS NOT EMPTY` | 값이 없음, 있음 | `assignee IS EMPTY` |

## 낱말 찾기

`~`는 일부만 맞아도 고릅니다. `text`는 키, 요약, 설명, 환경, 의견을 한꺼번에 봅니다. 아래 그림은 `text ~ 결제 ORDER BY updated DESC` — "결제"가 든 이슈를 최근에 바뀐 순서로 봅니다.

![결제가 든 이슈](../assets/guide/wql-text.ko.jpg)

## 함수와 날짜

| 함수 | 뜻 |
| --- | --- |
| `currentUser()` | 지금 로그인한 사람 |
| `openSprints()` | 진행 중인 스프린트 |
| `now()` | 지금 시각 |
| `linkedIssues("SHOP-3")` | 그 이슈와 연결된 이슈들. 둘째 값으로 연결 종류를 고릅니다: `issue in linkedIssues("SHOP-3", blocks)` |
| `membersOf("개발")` | 그 팀(이름이나 키)의 사람들: `assignee in membersOf("개발")` |

값이 여럿인 함수는 `in` 뒤에 괄호 목록 대신 바로 씁니다. `issue`와 `이슈`는 `key`와 같습니다.

날짜는 `2026-11-15`처럼 적거나 지금부터의 거리로 적습니다: `-7d`(7일 전), `-2w`(2주 전), `-1m`(한 달 전), `-1y`(1년 전). 날짜만 적으면 그날 하루와 같습니다.

```text
created >= -7d
due < now() AND status != Done
updated >= 2026-11-01 AND updated <= 2026-11-30
```

아래 그림은 `sprint = openSprints() ORDER BY rank ASC` — 진행 중인 스프린트의 이슈를 보드와 같은 순서로 봅니다.

![진행 중인 스프린트의 이슈](../assets/guide/wql-sprint.ko.jpg)

`assignee = 없음`과 `assignee is empty`는 담당이 없는 이슈입니다.

## 기한(SLA)

서비스 과제의 장애와 요청에는 기한이 있습니다. 기한은 근무 달력의 근무 시간으로 셉니다.

| 질의 | 뜻 |
| --- | --- |
| `sla = breached` | 아직 열려 있고 기한을 넘긴 것 |
| `sla = met` | 기한 안에 닫힌 것 |
| `sla = missed` | 기한을 넘겨 닫힌 것 |

## 정렬

질의 끝에 `ORDER BY 필드 ASC|DESC`를 붙입니다. 쉼표로 여러 필드를 잇습니다.

```text
status != Done ORDER BY priority DESC, due ASC
```

이슈 화면의 칸 제목을 눌러도 같은 정렬이 붙습니다. 질의에 이미 `ORDER BY`가 있으면 칸 제목은 그대로 둡니다.

## 틀렸을 때

문법이 틀리면 목록 대신 **질의 문법을 확인하세요.**가 붉게 나오고, 상태 막대에도 같은 말이 나옵니다. 아래 그림은 값이 빠진 `status =`입니다.

![문법이 틀린 질의](../assets/guide/wql-error.ko.jpg)

| 자주 하는 실수 | 바로잡기 |
| --- | --- |
| `status = In Progress` | 빈칸이 있는 값은 따옴표로: `status = "In Progress"` |
| `assignee = me` | 나를 뜻할 때는 `assignee = currentUser()` |
| `due < today` | 지금은 `now()`: `due < now()` |
| `priority > 높음 AND` | 연산자 뒤에 조건이 와야 합니다 |

## 저장하고 다시 쓰기

자주 보는 질의는 왼쪽 **필터**에서 이름을 붙여 저장합니다. 필터를 누르면 같은 질의가 이슈 화면에 다시 적용됩니다.

![필터](../assets/guide/filters.ko.jpg)

페이지에서는 서식 막대의 **이슈 넣기 → 질의 목록**에 과제와 질의를 넣으면, 볼 때마다 최신 상태의 이슈 표가 들어갑니다. 글로는 `[[issues:SHOP | status != done]]`로 남습니다.

## 질의 모음

| 질의 | 고르는 것 |
| --- | --- |
| `status != Done` | 끝나지 않은 이슈 |
| `assignee = currentUser() AND status != Done` | 내 할 일 |
| `assignee IS EMPTY AND status != Done` | 담당이 없는 일 |
| `type = bug AND priority >= high` | 급한 결함 |
| `sprint = openSprints() AND status = Done` | 이번 스프린트에서 끝낸 일 |
| `due < now() AND status != Done` | 기한을 넘긴 일 |
| `updated >= -7d ORDER BY updated DESC` | 이번 주에 바뀐 일 |
| `watcher = currentUser()` | 내가 관찰하는 이슈 |
| `votes > 0 ORDER BY votes DESC` | 표를 많이 받은 순서 |
| `text ~ 환불` | "환불"이 어디든 든 이슈 |
| `coverage = failed` | 테스트에 실패한 요구 사항 |
