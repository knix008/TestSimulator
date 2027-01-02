# MyWorldMap user's guide

MyWorldMap shows the whole world on a globe and on maps, and turns any part of it into 3D land. It lights the land with the sun of any date and hour, and measures and prints it to scale. If this is your first time, begin with the [tutorial](Tutorial.en.md).

![The program](images/en/window.webp)

## The window

| Place | What it does |
|---|---|
| Title row | start page, menus, buttons that fold the panels |
| Toolbar | files, tools, views, base map, surface in 3D, rulers and layers, themes |
| Left | **Places**: search, favourites, forty ready places. **Maps**: base maps, overlays, heights. **Mine**: marks, measures, tracks, 3D views |
| Middle | the globe, the map, the 3D view; drag the bar between map and 3D |
| Right | the point and the country you clicked, the area, the look in 3D, numbers of the land |
| Below | **Sun**, **Section**, **Measured**, **Log** |

A red button folds a panel; drag its edge to change the size, double-click the edge for the usual one.

The left panel is a tree. Press the arrow before a name to open or close what is below it. On the keyboard `↑` and `↓` move, `→` opens, `←` closes or goes one level up.

Rest the mouse on a tool to see its name and key.

## Start page

![The start page](images/en/start.webp)

The start page is a globe. Drag to turn it; the wheel or the **+** and **−** buttons at the foot bring it closer or farther. A double click flies to a place. The keys `+`, `-` and `Home` work too.

Click anywhere on the globe, or on a red pin, and a card appears at the right. You can also choose from the tree at the left or search for a name.

- **See it in 3D** opens the place in 3D. Away from the pins you set the side of the area, 1 to 300 km.
- **Fly closer** goes nearer.
- **As a map** opens it on the flat map.
- `Esc` chooses nothing.

The closer you come, the finer the map, down to about 600 m above the ground. Maps without such detail, such as Blue marble or Countries, go over into satellite pictures or a street map. Without the internet the map inside the program stands in, and the chosen one comes back with the connection.

The buttons at the foot switch turning, names, and day and night. The list at the top changes the map the globe wears.

### As cards

![The cards](images/en/cards.webp)

**Cards** at the top shows the page as cards. The look you chose last comes back next time. Move a card by its striped handle and change its size at the lower right corner. **Begin with** opens maps set up for a purpose. **Find a place** takes countries, cities, mountains, addresses and coordinates.

The earth that turns behind the cards is set in the card **Turning earth** at the foot of the page or in `Settings → Start page`: ten maps for it to wear, its light, where it is seen from, its speed and transparency. You can also turn it off.

### Forty ready places

There are five each from Korea, East and Southeast Asia, Himalaya and West Asia, Europe, Africa, North America, South America, and Oceania and the Poles. A click opens one in 3D, from a good side and at a good date and hour.

![Ready places](images/en/places.webp)

## The globe

![The globe](images/en/globe.webp)

A new map begins with the globe.

| Mouse | Does |
|---|---|
| drag | turn; let go and it turns on a little |
| wheel | closer, farther |
| click | look at the point and its country |
| double click | fly there |
| right button | what can be done there |

The arrow keys and `+`, `-` work too. At the lower right you read how high above the ground you are.

### Countries

Click on land: the border of the country lights up in yellow, and its capital, continent, people, economy, size and density appear on the right. **See the whole country** fits it to the view, **Fly to the capital** goes there. A click on the sea shows the point only.

Numbers of people and money are from about 2019. Borders are those of Natural Earth, which follow who governs a place. They say nothing about the law where a border is disputed.

### Day and night

![Day and night](images/en/night.webp)

Turn on **Day and night** in the toolbar: what has night at the date and time in the **Sun** panel below grows dark. `▶` lets the night travel round the earth. **Borders** beside it, **Names** and the **lines of latitude and longitude** show on the globe too.

## The world map

![The world map](images/en/world.webp)

Press **Map** in the toolbar for a flat map. **Countries in colours**, **Pale world map** and **Dark world map** are inside the program and need no internet. They also stand in when another map cannot be fetched. On a flat map the polar lands look larger than they are; use the globe to compare sizes.

## Finding places, favourites

Type a name or coordinates into the field at the top of **Places** on the left and press `Enter`. Countries, towns and seas come from the list inside the program, mountains and addresses from the internet. A country or a sea is shown as a whole; around a town or a mountain 3D land is made.

- The name of a ready place opens it in 3D; the small button at its right only shows it on the globe or the map.
- `+` beside **Favourites** keeps the present area.

## The area, and making it 3D

What lies in the blue frame becomes 3D. There are five ways to set it:

- **Draw the area** and drag on the globe or the map; `Shift` keeps it square
- **The land around it in 3D**, in the menu of the right button or below **This point**
- drag the points or the middle of the frame on the map
- type latitude, longitude, width and height on the right; a side is 0.2 to 1000 km
- the button beside the title Area takes what the map shows

A changed area is made at once. If you turn that off in the settings, `F5` makes it.

Mountains look flat on wide land. So **Heights times** rises by itself when a side is longer than 25 km; a number you set stays. An area of several hundred kilometres is round land drawn flat, so distances near its edges are a little off. Lengths and areas shown on the right are calculated on the ellipsoid.

**Detail** is the number of points on the longer side. 2049 points need much graphics memory and time. Where the data are coarser than that, you get more points but the same shape.

The height data of some services have false walls or gaps along their seams. Narrow strips that rise or fall impossibly far from the land on both sides are levelled with it, and the **Log** says so.

### The progress window

![The progress window](images/en/progress.webp)

Work that takes more than a second opens a window. It shows how far heights, land, light, map and buildings have come, the time spent and the time left. You can go on working meanwhile. **Fold** turns it into a small bar at the bottom, **Stop** ends the work. The map of sun hours, what is seen from a point and writing files use the same window.

### Moving in 3D

| Mouse | Does |
|---|---|
| drag | turn |
| `Ctrl` + drag | move sideways, up and down |
| drag with the right button, `Shift` + drag | move over the land |
| wheel | closer, farther |
| double click | fly there |

`Home` takes back how far you moved up or down.

## Choosing maps

### Base maps

Twenty-one maps work without a key: three world maps inside the program, OpenStreetMap and its relatives, satellite, topographic and street maps of Esri, Sentinel-2, NASA, and public maps of Japan, the United States, Germany, France and Switzerland. Maps of one country are listed first only there; the others are under **For other countries**.

Maps with a key symbol need a key of their service. Enter keys of VWorld, Mapbox, MapTiler or Thunderforest in `Settings → Map services`. They are kept on this computer without encryption.

![Map services](images/en/services.webp)

### Over the map

Names and borders, roads, hiking trails, railways and sea marks can lie over the base map, in 3D too.

### Your own maps

Press `+` beside **Base map**, **Over the map** or **Heights** and enter the address of the tiles. It needs `{z}`, `{x}` and `{y}`. For a height server you also choose how the values are written.

### Whose maps they are

The makers are named under each view. Keep that line when you use or print a picture. Every service has its own terms; `Help → Sources of the maps` opens their sites.

## Heights

Terrain Tiles on AWS cover the whole world and are the usual choice. Mapterhorn is finer in some places, and Japan has data of its survey. If you have a better file, open GeoTIFF, HGT or ASC with `File → Open heights`. Where the file has heights, they are used. Opened files stay until you close the program; they are not part of a `.myworld` file.

## Sun, shading, shadows

![Hours of sun](images/en/hours.webp)

Set date, time and time zone in the **Sun** panel. Height and direction of the sun are calculated for the place and the moment, with the refraction of the air. The time zone is that of the nearest city and follows summer time; choose another one if it is wrong.

- A table has **height, direction, sunrise, sunset, highest point, daylight and twilight**.
- Four buttons go to the **equinoxes and solstices**.
- `▶` plays the day; `,` and `.` go by one hour.
- The map shows where the sun stands, rises and sets.

Land and buildings cast shadows by their true heights, whatever Heights times says. Mountains outside the area cast none; choose a larger area if they matter. The horizon is taken as level.

**Map of sun hours** colours the land by how long the sun shines on it that day, and gives the mean energy under a clear sky. Clouds are not counted.

## Buildings, trees and bridges, names

Areas with sides up to 14 km get the buildings of Overture Maps, with the shapes of their roofs and the parts of towers that narrow towards the top. Where a height is unknown it follows from the number of storeys; where that is unknown too, it is estimated from the size of the building and its neighbours. The **Log** at the bottom tells how many there are of each. If this data does not arrive, plain buildings from OpenFreeMap stand in.

Other things stand in their places too: trees and woods, bridges with piers, pylons and cables, town walls and fences, power lines and their masts, wind turbines, radio masts, street lamps and piers. Where the map gives no size, a usual one is taken. The single trees of a wood, the height of a bridge's deck and the places of its piers are the program's choice. Parks and streets whose trees are not on the map look empty. Switch **Trees and bridges** off on the right to hide all of them.

Roofs carry the chosen map or satellite photo; walls get windows and storeys. The program chooses the walls from the size and height of a building: they are not photos of it. Switch **Walls and roofs** off on the right for plain ones. Names and peaks appear nearest and largest first; those behind a mountain are left out.

![Haeundae, Busan, in the evening](images/en/city.webp)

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

The rulers of the map begin at the south-west corner of the area. The ruler above the 3D view begins at the point the camera looks at; when 3D stands alone there is one at the left too. A red line in the rulers shows where the mouse is. Drag the scale bar where you like it. The scale of the map is true at the latitude of its middle. A ratio such as `1:25,000` is for a screen of 96 dpi and may differ on yours. In 3D the scale is true at the point the camera looks at; nearer things look larger, farther ones smaller.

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

A right click on the globe, on the map or in 3D offers what can be done there as a row of pictures: a mark, the land around it in 3D, what is seen from here, copy the coordinates, zoom. In 3D you can also set the water to this height and keep the view.

![Right click](images/en/strip.webp)

It works on the globe of the start page too. The place or the red pin under the mouse is chosen, and you can open it in 3D, as a map or on the globe, keep it as a favourite, copy its coordinates, fly closer or see the whole country. Beside the earth the menu has only the whole earth, turning, names, and day and night.

![The menu on the globe of the start page](images/en/startmenu.webp)

In the left panel the menu fits the row under the mouse.

| Row | What can be done |
|---|---|
| places, what was found | open, only look there, keep as a favourite, copy the coordinates |
| favourites | the same, rename, take off |
| recent files | open, take off the list |
| maps, heights | use, lay over the map, the site of its makers, sources |
| marks, measures, tracks, views | bring into view, rename, delete |
| the name of a group | open, close, open all, close all |

![The menu in the left panel](images/en/treemenu.webp)

## Files

![The File menu](images/en/file.webp)

| Format | Opens | Saves | Contents |
|---|---|---|---|
| `.myworld` | yes | yes | area, maps, date, marks, measures, tracks, views |
| GPX, KML, GeoJSON | yes | | tracks and points |
| GeoTIFF, HGT, ASC | yes | | heights; GeoTIFF and ASC are also saved |
| STL | | yes | a closed model for 3D printing, in millimetres |
| GLB, OBJ | | yes | 3D models; GLB wears the map. Bridges and masts are in it, trees are not |
| PNG | | yes | the 3D view, the map, the globe, heights in 16 bit |
| DXF, GeoJSON | | yes | contours |
| CSV | | yes | a section |

You can also drop a file onto the window. Closing with unsaved changes asks first. Your work is also put aside every few minutes, and the start page offers to go on with it.

## Printing

![The print window](images/en/print.webp)

While you look at the globe or the world map, `Ctrl+P` prints it as you see it, with the name, capital and size of the chosen country. With land in 3D it asks what to print (map of the area, 3D, section), the paper and the scale, then opens the print window. There you choose printer, margins, orientation and copies. The map is printed at exactly the chosen scale with a scale bar and a grid of distances. Leave the size in that window at **True to scale**; anything else belies the printed scale. If the scale matters, turn off any fitting in the printer too, and check the printed bar with a ruler.

## Settings

![Settings](images/en/settings.webp)

Language, units, start page, 40 themes, fonts, panel sizes, how globe, map and 3D move, what a new map begins with, keys of map services, and shortcuts. The desktop program keeps fetched tiles on this computer so that they are not fetched again; **Kept tiles** sets how much room they get and empties it.

## Shortcuts

| Key | Does |
|---|---|
| `1` `2` `3` `4` | globe, map, map and 3D, 3D |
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
- **The globe and 3D do not appear.** This computer cannot use WebGL 2. Try a newer graphics driver.
- **3D is slow.** Choose less detail, and set Sharpness to **Fast** in `Settings → Globe, map, 3D`.
- **A map works in the desktop program but not in the browser.** Its service does not allow web pages of other sites.

## Limits

Heights are as good as the public data. Worldwide data have a point about every 30 m and are off by some metres. Without the internet you see only the world maps and the names of countries and towns inside the program. The desktop program keeps maps you have looked at and shows them again.

Do not use heights or borders for surveying, navigation, decisions about safety in the mountains, or legal boundaries.
