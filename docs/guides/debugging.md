# Debugging in Visual Studio Code

Some bugs are quicker to find by watching the program run than by adding `print` lines. Trebol ships a
debugger for Visual Studio Code: it stops at breakpoints and at errors, steps through the code, and shows the
call stack and the values of words. It works on scripts and on the code of an app, with no window needed.

## A repair with the wrong total

At Cog & Chain, a repair order adds the parts to the labour and then takes off a discount. Save this as
`quote.trb`:

```trebol
parts: [$12.50 $8.00 $30.00]

total-of: func [items [block!] /local sum] [
    sum: $0
    foreach item items [sum: sum + item]
    sum
]

quote: func [items [block!] labour [money!] discount [money!]] [
    total: total-of items
    total: total + labour
    total - discount
]

print quote parts $25.00 $5.00
```

The quote should be $70.50. To see how it gets there, you stop the program in the middle of it.

## Set it up

Install the `trebol` package in your project (`npm install trebol`) and copy its `editors/vscode` folder into
VS Code's extensions folder, as the extension's README says. Then press **F5** on a `.trb` file, or add a
launch configuration to `.vscode/launch.json`:

```json
{
  "version": "0.2.0",
  "configurations": [
    { "type": "trebol", "request": "launch", "name": "Debug this file", "program": "${file}" }
  ]
}
```

`stopOnEntry: true` pauses before the first line, and `cwd` sets the folder the program runs in.

## Stop and look

Click in the margin next to `total: total + labour` to put a breakpoint there, and press F5. The program
stops on that line before running it:

- **Call stack** lists the functions that are running, the innermost first: `quote`, then `(script)`.
  Click one to see its line and its words.
- **Variables** has two groups: *Locals*, the words of the selected function (`items`, `labour`, `discount`,
  `total`), and *Globals*, the words your program defined (`parts`, `total-of`, `quote`). Blocks, objects and
  maps open to show what is inside.
- The **debug console** evaluates any Trebol expression in the selected function, so you can try
  `total + labour` before the line runs, or `length? items`.

The toolbar steps the program:

| Button | What it does |
| --- | --- |
| Continue | runs to the next breakpoint, or to the end |
| Step over | runs the line, and every call on it, and stops at the next one |
| Step into | stops on the first line of the function being called |
| Step out | runs until the current function returns |
| Pause | stops at the next line, wherever the program is |

A step is one statement of a block, so a line with two statements takes two steps.

## Errors

With **Uncaught errors** ticked in the *Breakpoints* panel (it is by default), an error nobody catches stops
the program where it happens, with the stack intact, instead of ending it with a message. An error inside `try` is not
stopped on: someone is dealing with it.

## What it does not stop in

The debugger shows your code, not Trebol's. Functions written in Trebol that the language itself ships
(the mezzanines) run without stopping, and are left out of the call stack, so stepping
into `print` does not drag you into its implementation.

Output from `print` goes to the debug console. Timers and `fetch` keep working while the program runs; while
it is stopped, the whole program is paused, every task together, and continues from the same point.

## In the browser

An app run with `trebol dev` has the same debugger in its dev tools, with no editor: open them with Ctrl+`
and choose *Debugger* ([looking inside the app](../ui/12-when-it-goes-wrong.md)). It uses the same probe, so
it stops at the same places and shows the same calls and words. It costs the page one check per statement, so
it is there only under `trebol dev`, never in a built page.

## Why this way — and the alternatives

- **A probe in the evaluator.** Trebol's evaluator is a loop over a stack of frames, not a chain of JavaScript
  calls ([the evaluator](evaluator.md)), so it can stop between any two statements and be resumed later. The
  probe is a small record on the task, checked once per statement; with no debugger attached it is one
  `null` check.
- **The Debug Adapter Protocol.** The debugger talks the protocol VS Code, and many other editors, already
  speak: `trebol debug` reads requests on its standard input and answers on its standard output. The
  extension only starts it. Another editor that speaks the protocol needs no change in Trebol.
- **`print` and `probe`.** They still work, and are quicker when you know where to look. The debugger is for
  when you do not.
