# Trebol for Visual Studio Code

Colors, a language server and a debugger for [Trebol](https://github.com/acasadom/trebol) `.trb` files: comments, strings and escapes, every
literal datatype (numbers, money, dates, times, pairs, tuples, files, urls, emails, tags, binaries), set-words,
get-words, lit-words, refinements, datatypes, and the words of control flow. `;` comments a line out, and
brackets close and indent themselves.

To install it, download `trebol-<version>.vsix` from the [releases](https://github.com/acasadom/trebol/releases) and run `code --install-extension` on it, or use *Install from VSIX…* in VS Code's extensions view. Or copy this folder into VS Code's extensions folder and restart VS Code:

```sh
cp -R node_modules/trebol/editors/vscode ~/.vscode/extensions/trebol
```

The grammar is written by `tools/grammar.ts` (`npm run grammar`) from the rules of Trebol's lexer;
`test/grammar.test.ts` checks it colors every `.trb` file of the repository the way `load` reads it.

## Language server

Errors as you type, warnings for words nothing defines, an outline of the words a file defines, go to
definition (also into the files it imports), find all references and rename (across every `.trb` file of the
folder), hover with a function's spec and description, and completion. The extension runs `trebol lsp`
from the `trebol` package of the workspace; see the guide *Editing in Visual Studio Code* in the docs.

## Debugger

Press F5 on a `.trb` file, or add a launch configuration:

```json
{ "type": "trebol", "request": "launch", "name": "Debug this file", "program": "${file}" }
```

It stops at breakpoints and uncaught errors, steps into, over and out of functions, shows the call stack,
local and global variables, and evaluates expressions in the stopped frame. `stopOnEntry` pauses before
the first statement; `cwd` sets the folder the program runs in.

The extension runs `trebol debug` from the `trebol` package of the workspace (`npm install trebol`). To use
another one, set `trebol.debug.runtime` to the path of its `dist/cli.js`. In a folder you have not trusted
(Restricted Mode) the `trebol` of the workspace is not run, since it is code from the folder: the language server
waits until you trust it, unless `trebol.debug.runtime` is set in your user settings.
