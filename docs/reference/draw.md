<!-- Written by tools/reference.ts (npm run reference) from docs/_reference: change those, not this. -->

# Draw

The commands of the draw dialect, which a [`canvas`](styles.md) shows: `canvas 120x120 [pen primary circle
60x60 50]`. It is Red's draw dialect, a subset of it, drawn as SVG. Points are pairs in the canvas's own space,
from `0x0` at the top left to its size at the bottom right, and the drawing scales with the canvas. Each
command draws with the pen, fill and font in force: they start as the theme's text color, no fill, a line 1
wide and the size of the page's text. Colors are the theme's, so a drawing looks right in light and dark: its
roles `primary`, `accent`, `danger`, `success`, `warning`, `muted`, `text`, `border`, `border-strong` (a line
that must be seen), `surface`, `raised` (the color of a card) and `bg`, or Red's color words. A canvas with `stretch` spreads its points across its width,
and only its points: radii, sizes of ellipses and arcs, widths of lines and text stay what they say.

Gradients (`linear` and `radial` after a pen), [`shadow`](#draw-shadow), [`clip`](#draw-clip) and
[`image`](#draw-image) are paint, which comes from the add-on package `trebol-paint`: `npm install trebol-paint`,
then `import 'trebol-paint` before the first drawing that paints (see [Paint, an add-on](../ui/10-charts.md)).
Without it they are errors: a command the drawing does not know, or a pen that is not a color.
A radius of a shape, the size of an ellipse or of text, or the width of a line below 0 counts as 0 (a gradient's
radius below 0 is an error), and a number past 1e15 either way counts as 1e15.
A set-word before a command names what it draws, as Red marks a place in the block: `sun: circle 60x60 20`.
On a canvas the pointer works on, `event/shape` is the name of the shape under it; the word is not set.
Setting a canvas's `draw` to a drawing of the same shape, the same commands with other numbers, colors or
texts, moves the old one to the new over the theme's time, unless the pointer is dragging on it or the user
asks for less motion.
See [drawings and charts](../ui/10-charts.md).

(draw-pen)=
## pen

Written `pen color [percent], or pen linear | radial color color ...`. A color is a role of the theme (`primary`, `accent`, `danger`, `success`, `warning`, `muted`, `text`, `border`, `border-strong`, `surface`, `raised`, `bg`), one of Red's color words (`red`, `maroon`, `orange`, `brown`, `gold`, `yellow`, `olive`, `green`, `teal`, `aqua`, `cyan`, `sky`, `blue`, `navy`, `violet`, `purple`, `magenta`, `pink`, `silver`, `gray`, `black`, `white`), or `off`.

The color of lines, outlines and text from here on; `pen off` draws none. A percent after the color draws that
much of it, with what is under it showing through: `pen primary 40%`. `linear` or `radial` and two colors or
more make a gradient instead, as for `fill-pen`.

(draw-fill-pen)=
## fill-pen

Written `fill-pen color [percent], or fill-pen linear | radial color color ...`. A color is a role of the theme (`primary`, `accent`, `danger`, `success`, `warning`, `muted`, `text`, `border`, `border-strong`, `surface`, `raised`, `bg`), one of Red's color words (`red`, `maroon`, `orange`, `brown`, `gold`, `yellow`, `olive`, `green`, `teal`, `aqua`, `cyan`, `sky`, `blue`, `navy`, `violet`, `purple`, `magenta`, `pink`, `silver`, `gray`, `black`, `white`), or `off`.

The color inside the shapes drawn from here on; `fill-pen off` leaves them empty. A line or a curve is never
filled. As with `pen`, `fill-pen primary 14%` lets what is under the shape show through.

A gradient runs from color to color: `fill-pen linear primary accent`, `fill-pen radial white sky`. Each color
may take a percent, how much of it shows, then a number from 0 to 1, where it stands; the colors with none
spread evenly between the ones that have one. With no points, a linear gradient runs across the shape from
left to right and a radial one from its middle to its edge; a shape whose box has no height or no width, as
a straight flat or upright line has, takes it across its length and the line's thickness. Points place it in the canvas instead: `linear ...
start end`, `radial ... center radius [focal]`, spread with the rest when the canvas is stretched (the radius,
a size, stays as written and may not be below 0), and moved, turned and scaled like the shapes after them.
A number below 0 or above 1 counts as 0 or 1, and one smaller than an earlier one stands where that one does,
as in CSS. A word that is neither a color nor a command is an error that names it. A pen gradient lies across
text too, over the box of each text. Last,
`pad` (the default) keeps the end colors past the ends, `repeat` starts again and `reflect` runs back. Red's
`diamond` gradient has no SVG equivalent, and is an error.

(draw-line-width)=
## line-width

Written `line-width number`.

How wide lines are, in the canvas's units.

(draw-line-cap)=
## line-cap

Written `line-cap flat | square | round`.

How the ends of a line are drawn.

(draw-line-join)=
## line-join

Written `line-join miter | round | bevel`.

How the corners of a line are drawn.

(draw-font)=
## font

Written `font [size: number bold italic]`.

The size of text, and `bold` or `italic`; `plain` takes them away.

(draw-line)=
## line

Written `line point point ...`.

A line through two points or more.

(draw-box)=
## box

Written `box top-left bottom-right [corner-radius]`.

A rectangle from its top-left corner to its bottom-right one, with round corners of the given radius. A box
with no height or no width is still drawn by its pen, as a line; with `pen off` it draws nothing.

(draw-triangle)=
## triangle

Written `triangle point point point`.

A triangle by its three corners.

(draw-polygon)=
## polygon

Written `polygon point point point ...`.

A closed shape by its corners.

(draw-circle)=
## circle

Written `circle center radius [radius-y]`.

A circle by its center and radius; with a second radius, an ellipse.

(draw-ellipse)=
## ellipse

Written `ellipse top-left size`.

An ellipse inside the box of the given top-left corner and size. One with no height or no width is still drawn
by its pen, as a line; with `pen off` it draws nothing.

(draw-arc)=
## arc

Written `arc center radius begin sweep [closed]`.

Part of an ellipse: its center, its two radii as a pair, the angle it starts at and how far it goes, in
degrees, from three o'clock going clockwise. `closed` draws the slice, from the center.

(draw-curve)=
## curve

Written `curve start control end, or curve start control control end`.

A curve from the first point to the last, pulled toward the ones between: one for a quadratic curve, two
for a cubic one.

(draw-text)=
## text

Written `text top-left string`.

A string, with its top-left corner at the point.

(draw-translate)=
## translate

Written `translate offset`.

Moves the rest of the drawing by the offset.

(draw-rotate)=
## rotate

Written `rotate angle [center]`.

Turns the rest of the drawing by the angle, in degrees, around the point given or `0x0`.

(draw-scale)=
## scale

Written `scale x y`.

Makes the rest of the drawing bigger or smaller, by x and y; with one number, by it in both.

(draw-shadow)=
## shadow

Written `shadow offset [blur] [spread] [color [percent]] [inset], or shadow off`.

From the add-on `trebol-paint` (`import 'trebol-paint`). A shadow under every shape drawn after it, text too: `shadow 0x4 8 0 black 20%`. The offset is how far it
falls; then, each optional, how much it is blurred, how much bigger than the shape it is (less than 0 makes it
smaller), and its color, with a percent for how much of it shows; black, a third of it showing, when no color
is given. `inset` casts it inside the shape, over it. Each `shadow` adds one to those in force, the first on
top; `shadow off` takes them all away, and a `push` keeps its own.

A blur below 0 counts as 0 and one above 470 as 470; a spread past 470 either way counts as 470. A shadow with
a spread costs more to paint the more it is blurred: a few tens of each paints at once, but a blur of hundreds
with any spread takes a large canvas a second or more, every frame while it moves. A percent above 100% shows all of the color and one below 0
none of it; `off` as the color casts a shadow that shows nothing. A line casts one too. The offset, blur and
spread are in the drawing's own space: they turn, grow and move with `rotate`, `scale` and `translate`, as the
shape does, but a canvas drawn wider than its size does not stretch them. A word after the offset that is no
number, color or `inset` ends the shadow and is read as the next command.

(draw-clip)=
## clip

Written `clip top-left bottom-right [replace | intersect | union | xor | exclude] [commands]`.

From the add-on `trebol-paint` (`import 'trebol-paint`). Shows the shapes drawn after it only inside a box: `clip 10x10 90x50`, two corners in the canvas's own space.
Then, optional, how the box joins the clip in force: `replace` (the default) starts over, `intersect` keeps
what both share, `union` both together, `xor` what only one of them covers and `exclude` the clip in force
without the box. With a block after it, only the block is clipped; without one, the rest of the drawing,
and a `push` keeps its own. The box stays where it was put when a `translate`, `rotate` or `scale` comes
after it, and moves with one that came before it, as a shape does. A word after the corners that is no mode
is read as the next command. With a block, what the block sets ends with it, as in a `push`. Red can also clip
to a shape; Trebol has no shape sub-dialect yet, so a block right after `clip` says so. The pointer finds a
clipped shape only where it shows. Chromium cannot clip shapes scaled down below about `scale 0.00002`:
part of the canvas past the clip shows them wrong, and under `scale 0.000001` they show unclipped.

(draw-image)=
## image

Written `image file | url | word [top-left [bottom-right]] [crop offset size] [percent]`.

From the add-on `trebol-paint` (`import 'trebol-paint`). Draws a picture: a file, a url or a word set to one, `image %logo.png 10x10 90x70`. With two corners it is
stretched to their box; with one it is its own size there; with none, its own size at `0x0`. Then, optional,
`crop offset size` shows only that part of it, in its own pixels, and a percent shows that much of it.
Shadows, clips and transforms apply to it as to a shape, and its address goes through the same asset hook as
the `image` face's. Red's key color has no exact SVG filter and its four-corner form skews the picture, which
Red does not draw either: both are errors that say so.

The two corners may be given in any order: the picture fills the box between them, and two corners in the same
place draw nothing. With `crop`, the part keeps its own size in pixels when there is one corner or none, and is
stretched to the box when there are two; a size of `0x0` or less is an error, and a part outside the picture
shows nothing. The percent goes from `0%` (not seen) to `100%`; more counts as `100%` and less than `0%` as
`0%`. A word that is not set to a file or a url is an error that names the word. A canvas with `stretch`
spreads the corners as it spreads any point; a picture's own size and the part `crop` cuts stay in its own
pixels. A set-word before it names it as a shape, and the pointer finds it anywhere in its box where a clip
lets it show. Drawn again with other corners or another percent, it moves there as a shape does; another file, or another
part cut by `crop`, shows at once.

(draw-push)=
## push

Written `push [commands]`.

Draws a block with its own pen, fill, font and transforms, so what it changes ends with it.
