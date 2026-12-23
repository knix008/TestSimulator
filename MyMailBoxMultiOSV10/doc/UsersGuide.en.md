# MyMailBox User's Guide

MyMailBox is a mail program for Windows, macOS, Linux and the web browser. Mail accounts, calendars, contacts, tasks and notes live in one window. Mail you receive is kept on this computer, so it can be read without the internet.

New here? Start with **Help → Tutorial** (`Shift+F1`). It teaches the basics in ten minutes.

## The start page

![Start page](images/en/start.png)

- **Quick actions**: goes straight to mail, a new message, the calendar, settings and more.
- **Today**: today's events, tasks that are due and unread mail. Click one to open it.
- **Mail servers**: every account with its incoming and outgoing server, its state and unread mail. The buttons in a row open that account's server settings, test the connection, and send and receive. Below the list you can add an account.
- **Moving background** and **screen change**: choose a look and its speed.

Drag a card by its title to move it, and by its bottom right corner to resize it. **Auto arrange** brings back the first layout. **Home** in the menu bar switches between the start page and your work.

## The window

![Mail](images/en/mail.png)

- **Top**: the menus and the icon toolbar. Point at an icon to see its name and shortcut.
- **Search box**: searches the current screen (mail, calendar, people, tasks or notes).
- **Left rail**: switches between mail, calendar, people, tasks and notes, like `Ctrl+1` to `Ctrl+5`. Point at an icon to see its name.
- **Bottom**: counts, unread mail and the connection. Drag the dots at the right to resize the window.

The red button at the top of the left rail (or the left pane button in the title bar, or `Ctrl+B`) folds and unfolds the left pane. Drag the lines between panes to change their width.

### The right and bottom panels

Switch them with the buttons at the right of the title bar (left of minimize), in the **View** menu, or with `Ctrl+Alt+B` (right) and `Ctrl+Alt+D` (bottom). The red button in a panel folds and unfolds it. Folded, the right panel stays as a column of icons and the bottom panel as its row of tabs; click an icon or a tab to open it. When the program window is narrow the right panel stays folded, and opens over the content.

- **Right – Today**: events of today and tomorrow, and tasks due within a week. Click a circle to finish a task; type in the box to add one for today.
- **Right – Person**: the contact behind the chosen message and the mail from them. Shown on the mail screen only.
- **Bottom – Connections**: each account's connection, when it was last checked, and its messages.
- **Bottom – Outbox**: scheduled letters and letters that could not be sent. Send them now or edit them again.
- **Bottom – Activity**: new mail, sent mail, changes and problems. It is cleared when the program ends.

### The right mouse button

The right button opens a menu that fits what is under the pointer: messages, folders, events, contacts, tasks and notes, and also the tasks and the person in the right panel, the accounts and waiting letters in the bottom panel, and the cards of the start page. On an empty place it offers the commands used most on that screen.

## Mail accounts

![Add an account](images/en/addaccount.png)

### Adding an account

1. Open **File → Add an account…**
2. Choose your service. If it is not listed, just type the address: its servers are looked up.
3. Enter your name, address and password and press **Continue**. Both servers are tested before the account is added.

If the servers cannot be found, use **Set up servers** to type the address, port and security of the incoming (IMAP or POP3) and outgoing (SMTP) server.

### What each service needs first

| Service | Needed |
|---|---|
| Gmail | An **app password** made after turning on 2-step verification (or a sign-in with your own client ID) |
| Outlook.com · Microsoft 365 | Signing in instead of a password, with a **client ID** registered at Microsoft |
| Naver | IMAP/SMTP turned **on** in the mail settings (an app password with 2-step verification) |
| Daum · Kakao | IMAP/SMTP turned on, and an app password |
| iCloud | An **app-specific password** from your Apple account |
| Work or school mail | The IMAP and SMTP addresses from your administrator |

The window shows instructions for the chosen service and a button that opens its settings page.

> Servers that offer **only Exchange** (EWS or MAPI) are not supported. IMAP and SMTP must be on.

### Managing accounts

![Accounts](images/en/accounts.png)

Open it from the **Tools** menu or the account icon (@) at the lower left.

- **General**: name, colour, password and reply address
- **Servers**: the incoming and outgoing server
- **Receiving**: how often to check, how much to keep, saving sent mail
- **Signature**: signatures for new mail and replies, and other sender addresses (aliases)

**Test connection** tries both servers as they are set now. When it fails, a window gives the steps for that problem at that service, with buttons to the pages you need. Passwords are stored encrypted, and the key to them is kept apart, in the operating system's credential store.

## Reading mail

Click a message to read it in the reading pane; it is marked as read at once. In a list of unread messages only, it is marked when you go on to another one. **Settings → Reading** sets when messages become read. `Enter` or a double-click opens it in its own window.

- **Conversations** put mail on one subject in one row. The lines above the text switch between its messages.
- **Focused / Other**: turn on **View → Focused and Other** to collect newsletters and notices under Other.
- **Reading pane**: right, below or off (**View** menu).
- **Filter and sort**: the two buttons at the right of the list title.
- **Pictures from the internet** can report that you read a message, so they are blocked at first. The strip above the text shows them once, or always for that sender.
- **Attachments**: click the name to open, the arrow to save. Programs and scripts are never opened directly.

`Ctrl+=`, `Ctrl+-` and `Ctrl+0` change the text size.

## Tidying up

Select several messages with `Ctrl`, `Shift` or `Ctrl+A`. Then use the toolbar, the right-click menu or drag and drop.

| To | Do |
|---|---|
| Delete / delete for good | `Delete` / `Shift+Delete` |
| Archive | `Backspace` |
| Move to a folder | `Ctrl+Shift+V`, or drag to the folder |
| Mark as read / unread | `Ctrl+Q` / `Ctrl+U` |
| Flag (due days in the right-click menu) | `Insert` |
| Give a category colour | The tag in the toolbar |
| Snooze | The message returns to the inbox at the chosen time |
| Pin to the top | The pin in the toolbar |
| Junk | `Ctrl+Alt+J` |

`Ctrl+Z` takes a step back. Mail deleted for good cannot be brought back.

The right-click menu also has **Sweep this sender**, **Ignore this conversation**, **Unsubscribe** and **Clean up conversations** (removes messages that are fully quoted in later ones).

### Folders

Right-click a folder to create, rename, move, empty, favourite or export it. A **search folder** gathers mail that fits its conditions from many folders.

### Rules

![Rules](images/en/rules.png)

**Tools → Rules…** says what happens to which mail. Rules run from top to bottom. The play button also runs them on mail already received.

### Quick steps

A quick step runs several actions (mark, categorise, move, forward…) with one click on the lightning button. Make them in **Tools → Manage quick steps…**

## Searching

![Advanced search](images/en/search.png)

Press `Ctrl+E` and type. Subject, text, sender, recipients and attachment names are searched. Choose where to look above the list: this folder, this account or all mail.

The funnel in the search box opens **Advanced search** with sender, dates and attachments. **Save as a search folder** keeps the search for later.

## Writing mail

![Writing](images/en/compose.png)

- **To**: type a few letters to see contacts and people you wrote to before. The **To** button opens the address book.
- **Formatting**: font, size, colour, lists, tables, pictures, links and emoji
- **Attachments**: use the paper clip or drop files. Pictures can be pasted into the text.
- **Signatures and templates**: insert them from the toolbar. Make them in the **Tools** menu.
- **Sending options** (the gear): read receipt, delivery receipt, importance and sensitivity

While you write, the message is saved in Drafts. If the text mentions an attachment and there is none, you are asked before sending.

### Sending

After `Ctrl+Enter` or **Send**, the message waits a moment (10 seconds at first). Press **Undo send** in that time to go on editing. The arrow beside Send is for **sending later**. A scheduled message goes out only while the program runs. If it was closed at that time, the message goes when you start it again.

### Automatic replies

Set the time and the text in **Tools → Automatic replies…** Each person gets one reply in 7 days, and only while the program runs.

## Calendar

![Week](images/en/calendar.png)

Views: day, work week, week, month and agenda.

- **Change the year and month**: the year and the month are two buttons, in the title at the top and in the small calendar at the left. Each opens a list below it. The years start at 1971; type digits in the open list to find one. Double-click a button to type the number.
- **Lunar dates and solar terms**: the views with your events (month, week, day, agenda) show the Korean lunar date, the 24 solar terms and traditional days beside each day. Turn each on or off under **Also show** at the left, or in **Settings → Calendar**. Lunar dates go up to 2100.
- **First day of the week**: choose it in **Settings → Calendar**.
- **New event**: double-click an empty place, or drag over the time. `Ctrl+Shift+A` works too.
- **Move**: drag an event. Drag its lower edge to change its length.
- **Open**: one click shows a summary, a double-click opens the editor.

![Month](images/en/month.png)

### Events and meetings

![Event](images/en/event.png)

Set repeats, a place, a reminder, categories and notes. Type an e-mail address under **People** and press Enter to invite somebody; that makes it a meeting: when you save, you are asked whether to send invitations. Their answers are filled in from the mail you receive.

Write a **location** and its map is looked up and shown on the right. With several results choose one from the list; **Use** puts its name and address into the location. Drag the map to move it, turn the wheel to zoom, and open a large map with the globe button. The location is sent to OpenStreetMap's search services (Photon, Nominatim). To prevent that, turn off **Settings → Calendar → Find places on the map**.

An invitation shows the time, the place and any clash above the message. **Accept**, **Tentative** or **Decline** adds it to the calendar and sends the answer.

When you change or delete a repeating event, choose **this event**, **this and following** or **all events**.

### Connecting other calendars

Press `+` in the left pane.

- **On this computer**: a calendar kept only here
- **CalDAV**: stays in step with iCloud, Naver, Fastmail, Nextcloud and others
- **Subscribe**: an `.ics` address such as public holidays (read-only)
- **From a file**: imports an `.ics` file

## People

![People](images/en/people.png)

Keep contacts and groups. A card can start a message or a meeting and shows recent mail with that person. `.vcf` and `.csv` files can be imported and exported. `+` in the left pane connects a CardDAV address book.

## Tasks

![Tasks](images/en/tasks.png)

Type "report tomorrow" in the top box and the due date is set too. Click a task for steps, due date, reminder, repeat and notes. **Flagged mail** is listed here as well.

## Notes

![Notes](images/en/notes.png)

Press `+` and write: notes save themselves. The menu changes the colour, pins a note or mails it.

## Printing

![Print window](images/en/print.png)

`Ctrl+P` opens a separate **print window** with what the current screen shows: a message, the list, the calendar, contacts, tasks or notes. **Print** at the top of this guide uses the same window.

- **Printer**: any printer of this computer, or a PDF file
- **Page**: paper, orientation, margins, scale, pages per sheet, two-sided, copies and page range
- **Header and footer**: title, date and page number
- **Preview**: follows every change

A web page cannot choose a printer, so in the web version the browser's own print window follows.

## Importing and exporting

Use **File → Import files…** or drop files on the window.

| File | Holds |
|---|---|
| `.eml`, `.mbox` | Mail |
| `.ics` | Events |
| `.vcf`, `.csv` | Contacts |

**Export this folder…** writes a whole folder into one `.mbox` file.

## Settings

![Settings](images/en/settings.png)

Open with `Ctrl+,`. Changes apply at once, except on the **Mail servers** tab. There are 20 dark and 20 light themes, and you can set the colours yourself.

The **Mail servers** tab lists the servers that are set up. The buttons in a row change them, test the connection, or remove the account. Click an account to set its incoming and outgoing server and how often to check, all on one page. Try them with **Test connection**; **Save the servers** puts them into effect and goes back to the list.

With **Keep running in the tray when closed** on, new mail and reminders still arrive after you close the window. To end the program, use **File → Exit**.

The version and the license are in **Help → About MyMailBox**. **License text and libraries…** shows the full text and the license of each library.

## The web version

`mymailbox-web` is a web server for one person. It opens your browser when it starts.

1. The first time, type the **setup code** shown by the server and choose a password.
2. From then on, sign in with that password.
3. Change it in **Settings → General → Web sign-in password**. If you forget it, start the server with `--set-password`.

At first only this computer can connect. To use it from other devices, start it with `--host 0.0.0.0` behind an **HTTPS proxy**. Never open it to the internet without encryption. After the server restarts you have to sign in again.

## Keyboard shortcuts

| Keys | Do |
|---|---|
| `Ctrl+N` | New item for this screen |
| `Ctrl+Shift+M` / `A` / `C` / `K` / `N` | New message / event / contact / task / note |
| `F9` | Send and receive all |
| `Ctrl+R` / `Ctrl+Shift+R` / `Ctrl+F` | Reply / reply all / forward |
| `Ctrl+E` / `Ctrl+Shift+E` | Search / advanced search |
| `Ctrl+1` to `Ctrl+5` | Mail, calendar, people, tasks, notes |
| `Ctrl+Z` / `Ctrl+Y` | Undo / redo |
| `Ctrl+P` | Print |
| `F1` / `Shift+F1` | User's guide / tutorial |

The full list is in **Help → Keyboard shortcuts…**

## Solving problems

**Signing in failed.**
Check the password, use an app password with 2-step verification, and make sure IMAP is on at the service.

**The server cannot be reached.**
Check the address and port. IMAP usually uses 993 (SSL/TLS), SMTP 465 (SSL/TLS) or 587 (STARTTLS).

**Mail does not go out.**
Open the **Outbox** at the left: it shows why. Fix the cause and press **Send again**.

**The certificate cannot be trusted.**
The address may be wrong, or it is a server of your own. Turn off certificate checks in the account only if you are sure it is yours.

## Not supported

- Exchange-only connections (EWS, MAPI) and managing shared mailboxes
- Reading mail encrypted or signed with S/MIME or PGP
- Category colours are kept on this computer only and are not sent to the server
