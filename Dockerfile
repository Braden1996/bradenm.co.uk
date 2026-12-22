# Stage 1: Subset fonts
FROM python:3.14.6-slim AS fonts
RUN python -m pip install --no-cache-dir --root-user-action=ignore --upgrade \
  pip==26.2.1 \
  fonttools==4.63.0 \
  brotli==1.2.0
WORKDIR /fonts
# Source Sans 3 ships as a single upright variable face, so one subset covers
# every body weight the site uses (400 through 700) with drawn rather than
# synthesised bolds. The whole 200-900 axis is kept: instancing it down to the
# used range rebuilds the CFF2 deltas and lands ~1KB larger, so trimming costs.
COPY fonts/source/source-sans-3-variable.woff2 ./source-sans-3-variable.woff2
# `smcp` buys real small caps for the eyebrow labels — drawn at small-cap stem
# weight rather than shrunken capitals, so they can be set larger and still read
# quiet. `case` lifts hyphens, parens and the middot onto the cap axis, which
# every uppercase label on the site needs. Together they cost ~7KB of the 25KB.
RUN pyftsubset source-sans-3-variable.woff2 \
  --output-file=source-sans-3-variable.subset.woff2 \
  --flavor=woff2 \
  --unicodes="U+0020-007F,U+00A0-00FF,U+2018-201D,U+2026" \
  --layout-features="kern,liga,calt,case,smcp" \
  --no-hinting --desubroutinize

# Recoleta only ever sets the masthead name, so it is cut down to basic Latin.
COPY fonts/source/recoleta-semibold.woff2 ./recoleta-semibold.woff2
RUN pyftsubset recoleta-semibold.woff2 \
  --output-file=recoleta-semibold.subset.woff2 \
  --flavor=woff2 \
  --unicodes="U+0020-007F,U+00A0-00FF,U+2018-201D,U+2026" \
  --layout-features="kern,liga,calt" \
  --no-hinting --desubroutinize

# Newsreader sets the about letter and nothing else, always at one weight, so
# the variable face is instanced down to a static 400 at the text optical size
# before subsetting — the whole axis would be ~110KB of dead bytes. En and em
# dashes are kept here (the letter is prose); the UI faces still omit them.
COPY fonts/source/newsreader-variable.woff2 ./newsreader-variable.woff2
COPY fonts/source/newsreader-italic-variable.woff2 ./newsreader-italic-variable.woff2
RUN fonttools varLib.instancer newsreader-variable.woff2 wght=400 opsz=18 \
  --no-recalc-timestamp -o newsreader-regular.instance.ttf && \
  pyftsubset newsreader-regular.instance.ttf \
  --output-file=newsreader-regular.subset.woff2 \
  --flavor=woff2 \
  --unicodes="U+0020-007F,U+00A0-00FF,U+2013-2014,U+2018-201D,U+2026" \
  --layout-features="kern,liga,calt" \
  --notdef-outline --name-IDs+=14 \
  --no-hinting --desubroutinize && \
  fonttools varLib.instancer newsreader-italic-variable.woff2 wght=400 opsz=18 \
  --no-recalc-timestamp -o newsreader-italic.instance.ttf && \
  pyftsubset newsreader-italic.instance.ttf \
  --output-file=newsreader-italic.subset.woff2 \
  --flavor=woff2 \
  --unicodes="U+0020-007F,U+00A0-00FF,U+2013-2014,U+2018-201D,U+2026" \
  --layout-features="kern,liga,calt" \
  --notdef-outline --name-IDs+=14 \
  --no-hinting --desubroutinize

# WOFF2's optional horizontal-metrics transform removes duplicate bearings
# without changing any decoded font table. Caveat is already a static subset;
# preserve its complete glyph set, hints, contextual alternates and kerning.
COPY packages/runtimes/website/public/fonts/caveat-medium.latin.woff2 ./caveat-medium.latin.woff2
COPY fonts/optimize.py ./optimize.py
RUN python optimize.py *.subset.woff2 caveat-medium.latin.woff2

# Target: extract subset fonts only (docker build --target fonts-out --output packages/runtimes/website/public/fonts .)
FROM scratch AS fonts-out
COPY --from=fonts /fonts/source-sans-3-variable.subset.woff2 /source-sans-3-variable.subset.woff2
COPY --from=fonts /fonts/recoleta-semibold.subset.woff2 /recoleta-semibold.subset.woff2
COPY --from=fonts /fonts/newsreader-regular.subset.woff2 /newsreader-regular.subset.woff2
COPY --from=fonts /fonts/newsreader-italic.subset.woff2 /newsreader-italic.subset.woff2
COPY --from=fonts /fonts/caveat-medium.latin.woff2 /caveat-medium.latin.woff2

# Stage 2: Build site
FROM oven/bun:1.3.14 AS build
RUN apt-get update && apt-get install --yes --no-install-recommends ca-certificates curl && \
  rm -rf /var/lib/apt/lists/*
COPY --from=node:24.11.0-slim /usr/local/bin/node /usr/local/bin/node
ENV SGT_VERSION=v0.29.2 SGT_INSTALL=/usr/local/bin
RUN curl -fsSL "https://github.com/Braden1996/sergeant-releases/releases/download/$SGT_VERSION/install.sh" | sh
WORKDIR /app
COPY . .
RUN sgt providers install --frozen && sgt install
COPY --from=fonts /fonts/source-sans-3-variable.subset.woff2 packages/runtimes/website/public/fonts/source-sans-3-variable.subset.woff2
COPY --from=fonts /fonts/recoleta-semibold.subset.woff2 packages/runtimes/website/public/fonts/recoleta-semibold.subset.woff2
COPY --from=fonts /fonts/newsreader-regular.subset.woff2 packages/runtimes/website/public/fonts/newsreader-regular.subset.woff2
COPY --from=fonts /fonts/newsreader-italic.subset.woff2 packages/runtimes/website/public/fonts/newsreader-italic.subset.woff2
COPY --from=fonts /fonts/caveat-medium.latin.woff2 packages/runtimes/website/public/fonts/caveat-medium.latin.woff2
RUN bun run build

# Stage 3: Output
FROM scratch AS dist
COPY --from=build /app/.sergeant/out/bradenm/website /
