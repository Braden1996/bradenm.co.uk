import { describe, expect, test } from "bun:test";
import { createBookDetailsLoader } from "../src/features/bookshelf/client/book-details";

const details = [{ title: "Example", author: "Example Author", sources: [] }];

function fixture(respond: () => Response | Promise<Response>) {
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: respond });
  return {
    load: createBookDetailsLoader(new URL("details.json", server.url).href),
    stop: () => server.stop(true),
  };
}

describe("book details loading", () => {
  test("retries a temporary failure and caches the recovered response", async () => {
    let requests = 0;
    const { load, stop } = fixture(() => {
      requests++;
      return requests === 1 ? new Response("Unavailable", { status: 503 }) : Response.json(details);
    });
    try {
      expect(await load()).toEqual([]);
      expect(await load()).toEqual(details);
      expect(await load()).toEqual(details);
      expect(requests).toBe(2);
    } finally {
      await stop();
    }
  });

  test("shares an in-flight request and keeps a successful empty catalogue cached", async () => {
    let requests = 0;
    const { promise: response, resolve: release } = Promise.withResolvers<Response>();
    const { load, stop } = fixture(() => {
      requests++;
      return response;
    });
    try {
      const first = load();
      const second = load();
      expect(second).toBe(first);
      release(Response.json([]));
      expect(await first).toEqual([]);
      expect(await second).toEqual([]);
      expect(load()).toBe(first);
      expect(requests).toBe(1);
    } finally {
      await stop();
    }
  });
});
