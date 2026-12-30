# trebol-graph

A graph face for [Trebol](https://trebol-lang.com): nodes and the edges between them, laid out by itself, moved
around, chosen and opened, from the mouse and the keyboard.

```sh
npm install trebol-graph
```

```
import 'trebol-graph
view [
    global graph shop "Workshop" "Nothing in the workshop yet" [caption name label Customer [color teal]]
]
shop/nodes: [#(id: 1 labels: [Customer] name: "Ada Lovelace") #(id: 2 labels: [Bike] name: "Road bike")]
shop/edges: [#(id: 10 type: RIDES from: 1 to: 2)]
```

Trebol finds the package in `node_modules`, and `trebol build` copies it next to the built page. The
documentation: [A graph](https://trebol-lang.com/docs/ui/14-graphs.html).
