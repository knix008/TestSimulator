# Part: exact (B-rep) shapes on the program's geometry kernel.
#
#   box = Part.makeBox(20, 20, 10)
#   hole = Part.makeCylinder(4, 30, App.Vector(10, 10, -5))
#   body = box.cut(hole).makeFillet(1, box.Edges[:4])
#   print(body.Volume, body.BoundBox)
#   Part.show(body, 'Body')
import math

import App
from App import Vector, Placement, BoundBox
from _bridge import call, decoders, free_shape

__all__ = ['Shape', 'Solid', 'Shell', 'Face', 'Wire', 'Edge', 'Vertex', 'Compound', 'LineSegment', 'Line', 'Circle', 'ArcOfCircle', 'Point',
           'makeBox', 'makeCylinder', 'makeSphere', 'makeCone', 'makeTorus', 'makePlane', 'makePolygon', 'makeCircle', 'makeLine', 'makeHelix',
           'makeCompound', 'show', 'read', 'export', 'getShape']


def _v(p, default=(0, 0, 0)):
    return Vector(p) if p is not None else Vector(*default)


class Shape:
    """A shape held by the program. Its operations return new shapes; translate, rotate and scale move it in place."""

    def __init__(self, ref=None):
        self._id = None
        self._type = 'Shape'
        if isinstance(ref, dict) and '$s' in ref:
            self._id = ref['$s']
            self._type = ref.get('t', 'Shape')
        elif isinstance(ref, Shape):
            other = ref.copy()
            self._id, self._type = other._id, other._type
            other._id = None

    def __del__(self):
        try:
            if self._id is not None:
                free_shape(self._id)
        except Exception:
            pass

    def _to_host(self):
        if self._id is None:
            raise ValueError('the shape is null')
        return {'$s': self._id}

    def _call(self, method, **args):
        return call('shape.call', ref=self._to_host(), method=method, args=args)

    def _prop(self, prop):
        if self._id is None:
            return {'isNull': True, 'isValid': False, 'Volume': 0.0, 'Area': 0.0, 'Length': 0.0, 'Faces': [], 'Edges': [], 'Vertexes': [], 'Wires': [],
                    'Solids': [], 'Shells': [], 'ShapeType': 'Shape'}.get(prop)
        return call('shape.prop', ref=self._to_host(), prop=prop)

    # measurements and topology
    Volume = property(lambda s: s._prop('Volume'))
    Area = property(lambda s: s._prop('Area'))
    Length = property(lambda s: s._prop('Length'))
    CenterOfMass = property(lambda s: s._prop('CenterOfMass'))
    ShapeType = property(lambda s: s._type if s._id is not None else 'Shape')
    Faces = property(lambda s: s._prop('Faces'))
    Edges = property(lambda s: s._prop('Edges'))
    Wires = property(lambda s: s._prop('Wires'))
    Solids = property(lambda s: s._prop('Solids'))
    Shells = property(lambda s: s._prop('Shells'))
    Vertexes = property(lambda s: s._prop('Vertexes'))

    @property
    def BoundBox(self):
        b = self._prop('BoundBox')
        return BoundBox(b) if b else BoundBox()

    @property
    def Point(self):
        return self._prop('Point')

    def isNull(self):
        return self._id is None or bool(self._prop('isNull'))

    def isValid(self):
        return self._id is not None and bool(self._prop('isValid'))

    # booleans
    def fuse(self, *others):
        return call('shape.call', ref=self._to_host(), method='fuse', args={'other': _flat(others)})

    def cut(self, *others):
        return call('shape.call', ref=self._to_host(), method='cut', args={'other': _flat(others)})

    def common(self, *others):
        return call('shape.call', ref=self._to_host(), method='common', args={'other': _flat(others)})

    multiFuse = fuse

    # edges and faces
    def makeFillet(self, radius, edges=None):
        return self._call('fillet', radius=radius, edges=_edges(edges))

    def makeChamfer(self, size, edges=None):
        return self._call('chamfer', size=size, edges=_edges(edges))

    fillet = makeFillet
    chamfer = makeChamfer

    def extrude(self, vector):
        return self._call('extrude', vector=Vector(vector))

    def revolve(self, base=None, direction=None, angle=360):
        return self._call('revolve', base=_v(base), dir=_v(direction, (0, 0, 1)), angle=angle)

    def removeSplitter(self):
        return self._call('removeSplitter')

    # moving (in place, like the classic API) and copies
    def translate(self, vector):
        r = self._call('translate', vector=Vector(vector))
        self._type = r._type if isinstance(r, Shape) else self._type
        if isinstance(r, Shape):
            r._id = None
        return self

    def rotate(self, base, direction, angle):
        r = self._call('rotate', base=_v(base), dir=_v(direction, (0, 0, 1)), angle=angle)
        if isinstance(r, Shape):
            r._id = None
        return self

    def scale(self, factor, center=None):
        r = self._call('scale', factor=float(factor), center=_v(center))
        if isinstance(r, Shape):
            r._id = None
        return self

    def mirror(self, base, normal):
        return self._call('mirror', base=_v(base), normal=_v(normal, (1, 0, 0)))

    def transformed(self, placement):
        p = placement if isinstance(placement, Placement) else Placement(placement)
        return self._call('transformed', placement=p)

    transformShape = transformed

    def copy(self):
        return self._call('copy')

    def distToShape(self, other):
        return (self._call('distToShape', other=other), [], [])

    def isInside(self, point, tolerance=1e-6, checkFace=False):
        return bool(self._call('isInside', point=Vector(point), tolerance=tolerance, checkFace=checkFace))

    def tessellate(self, tolerance=0.1):
        """([points as Vector], [(i, j, k) triangles])."""
        m = self._call('tessellate', tolerance=tolerance)
        v, t = m['vertices'], m['triangles']
        return ([Vector(v[i], v[i + 1], v[i + 2]) for i in range(0, len(v), 3)], [tuple(t[i:i + 3]) for i in range(0, len(t), 3)])

    # files
    def exportStep(self, path):
        return self._call('exportStep', path=str(path))

    def exportStl(self, path):
        return self._call('exportStl', path=str(path))

    def exportBrep(self, path):
        return self._call('exportBrep', path=str(path))

    def exportIges(self, path):
        return self._call('exportIges', path=str(path))

    def exportBrepToString(self):
        return self._call('brep')

    def __repr__(self):
        return f'<{self.ShapeType} object>' if self._id is not None else '<Shape object (null)>'


class Solid(Shape):
    def __init__(self, shape=None):
        Shape.__init__(self, shape)


class Shell(Shape):
    pass


class Compound(Shape):
    def __init__(self, shapes=None):
        if isinstance(shapes, dict):
            Shape.__init__(self, shapes)
        else:
            Shape.__init__(self, call('shape.make', kind='compound', args={'shapes': list(shapes or [])}) if shapes else None)


class Face(Shape):
    """Face(wire): a planar face bounded by a closed wire (or edge)."""

    def __init__(self, wire=None):
        if isinstance(wire, dict) or wire is None:
            Shape.__init__(self, wire)
        else:
            Shape.__init__(self, call('shape.make', kind='face', args={'wire': wire}))


class Wire(Shape):
    """Wire(edges): edges joined end to end."""

    def __init__(self, edges=None):
        if isinstance(edges, dict) or edges is None:
            Shape.__init__(self, edges)
        else:
            edges = edges if isinstance(edges, (list, tuple)) else [edges]
            Shape.__init__(self, call('shape.make', kind='wire', args={'edges': [e if isinstance(e, Shape) else e.toShape() for e in edges]}))

    @property
    def OrderedEdges(self):
        return self.Edges


class Edge(Shape):
    """Edge(geometry): the edge of a LineSegment, Circle or ArcOfCircle."""

    def __init__(self, geometry=None):
        if isinstance(geometry, dict) or geometry is None:
            Shape.__init__(self, geometry)
        else:
            Shape.__init__(self, geometry.toShape())

    @property
    def Curve(self):
        return None

    def firstVertex(self):
        return self.Vertexes[0]

    def lastVertex(self):
        return self.Vertexes[-1]


class Vertex(Shape):
    def __init__(self, point=None, y=None, z=None):
        if isinstance(point, dict) or point is None and y is None:
            Shape.__init__(self, point)
        else:
            p = Vector(point, y, z) if y is not None else Vector(point)
            Shape.__init__(self, call('shape.make', kind='vertex', args={'p': p}))

    X = property(lambda s: s.Point.x)
    Y = property(lambda s: s.Point.y)
    Z = property(lambda s: s.Point.z)


_BY_TYPE = {'Solid': Solid, 'CompSolid': Solid, 'Shell': Shell, 'Face': Face, 'Wire': Wire, 'Edge': Edge, 'Vertex': Vertex, 'Compound': Compound}


def _wrap(d):
    cls = _BY_TYPE.get(d.get('t'), Shape)
    s = cls.__new__(cls)
    Shape.__init__(s, d)
    return s


decoders['$s'] = _wrap


def _flat(items):
    out = []
    for x in items:
        if isinstance(x, (list, tuple)):
            out.extend(x)
        else:
            out.append(x)
    return out


def _edges(edges):
    if edges is None:
        return None
    return [e if isinstance(e, (Shape, int)) else str(e) for e in (edges if isinstance(edges, (list, tuple)) else [edges])]


# ───────────────────────── geometry (curves before they are edges; the sketcher takes them too)

class LineSegment:
    def __init__(self, start=None, end=None):
        self.StartPoint = _v(start)
        self.EndPoint = _v(end, (1, 0, 0))
        self.Construction = False

    def toShape(self):
        return call('shape.make', kind='line', args={'p1': self.StartPoint, 'p2': self.EndPoint})

    def _sketch(self):
        return {'type': 'line', 'p1': [self.StartPoint.x, self.StartPoint.y], 'p2': [self.EndPoint.x, self.EndPoint.y]}

    @property
    def length(self):
        return (self.EndPoint - self.StartPoint).Length

    def __repr__(self):
        return f'<Line segment ({self.StartPoint.x:g},{self.StartPoint.y:g},{self.StartPoint.z:g}) ({self.EndPoint.x:g},{self.EndPoint.y:g},{self.EndPoint.z:g})>'


Line = LineSegment


class Circle:
    def __init__(self, center=None, normal=None, radius=2.0):
        if isinstance(center, Circle):
            center, normal, radius = center.Center, center.Axis, center.Radius
        self.Center = _v(center)
        self.Axis = _v(normal, (0, 0, 1))
        self.Radius = float(radius)

    def toShape(self, first=None, last=None):
        args = {'r': self.Radius, 'center': self.Center, 'dir': self.Axis}
        if first is not None:
            args['a1'] = math.degrees(first)
            args['a2'] = math.degrees(last)
        return call('shape.make', kind='circle', args=args)

    def _sketch(self):
        return {'type': 'circle', 'center': [self.Center.x, self.Center.y], 'radius': self.Radius}

    def __repr__(self):
        return f'Circle (Radius : {self.Radius:g}, Position : ({self.Center.x:g}, {self.Center.y:g}, {self.Center.z:g}), Direction : ({self.Axis.x:g}, {self.Axis.y:g}, {self.Axis.z:g}))'


class ArcOfCircle:
    """ArcOfCircle(circle, start_radians, end_radians) or ArcOfCircle(p1, p_on_arc, p2)."""

    def __init__(self, a, b, c):
        if isinstance(a, Circle):
            self.Circle = a
            self.FirstParameter, self.LastParameter = float(b), float(c)
        else:
            p1, pm, p2 = _v(a), _v(b), _v(c)
            ax, ay, bx, by, cx, cy = p1.x, p1.y, pm.x, pm.y, p2.x, p2.y
            d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by))
            if abs(d) < 1e-12:
                raise ValueError('the three points are in a line')
            ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / d
            uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / d
            r = math.hypot(ax - ux, ay - uy)
            a0, a1 = math.atan2(ay - uy, ax - ux), math.atan2(cy - uy, cx - ux)
            ccw = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax) > 0
            if not ccw:
                a0, a1 = a1, a0
            self.Circle = Circle(Vector(ux, uy, p1.z), Vector(0, 0, 1), r)
            self.FirstParameter, self.LastParameter = a0, a1
        self.Construction = False

    Center = property(lambda s: s.Circle.Center)
    Radius = property(lambda s: s.Circle.Radius)

    @property
    def StartPoint(self):
        c, r, t = self.Circle.Center, self.Circle.Radius, self.FirstParameter
        return Vector(c.x + r * math.cos(t), c.y + r * math.sin(t), c.z)

    @property
    def EndPoint(self):
        c, r, t = self.Circle.Center, self.Circle.Radius, self.LastParameter
        return Vector(c.x + r * math.cos(t), c.y + r * math.sin(t), c.z)

    def toShape(self):
        return self.Circle.toShape(self.FirstParameter, self.LastParameter)

    def _sketch(self):
        return {'type': 'arc', 'center': [self.Center.x, self.Center.y], 'radius': self.Radius, 'a0': self.FirstParameter, 'a1': self.LastParameter}


class Point:
    def __init__(self, p=None):
        self.p = _v(p)
        self.X, self.Y, self.Z = self.p.x, self.p.y, self.p.z

    def toShape(self):
        return Vertex(self.p)

    def _sketch(self):
        return {'type': 'point', 'p': [self.p.x, self.p.y]}


# ───────────────────────── making shapes

def _make(kind, **args):
    return call('shape.make', kind=kind, args=args)


def makeBox(length, width, height, pnt=None, dir=None):
    return _make('box', l=length, w=width, h=height, pnt=_v(pnt), dir=_v(dir, (0, 0, 1)))


def makeCylinder(radius, height, pnt=None, dir=None, angle=360):
    return _make('cylinder', r=radius, h=height, pnt=_v(pnt), dir=_v(dir, (0, 0, 1)), angle=angle)


def makeSphere(radius, pnt=None, dir=None):
    return _make('sphere', r=radius, pnt=_v(pnt), dir=_v(dir, (0, 0, 1)))


def makeCone(radius1, radius2, height, pnt=None, dir=None, angle=360):
    return _make('cone', r1=radius1, r2=radius2, h=height, pnt=_v(pnt), dir=_v(dir, (0, 0, 1)), angle=angle)


def makeTorus(radius1, radius2, pnt=None, dir=None, angle1=-180, angle2=180, angle=360):
    return _make('torus', r1=radius1, r2=radius2, pnt=_v(pnt), dir=_v(dir, (0, 0, 1)), angle=angle)


def makePlane(length, width, pnt=None, dir=None):
    return _make('plane', l=length, w=width, pnt=_v(pnt), dir=_v(dir, (0, 0, 1)))


def makePolygon(points, closed=False):
    return _make('polygon', points=[Vector(p) for p in points], closed=bool(closed))


def makeCircle(radius, center=None, dir=None, angle1=0, angle2=360):
    return _make('circle', r=radius, center=_v(center), dir=_v(dir, (0, 0, 1)), a1=angle1, a2=angle2)


def makeLine(start, end):
    return _make('line', p1=Vector(start), p2=Vector(end))


def makeHelix(pitch, height, radius, angle=0, lefthand=False):
    return _make('helix', pitch=pitch, height=height, radius=radius, lefthand=bool(lefthand))


def makeCompound(shapes):
    return Compound(list(shapes))


def show(shape, name='Shape'):
    """Adds a shape to the active document as an object of its own and returns it."""
    doc = App.ActiveDocument or App.newDocument()
    n = call('shape.show', ref=shape, id=doc._id, name=name)
    return doc.getObject(n)


def read(path):
    """A shape from a file (STEP, IGES, BREP, …)."""
    return call('shape.read', path=str(path))


def export(objects, path):
    """Saves the shapes of document objects to a file; the extension picks the format."""
    shapes = [o.Shape if hasattr(o, 'Shape') and not isinstance(o, Shape) else o for o in objects]
    ext = str(path).rsplit('.', 1)[-1].lower()
    return call('shape.export', refs=shapes, format=ext, path=str(path))


def getShape(obj, subname=''):
    if subname:
        return call('gui.subShape', id=obj._doc, name=obj.Name, sub=subname)
    return obj.Shape
