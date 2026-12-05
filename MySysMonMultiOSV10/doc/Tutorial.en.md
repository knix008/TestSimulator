# MySysMon Tutorial

This tutorial takes about fifteen minutes and walks through MySysMon's main features in order. Installation and every setting are covered in the [User's Guide](UsersGuide.en.md). 한국어: [Tutorial.md](Tutorial.md)

## Step 1: Read the first screen

1. Start MySysMon. A small window opens, and a gauge icon appears in the system tray.
2. The window shows **CPU** in large type. The gauge and the number are the current CPU use. The line below gives the core count and the clock speed.
3. The small chart at the bottom is recent history. A new point is added every two seconds.
4. Hover over the tray icon. Even with the window hidden, it shows CPU and memory use.

> Gauge colours: green = normal, amber = near the alert line, red = past it, grey = no value.

## Step 2: Move through the metrics

1. Click the value once. It moves to **Memory**, which shows how much is used out of the total.
2. Keep clicking: Disk space, Network, Disk I/O and Battery, then back to CPU.
3. The ‹ › arrows on either side move back and forward too.

## Step 3: Open the panels

1. Press the first button at the top (**Cores**). The CPU cores panel opens beside the window, with a bar for each core.
2. Press **Processes**. The programs using the most CPU are at the top. Click the **Memory** heading to put the largest memory users first.
3. Try **Disks**, **Network** and **System** as well. An open panel keeps updating with each new reading.
4. Resize a panel by dragging its bottom-right corner. Close it with its close button.

## Step 4: Add and remove metrics

1. Press ⚙ (Settings) at the top right and open the **Metrics** tab.
2. Choose **Temperature** in the **Metric** list and press **Add**. "Added Temperature." shows briefly at the bottom of the window, and Temperature joins the list.
3. Press the trash button on the **Battery** row to remove it. On a desktop computer without a battery the window looks tidier without it.
4. Drag the handle on the right of a row to change the order. Metrics are shown from the top of the list down.
5. Press **OK**. The list stays the same at the next start.

> While Settings is open your changes show at once, but **Cancel** puts everything back.

## Step 5: See everything at once

1. Set Settings > Metrics > **Window shows** to **Every metric as a list**, then press OK.
2. The window grows to fit the list, with one metric per row showing its value and chart.
3. Switch back to **One metric, large**, and the window returns to its earlier size.

## Step 6: Set an alert line

1. Open the **Alerts** tab in Settings.
2. Use the **decrease** button to bring **CPU use (%)** down to 30, then press OK.
3. When CPU use goes past 30%, the gauge turns red and a notice such as "CPU: 45% — past its alert." appears once at the bottom.
4. When you are done, press Ctrl+Z to put the alert line back.

## Step 7: Open a second window

1. Right-click CPU and choose **Move to a new window**.
2. A small new window opens showing only CPU, and CPU leaves the first window.
3. Drag the new window to a corner of the screen. It opens there at the next start as well.
4. If you no longer need it, right-click the new window and choose **Remove this window**. Press Ctrl+Z in the first window to bring CPU back.

## Step 8: Watch another computer (optional)

Try this if you have a second computer.

1. Copy `mysysmon-web` to that computer and run it:

   ```bash
   mysysmon-web --bind 0.0.0.0 --token abc123
   ```

2. In MySysMon on this computer, open Settings > **Data**.
3. Type `ITS-IP:7878/?token=abc123` under **Computer to watch** and press **Test connection**. "Connected to …" means it worked.
4. Press **OK**. The bottom line of the window shows that computer's address, and the values are now from that computer.
5. Clear the field and press OK to watch this computer again.

## Step 9: View in a browser (optional)

1. Run `mysysmon-web --open` on this computer.
2. The same screen opens in your default browser. This one file is all you need, even on a computer where MySysMon is not installed.

## Step 10: Keep a record

1. Choose **Save current values** from the right-click menu. The current values, recent history and process list are saved to one JSON file.
2. Press Ctrl+P to open the print window. Choose the sections, check the preview, and press **Print**.

## What's next

- Closing the window does not stop the program. It keeps measuring in the tray. To quit, choose **Exit** from the tray menu.
- Change the theme, transparency, background and fonts on the **Appearance** and **Background and font** tabs of Settings.
- See the [User's Guide](UsersGuide.en.md) for the details.
