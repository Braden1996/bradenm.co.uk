import path from "node:path";

/** The built site: what `sgt build website` wrote, or the directory `SITE_OUTPUT` names. */
export const siteOutput = path.resolve(
  process.env.SITE_OUTPUT ?? path.join(import.meta.dirname, "../../../../.sergeant/out/bradenm/website"),
);
