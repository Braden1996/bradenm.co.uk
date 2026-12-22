# My personal website

A static [Astro](https://astro.build) site, built and checked by
[Sergeant](https://github.com/Braden1996/sergeant-releases).

```sh
sgt providers install --frozen
sgt install
bun run sync
bun run dev
bun run build
bun run check
```

`bun run sync` writes Astro's generated types, which `sgt check` reads. Run it once after cloning and
whenever a content collection changes; `bun run check` does it for you.

| Package                                                     | What it holds                                                              |
| ----------------------------------------------------------- | -------------------------------------------------------------------------- |
| [`libraries/maths`](packages/libraries/maths)               | Small numeric helpers.                                                     |
| [`libraries/paper`](packages/libraries/paper)               | The paper, pigment and wash generators.                                    |
| [`libraries/paper-images`](packages/libraries/paper-images) | Encodes generated paper as images.                                         |
| [`libraries/browser-kit`](packages/libraries/browser-kit)   | Browser behaviour shared by features: scrolling, motion, popovers, policy. |
| [`libraries/bookshelf`](packages/libraries/bookshelf)       | The catalogue, its search and its layout.                                  |
| [`libraries/book-atlas`](packages/libraries/book-atlas)     | The WebGL shelf.                                                           |
| [`runtimes/website`](packages/runtimes/website)             | The site itself.                                                           |
| [`runtimes/website-e2e`](packages/runtimes/website-e2e)     | Browser tests and performance budgets for the built site.                  |

Feature code stays in `packages/runtimes/website/src/features/`. Move something to a library only
when it stands apart from the pages that use it.

- [Deployment](docs/deployment.md): the build pipeline, Cloudflare Pages setup, and rollback.
- [Rendering and performance](docs/performance.md): the loading architecture, browser checks and
  measurement commands.
- [Bookshelf metadata](docs/bookshelf-metadata.md): catalogue enrichment, saved sources, curated
  overrides and offline builds.

`bun run check` also reports unused files, exports and dependencies, and package versions that
disagree with the catalog in `package.json`. After building,
`bun run check:deployment` also verifies that inline scripts match the Content Security Policy
hashes in `packages/runtimes/website/public/_headers`.
