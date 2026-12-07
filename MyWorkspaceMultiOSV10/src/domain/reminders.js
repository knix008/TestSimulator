// Due-date reminders: the person an issue is assigned to hears once when it is due tomorrow or today, and once
// when it goes overdue. Like filter subscriptions, a person's own program sends their reminders while it is
// open; the issue remembers which due date each reminder was for, so moving the due date reminds again.

import { participatesIn } from './permissions.js';
import { isDoneStatus } from './reports.js';
import { inboxPush } from './notices.js';
import { canSeeIssue } from './security.js';

/** The local calendar day of a time or a date text, as yyyy-mm-dd. */
function dayKey(value) {
  const at = typeof value === 'number' ? new Date(value) : new Date(String(value).length <= 10 ? `${value}T00:00:00` : value);
  if (Number.isNaN(at.getTime())) return '';
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;
}

/** 'soon' when due today or tomorrow, 'overdue' when the due day has passed, else ''. */
export function dueState(issue, now = Date.now()) {
  if (!issue?.due) return '';
  const due = dayKey(issue.due);
  if (!due) return '';
  const today = dayKey(now);
  const tomorrow = dayKey(now + 86400000);
  if (due < today) return 'overdue';
  if (due === today || due === tomorrow) return 'soon';
  return '';
}

/** Sends this person's due reminders. Returns how many went out. */
export function runDueReminders(ws, userId, now = Date.now()) {
  let sent = 0;
  for (const project of ws.projects || []) {
    if (project.archived || !participatesIn(ws, project, userId)) continue;
    for (const issue of project.issues || []) {
      if (issue.archived || issue.assigneeId !== userId || isDoneStatus(project, issue.statusId)) continue;
      const state = dueState(issue, now);
      if (!state || !canSeeIssue(ws, project, issue, userId)) continue;
      issue.reminded = issue.reminded && typeof issue.reminded === 'object' ? issue.reminded : {};
      const mark = `${state}:${dayKey(issue.due)}`;
      if (issue.reminded[userId] === mark) continue;
      issue.reminded[userId] = mark;
      inboxPush(ws, [userId], {
        actorId: '', kind: state === 'overdue' ? 'overdue' : 'due-soon',
        issueId: issue.id, issueKey: issue.key, projectId: project.id, due: dayKey(issue.due), summary: issue.summary,
      });
      sent += 1;
    }
  }
  return sent;
}
