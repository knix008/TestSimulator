# MyOpenCAD Tutorial

In this tutorial you build a mounting plate with a hole and rounded corners from scratch. You draw a sketch, fix its size with constraints, make a solid with a pad, a pocket and fillets, then save it and export it as STEP. At the end you see how to write the same shape as a CSG script and how to drive dimensions from a spreadsheet. It takes about 30 minutes.

The whole screen and every feature are described in the [user's guide](UsersGuide.en.md). The **guided tour** (F11) inside the program shows the same things by driving the program itself.

## 1. A new document and a workbench

1. On the start page, press **New › Part Design**. (Or press Ctrl+N, then choose **Part Design** with the workbench button on the toolbar.)
2. An empty document opens in a new tab. On the left is the model tree, in the middle the 3D view, on the right the property panel.

![New document](images/en/t-new.webp)

3. Press **Create body** on the toolbar. `Body` appears in the tree in bold; the features you make from now on go into this body.

## 2. Drawing a sketch

1. Press **Create sketch**. Nothing is selected, so the task panel on the left asks for a plane. Choose **XY plane (top)** and press **OK**.

![Choosing the sketch plane](images/en/t-plane.webp)

2. The view looks straight at the sketch plane and the toolbar changes to the Sketcher tools.
3. Pick **Rectangle** (the first tool of the rectangle group), click one corner in the 3D view, then the opposite corner. Together with the four lines you get coincident corners, horizontal top and bottom lines and vertical sides, all added automatically.

![The sketch with a rectangle](images/en/t-sketch.webp)

4. Look at the **degrees of freedom** in the task panel: still 4 (two for the position, two for the width and height).

## 3. Constraints and dimensions

1. Click the top line and press the **horizontal distance** dimension. Type `60` and press Enter: the line becomes 60 mm long.
2. Select the left line and give it a **vertical distance** of `40`.
3. Select the origin (the point in the middle) and the rectangle's bottom-left corner together with Ctrl, and give them a **horizontal distance** of `30`; select both again and give a **vertical distance** of `20`. The rectangle is now centred on the origin.
4. The task panel shows **0** degrees of freedom: the sketch is fully constrained.
5. Press **Close** in the task panel. `Sketch` appears in the tree, inside the body.

> Dimension values can be expressions. Writing the vertical dimension as `=60 * 2 / 3`, for example, keeps it in step with the width.

## 4. Pad

1. Select `Sketch` in the tree and press **Pad**.
2. In the task panel leave **Length** at `10 mm`. The preview shows in the 3D view at once. **Type** offers two lengths, symmetric, through all and more.

![Pad](images/en/t-pad.webp)

3. Press **OK**: a 60 × 40 × 10 mm plate. Press `0` for the isometric view and orbit it with a left drag.

## 5. A hole with a pocket

1. Click the top face of the plate. It is highlighted and the status bar shows its name, such as `Face6`.
2. Press **Create sketch**: this time the sketch goes on the selected face.
3. Draw a circle in the middle with the **Circle** tool and give it a **diameter** of `16`. Make its centre **coincident** with the origin.
4. **Close** the sketch, keep it selected and press **Pocket**.
5. Set **Type** to **Through all** and press **OK**.

![Pocket](images/en/t-pocket.webp)

## 6. Fillets

1. Click the four vertical edges of the plate one after another, holding Ctrl.
2. Press **Fillet** and set the radius to `5 mm`. **OK**.

![The finished plate](images/en/t-fillet.webp)

The tree now holds `Sketch`, `Pad`, `Sketch001`, `Pocket` and `Fillet` inside `Body`. Double-click an earlier feature and change its values: every later feature recomputes to match. Try setting the `Pad` length to `15 mm`; the hole and the fillets follow. Ctrl+Z takes it back.

## 7. Saving and exporting

1. **Save** (Ctrl+S) writes a `.myocad` document. Every feature and dimension is kept, ready to edit later.
2. To hand the part to another CAD program or a 3D printer, press **Export** (Ctrl+E) and choose a format:
   - **STEP**: exact surfaces with names and colours, for other CAD programs.
   - **STL** / **3MF**: triangle meshes for 3D printers.
   - **DXF**: 2D outlines (sketches, drawings).
3. **Print** (Ctrl+P) prints the current 3D view from a print window of its own, with paper and margins.

## 8. The same shape as a CSG script

Switch to the **CSG Script** workbench, press **Add CSG script** and change the **Code** property to:

```scad
difference() {
  cube([40, 30, 10]);
  for (x = [10 : 10 : 30])
    translate([x, 15, -1]) cylinder(h = 12, r = 3, $fn = 32);
}
```

![CSG script](images/en/t-scad.webp)

`for` makes three holes and `difference` takes them out of the plate. A variable at the top such as `hole_r = 3; // [1:0.5:6]` becomes a slider in the **Customizer**. Scripts open and save as `.scad` files.

## 9. Dimensions from a table

1. Open the sample **Table-driven box** on the start page.
2. Double-click `Spreadsheet` in the tree to open the table. The cells carry aliases such as `length` and `width`.
3. The box's `Length` property is the expression `=Spreadsheet.length` (ƒ in front of the field).
4. Change a value in the table and the box recomputes at once.

![A box driven by a table](images/en/t-sheet.webp)

## Next steps

- Open the 84 **samples** on the start page. Each is built by code; double-click the features in the tree to change their values.
- The [workbenches](UsersGuide.en.md#workbenches) chapter of the user's guide covers every tool of Part, Sketcher, Part Design, CSG scripts, Draft, Mesh, Points, Surface, BIM, Reverse engineering, Assembly, Technical drawing, CAM, FEM, Material, Inspection and Robot.
- In the console (Ctrl+\`) build models with scripts such as `app.create('part.sphere')`, and record your work as a macro.
