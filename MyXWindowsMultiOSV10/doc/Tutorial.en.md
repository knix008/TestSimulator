# MyXWindows tutorial

You will open X programs as windows of this computer. Steps 1 and 2 need no other computer. From step 3 on you need a Linux or UNIX computer and an SSH account on it. Every setting is explained in the [user's guide](UsersGuide.en.md).

## 1. Check that the server is running

Start **MyXWindows**: its X server starts with it. There is nothing else to start.

![Start page](images/en/start.png)

Look at two things on the **X server** card of the start page.

- It says **Running**.
- The number after `:` in the DISPLAY value. This is the display number, usually `0`.

> The pictures were taken with display 60. The **Connect a program** page of the app shows the commands for your own number, ready to copy.

## 2. Open one of the apps inside

Press **Terminal** or **Clock** under **Open now** on the start page. These apps are X programs as well: when their window appears, the server works. They are also in **Programs › Apps**.

![Apps](images/en/page-apps.png)

## 3. Find another system and open a terminal there

Open **Programs › Find systems**.

![Find systems](images/en/page-systems.png)

1. Check the address range and press **Search**. Computers that accept SSH are listed.
2. Press **Connect** at the system you want and enter your account and password. Leave the choice of what to open on the terminal.
3. The first time, its fingerprint is shown. Trust it if it is the one the administrator gave you.

A terminal of that system opens. Type `xclock &` or `gedit &` in it, and the program appears as a window of this computer. Save the system under a name to open it from the start page next time.

To see its whole desktop, choose the connected system in **Programs › Desktops** and press **Open desktop**.

## 4. Open programs from an SSH window of your own

If you already use an SSH program, keep it. Open **Programs › Connect a program**. The way to prefer is the **SSH tunnel**: it is encrypted and needs no opening in the firewall.

![Connect a program](images/en/page-connect.png)

1. Run the first command in a command window of this computer (PowerShell, for example), with your own account and server for `user@server`. For display 0 it is:

   ```
   ssh -R 6010:127.0.0.1:6000 user@server
   ```

2. In that SSH window, name the display.

   ```
   export DISPLAY=localhost:10
   ```

3. Start a program.

   ```
   xclock &
   ```

The clock appears as a window of this computer. Move it, resize it and minimise it like any other. Try `xterm &` too.

If `xclock` is not found, install it on the server: on Ubuntu and Debian, `sudo apt install x11-apps xterm`.

## 5. See the connected programs

Open **Programs › Programs**. Each connected program is listed with its address, its windows and how long it has been connected.

![Programs](images/en/page-programs.png)

Click a row for its details on the right. **Disconnect** ends a program that no longer answers; what it had not saved is lost.

## 6. Connect directly on the same network

Programs can also connect without SSH. This is not encrypted: use it only on a network you trust.

1. Turn on **Accept other computers** in **View › Display**.
2. In **View › Access control**, press **Add an address** and enter the IP address of the computer that runs the program.
3. Press **Apply**. If programs are connected, choose **Server › Restart** as well: the port is opened then. Allow it if the Windows firewall asks.
4. On the other computer, name this computer's address as the display.

   ```
   export DISPLAY=192.168.0.25:0
   xclock &
   ```

![Access control](images/en/page-access.png)

Turn **Accept other computers** off again when you are done.

## 7. Finish

The window's close button only hides the window. The server keeps running in the tray, and so do the programs you opened. To end everything, choose Exit in the tray menu or **Server › Exit**.
