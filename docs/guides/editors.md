# Editing in Visual Studio Code

A Trebol file is short, but not so short that you remember every word in it. At Cog & Chain, the file
that prices a repair has grown to a dozen functions, and the next one needs to call `total-of` without
opening the file where it lives. The Trebol extension for Visual Studio Code answers that, and it
tells you about a missing bracket before you run anything.

It does this with a *language server*: `trebol lsp` reads the text of the files you have open, on its
standard input, and answers on its standard output, in the Language Server Protocol that VS Code and
most other editors speak. The extension only starts it, as it starts the [debugger](debugging.md); an
editor that speaks the protocol needs nothing else from Trebol. Setting it up is the same as for the
debugger: install `trebol` in the project (`npm install trebol`) and copy `editors/vscode` into
VS Code's extensions folder, as the extension's README says.

## What you get

Take this file, `prices.trb`:

```trebol
total-of: func ["Adds the prices." items [block!] /local sum] [
    sum: $0
    foreach item items [sum: sum + item]
    sum
]

tax: 21
print total-of [$12.50 $8.00]
```

- **Errors as you type.** Delete the last `]` of the file and the editor underlines the place the text
  stops making sense, with the message `load` would give: `missing ]`. Nothing is run.
- **Outline.** The words the file defines (`total-of`, `tax`) are listed in the outline and in
  *Go to Symbol* (Ctrl+Shift+O).
- **Go to definition.** On `total-of` in the last line, F12 jumps to the line that defines it. On `sum`
  inside the function it jumps to where the function declares `sum`. A word the file does not define
  is looked up in the files it names with `import %file.trb`, next to it on disk.
- **Hover.** Over `total-of` you see its spec and the first string in it, `Adds the prices.`. Over a
  word of the language, such as `print` or `foreach`, you see its spec and its description.
- **Completion.** Typing offers the words of the language and the words the file defines.

## What it does not do

The server reads the text; it does not run it. A word that a program builds while it runs (with `set`, or
inside `compose`) is not known to it, and a word is looked up by name, not by its binding, so two
functions that each have a local `sum` are told apart by the function around them but not beyond that.
Whether the layouts of an app are right is [`trebol check`](../ui/12-when-it-goes-wrong.md)'s job, not the editor's.

## Other editors

Any editor that can start a language server for `.trb` files works with `trebol lsp` (or
`node node_modules/trebol/dist/cli.js lsp`). It needs text synchronisation, and it answers
`textDocument/documentSymbol`, `definition`, `hover` and `completion`.
