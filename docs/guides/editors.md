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

The server is the `trebol` in the project's `node_modules`, so opening a folder runs code from it. In a folder you
have not trusted (VS Code's *Restricted Mode*) the extension does not run that one: it runs only the `trebol` the
extension came with, or the one `trebol.debug.runtime` names in your user settings, and otherwise waits until you
trust the folder.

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
- **Words nothing defines.** Write `print totl-of [$1]` and `totl-of` gets a warning: neither the library
  nor the file nor the files it imports define it. Only words the program runs are checked (the top level of a
  file, the body of a function, the blocks of `if`, `either`, `foreach`, `while`...), not the words inside data
  or inside a layout, where a word can mean anything. A file without the `Trebol [...]` header is data and
  is not checked. A file that runs another with `do %other.trb` shares words with it, both ways; a screen test sees
  the words of the app it tests, and the words of the tests (`click`, `serve`...).
- **Outline.** The words the file defines (`total-of`, `tax`) are listed in the outline and in
  *Go to Symbol* (Ctrl+Shift+O).
- **Go to definition.** On `total-of` in the last line, F12 jumps to the line that defines it. On `sum`
  inside the function it jumps to where the function declares `sum`. A word the file does not define
  is looked up in the files it names with `import %file.trb`, next to it on disk, among the words that file
  exports (`exports:` in its header, or `export` before a word), as `import` itself brings only those. Names
  are read as the interpreter reads them: `Total` and `total` are one word. After `m: import %lib.trb`, the
  `rate` of `m/rate` is a use of the `rate` of `lib.trb`, and `m` is a use of `m`. A get-word in a path
  (`items/:key`) is a use of `key`, so renaming `key` edits it too.
- **Find all references.** Shift+F12 on a word lists every place that means it: where it is defined and
  every use, in this file, in the files that import it and in every `.trb` file of the folder you opened.
  Two words of the same name that mean different things (a parameter `sum` of one function and another's)
  are told apart.
- **Rename.** F2 on a word defined in your project renames it everywhere the references above find it,
  in all the files at once. The words of the language (`print`, `foreach`) cannot be renamed, and the new
  name has to be a word. A name the project already uses is refused, with the file that uses it, because the
  two words would become one; a parameter of another function with that name is no problem.
- **Hover.** Over `total-of` you see its spec and the first string in it, `Adds the prices.`. Over a
  word of the language, such as `print` or `foreach`, you see its spec and its description.
- **Completion.** Typing offers the words of the language and the words the file defines.

## What it does not do

The server reads the text; it does not run it. A word that a program builds while it runs (with `set`, or
inside `compose`) is not known to it, and a word is looked up by name, not by its binding, so two
functions that each have a local `sum` are told apart by the function around them but not beyond that.
A rename or a reference search reads every `.trb` file under the folder you opened (not `node_modules`, `dist`
or folders that start with a dot), so a word one of them builds with `set` is not found. Whether the layouts of an app are right is [`trebol check`](../ui/12-when-it-goes-wrong.md)'s job, not the editor's.

## Other editors

Any editor that can start a language server for `.trb` files works with `trebol lsp` (or
`node node_modules/trebol/dist/cli.js lsp`). It needs text synchronisation, and it answers
`textDocument/documentSymbol`, `definition`, `references`, `prepareRename`, `rename`, `hover` and `completion`, and it
publishes diagnostics. Give it the folder of the project (`rootUri` or `workspaceFolders`) so references and rename
see every file.
