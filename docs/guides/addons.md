# Add-ons: extending Trebol from JavaScript

A JavaScript module that `import` loads gives Trebol words, as page 13 of the language tutorial shows. An
add-on goes one step further: it teaches Trebol itself something new, such as a command of the draw dialect,
without a change to Trebol. It is a JavaScript module that exports a function named `install`.

Cog & Chain rates its bikes with stars. The draw dialect has no star, so the shop writes one:

```js
// stars.js: a star for the draw dialect, written star center radius [points].

export function install(host) {
  const { K } = host.core;
  host.draw.extend({
    name: 'stars',
    commands: {
      star: {
        form: 'star center radius [points]',
        read(at) {
          let i = at.i;
          const c = at.d[i];
          if (c === undefined || c.t !== K.Pair) throw new host.draw.DrawError('draw: star is written star center radius [points]');
          i++;
          const r = host.core.number(at.d[i]);
          if (r === null) throw new host.draw.DrawError('draw: star is written star center radius [points]');
          i++;
          const n = host.core.number(at.d[i]) ?? 5;
          if (host.core.number(at.d[i]) !== null) i++;
          const cx = c.x * at.spread.x, cy = c.y * at.spread.y;
          const ps = [];
          for (let k = 0; k < 2 * n; k++) {
            const a = (Math.PI * k) / n - Math.PI / 2, d = k % 2 === 0 ? r : r / 2;
            ps.push([cx + d * Math.cos(a), cy + d * Math.sin(a)]);
          }
          at.into.push(host.draw.svgEl('polygon', { points: ps.map(p => p.join(',')).join(' '), ...at.paint(true, ps) }));
          return i;
        },
      },
    },
  });
}
```

```trebol-ui
import %stars.js
view [
    width small
    panel "Our riders say" [
        canvas 300x60 [
            fill-pen gold  star 30x30 25  star 90x30 25  star 150x30 25  star 210x30 25
            fill-pen off   star 270x30 25
        ]
    ]
]
```

## The contract

- **`install(host)` runs once.** The first `import` of the module calls it, before `import` gives its value;
  later imports of the same module, by any program on the page, do not call it again. It may give a promise:
  `import` waits for it.
- **What it registers is for the whole page.** Commands, pen kinds and hooks go to the one draw dialect of the
  page, so once any program on the page has imported the add-on, every drawing on it has them, those of a
  program that never imported it too.
- **`install` is not a word.** The module's object has a word for every other export, as any JavaScript
  module's has, but none for `install`.
- **An exception is an import error.** If `install` throws, or its promise rejects, `import` fails with a
  `bad-module` error whose message starts with `install:`, and nothing the add-on registered before failing is
  undone.
- **`host.version` is 1.** A later Trebol that changes what `host` holds gives a bigger number; an add-on that
  needs a version it does not get throws.

## What `host` holds

`host.core` reads the values a block holds (cells, see [Values](values.md)):

| | |
|---|---|
| `K` | the datatype ids: `K.Pair`, `K.Word`, `K.Block`, ... |
| `spell(sym)` | the text of a word's symbol, as written |
| `word(cell)` | a word or lit-word's text in lower case, or `null` for any other value |
| `number(cell)` | an integer or decimal as a JavaScript number, kept within ±1e15, or `null` |
| `getWord(cell)` | the value a word is set to, or `null` when it is set to nothing |

`host.address(cell)` gives the address a file or url value is loaded from on the page, as the `image` style
loads its picture, or `null` for any other value.

`host.draw` extends the draw dialect:

| | |
|---|---|
| `extend(parts)` | adds commands, pen kinds and hooks, below |
| `svgEl(tag, attrs, kids, text)` | an SVG element of a drawing; numbers in `attrs` are rounded to 2 decimals |
| `bounded(n)` | a number kept within ±1e15, as every number of a drawing is |
| `color(word)` | a color word as CSS, `null` for `off`, `undefined` when the word is no color |
| `seeThrough(color, part)` | the color with only `part` (0 to 1) of it showing |
| `isCommand(word)` | whether a word is a command of the dialect, its own or an add-on's |
| `DrawError` | the error to throw: drawing stops there and its message is the drawing's error; anything else a `read` or a hook throws stops it too, as `draw: <command>: <message>` |
| `matrix` | `IDENTITY`, `times(a, b)`, `inverse(m)`, `translated(x, y)`, `rotated(deg, center)`, `scaled(x, y)` |

## Extending the draw dialect

`host.draw.extend` takes an object with `name`, the add-on's name, and any of four parts. Extending again
under the same name replaces everything that name registered before, so an add-on that reaches a page twice (two
copies, or one file at two addresses) counts once: give every copy of it the same name. A command or pen kind
another add-on already has is an error, and stays that add-on's.

**`commands`**: a command by name, each with `form` (how it is written, for its errors) and `read(at)`. A name
the dialect already has as its own (`pen`, `box`, `push` and the rest) is an error, and so is a name with
capitals: the dialect reads its words lowercase, so `star` is reached by `star`, `Star` and `STAR`. `read` gets `at` and gives
the position after what it read, a whole number from `at.i` to the end of the block (`at.d.length`); anything
else is the error `draw: <command> is written <form>`:

| | |
|---|---|
| `at.d`, `at.i` | the block's cells, and the position just after the command's word |
| `at.spread` | `{x, y, view}`: how far points spread, and the canvas's own size when known |
| `at.st` | `{ext, m, space}`, frozen: the add-ons' state in force, the transform in force, and its number. Pens and lines are not in it: only the dialect's own commands set them |
| `at.kit` | what the drawing shares: `defs` (put in the SVG's `<defs>`), `ids` (the canvas's id prefix), `count` (ids used so far), `marks`, `view`, and `store`, a `Map` an add-on keeps its own things in |
| `at.into` | where the command puts the elements it draws |
| `at.paint(closed, points)` | the attributes of a shape with the pen, fill, line and hooks in force; `points` are its corners, for the `stroke` hook |
| `at.shade(attrs)` | `attrs` with the `shade` hooks applied, for an element that is not a shape |
| `at.mark()` | the next number of `at.kit.marks` |
| `at.nest(block, ext)` | draws the commands of `block` in a group of their own, with `ext` as the add-ons' state; what they set ends with them, as in `push` |

`at.st.ext` is a plain object whose keys an add-on chooses (`'paint.shadows'`, say). Setting a key sets it for
the rest of the block, and `push` and `at.nest` start with a copy, so a value is never changed in place: give
the key a new one.

**`pens`**: a list of pen kinds, each `{names, form, says, read}`. Names are lowercase too, and none may be a
color, a role or `off`. When the word after `pen` or `fill-pen` is
one of `names`, `read(d, i, spread, kit)` reads from it and gives `{url, i}`: the paint, a string, and the position
after, past `i` and not past the end of the block.
`form` goes in the errors of `pen` and `fill-pen` (`pen color [percent], or pen` *form*), and `says` in the one
for a word that is no color (`... off, or` *says*).

**`stroke(pen, points, width, kit)`**: called for each shape's pen with its corners; gives the pen to draw with,
or `null` for none, or `undefined` to leave it to the next hook, or as it is. Anything else is an error.

**`shade(attrs, st, kit)`**: called for each element drawn, shape, text or picture, with its attributes and the
state in force, the same frozen `{ext, m, space}` as `at.st`; sets what it adds on `attrs`.

## Without the add-on

A command no part of Trebol registers is the error it always was, `draw: unknown command star`, and a pen word
no pen kind claims is no color. Trebol never names an add-on in its errors: the add-on's documentation says
which `import` brings it.

## An add-on as a package

An add-on that more than one app uses goes in an npm package of its own. Its `package.json` names the module as
`"trebol"`, the way a package of Trebol code names its `.trb`, and an app imports it by the package's name,
`import 'trebol-stars`:

```json
{
  "name": "trebol-stars",
  "type": "module",
  "trebol": "dist/stars.js"
}
```

`import` finds it in the first `node_modules/trebol-stars/` going up from the file that imports it, and
`trebol build` copies the `.js` and `.mjs` files of the module's folder, and of the folders in it, next to the
built page, under the same `node_modules/` path: the module and the chunks it imports go, the package's own tools
in other folders stay out. A browser imports a script from a server, so the built app needs one, as for the app's
own `.js` files. The module must be a file of the package itself: a link, or a path that leads out of the package,
is an error.

A package may also give both: Trebol code as its `"trebol"` file, and a JavaScript module that this `.trb` imports by
file, as `trebol-graph` does with `import %dist/graph.js` to define the element of its face. `trebol build` copies
that module's folder the same way, and the same rule holds: it must be a file of the package.

The add-on takes nothing of Trebol in: what it uses comes through `host`, so it works with whatever Trebol the
app runs, and Trebol's own registries stay one. It may import Trebol's types to check its code, never its code.

Trebol's own paint is such an add-on: gradients, shadows, clips and pictures for the draw dialect are the
package `trebol-paint`, built from `addons/paint/` in Trebol's repository. It registers the commands `shadow`,
`clip` and `image`, the pen kinds `linear` and `radial`, a `stroke` hook that lays a gradient along a straight
line, and a `shade` hook that adds the filter of the shadows and the clip in force to each element. Its source
is the fullest example of this contract.
