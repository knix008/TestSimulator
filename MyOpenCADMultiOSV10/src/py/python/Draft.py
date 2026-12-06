# Draft: 2D drafting objects (lines, wires, rectangles, circles, polygons, points), arrays and moving or
# turning objects. Names follow the usual drafting scripting style (make_line, make_rectangle, move …).
#
#   r = Draft.make_rectangle(40, 20)
#   c = Draft.make_circle(5, placement=App.Placement(App.Vector(20, 10, 0), App.Rotation()))
#   Draft.move(c, App.Vector(5, 0, 0))
#   Draft.make_ortho_array(c, App.Vector(12, 0, 0), App.Vector(0, 12, 0), App.Vector(0, 0, 0), 3, 2, 1)
import App
from App import Vector, Placement, Rotation

__all__ = ['make_line', 'make_wire', 'make_rectangle', 'make_circle', 'make_polygon', 'make_point', 'make_array', 'make_ortho_array',
           'make_polar_array', 'move', 'rotate', 'scale']


def _doc():
    return App.ActiveDocument or App.newDocument()


def _add(type_id, name, placement=None, face=None, **props):
    obj = _doc().addObject(type_id, name)
    if placement is not None:
        obj.Placement = placement if isinstance(placement, Placement) else Placement(placement)
    if face is not None and 'MakeFace' in obj.PropertiesList:
        obj.MakeFace = bool(face)
    for k, v in props.items():
        setattr(obj, k, v)
    return obj


def make_line(first, last=None):
    """A straight line between two points (or a Part edge's two ends)."""
    if last is None and hasattr(first, 'Vertexes'):
        vs = first.Vertexes
        first, last = vs[0].Point, vs[-1].Point
    return _add('Draft::Wire', 'Line', Points=[Vector(first), Vector(last)], Closed=False)


def make_wire(points, closed=False, placement=None, face=None):
    pts = [Vector(p) for p in points]
    if len(pts) > 2 and pts[0].isEqual(pts[-1]):
        pts.pop()
        closed = True
    return _add('Draft::Wire', 'Wire', placement, face, Points=pts, Closed=bool(closed))


def make_rectangle(length, height=0, placement=None, face=None):
    if isinstance(length, (list, tuple)) and len(length) == 4:
        pts = [Vector(p) for p in length]
        w, h = (pts[1] - pts[0]).Length, (pts[3] - pts[0]).Length
        return _add('Draft::Rectangle', 'Rectangle', Placement(pts[0], Rotation()), face, Length=w, Height=h)
    return _add('Draft::Rectangle', 'Rectangle', placement, face, Length=length, Height=height)


def make_circle(radius, placement=None, face=None, startangle=None, endangle=None):
    props = {'Radius': radius}
    if startangle is not None and endangle is not None and startangle != endangle:
        props['FirstAngle'] = startangle
        props['LastAngle'] = endangle
    return _add('Draft::Circle', 'Circle', placement, face, **props)


def make_polygon(nfaces, radius=1, inscribed=True, placement=None, face=None):
    return _add('Draft::Polygon', 'Polygon', placement, face, FacesNumber=int(nfaces), Radius=radius, DrawMode='inscribed' if inscribed else 'circumscribed')


def make_point(x=0, y=0, z=0, color=None, name='Point', point_size=5):
    p = Vector(x) if isinstance(x, (Vector, tuple, list)) else Vector(x, y, z)
    obj = _doc().addObject('Draft::Point', name)
    for k in ('X', 'Y', 'Z'):
        if k in obj.PropertiesList:
            setattr(obj, k, getattr(p, k.lower()))
    if 'X' not in obj.PropertiesList:
        obj.Placement = Placement(p, Rotation())
    return obj


def make_ortho_array(base, v_x=None, v_y=None, v_z=None, n_x=2, n_y=2, n_z=1, use_link=True, fuse=False):
    return _add('Draft::Array', 'Array', Base=base, ArrayType='ortho', NumberX=int(n_x), NumberY=int(n_y), NumberZ=int(n_z),
                IntervalX=Vector(v_x) if v_x is not None else Vector(10, 0, 0), IntervalY=Vector(v_y) if v_y is not None else Vector(0, 10, 0),
                IntervalZ=Vector(v_z) if v_z is not None else Vector(0, 0, 10), Fuse=bool(fuse))


def make_polar_array(base, number=4, angle=360, center=None, use_link=True, fuse=False):
    return _add('Draft::Array', 'Array', Base=base, ArrayType='polar', NumberPolar=int(number), Angle=angle,
                Center=Vector(center) if center is not None else Vector(), Fuse=bool(fuse))


def make_array(base, arg1, arg2=None, arg3=None, arg4=None, arg5=None, arg6=None, use_link=True):
    """make_array(base, xvector, yvector, xnum, ynum) · (base, xv, yv, zv, xn, yn, zn) · (base, center, angle, number) polar."""
    if isinstance(arg1, (Vector, tuple, list)) and isinstance(arg2, (Vector, tuple, list)) and isinstance(arg3, (Vector, tuple, list)):
        return make_ortho_array(base, arg1, arg2, arg3, arg4 or 1, arg5 or 1, arg6 or 1)
    if isinstance(arg1, (Vector, tuple, list)) and isinstance(arg2, (Vector, tuple, list)):
        return make_ortho_array(base, arg1, arg2, Vector(0, 0, 10), arg3 or 1, arg4 or 1, 1)
    return make_polar_array(base, int(arg3 or 4), arg2 if arg2 is not None else 360, arg1)


def _list(objs):
    return list(objs) if isinstance(objs, (list, tuple)) else [objs]


def move(objs, vector, copy=False):
    """Moves objects by a vector (copies with copy=True); returns what moved."""
    out = []
    v = Vector(vector)
    for o in _list(objs):
        target = o.Document.copyObject(o) if copy else o
        p = target.Placement
        target.Placement = Placement(p.Base + v, p.Rotation)
        out.append(target)
    return out if isinstance(objs, (list, tuple)) else out[0]


def rotate(objs, angle, center=None, axis=None, copy=False):
    """Turns objects by an angle (degrees) about an axis through center (default: Z through the origin)."""
    out = []
    c = Vector(center) if center is not None else Vector()
    a = Vector(axis) if axis is not None else Vector(0, 0, 1)
    for o in _list(objs):
        target = o.Document.copyObject(o) if copy else o
        p = Placement(target.Placement)
        p.rotate(c, a, angle)
        target.Placement = p
        out.append(target)
    return out if isinstance(objs, (list, tuple)) else out[0]


def scale(objs, scale=None, center=None, copy=False):
    """Scales objects through a Part scale object (uniform factor: scale.x)."""
    out = []
    f = Vector(scale).x if isinstance(scale, (Vector, tuple, list)) else float(scale or 1)
    for o in _list(objs):
        s = o.Document.addObject('Part::Scale', 'Scale')
        s.Base = o
        s.Factor = f
        s.Center = Vector(center) if center is not None else Vector()
        out.append(s)
    return out if isinstance(objs, (list, tuple)) else out[0]


# Older camel-case names
makeLine, makeWire, makeRectangle, makeCircle, makePolygon, makePoint, makeArray = make_line, make_wire, make_rectangle, make_circle, make_polygon, make_point, make_array
