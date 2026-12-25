# MySecurityChecker User's Guide

MySecurityChecker looks for security problems in computers, networks, web sites, source code, databases, cloud accounts and container images. For each one it shows how to fix it and which regulations and standards it touches. If you are new here, start with Help › Tutorial (Shift+F1).

![The start page](images/en/start.png)

## Before you start

- **Check only what is yours, or what you have permission to test.** Testing without permission may be against the law. A target on the internet can be checked only after you confirm that you may.
- **An ordinary check only reads.** It changes no settings and no files. Active tests, which send test input, run only when you turn them on.
- **Finding nothing does not prove that you are safe.** It means that nothing was seen where the program can look.
- **It does not replace a certification.** The checklists help you prepare. The 518 Korean critical infrastructure items match the table of Notice 2025-62 in number, name and importance. The other standards were not compared with their originals item by item, so read the originals before you submit anything.

## Projects

The targets, their results, your judgements and notes, and the rules to use all belong to a **project**. Make one for each customer or system, and they never mix. A project is saved as one file ending in `.msec`. A copy of the file is a backup, and it opens on another computer, too.

### Making one

![A new project](images/en/project-new.png)

Choose File › **New project** (Ctrl+N).

1. **General**: enter a name and a description. The file follows the name; **Browse** puts it somewhere else.
2. **Rules**: choose the rules this project uses. At first, all of them are on.
3. **Standards**: choose what the results are judged by. With none chosen, every standard that fits the target is used.

To change this later, open File › **Project settings** (Alt+Enter) or click the project's name at the top of the left pane.

### Saving and opening

| To do | Menu and key |
|---|---|
| Save | File › Save the project (Ctrl+S) |
| Save to another file | File › Save as (Ctrl+Shift+S) |
| Open | File › Open a project (Ctrl+O), or double-click a `.msec` file in the file manager |
| Open again | File › Recent projects, or the project card of the start page |

A dot next to the name means there are changes you have not saved. If the program ends before you save, nothing is lost: it goes on from there the next time. The file itself changes only when you save. **Save the project after a check**, under Settings › Checks, does it after every check.

### Going back

![Earlier versions](images/en/project-versions.png)

- File › **Earlier versions**: each time you save, the file as it was is kept on this computer, up to the latest 20. Choose one to bring that state back. The file changes only when you save.
- File › **Go back to the saved state**: drops every change since the last save. This cannot be undone.

### Giving it to someone else

- Passwords and sign-in headers are not in the project file. The other person has to enter them again.
- The file holds the weaknesses that were found. Like a report, give it only to those who need it.
- If a project made on another computer has automatic checks, or would check again after an update, the program asks before it runs them. Allow it only if you know who made the file and what the addresses are.

## Starting with an example

![The card of examples](images/en/samples.png)

The **examples** card of the start page holds 20 examples. A click opens one as a new project and checks it at once. Help › **Examples** leads there, too. Compare the result with this table to see for yourself that each function works.

| Example | What must be found |
|---|---|
| Practice shop | SQL and script injection, an exposed `.env`, an API open without a sign-in |
| The repaired shop | None of those; only two about encryption (HTTPS) |
| Python order service | SQL injection, command execution, unsafe deserialization, certificate checks turned off |
| JavaScript customer service | Command execution, `eval`, values put into the page as they are, MD5 |
| Java notice board | SQL injection, deserialization, XML external entities, MD5 |
| PHP guest book | Input printed and included as it is, `unserialize`, MD5 |
| C device program | `gets`, `strcpy`, `scanf`, a format string, `system` |
| Secrets left behind | A private key, a password in an address, an API key |
| Personal data in a folder | A resident number, a card number, a list of contacts |
| Containers and Kubernetes | Running as root, a privileged container, the docker socket, a role that may do everything |
| Terraform cloud | Open SSH, public storage, an unencrypted database, `*` rights |
| Build pipeline | Commands slipped in by a title, a dangerous trigger, an action without a fixed version |
| Web server settings | Old TLS, folder listings, running as root, a default administrator password |
| Database settings | Access without a password, encryption off, access from any address |
| Router settings | Telnet, clear passwords, `public` SNMP |
| Old libraries | Known vulnerabilities in Django, log4j-core, lodash and others (when online), one unwanted library |
| Licence policy | Two unwanted licences, one unwanted library |
| File integrity | One changed, one new and one missing file |
| Indicators of compromise | One malicious hash, two malicious addresses |
| Recorded traffic | Clear-text passwords, Telnet, SNMP, old TLS, an ARP conflict, traffic with dangerous places |

The files of the examples are made only in the program's data folder. Every value in them is made up, and the shop opens on this computer only. To look at the files, right-click the target in the left pane and copy its address. The same examples are in the `samples` folder of the sources.

## Learning inside the program

![The tutorial window](images/en/welcome.png)

When the program starts, the **tutorial window** opens over the start page. Without a start page it does not open.

- **Start the tutorial**: checks a practice shop for real and shows each feature in turn.
- **Choose an example**: goes to the examples on the start page.
- **Later**: closes the window.
- **Show at the next start**: switch it off and the window no longer opens. Tools › **Settings** › **Start page** has the same switch.

Help › **Tutorial window** opens it again, and F11 starts the tutorial at once.

![A step of the tutorial](images/en/tour.png)

The tutorial has 31 steps in 9 chapters. Move with the buttons of the card or the → and ← keys, or press play and it moves by itself. The list at the top of the card leads straight to a chapter. If the card is in the way, drag it. Esc ends the tutorial.

Your open project is put aside meanwhile. At the end it comes back as it was, and so do your settings.

## The window

![The Overview screen](images/en/overview.png)

- **Left pane**: the name of the open project at the top, then the targets, each with its earlier results. Click a result and every screen shows it.
- **Middle**: the buttons at the far left switch between seven screens.
- **Right panel**: the chosen finding in full, and the answers of the AI.
- **Bottom panel**: running checks, the history of checks, and what happened in the program.

| Screen | Key | What it shows |
|---|---|---|
| Overview | Ctrl+1 | The score, the number of findings by severity, what to fix first, how it changed |
| Findings | Ctrl+2 | The list of problems |
| Standards | Ctrl+3 | The result, requirement by requirement |
| Assets | Ctrl+4 | Programs, libraries, devices, services and pages that were found |
| Rules | Ctrl+5 | Every rule the program checks |
| Vulnerability data | Ctrl+6 | How public vulnerabilities are looked up, the downloaded data, and updates |
| Trend | Ctrl+7 | How the defects changed over time, two dates compared, owners and due dates |

The panel buttons in the toolbar fold and unfold the left, bottom and right panels. Drag the line between two panels to change their width. The left and right panels have the same smallest width, and the program always starts with it.

### Working with lists

The table of targets on the Overview, Findings, Standards, Assets, Rules, Vulnerability data, Trend and the history in the bottom panel all work the same way.

- **Sorting**: click the name of a column. Click again to turn the order around. An arrow marks the sorted column.
- **Width of a column**: drag the line at the right of its name. Double-click the line to fit the column to its content. The widths are kept for the next start.
- **Menu of a column's name** (right mouse button): fit every column, or go back to the default widths. The names can stand at the left, in the middle or at the right. They start in the middle.

### Searching

- **The field in the toolbar** (Ctrl+F) searches the list of the present screen.
- **The bottom panel** has a field for each of its tabs: Progress, History and Activity. Each tab remembers its own words.
- **The right panel** shows a field when you press the magnifying glass. The places are coloured; Enter and Shift+Enter go to the next and the previous one.
- **Settings** has a field at the lower left. It opens the tab with that setting and marks it. When several tabs have it, Enter goes to the next.

Click in the bottom or right panel and press Ctrl+F to go to the field of that panel.

### The menu of the right button

Press the right mouse button anywhere to see the commands that fit the place. On the start page, the empty part, the cards, the examples, recent projects and targets each have their own. In a text field you get cut, copy, paste and select all.

![A menu on the start page](images/en/start-menu.png)

## Adding a target and checking it

Choose Check › **Add a target** (Insert) and pick a kind. **Save and check** starts right away.

### This computer

Looks at updates, accounts and password policy, the firewall, virus protection, remote access, disk encryption, shared folders, and vulnerabilities of installed programs. There is no address to enter. Check › **Check this computer** does the same.

Items that need administrator rights are skipped, and the result says so. To see everything, run the program as administrator.

### Network

![A network target](images/en/target-network.png)

Finds live devices and open ports, and looks at the kind, version and encryption of each service. Separate several addresses with commas.

| How to write it | Meaning |
|---|---|
| `192.168.0.0/24` | A whole block of addresses |
| `10.0.0.5-20` | A row of addresses |
| `server.example.com` | One name |

For the ports, choose the common ones, all of them, or your own list (`22, 80, 8000-8100`). If it is too much for your network devices, lower **Checks at the same time** in Settings › Checks.

### Web site

![A web site target](images/en/target-web.png)

Follows the pages and looks at security headers, cookies, encryption, exposed files and old libraries. If you have no site you may check, click **Try the practice shop**. It is a practice site that opens on this computer only, and the Tutorial (Shift+F1) takes you through it.

- **Run active tests, too**: sends harmless test input to look for SQL injection, script injection and the like. It can be turned on only for targets you may test, and it shows in the server's logs.
- **Test forms (POST), too**: sending a form may create an entry or send mail. Be careful on a site in use.
- **API description**: if the site has an OpenAPI or Swagger JSON, it is found by itself and the addresses that read (GET) are checked, too. If it lies elsewhere, enter its address or a file. An API that is said to need a sign-in but answers without one is reported. Requests that could change data (POST and others) are not sent, only counted.
- **Sign-in headers**: to check pages behind a sign-in, enter them as `Cookie: session=…`. They are stored encrypted and never shown again. **Browse the site**, described below, fills them in for you.

When an active test finds script injection, SQL injection or a redirect to another site, it is tried once more with another value. If both agree, the finding is **Certain**; if only one does, it is **Possible**.

#### Browsing the site

![Browsing the site](images/en/relay.png)

Browse the site in your usual browser, see every request and answer, and check the pages behind the sign-in as well. Right-click a web target in the left pane, or use the Tools menu.

1. **Open in the browser** opens the site at an address like `http://check-….localhost`. Sign in there and visit the pages you want checked.
2. The requests appear in the list on the left. Choose one to see it and its answer on the right. Change the path, headers or body and press **Send** to send that request again, for example to see whether another customer's order number opens.
3. **Check with this sign-in and pages** keeps the sign-in and the pages with the target, and starts a check.

- It opens only for targets you confirmed you may test, on this computer only, and only while the window is open. Nothing is passed on to other sites, and no certificate is installed.
- What passes is kept in memory and is gone when the window closes. The sign-in is stored encrypted, like **Sign-in headers**. Parts of an address that look like a token or a password are not stored.
- Sign in with a test account. A request sent again is carried out again, so be careful with orders and deletions.
- WebSockets, used for live chat and the like, are not passed on. A site that leaves its sign-in to another site (social sign-in) may refuse, because the address to come back to differs. Enter the sign-in headers yourself in that case.
- If the address does not open, try Chrome, Edge or Firefox. In the web version it opens only in a browser on the computer the server runs on.
- To remove the pages, turn on **Forget … browsed page(s)** in the target's settings and save.

### Source and libraries

![A source folder target](images/en/target-source.png)

Finds risky code, passwords and keys left in the code, unsafe configuration files, and known vulnerabilities in libraries.

- Libraries are read from lock files (`package-lock.json`, `Cargo.lock`, `poetry.lock`, `go.mod` and others) and lists of dependencies. Your project is neither built nor run.
- Folders such as `node_modules`, `target` and `dist` are left out by themselves. Enter more under **Leave out**.
- **Secrets in Git history**: finds passwords and keys that were deleted but remain in earlier versions. Deleting them is not enough. Replace them with new ones.
- **Personal data in files**: finds values that look like resident registration or card numbers. The result masks them.
- A line you have looked at can be left out with a comment: `seccheck-ignore` on the same line, or `seccheck-ignore-next` on the line above.

#### File watch, threats and library policy

![File watch, threats, policy](images/en/target-files.png)

These settings are under **File watch, threats, policy** in the target's settings.

- **Tell when files change**: the first check remembers a hash of every file. Later checks tell which files changed, are new or are gone. When a change is right, right-click the target in the left pane and choose **Take the present state as known**. Together with automatic checks it watches the folder of a web server every day. It looks only when a check runs, so it cannot see what changed and was put back in between.
- **Watch all the time**: while the program is open, a change is told within seconds. The target in the left pane shows how many files changed, and a click lists them. The desktop app also shows a notice of the system when its window is closed. It needs a remembered state, so run a check first. Changes made while the program was not running are told when it starts again.
- **List of checksums**: with a list made at release, such as `SHA256SUMS`, the first check already compares. SHA-256, SHA-1 and MD5 are read.
- **Indicators of compromise**: a file with hashes, domains and IP addresses known to be malicious. One a line, CSV, hosts and STIX JSON are read, also when written as `bad[.]example`. They are looked for in the files of the folder and in recorded traffic. The list stays on this computer.
- **Recorded traffic**: reads the `.pcap` and `.pcapng` files of the folder and finds passwords and session cookies in clear text, HTTP, Telnet, SNMP, SMB 1, old TLS, weak ciphers, ARP conflicts and signs of a port scan. Make the recording with a capture program or on the device or, for the traffic of this computer, with [Recording traffic](#recording-traffic). A file may have up to 512 MB.
- **Unwanted licences**: for example `AGPL-3.0, GPL-3.0`. They are compared only where the list of libraries tells the licence (npm, Composer, SBOM). How many do not tell it is noted.
- **Unwanted libraries**: for example `event-stream`, `lodash@4.17.15`, `@old/*`.

![The result of recorded traffic](images/en/traffic.png)

#### Settings of network devices, security devices and virtualization hosts

The program does not sign in to a device. It reads the settings the device printed. Put the files in one folder and add it as a source target. The names do not matter: the kind is seen from the contents.

| Device | What to put in the folder |
|---|---|
| Routers and switches | The output of `show running-config` or `show configuration` |
| Firewalls | The file with the full exported configuration |
| Virtualization hosts | The output of commands such as `esxcli system settings advanced list`, and `libvirtd.conf` |
| Virtual machines | `.vmx` files |

It looks at remote access, how passwords are stored, SNMP, logging, time, services nobody uses, firewall policies and more. The result is sorted under **Network devices**, **Security devices** and **Virtualization hosts** on the Standards screen. Such files may hold passwords, so delete them after the check.

### Database

![A database target](images/en/target-database.png)

Signs in to a database and looks at accounts, password policy, rights, encryption and audit settings. It asks for settings only, read-only, and does not read the stored data.

| Kind | Example address |
|---|---|
| PostgreSQL | `postgres://auditor@db.example.com:5432/shop` |
| MySQL, MariaDB | `mysql://auditor@db.example.com:3306` |
| SQL Server | `mssql://auditor@db.example.com:1433` |
| Oracle | `oracle://auditor@db.example.com:1521/ORCL` (needs `sqlplus` installed) |
| Redis | `redis://db.example.com:6379` |

- Enter the **Password** in its own field, not in the address. It is stored encrypted and never shown again.
- Outside a private network, the password is sent only over an encrypted connection.
- If your company has its own certificate authority, enter its certificate (PEM) under **Certificate file**.
- An ordinary account may not see every setting. The result says so when that happens.

### Cloud account

![A cloud target](images/en/target-cloud.png)

Uses the sign-in of the cloud's own command-line tool to read accounts and rights, public storage, networks, encryption and logging. It changes nothing.

| Cloud | Tool needed | Example address |
|---|---|---|
| AWS | `aws` | `aws`, `aws:audit` (a profile) |
| Azure | `az` | `azure`, `azure:subscription` |
| Google Cloud | `gcloud` | `gcp:project` |

Install the tool first, and sign in with an account that has read access for security audits. Enter **Regions** to look at those only.

### Container image

![A container image target](images/en/target-image.png)

Looks through every layer without running the image. It finds vulnerable packages and libraries, secrets that remain in a layer although they were deleted later, and settings such as running as root. Choose a file made with `docker save image -o file.tar`, or enter the name of an image in docker or podman on this computer.

### Automatic checks

Targets can be checked again by themselves at an interval you choose.

- **For every target**: **Usual interval of checks** in Settings › Checks. At first it is **Never**.
- **For one target**: **Automatic check** in the target's settings. **As in the settings** follows the value above.

Choose from every hour to every 30 days, or take **Another interval** and enter a number of hours, days or weeks.

Checks run while the program is open. One that came due while it was closed runs after the next start. To go on after the window is closed, turn on **Keep running in the tray when closed** in Settings › General.

## Choosing the rules

![The rules of a project](images/en/project-rules.png)

There are 618 rules, and a project can use only those it needs. A rule that is off is not checked, and a requirement judged by it becomes **Not checked**.

| Where | What it changes |
|---|---|
| **Rules** in New project or Project settings | That project |
| Settings › **Rules** | The open project, or what every new project starts with. Choose which at the top. |
| The right-click menu of the **Rules** screen | That one rule in the open project |
| The right-click menu of a finding › **Do not check this rule any more** | That one rule in the open project |

- Click a kind on the left to see only its rules. Its check box turns the whole kind on or off.
- Narrow the list by searching or by severity, then use **Turn these on** or **Turn these off** for everything shown.
- **Only what standards need** leaves on just the rules that judge the chosen standards. To prepare for ISO/IEC 27001 alone, choose it under Standards and then press this button.

![Rules in the settings](images/en/settings-rules.png)

A change counts from the next check on. Results you already have stay as they are.

## Reading the result

### The score

100 means that nothing was found. The most serious problem decides the score, so one critical problem weighs more than many small ones. With a critical finding the score is never above 40; with a high one, never above 65.

| Score | Meaning |
|---|---|
| 90 and more | Good |
| 70–89 | Fair |
| 40–69 | Weak |
| Below 40 | At risk |

### Findings

![The Findings screen](images/en/findings.png)

- The severity buttons on top show or hide critical, high, medium, low and info.
- Click a column's name to sort ([Working with lists](#working-with-lists)). Group by severity, kind or location.
- Search (Ctrl+F) also finds locations, CWE and CVE numbers, and the numbers of requirements (`A05:2025`).
- When you see a line about things this check did not cover, open it. It says what was left out because of missing rights or a failed connection.

Choose a finding to see it in full in the right panel. Double-click a finding in source code to open the [code window](#reading-and-repairing-the-code). A finding without code (a web site, a computer, a database and so on) opens in full in a window of its own. Ctrl+I does that for findings in code too.

![A finding in full](images/en/finding-details.png)

| Mark | Meaning |
|---|---|
| CVSS | How serious a vulnerability is, from 0 to 10. |
| Certain · Likely · Possible | How sure the program is. A person should verify what is only possible. |
| Exploited in the wild | Known to be used in real attacks. Fix these first. |
| EPSS | The chance that it will be exploited within 30 days. |

Passwords and keys found in code are masked.

For a vulnerable version, two more things decide how certain it is:

- **Where the code uses it**: the program looks for the place in your JavaScript, Python or other source that loads the library, and shows it. When there is none, the finding is only **Possible**. The library may still be used through another one, so update it anyway.
- **Judged by the version alone**: when a service was installed from a distribution such as Ubuntu or Debian, the finding is only **Possible**. Distributions often repair a fault without changing the version number.

### Reading and repairing the code

![The code window](images/en/code.png)

Double-click a finding in source code, press Enter in the list, or choose **Open the code** (Ctrl+Shift+O). The file opens in a window of its own with the line pointed out. For a vulnerable library it is the line that names the version (in `requirements.txt`, `package-lock.json` and so on). A double click on a library on the Assets screen opens the same line.

- **Marks**: a line with a problem has the colour of its severity. Press the dot beside its number, or choose it in the list on the right, to read what is wrong and how to repair it. F8 and Shift+F8 go to the next and the previous one.
- **Editing**: change the text and save it with Ctrl+S. Undo (Ctrl+Z), find (Ctrl+F) and go to a line (Ctrl+G) work as usual. The marks move along when lines are added or removed.
- **Saving**: only the lines you changed are written anew. The others keep their line endings and encoding (UTF-8 or EUC-KR). If another program has changed the file since you opened it, you are asked before it is overwritten. You are also asked when you close the window or leave the program without saving.
- **Checking again**: press **Check this target again** in the tool row to see whether the problem is gone.

Only text files of up to 8 MB inside the checked folder open. Findings in the old versions of a repository and in network recordings have no file to open and are shown in full instead. If the file has changed since the check, the window looks for the line shown as evidence, and otherwise goes to the original line number.

### Status and note

![Status and note](images/en/judge.png)

| Status | When to use it | In the score |
|---|---|---|
| Open | Nobody has looked at it yet | Counted |
| Confirmed | It is real and has to be fixed | Counted |
| False alarm | It is not a problem | Not counted |
| Accepted | You know about it and decided to leave it | Not counted |
| Fixed | You have fixed it | Not counted |

When the same problem turns up in the next check, it keeps its status and note. You can choose several findings and change them at once. Ctrl+Z takes it back.

### Comparing with an earlier check

![Comparing results](images/en/compare.png)

Check › **Compare with the earlier check** (Ctrl+D) separates what is new, what is gone and what is still there. Check again after a fix and compare, and you will know whether the problem is really gone. For changes over months, see [Trend](#trend).

## Standards

![The Standards screen](images/en/standards.png)

The same result, read against 32 regulations and standards. Only those that fit the kind of target are shown and, if the project names standards, only those.

- **Korean**: ISMS-P, the 14 areas of the critical infrastructure checks (Unix/Linux server, Windows server, PC, database, web application, web server, cloud, network devices, security devices, virtualization hosts, control systems, mobile networks, management, physical), personal data safeguards, electronic finance supervision, software security weaknesses
- **Web and applications**: OWASP Top 10 (2021 and 2025), OWASP API Top 10, OWASP ASVS, CWE Top 25
- **International**: ISO/IEC 27001, NIST CSF, NIST SP 800-53, CIS Controls, PCI DSS, SOC 2, HIPAA, GDPR, IEC 62443

Open a requirement to see its findings. The Korean checklists also show the importance their guide gives each item.

| Result | Meaning |
|---|---|
| Fail | A problem that concerns it was found. |
| Nothing found | Its rules were checked and saw no problem. |
| Not checked | This check did not cover it: the product may be absent, or its rules are off. |
| For people | No program can judge it. |

Requirements about documents, organization or access to buildings are only listed, under **For people to check** at the end. Reports and printouts have the same list, ready to hand to whoever is in charge.

> A checklist sorts the results of automatic checks. It proves no certification or compliance.

## Assets and rules

![The Assets screen](images/en/assets.png)

**Assets** lists what was found on the way: languages and library versions for a source folder, devices and open services for a network. Double-click a library of a source folder to open the line that names it in the code window. The menu under the right mouse button leads to the findings about each one.

![The Rules screen](images/en/rules.png)

**Rules** lists everything the program checks: what each rule means, what to do, which standards it touches, and how it came out in this result. **Choose the rules** picks the ones this project uses.

## Vulnerability data

![The Vulnerability data screen](images/en/data.png)

Decides where known vulnerabilities of libraries and programs are looked up.

- **Online**: asks public databases (OSV, NVD) and gets the exploitation data (EPSS, and CISA's list of what is being exploited). Only the **names and versions** of libraries and products and the numbers of vulnerabilities are sent, never source code or files.
- **Offline**: uses only data downloaded beforehand. To work without the internet, download what you need first.
  - **Libraries**: one set for each package registry, such as npm, PyPI or Maven.
  - **Linux packages**: the set for the distribution of your servers or container images.
  - **Programs and products (NVD)**: for installed programs, servers and devices. It is large and takes a while.
- **Off**: known vulnerabilities are not looked for.

NVD limits how often it can be asked. With a free API key from NVD, entered under Tools › **NVD API key**, it goes faster.

### Security updates

![Security updates](images/en/updates.png)

While it is open, the program looks for security news by itself. To look at once, choose Tools › **Look for new security data** or press **Look now** on this screen.

It looks at three things:

- what changed in the downloaded vulnerability data
- CISA's list of what is being exploited, and EPSS
- vulnerabilities that **became known since the last check** in the libraries and programs found then

Targets with news are marked on this screen and in the left pane, and a notice tells you. **Check again** checks them with the new data. If you do not need that, choose **Ignore this news**: the target comes back only when there is more.

Settings › Checks decides:

| Setting | Choices |
|---|---|
| Look for new security data | The interval. At first it is every day. With **Never**, it looks only when you ask. |
| When there is news | **Tell me, I choose** (at first), **Check the concerned targets again**, **Check every target again** |

- When set to offline, only data files are downloaded, and no names of libraries or programs are sent. When the lookup is **Off**, nothing is updated.
- This updates the vulnerability data. The rules and standards change with a new version of the program.

## Trend

![The Trend screen](images/en/trend.png)

Every check can be stored in a database, so that you can follow how the defects of a project grew and shrank. Turn on **Store results in a database** under Tools › **Settings** › **Results database** first. Then **Send the earlier results** at the top of the screen adds the checks made before.

The project, the target, the period and the severities chosen at the top hold for all four tabs.

### Trend

- **Defects left**, **New in this period**, **Solved in this period**, **Overdue** and the score, as numbers.
- The charts show the defects left by severity, the new and the solved ones, and the score. Point at a chart, or select it and press ← →, to read the numbers of a day. **The numbers** shows the same as a table.
- **Set a goal**: at most how many defects may be left, and by when. The chart shows it as a line.
- **Every target now**: the defects left and the last check of each target, side by side.

![The numbers of a day](images/en/trend-tip.png)

### Compare dates

![Comparing two dates](images/en/trend-dates.png)

Choose an earlier and a later date to see what is **new**, what is **gone** and what is **still there**. When the later check did not look at a rule, its defects are not called gone but **not looked at**.

### Defects

![The defects of a project](images/en/trend-defects.png)

Every defect of the project on a line of its own, with the day it was first and last seen, its age and its state.

- **Owner and due date**: who repairs it, by when, and what to do. The overdue ones can be shown alone.
- **Solved**: another check no longer found it, or somebody marked it as fixed. If a later check finds it again, it **came back**.
- **Accepted or false**: judged to be an accepted risk or a false alarm. These do not count as left.

What the first check of a target finds is the starting point and is not counted as new.

### Stored results

![Stored results](images/en/trend-stored.png)

The checks in the database. Choose two to compare them, bring one back with **Open in this project**, or take a mistaken check out of the count with **Leave it out of the trend**.

- A result deleted from a project stays in the database. Delete it on this tab to remove it there, too. That cannot be undone.
- The menu of the right mouse button saves each table as CSV, and File › **Print** prints the charts and tables.

### The database

![Settings of the results database](images/en/settings-db.png)

| Kind | What you need |
|---|---|
| SQLite (default) | Nothing. Results go to one file on this computer, and you can choose where it is. |
| MySQL, MariaDB, PostgreSQL, SQL Server | The server's address, an account and its password. The account must be allowed to make, read and write tables. |

1. Choose the kind under **Database** and fill in the fields.
2. Press **Test the connection**. If the database does not exist yet, it can be made there.
3. Press **Apply**. The program makes the tables it needs; their names begin with `msc_`.

- When several people use one server, their checks form one trend per project. Projects that come from the same `.msec` file belong together.
- Outside a private network, results are sent over an encrypted connection only. For a server with a certificate of your own organization, choose the **Issuer's certificate file**. Use **Accept any certificate** for test servers only.
- If the server cannot be reached when a check ends, the result still stays in the project. Send it later with **Send earlier results that are missing**.

> The database tells where the weak points of your systems are. Limit who can read it.

## Threat lookup

![Threat lookup](images/en/intel.png)

Tools › **Threat lookup** asks public services about one file hash, domain or public IP address. It also opens with a right click on a finding about a malicious file or address.

| Service | What is asked | Key |
|---|---|---|
| CIRCL hashlookup | File hashes | Not needed |
| Shodan InternetDB | Open ports and vulnerabilities of an IP address | Not needed |
| LevelBlue OTX | Reports about hashes, domains and IP addresses | Optional |
| VirusTotal | Verdicts on hashes, domains and IP addresses | Needed (enter it with the key button) |

- **Nothing is sent before you press Look up.** Then only what stands in the field is sent. **Hash of a file** is calculated on this computer, and the file is not sent. Addresses of a private network are not asked about.
- **On record** only means that somebody once reported it. Well-known harmless addresses appear in such reports, too. **Nothing reported** is no proof of safety either.
- Lookup of public vulnerabilities must be online in Settings › Checks.
- To see it work, look up `275a021bbfb6489e54d471899f7db9d1663fc695ec2fe2a2c4538aabf651fd0f`, the hash of the public EICAR file for testing antivirus programs. It is reported as malicious.

## Recording traffic

![Recording traffic](images/en/record.png)

Tools › **Record traffic** records what this computer sends and receives for a set time, and looks for passwords without encryption, old encryption and dangerous traffic. With a list of indicators it also tells whether this computer talked to an address on that list.

1. Choose the time and press **Start recording**. The system asks for administrator rights. They are used for the recording only, not for looking through it.
2. Meanwhile, use the programs or sites you want to look at. **End now and look through it** ends early, and **Stop and discard** keeps nothing. The recording goes on when you close the window.
3. The result opens at the end. The results of all recordings are kept under one target.

- **Only this computer's traffic** is recorded, not that of others on the same network.
- The recording is deleted as soon as it was looked through. With **Keep the recording** it stays in the program's data folder. It may hold passwords, so handle it with care.
- Windows uses pktmon, which is part of the system. Linux and macOS use tcpdump; install it if it is missing.

## Importing findings

![Imported findings](images/en/details-import.png)

The findings of a penetration test or of another tool can be kept with a target. Right-click the target in the left pane and choose **Import findings**. Imported findings take a status and a note, appear in the standards, and go into reports like any other.

- **SARIF**: a JSON format that many tools write. The SARIF reports of this program can be read, too.
- **CSV**: the first line holds the names of the columns. `title` is required. `severity`, `location`, `description`, `remediation`, `evidence`, `cwe`, `cve` and `tool` are read when present. Korean names work as well. Severity may be a word such as high or low, or a score from 0 to 10.
- This program did not check anything itself, so no requirement of a standard becomes "Nothing found" through an import. A CWE number links the finding to the requirements it touches.

## Connecting an AI (optional)

Every check works without AI. With a connection you can also do this:

![An explanation by the AI](images/en/ai.png)

- Have a finding explained in plain words, with the steps to fix it.
- Get an opinion on whether it is real or a false alarm. Changing the status is up to you.
- Have a result summarized.
- Turn on **AI code review** for a source folder: the AI reads the files that look risky and looks for more.

### Setting it up

![AI connections](images/en/settings-ai.png)

In Settings › **AI**, choose a service, enter the address, the key and the model, and test the connection. An AI server on your own computer works, too. You can set up several and pick one from the AI list in the toolbar, or choose **No AI**.

### What is sent

- Only what you ask goes to the service you chose. That includes the text and evidence of the finding and, when the code review is on, the contents of those files.
- Passwords and keys the program recognizes are masked first. It cannot promise to recognize every secret. For code that must not leave your company, use an AI server on your own computer.
- AI can be wrong. Verify before you act on it.

## Reports and printing

![Saving a report](images/en/report.png)

In File › **Save a report** (Ctrl+E), choose the format and what goes in.

| Format | Good for |
|---|---|
| HTML | Reading and passing on as it is |
| Markdown | Pasting into a wiki or an issue |
| CSV | Working on it in a spreadsheet |
| JSON | Processing it with another program |
| SARIF | Developer tools and code repositories |
| SBOM (CycloneDX) | A list of parts: the libraries and packages found, with version, licence and known vulnerabilities. Feed it to other tools, or put it in a folder and check it again |

> A report describes the weak points of your systems. Give it only to people who need it.

![The print window](images/en/print.png)

File › **Print** (Ctrl+P) shows a preview of the current screen's content in the print window. Set the printer, paper, margins and headers there.

## Settings

![General settings](images/en/settings-general.png)

Open Tools › **Settings** (Ctrl+,). Changes apply at once.

![Settings for checks](images/en/settings-checks.png)

- **General**: language, status bar, list spacing, where the names of columns stand, notifications
- **Checks**: how vulnerabilities are looked up, how often to look for updates and what to do then, the usual interval of checks, checks at the same time, results to keep, saving the project after a check
- **Results database**: where the results are stored
- **Rules**: the rules and standards of this project and of new projects
- **AI**: AI connections
- **Themes**, **Custom theme**: colours and font
- **Start page**, **Screen change**: the cards of the start page and the movement, and whether the tutorial window opens at the next start

![Settings for the start page](images/en/settings-start.png)

![Themes](images/en/settings-themes.png)

## The web version

`MySecurityChecker-Web-<version>` is the web version, for one person. Start it and it prints an address and a code for the first visit. Enter the code in the browser and choose a password.

- By default it can be reached from this computer only (`http://127.0.0.1:8420`).
- To use it from other computers, start it with `--host 0.0.0.0` and put an HTTPS proxy in front of it.
- When other computers can reach it, the code window only shows files. Start it with `--edit-files` to allow changes.
- The code window opens as a new browser window. If it does not, allow pop-ups for this address.
- A check of **This computer** looks at the computer the web version runs on, not the one with the browser.
- If you forget the password, stop the web version and set a new one with `--set-password`.

## The command line

`seccheck` is a command line program for automation. Build it from the sources with `cargo build --release -p seccli`.

```
seccheck source ./my-app --fail-on high --format sarif --output result.sarif
seccheck web https://www.example.com --i-am-authorized --format html --output site.html
seccheck host --standard iso-27001 --format html --output pc.html
seccheck database postgres://auditor@db.example.com/shop --i-am-authorized
seccheck cloud aws:audit --i-am-authorized
seccheck image shop.tar --fail-on critical
seccheck project shop.msec --save --format html --output shop.html
seccheck source ./my-app --without conf.* --without pii.*
seccheck data npm NVD --data ./secdata
seccheck update --data ./secdata shop.msec --again
seccheck source ./my-app --save-db postgres://auditor@db.example.com/security --db-project shop
seccheck source ./my-app --format cdx --output parts.cdx.json
seccheck source ./site --set watch=true --set sums=SHA256SUMS --set iocs=iocs.csv
seccheck source ./my-app --set denyLicenses=AGPL-3.0,GPL-3.0
seccheck sample
seccheck sample traffic
seccheck lookup setup.exe bad-site.example
seccheck import pentest.csv --standard owasp-2025 --format html --output pentest.html
```

`seccheck project` checks every target of a project by the rules and standards it chose. `--only <name>` takes one target, and `--save` keeps the results in the project file. `--without` leaves out one rule, or a whole group as in `net.*`.

| Exit code | Meaning |
|---|---|
| 0 | Fine |
| 1 | Something at or above the severity of `--fail-on` was found |
| 2 | The command was wrong |
| 3 | The check failed |

Pass a database password in the environment variable `SECCHECK_PASSWORD`. `seccheck data` downloads data for places without the internet.

`seccheck update` brings the data in the `--data` folder up to date and downloads only what changed. With a project file, it names the targets for which vulnerabilities became known since their last check and ends with exit code 1. `--again` checks those targets at once. Run it from the scheduler of your system, and the program need not stay open.

`--save-db` also stores the result in a database for the **Trend** screen. It takes `sqlite:<file>`, `mysql://`, `mariadb://`, `postgres://` and `mssql://`; pass the password in `SECCHECK_DB_PASSWORD`. `--db-project` is the name of the project in the database, and `--db-ca` the certificate file of whoever issued the server's certificate.

`seccheck sample` lists the examples and, with a name, shows the result of one. `seccheck lookup` asks public services about a hash, a domain, an IP address or the hash of a file, and ends with exit code 1 when one is known to be malicious. Keys come from the variables `SECCHECK_KEY_VIRUSTOTAL` and `SECCHECK_KEY_OTX`.

`seccheck import` reads findings in SARIF or CSV and writes them as a report by the standards you choose.

`seccheck --help` lists every option.

## Your data and privacy

- Results and settings are stored only on this computer and in the project files you save. No usage data is collected or sent.
- AI keys, the NVD key, sign-in headers and database passwords are stored encrypted. The key for that is kept in the operating system's key store or, where there is none, in a file in the data folder. None of them is in a project file.
- If you chose a server for the results database, the results are stored there as well. Its password is stored encrypted, too.
- The program goes to the internet only for vulnerability lookups (online), downloads and updates of data, threat lookups you ask for, the AI service and the results server you chose, and the targets themselves.

## When something goes wrong

| What you see | What to check |
|---|---|
| No vulnerabilities in libraries | Is the lookup on (Vulnerability data screen)? Does the folder have a lock file? |
| "Looking up public vulnerabilities did not finish" | Check the internet connection and check again. |
| No devices in the network | Is the address right? Does a firewall block it? |
| Only some pages of a site | Raise the number of pages in the target's settings. |
| A public address cannot be saved | Tick the box that says you have permission. |
| Some items were skipped | Run the program as administrator. |
| A requirement says "Not checked" | See on the Rules screen whether its rules are off. |
| A project was saved by mistake | File › Earlier versions brings back the state before it. |
| A project you were given cannot sign in | Passwords are not in the file. Enter them again in the target's settings. |
| The certificate of a database is not trusted | Enter the certificate of its issuer under Certificate file. |
| Looking for updates failed | Check the internet connection. The program tries again within an hour. |
| Results are not stored in the database | Settings › Results database tells why. Repair it and press **Store now**. |
| Traffic cannot be recorded | Were administrator rights given? Is another program recording already? |
| The address for browsing does not open | Is the browsing window still open? Try Chrome, Edge or Firefox. |
| A cloud tool is missing | Install `aws`, `az` or `gcloud`, sign in, and restart the program. |

## Keyboard shortcuts

![Keyboard shortcuts](images/en/shortcuts.png)

Help › **Keyboard shortcuts** shows the whole list. These are the most useful:

| Key | What it does |
|---|---|
| Ctrl+N / Ctrl+O / Ctrl+S | New project / open / save |
| Alt+Enter | Project settings |
| Insert | Add a target |
| F5 / Shift+F5 | Check / stop the check |
| Ctrl+1 – Ctrl+7 | Change the screen |
| Ctrl+F | Search |
| Alt+1 – Alt+5 | Open, confirmed, false alarm, accepted, fixed |
| Ctrl+M | Status and note |
| Ctrl+D | Compare with the earlier check |
| Ctrl+I | Details in a window |
| Enter / Ctrl+Shift+O | Open the code of the chosen finding |
| F8 / Shift+F8 | Next / previous finding in the code window |
| Ctrl+E / Ctrl+P | Save a report / print |
| F1 | User's guide |
| Shift+F1 | Step by step |
| F11 | Start the tutorial |
