# `@bradenm/portrait-dots`

Turns a picture into a crowd of dots, and says where a story moves them.

A picture arrives as a small grey image of how much ink each spot wants. `grow-dots` scatters about 200,000 dots
to match it, in a worker, so the dots themselves are never downloaded. `story-sheet` is the file that holds
what the picture cannot say: outlines, movement, and the dots of anything carried about. `gelato-story` is the
one story there is, and any picture works without it.

[`@bradenm/portrait-canvas`](../../dom/portrait-canvas) draws the crowd. [`docs/portrait.md`](../../../../docs/portrait.md)
describes the whole path from a photo to the page.
