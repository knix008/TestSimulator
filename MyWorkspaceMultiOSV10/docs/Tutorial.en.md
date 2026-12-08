# MyWorkspace Tutorial

This is a hands-on course: you learn MyWorkspace by using it on the **Online shop** example. Each chapter has a **goal**, the **steps** to follow and a **check** that tells you it worked. The whole course takes about an hour; you may also pick single chapters.

- Chapters 1–3: getting to know the window
- Chapters 4–9: working with projects and issues (issues, comments, queries, sprints, the board, reports)
- Chapters 10–11: roadmap, timeline and schedule
- Chapters 12–14: documents and pages — keep documents on their own and link them from projects
- Chapters 15–17: search, notifications, exports, requirements and testing

> Opening an example replaces the current workspace. With real data in the database, practise on a separate database. Only the **administrator account** may replace the workspace, so do this course as the administrator.

## 1. The start page and signing in

**Goal**: open the program and sign in as the administrator.

1. MyWorkspace opens on the start page. The top card shows the program's name and two lines on what it does; on the same row, to the right, are **Sign in**, **Help** and **Start the tutorial**.

![The start page](../assets/guide/start.en.jpg)

2. Press **Sign in** and enter the administrator account (`admin` the first time) and its password. At the first sign-in a window asks for a new password of 6 characters or more. When the sign-in succeeds, the window turns over like a card and what is on its back (the new-password or welcome window, or a short greeting) comes to the front.
3. **Close** (×) closes the sign-in window at any time. The guides, background, language and theme work without signing in.
4. Drag the three lines (≡) left of a card's title to move the card, and the triangle of dots in its lower-right corner to resize it. **Auto arrange** in the top bar tidies them again.

**Check**: your name and **Sign out** stand where **Sign in** was.

## 2. Open the example and learn the window

**Goal**: open the shop example and know each part of the window.

1. Scroll down to the **Examples** card and press **Software → Online shop**.

![The Examples card](../assets/guide/examples.en.jpg)

2. Press **Continue** when asked; the shop workspace opens on its board.

![The work window](../assets/guide/shell.en.jpg)

3. Look at the window from top to bottom.

| Part | What is there |
| --- | --- |
| Menu bar | File, Edit, View, Issue, Plan, Chatting, Help, Administrator. On the right: three panel buttons (left · bottom · right), language, theme, settings and about |
| Toolbar | Project picker, search box, new issue (+), notifications, Chatting |
| Left panel | Company, Workspaces, My work, This project. Items sit one step in from their titles, so the levels are easy to tell apart |
| Bottom panel | Activity, Notifications, Comments, Documents & files |

4. Press the panel buttons in the menu bar to fold and unfold the panels (Ctrl+Shift+1, 2, 3). A folded side panel keeps its name written top to bottom; the folded bottom panel keeps its row of tabs.
5. Change the theme with the palette button, then open the list with ▾ and pick the one you like.

![The theme list](../assets/guide/theme.en.jpg)

**Check**: **My work → My projects** on the left shows `SHOP 온라인 쇼핑몰`, and the menu bar shows the project's name on the right.

## 3. Company, teams and projects

**Goal**: see how teams and projects sit inside the company.

1. Open **Company → Teams** on the left. Each card shows the lead, the members and the projects.

![Teams](../assets/guide/teams.en.jpg)

2. Open **Company → Projects**. Every project of the company is listed; double-click a row to open it.

![The company's projects](../assets/guide/projects.en.jpg)

3. Press **Settings** on the `SHOP` row. The methods turned on under **Management methods** (issue list, Scrum, Kanban, roadmap, releases, schedule …) become the screens of **This project** on the left.

**Check**: turn a method off and on again; its screen disappears from **This project** and comes back. Choosing a screen the project does not use from a menu (View → Backlog, say) tells you "This project does not use …".

## 4. Create an issue

**Goal**: create an issue and fill in what it needs.

1. Press **+** on the toolbar (Ctrl+N).
2. Choose **Bug** as the type, write `Coupon not applied` as the **summary**, choose **High** priority and a colleague as the **assignee**, and press **Create**.

![New issue](../assets/guide/issue-new.en.jpg)

3. The new issue opens. Write how to reproduce the bug in the **description**.

```text
1. Put a product in the cart
2. Enter the coupon code WELCOME
3. The discount shows 0
```

4. In the right panel set the **epic**, **sprint**, **points**, **start** and **due date**. Each value is saved as soon as you choose it.

![The issue screen](../assets/guide/issue.en.jpg)

5. Press **Save** at the end of the tab row, then **Close** (or Esc) to go back to where you opened the issue.

**Check**: the **Issues** list shows `Coupon not applied` with a new key (such as `SHOP-35`).

## 5. Comments, mentions and links

**Goal**: talk about an issue with colleagues and link issues together.

1. Open the issue again. The **comments** follow right under its description.
2. In the comment box at the end type `@` to get the list of people. Choose a colleague, write `@Name I can reproduce it, please have a look` and press Ctrl+Enter. That person gets a notification.
3. Press **Reply** on your comment: a box opens under it. Write `Found the cause` and press **Add the reply**; it is added indented under the comment. A reply can be answered again.

![Comments and replies under the description](../assets/guide/issue-comments.en.jpg)

4. On the **Links** tab choose **blocks** and enter another issue's key (such as `SHOP-9`).

![The Links tab](../assets/guide/issue-links.en.jpg)

5. Open `SHOP-9`: **Must finish first** shows in red at the top, and its card on the board gets a lock.

**Check**: the **Activity** tab of the bottom panel shows "commented on".

## 6. The issue list and filters

**Goal**: see just the issues you want and keep conditions you use often as a filter.

1. Open **This project → Issues**. Click a column title to sort.

![The issue list](../assets/guide/issues.en.jpg)

2. In the filter bar above the list pick **Type: Bug** and **Progress: Not done**. Only unfinished bugs stay. The choices come from the issues entered; the number in brackets is how many have it.

![A filter for open bugs](../assets/guide/filter-bugs.en.jpg)

3. Also pick **Priority: High** to see just the urgent bugs. **Assignee: Me** gives the issues assigned to you. Due dates, sprints, components and more are under **More**, and **Clear** removes every condition.
4. Choose **Status** under **Group by** to split the list by status.
5. **Save as filter** names the current conditions (such as `Urgent bugs`); they are gathered in **Filters** on the left.

![Filters](../assets/guide/filters.en.jpg)

**Check**: choosing it under **Saved filter** at the front of the bar, or clicking it on **Filters**, applies the same conditions again.

**Subscribe**: the **bell** on a filter's row subscribes to it. Every hour, day, week or month at the time you choose, the matching issues arrive as a **notification** (and as a mail when mail is set up); clicking it opens the filter's issue list. Sending to one of your teams gives each member only the issues they may see. A subscription runs while the subscriber's program is open; a time missed while it was closed is sent once when it opens next.

## 7. Plan a sprint in the backlog

**Goal**: choose the work for the next sprint.

1. Open **This project → Backlog**. Sprints are at the top, the backlog below.

![The backlog](../assets/guide/backlog.en.jpg)

2. Press **Sprint** (Ctrl+Shift+P) to make a sprint. Give the name, goal, start and end, and press **Create**.

![New sprint](../assets/guide/sprint-new.en.jpg)

3. Drag backlog rows into the new sprint, including `Coupon not applied` from chapter 4.
4. When the running sprint is over, press **Start** on the new one.

**Check**: the sprint's header shows the number of issues and the sum of points.

## 8. Work on the board

**Goal**: manage the flow of work by moving cards.

1. Open **This project → Board**.
2. Drag a card from **To Do** to **In Progress**. Its status changes and the move is in the activity.
3. Click a card once: the right panel shows its summary and next-status buttons, and the bottom panel's **Comments** tab its comments.

![The board and the comments in the bottom panel](../assets/guide/bottom.en.jpg)

4. **Double-click** a card to open the issue; Close (Esc) brings you back to the board.
5. Use the **swimlane** drop-down at the top to split the board by assignee.

![The Scrum board](../assets/guide/board.en.jpg)

**Check**: a column over its limit gets a red border.

## 9. Finish the sprint and look back

**Goal**: close the sprint and see how it went.

1. Press **Complete sprint** above the board and choose whether unfinished issues go to the **backlog** or the next sprint.
2. Open **Reports** on the left and look at the **burndown** and **velocity**: how the remaining points went down day by day, and the points finished per sprint.

![Reports](../assets/guide/reports.en.jpg)

3. Add gadgets (my issues, distribution …) to the **Dashboard** to make your own first screen.

![The dashboard](../assets/guide/dashboard.en.jpg)

**Check**: the **Sprint** report lists the sprint you just closed.

## 10. Roadmap and timeline

**Goal**: see the big picture, the dates and the dependencies.

1. Open **Roadmap** on the left. Each epic shows how much of it is done.

![The roadmap](../assets/guide/roadmap.en.jpg)

2. Open **Timeline**. Issues sit as bars under their epics.

![The timeline](../assets/guide/timeline.en.jpg)

3. Drag a bar to move its dates; drag its right end to make it longer.
4. Drag the dot on a bar's right onto another bar to add a "blocks" link; an arrow appears.
5. Make the earlier issue end after the later one starts: the arrow turns red and a warning shows at the top.

**Check**: the issue's **Links** tab holds the link you made on the timeline.

## 11. Schedule and planner

**Goal**: plan with tasks and durations, like Microsoft Project, and see the plan on a calendar.

1. Open the shop project's **Schedule** (the method must be on). To see a schedule-only project, open the example **Construction site**.

![The schedule](../assets/guide/schedule.en.jpg)

2. Add rows with **Task**, giving each a name and a **duration** (working days). Indent a row with **Sub-task** to make the row above a summary task.
3. Write a row number in **Predecessors** (such as `3` or `3FS+2d`): dates follow on their own and the critical path turns red.
4. When the plan is ready press **Switch to Scrum**, choose the sprint length and count in the preview, and switch: the tasks become issues in sprints.

![Switching to Scrum](../assets/guide/plan-switch.en.jpg)

5. In **Planner** on the left, switch between **Month** and **Week** to see your work. **My work** shows only what is assigned to you in every project.

![The planner](../assets/guide/planner.en.jpg)

**Check**: after switching, the backlog has the new sprints.

## 12. The document store

**Goal**: write documents from templates and share them with a team. Documents are kept apart from projects.

1. Open **Company → Documents** on the left. The tabs are the places documents are kept: **All**, **Mine**, **Company** and a tab for each team you are in. The example's kick-off notes and specification are kept in **Company**.

![The document store](../assets/guide/documents.en.jpg)

2. Press a team's tab (such as **개발**, the example's development team) and then **New document**. Choose **Meeting notes** in the template window to preview it on the right, and press **Create**.

![New document — choose a template](../assets/guide/doc-template.en.jpg)

3. The document opens in a new tab. Rename it `Payment improvements meeting` and fill in the text. **Side by side** shows the preview on the right as you type.

![Writing a document](../assets/guide/doc-open.en.jpg)

4. Its sharing is **Team** (you made it in a team's tab). **Company** would let everyone see it.
5. **Upload a file** keeps a file of yours (a spreadsheet, say) as a document of its own.

**Check**: the **All** tab lists the new document, and its **Shared** column reads `Team · 개발`. The list stays the same when you open another project.

## 13. Link documents to the project and attach files

**Goal**: let projects and issues lead straight to the documents they need.

1. Open **This project → Documents & files**. The example's notes, specification and page are linked, and a checklist file is attached.

![A project's Documents & files](../assets/guide/project-docs.en.jpg)

2. Press **Link a document** and, on the **Documents** tab, click `Payment improvements meeting` from chapter 12. The **Pages** and **Workspaces** tabs link pages or whole workspaces.

![The Link a document window](../assets/guide/doc-link.en.jpg)

3. Press **Attach files** to attach a contract or a drawing to the project — or drop files on the **Attached files** box.
4. Open issue `SHOP-9` and link the specification with **Link a document** in the **Documents** box of the right panel.
5. Back in the document store, open `Payment improvements meeting`: **Linked from** at the top shows `SHOP`; click it to go to the project's Documents & files.

**Check**: linking a team document lets the project's people read it even when they are not in the team. A document shared with **Only me** stays "cannot open" for others even when linked. Removing a link (×) leaves the original document as it is.

## 14. Workspaces and pages

**Goal**: make wiki pages the team writes together.

1. Under **Workspaces** on the left press **New workspace**, type `Shop docs` and press Enter. In **Workspace properties** on the right set the description and **who sees it** (the company or a team).
2. Press **+** on that workspace's row to open the template window, and double-click **Meetings → Meeting notes**.

![Page templates](../assets/guide/page-template.en.jpg)

3. The page opens ready to write. Fill in the date and attendees; it saves itself.

![Workspaces and pages](../assets/guide/knowledge.en.jpg)

4. In the format bar choose **Insert issues → Issue list**, the project `SHOP` and **Issues not done**, then insert. **Preview** shows the unfinished issues as a table.
5. Select a sentence to **comment** on it, and call a colleague with `@Name`.
6. Link the `Shop docs` workspace from the project's **Documents & files → Link a document → Workspaces** so the project's people find it at once.

**Check**: **Compare** in **Earlier versions** in the page details shows what changed in red and green lines.

## 15. Find things and get notified

**Goal**: find anything wherever it is, and never miss being called.

1. Press the **magnifier** on the toolbar (Ctrl+Shift+F) and search for `결제` (payment). Projects, issues, pages, documents and files come back by kind.

![Search everything](../assets/guide/search.en.jpg)

2. Click a result to go there.
3. When a colleague calls you with `@Name`, the bell on the toolbar gets a number. Click the notice under **Notifications** to open the issue or page. **Notification settings** below choose what each project, page and document sends.

![Notifications](../assets/guide/notifications.en.jpg)

4. Open MyWorkspace Chatting with **Chatting** on the toolbar to talk with colleagues.

**Check**: the bottom panel's **Notifications** tab shows the same notices.

On an issue's **Links** tab, **Web links** attach web addresses (a design, a log, a ticket in another system) with a name; clicking one asks before opening the browser. The pencil on the **Work log** tab changes a log's time, day and note, and time spent and the remaining estimate move by the difference. **☺+** under a comment leaves a reaction (👍 ❤️ 🎉 😄 👀 🙏); choosing it again takes it back — page comments work the same way. Under **Components**, **Labels** lists the project's labels with their issue counts: renaming one changes it on every issue (a name already in use merges the two), and the trash button removes it everywhere. With several issues chosen in the issue list, the bar below also adds a fix version or a component and removes a label from all of them. **Columns** at the top right of the issue list picks the columns to show (reporter, epic, labels, due, created, votes, time spent and more); the choice stays. A workspace that is no longer needed is put away with **Archive the workspace** on its panel: nothing is deleted, it moves to **Archived workspaces** below the list, leaves search, and its pages can only be read until **Restore the workspace**.

**Reports → Timesheet** shows the hours each person logged per day over the last 14 days and the issues behind them. **Release notes** on a version card in **Releases** writes up the finished issues grouped by type; edit it, then copy it or make it a page in a workspace. **Copy** on a page asks for the title and whether the pages under it come along; copies start as drafts.

**Reports → Time in status** shows the average days issues stay in each status and each issue's days — the place to find where work stalls. **Clone** opens a dialog to change the summary and choose whether the sub-tasks and links come along. Changing **State and place → Workspace** on a page's panel moves the page and the pages under it to another workspace. Choosing several issues in the issue list lets the bar below flag, archive or delete them together.

When finished work piles up, **Project settings → Archive finished issues…** puts away finished issues nobody touched for a while, with their sub-tasks (one issue: **Issue actions → Archive**). Archived issues leave boards, lists, reports and search, and come back from **Archived issues** on the left. An issue assigned to you that is due tomorrow or today, or overdue, sends one **notification**; turn it off at the top of **Notifications → Notification settings**. A saved filter is seen by the rest of the project only when **Share** is on (off: only you); the buttons on its row share it later or replace its conditions with the issue list's current ones.

Flag an issue whose work is held up with **Issue actions → Flag as held up** (or the right-click menu); its card and row turn red, and **More → Flagged: Yes** in the issue list gathers them. On **Components**, give a component a lead and turn on **Give new unassigned issues to the lead**; **Project settings → Default assignee → The project lead** sends the rest to the project lead. **Watch the workspace** on a workspace's panel brings notices of its new pages, changes and comments; a page's **Viewed by** shows who read it how often, and the workspace shows its **Most viewed** pages.

To keep some issues to certain people, make **security levels** under **Project settings → Security levels** (roles, teams, people, reporter, assignee) and choose one under **Security level** in the issue's **Status and people** box. Sub-tasks follow their parent, and project administrators always see every issue. The issue list's **More → Security level** finds them.

## 16. Export and print

**Goal**: keep screens and data as files or on paper.

1. On the board or the schedule press **Export** (Ctrl+Shift+E), choose a format (HTML, Markdown, PDF, Word, Excel, a picture) and save.

![Exporting a screen](../assets/guide/export.en.jpg)

2. **File → Print** (Ctrl+P) opens the print window: choose the paper, orientation and margins, check the preview, and print or save a PDF.
3. Export a document with the HTML, Word, PDF and Markdown buttons in its header.

![The File menu](../assets/guide/files.en.jpg)

**Check**: an exported Excel file has one sheet per table with the header row frozen.

## 17. Requirements and testing (optional)

**Goal**: follow requirements all the way to test results.

1. Turn on **Requirements** and **Test management** in the project's management methods (the shop example has them on).
2. Open **Requirements**: requirements in specification order, with their coverage.

![Requirements](../assets/guide/requirements.en.jpg)

3. On **Traceability**, see each requirement's implementing issues, test cases with results and open defects.

![The traceability matrix](../assets/guide/trace.en.jpg)

4. Open a **test run** and mark each test **Pass** or **Fail**. A failure offers **Register a defect**.

![A test run](../assets/guide/testrun.en.jpg)

**Check**: the defect you registered shows in the matrix's **Open defects** column.

## 18. Next steps

- Make real **teams** and **projects** and give people access (View, Edit, Lead).
- Fit the management methods, workflow and automation rules to your company in the project settings.
- Keep documents the company shares in the **Company** or a team's tab of **Documents**, and link them from projects on **Documents & files**.
- The **User's guide** has the details.
- **Start the tutorial** on the start page shows the same path as hints in the corner of the window (the administrator starts it).

### Common mistakes

| When this happens | Do this |
| --- | --- |
| The board does not open from the menu | The project does not use a board (Kanban or Scrum). Turn it on in the project's management methods |
| A colleague cannot open a document you linked | It is shared with **Only me**. Share it with a team or the company |
| Examples or the tutorial say "Only the administrator" | They replace the whole workspace, which is the administrator's. Anyone may read the tutorial document |
| Delete does nothing | The issue to delete must be on the screen: choose or open it first |
