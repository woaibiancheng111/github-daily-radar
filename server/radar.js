import * as cheerio from "cheerio";

export const languages = ["All", "JavaScript", "TypeScript", "Python", "Go", "Rust", "Java", "C++", "C#", "PHP", "Swift", "Kotlin", "Shell"];
export const periods = ["daily", "weekly", "monthly"];
const periodLabels = { daily: "今日", weekly: "本周", monthly: "本月" };

const text = value => typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
const count = value => Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
const parseCount = value => Number(text(value).replace(/,/g, "").match(/\d+/)?.[0] || 0);

export function normalizeRepository(value) {
  if (!value || typeof value !== "object") return null;
  if (typeof value.owner !== "string" || !/^[a-z\d](?:[a-z\d-]{0,38})$/i.test(value.owner)) return null;
  if (typeof value.name !== "string" || !/^[a-z\d._-]{1,100}$/i.test(value.name) || [".", ".."].includes(value.name)) return null;
  return {
    owner: value.owner,
    name: value.name,
    fullName: `${value.owner}/${value.name}`,
    description: text(value.description).slice(0, 2000),
    language: text(value.language).slice(0, 60) || "Unknown",
    stars: count(value.stars),
    todayStars: value.todayStars == null ? null : count(value.todayStars),
    since: periods.includes(value.since) ? value.since : "daily"
  };
}

function validAnalysis(value) {
  return value && typeof value === "object" &&
    ["summary", "whyTrending"].every(key => typeof value[key] === "string" && value[key].trim()) &&
    ["useCases", "techStack", "risks"].every(key => Array.isArray(value[key]) && value[key].every(item => typeof item === "string"));
}

export function fallbackAnalysis(repo, readme) {
  const source = `${repo.description}\n${readme.slice(0, 1200)}`;
  const hasCli = /\bcli\b|command line|terminal/i.test(source);
  const hasAi = /\bai\b|llm|agent|model|rag|inference/i.test(source);
  const hasWeb = /\bweb\b|react|vue|next|browser|frontend|dashboard/i.test(source);
  const tags = [hasAi && "AI", hasWeb && "Web", hasCli && "CLI", repo.language !== "Unknown" && repo.language].filter(Boolean);
  return {
    summary: repo.description || "建议打开仓库 README 了解用途和运行条件。",
    useCases: [
      hasAi ? "可评估 AI 工具链、模型应用或自动化工作流。" : "可了解该领域近期受关注的项目。",
      hasWeb ? "可以查看 demo、部署方式和前端交互。" : "可以查看示例代码、发布记录和 issue 活跃度。"
    ],
    techStack: tags.length ? tags : ["待从仓库文档确认"],
    whyTrending: repo.todayStars == null
      ? `当前总星标 ${repo.stars}。备用数据不含周期星标增量，无法据此判断上榜原因。`
      : `${periodLabels[repo.since]}新增星标 ${repo.todayStars}，总星标 ${repo.stars}。这些数据不能单独解释增长原因。`,
    risks: ["这是规则摘要；模型未配置或暂时不可用。技术选型前应核对仓库文档和维护状态。"]
  };
}

export function createRadarService({ fetchImpl = globalThis.fetch, analyze = null, clock = Date.now, timeoutMs = 15000, cacheLimit = 100 } = {}) {
  const trendCache = new Map();
  const analysisCache = new Map();
  const trendInflight = new Map();

  function get(cache, key) {
    const entry = cache.get(key);
    if (!entry) return null;
    if (clock() >= entry.expiresAt) {
      cache.delete(key);
      return null;
    }
    return entry.data;
  }

  function put(cache, key, data, ttl) {
    cache.delete(key);
    while (cache.size >= cacheLimit) cache.delete(cache.keys().next().value);
    cache.set(key, { data, expiresAt: clock() + ttl });
    return data;
  }

  async function request(url, json = false) {
    const response = await fetchImpl(url, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        "User-Agent": "github-daily-radar/0.2",
        Accept: json ? "application/vnd.github+json" : "text/html,text/plain,*/*",
        ...(json && process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {})
      }
    });
    if (!response.ok) throw new Error(`GitHub returned ${response.status}`);
    return json ? response.json() : response.text();
  }

  async function fetchSearch(language, since) {
    const date = new Date(clock());
    date.setUTCDate(date.getUTCDate() - ({ daily: 1, weekly: 7, monthly: 30 }[since]));
    const createdAfter = date.toISOString().slice(0, 10);
    const query = `created:>=${createdAfter}${language === "All" ? "" : ` language:${language}`}`;
    const payload = await request(`https://api.github.com/search/repositories?q=${encodeURIComponent(query)}&sort=stars&order=desc&per_page=25`, true);
    if (!Array.isArray(payload.items)) throw new Error("Invalid GitHub Search response");
    return payload.items.filter(item => normalizeRepository({ owner: item.owner?.login, name: item.name })).map((item, index) => ({
      id: item.full_name,
      rank: index + 1,
      owner: item.owner.login,
      name: item.name,
      fullName: `${item.owner.login}/${item.name}`,
      url: `https://github.com/${item.owner.login}/${item.name}`,
      description: item.description || "",
      language: item.language || "Unknown",
      stars: count(item.stargazers_count),
      forks: count(item.forks_count),
      todayStars: null,
      todayText: `${createdAfter} 后新建 · 按总星标排序`,
      since,
      builtBy: []
    }));
  }

  async function fetchTrending(language = "All", since = "daily", options = {}) {
    const key = `${language}:${since}`;
    const pending = trendInflight.get(key);
    if (pending) return pending;
    const refresh = options.refresh === true;
    if (!refresh) {
      const cached = get(trendCache, key);
      if (cached) return cached;
    }
    const requestPromise = (async () => {
      let repositories;
      let source = "github-trending";
      try {
        const suffix = language === "All" ? "" : `/${encodeURIComponent(language.toLowerCase())}`;
        const html = await request(`https://github.com/trending${suffix}?since=${since}`);
        const $ = cheerio.load(html);
        repositories = [];
        $("article.Box-row").each((_index, element) => {
          const root = $(element);
          const repoPath = text(root.find("h2 a").first().text()).replace(/\s+/g, "");
          const [owner, name] = repoPath.split("/");
          if (!normalizeRepository({ owner, name })) return;
          const todayText = text(root.find("span.float-sm-right").first().text());
          repositories.push({
            id: `${owner}/${name}`,
            rank: repositories.length + 1,
            owner,
            name,
            fullName: `${owner}/${name}`,
            url: `https://github.com/${owner}/${name}`,
            description: text(root.find("p").first().text()),
            language: text(root.find("[itemprop='programmingLanguage']").first().text()) || "Unknown",
            stars: parseCount(root.find("a[href$='/stargazers']").first().text()),
            forks: parseCount(root.find("a[href$='/forks']").first().text()),
            todayStars: /\d/.test(todayText) ? parseCount(todayText) : null,
            todayText,
            since,
            builtBy: root.find("span:contains('Built by') a img").map((_, image) => $(image).attr("alt")?.replace(/^@/, "")).get().filter(Boolean).slice(0, 5)
          });
        });
        if (!repositories.length) throw new Error("Trending page contained no repositories");
      } catch {
        repositories = await fetchSearch(language, since);
        source = "github-search";
      }
      return put(trendCache, key, {
        language,
        since,
        source,
        sourceDescription: source === "github-search" ? "备用数据：周期内新建仓库按总星标排序，不代表周期星标增长。" : "GitHub Trending 榜单；星标增量以页面提供的数据为准。",
        fetchedAt: new Date(clock()).toISOString(),
        repositories
      }, 10 * 60 * 1000);
    })().finally(() => {
      if (trendInflight.get(key) === requestPromise) trendInflight.delete(key);
    });
    trendInflight.set(key, requestPromise);
    return requestPromise;
  }

  async function readReadme(repo) {
    for (const file of ["README.md", "readme.md", "README.MD"]) {
      try {
        return await request(`https://raw.githubusercontent.com/${repo.owner}/${repo.name}/HEAD/${file}`);
      } catch {
        // Different README casing or an unavailable README must not block the summary.
      }
    }
    return "";
  }

  async function analyzeRepository(repo) {
    // Period and counters affect the summary, so they belong to the cache identity.
    const key = JSON.stringify([repo.fullName.toLowerCase(), repo.since, repo.stars, repo.todayStars, repo.description, repo.language]);
    const cached = get(analysisCache, key);
    if (cached) return cached;
    const readme = await readReadme(repo);
    let analysis = fallbackAnalysis(repo, readme);
    let usedDashScope = false;
    let fallbackReason = analyze ? "provider-unavailable" : "not-configured";
    if (analyze) {
      try {
        const result = await analyze(repo, readme);
        if (!validAnalysis(result)) throw new Error("Invalid analysis shape");
        analysis = result;
        usedDashScope = true;
        fallbackReason = null;
      } catch {
        // The rules summary remains available after a timeout, quota error or malformed response.
      }
    }
    return put(analysisCache, key, {
      repo: repo.fullName,
      analyzedAt: new Date(clock()).toISOString(),
      usedDashScope,
      fallbackReason,
      analysis
    }, usedDashScope ? 60 * 60 * 1000 : 60 * 1000);
  }

  return { fetchTrending, analyzeRepository };
}
