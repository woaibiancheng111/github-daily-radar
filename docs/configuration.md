# 配置参考

服务通过 `dotenv` 读取项目根目录 `.env`。`.env` 已被 Git 忽略。网页不接收服务端密钥。

| 变量 | 默认值 | 用途 |
| --- | --- | --- |
| `DASHSCOPE_API_KEY` | 空 | 启用 DashScope 模型分析。为空时使用本地规则摘要 |
| `DASHSCOPE_MODEL` | `qwen-plus` | DashScope 模型名称 |
| `GITHUB_TOKEN` | 空 | 为 GitHub Search API 请求添加服务端 Bearer 身份认证 |
| `PORT` | `3001` | Express 监听端口 |

`GITHUB_TOKEN` 只用于 Search 请求。Trending 页面和 `raw.githubusercontent.com` README 请求不携带 Token。可选 Token 会使用账号对应的 GitHub API 配额。

## 模型接口

DashScope 客户端使用 OpenAI 兼容接口 `https://dashscope.aliyuncs.com/compatible-mode/v1`。单次请求超时 15 秒，不自动重试。服务发送仓库字段和最多 9000 个字符的 README，要求返回 JSON。

未配置密钥、模型请求失败或响应字段不符合要求时，服务返回规则摘要。分析响应包含 `usedDashScope`、`fallbackReason` 和 `analyzedAt`，见 [API 参考](api.md)。模型是否产生费用由模型服务计费决定。Markdown 导出不调用该接口。

## 本地端口

`npm run dev` 同时运行 Vite 和 Express。Vite 默认端口为 5173，开发代理固定指向 `http://localhost:3001`。更改开发 API 端口时，还需要修改 `vite.config.js` 中的代理目标。

`npm start` 使用 Express 的 `PORT`，并提供项目根目录的 `dist/`。缺少构建文件时，首页返回 503。Vercel 使用平台提供的 API 运行环境和静态文件托管，`PORT` 不控制平台公网地址。

## 请求与缓存常量

GitHub 请求超时 15 秒。榜单缓存 10 分钟。模型分析缓存 1 小时，规则摘要缓存 1 分钟。榜单和分析各保留最多 100 项已完成缓存。这些值由服务代码指定，当前没有对应环境变量。
