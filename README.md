# My personal website

A static [Astro](https://astro.build) site, built and checked by
[Sergeant](https://github.com/Braden1996/sergeant-releases).

```sh
mise install
sgt providers install --frozen
sgt install
bun cli sync
bun run dev
bun run build
bun run check
```

`bun cli sync` writes Astro's generated types, which `sgt check` reads. Run it once after cloning and
whenever a content collection changes; `bun run check` does it for you.

A library's folder says where it can run, and `sgt check` holds it to that.

| Package                                                | What it holds                                                              |
| ------------------------------------------------------ | -------------------------------------------------------------------------- |
| **`libraries/pure`**                                   | **Runs anywhere: no browser, no files, no network.**                       |
| [`maths`](packages/libraries/pure/maths)               | Small numeric helpers.                                                     |
| [`paper`](packages/libraries/pure/paper)               | The paper, pigment and wash generators.                                    |
| [`bookshelf`](packages/libraries/pure/bookshelf)       | The catalogue, its search and its layout.                                  |
| [`signature`](packages/libraries/pure/signature)       | The signature's pen strokes, and how the dog's head sits on its body.      |
| **`libraries/dom`**                                    | **Needs a browser.**                                                       |
| [`browser-kit`](packages/libraries/dom/browser-kit)    | Browser behaviour shared by features: scrolling, motion, popovers, policy. |
| [`book-atlas`](packages/libraries/dom/book-atlas)      | The WebGL shelf.                                                           |
| **`libraries/node`**                                   | **Needs a server or a build.**                                             |
| [`paper-images`](packages/libraries/node/paper-images) | Encodes generated paper as images.                                         |
| **`runtimes`**                                         | **The things that run.**                                                   |
| [`website`](packages/runtimes/website)                 | The site itself.                                                           |
| [`website-e2e`](packages/runtimes/website-e2e)         | Browser tests for the built site.                                          |
| [`scripts`](packages/runtimes/scripts)                 | Every script in the repository, as one command.                            |

Scripts are one command line tool. `bun cli` lists its commands, and `--help` after any of them says
what it takes. How to add one is in [its readme](packages/runtimes/scripts/readme.md).

Feature code stays in `packages/runtimes/website/src/features/`. Move something to a library only
when it stands apart from the pages that use it, and into `pure` if it can live there.

- [Deployment](docs/deployment.md): the build pipeline, Cloudflare Pages setup, and rollback.
- [Rendering and performance](docs/performance.md): the loading architecture, browser checks and
  measurement commands.
- [Bookshelf metadata](docs/bookshelf-metadata.md): catalogue enrichment, saved sources, curated
  overrides and offline builds.

`bun run check` also reports unused files, exports and dependencies, and package versions that
disagree with the catalog in `package.json`. After building,
`bun cli site verify` also verifies that inline scripts match the Content Security Policy
hashes in `packages/runtimes/website/public/_headers`.
