# MyVNCServer Tutorial

This tutorial walks through sharing the screen for the first time, keeping it safe and managing it from another computer. It takes about 30 minutes. Without a second computer, a browser on this computer can act as the viewer.

Every setting and menu is described in the [user's guide](UsersGuide.en.md).

## 1. Start the program

After installing, start **MyVNCServer**; the start page opens. The server is already running, and its card shows:

- whether it runs
- the address to connect to
- the server's identity phrase (six words)

![Start page](images/en/start.png)

At the first start a **Start the tutorial** window opens over the start page. **Start the tutorial** opens this tutorial; **Later** closes the window. Turn off **Offer the tutorial at start** and it no longer opens at the next starts. It opens over the start page only, and **Help › Start the tutorial** brings it back any time.

![Start the tutorial](images/en/popup-welcome.png)

The cards on the start page can be dragged and resized. **Home** in the title row goes to the normal window.

## 2. Set a password

Without a password nobody can log in.

1. Choose **Tools › Set the password…**.
2. Enter the password twice and press **OK**.

![Setting the password](images/en/popup-password.png)

If some people should only watch, make a second password with **Tools › Set the view-only password…**. Viewers that log in with it cannot use the mouse or keyboard.

> Only the first 8 characters of a classic VNC password count. For longer passwords, use the user accounts of step 8.

## 3. Find the address

Open **View › Dashboard**. The **Addresses to connect to** card shows this computer's address and port, for example `192.168.0.25:5900`. Copy it with the button next to it and give it to the other person.

![Dashboard](images/en/page-dashboard.png)

The server in the picture is set to **Only this computer**, so it shows `127.0.0.1`; normally the computer's network addresses appear.

The **Checks** list shows what to fix, for example when encryption is off.

## 4. Connect with a browser

1. Choose **Tools › Open the web viewer**. On another computer, open `http://192.168.0.25:5800/` in its browser instead.
2. Enter the password from step 2 and press **Connect**.

![Browser viewer password](images/en/viewer-password.png)

The shared screen appears, and the mouse and keyboard control it. The toolbar at the top has Ctrl+Alt+Del, Send keys, Quality, Fit to window, Full screen, Clipboard, Chat and Files. On an `http://` page the viewer encrypts the session with RSA-AES by itself; the status bar shows a lock.

![Browser viewer](images/en/viewer.png)

With an installed VNC viewer, enter the address and port, for example `192.168.0.25::5900`.

## 5. Watch the connections

In the server's window, open **View › Clients**. Each viewer's row shows its address, security type, encoding, frames per second and traffic. Pick a row to see its details and permissions on the right.

![Clients](images/en/page-clients.png)

Three buttons end each row:

- **Make view-only:** stops this viewer from controlling.
- **Chat:** talks with this viewer.
- **Disconnect:** sends this viewer away.

## 6. Chat

1. In the browser viewer, press **Chat** and send a line.
2. In the server's window, press the chat button on the client's row to open the conversation.
3. Write an answer and press **Send**.

![Chat](images/en/popup-chat.png)

The viewer shows the same conversation. To write to every viewer at once, use **Clients › Chat with everyone**.

![Chat on the viewer](images/en/viewer-chat.png)

## 7. Ask before connecting

To let people in only with the approval of the person at this computer:

1. Open **View › Access control**.
2. Turn on **Ask before every connection**.
3. Press **Apply**.

Now this window appears for every viewer that connects:

![Connection request](images/en/popup-query.png)

- **Accept** lets the viewer in.
- **View only** lets it in for watching only.
- **Reject** sends it away.

When time runs out, **When nobody answers** decides.

## 8. Make user accounts

When several people use the server, give each one an account and permissions.

1. Open **View › Users**.
2. **Add a user** with a name and a password.
3. Choose each user's permissions: see the screen, keyboard, mouse, clipboard, file transfer, chat.
4. On **View › Security**, set **Login method** to **User accounts** and press **Apply**.

![Users](images/en/page-users.png)

Logging in with a user account needs a viewer that can send a user name, for example one with VeNCrypt Plain or RSA-AES. The browser viewer can: it asks for the user name and password and signs in over RSA-AES.

## 9. Allow and block by address

1. On **View › Access control**, press **Add a rule**.
2. Make one rule per address range, for example:
   - `192.168.0.0/24` → Allow
   - `10.8.0.0/16` → Ask
3. Set **Addresses no rule matches** to **Refuse**.
4. Press **Apply**.

![Access control](images/en/page-access.png)

Enter an address in **Tools › Test an address** to see which rule applies.

## 10. Manage from another computer

1. Set an admin password with **Tools › Set the admin password…**. Make it different from the VNC password.
2. On **View › Web**, turn on **Browser admin console** and press **Apply**.
3. On another computer, open `http://192.168.0.25:5800/admin/` and log in with the admin password.

![Web](images/en/page-web.png)

The browser shows the same window as this one. You can stop the server, change settings and chat with viewers.

## 11. Start when you log in

On **View › Start-up**, turn on **Start when I log in**. From the next login the server starts in the tray without a window; click the tray icon to open the window.

![Start-up](images/en/page-startup.png)

On a server without a monitor, use the window-less server:

```
myvncserver --password PASSWORD --admin-password ADMINPW --web-admin
```

## Next steps

- To connect across the internet, set **Encryption** on the **Security** page to **Always encrypt**.
- If the router cannot be changed, try **Clients › Connect to a listening viewer** (reverse connection).
- To share one monitor or part of the screen, see **Screen** and **Share only a rectangle** on the **Display** page.
- Every setting is described in the [user's guide](UsersGuide.en.md).
