# From a block to the screen

## The path of a view

```trebol-ui
view [
    title "Cog & Chain"
    count: text muted "No bikes in yet."
    button "Book in" [count/text: "One bike in." count/role: 'success]
]
```

Three things happen between that block and what you see.

1. **`layout` reads the block.** It is Trebol code, in `src/ui/ui.trb`, written with `parse`. Each word of
   style (`title`, `text`, `button`) starts a face, and the words, strings and blocks after it are read as
   its modifiers. Styles give each face its starting fields. The result is a tree of **faces**: objects with
   fields such as `style`, `text`, `role`, `data` and `pane` (the children), as in Red. `layout` is pure: it
   touches no DOM, so it runs the same in Node, in the tests.
2. **`show` draws the tree.** It is a native of the browser host (`browser.ts`) that makes one DOM node per
   face, with semantic elements: a `button` is a `<button>`, a field is an `<input>` with its `<label for>`,
   a table is a `<table>`. The classes on them are a fixed set; the look comes from the theme (see
   [](themes.md)).
3. **Changes repaint by themselves.** `count/text: "One bike in."` sets a field of a face that is on screen.
   The host has given that face's context a `watch` list, and the core's `ctxSet` adds the context to it the
   first time a field changes. After each round of the scheduler that ends at a quiet point, the host copies the
   fields of the faces in that list to their nodes, and clears it. A quiet point is a round after which no task
   is left in the middle of its work because its slice of steps ran out: every task ended, waits (`wait 0` is
   one), failed or is paused in the debugger. So the page does not show half of a handler. Past 100 ms with no
   quiet point (`VALVE`) it repaints anyway, about once per 100 ms, so long work shows how far it went.
   Repainting costs what changed, not the number of faces.

Changing a series in place, `append count/text "!"` or `append clients/data row`, changes no field, so the
host watches what the fields hold too (`inplace.ts`). Each time it draws a face it walks the series and the row
objects inside its content fields, at any depth, giving each series a `watch` list and `dirty` mark of its own
(the core's `touch` fills them on every change) and each row object the face's `watch`, and keeps the face as
one of their owners. A change to any of them draws its owners again. A face walks only what is new to it; what
changed is walked again from where it changed, so marking again after one row of fifty thousand is set costs that row.

## Events

A click, a key, a change in a field: the host turns each DOM event into a call of a Trebol function
(`ui-click`, `ui-input`, `ui-blur`...) in a new task. Those functions, in `ui.trb`, find the handler, bind
`face`, `value`, `event` and, in a form, `values`, and run it. Validation runs there too, in Trebol: the
rules on a field, the messages in the active language, the `submit` that stays disabled while a field has an
error.

So the host knows how to draw and how to listen, and the dialect knows what things mean. The line between
them is the face: fields the dialect writes and the host reads.

## Tables and lists

A table's `data` is a block of rows. When it is set again, the host compares the new rows with the old ones
by key (the `id` field, or `key` another field, or the position) and only makes, moves or removes the rows
that changed. On a narrow screen the same table is drawn as a list of cards.

## Accessibility is the default

Because the host draws every control, it can give each one what assistive technology needs, every time:
labels tied to fields, `aria-invalid` and the error message in `aria-describedby`, a disabled `submit` that
stays in the keyboard order and shows the errors when pressed, toasts in an `aria-live` region, icon buttons
named by their icon, and a box that scrolls with nothing focusable inside (a long line of `code`, a wide
table of plain cells) taking keyboard focus while it scrolls, so the arrow keys can scroll it. An app gets
all of it without asking.

## Known limits

- **Problems of a layout are collected in one place per call.** While `layout` reads a block it keeps the
  problems it finds in a list, and that list is shared by the whole program. A nested layout is safe: it
  keeps a list of its own. But two tasks that both build a layout with a `wait` in the middle of it (for
  example a choice block that waits for the user) can end up with their problems mixed: one task may see the
  other's. It needs a layout that waits while it is being built, which is rare, and the result is a
  misplaced message, never a wrong screen. A fix would need state per task in the core, which no other
  feature asks for yet.
- **`trebol build` does not pre-render.** The built page starts with an empty body and the app draws every
  face in the browser, so the served HTML has no buttons or text until the script runs. Search engines that
  do not run scripts, and previews of a link, see an empty page. Trebol is made for apps behind a login,
  where that does not matter. Pre-rendering would need to run the program at build time with a stand-in for
  the DOM and make the browser adopt the result without drawing it twice; that is a large feature for a use
  that is not the target, so it is not planned.

## Why this way — and the alternatives

- **A virtual DOM**, as React does: build a new description of the whole screen after every change and
  compare it with the last. It frees the program from saying what changed. Trebol knows what changed,
  because every change is a field set on a face, so it has nothing to compare; one node per face is enough.
- **Signals or observables**, as Solid or Vue do: every value is wrapped, and reading it records who
  depends on it. It is precise, but every value in the program would need wrapping. In Trebol only a face's
  own fields are watched, and the program uses plain values everywhere else.
- **Templates of HTML**, as most web frameworks do. They give full control and need you to know HTML, CSS
  and their accessibility rules. Trebol's promise is the opposite: you say *what*, and the host knows *how*.
  A style you cannot express is a style to add to Trebol, for everyone.
- **Canvas drawing**, as some UI toolkits do in a browser: draw every pixel yourself. It looks the same
  everywhere, and loses text selection, the browser's accessibility, translation and zoom. Real DOM elements
  keep all of that.
