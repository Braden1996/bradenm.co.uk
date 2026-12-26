import { readFile, stat } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import path from "node:path";
import { gzipSync } from "node:zlib";

import { siteOutput } from "../command-line/paths";

const contentTypes = new Map([
  [".html", "text/html; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".svg", "image/svg+xml"],
  [".xml", "application/xml"],
  [".txt", "text/plain; charset=utf-8"],
  [".webp", "image/webp"],
  [".png", "image/png"],
  [".avif", "image/avif"],
  [".jpg", "image/jpeg"],
  [".woff2", "font/woff2"],
  [".mp4", "video/mp4"],
]);

interface HeaderRule {
  pattern: RegExp;
  headers: Map<string, string>;
}

/** The rules of a Cloudflare Pages `_headers` file: a path, then its headers indented under it. */
export function headerRules(source: string): HeaderRule[] {
  const rules: HeaderRule[] = [];
  for (const line of source.split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    if (line.startsWith(" ")) {
      const colon = line.indexOf(":");
      if (colon > 0) rules.at(-1)?.headers.set(line.slice(0, colon).trim(), line.slice(colon + 1).trim());
      continue;
    }
    const pattern = line
      .trim()
      .split("*")
      .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
      .join(".*");
    rules.push({ pattern: new RegExp(`^${pattern}$`), headers: new Map() });
  }
  return rules;
}

/** The bytes a `Range` header asks for, both ends included. */
export function requestedRange(header: string | undefined, length: number): [number, number] | undefined {
  const [, first, last] = header?.match(/^bytes=(\d*)-(\d*)$/) ?? [];
  if (first === undefined || last === undefined) return undefined;
  if (!first) return [Math.max(0, length - Number(last)), length - 1];
  return [Number(first), last ? Math.min(Number(last), length - 1) : length - 1];
}

async function locate(root: string, filename: string) {
  try {
    const found = (await stat(filename)).isDirectory() ? path.join(filename, "index.html") : filename;
    await stat(found);
    return { found, status: 200 };
  } catch {
    return { found: path.join(root, "404.html"), status: 404 };
  }
}

async function serve(root: string, rules: HeaderRule[], request: IncomingMessage, response: ServerResponse) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.writeHead(405, { Allow: "GET, HEAD" });
    response.end();
    return;
  }
  const pathname = decodeURIComponent(new URL(request.url ?? "/", "http://localhost").pathname);
  const filename = path.resolve(root, pathname.replace(/^\/+/, ""));
  if (!filename.startsWith(`${root}${path.sep}`) && filename !== root) {
    response.writeHead(403);
    response.end();
    return;
  }
  const { found, status } = await locate(root, filename);
  for (const rule of rules) {
    if (!rule.pattern.test(pathname)) continue;
    for (const [name, value] of rule.headers) response.setHeader(name, value);
  }
  response.setHeader("Content-Type", contentTypes.get(path.extname(found)) ?? "application/octet-stream");
  response.setHeader("Vary", "Accept-Encoding");
  let data: Buffer = await readFile(found);
  const range = status === 200 ? requestedRange(request.headers.range, data.length) : undefined;
  if (range) {
    const [first, last] = range;
    if (first > last || first >= data.length) {
      response.writeHead(416, { "Content-Range": `bytes */${data.length}` });
      response.end();
      return;
    }
    response.setHeader("Content-Range", `bytes ${first}-${last}/${data.length}`);
    response.setHeader("Accept-Ranges", "bytes");
    data = data.subarray(first, last + 1);
  } else if (
    /\bgzip\b/.test(String(request.headers["accept-encoding"] ?? "")) &&
    /\.(?:html|css|js|json|svg|xml|txt)$/.test(found)
  ) {
    data = gzipSync(data);
    response.setHeader("Content-Encoding", "gzip");
  }
  response.setHeader("Content-Length", data.length);
  response.writeHead(range ? 206 : status);
  response.end(request.method === "HEAD" ? undefined : data);
}

/** Serves the built files with the delivery properties that affect browser measurements. */
export async function startServer(root: string, port: number): Promise<Server> {
  const rules = headerRules(await readFile(path.join(root, "_headers"), "utf8"));
  const server = createServer((request, response) => {
    serve(root, rules, request, response).catch((error: unknown) => {
      console.error(error);
      if (!response.headersSent) response.writeHead(500);
      response.end();
    });
  });
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  server.once("error", reject);
  server.listen(port, "127.0.0.1", resolve);
  await promise;
  return server;
}

export async function stopServer(server: Server): Promise<void> {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  server.close((error) => {
    if (error) reject(error);
    else resolve();
  });
  await promise;
}

export async function serveSite({ port, site }: { port: number; site?: string | undefined }): Promise<void> {
  await startServer(siteOutput(site), port);
  console.log(`Performance preview: http://127.0.0.1:${port}`);
}
