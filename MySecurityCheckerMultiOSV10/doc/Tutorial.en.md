# Tutorial: from checking a web site to a report

You will make a project, check a web site, read what was found, repair it, check again and write a report. It takes about twenty minutes. You need no security background.

So that nobody else's site is touched, you will use the **practice shop** built into the program. It is a small site that opens on this computer only, with weaknesses put in on purpose. Once you know the way, step 10 shows how to check your own site. Source code, databases and other targets are under "Checking other targets" at the end.

> The same steps are also a video: open `MySecurityChecker-Tutorial.en.mp4`, which came with the program. To be led through the program itself, press F11 (Help › **Start the tutorial**).

## Step 1: Make a project

A project keeps the targets, the results and your judgements in one file. Make one first.

![The start page](images/en/start.png)

1. On the start page, click **New project**. Ctrl+N does the same at any time.
2. Enter "Shop check" as the name. The name of the file follows it.
3. Open the tabs **Rules** and **Standards**. All rules are on and no standard is chosen. Left like this, the project uses every rule and every standard that fits the target.
4. Click **Create**.

![A new project](images/en/project-new.png)

![Choosing the rules](images/en/project-rules.png)

> To prepare for one standard only, choose it under **Standards** and then click **Only what standards need** under **Rules**. You can change this later in File › **Project settings**.

## Step 2: Add the web site

1. On the start page, click **Check a web site**. The window for adding a target opens.
2. Next to **No site you may check yet?**, click **Try the practice shop**.

The address, the name, the permission box and the active tests are filled in for you.

![The target window with the practice shop](images/en/web-target.png)

For a site of your own, fill in these fields yourself.

| Field | What to enter |
|---|---|
| Address | The address of the first page, such as `https://www.example.com` |
| Name | A name you will recognise in the list. If empty, the address is used. |
| This target is mine, or… | Tick it only for a site that is yours or that you have permission to test. A site on the internet cannot be checked without it. |

## Step 3: Understand the settings

You can leave them as they are the first time. This is what each one does.

| Setting | What it does | Suggested value |
|---|---|---|
| Pages to read | The limit on pages followed through links | 60 for a small site, 200 or more for a large one |
| Pause between requests | Waits a moment between requests to go easy on the server | 100–300 ms for a live server |
| Run active tests, too | Sends harmless test input to look for SQL injection, script injection and similar problems | Off at first, on once you have permission |
| Test forms (POST), too | Also sends contact and posting forms. This may create entries or send mail. | On for a test server only |
| API description | Where the OpenAPI or Swagger JSON is. Empty: it is looked for in the usual places, and its reading addresses are checked | Empty |
| Sign-in headers | The cookie for pages behind a sign-in | Only when needed (step 10) |
| Automatic check | Checks again at a fixed interval | Every week |

With **active tests** off, pages are only read. That still finds missing security headers, unsafe cookies, weak encryption, exposed files and old libraries. SQL and script injection are only found with them on.

## Step 4: Run the check and read the overview

Click **Save and check**. The practice shop takes a few seconds. A real site takes longer, depending on its pages. The **Progress** tab at the bottom shows how far the check is, and Shift+F5 stops it.

![The overview of the practice shop](images/en/web-overview.png)

- The **score** starts at 100, and the most dangerous problem costs the most. A single critical problem keeps it at 40 or below.
- **Open findings** counts the problems by severity. Click a number to list them.
- **Fix these first** lists them in order of urgency.

## Step 5: Read the findings

Press Ctrl+2, or click the **Findings** button at the far left. Choose "Input is put into the page as code (XSS): q" in the list.

![The details of the XSS finding](images/en/web-finding.png)

Read the right panel from the top.

1. **What it means** explains the danger. Here, text typed in the search box becomes part of the page's code. Anyone who follows an attacker's link runs the attacker's script in their own browser.
2. **What to do** is the developer's task.
3. **Evidence** is the request that was sent and what came back. Copy it for the developer, who can reproduce the problem with it.
4. **Standards** says which requirement of which standard the problem belongs to.

These findings of the practice shop are worth reading.

| Finding | What it means | How to repair it |
|---|---|---|
| Environment file is public: /.env | Anyone can read the database password | Move the file out of the web folder and change every password in it |
| SQL injection: id | The product number can change the database command | Pass the value separately instead of joining strings |
| Files on the server can be read: name | `../` in the file name returns other files | Accept only names from a fixed list |
| Redirects to any address: to | A link that begins with your address leads to a fake site | Accept only addresses within the site |
| No limit on sign-in attempts | Passwords can be guessed without end | Block for a while after several failures |
| No Content Security Policy (CSP) | Nothing limits the damage when a script is injected | Add one header line to the server's settings |

## Step 6: Record your judgement

Mark what you decide about each finding. The next check remembers it, so you do not have to think it over again.

1. Choose the XSS finding and click **Confirmed** in the right panel. It means the problem is real and will be repaired.
2. Choose "HTTPS is not used" and press Ctrl+M. Set the status to **Accepted**, write "Practice only: it opens on this computer" as the note, and save.

Findings marked accepted, false alarm or fixed leave the list and the score. Ctrl+Z takes a mistake back. To see hidden findings, choose the closed ones in the list at the top.

> Findings marked "Likely" or "Possible" need a person to verify them. Read the evidence, and mark the finding as a **false alarm** if it is not a problem.

## Step 7: Read the result against standards

Press Ctrl+3 and choose a standard on the left, such as "OWASP Top 10:2025".

![The result by requirement](images/en/web-standards.png)

Open a failed requirement to see the findings behind it. The Korean checklists, ISO/IEC 27001 and PCI DSS work the same way. Requirements about the organisation or its policies cannot be judged by a program. They are listed at the end, under **For people to check**.

## Step 8: Repair and check again

On a real site, this is where the developers correct the code and the server's settings. The practice shop is repaired with one switch.

1. Choose **Practice shop** in the left panel and open Check › **Target settings**.
2. Turn on **Repaired shop (practice)** and click **Save and check**.
3. When the check has ended, press Ctrl+D to compare it with the earlier result.

![Before and after the repair](images/en/web-compare.png)

- **Gone** is what was repaired. If something you repaired is not here, it is still there.
- **New** should be empty. A repair often brings a new problem.
- **Still there** is what remains.

The practice shop still sends its password without encryption, so it stays at 65 points. On a real server, install a certificate and move every address to HTTPS, and this finding goes away.

## Step 9: Make a report

Choose the result to report in the left panel and press Ctrl+E.

![Saving a report](images/en/report.png)

1. Choose the format. **HTML document** is best for reading and passing on. Use CSV for spreadsheets and SARIF for developer tools.
2. Choose the checklists to include.
3. Click **Save** and choose where. For paper or PDF, press Ctrl+P to open the print window.

> A report spells out the weaknesses. Give it only to those who need it.

### Save the project

Press Ctrl+S. When the dot next to the name is gone, it is saved: the target, both results, your judgements and notes are in one `.msec` file. Next time, choose it from the recent projects on the start page, or double-click the file.

If you saved something by mistake, File › **Earlier versions** brings back the state before it.

## Step 10: Check your own site

This order is a safe one.

1. **Get permission.** Even for your company's site, tell its operators and the hosting provider first. Testing without permission may be against the law.
2. **Check without active tests first.** Repair the security headers, cookies and exposed files.
3. **Turn on active tests against a test server.** If there is none, make sure there is a backup, choose a quiet hour, and set the pause between requests to about 200 ms.
4. **Include the pages behind the sign-in**, as described below.
5. **Set the automatic check** to every week. It runs while the program is open.
6. **Watch for news.** The program tells you when a vulnerability became known since the last check. **Check again** checks the targets concerned with the new data.
7. **Follow the months.** Turn on storing under Settings › Results database, then open the **Trend** screen (Ctrl+7).

### Pages behind a sign-in

The practice shop has such a page, too: **My orders**. Practise with it. If you turned on **Repaired shop** in step 8, turn it off in the target's settings and save first.

1. Right-click the practice shop in the left pane and choose **Browse the site**.
2. **Open in the browser** opens the shop in your usual browser. Choose **Sign in** and enter any name and password.
3. Under **My orders**, open order no. 7. The pages you visit appear one after another in the program's list.
4. Choose `/my/orders?id=7` in the list, change the number to `8` on the right and press **Send**. This is how you change a request and look at the answer.
5. Press **Check with this sign-in and pages**. The result now has an SQL injection at `/my/orders` that was not there before. It shows only to someone who is signed in.

![Browsing the site](images/en/relay.png)

Do the same on your own site. Sign in with a test account, never an administrator's. The sign-in is stored encrypted. When it expires, browse the site again.

You can also copy the `Cookie:` line from the browser's developer tools and paste it into **Sign-in headers** in the target's settings.

### When the result looks wrong

| What you see | What to check |
|---|---|
| Only a few pages were read | A site drawn entirely by scripts shows no links. Add its main addresses as targets of their own. For a site with many pages, raise the number of pages to read. |
| "There was no answer in time" | A firewall may have blocked the check. Lengthen the pause between requests, or ask for this computer's address to be allowed. |
| No SQL injection at all | Check that active tests are on. |
| The site led elsewhere | Add the address it led to as a new target. |

## Checking other targets

The steps are the same as for a web site. Only adding the target differs. Press Insert and choose the kind.

### Source code

![A source target](images/en/target-source.png)

Choose the project's folder. The check finds risky code, passwords and keys left in it, and known vulnerabilities in libraries. It only reads the files. SQL injection in code is repaired like this.

```
# Before
db.execute("SELECT * FROM orders WHERE name = '" + name + "'")

# After
db.execute("SELECT * FROM orders WHERE name = ?", (name,))
```

You can repair it inside the program.

1. On the **Findings** screen, double-click a finding in code. The file opens in a new window with the line pointed out.
2. Read the explanation on the right, change the line and save with Ctrl+S.
3. Press F8 to go to the next finding in the same file.
4. Press **Check this target again** in the tool row, and see that the finding is gone from the list.

![The code window](images/en/code.png)

### Trying the examples one by one

A click in the **examples** card of the start page opens an example as a new project and checks it at once. Here we try the file watch.

1. Click **File integrity**. One changed file (`pay.js`), one new file (`upload/new-page.html`) and one missing file (`notice.txt`) appear.
2. Right-click the target in the left pane, open **Target settings** and choose **File watch, threats, policy**. It is set to compare with `SHA256SUMS`.
3. Turn the same setting on for a folder of your own. With no list of checksums, the state at the first check is remembered. Change a file and check again: that file is reported.
4. When the change is right, right-click the target and choose **Take the present state as known**. The next check no longer reports it.

What each example must show is in the table of examples in the user's guide.

### Settings of network devices and firewalls

Save what the device prints (such as the output of `show running-config`) as text files in one folder, and add the folder as a source target. The check looks at remote access, how passwords are stored, logging and firewall policies, and sorts the result under network and security devices. The User's guide has the details.

### Databases

![A database target](images/en/target-database.png)

1. Enter the address as `postgres://account@server:5432/name`. MySQL, MariaDB, SQL Server, Oracle and Redis work, too.
2. Enter the password in the **Password** field, not in the address. It is kept encrypted.
3. A read-only account that may see every setting gives the most complete result. The stored data is not read.

### Cloud accounts

![A cloud target](images/en/target-cloud.png)

1. Install the command-line tool of your cloud (`aws`, `az` or `gcloud`) and sign in with a read-only account for security audits.
2. Enter `aws:profile`, `azure:subscription` or `gcp:project` as the address.

### Container images

![A container image target](images/en/target-image.png)

Choose a file made with `docker save image -o shop.tar`, or enter the name of an image on this computer. The image is not run. Every layer is searched for vulnerable packages and leftover secrets.

### Networks and this computer

- **Network**: enter `192.168.0.0/24` or similar to find devices and open ports. Check only your own network.
- **This computer**: starts directly from the start page. Run the program as an administrator to see more items.

## Ask AI to explain (optional)

Connect a service under Settings › **AI**, and it explains findings in plain words. Every check works without it.

![An explanation by AI](images/en/ai.png)

The User's guide (F1) has the details.
