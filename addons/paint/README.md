# trebol-paint

Paint for the draw dialect of [Trebol](https://trebol-lang.com): gradient pens (`linear`, `radial`), `shadow`,
`clip` and `image`.

```sh
npm install trebol-paint
```

```
import 'trebol-paint
view [
    canvas 220x80 "Badge" [
        pen off
        shadow 0x4 10 0 black 25%
        fill-pen linear primary accent
        box 10x10 210x70 16
    ]
]
```

Trebol finds the package in `node_modules`, and `trebol build` copies it next to the built page. The
documentation: [Paint, an add-on](https://trebol-lang.com/docs/ui/10-charts.html).
