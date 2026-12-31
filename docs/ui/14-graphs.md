# 14. A graph

An [orbit](10-charts.md#moving-through-a-graph) shows one thing and what is linked to it. Sometimes the whole
web is the point: which customers share a bike, which repairs wait for the same part, what a search found and
how it hangs together. A `graph` draws all of it at once, as circles joined by arrows, places them itself and
lets the person move around, choose, open and rearrange.

The graph is an add-on, the package `trebol-graph`, so an app that never draws one never downloads it. Install
it next to your app:

```sh
npm install trebol-graph
```

and import it once, before the first view with a graph, as the examples below do:

```trebol
import 'trebol-graph
```

Without it, `graph` is a word the view does not know, and `trebol check` says so. Like
[paint](10-charts.md#paint-an-add-on), `trebol build` takes the package into the built app, next to the page.

## A graph

A graph shows two blocks of rows, the same maps a table shows: its `nodes`, the things, and its `edges`, the
arrows between them. Each node has an `id`, a value of its own that no other node has (a number, the 64-bit ids
of a database too, or a text), and `labels`, a block of the kinds of thing it is; any other field is the node's
own. Each edge has an `id`, a `type`, and `from` and `to`, the ids of the nodes it joins:

```trebol-ui
import 'trebol-graph
view [
    global graph shop "Workshop" "Nothing in the workshop yet" [caption name]
]

shop/nodes: [
    #(id: 1 labels: [Customer] name: "Ada Lovelace")
    #(id: 2 labels: [Customer] name: "Grace Hopper")
    #(id: 3 labels: [Bike] name: "Road bike")
    #(id: 4 labels: [Bike] name: "Cargo bike")
    #(id: 5 labels: [Repair] name: "Rear brake")
    #(id: 6 labels: [Part] name: "Brake pads")
]
shop/edges: [
    #(id: 10 type: RIDES from: 1 to: 3)
    #(id: 11 type: RIDES from: 2 to: 4)
    #(id: 12 type: RIDES from: 2 to: 3)
    #(id: 13 type: NEEDS from: 3 to: 5)
    #(id: 14 type: USES from: 5 to: 6)
]
```

The word after `graph` names it, as a field's does (with `global`, the program reaches it by that word). As a
field's, its first string is its label, shown above it and said by a screen reader, and the second is the hint,
what it says when it has no nodes. Each node
is a circle with its caption under it, cut short with an ellipsis when it is long; each edge is a line with an
arrowhead at its `to` end and its `type` along it. With no rules, the caption is the first of the fields `name`,
`title` and `id` that the node has, and each label has a color of its own, taken from the theme's so it reads in
light and dark. The same label always gets the same color, in every app and every session, so Customer is the
same color today and tomorrow. A node with no labels is drawn in the theme's quiet color.

Two nodes may be joined by several edges, of the same type or not, and an edge may go from a node to itself.
Each is drawn as a curve of its own, with its own caption, and can be chosen on its own.

Rows that cannot be drawn are left out, and the console says which, so the app's data never stops the screen: a
node with no `id`, or with an `id` another node had first; an edge whose `from` or `to` is no node's `id`. An edge
of a node the app has taken away goes with it, and nothing is said: taking nodes away is part of using a graph. Ids are
told apart by their value and kind: `1` and `"1"` are two ids. Labels and types may be words or texts.

## Adding and taking away

A graph is often grown a little at a time: the app shows a few nodes, and the person opens one to see what it is
linked to. Setting `nodes` or `edges` again keeps every node whose `id` is still there exactly where it is, adds
the new ones and takes away the ones that are gone; nothing else moves or is drawn again. A new node starts next
to a node it is joined to, so what the person opened grows around it, and the layout then makes room:

```text
view [
    global graph shop [caption name] on-expand [
        more: neighbours-of row/id          ; the app finds them: the graph fetches nothing
        append shop/nodes more/nodes
        append shop/edges more/edges
        shop/nodes: shop/nodes  shop/edges: shop/edges
    ]
]
```

`on-expand` runs when the person double-clicks a node or presses Enter on it, with the node in `row`. What it means
is the app's: fetch the neighbours, open a page, nothing.

## Rules: color, size and caption

The block after the graph's name holds its rules. `caption` names the field every node's caption comes from.
`label` gives the nodes of one label their own look, and `type` the edges of one type:

```trebol-ui
import 'trebol-graph
view [
    global graph shop [
        caption name
        label Customer [color teal]
        label Bike [color orange size-by repairs 10 28]
        label Part [color gray caption code]
        type NEEDS [color red]
        type RIDES [caption none]
    ]
]

shop/nodes: [
    #(id: 1 labels: [Customer] name: "Ada Lovelace")
    #(id: 2 labels: [Customer] name: "Grace Hopper")
    #(id: 3 labels: [Bike] name: "Road bike" repairs: 7)
    #(id: 4 labels: [Bike] name: "Cargo bike" repairs: 2)
    #(id: 5 labels: [Repair] name: "Rear brake")
    #(id: 6 labels: [Part] name: "Brake pads" code: "BP-220")
]
shop/edges: [
    #(id: 10 type: RIDES from: 1 to: 3)
    #(id: 11 type: RIDES from: 2 to: 4)
    #(id: 13 type: NEEDS from: 3 to: 5)
    #(id: 14 type: USES from: 5 to: 6)
]
```

A rule's block takes these, in any order:

- `color` and one of the draw dialect's color words (`teal`, `orange`, `red`, `gray`...): the theme works it out
  for light and dark, as it does in a drawing.
- `color-by` and a field: each value of the field gets a color of its own, the same value always the same color,
  so the nodes of one community or one region share one. A node without the field keeps the rule's `color`, or its
  label's.
- `size` and a number: the circle's radius, in pixels at the graph's own scale. The default is 12.
- `size-by`, a field and the smallest and largest radius: the node with the field's smallest value gets the first,
  the one with its largest the second, and the rest fall in between in proportion. A node whose field is missing or
  is not a number keeps the default size, and so do all of them when the field has a single value.
- `caption` and a field, or `none` for no caption.

`color-by` and `caption` may also stand on their own in the graph's block, for every node. A node with several
labels takes the first `label` rule that matches one of them, in the order they are written; a node that matches
none, and an edge whose type has no rule, keeps the defaults. A label or type is matched whatever its case, as
words are, and may be written as a text when it is not a word: `label "Spare part" [color gold]`.

`trebol check` reads the rules: a word a rule does not take, a color the draw dialect does not have, a `size-by`
whose smallest radius is larger than its largest, a negative size, and a `label` or `type` without a block are
problems of the view, each with its place.

## Moving around

Dragging the background moves the whole graph as far as the pointer goes; the wheel, a pinch, or `+` and `-` zoom
in and out, also halfway through a drag, which goes on from there. `0` fits the graph to its face. The layout places the nodes so that joined ones stay near and the rest keep apart, and stops as
soon as they are still: a graph nobody touches costs nothing. It is the same layout for the same nodes and edges,
every time, so screenshots and screen tests repeat, even when `nodes` and `edges` are set one after the other while
the nodes are still moving: other nodes or edges start the layout again from where it began, and new rows of the
same nodes and edges let it go on. With motion off, the nodes are shown where they settle, with no
movement on the way; turned off or on while the nodes are still moving, the layout goes on the new way.

Dragging a node moves it, and leaves it pinned there: the layout no longer moves it. A drag cut short (the touch
cancelled, a second finger put down, the pointer taken away) leaves it pinned where it was. `act/with shop 'unpin [5 6]`
frees the nodes with those ids, so the layout places them again; a menu item is a good place for it.

Zoomed far out, or with a great many nodes on the screen, the graph leaves out first the captions and then the
arrowheads, so it stays smooth; they come back as it zooms in.

Two actions move the view, from a button or a key of the app: `act shop 'fit` shows the whole graph, and
`act shop 'fit-selection` the nodes and edges that are chosen. `act shop 'picture` gives what the graph shows now
as a PNG picture, written as a `data:` address in a text, the way the web carries one:

```text
pic: act shop 'picture
write/binary %workshop.png debase find/tail pic ","
```

## Choosing

A click on a node or an edge chooses it: the graph's `selected` becomes its row, and `on-select` runs with it in
`row` and its kind in `event/kind`, `"node"` or `"edge"`. A click on the background clears the choice:
`selected` and `row` are `none`, and so is `event/kind`. Shift and a click adds a node or an edge to the choice or
takes it away, and Shift and a drag on the background chooses the nodes in the box it draws. With more than one
chosen, `selected` and `row` are a block of their rows and `event/kind` is `"many"`; an edge's row tells itself
from a node's by its `from` and `to`.

```trebol-ui
import 'trebol-graph
view [
    row [
        global graph shop [caption name] on-select [
            details/text: case [
                none? row ["Choose something to see it here."]
                event/kind = "many" [reform [length? row "chosen"]]
                event/kind = "edge" [reform ["An edge of type" row/type]]
                true [reform [row/name "is a" first row/labels]]
            ]
        ]
        details: text muted "Choose something to see it here."
    ]
]

shop/nodes: [
    #(id: 1 labels: [Customer] name: "Ada Lovelace")
    #(id: 3 labels: [Bike] name: "Road bike")
]
shop/edges: [#(id: 10 type: RIDES from: 1 to: 3)]
```

Pausing over a node or an edge shows its caption and its labels or type in a tooltip. The rest of a row is the
app's to show, as above.

A right click, a long press, or the menu key opens the graph's `menu` on what is under it: the graph chooses it
first, so `on-select` runs before the menu opens and can give the graph the menu that fits a node, an edge or the
background. Choosing an item runs `on-menu`, with the item's word in `event/picked` and the choice in the graph's
`selected`:

```text
view [
    global graph shop [caption name] menu ["Open" open "Unpin" unpin] on-menu [
        switch event/picked [
            open [expand-node shop/selected]
            unpin [act/with shop 'unpin reduce [shop/selected/id]]
        ]
    ]
]
```

## From the keyboard

Tab goes into the graph and out of it, as into any face. Inside, the arrow keys move the focus to the nearest node
in that direction on the screen; Space chooses the focused node (Shift and Space adds it to the choice), Enter
expands it, the menu key opens its menu and Escape clears the choice. The focused node has the theme's focus ring
around it, and a screen reader hears its caption, its labels and how many edges it has, each time the focus moves
or the choice changes. A focused node that is hidden leaves the focus; the next arrow takes the node nearest the
middle.

## Where things are

`positions` is where every node is: a block with a block for each, its `id`, `x`, `y` and whether it is pinned:

```text
[[1 -120.5 40.0 false] [3 80.0 -12.5 true]]
```

The numbers are the graph's own, from its middle, not pixels of the screen, so they do not change when the person
zooms or moves the view. The graph sets `positions` each time the nodes come to rest and each time one is dragged,
so the app can save a workspace:

```text
write %workspace.json to-json reduce [shop/positions]
```

and setting it puts each node it names exactly there, so a saved workspace comes back as it was: the layout leaves
those nodes where they are, and places only the nodes it does not name, around them, also when `positions` comes
while the nodes are still moving. Later, a node that is not
pinned may move again to make room for new ones. A position for an id that is no node is ignored.

## Marking

Two more fields mark nodes and edges by their ids, each a map with `nodes` and `edges`, either of which may be
left out. `highlight` shows those clearly and dims everything else, to show a path or what a search found;
`hide` leaves them out of the drawing but keeps them in `nodes` and `edges`. An edge of a hidden node is hidden
with it. Setting either to `none`, or to a map with nothing in it, clears it:

```text
shop/highlight: #(nodes: [1 3 5] edges: [10 13])
shop/hide: #(nodes: [6])
shop/highlight: none
```

## In screen tests

A [screen test](11-testing) leaves out the graph's JavaScript, as it does for every widget, so nothing is laid out
and `positions` stays what the program set. The test plays the person with `signal`, which sends the graph the
event the person's click would:

```text
signal 'shop 'select #(row: #(id: 3 labels: [Bike] name: "Road bike") kind: "node")
signal 'shop 'expand #(row: #(id: 3 labels: [Bike] name: "Road bike"))
```

and reads `nodes`, `edges`, `selected`, `highlight` and `hide` as the app left them. `act` gives `none` there.

## How big

A graph of 1,000 nodes and 5,000 edges settles in a third of a second on a laptop and pans and zooms at the
screen's own frame rate. Bigger graphs take longer to settle, while panning and zooming stay smooth: past 300 nodes
on the screen the captions are left out, past 3,000 edges the arrowheads too.

Measured on a laptop (Apple M5), from setting `nodes` and `edges` to the moment the graph comes to rest, the rows
passed from Trebol included; "4x" is Chrome made four times slower, as a modest laptop:

| Nodes, edges | Chrome | Chrome 4x | Safari's engine (WebKit) |
|---|---|---|---|
| 1,000, 5,000 | 0.3 s | 1.0 s | 0.3 s |
| 5,000, 10,000 | 1.7 s | 8.4 s | 1.7 s |
| 10,000, 20,000 | 3.9 s | 18.5 s | 4.1 s |

Panning and zooming kept the screen's rate in every case (a frame each 10 ms here), with a slowest frame of 80 ms
at 10,000 nodes in Chrome 4x. Once at rest the graph asks for no frames at all.

Where each frame costs the browser a lot besides the layout, as on a slow phone or a computer with no graphics
card, a graph nobody touches moves in fewer, longer frames on its way to rest, so it rests in not much more than
the time its work takes, not several times that. While the person drags, pans, zooms or moves the pointer over it, the
frames stay short and the graph answers at once.
