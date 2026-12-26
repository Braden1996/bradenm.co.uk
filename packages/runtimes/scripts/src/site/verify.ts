import { createHash } from "node:crypto";
import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";

import { siteOutput } from "../command-line/paths";

const REQUIRED = ["index.html", "404.html", "bookshelf/index.html", "bookshelf/details.json", "_headers"];
// The limits of the Cloudflare Pages Free plan.
const LARGEST_FILE = 25 * 1024 * 1024;
const MOST_FILES = 20_000;

/** Every inline script has to be named by hash in the policy, or the browser refuses to run it. */
export function unlistedScripts(html: string, policy: string): string[] {
  return [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)].flatMap(([, attributes = "", source = ""]) => {
    if (/\bsrc\s*=|\btype=["']application\/(?:json|ld\+json)["']/.test(attributes) || !source.trim()) return [];
    const hash = createHash("sha256").update(source).digest("base64");
    return policy.includes(`'sha256-${hash}'`) ? [] : [hash];
  });
}

async function inspect(directory: string, policy: string): Promise<number[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const sizes = await Promise.all(
    entries.map(async (entry) => {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) return inspect(file, policy);
      if (!entry.isFile()) throw new Error(`Deployment output must contain regular files: ${file}`);
      const { size } = await stat(file);
      if (size > LARGEST_FILE) throw new Error(`File exceeds the Cloudflare Pages 25 MiB limit: ${file}`);
      if (file.endsWith(".html") && unlistedScripts(await readFile(file, "utf8"), policy).length > 0) {
        throw new Error(`Inline script in ${file} is missing its deployment CSP hash`);
      }
      return [size];
    }),
  );
  return sizes.flat();
}

/** Checks a built site against what Cloudflare Pages accepts and what its own headers allow. */
export async function verifySite({ site }: { site?: string | undefined }): Promise<void> {
  const output = siteOutput(site);
  await Promise.all(
    REQUIRED.map(async (file) => {
      const info = await stat(path.join(output, file));
      if (!info.isFile() || info.size === 0) throw new Error(`Missing deployment output: ${file}`);
    }),
  );
  const headers = await readFile(path.join(output, "_headers"), "utf8");
  const policy = headers.match(/Content-Security-Policy:.*?\bscript-src\s+([^;]+)/)?.[1];
  if (!policy) throw new Error("Missing deployment script policy");
  const sizes = await inspect(output, policy);
  if (sizes.length > MOST_FILES) throw new Error(`Cloudflare Pages file limit exceeded: ${sizes.length}`);
  const bytes = sizes.reduce((total, size) => total + size, 0);
  console.log(`Cloudflare Pages output verified: ${sizes.length} files, ${bytes} bytes.`);
}
