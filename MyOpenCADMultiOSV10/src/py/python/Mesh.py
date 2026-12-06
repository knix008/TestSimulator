# Mesh: triangle meshes (STL style). A Mesh lives in Python (points and facets); Mesh.show puts it in the
# document as a mesh object.
#
#   m = Mesh.Mesh(Part.makeSphere(5).tessellate(0.05))
#   print(m.CountFacets, m.Volume)
#   Mesh.show(m, 'Ball')
#   m.write('ball.stl')
import App
from App import Vector, BoundBox
from _bridge import call

__all__ = ['Mesh', 'show', 'read', 'export', 'meshFromShape', 'createBox', 'createSphere', 'createCylinder', 'createCone', 'createTorus']


class Facet:
    def __init__(self, points, indices):
        self.Points = points
        self.PointIndices = indices

    @property
    def Normal(self):
        a, b, c = (Vector(p) for p in self.Points)
        n = (b - a).cross(c - a)
        return n.normalize() if n.Length > 1e-15 else n

    @property
    def Area(self):
        a, b, c = (Vector(p) for p in self.Points)
        return (b - a).cross(c - a).Length / 2


class Mesh:
    """Mesh() empty · Mesh('file.stl') · Mesh([[p1, p2, p3], …]) triangles · Mesh((points, facets)) like Shape.tessellate()."""

    def __init__(self, source=None):
        self._v = []   # flat x, y, z
        self._t = []   # flat i, j, k
        if isinstance(source, str):
            m = call('mesh.read', path=source)
            self._v, self._t = list(m['vertices']), list(m['triangles'])
        elif isinstance(source, Mesh):
            self._v, self._t = list(source._v), list(source._t)
        elif isinstance(source, tuple) and len(source) == 2 and source[1] and isinstance(source[1][0], (tuple, list)) and isinstance(source[1][0][0], int):
            for p in source[0]:
                self._v.extend((float(p[0]), float(p[1]), float(p[2])))
            for f in source[1]:
                self._t.extend(int(i) for i in f[:3])
        elif source:
            for tri in source:
                self.addFacet(*tri)

    # building
    def addFacet(self, a, b=None, c=None):
        if b is None:
            a, b, c = a
        n = len(self._v) // 3
        for p in (a, b, c):
            self._v.extend((float(p[0]), float(p[1]), float(p[2])))
        self._t.extend((n, n + 1, n + 2))

    def addFacets(self, facets):
        for f in facets:
            self.addFacet(*f)

    def addMesh(self, other):
        n = len(self._v) // 3
        self._v.extend(other._v)
        self._t.extend(i + n for i in other._t)

    def copy(self):
        return Mesh(self)

    def translate(self, x, y=None, z=None):
        if y is None:
            x, y, z = x
        for i in range(0, len(self._v), 3):
            self._v[i] += x
            self._v[i + 1] += y
            self._v[i + 2] += z

    def transform(self, matrix):
        for i in range(0, len(self._v), 3):
            p = matrix.multVec((self._v[i], self._v[i + 1], self._v[i + 2]))
            self._v[i:i + 3] = [p.x, p.y, p.z]

    # reading
    @property
    def Points(self):
        return [Vector(self._v[i], self._v[i + 1], self._v[i + 2]) for i in range(0, len(self._v), 3)]

    @property
    def Topology(self):
        return (self.Points, [tuple(self._t[i:i + 3]) for i in range(0, len(self._t), 3)])

    @property
    def Facets(self):
        pts = self.Points
        return [Facet([pts[self._t[i]], pts[self._t[i + 1]], pts[self._t[i + 2]]], tuple(self._t[i:i + 3])) for i in range(0, len(self._t), 3)]

    CountPoints = property(lambda s: len(s._v) // 3)
    CountFacets = property(lambda s: len(s._t) // 3)

    def _measure(self):
        return call('mesh.measure', mesh=self._data())

    @property
    def Volume(self):
        return self._measure()['volume']

    @property
    def Area(self):
        return self._measure()['area']

    @property
    def BoundBox(self):
        b = BoundBox(float('inf'), float('inf'), float('inf'), float('-inf'), float('-inf'), float('-inf'))
        for p in self.Points:
            b.add(p)
        return b if self._v else BoundBox()

    def _data(self):
        return {'vertices': self._v, 'triangles': self._t}

    def write(self, path, name='mesh'):
        """Saves the mesh as ASCII STL."""
        lines = [f'solid {name}']
        for f in self.Facets:
            n = f.Normal
            lines.append(f'  facet normal {n.x:.6e} {n.y:.6e} {n.z:.6e}')
            lines.append('    outer loop')
            for p in f.Points:
                lines.append(f'      vertex {p.x:.6e} {p.y:.6e} {p.z:.6e}')
            lines.append('    endloop')
            lines.append('  endfacet')
        lines.append(f'endsolid {name}')
        return call('file.write', path=str(path), text='\n'.join(lines) + '\n')

    def __repr__(self):
        return f'<Mesh object ({self.CountPoints} points, {self.CountFacets} facets)>'


def show(mesh, name='Mesh'):
    doc = App.ActiveDocument or App.newDocument()
    return doc.getObject(call('mesh.show', id=doc._id, mesh=mesh._data(), name=name))


def read(path):
    return Mesh(str(path))


def meshFromShape(Shape=None, LinearDeflection=0.1, **kw):
    m = call('mesh.fromShape', ref=Shape, deflection=LinearDeflection)
    out = Mesh()
    out._v, out._t = list(m['vertices']), list(m['triangles'])
    return out


def export(objects, path):
    out = Mesh()
    for o in objects:
        if isinstance(o, Mesh):
            out.addMesh(o)
            continue
        data = call('obj.mesh', id=o._doc, name=o.Name)
        if data:
            m = Mesh()
            m._v, m._t = list(data['vertices']), list(data['triangles'])
            out.addMesh(m)
        else:
            out.addMesh(meshFromShape(o.Shape))
    return out.write(path)


def _from(shape):
    return meshFromShape(shape, 0.05)


def createBox(length=10, width=10, height=10):
    import Part
    return _from(Part.makeBox(length, width, height))


def createSphere(radius=5, sampling=50):
    import Part
    return _from(Part.makeSphere(radius))


def createCylinder(radius=2, length=10, closed=True, edgelen=1, sampling=50):
    import Part
    return _from(Part.makeCylinder(radius, length))


def createCone(radius1=2, radius2=4, length=10, closed=True, edgelen=1, sampling=50):
    import Part
    return _from(Part.makeCone(radius1, radius2, length))


def createTorus(radius1=10, radius2=2, sampling=50):
    import Part
    return _from(Part.makeTorus(radius1, radius2))
