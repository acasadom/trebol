<img src="https://raw.githubusercontent.com/acasadom/trebol/main/docs/_static/trebol.svg" alt="" width="96" height="96">

# Trebol

*Rebol's language, in the browser, for beautiful interfaces with no HTML or CSS.*

Trebol is [Rebol](http://www.rebol.com), the language Carl Sassenrath designed, implemented again in
TypeScript so that it runs in a web browser. On top of it is a user interface dialect in the spirit of
Rebol's VID: you describe what a screen is for, and Trebol draws it, accessible, in light and dark, on a
phone or a desktop.

```rebol
view [
    title "New repair"
    form [
        field customer "Customer" required
        money price "Price" EUR min 0
        submit "Save" [save values]
    ]
]
```

![The New repair form of the example above, filled in](docs/screenshots/readme-example.png)

Code is data: a screen is a block, so it can be built, stored, checked and changed with the language itself,
like any other value.

## What is in it

- **The language**: Rebol 3's values and evaluation, with exact 64-bit integers, exact money, dates, `parse`,
  objects, maps, errors as values and JSON built in. Where Rebol 3 and Red differ, Trebol usually takes Red's
  way.
- **Tasks that never block**: `fetch`, `wait` and the rest pause only the task that asked, anywhere, even in
  the middle of a `parse`. HTTP, WebSocket and server-sent events are built in.
- **The UI dialect**: forms with validation, tables, lists, dialogs, toasts, tabs, menus, trees, screens with
  their own links, languages, drawings with Red's draw dialect, charts, images behind the screen, photos,
  video and sound, in nine looks and five skins, all from a theme of a few parameters. No CSS.
- **A console** like Rebol's, and a development server that reloads on save.

## Getting started

A page needs two lines, one that brings Trebol and one that runs the app:

```html
<script type="module" src="https://cdn.jsdelivr.net/npm/trebol@0.12.0/dist/trebol.js" integrity="sha384-OxaKaliRwrOdoQHKyVqdikE7G10e9Jzu0TsQriaNngh6cyF8Y+umIzUl4fkrsi8E" crossorigin="anonymous"></script>
<script type="text/trebol" src="app.trb"></script>
```

Any server of plain files will do. To write apps with the console and a development server that reloads the
page on save, install it with Node.js 22.18 or later:

```sh
npm install trebol
npx trebol                # the console: >> 1 + 2 * 3  == 9
npx trebol dev my-app     # serves the folder my-app, with its app.trb, at http://localhost:5173/
npx trebol check my-app/app.trb   # the mistakes in its views, without running it
npx trebol test my-app            # its screen tests (app.test.trb), without a browser
npx trebol build my-app           # my-app/build/index.html: the app in one page, for any web server
npx trebol build my-app --csp     # the same, with Trebol and its fonts as files, for a strict Content-Security-Policy
npx trebol --version              # the version installed
```

`node_modules/trebol/editors/vscode` is an extension that colors `.trb` files in Visual Studio Code: copy it
into `~/.vscode/extensions/trebol` and restart VS Code.

A JavaScript program can run Trebol too, through `trebol/host` and `trebol/core`; see
[using Trebol from JavaScript](https://trebol-lang.com/docs/guides/architecture.html#using-trebol-from-javascript).

## Working on Trebol

There is no build step while working on Trebol: Node runs the TypeScript directly.

```sh
npm install
npm run check        # type check and every test
npm run test:browser # built apps in headless Chromium (npx playwright install chromium first)
npm run trb          # the console
npm run dev          # the examples, at http://localhost:5173/examples/signup/
npm run build        # dist/trebol.js and dist/cli.js, what the npm package runs
npm run grammar      # the editor grammar, editors/vscode/syntaxes/trebol.tmLanguage.json
npm run readme-shot  # the picture under the first example of this README, taken from that example
```

A release is a tag: `npm version minor` (or `patch`) and `git push --follow-tags`. The bump writes the version's notes
at the top of `docs/releases.md`; the `release` workflow checks they are there, checks the tagged commit and stages it
on npm, where a maintainer approves it with `npm stage approve`. `npm run release-notes` prints them as the body of the
version's release on GitHub.

## Documentation

The website, <https://trebol-lang.com/>, is itself an app in Trebol (`site/`): a gallery of components, each
beside its code, and two small games. The documentation is at <https://trebol-lang.com/docs/>. It has three tutorials,
one for the language, one for the screens and one for the designer (`trebol-designer`), where every example is run by the test suite and every UI
example is the real app running under its code; a reference of every function; a guide for people who know
Rebol; guides to how Trebol is built; and the [notes of every release](https://trebol-lang.com/docs/releases.html).

`npm run docs:serve` builds it from `docs/` and serves it at http://localhost:8000/.
It builds with the exact versions of Sphinx and its packages in `docs/requirements.txt`; after a change to
`docs/requirements.in`, `npm run docs:lock` writes that file again.

## Layout

| Folder | What is there |
| --- | --- |
| `src/core` | the language: values, `load` and `mold`, binding, the evaluator, natives, `parse` |
| `src/host` | the world: tasks, network, files, the console, the DOM and the theme |
| `src/ui` | the UI dialect, written in Trebol |
| `test` | tests in TypeScript, and the language suites in Trebol (`test/trebol`) |
| `examples` | sample apps: `signup`, `clients`, `gallery`, `live`, `designer` |
| `site` | the website, trebol-lang.com: the front page, the gallery and the games, in Trebol |
| `docs` | the documentation, served under the website's `docs/` |
| `tools` | the `trebol` command, the console, the documentation builders |
| `editors` | the Visual Studio Code extension and its TextMate grammar |

## Thanks

Trebol stands on the work of Carl Sassenrath and REBOL Technologies, Nenad Rakočević and the Red team,
Oldes and the contributors to his Rebol 3, Brian Dickens and the Ren-C project, and Rasmus Andersson's
Inter typeface. The first page of the documentation says what each of them gave.

## License

Apache License 2.0. See [LICENSE](LICENSE). The Inter font in `src/host/fonts` is under the SIL Open Font
License 1.1 ([its text](src/host/fonts/OFL.txt)).
