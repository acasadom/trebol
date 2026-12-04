# Trebol for Visual Studio Code

Colors and a debugger for [Trebol](https://github.com/acasadom/trebol) `.trb` files: comments, strings and escapes, every
literal datatype (numbers, money, dates, times, pairs, tuples, files, urls, emails, tags, binaries), set-words,
get-words, lit-words, refinements, datatypes, and the words of control flow. `;` comments a line out, and
brackets close and indent themselves.

To install it, copy this folder into VS Code's extensions folder and restart VS Code:

```sh
cp -R node_modules/trebol/editors/vscode ~/.vscode/extensions/trebol
```

The grammar is written by `tools/grammar.ts` (`npm run grammar`) from the rules of Trebol's lexer;
`test/grammar.test.ts` checks it colors every `.trb` file of the repository the way `load` reads it.

## Debugger

Press F5 on a `.trb` file, or add a launch configuration:

```json
{ "type": "trebol", "request": "launch", "name": "Debug this file", "program": "${file}" }
```

It stops at breakpoints and uncaught errors, steps into, over and out of functions, shows the call stack,
local and global variables, and evaluates expressions in the stopped frame. `stopOnEntry` pauses before
the first statement; `cwd` sets the folder the program runs in.

The extension runs `trebol debug` from the `trebol` package of the workspace (`npm install trebol`). To use
another one, set `trebol.debug.runtime` to the path of its `dist/cli.js`.
