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


def _send(op, args):
    text = json.dumps(args, default=_encode)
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
    _free.append(sid)
