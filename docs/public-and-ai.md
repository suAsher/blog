# 公开博客与 AI 助手

本文说明两项可选能力：把部分文章公开为可被搜索引擎收录的博客，以及基于已发布内容的语义检索、问答和关联推荐。两者默认对私有内容零影响：不设置公开范围、不配置模型服务时，系统行为与之前一致。

## 一、公开博客

### 工作方式

- 每篇文档新增元数据 `visibility`：空（默认，发布后所有已登录的空间成员可见，含读者）或 `public`（所有访客可见）。编辑器「文档信息 → 公开范围」可切换，Markdown 元数据里写 `visibility: public` 也可以，导入与导出都会保留。
- 编辑器的「发布到空间」和「公开发布」按钮会跟随设置切换。首次公开发布（含从文件导入时指定的公开范围）需要确认。再次发布会显示发布范围变化与正文差异。
- **只有发布快照决定是否公开。** 修改工作稿里的公开范围不会立刻生效，重新发布后才生效；撤回、移入垃圾箱后立即从公开站点消失（列表最多有 30 秒缓存）。
- 公开内容由 Go 服务直接在服务端渲染，无需 JavaScript，便于搜索引擎收录和 RSS 阅读器抓取：

| 路径 | 内容 |
| --- | --- |
| `/blog/` | 公开文章列表，按年份分组，`?tag=` 按标签筛选 |
| `/blog/{id}/` | 公开文章正文，带 canonical、Open Graph、Twitter Card 元数据 |
| `/blog/assets/{hash}.{ext}` | 仅限公开文章引用的图片 |
| `/feed.xml` | RSS 2.0，最近 20 篇全文（`content:encoded`） |
| `/sitemap.xml` | 所有公开文章 |
| `/robots.txt` | 只允许抓取 `/blog/` 与 `/feed.xml`，其余路径一律 Disallow |

### 隔离保证

这些规则都有自动化测试覆盖（`auth/public/public_test.go`、`auth/content/visibility_test.go`）：

- 私有文档、草稿、工作稿修改不会出现在列表、正文、RSS 或 sitemap 中。
- 公开文章里的 `[[维基链接]]` 指向私有或不存在的文档时，渲染为普通文字，不暴露标题、ID 或「待创建」写作入口；指向其他公开文章时改写为 `/blog/{id}/`。
- 图片只有在被公开发布快照引用时才可匿名读取；其他图片返回 404。
- 公开页面没有任何脚本，CSP 为 `default-src 'none'`，只允许同源图片和样式。
- 匿名访问使用独立的每 IP 限流（每分钟 120 次），爬虫流量不会占用作者的 API 配额。
- `/api/*`、写作空间及所有其他页面仍然需要登录。

### 部署

1. 更新 Go 服务与网关配置。[`deploy/Caddyfile.session.example`](../deploy/Caddyfile.session.example) 已加入 `@public` 路由，把上表路径直接转发给 Go 服务、不经过 `forward_auth`。
2. 可选环境变量（写在 auth 服务的 Compose `environment` 中）：

| 变量 | 作用 |
| --- | --- |
| `PUBLIC_SITE_TITLE` | 站点标题，默认「asher · 知识空间」 |
| `PUBLIC_SITE_DESCRIPTION` | 列表页导语与 RSS 描述 |
| `PUBLIC_SITE_AUTHOR` | 页脚与 `<meta name="author">` |
| `PUBLIC_SITE=off` | 完全关闭公开站点，上述路径一律返回 404 |

3. 链接中的域名取自会话配置里的 HTTPS origin。要被搜索引擎收录，需要使用域名而不是 IP 地址，并在搜索引擎站长工具里提交 `https://你的域名/sitemap.xml`。

## 二、AI 助手

### 能力

- **语义检索**（`/ask/` 选择「语义检索」）：按意思匹配段落，结果直接跳到正文中的具体段落。
- **问答**（`/ask/` 选择「提问」）：先检索最相关的 8 个段落，再让模型只依据这些段落回答，每句话用 `[n]` 标注出处，点击即跳到原文。模型编造的超范围编号会保留为普通文字，模型输出永远作为纯文本渲染。
- **关联推荐**（编辑器「相关文档」下的「AI 推荐关联」）：把当前正文与已发布文档比较，一键加入相关文档。

### 数据边界

- **只索引已发布快照**（包括私有的已发布文档，包括读者在内的空间成员均可使用问答）；草稿、工作稿修改和垃圾箱内容不会发送给模型服务。
- 启用后，已发布内容会发送到你配置的模型服务做向量化，提问时相关段落也会发送给对话模型。请据此选择服务：对隐私要求高时，使用自建的 vLLM、Ollama，或可信的云端推理服务。
- 向量索引是可重建的派生缓存，保存在 `数据目录/ai/index.json`。删除该目录只会导致重新向量化，不影响正文。
- 所有 `/api/ai/*` 接口都需要登录，写操作同样校验 Origin；同时最多 2 个模型请求并发。

### 配置

支持任何 OpenAI 兼容接口（`/v1/embeddings` 与 `/v1/chat/completions`）。未设置时问答页仍支持站内关键词检索，模型选项不可选。状态接口返回未启用，其余模型接口返回 503 `AI_DISABLED`。回答没有任何有效引用编号时，页面仅展示可用的原文结果，并提示核对。引用编号可解析并不能保证原文支持每句结论。

| 变量 | 说明 |
| --- | --- |
| `AI_BASE_URL` | 例如 `https://api.example.com/v1`；必须是 HTTPS，或者回环/私有网络中的 HTTP（如 `http://ollama:11434/v1`） |
| `AI_EMBED_MODEL` | 向量模型名，与 `AI_BASE_URL` 一起设置才会启用 |
| `AI_CHAT_MODEL` | 对话模型名，可选；不设置时只提供语义检索和关联推荐 |
| `AI_API_KEY_FILE` | 存放 API Key 的文件路径（推荐，以只读方式挂载）；也可用 `AI_API_KEY` |
| `AI_MAX_CHUNKS` | 索引段落上限，默认 3000；内存中的向量另有 48 MiB 上限 |

Compose 示例片段（auth 服务）：

```yaml
    environment:
      AI_BASE_URL: https://api.example.com/v1
      AI_EMBED_MODEL: your-embedding-model
      AI_CHAT_MODEL: your-chat-model
      AI_API_KEY_FILE: /run/auth/ai-key
    volumes:
      - type: bind
        source: ./private/ai-key
        target: /run/auth/ai-key
        read_only: true
```

注意默认内存限制是 128 MB（`GOMEMLIMIT=96MiB`）。向量维度较高（如 4096 维）且文章很多时，应调低 `AI_MAX_CHUNKS` 或提高内存限制。

### 索引更新

服务启动时读取已保存的索引，此后每 10 分钟同步一次已发布内容；也可以在 `/ask/` 页面底部点击「立即更新索引」。同步按内容哈希增量进行：未改动的段落不会重复调用模型，只有新发布或修改过的段落才会向量化。中途失败时已完成的部分会保留，下次从断点继续。更换向量模型后旧索引会被丢弃并重建。
