# Tutorial: a bearing plate, from the first line to the print

This is for people who are new to the program. It draws a bearing plate, 160 mm wide and 100 mm high, in ten steps. After that it sorts the drawing into layers, makes a sheet at another scale and shows how to draw fast by typing.

The program can lead you through the same steps. Press **Start the tutorial** on the start page or in the Help menu. A small window checks whether each step is done, and **Do it for me** draws a step if you are stuck. The numbers go straight to a step.

![The tutorial](images/en/welcome.webp)

## 1. Drawing the plate

### Step 1. The plate

Choose **Rectangle** in the `Lines` set of the **Tools** tab, in the left panel. Pointing at a button shows its name. Type `0,0` and `Enter`, then `160,100` and `Enter`. There is no need to click the command line: whatever you type over the drawing goes there.

![The plate](images/en/lesson1.webp)

### Step 2. The hole in the middle

Choose **Circle (centre, radius)** in the `Circles` set, set the radius in the right panel to 20 and type `80,50`. The tool stays in use, so you can draw more of them.

![The hole](images/en/lesson2.webp)

### Step 3. The rim

Set the radius to 32 and point at the centre of the first circle. When the word “Centre” appears, the pointer is exactly there: click.

![The rim](images/en/lesson3.webp)

### Step 4. One bolt hole

Set the radius to 5 and type `15,15`.

![A bolt hole](images/en/lesson4.webp)

### Step 5. Repeating the hole

Leave the tool with `Esc` and click the small circle to select it. Choose **Rectangular array** in the `Modify` set, set 2 columns, 2 rows, distances of 130 and 70, and press **Apply** in the right panel.

![Four holes](images/en/lesson5.webp)

### Step 6. Rounded corners

Choose **Fillet** and set the radius to 10. Click the left side of the plate, then the lower side: the corner between them becomes round. Do the same for the other three.

![Rounded corners](images/en/lesson6.webp)

### Step 7. The hatch

Choose **Hatch (inside point)** in the `Text, hatch` set and click between the two large circles. The program finds the boundary and leaves the inner circle empty.

![The hatch](images/en/lesson7.webp)

### Step 8. Centre lines

Choose **Centre mark** in the `Lines` set and click the outline of the largest circle. The overhang in the right panel is how far the lines reach beyond it.

![Centre lines](images/en/lesson8.webp)

### Step 9. Dimensions

Choose **Horizontal dimension** in the `Dimensions` set, click the two lower ends of the plate and then an empty place below it. Add the height with **Vertical dimension**. For a **Diametric dimension** click the circle and then the place of the text.

![Dimensions](images/en/lesson9.webp)

### Step 10. The paper

Press `F4` to see the paper. In `File → Paper and scale` choose A4 landscape and a scale of 1 : 1, and press **Centre it**: the plate now lies in the middle of the sheet.

![The plate on its paper](images/en/lesson10.webp)

Save with `Ctrl+S` and open the print window with `Ctrl+P`. If the size is **True to scale**, a ruler on the paper shows exactly 160 mm.

## 2. Sorting into layers

So far everything is on layer 0. As a drawing grows it helps to give each use of a line a layer of its own.

1. Press `+` in `Layers` on the left. Name the layer “centre”, make it red and choose the **Centre** line type.
2. Select the two centre lines in the drawing. `Shift` with a click adds the second.
3. Change **Layer** on the right to “centre”.
4. Move the dimensions to a layer of their own the same way. `Edit → All of the kind` selects all of them at once.

![Layers](images/en/layers.webp)

`F3` shows the width of each layer.

## 3. A sheet with a scale

Large things such as houses are drawn in their real size too. They get smaller only on paper.

1. Press **Floor plan 1 : 100** under `New drawing` on the start page. Paper, layers and title block are ready.
2. Type `rec; 5000,8000; 14000,15000` for walls of 9 m by 7 m.
3. Choose **Parallel** with a distance of 200 and click just inside the outline: the walls are 200 thick.
4. Take a bed and a table from `Parts` on the left.

The example **House, floor plan** was made this way.

![A floor plan](images/en/parts.webp)

## 4. Faster by typing

Once you know it, the command line is the fastest way. Type these, one line at a time.

```
rec; 0,0; 160,100
k
cc; radius=20; 80,50
radius=32; 80,50
radius=5; 15,15
k
```

These six lines are steps 1 to 4 of the plate. Kept in a text file they run at once with `Tools → Run a command file`.

![The command line](images/en/typing.webp)

## 5. A 3D part

You make a block with a hole and change it later.

### The sketch

Press **Empty 3D model** on the start page. Press `S` and choose the blue plane that lies flat. Choose the two-point rectangle in the left panel and type `0,0` and `60,40`. Then choose the centre circle, type `30,20` and the radius `9`. Press `D`, click the lower line and an empty place below it: that is a dimension. Finish the sketch with ✓ in the toolbar.

![The sketch](images/en/solidsketch.webp)

### Pulling it up

Press `E` and click inside the rectangle, outside the circle. Set the distance in the right panel and press **OK**: a block with a hole.

![Extrude](images/en/solidextrude.webp)

### Edges and colour

Press `B`, choose an upper edge and set the radius to 2. Then press `Esc` and select the block: name, colour and material can be changed in the right panel.

### Changing it

Click the first step, the sketch, in the **Model** tab of the left panel and double-click the dimension to make it 80. The block follows, and so does the rounded edge. `Ctrl+Z` takes it back.

## 6. A mechanism that moves

Open **Crank and piston** among the 3D models of the start page. Press ▶ on the bar at the bottom, or `P`: the turning wheel moves the piston to and fro. Drag the bar to stop at any moment.

![Crank and piston](images/en/solidmotion.webp)

Choose **Exploded View** in the `Assembly` set and press **OK**: the parts move asunder and come together again. The list on the bar changes between the motion and the exploded view. The **Parts** tab of the left panel lists parts and joints.

![Exploded view](images/en/solidexplode.webp)

Ten examples move. Begin with the door, which has a single joint, and go on to the robot arm and the planetary gears.

## 7. Where to go from here

- Open the 45 examples and see how they were drawn. Click any line to see its properties.
- Design by words. Add an AI under `Settings → AI models`, press `F6` and write “a flange of 100 mm with four bolt holes”. “Design with AI” in the user’s guide tells more.
- Every tool and every command word is in the [user’s guide](UsersGuide.en.md). `F1` opens it.
