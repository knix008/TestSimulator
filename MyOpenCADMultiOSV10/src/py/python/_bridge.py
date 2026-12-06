# The bridge from the Python modules to the program (src/py/host.js): call(op, **args) sends one request and
# waits for its answer. In the app the modules run in a worker and the answer comes from the main window; the
# wait is synchronous for the script (WebAssembly stack switching, or a shared buffer where the page allows one).
import json

import _myapp_host

try:
    from pyodide.ffi import run_sync as _run_sync
except ImportError:  # pragma: no cover - outside Pyodide
    _run_sync = None

# Decoders of tagged values ({"$v": …} → Vector …), filled in by the modules that own the classes.
decoders = {}
# Shape handles Python no longer uses (freed with the next call).
_free = []

# Replay mode (Python on the main thread, no stack switching): a call the program cannot answer at once
# raises Pending; the script then runs again from the start once the answer is here, and every call it
# already made gets its recorded answer instead of running twice (src/py/inline.js).
REPLAY = False
_log = []        # [(op, args text, answer text)] of this run, in call order
_pos = 0         # calls answered so far in this attempt
_waiting = None  # (op, args text, log position) of the call whose answer is awaited


class Pending(BaseException):
    """The program answers this call later (replay mode); not an error a script should catch."""


def begin():
    """A new attempt of the same run: answers come from the log first."""
    global _pos, _waiting
    _pos = 0
    _waiting = None
    del _free[:]


def feed(answer):
    """The awaited call's answer arrived: it joins the log where the call was made (the next attempt reads it there)."""
    global _waiting
    op, text, at = _waiting
    _log.insert(at, (op, text, answer))
    _waiting = None


def finish():
    """The run is over: the next run starts with an empty log."""
    global _pos, _waiting
    del _log[:]
    _pos = 0
    _waiting = None


def replaying():
    """True while an attempt is still going over calls an earlier attempt made (its output is not shown again)."""
    return REPLAY and _pos < len(_log)


def waiting():
    return _waiting is not None


class HostError(RuntimeError):
    pass


_KINDS = {
    'ValueError': ValueError, 'TypeError': TypeError, 'NameError': NameError, 'IndexError': IndexError,
    'AttributeError': AttributeError, 'NotImplementedError': NotImplementedError, 'ReferenceError': ReferenceError,
    'KeyError': KeyError, 'RuntimeError': HostError,
}


def _encode(value):
    to = getattr(value, '_to_host', None)
    if to is not None:
        return to()
    if isinstance(value, (set, frozenset)):
        return list(value)
    raise TypeError(f'cannot pass {type(value).__name__} to the document')


def decode(value):
    if isinstance(value, list):
        return [decode(v) for v in value]
    if isinstance(value, dict):
        if len(value) <= 2:
            for tag, fn in decoders.items():
                if tag in value:
                    return fn(value)
        return {k: decode(v) for k, v in value.items()}
    return value


def _send_replay(op, text):
    global _pos, _waiting
    if _waiting is not None:
        raise Pending()
    # The same call further on in the log: its answer (an attempt may skip calls an earlier one made, when a
    # module kept an answer it had).
    for k in range(_pos, len(_log)):
        done, args, answer = _log[k]
        if done == op and args == text:
            _pos = k + 1
            return json.loads(answer)
    # A call no attempt made yet: it runs now and joins the log here.
    res = _myapp_host.call(op, text)
    if isinstance(res, str):
        _log.insert(_pos, (op, text, res))
        _pos += 1
        return json.loads(res)
    _waiting = (op, text, _pos)
    raise Pending()


def _send(op, args):
    text = json.dumps(args, default=_encode)
    if REPLAY:
        return _send_replay(op, text)
    res = _myapp_host.call(op, text)
    if not isinstance(res, str):
        if _run_sync is None:
            raise HostError('this Python runtime cannot wait for the program')
        res = _run_sync(res)
    return json.loads(res)


def call(op, **args):
    """Calls the program and returns its answer (decoded); raises the error it reports."""
    if _free:
        ids = list(_free)
        del _free[:]
        _send('shape.free', {'ids': ids})
    data = _send(op, args)
    if data.get('ok'):
        return decode(data.get('value'))
    kind = _KINDS.get(data.get('kind'), HostError)
    raise kind(data.get('error') or 'error')


def free_shape(sid):
    # In replay mode a later attempt gets the same handles again: they stay until Python restarts.
    if not REPLAY:
        _free.append(sid)
