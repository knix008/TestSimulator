# MyOmniDocs Tutorial

This tutorial is hands-on practice with each of MyOmniDocs's five editors. Following it from start to end takes about 40 minutes. Every feature is described in full in the [user's guide](UsersGuide.en.md).

1. Documents: write a notice
2. Spreadsheets: a budget with a formula and a chart
3. Presentations: a deck from a template, with a transition and a slide show
4. PDF: annotate, merge and split
5. Diagrams: make a flowchart from text and put it into a document

## 1. Documents: write a notice

### Step 1: a new document with a heading and a first paragraph

![A heading and a first paragraph in a new document](images/en/tutorial-doc-1.png)

1. Click **New document** on the start page (or press Ctrl+N while editing).
2. Pick **Heading 1** in the style list at the start of the format bar, or press Ctrl+Alt+1.
3. Type `Spring Outing` and press Enter. The next paragraph is **Body text** by itself.
4. Write one paragraph about the outing.

### Step 2: a list and a table

![A bulleted list and a table; the headings show in the Navigator on the left](images/en/tutorial-doc-2.png)

1. Type `What to bring` in **Heading 2** (Ctrl+Alt+2) and press Enter.
2. Turn on **Bulleted list** (Ctrl+Shift+L) and write three things, one per line. Pressing Enter on an empty item ends the list. Typing `- ` at the start of a paragraph starts a list too.
3. Type `Schedule` in **Heading 2**.
4. Click the ▾ next to the table button on the toolbar and drag across 2 × 4 cells on the grid. Fill in the times and what happens; Tab moves to the next cell.
5. The headings appear under **Structure** in the **Navigator** on the left (Ctrl+Shift+1). Click one to go there.

### Step 3: save it, and make a PDF

![Saving as PDF from the preview of the print window](images/en/tutorial-doc-3.png)

1. Press Ctrl+S and choose a name and a format: `.odocx` keeps everything; `.docx` or `.hwpx` is for sharing with other programs.
2. Choose **File → Print…** (Ctrl+P). Check the pages in the preview on the right, and set **Page numbers** to **Bottom, center** on the left.
3. Choose saving as PDF as the printer and press **Print**.

## 2. Spreadsheets: a budget

### Step 1: type the data into a new spreadsheet

![Items and three months of spending in a new spreadsheet](images/en/tutorial-sheet-1.png)

1. Choose **File → New of another kind → New spreadsheet** (or **New spreadsheet** on the start page).
2. From A1 type `Item`, `Jan`, `Feb`, `Mar`. Tab moves to the next cell to the right.
3. In rows 2–6 type the items (Rent, Food, Transport, Phone, Leisure) and their amounts. Enter moves down.
4. Type `Total` in A7.
5. Drag over the header row (A1:D1) and press **Bold** (Ctrl+B).

### Step 2: the total formula

![Typing =SUM(B2:B6 in B7, with the function's description under it](images/en/tutorial-sheet-2.png)

1. Click B7 and type `=SU`. The matching functions are listed with a description.
2. Pick **SUM** and press Tab: the cell now holds `=SUM(`. Inside the brackets a tip shows the arguments.
3. Drag over B2 to B6 with the mouse; `B2:B6` goes in. Press Enter to see the total.
   - Quicker: select B7 and press **AutoSum** (Alt+=). It finds the numbers above and inserts the same formula.

### Step 3: fill the formula and format the amounts

![The totals filled to the right, the amounts in a currency format](images/en/tutorial-sheet-3.png)

1. Select B7:D7 and press **Fill right** (Ctrl+R), or drag B7's **fill handle** (its bottom-right corner) to D7. C7 and D7 get `=SUM(C2:C6)` and `=SUM(D2:D6)`.
2. Select B2:D7 and press **Currency format** (Ctrl+Shift+4), then **Decrease decimal** twice to drop the cents.
3. Select A7:D7 and press **Bold**.
4. `#######` in a cell means the column is too narrow. Drag the border of the column header, or double-click it, to widen it.

### Step 4: a chart, then save

![A column chart next to the table](images/en/tutorial-sheet-4.png)

1. Select A1:D6 (leave out the total row).
2. Choose **Insert → Charts and sparklines → Chart…**. Pick **Column**, type `First-quarter spending` as the **Chart title** and press **OK**.
3. The chart appears to the right of the table. Drag it to move it and use its handles to resize it. Change an amount and the chart follows at once.
4. With the chart selected, try another chart type (such as **Pie**) and legend position on the **Object** tab of the right panel.
5. Press Ctrl+S to save it as an `.xlsx` file.

Try more: select the amounts (B2:D6) and choose **Format → Conditional formatting → Data bar** to put a bar as long as its amount in each cell.

## 3. Presentations: lecture slides

### Step 1: start from a template

![The Presentation templates card on the start page](images/en/tutorial-slide-1.png)

1. Go to the start page with **View → Start page**.
2. Click **Lecture** on the **Presentation templates** card.

### Step 2: look around and change the text

![The deck made from the Lecture template](images/en/tutorial-slide-2.png)

1. The **Slides** panel on the left shows thumbnails. Click one to show that slide in the middle.
2. Double-click the title of the first slide and type your lecture's title. Click outside to finish.
3. Drag the thumbnails to change the order of the slides.

### Step 3: add a slide

![Choosing a layout from the New slide button on the toolbar](images/en/tutorial-slide-3.png)

1. Click slide 2 in the left panel. The new slide goes after it.
2. Click the ▾ next to the **New slide** button on the toolbar and choose **Title and content**. (The button itself, or Ctrl+M, adds a slide with the current slide's layout.)
3. Click "Click to add title" and type `What we learned`.
4. Click the content box and type three lines. Each line gets a bullet; Tab indents a line one level.

### Step 4: a transition

![A Push transition on the new slide](images/en/tutorial-slide-4.png)

1. With the new slide selected, open the **Transition** tab of the right panel (**Slide show → Transition** does the same).
2. Click **Push** and set the **Duration** under **Timing** to 0.8 s. **Preview** plays it.
3. **Apply to all slides** gives every slide the same transition. Slides with a transition get a small mark next to their number in the list.
4. Select a title or picture and add **Entrance → Fly** on the **Animation** tab.

### Step 5: the slide show

![The slide show fills the screen](images/en/tutorial-slide-5.png)

1. Press **Slide show from beginning** (F5).
2. Space, → or a click goes on; ← or Backspace goes back; a number then Enter jumps to that slide. B shows a black screen, W a white one.
3. Esc ends the show.
4. Press Ctrl+S to save as `.pptx`. For a file that starts as a show when opened, choose **File → Export as → Slide show (.ppsx)**.

## 4. PDF: annotate, merge and split

### Step 1: open a PDF

![A report open in the PDF editor](images/en/tutorial-pdf-1.png)

1. Open a PDF file with **File → Open…** (Ctrl+O), or drag it onto the window.
2. Click a thumbnail in the **Pages** panel on the left, or press Page Down, to turn the pages. **Fit width** on the toolbar fits the page to the window.

### Step 2: annotate

![A highlight, a sticky note and a text box; the right panel edits the selected annotation](images/en/tutorial-pdf-2.png)

1. Pick **Highlight** on the format bar and drag over the words to mark.
2. Pick **Sticky note** and click an empty spot on the page. Type your remark in the window that opens and press **OK**.
3. Pick **Text box**, drag a box and type. The text color is the **Tool color** on the format bar.
4. Go back to **Select text** and click an annotation: the **Annotation** tab on the right changes its comment, color and opacity. Delete removes it.
5. The **Annotations** tab of the left panel lists them all.
6. Press Ctrl+S to save. The annotations are standard PDF annotations, so other PDF programs show them too.

### Step 3: merge PDFs

![The Tools menu: Merge PDFs, Split PDF and Extract pages](images/en/tutorial-pdf-3.png)

1. Choose **Tools → Merge and split → Merge PDFs…**.
2. Pick the PDF files to add (several at once is fine).
3. A new PDF with those files after the current one opens in a new tab. Save it to keep it as one file.

### Step 4: split a PDF

![The Split PDF window](images/en/tutorial-pdf-4.png)

1. Choose **Tools → Merge and split → Split PDF…**.
2. Under **Split by**, choose **Every few pages** and set **Pages per file**, or choose **Page ranges** and type ranges such as `1-2; 3-`.
3. Press **OK** and pick a folder. The parts are saved as `name-1.pdf`, `name-2.pdf` and so on.
4. To take out just a few pages, type them, such as `1, 3`, in **Tools → Merge and split → Extract pages…**.

## 5. Diagrams: an order flowchart

### Step 1: a flowchart from text

![The flowchart appears on the right as you write](images/en/tutorial-diagram-1.png)

1. Click **New Diagram** on the start page.
2. In the left panel, click the flowchart under **Quick Diagrams**.
3. Write this in the box on the left. Indented lines branch off the line above them.

   ```
   Take the order
   In stock?
     Yes: Pack
     No: Order more
   Ship
   Done
   ```

4. Click **Create**.

### Step 2: change it and give it a look

![The design menu](images/en/tutorial-diagram-2.png)

1. Double-click a shape to change its text.
2. Drag with the **Connector** tool from one shape to another. The line follows when you move a shape.
3. Choose the colors you like under **Design**.
4. Press Ctrl+S to save. A `.mdg` file keeps everything.

### Step 3: put it into a document

![The diagram in a document](images/en/diagram-in-document.png)

1. Press Ctrl+A to select everything, then Ctrl+C.
2. Go to the document's tab and press Ctrl+V. It works the same way in sheets, slides and PDFs.
3. Double-click the diagram to change it again. **Update the Document and Go Back** puts the changes into the document.

## What to try next

- Documents: **Insert → Contents and references → Table of contents**, **Review → Track changes**, **Insert → Equations and symbols → Equation…**.
- Spreadsheets: **Data → Filters → Filter** (Ctrl+Shift+L), **View → Freeze top row**, the **Loan calculator** spreadsheet template.
- Presentations: **Design → Theme** to change the colors and fonts of every slide at once, **Speaker notes**.
- PDF: **Pages → Watermark…**, **Page numbers…**, **Tools → Convert to editable document**.
