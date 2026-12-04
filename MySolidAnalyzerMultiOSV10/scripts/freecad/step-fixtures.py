# CAD files for the import tests, made by real FreeCAD (FreeCADCmd): each shape is written as STEP and IGES,
# with its exact volume and area in volumes.json. Run through scripts/make-cad-fixtures.mjs (the output
# folder comes in the environment, MYSOLIDANALYZER_FC_OUT: FreeCADCmd takes its arguments as files to open).
import json
import math
import os

import FreeCAD as App
import Part

V = App.Vector
out = os.environ["MYSOLIDANALYZER_FC_OUT"]
shapes = {}

# A box with rounded vertical edges, then rounded top edges: cylinders, tori and spheres at the corners.
b = Part.makeBox(60, 40, 20, V(-30, -20, 0))
b = b.makeFillet(6, [e for e in b.Edges if abs(e.Vertexes[0].Point.z - e.Vertexes[-1].Point.z) > 1e-6])
b = b.makeFillet(3, [e for e in b.Edges if all(abs(v.Point.z - 20) < 1e-6 for v in e.Vertexes)])
shapes["rounded-box"] = b

# A loft from a circle to a square: B-spline side faces.
w1 = Part.Wire(Part.makeCircle(15, V(0, 0, 0)))
w2 = Part.makePolygon([V(-12, -12, 40), V(12, -12, 40), V(12, 12, 40), V(-12, 12, 40), V(-12, -12, 40)])
shapes["loft"] = Part.makeLoft([w1, w2], True, False)

# A vase: a spline profile turned about Z (a surface of revolution), closed by two discs.
spline = Part.BSplineCurve()
spline.interpolate([V(10, 0, 0), V(16, 0, 12), V(9, 0, 26), V(13, 0, 40)])
prof = Part.Wire([Part.LineSegment(V(0, 0, 0), V(10, 0, 0)).toShape(), spline.toShape(), Part.LineSegment(V(13, 0, 40), V(0, 0, 40)).toShape(), Part.LineSegment(V(0, 0, 40), V(0, 0, 0)).toShape()])
shapes["vase"] = Part.Face(prof).revolve(V(0, 0, 0), V(0, 0, 1), 360)

# An elliptic prism: an ellipse pushed along Z.
shapes["ellipse-prism"] = Part.Face(Part.Wire(Part.Ellipse(V(0, 0, 0), 20, 10).toShape())).extrude(V(0, 0, 15))

# A sphere with a hole through its poles, and a half sphere on a plate.
shapes["sphere-hole"] = Part.makeSphere(20).cut(Part.makeCylinder(6, 60, V(0, 0, -30)))
shapes["dome"] = Part.makeSphere(15).common(Part.makeBox(40, 40, 20, V(-20, -20, 0))).fuse(Part.makeBox(40, 40, 4, V(-20, -20, -4)))

# A full torus, a cone to its apex and a quarter pipe bend.
shapes["torus"] = Part.makeTorus(20, 6)
shapes["cone"] = Part.makeCone(15, 0, 30)
bend = Part.makeTorus(30, 8, V(0, 0, 0), V(0, 0, 1), -180, 180, 90)
shapes["pipe-bend"] = bend.cut(Part.makeTorus(30, 5, V(0, 0, 0), V(0, 0, 1), -180, 180, 90))

# A plate with a slot and two countersunk holes (planes, cylinders, cones).
plate = Part.makeBox(80, 50, 10, V(-40, -25, 0))
slot = Part.makeBox(30, 10, 20, V(-15, -5, -5)).fuse([Part.makeCylinder(5, 20, V(-15, 0, -5)), Part.makeCylinder(5, 20, V(15, 0, -5))])
for x in (-30, 30):
    slot = slot.fuse([Part.makeCylinder(3, 20, V(x, 15, -5)), Part.makeCone(3, 7, 4, V(x, 15, 6))])
shapes["plate"] = plate.cut(slot).removeSplitter()

info = {}
for name, s in shapes.items():
    s = Part.Solid(s) if s.ShapeType == "Shell" else s
    s.exportStep(os.path.join(out, name + ".step"))
    s.exportIges(os.path.join(out, name + ".iges"))
    info[name] = {"volume": s.Volume, "area": s.Area, "solids": len(s.Solids), "faces": len(s.Faces), "box": [s.BoundBox.XMin, s.BoundBox.YMin, s.BoundBox.ZMin, s.BoundBox.XMax, s.BoundBox.YMax, s.BoundBox.ZMax]}

# Several solids in one file.
many = Part.makeCompound([shapes["torus"].translated(V(0, 0, 0)), shapes["cone"].translated(V(60, 0, 0)), shapes["ellipse-prism"].translated(V(-60, 0, 0))])
many.exportStep(os.path.join(out, "three-solids.step"))
info["three-solids"] = {"volume": many.Volume, "area": many.Area, "solids": len(many.Solids), "faces": len(many.Faces), "box": [many.BoundBox.XMin, many.BoundBox.YMin, many.BoundBox.ZMin, many.BoundBox.XMax, many.BoundBox.YMax, many.BoundBox.ZMax]}

# An assembly: a bracket and the same plate twice (turned and moved; the plate is not symmetric, so its centre
# of mass shows the turn), as placed parts of an App::Part —
# written with the assembly structure (one product used twice, placements as transformations).
import Import
doc = App.newDocument("asm")
asm = doc.addObject("App::Part", "Assembly")
placed = []
for name, shape, pos, angle in [("Bracket", shapes["rounded-box"], V(0, 0, 0), 0), ("PlateA", shapes["plate"], V(100, 20, 5), 30), ("PlateB", shapes["plate"], V(-80, 60, 0), 90)]:
    f = doc.addObject("Part::Feature", name)
    f.Shape = shape
    f.Placement = App.Placement(pos, App.Rotation(V(0, 0, 1), angle))
    asm.addObject(f)
    placed.append(shape.transformed(f.Placement.toMatrix()))
doc.recompute()
Import.export([asm], os.path.join(out, "assembly.step"))
whole = Part.makeCompound(placed)
info["assembly"] = {"volume": whole.Volume, "area": whole.Area, "solids": len(whole.Solids), "faces": len(whole.Faces), "box": [whole.BoundBox.XMin, whole.BoundBox.YMin, whole.BoundBox.ZMin, whole.BoundBox.XMax, whole.BoundBox.YMax, whole.BoundBox.ZMax], "centroids": [[c.x, c.y, c.z] for c in (q.Solids[0].CenterOfMass for q in placed)]}

with open(os.path.join(out, "volumes.json"), "w") as f:
    json.dump(info, f, indent=1, sort_keys=True)
print("ok", len(info))
