# API 参考

## `GET /api/health`

返回服务状态。该接口不检查 GitHub 或 DashScope 的连接。

```json
{"ok":true,"service":"github-daily-radar"}
```

## `GET /api/languages`

返回 `languages` 数组。支持 `All`、`JavaScript`、`TypeScript`、`Python`、`Go`、`Rust`、`Java`、`C++`、`C#`、`PHP`、`Swift`、`Kotlin` 和 `Shell`。

## `GET /api/trending`

```http
GET /api/trending?language=JavaScript&since=weekly&refresh=1
```

| 参数 | 默认值 | 接受的值 |
| --- | --- | --- |
| `language` | `All` | `/api/languages` 返回的单个值，大小写必须一致 |
| `since` | `daily` | `daily`、`weekly`、`monthly` |
| `refresh` | 省略 | 只接受字符串 `1` |

`refresh=1` 绕过已完成缓存。相同筛选正在抓取时，请求共享该次抓取。省略 `refresh` 时优先加入进行中请求，其次使用未过期缓存。重复的筛选或刷新参数，以及数组、对象和空值均不合法。`refresh=0` 和 `refresh=true` 也不合法。

合法请求的响应设置 `Cache-Control: no-store`。服务内部缓存仍按上述规则工作。

成功响应包含以下字段：

| 字段 | 含义 |
| --- | --- |
| `language`、`since` | 本次筛选 |
| `source` | `github-trending` 或 `github-search` |
| `sourceDescription` | 数据来源说明 |
| `fetchedAt` | 本次上游抓取完成时间，UTC ISO 字符串。缓存命中时保留原时间 |
| `repositories` | 仓库数组 |

仓库包含 `id`、`rank`、`owner`、`name`、`fullName`、`url`、`description`、`language`、`stars`、`forks`、`todayStars`、`todayText`、`since` 和 `builtBy`。

`stars` 表示总星标。`todayStars` 是保留的字段名，实际表示所选周期增量，缺失时为 `null`。Search 结果始终将该字段设为 `null`，其 `todayText` 说明创建日期范围和总星标排序。`rank` 表示来源榜单内的顺序。

## `POST /api/analyze`

```http
POST /api/analyze
Content-Type: application/json
```

```json
{
  "repo": {
    "owner": "octocat",
    "name": "Hello-World",
    "description": "Example repository",
    "language": "JavaScript",
    "stars": 1234,
    "todayStars": null,
    "since": "weekly"
  }
}
```

`owner` 和 `name` 必填。服务由二者构造 `fullName`，不使用调用方传入的路径或 README 地址。缺少星标时默认总星标为 0，周期增量为未知。未识别周期按 `daily` 处理。

响应示例：

```json
{
  "repo": "octocat/Hello-World",
  "analyzedAt": "2026-12-12T00:00:00.000Z",
  "usedDashScope": false,
  "fallbackReason": "not-configured",
  "analysis": {
    "summary": "Example repository",
    "useCases": ["可了解该领域近期受关注的项目。"],
    "techStack": ["JavaScript"],
    "whyTrending": "当前总星标 1234。备用数据不含周期星标增量，无法据此判断上榜原因。",
    "risks": ["这是规则摘要；模型未配置或暂时不可用。技术选型前应核对仓库文档和维护状态。"]
  }
}
```

`usedDashScope=true` 表示模型结果，`fallbackReason` 为 `null`。规则摘要中，未配置模型时 `fallbackReason` 是 `not-configured`，模型失败或返回无效格式时是 `provider-unavailable`。示例展示字段结构，实际内容以服务响应为准。

## 错误响应

| HTTP 状态 | 触发条件 |
| --- | --- |
| 400 | 非法榜单参数、非法仓库身份或无效 JSON |
| 404 | 不存在的 `/api/*` 路径 |
| 413 | 请求体超过 1 MB |
| 502 | 两个 GitHub 榜单来源均失败，或分析服务未能返回结果 |
| 503 | 本地首页未找到构建结果 |

API 错误返回 `{"message":"..."}`。首页 503 是纯文本。模型调用失败通常返回 200 和规则摘要，不直接转成 502。
