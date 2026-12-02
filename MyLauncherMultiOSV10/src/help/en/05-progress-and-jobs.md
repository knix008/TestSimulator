# Progress window and jobs

## The progress window

Installing, updating, building, uninstalling and setting up a build tool (a required package) open the **progress window** — a window of its own on the desktop, a window over the page on the web. Jobs that start by themselves (automatic updates) open it too.

![Progress window](images/progress.png)
*Figure: the progress of a build*

| Part | Contents |
|---|---|
| Steps | Build tools · Source · Build · Install · Verify — ✓ when done, a spinner on the running one |
| Current | What happens now (e.g. `node-v24.12.0-win-x64.zip 18 MB / 30 MB`) |
| Progress bar | A percentage when it is known (downloads), moving otherwise |
| Overall bar | Progress over the steps |
| Your step | "Go through the installer window", "Allow the administrator prompt" |
| Log | The last lines |

- **Cancel** stops the job (and the build processes it started).
- **Hide** closes only the window; the job goes on. Follow it in the status bar and the jobs panel.
- A successful job closes the window after a moment; a failed one stays open with its reason.

## The jobs panel

The left of the jobs panel lists the jobs (queued · running · done · failed · cancelled); the right shows the **whole log** of the chosen one.

![Jobs panel](images/jobs-panel.png)
*Figure: the jobs and the live log*

- One job runs at a time; the others wait ("Queued").
- The log follows live; turn **Follow** off to read.
- Header buttons: copy the log · open the log file · cancel · clear finished jobs · fold the panel.
- Drag the top edge to change its height.
- The log files are also kept in the `logs/` folder of the settings folder.

## Notices

A notice appears at the lower right when a job ends: with **Run** after an install or update, with **Log** after a failure.
