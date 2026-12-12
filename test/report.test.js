import assert from "node:assert/strict";
import { test } from "node:test";
import { createMarkdownReport, escapeMarkdown, filterRepositories, reportFilename } from "../src/report.js";

const repositories = [
  { rank: 1, owner: "octocat", name: "radar", fullName: "octocat/radar", language: "JavaScript", stars: 12345, todayStars: 56, description: "A CLI tool" },
  { rank: 3, owner: "octocat", name: "data_tool", fullName: "octocat/data_tool", language: "Python", stars: 7, todayStars: null, description: "A data pipeline" }
];
const snapshot = { repositories, language: "All", since: "weekly", source: "github-trending", sourceDescription: "GitHub Trending 榜单", fetchedAt: "2026-12-12T01:02:03.000Z" };
const analysis = {
  repo: "octocat/radar", usedDashScope: false, fallbackReason: "not-configured", analyzedAt: "2026-12-12T01:03:00.000Z",
  analysis: { summary: "规则摘要", useCases: ["终端使用"], techStack: ["JavaScript"], whyTrending: "本周新增 56", risks: ["核对文档"] }
};

test("report preserves exact rank, stars, period, source and fetch time", () => {
  const report = createMarkdownReport(snapshot);
  assert.match(report, /周期：本周/);
  assert.match(report, /数据来源：GitHub Trending/);
  assert.match(report, /抓取时间：2026\\-12\\-12T01:02:03\\.000Z/);
  assert.match(report, /\| 1 \| \[octocat\/radar\]\(https:\/\/github\.com\/octocat\/radar\) \| JavaScript \| 12345 \| 56 \|/);
  assert.match(report, /\| 3 \| .* \| Python \| 7 \| 未知 \|/);
  assert.ok(report.endsWith("\n"));
});

test("export uses the same case-insensitive filter across name, description and language", () => {
  assert.deepEqual(filterRepositories(repositories, "  PYTHON  "), [repositories[1]]);
  assert.deepEqual(filterRepositories(repositories, "CLI"), [repositories[0]]);
  assert.deepEqual(filterRepositories(repositories, "OCTOCAT/RADAR"), [repositories[0]]);
  const report = createMarkdownReport({ ...snapshot, query: " python " });
  assert.match(report, /共 1 个仓库/);
  assert.match(report, /\| 3 \|/);
  assert.doesNotMatch(report, /octocat\/radar/);
});

test("Search keeps growth unknown even if input contains an accidental value", () => {
  const report = createMarkdownReport({ ...snapshot, source: "github-search" });
  assert.match(report, /GitHub Search 备用排序/);
  assert.match(report, /周期内新建仓库/);
  assert.match(report, /JavaScript \| 12345 \| 未知 \|/);
  assert.doesNotMatch(report, /\| 56 \|/);
  const zero = createMarkdownReport({ ...snapshot, repositories: [{ ...repositories[0], todayStars: 0 }] });
  assert.match(zero, /12345 \| 0 \|/);
});

test("Markdown escapes tables, links, HTML, backticks and injected newlines", () => {
  const payload = "[x](javascript:bad)|**bold**`code`\\# _name_ <img> &amp;\n## heading";
  const escaped = escapeMarkdown(payload);
  assert.equal(escaped, "\\[x\\]\\(javascript:bad\\)\\|\\*\\*bold\\*\\*\\`code\\`\\\\\\# \\_name\\_ &lt;img&gt; &amp;amp; \\#\\# heading");
  const report = createMarkdownReport({ ...snapshot, repositories: [{ ...repositories[0], description: payload, url: "javascript:bad" }], query: "" });
  assert.ok(report.includes(escaped));
  assert.doesNotMatch(report, /<img>|\n## heading|\]\(javascript:bad\)/);
  assert.match(report, /\]\(https:\/\/github.com\/octocat\/radar\)/);
});

test("export includes only the matching selected analysis with its actual provenance", () => {
  const report = createMarkdownReport({ ...snapshot, selected: repositories[0], analysis });
  assert.match(report, /已加载分析：octocat\/radar/);
  assert.match(report, /分析来源：本地规则摘要/);
  assert.match(report, /降级原因：not\\-configured/);
  assert.match(report, /规则摘要/);
  assert.match(report, /### 评估风险/);
  const model = createMarkdownReport({ ...snapshot, selected: repositories[0], analysis: { ...analysis, usedDashScope: true, fallbackReason: null } });
  assert.match(model, /分析来源：DashScope 生成/);
  assert.doesNotMatch(model, /降级原因/);
});

test("hidden, stale, failed or unloaded analysis never enters the report", () => {
  for (const options of [
    { query: "Python", selected: repositories[0], analysis },
    { selected: repositories[1], analysis },
    { selected: repositories[0], analysis: null },
    { selected: repositories[0], analysis: { ...analysis, error: true } }
  ]) {
    const report = createMarkdownReport({ ...snapshot, ...options });
    assert.doesNotMatch(report, /## 已加载分析/);
    assert.match(report, /导出不会发起分析请求/);
  }
});

test("analysis text is escaped and empty results remain an exportable snapshot", () => {
  const report = createMarkdownReport({ ...snapshot, selected: repositories[0], analysis: { ...analysis, analysis: { ...analysis.analysis, summary: "[link](bad)\n<script>", risks: ["a|b"] } } });
  assert.ok(report.includes("\\[link\\]\\(bad\\) &lt;script&gt;"));
  assert.ok(report.includes("a\\|b"));
  const empty = createMarkdownReport({ ...snapshot, query: "no match" });
  assert.match(empty, /共 0 个仓库/);
  assert.match(empty, /当前筛选没有匹配仓库/);
});

test("filenames use a stable UTC snapshot date and safe language and period segments", () => {
  assert.equal(reportFilename(snapshot), "github-daily-radar-2026-12-12-All-weekly.md");
  assert.equal(reportFilename({ ...snapshot, language: "C++" }), "github-daily-radar-2026-12-12-Cplusplus-weekly.md");
  assert.equal(reportFilename({ ...snapshot, language: "C#" }), "github-daily-radar-2026-12-12-Csharp-weekly.md");
  const safe = reportFilename({ language: "../bad:*?\\path\n", since: "../weekly", fetchedAt: "bad date" });
  assert.match(safe, /^github-daily-radar-undated-[a-z\d_-]+-daily\.md$/i);
  assert.equal(reportFilename(), "github-daily-radar-undated-All-daily.md");
});
