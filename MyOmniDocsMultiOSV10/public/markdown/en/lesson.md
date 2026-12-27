# Lesson: the theorem of Pythagoras

## 1. The theorem

In a right-angled triangle with the short sides $a$ and $b$ and the long side $c$:

$$
a^2 + b^2 = c^2
$$

<p align="center"><img src="images/triangle.svg" alt="A right-angled triangle with its sides a, b and c" width="55%"></p>

## 2. Three numbers worth knowing

| $a$ | $b$ | $c$ | Check          |
| :-: | :-: | :-: | -------------- |
|  3  |  4  |  5  | 9 + 16 = 25    |
|  5  | 12  | 13  | 25 + 144 = 169 |
|  8  | 15  | 17  | 64 + 225 = 289 |

## 3. The distance between two points

$$
d = \sqrt{(x_2 - x_1)^2 + (y_2 - y_1)^2}
$$

The difference across and the difference up are the short sides of a triangle.[^1]

## 4. Checked with code

```python
import math

def distance(p, q):
    """The distance between two points."""
    return math.hypot(q[0] - p[0], q[1] - p[1])

print(distance((1, 2), (4, 6)))  # 5.0
```

> [!NOTE]
> It is true the other way round, too: a triangle with $a^2 + b^2 = c^2$ has a right angle.

## Exercises

1. The short sides are 6 and 8. How long is the long side?
2. The long side is 13 and one short side is 5. What is the other?
3. How far is it from (0, 0) to (7, 24)?

---

<sub>Answers: 10 · 12 · 25</sub>

[^1]: The axes stand at right angles, so this always works.
