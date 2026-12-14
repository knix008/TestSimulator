# MyNetMeetingServer Tutorial

In about 30 minutes you run the server, join a meeting from another computer, make the server safe and manage it from a browser. You need a computer to run the server, a computer to join from (it may be the same one), and the MyNetMeetingClient app on it.

## Step 1 — Run the server

1. Start **MyNetMeetingServer**. The server starts with the program.
2. The start screen's **Server** card shows **Running** and the **Join at** address.

![The start screen](images/en/start.webp)

3. Press **Open the dashboard**. The **Addresses to join at** card has a join address for each of this computer's network addresses. Copy the one other computers will use (e.g. `https://192.168.0.10:47800/`) with its copy button.

![Dashboard](images/en/dashboard.webp)

> If the dashboard's **Checks** say "Only this computer can connect", press Fix, turn **Listen on every address** on in the **Server** page and press **Apply**. Allow the program if the system's firewall asks.

## Step 2 — Join a meeting

1. On the other computer open the MyNetMeetingClient app and add the server's address. When the app shows the server's certificate fingerprint, check it against the dashboard's. On the same network the app's server search finds the server at once.
2. Start a **New meeting** in the app.
3. In the server's window open **Meetings** in the left panel. The meeting is there; choose its row to see the meeting and its people in the right panel.

![Meetings](images/en/meetings.webp)

4. When a second person comes in by the join link they appear in the people table. Try **Remove** on one person, then **End the meeting**.
5. The **History** page now has the meeting. **Save the attendance (CSV)** saves who came and left, and when.

![History](images/en/history.webp)

## Step 3 — Make the server safe

1. Open **Security** in the left panel.
2. Press **Set…** on **Admin password** and type the same password twice. It logs in to the browser admin console.

![Admin password](images/en/admin-password.webp)

3. To stop just anyone starting meetings, set **Who may start meetings** to **Those with the password**, press **Apply**, then set the **Meeting creation password**.
4. With a certificate from an authority, **Import a certificate…** takes the PEM certificate and its private key. Without one, the server's own certificate still encrypts everything.

![Security](images/en/security.webp)

## Step 4 — Limits and storage

1. In **Limits** set the most people per meeting, meetings at once and the longest meeting. Number fields change with − and +, or type a number and press Enter.
2. In **Storage** set how long chat files and recordings are kept and the most space recordings may take.
3. Press **Apply** (Ctrl+S). **Applied** at the foot of the page means the server has the change. **Revert** throws a mistake away; **Defaults for this page** puts the first values back.

![Limits](images/en/limits.webp)

## Step 5 — Beyond the office network (optional)

- Where clients cannot reach each other directly (company firewalls, mobile networks), add a TURN relay in the **Network** page.
- To let people join by phone, turn the SIP port on in the **Phone** page; behind NAT, enter the public IP and an RTP port range and forward those ports to this computer on the router. A real phone number comes from a SIP trunk provider.
- For AI summaries, enter the service address, model and key in the **AI** page and press **Try the AI service**.

![Phone](images/en/phone.webp)

## Step 6 — Manage from a browser

1. On another computer on the network open `https://<server address>:47800/admin/` in a browser.
2. If the browser warns about the certificate the first time, check the fingerprint against the dashboard's and go on.
3. Log in with the admin password from step 3.

![Log in](images/en/login.webp)

The same pages open as in the window, and settings changed here reach the server at once. **Log out** when you are done.

## Step 7 — Keep it running

1. In the **Start-up** page turn **Start with the computer** on. When you sign in, the program starts in the tray with the server running.
2. Closing the window puts it in the tray. The tray icon's menu opens the window again, stops the server or exits: Exit in the tray menu is the only way to end the program.

![Start-up](images/en/startup.webp)

On a server computer without a desktop session, run `mymeetserver` (without a window) as a service and manage it from a browser as in step 6.

Every page and setting is described in the **User's guide**.
