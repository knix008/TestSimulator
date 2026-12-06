# Sketcher: 2D sketches with geometric constraints, solved by the program's sketch solver.
#
#   sk = doc.addObject('Sketcher::SketchObject', 'Sketch')
#   sk.addGeometry(Part.LineSegment(App.Vector(0, 0, 0), App.Vector(20, 0, 0)))      # → 0
#   sk.addGeometry(Part.LineSegment(App.Vector(20, 0, 0), App.Vector(20, 10, 0)))    # → 1
#   sk.addConstraint(Sketcher.Constraint('Coincident', 0, 2, 1, 1))
#   sk.addConstraint(Sketcher.Constraint('Horizontal', 0))
#   sk.addConstraint(Sketcher.Constraint('DistanceX', 0, 20))
#
# Point positions: 1 start, 2 end, 3 centre. Geometry -1 is the horizontal axis and -2 the vertical one
# (their point 1 is the origin). Angles are in radians.
import App
from _bridge import call

__all__ = ['Constraint', 'SketchObject']

TYPES = ('Coincident', 'Horizontal', 'Vertical', 'Parallel', 'Perpendicular', 'Tangent', 'Equal', 'Concentric', 'Coradial', 'Collinear',
         'PointOnObject', 'Symmetric', 'Fixed', 'Block', 'Lock', 'Distance', 'DistanceX', 'DistanceY', 'Radius', 'Diameter', 'Angle')


class Constraint:
    def __init__(self, type, *args):
        if type not in TYPES:
            raise ValueError(f'unknown constraint type {type!r}; one of: {", ".join(TYPES)}')
        self.Type = type
        self.args = list(args)
        self.Name = ''

    @property
    def Value(self):
        for a in reversed(self.args):
            if isinstance(a, float) or hasattr(a, 'Value'):
                return float(a)
        return None

    def _to_host(self):
        return {'type': self.Type, 'args': [a if not isinstance(a, str) else a for a in self.args]}

    def __repr__(self):
        return f"<Constraint '{self.Type}'>"


class SketchObject(App.DocumentObject):
    def addGeometry(self, geometry, construction=False):
        many = isinstance(geometry, (list, tuple))
        items = list(geometry) if many else [geometry]
        geos = []
        for g in items:
            if not hasattr(g, '_sketch'):
                raise TypeError('addGeometry takes Part.LineSegment, Part.Circle, Part.ArcOfCircle or Part.Point')
            d = g._sketch()
            d['construction'] = bool(construction or getattr(g, 'Construction', False))
            geos.append(d)
        out = call('sketch.addGeometry', id=self._doc, name=self._name, geos=geos)
        return out if many else (out[0] if out else -1)

    def addConstraint(self, constraint):
        many = isinstance(constraint, (list, tuple))
        items = list(constraint) if many else [constraint]
        out = call('sketch.addConstraint', id=self._doc, name=self._name, list=items)
        return out if many else out[0]

    def delGeometry(self, index):
        call('sketch.delGeometry', id=self._doc, name=self._name, index=int(index))

    def delConstraint(self, index):
        call('sketch.delConstraint', id=self._doc, name=self._name, index=int(index))

    def setDatum(self, index, value):
        call('sketch.setDatum', id=self._doc, name=self._name, index=index, value=value)

    def getDatum(self, index):
        c = call('sketch.info', id=self._doc, name=self._name)['constraints']
        if isinstance(index, str):
            for k in c:
                if k['name'] == index:
                    return k['value']
            raise NameError(index)
        return c[index]['value']

    def renameConstraint(self, index, name):
        raise NotImplementedError('name a dimension when it is added: Constraint(..., value, "name")')

    def toggleConstruction(self, index):
        call('sketch.toggleConstruction', id=self._doc, name=self._name, index=int(index))

    def solve(self):
        """0 when every constraint holds, -1 when the solver failed, -3 when the constraints conflict."""
        return call('sketch.solve', id=self._doc, name=self._name)

    @property
    def GeometryCount(self):
        return len(call('sketch.info', id=self._doc, name=self._name)['geometry'])

    @property
    def ConstraintCount(self):
        return len(call('sketch.info', id=self._doc, name=self._name)['constraints'])

    @property
    def DegreesOfFreedom(self):
        return call('sketch.info', id=self._doc, name=self._name)['dof']

    @property
    def GeometryTypes(self):
        return [g['type'] for g in call('sketch.info', id=self._doc, name=self._name)['geometry']]

    @property
    def ConstraintTypes(self):
        return [c['type'] for c in call('sketch.info', id=self._doc, name=self._name)['constraints']]


App.registerObjectClass('sketch', SketchObject)
