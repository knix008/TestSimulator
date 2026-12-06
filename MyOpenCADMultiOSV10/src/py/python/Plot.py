# Plot: charts in the active document (the Plot workbench's chart objects), drawn as SVG.
#
#   import Plot
#   Plot.figure('Deflection')
#   Plot.plot([0, 1, 2, 3], [0, 1, 4, 9], name='square', marker='circle')
#   Plot.plot(xs, ys, name='measured', kind='scatter')      # kinds: line scatter bar histogram step area
#   Plot.hist(values, bins=12)
#   Plot.xlabel('x (mm)'); Plot.ylabel('y'); Plot.title('A chart'); Plot.grid(True); Plot.legend(True)
#   Plot.xlim(0, 10); Plot.yscale('log')
#   Plot.save('chart.svg')                                   # .svg or .png
#   Plot.show()                                              # opens the chart's tab
import App
from _bridge import call

__all__ = ['figure', 'plot', 'scatter', 'bar', 'hist', 'step', 'area', 'series', 'title', 'xlabel', 'ylabel', 'grid', 'legend',
           'xlim', 'ylim', 'xscale', 'yscale', 'clear', 'save', 'svg', 'show', 'charts', 'current']

_state = {'chart': None}


def _doc():
    doc = App.ActiveDocument or App.newDocument('Plot')
    return doc._id if hasattr(doc, '_id') else doc.Name


def _call(method, **args):
    return call('plot.call', id=_doc(), method=method, args=args)


def _list(v):
    if v is None:
        return None
    try:
        return [float(x) for x in v]
    except TypeError:
        return [float(v)]


def current():
    """The name of the chart the calls draw into (None before the first)."""
    return _state['chart']


def figure(title=''):
    """Starts a new chart; the next calls draw into it. Returns its name."""
    _state['chart'] = _call('figure', title=str(title))
    return _state['chart']


def plot(x, y=None, name='', kind='line', color='', style=None, width=None, marker=None, markersize=None, bins=None):
    """Adds a series (y over x; with one list, y over 1, 2, 3 …). Returns the series' name."""
    s = _call('plot', chart=_state['chart'], x=_list(x), y=_list(y), name=str(name), kind=str(kind), color=str(color or ''),
              style=style, width=width, marker=marker, markerSize=markersize, bins=bins)
    if _state['chart'] is None:
        _state['chart'] = _call('list')[-1]
    return s


series = plot


def scatter(x, y=None, **kw):
    return plot(x, y, kind='scatter', **kw)


def bar(x, y=None, **kw):
    return plot(x, y, kind='bar', **kw)


def step(x, y=None, **kw):
    return plot(x, y, kind='step', **kw)


def area(x, y=None, **kw):
    return plot(x, y, kind='area', **kw)


def hist(values, bins=10, **kw):
    """A histogram of the values in `bins` equal bins."""
    return plot(None, values, kind='histogram', bins=int(bins), **kw)


def _set(key, value):
    _state['chart'] = _call('set', chart=_state['chart'], key=key, value=value)


def title(text):
    _set('title', str(text))


def xlabel(text):
    _set('xlabel', str(text))


def ylabel(text):
    _set('ylabel', str(text))


def grid(on=True):
    _set('grid', bool(on))


def legend(on=True):
    _set('legend', bool(on))


def xlim(lo=None, hi=None):
    """The X range (no arguments: automatic)."""
    _state['chart'] = _call('limits', chart=_state['chart'], axis='x', min=lo, max=hi)


def ylim(lo=None, hi=None):
    _state['chart'] = _call('limits', chart=_state['chart'], axis='y', min=lo, max=hi)


def xscale(kind='linear'):
    """'linear' or 'log'."""
    _state['chart'] = _call('scale', chart=_state['chart'], axis='x', value=str(kind))


def yscale(kind='linear'):
    _state['chart'] = _call('scale', chart=_state['chart'], axis='y', value=str(kind))


def clear():
    """Removes every series of the chart."""
    _state['chart'] = _call('clear', chart=_state['chart'])


def charts():
    """The names of the document's charts."""
    return _call('list')


def svg(chart=None):
    """The chart as SVG text (after a recompute)."""
    return call('plot.svg', id=_doc(), chart=chart or _state['chart'])


def save(path, chart=None):
    """Saves the chart as .svg or .png."""
    return call('plot.save', id=_doc(), chart=chart or _state['chart'], path=str(path))


def show(chart=None):
    """Opens the chart's tab."""
    call('plot.show', id=_doc(), chart=chart or _state['chart'])
