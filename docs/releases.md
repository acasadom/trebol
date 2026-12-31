# Release notes

What changed in each version of the `trebol` package, newest first. The same text is the version's
[release on GitHub](https://github.com/acasadom/trebol/releases).

## Unreleased

Paint moves out of Trebol into an add-on package, `trebol-paint`, and any JavaScript module can now be an add-on
that extends the draw dialect without a change to Trebol. An app that never paints downloads 11 KB less.

### What changes for existing code

- **Gradients, shadows, clips and pictures need `import 'trebol-paint`.** `npm install trebol-paint` next to the
  app and import it once, before the first drawing that paints. Without it, `shadow`, `clip` and `image` are
  unknown commands and `linear` or `radial` after a pen is not a color, so the canvas stops there with that error.
  With it, every drawing is drawn exactly as in 0.13.0. One import paints the whole page: every app on it.
- **A built app that paints needs a server.** `trebol build` puts `trebol-paint` next to the page as a JavaScript
  module, and a browser loads those only from a server: the page no longer opens from the disk with a double click.
- **A page that brings Trebol from a CDN imports paint by its address**, with Trebol's version:
  `import https://cdn.jsdelivr.net/npm/trebol-paint@<version>/dist/paint.js`. Such a page has no `node_modules/`
  folder for `import 'trebol-paint` to find.
- **An add-on goes with its own Trebol.** `trebol-paint` and `trebol-graph` have Trebol's version and name
  `trebol` of that version as an optional peer: npm refuses them next to an older `trebol`, and installs them alone
  for a page that brings Trebol from a CDN.

- **An integer past 2^53 reaches JavaScript as a `BigInt`**, in a widget's value, props, facets, events and
  actions, and in the values a JavaScript module exports and the arguments and results of its functions, and comes back
  with every digit.
  It was a number, rounded, so two such ids could become one. A value goes as `JSON.stringify` writes it: its
  getters, `toJSON`, conversions and a `Proxy`'s traps run as they run there, what one of them throws comes out as
  the error, and a box of a `BigInt` is the same `TypeError`.

- **The page shows a short action's changes together.** An action longer than the scheduler's slice, a few
  milliseconds, was drawn as it went, so the page could show one face it set and not the next. Now the page is
  drawn when no action is left in the middle of its work: each one ended or waits. Work that goes on for more
  than a tenth of a second is still drawn as it goes, about ten times a second. `wait 0` has the page drawn at
  that point.

- **A widget's `change` runs `on-change` only when its value changed.** An element that sends `change` with the
  same value as before, for instance to say a facet changed, no longer runs it.

### New

- **Add-ons**: a JavaScript module that exports `install` gets it called once, by its first `import`, with `host`,
  a versioned object (`host.version` is 1) through which it registers draw commands, pen kinds and hooks. See the
  add-on guide.
- **Widgets share more than a value.** An element's event that carries an object gives each of its keys as a word
  of `event`, and one that carries a `row` runs its handler with that row in `row`; `select` and `menu` sent by the element choose and open the context menu as on Trebol's own faces,
  and one widget's events are handled in the order they were sent. A style made from `widget` names `facets:`,
  fields kept in step with the element's properties both ways, and `actions:`, methods of the element the program
  calls with `act`. Screen tests send an element's events with `signal`.
- **A graph, an add-on**: `npm install trebol-graph` and `import 'trebol-graph` give the `graph` face, a node-link
  view of two blocks of rows, `nodes` and `edges`, laid out by itself, with rules of color, size and caption by
  label and type, choosing, expanding, a context menu, the keyboard, `positions` to save and restore a workspace,
  `highlight` and `hide`, and the actions `fit`, `fit-selection`, `unpin` and `picture`. See the graph page of
  the UI tutorial. 1,000 nodes and 5,000 edges settle in 0.3 s in Chrome and WebKit (1.0 s in Chrome four times
  slower), 10,000 nodes and 20,000 edges in about 4 s; panning and zooming keep the screen's frame rate. Where
  each frame costs the browser a lot, a graph nobody touches takes fewer, longer frames, so it still rests in not much
  more than the time its layout takes.
- **A package's module may be JavaScript**: its `package.json` names it as `"trebol"`, and `trebol build` copies
  the `.js` files of that module's folder next to the built page.

### Fixed

- **An orbit's drag goes as far as the pointer** from its first move, however few moves the browser sends, and a
  drag or a zoom while the orbit glides to fit a change stops the glide and stays. A change or a resize while the
  hand holds the view leaves it where the hand puts it. A drag ends when the pointer's capture is lost or its button
  comes up outside, and a click or a tap on a neighbour's name picks it, as one on its circle does.

## 0.13.0

Released 2026-12-27.

Drawings get gradients, shadows, clips and pictures, and move from one to the next. Faces glide, fade and fold
when they come, go or change place. Number fields speak the active language. Widget props, dev tools, build tools
and the examples' servers are hardened.

### What changes for existing code

- **A file name becomes an escaped address.** `%icons.svg#star` asks for a file called `icons.svg#star`, and
  `%a.png?v=2` for one called `a.png?v=2`; the host's asset hook gets the escaped name.
- **The asset hook's answer is kept for the life of the page**, per address, instead of being asked again each time.
- **`global` on a word that is already a function is an error.**
- **A number field follows the active language**, as money does: it shows and reads its separators, and takes only
  digits, separators and an exponent.
- **A readonly field is drawn as a locked one** in every skin, though its text stays readable; only a disabled field
  is dimmed.
- **Widget props and tags that could run script are skipped**, with a warning on the console: props
  that take HTML or change the element, addresses that run script, lists, XML or other `data:` pages and script
  tags. The other props are still set.

### New in the UI dialect

- **Gradients**: a pen or fill-pen may be a linear or radial gradient, across the shape or between points.
- **Shadows**: `shadow` casts shadows under the shapes after it, or inside them, blurred, grown and colored.
- **Clips**: `clip` shows the shapes after it only inside a box, replaced, intersected, joined, xored or excluded.
- **Pictures**: `image` draws a picture from a file, an address or a word, at its own size or stretched to a box,
  cut with `crop` and shown in part with a percent.
- **A canvas moves to its next drawing** of the same shape, numbers running and colors blending; at once while
  dragged or when less motion is asked.
- **Canvas events** `on-down`, `on-up` and `on-over` give `event/offset` in the canvas's own space and
  `event/shape`, the name a set-word gives a shape. A canvas that takes the focus is named by its text.
- **Motion**: faces put in or taken out of a pane, and rows of a rows field, fade in or out while the rest glide; a
  row moved to another table or list travels there; a tree folder unfolds and folds. A theme's motion sets how long
  a change of place takes or turns it off; a face marked still never moves. Motion off stills only the app, not the
  page around it.
- **A number field and a slider keep every digit of a 64-bit integer** and never raise on a huge number. A slider is
  exact up to `2 ** 53`.
- **Fields read back whatever their language writes**: digits of other scripts, local minus signs, am/pm words, and
  thousands only where the language groups them (Indian grouping included). Dates are always written in the
  Gregorian calendar.
- **Check rules and calc formulas that raise are told**: the field is marked, the person gets a plain text, and the
  console gets the error once per rule, naming its field. A formula that reads a field no one has is told too.
- A rule of your own may name its field, like `email`. `global` before a field sets its word, as before a table.
- The label of a segmented radio shows in the label column of a form.

### Language and tools

- `to decimal!` of a whole number too big for an integer gives the nearest decimal, and `to percent! "5"` is `5%`,
  as in R3.
- The largest decimal molds with every digit instead of as `Infinity.0`.
- A `while` turn in `parse` that changes nothing stops instead of hanging the page.
- `load-xml` refuses an attribute given twice or a name XML does not allow; `to-xml` refuses such names instead of
  writing raw markup.
- Server-sent events may end their lines in CR alone, as the standard allows.
- `browse` opens only http, https, mailto, tel and file addresses; on Windows the console opens them without `cmd`.
- The language server, the debugger and the editor client drop a message that is not JSON instead of stopping.
- The VS Code extension does not run the `trebol` of `node_modules` in a folder that is not trusted, and each
  release has the extension attached as a `.vsix`.
- `trebol build` and the website build compare output folders as physical paths and empty only a folder a Trebol
  tool made; a package's own version of another goes in its `node_modules` inside the page.
- The dev server does not serve hidden files, does not follow links out of its folder, refuses other host names and
  answers a malformed URL with a 400. The supplier listens only on this machine and answers a too-big order with a
  413. The examples' API and chat refuse pages of other sites and bodies over 64 KB.
- The package holds one copy of the Inter font instead of three (1.8 MB to 1.7 MB packed).

### Fixes

- Charts: a narrow chart over time always shows when its points are; a date too far for the calendar, or an axis
  with no points, leaves the points labelled.
- Draw: numbers past 1e15 count as 1e15, radii below 0 as 0, arcs of many turns never hang, flat lines and boxes
  with a gradient pen draw along their length, a shadow spread past 470 counts as 470, `scale 0.001` never vanishes.
- WebKit: a click on a submit right after typing runs its action, and the x of one lookup chip after another removes
  each.
- A face hidden or shown inside a closed dialog changes at once, never still fading when the dialog opens.
- A second finger on a canvas neither ends nor joins the drag of the first, and a lost pointer ends the drag.
- A focused readonly field shows an outline in every look.
- A font name cannot leave its quotes in the page's CSS.
- Devtools: an error that stops the page is also written to the console.

### Docs

- A page with the notes of every release; the release refuses a version with no notes there.
- The CDN script tag pins an exact version and its integrity; `npm run sri` writes them.
- The site has a Download page for the designer and Trebol Desktop, and the Trebol Desktop chapters 6 (Node.js)
  and 7 (Zig).

## 0.12.0

Released 2026-12-12.

A password field has an eye button, and a host that serves the page's requests itself can now serve the pictures,
videos and backdrops the browser loads on its own.

### New in the UI dialect

- **A password field has an eye button** that shows the text and hides it again. It sits inside the field, with or
  without the field's own icon, has `aria-pressed`, a label in the active language and an eye-off icon when the
  text is shown.

### Host

- **Addresses of pictures, videos, captions and backdrops go through a host hook first**,
  `globalThis.__trebol_asset`, which may answer later. A host that serves the page's requests itself can serve what
  the browser loads on its own. Without the hook nothing changes.
- **A late answer of the hook is used only if it belongs to the latest request** of that element and attribute.
  Each request has a number, because the address cannot tell A, B, A apart.

### Docs

- The CDN links in the README and the first-screen tutorial point at `trebol@0.12`.

## 0.11.0

Released 2026-12-08.

JavaScript modules can take Trebol functions as callbacks, numeric table headers line up with their numbers,
screen tests see the screen as the user does, and `trebol check` stops calling a layout clean when it cannot prove it.

### New in the UI dialect

- **The header of a column of numbers sits on the right**, as its numbers do, in a table that sorts and in one
  that does not. A column counts as numeric when every value (none aside) is a number, money or a percent, read
  from every row, drawn or not. A table works it out again only when a row changed.

### Language and tools

- **JavaScript modules take Trebol functions as callbacks.** Each call runs the function as a task and gives a
  promise of its result. A failure in a callback is always reported as the task error it is; a rejection that is
  not a callback's is left to the program's own unhandled-rejection handler.
- **Screen tests settle the reactions.** They run when the app starts and after each action word (`click`,
  `type`, `choose`, `pick-menu`, `drag`, `attach`, `press`, `dismiss`), so a face read by its name is as the user
  sees it. `face-of "text"` gives the face on show that shows a label, hint or text, to check its facets.
- **A `react` that reads nothing it can follow** (no face, value or object by a path) runs only once; the console
  and the dev panel say where it is, and say it never runs when it is later than anything it could read.
- **`trebol check` follows a block through the program**, in order. The last assignment is its value, and changers
  with literal operands are done on a copy. What it cannot prove (a copy of a call, a path, a function of the
  program, a word set in a branch, an alias, a function that calls one that sets by name, a `set` with a computed
  name) is not verified: the paren gets a `warning: not verified`, never a clean result. A view `compose` is read
  only as composed, and a paren inside what `compose/deep` brought in is a leftover.

### Words that changed

- A screen test's app asks the server for its first screen as soon as it starts, as a browser does. Server data a
  test needs at the start goes before the first group, next to `serve`.
- A file with a layout `trebol check` cannot prove now reports `not verified` where it used to report no problems.
  The warning does not fail the check.

### Docs

- The modules chapter shows a JavaScript callback; the tables chapter says how a numeric header is placed.
- The CDN links in the README and the first-screen tutorial point at `trebol@0.11`.

## 0.10.0

Released 2026-12-06.

Icons can have a heavier or lighter line, a dialog can be wider, and the editor tooling grows: a debugger in
VS Code and in the dev tools, and a language server that finds references, renames words and points out words
nothing defines.

### New in the UI dialect

- **`stroke light|normal|heavy`.** How heavy the line of a face's icons is, so two kinds of thing that share an
  icon and a color still look apart. On a container it reaches the icons inside. The scale is a word, so the data
  of a row can choose it: `tile (row/icon) (row/name) stroke (row/weight)`.
- **A dialog takes `width small|medium|large|fill`.** Before, the word was accepted and did nothing. A dialog is
  never wider than the window, and on a phone it fills the screen.

### Tools

- **A debugger.** `trebol debug` is a Debug Adapter Protocol server, so VS Code can set breakpoints, step, and read
  the calls and words of a running program. The scheduler pauses the whole program while it is stopped.
- **A Debugger tab in the dev tools.** The same breakpoints, steps, calls, words and evaluate, in the browser, on
  `trebol dev`. It exists only in the dev server, never in a built app.
- **A language server.** `trebol lsp` gives diagnostics, an outline, go to definition, hover, completion, find all
  references, rename, and a warning for a word nothing defines. It reads the program as the interpreter does:
  words that differ only in case are one word, an import brings only the words a file exports, the head of a
  path `m/rate` is a use of `m`, and a rename onto a name that is taken is refused.
- **A VS Code extension.** It runs the debugger and the language server. `npm run vsix` packs it, and each release
  has the `.vsix` attached.
- **`trebol check` lays out a `view compose`.** When a word set at the top of the program holds the block that
  `compose` splices into the view, the check looks inside it, as `compose` does: a block spliced after a container is laid out, a list a paren holds in `compose/only` (`menu (looks)`) is not, and a paren `compose` does not read stays in the layout and is said. It also says how to write a size when a face is
  given `size`: write the size alone (`large`) or `width large`.

### Docs

- A Debugging guide, and a guide to editing in VS Code.
- The reference of `dialog` says what `width` takes.
- The CDN links in the README and the first-screen tutorial point at `trebol@0.10`.

## 0.9.0

Released 2026-11-29.

An input can be made of other inputs: a style of `input` with a `layout:` is one field of the form, and its value
is a map of its parts. Showing a view takes fewer steps. This release also has fixes for `find`, `remove` and
bitsets, and for the dev server.

### New in the UI dialect

- **An input made of other inputs.** `stylize [period: input [layout: [row [date from "From"  date to "To"]]]]` makes
  `period` one field. The form sees only its name. Its value is a map of its named parts, and `none` while every
  part is empty. Giving it a value (`set-values`, `is`, code) fills the parts.
- **It is an input like any other.** It has a label, a hint, `readonly` and `on-change`. It checks its parts only
  when it has a value or must have one, and its own rules see its whole value.
- **A composed panel stays a card in a preview.** A panel made from its style's `layout:` lost its card when it was
  shown inside another panel, as in the designer's preview.

### Language and tools

- **`find` takes a map.** It gives the key as the map holds it, or `none` when the map does not have it, even
  when the value of the key is `none`. With `/case`, a word key must match in case too, for `find` and `select`.
- **`remove/key` takes a key and its value out of a map or a block**, as R3: `remove/key prices 'brakes`. In a
  block only the key places count, so a value equal to the key is never taken for it.
- **Bitsets as R3.** `make bitset!` and `to bitset!` take the same specs. An integer there is a size, with every bit
  off. `length?` gives the number of bits, and `to binary!` takes a bitset.
- **Showing a view is faster.** A change re-runs only the reactions that read what changed. Matching a value to a
  face tries only the entries that may take it. Type predicates and `first` to `tenth`, `last` and `empty?` are
  natives.
- **`trebol dev` keeps serving when the app's API throws.** That request gets a 500 with the error. Before, the
  whole server stopped.

### Words that changed

- **`remove` of a map without `/key` is a `script/invalid-arg` error.** Use `remove/key`.
- **`find` in a map gives a word key as a word.** R3 gives a set-word.

### Docs

- The reference of `stylize` says what `takes:` and `layout:` do, for a container and for an input.
- "Styles of your own" shows inputs made of other inputs.
- The CDN links in the README and the first-screen tutorial point at `trebol@0.9`.

## 0.8.5

Released 2026-11-28.

`pick`, `poke`, positions and path segments follow R3. This release also has the fixes from the fifth review:
endless recursion, layout checks, bad JSON, skin contrast and strict CSP.

### Fixes

- **Endless recursion is an error.** `f: func [] [f] f` gives `internal/stack-overflow`, where it crashed out of
  memory.
- **`trebol check` finds more layout problems.** A keyword given the wrong value is a problem: `money min "x"` no
  longer takes `MIN` as the currency. An icon face needs an icon: `button "Go" icon "search"` and a bare `icon` are
  problems. `split` with no panes is a problem, where it crashed the checker.
- **A body said to be JSON that is not is an `access/bad-json` error**, where its text was passed on as the value.
  An empty body stays `""`. A failed answer keeps its text.
- **Text on a skin's own faces reaches WCAG AA** (gradient stops, mixes, tabs), for every hue, light and dark. The
  cupertino and classic primary colours are a little darker.
- **The strict CSP guide is correct now.** Sizes set while the app runs go through the element's style object,
  which a policy allows. A `--csp` build is now tested in a browser under that policy.

### Words that changed

- **Files and urls are text to `pick`, `first`, `last`, `poke` and `random/only`**, as R3. `first %abcdef` is
  `#"a"`, where it was `%abcdef/1`. Path syntax still joins: `f/1` is `%abc/1`.
- **`pick` and `poke` take a position in a block or text.** A key that is not a position is `script/invalid-arg`,
  as R3: `pick [a 1] 'a`. To find a key, use a path (`b/a`, `b/a: 5`), `select` or `put`.
- **One rule for a position** in `pick`, `poke`, `at`, `skip` and paths, as R3. A decimal or percent is cut toward
  zero. `true` is 1 and `false` is 2; in a path, `true` stays a key. A negative position counts back. 0 gives
  `none`. A position past 32 bits is `out-of-range`, and so is `poke` past the end. `/part` and `/dup` take a
  decimal.
- **Path segments may be any scalar** after the head: `x/2.9`, `x/#"c"`, `x/<t>`, `a/b@c/d`. A file or url
  segment takes the rest of the path.
- **`make` with a size below zero is `out-of-range`** for blocks, text and binary, as R3, where it gave an empty
  value. `make binary! 10` takes a size.
- **`remainder 5.0 0` is a `zero-divide` error.** R3 gives NaN; Trebol keeps the error on purpose.

### Docs

- `every` says its runs overlap when the block is slower than the period, and shows how to keep one run at a time.
- `fetch` says when following a redirect matters: a Node server that fetches addresses its users give.

## 0.8.4

Released 2026-11-24.

Faster maps, `load`, pages with many reactions and big tables. Map text keys now tell case apart.

### Faster

- **Maps keep a hash index of their keys.** Filling and reading a map with many keys takes time in proportion to its
  size: 60000 keys in 0.15 s, where it took 24 s.
- **`load` of long text** that holds characters outside the basic plane searches it once, not at each value.
- **Pages with many reactions** take time in proportion to the reactions, not to their square. In Chrome with the CPU
  slowed 4 times, a page of 2560 reactions shows in 10.7 s, where it took 16.4 s; changing one of them takes 277 ms,
  where it took 788 ms.
- **Big tables keep the order and keys of their rows** while nothing they come from changes, and sort each text once.
  A sortable table of 50000 rows (Chrome, CPU slowed 4 times): choosing a row takes 19 ms, where it took 2.5 s;
  sorting it takes 0.5 s, where it took 3.1 s; it first shows in 1.7 s, where it took 3.4 s.

### Fixes

- **`make map!`, `to map!`, `#()` and `load-json` keep each key once**, in the place it first had, with the last
  value given, as R3.
- **A text key is copied into the map**, so changing the text later does not change the key. `words-of`, `foreach`
  and `to block!` of a map give copies of its text keys.
- **`load-json` keeps keys that differ only in case**: `{"Id": 1, "id": 2}` keeps both values, where it merged them.

### Words that changed

- **Text and char keys of a map tell case apart**, as JSON does: `"Id"` and `"id"` are two keys. Word keys still
  do not. R3 does not tell case apart in text keys; the difference is recorded with the others.

### Tools

- `npm run readme-shot` takes the picture under the README's example from that example. The picture showed an old
  sign-up form; it now shows the New repair form above it.

## 0.8.3

Released 2026-11-24.

Fixes for memory, deep values, equality and dates, and a browser check in CI.

### Fixes

- **Finished tasks and fired timers are let go** when no value holds their handle. An app that spawns many tasks
  no longer grows in memory; `wait` still works on a handle the app keeps.
- **`to-json` writes a date's fraction of a second as digits**: `1-Jan-2026/0:00:00.000000001` gives
  `"2026-01-01T00:00:00.000000001"`, never `e-9`. `to-csv` writes the fraction as digits too.
- **Values nested very deep work.** `load`, `load-json`, `mold`, `form`, `to-json`, `copy/deep`, `bind`, `=`, `==`,
  `function` and `collect-words/deep` handle 100000 levels of nesting without a stack overflow.
- **`mold` indents at most 32 levels**, and text too long for the host is a `too-long` error that `attempt`
  catches.
- **`=` and `==` compare shared parts once.** Two values whose fields or items point to the same child (an object
  chain, `b: reduce [b b]`) are compared in a moment, where it took seconds or never ended. A cycle is the same pair
  of series met again at the same places: a view of a series from another place, or the same object next to a
  different one, is compared, never skipped.
- **`collect-words/deep` walks a shared block once**, with the same words in the same order.
- **`to-json` writes a map key that is not a word or text** as a text holding its JSON (`[a 1]` gives `"[\"a\",1]"`), at any depth; a key that holds
  itself gives `"[null]"`.
- **As R3:** `form` of an object molds each field value (`b: "x"`), and `m/(k): 1` (a path ending in a paren, then a colon) is
  a set-path.

### Limits

- Objects nested inside each other in text cost the square of their depth to make: `do load mold` of a chain
  10000 objects deep needs more memory than Node has. A thousand levels are fine. The `make` reference says so.

### Tools

- CI opens built apps in headless Chromium (`npm run test:browser`, Playwright): cached answers while a timeline
  is built, a reaction that asks again, another task's answer.

## 0.8.2

Released 2026-11-24.

A fix to `cached`, which could lose an update or ask the server again and again.

### Fixes

- **A reaction that reads a url with `cached` and asks for it again keeps every update.** A face such as a
  timeline with rows, whose reaction reads `cached` and calls `refresh` (or posts to the same path), could take
  the new answer for a cycle and drop it, so the screen kept the old data. Now the answer shows.
- **Such a reaction ends.** An answer that the reaction alone asked for does not run it again, so it never asks
  for ever, even with two `refresh` of the same url in one run.
- **An answer asked by someone else runs the reaction again**, even when it comes while the reaction waits: a
  handler, a timer, another task, a stream of events or a task the reaction starts with `spawn`.
- **Asks made while a request is on the way go to one more request**, never to the one already sent: a thousand
  `refresh` in a row make two requests.
- **`cached` keeps little per url**: the last answer asked alone and the last one asked by another reaction,
  so reactions of screens left behind are not kept in memory.
- **A failed request** answers nobody and leaves the data as it was; a later answer runs the reaction.

The `refresh` reference says which answers run a reaction again, and that two reactions that each refresh what
the other reads keep running each other while the page is open, as a timer that sets itself again would.

## 0.8.1

Released 2026-11-23.

Fixes to dates and timers, found in reviews of the code.

### Changes that can break code

- **A year of one or two digits is the one at most 50 years from now**, as R3 reads it: in 2026 `1-Jan-76` is
  2076 and `1-Jan-77` is 1977. Before, it was the year 76 itself. Write three or four digits for an old year:
  `1-Jan-0076`.
- **`mold` writes the year in four digits**, as R3 does: a date of the year 99 is `1-Jan-0099`, and reads back as
  that same date, never as one of 1999.

### New in the language

- **`local-date`** gives the same moment as the clock where the page is reads it, with that clock's zone at the
  time, summer or winter: in New York `1-Jul-2026/4:30+0:00` is `1-Jul-2026/0:30-4:00`. A date with no zone gets
  the zone of that clock; a date with no time stays as it is.

### Fixes

- **Dates of the years 0 to 99 are their own years.** Days are counted with no JS `Date`, which read them as
  1900 to 1999, so `difference`, adding days, weekdays, relative labels ("tomorrow" from 31-Dec-0099) and the
  date picker are all right.
- **A timeline puts each row under its day on the page's clock** and shows it at that clock's time, summer or
  winter. Rows come in the order they happened, with a zone or without, whatever the order of the data, also in
  the hour the clocks go back. `relative` says how long ago each row really was, and each 1:15 of that hour has
  its own `datetime`.
- **Waits longer than 24.8 days wait as long as they say.** `wait`, `delay`, `every`, a face's `rate` and a
  request's `timeout` no longer end at once (or tick every millisecond) past what `setTimeout` holds.
- **A long `every` stopped from its own block** leaves no wait behind, which could keep Node running.
- **A time just before midnight is `23:59:59.999` for a machine**, never `24:00`: below a millisecond is cut,
  not rounded.

## 0.8.0

Released 2026-11-23.

### Changes that can break code

- **Two dates with zones, subtracted, give the days between them on their days in UTC**, as in R3:
  `15-Nov-2026/1:30+2:00 - 14-Nov-2026/9:00` is `0`. `difference` still gives the time between them.
- **Every role on a `text`, `heading` or `title` colours its letters** in a shade of the role that reads on the
  page (`title "Overdue" danger`). Before, only `primary`, `success` and `danger` coloured a `text` or
  `heading`, in the role's own colour, which could be too light to read.
- **`stat` and `timeline` are drawn by the styles they are made of.** Their words, fields and look are the same,
  but the page holds other elements: CSS or scripts aimed at their old elements no longer find them.

### Styles made of other styles

- A style made from a container (`column`, `row`, `panel`) may say in **`layout:`** the faces each face of it
  holds. Inside it, **`it`** is the face written in the layout, so `is [it/value]` follows its field. Labels in
  the layout belong to each face.
- **`slot`** marks where the faces of a block written after the style go. With no `slot`, the style takes no
  block.
- A role or size given to such a face reaches the faces of its layout that say none. Inside a panel it is part of
  that card, not a card in a card, and such faces share a row equally. To a screen reader each is one group,
  named by its text.
- The faces of a layout may come from a field: a container whose reaction lays out a block made from `it/...`
  with `layout/only`.
- `stat` and `timeline` are now built this way, with no code of their own in the browser. Their source, in
  `src/ui/dialect/stats.trb` and `timelines.trb`, is an example for styles of your own.

### New in the UI dialect

- **`shrink`** on a `title`, `heading` or `text` keeps it on one line, its letters as large as its width allows.
- **`rate`** makes a face tick while it is on the page, `rate 2` (times a second) or `rate 0:00:30`, and each
  tick runs its **`on-time`**, as in R2 and Red.
- **`rail`** on a `column` puts its children down a line, each with a mark its role paints. A screen reader
  hears a list.
- **`named`** on a `column` makes it one part of the page, named by its first text, heading or title.
- **`heading small`** is the size of the text around it and one level under the headings around it.
- **`bold`** gives a text heavier letters.
- A `text`, `heading` or `title` showing a `date!` or `time!` writes it in a `<time>` a machine reads, with the
  full date in its tooltip. **`clock`** shows only the time; **`ago`** shows how long ago, and says it again on
  each tick of `rate`.
- **`canvas ... stretch`** is as wide as it can be and as tall as its extent; its points spread and its sizes
  stay. In `draw`, a percent after a colour lets what is under it show through (`fill-pen primary 14%`), and
  `raised` and `border-strong` are colours.

### Language

- **`day-label`** says a date for people in the active language: Today, Yesterday, Saturday, 21 November.
- **`time-ago`** says how long ago a date was, or how long until it: 5 minutes ago, in 2 days.
- `date/utc` gives the moment in UTC.
- `d/zone: none` drops a date's zone and keeps its clock, as in R3.
- `to time!` and `make time!` take a block of hours, minutes and seconds, as in R3: `to time! [9 30]` is `9:30`.

### Docs

- The page "Styles of your own" of the UI tutorial gains "A style made of others" and "Faces from what it
  holds", with live examples. The reference covers every new word and flag.

### Use it

```html
<script type="module" src="https://cdn.jsdelivr.net/npm/trebol@0.8/dist/trebol.js"></script>
```

or `npm install trebol@0.8.0`.

## 0.7.0

Released 2026-11-23.

### Changes that can break code

- **Words a `serve` block sets stay inside its answer**, as they would in a function. A handler no longer overwrites
  an app word that has the same name. To keep something between requests, store it in an object or a series the
  app owns, or use `set`.
- **Words a test file sets belong to that file**, as they would in a module. A test that sets a word does not
  change the app's word of the same name.
- **`to-json` writes `true`, `false` and `none` as the JSON values `true`, `false` and `null`.** A map literal now
  gives the JSON a server expects.

### New styles

- **`stat`** shows a number that stands for something. It has a label, a line under it, a `trend` drawn as a small
  line that ends on a dot, and a role (`success`, `danger`...) on the number and the line. With `count`, a new
  number runs up from the old one. The number is as large as the width of the stat allows.
- **`timeline`** shows what happened under the day it happened, newest first or `oldest` first. Each row has its
  time on the clock or, with `relative`, how long ago it happened, a quieter line beneath, and its role on its
  mark. The headings say Today and Yesterday in the language of the page and change by themselves after
  midnight. A time can be a `date!` or an ISO text sent by a server.

### Charts over time

- When the first column of a `chart` holds moments, each point sits at its moment, oldest first. The axis shows
  round hours, days, months or years in the language of the page.
- A line with more points than fit has no dots, is thinned to each pixel, and the pointer reads its values.
- **`right-axis`** after a column puts that series on its own scale on the right.

### Tables, lists, boards and trees

- **`role-by`** paints a row of a table, list, board or tree in the role that a field of the row names, or paints
  only one column's cell. Text in a role colour is darkened until its contrast is at least 4.5:1.

### Faces from code

- `append`, `insert`, `remove` and `clear` on a pane draw the container again, as in Red. The reference and the
  layout tutorial show how to make faces from data with `layout/only`.

### Tools

- **`trebol dev --proxy /api=http://host:port`** sends requests, event streams and WebSockets under a prefix to
  the app's own server, written in any language. The app talks to that server on one origin, as it will once
  published.
- The `trebol` command starts with a plain env shebang, so `npx trebol` works on Alpine, whose `env` has no `-S`.

### Docs

- The server page of the UI tutorial shows how a board signs in again and opens its event stream again when the
  login expires.
- The network reference and the server tutorial say that the options block of `fetch/with` and
  `open-events/with` is an object of its own, so `body: body` reads the new option.

### Use it

```html
<script type="module" src="https://cdn.jsdelivr.net/npm/trebol@0.7/dist/trebol.js"></script>
```

or `npm install trebol@0.7.0`.

## 0.6.0

Released 2026-11-22.

### Streams of server-sent events

- **`open-events` opens the stream again by itself**, on the same handle, as a browser's `EventSource` does:
  the handlers set on it go on working after the server restarts or the network drops. It waits the `retry:`
  the server sent, or one second that doubles up to 30, and goes back to one after a stream that delivered an
  event; the browser coming back online ends the wait at once. Each new request sends the last `id:` in
  `Last-Event-ID`.
- **`open-events/with`** takes the options of `fetch` that apply, `headers`, `query` and `cookies`, and two of
  its own: `reconnect: no` opens the stream once, and `last-id` goes on from an event id.
- **New `on-open`**: runs each time the stream is open, with `reconnected` true after the first, so a program
  asks again for what it may have missed.
- `on-error` runs for each attempt that fails, with `attempt` and the HTTP `status`, and the stream goes on
  trying. An answer of 204, or of 4xx such as 401 when the user is no longer signed in, stops it: `on-error`
  (for a 4xx), then `on-close` with the status.
- `on-message` gets `id`, the last id the server sent, besides `value` and `event`.

### Screen tests

- `serve [EVENTS "/api/events"]` gives the app's `open-events` a stream; `push "/api/events" data` sends an
  event on it (`push/event` names it, `push/id` gives it an id), and `end-events "/api/events"` ends it so the
  app opens it again. Each waits until the handlers the app ran are done.

### Docs

- The network reference is complete: `refresh`, `http-request`, `open-socket`, `open-events`, `on-message`,
  `on-open`, `on-close`, `on-error` and `close-stream`, with `send` and `close`, and how to open a stream
  again after the server refused it (sign in again, open a new one, keep the last id).
- New section "News from the server" in the UI tutorial's server page, and streams of events in the testing
  page. `examples/live` shows the stream coming back when `npm run dev` restarts.

### Words that changed

- **`on-close` of a stream of events no longer runs when the server ends the stream**, since the stream opens
  again. It runs on `close-stream`, when the server refuses the stream, and, with `open-events/with url
  [reconnect: no]`, when the server ends it, as before.

## 0.5.0

Released 2026-11-22.

### Machines

- **The initial state's `on-enter` runs once the code that made the machine is done.** The machine is in its
  initial state at once, but its first `on-enter` waits until the expression that made it ends, so it can already
  send to the machine by its word. Code that does not use that word sees no change.
- **A state no way leads to is a warning, not an error.** The machine is made and runs; the warning shows once in
  the console and in the dev tools Log, and `trebol check` lists it without failing.
- `trebol check` makes the fragments a file writes, in order, and a machine's `use` sees those written before it.
  `use` of a word with no value is an error at the `use`.
- The machines chapter explains that a state with no way out ends its stage, and the machine too when the outer
  state has no way out either.

### In the UI dialect

- **A face shows a series or row changed in place.** `append`, `poke`, `sort` and the other edits of a block or
  object a face shows draw it again, with no need to set the field anew. A reaction whose source is changed in
  place runs too.
- Reactions run from a queue: a round checks each once and then only the readers of what ran, so many reactions
  take time in proportion to what runs, not to their square.
- `check-async` gives only the newest check's answer, says the first problem of several checks, and ends pending
  when a check fails.
- Faces that redraw at their size share one ResizeObserver, and let go of a screen's faces as soon as the next
  screen is on the page.
- A box that scrolls with nothing focusable inside takes the keyboard focus, so the keyboard can scroll it.
- `trebol check` reads a face put in by a paren up to the next style, instead of taking the next face's words as
  its own.

### Language and tools

- `at-end block` runs a block once the current expression is done.
- `version-of series` gives a number that grows with every change of the series or of any series or map inside it.
- A value nested deeper than the JS stack is an `internal/stack-overflow` error of its task, which `attempt`
  catches, and `load` of blocks nested too deep is a load error, instead of killing the process.
- Series of hundreds of thousands of items go into every edit whole instead of overflowing the JS stack.
- A new guide page says what values cost in memory, measured in Chrome and Node.
- CI checks the language against Rebol 3 3.22.1 on Linux.
- Outside a page the local store is kept in memory, so Node 25 and later no longer warn about `localStorage`.

### Words that changed

- `=` works as in R3: a date without time is midnight, zones are one moment, tuples are padded with 0, and inside
  blocks values of different datatypes differ unless both are numbers or both are words (`["ab"] <> [<ab>]`).
- An integer beyond 2^53 equals a decimal only when it is that number exactly, so `=` agrees with `<` and `>`.
- `unique`, `union`, `intersect`, `difference` and `exclude` take two values as the same only when of one
  datatype, as in R3, and keep values in a hash index, so big series take time in proportion to their length.
- `sort/reverse` keeps ties a comparator gives 0 for, and `sort/skip` of a series whose last record is cut short
  is an error, as in R3.
- `load-json` reads numbers of any length and refuses control characters in strings; `load-xml` reads names and
  attribute values of any length.

The CDN link is now `trebol@0.5`.

`npm run check`: 630 tests pass.

## 0.4.0

Released 2026-11-21.

### Machines

- **Fragments: pieces of a machine used again.** `fragment [blanks] [body]` writes a piece of machine once, with
  blanks; `use name with [...]` puts its states and ways inside a state, the blanks filled with code, the name of a
  state or an event, or a value such as a timeout. Each `use` is a copy of its own, a fragment may `use` another one
  and pass its blanks on, and a blank missing, unknown or of the wrong type is a mistake when the machine is made.
  Unlike `invoke`, a fragment's states are the machine's own: they share its data and take its events. See
  "Pieces used again" in the machines chapter of the language tutorial.

### In the UI dialect

- Two layouts made at once, by the handlers of two events, each keep their own problems: the one that ends first
  no longer takes the other's away.
- A click on an inert face with `on-select` is no longer taken by a hidden one, whose empty box sat at the corner
  of the page.

### Language and tools

- `type?/word` gives the name of a value's datatype as a word, as in R3.
- The third tutorial, Design with the mouse, ends with a page on machines: drawn, tried and checked in the
  designer.

## 0.3.1

Released 2026-11-19.

- The page `trebol dev` serves takes its title, description and icon from the header of `app.trb`, as a built
  page does.
- The website is black and white, so the red clover is its only color.

## 0.3.0

Released 2026-11-19.

### New in the UI dialect

- **Each style says what it takes**, `takes: [...]` in its own definition: its words, values, blocks, events
  and checks. `stylize` gives a style of a program the same. `layout`, `trebol check`, the reference and the
  designer all read it, so an option a style does not take is a problem of the layout.
- **`device`** shows a screen at the size of a phone, a tablet, a desktop or a pair, made smaller to fit its
  place. `narrow` goes by the width of the screen a face is on, not the window's.
- **`grid ... resize`**: a handle between the columns, dragged or moved with the arrow keys, makes one wider,
  and the browser keeps the widths. A grid's weights take `small`, `medium` or `large` for a column of a fixed
  width: `grid [small 1 small]`.
- **`code`**, as in VID: text shown exactly as written, in a fixed-width font, scrolling sideways when a line
  is too long.
- **`radio ... segmented`** shows the options as joined buttons, the chosen one pressed.
- **Icons are data:** `ui-icons` lists the icons Trebol brings, the reference shows them, and an icon that is
  none is a problem of the layout, with the one it may mean. New: `#globe`, `#undo`, `#redo`.
- **Menus set by code:** code may give a face a menu at any time, written as a layout writes it, and a button
  opens the menu it has when clicked.
- **`event/typing?`** says whether a key was pressed in a box the user types in, so a page's own Ctrl+Z
  leaves that box's typing alone.
- `fit` reaches further: a face inside a pane of a fit grid, a `scroll` (no cap: a chat's messages above its
  box), a `widget` and a `device` take the height left.
- An `inert` face with `on-select` chooses the face clicked inside it, as a designer's canvas does.

### For tools

- **`load-spans`**: where each value of source text sits, shaped like `load/all`, so a tool can rewrite one
  part of a file and keep its comments and layout. A face keeps where it was written, label included; so do
  a tab, a step, a screen and a `---` divider.
- **`ui-sketch`**: a layout of a block that runs none of its code, with its problems.
- `ui-dialect-words` is exported, so an editor can colour the words of the dialect.
- These are what **trebol-dev 0.1.0**, the designer, is built on.

### Language and tools

- A set-path sets a part of a pair, tuple, date or time, as R3 does: `s/y: 5`, `due/day: 31`,
  `o/size/x: 400`.
- `select/same`, as `find/same` and R3.
- `keys-of`, R3's other name for `words-of`.
- `trebol dev` answers only this machine; `--host` opens it to the network.
- A built page takes its description and icon from the header of `app.trb`.
- Screen tests: they drag rows of a tree, choose its open rows, link the faces code puts in a pane, leave out
  a JavaScript module that needs a browser, and keep their own words even when the app has words of the same
  name. A test in a folder imports the files next to it.

### Fixes

- The block after a board's lanes is its action; it was read as columns, and failed.
- The page takes the background of the theme again.
- A tree keeps every row when one moves to a deeper level.
- The hidden label of joined buttons no longer makes a scrolling panel scroll the page.

### Layouts checked more closely

An app that loaded with 0.2.0 may now show problems in `trebol check` and the dev panel:

- An option a style does not take is a problem.
- An icon that is none is a problem.
- The words before the first face of a view or a screen are read as those after any face: a wrong value, or
  an `on-` event that view or screen does not fire, is a problem. `stylize [view: view [...]]` extends view as
  any style.

### Also

trebol-lang.com: the website, written in Trebol, with a gallery, two small games and the documentation under
`/docs/`. The documentation has a third tutorial, *Design with the mouse*. Trebol has its logo, a red
four-leaf clover.

## 0.2.0

Released 2026-11-17.

### New in the UI dialect

- **Motion with nothing asked of the app.** Screens slide in and out, rows that come fade in, rows that go
  fade away, sorted rows glide to their places, hidden faces fold away. `morph` makes a face named in two
  screens grow into the other, and a row chosen grow into the title of its screen. Less motion when the
  reader asks for it.
- **Skeletons** while a screen waits for its data, and **`cached` / `refresh`** to show the last answer to a
  GET at once and ask again behind.
- **The palette:** Ctrl+K (Cmd+K on a Mac) finds screens, buttons, links and menu items in every app;
  `on-find` adds your own results.
- **`steps`:** a form filled one step at a time, with Back and Next, `when` to skip steps, the browser's Back
  button, and steps led by a machine.
- **`toast/undo` and `toast/then`:** do the thing at once and offer to take it back.
- **`board`:** a kanban of lanes and cards from the rows of a table; cards are dragged, or moved from their
  menu. With a machine in the field, a card goes only where its machine can go.
- **`slider`**, **`date-range`** and **`time`**: new fields, in every look, typed or picked, in the active
  language.
- **Numbers that count:** `text count` runs from the old number, percent or amount to the new one.
- **`rule 'name message [block]`** makes a rule a field takes by its name, as it takes `email`. `iban` is
  built in. Packages add more (see below).
- **`tile ... mark #icon "Label"`** puts a second, small icon on a tile.
- **Swipe on a phone:** swiping a row of a table or list with a menu shows its first actions behind it.
  `danger` before a menu item shows it red.
- A required `choice` has no empty line to pick.
- `react`, `is` and `calc` follow any object down a path, not only faces.
- `layout` names the event you meant: `on-chnage is not an event; did you mean on-change?`

### Machines (new)

`machine [...]` is a statechart written as a block: states inside states, data, events with fields, guards,
`choose`, history, final states, `on error`; `timeout`, `ttl`, `defer`, `select`; `parallel` states; `run`
and `invoke` tasks and child machines, also one per row of the data. `snapshot` and `machine/from` save and
resume one. `shared name` makes one machine for every tab of the site. `graph-of` gives the states and ways
as plain data, the dev tools show them in a *Machines* tab, and mistakes are named when the machine is made.
See *Machines* in the language tutorial.

### Language and tools

- `import 'name` imports a package from `node_modules`, as Node finds them; `trebol build` takes it inside
  the page. The first ones are on their way: `trebol-es` (NIF, DNI, NIE, CIF, postal codes), `trebol-uk` and
  `trebol-us`.
- `union`, `intersect`, `difference` and `exclude` take bitsets, as in R3; `find` looks in a bitset.
- `body-of` takes an object, as in R3.
- `trebol build --csp` for a strict Content-Security-Policy; styles no longer need `style-src 'unsafe-inline'`.
- `trebol --version`.
- `trebol test` answers a reply of 204, 205 or 304 with no body.

### Fixes

- A link face, and the links of a lookup, open only web, mail and phone addresses: a `javascript:` or `data:`
  address from the data no longer runs.
- Trebol's own modules no longer see the words of the program: a word such as `form` set by an app broke
  layouts.

### Words that changed meaning

These are now words of the dialect, so a field of a form or a column with one of these names needs another
name: `key`, `mark`, `morph`, `by`, `card`, `step`. `time` is now a style (a field may still be named `time`
after a style). An `on-` word that is no event is a problem of the layout.

## 0.1.1 and 0.1.2

The first versions on npm, before release notes were written.
