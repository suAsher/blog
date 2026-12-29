# asher · 知识空间

自托管的技术知识空间，用来写作、阅读、学习和记录实验。文章用 Markdown 保存在你自己的服务器上，不需要数据库，也不依赖外部模型服务。

- **写作**：自动保存草稿，与发布版隔离，发布前可比较差异，保留历史版本。
- **阅读**：全文与段落检索、公式、流程图、批注、跨设备续读、加密离线阅读。
- **学习**：把文章编成路线，或按系列连续阅读，分别记录阅读与实践进度。
- **实验**：保存复测数据，跨实验对比，导出 CSV 或 JSON。
- **分享**：读者只看空间内的发布版。标记为公开的文章进入无需登录的博客和 RSS。

界面由 Astro 与 TypeScript 构建，Go 服务负责账号、文档、图片、检索和历史。

**[使用指南](docs/workbench.md)** · [更新记录](CHANGELOG.md) · [部署](docs/deployment.md)

## 本地启动

需要 Node.js 24 LTS（最低 22.23.4）。开发脚本适用于 Linux 和 macOS，Windows 可使用 WSL。

```bash
npm ci
npm run dev
```

打开 `http://127.0.0.1:4321/` 可预览界面和示例文章。开发服务器不提供登录、写作和文档接口，这些功能由 Go 服务提供。想在本机体验完整流程，再安装 Go 1.26 以上和 OpenSSL，先构建再启动临时服务：

```bash
npm run build
node scripts/local-private-server.mjs
```

它使用随机账号、自签名证书和临时数据，地址是 `https://127.0.0.1:4443`，账号保存在 `/tmp/asher-blog-private-<用户 ID>-4443.json`。停止后账号和数据一并删除，不要用来保存正式内容。

## 文档

| 想做什么 | 阅读 |
| --- | --- |
| 从零开始使用 | [使用指南](docs/workbench.md)、[每日入口与随手记](docs/daily-workflow.md) |
| 写作、导入、发布与备份 | [文档使用与备份](docs/content-guide.md)、[大纲编排](docs/article-outline.md)、[图表与交互内容](docs/interactive-content.md) |
| 查找内容 | [批注和图片检索](docs/resource-search.md)、[知识连接与图谱](docs/knowledge-links.md) |
| 组织学习 | [学习路线](docs/learning-paths.md)、[学习与写作工作流](docs/learning-workflow.md)、[专题与导入整理](docs/research-workflows.md) |
| 在本机写作或收集资料 | [Markdown 双向同步](docs/markdown-sync.md)、[网页剪藏](tools/clipper/README.md) |
| 离线阅读与多设备 | [离线与同步](docs/offline-and-sync.md) |
| 公开博客与 AI 问答 | [公开站点与 AI](docs/public-and-ai.md) |
| 部署、更新与回滚 | [部署指南](docs/deployment.md)、[自托管参考](docs/self-hosting.md)、[Go 服务说明](auth/README.md) |
| 参与开发 | [公开博客的设计规范](DESIGN.md)、[工作台的视觉规范](docs/design-system.md)、[验证记录](docs/qa/verification.md)、[项目 Skill](skills/asher-blog/SKILL.md) |

## 示例内容

仓库带有明确标注为「演示」的资料：[多方向短教程](examples/learning/README.md)、[交互长文](examples/field-guides/README.md)、[AI 基础设施进阶](examples/ai-infrastructure/README.md)和[工程研究资料](examples/research/README.md)。它们不会自动进入你的空间，需要主动导入和发布。教学数据不代表真实性能。

不想在站点中包含静态示例时，用 `BLOG_INCLUDE_EXAMPLES=0 npm run build` 构建。

## 测试

```bash
npm run check
npm run test:coverage
npm run build
npm run test:e2e
```

端到端测试会启动临时的本机 HTTPS 服务，使用真实 Go 程序和随机账号，不访问线上站点。需要 Chrome，或先运行 `npx playwright install chromium`。项目 Skill 提供了一次跑完的入口：

```bash
python3 skills/asher-blog/scripts/blog.py check full --plan
```

去掉 `--plan` 即开始执行。

## 数据与安全

- 正式内容在服务器的 `data/content/`，与程序和 `dist/` 分开。升级和回滚都不会改动它。请按[备份说明](docs/content-guide.md#备份与恢复)单独备份。
- 工作稿、草稿和课程资料不会因升级而发布。只有标记为公开并重新发布的文章才能匿名访问。
- 不要把服务器地址、账号、证书或真实文章提交到仓库。

## 项目结构

```text
src/content/articles/    明确标注的静态示例
src/content.config.ts   内容元数据校验
src/pages/              阅读、写作、登录页面外壳与示例路由
src/components/         页面组件
src/lib/                搜索、存储与内容辅助逻辑
public/images/          本地原创示例封面
public/login-assets/    公开登录页的独立样式和交互
auth/                   Go 文档/会话服务、Markdown 渲染与验证器工具
auth/content/           持久化、快照、搜索、上传与导出
docs/content-guide.md   日常写作、导入和私有内容备份
docs/offline-and-sync.md 加密离线、阅读同步与设备清理边界
tests/                  单元与浏览器测试
deploy/                 Nginx、Caddy 与服务配置
Dockerfile              静态构建及非 root 运行镜像
compose.yaml            仅绑定本机的容器服务
```
