# WQL guide

WQL (work query language) is a short sentence that picks the issues you want inside one project. **You do not have to learn it.** The search box and drop-downs (type, status, priority, assignee) above the issue list, and Search everything, are enough most of the time. Use WQL when there are several conditions, to keep a list you look at often as a **filter**, and to put an **issue list** on a page.

Every picture in this guide is a real query typed in the shop example (`SHOP`).

## Where it is used

| Place | What it does |
| --- | --- |
| The query box on Issues | Type a query and press Enter; the list keeps only those issues |
| The toolbar's search box | WQL such as `status = done` with Enter opens the issue list (plain words search everything) |
| Filters | Keep the current query under a name and apply it again with a click |
| Insert issues on a page | A query list puts the query's issues on the page as a table |
| Service queues | Each queue gathers requests with a query |

## A first query

Open **This project → Issues**, type this in the query box (the funnel icon) and press Enter.

```text
assignee = currentUser() AND status != Done
```

Only your issues that are not done stay. `currentUser()` is the person signed in, `!=` means "is not" and `AND` means "and".

![My unfinished issues](../assets/guide/wql-mine.en.jpg)

Empty the query box and press Enter to see every issue again, in rank order.

## The shape of a condition

A condition has three parts: **field operator value**.

```text
type = bug
priority >= high
summary ~ payment
```

- Fields and values have Korean names too: `유형 = 결함`, `상태 = 진행 중`.
- Case does not matter: `status = done` and `STATUS = Done` are the same.
- Quote a value with spaces: `status = "In Progress"`.

## Several conditions

Join conditions with `AND`, `OR`, `NOT` and parentheses. Conditions written side by side mean `AND`.

```text
type = bug AND priority >= high
type = bug OR type = incident
(type = bug OR type = incident) AND status != Done
NOT labels = ui
```

The picture shows `type = bug AND priority >= high` — bugs of high priority or more. Priorities compare in the order lowest → low → medium → high → highest.

![Urgent bugs](../assets/guide/wql-bugs.en.jpg)

## Fields

| Field | Meaning | Example |
| --- | --- | --- |
| key | The issue key | `key = SHOP-9` |
| summary / description | Summary, description | `summary ~ coupon` |
| text | Key, summary, description, environment and comments together | `text ~ payment` |
| comment | Comments | `comment ~ reproduce` |
| type | Issue type | `type = story` |
| status | Status | `status != Done` |
| priority | Priority | `priority >= high` |
| resolution | Resolution | `resolution is empty` |
| assignee / reporter | People | `assignee = currentUser()` |
| labels / component / version | Groupings | `labels = ui` |
| sprint / epic / parent | Planning | `sprint = openSprints()` |
| points | Story points | `points >= 5` |
| created / updated / due | Dates | `due < now()` |
| watcher | People watching | `watcher = currentUser()` |
| votes / voter | Number of votes, who voted | `votes >= 3 ORDER BY votes DESC` |
| flagged | Issues flagged as held up | `flagged = true`, `flagged IS EMPTY` |
| security | Security level name (a sub-task has its parent's) | `security = "Security team only"`, `security IS EMPTY` |
| sla | Service time limit | `sla = breached` |
| project / rank | Project, rank | `ORDER BY rank` |

In projects with requirements and testing there are also `coverage` (failed, blocked, uncovered, notrun, partial, passed), `result` (pass, fail, blocked, notrun), `suspect` (true, false), `category`, `verification` and `level`.

## Operators

| Operator | Meaning | Example |
| --- | --- | --- |
| `=`, `!=` | Equals, does not equal | `status = Done` |
| `~`, `!~` | Contains, does not contain | `text ~ refund` |
| `>`, `>=`, `<`, `<=` | Compare numbers, order or dates | `points > 3`, `created >= -7d` |
| `IN`, `NOT IN` | One of several values | `status IN (todo, progress)` |
| `IS EMPTY`, `IS NOT EMPTY` | Has no value, has a value | `assignee IS EMPTY` |

## Finding words

`~` matches part of a text. `text` looks at the key, summary, description, environment and comments at once. The picture shows `text ~ 결제 ORDER BY updated DESC` — issues mentioning "결제" (payment), most recently changed first.

![Issues that mention payment](../assets/guide/wql-text.en.jpg)

## Functions and dates

| Function | Meaning |
| --- | --- |
| `currentUser()` | The person signed in |
| `openSprints()` | Sprints in progress |
| `now()` | This moment |
| `linkedIssues("SHOP-3")` | The issues linked to that issue. A second value picks one link type: `issue in linkedIssues("SHOP-3", blocks)` |
| `membersOf("Platform")` | The people of that team (by name or key): `assignee in membersOf("Platform")` |

A function that gives many values goes right after `in`, in place of a list in brackets. `issue` is the same as `key`.

Write a date as `2026-11-15` or as a distance from now: `-7d` (7 days ago), `-2w`, `-1m`, `-1y`. A date alone means that whole day.

```text
created >= -7d
due < now() AND status != Done
updated >= 2026-11-01 AND updated <= 2026-11-30
```

The picture shows `sprint = openSprints() ORDER BY rank ASC` — the active sprint's issues in the board's order.

![Issues in the active sprint](../assets/guide/wql-sprint.en.jpg)

`assignee is empty` picks issues nobody is assigned to.

## Time limits (SLA)

Incidents and requests in service projects have time limits, counted in the work calendar's working hours.

| Query | Meaning |
| --- | --- |
| `sla = breached` | Still open and past the limit |
| `sla = met` | Closed within the limit |
| `sla = missed` | Closed after the limit |

## Order

End a query with `ORDER BY field ASC|DESC`; separate several fields with commas.

```text
status != Done ORDER BY priority DESC, due ASC
```

Clicking a column title on Issues adds the same order. When the query already has `ORDER BY`, the column titles leave it alone.

## When something is wrong

A query with a mistake shows **Check the query syntax.** in red instead of the list, and the status bar says the same. The picture shows `status =`, where the value is missing.

![A query with a mistake](../assets/guide/wql-error.en.jpg)

| Common mistake | Fix |
| --- | --- |
| `status = In Progress` | Quote a value with spaces: `status = "In Progress"` |
| `assignee = me` | For yourself use `assignee = currentUser()` |
| `due < today` | Now is `now()`: `due < now()` |
| `priority > high AND` | A condition must follow the operator |

## Keep and reuse

Keep a query you use often under a name in **Filters** on the left; clicking it applies the query on Issues again.

![Filters](../assets/guide/filters.en.jpg)

On a page, **Insert issues → Query list** with a project and a query puts a live table of its issues; the text keeps it as `[[issues:SHOP | status != done]]`.

## A collection of queries

| Query | Picks |
| --- | --- |
| `status != Done` | Unfinished issues |
| `assignee = currentUser() AND status != Done` | My work |
| `assignee IS EMPTY AND status != Done` | Work nobody has |
| `type = bug AND priority >= high` | Urgent bugs |
| `sprint = openSprints() AND status = Done` | Done in this sprint |
| `due < now() AND status != Done` | Overdue work |
| `updated >= -7d ORDER BY updated DESC` | Changed this week |
| `watcher = currentUser()` | Issues I watch |
| `votes > 0 ORDER BY votes DESC` | The most voted first |
| `text ~ refund` | Issues mentioning "refund" anywhere |
| `coverage = failed` | Requirements whose tests failed |
