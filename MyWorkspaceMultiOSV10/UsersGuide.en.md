# MyWorkspace User's Guide

MyWorkspace keeps one company's work in one place. The work comes in two kinds.

- **Documents and pages** — what the company needs to know. You write it in **Documents** (meeting notes, specifications, reports, uploaded files) and on the **pages** of **workspaces**. Documents and pages do not belong to a project: they are managed on their own and shared with the whole company or with one team.
- **Projects and issues** — what needs to be done. You plan and track it with boards, the backlog, sprints, the roadmap and the schedule. A project **links** the documents and pages it needs, and keeps files such as a contract as its own **attachments**.

People of the same company sign in with their own accounts and see the same data. **MyWorkspace Chatting**, a chat program for the company, comes with it.

Read the chapters in order or pick one from the chapter list at the top. **Find** looks for a word, **−/+** changes the text size (Ctrl + / Ctrl −), **한국어 / English** switches the language and **Print** sends the guide to paper or PDF. The pictures are the real program; click one to see it full size.

## Getting started

### Installing and running

The installer first asks for the language: **한국어** or **English**. When you run MyWorkspace for the first time, the program, Chatting and the tray menu all open in that language. Change it later with the flag button on the right of the menu bar (Ctrl+Shift+L).

The Start menu gets **MyWorkspace** and **MyWorkspace Chatting**. The program starts its own data service (port `1481` inside the company), so there is nothing else to run. In a web browser, go to the address your administrator gives you.

### The start page

The start page opens first. The top card shows the program icon, name, version and two lines on what the program does; on the same row, to the right, are **Sign in** (after signing in: your name and **Sign out**), the **Help** menu and **Start the tutorial**.

![The start page](assets/guide/start.en.jpg)

| Card | What it does |
| --- | --- |
| Top bar | **Show the start page at launch**, **Start page settings** (cards and the welcome window), **Auto arrange** |
| Home | Tutorial, tutorial document, user's guide, examples, enter, welcome window, shortcuts, language, about |
| Projects | Projects you take part in. Click one to go in |
| Examples | 15 software, 10 business and 10 service examples. A card replaces the workspace with that example (administrator only). An example is made in the language in use: switch to English and open one, and the people, projects, issues, pages and documents are all in English |
| Background | Moving backgrounds, speed, random at start, change automatically |

A card that can be moved or resized has two markers: drag the **three lines (≡)** left of its title to move it, and the **triangle of dots** in its lower-right corner to resize it (double-click fits the content). Cards on the dashboard and reports work the same way. Find an example close to your own work in the Examples card and open it.

![The Examples card](assets/guide/examples.en.jpg)

### Signing in

**Sign in** on the start page opens the sign-in window. Enter your ID and password.

- **Close** (×) closes the window and keeps the start page. Without signing in you may read the guides and the tutorial document, change the background, language and theme, and see About.
- With no database connected nobody can sign in. Only then does the sign-in window on the data service's computer show **Database setup**.
- A password the administrator set is temporary: change it to your own (6 characters or more) at the first sign-in. A new installation's administrator account is `admin`.
- A failed sign-in tells you why and how many tries are left. After **5 failures in a row** the account waits (10 minutes by default); the window counts the time down every second.

## The window

After signing in you get the work window: from the top, the menu bar, the toolbar, the work area (left panel · screen · right panel), the **bottom panel** and the status bar.

![The work window](assets/guide/shell.en.jpg)

| Part | What is there |
| --- | --- |
| Menu bar | Home, File, Edit, View, Issue, Plan, Chatting, Help, Administrator, the open project's name. On the right, just left of Minimize: the **left · bottom · right panel** buttons, **language**, **theme** (▾ for the list), **settings** and **about** |
| Toolbar | Project picker, search box, **magnifier** (search everything), go to an issue (Ctrl+K), print, new issue, notifications, Chatting, who is signed in, sign out |
| Left panel | **Company** (teams, projects, planner, documents, work calendar, cross-project plan), **Workspaces** (workspaces and their page trees), **My work** (my teams, my projects), **This project** (the open project's screens), **Administrator menu** |
| Right panel | Details and properties of the chosen issue, document, page or workspace |
| Bottom panel | Activity, Notifications, Comments, Documents & files |
| Status bar | Issue count, project type, who is signed in, the database |

In the left panel, a section's items sit one step in from its title, and the items of a group such as **My teams** or **My projects** sit one more step in, with a guide line on their left, so parents and children never share a column. Click a section title to fold it; the folding is remembered.

Folding the left or right panel leaves a narrow strip with the panel's name written **top to bottom**; click the strip to unfold it. Drag the **triangle of dots** in the window's lower-right corner to resize the window.

When you make the window narrow, menu labels never wrap. When room runs out, the small menu icons and the version are hidden first, and the window does not get narrower than the menu bar needs on one line (1160 pixels).

### The bottom panel

The bottom panel always sits between the left and right panels, under the screen, and gathers what goes with it. The **fold / unfold** button at its right end (or the middle panel button in the menu bar, Ctrl+Shift+3) folds it down to its row of tabs; clicking a tab unfolds it. Drag its top edge to change its height.

| Tab | What it shows |
| --- | --- |
| Activity | What happened in the open project (created, commented, moved, logged time). Click to open the issue |
| Notifications | Your notifications; unread ones are bold. Click one to mark it read and open its issue or page |
| Comments | The chosen issue's comments. Click a comment to open the issue scrolled to it, briefly highlighted. **Write a comment** opens the issue at its comment box |
| Documents & files | The documents and pages the open project links, and its attached files. A document opens; a file opens in the **file viewer** (pictures as pictures, text as text, a PDF as its pages, anything else with its details and a **Download** button) |

A click or a double-click on an item in these tabs opens what it is about.

![The bottom panel — the chosen issue's comments](assets/guide/bottom.en.jpg)

### Theme and language

The palette button in the menu bar picks a random theme (Ctrl+Shift+B); the ▾ next to it opens the theme list: light and dark themes, the system setting and a custom theme.

![The theme list](assets/guide/theme.en.jpg)

## Company, teams and projects

MyWorkspace works with one company. The company has **teams**, and teams run **projects**. Documents and workspaces belong to the company or to a team; projects use them through links.

### Teams

**Company → Teams** shows the team cards; open one for its projects, its workspace and its members. The administrator makes and deletes teams; the administrator and the team lead change a team's name and members.

![Teams](assets/guide/teams.en.jpg)

### Projects

**Company → Projects** lists every project of the company; double-click a row or press **Open**. The toolbar's project picker and **Project home** show the projects you take part in, like **My projects** on the left (the administrator sees all).

![The company's projects](assets/guide/projects.en.jpg)

**New project** (Ctrl+Shift+N) asks for a name, a key (2–10 characters starting with a capital letter), a type (software, business, service) and a team. You become its lead.

### Management methods

Each project picks how it is run: issue list, Kanban, Scrum, roadmap, releases, service queues, schedule, requirements and test management. **This project** on the left shows only the screens of the methods that are on.

- Opening a project lands on its first work screen (the board when it has one, else the schedule or the issue list).
- Choosing a screen the project does not use, from a menu or a shortcut, does not open it: you are told "This project does not use …". Turn the method on in the project settings.
- **Project home**, **Documents & files**, **Planner**, **Dashboard**, **Reports** and **Health** are in every project.

### People and access

Each project lists its people with **View** (read only), **Edit** (create and change issues, link documents) or **Lead** (people, access and settings). Only the administrator deletes a project. Deleting a project keeps the documents and pages it linked.

## Documents

**Documents** is where the company keeps its documents. Start a new one from a template, or upload a file to keep it as a document. Documents are managed apart from projects; projects and issues use them through **links**.

### Where documents are kept

**Company → Documents** shows the places as tabs at the top.

| Tab | Documents shown |
| --- | --- |
| All | Every document you may open |
| Mine | Documents you made (including unshared ones) |
| Company | Documents shared with the whole company |
| A team's name | Documents shared with that team; there is a tab for each team you belong to |

![The document store](assets/guide/documents.en.jpg)

Click a column title to sort, drag an edge to resize and drag a title to reorder. **Linked from** lists the projects and issues that link the document. Click a row to preview it on the right and double-click to open it. The list stays the same whichever project is open.

### New documents and uploads

**New document** opens the template window: deliverable, meeting notes, decision record, specification, requirements, test report, release notes, retrospective, status report, design brief, incident report, procedure, handover, weekly report or proposal. The chosen template shows on the right; **Create** opens a new document with that text. Templates are only for starting a document — the store keeps only the documents you made.

![New document — choose a template](assets/guide/doc-template.en.jpg)

Made in the **Company** tab or a team's tab, a document is shared there at once; made in **All** or **Mine**, it is private to you. **Upload a file** keeps each chosen file (up to 700 KB each, several at once) as a document of its own.

### Writing and sharing

A document opens in a tab of its own at the top. Keep several open and move between them with the tabs or **<** and **>**.

![Writing a document](assets/guide/doc-open.en.jpg)

- The editor's header holds the title, form, author, last change, **Linked from** (the projects and issues that link it — click to go there) and sharing.
- Show the text as **Edit**, **Side by side** (Markdown left, preview right) or **Preview**. **Attachments** at the bottom take images and files.
- Share with **Only me**, a **Team** (one you belong to) or the **Company**. Only the author changes a document.
- Linking a **team** document to a project lets that project's people read it, even those outside the team. A document shared with **Only me** stays private even when linked.
- Export to HTML, Word, PDF or Markdown; **Print** opens the print window.

## A project's documents & files

A project does not own documents; it **links** them. **This project → Documents & files** gathers the documents, pages and workspaces the project links and the **files** the project keeps itself — the place for the pages and shortcuts that belong with the project.

![A project's Documents & files](assets/guide/project-docs.en.jpg)

| Button | What it does |
| --- | --- |
| Link a document | Choose a document, a page or a workspace to link |
| New document | Make a document from a template, shared with the project's team, and link it |
| New page | Make a page in the project's team workspace and link it |
| Attach files | Attach files such as contracts, drawings and sheets to the project (dropping works too) |

The **Link a document** window has Documents, Pages and Workspaces tabs and finds by title. Items already linked say "Linked". A link points at the original, so removing the link leaves the original as it is.

![The Link a document window](assets/guide/doc-link.en.jpg)

Issues link documents too: press **Link a document** in the **Documents** box of the issue's right panel. Documents linked to issues are listed by issue on the project's **Documents & files**, and the document's **Linked from** shows the issue key.

## Workspaces and pages

What people need to know goes on the **pages** of **workspaces**. A workspace belongs to the company (everyone sees it) or to a team (its members see it). A project links a workspace or a page to let its own people read it.

![Workspaces and pages](assets/guide/knowledge.en.jpg)

### Workspaces

The **Workspaces** section on the left lists every workspace you may see; the arrow in front folds its page tree. Press **New workspace** (or the **+** on the section title), type a name and press Enter.

Pick a **Template** under the name box and the workspace starts with pages: a **Home** page with the template's pages under it.

- **Blank**: no pages.
- **Team space**: team home, meeting notes, decision log, onboarding, OKRs
- **Knowledge base**: how-to, FAQ, runbook, policy, training
- **Software development**: product roadmap, technical design, architecture decision record, release notes, retrospective
- **Project management**: project plan, status report, risk register, decision log, project closure
- **Requirements & testing**: requirements specification, traceability matrix, test plan, test case specification, test summary report
- **Marketing**: campaign plan, content calendar, customer interview, competitor analysis

The pages are written in the screen language, and the home page always lists the pages under it.

Click a workspace's name for its home in the middle and **Workspace properties** on the right: change the name, description and **who sees it** (the whole company or one team), see the **projects that link it**, restore or delete pages from the **trash**, and delete the workspace. Its maker and the administrator change the properties.

A page you are done with can be **archived** instead of deleted. **Archive** at the top of a page takes it and the pages under it out of the page tree and search. An archived page still opens from a link, read-only; open it from **Archived pages** in the workspace properties and press **Unarchive** to put it back where it was. Whoever may edit the page archives and unarchives it.

### Making pages

The **+** on a workspace row makes a page; the **+** on a page row makes a child page. The **template** window opens first: 45 templates in groups (meetings, planning and product, engineering, operations and IT, project management, people, sales and customers, general, requirements and testing), previewed on the right. **Blank page** has only a title.

![Page templates](assets/guide/page-template.en.jpg)

**Clip a web page** is the second card in the template window. Type a web address and press **Fetch**: the page's article is shown on the right, with menus, ads and comments left out. **Create the page** creates a page that starts with a bookmark card of the original and a "clipped from … on …" line, labelled `web-clip`. Links and pictures point at the original site. The data service fetches the page, and never opens addresses inside the company or on this computer (up to 3 MB and 15 seconds).

![Clipping a web page](assets/guide/page-clip.en.jpg)

### Writing

A page opens **ready to write** and **saves itself** (Ctrl+S saves at once). **Preview** shows it as readers see it. The format bar has headings, bold, lists, tables, a table of contents, child pages, **Insert issues**, **Mention**, images and files.

- **Insert issues**: one issue (`PAY-12`) becomes a chip with its status; an issue list (a project and a ready-made list such as "Issues not done", or a saved filter) becomes a table. Both are live.
- **Mentions**: type `@` and choose a person to notify them.
- **Earlier versions**: **Compare** in the page details shows removed lines in red and added lines in green.

A page you read through a project's link (when you are not one of its workspace's people) opens read-only, with "You read this page through a project's link" at the top.

### Blocks and the / menu

Type `/` on an empty line or before a word to open **Insert a block**. What you type next narrows the list (`/to`, `/toggle`); pick with the arrow keys and Enter, close with Esc. The commands are the same as the format bar's buttons.

![The / menu and a page cover](assets/guide/page-slash.en.jpg)

| Block | What it does |
|---|---|
| To-do | Click its box to mark it done; that is saved even from the reading view |
| Toggle | A block that folds and unfolds when its title is clicked |
| Callout (panel) | An info, note, tip, warning or error box; press its button again to change the kind |
| Two columns · Three columns | Columns side by side, each holding any blocks |
| Synced block | Written once, shown the same on several pages; changing the original changes them all |
| Linked database or synced block | Puts another database's views, or another page's synced block, into this page |
| Toggle heading 1·2·3 | A heading that is also a toggle: click it to fold what is under it |
| Code block | Pick a language and keywords, strings, numbers and comments get their colours. Reading, it has a copy button |
| Equation block · Inline equation | Written in TeX (`\frac{a}{b}`, `\sqrt{x}`, `\sum_{i=1}^n`, matrices, `\begin{cases}`), drawn as an equation, with a preview while you write |
| Diagram | Draws a flowchart (`flowchart LR`), a sequence (`sequence`) or a pie (`pie`) written as text. A mistake names its line |
| Bookmark (link card) | Type a web address: the site's title, description and picture show as a card |
| Button | The first line is its name; below is what a press puts right under it. `{{today}}` `{{now}}` `{{me}}` become the day, time and person who pressed it |
| Link to a page | Links another page as a chip; the linked page lists it under **Pages that point here** |
| AI assistant | Say what to write and it drafts it (see **AI assistant** below) |
| Table of contents · Child pages · Issues · Include a page · Mention · Image · File | The same as the format bar's buttons of that name |

- **Moving blocks**: while writing, a six-dot grip shows to the left of the block under the pointer. Drag it; a blue line shows where the block will land.
- **Synced blocks**: the format bar's synced block button turns the selected text into one; on another page choose it with **Insert a database or a synced block**. There the original's current text shows (people who cannot see the original get a note).

![Equations, code, a diagram, a bookmark, a toggle heading and a button](assets/guide/page-rich.en.jpg)

### AI assistant

Once an administrator picks a model in **Settings → AI assistant** (see **Settings** below), pages get an **AI** button at the top and the `/` menu gets **AI assistant**. Select text and press **AI** to work on the selection; with nothing selected it works on the whole page.

![The AI assistant](assets/guide/page-assist.en.jpg)

- **With the text**: summarize, improve writing, fix spelling & grammar, make shorter, make longer, simplify, more professional, more friendly, translate (pick the language), find action items, explain, continue writing.
- **Ask a question**: asks about this page. With **Other readable pages too**, a few pages that match the question go along (only pages you may read).
- **Write a draft**: say what to write, such as "an announcement for next week's launch".
- **Using the answer**: **Replace the selection** (**Replace the page** when it was the whole page), **Insert below**, **As a new page**, **Copy**. Undo (Ctrl+Z) works. The assistant can be wrong: check before you use it.

### Icon and cover

Above the title, **Add icon** picks an emoji (or letters you type) and **Add cover** picks one of 12 colour bands or a picture uploaded to this page. The icon also shows in the page tree on the left and on child page cards. Hover over a cover for **Change cover** and **Remove cover**. A choice is saved at once; only people who may edit the page can change it.

### Lock, pages that point here, publish to the web

These are under **Lock & publish** in the page details on the right.

- **Lock**: a locked page cannot be changed even by editors (a database takes no new records either), and a banner shows at the top. Anyone who may edit unlocks it with the banner's **Unlock**. The data service also refuses changes to a locked page.

![A locked page](assets/guide/page-lock.en.jpg)

- **Pages that point here**: under the page, the pages that link to it, include it (Include a page, synced blocks) or show this database are listed, newest first. Pages you cannot read are left out.

![Pages that point here](assets/guide/page-backlinks.en.jpg)

- **Publish to the web**: opens the page as a web page anyone can read without signing in. Its **Address name** comes from the title and can be changed. With **Sub-pages too**, it becomes a small site with a page list (restricted sub-pages stay out). Unless **Let search engines list it** is on, search engines are kept away. A published page has no scripts; links to pages that are not published keep only their names, and buttons and issue lists are left out. Databases show as tables. Drafts and restricted pages cannot be published. From another computer, use the data service computer's address instead of 127.0.0.1.

![Publishing to the web](assets/guide/page-publish.en.jpg)

### Databases

**Database** on a workspace's home page makes a page of records (rows) with typed properties (columns). It starts with Name, Status, Tags and Date properties and Table, Board and Calendar views.

![A database's table view](assets/guide/database.en.jpg)

- **Property types**: title, text, number, select, multi-select, status, date, person, checkbox, URL, email, phone, relation, rollup, formula, created time, created by, last edited time and last edited by.
- **Views**: table, board (grouped by a select, status or person; drag cards between groups), calendar, gallery, list and timeline. Each view keeps its own **filters**, **sorts**, shown **properties**, grouping and date property.
- **Opening a record**: click a record's title or open button for a window with all its properties and a body of its own.
- **Relations and rollups**: a relation links records of another database (a two-way relation also shows on the other side). A rollup sums up the linked records' property: count, sum, average, minimum, maximum and more.
- **Formulas**: compute a value from other properties, such as `prop("Price") * prop("Quantity")`, with functions like `if`, `concat`, `round`, `dateAdd`, `dateBetween` and `formatDate`. Renaming a property renames it in formulas too.
- **Chart view**: **+ View → Chart** counts records as columns, bars, a line, a pie or a donut. In View settings pick what to group by (a select, status, person, or a date by month) and the value (count, or the sum, average, minimum or maximum of a number property).
- **Form view**: a form asking for the properties shown under **Properties** (not relations or computed ones); sending it adds a record. Opened in View settings, anyone who can read the page can send it; closed, only editors can.
- **Templates**: open a record and choose **Save as template**: its values, icon and body become a template. The **Templates** tool renames them, makes one the default and deletes them. **New** uses the default template; the drop-down beside it picks another or a blank record.
- **Sub-items and dependencies**: turned on in View settings, they add **Parent item / Sub-items** properties (sub-items are indented and fold under their parent in the table) and **Blocked by / Blocking** properties. A record that starts before what it waits on ends is marked in red.
- **CSV**: the download button in the tool row exports the current view's records and shown properties as CSV. The upload button makes a record for each row of a CSV (columns go into properties of the same name; new columns become text properties).
- **In other pages**: choose a database with **Insert a database or a synced block** while writing; the page then shows its views, changeable there by people who may edit the database. Filters and sorts changed there stay with that page; the database keeps its own.

![A chart view](assets/guide/database-chart.en.jpg)

#### Automations

In the tool row, **Automations** (the bolt) → **New automation**. An automation has **When**, **If** and **Do**.

- **When**: **A record is added**, or **A property is edited** (a property becoming a value, such as Status → Done).
- **If**: the same conditions as a view's filters; records that do not match are left alone.
- **Do** (one or more): **Edit a property of this record**, **Add a record to a database** (linked through a relation), **Edit linked records**, **Send a notification** (inbox notices to chosen people, a person property, the creator), **Send a webhook** (the record posted as JSON, public addresses only).
- Values take `@today`, `@me` (the person who changed it) and `@clear`; text takes `{title}` (this record's title).
- Automations run only on changes by people who may edit the database (not on an open form sent by a reader), and what an automation does starts no other automation. Each card shows how often it ran and its **last runs** (up to 10), and can be turned off.

![Database automations](assets/guide/database-automation.en.jpg)

![A database inside a page](assets/guide/page-embed.en.jpg)

### Comments, files and writing together

- Write under **Comments** and press Ctrl+Enter; reply to any comment.
- Select text in the page to comment on that part; it is highlighted until the discussion is **resolved**.
- Drop files on **Files** under the page (up to 700 KB each).
- When several people open the same page they **write together**; others' text arrives within about a second.

## Issues

### Creating

Press **+** on the toolbar or Ctrl+N. Fill in the type, summary, description, priority, assignee, epic, sprint and points. In projects with requirements and testing, choosing a **Format** fills the description in that format.

![New issue](assets/guide/issue-new.en.jpg)

### The issue screen

Change the summary in place and write the description in Markdown. The tabs are **Description & comments, Work log, History and Links**. The right panel holds the status, assignee, epic, sprint, points, start, due date, labels, attachments and **Documents** (linked documents). **Save** and **Close** are at the end of the tab row; Close or Esc returns to where the issue was opened.

![The issue screen](assets/guide/issue.en.jpg)

An issue waiting for unfinished issues shows **Must finish first** in red at the top.

### Comments and links

Comments are not a tab of their own: they follow **right under the description**. Read the issue and then its comments below it; write a new comment in the box at the end and press Ctrl+Enter (or **Add the comment**). `@Name` notifies that person.

- **Reply** on a comment opens a box right under it. Replies sit indented under the comment they answer, and a reply can be answered again. The writer of the answered comment is notified.
- Deleting a comment (the bin) deletes its replies too. You may delete your own comments, or any with the right to delete.

![Comments and replies under the description](assets/guide/issue-comments.en.jpg)

On **Links**, link to other issues as **blocks**, **relates to**, **duplicates** or **clones**. Links that would make issues wait for each other are refused.

![The Links tab](assets/guide/issue-links.en.jpg)

### The issue list

**Issues** is a list. Click a column title to sort; **Group by** splits the list by status, assignee and more.

Select several issues and a bulk-change bar appears above the list. Besides status, assignee, priority, sprint, fix version and component it changes the **type**, the **resolution** (including back to **Unresolved**) and the **due date** (pick a date or **Clear due date**) of all of them at once, and turns **watching** on or off. Sub-tasks keep their type, and issues you may not change stay as they were.

Pick conditions in the **filter bar** above the list and the list narrows at once. There is no syntax to learn.

- The choices come from **the issues entered** in the project: only labels, people, statuses, components, versions and sprints in use appear, and the number in brackets is how many issues have that value.
- Always in the bar: type, progress (not done/done), status, priority, assignee (with **Me** and **None**), label, and **Find by words** (key, summary, description, comments).
- **More** adds reporter, component, fix/affects version, sprint (with the active sprint), epic, parent, assignee's team, linked issue, due (overdue, today, within 7 days…), created and updated (today, last 7/30/90 days), flagged, votes, watching, security level, time limit (SLA) and the requirement and test conditions. Conditions the data does not have are not shown.
- Different conditions must all hold; **Clear** removes them all.
- **Save as filter** names the current conditions. Choosing it under **Saved filter** at the front applies it again; after changing the conditions, **Update filter** stores the new ones in it.

![The filter bar](assets/guide/issue-filter.en.jpg)

![The issue list](assets/guide/issues.en.jpg)

**Delete**, **Ctrl+D** (clone) and **Ctrl+Shift+T** (sub-task) act only on the chosen issue that is on the screen. Without the right to delete you are told so before being asked.

## Boards and backlog

### Boards

A Scrum board shows the active sprint's issues; a Kanban board shows all issues. Drag a card to another column to change its status. Click a card once to show it in the right and bottom panels; **double-click** to open it.

![The Scrum board](assets/guide/board.en.jpg)

Pick **Card colours** for a colour stripe on the left of each card, by **priority**, **type**, **assignee** or **epic**; a card without that value has no stripe. Each board keeps its own choice, set by a project administrator.

![Cards coloured by priority](assets/guide/board-colors.en.jpg)

### Backlog and sprints

Drag issues from the backlog into a sprint and **start** a planned sprint. **New sprint** (Ctrl+Shift+P) asks for the name and dates.

![The backlog](assets/guide/backlog.en.jpg)

![New sprint](assets/guide/sprint-new.en.jpg)

**Complete sprint** on the board or the backlog sends unfinished issues to the backlog or the next sprint.

## Roadmap and timeline

The **roadmap** shows, per epic, how much of its work is done.

![The roadmap](assets/guide/roadmap.en.jpg)

The **timeline** puts issues on a time axis as bars from **start** to **due date**; without dates a bar is estimated and drawn dashed.

![The timeline](assets/guide/timeline.en.jpg)

- **Drag a bar** to move its dates; **drag an end** to change its length.
- Drag the dot on a bar's right **onto another bar** to add a "blocks" link. When the earlier issue ends too late, the arrow turns red.
- At the top choose **day / week / month**, **Today** and **Undated issues too**.

## Schedule

Turn on **Schedule** in the project's management methods to get the **Schedule** screen: a task table on the left and a Gantt chart on the right. Schedule tasks are separate from issues, and a project may use the schedule only (example **Construction site**).

![The schedule](assets/guide/schedule.en.jpg)

- Add rows as **Task / Sub-task / Milestone** and indent or outdent with ⇥ ⇤.
- **Duration** counts working days; weekends and the work calendar's holidays are skipped.
- **Predecessors** take row numbers: `3`, `3FS+2d`, `4SS`, `5FF`, `6SF`. The **critical path** is drawn in red.
- **Save baseline** keeps today's dates to show slips later. Exchange with **MS-Project XML / CSV**.

### Switching to Kanban or Scrum

**Switch to Kanban** · **Switch to Scrum** opens a preview: tasks become issues, top summary tasks epics, milestones releases and predecessors "blocks" links. Scrum asks for the sprint length and count.

![Switching to Scrum](assets/guide/plan-switch.en.jpg)

## Planner

The **Planner** shows schedule tasks, issues, sprints and releases on a calendar. Switch **Day / Week / Month / Year**, move with ‹ **Today** › and choose **This project / My work / All projects**.

![The planner](assets/guide/planner.en.jpg)

## Exporting a screen

**Export** (Ctrl+Shift+E) on the schedule, boards, backlog, planner, issues and the traceability matrix writes the screen as HTML, Markdown, PDF, Word, Excel or a picture (PNG · JPG · GIF · WEBP · AVIF · SVG).

![Exporting a screen](assets/guide/export.en.jpg)

## Requirements and testing

Turning on **Requirements** and **Test management** adds the Requirements, Traceability, Test cases and Test runs screens.

**Requirements** lists them in specification order and counts coverage, pass rate and requirements that need re-verification.

![Requirements](assets/guide/requirements.en.jpg)

**Traceability** shows requirement → implementing issues → test cases (results) → open defects, one row each.

![The traceability matrix](assets/guide/trace.en.jpg)

Add steps to a **test case**; in a **test run**, mark each test pass / fail / blocked. A failure offers **Register a defect** with the steps filled in.

![Test cases](assets/guide/tests.en.jpg)

![A test run](assets/guide/testrun.en.jpg)

Requirements travel as CSV and ReqIF; test cases and the matrix as CSV and Markdown. Sample files are in the program's `samples/` folder.

## Search everything

The toolbar's **magnifier** (Ctrl+Shift+F) finds projects, issues, workspaces, pages, documents, comments, files (projects' attachments too), people and teams at once. What you may not see is left out.

![Search everything](assets/guide/search.en.jpg)

**Cross-project plan** (left panel → Company) lists every project's versions that have a date and epics that have a due date, one row each in date order. Click a row: an epic opens its issue, a version opens its project's **Releases** screen (switching to that project if needed).

Words typed in the toolbar's search box with Enter open the same search. Searching with nothing typed lists everything you may see. The search box on each screen (Cross-project plan, Documents, the issue list and others) also shows everything when empty, and filters as you type, Hangul included, without breaking the letters.

## Notifications and Chatting

The bell on the toolbar counts unread notifications. **Notifications** lists the project's notices and the company's (mentions, changes to company and team pages); **Notification settings** below choose what each project, each page and document the project links, and each issue sends.

![Notifications](assets/guide/notifications.en.jpg)

The toolbar's **Chatting** button opens MyWorkspace Chatting: **Contacts** on the left lists the registered users by team; talk with one or more of them and send files. Work notices also pile up in your own **Notifications** room there. Pictures show small in the conversation; the **Download** button beside a file or picture (or its name) saves it on its own.

- **Saving a conversation**: the page button at the top of a conversation saves it as a **text file (.txt)**, a line for each day and the time and sender on each message. The download button beside it is **Save all**: the text and the conversation's files and pictures in one **compressed file (.zip)** (files in a `files/` folder, repeated names told apart as `name (2)`).
- **Leaving a room**: the leave button at the right end of a conversation's top bar asks once, then you leave. The room goes from your list but **stays for the others**, with a line "Name left the room." in the conversation. When the other person leaves a personal talk, it says "Everyone else has left" and nothing more can be sent (talking to that person again opens a new room). **When the last person leaves**, the room is deleted with its messages and files. The Notifications room cannot be left.
- **Settings**: the gear in the Chatting window's title bar (left of Minimize) opens the fixed-size **Chat settings** window. Changes apply at once.

| Setting | What it does |
| --- | --- |
| Language | Same as the program, 한국어, English |
| Send with | Enter (Shift+Enter: new line) or Ctrl+Enter (Enter: new line). An Enter that finishes a Hangul letter never sends |
| Display | Text size (small, normal, large, extra large), show the time beside each message, show pictures small in the conversation |
| Saving conversations | Put files and pictures in "Save all" too |

![Chat settings](assets/guide/talk-settings.en.jpg)

## Reviewing the work

**Dashboard**: add or remove gadgets (my issues, activity, sprint, distribution, created vs resolved, filter results). Under **Filter results** in **Add a gadget**, pick a saved filter for a gadget that shows up to eight of its issues; **See all N issues** at its foot applies the filter to the issue list. The first choice switches between the **Project dashboard** and **My dashboard**: everyone in the project shares the first; the second is yours alone in each project, so its gadgets may use your private filters. Move a gadget card with its three lines (≡) and resize it with the triangle of dots in its corner.

![The dashboard](assets/guide/dashboard.en.jpg)

**Reports**: burndown, velocity, cumulative flow, created vs resolved, distribution, time, sprint, control chart and epic burndown.

![Reports](assets/guide/reports.en.jpg)

**Filters** keep the conditions picked in the issue list by name; each filter shows its conditions in words. **Health** points out sub-tasks without parents, done without resolution, overdue and blocked issues.

![Filters](assets/guide/filters.en.jpg)

## The File menu

| Item | What it does |
| --- | --- |
| New project | Makes a project |
| Open | A `.mwf` workspace file replaces the whole workspace (administrator only); a one-project file adds that project |
| Save, Save as | Keep the workspace in a file |
| Export this screen, Export Markdown / CSV, Export this project | The screen, the issue list or one project as a file |
| Print | Opens the print window (Ctrl+P) |
| Change password, Sign out | Your account |

![The File menu](assets/guide/files.en.jpg)

Replacing the whole workspace (opening a workspace file, an example, an empty workspace, starting the tutorial) replaces every project and document of the company, so **only the administrator** does it. Anyone else is told "Only the administrator may …"; the tutorial opens the tutorial document instead.

## Settings and administration

### Settings

**Settings** (the gear in the menu bar, Ctrl+,) opens in a fixed-size window of its own. Tabs run down the left; a tab shows only its own settings on the right. Each tab is laid out to fit the window, so there is no scroll bar and nothing is cut off. The tab you saw last opens again next time.

| Tab | What is there |
| --- | --- |
| Start page | What the start page shows, and its background (kind, speed, random, change automatically) |
| Appearance | Text size, custom theme colors |
| This computer | Start MyWorkspace and Chatting with the system, sign in automatically |
| Sign-in lock · Database · Encryption at rest · Schema · Mail · AI assistant | The company's settings, for the administrator only (shield mark) |

![Settings](assets/guide/settings.en.jpg)

- **Sign-in lock**: how long an account waits after 5 failures (10 minutes to 30 days), and releasing locked accounts.
- **Database**: SQLite (default), MySQL, MariaDB, SQL Server, PostgreSQL. **Test connection** tries a setting without leaving the current one. Stored data is encrypted with AES-256-GCM, and server databases are reached over TLS.
- **Mail**: the company's mail server, checked with **Send a test**.
- **AI assistant**: set **Provider** to **Off**, **Claude** or **Ollama (local or in-house)**. Claude uses `claude-opus-5-5` by default; when that model is busy, the service answers with another model instead. Type an **API key**, or leave it empty to use the `ANTHROPIC_API_KEY` environment variable or the `ant auth login` sign-in of the data service's computer. The key stays on the server and is never sent to other people's screens. With Ollama the text never leaves the company; pull the model first, such as `ollama pull llama3.2`. **Try it** checks the setting.

### Users and the audit log

The administrator makes people under **Administrator → Users**, sets temporary passwords and gives administrator rights with the **Administrator** box. Turning **Active** off stops a sign-in for a while; the **bin** at the end of a row **deletes** the user. A deleted user's ID, contact details, photo and team and project memberships are removed and they can no longer sign in; the issues, comments, documents and pages they wrote stay under their name. You cannot delete yourself or the last administrator.

![Users](assets/guide/users.en.jpg)

The **Audit log** keeps administrator changes and user activity (sign-ins, projects, issues and pages changed by saves), encrypted. **Extensions** turn modules on and off; a module's screens are unreachable from menus and shortcuts while it is off.

![The audit log](assets/guide/audit.en.jpg)

### Project settings

Name, description, lead, management methods, archiving, workflow (statuses and transitions), custom fields and automation rules.

## Shortcuts

In a text box only Ctrl combinations work. **Help → Shortcuts** (?) lists them all.

![Shortcuts](assets/guide/shortcuts.en.jpg)

| Keys | What they do |
| --- | --- |
| Ctrl+Shift+N, Ctrl+N | New project, new issue |
| Ctrl+O, Ctrl+S, Ctrl+Shift+S | Open, save, save as |
| Ctrl+Z, Ctrl+Y | Undo, redo |
| Ctrl+F, Ctrl+Shift+F | Search box, search everything |
| Ctrl+K | Go to an issue |
| Ctrl+1 … Ctrl+9, Ctrl+0 | Project home, board, backlog, roadmap, issues, dashboard, reports, workspaces, documents, work calendar |
| G then H, B, A, I, K, O | Project home, board, backlog, issues, workspaces, documents |
| J, K, Enter | Next issue, previous issue, open the chosen issue |
| Ctrl+D, Delete, Ctrl+Shift+T | Clone, delete, sub-task of the issue on the screen |
| Ctrl+Enter | Add the comment |
| Ctrl+Shift+P | New sprint |
| Ctrl+Shift+1, 2, 3 | Left, right, bottom panel |
| Ctrl+Shift+L, Ctrl+Shift+B | Language, change the theme |
| Ctrl+, | Settings |
| F1, ?, Ctrl+Shift+A | User's guide, shortcuts, about |
| Esc | Close a window; leave an issue for where it was opened |

## Troubleshooting

| What happens | What to do |
| --- | --- |
| The sign-in window keeps opening | Work on projects and documents needs signing in. Press Close to keep only the start page |
| You cannot sign in and a time counts down | The account is locked after 5 failures. Wait, or ask the administrator to release it |
| "This project does not use …" | Turn that method on in the project settings |
| "Only the administrator may …" | Replacing the workspace, users, extensions and the audit log are the administrator's |
| A linked document says "cannot open" | It is private to its author, who must share it with a team or the company |
| "Someone saved first" | The latest data was reloaded; make your last change again |
| A file is refused | Each file may be up to 700 KB |
| The data service cannot be reached | Restart the installed program; on the web, check the address with your administrator |
