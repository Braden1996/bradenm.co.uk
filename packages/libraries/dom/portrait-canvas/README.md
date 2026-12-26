# `@bradenm/portrait-canvas`

Draws the crowd of dots that [`@bradenm/portrait-dots`](../../pure/portrait-dots) grows.

The graphics card moves every dot itself. A frame lays the arm down as a small map, moves the dots over it,
cuts the painted blocks back from the figure, and then draws the blocks and the dots. `look.ts` is how the
dots are inked, and it is the same for every picture.
