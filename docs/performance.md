# Rendering and performance

The site remains a static Astro build. `/` renders the letter; `/bookshelf` renders the bookshelf.
The menu fetches and caches the destination document on pointer or keyboard intent, loads its
styles, mounts its known feature modules, and then transitions between the rooms. Failed fetches
fall back to ordinary navigation. Both routes also work without JavaScript.

## The portrait grown from dots — 26 December 2026

The live portrait no longer plays frames. A worker grows its dots from small pictures of ink, and the
graphics card moves them ([how it works](portrait.md)).

- **Far less to fetch.** Waking it takes 68 KB of pictures and 26 KB of code, where the frame clips,
  their atlases and the correspondence map came to 2.9 MB. A visit that never wakes it is unchanged.
- **Phones get the dots too.** With so little to fetch, they start a second after the first touch has
  ended, once the page is idle. They never start during a scroll or a tap.
- **No work when nobody is looking.** Drawing stops nine seconds after the last movement, out of view,
  in a hidden tab, and on the shelf.
- **The shelf is as light as before.** The dots that become books are drawn in the portrait's canvas,
  over a room that has already changed. Opening `/bookshelf` itself loads none of it.

Local Lighthouse, median of three on mobile: home 99 with LCP at 2.03 s, bookshelf 100 with LCP at 1.59 s.
Desktop scores 100 and 99. Blocking time stays under 50 ms and CLS is zero. No phone and no
real graphics card were available for frame rates.

## Career notes — 25 December 2026

A tapped name opens its note already painted, and nothing else runs while it arrives.

- **Paint before the tap.** One second after load the page fetches and holds every note's stroke, the
  divider and the italic face (`career-paint.ts`), about 43 KB in all. Save-Data and slow connections
  fetch them as a name is reached for. The dabs beside a desktop note are fetched on hover.
- **A clear main thread.** The glass lens and the other room both start at the first touch. When that
  touch is on a name they wait 700 ms (`clearOfOpening`), until the note is at rest.
  Room preparation already under way pauses between its pieces too (`popoverAtRest`).
- **A shorter entrance.** 260 ms, from 420 ms, moving only `opacity` and `transform`. The old blur
  repainted the sheet's paper on every frame.

Chromium's iPhone emulation, 4× slower CPU, 12 Mbps and 70 ms latency, two runs, timed from the touch:

| First note opened          | Before     | After      |
| -------------------------- | ---------- | ---------- |
| Sheet 90% opaque           | 381–394 ms | 158–189 ms |
| Sheet at rest              | 542–560 ms | 391–422 ms |
| Last stroke fetched        | 146–150 ms | before tap |
| Italic dates in their face | 209–215 ms | before tap |

Home's local Lighthouse scores stay at 98 on mobile and 100 on desktop, with mobile LCP at 2.41 s.

## Room glide — 25 December 2026

Phones and other light-tier devices change rooms with one short glide (`room-glide.ts`): the old room
fades in 110 ms, the new one comes up in its place over 280 ms. The ink scrub stays on the full tier, shortened
from 620 and 460 ms to 420 and 320 ms.

- **Compositor only.** The arriving room takes the sheet in its final layout before anything moves,
  and only `opacity` animates, so nothing shifts and work on the main thread cannot stall the motion.
- **Ready before the tap.** Right after load a phone fetches the other room's document and lays it out
  once. Its covers and scripts wait for the first touch or four quiet seconds, which keeps them out
  of the first load's budget. The work is split into idle pieces so a tap can come between them.
- **The finger, not the click.** Tabs change on `pointerup`. Safari sends no click for a tap that also
  stops momentum scrolling, and sends it late when the page is busy.
- **The hidden room keeps its layout** on phones through `content-visibility: hidden`. Do not set
  `inert` or a custom property on a room while it changes: both are inherited, and restyling every
  book cost about 200 ms on a throttled CPU.
- **Only new rules are added.** Each document carries the site's shared rules inline. `adoptStyle` leaves
  out the ones already on the page, because repeating a universal rule or an `@property` restyles every
  element. Register shared properties in `theme.css`, never beside a component only one room uses.

Tap to settled in Chromium's iPhone emulation, with a 4× slower CPU, 12 Mbps and 70 ms latency: the
first change fell from 1.4 s to 0.7–0.8 s, frames that a software-drawn lens slows down included.

## Painted glass — 25 December 2026

The floating bars on a phone are one material in three layers: the browser's own backdrop blur, a
lens (`src/components/client/glass`), and a painted rim baked at build time. Safari does not bend a
page through `backdrop-filter`, so the lens draws the shelf's covers itself from their known places.

- **Nothing before a reader.** The blur and the rim need no script. The lens is fetched at the
  first touch, scroll or key. In local Lighthouse runs home's mobile LCP was 2.40 s
  both before and after.
- **One small context.** Every lens shares a WebGL context and is copied to its own canvas. Covers are
  decoded and shrunk off the main thread. It draws only when something moves.
- **Clear of Safari's toolbar.** Safari paints a solid band behind its toolbar when a fixed element
  crosses the middle of that edge. Keep fixed layers away from it (`liquid-glass.e2e.ts` checks).
- **One outline for the menu.** Connect is the bar's own glass poured further, not a second pane. The
  stylesheet eases one registered number, `--pour`, and the clip, the rim, the shadow and the lens
  all take their shape from it. The blur reaches below the bar only while the menu is out.
  The lens takes room for the whole menu once, as it opens, and never resizes during the pour.
- **Clear, but readable.** A narrow 6px blur lets the covers show. Lowering their contrast and lifting
  their brightness keeps words legible over a black cover without a heavy white tint. The stylesheet
  and the lens shader use the same numbers, so change both.
- **Each bar is fixed by itself.** On an iPhone the search sits 6px above the window's lower edge,
  which already clears Safari's controls and moves with them as they shrink.

## Interaction update — 22 December 2026

This pass targets the moments a visitor feels: opening and closing a book, searching, and moving
around the shelf. The repository also moved to Sergeant and `packages/`; dated sections below name
paths and commands as they were at the time. Paths under `artifacts/` are now relative to
`packages/runtimes/website-e2e/`.

- **The shelf draws in the frame that asked for it.** The camera glides toward each zoom or key step
  and renders with the input that moved it. Wheel and drag no longer restyle the printed page.
- **A lighter mobile grid.** Three covers to a row halves the page's height, and cover shadows are
  plain box shadows rather than a filter repainted while scrolling.
- **A book is always seen whole.** The note takes the room its words need and the book is held in what
  is left, so the inspector never scrolls. Its shadow is one small layer instead of a filter over the
  window on every frame the book turns.
- **An even sheet of paper.** Large clouds and specks read as dirt on a screen and gave away the
  repeat. The ground is now a fine lit tooth and a few long fibres, baked at two pixels per CSS pixel.

Local Chrome medians; mobile uses 6× CPU slowdown.

| Interaction                        | Before             | After       |
| ---------------------------------- | ------------------ | ----------- |
| Mobile, open a book: longest task  | 164–230 ms         | 105 ms      |
| Mobile, search: longest task       | 116–173 ms         | 91 ms       |
| Desktop, open a book: longest task | 289 ms             | none        |
| Desktop, close a book              | 16 fps over 459 ms | 60 fps      |
| Wheel zoom, style recalculation    | 424 ms             | 11 ms       |
| Drag, style recalculation          | 463 ms             | 10 ms       |
| Shelf page, DOM nodes              | 3,425              | about 1,995 |

## First-interaction update — 1 November 2026

This pass targets what a visitor feels after first paint rather than the lab metrics, which were
already at their ceiling. Requests before the first interaction and the printed first frame are
unchanged, and every Lighthouse budget still passes: home mobile LCP 2.25 s, CLS 0, blocking time 0.

- **Portrait warm-up.** The live print used to start downloading on the first hover, so a visitor
  reaching for the drawing met a static print for roughly a second. The first mouse or pen movement
  anywhere on the page now starts it behind the identical poster. Touch input, reduced motion,
  Save-Data and slow connections never trigger the warm-up; Lighthouse never moves a pointer, so its
  measured transfer is unaffected.
- **No queued strokes.** Pointer movement before the canvas was live used to be queued, and the first
  live frame then swept the whole approach through the dots — the visible "jolt". Until the canvas is
  live, only the latest pointer position is kept.
- **Smaller critical path.** Only frame-pair playback needs the correspondence atlas, so the first
  live print no longer waits for it. It is requested after the other textures and ships as lossless
  WebP built from the authored PNG: 285,881 → 182,654 bytes, and identical texels when read back from
  WebGL.
- **Room changes without a spinner.** Clicking a tab starts the transition immediately: the letter's
  ink begins to lift and eases toward a held point while the destination loads, then the scrub
  continues from there. Without motion the current room only pales after a short delay. The loading
  status is still announced to screen readers. The first pointer movement or touch prefetches the
  other room's document and the three scrub masks; hovering a tab also decodes the shelf's preview
  sheet. A room is revealed only once its first-paint images have decoded, for at most 2.5 seconds.
- **Scrub mask fix.** CSS fetches mask images in CORS mode, so the old no-CORS warm-up fetched each
  tile twice. The letter could then show no mask, and therefore be invisible, for the first frames of a
  scrub on a real network. Mask tiles are now decoded with `crossOrigin = "anonymous"`, matching the
  CSS fetch: three requests instead of six, with no blank frame.

Measured on the production build with Chrome's network emulation and the cache disabled: three runs
each, starting with a mouse movement in the page corner and gliding onto the drawing over half a
second. Times are from that first movement.

| Network        | Live print before → after | Static while hovered before → after |
| -------------- | ------------------------- | ----------------------------------- |
| 30 Mbps, 40 ms | 1.05–1.37 s → 0.49–0.50 s | 0.55–0.62 s → 0                     |
| 10 Mbps, 80 ms | 1.87 s → 1.19–1.22 s      | 1.36–1.38 s → 0.66–0.70 s           |

Startup JavaScript grows by about 0.5 KiB gzip. Both documents' gzip sizes are slightly smaller. With
the shelf's fetch held for 1.2 seconds, the old build showed a static letter, then a frame with no
letter at all, then the scrub. The new build begins lifting the ink on the click and shows no blank
frame.

## Cleanup update — 3 October 2026

The cleanup removes roughly 1,000 net implementation lines: unused shelf materials and styles,
patchwork paint, obsolete JavaScript portrait builders, duplicate book models and sorting APIs,
and redundant initialization and style parsing. Native keyboard listeners replace TanStack
Hotkeys and its Store dependency. Pure, browser and build utilities now have separate directories
under `src/utils/`; component controllers stay under `packages/runtimes/website/src/components/client/`.

The bookshelf shares one `AtlasBook` model between SSR and the browser and reuses its full-table
layout and search text. All 165 books retain their ordering, geometry, covers and metadata.
Removing unused inline geometry saves 15,785 raw HTML bytes; compressed bookshelf HTML drops
from 71,134 to 67,433 bytes. `sgt check` now catches source files, exports and dependencies that nothing
uses. Deployment validation checks every built inline script against the CSP hash list.

Mobile first paint uses responsive foreground paint and lossless dog poses, and the signature
includes a 400px candidate. Portrait AVIF candidates up to 640px use quality 50 at their existing
resolution; larger candidates retain quality 60 and WebP retains quality 90. The native source
and full paint remain available for dense displays and interactive rendering. Dog mesh and morph
modules load with motion data on activation. Build-only paint simplification preserves the
original rendered pixels and generated PNG bytes.

The following comparison uses the same Lighthouse 13.4.1 profiles and Chrome 153.0.8010.12 as
the saved cleanup baseline. Mobile results are medians of three cold runs. Both desktop scores
remain 100. All final CLS and blocking-time values are zero, and every existing budget passes.

| Mobile route | Score before → after | LCP before → after | JavaScript gzip before → after | Initial transfer before → after |
| ------------ | -------------------- | ------------------ | ------------------------------ | ------------------------------- |
| Home         | 98 → 99              | 2.48 s → 2.25 s    | 20.5 KiB → 18.8 KiB            | 293.6 KiB → 239.9 KiB           |
| Bookshelf    | 99 → 99              | 1.99 s → 1.98 s    | 30.2 KiB → 25.8 KiB            | 444.5 KiB → 436.5 KiB           |

Homepage mobile transfer falls by 18.3% and its LCP improves by 9.1%. Bookshelf startup
JavaScript falls by 14.5%. First contentful paint remains approximately 1.06 seconds on home
and 1.23 seconds on the bookshelf. The raw reports are in `artifacts/cleanup-baseline/` and
`artifacts/cleanup-after/`; `PERFORMANCE_OUTPUT` selects a separate report directory without
changing the audit profiles or budgets.

Validation passes: `bun run check` (232 unit tests and all repository checks), `bun run build`,
`bun run check:deployment`, all 180 browser tests, and the eight-run performance check.
The browser suite covers native shortcuts, retrying failed metadata, lazy motion modules,
fallback rendering, and restoring visible focus after an inspection crosses the desktop/mobile
breakpoint. Normal mobile closes preserve scroll position.

All six mobile, desktop and retina page comparisons retain exactly the same room and portrait
geometry. Bookshelf screenshots are pixel-identical in all three profiles. Homepage image
pixels change through responsive resampling and the smaller AVIF encode; visual inspection
confirms comparable artwork at the displayed size. The screenshots, geometry and pixel
comparison are retained in `artifacts/cleanup-visual/`.

## Render-path update — 9 September 2026

Both routes now include all render styles in their HTML, removing one blocking request. The
bookshelf's embedded data shrank from 191,613 to 64,938 bytes (33,086 to 16,538 bytes gzip). It
reconstructs the exact previous browser model, including all 165 books' search text, ordering,
geometry, cover candidates and metadata. The browser bundle grows by about 356 bytes gzip;
the smaller document more than offsets that cost. Server-only serialization code is removed
from the browser bundle.

The font pipeline saves another 1,072 bytes across the five shipped fonts. Every decoded table
matches the previous fonts except checksums and Newsreader modification timestamps. The
generation stage now preserves the existing missing-glyph outline and license metadata, and
uses source timestamps for reproducibility. More aggressive candidates that changed kerning,
ligatures or glyph support were rejected. See [font generation](../fonts/readme.md).

Inlining styles trades about 4.8 KiB of additional homepage HTML for eliminating a cold render
dependency; the bookshelf HTML still shrinks overall. Previously cached route CSS can be reused
across hard navigations, so this is primarily a cold-load improvement. Media and script cache
behaviour is unchanged, and cached in-page room navigation already retains its styles.

Five fresh browser-context samples per route/profile on Chrome 153.0.8010.12, macOS arm64,
with no network or CPU throttling, produced these local medians. LCP equalled FCP in these
samples; all observed layout-shift scores were zero.

| Route and emulation | Before FCP | After FCP | After FCP p75 | After window load |
| ------------------- | ---------- | --------- | ------------- | ----------------- |
| Home, desktop       | 52 ms      | 48 ms     | 52 ms         | 16.2 ms           |
| Home, mobile        | 48 ms      | 44 ms     | 44 ms         | 16.5 ms           |
| Bookshelf, desktop  | 72 ms      | 64 ms     | 68 ms         | 23.3 ms           |
| Bookshelf, mobile   | 44 ms      | 40 ms     | 40 ms         | 24.7 ms           |

These single-machine differences are small and subject to run-to-run variation. The raw
records are in `artifacts/render/baseline/` and `artifacts/render/final/`; they include the
document hashes and timing boundaries. They are distinct from the simulated network audit.

The final eight-run Lighthouse audit also passed every existing budget. Under the network
profiles described below, mobile median first paint improved by 13% on home and 20% on the
bookshelf. Desktop values are single samples, not population estimates. Times below are ms.

| Route and profile  | Before FCP | After FCP | Before LCP | After LCP |
| ------------------ | ---------- | --------- | ---------- | --------- |
| Home, mobile       | 1,210      | 1,056     | 2,478      | 2,478     |
| Bookshelf, mobile  | 1,520      | 1,220     | 2,291      | 1,990     |
| Home, desktop      | 325        | 283       | 582        | 582       |
| Bookshelf, desktop | 344        | 324       | 782        | 782       |

All CLS values were zero. Median blocking time was zero on home and 2 ms on the mobile
bookshelf, matching the baseline. The final compressed HTML is 42,401 bytes for home and
70,420 bytes for the bookshelf; initial transfer is 299,358/340,024 bytes on home
(mobile/desktop) and 452,864/542,099 bytes on the bookshelf. Raw reports are retained in
`artifacts/performance-baseline/` and `artifacts/performance/`.

Validation passed: `bun run build`, `bun run check` (230 unit tests and every repository
check), `bun run check:deployment`, and all 168 browser tests. Initial screenshots of both
routes at 1350 × 940 and 390 × 844 were pixel-identical to the baseline, using reduced motion
to freeze the artwork. `artifacts/render/visual-comparison.json`, `payload.json`, and
`fonts.json` retain the visual, data and font evidence. Docker was unavailable; the font
stage commands were replayed with the pinned fonttools and Brotli packages and reproduced
the committed files exactly.

### The 100 ms stopping point

Sub-100 ms rendering is feasible on this machine over loopback. It is not a general cold-load
guarantee for visitors: the mobile network profile alone has a 150 ms round trip, already longer
than the entire target before document transfer or rendering. A separate public-site sample
also measured 119–378 ms to the first response byte over ten fresh connections (five per
canonical route). That sample describes the existing deployment, not these local changes,
and is stored in `artifacts/render/network.json`.

Achieving a portable cold load below 100 ms cannot be established by further font or JavaScript
compression. The retained changes remove avoidable dependencies and redundant data while
preserving the artwork, typography, native fallbacks and interactions. The existing mobile
budgets remain enforced; the additional render sampler reports the separate local milestones
without presenting them as network performance or optional GPU readiness.

## Atlas update — 8 September 2026

Desktop now opens with every book fitted to the viewport, with wheel zoom and two-axis panning.
Mobile uses a server-rendered grid and did not then download Three.js. See
[Book Atlas](book-atlas.md) for rendering, shared texture sheets, fallback behaviour and current
review evidence. Exact audit results are retained in `artifacts/performance/budgets.json`.
The 7 September measurements below describe the preceding bookshelf.

## Measured results — 7 September 2026

The final local production run passed every configured budget. These figures use Lighthouse
13.4.1 and Chrome 152.0.7977.77 on macOS, with the compression, headers, and profiles described
below. Mobile values are medians of three runs; desktop values are single runs. The baseline is
the original audit recorded before this implementation.

| Route and profile  | Baseline FCP | Final FCP | Baseline LCP | Final LCP | Final initial transfer |
| ------------------ | ------------ | --------- | ------------ | --------- | ---------------------- |
| Home, mobile       | 3.3 s        | 1.21 s    | 5.6 s        | 2.48 s    | 302.2 KiB              |
| Bookshelf, mobile  | 3.1 s        | 1.43 s    | 5.8 s        | 2.40 s    | 457.8 KiB              |
| Home, desktop      | 0.7 s        | 0.31 s    | 1.7 s        | 0.60 s    | 335.3 KiB              |
| Bookshelf, desktop | 0.6 s        | 0.38 s    | 1.3 s        | 0.48 s    | 298.4 KiB              |

| Route     | HTML gzip | Initial JavaScript gzip |
| --------- | --------- | ----------------------- |
| Home      | 36.9 KiB  | 18.8 KiB                |
| Bookshelf | 33.3 KiB  | 18.5 KiB                |

HTML was approximately 362.6 KiB gzip per route before room isolation. Initial blocking time and
CLS were both zero in all eight final Lighthouse runs. The browser suite also verifies that
inactive rooms and motion assets wait for their loading triggers. The homepage LCP result is
close to its 2.5-second ceiling; passing this local run does not guarantee the same result on a
different CI machine or production network.

The separate portrait enhancement sample took 118 ms from keyboard intent to canvas readiness
with no observed long tasks. It used a fresh Chrome process and context on the local machine;
operating-system and GPU driver caches were uncontrolled. This is an interaction sample, not an
initial-render metric or a portable cold-GPU guarantee. The complete print stayed visible until
the canvas was ready.

Validation passed: `bun run check` (179 unit tests and all repository checks), `bun run build`,
45 browser tests, and the eight-run performance budget check. Evidence is in
`artifacts/performance/budgets.json`, the individual Lighthouse reports, and the browser report.
The generated reports are intentionally ignored by Git and uploaded by CI.

## Delivery

- Text paints immediately with metric-adjusted fallback fonts. The signature draws its original
  ink through ordered SVG mask paths, with responsive lossless layers embedded in one image
  request. Reduced motion and print use the complete composite; the reveal needs no JavaScript.
- The portrait uses responsive AVIF with WebP fallback. Its preload and image share the same
  sizing expression. The current assets use AVIF quality 60 and WebP quality 90 for fine
  lettering; the earlier measurements above used quality 50 and 82. Visible paint loads with
  the artwork; pigment data and GPU resources wait for interaction.
- Desktop books share a pre-rendered image sheet. Three.js and the shared cover sheet wait for
  pointer or keyboard intent in the active bookshelf. Zooming loads larger 256/512/768px candidates near the
  viewport; inspection originals are capped at 1536px without upscaling. Mobile uses ordinary
  cover images in a grid, with the first six eager and the remainder lazy loaded.
- Generated textures, fonts, and signature assets carry content hashes and immutable caching.
  The [font build](../fonts/readme.md) also applies a verified lossless WOFF2 transform and
  reproduces the committed font files without changing their glyphs or typography.
  Existing geometry and the tiny paper grain remain in the
  server-rendered page. The letter's tiny underlines also stay inline to avoid nine separate
  requests. Hidden career decoration and overscroll artwork load when used.
- Scrub masks load and decode on navigation intent. The current room stays readable until the
  destination and its transition assets are ready; static and light modes never request the masks.
- One shared startup module coordinates the menu, rooms, and scrolling. All render styles travel
  in the document, removing the remaining blocking stylesheet request on each route. Fetched
  rooms adopt and deduplicate those same styles before they become visible. Small media assets
  keep their separate cache identities.
- The bookshelf serializes one compact record per book. Shared cover URL prefixes are stored
  once; the browser reconstructs search text and geometry with the existing functions. All
  image dimensions, URLs, ordering, metadata and geometry remain exact. An actual-collection
  round-trip test covers every field, and native book dialogs remain server rendered.
- Initial feature setup follows the first paint. Search retains input entered before its module
  finishes loading. Cached rooms retain their controllers, with activity scoped to the visible
  room and tab.

## Enhancement policy

| Mode   | Selection                                                 | Behaviour                                                                           |
| ------ | --------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Static | Reduced motion, Save-Data, or unavailable WebGL context   | Complete printed artwork; static dog poses                                          |
| Light  | Coarse pointer, slow connection, or reported low capacity | Desktop 3D with reduced resolution; mobile grid, 3D open book; short room glide     |
| Full   | Remaining devices                                         | Desktop 3D; mobile grid; intent-triggered artwork and the original scrub transition |

Missing connection, memory, or processor information is treated as unknown. A vertical swipe
over the portrait only scrolls. Its printed image remains until the first canvas frame is ready. Context loss restores that image and accessible image semantics. Shader compilation uses
parallel completion checks where available and yields between compilation stages otherwise.
Confirmed context failure switches the shared policy to static for the current document; it is
discovered during an intended effect, without a speculative first-paint WebGL probe. An artwork
download failure only disables that artwork.

## Reproduce the checks

```sh
sgt providers install --frozen
sgt install
bunx playwright install chromium
bun run check
bun run build
bun cli test browser
bun cli measure budgets
bun cli measure render
```

On Linux, install browser system dependencies with `bunx playwright install --with-deps chromium`.
An existing Chrome binary can be selected with `CHROME_PATH`. Both browser commands start a local
server for `.sergeant/out/bradenm/website/`, applying the repository's response headers and gzip compression. Stop any
other server on port 4175 first. `bun cli measure serve` starts the same server manually.

The Lighthouse script runs three cold mobile samples and one cold desktop sample per route,
serially to avoid measurement contention. Mobile uses 412 × 823 at DPR 1.75, simulated 150 ms RTT,
1638.4 Kbps throughput, and a CPU slowdown that suits the machine. Desktop uses 1350 × 940 at DPR 1, 40 ms RTT,
10240 Kbps throughput, and no CPU slowdown. Reports record the browser version. These are local
lab measurements, not production field data or a simulation of Cloudflare's entire network.

GitHub's machines differ: about half take 1.4 times as long as the rest over the same page. A fixed
4× slowdown made the same build pass on one and fail on another. So the script first times a fixed
piece of layout work (`machine-speed.ts`). The faster machines get 4×, and a slower one gets less, so
each stands in for the same phone. A machine faster than those gets more. The limits do not change.

`measure render` separately records five fresh browser-context samples per route and profile
without network or CPU throttling. It starts its own server on an available port and writes
raw samples, document hashes, environment details, medians and p75 values to `artifacts/render/`.
It records first paint, largest paint, response start, DOM readiness, window load, font completion
and layout shift without screenshots or induced interaction during the measurement. LCP is the
last candidate observed through three seconds after window load. Mobile is emulation on the
same desktop hardware; browser process, operating-system and GPU caches may be warm.

Use `bun cli measure render --output artifacts/render/baseline` to retain a comparison,
or `bun cli measure render --url https://bradenm.co.uk` to sample a deployment. An external
sample does not establish that the deployed source matches this worktree. `--samples`
changes the sample count. The command fails on missing metrics or page/request errors; its
per-metric 100 ms comparisons are informational, not a new network budget. First contentful
paint is a [visual milestone](https://web.dev/articles/fcp); the
[window load event](https://developer.mozilla.org/en-US/docs/Web/API/PerformanceNavigationTiming/loadEventEnd)
and optional interaction-triggered GPU readiness are separate measurements.

The enforced limits are mobile median FCP ≤1.8 s, LCP ≤2.5 s, blocking time ≤200 ms, and CLS ≤0.02;
HTML ≤100 KiB gzip; homepage JavaScript ≤35 KiB gzip and transfer ≤500 KiB mobile or
≤600 KiB desktop. The bookshelf has explicit ceilings of 350 KiB gzip JavaScript and 1.5 MiB
initial transfer. The desktop run is checked against the same paint and stability ceilings.
Initial transfer includes the resources requested without interaction, including native lazy
loading's nearby covers. JavaScript size is the sum of gzip sizes of the requested script files.

`artifacts/performance/` contains the Lighthouse reports and budget summary. Each report has matching
`.trace.json` and `.devtoolslog.json` files with Lighthouse's existing raw trace and DevTools network log,
saved after the audit for diagnosing task and request timings without changing the measured run.
`artifacts/browser/report/` contains the browser report, screenshots, and a separate JSON record
of cold portrait enhancement. The latter records intent-to-ready timing, long tasks, and browser
and GPU context without claiming a portable hardware budget. Its browser and resource caches are
fresh; operating-system and driver caches are uncontrolled.

The atlas report in `artifacts/atlas/` identifies the WebGL renderer and separately measures cold
pointer intent to 3D readiness, including the deferred scripts and cover sheet. Desktop readiness and
both profiles' frame-rate targets require hardware acceleration; positively identified software
renderers record these measurements and unmet target comparisons without treating them as hardware
results. Browser-level GPU metadata identifies mobile's compositor without creating a page WebGL
context. Reports state readiness and frame-rate enforcement separately. Mobile's six-second readiness,
movement completion, idle frames, transfer size, GPU resource limits and all Lighthouse budgets remain
enforced. Unknown renderers retain every numeric assertion. The loading checks verify that an untouched
desktop requests no renderer, and that intent prepares it without revealing or moving the printed view.
The numeric atlas benchmark disables Playwright tracing so trace screenshots and DOM snapshots do
not add work to the measurement. Behaviour tests retain their failure traces. Desktop movement must
produce a render within 25 seconds independently of the fixed two-second frame-rate sample; a slow
software renderer can complete that sample before its queued draw, and its recorded speed remains zero.

The browser suite covers direct and cached routes, loading failures and CSS readiness, rapid reversals,
metadata, native link behaviour, pre-initialization search, stable ordering, no-JavaScript use,
blocked scripts and delayed fonts, breakpoints and DPR 1/2/3, reduced motion, Save-Data, unavailable
WebGL, context loss, hidden-tab resume, native touch scrolling, stable listener counts, and no
recurring animation work before intent.

CI builds one production artifact, runs the performance budgets against that artifact, and retains
output and evidence for 14 days. Every CI check must pass. Browser tests run in a separate workflow
that does not hold back deployment, in three shards on separate machines; each shard keeps one
worker so its GPU checks do not compete. Cloudflare deployment uses the CI artifact
after successful CI on the latest `master` commit. Manual redeployment runs CI again; see
[deployment](deployment.md) for the pipeline and recovery steps.

## Deployment verification

After deployment, verify both public routes with the deployed response headers, repeat navigation
and enhancement checks, and inspect cold and warm asset requests. An authenticated Cloudflare
deployment is needed to complete that verification. Local checks cannot establish production
p75 Core Web Vitals; the field targets remain LCP ≤2.5 s, INP ≤200 ms, and CLS ≤0.1.
