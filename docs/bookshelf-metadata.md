# Bookshelf metadata

`bun run build` starts with a small catalogue sync, then builds the static Astro
site. Previously checked titles use the committed cache, so an unchanged build
makes no external metadata requests. Adding a title to `packages/libraries/pure/bookshelf/src/data/bookshelf.json`
automatically queues a lookup on the next build.

```sh
bun run bookshelf:metadata           # Look up titles not yet checked
bun run bookshelf:metadata --retry   # Retry failed or unmatched titles
bun run bookshelf:metadata --refresh # Revisit the whole catalogue
bun run bookshelf:metadata --offline # Regenerate output using saved data only
bun run bookshelf:metadata --check   # Check generated output without network access
bun run build:offline                # Entire site build using saved metadata
```

`BOOKSHELF_METADATA_OFFLINE=1` also disables requests. The build step allows at
most 24 requests and about 45 seconds of lookup time, with an eight-second
timeout per request and a circuit breaker after three consecutive failures.
The explicit sync command processes the whole queue. Both use two workers and
a shared request gate below three requests per second, with an identifying
User-Agent as requested by [Open Library](https://openlibrary.org/developers/api).
No API keys or backend are required.

## Matching and provenance

Search results must match the title and all named authors. Recorded cover
matches help resolve subtitles and duplicate catalogue records. Where an
Open Library cover identifies a specific edition, that edition can supply its
publisher, publication date and page count. A matching work alone supplies no
edition-specific fields. The note calls the edition date “Cover edition”: it
does not claim that a pictured edition is the precise audiobook or physical
copy owned. First publication is a separate work-level field.

Descriptions are short catalogue excerpts, capped at 24 words;
their source attribution stays in the metadata rather than a link on the note. HTML, links and obvious catalogue-maintenance
text are stripped. Missing or uncertain fields remain absent.

Categories are chosen by hand, because labels guessed from the catalogue's subjects are often wrong:
a database textbook filed under “management” came out as Business. Each book has one to three, with
what it is mostly about first, since the back cover prints that one. Novels take their genre, or
“General fiction”, and add a subject only when they are really about it, as _Flatland_ is about
mathematics. A new book shows the guess until it is given an entry, and a test fails until it has
one that search understands.

- `packages/libraries/pure/bookshelf/src/data/bookshelf-metadata-cache.json` saves matches, source work/edition IDs,
  timestamps, failure reasons, source subjects and fetched details.
- `packages/libraries/pure/bookshelf/src/data/bookshelf-details.json` contains hand-curated overrides. Its fields win
  over fetched values, and curated descriptions replace excerpt attribution.
  An empty string suppresses a known incorrect field. For example, the catalogue
  year for _Meditations_ refers to a later edition, so it is not shown as the
  work's first publication date.
- `packages/libraries/pure/bookshelf/src/data/bookshelf-categories.json` contains the reviewed categories of every
  book. They win over both the overrides and the fetched values.
- `packages/libraries/pure/bookshelf/src/data/bookshelf-metadata.json` is the merged, generated public payload.
- `packages/libraries/pure/bookshelf/src/data/bookshelf-metadata-report.json` records coverage and missing fields for
  every incomplete title.

Failed refreshes retain previously successful details. Unmatched and failed
lookups are saved too, avoiding repeated requests on every deployment; use
`--retry` to revisit them. Commit the cache, output and report together. Ordinary
builds never fetch descriptions in a visitor's browser: the inspector loads the
small static `/bookshelf/details.json` payload only when a book is opened.
The shared request fills the current inspection when it arrives; title and cover appear immediately.
It has no short wall-clock deadline, because graphics work can delay JavaScript processing even
after the response reaches the browser. Late responses cannot replace a different selected book.

## Caption design

The inspector centers a full book above its caption at every width, or beside it in a short window.
The words sit straight on the page, with no card behind them. The shelf stays visible around them,
blurred out of focus, with a pool of light where the words are read. Recoleta sets the title,
self-hosted Caveat the author, and Newsreader the summary and facts, with small Source Sans labels.
Categories are italic links over the site's painted stroke, matching the chip each becomes beside
the search. Only audiobook ownership is named, next to the author.

Each cover lends its colour to what is written about it: `cover-ink.ts` finds the hue the cover is
remembered by at build time and fixes its lightness, so every ink reads equally well. Covers without
a colour use the site's blue-black.

On opening, the shelf falls out of focus and each line of the caption comes into focus in reading
order, then the categories are underlined. Phones only fade the blur. Details that arrive late enter
on their own without replaying the rest. On closing, the caption fades ahead of the book. Reduced
motion skips all of it.

Hover and keyboard-focus labels have no card either. The title is set in Recoleta straight on the
shelf, with the author, first-publication year and page count beneath it when known, and the other
books fade back so the named one stands out. A single pen stroke in the cover's ink underlines the
title and carries on to the book, so its shape follows from the words and the place. This small
metadata index is server-rendered with the bookshelf, so hovering needs no catalogue request.
`placeBookTooltip` picks the spot that covers least of the neighbouring books, inside the viewport
and to one side, where the stroke can reach the book without crossing the words. The stroke draws
itself from title to book, with immediate display under reduced motion.

Selecting a category closes the book and leaves its matching titles in colour;
other books stay in place as muted printed covers and remain inspectable. The
category label sits to the left of search, with a control to clear it. Text search keeps its relevance
ordering and combines with the category, while clearing the category retains the
search query. The live renderer hides muted volumes so the printed and live layers
agree; returning from inspection and zooming preserve the filter.

Font provenance and redistribution terms are in
[`fonts/licenses/readme.md`](../fonts/licenses/readme.md).
