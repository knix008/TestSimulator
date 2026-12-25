# Tutorial: a small house, from the first wall to the drawings

This is for a first visit. The first part builds a house of 9 m by 7 m in ten steps. The second part gives it ground and dimensions and prints it as drawings. The last part makes a building from words.

The program can lead you through the same ten steps. Press **Tutorial** on the start page or `Help → Tutorial`: a box says what to do and checks that it was done. If you are stuck, press **Do it for me**. The numbers in the box take you straight to a step; the program fills in what the steps before it would have made.

![The offer of the tutorial](images/en/welcome.webp)

## 1. Building the house

### Step 1. The outside walls

In the `Architecture` tab choose **Box walls** and click two opposite corners in the plan. The lengths show while you draw; aim for 9000 × 7000. The program measures in millimetres.

![The outside walls](images/en/lesson1.webp)

### Step 2. Two rooms

Choose **Wall** and draw a line from the upper wall to the lower one. Ends snap to nearby corners and walls. `Esc` finishes drawing.

![Two rooms](images/en/lesson2.webp)

### Step 3. Doors

Choose **Door** and click on walls: one at the entrance, one between the rooms. A door belongs to its wall. It moves with the wall and cuts the hole it needs.

![Doors in the plan](images/en/lesson3.webp)

### Step 4. Windows

Use **Window** on three places of the outside walls.

![Windows in the plan](images/en/lesson4.webp)

### Step 5. The floor

Choose **Floor**, click the four outside corners in turn and press `Enter`.

![The floor](images/en/lesson5.webp)

### Step 6. Rooms

Press **Find rooms**. Every space closed by walls gets a name, a number and an area. Click a room to change its name in the properties on the right.

![Rooms with areas](images/en/lesson6.webp)

### Step 7. Furniture

Switch the left panel to **Library** and drag a sofa, a table and a bed into the plan. Drag a piece to move it; **Turn 90°** in the properties turns it.

![The library](images/en/library.webp)

### Step 8. The roof

Choose **Roof**, draw the same outline as the floor and press `Enter`. Click the roof and set its shape to **hip** and `Offset from level` to 3000, the height of the walls.

![The plan with its roof](images/en/lesson8.webp)

### Step 9. A look in 3D

Press **3D** at the top. Drag empty space with the left button to turn, use the wheel to zoom, drag with the right button to move. **Both** shows the plan and 3D side by side.

![The house in 3D](images/en/lesson9.webp)

### Step 10. Schedules and problems

**Schedules** in the lower panel lists doors, windows, rooms and quantities. They are counted from the model, so moving a wall changes the numbers. **Problems** beside it finds what is wrong, from walls on top of each other and steep stairs to weak columns and thin insulation. Open a line and click an element to go there.

![Schedules](images/en/lesson10.webp)

## 2. Changing things

Click a window and its properties appear on the right. Set `Width` to 2400: the plan, 3D and the schedule change together. `Ctrl+Z` takes it back.

![The properties of a window](images/en/properties.webp)

To change what a wall is made of, open `Manage → Types` and choose the outside wall. Each layer has a material and a thickness. A changed type changes every wall that uses it.

![The layers of a wall type](images/en/types.webp)

## 3. Putting it on the ground

1. In the `Mass, site` tab use **Terrain** to draw an outline wider than the house and press `Enter`.
2. Use **Height point** on two or three places behind the house and enter heights, for example 2600 and 4500.
3. Use **Level pad** around the house and enter -200. Only the place of the house becomes level.
4. Click the terrain to see how much earth is cut and filled.

![The house on its ground](images/en/terrain.webp)

## 4. Dimensions and tags

In the `Annotate` tab, **Dimension all** draws the outer dimensions. **Tag all** with doors writes the size beside every door.

![Dimensions and tags](images/en/notes.webp)

## 5. Drawings on paper

**Make a sheet set** in the `Drawings` tab puts plans, elevations and schedules on title-blocked sheets. Open one under `Sheets` in the project panel to change its scale and position.

![A drawing sheet](images/en/sheet.webp)

Print the sheets from the `File` menu. A print window opens; choose the sheets and the paper and press **Print**. No system print dialog appears.

![The print window](images/en/printing.webp)

## 6. Saving

`Ctrl+S` saves an `.mbs` file. For other programs choose one of the exports in the `File` menu: IFC, DXF, glTF, OBJ or STL.

## 7. A building from words

1. Press **Design with AI** at the top.
2. Describe the building, for example `A six-storey office with a glass curtain wall, one basement and a roof garden`.
3. Press **Create**.

![Design with AI](images/en/ai.webp)

This works without an AI model too: built-in rules read the use, the storeys and the materials. The result is an ordinary model. You can move its walls, divide its rooms and print its drawings.

![The building made from words](images/en/aimade.webp)

## What next

- Open one of the 65 example buildings on the start page: a hospital, a station, a library, a tower.
- The [user's guide](UsersGuide.en.md) explains every tool.
