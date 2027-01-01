# MyGeography user's guide

MyGeography turns any place on earth into 3D land. It lays maps of many sites over it, lights it with the sun of any date and hour, and measures and prints it to scale. If this is your first time, begin with the [tutorial](Tutorial.en.md).

![The program](images/en/window.webp)

## The window

| Place | What it does |
|---|---|
| Title row | start page, menus, buttons that fold the panels |
| Toolbar | files, tools, views, base map, surface in 3D, rulers and layers, themes |
| Left | **Maps**: base maps, overlays, heights. **Places**: search, marks, measures, tracks, 3D views |
| Middle | the map and the 3D view; drag the bar between them |
| Right | what you chose or clicked, the area, the look in 3D, numbers of the land |
| Below | **Sun**, **Section**, **Measured**, **Log** |

A red button folds a panel; drag its edge to change the size, double-click the edge for the usual one. Rest the mouse on a tool to see its name and key.

## Start page

![The start page](images/en/start.webp)

Move a card by its striped handle and change its size at the lower right corner. **Begin with** opens maps set up for a purpose. **Find a place** takes names, addresses and coordinates. The moving land behind is one of 20; choose it, its speed, transparency and light in `Settings → Start page`, or turn it off.

There are 40 examples in eight groups; click one to open it. Each has a mark at its highest point, a section or a distance, and 3D views in the morning, in the evening and from above. Find them under **Places** on the left. Examples are ordinary `.mygeo` files in the folder `samples`: change one, save it under another name, and it is your own map.

![Examples](images/en/examples.webp)

## The area, and making it 3D

What lies in the blue frame becomes 3D. There are four ways to set it:

- **Draw the area** and drag on the map; `Shift` keeps it square
- drag the points or the middle of the frame
- type latitude, longitude, width and height on the right; a side is 0.2 to 500 km
- the button beside the title Area takes what the map shows

A changed area is made at once. If you turn that off in the settings, `F5` makes it.

**Detail** is the number of points on the longer side. 2049 points need much graphics memory and time. Where the data are coarser than that, you get more points but the same shape.

The height data of some services have false walls or gaps along their seams. Narrow strips that rise or fall impossibly far from the land on both sides are levelled with it, and the **Log** says so.

## Choosing maps

### Base maps

Eighteen maps work without a key: OpenStreetMap and its relatives, satellite and topographic maps of Esri, Sentinel-2, NASA, and public maps of Japan, the United States, Germany, France and Switzerland. Maps of one country are listed first only there; the others are under **For other countries**.

Maps with a key symbol need a key of their service. Enter keys of VWorld, Mapbox, MapTiler or Thunderforest in `Settings → Map services`. They are kept on this computer without encryption.

![Map services](images/en/services.webp)

### Over the map

Names and borders, roads, hiking trails, railways and sea marks can lie over the base map, in 3D too.

### Your own maps

Press `+` beside **Base map**, **Over the map** or **Heights** and enter the address of the tiles. It needs `{z}`, `{x}` and `{y}`. For a height server you also choose how the values are written.

### Whose maps they are

The makers are named under each view. Keep that line when you use or print a picture. Every service has its own terms; `Help → Sources of the maps` opens their sites.

## Heights

Terrain Tiles on AWS cover the whole world and are the usual choice. Mapterhorn is finer in some places, and Japan has data of its survey. If you have a better file, open GeoTIFF, HGT or ASC with `File → Open heights`. Where the file has heights, they are used. Opened files stay until you close the program; they are not part of a `.mygeo` file.

## Sun, shading, shadows

![Hours of sun](images/en/hours.webp)

Set date, time and time zone in the **Sun** panel. Height and direction of the sun are calculated for the place and the moment, with the refraction of the air. The time zone is that of the nearest city and follows summer time; choose another one if it is wrong.

- A table has **height, direction, sunrise, sunset, highest point, daylight and twilight**.
- Four buttons go to the **equinoxes and solstices**.
- `▶` plays the day; `,` and `.` go by one hour.
- The map shows where the sun stands, rises and sets.

Land and buildings cast shadows by their true heights, whatever Heights times says. Mountains outside the area cast none; choose a larger area if they matter. The horizon is taken as level.

**Map of sun hours** colours the land by how long the sun shines on it that day, and gives the mean energy under a clear sky. Clouds are not counted.

## Buildings and names

Areas with sides up to 14 km get the buildings of OpenStreetMap. Buildings of unknown height are drawn low. Names and peaks appear nearest and largest first; those behind a mountain are left out.

![Haeundae in the evening](images/en/city.webp)

## Surface in 3D

| Surface | Shows |
|---|---|
| The map | the chosen map and what lies over it |
| Heights | green below, white above |
| Steepness | from 0° to 60° |
| Which way it faces | the direction of each slope |
| Hours of sun | how long the sun shines that day |
| Plaster model | the shape alone |

Shading, haze, water, contours, scales along the edges, cut sides, sky and compass are set on the right too. Raise the **Water level** to see which land lies below it; whether water can flow there is not considered.

![Heights and contours](images/en/contours.webp)

## Scale and rulers

The rulers of the map begin at the south-west corner of the area. Drag the scale bar where you like it. The scale of the map is true at the latitude of its middle. A ratio such as `1:25,000` is for a screen of 96 dpi and may differ on yours. In 3D the scale is true at the point the camera looks at; nearer things look larger, farther ones smaller.

Metres or feet are chosen in the settings.

## Measuring

![Distance and area](images/en/area.webp)

| Tool | Key | How |
|---|---|---|
| Mark | `M` | click where it goes |
| Distance | `D` | click points, then `Enter` |
| Area and volume | `A` | click around it, then `Enter` |
| Section | `P` | click the start and the end |
| What is seen | `W` | click where you would stand |

Lengths and areas on the map are calculated on the ellipsoid of the earth; those along the ground are given as well. Volume counts what lies above the **Level** as cut and what is missing below it as fill. What is seen takes the curve of the earth and refraction into account, but knows no trees.

Everything measured is listed under **Measured**. Click a row to choose it, press `Del` to delete it.

## Right click

A right click on the map or in 3D offers what can be done there as a row of pictures: a mark, what is seen from here, centre the area, copy the coordinates, zoom. In 3D you can also set the water to this height and keep the view.

![Right click](images/en/strip.webp)

## Files

![The File menu](images/en/file.webp)

| Format | Opens | Saves | Contents |
|---|---|---|---|
| `.mygeo` | yes | yes | area, maps, date, marks, measures, tracks, views |
| GPX, KML, GeoJSON | yes | | tracks and points |
| GeoTIFF, HGT, ASC | yes | | heights; GeoTIFF and ASC are also saved |
| STL | | yes | a closed model for 3D printing, in millimetres |
| GLB, OBJ | | yes | 3D models; GLB wears the map |
| PNG | | yes | the 3D view, the map, heights in 16 bit |
| DXF, GeoJSON | | yes | contours |
| CSV | | yes | a section |

You can also drop a file onto the window. Closing with unsaved changes asks first. Your work is also put aside every few minutes, and the start page offers to go on with it.

## Printing

`Ctrl+P` asks what to print (map, 3D, section), the paper and the scale, then opens the print window. There you choose printer, margins, orientation and copies. The map is printed at exactly the chosen scale with a scale bar and a grid of distances. Leave the size in that window at **True to scale**; anything else belies the printed scale. If the scale matters, turn off any fitting in the printer too, and check the printed bar with a ruler.

## Settings

![Settings](images/en/settings.webp)

Language, units, start page, 40 themes, fonts, panel sizes, how map and 3D move, what a new map begins with, keys of services, and shortcuts. The desktop program keeps fetched tiles on this computer so that they are not fetched again; **Kept tiles** sets how much room they get and empties it.

## Shortcuts

| Key | Does |
|---|---|
| `1` `2` `3` | map, both, 3D |
| `V` `R` `M` `D` `A` `P` `W` | tools |
| `F5` | make it 3D |
| `Home` | fit the area |
| `N` | north up |
| `Space` | play the day |
| `,` `.` | an hour back, on |
| `Q` `E` | turn in 3D |
| `Enter`, `Esc` | finish, give up |
| `Ctrl+Z`, `Ctrl+Y` | undo, redo |
| `Ctrl+S`, `Ctrl+O`, `Ctrl+N`, `Ctrl+P` | save, open, new map, print |

## When something does not work

- **The map has gaps.** The service has no picture at that zoom or has blocked you for a while. The **Log** says why. Choose another map, or press `F5` a little later.
- **No heights came.** Check the connection and try other height data.
- **There is only the map, no 3D.** This computer cannot use WebGL 2. Try a newer graphics driver.
- **3D is slow.** Choose less detail, and set Sharpness to **Fast** in `Settings → Map and 3D`.
- **A map works in the desktop program but not in the browser.** Its service does not allow web pages of other sites.

## Limits

Heights are as good as the public data. Worldwide data have a point about every 30 m and are off by some metres. Do not use them for surveying, navigation, decisions about safety in the mountains, or legal boundaries.
