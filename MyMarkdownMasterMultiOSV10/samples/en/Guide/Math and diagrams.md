---
tags: [guide/math]
---
# Math and diagrams

Inline $a^2 + b^2 = c^2$ and a block:

$$
\int_0^\infty e^{-x^2}\,dx = \frac{\sqrt{\pi}}{2}
$$

## Mermaid
```mermaid
graph LR
  A[Note] --> B{Linked?}
  B -- yes --> C[Backlink]
  B -- no --> D[Unlinked mention]
```

## Chart
```chart
type: line
labels: [Jan, Feb, Mar, Apr]
series:
  - title: Notes
    data: [12, 19, 23, 31]
  - title: Links
    data: [20, 35, 41, 60]
```
