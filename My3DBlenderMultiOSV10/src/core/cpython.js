// CPython (Pyodide: CPython compiled to WebAssembly) running scripts over the bpy of python.js. Nothing of bpy is written twice: the
// Python side of the bridge holds handles to the values of the interpreter here, and every attribute, item, call and operator on
// them is done by that interpreter, so `a + b` on two vectors means what it means there. Classes written in CPython (operators,
// panels, menus, nodes, property groups) cross the other way: registering one makes a class there whose methods call back into
// CPython. What CPython has of its own stays its own: the standard library, packages with C extensions (numpy and the like, loaded
// when a script imports them), and pip through micropip.
import { serialize } from './doc.js';
import { PY_PARTS, createPython } from './python.js';

const { PyFloat, flt, PyTuple, tuple, PyDict, PySet, PyClass, PyInstance, native, ClassValue, StaticValue, PropertyValue, PyRaise, raise, ERRORS, Scope, parseExpressionText, str, repr, truthy, toJS, describe } = PY_PARTS;

/** The modules that come from this program; the rest (math, random, json…) are CPython's own. */
export const HOST_MODULES = ['bpy', 'mathutils', 'bmesh', 'nodeitems_utils', 'freestyle'];
const PYID = Symbol('python object');
const PYCLASS = Symbol('python class');

/** The Python half of the bridge, run once as the module _my3d_bridge. */
export const BOOT = String.raw`
import sys, builtins, weakref, inspect, numbers, traceback, importlib.abc, importlib.machinery, types as _types
from pyodide.ffi import to_js
import _my3d_host as _H

_refs = weakref.WeakValueDictionary()
_views = weakref.WeakValueDictionary()
_objs = {}
_ids = {}
_count = [0]

def _keep(o):
    k = _ids.get(id(o))
    if k is None:
        _count[0] += 1
        k = _count[0]
        _ids[id(o)] = k
        _objs[k] = o
    return k

def _error(name, message):
    kind = getattr(builtins, str(name), None)
    if not (isinstance(kind, type) and issubclass(kind, BaseException)):
        raise RuntimeError(str(name) + ': ' + str(message))
    if kind is KeyError:
        raise KeyError(str(message))
    raise kind(str(message))

def _dec(x):
    if x is None or isinstance(x, (bool, int, float, str)):
        return x
    t = x[0]
    if t == 'h':
        return _ref(int(x[1]), x[2])
    if t == 'f':
        return float(x[1])
    if t == 't':
        return tuple(_dec(v) for v in x[1])
    if t == 'S':
        return set(_dec(v) for v in x[1])
    if t == 'p':
        return _objs[int(x[1])]
    if t == 'v':
        return _view(int(x[1]), _objs[int(x[2])])
    if t == 'n':
        return None
    if t == 'e':
        _error(x[1], x[2])
    if t == 'z':
        raise StopIteration
    raise TypeError('a value the bridge does not know: ' + str(t))

def _host_class_of(c):
    return c.__dict__.get('_host_cls') if isinstance(c, type) else None

def _enc(o):
    if o is None:
        return ['n']
    if isinstance(o, (bool, str)):
        return o
    if isinstance(o, int):
        return o
    if isinstance(o, float):
        return ['f', o]
    if isinstance(o, _Ref):
        return ['h', o._id]
    if isinstance(o, _Struct):
        h = o.__dict__.get('_host')
        if h is not None:
            return ['h', h._id]
    if isinstance(o, tuple):
        return ['t', [_enc(v) for v in o]]
    if isinstance(o, list):
        return ['l', [_enc(v) for v in o]]
    if isinstance(o, dict):
        return ['d', [[_enc(k), _enc(v)] for k, v in o.items()]]
    if isinstance(o, (set, frozenset)):
        return ['S', [_enc(v) for v in o]]
    if isinstance(o, slice):
        return ['sl', _enc(o.start), _enc(o.stop), _enc(o.step)]
    if isinstance(o, type) and issubclass(o, _Struct):
        hc = _host_class_of(o)
        if hc is not None:
            return ['h', hc._id]
        return _class(o)
    if isinstance(o, numbers.Integral):
        return int(o)
    if isinstance(o, numbers.Real):
        return ['f', float(o)]
    if hasattr(o, 'tolist') and not isinstance(o, type):
        return _enc(o.tolist())
    return ['p', _keep(o), getattr(o, '__name__', type(o).__name__)]

def _js(o):
    return to_js(_enc(o))

def _back(x):
    return _dec(x)

_SKIP = {'__module__', '__qualname__', '__dict__', '__weakref__', '__annotations__', '__annotate__', '__annotate_func__', '__annotations_cache__', '__firstlineno__', '__static_attributes__', '__classcell__', '__slots__'}

def _class(cls):
    own = [c for c in reversed(cls.__mro__) if c not in (object, _Struct) and _host_class_of(c) is None]
    hosts = [_host_class_of(c) for c in cls.__mro__ if _host_class_of(c) is not None]
    attrs = {}
    notes = {}
    for c in own:
        for name, v in c.__dict__.items():
            if name in _SKIP:
                continue
            attrs[name] = v
        try:
            notes.update(inspect.get_annotations(c))
        except Exception:
            pass
    out = []
    for name, v in attrs.items():
        if isinstance(v, classmethod):
            out.append([name, ['cm', _keep(getattr(cls, name)), name]])
        elif isinstance(v, staticmethod):
            out.append([name, ['sm', _keep(v.__func__), name]])
        elif isinstance(v, property):
            out.append([name, ['pr', _keep(v.fget) if v.fget else 0, _keep(v.fset) if v.fset else 0]])
        elif name == '__doc__' and not isinstance(v, str):
            continue
        else:
            out.append([name, _enc(v)])
    out.append(['__annotations__', ['d', [[k, _enc(v)] for k, v in notes.items()]]])
    return ['k', _keep(cls), cls.__name__, [['h', h._id] for h in hosts], out]

def _call(fn, *args):
    return _dec(fn(*args))

def _ref(i, kind='o'):
    r = _refs.get(i)
    if r is None:
        r = _Ref.__new__(_Ref)
        object.__setattr__(r, '_id', i)
        object.__setattr__(r, '_kind', kind)
        _refs[i] = r
    return r

def _op(text, a, b=None):
    return _dec(_H.op(text, _js(a), _js(b)))

class _Ref:
    __slots__ = ('_id', '_kind', '__weakref__')
    def __getattr__(self, name):
        if name.startswith('__') and name.endswith('__') and name not in ('__name__', '__doc__'):
            raise AttributeError(name)
        return _dec(_H.getattr(self._id, name))
    def __setattr__(self, name, value):
        _dec(_H.setattr(self._id, name, _js(value)))
    def __delattr__(self, name):
        _op('delattr(a, b)', self, name)
    def __call__(self, *args, **kwargs):
        return _dec(_H.call(self._id, to_js([_enc(a) for a in args]), to_js([[k, _enc(v)] for k, v in kwargs.items()])))
    def __getitem__(self, key):
        return _dec(_H.getitem(self._id, _js(key)))
    def __setitem__(self, key, value):
        _dec(_H.setitem(self._id, _js(key), _js(value)))
    def __delitem__(self, key):
        _dec(_H.delitem(self._id, _js(key)))
    def __iter__(self):
        it = _dec(_H.iter(self._id))
        try:
            while True:
                try:
                    v = _dec(_H.next(it))
                except StopIteration:
                    return
                yield v
        finally:
            _H.release(it)
    def __len__(self):
        return _op('len(a)', self)
    def __bool__(self):
        return bool(_dec(_H.truthy(self._id)))
    def __contains__(self, item):
        return bool(_op('b in a', self, item))
    def __repr__(self):
        return _dec(_H.repr(self._id))
    def __str__(self):
        return _dec(_H.str(self._id))
    def __format__(self, spec):
        return format(str(self), spec) if not spec else _op('format(a, b)', self, spec)
    def __hash__(self):
        return hash(('my3d', self._id))
    def __eq__(self, other):
        return bool(_op('a == b', self, other))
    def __ne__(self, other):
        return bool(_op('a != b', self, other))
    def __lt__(self, other):
        return _op('a < b', self, other)
    def __le__(self, other):
        return _op('a <= b', self, other)
    def __gt__(self, other):
        return _op('a > b', self, other)
    def __ge__(self, other):
        return _op('a >= b', self, other)
    def __add__(self, other): return _op('a + b', self, other)
    def __radd__(self, other): return _op('b + a', self, other)
    def __sub__(self, other): return _op('a - b', self, other)
    def __rsub__(self, other): return _op('b - a', self, other)
    def __mul__(self, other): return _op('a * b', self, other)
    def __rmul__(self, other): return _op('b * a', self, other)
    def __matmul__(self, other): return _op('a @ b', self, other)
    def __rmatmul__(self, other): return _op('b @ a', self, other)
    def __truediv__(self, other): return _op('a / b', self, other)
    def __rtruediv__(self, other): return _op('b / a', self, other)
    def __floordiv__(self, other): return _op('a // b', self, other)
    def __mod__(self, other): return _op('a % b', self, other)
    def __pow__(self, other): return _op('a ** b', self, other)
    def __neg__(self): return _op('-a', self)
    def __pos__(self): return self
    def __abs__(self): return _op('abs(a)', self)
    def __float__(self): return float(_op('float(a)', self))
    def __int__(self): return int(_op('int(a)', self))
    def __index__(self): return int(_op('int(a)', self))
    def __enter__(self):
        return _dec(_H.getattr(self._id, '__enter__'))()
    def __exit__(self, *rest):
        return _dec(_H.getattr(self._id, '__exit__'))(*rest)
    def __dir__(self):
        return list(_dec(_H.dir(self._id)))
    def __instancecheck__(self, other):
        return bool(_op('isinstance(b, a)', self, other))
    def __subclasscheck__(self, other):
        return bool(_op('issubclass(b, a)', self, other))
    def __mro_entries__(self, bases):
        if self._kind != 'c':
            raise TypeError('only a class of bpy can be a base class')
        return (_base_for(self),)
    def __del__(self):
        try:
            _H.release(self._id)
        except Exception:
            pass

class _Meta(type):
    def __getattr__(cls, name):
        if name.startswith('__') and name.endswith('__'):
            raise AttributeError(name)
        for c in cls.__mro__:
            hc = c.__dict__.get('_host_cls')
            if hc is not None:
                return getattr(hc, name)
        raise AttributeError(name)

class _Struct(metaclass=_Meta):
    """A class of bpy written in CPython: what it does not have itself is looked up in the instance of the program behind it."""
    def __new__(cls, *args, **kwargs):
        # Made in CPython (NodeCategory('ID', 'Name', items=...)): the instance is one of the program's, of the class registered for cls.
        return _dec(_H.new(_js(cls)))
    def __init__(self, *args, **kwargs):
        _dec(_H.init(self.__dict__['_host']._id, to_js([_enc(a) for a in args]), to_js([[k, _enc(v)] for k, v in kwargs.items()])))
    def __getattr__(self, name):
        h = self.__dict__.get('_host')
        if h is None or (name.startswith('__') and name.endswith('__')):
            raise AttributeError(name)
        return getattr(h, name)
    def __setattr__(self, name, value):
        h = self.__dict__.get('_host')
        if h is None:
            object.__setattr__(self, name, value)
        else:
            setattr(h, name, value)

_bases = {}
def _base_for(ref):
    b = _bases.get(ref._id)
    if b is None:
        b = _Meta(str(_dec(_H.getattr(ref._id, '__name__'))), (_Struct,), {'_host_cls': ref})
        _bases[ref._id] = b
    return b

def _view(i, cls):
    v = _views.get(i)
    if v is None or type(v) is not cls:
        v = object.__new__(cls)
        object.__setattr__(v, '_host', _ref(i))
        _views[i] = v
    return v

def _dispatch(pyid, args, kwargs):
    try:
        f = _objs[int(pyid)]
        a = [_dec(x) for x in args]
        k = {str(p[0]): _dec(p[1]) for p in kwargs}
        return _js(f(*a, **k))
    except BaseException as e:
        return to_js(['e', type(e).__name__, _message(e)])

def _message(e):
    text = str(e)
    if isinstance(e, KeyError) and e.args:
        text = str(e.args[0])
    return text

def _where(e, name):
    if isinstance(e, SyntaxError) and e.filename == name:
        return e.lineno or 0
    line = 0
    for frame in traceback.extract_tb(e.__traceback__):
        if frame.filename == name:
            line = frame.lineno
    return line

def _describe(e, name):
    line = _where(e, name)
    head = type(e).__name__ + (': ' + _message(e) if _message(e) else '')
    return ('line %d: ' % line if line else '') + head

def _fresh(name='__main__'):
    return {'__name__': name, '__builtins__': builtins}

def _run(code, g, name='<script>'):
    try:
        exec(compile(code, name, 'exec'), g)
        return None
    except SystemExit:
        return None
    except BaseException as e:
        return _describe(e, name)
    finally:
        sys.stdout.flush()
        sys.stderr.flush()

def _console(source, g):
    try:
        try:
            code = compile(source, '<console>', 'single')
        except SyntaxError:
            code = compile(source, '<console>', 'exec')
        exec(code, g)
        return None
    except BaseException as e:
        return _describe(e, '<console>')
    finally:
        sys.stdout.flush()
        sys.stderr.flush()

def _imports(code):
    from pyodide.code import find_imports
    try:
        return to_js(find_imports(code))
    except Exception:
        return to_js([])

def _get(g, name):
    v = g.get(name)
    return None if v is None else _js(v)

def _invoke(g, name):
    f = g.get(name)
    if f is None:
        return None
    try:
        f()
        return None
    except BaseException as e:
        return _describe(e, g.get('__file__', '<addon>'))
    finally:
        sys.stdout.flush()

class _Module(_types.ModuleType):
    def __getattr__(self, name):
        if name.startswith('__') and name.endswith('__'):
            raise AttributeError(name)
        return _dec(_H.module(self.__name__, name))
    def __dir__(self):
        return list(_dec(_H.module(self.__name__, '__dir__')))

class _Finder(importlib.abc.MetaPathFinder, importlib.abc.Loader):
    def find_spec(self, name, path, target=None):
        if name.split('.')[0] in _FORWARD:
            return importlib.machinery.ModuleSpec(name, self, is_package=True)
        return None
    def create_module(self, spec):
        m = _Module(spec.name)
        m.__path__ = []
        return m
    def exec_module(self, module):
        _dec(_H.module(module.__name__, None))

_FORWARD = set(str(x) for x in _H.forward())
sys.meta_path.insert(0, _Finder())
`;

/**
 * The runtime over a loaded Pyodide. `pyodide`: what loadPyodide gave. Returns what python.js's setPythonRuntime takes, and more:
 * `prepare(code)` loads the packages a script imports, `pip.install(names)` and `pip.list()` go through micropip.
 */
export function createCPython(pyodide, { name = `CPython ${pyodide.runPython('import sys; sys.version.split()[0]')}` } = {}) {
  // ── handles to values of this side
  const values = new Map();
  const idOf = new Map();
  let next = 0;
  const handle = (v) => {
    let id = idOf.get(v);
    if (id === undefined) { id = ++next; idOf.set(v, id); values.set(id, v); }
    return id;
  };
  const release = (id) => { if (!values.has(id)) return; idOf.delete(values.get(id)); values.delete(id); };
  const pyClassOf = (cls) => { if (!(cls instanceof PyClass)) return 0; if (cls[PYCLASS]) return cls[PYCLASS]; for (const b of cls.bases) { const k = pyClassOf(b); if (k) return k; } return 0; };

  const enc = (v) => {
    if (v === null || v === undefined) return undefined;
    if (typeof v === 'boolean' || typeof v === 'string' || typeof v === 'number' || typeof v === 'bigint') return v;
    if (v instanceof PyFloat) return ['f', v.v];
    if (v instanceof PyTuple) return ['t', v.map(enc)];
    if (v instanceof PySet) return ['S', v.items().map(enc)];
    if (v[PYID]) return ['p', v[PYID]];
    if (v instanceof PyClass && v[PYCLASS]) return ['p', v[PYCLASS]];
    if (v instanceof PyInstance) { const k = pyClassOf(v.cls); if (k) return ['v', handle(v), k]; }
    return ['h', handle(v), v instanceof PyClass ? 'c' : 'o'];
  };
  const foreigners = new Map();
  const foreign = (id, label = 'function') => {
    if (!id) return null;
    let f = foreigners.get(id);
    // A function remembers whose it is: called back later (an add-on's operator, a tree's update), bpy is that script's or add-on's.
    const home = host;
    if (!f) { f = native(String(label), (args, kwargs) => within(home ?? host, sink, () => callPython(id, args, kwargs))); f[PYID] = id; foreigners.set(id, f); }
    return f;
  };
  const shims = new Map();
  const shim = ([, id, label, bases, attrs]) => {
    if (shims.has(id)) return shims.get(id);
    const own = new Map();
    for (const [key, e] of attrs) {
      if (Array.isArray(e) && e[0] === 'cm') { const f = foreign(e[1], e[2]); own.set(key, new ClassValue(native(key, (args, kwargs) => f.fn(args.slice(1), kwargs)))); }
      else if (Array.isArray(e) && e[0] === 'sm') own.set(key, new StaticValue(foreign(e[1], e[2])));
      else if (Array.isArray(e) && e[0] === 'pr') own.set(key, new PropertyValue(foreign(e[1], key), e[2] ? foreign(e[2], key) : null));
      else own.set(key, dec(e));
    }
    const cls = new PyClass(String(label), bases.map(dec), own);
    cls[PYCLASS] = id;
    shims.set(id, cls);
    return cls;
  };
  const dec = (x) => {
    if (x === null || x === undefined) return null;
    if (typeof x !== 'object') return x;
    switch (x[0]) {
      case 'n': return null;
      case 'f': return flt(Number(x[1]));
      case 'h': return values.get(x[1]) ?? null;
      case 't': return tuple(x[1].map(dec));
      case 'l': return x[1].map(dec);
      case 'd': { const d = new PyDict(); for (const [k, v] of x[1]) d.set(dec(k), dec(v)); return d; }
      case 'S': return new PySet(x[1].map(dec));
      case 'p': return foreign(x[1], x[2]);
      case 'k': return shim(x);
      case 'sl': return { slice: true, start: dec(x[1]), stop: dec(x[2]), step: dec(x[3]) };
      case 'e': return raise(ERRORS[x[1]] ? x[1] : 'RuntimeError', ERRORS[x[1]] ? x[2] : `${x[1]}: ${x[2]}`);
      default: return raise('TypeError', `a value the bridge does not know: ${x[0]}`);
    }
  };

  // ── which interpreter of this side answers: the one of the script, console or add-on running now
  let host = null;
  let lastCtx = null;
  // Outside a script, the console or an add-on (handlers, timers, operators of add-ons), what CPython prints goes to the program's log.
  const idle = (line) => lastCtx?.print?.(line);
  let sink = idle;
  const interp = () => (host ??= createPython(lastCtx ?? { doc: null }, (line) => sink(line)));
  const within = (next, print, fn) => {
    const [was, wasSink] = [host, sink];
    host = next;
    sink = print;
    try { return fn(); } finally { host = was ?? next; sink = wasSink; }
  };

  const failure = (e) => {
    if (e instanceof PyRaise) return ['e', e.instance?.cls?.name ?? 'RuntimeError', str(interp(), e.instance)];
    return ['e', 'RuntimeError', e?.message ?? String(e)];
  };
  const guarded = (fn) => (...a) => { try { return fn(...a); } catch (e) { return failure(e); } };
  const parsed = new Map();
  const expression = (text) => { if (!parsed.has(text)) parsed.set(text, parseExpressionText(text, 0)); return parsed.get(text); };
  const call = (fn, args, kw) => interp().call(fn, Array.from(args, dec), kw?.length ? new Map(Array.from(kw, ([k, v]) => [k, dec(v)])) : null);
  const iterators = new Map();
  const moduleOf = (path) => interp().importModule(path);
  const hostSide = {
    forward: () => HOST_MODULES,
    getattr: guarded((id, key) => enc(interp().getAttr(values.get(id), key))),
    setattr: guarded((id, key, v) => { interp().setAttr(values.get(id), key, dec(v)); return undefined; }),
    call: guarded((id, args, kw) => enc(call(values.get(id), args, kw))),
    getitem: guarded((id, key) => enc(interp().getItem(values.get(id), dec(key)))),
    setitem: guarded((id, key, v) => { interp().setItem(values.get(id), dec(key), dec(v)); return undefined; }),
    delitem: guarded((id, key) => { interp().deleteItem(values.get(id), dec(key)); return undefined; }),
    op: guarded((text, a, b) => {
      const scope = new Scope(interp().globals, 'function');
      scope.vars.set('a', dec(a));
      scope.vars.set('b', dec(b));
      return enc(interp().eval(expression(text), scope));
    }),
    new: guarded((cls) => { const shimmed = dec(cls); return enc(new PyInstance(shimmed)); }),
    init: guarded((id, args, kw) => {
      const inst = values.get(id);
      // The __init__ of the program's class it comes from: the CPython ones have run already.
      const own = (c) => { for (const b of c.bases) { const f = b[PYCLASS] ? own(b) : b.lookup?.('__init__'); if (f) return f; } return null; };
      const init = inst instanceof PyInstance ? own(inst.cls) : null;
      if (init) call(init, [inst, ...Array.from(args)].map((x, i) => (i === 0 ? ['h', handle(inst)] : x)), kw);
      return undefined;
    }),
    iter: guarded((id) => { const it = interp().iterate(values.get(id)); const k = handle(it); iterators.set(k, it); return k; }),
    next: guarded((k) => { const r = iterators.get(k)?.next(); if (!r || r.done) { iterators.delete(k); return ['z']; } return enc(r.value); }),
    truthy: guarded((id) => truthy(interp(), values.get(id))),
    str: guarded((id) => str(interp(), values.get(id))),
    repr: guarded((id) => repr(interp(), values.get(id))),
    dir: guarded((id) => { const v = values.get(id); const names = v instanceof PyInstance ? [...v.attrs.keys(), ...classNames(v.cls)] : v instanceof PyClass ? classNames(v) : v && typeof v === 'object' ? Object.keys(v) : []; return ['l', [...new Set(names)].filter((n) => typeof n === 'string' && !n.startsWith('__')).sort()]; }),
    module: guarded((path, key) => {
      const m = moduleOf(path);
      if (key === null || key === undefined) return undefined;
      if (key === '__dir__') return ['l', Object.keys(m).filter((n) => !n.startsWith('_')).sort()];
      return enc(interp().getAttr(m, key));
    }),
    release: (id) => { iterators.delete(id); release(id); },
  };
  const classNames = (cls) => [...cls.attrs.keys(), ...cls.bases.flatMap((b) => (b instanceof PyClass ? classNames(b) : []))];

  pyodide.registerJsModule('_my3d_host', hostSide);
  const bridge = pyodide.runPython(`import sys, types\n_m = types.ModuleType('_my3d_bridge')\nsys.modules['_my3d_bridge'] = _m\nexec(${JSON.stringify(BOOT)}, _m.__dict__)\n_m`);
  const callPython = (id, args, kwargs) => dec(bridge._dispatch(id, args.map(enc), kwargs ? [...kwargs].map(([k, v]) => [k, enc(v)]) : []));
  pyodide.setStdout({ batched: (line) => sink(line) });
  pyodide.setStderr({ batched: (line) => sink(line) });

  const loaded = new Set();
  /** Packages a script imports that CPython does not have yet. */
  const missing = (code) => {
    let names = [];
    try { names = Array.from(bridge._imports(code)); } catch { return []; }
    const known = pyodide.lockfile?.packages ?? {};
    const byImport = new Map();
    for (const [pkg, info] of Object.entries(known)) for (const n of info.imports ?? []) byImport.set(n, pkg);
    return names.map((n) => byImport.get(n.split('.')[0])).filter((p) => p && !loaded.has(p) && !(p in pyodide.loadedPackages));
  };
  const quietly = { messageCallback: () => {}, errorCallback: () => {} };

  const runtime = {
    name,
    pyodide,
    /** Runs a script; the caller keeps undo and redraws. Returns the error in words, or null. */
    exec(ctx, code, print) {
      lastCtx = ctx;
      const need = missing(code);
      if (need.length) return `ModuleNotFoundError: ${need.join(', ')} ${need.length > 1 ? 'are' : 'is'} not loaded yet (prepare the script first)`;
      const own = createPython(ctx, print);
      return within(own, print, () => {
        const g = bridge._fresh();
        try { return bridge._run(code, g) ?? null; } finally { g.destroy(); }
      });
    },
    /** A console that keeps its names between lines. */
    console(ctx) {
      lastCtx = ctx;
      let print = () => {};
      const own = createPython(ctx, (line) => print(line));
      const g = bridge._fresh();
      return {
        exec(source, out) {
          print = out;
          return within(own, out, () => bridge._console(source, g) ?? null);
        },
      };
    },
    /** An add-on: its module runs, and its bl_info, register and unregister come back as python.js's loadPythonAddon gives them. */
    addon(ctx, code, print = () => {}) {
      lastCtx = ctx;
      const need = missing(code);
      if (need.length) throw new Error(`ModuleNotFoundError: ${need.join(', ')} ${need.length > 1 ? 'are' : 'is'} not loaded yet`);
      const own = createPython(ctx, print);
      const g = bridge._fresh('addon');
      g.set('__file__', '<addon>');
      const error = within(own, print, () => bridge._run(code, g, '<addon>'));
      if (error) { g.destroy(); throw new Error(error); }
      const step = (key) => () => { const e = within(own, print, () => bridge._invoke(g, key)); if (e) throw new Error(e); };
      const info = within(own, print, () => dec(bridge._get(g, 'bl_info')));
      return {
        info: info instanceof PyDict ? toJS(info) : {},
        register: step('register'),
        unregister: step('unregister'),
        registered: () => own.modules.bpy.__classes.made,
        drawn: () => own.modules.bpy.__drawn,
        madeNodes: () => own.modules.bpy.__nodes.made,
      };
    },
    missing,
    /** Loads what a script imports from the packages that come with CPython (numpy, scipy…). */
    async prepare(code) {
      const need = missing(code);
      if (!need.length) return [];
      await pyodide.loadPackage(need, quietly);
      need.forEach((p) => loaded.add(p));
      return need;
    },
    pip: {
      /** pip install, through micropip: from the packages that come with CPython, or pure Python wheels from PyPI. */
      async install(names) {
        await pyodide.loadPackage('micropip', quietly);
        const micropip = pyodide.pyimport('micropip');
        try { await micropip.install([names].flat()); } finally { micropip.destroy(); }
      },
      async uninstall(names) {
        await pyodide.loadPackage('micropip', quietly);
        const micropip = pyodide.pyimport('micropip');
        try { micropip.uninstall([names].flat()); } finally { micropip.destroy(); }
      },
      /** [{ name, version, source }] of what is installed. */
      async list() {
        await pyodide.loadPackage('micropip', quietly);
        const text = pyodide.runPython('import micropip, json\njson.dumps([[k, v.version, v.source] for k, v in micropip.list().items()])');
        return JSON.parse(text).map(([n, version, source]) => ({ name: n, version, source })).sort((a, b) => a.name.localeCompare(b.name));
      },
    },
    /** The document as text: for a caller that wants to put it back after a failed script (python.js does it itself). */
    snapshot: (ctx) => serialize(ctx.doc),
    describe,
  };
  return runtime;
}
