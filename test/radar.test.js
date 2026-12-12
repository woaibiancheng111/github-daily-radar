import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createApp } from "../server/index.js";
import { createRadarService, normalizeRepository } from "../server/radar.js";

const fixture = `<article class="Box-row"><h2><a>octocat / radar</a></h2><p>A useful CLI</p><span itemprop="programmingLanguage">JavaScript</span><a href="/octocat/radar/stargazers">1,234</a><a href="/octocat/radar/forks">20</a><span class="float-sm-right">56 stars this week</span></article>`;
const repo = normalizeRepository({ owner: "octocat", name: "radar", description: "A useful CLI", language: "JavaScript", stars: 1234, todayStars: 56, since: "weekly" });
const jsonResponse = value => new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" } });

test("Trending parses real counters and expires its cached result", async () => {
  let time = 1700000000000;
  let requests = 0;
  const service = createRadarService({ clock: () => time, fetchImpl: async () => { requests++; return new Response(fixture); } });
  const result = await service.fetchTrending("JavaScript", "weekly");
  assert.equal(result.source, "github-trending");
  assert.equal(result.repositories[0].stars, 1234);
  assert.equal(result.repositories[0].todayStars, 56);
  assert.equal(result.repositories[0].since, "weekly");
  await service.fetchTrending("JavaScript", "weekly");
  assert.equal(requests, 1);
  time += 10 * 60 * 1000;
  await service.fetchTrending("JavaScript", "weekly");
  assert.equal(requests, 2);
});

test("HTTP 200 empty Trending falls back without inventing star growth", async () => {
  const service = createRadarService({ fetchImpl: async url => url.includes("/trending")
    ? new Response("<html>layout changed</html>")
    : jsonResponse({ items: [{ owner: { login: "octocat" }, name: "radar", stargazers_count: 1234, forks_count: 20 }] }) });
  const result = await service.fetchTrending();
  assert.equal(result.source, "github-search");
  assert.equal(result.repositories[0].stars, 1234);
  assert.equal(result.repositories[0].todayStars, null);
  assert.match(result.sourceDescription, /不代表周期星标增长/);
});

test("unavailable Trending and Search reject instead of caching a fake empty result", async () => {
  const service = createRadarService({ fetchImpl: async () => new Response("Unavailable", { status: 503 }) });
  await assert.rejects(() => service.fetchTrending(), /503/);
});

test("provider errors and malformed responses return the rules summary", async () => {
  for (const analyze of [async () => { throw new Error("quota exhausted"); }, async () => ({ summary: "wrong shape" })]) {
    const service = createRadarService({ fetchImpl: async () => new Response("# CLI"), analyze });
    const result = await service.analyzeRepository(repo);
    assert.equal(result.usedDashScope, false);
    assert.equal(result.fallbackReason, "provider-unavailable");
    assert.match(result.analysis.whyTrending, /本周新增星标 56/);
  }
});

test("fallback retries after its short TTL and analysis cache includes counters", async () => {
  let time = 1700000000000;
  let calls = 0;
  const valid = { summary: "项目摘要", whyTrending: "公开榜单数据", useCases: [], techStack: ["JavaScript"], risks: [] };
  const service = createRadarService({
    clock: () => time,
    fetchImpl: async () => new Response("# radar"),
    analyze: async () => { if (++calls === 1) throw new Error("offline"); return valid; }
  });
  assert.equal((await service.analyzeRepository(repo)).usedDashScope, false);
  assert.equal((await service.analyzeRepository(repo)).usedDashScope, false);
  assert.equal(calls, 1);
  time += 60000;
  assert.equal((await service.analyzeRepository(repo)).usedDashScope, true);
  await service.analyzeRepository({ ...repo, todayStars: 99 });
  assert.equal(calls, 3);
});

test("cache bounds retain fresh entries without growing indefinitely", async () => {
  let requests = 0;
  const service = createRadarService({ cacheLimit: 2, fetchImpl: async () => { requests++; return new Response(fixture); } });
  await service.fetchTrending("JavaScript");
  await service.fetchTrending("Python");
  await service.fetchTrending("Go");
  await service.fetchTrending("Go");
  assert.equal(requests, 3);
  await service.fetchTrending("JavaScript");
  assert.equal(requests, 4);
});

test("repository identity rejects path and query injection", () => {
  for (const value of [null, { owner: "octocat/other", name: "radar" }, { owner: "octocat", name: "../radar" }, { owner: "octocat", name: ".." }, { owner: [], name: "radar" }]) {
    assert.equal(normalizeRepository(value), null);
  }
  assert.equal(normalizeRepository({ owner: "octocat", name: "hello-world" }).fullName, "octocat/hello-world");
});

let server;
let base;
let dist;
before(async () => {
  dist = await mkdtemp(path.join(tmpdir(), "radar-http-"));
  await writeFile(path.join(dist, "index.html"), "<!doctype html><title>Radar test build</title>");
  const service = createRadarService({
    fetchImpl: async url => new Response(url.includes("/trending") ? fixture : "# radar"),
    analyze: async () => { throw new Error("provider down"); }
  });
  server = createApp({ service, distDir: dist }).listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  if (server) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  if (dist && path.resolve(dist).startsWith(path.join(path.resolve(tmpdir()), "radar-http-"))) {
    await rm(dist, { recursive: true });
  }
});

test("production HTTP serves the SPA and keeps API errors as JSON", async () => {
  const home = await fetch(`${base}/`);
  assert.equal(home.status, 200);
  assert.match(await home.text(), /Radar test build/);
  assert.equal((await fetch(`${base}/saved-view`)).status, 200);
  const health = await (await fetch(`${base}/api/health`)).json();
  assert.equal(health.ok, true);
  const missing = await fetch(`${base}/api/missing`);
  assert.equal(missing.status, 404);
  assert.match(missing.headers.get("content-type"), /application\/json/);
});

test("HTTP validates input before outbound requests and gracefully handles JSON errors", async () => {
  assert.equal((await fetch(`${base}/api/trending?since=invalid`)).status, 400);
  assert.equal((await fetch(`${base}/api/trending?language=JavaScript&language=Go`)).status, 400);
  const post = body => fetch(`${base}/api/analyze`, { method: "POST", headers: { "Content-Type": "application/json" }, body });
  assert.equal((await post('{"repo":{"owner":"../other","name":"x"}}')).status, 400);
  assert.equal((await post("{malformed")).status, 400);
  const result = await post(JSON.stringify({ repo }));
  assert.equal(result.status, 200);
  assert.equal((await result.json()).usedDashScope, false);
});
