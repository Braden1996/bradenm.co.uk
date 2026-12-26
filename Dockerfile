# Stage 1: Build site
FROM oven/bun:1.3.14 AS build
RUN apt-get update && apt-get install --yes --no-install-recommends ca-certificates curl && \
  rm -rf /var/lib/apt/lists/*
COPY --from=node:24.11.0-slim /usr/local/bin/node /usr/local/bin/node
ENV SGT_VERSION=v0.31.0 SGT_INSTALL=/usr/local/bin
RUN curl -fsSL "https://github.com/Braden1996/sergeant-releases/releases/download/$SGT_VERSION/install.sh" | sh
WORKDIR /app
COPY . .
RUN sgt providers install --frozen && sgt install
RUN bun run build

# Stage 2: Output
FROM scratch AS dist
COPY --from=build /app/.sergeant/out/bradenm/website /
