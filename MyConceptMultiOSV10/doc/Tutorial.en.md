# MyConcept Tutorial

In this tutorial you build a small **website redesign project** workspace from scratch: write a page in blocks, show a task database as a board and a calendar, add a formula, link two databases with a relation and a rollup, and export. It takes about 30 minutes.

> 💡 The guided tour inside the program is **Help › Tutorial** (F11). This document goes a step further, hands-on. Every feature is in the [User's guide](UsersGuide.en.md).

## Step 1. The start page

MyConcept opens on the start page. On the first run the workspace holds a **Getting started** page, and the workspace is saved automatically (desktop: `Documents\MyConcept\workspace.myconcept`). There is no save button.

Click **New page** on the right.

![Start page](images/en/tut-01-start.png)

## Step 2. A new page

An empty page opens with the caret in its title. An "Untitled" page also appears under **Private** in the sidebar.

![A new page](images/en/tut-02-new-page.png)

## Step 3. Title, icon and cover

1. Type the title `Website redesign project`.
2. Hover above the title, click **Add icon** and pick 🚀 (search `rocket`).
3. Click **Add cover**. **Change cover** on the cover picks another gradient.
4. Turn on **Page › Full width** for a wider page.

![Title, icon and cover](images/en/tut-03-title-icon.png)

## Step 4. Writing blocks

Press `Enter` in the title and type the lines below. A symbol at the start of a line followed by a space changes the block type.

1. `/callout` `Enter` → `Goal: launch the new website by the end of December.` Click its icon to pick 🎯, and choose a blue background in ⋮⋮ › **Color**.
2. `## This week` → Heading 2
3. `[] Research competitor sites` → to-do. Click its box to check it.
4. `[] Draft the sitemap`
5. Press `Enter` once more on the empty to-do to end the list. `- Mockups due **Friday**` → a bullet with **Friday** in bold.

![Blocks](images/en/tut-04-blocks.png)

## Step 5. A database with /

On a new line type `/board`: **Board view** is filtered out. Press `Enter`.

![Finding the board in the / menu](images/en/tut-05-slash-board.png)

## Step 6. Filling the task board

An inline database appears in the page: a board with a column per status (Not started, In progress, Done).

1. Click the title at its top left and rename it `Tasks`.
2. Rename the cards `Home page design`, `Better sign-up` and `Search`, and add `Release prep` with **+ New**.
3. Drag a card to another column to change its status: move `Home page design` to **Done** and `Better sign-up` to **In progress**.
4. Open a card and use **Add a property › Date** to make a `Due` property, then set the dates.

![Task board](images/en/tut-06-board.png)

## Step 7. A calendar view

Click **+** (Add a view) beside the view tabs and choose **Calendar**. Tasks with a due date sit on the calendar. Drag a card to another day to change its date; **+** on a day makes a task for that day.

![Calendar view](images/en/tut-07-calendar.png)

## Step 8. A table view and a formula

Add one more view and choose **Table**. In **+** (Add a property) at the right of the header choose **Formula** and name it `Days left`. Type:

```
dateBetween(prop("Due"), today(), "days")
```

Every row now shows the days left until its due date (negative for late tasks).

![Formula column](images/en/tut-08-formula.png)

## Step 9. The formula editor

Click the `Days left` header for the property menu: the formula, a **Preview** computed on the first row, and **Properties** and **Functions** to click into the formula. Below are filter, sorts, Hide in view and Duplicate/Delete property.

![Formula editor](images/en/tut-09-formula-menu.png)

## Step 10. Relations and rollups

To track several projects, link a **Projects** database with a **Tasks** database. The quickest way is **Templates › Projects & tasks**. In it:

- A task's **Project** property is a **Relation** (to Projects, two-way). Pick a project in a task's cell and the task also appears in the project's **Tasks** property.
- A project's **Progress** is a **Rollup** (relation: Tasks, property: Done, calculate: Percent checked), and **Task count** is a rollup counting all.

To build it yourself: Add a property › **Relation**, pick the database, turn on **Show on … (two-way)**; then Add a property › **Rollup** and pick the relation, the property and the calculation.

![Projects & tasks](images/en/tut-10-relation.png)

## Step 11. Opening a row page

Click **Open** on the project row `Website redesign`: its row page opens beside the page (side peek). Under the properties you can write blocks — meeting notes for the project, for example. Check the task `Build` and the progress goes from 66.7% to 100%. `Esc` closes it.

![Progress computed by a rollup](images/en/tut-11-rollup.png)

## Step 12. Search

Press `Ctrl+P` and type `sitemap`. Search finds titles and contents and shows each result's path and edit time. `Enter` opens it.

![Search](images/en/tut-12-search.png)

## Step 13. Exporting

On the `Website redesign project` page choose ⋯ › **Export…** in the top bar. Pick **Markdown** and turn on **Include sub-pages (ZIP)** and **Include pictures and files**: the page and its task database (with a CSV) are saved in one ZIP. **PDF** opens the print window.

![Export](images/en/tut-13-export.png)

## Step 14. Changing the theme

The theme button at the right of the toolbar (or `Ctrl+Shift+L`) switches light and dark. ▾ offers 40 themes, and the flag button switches to 한국어.

![Dark theme](images/en/tut-14-dark.png)

## Step 15. Working together

1. Click **Share** in the top bar. Type `Alex`, choose **Guest** and **Can comment**, and press **Invite**.
2. Open **Workspace menu › Members and guests…** and press the eye beside *Alex*: you now see the workspace as Alex does — the page is read-only and anything you type becomes a green *suggestion*. Press **Back to me**, then **✓ Accept** on the suggestion.
3. Type `@` in the page and choose a member: they get a notification in their **Inbox** (sidebar).

## Step 16. Calendar and reminders

1. Click **Calendar** in the sidebar: the task board's dates are there. Drag an event to another day.
2. In a page, type `@`, choose **Remind me**, set a time a few minutes from now and **OK**. When it is due, the reminder appears in the Inbox and as a system notification.

## Step 17. AI and publishing

1. Enter your Anthropic API key in **File › AI settings…**. Select a paragraph and press **Ctrl+J**: choose **Summarize**, then **Insert below**.
2. Press **Space** on an empty line to have AI write something new, or type `/AI` for an AI block you can regenerate.
3. **Share › Publish › Preview** shows the page as a web site; **Publish** writes it to a folder (or a ZIP in the browser).

## What next

- Browse the 18 templates: **Templates** in the sidebar.
- Put a **Filter**, **Sort** and **Group** on a database and add a **Calculate** sum under a table column.
- Set members and the backup interval in Settings › Workspace.
- See the [User's guide](UsersGuide.en.md) for everything else.
