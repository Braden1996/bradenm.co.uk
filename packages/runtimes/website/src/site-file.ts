import { fileURLToPath } from "node:url";

/**
 * The absolute path of a file in this package, such as `public/favicon.svg`.
 *
 * A build runs from a view of the workspace and bundles this module into a chunk elsewhere,
 * so neither the working directory nor this file's own address can be relied on there. The
 * Astro config says where the package is; without it, as in a unit test, this file does.
 */
export function siteFile(path: string): string {
  const root = import.meta.env?.SITE_ROOT ?? fileURLToPath(new URL("../", import.meta.url));
  return `${root}${path}`;
}
