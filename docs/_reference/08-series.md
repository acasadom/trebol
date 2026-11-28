# Series

A series is a sequence of values with a position: blocks, strings, binaries, paths and the like. These
functions move a series' position, read and change what it holds, search it and sort it. A position is part of the
value: `next` gives the same series one place further, and changing it changes it for every value that refers to
it. See [series](../language/08-series.md).

## length?

## empty?

`none` is empty too, so a value that may be missing needs no check first, as in R3:

```trebol-console
>> empty? none
== true
>> empty? make object! []
== true
```

## first

## second

## third

## fourth

## fifth

## sixth

## seventh

## eighth

## ninth

## tenth

## last

`last` reads from the series' position on, so at the tail there is nothing to read:

```trebol-console
>> last tail [1 2]
== none
>> last 1.2.3
== 3
```

## pick

A position, in `pick`, `poke`, `at`, `skip` and a path, counts from where the series is: 1 is the value there and
-1 the one just before it; 0 is no value. A decimal or a percent is cut toward zero, so 2.9 is 2 and 150% is 1, and
`true` is 1 and `false` 2 (in a path `true` is a key, as any word). A key such as a word is no position:
`select`, `put` and paths find keys. Past 32 bits a position is out of range. A count, in `/part` and `/dup`,
may be a decimal too. This is what R3 does.

```trebol-console
>> pick [a b c] 2.9
== b
>> pick next [a b c] -1
== a
>> pick [a b] false
== b
>> at [a b c] 150%
== [a b c]
>> copy/part "abcd" 2.5
== "ab"
```

## poke

`poke` puts a character, or a whole number that is one, in text; a byte, or a character up to 255, in a binary.
A position with no value there is out of range.

## put

## next

## back

## head

## tail

## skip

## at

## index?

## head?

## tail?

## last?

## single?

## append

## insert

## change

## remove

`/key` takes a key and the value after it out of a map, or out of a block of keys and values: `remove/key
prices 'brakes`. In a block only the key places count, every other value from the position, so a value
that equals the key is never taken for it. A key that is not there changes nothing. Without `/key`, a map gives an error.

## clear

## copy

## take

## reverse

## move

## swap

## alter

## pad

## array

## find

In a map, `find` gives the key as the map holds it (a word key as a word, a text key as a copy), or `none` when
the map does not have it, even when the value of the key is `none`. Only `/case` counts there: a word key must
then match in case too. In R3 it gives a word key as a set-word.

## select

In a map, `select` gives the value of a key, or `none`; with `/case` a word key must match in case too, as R3.

## replace

## sort

The sort is stable: values that compare equal keep their order, with `/reverse` too. The comparator of `/compare`
gives true when its first value goes first, or an integer, negative when the first goes first, positive when the
second does and 0 when they are equal. A true or false cannot say two are equal, so with `/reverse` it turns ties
round; an integer keeps them. With `/skip`, the series must hold whole records: a last one cut short is an
error.

## extract

## remove-each

## map-each

## collect

## join

## unique

Two values of a series are the same for `unique`, `union`, `intersect`, `difference` and `exclude` only when they
are of one datatype, words of any kind counting as one: `unique [1 1.0 a a:]` is `[1 1.0 a]`. Values of one
datatype are then compared with `=`, so inside blocks `[1]` and `[1.0]` are the same. `/case` tells apart the case
of text and words, and in blocks the datatype too: `unique/case [[1] [1.0] [a] [A]]` keeps all four. This is
what R3 does.

## union

## intersect

## difference

## exclude

## version-of

Every change of what a series holds, by `append`, `insert`, `poke`, `sort` or any other function, gives it a
new version, greater than any version given before. `version-of` gives the greatest version of the series and
of every series or map inside it, at any depth, so it changes whenever any of them changes: a reader that keeps
the series and its version sees a change made in place, which comparing the series with itself never shows.
Reactions use it ([react](dialect.md#react)). A series never changed since it was made has version 0, and
binding its words is not a change.

```trebol
b: [1 [2]]
v: version-of b
```

```trebol-console
>> append second b 3  (version-of b) > v
== true
```
