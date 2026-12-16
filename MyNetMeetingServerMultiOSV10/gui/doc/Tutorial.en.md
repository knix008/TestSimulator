# MyNetMeetingServer Tutorial

In about 30 minutes you run the server, join a meeting from another computer, make the server safe and manage it from a browser. You need a computer to run the server, a computer to join from (it may be the same one), and the MyNetMeetingClient app on it.

## Step 1 — Run the server

1. Start **MyNetMeetingServer** and sign in with the ID **admin** and the password **admin**. The server starts with the program.
2. The start screen's **Server** card shows **Running** and the **Join at** address.

![The start screen](images/en/start.webp)

3. Press **Open the dashboard**. The **Addresses to join at** card has a join address for each of this computer's network addresses. Copy the one other computers will use (e.g. `https://192.168.0.10:47800/`) with its copy button.

![Dashboard](images/en/dashboard.webp)

> If the dashboard's **Checks** say "Only this computer can connect", press Fix, turn **Listen on every address** on in the **Server** page and press **Apply**. Allow the program if the system's firewall asks.

## Step 2 — Join a meeting

1. At first only registered users start meetings. Open **Users** in the left panel, press **Add user** and choose an ID and a password (8 characters or more).

![Users](images/en/users.webp)

2. On the other computer open the MyNetMeetingClient app and add the server's address. When the app shows the server's certificate fingerprint, check it against the dashboard's. On the same network the app's server search finds the server at once.
3. In the app sign in with that ID (**Meeting → Sign in to the server**) and start a **New meeting**.
4. In the server's window open **Meetings** in the left panel. The meeting is there; choose its row to see the meeting and its people in the right panel.

![Meetings](images/en/meetings.webp)

5. When a second person comes in by the join link they appear in the people table. Try **Remove** on one person, then **End the meeting**.
6. The **History** page now has the meeting. **Save the attendance (CSV)** saves who came and left, and when.

![History](images/en/history.webp)

## Step 3 — Make the server safe

1. Open **Security** in the left panel.
2. Press **Admin ID and password…** and type the present password (admin) and a new one. This window and the browser admin console sign in with the new one.

![Admin ID and password](images/en/admin-password.webp)

3. With **User accounts** on **Required**, only registered users start meetings. To let colleagues make their own accounts, set **Signing up** to **Emails of allowed domains** and enter your company's domain.
4. With a certificate from an authority, **Import a certificate…** takes the PEM certificate and its private key. Without one, the server's own certificate still encrypts everything.

![Security](images/en/security.webp)

To make it safer still, turn on this console's second step under **Two-step sign-in** on the same **Security** page, and decide on the **Groups** page who may record or stream live. To let people sign in with their ID at work, enter the address under **The organization's directory (LDAP / Active Directory)** and check it with **Look someone up**.

![Groups](images/en/groups.webp)

## Step 4 — Limits and storage

1. In **Limits** set the most people per meeting, meetings at once and the longest meeting. Number fields change with − and +, or type a number and press Enter.
2. In **Storage** set how long chat files and recordings are kept and the most space recordings may take. To delete team chat, meeting records, surveys or clips after some days, write the days in **Retention** (0 = for ever).
3. Press **Apply** (Ctrl+S). **Applied** at the foot of the page means the server has the change. **Revert** throws a mistake away; **Defaults for this page** puts the first values back.

![Limits](images/en/limits.webp)

## Step 5 — Beyond the office network (optional)

- Forward the server port (47800, TCP and UDP) to this computer on the router. Where clients cannot reach each other directly (company firewalls, mobile networks), the server relays through the same port: see that **Built-in TURN relay** is on in the **Network** page and put the public IP in **Relay address**.
- To mail invitations and reminders, set the SMTP server and the **Public address** in the **Mail** page and send a **Test mail**.
- To let people join by phone, turn the SIP port on in the **Phone** page; behind NAT, enter the public IP and an RTP port range and forward those ports to this computer on the router. A real phone number comes from a SIP trunk provider.
- For AI summaries, enter the service address, model and key in the **AI** page and press **Try the AI service**.

![Phone](images/en/phone.webp)

## Step 6 — Manage from a browser

1. On another computer on the network open `https://<server address>:47800/admin/` in a browser.
2. If the browser warns about the certificate the first time, check the fingerprint against the dashboard's and go on.
3. Log in with the admin ID and password from step 3.

![Log in](images/en/login.webp)

The same pages open as in the window, and settings changed here reach the server at once. **Log out** when you are done.

## Step 7 — Keep it running

1. In the **Start-up** page turn **Start with the computer** on. When you sign in, the program starts in the tray with the server running.
2. Closing the window puts it in the tray. The tray icon's menu opens the window again, stops the server or exits: Exit in the tray menu is the only way to end the program.

![Start-up](images/en/startup.webp)

On a server computer without a desktop session, run `mymeetserver` (without a window) as a service and manage it from a browser as in step 6.

Every page and setting is described in the **User's guide**.
