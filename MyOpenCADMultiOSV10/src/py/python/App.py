# App: documents and their objects, vectors, rotations, placements, matrices, units and the report console.
#
#   doc = App.newDocument('Demo')
#   box = doc.addObject('Part::Box', 'Box')
#   box.Length = 20                # or '2 cm', or Units.Quantity(...)
#   box.Placement = App.Placement(App.Vector(5, 0, 0), App.Rotation(App.Vector(0, 0, 1), 45))
#   box.ViewObject.ShapeColor = (0.8, 0.2, 0.2)
#   doc.recompute()
#   print(box.Shape.Volume)
import math
import sys

import Units
from Units import Quantity
from _bridge import call, decoders, HostError

__all__ = ['Vector', 'Rotation', 'Placement', 'Matrix', 'BoundBox', 'Units', 'Quantity', 'Console', 'Document', 'DocumentObject',
           'newDocument', 'openDocument', 'getDocument', 'closeDocument', 'setActiveDocument', 'activeDocument', 'listDocuments',
           'supportedTypes', 'Version', 'getUserMacroDir', 'ActiveDocument']

_EPS = 1e-12


# ───────────────────────── vectors

class Vector:
    """A 3D vector (or point). Vector(1, 2, 3), Vector((1, 2, 3)), Vector()."""
    __slots__ = ('x', 'y', 'z')

    def __init__(self, x=0.0, y=0.0, z=0.0):
        if isinstance(x, (Vector, tuple, list)):
            x, y, z = (list(x) + [0, 0, 0])[:3]
        self.x = float(x)
        self.y = float(y)
        self.z = float(z)

    # the usual access
    def __iter__(self):
        return iter((self.x, self.y, self.z))

    def __getitem__(self, i):
        return (self.x, self.y, self.z)[i]

    def __setitem__(self, i, v):
        setattr(self, 'xyz'[i], float(v))

    def __len__(self):
        return 3

    def __repr__(self):
        return f'Vector ({_n(self.x)}, {_n(self.y)}, {_n(self.z)})'

    def __eq__(self, o):
        return isinstance(o, Vector) and abs(self.x - o.x) < 1e-7 and abs(self.y - o.y) < 1e-7 and abs(self.z - o.z) < 1e-7

    def __hash__(self):
        return hash((round(self.x, 7), round(self.y, 7), round(self.z, 7)))

    # arithmetic (new vectors)
    def __add__(self, o):
        return Vector(self.x + o[0], self.y + o[1], self.z + o[2])

    __radd__ = __add__

    def __sub__(self, o):
        return Vector(self.x - o[0], self.y - o[1], self.z - o[2])

    def __rsub__(self, o):
        return Vector(o[0] - self.x, o[1] - self.y, o[2] - self.z)

    def __mul__(self, o):
        if isinstance(o, Vector):
            return self.dot(o)
        return Vector(self.x * o, self.y * o, self.z * o)

    __rmul__ = __mul__

    def __truediv__(self, k):
        return Vector(self.x / k, self.y / k, self.z / k)

    def __neg__(self):
        return Vector(-self.x, -self.y, -self.z)

    def __abs__(self):
        return self.Length

    def add(self, o):
        return self + o

    def sub(self, o):
        return self - o

    def dot(self, o):
        return self.x * o[0] + self.y * o[1] + self.z * o[2]

    def cross(self, o):
        return Vector(self.y * o[2] - self.z * o[1], self.z * o[0] - self.x * o[2], self.x * o[1] - self.y * o[0])

    def negative(self):
        return -self

    # in place, returning self (the classic scripting style)
    def multiply(self, k):
        self.x *= k
        self.y *= k
        self.z *= k
        return self

    def scale(self, a, b=None, c=None):
        b = a if b is None else b
        c = a if c is None else c
        self.x *= a
        self.y *= b
        self.z *= c
        return self

    def normalize(self):
        n = self.Length
        if n < _EPS:
            raise ValueError('cannot normalize a null vector')
        return self.multiply(1.0 / n)

    @property
    def Length(self):
        return math.sqrt(self.x * self.x + self.y * self.y + self.z * self.z)

    @Length.setter
    def Length(self, value):
        n = self.Length
        if n < _EPS:
            raise ValueError('a null vector has no direction')
        self.multiply(float(value) / n)

    def getAngle(self, o):
        """Angle to another vector in radians."""
        a = self.Length * Vector(o).Length
        if a < _EPS:
            return 0.0
        return math.acos(max(-1.0, min(1.0, self.dot(o) / a)))

    def distanceToPoint(self, p):
        return (self - Vector(p)).Length

    def distanceToLine(self, base, direction):
        d = Vector(direction)
        if d.Length < _EPS:
            return self.distanceToPoint(base)
        return (self - Vector(base)).cross(d).Length / d.Length

    def distanceToPlane(self, base, normal):
        n = Vector(normal)
        return (self - Vector(base)).dot(n) / n.Length

    def projectToPlane(self, base, normal):
        n = Vector(normal).normalize()
        d = (self - Vector(base)).dot(n)
        p = self - n * d
        self.x, self.y, self.z = p.x, p.y, p.z
        return self

    def isEqual(self, o, tol=1e-7):
        return (self - Vector(o)).Length <= tol

    def isOnLineSegment(self, a, b):
        a, b = Vector(a), Vector(b)
        return abs((self - a).Length + (b - self).Length - (b - a).Length) < 1e-7

    def copy(self):
        return Vector(self.x, self.y, self.z)

    def _to_host(self):
        return {'$v': [self.x, self.y, self.z]}


def _n(v):
    return f'{v:.12g}'


def _vec(v):
    return v if isinstance(v, Vector) else Vector(v)


# ───────────────────────── rotations (quaternions)

def _qmul(a, b):
    ax, ay, az, aw = a
    bx, by, bz, bw = b
    return (aw * bx + ax * bw + ay * bz - az * by,
            aw * by - ax * bz + ay * bw + az * bx,
            aw * bz + ax * by - ay * bx + az * bw,
            aw * bw - ax * bx - ay * by - az * bz)


def _qaxis(axis, rad):
    a = _vec(axis)
    n = a.Length
    if n < _EPS:
        return (0.0, 0.0, 0.0, 1.0)
    s = math.sin(rad / 2) / n
    return (a.x * s, a.y * s, a.z * s, math.cos(rad / 2))


class Rotation:
    """Rotation(axis, degrees) · Rotation(yaw, pitch, roll) in degrees · Rotation(x, y, z, w) a quaternion ·
    Rotation(from_vector, to_vector) · Rotation(matrix)."""

    def __init__(self, *args):
        q = (0.0, 0.0, 0.0, 1.0)
        if len(args) == 1 and isinstance(args[0], Rotation):
            q = args[0].Q
        elif len(args) == 1 and isinstance(args[0], Matrix):
            q = _quat_of_matrix(args[0])
        elif len(args) == 2 and isinstance(args[0], (Vector, tuple, list)) and not isinstance(args[1], (Vector, tuple, list)):
            q = _qaxis(args[0], math.radians(float(args[1])))
        elif len(args) == 2:
            a, b = _vec(args[0]), _vec(args[1])
            q = _quat_from_to(a, b)
        elif len(args) == 3:
            yaw, pitch, roll = (math.radians(float(x)) for x in args)
            q = _qmul(_qmul(_qaxis((0, 0, 1), yaw), _qaxis((0, 1, 0), pitch)), _qaxis((1, 0, 0), roll))
        elif len(args) == 4:
            q = tuple(float(x) for x in args)
        elif args:
            raise TypeError('Rotation(axis, angle) · Rotation(yaw, pitch, roll) · Rotation(x, y, z, w)')
        n = math.sqrt(sum(c * c for c in q)) or 1.0
        self.Q = tuple(c / n for c in q)

    @property
    def Axis(self):
        x, y, z, w = self.Q
        s = math.sqrt(max(0.0, 1 - w * w))
        if s < 1e-9:
            return Vector(0, 0, 1)
        return Vector(x / s, y / s, z / s)

    @Axis.setter
    def Axis(self, axis):
        self.Q = _qaxis(axis, self.Angle)

    @property
    def Angle(self):
        """Angle in radians."""
        return 2 * math.acos(max(-1.0, min(1.0, self.Q[3])))

    @Angle.setter
    def Angle(self, rad):
        self.Q = _qaxis(self.Axis, float(rad))

    def multVec(self, v):
        x, y, z, w = self.Q
        p = _qmul(_qmul(self.Q, (v[0], v[1], v[2], 0.0)), (-x, -y, -z, w))
        return Vector(p[0], p[1], p[2])

    def multiply(self, other):
        return Rotation(*_qmul(self.Q, other.Q))

    __mul__ = multiply

    def inverted(self):
        x, y, z, w = self.Q
        return Rotation(-x, -y, -z, w)

    def invert(self):
        self.Q = self.inverted().Q
        return self

    def isIdentity(self, tol=1e-9):
        return abs(abs(self.Q[3]) - 1) < tol

    def isSame(self, other, tol=1e-9):
        return abs(abs(sum(a * b for a, b in zip(self.Q, other.Q))) - 1) < tol

    def getYawPitchRoll(self):
        x, y, z, w = self.Q
        yaw = math.degrees(math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z)))
        pitch = math.degrees(math.asin(max(-1.0, min(1.0, 2 * (w * y - z * x)))))
        roll = math.degrees(math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y)))
        return (yaw, pitch, roll)

    toEuler = getYawPitchRoll

    def toMatrix(self):
        m = Matrix()
        cols = [self.multVec((1, 0, 0)), self.multVec((0, 1, 0)), self.multVec((0, 0, 1))]
        for j, c in enumerate(cols):
            for i in range(3):
                m.m[i][j] = c[i]
        return m

    def copy(self):
        return Rotation(*self.Q)

    def __eq__(self, o):
        return isinstance(o, Rotation) and self.isSame(o)

    def __repr__(self):
        return f'Rotation ({_n(self.Q[0])}, {_n(self.Q[1])}, {_n(self.Q[2])}, {_n(self.Q[3])})'


def _quat_from_to(a, b):
    a = a.copy().normalize()
    b = b.copy().normalize()
    d = a.dot(b)
    if d > 1 - 1e-12:
        return (0.0, 0.0, 0.0, 1.0)
    if d < -1 + 1e-12:
        axis = a.cross(Vector(1, 0, 0))
        if axis.Length < 1e-6:
            axis = a.cross(Vector(0, 1, 0))
        return _qaxis(axis, math.pi)
    c = a.cross(b)
    q = (c.x, c.y, c.z, 1 + d)
    n = math.sqrt(sum(x * x for x in q))
    return tuple(x / n for x in q)


def _quat_of_matrix(m):
    a = m.m
    t = a[0][0] + a[1][1] + a[2][2]
    if t > 0:
        s = math.sqrt(t + 1.0) * 2
        return ((a[2][1] - a[1][2]) / s, (a[0][2] - a[2][0]) / s, (a[1][0] - a[0][1]) / s, 0.25 * s)
    if a[0][0] > a[1][1] and a[0][0] > a[2][2]:
        s = math.sqrt(1.0 + a[0][0] - a[1][1] - a[2][2]) * 2
        return (0.25 * s, (a[0][1] + a[1][0]) / s, (a[0][2] + a[2][0]) / s, (a[2][1] - a[1][2]) / s)
    if a[1][1] > a[2][2]:
        s = math.sqrt(1.0 + a[1][1] - a[0][0] - a[2][2]) * 2
        return ((a[0][1] + a[1][0]) / s, 0.25 * s, (a[1][2] + a[2][1]) / s, (a[0][2] - a[2][0]) / s)
    s = math.sqrt(1.0 + a[2][2] - a[0][0] - a[1][1]) * 2
    return ((a[0][2] + a[2][0]) / s, (a[1][2] + a[2][1]) / s, 0.25 * s, (a[1][0] - a[0][1]) / s)


# ───────────────────────── placements

class Placement:
    """Position and orientation: rotate about the origin, then move by Base.
    Placement() · Placement(base, rotation) · Placement(base, rotation, center) · Placement(base, axis, degrees) · Placement(matrix)."""

    def __init__(self, *args):
        self.Base = Vector()
        self.Rotation = Rotation()
        if len(args) == 1 and isinstance(args[0], Placement):
            self.Base = args[0].Base.copy()
            self.Rotation = args[0].Rotation.copy()
        elif len(args) == 1 and isinstance(args[0], Matrix):
            m = args[0]
            self.Base = Vector(m.m[0][3], m.m[1][3], m.m[2][3])
            self.Rotation = Rotation(m)
        elif len(args) == 2:
            self.Base = _vec(args[0]).copy()
            self.Rotation = Rotation(args[1]) if isinstance(args[1], Rotation) else Rotation(*args[1])
        elif len(args) == 3 and isinstance(args[1], Rotation):
            # About a centre: the rotation turns about `center` instead of the origin.
            base, rot, center = _vec(args[0]), args[1], _vec(args[2])
            self.Rotation = Rotation(rot)
            self.Base = base + center - rot.multVec(center)
        elif len(args) == 3:
            self.Base = _vec(args[0]).copy()
            self.Rotation = Rotation(_vec(args[1]), float(args[2]))
        elif args:
            raise TypeError('Placement(), Placement(base, rotation), Placement(base, axis, angle)')

    @property
    def Matrix(self):
        return self.toMatrix()

    def toMatrix(self):
        m = self.Rotation.toMatrix()
        m.m[0][3], m.m[1][3], m.m[2][3] = self.Base.x, self.Base.y, self.Base.z
        return m

    def multVec(self, v):
        return self.Rotation.multVec(_vec(v)) + self.Base

    def multiply(self, other):
        return Placement(self.Base + self.Rotation.multVec(other.Base), self.Rotation.multiply(other.Rotation))

    def __mul__(self, other):
        if isinstance(other, Placement):
            return self.multiply(other)
        return self.multVec(other)

    def inverse(self):
        r = self.Rotation.inverted()
        return Placement(-r.multVec(self.Base), r)

    def move(self, v):
        self.Base = self.Base + _vec(v)
        return self

    def rotate(self, center, axis, degrees):
        r = Rotation(_vec(axis), float(degrees))
        c = _vec(center)
        self.Base = r.multVec(self.Base - c) + c
        self.Rotation = r.multiply(self.Rotation)
        return self

    def isIdentity(self, tol=1e-9):
        return self.Base.Length < tol and self.Rotation.isIdentity(tol)

    def isSame(self, other, tol=1e-7):
        return self.Base.isEqual(other.Base, tol) and self.Rotation.isSame(other.Rotation, tol)

    def copy(self):
        return Placement(self)

    def __eq__(self, o):
        return isinstance(o, Placement) and self.isSame(o)

    def _to_host(self):
        r = self.Rotation
        return {'$p': {'base': [self.Base.x, self.Base.y, self.Base.z], 'axis': list(r.Axis), 'angle': math.degrees(r.Angle)}}

    def __repr__(self):
        return f'Placement [Pos=({_n(self.Base.x)}, {_n(self.Base.y)}, {_n(self.Base.z)}), Yaw-Pitch-Roll=({", ".join(_n(round(a, 9)) for a in self.Rotation.getYawPitchRoll())})]'


# ───────────────────────── 4×4 matrices

class Matrix:
    """A 4×4 transformation matrix: Matrix() is the unit matrix; Matrix(a11, a12, … a44) by rows."""

    def __init__(self, *values):
        self.m = [[1.0 if i == j else 0.0 for j in range(4)] for i in range(4)]
        if len(values) == 1 and isinstance(values[0], Matrix):
            self.m = [row[:] for row in values[0].m]
        elif values:
            vals = list(values) + [0.0] * (16 - len(values))
            if len(values) < 16:
                vals[15] = 1.0 if len(values) <= 12 else vals[15]
            self.m = [[float(vals[i * 4 + j]) for j in range(4)] for i in range(4)]

    def __getattr__(self, name):
        if len(name) == 3 and name[0] == 'A' and name[1] in '1234' and name[2] in '1234':
            return self.m[int(name[1]) - 1][int(name[2]) - 1]
        raise AttributeError(name)

    def __setattr__(self, name, value):
        if len(name) == 3 and name[0] == 'A' and name[1] in '1234' and name[2] in '1234':
            self.m[int(name[1]) - 1][int(name[2]) - 1] = float(value)
        else:
            object.__setattr__(self, name, value)

    def multiply(self, o):
        if isinstance(o, Matrix):
            out = Matrix()
            out.m = [[sum(self.m[i][k] * o.m[k][j] for k in range(4)) for j in range(4)] for i in range(4)]
            return out
        return self.multVec(o)

    __mul__ = multiply

    def multVec(self, v):
        x, y, z = v[0], v[1], v[2]
        r = [self.m[i][0] * x + self.m[i][1] * y + self.m[i][2] * z + self.m[i][3] for i in range(3)]
        return Vector(*r)

    def move(self, v, y=None, z=None):
        if y is not None:
            v = (v, y, z)
        for i in range(3):
            self.m[i][3] += float(v[i])
        return self

    def scale(self, a, b=None, c=None):
        if isinstance(a, (Vector, tuple, list)):
            a, b, c = a
        b = a if b is None else b
        c = a if c is None else c
        s = Matrix(a, 0, 0, 0, 0, b, 0, 0, 0, 0, c, 0, 0, 0, 0, 1)
        self.m = s.multiply(self).m
        return self

    def _rot(self, axis, rad):
        r = Rotation(Vector(*axis), math.degrees(rad)).toMatrix()
        self.m = r.multiply(self).m
        return self

    def rotateX(self, rad):
        return self._rot((1, 0, 0), rad)

    def rotateY(self, rad):
        return self._rot((0, 1, 0), rad)

    def rotateZ(self, rad):
        return self._rot((0, 0, 1), rad)

    def transposed(self):
        out = Matrix()
        out.m = [[self.m[j][i] for j in range(4)] for i in range(4)]
        return out

    def transpose(self):
        self.m = self.transposed().m
        return self

    def unity(self):
        self.m = Matrix().m
        return self

    def isUnity(self, tol=1e-12):
        return all(abs(self.m[i][j] - (1.0 if i == j else 0.0)) < tol for i in range(4) for j in range(4))

    def determinant(self):
        a = self.m

        def det3(r, c):
            rows = [i for i in range(4) if i != r]
            cols = [j for j in range(4) if j != c]
            b = [[a[i][j] for j in cols] for i in rows]
            return (b[0][0] * (b[1][1] * b[2][2] - b[1][2] * b[2][1]) - b[0][1] * (b[1][0] * b[2][2] - b[1][2] * b[2][0])
                    + b[0][2] * (b[1][0] * b[2][1] - b[1][1] * b[2][0]))
        return sum(((-1) ** j) * a[0][j] * det3(0, j) for j in range(4))

    def inverse(self):
        n = 4
        a = [row[:] + [1.0 if i == j else 0.0 for j in range(n)] for i, row in enumerate(self.m)]
        for c in range(n):
            p = max(range(c, n), key=lambda r: abs(a[r][c]))
            if abs(a[p][c]) < 1e-15:
                raise ValueError('the matrix cannot be inverted')
            a[c], a[p] = a[p], a[c]
            f = a[c][c]
            a[c] = [x / f for x in a[c]]
            for r in range(n):
                if r != c:
                    g = a[r][c]
                    a[r] = [x - g * y for x, y in zip(a[r], a[c])]
        out = Matrix()
        out.m = [row[n:] for row in a]
        return out

    def copy(self):
        return Matrix(self)

    def __eq__(self, o):
        return isinstance(o, Matrix) and all(abs(self.m[i][j] - o.m[i][j]) < 1e-12 for i in range(4) for j in range(4))

    def __repr__(self):
        return 'Matrix ((' + '),('.join(','.join(_n(x) for x in row) for row in self.m) + '))'


# ───────────────────────── bounding boxes

class BoundBox:
    def __init__(self, xmin=0.0, ymin=0.0, zmin=0.0, xmax=0.0, ymax=0.0, zmax=0.0):
        if isinstance(xmin, dict):
            d = xmin
            xmin, ymin, zmin, xmax, ymax, zmax = (d.get(k, 0.0) for k in ('XMin', 'YMin', 'ZMin', 'XMax', 'YMax', 'ZMax'))
        self.XMin, self.YMin, self.ZMin, self.XMax, self.YMax, self.ZMax = (float(x) for x in (xmin, ymin, zmin, xmax, ymax, zmax))

    XLength = property(lambda s: s.XMax - s.XMin)
    YLength = property(lambda s: s.YMax - s.YMin)
    ZLength = property(lambda s: s.ZMax - s.ZMin)
    Center = property(lambda s: Vector((s.XMin + s.XMax) / 2, (s.YMin + s.YMax) / 2, (s.ZMin + s.ZMax) / 2))
    DiagonalLength = property(lambda s: math.sqrt(s.XLength ** 2 + s.YLength ** 2 + s.ZLength ** 2))

    def isInside(self, p):
        return self.XMin <= p[0] <= self.XMax and self.YMin <= p[1] <= self.YMax and self.ZMin <= p[2] <= self.ZMax

    def add(self, other):
        if isinstance(other, BoundBox):
            self.XMin, self.YMin, self.ZMin = min(self.XMin, other.XMin), min(self.YMin, other.YMin), min(self.ZMin, other.ZMin)
            self.XMax, self.YMax, self.ZMax = max(self.XMax, other.XMax), max(self.YMax, other.YMax), max(self.ZMax, other.ZMax)
        else:
            self.XMin, self.YMin, self.ZMin = min(self.XMin, other[0]), min(self.YMin, other[1]), min(self.ZMin, other[2])
            self.XMax, self.YMax, self.ZMax = max(self.XMax, other[0]), max(self.YMax, other[1]), max(self.ZMax, other[2])
        return self

    def __repr__(self):
        return f'BoundBox ({_n(self.XMin)}, {_n(self.YMin)}, {_n(self.ZMin)}, {_n(self.XMax)}, {_n(self.YMax)}, {_n(self.ZMax)})'


# ───────────────────────── the report console

class _Console:
    def PrintMessage(self, text):
        sys.stdout.write(str(text))

    def PrintLog(self, text):
        call('app.print', text=str(text).rstrip('\n'), kind='log')

    def PrintWarning(self, text):
        call('app.print', text=str(text).rstrip('\n'), kind='warning')

    def PrintError(self, text):
        call('app.print', text=str(text).rstrip('\n'), kind='error')

    PrintNotification = PrintMessage
    PrintCritical = PrintError


Console = _Console()


# ───────────────────────── document objects

_objects = {}


def _object(doc_id, name, info=None):
    key = (doc_id, name)
    o = _objects.get(key)
    if o is None:
        info = info or call('obj.info', id=doc_id, name=name)
        cls = _CLASSES.get(info['type'], DocumentObject)
        o = cls(doc_id, name, info)
        _objects[key] = o
    return o


class ViewObject:
    """How an object is drawn: Visibility, ShapeColor (r, g, b), LineColor, Transparency (0–100), LineWidth, PointSize, DisplayMode."""

    def __init__(self, obj):
        object.__setattr__(self, '_obj', obj)

    def __getattr__(self, key):
        if key.startswith('_'):
            raise AttributeError(key)
        v = call('obj.viewGet', id=self._obj._doc, name=self._obj._name, key=key)
        return tuple(v) if isinstance(v, list) else v

    def __setattr__(self, key, value):
        call('obj.viewSet', id=self._obj._doc, name=self._obj._name, key=key, value=value)

    def show(self):
        self.Visibility = True

    def hide(self):
        self.Visibility = False

    def isVisible(self):
        return bool(self.Visibility)

    @property
    def Object(self):
        return self._obj

    @property
    def PropertiesList(self):
        return ['Visibility', 'DisplayMode', 'ShapeColor', 'LineColor', 'PointColor', 'Transparency', 'LineWidth', 'PointSize', 'Selectable', 'Deviation']

    def __dir__(self):
        return self.PropertiesList + ['show', 'hide', 'isVisible', 'Object']


class DocumentObject:
    """An object in a document. Its properties read and write like attributes: obj.Length = 20."""

    def __init__(self, doc_id, name, info):
        d = self.__dict__
        d['_doc'] = doc_id
        d['_name'] = name
        d['_info'] = info
        d['_keys'] = {p['key'] for p in info['props']}

    # identity
    @property
    def Name(self):
        return self._name

    @property
    def Label(self):
        return call('obj.get', id=self._doc, name=self._name, key='Label')

    @property
    def TypeId(self):
        return self._info['typeId']

    @property
    def Document(self):
        return Document(self._doc)

    @property
    def ViewObject(self):
        return ViewObject(self)

    @property
    def PropertiesList(self):
        return ['Label'] + [p['key'] for p in self._info['props']]

    @property
    def Shape(self):
        import Part
        return call('obj.shape', id=self._doc, name=self._name) or Part.Shape()

    @property
    def InList(self):
        return [_object(self._doc, n) for n in call('obj.inList', id=self._doc, name=self._name)]

    @property
    def OutList(self):
        return [_object(self._doc, n) for n in call('obj.outList', id=self._doc, name=self._name)]

    @property
    def State(self):
        s = call('obj.state', id=self._doc, name=self._name)
        return ['Invalid'] if s['error'] else ['Touched'] if s['state'] != 'ok' else []

    @property
    def ExpressionEngine(self):
        return [tuple(e) for e in call('obj.expressions', id=self._doc, name=self._name)]

    def isValid(self):
        return not call('obj.state', id=self._doc, name=self._name)['error']

    def getPropertyByName(self, key):
        return call('obj.get', id=self._doc, name=self._name, key=key)

    def setPropertyByName(self, key, value):
        call('obj.set', id=self._doc, name=self._name, key=key, value=value)

    def getTypeIdOfProperty(self, key):
        for p in self._info['props']:
            if p['key'] == key:
                return p['kind']
        raise AttributeError(key)

    def setExpression(self, key, expression):
        """Binds a property to an expression ('Box.Length * 2', '=Sheet.width'); None removes it."""
        call('obj.setExpression', id=self._doc, name=self._name, key=key, expr=expression)

    def clearExpression(self, key):
        self.setExpression(key, None)

    def touch(self):
        call('obj.touch', id=self._doc, name=self._name)

    def recompute(self):
        call('document.recompute', id=self._doc)
        return True

    def addObject(self, obj):
        """Groups and bodies: adds an object to Group."""
        if 'Group' not in self._keys:
            raise AttributeError(f'{self.TypeId} holds no group')
        group = list(self.Group)
        if obj not in group:
            group.append(obj)
            self.Group = group
        return [obj]

    def removeObject(self, obj):
        if 'Group' not in self._keys:
            raise AttributeError(f'{self.TypeId} holds no group')
        self.Group = [o for o in self.Group if o != obj]
        return [obj]

    # property access
    def __getattr__(self, key):
        if key.startswith('_'):
            raise AttributeError(key)
        if key in self._keys or self._info['type'] == 'spreadsheet.sheet':
            v = call('obj.get', id=self._doc, name=self._name, key=key)
            if self._info['type'] != 'spreadsheet.sheet' and isinstance(v, list) and self.getTypeIdOfProperty(key) == 'color':
                return tuple(v)
            return v
        raise AttributeError(f"'{self._info['typeId']}' object '{self._name}' has no attribute '{key}'")

    def __setattr__(self, key, value):
        if key == 'Label' or key in self._keys:
            call('obj.set', id=self._doc, name=self._name, key=key, value=value)
        elif hasattr(type(self), key) and isinstance(getattr(type(self), key), property) and getattr(type(self), key).fset is None:
            raise AttributeError(f"'{key}' is read-only")
        elif key.startswith('_') or hasattr(type(self), key):
            object.__setattr__(self, key, value)
        else:
            raise AttributeError(f"'{self._info['typeId']}' object '{self._name}' has no property '{key}'")

    def __dir__(self):
        own = [k for k in dir(type(self)) if not k.startswith('_')]
        return sorted(set(own) | self._keys)

    def __eq__(self, o):
        return isinstance(o, DocumentObject) and o._doc == self._doc and o._name == self._name

    def __hash__(self):
        return hash((self._doc, self._name))

    def __repr__(self):
        return f"<{self._info['typeId']} object '{self._name}'>"

    def _to_host(self):
        return {'$o': [self._doc, self._name]}


# Classes of special types (Sketcher, Spreadsheet …) register here.
_CLASSES = {}


def registerObjectClass(type_id, cls):
    _CLASSES[type_id] = cls


decoders['$o'] = lambda d: _object(d['$o'][0], d['$o'][1])
decoders['$v'] = lambda d: Vector(*d['$v'])
decoders['$q'] = lambda d: Quantity._make(float(d['$q'][0]), d['$q'][1])


def _placement(d):
    p = d['$p']
    return Placement(Vector(*p['base']), Rotation(Vector(*p['axis']), float(p['angle'])))


decoders['$p'] = _placement


# ───────────────────────── documents

class Document:
    """A document. doc.addObject(type, name) · doc.getObject(name) · doc.recompute() · doc.Objects …"""

    def __init__(self, doc_id):
        object.__setattr__(self, '_id', doc_id)

    @property
    def Name(self):
        return call('document.info', id=self._id)['name']

    @property
    def Label(self):
        return call('document.info', id=self._id)['label']

    @Label.setter
    def Label(self, value):
        call('document.setLabel', id=self._id, label=str(value))

    @property
    def FileName(self):
        return call('document.info', id=self._id)['fileName']

    @property
    def Objects(self):
        return [_object(self._id, n) for n in call('document.objects', id=self._id)]

    @property
    def RootObjects(self):
        return [o for o in self.Objects if not o.InList]

    @property
    def UndoNames(self):
        return call('document.info', id=self._id)['undoNames'][::-1]

    @property
    def RedoNames(self):
        return call('document.info', id=self._id)['redoNames'][::-1]

    @property
    def UndoCount(self):
        return len(self.UndoNames)

    @property
    def RedoCount(self):
        return len(self.RedoNames)

    def addObject(self, type_name, name=None, **props):
        """Adds an object: doc.addObject('Part::Box', 'Box'). The type can also be this program's own id ('part.box')."""
        n = call('document.add', id=self._id, type=str(type_name), name=name, props=props)
        return _object(self._id, n)

    def removeObject(self, name):
        name = name.Name if isinstance(name, DocumentObject) else name
        call('document.remove', id=self._id, name=name)
        _objects.pop((self._id, name), None)

    def getObject(self, name):
        n = call('document.get', id=self._id, name=str(name))
        return _object(self._id, n) if n else None

    def getObjectsByLabel(self, label):
        return [_object(self._id, n) for n in call('document.byLabel', id=self._id, label=str(label))]

    def findObjects(self, Type=None, Name=None, Label=None):
        import re
        out = []
        for o in self.Objects:
            if Type and not (o.TypeId == Type or o._info['type'] == Type):
                continue
            if Name and not re.match(Name, o.Name):
                continue
            if Label and not re.match(Label, o.Label):
                continue
            out.append(o)
        return out

    def copyObject(self, obj, with_dependencies=False):
        return _object(self._id, call('document.copy', id=self._id, name=obj.Name))

    def recompute(self, objs=None):
        return call('document.recompute', id=self._id)

    def openTransaction(self, name='script'):
        call('document.tx', id=self._id, action='open', label=str(name))

    def commitTransaction(self):
        call('document.tx', id=self._id, action='commit')

    def abortTransaction(self):
        call('document.tx', id=self._id, action='abort')

    def undo(self):
        call('document.tx', id=self._id, action='undo')

    def redo(self):
        call('document.tx', id=self._id, action='redo')

    def save(self):
        return call('document.save', id=self._id)

    def saveAs(self, path):
        return call('document.save', id=self._id, path=str(path))

    def supportedTypes(self):
        return call('document.supportedTypes')

    def __getattr__(self, name):
        # doc.Box: an object by its name.
        if name.startswith('_'):
            raise AttributeError(name)
        n = call('document.get', id=self._id, name=name)
        if n:
            return _object(self._id, n)
        raise AttributeError(f"the document has no attribute or object '{name}'")

    def __setattr__(self, name, value):
        if name == 'Label':
            Document.Label.fset(self, value)
        else:
            raise AttributeError(f"cannot set '{name}' on a document")

    def __dir__(self):
        own = [k for k in dir(type(self)) if not k.startswith('_')]
        try:
            return sorted(set(own) | set(call('document.objects', id=self._id)))
        except Exception:
            return own

    def __eq__(self, o):
        return isinstance(o, Document) and o._id == self._id

    def __hash__(self):
        return hash(self._id)

    def __repr__(self):
        return f"<Document '{self.Name}'>"


def newDocument(name='Unnamed', label=None):
    d = Document(call('document.new', name=str(name)))
    if label:
        d.Label = label
    return d


def openDocument(path):
    return Document(call('document.open', path=str(path)))


def getDocument(name):
    i = call('document.find', name=str(name))
    if i is None:
        raise NameError(f"no document '{name}'")
    return Document(i)


def listDocuments():
    return {d['name']: Document(d['id']) for d in call('document.list')}


def closeDocument(name):
    d = name if isinstance(name, Document) else getDocument(name)
    call('document.close', id=d._id)


def setActiveDocument(name):
    d = name if isinstance(name, Document) else getDocument(name)
    call('document.setActive', id=d._id)


def activeDocument():
    i = call('document.active')
    return Document(i) if i else None


def supportedTypes():
    return call('document.supportedTypes')


def typeTable():
    """[(script name, this program's type id)] for every object type."""
    return [(t['name'], t['id']) for t in call('app.info')['types']]


def Version():
    import _runner
    return _runner.VERSION


def getUserMacroDir(actual=True):
    import _runner
    return _runner.MACRO_DIR


def __getattr__(name):
    # App.ActiveDocument follows the program's active document.
    if name == 'ActiveDocument':
        return activeDocument()
    raise AttributeError(f"module 'App' has no attribute '{name}'")


__all__ = __all__ + ['BoundBox', 'registerObjectClass', 'typeTable', 'HostError']
