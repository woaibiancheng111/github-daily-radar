import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";

process.env.VERCEL = "1";
const { default: app } = await import("./index.js");

test("empty Trending uses Search, then bounded cache only for the same filters", async (t) => {
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const request = globalThis.fetch;
  const url = `http://127.0.0.1:${server.address().port}/api/trending?language=`;
  const now = Date.now();
  let minutes = 0;
  t.mock.method(Date, "now", () => now + minutes * 60000);
  t.mock.method(globalThis, "fetch", async (target) => {
    if (minutes) throw new Error("offline");
    if (target.includes("/trending")) return new Response("<html></html>");
    return Response.json({ items: [{ full_name: "org/repo", stargazers_count: 42 }] });
  });
  const data = await (await request(url + "Go")).json();
  assert.equal(data.source, "github-search");
  assert.equal(data.repositories[0].todayStars, null);
  assert.equal(data.repositories[0].stars, 42);
  minutes = 15;
  const stale = await (await request(url + "Go")).json();
  assert.equal(stale.stale, true);
  assert.equal(stale.fetchedAt, data.fetchedAt);
  assert.equal((await request(url + "Java")).status, 502);
  minutes = 61;
  assert.equal((await request(url + "Go")).status, 502);
});
