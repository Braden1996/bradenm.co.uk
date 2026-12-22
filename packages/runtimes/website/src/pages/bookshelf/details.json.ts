import type { APIRoute } from "astro";

import { parseBookDetails } from "@bradenm/bookshelf/book-details";
import details from "@bradenm/bookshelf/data/bookshelf-metadata.json" with { type: "json" };

// Committed records keep ordinary builds and the reader's browser off external APIs.
export const GET: APIRoute = () => Response.json(parseBookDetails(JSON.stringify(details)));
