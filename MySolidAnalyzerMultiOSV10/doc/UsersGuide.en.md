# MySolidAnalyzer User's Guide

MySolidAnalyzer analyses parts and assemblies in 3D. One project covers structural analysis (static, modal, buckling, harmonic, transient, response spectrum, random vibration, fatigue, nonlinear, explicit dynamics, rigid body dynamics), heat transfer (steady, transient, thermal stress), fluid flow (CFD with heat transfer, fluid–structure interaction), electromagnetics (electrostatics, DC current, magnetostatics), acoustics (modal, harmonic), topology optimisation and design exploration.

The solvers are written in Rust. The desktop app (Windows, macOS, Linux) runs them natively; the web version runs the same code compiled to WebAssembly. Both give the same results.

## 1. The window

![Start page](images/en/start.png)

- **Menu bar**: Start, File, Edit, View, Insert, Solve, Tools, Help, with the window buttons at the right.
- **Toolbar**: new project, open, save, print, export, undo/redo, generate mesh, solve, stop, view direction, display style, animation, unit system, theme, language, settings, about. When the window is narrow the names go and the icons stay.
- **Workspace tabs**: Project, Model, Engineering Data, Design Exploration.
- **Left panel**: on the Model tab the **Tools** on top (the Geometry, Setup, Mesh, Solution and Display tabs with their buttons) and the outline below. Drag the line between them to resize the tools, and fold them with the ˄ button in their head. With the left panel collapsed the tools move to a ribbon above the 3D view. On the Project tab it holds the toolbox.
- **Right panel (Properties)**: the properties and settings of the selection (dimensions, material, load values, analysis settings, result display).
- **Bottom panel (Output)**: messages, graph, table.
- Each panel has an icon, a title and a collapse button in its head; collapsed, only the expand button and a vertical title stay. The three buttons at the right of the menu bar (left of the window buttons) collapse and expand the left, bottom and right panels. Drag the lines between panels to resize them.
- **Right-click menus** fit each panel: outline items (rename, material, hide, show only this body, suppress, duplicate, delete, solve, add linked …), the toolbox, the schematic, the properties, the output (copy messages, save a chart or copy its data, copy tables) and the 3D view (select or hide a body, add a condition on this face, add or remove a face, views, display styles).
- **Status bar**: progress, active system, mesh size, units, solver, theme, language, clock. Drag the bottom-right corner to resize the window.

## 2. The start page

Cards move by their handle and resize from their corner; **Arrange** restores the first layout.

- **Actions**: new project, open, import CAD or STL, continue, user's guide, settings, about, exit
- **Recent**: recently opened projects
- **New analysis system**: the 23 analyses by physics; a click starts a project with that system
- **Example projects**: 76 examples with geometry, materials, loads and supports in place, ready to solve
- **Background**: the moving background and its speed

## 3. The project schematic

![Project schematic](images/en/schematic.png)

Each analysis system is a block; its cells are the order of work:

1. **Engineering Data**: materials
2. **Geometry**: bodies
3. **Model (mesh)**: element size and order
4. **Setup**: analysis settings, loads and supports
5. **Solution**: solve
6. **Results**: see the results

The mark at the right of a cell is its state: green tick done, grey question mark to do, amber arrows out of date, red failed.

- Click a system in the **toolbox** on the left to add it.
- The block's ▾ (or its right-click menu) offers **linked** follow-ups that take over its loads and supports and appear to its right with an arrow: static → buckling, fatigue, nonlinear; modal → harmonic, transient, spectrum, random; thermal → thermal stress.
- All systems share the geometry and the materials.

## 4. Geometry

Add bodies from **Geometry** in the **Tools** at the left of the **Model** tab:

- Primitives: box, cylinder, tube, sphere, cone, torus, prism
- Parts: plate with hole, L bracket, I-beam, channel, flange, stepped shaft, heat sink, pipe
- Beams and shells: beams (rectangular, round, pipe, I and box sections) and shells (plate, cylinder). A beam is a line body along X solved with 3D Timoshenko beam elements of its section; a shell is a surface body (its mid-surface with a thickness) solved with 3-node shell elements (membrane + DKT bending). Beams and shells whose ends or edges meet are joined (frames, plate joints); pick a beam end or side and a shell surface or edge for supports and loads. A fixed support also holds the rotations, a displacement support leaves them free (simply supported). They are solved in static, modal, buckling, harmonic, transient, spectrum and random analyses; the stress shown is the beam's outer fibre (axial + bending + torsion) and the larger of the shell's top and bottom surfaces. A shell may have a **layup** (plies from the bottom: thickness and fibre angle); with a composite material it is solved with classical laminate theory (membrane–bending coupling included), and **Composite failure** shows the largest Tsai-Wu inverse reserve factor of the plies (1 = failure).
- Fluid and electromagnetics: duct, bent channel, wing section, coil, disc magnet, electrode plate
- Profiles: **extruded profile** (a polygon section pushed straight) and **revolved profile** (a section turned about an axis)
- **Import CAD (STEP, IGES)**: the solids of STEP (AP203, AP214, AP242; .step, .stp) and IGES (.iges, .igs) files as bodies. Planes, cylinders, cones, spheres, tori, B-splines (rational too), surfaces of revolution and extrusion, assembly placements (one part used several times too), part and instance names and units (mm, m, inch …) are read. Curved faces are cut into triangles whose chords stay within 0.1 % of the model size; an edge two faces share is divided the same way on both, so the solid comes out closed. Dropping a file on the window or opening it works too.
- **Import STL**: a closed triangle mesh (binary or text)
- **Boolean operation**: subtract another body (the tool) from a body, unite with it, or keep only the overlap. Tool bodies are not meshed on their own.
- **The chosen body**: duplicate, delete, hide, show only this body, show all (the last row of the Geometry tools).

Choose a body in the outline: the details show its name, material, suppression, local element size, dimensions, position and rotation. Change values with − / + or by typing. The eye hides a body. Touching bodies share nodes and are bonded.

Z is up; lengths are in mm.

## 5. Engineering Data

![Engineering Data](images/en/data.png)

Pick a project material on the left and edit its properties on the right. The library holds 24 materials (metals, polymers, unidirectional carbon and glass fibre composites, electronics, magnetic materials, fluids). Values apply to this project only.

| Analysis | Properties used |
|---|---|
| Structural | density, Young's modulus, Poisson's ratio, yield and ultimate strength, tangent modulus |
| Hyperelastic, creep | Mooney–Rivlin C10, C01, compressibility D1 (rubber); Norton creep A, n, m (heat-resistant steel) |
| Fatigue | fatigue strength coefficient σf′ and exponent b, fatigue ductility coefficient εf′ and exponent c, endurance limit |
| Thermal | conductivity, specific heat, thermal expansion, emissivity, latent heat with the solidus and liquidus (melting) |
| Electric | resistivity, relative permittivity; piezoelectric ceramics: stiffness cᴱ, piezoelectric constants e, permittivity εˢ (PZT-4, PZT-5A, PZT-5H in the library) |
| Magnetic | relative permeability |
| Fluid and acoustics | density, viscosity, speed of sound, volumetric expansion |

## 6. Mesh

The **Mesh** tools generate the mesh, open its settings, switch between linear and quadratic elements, cut a section (to see the mesh inside) and change the display style. Choose **Mesh** in the outline to set the element size, element order and maximum nodes. Size 0 is automatic (a 25th of the model). **Generate mesh** builds it and shows the node and element counts, element quality, aspect ratio and the quality histogram.

- **Linear (TET4)**: fast. Explicit dynamics and magnetostatics use linear elements.
- **Quadratic (TET10)**: better stresses and frequencies; mid-side nodes follow curved surfaces.

The mesher splits a rectilinear grid into tetrahedra and moves the boundary nodes onto the surfaces: faces parallel to the axes are exact, curved faces are approximated to the element size. Bodies apart by less than an element keep their own nodes, faces narrower than an element (a shaft's shoulder) make their body finer by themselves, and a wire lying on a plate is filled to an even strip where the gap is half an element.

**Hex dominant** keeps the grid cells inside a body whole (hexahedra, and wedges where two of them fit); the cells a curved surface cuts are meshed like the tetrahedral method, so holes and rims stay round.

### Local sizing

Under **Mesh** › **Local sizing**, **Add face sizing** or **Add edge sizing** creates a sizing control. With it selected, click faces in the 3D view (for an edge, click a face near the edge: the nearest edge to the next face is taken). Its **element size** applies at the picked faces or edges and grows by half the distance away from them, back to the mesh size. The elements are bisected along their longest edge until they are that small, so the rest of the mesh stays as it was; new nodes on a face or an edge lie on it. Suppressed controls are left out. Sizing takes effect the next time the mesh is generated or the system is solved.

### Adaptive refinement

A **Static Structural** system can refine itself: turn on **Adaptive refinement** in its analysis settings. Each round solves, estimates the error of the stresses (the elements' own stresses against the smoothed nodal stresses, in energy), and halves the elements with the largest error (**share of elements refined**) before meshing again. It stops when the **estimated relative error** is below the **target**, after the **refinement rounds**, or when the mesh passes half the maximum nodes. The result is that of the last mesh; **Error indicator** shows where the error is, the **Graph** tab shows the error and the peak stress against the nodes. Adaptive refinement takes one load step and no contacts that open or slide.

## 7. Loads and supports

![Setting up a load](images/en/setup.png)

The **Setup** tools show only the conditions the active system understands. Their last row holds add contact and automatic contacts (structural analyses), analysis settings, clear the faces (of the chosen condition) and suppress (leave the chosen body, condition or contact out of the analysis for a while). A new condition is selected in the outline; **click faces** in the 3D view to add them or take them out. Conditions on bodies take their bodies in the details.

| Category | Conditions |
|---|---|
| Supports | fixed, displacement, frictionless, symmetry (half and quarter models), cyclic symmetry (one sector of a part repeated N times about an axis: pick its two cut faces; a modal analysis finds the modes of every harmonic index 0 … N/2 and names each with its index), elastic, remote displacement, bushing (faces on two bodies joined by translational and rotational springs) |
| Loads | force, remote force, point mass (a lumped mass carried by faces: it counts in the frequencies and in gravity), bolt pretension, pressure, moment, bearing load, gravity, acceleration, rotational velocity, thermal condition |
| Explicit | initial velocity, rigid wall |
| Rotordynamics | disk (mass, polar inertia Ip, diametral inertia Id), bearing (lateral stiffness and damping, axial stiffness), fixed, displacement |
| Rigid body dynamics | joint (revolute, spherical, fixed), spring and damper, initial velocity, initial angular velocity, force, moment, gravity |
| Thermal | temperature, convection, heat flux, heat flow, radiation (to the ambient), surface-to-surface radiation, heat generation, heat power, body temperature |
| Electric | voltage (faces or bodies), current, volume and surface charge; piezoelectric: floating electrode, polarization |
| Magnetic | coil (loop or straight), permanent magnet |
| Acoustic | normal velocity, acoustic pressure, absorbing |
| Fluid | inlet, outlet (internal flow), porous zone, rotating zone; free surface: liquid region, outlet (open to the air) |

Colours: supports blue, loads red, thermal orange, electric purple, magnetic teal, acoustic pink, fluid green; the selected condition deep blue.

**Contacts**: touching bodies are bonded by default. A contact can be bonded, no separation, frictionless, rough or frictional; frictionless and frictional are solved by the nonlinear static analysis.

**Post-buckling (nonlinear buckling)**: turn on the **arc length** in the nonlinear analysis settings and the load factor becomes an unknown too, so the solution follows the path past limit points where the load peaks (collapse, snap-through). Turn on large deflection with it; the **imperfection** is the size of a deflection in the shape of the first buckling mode (at full load). The table gives the **limit load factor** at the first limit point and the graph the load–displacement curve. The run ends when the load factor reaches 1 or at the **maximum arc steps**. **Find contacts** finds the touching body pairs in the mesh.

**Load steps**: set **Number of steps** above 1 in a static structural system's analysis settings and the loads, displacements, gravity, acceleration, rotational velocity and thermal condition get **Step multipliers** in their details, one row a step. At the end of each step the condition's value is multiplied by its factor (0 switches it off for the step, a negative factor reverses it, later steps without an entry keep the last one). The stiffness is built once and each step is solved for its own loads; the steps end at 1, 2, 3 … s. The **Load steps** example shows a bracket load that changes over three steps.

## 8. Solving

**Solve** (F5) solves the active system, **Solve all** every system. The progress window and the status bar show the stage (meshing, assembling, solving equations, the eigenproblem …); **Stop** ends it.

| System | Method |
|---|---|
| Static, thermal stress | 4/10-node tetrahedra, preconditioned conjugate gradients (incomplete Cholesky + rigid-body coarse space), multiple load steps (a factor table per condition) |
| Modal, buckling, acoustic modes | LOBPCG eigensolver |
| Harmonic, spectrum, random | mode superposition |
| Transient structural | Newmark average acceleration |
| Nonlinear | Newton–Raphson, J2 plasticity, total Lagrangian large deflection, hyperelasticity (Mooney–Rivlin), Norton creep, penalty contact, step bisection, arc length (Crisfield: past limit points and snap-through into the post-buckling path, an imperfection in the shape of the first buckling mode, the limit load factor) |
| Fatigue | stress-life (S-N) and strain-life (ε-N, Neuber), mean stress corrections, rainflow counting of load histories |
| Explicit | central differences, corotational tetrahedra, plasticity, erosion, body-to-body contact, mass scaling |
| Rotordynamics | a shaft of beams with disks and bearings, the gyroscopic matrix; at each speed the eigenvalues of the state equations reduced to the standstill modes give the Campbell diagram (forward and backward whirl) and the critical speeds (where a whirl meets the 1× line) |
| Rigid body dynamics | Newton–Euler, joints as Lagrange-multiplier constraints (Baumgarte stabilisation), mass and inertia integrated over the mesh |
| Fluid–structure interaction | one-way: the flow first, then a static analysis under the fluid pressure on the body surfaces |
| Thermal | steady and backward Euler, radiation by iteration, surface-to-surface radiation (gray diffuse radiosity, view factors with blocking), phase change (latent heat as a capacity at the integration points, iterated each step) |
| Piezoelectric | displacement and potential coupled (stress–charge form); the free potentials eliminated exactly, conjugate gradients on the rest; modes with the electrodes shorted or open; a sweep by modes plus the static solution (admittance) |
| Structure–acoustic | the structure's modes in vacuo and the fluid's with rigid walls, each enriched with its static response to the other, coupled through the shared interface (u–p form); dense eigenvalues for the modes, a dense complex solve per frequency |
| Fluid | Cartesian projection method, semi-Lagrangian advection (conservative diffusion), turbulence models k-ω SST (default), k-ε (standard, realizability-limited) and LES (Smagorinsky) — the two-equation models with wall functions (log law and viscous sublayer), inlet turbulence intensity and viscosity ratio, results k, ε, νt/ν, wall y⁺ and a y⁺ table (they match Dean's friction in a plane channel), species transport (fuel, oxygen and product mass fractions, conservative finite volumes, inlet fuel fraction and fuel regions) and eddy-dissipation (EDM) one-step combustion (methane, propane, hydrogen, ethanol; the heat goes to the temperature, a combustion-efficiency table; a lean premixed flame heats the gas by Y_F Δh_c / c_p), buoyancy, conjugate heat, Darcy–Forchheimer porous zones, moving reference frame, one-way particle tracking (Schiller–Naumann drag) |
| Free surface | volume of fluid on the same grid: a limited (superbee) split advection of the liquid fraction with a divergence correction that keeps the volume, a projection with the density jump; the surface by marching tetrahedra |
| Electromagnetics | nodal elements (electrostatic, DC), edge elements (magnetostatic) |
| Topology | SIMP, sensitivity filter, optimality criteria |

### Porous zones, rotating zones, particles and free surface

- **Porous zone** (fluid flow): pick a body inside the flow's domain; its volume stays fluid but resists the flow with a Darcy–Forchheimer sink −(μ/K)u − ½ρC₂|u|u — a filter, a packed bed, a heat-exchanger core. Enter the permeability K (m²) and the inertial resistance C₂ (1/m; 0 for pure Darcy flow). The table gives the zone's pressure drop and the flow through it; the walls of the zone body do not count in the forces.
- **Rotating zone** (fluid flow): pick a body around a fan, an impeller or a stirrer and give the speed (rpm), the axis and a point on it. The zone is solved in a frame turning with it (a moving reference frame: the momentum equation gains the Coriolis and centrifugal terms; outside the zone the frame stands still), and the walls inside it turn with it. The table gives the torque on the walls about the axis. Use it for steady operating points; the blades do not move relative to the casing.
- **Particles** (fluid flow analysis settings): turn on **Particle tracking** and give the number, the diameter and the density. After the flow is solved the particles start from the inlets and follow it one way (drag, gravity and buoyancy; they do not change the flow). The result **Particle paths** draws them coloured by speed through the translucent bodies; the table gives the share leaving through the outlets, the share stopped on walls and the mean residence time, and the **Graph** tab the residence-time distribution. Heavy particles in a slow flow settle; very small ones follow the streamlines.
- **Free Surface Flow**: a liquid and a gas in a tank body — sloshing, a dam break, filling. Choose the tank in the analysis settings, add a **Liquid region** with the bodies the liquid starts in, and pick faces of the tank as **Outlets** to open it to the air (a closed tank keeps its air). Set the end time, the number of frames and, if you want, the cell size. The result **Free surface** animates the liquid surface; **Liquid fraction (α)** shows it on mid-planes; the **Graph** tab plots the liquid volume (it stays within a fraction of a percent) and the position of the front.

### Piezoelectric, structure–acoustic, surface radiation and phase change

- **Piezoelectric** (Static, Modal, Harmonic; Electromagnetics group): bodies of a piezoelectric ceramic (a material with the constants cᴱ, e and εˢ — PZT-4, PZT-5A, PZT-5H) couple their strain with the electric field. Put **voltage** conditions on electrode faces (0 V is ground; at least one electrode holds its voltage) and **floating electrodes** where the voltage is not given: all its faces share one potential, with the total charge you give (0: open circuit — a sensor's output). **Polarization** turns a body's poling axis (default: global z). The static results add the potential, the field and |D|; the table lists every electrode's voltage and charge, the capacitance and the floating electrode's voltage. Modes are found with voltage electrodes shorted and floating ones open, with each mode's coupling factor k and potential. The harmonic sweep drives the voltage electrodes (their values are amplitudes) and plots the admittance |Y| and its phase: the resonance is its peak, the anti-resonance its dip.
- **Structure–acoustic coupling** (Modal, Harmonic; Acoustic group): elastic bodies and fluid bodies (a material with a sound speed and no Young's modulus: air, water…) touching on shared faces. The walls' motion drives the sound and the sound pressure loads the walls. Modal gives the coupled modes (the table shows the share of each mode's energy in the fluid, and the structure's modes in vacuo and the fluid's with rigid walls beside them); a mode's pressure is a result of its own. Harmonic takes forces on the structure, velocity sources and absorbing or pressure-release faces in the fluid: the frequency response of the displacement and of the sound pressure level, and both fields at the peak. More modes (structure and fluid) widen the range covered.
- **Surface-to-surface radiation** (thermal, steady or transient): the faces under these conditions form one enclosure of gray diffuse surfaces exchanging heat by view factors — bodies in between block the view — and what a face does not see of the others radiates to the condition's ambient. The table gives the view factors between the conditions, to the surroundings, and the heat each radiates away.
- **Phase change** (Transient Thermal): materials with a latent heat melt between their solidus and liquidus temperatures (aluminium, copper and the paraffin wax of the library have one). The temperature stays near the melting range while the latent heat is taken or given; the results add the liquid fraction (at the end and over time) and the **Graph** tab the molten share over time.

## 9. Results

![Equivalent stress](images/en/stress.png)

Choose a result under **Solution**: the 3D view shows the contours, the colour scale and max/min labels. Click a face to read the value there.

- **Deformation scale**: automatic, true scale, undeformed, ×10, ×100, ×1000
- **Colour map**: rainbow, viridis, cool–warm, thermal, grayscale / **bands**: smooth, 8, 12, 16
- **Animation**: mode shapes, harmonic response, transient and explicit frames, rigid body motion, temperatures over time, load steps
- **Display step**: a static analysis with several load steps shows the fields, reactions and bolt forces of the step picked in the result details (the last step by default); "Step k of N" shows under the colour scale.
- **Planes**: flow and field results show on mid-planes of the domain; the flow also draws streamlines.
- **Probes**: right-click in the 3D view › Place a probe here. A probe reads the value at the nearest node; transient, harmonic, explicit and nonlinear analyses plot a time or frequency history at each probe.
- **Paths**: **Draw path** (Paths in the outline), then click the start and the end on the model. With a result shown, the path's chart plots it along the line (interpolated inside the elements; the line breaks where it leaves the bodies) — in the path's properties and on the **Graph** tab. **Path values to CSV** saves the samples. Type exact coordinates and the number of sample points in the properties.
- **User expressions**: **Add expression** (Solution properties) adds a result computed from a formula at every node, such as `vonMises / 1e6`, `sqrt(ux^2 + uy^2)` or `if(temperature > 100, 1, 0)`. The properties list the values the result offers (in SI units; x, y, z are the node coordinates in metres) and the functions; choose the unit the values are shown in. A mistake is reported with the character it is at.

![Modal result](images/en/modal.png)

The **Graph** tab shows frequency response, phase, displacement and temperature histories, load–displacement, creep displacement, rainflow cycles, rigid body rotation angles, centre of gravity travel and joint forces, maximum displacement, stress and reactions per step, energies, compliance convergence, the flow residual and natural frequencies. The **Table** tab lists modes (frequency, effective mass, cumulative share), buckling factors, the arc length's limit load factor, the maxima per step, reactions, heat out, drag and lift, magnetic forces, terminal currents and the summary values.

![Flow result](images/en/fluid.png)

## 10. Design exploration

![Design exploration](images/en/study.png)

1. **Add a parameter…** — a dimension or a load value — and set its lower, upper and levels.
2. Choose the method (central composite, full factorial, Latin hypercube) and the **goals**: outputs to minimise, maximise or bring to a target, each with an importance. **Constraints** keep an output at most or at least a value.
3. **Run the study** solves the active system at every design point and tabulates the outputs.
4. Quadratic response surfaces follow: R², sensitivity bars, and a map over the first two parameters. With one goal: the optimum on the surfaces. With two or more: the **Pareto front** — the designs that cannot improve one goal without worsening another — found on the surfaces, the design points on it (★ in the table), and three **candidates** ranked by the importance-weighted desirability, shown in a chart of the first two goals.
5. **Verify** solves a candidate with the model and adds it to the design points (✓, its real outputs beside the predictions); **Apply** puts its parameter values into the model (undo restores them).

## 11. Files, export, printing

- Project file: `.my3d` (JSON). Results are not stored; a reopened project shows its systems as **out of date**.
- Export: report (HTML), CSV (result values and chart data), picture (PNG), optimised topology (STL)
- **Print report** (Ctrl+P): the analysis report previewed, printed or saved as PDF in a print window of its own, which can be resized and maximised (on the web it opens as a separate browser window).
  - **Settings on the left**:
    - **Printer**: the printer and the number of copies, or the system print dialog. On the web the browser's print dialog chooses.
    - **Paper**: size (A4, A3, Letter …), orientation (portrait, landscape) and margins.
    - **Contents**: the result picture, the colour scale, the result summary, the model, the loads and boundary conditions, the charts — each in or out.
    - **Pages**: the header (title, date) and the page numbers.
    - **Output**: colour or black and white.
  - **Preview on the right**: every page, laid out anew for the paper chosen. What does not fit goes on to the next page; a table that goes on is marked "(continued)". The page count is shown below.
  - The choices are kept for the next time.

## 12. Settings

The settings window (Ctrl+,), **Simulation** tab: unit system (mm·N·MPa or SI), colour map, bands, deformation scale, undeformed outline, max/min labels, animation speed, plane opacity, default element order, 3D display style. The other tabs: general, appearance (40-odd themes and a custom one), fonts, start page.

## 13. Shortcuts

| Key | Action |
|---|---|
| Ctrl+N / Ctrl+O / Ctrl+S | New / open / save |
| Ctrl+Shift+S | Save as |
| Ctrl+Z / Ctrl+Y | Undo / redo |
| Delete | Delete the selection |
| Ctrl+D | Duplicate the body |
| F5 | Solve |
| F | Zoom to fit |
| Ctrl+P | Print report |
| F1 | User's guide |
| Esc | Stop the animation |

Mouse: left drag rotates, right or middle drag pans, the wheel zooms, a click picks a face.

## 14. Accuracy and limits

- The examples' cantilever deflection, natural frequency and buckling load agree with beam theory within 5 % (checked by the automated tests).
- Flow is computed on a uniform Cartesian grid without resolved boundary layers: use drag coefficients to compare designs.
- The flow grid is a staircase of cubes: a rotating zone's torque and the speeds near its walls are within about 25 % of the exact values when the gap holds a few cells (the Couette test); refine the cell size for closer numbers.
- Particles are tracked one way and do not collide with each other. The free surface keeps the volume within 1 % and the front of a dam break follows the experiment, but the surface is about one cell thick: drops smaller than two cells are not resolved.
- Piezoelectric: a free plate's strain, a sensor's open-circuit voltage and a rod's open-circuit length resonance agree with the closed-form values within 2 % (automated tests). Structure–acoustic: a solid and a water column's coupled frequencies within 0.2 % and their driven response within 1.5 % of the one-dimensional solution; the coupled problem is solved in the modes, so a sweep is accurate below the highest mode used. View factors within 1.5 % of the catalogue values; phase change keeps the energy balance and a melting front follows the Stefan solution within 3 %.
- Magnetostatics uses linear materials (constant permeability).
- The web version runs single-threaded WebAssembly, two to three times slower than the desktop app; use the desktop app for large models.
