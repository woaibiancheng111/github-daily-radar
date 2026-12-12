# GitHub Daily Radar

GitHub Daily Radar 展示 GitHub Trending 榜单，按语言和周期筛选仓库，并显示中文项目分析。你可以把当前搜索结果和已加载的选中仓库分析下载为 Markdown 日报。

未配置模型时，服务读取 README 并生成本地规则摘要。榜单和 README 需要访问 GitHub。

![工作台界面](docs/screenshot.png)

## 本地启动

需要 Node.js 22.12 或更高版本。建议使用 Node.js 24 LTS。

```bash
git clone https://github.com/woaibiancheng111/github-daily-radar.git
cd github-daily-radar
npm ci
```

在 Windows PowerShell 中创建配置文件并启动：

```powershell
Copy-Item .env.example .env
npm run dev
```

在 macOS 或 Linux 中创建配置文件并启动：

```bash
cp .env.example .env
npm run dev
```

打开 <http://localhost:5173>。开发网页使用 5173 端口，Vite 把 `/api` 请求代理到 3001 端口。

默认配置不调用 DashScope。若需要模型分析，按[配置参考](docs/configuration.md)填写服务端密钥。

## 浏览和导出

1. 选择今日、本周或本月，再选择语言。
2. 在搜索框中按仓库名、描述或语言过滤结果。
3. 点击仓库，等待右侧分析加载。
4. 点击**导出 Markdown 日报**，下载当前筛选快照。

日报保留原始排名，包含总星标、周期增量、数据来源和抓取时间。日报只包含当前筛选内选中仓库的已加载分析，并注明分析来源。导出在浏览器中完成，不发起模型请求。分析加载中仍可导出仓库列表。详细规则见[导出日报](docs/daily-report.md)。

**刷新榜单**绕过已完成的 10 分钟服务缓存，并重新请求 GitHub。同一语言和周期的进行中请求会合并。刷新仍使用 GitHub 返回的数据，结果不保证变化。

Trending 返回空页面、无法解析或请求失败时，服务尝试 GitHub Search。备用榜查询所选周期内新建的仓库，按总星标排序。备用榜的周期增量是未知值，页面显示“暂无数据”，日报显示“未知”。

## 运行构建结果

```bash
npm ci
npm test
npm run build
npm start
```

打开 <http://localhost:3001>。Express 同时提供 `dist/` 网页和 `/api/*`。健康检查为 `GET /api/health`。

仓库包含 Vercel 配置，API 入口为 `api/index.js`。本地构建成功不代表 Vercel 部署已经验证。`npm run preview` 只预览静态网页，不提供 API。

## 开发与文档

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | 同时启动 Express 和 Vite |
| `npm run dev:server` | 以 nodemon 启动 API |
| `npm run dev:web` | 启动 Vite 开发网页 |
| `npm test` | 运行 Node 行为和 HTTP 测试 |
| `npm run build` | 将网页构建到 `dist/` |
| `npm start` | 提供 API 和已构建网页 |
| `npm run preview` | 预览已构建静态网页 |

- [配置参考](docs/configuration.md)：环境变量、端口和模型接口。
- [API 参考](docs/api.md)：参数、响应字段和错误码。
- [数据与缓存](docs/data-flow.md)：来源语义、降级、缓存和请求取消。
- [导出日报](docs/daily-report.md)：导出范围、分析来源和文件名。
- [排查运行问题](docs/troubleshooting.md)：启动、网络、备用榜和分析故障。

前端入口是 `src/main.jsx`，日报格式模块是 `src/report.js`。Express 路由在 `server/index.js`，GitHub 抓取、缓存和分析降级在 `server/radar.js`。GitHub Actions 在 Node.js 22 和 24 上运行测试和构建。
