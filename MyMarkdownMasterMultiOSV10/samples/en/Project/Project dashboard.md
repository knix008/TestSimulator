---
tags: [project]
status: active
due: 2027-01-02
---
# Website redesign

![[chart.png|420]]

> [!abstract] Summary
> Rebuild the company website. Due 2027-01-02.

## Progress
```chart
type: pie
labels: [Done, In progress, Planned]
series:
  - title: Tasks
    data: [4, 3, 5]
```

## Schedule
```mermaid
gantt
  title Schedule
  dateFormat YYYY-MM-DD
  section Design
  Requirements :done, a1, 2026-11-23, 5d
  Design :active, a2, 2026-11-29, 10d
  section Build
  Implementation : a3, after a2, 12d
```

- [[Meeting - kickoff]]
- [[Requirements]]
- [[Task list]]
