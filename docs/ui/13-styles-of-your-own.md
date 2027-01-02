# 13. Styles of your own

Every style Trebol has is defined the way a program defines one: it is made from another style, starts with
some fields, and says what may be written after it. `stylize` gives you the same means, so a style of your
own takes words, values and blocks of its own, and `trebol check`, the reference and a designer know them as
they know Trebol's. Nothing in Trebol itself changes.

## A style from another

The simplest style of your own is one that starts with other fields. `stylize` takes a name, the style it is
made from, and a block of fields:

```trebol-ui
stylize [
    big: button [size: 'large]
    note: text [role: 'muted]
]
view [
    note "Saved two minutes ago"
    big "Book in"
]
```

`big` is a button in every other way: it takes a text, an icon, `primary`, a block to run. It takes what
`button` takes, because it is made from it.

## Words of its own

A style says what may follow it in `takes:`, a block of entries among its fields. Each entry names the field it
fills, then how it is written. Here a badge takes `tone` and one of two words:

```trebol-ui
stylize [
    badge: text [
        role: 'accent
        takes: [
            role: 'tone one-of [calm alert] :tone-role "how loud it is"
        ]
    ]
]
tone-role: func [w] [select [calm muted alert danger] w]
view [
    badge "3 new"
    badge "Overdue" tone alert
]
```

`role: 'tone one-of [calm alert] :tone-role` reads: the word `tone`, then one of `calm` or `alert`, turned by
the function `tone-role`, fills the field `role`. The string at the end says what the entry is, for the
reference and a designer. A function can say no: when it gives none, the entry did not take the value, and the
next one may.

What the style does not take is a problem of the layout, the same as for Trebol's styles. With these lines in
the view, `trebol check` says:

```text
    badge "Overdue" tone loud
    badge "Soon" tine calm
```

```text
app.trb:13:21  tone takes one of calm or alert
app.trb:14:18  tine is not a word of badge; did you mean tone?
```

## Every way an entry is written

| Entry | Written in a layout |
| --- | --- |
| `stars: 'stars [integer!]` | the word, then a value of one of the types: `stars 5` |
| `half: 'half` | the word alone, a flag: the field becomes true |
| `tint: [tuple!]` | a value of the type, with no word: `255.200.0` |
| `kind: one-of [bar line]` | one of the words: `bar` |
| `items: block :items-of` | a block, in its turn among the blocks after the face |
| `min: rule 'min [number!]` | adds the rule `[min 5]` to the face's rules |
| `name: first name` | right after the style, a word that names the field |
| `props/zoom: 'zoom [integer!]` | fills a field of an object the face holds |

An entry may take several values (`length: rule 'length [integer!] [integer!]`, `length 2 40`); its function
then gets them as a block. Types are datatypes, `text` for a string, a text per language or a quoted word of the
dictionary, or `one-of` and a list. `first` before an entry means it is read only right after the style.

Three entries are not fields. `on: [on-rate]` says which events the style fires, so a layout may handle them and
check finds a mistyped one; `done: :fill-it` names a function run once a face of the style is read, to check
it or fill it in; `written: false` says another face makes it and a layout does not write it.

A function of an entry, or of `done`, takes the value (or the face, for `done`), and may also take the face and
the place it was written, to say what is wrong with `ui-problem`.

## A field of its own

A field the style adds is one of its fields, given a start in its block. A star rating made from `number`, with
how many stars it shows:

```trebol-ui
stylize [
    stars: number [
        most: 5
        takes: [
            most: 'of [integer!] "how many stars it shows"
            done: :stars-ready
        ]
    ]
]
stars-ready: func [f] [add-rule f reduce ['min 0]  add-rule f reduce ['max f/most]]
view [
    form [
        stars rating "How was it?" of 10 required
        submit "Send" [print values]
    ]
]
```

It takes what `number` takes too: a name right after the style, `required`, a check. A style made from `stars`
would take all of that, and more.

## A style made of others

A style made from a container (`column`, `row`, `panel`) may say in `layout:` the faces each face of it holds.
Inside that block, `it` is the face written in the layout, so `is [it/value]` follows its field as any reaction
follows a face's (`face` is still the face that reads it):

```trebol-ui
stylize [
    tally: column [
        takes: [value: [integer!] "how many"]
        layout: [
            text muted is [it/text]
            heading is [it/value]
            text muted is [it/hint]
        ]
    ]
]
view [
    row [
        tally "Bikes in" 12 "3 since this morning" success
        tally "Waiting for parts" 4 "the oldest since Monday"
    ]
]
```

Each `tally` gets faces of its own, and the labels written in `layout:` belong to that face only: the layout
around it does not see them. A role or size given to it (`success`, `large`) reaches the faces of its layout that
say none of their own, here the number, and follows it when it changes; the face itself keeps no colour of it,
so a panel made this way never gets a coloured border. `trebol check` reads the faces of `layout:` as it reads any others, so a mistake in
them is a problem of every layout that uses the style.

Faces of such a style share a row equally, and go on to the next line before they get narrower than a few
words. Made from a `panel`, each is a card of its own, but inside another panel it is part of that card, as a
card is never drawn in a card:

```trebol-ui
stylize [
    count-card: panel [
        takes: [value: [integer!] "how many"]
        layout: [text muted is [it/text]  heading is [it/value]]
    ]
]
view [
    row [count-card "Bikes in" 12  count-card "Ready to collect" 5]
    panel "Today" [
        row [count-card "Booked in" 3  count-card "Waiting for parts" 4]
    ]
]
```

A plain `panel` keeps its card wherever it is, and its own width in a row. To a screen reader each face of a
style made of others is one group, named by its text: "Bikes in", then what its layout holds.

Where `layout:` says `slot`, go the faces written in a block after the style, read where they are written, so
they see that layout's labels and keep their own role and size:

```trebol-ui
stylize [
    section: panel [layout: [heading is [it/text]  slot]]
]
view [
    bike: field "Bike"
    section "Booking" [
        text is [join "For " any [bike/value "..."]]
        button "Book in"
    ]
]
```

A face of such a style shows only what its layout says: `section` is a panel, but its text is not drawn as the
panel's title, only where the layout puts it. Its `style` is its own name, `section`, and its `composed` the
container it is drawn as, `panel`. A style whose layout has no `slot` takes no block: giving it one is a problem of the layout. A style made from
one with a `layout:` holds the same faces, unless it says a `layout:` of its own.

## A field made of others

A style made from `input` with a `layout:` is one field made of the faces of its layout. Its parts belong to it,
not to the form: the form sees only its name, and its value is a map of the values of its named parts, or `none`
while every part is empty:

```trebol-ui
stylize [
    address: input [layout: [field street "Street"  row [field zip "Postcode"  field town "Town"]]]
]
view [
    form [
        field customer "Customer"
        address home "Home"
        submit "Save" [saved/text: mold values]
    ]
    saved: text muted
]
```

```trebol-test
"the form sees the address as one field, a map of its parts"
[
    type "Customer" "Ana Ruiz"  type "Town" "Lugo"  click "Save"
    see {#(customer: "Ana Ruiz" home: #(street: none zip: none town: "Lugo"))}
]
```

Giving it a value fills its parts, and so do `set-values` of its form and `is`; `none` clears them. A map or an
object is taken, the parts missing from it are left empty. Its parts are a scope of their own, as the fields of a
row of `rows` are: `values` in a handler of a part is the parts' values, and `match` names another part. A part
may be a field made of others too, whose value is then a map in the map. A style made from it holds the same
parts, unless it says a `layout:` of its own. Its layout holds only its own faces: it takes no `slot`.

It is an input as any other: written in a form, its text is the label of the group its parts make, which a screen
reader names by it, and a second text is a hint shown under the group. `readonly` and `disabled` reach every part
that is not so of its own, and follow it when it changes; its `on-change` runs when any part changes, with `value`
its whole value:

```trebol-ui
stylize [
    period: input [layout: [row [date from "From"  date to "To"]]]
]
view [
    form [
        period valid "Valid" "Leave the end empty while it goes on" on-change [said/text: mold value]
        check locked "Locked" on-change [valid/readonly: value]
    ]
    said: text muted
]
```

```trebol-test
"the hint is under the group, and a part changed is the period changed"
[
    see "Leave the end empty while it goes on"
    type "From" "2026-01-01"
    see "#(from: 1-Jan-2026 to: none)"
]
```

Its parts keep their rules, and so does it. A part's rules count only once the field it is part of has a value
or must have one: a period that is not `required` may be left empty, though its start is `required`, while a
period begun must have its start. Its own rules, `check` among them, see its whole value and say their message
under the group; `field-error` with its name puts there what a server refused, as on any field:

```trebol-ui
stylize [
    period: input [layout: [row [date from "From" required  date to "To"]]]
]
view [
    form [
        period valid "Valid" check [any [none? value/to  value/to >= value/from  "The end comes before the start"]]
        submit "Save" [saved/text: mold values]
    ]
    saved: text muted
]
```

```trebol-test
"an empty period is no period; one begun needs its start and an end after it"
[
    click "Save"  see "#(valid: none)"
    type "From" "2026-03-01"  type "To" "2026-02-01"  see "The end comes before the start"
    type "From" ""  see "This field is required"
    type "From" "2026-03-01"  type "To" "2026-04-01"  click "Save"
    see "#(valid: #(from: 1-Mar-2026 to: 1-Apr-2026))"
]
```

## Faces from what it holds

The faces of a `layout:` may also come from a field of the face. A container in it whose reaction lays out a
block made from that field (`layout/only`, as in [Faces made by code](03-layout.md)) holds new faces each time
the field changes:

```trebol-ui
stylize [
    progress-log: column [
        steps: none
        takes: [steps: block "what has been done, in order"]
        layout: [
            text muted small bold is [it/text]
            column rail react [
                face/pane: layout/only collect [
                    foreach s any [it/steps []] [keep compose [text (s)]]
                ]
            ]
        ]
    ]
]
view [
    log: progress-log "Brompton, flat tyre" ["Booked in" "Inner tube changed"]
    button "Ready" [log/steps: append copy log/steps "Ready to collect"]
]
```

Trebol's own `stat` and `timeline` are made this way, with no code of their own in the browser: `stat` is a
panel of texts and a canvas, and `timeline` a column whose days are laid out from its rows, each a `column named`
with a `heading small` and a `column rail` of what happened. A face of the layout with a `rate` and an
`on-time` says its faces again as time goes by: the timeline does it every half minute, so Today becomes
Yesterday after midnight. Their source, in `src/ui/dialect/stats.trb` and `timelines.trb`, is a good place to
start a style of your own.

## Styles to make others from

Four styles are only made from, never written: `face`, where every style starts; `container`, a face that holds
others (`pad`, `gap`, its children); `input`, a face with a value in a form (a name, rules, `readonly`); and
`rows-face`, a face that shows rows (`columns`, `key`). A style of your own may start from any of them; as none
of them is shown, it says how it is shown with `style:` (one of the styles the host draws) or, for an element
of the page's own JavaScript, by being made from `widget`:

```text
stylize [
    geo-map: widget [
        tag: "geo-map"
        takes: [props/zoom: 'zoom [integer!] "how near it shows"]
    ]
]
view [geo-map place "Where" zoom 12]
```

A widget has more than a value to share when the element keeps state the program needs: what is chosen, where
things are, what is marked. `facets:` names those fields of the style. Each is set on the element as the property
of the same name, as `value` is, whenever the program changes it; and when the element sends `change`, Trebol reads
them back with the value, as the element had them when it sent it, even when the program handles that change
later, so the program finds in the face what the person did. A handler that sets the value or a facet while later
changes wait for their turn sets it on the element too, and the later change, heard after it, wins: once every
change is handled, the face and the element hold the same. A value or facet the program only caught up on is never
set back on the element over a newer one the element has still to tell. A facet read back runs no
handler: only a new value runs `on-change`. A facet the element fails to read keeps what it had, told on the
console.

`actions:` names what the program may ask the element to do: its methods of those names. `act` calls one and gives
what it answers, as JSON carries it; when the method answers a promise, `act` waits for it without stopping the
page. `act/with` passes values, a block of them. Only the methods the style names can be called:

```text
stylize [
    geo-map: widget [
        tag: "geo-map"
        center: none  zoom: 3
        facets: [center zoom selected]
        actions: [fit picture]
    ]
]
view [
    m: geo-map place "Where"
    button "Show all" [act m 'fit]
    button "Save" [save %map.json reduce [m/center m/zoom]]
]
```

`act` gives `none` when the face's element is not on the page, or not yet defined, and in screen tests, where the
element's JavaScript is left out. A hidden widget's element is still on the page and keeps what it holds, so `act`
reaches it. A method that answers nothing gives `none`.

Everything else that goes wrong is an error that names the method: one the style does not name (also in screen
tests, so a test finds a misspelt name), one the element does not have, and one every element has, such as
`insertAdjacentHTML`, `remove` or `focus`, even when the style names it, as `act` reaches only what the element's
own class defines, by the spelling `actions:` gives it. So is a method that throws or a promise that rejects, a
script error with the element's message, and an answer JSON cannot write, such as an object that holds itself, rather than a `none` that would hide it.

The `props` and facets of a widget are set on its element as properties, and they may come from data the app
does not trust. The ones that take HTML or change what the element is (`innerHTML`, `outerHTML`, `srcdoc`,
`insertAdjacentHTML`, `__proto__`, `constructor`) are left out; an element that needs HTML makes its own property
and cleans what it receives. So is any prop whose text is an address that runs script (`javascript:`, `vbscript:`,
or a `data:` address of any kind but a picture, sound, video, font, plain text, CSV, JSON, PDF or raw bytes),
whatever the prop is called and also when it is given as a list, so a widget made from an `<a>` or an `<iframe>`
cannot be given one; other addresses are set. A widget cannot be a `<script>`, `<style>`, `<base>`, `<meta>`,
`<link>`, `<object>`, `<embed>` or `<template>`: a `<div>` is made in its place. Each prop or tag left out is
told on the console, by name, and a facet left out keeps on being read back when the element sends `change`. A
property the element will not take, such as a read-only one, is passed over and
the others are still set.

## The view is a style too

`view` is a style made from `container`, and the words before its first face are read by what it takes. A
program or a package gives it words of its own as to any style, by making `view` from itself:

```text
stylize [view: view [caption: none  takes: [caption: 'caption text "what the window is called"]]]
view [caption "Bookings" text "Today"]
```

A screen's block is read the same way by the style `screen`.

## The last way out: with

When no word of a style sets a field, `with` runs a block bound to the face once the rest of it is read:

```trebol-ui
view [text "Closed" with [role: 'danger]]
```

Use it for the odd case. `trebol check` does not run it and a designer can only show it as code, so a field you
set this way often is better given a word in the style's `takes:`.

## Sharing styles

A style of your own lives in any file: import the file, or the package, and its styles are in the dialect, as
the rules of [a package](../language/13-modules.md) are. `trebol check` runs the imports at the top of a file
first, so it knows them. The [reference of the styles](../reference/styles.md) lists what each of Trebol's takes,
written from the same `takes:` blocks.
