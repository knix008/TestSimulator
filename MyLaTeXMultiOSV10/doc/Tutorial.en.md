# MyLaTeX Tutorial

Four short courses: write a document, put in formulas and tables, and make a PDF. You can do the same inside the editor. Choose [Help → Tutorial in the editor]: a practice document opens and a card leads you through the steps. If a step is hard, press **Do it for me**.

![Tutorial in the editor](images/en/tutorial.png)

## 1. A first document

### 1.1 A new document

1. Press **New document** (Ctrl+N)
2. Choose **Article** and give a title and an author
3. Press **Create**

![A new document](images/en/templates.png)

The text is in the middle, with the typeset pages beside it.

![The editor](images/en/window.png)

### 1.2 Sections and text

1. Make an empty line above `\end{document}` and write `Closing words`
2. Choose **Section** in the list at the left of the tool bar. It becomes `\section{Closing words}`
3. Write a sentence below it
4. Double-click a word to select it and press **B**

The new section appears under **Structure** at the left.

### 1.3 A list

Press the button for a **bulleted list** and write the items. Enter begins the next `\item`.

### 1.4 Typeset and save

1. Press **F5**. The preview changes
2. Double-click some words in the preview. The caret goes to them in the text
3. Save with **Ctrl+S**
4. Choose **File → Export → Save as PDF**

![Export](images/en/export.png)

## 2. Formulas

### 2.1 In the text

Write `$a^2 + b^2 = c^2$`. What stands between the `$` signs is a formula. Rest the pointer on it to see it.

### 2.2 The formula editor

Let us write the solution of a quadratic equation.

1. Open the formula editor with **Ctrl+Alt+E**
2. Type `x=` and press the button for a fraction
3. Type `-b`, then `pm` and a space. That becomes ±
4. Type `sqrt` and a space, then `b^2`. Press → to leave the superscript and type `-4ac`
5. Press **Tab** to go to the denominator and type `2a`
6. Press **Insert**

![The formula editor](images/en/formula.png)

### 2.3 Numbers and references

1. Put the caret into the formula and switch its **number** on in the **Properties** at the right
2. Write `eq:roots` as its **label**
3. Write `Equation \eqref{eq:roots}` in the text

The number stays right even when the order of the formulas changes.

## 3. Tables and pictures

### 3.1 A table

1. Press the **table** button
2. Write into the cells. Tab goes to the next one
3. Write `Sales by quarter` as the **caption** and press **Insert**

![A new table](images/en/table.png)

Right-click in the table to add or delete rows and columns.

### 3.2 A picture

Drop a picture file onto the text. Change its caption and width in the **Properties**.

![A figure](images/en/picture.png)

## 4. Sources, packages, fonts, AI

### 4.1 Sources

1. Press **Add a source** in the **Sources** tab at the right
2. Fill in the fields, or paste BibTeX copied from a website
3. Put the caret where you want to cite it and click the source
4. Press **F5**. The list of sources is printed

![Add a source](images/en/source.png)

### 4.2 Packages

Write `\usepackage{epigraph}` in the preamble and typeset. A package that is missing is installed by itself. **Typeset → Packages** shows what is installed.

![Packages](images/en/packages.png)

### 4.3 Fonts

Open the fonts with **Alt+L**, choose a font for the text and put it into the document.

![Fonts](images/en/fonts.png)

### 4.4 Mending a mistake

Write `\undefinedcommand` on purpose and typeset. The **Problems** tab says what is wrong and why. Click it to go to the line.

![Problems](images/en/problems.png)

### 4.5 Ask the assistant

Give your key in the settings under **AI**, then try these in the **AI assistant** at the right:

- `Show this table as a bar chart, too`
- `Mend the typesetting errors`
- `Write the abstract in Korean, too`

## What next

The [User's Guide](UsersGuide.en.md) describes everything. Opening the 40 examples of the start page and reading how they are written is a good way to learn, too.
