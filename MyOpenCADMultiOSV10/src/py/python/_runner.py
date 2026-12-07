# Runs console lines, macro files and add-on scripts; tab completion and "is this input complete?" for the
# console. The JavaScript side (src/py/runtime.js) calls these; answers are JSON text.
import ast
import builtins
import codeop
import json
import keyword
import linecache
import sys
import traceback

VERSION = ['1', '0', '0']
MACRO_DIR = ''
NS = {}
_API = '/myapp/'


def setup(version='1.0.0', macro_dir=''):
    global VERSION, MACRO_DIR
    VERSION = str(version).split('.') + ['']
    MACRO_DIR = macro_dir
    reset()


def reset():
    """A fresh console namespace with the modules imported."""
    import App, Gui, Part, Sketcher, Mesh, Draft, Spreadsheet, Units
    NS.clear()
    NS.update({'__name__': '__main__', '__builtins__': builtins, 'App': App, 'Gui': Gui, 'Part': Part, 'Sketcher': Sketcher, 'Mesh': Mesh,
               'Draft': Draft, 'Spreadsheet': Spreadsheet, 'Units': Units, 'Vector': App.Vector, 'Placement': App.Placement,
               'Rotation': App.Rotation, 'Matrix': App.Matrix})


def configure(macro_dir=None):
    global MACRO_DIR
    if macro_dir is not None:
        MACRO_DIR = macro_dir


def _remember(src, filename):
    linecache.cache[filename] = (len(src), None, src.splitlines(True), filename)


def _format(exc):
    """The traceback of the script's own lines (not the bridge's), with line numbers and the source line."""
    te = traceback.TracebackException.from_exception(exc)
    frames = [f for f in te.stack if _API not in (f.filename or '') and '/lib/python' not in (f.filename or '') and '_pyodide' not in (f.filename or '')
              and not (f.filename or '').endswith('_runner.py')]
    te.stack = traceback.StackSummary.from_list(frames)
    return ''.join(te.format()).rstrip('\n')


_HIDDEN = {'App', 'Gui', 'Part', 'Sketcher', 'Mesh', 'Draft', 'Spreadsheet', 'Units', 'Vector', 'Placement', 'Rotation', 'Matrix'}


def _short(value):
    try:
        text = repr(value)
    except BaseException:  # noqa: BLE001 - a value that cannot show itself
        text = '<?>'
    return text if len(text) <= 160 else text[:157] + '...'


class _Debugger:
    """The macro debugger: stops at breakpoints and steps line by line in the macro's own file. At each stop it
    asks the program (debug.pause) what to do: continue, into (the next line anywhere in the macro), over (the
    next line in this function or its caller), out (the next line in a caller) or stop."""

    def __init__(self, filename, breakpoints, step):
        self.filename = filename
        self.breakpoints = set(int(b) for b in breakpoints)
        self.mode = 'into' if step else 'continue'
        self.target = 0

    def depth(self, frame):
        d = 0
        while frame is not None:
            if frame.f_code.co_filename == self.filename:
                d += 1
            frame = frame.f_back
        return d

    def trace(self, frame, event, arg):
        if frame.f_code.co_filename != self.filename:
            return None
        return self.local

    def local(self, frame, event, arg):
        if event == 'line':
            line = frame.f_lineno
            d = self.depth(frame)
            if (line in self.breakpoints or self.mode == 'into' or (self.mode == 'over' and d <= self.target)
                    or (self.mode == 'out' and d < self.target)):
                self.pause(frame, line, d)
        return self.local

    def pause(self, frame, line, d):
        import _bridge
        names = {}
        for k, v in list(frame.f_locals.items()):
            if k.startswith('__') or k in _HIDDEN or type(v).__name__ in ('module', 'function', 'type', 'builtin_function_or_method'):
                continue
            names[k] = _short(v)
            if len(names) >= 60:
                break
        where = frame.f_code.co_name
        answer = _bridge.call('debug.pause', file=self.filename, line=line, depth=d, where=where, vars=names) or {}
        if isinstance(answer.get('breakpoints'), list):
            self.breakpoints = set(int(b) for b in answer['breakpoints'])
        action = answer.get('action') or 'continue'
        if action == 'stop':
            sys.settrace(None)
            raise KeyboardInterrupt
        self.mode = action
        self.target = d


def run(src, filename='<console>', mode='exec', fresh=False, debug=None):
    """Runs source text. mode 'console': like the interactive prompt (the last expression's value is printed).
    fresh: a namespace of its own (macro files), with __file__ set. debug: JSON text {breakpoints: [lines],
    step: bool} runs it under the debugger (src/py/app-python.js answers each stop)."""
    import _bridge
    _remember(src, filename)
    debugger = None
    if debug:
        spec = json.loads(debug)
        debugger = _Debugger(filename, spec.get('breakpoints') or [], bool(spec.get('step')))
    ns = NS
    if fresh:
        ns = dict(NS)
        ns['__name__'] = '__main__'
        ns['__file__'] = filename
    elif _bridge.REPLAY:
        # Replay mode runs a line again after a wait: work on a copy, kept when the run is over.
        ns = dict(NS)
    try:
        tree = ast.parse(src, filename, 'exec')
        last = None
        if mode == 'console' and tree.body and isinstance(tree.body[-1], ast.Expr):
            last = ast.Expression(tree.body.pop().value)
        code = compile(tree, filename, 'exec')
        if debugger is not None:
            sys.settrace(debugger.trace)
            try:
                exec(code, ns)
            finally:
                sys.settrace(None)
        else:
            exec(code, ns)
        if last is not None:
            value = eval(compile(last, filename, 'eval'), ns)
            if _bridge.waiting():
                raise _bridge.Pending()
            if value is not None:
                builtins._ = value
                print(repr(value))
        if _bridge.waiting():
            raise _bridge.Pending()
        out = json.dumps({'ok': True})
    except _bridge.Pending:
        raise
    except SystemExit:
        out = json.dumps({'ok': True})
    except KeyboardInterrupt:
        out = json.dumps({'ok': False, 'error': 'KeyboardInterrupt', 'stopped': True})
    except BaseException as exc:  # noqa: BLE001 - every script error goes to the console
        if _bridge.waiting():
            raise _bridge.Pending() from None
        out = json.dumps({'ok': False, 'error': _format(exc)})
    finally:
        sys.stdout.flush()
        sys.stderr.flush()
    if ns is not NS and not fresh:
        NS.clear()
        NS.update(ns)
    return out


class _Quiet:
    """sys.stdout / sys.stderr in replay mode: what an attempt prints again is not shown twice."""

    def __init__(self, stream):
        self._stream = stream

    def write(self, text):
        import _bridge
        if _bridge.replaying():
            return len(text)
        return self._stream.write(text)

    def flush(self):
        return self._stream.flush()

    def __getattr__(self, name):
        return getattr(self._stream, name)


def replay_mode():
    """Python runs on the main thread without stack switching (src/py/inline.js)."""
    import _bridge
    if _bridge.REPLAY:
        return
    _bridge.REPLAY = True
    sys.stdout = _Quiet(sys.stdout)
    sys.stderr = _Quiet(sys.stderr)


def attempt(name, *args):
    """One attempt of run / complete / invoke in replay mode: {"pending": true} when the program answers a
    call later (JavaScript waits for it, feeds it and tries again), else {"value": the function's answer}."""
    import _bridge
    _bridge.begin()
    try:
        value = globals()[name](*args)
    except _bridge.Pending:
        return json.dumps({'pending': True})
    if _bridge.waiting():
        return json.dumps({'pending': True})
    _bridge.finish()
    return json.dumps({'value': value})


def abandon():
    """A run given up (Stop) in replay mode."""
    import _bridge
    _bridge.finish()


def is_complete(src):
    """False while the interactive prompt would wait for more lines (an open block or bracket)."""
    try:
        return codeop.compile_command(src, '<console>', 'single') is not None
    except (SyntaxError, ValueError, OverflowError):
        # Several statements pasted at once, or a real error: run it (the error shows then).
        try:
            return codeop.compile_command(src + '\n', '<console>', 'exec') is not None
        except (SyntaxError, ValueError, OverflowError):
            return True


def complete(text):
    """Completions of the name or attribute path at the end of `text`: [full candidates]."""
    import re
    m = re.search(r'([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*\.?)$', text)
    if not m:
        return json.dumps([])
    word = m.group(1)
    if '.' in word:
        head, _, prefix = word.rpartition('.')
        try:
            obj = eval(head, NS)
        except Exception:
            return json.dumps([])
        try:
            names = dir(obj)
        except Exception:
            names = []
        out = sorted({f'{head}.{n}' for n in names if n.startswith(prefix) and (prefix.startswith('_') or not n.startswith('_'))})
    else:
        names = set(NS) | set(dir(builtins)) | set(keyword.kwlist)
        out = sorted(n for n in names if n.startswith(word) and not n.startswith('__'))
    return json.dumps(out[:200])


def invoke(name):
    """Runs an add-on command's Activated() (Gui.addCommand)."""
    import Gui
    try:
        Gui._invoke(name)
        return json.dumps({'ok': True})
    except BaseException as exc:  # noqa: BLE001
        import _bridge
        if isinstance(exc, _bridge.Pending) or _bridge.waiting():
            raise _bridge.Pending() from None
        return json.dumps({'ok': False, 'error': _format(exc)})
