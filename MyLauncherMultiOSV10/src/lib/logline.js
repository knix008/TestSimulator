// How a log line is coloured. Build tools (cargo, npm, git, dotnet …) write their progress to stderr, so the
// stream alone says nothing: only a line that reads like an error is red, a warning is yellow, other stderr
// output is dimmed, the commands MyLauncher runs ($ …) use the accent and finished steps (✔ / ──) are green.
const ERROR = /(^|\W)(error|errors|err!|fatal|failed|failure|panicked|exception|traceback|cannot find|not found|denied|refused)(\W|$)|^✘|^\s*E\d{3,}\b|error\[E\d+\]/i;
const WARN = /(^|\W)(warn|warning|warnings|deprecated)(\W|$)|^■/i;

export function lineKind(text, stream) {
  const s = String(text || '');
  if (/^\$ /.test(s)) return 'cmd';
  if (/^(✔|──)/.test(s)) return 'ok';
  if (/^(0 errors?|no errors?)\b/i.test(s.trim())) return stream === 'err' ? 'dim' : 'plain';
  if (ERROR.test(s)) return 'error';
  if (WARN.test(s)) return 'warn';
  return stream === 'err' ? 'dim' : 'plain';
}
