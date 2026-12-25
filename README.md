# My personal website

A static [Astro](https://astro.build) site, built and checked by
[Sergeant](https://github.com/Braden1996/sergeant-releases).

```sh
mise install
sgt providers install --frozen
sgt install
bun run sync
bun run dev
bun run build
bun run check
```

`bun run sync` writes Astro's generated types, which `sgt check` reads. Run it once after cloning and
whenever a content collection changes; `bun run check` does it for you.

A library's folder says where it can run, and `sgt check` holds it to that.

| Package                                                | What it holds                                                              |
| ------------------------------------------------------ | -------------------------------------------------------------------------- |
| **`libraries/pure`**                                   | **Runs anywhere: no browser, no files, no network.**                       |
| [`maths`](packages/libraries/pure/maths)               | Small numeric helpers.                                                     |
| [`paper`](packages/libraries/pure/paper)               | The paper, pigment and wash generators.                                    |
| [`bookshelf`](packages/libraries/pure/bookshelf)       | The catalogue, its search and its layout.                                  |
| **`libraries/dom`**                                    | **Needs a browser.**                                                       |
| [`browser-kit`](packages/libraries/dom/browser-kit)    | Browser behaviour shared by features: scrolling, motion, popovers, policy. |
| [`book-atlas`](packages/libraries/dom/book-atlas)      | The WebGL shelf.                                                           |
| **`libraries/node`**                                   | **Needs a server or a build.**                                             |
| [`paper-images`](packages/libraries/node/paper-images) | Encodes generated paper as images.                                         |
| **`runtimes`**                                         | **The things that run.**                                                   |
| [`website`](packages/runtimes/website)                 | The site itself.                                                           |
| [`website-e2e`](packages/runtimes/website-e2e)         | Browser tests and performance budgets for the built site.                  |

Feature code stays in `packages/runtimes/website/src/features/`. Move something to a library only
when it stands apart from the pages that use it, and into `pure` if it can live there.

- [Deployment](docs/deployment.md): the build pipeline, Cloudflare Pages setup, and rollback.
- [Rendering and performance](docs/performance.md): the loading architecture, browser checks and
  measurement commands.
- [Bookshelf metadata](docs/bookshelf-metadata.md): catalogue enrichment, saved sources, curated
  overrides and offline builds.

`bun run check` also reports unused files, exports and dependencies, and package versions that
disagree with the catalog in `package.json`. After building,
`bun run check:deployment` also verifies that inline scripts match the Content Security Policy
hashes in `packages/runtimes/website/public/_headers`.
