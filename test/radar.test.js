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

test("explicit refresh bypasses a completed cache entry and replaces it", async () => {
  let requests = 0;
  let time = 1700000000000;
  const service = createRadarService({ clock: () => time, fetchImpl: async () => {
    requests++;
    return new Response(fixture.replace("1,234", String(requests * 1000)));
  } });
  const first = await service.fetchTrending("JavaScript", "weekly");
  time += 1000;
  assert.equal(await service.fetchTrending("JavaScript", "weekly"), first);
  const refreshed = await service.fetchTrending("JavaScript", "weekly", { refresh: true });
  assert.equal(requests, 2);
  assert.equal(refreshed.repositories[0].stars, 2000);
  assert.notEqual(refreshed.fetchedAt, first.fetchedAt);
  assert.equal(await service.fetchTrending("JavaScript", "weekly"), refreshed);
});

test("concurrent requests for one filter share one fetch and release after completion", async () => {
  let release;
  let requests = 0;
  const service = createRadarService({ fetchImpl: () => {
    requests++;
    return new Promise(resolve => { release = () => resolve(new Response(fixture)); });
  } });
  const first = service.fetchTrending("JavaScript", "weekly");
  const second = service.fetchTrending("JavaScript", "weekly", { refresh: true });
  const third = service.fetchTrending("JavaScript", "weekly");
  assert.equal(requests, 1);
  release();
  const results = await Promise.all([first, second, third]);
  assert.equal(results[0], results[1]);
  assert.equal(results[1], results[2]);
  const refresh = service.fetchTrending("JavaScript", "weekly", { refresh: true });
  const follower = service.fetchTrending("JavaScript", "weekly");
  assert.equal(requests, 2);
  release();
  const [fresh, joined] = await Promise.all([refresh, follower]);
  assert.equal(fresh, joined);
  assert.notEqual(fresh, results[0]);
});

test("in-progress requests for different filters remain independent", async () => {
  const releases = [];
  const service = createRadarService({ fetchImpl: () => new Promise(resolve => releases.push(() => resolve(new Response(fixture)))) });
  const requests = [service.fetchTrending("JavaScript", "daily"), service.fetchTrending("Go", "daily"), service.fetchTrending("JavaScript", "weekly")];
  assert.equal(releases.length, 3);
  releases.forEach(release => release());
  const results = await Promise.all(requests);
  assert.deepEqual(results.map(result => [result.language, result.since]), [["JavaScript", "daily"], ["Go", "daily"], ["JavaScript", "weekly"]]);
});

test("failed concurrent fetches release their slot so the same filter can retry", async () => {
  let fail = true;
  let requests = 0;
  let rejectFirst;
  const service = createRadarService({ fetchImpl: async url => {
    requests++;
    if (!fail) return new Response(fixture);
    if (url.includes("/trending")) return new Promise((_, reject) => { rejectFirst = reject; });
    return new Response("unavailable", { status: 503 });
  } });
  const first = service.fetchTrending();
  const second = service.fetchTrending("All", "daily", { refresh: true });
  rejectFirst(new Error("offline"));
  const results = await Promise.allSettled([first, second]);
  assert.deepEqual(results.map(result => result.status), ["rejected", "rejected"]);
  assert.equal(requests, 2);
  fail = false;
  assert.equal((await service.fetchTrending()).repositories.length, 1);
  assert.equal(requests, 3);
});

test("a failed refresh preserves the previous result and allows another refresh", async () => {
  let fail = false;
  const service = createRadarService({ fetchImpl: async () => fail ? new Response("unavailable", { status: 503 }) : new Response(fixture) });
  const original = await service.fetchTrending();
  fail = true;
  await assert.rejects(service.fetchTrending("All", "daily", { refresh: true }));
  assert.equal(await service.fetchTrending(), original);
  fail = false;
  assert.notEqual(await service.fetchTrending("All", "daily", { refresh: true }), original);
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

test("HTTP accepts only refresh=1 and passes the explicit cache option", async t => {
  const calls = [];
  const app = createApp({ service: { fetchTrending: async (...args) => { calls.push(args); return { repositories: [] }; } } });
  const local = app.listen(0, "127.0.0.1");
  await new Promise(resolve => local.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) => local.close(error => error ? reject(error) : resolve())));
  const url = `http://127.0.0.1:${local.address().port}/api/trending`;
  for (const refresh of ["", "0", "false", "true", "01", "2", "%201", "1%20", "1&refresh=1", "1&refresh=0", "%00", "1&refresh[x]=1"]) {
    assert.equal((await fetch(`${url}?refresh=${refresh}`)).status, 400, `refresh=${refresh}`);
  }
  assert.equal((await fetch(`${url}?refresh[]=1`)).status, 400);
  assert.equal(calls.length, 0);
  const normal = await fetch(url);
  assert.equal(normal.status, 200);
  assert.equal(normal.headers.get("cache-control"), "no-store");
  assert.equal((await fetch(`${url}?language=Go&since=weekly&refresh=1`)).status, 200);
  assert.deepEqual(calls, [["All", "daily", { refresh: false }], ["Go", "weekly", { refresh: true }]]);
});
