# Markdown at a glance

A few signs make text **bold**, *italic*, ~~struck out~~ or `code`. Change the left side and the right side follows.

## Lists

- A bulleted list
- A second entry
  - One level in

1. A numbered list
2. Enter goes on with the next number

## To do

- [x] Open the example
- [ ] Click this box in the preview

## Tables

| You write         | It means |  Key   |
| ----------------- | -------- | :----: |
| `**text**`        | bold     | Ctrl+B |
| `*text*`          | italic   | Ctrl+I |
| `[text](address)` | link     | Ctrl+K |

## Pictures

<img src="images/coffee.svg" alt="A steaming cup of coffee" width="200" align="right">

Drop a file on the page or paste a picture to put it in. Click it in the preview to change its size and place. This one stands on the right, and the text flows beside it.

## Quotations and boxes

> A journey of a thousand miles begins with a single step.

> [!TIP]
> There are five kinds of box: NOTE, TIP, IMPORTANT, WARNING and CAUTION.

## Code and formulas

```js
// The area of a circle
const area = (r) => Math.PI * r ** 2;
console.log(area(10).toFixed(2)); // "314.16"
```

$$
A = \pi r^2
$$

Further detail goes into a footnote.[^1]

[^1]: Footnotes gather at the end of the document.
