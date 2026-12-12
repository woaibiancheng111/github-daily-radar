# 排查运行问题

## 首页返回 503

在项目根目录运行：

```bash
npm run build
npm start
```

`npm start` 需要 `dist/index.html`。开发时可以运行 `npm run dev` 并打开 5173 端口。

## 网页打开但 API 失败

访问 <http://localhost:3001/api/health>。成功响应为 `{"ok":true,"service":"github-daily-radar"}`。健康检查只证明本地 API 已启动。

开发时确认 Express 端口与 `vite.config.js` 的代理目标一致。`npm run preview` 不启动 API，也没有开发代理。预览完整应用时使用 `npm start`。

## 榜单出现备用来源或 502

页面显示 `GitHub Search 备用排序` 时，Trending 请求或解析已失败，Search 已成功。备用榜的“暂无数据”指缺少周期星标增量，不表示仓库总星标为零。

502 表示两个来源都没有成功。检查运行服务的机器能否访问 `github.com` 和 `api.github.com`。Search 受到 GitHub API 配额限制，可在服务端配置 `GITHUB_TOKEN` 后重启服务。

点击**刷新榜单**可绕过完成缓存。同一筛选若已有抓取，刷新会等待该次抓取。GitHub 返回相同数据时，列表仍可能不变。

## 分析显示本地摘要

查看 `/api/analyze` 响应中的 `fallbackReason`。`not-configured` 表示未配置模型，`provider-unavailable` 表示模型超时、拒绝请求或返回无效结构。

修改 `.env` 后重启服务。规则摘要缓存 1 分钟，模型结果缓存 1 小时。**刷新榜单**不清除分析缓存。README 无法读取时，摘要会使用已有仓库信息。

## 日报没有分析或只有空表

在当前搜索结果中选择仓库，并等待右侧分析完成后再导出。搜索结果为零时，报告会如实记录空筛选。导出不会触发分析，也不会包含被筛选条件隐藏的选中仓库。

## 验证代码改动

```bash
npm test
npm run build
```

测试使用注入的上游响应，不消耗 GitHub 或模型额度。测试覆盖抓取语义、缓存过期和刷新、并发合并、失败重试、HTTP 输入、静态服务，以及 Markdown 格式。真实 GitHub 连接、真实 DashScope 调用和平台部署需要各自的运行验证。
