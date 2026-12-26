# The portrait

The drawing at the top of the letter is about 216,000 dots. They drift by themselves, part for the pointer, eat
a cup of gelato as it moves, and fly over to become the books when the reader opens the shelf.

## From a photo to the page

```sh
bun cli portrait prepare
bun cli portrait poster
```

`prepare` turns a photo into a few small pictures of ink, and `poster` draws the still from them. Run both after
changing the photo, then build the site.

1. The background is removed by a model that `prepare` downloads once, about 220 MB, and runs on this machine.
2. The person is placed in a 1200 × 800 frame, and their tones are fitted to what ink on paper can show. Nothing here
   is set for one picture, so changes that suit one photo belong in the photo.
3. The result is written to `packages/runtimes/website/src/images/about-portrait/`, about 68 KB in all. The dots
   are not in it: a worker grows them from the pictures in under half a second.

`bun cli portrait prepare --photo me.jpg --output /tmp/me` tries any other photo. That person stands still, because
the arm, the spoon and the sad face are made for this one. Everything else works for anybody.

## The story

`gelato-story.ts` says where the arm, the cup and the mouth are, and when each does its part. Its sources are in
`images/source/portrait/`: the retouched photo, the same face with an open mouth and a sad one, eight tones of the
arm, and the cup as it empties. `motion.bin` holds how the arm moves. The pictures were made once, by hand, and are
kept as they are.

`portrait-meal.ts` decides what happens next. Only the pointer moves the arm. Each trip takes a scoop, and after the
last one the spoon goes, the face falls, and a few seconds later the cup is full again.

## On the page

- **The still comes first.** It is an ordinary image and all that a visit needs. It is drawn by the same code as
  the live dots, so one can replace the other in a single frame.
- **The dots wait for a person.** A mouse movement or the end of a first touch fetches them. Reduced motion,
  Save-Data or a browser without WebGL keeps the still.
- **They go to sleep.** Left alone, the dots calm down after five seconds and nothing is drawn after nine.
- **The rooms do not wait for the crossing.** Pressing a tab changes the room as it always did. The portrait's own
  canvas plays over the top for 1.25 seconds, and any press, scroll or key ends it. The shelf starts no graphics
  of its own. If the dots are not awake, the rooms simply change.
- **Print waits for the dots.** While they cross, the old room stays until the dots stand in for its picture, and
  the new room's words and books come up only once the dots have left or filled their place. Nothing moves
  beneath them. In the last moments each dot goes over to the way the portrait itself is drawn, so the
  spoon does not pop back.
- **The paint crosses too.** The green, the blue and the stroke at the foot come away in little squares, and each
  square becomes one dot of its colour that lands on a book. The page's own image of the stroke is hidden
  meanwhile, because the canvas draws it with the rest.
