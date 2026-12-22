import { createHash } from "node:crypto";
import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";

const output = path.resolve(
  process.argv[2] ?? path.join(import.meta.dirname, "../../../../.sergeant/out/bradenm/website"),
);
const requiredFiles = ["index.html", "404.html", "bookshelf/index.html", "bookshelf/details.json", "_headers"];

await Promise.all(
  requiredFiles.map(async (file) => {
    const info = await stat(path.join(output, file));
    if (!info.isFile() || info.size === 0) throw new Error(`Missing deployment output: ${file}`);
  }),
);

const headers = await readFile(path.join(output, "_headers"), "utf8");
const scriptPolicy = headers.match(/Content-Security-Policy:.*?\bscript-src\s+([^;]+)/)?.[1];
if (!scriptPolicy) throw new Error("Missing deployment script policy");

async function inspectInlineScripts(filename) {
  const html = await readFile(filename, "utf8");
  for (const [, attributes, source] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
    if (/\bsrc\s*=|\btype=["']application\/(?:json|ld\+json)["']/.test(attributes) || !source.trim()) continue;
    const hash = createHash("sha256").update(source).digest("base64");
    if (!scriptPolicy.includes(`'sha256-${hash}'`)) {
      throw new Error(`Inline script in ${filename} is missing its deployment CSP hash`);
    }
  }
}

async function inspectDirectory(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const sizes = await Promise.all(
    entries.map(async (entry) => {
      const filename = path.join(directory, entry.name);
      if (entry.isDirectory()) return inspectDirectory(filename);
      if (!entry.isFile()) {
        throw new Error(`Deployment output must contain regular files: ${filename}`);
      }
      const { size } = await stat(filename);
      if (filename.endsWith(".html")) await inspectInlineScripts(filename);
      if (size > 25 * 1024 * 1024) {
        throw new Error(`File exceeds the Cloudflare Pages 25 MiB limit: ${filename}`);
      }
      return size;
    }),
  );
  return sizes.flat();
}

const sizes = await inspectDirectory(output);
if (sizes.length > 20_000) throw new Error(`Cloudflare Pages file limit exceeded: ${sizes.length}`);
const totalBytes = sizes.reduce((total, size) => total + size, 0);
console.log(`Cloudflare Pages output verified: ${sizes.length} files, ${totalBytes} bytes.`);
