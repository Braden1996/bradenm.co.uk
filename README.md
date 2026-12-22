# My personal website

See [deployment](docs/deployment.md) for the build pipeline, Cloudflare Pages setup, and rollback
instructions.

See [rendering and performance](docs/performance.md) for the loading architecture, browser checks,
measurement commands, and deployment validation.

See [bookshelf metadata](docs/bookshelf-metadata.md) for catalogue enrichment, saved
sources, curated overrides, and offline builds.

Shared helpers live in `src/utils/`: pure functions at its root, DOM and browser lifecycle
utilities in `browser/`, and Node-only asset generation in `build/`. Shared component controllers
live in `src/components/client/`; rendering helpers stay in `src/components/lib/`. Keep
feature-specific code alongside its feature in `src/features/`, and use direct imports so browser
code does not pull in build-only dependencies.

`bun run check` checks production source reachability independently of tests, so obsolete helpers
cannot stay alive solely through test imports. After building, `bun run check:deployment` also
verifies that inline scripts match the Content Security Policy hashes in `public/_headers`.
