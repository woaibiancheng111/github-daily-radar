const periodLabels = { daily: "今日", weekly: "本周", monthly: "本月" };

export function filterRepositories(repositories, query = "") {
  const keyword = query.trim().toLowerCase();
  return keyword ? repositories.filter(repo =>
    [repo.fullName, repo.description, repo.language].join(" ").toLowerCase().includes(keyword)
  ) : repositories;
}

export function escapeMarkdown(value) {
  return String(value ?? "")
    .replace(/\r\n?|\n/g, " ")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/([\\`*_[\]{}()#+.!|~\-])/g, "\\$1");
}

const number = value => Number.isFinite(value) && value >= 0 ? String(value) : "未知";
const sourceLabel = source => source === "github-search" ? "GitHub Search 备用排序" : source === "github-trending" ? "GitHub Trending" : "未知";

export function createMarkdownReport({ repositories = [], language = "All", since = "daily", query = "", source, sourceDescription = "", fetchedAt, selected = null, analysis = null } = {}) {
  const visible = filterRepositories(repositories, query);
  const lines = [
    "# GitHub Daily Radar 日报",
    "",
    `- 语言：${escapeMarkdown(language === "All" ? "全部语言" : language)}`,
    `- 周期：${periodLabels[since] || "未知"}`,
    `- 搜索：${escapeMarkdown(query.trim() || "未设置")}`,
    `- 导出范围：当前筛选结果，共 ${visible.length} 个仓库；排名保留原榜单顺序。`,
    `- 数据来源：${sourceLabel(source)}`,
    `- 抓取时间：${escapeMarkdown(fetchedAt || "未知")}`,
    ""
  ];
  if (sourceDescription) lines.push(escapeMarkdown(sourceDescription), "");
  if (source === "github-search") lines.push("备用榜展示周期内新建仓库，按总星标排序。周期增量未知。", "");
  lines.push("## 仓库列表", "", "| 排名 | 仓库 | 语言 | 总星标 | 周期增量 | 描述 |", "| --- | --- | --- | --- | --- | --- |");
  for (const repo of visible) {
    // Construct the link from the repository identity instead of trusting an arbitrary URL.
    const url = `https://github.com/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}`;
    const growth = source === "github-search" ? "未知" : number(repo.todayStars);
    lines.push(`| ${number(repo.rank)} | [${escapeMarkdown(repo.fullName)}](${url}) | ${escapeMarkdown(repo.language)} | ${number(repo.stars)} | ${growth} | ${escapeMarkdown(repo.description || "暂无描述")} |`);
  }
  if (!visible.length) lines.push("", "当前筛选没有匹配仓库。");

  const included = selected && visible.some(repo => repo.fullName === selected.fullName);
  const loaded = included && analysis?.repo === selected.fullName && analysis.analysis && !analysis.error;
  if (loaded) {
    const detail = analysis.analysis;
    lines.push("", `## 已加载分析：${escapeMarkdown(selected.fullName)}`, "",
      `- 分析来源：${analysis.usedDashScope ? "DashScope 生成" : "本地规则摘要"}`,
      `- 分析时间：${escapeMarkdown(analysis.analyzedAt || "未知")}`);
    if (analysis.fallbackReason) lines.push(`- 降级原因：${escapeMarkdown(analysis.fallbackReason)}`);
    for (const [title, value] of [["用途", detail.summary], ["适合关注", detail.useCases], ["技术栈", detail.techStack], ["上榜信息", detail.whyTrending], ["评估风险", detail.risks]]) {
      lines.push("", `### ${title}`, "");
      if (Array.isArray(value)) {
        lines.push(...(value.length ? value.map(item => `- ${escapeMarkdown(item)}`) : ["暂无内容。"]));
      } else {
        lines.push(escapeMarkdown(value || "暂无内容。"));
      }
    }
  } else {
    lines.push("", "当前筛选内没有已加载的选中仓库分析。导出不会发起分析请求。");
  }
  return `${lines.join("\n")}\n`;
}

export function reportFilename({ language = "All", since = "daily", fetchedAt } = {}) {
  const safeLanguage = String(language).replace(/#/g, "sharp").replace(/\+/g, "plus").replace(/[^a-z\d_-]/gi, "-").slice(0, 60) || "All";
  const safePeriod = Object.hasOwn(periodLabels, since) ? since : "daily";
  const date = typeof fetchedAt === "string" && /^\d{4}-\d{2}-\d{2}T/.test(fetchedAt) && Number.isFinite(Date.parse(fetchedAt)) ? fetchedAt.slice(0, 10) : "undated";
  return `github-daily-radar-${date}-${safeLanguage}-${safePeriod}.md`;
}
