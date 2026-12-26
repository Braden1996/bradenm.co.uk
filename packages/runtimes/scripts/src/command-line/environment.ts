import { z } from "zod";

import { read } from "./command";

const environment = z.object({
  /** `1` keeps the bookshelf's metadata lookups off the network. */
  BOOKSHELF_METADATA_OFFLINE: z.enum(["0", "1"]).optional(),
  /** The browser to drive, in place of the one Playwright installed. */
  CHROME_PATH: z.string().min(1).optional(),
  /** The built site, in place of the one `sgt build website` wrote. */
  SITE_OUTPUT: z.string().min(1).optional(),
});

/** The only environment variables any script reads. */
export function readEnvironment(): z.output<typeof environment> {
  return read(environment, process.env, "The environment");
}
