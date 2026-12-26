# Tutorial

Once through everything, without hardware: a virtual terminal with four doors, a new person, a walk through a door, and finding what happened.

## 1. Start

Open the program and sign in with the name `admin` and the password `admin`. Both can be changed later: **Change my account** in the account menu at the top right.

![The first page](images/en/start.webp)

The monitor is empty. Press **Add examples**.

![An empty monitor](images/en/empty.webp)

Eight people, a virtual terminal and two weeks of events come in. A few seconds later **Terminals online** at the top says `1/1`.

![Monitor](images/en/monitor.webp)

## 2. Walk through a door

1. Open **Terminals** at the left.
2. Press **Try to enter** on the virtual terminal.
3. Choose `Leo Lee` and `Main door`, then **Try**. The answer is **Let in**.
4. Now choose `Somebody unknown`. The door stays shut.

![Try to enter](images/en/tap.webp)

The terminal decides, not the server. The server sends in advance who may enter when, and receives what happened.

Back on the monitor the event is at the top.

## 3. Add a person

1. In **People** press **New person**.
2. Enter a name, the number `2001`, a department and a card number.
3. Tick the access group `Everybody` and **Save**.

![A person](images/en/person.webp)

A face photo comes from a file or this computer's camera, once consent is ticked.

Try the new person at the **Server room**. The group `Everybody` does not include it, so the terminal refuses.

## 4. Doors and times

Open **Access**: groups at the left, schedules at the right.

![Access](images/en/access.webp)

1. Press **New schedule** and name it `Night shift`.
2. Change Monday's span to `22:00 – 23:59`, copy it to every day, and save.
3. Make a **New group**, tick `Server room` and choose the schedule `Night shift`.
4. Add the person of step 3 to this group.

Now that person enters the server room only from ten at night. By day the terminal refuses, and the event says **Outside the permitted hours**.

![A schedule](images/en/schedule.webp)

A shift past midnight needs two spans: `22:00 – 23:59` and `00:00 – 06:00`.

## 5. Add a camera

In the desktop program open **Cameras** and press **Use this computer's webcam**. That starts the camera program and connects to it.

In the web version connect by hand:

1. Start **MyOfficeStation Camera**. It shows the webcam at once. Without a webcam choose the test picture instead.
2. In **Cameras** press **Add camera**.
3. Copy the address from **ONVIF** in the camera window, and enter the user name `admin` and the password `admin`.

![The camera program](images/en/camera-window.webp)

![Cameras](images/en/cameras.webp)

On the monitor open the **door settings** of `Main door` and choose this camera. Walk through the main door again and click the event: there is a picture of that moment.

![An event](images/en/event.webp)

## 6. Enter with your face

1. At the top right of the camera window choose **Face terminal**.
2. Press **Register a face**, enter a name, tick the consent and press **Start**. Look at the screen and stand still for a moment.
3. Step out of the picture and back. A green greeting below it means that you were recognised.

![Registering a face](images/en/face-register.webp)

Now connect it to the server.

1. In the camera window tick **Work as a terminal of a MyOfficeStation server**.
2. In MyOfficeStation open **Terminals**, find the same serial number and approve it. The camera window shows `Connected`.
3. Under **Access** make a group with the door of the new terminal, and under **People** give that group to the person you registered.
4. Stand before the camera again: the entry appears on the **Monitor**.

When you are done choose **IP camera** again. The camera connected before comes back.

## 7. Find events

In **Events** set the result to `Denied`. **Working days** shows the first and last entry of each day.

![Working days](images/en/days.webp)

## 8. Ask

Press **Ask AI** and ask:

- Entries per door in the last 14 days
- People of Development
- Denied entries yesterday

![The chat](images/en/chat.webp)

The button below an answer opens the view with the same filters. No AI service is needed.

## 9. A real terminal

Enter the address and port shown by **How to connect** at the device. It appears as **Waiting**. Compare the serial number, then approve.

![How to connect](images/en/connect.webp)

Try it on a desk before it goes to a door: does the door open, is somebody without permission refused, is the time right, does it work with the network cable pulled? The way out in an emergency must always be the task of the door's hardware.

The user's guide explains everything in more detail.
