# Project Overview

This repository is a static Astro site for `bradenm.co.uk`.

## Stack and Workflow

- [Sergeant](https://github.com/Braden1996/sergeant-releases) (`sgt`, version pinned in `.github/actions/setup/action.yml`) builds, checks and tests the repository. `mise install` provides the pinned Bun, Node and the programs its plugins run. Install its plugins with `sgt providers install --frozen`, then packages with `sgt install`, which uses Bun and the committed `bun.lock`.
- Runtimes live in `packages/runtimes/*` and shared code in `packages/libraries/<platform>/*`. The platform is where the library can run: `pure` anywhere, `dom` in a browser, `node` on a server. Put a new library in the least demanding folder that fits, and split one that mixes platforms.
- A library never imports a runtime, pure code never reaches `dom` or `node` code, those two never import each other, and units never form a cycle. `sgt check` enforces the platforms from the folder names.
- Prefer Astro-native patterns before introducing new frameworks or client-side abstractions.
- Keep the site buildable with `bun run build` and keep checks passing with `bun run check`. `sgt check` covers formatting, lint, types, spelling, boundaries, unused code, secrets, workflows, Markdown and links and, through Syncpack, version drift. `sgt test` runs the unit tests. `astro check` covers the types inside `.astro` files, which Sergeant does not read. Shared versions belong in the `catalog` in `package.json`.
- Every script is a command of `bun cli`, in `packages/runtimes/scripts`: Stricli for the command, Zod for all its input, run by Bun. Do not add loose scripts, package-level scripts or Python. Its `readme.md` says how to add a command.
- Cloudflare Pages deploys from the generated static output.

## Code Style

- Formatting, lint and TypeScript settings come from Sergeant's presets (`@sgt-build/*`). Run `sgt fix`; do not add local overrides without a reason beside them.
- A file that does work when imported is named `*.effect.*`. Fix what a check reports. `sgt allow --reason` is only for a fault in the check itself, and never use an inline disable comment. Do not add Knip; `sgt unused` does its job.
- Keep Astro components and layouts simple and colocated with the page or feature they support.

## Layout Stability

- Preserve first-paint geometry when extracting reusable visual primitives. If a parent layout depends on an element's size, encode that size in the SSR markup or a shared custom property from the start instead of relying on a later component-scoped override.
- Avoid post-hydration geometry corrections for core alignment. Prefer structural CSS that shares a layout or scroll container over JavaScript measurements that patch spacing after paint.
- Keep `transition:persist` targets stable. When refactoring a persisted element into a reusable component, preserve the original persisted wrapper or explicitly reserve the same footprint so the rest of the layout does not shift around it.

## Guides and Build Artifacts

- Edit agent guidance in `AGENTS.md`. `CLAUDE.md` and `.github/copilot-instructions.md` only point to it.
- Keep local `.claude/`, `.cursor/`, and `.cursorignore` artifacts out of commits.
- Avoid editing `.sergeant/`, `.astro/`, `node_modules/`, or font binaries unless the task explicitly requires it.
