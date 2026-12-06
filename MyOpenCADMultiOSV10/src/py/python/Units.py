# Units and quantities: lengths are kept in millimetres and angles in degrees, like the rest of the program.
# A Quantity is a float (its value in those units) that also knows its unit: obj.Length + 5 works, and
# obj.Length.Value, .Unit, .UserString and .getValueAs('cm') give the details.
import re

LENGTH = {'nm': 1e-6, 'um': 1e-3, 'µm': 1e-3, 'mm': 1.0, 'cm': 10.0, 'dm': 100.0, 'm': 1000.0, 'km': 1e6,
          'in': 25.4, '"': 25.4, 'ft': 304.8, "'": 304.8, 'yd': 914.4, 'mi': 1609344.0, 'thou': 0.0254, 'mil': 0.0254}
ANGLE = {'deg': 1.0, '°': 1.0, 'rad': 57.29577951308232, 'gon': 0.9, 'grad': 0.9}
AREA = {'mm^2': 1.0, 'cm^2': 100.0, 'm^2': 1e6}
VOLUME = {'mm^3': 1.0, 'cm^3': 1000.0, 'm^3': 1e9, 'l': 1e6}
OTHER = {'kg': ('Mass', 1.0), 'g': ('Mass', 1e-3), 'N': ('Force', 1.0), 'kN': ('Force', 1000.0), 'MPa': ('Pressure', 1.0), 'Pa': ('Pressure', 1e-6), 's': ('Time', 1.0)}

_TOKEN = re.compile(r"\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)\s*([A-Za-zµ°\"'^0-9]*)")


def _base(unit):
    """(kind, factor to the base unit) of a unit name."""
    if unit in ('', None):
        return ('', 1.0)
    if unit in LENGTH:
        return ('Length', LENGTH[unit])
    if unit in ANGLE:
        return ('Angle', ANGLE[unit])
    if unit in AREA:
        return ('Area', AREA[unit])
    if unit in VOLUME:
        return ('Volume', VOLUME[unit])
    if unit in OTHER:
        return OTHER[unit]
    raise ValueError(f'unknown unit {unit!r}')


_BASE_NAME = {'Length': 'mm', 'Angle': 'deg', 'Area': 'mm^2', 'Volume': 'mm^3', 'Mass': 'kg', 'Force': 'N', 'Pressure': 'MPa', 'Time': 's', '': ''}


def parse(text):
    """'2 cm' → (20.0, 'mm'); '1 ft 3 in' → (381.0, 'mm'); '90°' → (90.0, 'deg')."""
    s = str(text).strip()
    if not s:
        raise ValueError('empty quantity')
    total = 0.0
    kind = None
    pos = 0
    while pos < len(s):
        m = _TOKEN.match(s, pos)
        if not m or m.end() == pos:
            raise ValueError(f'not a quantity: {text!r}')
        k, f = _base(m.group(2))
        if kind is not None and k != kind:
            raise ValueError(f'mixed units in {text!r}')
        kind = k
        total += float(m.group(1)) * f
        pos = m.end()
        while pos < len(s) and s[pos] in ' ,+':
            pos += 1
    return total, _BASE_NAME[kind or '']


class Unit:
    def __init__(self, name=''):
        self.Name = _BASE_NAME.get(_base(name)[0], name) if name else ''
        self.Type = _base(name)[0] if name else ''

    def __str__(self):
        return self.Name

    __repr__ = __str__

    def __eq__(self, other):
        return str(self) == str(other)


class Quantity(float):
    """A number with a unit (value in mm or degrees). Quantity('2 cm'), Quantity(20, 'mm')."""

    def __new__(cls, value=0.0, unit=None):
        if isinstance(value, str):
            v, u = parse(value)
            if unit:
                raise TypeError('give the unit in the text or as the second argument, not both')
            return cls._make(v, u)
        if isinstance(value, Quantity) and unit is None:
            return cls._make(float(value), value.Unit.Name)
        u = str(unit) if unit is not None else ''
        if u:
            k, f = _base(u)
            return cls._make(float(value) * f, _BASE_NAME[k])
        return cls._make(float(value), '')

    @classmethod
    def _make(cls, v, unit):
        q = float.__new__(cls, v)
        q._unit = unit
        return q

    @property
    def Value(self):
        return float(self)

    @property
    def Unit(self):
        return Unit(self._unit)

    @property
    def UserString(self):
        return f'{_fmt(float(self))} {self._unit}'.strip()

    def getValueAs(self, unit):
        k, f = _base(str(unit))
        if self._unit and _BASE_NAME[k] != self._unit:
            raise ValueError(f'cannot express {self._unit} in {unit}')
        return Quantity._make(float(self) / f, str(unit))

    def _to_host(self):
        return {'$q': [float(self), self._unit]}

    def __str__(self):
        return self.UserString

    def __repr__(self):
        return self.UserString

    def __reduce__(self):
        return (Quantity, (float(self), self._unit))


def _fmt(v):
    return f'{v:.6g}' if abs(v) < 1e15 else repr(v)


def parseQuantity(text):
    return Quantity(text)


def Length(value):
    return Quantity(value, 'mm') if not isinstance(value, str) else Quantity(value)


def Angle(value):
    return Quantity(value, 'deg') if not isinstance(value, str) else Quantity(value)


def toQuantity(value, unit='mm'):
    if isinstance(value, Quantity):
        return value
    if isinstance(value, str):
        return Quantity(value)
    return Quantity(value, unit)


Millimetre = Quantity(1, 'mm')
Centimetre = Quantity(1, 'cm')
Metre = Quantity(1, 'm')
Inch = Quantity(1, 'in')
Foot = Quantity(1, 'ft')
Degree = Quantity(1, 'deg')
Radian = Quantity(1, 'rad')
