# Popover Kit

Small Astro components share the site's paper, painted dividers, typography and action placement.
They provide content structure; the feature controller owns the native dialog or popover, focus,
Escape, dismissal and lifecycle. About's existing card remains its single server-rendered copy.

```astro
---
import PopoverBody from "../packages/runtimes/website/src/components/popover-kit/popover-body.astro";
import PopoverFooter from "../packages/runtimes/website/src/components/popover-kit/popover-footer.astro";
import PopoverHeader from "../packages/runtimes/website/src/components/popover-kit/popover-header.astro";
import PopoverKit from "../packages/runtimes/website/src/components/popover-kit/popover-kit.astro";
---

<PopoverKit surface="paper" aria-labelledby="note-title">
  <PopoverHeader>
    <h2 id="note-title">An annotation</h2>
  </PopoverHeader>
  <PopoverBody>
    <p>The contents of the note.</p>
  </PopoverBody>
  <PopoverFooter action={{ href: "/bookshelf", label: "Bookshelf" }}>
    <button slot="end" type="button">
      Done
    </button>
  </PopoverFooter>
</PopoverKit>
```

- The root accepts `surface="paper" | "bare"`, `as="section" | "div"`, classes, styles
  and standard section attributes. `paper` supplies the textured surface. `bare` leaves the
  surface to its feature.
- Header and footer accept `divider={false}`. Their dividers use a shared, content-hashed WebP
  baked from the site's pigment and brush functions. Ordinary builds need neither GPU nor network.
- The body is a content slot. Its feature can constrain scrolling independently of header and footer.
- Footer's `action` takes `href`, `label`, optional `ariaLabel` and `newTab`. A new-tab action adds
  the external-link icon and `noopener noreferrer`. Its normal slot follows the leading link;
  its `end` slot sits at the opposite end. Custom links can use `PopoverAction` directly.
- `--popover-inset` controls shared padding. `--popover-divider-display: none` suppresses painted
  rules in About's bare desktop margin annotations; modal company notes retain both rules.
- `enterPopover(surface, spacious)` supplies the entrance animation, with reduced-motion and
  forced-colour opt-outs. The caller owns its returned Animation and cancels it during retargeting.

Book inspection does not use the kit: its [caption](bookshelf-metadata.md#caption-design) has no
surface at all. The kit's `bare` root still serves the bookshelf's popovers without JavaScript.

## Book information

`packages/libraries/pure/bookshelf/src/data/bookshelf-details.json` contains optional, reviewed records matched by both title and author.
The static `/bookshelf/details.json` endpoint is requested only on first inspection. Failed requests,
missing records and invalid JSON keep the available title, author and owned formats. A late response
cannot replace the information for a different selected book.

Three initial records contain original short summaries and categories, with publisher URLs retained
as sources: _12 Rules for Life_, _How to Win Friends and Influence People_, and _Foundation_.
The first two also have verified original publication years. Additional records can supply
`publisher`, `released` and `pages` once the displayed edition is verified. Do not take a publisher's
current reprint date as the work's original publication date or assume its page count matches an
owned copy. Missing information is omitted, with no placeholder labels or guessed descriptions.

The browser checks in `packages/runtimes/website-e2e/src/popover-kit.e2e.ts` exercise painted company notes,
keyboard focus, actions, backdrop dismissal, desktop/mobile rotation, repeated inspection, short
windows and delayed/failed metadata. Captures are written to `artifacts/atlas/`.
